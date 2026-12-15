import { Camera, CameraState } from '../view/Camera';
import { EventEmitter } from '../util/EventEmitter';
import { ArchLayout, ArchLayoutOptions, ArchLayoutResult } from './ArchLayout';
import { ArchRoute, ArchRouteOptions, ArchRouter } from './ArchRouter';
import { ArchStyles } from './ArchStyles';
import { ArchData, ArchEdge, ArchGroup, ArchNode, ArchPoint, ArchRect } from './ArchTypes';

export type ArchTheme = 'light' | 'dark' | 'auto';

export interface ArchDiagramOptions {
    data?: ArchData;
    theme?: ArchTheme;
    /** Wheel zooms: only with Ctrl/⌘ held (pinch counts; default — the page keeps scrolling), always, or never. */
    wheel?: 'ctrl' | 'always' | 'none';
    /** Root height follows the diagram at the fitted scale (default false = the container's height). */
    autoHeight?: boolean;
    /** Largest scale `fit` / auto height use (default 1). */
    maxFitScale?: number;
    /** Space around the fitted diagram in px (default 20). */
    padding?: number;
    /** Space above it, e.g. for a toolbar over the diagram (default = padding). */
    padTop?: number;
    minScale?: number;
    maxScale?: number;
    layout?: ArchLayoutOptions;
    route?: ArchRouteOptions;
    /** Group colours used when a group has none. */
    palette?: string[];
}

export interface ArchHit {
    kind: 'node' | 'edge';
    id: string;
}

export interface ArchDiagramEvents extends Record<string, unknown> {
    nodeHover: {id: string; x: number; y: number} | null;
    nodeClick: {id: string; node: ArchNode};
    edgeHover: {id: string; x: number; y: number} | null;
    edgeClick: {id: string; edge: ArchEdge};
    select: string | null;
    viewChange: CameraState;
}

/**
 * Architecture diagram of a code base (GitDiagram-like, own design): tinted
 * group frames with a monospace caption, component cards with title + file,
 * round actors, and edges routed orthogonally around the cards (`ArchRouter`)
 * with monospace labels, solid or dashed. Layout is automatic (`ArchLayout`).
 * DOM cards + SVG frames/edges on one stage moved by `view/Camera`: drag pans,
 * Ctrl/⌘ + wheel or pinch zooms (`wheel`), double-click fits. Hovering a card
 * lights its edges; click emits `nodeClick` and selects; `highlight` dims the
 * rest; `trace` animates edges. `autoHeight` grows the element with the
 * diagram so it can sit in a scrolling page.
 */
export class ArchDiagram {

    public static readonly PALETTE = ['#6f86ee', '#e39a63', '#e0708c', '#9b84e8', '#4fa883', '#3aa6b9', '#d1a93a', '#c06fd0'];

    public readonly element: HTMLDivElement;
    private readonly stage: HTMLDivElement;
    private readonly back: SVGSVGElement;
    private readonly wires: SVGSVGElement;
    private readonly cards: HTMLDivElement;
    private readonly camera: Camera;
    private readonly events = new EventEmitter<ArchDiagramEvents>();
    private readonly opts: Required<Omit<ArchDiagramOptions, 'data' | 'layout' | 'route'>> & {layout: ArchLayoutOptions; route: ArchRouteOptions};
    private data: ArchData = {nodes: [], edges: []};
    private edgeIds: string[] = [];
    private layoutResult: ArchLayoutResult = {nodes: {}, groups: {}, width: 0, height: 0};
    private routes = new Map<string, ArchRoute>();
    private labelSpots = new Map<string, ArchPoint>();
    private nodeEls = new Map<string, HTMLDivElement>();
    private edgeEls = new Map<string, SVGGElement>();
    private frameEls = new Map<string, SVGGElement>();
    private hovered: ArchHit | null = null;
    private selected: string | null = null;
    private lit: Set<string> | null = null;
    private traced = new Set<string>();
    private drag: {x: number; y: number; id: number; moved: boolean} | null = null;
    private userMoved = false;
    private raf = 0;
    private destroyed = false;
    private readonly resizeObserver: ResizeObserver | null = null;
    private lastWidth = -1;

