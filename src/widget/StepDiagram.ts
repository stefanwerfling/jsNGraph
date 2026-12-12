import { HandoffLayout } from './HandoffLayout';
import { StepDiagramGeometry, StepPoint, StepRect, StepSide } from './StepDiagramGeometry';
import { Widget, WidgetDom } from './WidgetBase';

/** A box on the board (board px; the board scales to the container width). */
export interface StepNode {
    id: string;
    x: number;
    y: number;
    w: number;
    h: number;
    label: string;
    /** Small caps line above the label. */
    kicker?: string;
    /** Line under the label. */
    sub?: string;
    group?: string;
    /** Accent of this box when lit (any CSS colour). */
    color?: string;
    /** A row of cells under the text (e.g. "turns recorded"), filled by steps. */
    cells?: number;
    cellLabel?: string;
    /** Smaller text and no frame: a plain label on the board. */
    plain?: boolean;
}

/** A frame around boxes; without x/y/w/h it wraps its members. */
export interface StepGroup {
    id: string;
    label?: string;
    dashed?: boolean;
    color?: string;
    x?: number;
    y?: number;
    w?: number;
    h?: number;
    /** Space around the members (default 12). */
    padding?: number;
}

export interface StepEdge {
    id: string;
    from: string;
    to: string;
    label?: string;
    fromSide?: StepSide;
    toSide?: StepSide;
    fromAt?: number;
    toAt?: number;
    via?: StepPoint[];
    /** Where the label sits along the route (0…1, default 0.5). */
    labelAt?: number;
    /** 'end' (default), 'both' or 'none'. */
    arrow?: 'end' | 'both' | 'none';
    dashed?: boolean;
}

export interface StepItem {
    title: string;
    text: string;
    /** Boxes lit in this step. */
    nodes?: string[];
    /** Edges lit (a dot travels along them). */
    edges?: string[];
    /** Callout position: a node id (below it, or above when there is no room) or board coords of its top-left corner. */
    at?: string | StepPoint;
    /** Cell fill per node from this step on (until a later step changes it). */
    cells?: Record<string, number>;
    /** Time on this step while playing (ms, default `interval`). */
    hold?: number;
}

/** A variant swaps the `{key}` placeholders in every text (labels, edges, steps). */
export interface StepVariant {
    id: string;
    label: string;
    vars: Record<string, string>;
}

export interface StepDiagramData {
    /** Board size in px (the board scales to fit the width). */
    width: number;
    height: number;
    nodes: StepNode[];
    groups?: StepGroup[];
    edges?: StepEdge[];
    steps: StepItem[];
    variants?: StepVariant[];
    /** Text before the variant pills (e.g. "Harness"). */
    variantLabel?: string;
}

export type StepDiagramStyleVar = 'surface' | 'surface2' | 'ink' | 'muted' | 'hair' | 'edge' | 'accent' | 'accent2';

export interface StepDiagramOptions {
    data?: StepDiagramData;
    theme?: 'auto' | 'light' | 'dark';
    /** Start playing (default true; playback waits while the diagram is off-screen). */
    autoplay?: boolean;
    /** Default time per step in ms (default 3600). */
    interval?: number;
    /** Back to the first step after the last (default true). */
    loop?: boolean;
    /** Width of the callout in board px (default 270). */
    calloutWidth?: number;
    /** Never scale the board above 1 (default true). */
    maxScale?: number;
    /** Control texts. */
    texts?: Partial<{play: string; pause: string; back: string; next: string; step: string}>;
    ariaLabel?: string;
}

export interface StepDiagramEvents extends Record<string, unknown> {
    step: {index: number; step: StepItem};
    variantChange: string;
    nodeClick: {id: string; node: StepNode};
    playChange: boolean;
}

interface NodeView {
    el: HTMLDivElement;
    kicker: HTMLDivElement;
    label: HTMLDivElement;
    sub: HTMLDivElement;
    cells: HTMLSpanElement[];
    cellText: HTMLSpanElement | null;
}

