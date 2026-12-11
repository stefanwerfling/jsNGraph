import { Color } from '../util/Color';
import { ChartRange, ChartScale } from './ChartScale';
import { ChartSurface } from './ChartSurface';
import { ChartThemeTokens } from './ChartTheme';
import { ReleaseIndex, ReleasePackage, ReleaseSpan, ReleaseStrategy, ReleaseTree, ResolvedDep } from './ReleaseIndex';
import { TimeScale } from './TimeScale';
import { VersionScheme } from './VersionScheme';

/** Texts drawn on the canvas (axis title, tooltip). */
export interface ReleaseGraphLabels {
    /** Axis title without a focused release. */
    packages: string;
    /** Axis title per strategy while a release is focused. */
    strategy: Record<ReleaseStrategy, string>;
    /** Tooltip: release still current. */
    current: string;
    untilNext: (days: number) => string;
    deps: (direct: number, tree: number, depth: number) => string;
    noDeps: string;
    behind: (links: number) => string;
    deprecated: string;
}

export interface ReleaseGraphOptions {
    packages?: ReleasePackage[];
    /** Package on the top row; rows follow by dependency depth from it. */
    root?: string;
    /** How ranges resolve to releases (default 'release'). */
    strategy?: ReleaseStrategy;
    /** End of the time axis (default: shortly after the newest release). */
    now?: number;
    /** Dashed lines to the releases that resolved to the focused one (default true). */
    clients?: boolean;
    /** Dots travelling along the dependency links (default true, off for reduced motion). */
    flow?: boolean;
    /** Width of the package name column (default 176). */
    labelWidth?: number;
    /** Largest lane height; lanes shrink to fit the height down to 12 px (default 26). */
    laneHeight?: number;
    /** Date format; also picks the built-in labels ("de…" German, otherwise English). */
    locale?: string;
    /** Own texts (merged over the built-in ones of the locale). */
    labels?: Partial<ReleaseGraphLabels>;
    /** Version notation of versions and ranges (default npm semver; DebianScheme, ApkScheme, RpmScheme). */
    scheme?: VersionScheme;
    theme?: 'dark' | 'light' | Partial<ChartThemeTokens>;
}

/** What a hovered / selected release resolves to. */
export interface ReleaseHover {
    id: string;
    name: string;
    version: string;
    date: number;
    /** When it was superseded (the axis end while current). */
    end: number;
    /** Install time the tree was resolved at. */
    at: number;
    /** Direct dependencies, resolved. */
    deps: ResolvedDep[];
    /** Releases in the resolved tree without the root. */
    treeSize: number;
    maxDepth: number;
    /** Edges in the tree that stay majors behind the newest version of their time. */
    behind: number;
    /** Ranges nothing matched at install time. */
    missing: number;
    /** Releases that resolved to this one. */
    clients: string[];
}

export interface ReleaseGraphEvents extends Record<string, unknown> {
    hover: ReleaseHover | null;
    select: ReleaseHover | null;
    /** Time under the pointer (null when it left the plot). */
    cursor: number | null;
    rangeChange: ChartRange;
    packageClick: string;
}

interface Row {
    name: string;
    y: number;
    h: number;
    lanes: number;
}

type Hit = {kind: 'release'; id: string} | {kind: 'package'; name: string};

/**
 * Release history of a package family as a timeline: one row per package
 * (rows by dependency depth from a root), every release a bar from its publish
 * date until it was superseded, parallel maintained majors on their own lanes.
 * Hover or pin a release to see its dependency tree as it resolved — on its
 * release day, today, at the oldest matching versions or at the cursor — with
 * links that are majors behind the newest version of their time drawn as
 * warnings, unresolvable ranges as stubs, and dashed lines to the releases
 * that picked this one. Wheel zooms time, drag pans, double-click resets.
 */
export class ReleaseGraph extends ChartSurface<ReleaseGraphEvents> {

    private static readonly AXIS = 34;

    /** Built-in labels: English. */
    public static readonly LABELS_EN: ReleaseGraphLabels = {
        packages: 'Packages',
        strategy: {oldest: 'oldest matching', release: 'installed on release day', latest: 'installed today', cursor: 'installed at cursor'},
        current: 'current',
        untilNext: (days) => `${days} day${days === 1 ? '' : 's'} until the next`,
        deps: (direct, tree, depth) => `${direct} direct, ${tree} in the tree (depth ${depth})`,
        noDeps: 'no dependencies',
        behind: (links) => `${links} link${links === 1 ? '' : 's'} majors behind`,
        deprecated: 'deprecated'
    };

    /** Built-in labels: German. */
    public static readonly LABELS_DE: ReleaseGraphLabels = {
        packages: 'Pakete',
        strategy: {oldest: 'älteste passende', release: 'installiert am Release-Tag', latest: 'heute installiert', cursor: 'installiert am Cursor'},
        current: 'aktuell',
        untilNext: (days) => `${days} Tag${days === 1 ? '' : 'e'} bis zum nächsten`,
        deps: (direct, tree, depth) => `${direct} direkt, ${tree} im Baum (Tiefe ${depth})`,
        noDeps: 'keine Abhängigkeiten',
        behind: (links) => `${links} Verbindung${links === 1 ? '' : 'en'} Major-Versionen zurück`,
        deprecated: 'veraltet'
    };

