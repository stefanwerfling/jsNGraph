import { Color } from '../util/Color';
import { Camera } from '../view/Camera';
import { ChartSurface } from './ChartSurface';
import { ChartThemeTokens } from './ChartTheme';
import { CirclePack } from './CirclePack';

export interface PackGraphItem {
    id: string;
    label: string;
    /** Containing item; none = a top-level group under the hub. */
    parent?: string;
    /** Fixed colour (otherwise topics take palette colours per group, items inherit). */
    color?: string;
    /** Leaf size factor (default 1, radius ∝ √size). */
    size?: number;
    /** Free data for the host (tooltip `format`, panels). */
    data?: Record<string, unknown>;
}

export interface PackGraphLink {
    from: string;
    to: string;
    label?: string;
}

export interface PackGraphData {
    /** Label of the root above the groups (default 'All'). */
    hub?: string;
    items: PackGraphItem[];
    links?: PackGraphLink[];
}

export type PackGraphKind = 'hub' | 'group' | 'topic' | 'note';

/** A placed item (world coordinates). */
export interface PackGraphNode {
    id: string;
    label: string;
    kind: Exclude<PackGraphKind, 'hub'>;
    depth: number;
    parent: string | null;
    /** Top-level group id. */
    group: string;
    color: string;
    /** A note directly in a group (no topic). */
    loose: boolean;
    x: number;
    y: number;
    r: number;
}

export interface PackGraphLayout {
    nodes: PackGraphNode[];
    hub: {x: number; y: number};
    bounds: {minX: number; minY: number; maxX: number; maxY: number};
}

export interface PackGraphOptions {
    data?: PackGraphData;
    /** Topic colours, assigned per group in order. */
    palette?: string[];
    /** Colour of notes outside any topic. */
    looseColor?: string;
    /** Colour of links between notes (default red). */
    linkColor?: string;
    /** Extra tooltip lines for an item. */
    format?: (item: Readonly<PackGraphItem>) => string[];
    showNotes?: boolean;
    showLinks?: boolean;
    theme?: 'dark' | 'light' | Partial<ChartThemeTokens>;
}

export interface PackGraphHover {
    kind: PackGraphKind;
    id: string;
    item: PackGraphItem | null;
    /** Labels from the group down to the item. */
    path: string[];
    /** Ids of notes linked to this one. */
    links: string[];
}

export interface PackGraphEvents extends Record<string, unknown> {
    hover: PackGraphHover | null;
    /** A note was clicked (null = cleared). */
    select: string | null;
    /** A group/topic was zoomed into (null = whole view). */
    focusChange: string | null;
}

/**
 * Knowledge base as nested circles: groups hang under one hub, topics are
 * circles packed inside their group (sub-topics inside topics), notes are
 * dots in their topic, and links between notes are thin curves across the
 * whole picture. Pan/zoom (wheel, drag, double-click resets), click a circle
 * to zoom into it, click a note to select it — its links and linked notes
 * light up; `highlight(ids)` for search. Labels appear as circles get big
 * enough to hold them.
 */
export class PackGraph extends ChartSurface<PackGraphEvents> {

    public static readonly PALETTE: ReadonlyArray<string> = Object.freeze([
        '#4fa3e0', '#e0644f', '#3fb39a', '#e9a23b', '#9b7be0', '#d65f9b', '#7cbf4a', '#5fc6d6'
    ]);

    private static readonly NOTE = 6;