interface EdgeView {
    g: SVGGElement;
    line: SVGPathElement;
    dot: SVGCircleElement;
    motion: SVGAnimateMotionElement;
    label: SVGTextElement | null;
    labelBg: SVGRectElement | null;
}

/**
 * Step-through architecture diagram: boxes in (dashed) group frames joined by
 * labelled orthogonal arrows, and a list of steps that each light some boxes
 * and arrows (a dot travels the lit arrows), fill a row of cells and explain
 * themselves in a callout. Pause / Back / Next and "Step n of m" above it,
 * optional variant pills that swap `{placeholders}` in every text (the same
 * path, another harness). Plays on its own while visible; ←/→ step.
 * DOM + one SVG on a fixed-size board scaled to the container width.
 */
export class StepDiagram extends Widget<StepDiagramEvents, StepDiagramStyleVar> {

    private static readonly TEXTS = {play: 'Play', pause: 'Pause', back: '‹ Back', next: 'Next ›', step: 'Step {n} of {m}'};

    private data: StepDiagramData = {width: 600, height: 300, nodes: [], steps: []};
    private readonly interval: number;
    private readonly loop: boolean;
    private readonly calloutWidth: number;
    private readonly maxScale: number;
    private readonly texts: typeof StepDiagram.TEXTS;
    private index = 0;
    private variant: string | null = null;
    private wantPlay: boolean;
    private visible = true;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private observer: IntersectionObserver | null = null;
    private nodeViews = new Map<string, NodeView>();
    private edgeViews = new Map<string, EdgeView>();
    private groupLabels: {el: SVGTextElement; text: string}[] = [];

    private readonly playBtn: HTMLButtonElement;
    private readonly backBtn: HTMLButtonElement;
    private readonly nextBtn: HTMLButtonElement;
    private readonly counter: HTMLSpanElement;
    private readonly variantBox: HTMLDivElement;
    private readonly stage: HTMLDivElement;
    private readonly board: HTMLDivElement;
    private readonly svg: SVGSVGElement;
    private readonly callout: HTMLDivElement;
    private readonly calloutHead: HTMLDivElement;
    private readonly calloutText: HTMLDivElement;

    public constructor(container: HTMLElement, options: StepDiagramOptions = {}) {
        StepDiagramStyles.ensure();
        super(container, '', {theme: options.theme, ariaLabel: options.ariaLabel}, 'sd');
        this.interval = options.interval ?? 3600;
        this.loop = options.loop ?? true;
        this.calloutWidth = options.calloutWidth ?? 270;
        this.maxScale = options.maxScale ?? 1;
        this.texts = {...StepDiagram.TEXTS, ...options.texts};
        this.wantPlay = options.autoplay ?? true;
        this.root.tabIndex = 0;

        const bar = this.root.appendChild(document.createElement('div'));
        bar.className = 'sd-bar';
        this.playBtn = StepDiagram.button(bar, '', () => this.playing ? this.pause() : this.play());
        this.backBtn = StepDiagram.button(bar, this.texts.back, () => this.stepBy(-1));
        this.nextBtn = StepDiagram.button(bar, this.texts.next, () => this.stepBy(1));
        this.counter = bar.appendChild(document.createElement('span'));
        this.counter.className = 'sd-count';
        const space = bar.appendChild(document.createElement('span'));
        space.className = 'sd-space';
        this.variantBox = bar.appendChild(document.createElement('div'));
        this.variantBox.className = 'sd-variants';

        this.stage = this.root.appendChild(document.createElement('div'));
        this.stage.className = 'sd-stage';
        this.board = this.stage.appendChild(document.createElement('div'));
        this.board.className = 'sd-board';
        this.svg = this.board.appendChild(WidgetDom.svg('svg', {class: 'sd-svg'}));
        this.callout = this.board.appendChild(document.createElement('div'));
        this.callout.className = 'sd-callout';
        this.calloutHead = this.callout.appendChild(document.createElement('div'));
        this.calloutHead.className = 'sd-callout-head';
        this.calloutText = this.callout.appendChild(document.createElement('div'));
        this.calloutText.className = 'sd-callout-text';

        this.root.addEventListener('keydown', this.onKey);
        this.board.addEventListener('click', this.onClick);
        this.watchWidth((w) => this.fit(w));
        if (typeof IntersectionObserver !== 'undefined') {
            this.observer = new IntersectionObserver((entries) => {
                this.visible = entries.some((e) => e.isIntersecting);
                this.schedule();
            });
            this.observer.observe(this.root);
        }
        if (options.data !== undefined) {
            this.setData(options.data);
        } else {
            this.syncControls();
        }
    }