    public constructor(container: HTMLElement, options: ArchDiagramOptions = {}) {
        ArchStyles.ensure();
        this.opts = {
            theme: options.theme ?? 'light',
            wheel: options.wheel ?? 'ctrl',
            autoHeight: options.autoHeight ?? false,
            maxFitScale: options.maxFitScale ?? 1,
            padding: options.padding ?? 20,
            padTop: options.padTop ?? options.padding ?? 20,
            minScale: options.minScale ?? 0.2,
            maxScale: options.maxScale ?? 3,
            palette: options.palette ? [...options.palette] : [...ArchDiagram.PALETTE],
            layout: {...options.layout},
            route: {...options.route}
        };
        this.element = document.createElement('div');
        this.element.className = 'ad-root';
        this.element.tabIndex = 0;
        this.element.dataset.adTheme = this.opts.theme;
        if (!this.opts.autoHeight) {
            this.element.style.cssText = 'width:100%;height:100%';
        }
        this.stage = document.createElement('div');
        this.stage.className = 'ad-stage';
        this.back = ArchDiagram.svg('svg', {class: 'ad-layer ad-back'}) as SVGSVGElement;
        this.wires = ArchDiagram.svg('svg', {class: 'ad-layer ad-wires'}) as SVGSVGElement;
        this.cards = document.createElement('div');
        this.cards.className = 'ad-cards';
        this.stage.append(this.back, this.wires, this.cards);
        this.element.appendChild(this.stage);
        container.appendChild(this.element);
        this.camera = new Camera(this.opts.minScale, this.opts.maxScale);
        this.bindInput();
        if (typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(() => this.onResize());
            this.resizeObserver.observe(this.opts.autoHeight ? container : this.element);
        }
        this.setData(options.data ?? this.data);
    }

    // ── data ──

    public setData(data: ArchData): this {
        this.data = ArchDiagram.copy(data);
        this.edgeIds = this.data.edges.map((e, i) => e.id ?? `e${i}`);
        if (this.selected !== null && !this.data.nodes.some((n) => n.id === this.selected)) {
            this.selected = null;
        }
        this.hovered = null;
        this.build();
        this.userMoved = false;
        this.onResize(true);

        return this;
    }

    public getData(): ArchData {
        return ArchDiagram.copy(this.data);
    }

    /** Placed rects (world px) of nodes and groups, the routes and the label spots. */
    public getLayout(): {nodes: Record<string, ArchRect>; groups: Record<string, ArchRect>; width: number; height: number; edges: Record<string, ArchPoint[]>} {
        const edges: Record<string, ArchPoint[]> = {};

        for (const [id, r] of this.routes) {
            edges[id] = r.points.map((p) => ({...p}));
        }

        return {
            nodes: Object.fromEntries(Object.entries(this.layoutResult.nodes).map(([k, r]) => [k, {...r}])),
            groups: Object.fromEntries(Object.entries(this.layoutResult.groups).map(([k, r]) => [k, {...r}])),
            width: this.layoutResult.width, height: this.layoutResult.height, edges
        };
    }

    /** Edges touching a node: incoming and outgoing edge ids. */
    public edgesOf(id: string): {incoming: string[]; outgoing: string[]} {
        const incoming: string[] = [], outgoing: string[] = [];

        this.data.edges.forEach((e, i) => {
            if (e.to === id) {
                incoming.push(this.edgeIds[i]!);
            }
            if (e.from === id) {
                outgoing.push(this.edgeIds[i]!);
            }
        });

        return {incoming, outgoing};
    }

    public getEdge(id: string): ArchEdge | null {
        const i = this.edgeIds.indexOf(id);

        return i < 0 ? null : {...this.data.edges[i]!, id};
    }

    public getNode(id: string): ArchNode | null {
        const n = this.data.nodes.find((x) => x.id === id);

        return n ? {...n, ...(n.data ? {data: {...n.data}} : {})} : null;
    }

    // ── state ──

    public setTheme(theme: ArchTheme): this {
        this.opts.theme = theme;
        this.element.dataset.adTheme = theme;

        return this;
    }

    public get theme(): ArchTheme {
        return this.opts.theme;
    }