    private items: PackGraphItem[] = [];
    private links: PackGraphLink[] = [];
    private hubLabel = 'All';
    private layout: PackGraphLayout = {nodes: [], hub: {x: 0, y: 0}, bounds: {minX: 0, minY: 0, maxX: 1, maxY: 1}};
    private byId = new Map<string, PackGraphNode>();
    private itemById = new Map<string, PackGraphItem>();
    private linksOfId = new Map<string, string[]>();
    private palette: string[];
    private looseColor: string;
    private linkColor: string;
    private format: ((item: Readonly<PackGraphItem>) => string[]) | null;
    private showNotes: boolean;
    private showLinks: boolean;
    private readonly camera = new Camera(0.05, 40);
    private userMoved = false;
    private fitSize = {w: 0, h: 0};
    private focused: string | null = null;
    private selected: string | null = null;
    private hover: {kind: PackGraphKind; id: string} | null = null;
    private searchIds: Set<string> | null = null;
    private pointer: {x: number; y: number} | null = null;
    private drag: {x: number; y: number; moved: boolean} | null = null;

    public constructor(container: HTMLElement, options: PackGraphOptions = {}) {
        super(container, options.theme ?? 'dark');
        this.palette = [...(options.palette ?? PackGraph.PALETTE)];
        this.looseColor = options.looseColor ?? '#9aa6bd';
        this.linkColor = options.linkColor ?? '#e5484d';
        this.format = options.format ?? null;
        this.showNotes = options.showNotes ?? true;
        this.showLinks = options.showLinks ?? true;
        this.canvas.style.cursor = 'grab';
        this.canvas.addEventListener('pointerdown', this.onDown);
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerup', this.onUp);
        this.canvas.addEventListener('pointercancel', this.onUp);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.canvas.addEventListener('wheel', this.onWheel, {passive: false});
        this.canvas.addEventListener('dblclick', this.onDblClick);
        if (options.data !== undefined) {
            this.setData(options.data);
        }
    }

    // ---- pure layout -----------------------------------------------------------------------------------------

    /** Place groups in a row under the hub, topics and notes packed inside them. */
    public static arrange(data: PackGraphData, palette: ReadonlyArray<string> = PackGraph.PALETTE,
        looseColor = '#9aa6bd'): PackGraphLayout {
        const ids = new Set(data.items.map((i) => i.id));
        const kids = new Map<string, PackGraphItem[]>();
        const roots: PackGraphItem[] = [];
        for (const item of data.items) {
            if (item.parent !== undefined && ids.has(item.parent) && item.parent !== item.id) {
                const list = kids.get(item.parent) ?? [];
                list.push(item);
                kids.set(item.parent, list);
            } else {
                roots.push(item);
            }
        }
        const nodes: PackGraphNode[] = [];
        const gap = 36;
        let x = 0;
        roots.forEach((root, gi) => {
            const packed = CirclePack.pack<PackGraphItem>(root, {
                children: (n) => kids.get(n.id) ?? [],
                radius: (n) => PackGraph.NOTE * Math.sqrt(Math.max(0.2, n.size ?? 1)),
                padding: (_n, depth) => depth === 0 ? 7 : 3.5,
                seed: gi + 1
            });
            const top = packed[0]!;
            const ox = x + top.r;
            const colorOf: string[] = [];
            let topicCount = 0;
            packed.forEach((p, i) => {
                const parent = p.parent >= 0 ? packed[p.parent]! : null;
                const leaf = p.leaf && p.depth > 0;
                let color: string;
                if (p.node.color !== undefined) {
                    color = p.node.color;
                } else if (p.depth === 0) {
                    color = looseColor;
                } else if (p.depth === 1 && !leaf) {
                    color = palette[topicCount++ % Math.max(1, palette.length)] ?? looseColor;
                } else {
                    color = colorOf[p.parent] ?? looseColor;
                }
                colorOf[i] = color;
                nodes.push({
                    id: p.node.id, label: p.node.label,
                    kind: p.depth === 0 ? 'group' : leaf ? 'note' : 'topic',
                    depth: p.depth + 1, parent: parent?.node.id ?? null, group: root.id, color,
                    loose: leaf && p.depth === 1,
                    x: ox + p.x, y: p.y, r: p.r
                });
            });
            x += top.r * 2 + gap;
        });
        let minX = 0, minY = 0, maxX = 1, maxY = 1;
        const groups = nodes.filter((n) => n.kind === 'group');
        if (groups.length > 0) {
            minX = Math.min(...groups.map((g) => g.x - g.r));
            maxX = Math.max(...groups.map((g) => g.x + g.r));
            minY = Math.min(...groups.map((g) => g.y - g.r));
            maxY = Math.max(...groups.map((g) => g.y + g.r));
        }
        const maxR = Math.max(1, ...groups.map((g) => g.r));
        const hub = {x: (minX + maxX) / 2, y: minY - Math.max(60, maxR * 0.55)};

        return {nodes, hub, bounds: {minX, minY: hub.y - 24, maxX, maxY: maxY + 28}};
    }