    /** True while the steps advance on their own (also while waiting off-screen). */
    public get playing(): boolean {
        return this.wantPlay;
    }

    public setData(data: StepDiagramData): this {
        this.data = StepDiagram.copy(data);
        const ids = (this.data.variants ?? []).map((v) => v.id);
        if (this.variant === null || !ids.includes(this.variant)) {
            this.variant = ids[0] ?? null;
        }
        this.index = Math.min(this.index, Math.max(0, this.data.steps.length - 1));
        this.build();
        this.fit(this.root.clientWidth);
        this.show(false);

        return this;
    }

    public getData(): StepDiagramData {
        return StepDiagram.copy(this.data);
    }

    public getIndex(): number {
        return this.index;
    }

    public getStep(): StepItem | null {
        const s = this.data.steps[this.index];

        return s === undefined ? null : JSON.parse(JSON.stringify(s)) as StepItem;
    }

    public getVariant(): string | null {
        return this.variant;
    }

    public goTo(index: number): this {
        const n = this.data.steps.length;
        if (n === 0) {
            return this;
        }
        this.index = Math.max(0, Math.min(n - 1, Math.round(index)));
        this.show(true);

        return this;
    }

    public next(): this {
        return this.stepBy(1);
    }

    public prev(): this {
        return this.stepBy(-1);
    }

    public play(): this {
        if (!this.wantPlay) {
            this.wantPlay = true;
            if (!this.loop && this.index >= this.data.steps.length - 1) {
                this.goTo(0);
            }
            this.events.emit('playChange', true);
        }
        this.schedule();
        this.syncControls();

        return this;
    }

    public pause(): this {
        if (this.wantPlay) {
            this.wantPlay = false;
            this.events.emit('playChange', false);
        }
        this.schedule();
        this.syncControls();

        return this;
    }

    public setVariant(id: string): this {
        if (id === this.variant || !(this.data.variants ?? []).some((v) => v.id === id)) {
            return this;
        }
        this.variant = id;
        this.applyTexts();
        this.show(false);
        this.events.emit('variantChange', id);

        return this;
    }

    public destroy(): void {
        if (this.timer !== null) {
            clearTimeout(this.timer);
        }
        this.observer?.disconnect();
        this.root.removeEventListener('keydown', this.onKey);
        super.destroy();
    }

    private stepBy(d: number): this {
        const n = this.data.steps.length;
        if (n === 0) {
            return this;
        }
        let i = this.index + d;
        if (i >= n) {
            i = this.loop ? 0 : n - 1;
        } else if (i < 0) {
            i = this.loop ? n - 1 : 0;
        }
        this.index = i;
        this.show(true);

        return this;
    }

    private vars(): Record<string, string> {
        return (this.data.variants ?? []).find((v) => v.id === this.variant)?.vars ?? {};
    }

    private text(s: string | undefined): string {
        return s === undefined ? '' : StepDiagramGeometry.fill(s, this.vars());
    }

    private rectOf(id: string): StepRect | null {
        const n = this.data.nodes.find((m) => m.id === id);

        return n === undefined ? null : {x: n.x, y: n.y, w: n.w, h: n.h};
    }