    public select(id: string | null): this {
        if (id !== null && !this.nodeEls.has(id)) {
            return this;
        }
        if (id === this.selected) {
            return this;
        }
        this.selected = id;
        this.paintState();
        this.events.emit('select', id);

        return this;
    }

    public getSelection(): string | null {
        return this.selected;
    }

    /** Node and / or edge ids to keep at full strength (the rest dims); null clears. */
    public highlight(ids: readonly string[] | null): this {
        this.lit = ids === null ? null : new Set(ids);
        this.paintState();

        return this;
    }

    /** Edges drawn with marching dashes (a request path); [] clears. */
    public trace(edgeIds: readonly string[]): this {
        this.traced = new Set(edgeIds);
        this.paintState();

        return this;
    }

    // ── view ──

    public fit(ms = 0): this {
        const {w, h} = this.viewSize();

        if (w <= 0 || h <= 0 || this.layoutResult.width <= 0) {
            return this;
        }

        const s = this.fitScale(w, h);
        const L = this.layoutResult;

        this.userMoved = false;
        const top = this.opts.padTop, bottom = this.opts.padding;

        this.move({scale: s, offsetX: (w - L.width * s) / 2, offsetY: top + (h - top - bottom - L.height * s) / 2}, ms);

        return this;
    }

    public resetView(ms = 300): this {
        return this.fit(ms);
    }

    /** Zoom about the view centre to a scale (1 = 100 %). */
    public zoomTo(scale: number, ms = 200): this {
        const {w, h} = this.viewSize();
        const st = this.camera.getState();
        const s = Math.max(this.opts.minScale, Math.min(this.opts.maxScale, scale));
        const wx = (w / 2 - st.offsetX) / st.scale, wy = (h / 2 - st.offsetY) / st.scale;

        this.userMoved = true;
        this.move({scale: s, offsetX: w / 2 - wx * s, offsetY: h / 2 - wy * s}, ms);

        return this;
    }

    public zoomBy(factor: number, ms = 200): this {
        return this.zoomTo(this.camera.getState().scale * factor, ms);
    }

    public getZoom(): number {
        return this.camera.getState().scale;
    }

    public getViewport(): CameraState {
        return this.camera.getState();
    }

    /** Fly so a node sits in the middle (scale kept unless given). */
    public focus(id: string, ms = 450, scale?: number): this {
        const r = this.layoutResult.nodes[id];

        if (r === undefined) {
            return this;
        }

        const {w, h} = this.viewSize();
        const s = scale ?? Math.max(this.camera.getState().scale, 0.9);

        this.userMoved = true;
        this.move({scale: s, offsetX: w / 2 - (r.x + r.w / 2) * s, offsetY: h / 2 - (r.y + r.h / 2) * s}, ms);

        return this;
    }

    /** Switches `autoHeight` (e.g. off for a fullscreen frame). */
    public setAutoHeight(on: boolean): this {
        this.opts.autoHeight = on;
        this.element.style.height = on ? '' : '100%';
        this.element.style.width = on ? '' : '100%';
        this.onResize(true);

        return this;
    }

    public on<K extends keyof ArchDiagramEvents>(event: K, fn: (payload: ArchDiagramEvents[K]) => void): this {
        this.events.on(event, fn);

        return this;
    }

    public off<K extends keyof ArchDiagramEvents>(event: K, fn: (payload: ArchDiagramEvents[K]) => void): this {
        this.events.off(event, fn);

        return this;
    }

    public destroy(): void {
        this.destroyed = true;
        cancelAnimationFrame(this.raf);
        this.resizeObserver?.disconnect();
        this.events.clear();
        this.element.remove();
    }

    // ── build ──