    /** Built-in labels of a locale ("de", "de-DE" → German, otherwise English). */
    public static labelsFor(locale?: string): ReleaseGraphLabels {
        return locale?.toLowerCase().startsWith('de') === true ? ReleaseGraph.LABELS_DE : ReleaseGraph.LABELS_EN;
    }
    private static readonly GAP = 4;

    private index: ReleaseIndex = new ReleaseIndex([]);
    private order: string[] = [];
    private rootName: string | undefined;
    private strategy: ReleaseStrategy;
    private showClients: boolean;
    private flow: boolean;
    private readonly labelW: number;
    private readonly laneMax: number;
    private readonly locale: string | undefined;
    private readonly labels: ReleaseGraphLabels;
    private scheme: VersionScheme | undefined;
    private fixedNow: number | undefined;
    private colors = new Map<string, string>();
    private range: ChartRange = {min: 0, max: 1};
    private limits: ChartRange = {min: 0, max: 1};
    private userMoved = false;
    private scrollY = 0;
    private laneH = 20;
    private rows: Row[] = [];

    private hover: Hit | null = null;
    private pinned: string | null = null;
    private packageFocus: string | null = null;
    private pointer: {x: number; y: number} | null = null;
    private cursor: number | null = null;
    private externalTime: number | null = null;
    private drag: {x: number; y: number; moved: boolean} | null = null;
    private treeKey = '';
    private treeCache: ReleaseTree | null = null;
    private clientCache: {key: string; ids: string[]} = {key: '', ids: []};

    public constructor(container: HTMLElement, options: ReleaseGraphOptions = {}) {
        super(container, options.theme ?? 'dark');
        this.strategy = options.strategy ?? 'release';
        this.showClients = options.clients ?? true;
        this.flow = (options.flow ?? true) && !ReleaseGraph.reducedMotion();
        this.labelW = options.labelWidth ?? 176;
        this.laneMax = options.laneHeight ?? 26;
        this.locale = options.locale;
        const base = ReleaseGraph.labelsFor(options.locale);
        this.labels = {...base, ...options.labels, strategy: {...base.strategy, ...options.labels?.strategy}};
        this.scheme = options.scheme;
        this.fixedNow = options.now;
        this.rootName = options.root;

        this.canvas.addEventListener('pointerdown', this.onDown);
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerup', this.onUp);
        this.canvas.addEventListener('pointercancel', this.onUp);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.canvas.addEventListener('wheel', this.onWheel, {passive: false});
        this.canvas.addEventListener('dblclick', this.onDblClick);
        this.setPackages(options.packages ?? [], options.now);
    }

    // ---- public API ------------------------------------------------------------------------------------------

    /** Replace the data; `scheme` switches the version notation (kept when omitted). */
    public setPackages(packages: ReadonlyArray<ReleasePackage>, now?: number, scheme?: VersionScheme): void {
        if (now !== undefined) {
            this.fixedNow = now;
        }
        if (scheme !== undefined) {
            this.scheme = scheme;
        }
        this.index = new ReleaseIndex(packages, this.fixedNow, this.scheme);
        if (this.rootName !== undefined && this.index.pkg(this.rootName) === undefined) {
            this.rootName = undefined;
        }
        if (this.pinned !== null && this.index.span(this.pinned) === undefined) {
            this.pinned = null;
        }
        this.hover = null;
        this.treeKey = '';
        this.clientCache = {key: '', ids: []};
        this.reorder();
        const ext = this.index.extent();
        const span = Math.max(TimeScale.DAY * 30, this.index.now - ext.min);
        this.limits = {min: ext.min - span * 0.08, max: this.index.now + span * 0.02};
        if (!this.userMoved) {
            this.range = {min: ext.min - span * 0.03, max: this.index.now};
        } else {
            this.range = ChartScale.clamp(this.range, this.limits);
        }
        this.redraw();
    }

    /** The index the chart draws from (resolve, clients, spans … for panels). */
    public getIndex(): ReleaseIndex {
        return this.index;
    }

    public setRoot(name: string | undefined): void {
        this.rootName = name;
        this.reorder();
        this.redraw();
    }

    public getRoot(): string | undefined {
        return this.rootName;
    }

    public setStrategy(strategy: ReleaseStrategy): void {
        this.strategy = strategy;
        this.treeKey = '';
        this.clientCache = {key: '', ids: []};
        this.redraw();
        this.emitSelection();
    }

    public getStrategy(): ReleaseStrategy {
        return this.strategy;
    }

    public setClients(on: boolean): void {
        this.showClients = on;
        this.redraw();
    }

    public setFlow(on: boolean): void {
        this.flow = on && !ReleaseGraph.reducedMotion();
        this.redraw();
    }

    /** Pin a release like a click (null clears). */
    public select(id: string | null): void {
        this.pinned = id !== null && this.index.span(id) !== undefined ? id : null;
        this.redraw();
    }

    public getSelection(): string | null {
        return this.pinned;
    }

    /** Light one package's releases (null clears). */
    public focusPackage(name: string | null): void {
        this.packageFocus = name;
        this.redraw();
    }