    private build(): void {
        const d = this.data;
        this.board.style.width = `${d.width}px`;
        this.board.style.height = `${d.height}px`;
        WidgetDom.setAttrs(this.svg, {viewBox: `0 0 ${d.width} ${d.height}`, width: d.width, height: d.height});
        this.svg.replaceChildren();
        this.board.querySelectorAll('.sd-node').forEach((e) => e.remove());
        this.nodeViews.clear();
        this.edgeViews.clear();
        this.groupLabels = [];

        const groupLayer = this.svg.appendChild(WidgetDom.svg('g', {class: 'sd-groups'}));
        const edgeLayer = this.svg.appendChild(WidgetDom.svg('g', {class: 'sd-edges'}));

        for (const g of d.groups ?? []) {
            const members = d.nodes.filter((n) => n.group === g.id);
            const r = g.x !== undefined && g.y !== undefined && g.w !== undefined && g.h !== undefined
                ? {x: g.x, y: g.y, w: g.w, h: g.h}
                : StepDiagramGeometry.frame(members, g.padding ?? 12, g.label !== undefined ? 14 : 0);
            if (r === null) {
                continue;
            }
            const el = groupLayer.appendChild(WidgetDom.svg('g', {class: `sd-group${g.dashed === true ? ' is-dashed' : ''}`}));
            if (g.color !== undefined) {
                el.style.setProperty('--sd-group', g.color);
            }
            el.appendChild(WidgetDom.svg('rect', {x: r.x, y: r.y, width: r.w, height: r.h, rx: 10}));
            if (g.label !== undefined) {
                const t = el.appendChild(WidgetDom.svg('text', {x: r.x + 12, y: r.y + 15, class: 'sd-group-label'}));
                this.groupLabels.push({el: t, text: g.label});
            }
        }

        for (const e of d.edges ?? []) {
            const a = this.rectOf(e.from), b = this.rectOf(e.to);
            if (a === null || b === null) {
                continue;
            }
            const route = StepDiagramGeometry.route(a, b, e);
            const arrow = e.arrow ?? 'end';
            let pts = route;
            let headEnd = '', headStart = '';
            if (arrow !== 'none') {
                const end = HandoffLayout.arrow(pts, 7);
                pts = end.points;
                headEnd = end.head;
            }
            if (arrow === 'both') {
                const start = HandoffLayout.arrow([...pts].reverse(), 7);
                pts = start.points.reverse();
                headStart = start.head;
            }
            const g = edgeLayer.appendChild(WidgetDom.svg('g', {class: `sd-edge${e.dashed === true ? ' is-dashed' : ''}`, 'data-edge': e.id}));
            const dPath = HandoffLayout.path(pts, 6);
            const line = g.appendChild(WidgetDom.svg('path', {d: dPath, class: 'sd-line'}));
            for (const h of [headEnd, headStart]) {
                if (h !== '') {
                    g.appendChild(WidgetDom.svg('path', {d: h, class: 'sd-head'}));
                }
            }
            const dot = g.appendChild(WidgetDom.svg('circle', {r: 4, class: 'sd-dot'}));
            const motion = dot.appendChild(WidgetDom.svg('animateMotion', {path: HandoffLayout.path(route, 6),
                dur: `${Math.max(0.7, HandoffLayout.measure(route) / 160).toFixed(2)}s`, repeatCount: 'indefinite'}));
            let label: SVGTextElement | null = null, labelBg: SVGRectElement | null = null;
            if (e.label !== undefined) {
                const at = StepDiagramGeometry.along(route, e.labelAt ?? 0.5);
                labelBg = g.appendChild(WidgetDom.svg('rect', {class: 'sd-label-bg', rx: 3}));
                label = g.appendChild(WidgetDom.svg('text', {class: 'sd-label', x: at.x + (at.vertical ? 8 : 0),
                    y: at.y + (at.vertical ? 0 : -8), 'text-anchor': at.vertical ? 'start' : 'middle'}));
            }
            this.edgeViews.set(e.id, {g, line, dot, motion: motion as SVGAnimateMotionElement, label, labelBg});
        }

        for (const n of d.nodes) {
            const el = this.board.insertBefore(document.createElement('div'), this.callout);
            el.className = `sd-node${n.plain === true ? ' is-plain' : ''}`;
            el.dataset.node = n.id;
            Object.assign(el.style, {left: `${n.x}px`, top: `${n.y}px`, width: `${n.w}px`, height: `${n.h}px`});
            if (n.color !== undefined) {
                el.style.setProperty('--sd-node', n.color);
            }
            const kicker = el.appendChild(document.createElement('div'));
            kicker.className = 'sd-kicker';
            const label = el.appendChild(document.createElement('div'));
            label.className = 'sd-name';
            const sub = el.appendChild(document.createElement('div'));
            sub.className = 'sd-sub';
            const cells: HTMLSpanElement[] = [];
            let cellText: HTMLSpanElement | null = null;
            if (n.cells !== undefined && n.cells > 0) {
                const row = el.appendChild(document.createElement('div'));
                row.className = 'sd-cells';
                for (let i = 0; i < n.cells; i++) {
                    const c = row.appendChild(document.createElement('span'));
                    c.className = 'sd-cell';
                    cells.push(c);
                }
                cellText = row.appendChild(document.createElement('span'));
                cellText.className = 'sd-cell-text';
            }
            this.nodeViews.set(n.id, {el, kicker, label, sub, cells, cellText});
        }
        this.applyTexts();
        this.renderVariants();
    }