    private build(): void {
        this.cards.textContent = '';
        this.back.textContent = '';
        this.wires.textContent = '';
        this.nodeEls.clear();
        this.edgeEls.clear();
        this.frameEls.clear();

        const groups = this.data.groups ?? [];
        const colorOf = new Map(groups.map((g, i) => [g.id, g.color ?? this.opts.palette[i % this.opts.palette.length]!]));

        // cards first, so they can be measured
        for (const n of this.data.nodes) {
            const el = document.createElement('div');
            const actor = n.kind === 'actor';

            el.className = `ad-node${actor ? ' ad-actor' : ''}${n.url ? ' ad-link' : ''}`;
            el.dataset.id = n.id;
            if (n.group !== undefined && colorOf.has(n.group)) {
                el.style.setProperty('--c', colorOf.get(n.group)!);
            }

            const b = document.createElement('b');

            b.textContent = n.label;
            el.appendChild(b);
            if (n.file && !actor) {
                const code = document.createElement('code');

                // break only after a slash
                n.file.split(/(?<=\/)/).forEach((part, i) => {
                    if (i > 0) {
                        code.appendChild(document.createElement('wbr'));
                    }
                    code.appendChild(document.createTextNode(part));
                });
                el.appendChild(code);
            }
            this.cards.appendChild(el);
            this.nodeEls.set(n.id, el);
        }

        const sizes = new Map(this.data.nodes.map((n) => [n.id, this.measure(n, this.nodeEls.get(n.id)!)]));

        this.layoutResult = ArchLayout.layout({
            nodes: this.data.nodes.map((n) => ({id: n.id, ...sizes.get(n.id)!, group: n.group, row: n.row})),
            groups: groups.map((g) => ({id: g.id, row: g.row})),
            edges: this.data.edges
        }, this.opts.layout);

        const L = this.layoutResult;

        for (const n of this.data.nodes) {
            const r = L.nodes[n.id]!, el = this.nodeEls.get(n.id)!;

            el.style.left = `${r.x}px`;
            el.style.top = `${r.y}px`;
            el.style.width = `${r.w}px`;
            el.style.height = `${r.h}px`;
        }

        // frames
        for (const g of groups) {
            const r = L.groups[g.id];

            if (r === undefined) {
                continue;
            }

            const fr = ArchDiagram.svg('g', {class: 'ad-frame', 'data-id': g.id}) as SVGGElement;

            fr.style.setProperty('--c', colorOf.get(g.id)!);
            fr.append(
                ArchDiagram.svg('rect', {x: r.x, y: r.y, width: r.w, height: r.h, rx: 9}),
                Object.assign(ArchDiagram.svg('text', {x: r.x + 9, y: r.y + 15}), {textContent: g.label.toUpperCase()})
            );
            this.back.appendChild(fr);
            this.frameEls.set(g.id, fr);
        }

        // edges
        const nodeGroup: Record<string, string | undefined> = {};

        for (const n of this.data.nodes) {
            nodeGroup[n.id] = n.group;
        }

        const routes = ArchRouter.route({
            nodes: L.nodes, groups: L.groups, nodeGroup,
            edges: this.data.edges.map((e, i) => ({id: this.edgeIds[i]!, from: e.from, to: e.to}))
        }, this.opts.route);

        this.routes = new Map(routes.map((r) => [r.id, r]));
        this.labelSpots.clear();

        const avoid: ArchRect[] = Object.values(L.nodes).map((r) => ({x: r.x - 2, y: r.y - 2, w: r.w + 4, h: r.h + 4}));

        for (const g of groups) {
            const r = L.groups[g.id];

            if (r) {
                avoid.push({x: r.x, y: r.y, w: Math.min(r.w, g.label.length * 6.2 + 20), h: 22});
            }
        }
        this.data.edges.forEach((e, i) => {
            const id = this.edgeIds[i]!, route = this.routes.get(id);

            if (route === undefined) {
                return;
            }

            const g = ArchDiagram.svg('g', {class: `ad-edge${e.style === 'dashed' ? ' ad-dashed' : ''}`, 'data-id': id}) as SVGGElement;
            const d = ArchRouter.path(route.points, 6);
            const pts = route.points;
            const tip = pts[pts.length - 1]!, before = pts[pts.length - 2] ?? pts[0]!;

            g.append(
                ArchDiagram.svg('path', {d}),
                ArchDiagram.svg('path', {class: 'ad-head', d: ArchDiagram.arrow(before, tip, 6.5, 3.4)}),
                ArchDiagram.svg('path', {class: 'ad-hit', d})
            );
            if (e.label) {
                const w = e.label.length * 5.9 + 8, h = 13;
                const p = ArchLayout.labelAt(pts.slice(0, -1).length >= 2 ? pts : pts, w, h, avoid);

                avoid.push({x: p.x - w / 2, y: p.y - h / 2, w, h});
                this.labelSpots.set(id, p);

                // a plate in the colour of what lies underneath (page or group tint) hides the line between the words
                const under = groups.find((gr) => {
                    const r = L.groups[gr.id];

                    return r !== undefined && p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;
                });
                const plate = ArchDiagram.svg('rect', {class: `ad-plate${under ? ' ad-tinted' : ''}`, x: p.x - w / 2 + 2, y: p.y - 5.5, width: w - 4, height: 11, rx: 2});

                if (under) {
                    plate.style.setProperty('--c', colorOf.get(under.id)!);
                }
                g.append(plate, Object.assign(ArchDiagram.svg('text', {x: p.x, y: p.y}), {textContent: e.label}));
            }
            this.wires.appendChild(g);
            this.edgeEls.set(id, g);
        });

        for (const svg of [this.back, this.wires]) {
            svg.setAttribute('width', String(L.width));
            svg.setAttribute('height', String(L.height));
        }
        this.stage.style.width = `${L.width}px`;
        this.stage.style.height = `${L.height}px`;
        this.paintState();
    }