    /** Cursor time from outside (e.g. a slider); the pointer wins while it is over the plot. */
    public setTime(t: number | null): void {
        this.externalTime = t;
        this.treeKey = '';
        this.redraw();
    }

    /** Info of a release under the current strategy and cursor. */
    public info(id: string): ReleaseHover | null {
        const s = this.index.span(id);
        if (s === undefined) {
            return null;
        }
        const tree = this.index.tree(id, this.strategy, this.time());

        return {
            id, name: s.name, version: s.version, date: s.start, end: s.end, at: tree.at,
            deps: tree.edges.filter((e) => e.from === id).map((e) => ({...e})),
            treeSize: tree.depth.size - 1,
            maxDepth: tree.maxDepth,
            behind: tree.edges.filter((e) => e.behind > 0).length,
            missing: tree.edges.filter((e) => e.to === null).length,
            clients: this.index.clients(id, this.strategy)
        };
    }

    public getRange(): ChartRange {
        return {...this.range};
    }

    public setRange(range: ChartRange): void {
        this.range = ChartScale.clamp({...range}, this.limits);
        this.userMoved = true;
        this.redraw();
    }

    /** Show the whole history again. */
    public resetView(): void {
        this.userMoved = false;
        this.scrollY = 0;
        const ext = this.index.extent();
        const span = Math.max(TimeScale.DAY * 30, this.index.now - ext.min);
        this.range = {min: ext.min - span * 0.03, max: this.index.now};
        this.events.emit('rangeChange', this.getRange());
        this.redraw();
    }

    /** Zoom the time axis to a release and its resolved tree. */
    public focusRelease(id: string): void {
        const tree = this.index.tree(id, this.strategy, this.time());
        const ts = [...tree.depth.keys()].map((k) => this.index.span(k)?.start ?? 0);
        const s = this.index.span(id);
        if (s === undefined) {
            return;
        }
        ts.push(tree.at, s.end);
        const min = Math.min(...ts), max = Math.max(...ts);
        const pad = Math.max(TimeScale.DAY * 20, (max - min) * 0.08);
        this.setRange({min: min - pad, max: max + pad});
        const row = this.rows.find((r) => r.name === s.name);
        if (row !== undefined) {
            this.scrollY = 0;
        }
        this.events.emit('rangeChange', this.getRange());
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

    // ---- state ---------------------------------------------------------------------------------------------

    private static reducedMotion(): boolean {
        return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    private reorder(): void {
        this.order = this.index.order(this.rootName);
        this.colors = new Map(this.order.map((n, i) => [n, this.index.pkg(n)?.color ?? ReleaseGraph.hue(i, this.dark)]));
    }

    /** Golden-angle hues, readable on the background. */
    private static hue(i: number, dark: boolean): string {
        const h = (i * 137.508 + 200) % 360;

        return ReleaseGraph.hsl(h, dark ? 0.72 : 0.62, dark ? 0.64 : 0.45);
    }

    private static hsl(h: number, s: number, l: number): string {
        const f = (n: number): string => {
            const k = (n + h / 30) % 12;
            const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));

            return Math.round(c * 255).toString(16).padStart(2, '0');
        };

        return `#${f(0)}${f(8)}${f(4)}`;
    }

    protected override themeChanged(): void {
        this.reorder();
    }

    private get dark(): boolean {
        const c = Color.parse(this.theme.background);

        return c === null || c.r + c.g + c.b < 384;
    }

    private time(): number | null {
        return this.cursor ?? this.externalTime;
    }

    private focusId(): string | null {
        if (this.pinned !== null) {
            return this.pinned;
        }

        return this.hover?.kind === 'release' ? this.hover.id : null;
    }

    private currentTree(): ReleaseTree | null {
        const id = this.focusId();
        if (id === null) {
            return null;
        }
        const t = this.strategy === 'cursor' ? this.time() : null;
        const key = `${id}|${this.strategy}|${t === null ? '' : Math.floor(t / TimeScale.HOUR)}`;
        if (key !== this.treeKey) {
            this.treeKey = key;
            this.treeCache = this.index.tree(id, this.strategy, t);
        }

        return this.treeCache;
    }

    private currentClients(): string[] {
        const id = this.focusId();
        if (id === null || !this.showClients) {
            return [];
        }
        const key = `${id}|${this.strategy}`;
        if (key !== this.clientCache.key) {
            this.clientCache = {key, ids: this.index.clients(id, this.strategy)};
        }

        return this.clientCache.ids;
    }

    private emitSelection(): void {
        this.events.emit('select', this.pinned !== null ? this.info(this.pinned) : null);
    }

    // ---- geometry ------------------------------------------------------------------------------------------

    private get x0(): number {
        return this.labelW;
    }

    private get x1(): number {
        return Math.max(this.labelW + 20, this.width - 14);
    }

    private layoutRows(): void {
        const lanes = this.order.reduce((n, name) => n + this.index.lanes(name), 0);
        const avail = this.height - ReleaseGraph.AXIS - 10 - this.order.length * ReleaseGraph.GAP;
        this.laneH = Math.max(12, Math.min(this.laneMax, lanes > 0 ? avail / lanes : this.laneMax));
        this.rows = ReleaseIndex.rows(this.order, (n) => this.index.lanes(n), ReleaseGraph.AXIS + 6, this.laneH, ReleaseGraph.GAP);
        const bottom = (this.rows[this.rows.length - 1]?.y ?? 0) + (this.rows[this.rows.length - 1]?.h ?? 0);
        const maxScroll = Math.max(0, bottom + 10 - this.height);
        this.scrollY = Math.max(0, Math.min(maxScroll, this.scrollY));
    }