    private applyTexts(): void {
        for (const n of this.data.nodes) {
            const v = this.nodeViews.get(n.id);
            if (v === undefined) {
                continue;
            }
            v.kicker.textContent = this.text(n.kicker);
            v.kicker.hidden = n.kicker === undefined;
            v.label.textContent = this.text(n.label);
            v.sub.textContent = this.text(n.sub);
            v.sub.hidden = n.sub === undefined;
        }
        for (const g of this.groupLabels) {
            g.el.textContent = this.text(g.text);
        }
        for (const e of this.data.edges ?? []) {
            const v = this.edgeViews.get(e.id);
            if (v?.label === null || v?.label === undefined || v.labelBg === null) {
                continue;
            }
            const t = this.text(e.label);
            v.label.textContent = t;
            // label background from an estimate (no layout in tests); 6 px per character at 10.5 px
            const w = t.length * 6 + 8;
            const x = Number(v.label.getAttribute('x'));
            const y = Number(v.label.getAttribute('y'));
            const start = v.label.getAttribute('text-anchor') === 'start';
            WidgetDom.setAttrs(v.labelBg, {x: start ? x - 4 : x - w / 2, y: y - 9, width: w, height: 13});
        }
        this.variantBox.querySelectorAll<HTMLButtonElement>('.sd-pill').forEach((b) => {
            b.classList.toggle('is-on', b.dataset.variant === this.variant);
        });
    }

    private renderVariants(): void {
        this.variantBox.replaceChildren();
        const vs = this.data.variants ?? [];
        if (vs.length === 0) {
            return;
        }
        if (this.data.variantLabel !== undefined) {
            const l = this.variantBox.appendChild(document.createElement('span'));
            l.className = 'sd-variant-label';
            l.textContent = this.data.variantLabel;
        }
        for (const v of vs) {
            const b = StepDiagram.button(this.variantBox, v.label, () => this.setVariant(v.id));
            b.classList.add('sd-pill');
            b.dataset.variant = v.id;
            b.classList.toggle('is-on', v.id === this.variant);
        }
    }

    private fit(width: number): void {
        const w = width > 0 ? width : this.data.width;
        const k = Math.min(this.maxScale, w / this.data.width);
        this.board.style.transform = `scale(${k})`;
        this.stage.style.height = `${Math.ceil(this.data.height * k)}px`;
    }