    // ---- public API ------------------------------------------------------------------------------------------

    public setData(data: PackGraphData): void {
        this.items = data.items.map((i) => ({...i, data: i.data !== undefined ? {...i.data} : undefined}));
        this.links = (data.links ?? []).map((l) => ({...l}));
        this.hubLabel = data.hub ?? 'All';
        this.layout = PackGraph.arrange({items: this.items, links: this.links}, this.palette, this.looseColor);
        this.byId = new Map(this.layout.nodes.map((n) => [n.id, n]));
        this.itemById = new Map(this.items.map((i) => [i.id, i]));
        this.linksOfId = new Map();
        for (const l of this.links) {
            if (this.byId.has(l.from) && this.byId.has(l.to)) {
                this.linksOfId.set(l.from, [...(this.linksOfId.get(l.from) ?? []), l.to]);
                this.linksOfId.set(l.to, [...(this.linksOfId.get(l.to) ?? []), l.from]);
            }
        }
        if (this.selected !== null && !this.byId.has(this.selected)) {
            this.selected = null;
        }
        if (this.focused !== null && !this.byId.has(this.focused)) {
            this.focused = null;
        }
        this.hover = null;
        this.userMoved = false;
        this.fitSize = {w: 0, h: 0};
        this.redraw();
    }

    public getLayout(): PackGraphLayout {
        return {nodes: this.layout.nodes.map((n) => ({...n})), hub: {...this.layout.hub}, bounds: {...this.layout.bounds}};
    }

    public getNode(id: string): PackGraphNode | null {
        const n = this.byId.get(id);

        return n !== undefined ? {...n} : null;
    }

    /** Labels from the group down to an item. */
    public pathOf(id: string): string[] {
        const out: string[] = [];
        let n = this.byId.get(id);
        while (n !== undefined) {
            out.unshift(n.label);
            n = n.parent !== null ? this.byId.get(n.parent) : undefined;
        }

        return out;
    }

    /** Ids of the notes linked to one. */
    public linksOf(id: string): string[] {
        return [...(this.linksOfId.get(id) ?? [])];
    }

    /** Ids whose label (or a string field of `data`) contains the text, case-insensitive. */
    public find(text: string): string[] {
        const q = text.trim().toLowerCase();
        if (q === '') {
            return [];
        }

        return this.items.filter((i) => i.label.toLowerCase().includes(q)
            || Object.values(i.data ?? {}).some((v) => typeof v === 'string' && v.toLowerCase().includes(q))).map((i) => i.id);
    }

    /** Select a note (null clears); fires `select`. */
    public select(id: string | null): void {
        const next = id !== null && this.byId.get(id)?.kind === 'note' ? id : null;
        if (next !== this.selected) {
            this.selected = next;
            this.events.emit('select', next);
        }
        this.redraw();
    }

    public getSelection(): string | null {
        return this.selected;
    }

    /** Light items (search hits) and dim the rest; null clears. */
    public highlight(ids: ReadonlyArray<string> | null): void {
        this.searchIds = ids === null ? null : new Set(ids.filter((id) => this.byId.has(id)));
        this.redraw();
    }