    private measure(n: ArchNode, el: HTMLDivElement): {w: number; h: number} {
        if (n.kind === 'actor') {
            const d = Math.max(46, Math.min(64, n.label.length * 4.2 + 22));

            return {w: d, h: d};
        }

        // offset sizes (unscaled by the stage transform) at the card's natural width
        el.style.width = 'max-content';
        if (el.offsetWidth > 0 && el.offsetHeight > 0) {
            return {w: Math.ceil(el.offsetWidth) + 1, h: Math.ceil(el.offsetHeight)};
        }

        // no layout engine (tests): estimate from the text
        const words = n.label.split(' ');
        const lines: string[] = [];

        for (const w of words) {
            const last = lines[lines.length - 1];

            if (last !== undefined && (last + ' ' + w).length * 6.4 <= 150) {
                lines[lines.length - 1] = `${last} ${w}`;
            } else {
                lines.push(w);
            }
        }

        const text = Math.max(...lines.map((l) => l.length * 6.4), Math.min(150, (n.file?.length ?? 0) * 5.8));

        return {w: Math.ceil(Math.max(70, text + 20)), h: Math.ceil(lines.length * 14 + (n.file ? 16 : 0) + 16)};
    }

    private paintState(): void {
        const hotNodes = new Set<string>();

        if (this.hovered?.kind === 'node') {
            hotNodes.add(this.hovered.id);
        }
        if (this.selected !== null) {
            hotNodes.add(this.selected);
        }
        this.data.edges.forEach((e, i) => {
            const id = this.edgeIds[i]!, el = this.edgeEls.get(id);

            if (!el) {
                return;
            }

            const hot = hotNodes.has(e.from) || hotNodes.has(e.to) || (this.hovered?.kind === 'edge' && this.hovered.id === id);

            el.classList.toggle('ad-hot', hot);
            el.classList.toggle('ad-dim', this.lit !== null && !this.lit.has(id) && !hot);
            el.classList.toggle('ad-flow', this.traced.has(id));
            if (hot) {
                this.wires.appendChild(el);   // on top
            }
        });
        for (const [id, el] of this.nodeEls) {
            el.classList.toggle('ad-selected', id === this.selected);
            el.classList.toggle('ad-dim', this.lit !== null && !this.lit.has(id) && id !== this.selected);
            el.classList.toggle('ad-lit', this.hovered?.kind === 'edge' && this.edgeTouches(this.hovered.id, id));
        }
        for (const [gid, el] of this.frameEls) {
            const members = this.data.nodes.filter((n) => n.group === gid).map((n) => n.id);

            el.classList.toggle('ad-dim', this.lit !== null && !members.some((m) => this.lit!.has(m)));
        }
    }

    private edgeTouches(edgeId: string, nodeId: string): boolean {
        const e = this.getEdge(edgeId);

        return e !== null && (e.from === nodeId || e.to === nodeId);
    }

    // ── input ──