    private show(emit: boolean): void {
        const step = this.data.steps[this.index];
        const nodes = new Set(step?.nodes ?? []);
        const edges = new Set(step?.edges ?? []);
        for (const [id, v] of this.nodeViews) {
            v.el.classList.toggle('is-on', nodes.has(id));
        }
        for (const [id, v] of this.edgeViews) {
            const on = edges.has(id);
            v.g.classList.toggle('is-on', on);
            if (on) {
                // restart the dot from the start of its route
                (v.motion as unknown as {beginElement?: () => void}).beginElement?.();
            }
        }
        // cells: the latest setting at or before this step
        for (const n of this.data.nodes) {
            const v = this.nodeViews.get(n.id);
            if (v === undefined || v.cells.length === 0) {
                continue;
            }
            let fill = 0;
            for (let i = 0; i <= this.index; i++) {
                const c = this.data.steps[i]?.cells?.[n.id];
                if (c !== undefined) {
                    fill = c;
                }
            }
            v.cells.forEach((c, i) => c.classList.toggle('is-full', i < fill));
            if (v.cellText !== null) {
                v.cellText.textContent = `${fill} of ${v.cells.length}${n.cellLabel !== undefined ? ` ${this.text(n.cellLabel)}` : ''}`;
            }
        }
        if (step !== undefined) {
            this.calloutHead.textContent = `Step ${this.index + 1} · ${this.text(step.title)}`;
            this.calloutText.textContent = this.text(step.text);
            this.callout.hidden = false;
            this.placeCallout(step);
        } else {
            this.callout.hidden = true;
        }
        this.syncControls();
        this.schedule();
        if (emit && step !== undefined) {
            this.events.emit('step', {index: this.index, step: JSON.parse(JSON.stringify(step)) as StepItem});
        }
    }

    private placeCallout(step: StepItem): void {
        const w = this.calloutWidth;
        const d = this.data;
        let x = (d.width - w) / 2, y = 12;
        if (typeof step.at === 'object') {
            x = step.at.x;
            y = step.at.y;
        } else if (typeof step.at === 'string') {
            const r = this.rectOf(step.at);
            if (r !== null) {
                x = r.x + r.w / 2 - w / 2;
                // below the box when roughly 90 px fit, else above
                y = r.y + r.h + 12 + 90 <= d.height ? r.y + r.h + 12 : r.y - 12 - 90;
            }
        }
        x = Math.max(4, Math.min(d.width - w - 4, x));
        y = Math.max(4, Math.min(d.height - 40, y));
        Object.assign(this.callout.style, {left: `${x}px`, top: `${y}px`, width: `${w}px`});
        // let it fade in again
        this.callout.classList.remove('is-in');
        void this.callout.offsetWidth;
        this.callout.classList.add('is-in');
    }

    private syncControls(): void {
        const n = this.data.steps.length;
        this.playBtn.textContent = this.wantPlay ? this.texts.pause : this.texts.play;
        this.playBtn.classList.toggle('is-on', this.wantPlay);
        this.counter.textContent = n === 0 ? '' : this.texts.step.replace('{n}', String(this.index + 1)).replace('{m}', String(n));
        this.backBtn.disabled = n === 0 || (!this.loop && this.index === 0);
        this.nextBtn.disabled = n === 0 || (!this.loop && this.index === n - 1);
    }

    private schedule(): void {
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        const step = this.data.steps[this.index];
        if (!this.wantPlay || !this.visible || step === undefined || this.data.steps.length < 2) {
            return;
        }
        this.timer = setTimeout(() => {
            this.timer = null;
            if (!this.loop && this.index >= this.data.steps.length - 1) {
                this.pause();
                return;
            }
            this.stepBy(1);
        }, step.hold ?? this.interval);
    }