    /** Zoom to a group/topic/note (null = whole picture). */
    public focus(id: string | null, animate = true): void {
        const n = id !== null ? this.byId.get(id) : undefined;
        this.focused = n !== undefined ? n.id : null;
        const target = n !== undefined
            ? this.camera.fitState({minX: n.x - n.r, minY: n.y - n.r, maxX: n.x + n.r, maxY: n.y + n.r}, this.width, this.height, 28, 28)
            : this.fitState();
        if (n !== undefined) {
            this.userMoved = true;
        } else {
            this.userMoved = false;
            this.fitSize = {w: this.width, h: this.height};
        }
        if (animate) {
            this.camera.flyTo(target, 650);
        } else {
            this.camera.setState(target);
        }
        this.events.emit('focusChange', this.focused);
        this.redraw();
    }

    public getFocus(): string | null {
        return this.focused;
    }

    public resetView(): void {
        this.focus(null);
    }

    public setShowNotes(on: boolean): void {
        this.showNotes = on;
        this.redraw();
    }

    public setShowLinks(on: boolean): void {
        this.showLinks = on;
        this.redraw();
    }

    public override destroy(): void {
        this.canvas.removeEventListener('pointerdown', this.onDown);
        this.canvas.removeEventListener('pointermove', this.onMove);
        this.canvas.removeEventListener('pointerup', this.onUp);
        this.canvas.removeEventListener('pointercancel', this.onUp);
        this.canvas.removeEventListener('pointerleave', this.onLeave);
        this.canvas.removeEventListener('wheel', this.onWheel);
        this.canvas.removeEventListener('dblclick', this.onDblClick);
        super.destroy();
    }

    // ---- light ----------------------------------------------------------------------------------------------

    private fitState(): ReturnType<Camera['fitState']> {
        return this.camera.fitState(this.layout.bounds, this.width, this.height, 24, 24);
    }

    /** Lit node ids (null = everything normal), and lit link keys. */
    private lit(): {nodes: Set<string>; links: Set<number>} | null {
        const note = this.hover?.kind === 'note' ? this.hover.id : this.selected;
        if (note !== null && note !== undefined) {
            const nodes = new Set<string>([note, ...this.linksOf(note)]);
            const links = new Set<number>();
            this.links.forEach((l, i) => {
                if (l.from === note || l.to === note) {
                    links.add(i);
                }
            });
            this.addAncestors(nodes);

            return {nodes, links};
        }
        if (this.hover !== null && (this.hover.kind === 'topic' || this.hover.kind === 'group')) {
            const nodes = new Set<string>();
            const inside = (n: PackGraphNode): boolean => {
                let p: PackGraphNode | undefined = n;
                while (p !== undefined) {
                    if (p.id === this.hover?.id) {
                        return true;
                    }
                    p = p.parent !== null ? this.byId.get(p.parent) : undefined;
                }
                return false;
            };
            this.layout.nodes.forEach((n) => inside(n) && nodes.add(n.id));
            const links = new Set<number>();
            this.links.forEach((l, i) => {
                if (nodes.has(l.from) || nodes.has(l.to)) {
                    links.add(i);
                }
            });
            this.addAncestors(nodes);

            return {nodes, links};
        }
        if (this.searchIds !== null) {
            const nodes = new Set(this.searchIds);
            for (const id of this.searchIds) {
                const n = this.byId.get(id);
                if (n !== undefined && n.kind !== 'note') {
                    this.layout.nodes.forEach((m) => {
                        if (m.parent === id) {
                            nodes.add(m.id);
                        }
                    });
                }
            }
            this.addAncestors(nodes);

            return {nodes, links: new Set()};
        }

        return null;
    }

    private addAncestors(set: Set<string>): void {
        for (const id of [...set]) {
            let n = this.byId.get(id);
            while (n !== undefined && n.parent !== null) {
                set.add(n.parent);
                n = this.byId.get(n.parent);
            }
        }
    }

    // ---- drawing --------------------------------------------------------------------------------------------