    private x(t: number): number {
        return ChartScale.toPx(t, this.range, this.x0, this.x1);
    }

    private rowOf(name: string): Row | undefined {
        return this.rows.find((r) => r.name === name);
    }

    private yOf(s: Readonly<ReleaseSpan>): number {
        const r = this.rowOf(s.name);

        return r === undefined ? -1e4 : r.y - this.scrollY + (s.lane + 0.5) * this.laneH;
    }

    private barH(): number {
        return Math.max(6, Math.min(this.laneH - 5, this.laneH * 0.68));
    }

    // ---- drawing -------------------------------------------------------------------------------------------

    protected draw(ctx: CanvasRenderingContext2D, timeMs: number): boolean {
        this.layoutRows();
        const tree = this.currentTree();
        const clients = this.currentClients();
        const focus = this.focusId();
        const t = this.time();

        this.drawRows(ctx, tree);
        ctx.save();
        ctx.beginPath();
        ctx.rect(this.x0, ReleaseGraph.AXIS, this.x1 - this.x0 + 14, this.height - ReleaseGraph.AXIS);
        ctx.clip();
        this.drawGrid(ctx);
        this.drawBars(ctx, tree, clients, focus, t);
        if (tree !== null) {
            this.drawClients(ctx, focus!, clients);
            this.drawTree(ctx, tree, timeMs);
        }
        ctx.restore();
        this.drawLabels(ctx, tree);
        this.drawAxis(ctx, tree);
        this.drawTooltip(ctx, tree);

        return tree !== null && this.flow && tree.edges.length > 0;
    }

    private drawRows(ctx: CanvasRenderingContext2D, tree: ReleaseTree | null): void {
        const inTree = tree !== null ? new Set([...tree.depth.keys()].map((id) => this.index.span(id)?.name)) : null;
        const hoverRow = this.hover?.kind === 'package' ? this.hover.name : null;
        this.rows.forEach((r, i) => {
            const y = r.y - this.scrollY;
            if (y + r.h < ReleaseGraph.AXIS || y > this.height) {
                return;
            }
            let a = i % 2 === 0 ? (this.dark ? 0.035 : 0.03) : 0;
            if (inTree?.has(r.name) === true || r.name === hoverRow || r.name === this.packageFocus) {
                a += this.dark ? 0.05 : 0.045;
            }
            if (a > 0) {
                ctx.fillStyle = this.dark ? `rgba(255,255,255,${a})` : `rgba(20,40,80,${a})`;
                ctx.fillRect(0, y - ReleaseGraph.GAP / 2, this.width, r.h + ReleaseGraph.GAP);
            }
        });
    }