    private readonly onKey = (e: KeyboardEvent): void => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault();
            this.pause();
            this.stepBy(e.key === 'ArrowRight' ? 1 : -1);
        } else if (e.key === ' ' && e.target === this.root) {
            e.preventDefault();
            if (this.playing) {
                this.pause();
            } else {
                this.play();
            }
        }
    };

    private readonly onClick = (e: MouseEvent): void => {
        const el = (e.target as HTMLElement | null)?.closest?.('.sd-node') as HTMLElement | null;
        const id = el?.dataset.node;
        const node = this.data.nodes.find((n) => n.id === id);
        if (node !== undefined) {
            this.events.emit('nodeClick', {id: node.id, node: JSON.parse(JSON.stringify(node)) as StepNode});
        }
    };

    private static button(parent: HTMLElement, text: string, onClick: () => void): HTMLButtonElement {
        const b = parent.appendChild(document.createElement('button'));
        b.type = 'button';
        b.className = 'sd-btn';
        b.textContent = text;
        b.addEventListener('click', onClick);

        return b;
    }

    private static copy(d: StepDiagramData): StepDiagramData {
        return JSON.parse(JSON.stringify(d)) as StepDiagramData;
    }

}

/** Default look of `StepDiagram`, injected once: `:where()` rules over `--sd-*`. */
export class StepDiagramStyles {

    private static injected = false;

    public static ensure(): void {
        if (StepDiagramStyles.injected || typeof document === 'undefined') {
            return;
        }
        StepDiagramStyles.injected = true;
        const style = document.createElement('style');
        style.dataset.jsngraph = 'stepdiagram';
        style.textContent = StepDiagramStyles.css();
        document.head.appendChild(style);
    }