    private get dark(): boolean {
        const c = Color.parse(this.theme.background);

        return c === null || c.a < 0.5 || c.r + c.g + c.b < 384;
    }

    protected draw(ctx: CanvasRenderingContext2D, timeMs: number): boolean {
        if (!this.userMoved && (this.fitSize.w !== this.width || this.fitSize.h !== this.height)) {
            this.camera.setState(this.fitState());
            this.fitSize = {w: this.width, h: this.height};
        }
        const flying = this.camera.step(timeMs);
        const lit = this.lit();
        const s = this.camera.scale;
        const P = (x: number, y: number): {x: number; y: number} => this.camera.toScreen(x, y);
        const ink = this.dark ? '255,255,255' : '20,30,50';
        const alphaOf = (id: string): number => lit === null || lit.nodes.has(id) ? 1 : 0.18;

        // hub edges
        const hub = P(this.layout.hub.x, this.layout.hub.y);
        ctx.save();
        ctx.lineWidth = 1.2;
        for (const g of this.layout.nodes) {
            if (g.kind !== 'group') {
                continue;
            }
            const top = P(g.x, g.y - g.r);
            ctx.strokeStyle = `rgba(${ink},${0.28 * alphaOf(g.id)})`;
            ctx.beginPath();
            ctx.moveTo(hub.x, hub.y);
            ctx.bezierCurveTo(hub.x, hub.y + (top.y - hub.y) * 0.15, top.x, hub.y + (top.y - hub.y) * 0.1, top.x, top.y);
            ctx.stroke();
        }
        ctx.restore();

        // circles
        for (const n of this.layout.nodes) {
            if (n.kind === 'note') {
                continue;
            }
            const p = P(n.x, n.y);
            const r = n.r * s;
            if (r < 0.6 || p.x + r < 0 || p.x - r > this.width || p.y + r < 0 || p.y - r > this.height) {
                continue;
            }
            const a = alphaOf(n.id);
            const hovered = this.hover?.id === n.id;
            ctx.beginPath();
            ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
            if (n.kind === 'group') {
                ctx.fillStyle = `rgba(${ink},${0.045 * a})`;
                ctx.fill();
                ctx.strokeStyle = `rgba(${ink},${(hovered ? 0.55 : 0.22) * a})`;
                ctx.lineWidth = hovered ? 1.6 : 1;
                ctx.stroke();
            } else {
                ctx.fillStyle = Color.withAlpha(n.color, (0.13 + Math.min(3, n.depth - 2) * 0.07) * a);
                ctx.fill();
                ctx.strokeStyle = Color.withAlpha(n.color, (hovered ? 1 : 0.62) * a);
                ctx.lineWidth = hovered ? 1.8 : 1.1;
                ctx.stroke();
            }
        }

        // links
        if (this.showLinks && this.showNotes) {
            ctx.save();
            this.links.forEach((l, i) => {
                const a = this.byId.get(l.from), b = this.byId.get(l.to);
                if (a === undefined || b === undefined) {
                    return;
                }
                const on = lit?.links.has(i) === true;
                const pa = P(a.x, a.y), pb = P(b.x, b.y);
                const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2;
                const dx = pb.x - pa.x, dy = pb.y - pa.y;
                const bend = 0.18;
                ctx.strokeStyle = Color.withAlpha(this.linkColor, lit === null ? 0.38 : on ? 0.95 : 0.06);
                ctx.lineWidth = on ? 1.8 : 1;
                ctx.beginPath();
                ctx.moveTo(pa.x, pa.y);
                ctx.quadraticCurveTo(mx - dy * bend, my + dx * bend, pb.x, pb.y);
                ctx.stroke();
            });
            ctx.restore();
        }

        // notes
        if (this.showNotes) {
            for (const n of this.layout.nodes) {
                if (n.kind !== 'note') {
                    continue;
                }
                const p = P(n.x, n.y);
                const r = Math.max(1.1, n.r * s * 0.55);
                if (p.x + r < 0 || p.x - r > this.width || p.y + r < 0 || p.y - r > this.height) {
                    continue;
                }
                const a = alphaOf(n.id);
                ctx.fillStyle = n.loose ? `rgba(${ink},${0.55 * a})` : this.dark
                    ? Color.withAlpha(Color.lerp(n.color, '#ffffff', 0.55), 0.95 * a) : Color.withAlpha(n.color, 0.95 * a);
                ctx.beginPath();
                ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
                ctx.fill();
                const strong = this.selected === n.id || this.hover?.id === n.id || (this.searchIds?.has(n.id) === true);
                if (strong) {
                    ctx.strokeStyle = this.theme.marker;
                    ctx.lineWidth = 1.6;
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, r + 3, 0, Math.PI * 2);
                    ctx.stroke();
                }
            }
        }