    private drawGrid(ctx: CanvasRenderingContext2D): void {
        const step = TimeScale.step(this.range, Math.max(2, Math.floor((this.x1 - this.x0) / 110)));
        ctx.strokeStyle = this.theme.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const t of TimeScale.ticks(this.range, step)) {
            const x = Math.round(this.x(t)) + 0.5;
            ctx.moveTo(x, ReleaseGraph.AXIS);
            ctx.lineTo(x, this.height);
        }
        ctx.stroke();
        // the axis end ("now")
        const xn = this.x(this.index.now);
        ctx.strokeStyle = this.theme.axis;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(xn, ReleaseGraph.AXIS);
        ctx.lineTo(xn, this.height);
        ctx.stroke();
        ctx.setLineDash([]);
    }

    private drawBars(ctx: CanvasRenderingContext2D, tree: ReleaseTree | null, clients: string[], focus: string | null,
        t: number | null): void {
        const bh = this.barH();
        const clientSet = new Set(clients);
        const dimming = tree !== null || this.packageFocus !== null;
        const font = `${Math.round(Math.max(9, Math.min(11, bh * 0.62)))}px ${ChartSurface.FONT_FAMILY}`;
        ctx.font = font;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';

        for (const row of this.rows) {
            const top = row.y - this.scrollY;
            if (top + row.h < ReleaseGraph.AXIS || top > this.height) {
                continue;
            }
            const color = this.colors.get(row.name) ?? this.theme.line;
            for (const s of this.index.spans(row.name)) {
                if (s.end < this.range.min || s.start > this.range.max) {
                    continue;
                }
                const xa = this.x(s.start), xb = Math.max(xa + 1.5, this.x(s.end) - 1);
                const yc = this.yOf(s);
                const live = t !== null && s.start <= t && t < s.end;
                const lit = tree?.depth.has(s.id) === true || clientSet.has(s.id) || s.name === this.packageFocus;
                let fill = live ? 0.42 : 0.2;
                let line = 0.95;
                if (dimming && !lit) {
                    fill = live ? 0.16 : 0.06;
                    line = 0.28;
                } else if (lit && tree?.depth.has(s.id) === true) {
                    fill = 0.5;
                }
                if (s.sem.pre.length > 0) {
                    fill *= 0.55;
                }
                ctx.globalAlpha = 1;
                ctx.fillStyle = Color.withAlpha(color, fill);
                ctx.beginPath();
                ctx.roundRect(xa, yc - bh / 2, xb - xa, bh, Math.min(4, bh / 2, (xb - xa) / 2));
                ctx.fill();
                if (s.deprecated || s.sem.pre.length > 0) {
                    ctx.strokeStyle = Color.withAlpha(s.deprecated ? '#ff6b6b' : color, line * 0.8);
                    ctx.lineWidth = 1;
                    ctx.setLineDash([3, 3]);
                    ctx.stroke();
                    ctx.setLineDash([]);
                }
                // release edge: a full-height tick, taller for a new major
                ctx.fillStyle = Color.withAlpha(color, line);
                const tick = s.majorStart ? bh + 4 : bh;
                ctx.fillRect(xa, yc - tick / 2, s.majorStart ? 2.5 : 1.5, tick);
                // dot: filled when the release has dependencies
                const r = Math.max(2, Math.min(3.6, bh * 0.22));
                ctx.beginPath();
                ctx.arc(xa, yc, r, 0, Math.PI * 2);
                if (s.hasDeps) {
                    ctx.fill();
                } else {
                    ctx.fillStyle = this.theme.background;
                    ctx.fill();
                    ctx.strokeStyle = Color.withAlpha(color, line);
                    ctx.lineWidth = 1.2;
                    ctx.stroke();
                }
                // version inside the bar when it fits
                const label = s.version;
                const w = xb - xa - r - 8;
                if (w > 18) {
                    const tw = ctx.measureText(label).width;
                    if (tw <= w) {
                        ctx.fillStyle = this.theme.title;
                        ctx.globalAlpha = dimming && !lit ? 0.35 : 0.92;
                        ctx.fillText(label, Math.min(Math.max(xa + r + 4, this.x0 + 4), xb - tw - 4), yc + 0.5);
                        ctx.globalAlpha = 1;
                    }
                }
                if (s.id === focus) {
                    ctx.strokeStyle = this.theme.select;
                    ctx.lineWidth = 1.5;
                    ctx.beginPath();
                    ctx.roundRect(xa - 2, yc - bh / 2 - 2, xb - xa + 4, bh + 4, 5);
                    ctx.stroke();
                }
            }
        }
        ctx.globalAlpha = 1;
    }

    private drawClients(ctx: CanvasRenderingContext2D, focus: string, clients: string[]): void {
        const f = this.index.span(focus);
        if (f === undefined || clients.length === 0) {
            return;
        }
        const fx = this.x(f.start), fy = this.yOf(f);
        ctx.strokeStyle = Color.withAlpha(this.theme.text, 0.75);
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        for (const id of clients) {
            const c = this.index.span(id);
            if (c === undefined) {
                continue;
            }
            ctx.moveTo(fx, fy);
            ctx.lineTo(this.x(c.start), this.yOf(c));
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = this.theme.text;
        for (const id of clients) {
            const c = this.index.span(id);
            if (c !== undefined) {
                ctx.beginPath();
                ctx.arc(this.x(c.start), this.yOf(c), 2, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }

    /** Cubic link from the dependent's dot down/up to the dependency's dot. */
    private static curve(ax: number, ay: number, bx: number, by: number): [number, number, number, number, number, number, number, number] {
        const my = (ay + by) / 2;

        return [ax, ay, ax, my, bx, my, bx, by];
    }

    private static bez(c: readonly number[], u: number): [number, number] {
        const v = 1 - u;
        const a = v * v * v, b = 3 * v * v * u, d = 3 * v * u * u, e = u * u * u;

        return [a * c[0]! + b * c[2]! + d * c[4]! + e * c[6]!, a * c[1]! + b * c[3]! + d * c[5]! + e * c[7]!];
    }

    private drawTree(ctx: CanvasRenderingContext2D, tree: ReleaseTree, timeMs: number): void {
        const warn = this.dark ? '#ffb347' : '#d9822b';
        const bad = '#ff5d6c';
        ctx.lineCap = 'round';
        // deepest first so the root's links lie on top
        const edges = [...tree.edges].sort((a, b) => b.depth - a.depth);
        for (const e of edges) {
            const from = this.index.span(e.from);
            if (from === undefined) {
                continue;
            }
            const ax = this.x(from.start), ay = this.yOf(from);
            const w = Math.max(1.1, 3.2 - e.depth * 0.55);
            if (e.to === null) {
                // nothing matched: a stub towards the package row
                const row = this.rowOf(e.name);
                if (row === undefined) {
                    continue;
                }
                const by = row.y - this.scrollY + row.h / 2;
                ctx.strokeStyle = bad;
                ctx.lineWidth = 1.2;
                ctx.setLineDash([3, 3]);
                ctx.beginPath();
                ctx.moveTo(ax, ay);
                ctx.lineTo(ax, by);
                ctx.stroke();
                ctx.setLineDash([]);
                ctx.beginPath();
                ctx.moveTo(ax - 4, by - 4);
                ctx.lineTo(ax + 4, by + 4);
                ctx.moveTo(ax + 4, by - 4);
                ctx.lineTo(ax - 4, by + 4);
                ctx.stroke();
                continue;
            }
            const to = this.index.span(e.to);
            if (to === undefined) {
                continue;
            }
            const color = this.colors.get(e.name) ?? this.theme.line;
            const c = ReleaseGraph.curve(ax, ay, this.x(to.start), this.yOf(to));
            const path = (): void => {
                ctx.beginPath();
                ctx.moveTo(c[0], c[1]);
                ctx.bezierCurveTo(c[2], c[3], c[4], c[5], c[6], c[7]);
            };
            // soft glow, then the line
            path();
            ctx.strokeStyle = Color.withAlpha(e.behind > 0 ? warn : color, 0.18);
            ctx.lineWidth = w + 5;
            ctx.stroke();
            ctx.strokeStyle = e.behind > 0 ? warn : color;
            ctx.lineWidth = w;
            if (e.behind > 0) {
                ctx.setLineDash([5, 4]);
            }
            ctx.stroke();
            ctx.setLineDash([]);
            if (e.behind > 0 && Math.hypot(c[6] - c[0], c[7] - c[1]) > 46) {
                const [mx, my] = ReleaseGraph.bez(c, 0.5);
                const text = `−${e.behind}`;
                ctx.font = `700 9px ${ChartSurface.FONT_FAMILY}`;
                const tw = ctx.measureText(text).width + 8;
                ctx.fillStyle = warn;
                ctx.beginPath();
                ctx.roundRect(mx - tw / 2, my - 7, tw, 14, 7);
                ctx.fill();
                ctx.fillStyle = '#1b1206';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(text, mx, my + 0.5);
            }
            // target ring
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(c[6], c[7], 5, 0, Math.PI * 2);
            ctx.stroke();
            // code flows from the dependency up to the dependent
            if (this.flow) {
                const len = Math.hypot(c[6] - c[0], c[7] - c[1]);
                const n = Math.max(1, Math.min(4, Math.round(len / 120)));
                const phase = (timeMs / 1600 + (e.depth * 0.37 + e.name.length * 0.13)) % 1;
                ctx.fillStyle = this.dark ? '#ffffff' : Color.lerp(color, '#000000', 0.25);
                for (let i = 0; i < n; i++) {
                    const u = 1 - ((phase + i / n) % 1);
                    const [px, py] = ReleaseGraph.bez(c, u);
                    ctx.globalAlpha = Math.sin(Math.PI * u) * 0.9;
                    ctx.beginPath();
                    ctx.arc(px, py, Math.max(1.4, w * 0.75), 0, Math.PI * 2);
                    ctx.fill();
                }
                ctx.globalAlpha = 1;
            }
        }
        // install time, when it is not the root's own day
        const root = this.index.span(tree.root);
        if (root !== undefined && tree.at > root.start + TimeScale.HOUR) {
            const x = this.x(tree.at);
            ctx.strokeStyle = Color.withAlpha(this.theme.marker, 0.7);
            ctx.lineWidth = 1;
            ctx.setLineDash([1, 3]);
            ctx.beginPath();
            ctx.moveTo(x, ReleaseGraph.AXIS);
            ctx.lineTo(x, this.height);
            ctx.stroke();
            ctx.setLineDash([]);
        }
    }

    private drawLabels(ctx: CanvasRenderingContext2D, tree: ReleaseTree | null): void {
        const resolved = new Map<string, string[]>();
        if (tree !== null) {
            for (const id of tree.depth.keys()) {
                const s = this.index.span(id);
                if (s !== undefined) {
                    (resolved.get(s.name) ?? resolved.set(s.name, []).get(s.name)!).push(s.version);
                }
            }
        }
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, ReleaseGraph.AXIS, this.x0, this.height);
        ctx.clip();
        ctx.textBaseline = 'middle';
        for (const r of this.rows) {
            const y = r.y - this.scrollY;
            if (y + r.h < ReleaseGraph.AXIS || y > this.height) {
                continue;
            }
            const color = this.colors.get(r.name) ?? this.theme.line;
            const cy = y + Math.min(r.h, this.laneH) / 2;
            const versions = resolved.get(r.name);
            const dim = tree !== null && versions === undefined;
            ctx.globalAlpha = dim ? 0.4 : 1;
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.roundRect(10, cy - 5, 4, 10, 2);
            ctx.fill();
            ctx.fillStyle = this.theme.title;
            ctx.textAlign = 'left';
            ctx.font = `${r.name === this.rootName ? 700 : 500} 12px ${ChartSurface.FONT_FAMILY}`;
            const tail = versions !== undefined ? versions.slice(0, 2).join(', ') + (versions.length > 2 ? '…' : '')
                : String(this.index.spans(r.name).length);
            ctx.font = `600 10px ${ChartSurface.FONT_FAMILY}`;
            const tw = ctx.measureText(tail).width;
            ctx.font = `${r.name === this.rootName ? 700 : 500} 12px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillText(ReleaseGraph.fit(ctx, r.name, this.x0 - 34 - tw), 20, cy);
            ctx.font = `600 10px ${ChartSurface.FONT_FAMILY}`;
            ctx.textAlign = 'right';
            ctx.fillStyle = versions !== undefined ? color : this.theme.text;
            ctx.fillText(tail, this.x0 - 10, cy);
        }
        ctx.restore();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = this.theme.axis;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(this.x0 - 0.5, ReleaseGraph.AXIS);
        ctx.lineTo(this.x0 - 0.5, this.height);
        ctx.stroke();
    }

    private static fit(ctx: CanvasRenderingContext2D, text: string, w: number): string {
        if (ctx.measureText(text).width <= w) {
            return text;
        }
        let s = text;
        while (s.length > 1 && ctx.measureText(`${s}…`).width > w) {
            s = s.slice(0, -1);
        }

        return `${s}…`;
    }

    private drawAxis(ctx: CanvasRenderingContext2D, tree: ReleaseTree | null): void {
        ctx.fillStyle = this.theme.background;
        ctx.fillRect(0, 0, this.width, ReleaseGraph.AXIS);
        ctx.strokeStyle = this.theme.axis;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, ReleaseGraph.AXIS - 0.5);
        ctx.lineTo(this.width, ReleaseGraph.AXIS - 0.5);
        ctx.stroke();
        const step = TimeScale.step(this.range, Math.max(2, Math.floor((this.x1 - this.x0) / 110)));
        ctx.font = ChartSurface.FONT;
        ctx.fillStyle = this.theme.text;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const t of TimeScale.ticks(this.range, step)) {
            const x = this.x(t);
            if (x > this.x0 + 16 && x < this.x1 - 10) {
                ctx.fillText(TimeScale.label(t, step, this.locale), x, ReleaseGraph.AXIS / 2);
            }
        }
        ctx.textAlign = 'left';
        ctx.font = `600 11px ${ChartSurface.FONT_FAMILY}`;
        ctx.fillStyle = this.theme.title;
        ctx.fillText(tree !== null ? this.labels.strategy[this.strategy] : this.labels.packages, 12, ReleaseGraph.AXIS / 2);

        const t = this.time();
        if (t !== null && t >= this.range.min && t <= this.range.max) {
            const x = this.x(t);
            ctx.strokeStyle = this.theme.marker;
            ctx.beginPath();
            ctx.moveTo(x, ReleaseGraph.AXIS);
            ctx.lineTo(x, this.height);
            ctx.stroke();
            const text = TimeScale.full(t, this.locale);
            ctx.font = `600 11px ${ChartSurface.FONT_FAMILY}`;
            const w = ctx.measureText(text).width + 14;
            const px = Math.max(this.x0, Math.min(this.width - w - 2, x - w / 2));
            ctx.fillStyle = this.theme.marker;
            ctx.beginPath();
            ctx.roundRect(px, 8, w, 18, 9);
            ctx.fill();
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.fillText(text, px + w / 2, 17.5);
        }
    }

    private drawTooltip(ctx: CanvasRenderingContext2D, tree: ReleaseTree | null): void {
        if (this.pointer === null || this.drag?.moved === true || this.hover?.kind !== 'release') {
            return;
        }
        const s = this.index.span(this.hover.id);
        if (s === undefined) {
            return;
        }
        const own = tree !== null && tree.root === s.id ? tree : this.index.tree(s.id, this.strategy, this.time());
        const deps = own.edges.filter((e) => e.from === s.id);
        const behind = own.edges.filter((e) => e.behind > 0).length;
        const days = Math.round((s.end - s.start) / TimeScale.DAY);
        const lines = [
            `${s.name}@${s.version}`,
            `${TimeScale.full(s.start, this.locale)} · ${s.end >= this.index.now ? this.labels.current : this.labels.untilNext(days)}`,
            deps.length > 0 ? this.labels.deps(deps.length, own.depth.size - 1, own.maxDepth) : this.labels.noDeps,
            ...(behind > 0 ? [this.labels.behind(behind)] : []),
            ...(s.deprecated ? [this.labels.deprecated] : [])
        ];
        ctx.font = ChartSurface.FONT;
        const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 22;
        const h = lines.length * 16 + 10;
        let x = this.pointer.x + 14, y = this.pointer.y + 16;
        if (x + w > this.width - 4) {
            x = this.pointer.x - w - 14;
        }
        if (y + h > this.height - 4) {
            y = this.pointer.y - h - 12;
        }
        ctx.fillStyle = this.dark ? 'rgba(14,18,32,0.96)' : 'rgba(255,255,255,0.97)';
        ctx.strokeStyle = this.colors.get(s.name) ?? this.theme.axis;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 6);
        ctx.fill();
        ctx.stroke();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        lines.forEach((l, i) => {
            ctx.font = i === 0 ? `600 12px ${ChartSurface.FONT_FAMILY}` : ChartSurface.FONT;
            ctx.fillStyle = i === 0 ? this.theme.title : l.includes('behind') ? (this.dark ? '#ffb347' : '#d9822b')
                : l === 'deprecated' ? '#ff5d6c' : this.theme.text;
            ctx.fillText(l, x + 11, y + 13 + i * 16);
        });
    }

    // ---- input -------------------------------------------------------------------------------------------------

    private pick(sx: number, sy: number): Hit | null {
        if (sy < ReleaseGraph.AXIS) {
            return null;
        }
        const row = this.rows.find((r) => sy >= r.y - this.scrollY - ReleaseGraph.GAP / 2 && sy < r.y - this.scrollY + r.h + ReleaseGraph.GAP / 2);
        if (row === undefined) {
            return null;
        }
        if (sx < this.x0) {
            return {kind: 'package', name: row.name};
        }
        const lane = Math.max(0, Math.min(row.lanes - 1, Math.floor((sy - (row.y - this.scrollY)) / this.laneH)));
        const t = ChartScale.fromPx(sx, this.range, this.x0, this.x1);
        const spans = this.index.spans(row.name).filter((s) => s.lane === lane);
        // a dot within 6 px wins (tiny releases are hard to hit otherwise)
        let best: Readonly<ReleaseSpan> | null = null, bd = 6;
        for (const s of spans) {
            const d = Math.abs(this.x(s.start) - sx);
            if (d < bd) {
                bd = d;
                best = s;
            }
        }
        best ??= spans.find((s) => s.start <= t && t < s.end) ?? null;

        return best !== null ? {kind: 'release', id: best.id} : null;
    }

    private readonly onDown = (e: PointerEvent): void => {
        this.drag = {...this.local(e), moved: false};
    };

    private readonly onMove = (e: PointerEvent): void => {
        const p = this.local(e);
        this.pointer = p;
        if (this.drag !== null && (e.buttons & 1) === 1) {
            const dx = p.x - this.drag.x, dy = p.y - this.drag.y;
            if (this.drag.moved || Math.hypot(dx, dy) > 3) {
                if (!this.drag.moved) {
                    this.canvas.setPointerCapture(e.pointerId);
                }
                this.drag.moved = true;
                const per = (this.range.max - this.range.min) / Math.max(1, this.x1 - this.x0);
                this.range = ChartScale.pan(this.range, -dx * per, this.limits);
                this.scrollY -= dy;
                this.drag.x = p.x;
                this.drag.y = p.y;
                this.userMoved = true;
                this.canvas.style.cursor = 'grabbing';
                this.events.emit('rangeChange', this.getRange());
                this.redraw();
                return;
            }
        }
        const inPlot = p.x >= this.x0 && p.x <= this.x1 && p.y >= ReleaseGraph.AXIS;
        const t = inPlot ? ChartScale.fromPx(p.x, this.range, this.x0, this.x1) : null;
        if (t !== this.cursor) {
            this.cursor = t;
            this.events.emit('cursor', t);
        }
        const hit = this.pick(p.x, p.y);
        const before = this.hover?.kind === 'release' ? this.hover.id : this.hover?.kind === 'package' ? `pkg:${this.hover.name}` : null;
        const after = hit?.kind === 'release' ? hit.id : hit?.kind === 'package' ? `pkg:${hit.name}` : null;
        this.hover = hit;
        if (before !== after) {
            this.events.emit('hover', hit?.kind === 'release' ? this.info(hit.id) : null);
        }
        this.canvas.style.cursor = hit !== null ? 'pointer' : 'grab';
        this.redraw();
    };

    private readonly onUp = (e: PointerEvent): void => {
        const d = this.drag;
        this.drag = null;
        if (this.canvas.hasPointerCapture(e.pointerId)) {
            this.canvas.releasePointerCapture(e.pointerId);
        }
        if (d !== null && !d.moved && e.type === 'pointerup') {
            const p = this.local(e);
            const hit = this.pick(p.x, p.y);
            if (hit?.kind === 'package') {
                this.packageFocus = this.packageFocus === hit.name ? null : hit.name;
                this.events.emit('packageClick', hit.name);
            } else {
                const id = hit?.kind === 'release' ? hit.id : null;
                this.pinned = id === null || id === this.pinned ? null : id;
                this.emitSelection();
            }
        }
        this.canvas.style.cursor = 'grab';
        this.redraw();
    };

    private readonly onLeave = (): void => {
        this.pointer = null;
        if (this.cursor !== null) {
            this.cursor = null;
            this.events.emit('cursor', null);
        }
        if (this.hover !== null) {
            const wasRelease = this.hover.kind === 'release';
            this.hover = null;
            if (wasRelease) {
                this.events.emit('hover', null);
            }
        }
        this.redraw();
    };

    private readonly onWheel = (e: WheelEvent): void => {
        e.preventDefault();
        const p = this.local(e);
        if (p.x < this.x0 || (e.shiftKey === false && Math.abs(e.deltaX) < Math.abs(e.deltaY) && e.altKey)) {
            this.scrollY += e.deltaY;
            this.redraw();
            return;
        }
        const span = this.range.max - this.range.min;
        if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
            const d = (e.shiftKey ? e.deltaY : e.deltaX) * span / Math.max(1, this.x1 - this.x0);
            this.range = ChartScale.pan(this.range, d, this.limits);
        } else {
            const at = ChartScale.fromPx(p.x, this.range, this.x0, this.x1);
            this.range = ChartScale.zoom(this.range, at, Math.exp(e.deltaY * 0.0015), this.limits, TimeScale.DAY * 3);
        }
        this.userMoved = true;
        this.events.emit('rangeChange', this.getRange());
        this.redraw();
    };

    private readonly onDblClick = (): void => {
        this.resetView();
    };

}