    public static css(): string {
        const light = '--sd-surface:#ffffff;--sd-surface2:#f7f8fa;--sd-ink:#1d2430;--sd-muted:#6b7480;--sd-hair:#e2e6eb;'
            + '--sd-edge:#9aa3ae;--sd-accent:#8b7cf6;--sd-accent2:#4aa3b8';
        const dark = '--sd-surface:#14181f;--sd-surface2:#1b2029;--sd-ink:#e7ebf1;--sd-muted:#939cab;--sd-hair:#2b323d;'
            + '--sd-edge:#5c6676;--sd-accent:#a598ff;--sd-accent2:#5cc0d6';
        const mono = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';

        return [
            `:where(.sd-root){${light};color:var(--sd-ink);font-family:inherit;font-size:13px;outline:none}`,
            `:where(.sd-root[data-sd-theme="dark"]){${dark}}`,
            `@media (prefers-color-scheme:dark){:where(.sd-root[data-sd-theme="auto"]){${dark}}}`,
            ':where(.sd-bar){display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:10px}',
            ':where(.sd-btn){font:inherit;font-size:12.5px;color:var(--sd-muted);background:var(--sd-surface);border:1px solid var(--sd-hair);'
                + 'border-radius:999px;padding:4px 12px;cursor:pointer}',
            ':where(.sd-btn:hover:not(:disabled)){color:var(--sd-ink);border-color:var(--sd-edge)}',
            ':where(.sd-btn:disabled){opacity:.45;cursor:default}',
            ':where(.sd-btn.sd-pill.is-on){color:var(--sd-ink);border-color:var(--sd-ink);font-weight:600}',
            ':where(.sd-count){color:var(--sd-muted);font-size:12.5px;margin-left:4px;font-variant-numeric:tabular-nums}',
            ':where(.sd-space){flex:1}',
            ':where(.sd-variants){display:flex;flex-wrap:wrap;align-items:center;gap:6px}',
            ':where(.sd-variant-label){color:var(--sd-muted);font-size:12.5px;margin-right:2px}',
            ':where(.sd-stage){position:relative;overflow:hidden}',
            ':where(.sd-board){position:absolute;left:0;top:0;transform-origin:0 0}',
            ':where(.sd-svg){position:absolute;left:0;top:0;overflow:visible}',
            ':where(.sd-group rect){fill:color-mix(in srgb,var(--sd-group,var(--sd-accent2)) 4%,transparent);'
                + 'stroke:color-mix(in srgb,var(--sd-group,var(--sd-accent2)) 55%,var(--sd-hair));stroke-width:1.2}',
            ':where(.sd-group.is-dashed rect){fill:none;stroke:var(--sd-hair);stroke-dasharray:5 4}',
            `:where(.sd-group-label){font:10px ${mono};letter-spacing:.06em;fill:var(--sd-muted);text-transform:uppercase}`,
            ':where(.sd-line){fill:none;stroke:var(--sd-edge);stroke-width:1.1;transition:stroke .3s,stroke-width .3s}',
            ':where(.sd-edge.is-dashed .sd-line){stroke-dasharray:4 4}',
            ':where(.sd-head){fill:var(--sd-edge);transition:fill .3s}',
            ':where(.sd-edge.is-on .sd-line){stroke:var(--sd-accent);stroke-width:2}',
            ':where(.sd-edge.is-on .sd-head){fill:var(--sd-accent)}',
            ':where(.sd-dot){fill:var(--sd-accent);opacity:0;transition:opacity .2s}',
            ':where(.sd-edge.is-on .sd-dot){opacity:1}',
            ':where(.sd-label){font-size:10.5px;fill:var(--sd-ink);dominant-baseline:middle}',
            ':where(.sd-label-bg){fill:var(--sd-surface);opacity:.85}',
            ':where(.sd-node){position:absolute;box-sizing:border-box;padding:7px 10px;border:1.2px solid var(--sd-hair);border-radius:7px;'
                + 'background:var(--sd-surface2);overflow:hidden;transition:border-color .3s,background .3s,box-shadow .3s;cursor:default}',
            ':where(.sd-node.is-on){border-color:var(--sd-node,var(--sd-accent));background:color-mix(in srgb,var(--sd-node,var(--sd-accent)) 9%,'
                + 'var(--sd-surface));box-shadow:0 0 0 3px color-mix(in srgb,var(--sd-node,var(--sd-accent)) 16%,transparent)}',
            ':where(.sd-node.is-plain){border:0;background:none;padding:0;box-shadow:none}',
            `:where(.sd-kicker){font:9.5px ${mono};letter-spacing:.07em;text-transform:uppercase;color:var(--sd-muted);margin-bottom:2px}`,
            ':where(.sd-name){font-weight:650;font-size:13px;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            ':where(.sd-sub){font-size:11px;color:var(--sd-muted);line-height:1.3;margin-top:1px}',
            ':where(.sd-cells){display:flex;align-items:center;gap:3px;margin-top:5px}',
            ':where(.sd-cell){width:22px;height:7px;border:1px solid var(--sd-hair);border-radius:2px;background:var(--sd-surface);'
                + 'transition:background .3s,border-color .3s}',
            ':where(.sd-cell.is-full){background:var(--sd-node,var(--sd-accent));border-color:var(--sd-node,var(--sd-accent))}',
            `:where(.sd-cell-text){font:9.5px ${mono};color:var(--sd-muted);margin-left:5px;white-space:nowrap}`,
            ':where(.sd-callout){position:absolute;box-sizing:border-box;padding:9px 12px;border:1.2px solid color-mix(in srgb,var(--sd-accent) 55%,'
                + 'var(--sd-hair));border-radius:8px;background:var(--sd-surface);box-shadow:0 6px 22px rgba(30,40,60,.12);z-index:3;'
                + 'pointer-events:none}',
            ':where(.sd-callout.is-in){animation:sd-in .35s ease-out}',
            `:where(.sd-callout-head){font:600 9.5px ${mono};letter-spacing:.07em;text-transform:uppercase;color:var(--sd-accent);margin-bottom:4px}`,
            ':where(.sd-callout-text){font-size:12px;line-height:1.45}',
            '@keyframes sd-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}',
            '@media (prefers-reduced-motion:reduce){:where(.sd-callout.is-in){animation:none}:where(.sd-dot){display:none}}'
        ].join('');
    }

}