        this.drawLabels(ctx, alphaOf, ink);

        // hub
        ctx.save();
        ctx.fillStyle = this.dark ? '#ffffff' : '#1f2733';
        ctx.strokeStyle = this.theme.background;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(hub.x, hub.y, this.hover?.kind === 'hub' ? 8 : 6.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fill();
        ctx.beginPath();
        ctx.arc(hub.x, hub.y, 10, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${ink},0.5)`;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.font = `600 12px ${ChartSurface.FONT_FAMILY}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = this.theme.title;
        ctx.fillText(this.hubLabel, hub.x, hub.y + 14);
        ctx.restore();

        this.drawTooltip(ctx);

        return flying;
    }

    private drawLabels(ctx: CanvasRenderingContext2D, alphaOf: (id: string) => number, ink: string): void {
        const s = this.camera.scale;
        ctx.save();
        ctx.textAlign = 'center';
        ctx.lineJoin = 'round';
        const halo = this.dark ? 'rgba(10,14,24,0.85)' : 'rgba(255,255,255,0.9)';
        for (const n of this.layout.nodes) {
            const p = this.camera.toScreen(n.x, n.y);
            const r = n.r * s;
            const a = alphaOf(n.id);
            if (p.x + r < -40 || p.x - r > this.width + 40 || p.y + r < -40 || p.y - r > this.height + 40) {
                continue;
            }
            if (n.kind === 'group') {
                if (r < 14) {
                    continue;
                }
                const size = Math.max(10, Math.min(16, r * 0.09));
                ctx.font = `700 ${size}px ${ChartSurface.FONT_FAMILY}`;
                ctx.textBaseline = 'top';
                ctx.fillStyle = `rgba(${ink},${0.9 * a})`;
                ctx.fillText(n.label.toUpperCase(), p.x, p.y + r + 6);
            } else if (n.kind === 'topic') {
                if (r < 22) {
                    continue;
                }
                const size = Math.max(9.5, Math.min(14, r * 0.16));
                ctx.font = `${n.depth === 2 ? 600 : 500} ${size}px ${ChartSurface.FONT_FAMILY}`;
                ctx.textBaseline = 'top';
                const text = PackGraph.fit(ctx, n.label, Math.max(r * 2.1, 60));
                const y = p.y - r + Math.max(4, r * 0.08);
                ctx.lineWidth = 3;
                ctx.strokeStyle = halo;
                ctx.globalAlpha = a;
                ctx.strokeText(text, p.x, y);
                ctx.fillStyle = this.dark ? Color.lerp(n.color, '#ffffff', 0.35) : n.color;
                ctx.fillText(text, p.x, y);
                ctx.globalAlpha = 1;
            } else if (this.showNotes && r > 15) {
                const size = Math.max(9, Math.min(12, r * 0.55));
                ctx.font = `${size}px ${ChartSurface.FONT_FAMILY}`;
                ctx.textBaseline = 'top';
                const text = PackGraph.fit(ctx, n.label, r * 3.2);
                ctx.lineWidth = 3;
                ctx.strokeStyle = halo;
                ctx.globalAlpha = a;
                ctx.strokeText(text, p.x, p.y + r * 0.5 + 3);
                ctx.fillStyle = this.theme.title;
                ctx.fillText(text, p.x, p.y + r * 0.5 + 3);
                ctx.globalAlpha = 1;
            }
        }
        ctx.restore();
    }