    private bindInput(): void {
        const root = this.element;

        root.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) {
                return;
            }
            this.drag = {x: e.clientX, y: e.clientY, id: e.pointerId, moved: false};
        });
        root.addEventListener('pointermove', (e) => {
            if (this.drag !== null) {
                const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;

                if (!this.drag.moved && Math.hypot(dx, dy) > 3) {
                    this.drag.moved = true;
                    root.classList.add('ad-panning');
                    try {
                        root.setPointerCapture(this.drag.id);
                    } catch {
                        // synthetic events
                    }
                }
                if (this.drag.moved) {
                    this.camera.panBy(dx, dy);
                    this.drag.x = e.clientX;
                    this.drag.y = e.clientY;
                    this.userMoved = true;
                    this.applyCamera();

                    return;
                }
            }
            this.pointerHover(e);
        });
        root.addEventListener('pointerleave', () => this.setHover(null, 0, 0));
        const end = (e: PointerEvent): void => {
            const d = this.drag;

            this.drag = null;
            root.classList.remove('ad-panning');
            if (d !== null && !d.moved) {
                this.click(e);
            }
        };

        root.addEventListener('pointerup', end);
        root.addEventListener('pointercancel', () => {
            this.drag = null;
            root.classList.remove('ad-panning');
        });
        root.addEventListener('wheel', (e) => {
            const zoom = this.opts.wheel === 'always' || (this.opts.wheel === 'ctrl' && (e.ctrlKey || e.metaKey));

            if (!zoom) {
                return;
            }
            e.preventDefault();

            const r = root.getBoundingClientRect();

            this.camera.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0022)));
            this.userMoved = true;
            this.applyCamera();
        }, {passive: false});
        root.addEventListener('dblclick', (e) => {
            if (this.hitAt(e) === null) {
                this.fit(300);
            }
        });
    }

    private hitAt(e: {clientX: number; clientY: number; target: EventTarget | null}): ArchHit | null {
        let t = (typeof document !== 'undefined' && document.elementFromPoint ? document.elementFromPoint(e.clientX, e.clientY) : null) ?? (e.target as Element | null);

        if (!(t instanceof Element) || !this.element.contains(t)) {
            t = e.target as Element | null;
        }
        if (!(t instanceof Element)) {
            return null;
        }

        const node = t.closest('.ad-node') as HTMLElement | null;

        if (node?.dataset.id) {
            return {kind: 'node', id: node.dataset.id};
        }

        const edge = t.closest('.ad-edge');

        return edge?.getAttribute('data-id') ? {kind: 'edge', id: edge.getAttribute('data-id')!} : null;
    }

    private pointerHover(e: PointerEvent): void {
        const r = this.element.getBoundingClientRect();

        this.setHover(this.hitAt(e), e.clientX - r.left, e.clientY - r.top);
    }

    private setHover(hit: ArchHit | null, x: number, y: number): void {
        const same = hit === null ? this.hovered === null : this.hovered !== null && this.hovered.kind === hit.kind && this.hovered.id === hit.id;

        if (same) {
            return;
        }

        const prev = this.hovered;

        this.hovered = hit;
        this.paintState();
        if (prev?.kind === 'node' || hit?.kind === 'node') {
            this.events.emit('nodeHover', hit?.kind === 'node' ? {id: hit.id, x, y} : null);
        }
        if (prev?.kind === 'edge' || hit?.kind === 'edge') {
            this.events.emit('edgeHover', hit?.kind === 'edge' ? {id: hit.id, x, y} : null);
        }
    }

    private click(e: PointerEvent): void {
        const hit = this.hitAt(e);

        if (hit?.kind === 'node') {
            const node = this.getNode(hit.id)!;

            this.select(hit.id);
            this.events.emit('nodeClick', {id: hit.id, node});
        } else if (hit?.kind === 'edge') {
            this.events.emit('edgeClick', {id: hit.id, edge: this.getEdge(hit.id)!});
        } else {
            this.select(null);
        }
    }

    // ── camera ──

    private viewSize(): {w: number; h: number} {
        const r = this.element.getBoundingClientRect();

        return {w: r.width, h: r.height};
    }

    private fitScale(w: number, h: number): number {
        const L = this.layoutResult, p = this.opts.padding;
        const sw = (w - 2 * p) / Math.max(1, L.width);
        const sh = this.opts.autoHeight ? Infinity : (h - p - this.opts.padTop) / Math.max(1, L.height);

        return Math.max(this.opts.minScale, Math.min(this.opts.maxFitScale, sw, sh));
    }

    private onResize(force = false): void {
        if (this.destroyed) {
            return;
        }
        if (this.opts.autoHeight) {
            const w = this.element.getBoundingClientRect().width;

            if (!force && Math.abs(w - this.lastWidth) < 0.5) {
                return;
            }
            this.lastWidth = w;

            const s = this.fitScale(w, 0);

            this.element.style.height = `${Math.ceil(this.layoutResult.height * s + this.opts.padding + this.opts.padTop)}px`;
        }
        if (!this.userMoved || force) {
            this.fit(0);
        }
    }

    private move(state: CameraState, ms: number): void {
        if (ms <= 0 || typeof requestAnimationFrame === 'undefined') {
            this.camera.setState(state);
            this.applyCamera();

            return;
        }
        this.camera.flyTo(state, ms);
        cancelAnimationFrame(this.raf);

        const tick = (now: number): void => {
            const more = this.camera.step(now);

            this.applyCamera();
            if (more && !this.destroyed) {
                this.raf = requestAnimationFrame(tick);
            }
        };

        this.raf = requestAnimationFrame(tick);
    }

    private applyCamera(): void {
        const st = this.camera.getState();

        this.stage.style.transform = `translate(${st.offsetX}px, ${st.offsetY}px) scale(${st.scale})`;
        this.events.emit('viewChange', st);
    }

    // ── statics ──

    /** Mermaid flowchart text of a diagram (groups as subgraphs, dashed edges as `-.->`). */
    public static toMermaid(data: ArchData): string {
        const q = (s: string): string => s.replace(/"/g, '#quot;');
        const id = (s: string): string => s.replace(/[^A-Za-z0-9_]/g, '_');
        const node = (n: ArchNode): string => (n.kind === 'actor'
            ? `${id(n.id)}(("${q(n.label)}"))`
            : `${id(n.id)}["${q(n.label)}${n.file ? `<br/><code>${q(n.file)}</code>` : ''}"]`);
        const lines = ['flowchart TD'];
        const groups: ArchGroup[] = data.groups ?? [];
        const grouped = new Set(groups.map((g) => g.id));

        for (const g of groups) {
            const members = data.nodes.filter((n) => n.group === g.id);

            if (members.length === 0) {
                continue;
            }
            lines.push(`    subgraph ${id(g.id)}["${q(g.label)}"]`);
            for (const n of members) {
                lines.push(`        ${node(n)}`);
            }
            lines.push('    end');
        }
        for (const n of data.nodes) {
            if (n.group === undefined || !grouped.has(n.group)) {
                lines.push(`    ${node(n)}`);
            }
        }
        for (const e of data.edges) {
            const arrow = e.style === 'dashed' ? '-.->' : '-->';

            lines.push(`    ${id(e.from)} ${arrow}${e.label ? `|"${q(e.label)}"|` : ''} ${id(e.to)}`);
        }

        return lines.join('\n');
    }

    /** Filled arrowhead path at `tip`, pointing away from `from`. */
    public static arrow(from: ArchPoint, tip: ArchPoint, len: number, half: number): string {
        const l = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
        const ux = (tip.x - from.x) / l, uy = (tip.y - from.y) / l;
        const bx = tip.x - ux * len, by = tip.y - uy * len;

        return `M${tip.x} ${tip.y} L${bx - uy * half} ${by + ux * half} L${bx + uy * half} ${by - ux * half}Z`;
    }

    private static svg(tag: string, attrs: Record<string, string | number> = {}): SVGElement {
        const el = document.createElementNS('http://www.w3.org/2000/svg', tag);

        for (const [k, v] of Object.entries(attrs)) {
            el.setAttribute(k, String(v));
        }

        return el;
    }

    private static copy(d: ArchData): ArchData {
        return {
            ...(d.groups ? {groups: d.groups.map((g) => ({...g}))} : {}),
            nodes: d.nodes.map((n) => ({...n, ...(n.data ? {data: {...n.data}} : {})})),
            edges: d.edges.map((e) => ({...e}))
        };
    }
}