    private static fit(ctx: CanvasRenderingContext2D, text: string, width: number): string {
        if (ctx.measureText(text).width <= width) {
            return text;
        }
        let t = text;
        while (t.length > 1 && ctx.measureText(`${t}…`).width > width) {
            t = t.slice(0, -1);
        }

        return `${t.trimEnd()}…`;
    }

    private drawTooltip(ctx: CanvasRenderingContext2D): void {
        if (this.hover === null || this.pointer === null || this.drag?.moved === true) {
            return;
        }
        const h = this.hoverInfo(this.hover);
        if (h === null) {
            return;
        }
        const lines: string[] = [];
        if (h.kind === 'hub') {
            lines.push(this.hubLabel, `${this.layout.nodes.filter((n) => n.kind === 'note').length} notes in `
                + `${this.layout.nodes.filter((n) => n.kind === 'group').length} groups`);
        } else {
            lines.push(h.item?.label ?? h.id);
            if (h.path.length > 1) {
                lines.push(h.path.slice(0, -1).join(' › '));
            }
            if (h.kind === 'note') {
                if (h.links.length > 0) {
                    lines.push(`${h.links.length} link${h.links.length > 1 ? 's' : ''}`);
                }
            } else {
                const notes = this.layout.nodes.filter((n) => n.kind === 'note' && this.pathOf(n.id).length > h.path.length
                    && this.isInside(n.id, h.id)).length;
                lines.push(`${notes} note${notes === 1 ? '' : 's'}`);
            }
            if (this.format !== null && h.item !== null) {
                lines.push(...this.format(h.item));
            }
        }
        ctx.save();
        ctx.font = `12px ${ChartSurface.FONT_FAMILY}`;
        const w = Math.min(320, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 20);
        const hh = lines.length * 17 + 10;
        let x = this.pointer.x + 14, y = this.pointer.y + 14;
        if (x + w > this.width - 4) {
            x = this.pointer.x - w - 10;
        }
        if (y + hh > this.height - 4) {
            y = this.pointer.y - hh - 10;
        }
        x = Math.max(4, x);
        y = Math.max(4, y);
        ctx.fillStyle = this.dark ? 'rgba(14,19,32,0.96)' : 'rgba(255,255,255,0.97)';
        ctx.strokeStyle = this.theme.axis;
        ctx.beginPath();
        ctx.roundRect(x, y, w, hh, 6);
        ctx.fill();
        ctx.stroke();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        lines.forEach((l, i) => {
            ctx.font = `${i === 0 ? 600 : 400} 12px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillStyle = i === 0 ? this.theme.title : this.theme.text;
            ctx.fillText(PackGraph.fit(ctx, l, w - 18), x + 10, y + 6 + i * 17);
        });
        ctx.restore();
    }

    private isInside(id: string, ancestor: string): boolean {
        let n = this.byId.get(id);
        while (n !== undefined) {
            if (n.id === ancestor) {
                return true;
            }
            n = n.parent !== null ? this.byId.get(n.parent) : undefined;
        }

        return false;
    }

    // ---- interaction -----------------------------------------------------------------------------------------

    private pick(x: number, y: number): {kind: PackGraphKind; id: string} | null {
        const hub = this.camera.toScreen(this.layout.hub.x, this.layout.hub.y);
        if (Math.hypot(x - hub.x, y - hub.y) < 12) {
            return {kind: 'hub', id: 'hub'};
        }
        const w = this.camera.toWorld(x, y);
        const s = this.camera.scale;
        let best: PackGraphNode | null = null;
        let bestD = Infinity;
        if (this.showNotes) {
            for (const n of this.layout.nodes) {
                if (n.kind !== 'note') {
                    continue;
                }
                const d = Math.hypot(w.x - n.x, w.y - n.y) * s;
                if (d < Math.max(5, n.r * s * 0.5 + 3) && d < bestD) {
                    bestD = d;
                    best = n;
                }
            }
        }
        if (best !== null) {
            return {kind: 'note', id: best.id};
        }
        for (let i = this.layout.nodes.length - 1; i >= 0; i--) {
            const n = this.layout.nodes[i]!;
            if (n.kind !== 'note' && Math.hypot(w.x - n.x, w.y - n.y) <= n.r) {
                // the deepest circle wins: pre-order puts children after their parent
                if (best === null || n.depth > best.depth) {
                    best = n;
                }
            }
        }

        return best !== null ? {kind: best.kind, id: best.id} : null;
    }

    private hoverInfo(t: {kind: PackGraphKind; id: string} | null): PackGraphHover | null {
        if (t === null) {
            return null;
        }
        if (t.kind === 'hub') {
            return {kind: 'hub', id: 'hub', item: null, path: [], links: []};
        }
        const item = this.itemById.get(t.id);

        return {kind: t.kind, id: t.id, item: item !== undefined ? {...item, data: item.data !== undefined ? {...item.data} : undefined} : null,
            path: this.pathOf(t.id), links: this.linksOf(t.id)};
    }

    private readonly onDown = (e: PointerEvent): void => {
        this.drag = {...this.local(e), moved: false};
        try {
            this.canvas.setPointerCapture(e.pointerId);
        } catch {
            // no capture (tests)
        }
    };

    private readonly onMove = (e: PointerEvent): void => {
        const p = this.local(e);
        this.pointer = p;
        if (this.drag !== null) {
            const dx = p.x - this.drag.x, dy = p.y - this.drag.y;
            if (this.drag.moved || Math.hypot(dx, dy) > 3) {
                this.drag.moved = true;
                this.camera.cancelFlight();
                this.camera.panBy(dx, dy);
                this.drag.x = p.x;
                this.drag.y = p.y;
                this.userMoved = true;
                this.canvas.style.cursor = 'grabbing';
                this.redraw();
                return;
            }
        }
        const hit = this.pick(p.x, p.y);
        this.canvas.style.cursor = hit !== null ? 'pointer' : 'grab';
        if ((hit?.id ?? null) !== (this.hover?.id ?? null)) {
            this.hover = hit;
            this.events.emit('hover', this.hoverInfo(hit));
        }
        this.redraw();
    };

    private readonly onUp = (e: PointerEvent): void => {
        const d = this.drag;
        this.drag = null;
        try {
            if (this.canvas.hasPointerCapture(e.pointerId)) {
                this.canvas.releasePointerCapture(e.pointerId);
            }
        } catch {
            // no capture (tests)
        }
        if (d !== null && !d.moved && e.type === 'pointerup') {
            const p = this.local(e);
            const hit = this.pick(p.x, p.y);
            if (hit === null) {
                this.select(null);
            } else if (hit.kind === 'note') {
                this.select(this.selected === hit.id ? null : hit.id);
            } else if (hit.kind === 'hub') {
                this.resetView();
            } else if (hit.id !== this.focused) {
                this.focus(hit.id);
            }
        }
        this.canvas.style.cursor = 'grab';
        this.redraw();
    };

    private readonly onLeave = (): void => {
        this.pointer = null;
        if (this.hover !== null) {
            this.hover = null;
            this.events.emit('hover', null);
        }
        this.redraw();
    };

    private readonly onWheel = (e: WheelEvent): void => {
        e.preventDefault();
        const p = this.local(e);
        this.camera.cancelFlight();
        this.camera.zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0015));
        this.userMoved = true;
        this.redraw();
    };

    private readonly onDblClick = (): void => {
        this.resetView();
    };

}
