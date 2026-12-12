import { Color } from '../util/Color';
import { ChartSurface } from './ChartSurface';
import { ChartThemeTokens } from './ChartTheme';
import { DiffNode, DiffStatus, FsWrite, ImageHistory, LayerIndex } from './LayerIndex';
import { TreemapCell, TreemapLayout, TreemapRect } from './TreemapLayout';

export type LayerColorBy = 'layer' | 'diff' | 'type';

export interface LayerTreemapOptions {
    data?: ImageHistory | LayerIndex;
    /** Tag to show (default the newest). */
    version?: string;
    /** Tag to compare against (default none). */
    compare?: string | null;
    /** Fill by the layer that wrote a file, by change against `compare`, or by file type (default 'layer'). */
    colorBy?: LayerColorBy;
    /** Layer colours by stack position (cycled). */
    palette?: string[];
    /** Zoom transitions when opening a directory (default true, off for reduced motion). */
    animate?: boolean;
    /** Breadcrumb strip with the open path and its size on top (default true; off when the host shows its own). */
    crumb?: boolean;
    /** Tooltip drawn on the canvas (default true; off when the host renders its own from the `hover` event). */
    tooltip?: boolean;
    theme?: 'dark' | 'light' | Partial<ChartThemeTokens>;
}

/** What a hovered / selected cell stands for. */
export interface LayerTreemapHover {
    path: string;
    name: string;
    dir: boolean;
    /** Bytes in the shown version (0 when removed). */
    size: number;
    /** Bytes in the compared version (0 when added / no comparison). */
    before: number;
    files: number;
    /** Against the compared version (null without one). */
    status: DiffStatus | null;
    counts: Record<DiffStatus, number>;
    /** Stack position of the layer that wrote it last (a directory: most of its bytes). */
    layer: number;
    digest: string;
    command: string;
    writes: FsWrite[];
    category: string;
}

export interface LayerTreemapEvents extends Record<string, unknown> {
    hover: LayerTreemapHover | null;
    select: LayerTreemapHover | null;
    /** The directory now filling the view. */
    pathChange: string;
}

interface Crumb {
    path: string;
    x0: number;
    x1: number;
}

/**
 * The merged filesystem of one container image version as a nested
 * squarified treemap: directories are framed groups with a header, files are
 * cells sized by bytes, filled by the layer that wrote them, by their change
 * against another version (removed files stay as hatched ghosts) or by type.
 * Click a directory to open it (zoom transition), the breadcrumb or a
 * double-click to go back up; click a file to select it. `highlightLayer`
 * lights everything one layer wrote.
 */
export class LayerTreemap extends ChartSurface<LayerTreemapEvents> {

    /** Layer colours by stack position. */
    public static readonly PALETTE: ReadonlyArray<string> = [
        '#5b8def', '#3fb6a8', '#a37ee8', '#e0a43a', '#e8664f', '#d45d9e', '#6cc070', '#c9b458', '#56b3e0', '#b08968'
    ];

    public static readonly STATUS_COLORS: Readonly<Record<Exclude<DiffStatus, 'same'>, string>> = Object.freeze({
        added: '#3ddc84', changed: '#ffb347', removed: '#ff5d6c'
    });

    public static readonly CATEGORY_COLORS: Readonly<Record<string, string>> = Object.freeze({
        binary: '#5b8def', library: '#a37ee8', code: '#3fb6a8', config: '#c9b458', docs: '#8d99ae',
        'package-db': '#e8664f', vcs: '#d45d9e', data: '#e0a43a'
    });

    private static readonly CRUMB = 28;
    private static readonly HEADER = 16;

    private index = new LayerIndex({layers: [], versions: []});
    private tag = '';
    private compareTag: string | null = null;
    private mode: LayerColorBy;
    private palette: string[];
    private readonly animate: boolean;
    /** Height of the breadcrumb strip (0 without one). */
    private readonly crumbHeight: number;
    private readonly showTooltip: boolean;
    private rootPath = '/';
    private tree: DiffNode | null = null;
    private viewRoot: DiffNode | null = null;
    private cells: TreemapCell<DiffNode>[] = [];
    private layoutKey = '';
    private anim: {from: TreemapRect; t0: number} | null = null;
    private hoverIndex = -1;
    private selected: string | null = null;
    private highlightDigest: string | null = null;
    private pointer: {x: number; y: number} | null = null;
    private crumbs: Crumb[] = [];
    private readonly categoryCache = new WeakMap<DiffNode, string>();
    /** Folders reached through a chain of single-folder parents, with the chain as their label. */
    private chainLabels = new Map<DiffNode, string>();

    public constructor(container: HTMLElement, options: LayerTreemapOptions = {}) {
        super(container, options.theme ?? 'dark');
        this.mode = options.colorBy ?? 'layer';
        this.palette = [...(options.palette ?? LayerTreemap.PALETTE)];
        this.animate = (options.animate ?? true) && !LayerTreemap.reducedMotion();
        this.crumbHeight = (options.crumb ?? true) ? LayerTreemap.CRUMB : 0;
        this.showTooltip = options.tooltip ?? true;
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.canvas.addEventListener('click', this.onClick);
        this.canvas.addEventListener('dblclick', this.onDblClick);
        if (options.data !== undefined) {
            this.setData(options.data, options.version, options.compare ?? null);
        }
    }

    // ---- public API ------------------------------------------------------------------------------------------

    /** Replace the image history; keeps the shown path when it still exists. */
    public setData(data: ImageHistory | LayerIndex, version?: string, compare?: string | null): void {
        this.index = data instanceof LayerIndex ? data : new LayerIndex(data);
        const tags = this.index.tags();
        const tag = version !== undefined && tags.includes(version) ? version : tags.includes(this.tag) ? this.tag : tags[tags.length - 1] ?? '';
        this.setVersion(tag, compare === undefined ? this.compareTag : compare);
    }

    /** The index the chart draws from (shared with a LayerHistory or the page). */
    public getIndex(): LayerIndex {
        return this.index;
    }

    /** Show `tag`, optionally against `compare` (null = no comparison, undefined = keep). */
    public setVersion(tag: string, compare?: string | null): void {
        this.tag = tag;
        if (compare !== undefined) {
            this.compareTag = compare !== null && compare !== tag && this.index.tags().includes(compare) ? compare : null;
        }
        this.rebuild(false);
    }

    public getVersion(): string {
        return this.tag;
    }

    public getCompare(): string | null {
        return this.compareTag;
    }

    public setColorBy(mode: LayerColorBy): void {
        this.mode = mode;
        this.rebuild(false);
    }

    public getColorBy(): LayerColorBy {
        return this.mode;
    }

    public setPalette(palette: ReadonlyArray<string>): void {
        this.palette = palette.length > 0 ? [...palette] : [...LayerTreemap.PALETTE];
        this.redraw();
    }

    /** Colour of a layer by its stack position. */
    public layerColor(index: number): string {
        return this.palette[((index % this.palette.length) + this.palette.length) % this.palette.length] ?? '#888';
    }

    /** Light the files a layer wrote (null clears). */
    public highlightLayer(digest: string | null): void {
        this.highlightDigest = digest;
        this.redraw();
    }

    /** Open a directory (a file path opens its directory and selects the file). */
    public focusPath(path: string, animate = true): void {
        if (this.tree === null) {
            return;
        }
        let p = LayerIndex.normalize(path);
        let node = LayerIndex.find(this.tree, p);
        while (node === null && p !== '/') {
            p = LayerIndex.parent(p);
            node = LayerIndex.find(this.tree, p);
        }
        if (node !== null && !node.dir) {
            this.selected = node.path;
            p = LayerIndex.parent(p);
        }
        this.go(p, animate);
    }

    /** The directory filling the view. */
    public getPath(): string {
        return this.rootPath;
    }

    /** One directory up. */
    public up(): void {
        if (this.rootPath !== '/') {
            this.go(LayerIndex.parent(this.rootPath), true);
        }
    }

    /** Back to the image root. */
    public resetView(): void {
        this.go('/', true);
    }

    /** Select a path (null clears); does not move the view. */
    public select(path: string | null): void {
        this.selected = path === null ? null : LayerIndex.normalize(path);
        this.redraw();
    }

    /** Info about a path in the shown version (null when it is not there). */
    public info(path: string): LayerTreemapHover | null {
        const n = this.tree === null ? null : LayerIndex.find(this.tree, path);

        return n === null ? null : this.describe(n);
    }

    public override destroy(): void {
        this.canvas.removeEventListener('pointermove', this.onMove);
        this.canvas.removeEventListener('pointerleave', this.onLeave);
        this.canvas.removeEventListener('click', this.onClick);
        this.canvas.removeEventListener('dblclick', this.onDblClick);
        super.destroy();
    }

    // ---- state ---------------------------------------------------------------------------------------------

    private static reducedMotion(): boolean {
        return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    private get dark(): boolean {
        const c = Color.parse(this.theme.background);

        return c === null || c.r + c.g + c.b < 384;
    }

    private get diffing(): boolean {
        return this.compareTag !== null;
    }

    private rebuild(keepAnim: boolean): void {
        if (this.tag === '' || !this.index.tags().includes(this.tag)) {
            this.tree = null;
            this.viewRoot = null;
            this.cells = [];
            this.redraw();

            return;
        }
        // removed files only show up as ghosts when colouring by change
        this.tree = this.diffing && this.mode === 'diff' ? this.index.diff(this.compareTag, this.tag) : this.index.diff(null, this.tag);
        let p = this.rootPath;
        while (p !== '/' && (LayerIndex.find(this.tree, p)?.dir ?? false) === false) {
            p = LayerIndex.parent(p);
        }
        if (!keepAnim) {
            this.anim = null;
        }
        this.layoutKey = '';
        this.hoverIndex = -1;
        if (p !== this.rootPath) {
            this.rootPath = p;
            this.events.emit('pathChange', p);
        }
        this.viewRoot = LayerIndex.find(this.tree, this.rootPath);
        this.redraw();
    }

    private go(path: string, animate: boolean): void {
        if (this.tree === null) {
            return;
        }
        const target = LayerIndex.find(this.tree, path);
        if (target === null || !target.dir) {
            return;
        }
        const old = this.cells;
        const oldRoot = this.rootPath;
        this.rootPath = target.path;
        this.viewRoot = target;
        this.layoutKey = '';
        this.hoverIndex = -1;
        this.layout();
        const plot = this.plot();
        if (animate && this.animate && oldRoot !== target.path && old.length > 0) {
            if (LayerIndex.within(target.path, oldRoot)) {
                // down: the new root grows out of its old cell
                const c = old.find((x) => x.node.path === target.path);
                if (c !== undefined) {
                    this.anim = {from: {x: c.x, y: c.y, w: c.w, h: c.h}, t0: performance.now()};
                }
            } else {
                // up: the old root shrinks into its new cell
                const c = this.cells.find((x) => x.node.path === oldRoot);
                if (c !== undefined && c.w > 0 && c.h > 0) {
                    const sx = plot.w / c.w;
                    const sy = plot.h / c.h;
                    this.anim = {
                        from: {x: plot.x - (c.x - plot.x) * sx, y: plot.y - (c.y - plot.y) * sy, w: plot.w * sx, h: plot.h * sy},
                        t0: performance.now()
                    };
                }
            }
        } else {
            this.anim = null;
        }
        this.events.emit('pathChange', this.rootPath);
        this.redraw();
    }

    private plot(): TreemapRect {
        return {x: 2, y: this.crumbHeight, w: Math.max(0, this.width - 4), h: Math.max(0, this.height - this.crumbHeight - 2)};
    }

    private layout(): void {
        const plot = this.plot();
        const key = `${plot.w}x${plot.h}`;
        if (this.viewRoot === null || key === this.layoutKey) {
            return;
        }
        this.layoutKey = key;
        this.chainLabels = new Map();
        // "opt/ › venv/ › lib/ › python3.11/" would cost four header strips: skip folders whose only content is one folder
        const compact = (c: DiffNode): DiffNode => {
            let x = c;
            let label = c.name;
            for (;;) {
                const kids = x.children.filter((k) => k.weight > 0);
                const only = kids[0];
                if (!x.dir || kids.length !== 1 || only === undefined || !only.dir) {
                    break;
                }
                x = only;
                label += '/' + x.name;
            }
            if (x !== c) {
                this.chainLabels.set(x, label);
            }

            return x;
        };
        this.cells = TreemapLayout.nest(this.viewRoot, plot, {
            children: (n) => n.children.map(compact),
            value: (n) => n.weight,
            header: LayerTreemap.HEADER,
            pad: 2,
            minGroup: 26,
            minArea: 0.8
        });
    }

    private describe(n: DiffNode): LayerTreemapHover {
        const node = n.afterNode ?? n.beforeNode;
        const stackTag = n.afterNode !== undefined ? this.tag : this.compareTag ?? this.tag;
        const layer = node?.layer ?? -1;
        const stack = this.index.stack(stackTag);
        // the drawn tree is only a diff in 'diff' mode; otherwise the comparison comes from the real one
        const real = this.compareTag === null ? null
            : this.mode === 'diff' ? n : LayerIndex.find(this.index.diff(this.compareTag, this.tag), n.path);

        return {
            path: n.path, name: n.name === '' ? '/' : n.name, dir: n.dir, size: n.after, before: real?.before ?? 0,
            files: node?.files ?? 0, status: real?.status ?? null, counts: {...(real ?? n).counts}, layer, digest: node?.digest ?? '',
            command: stack[layer]?.command ?? '', writes: node?.writes.map((w) => ({...w})) ?? [],
            category: n.dir ? this.dominantCategory(n) : LayerIndex.category(n.path)
        };
    }

    private dominantCategory(n: DiffNode): string {
        const hit = this.categoryCache.get(n);
        if (hit !== undefined) {
            return hit;
        }
        const bytes = new Map<string, number>();
        const walk = (x: DiffNode): void => {
            if (!x.dir) {
                const c = LayerIndex.category(x.path);
                bytes.set(c, (bytes.get(c) ?? 0) + x.weight);
            }
            x.children.forEach(walk);
        };
        walk(n);
        let best = 'data';
        let max = -1;
        for (const [c, b] of bytes) {
            if (b > max) {
                best = c;
                max = b;
            }
        }
        this.categoryCache.set(n, best);

        return best;
    }

    // ---- drawing -------------------------------------------------------------------------------------------

    protected draw(ctx: CanvasRenderingContext2D, now: number): boolean {
        this.layout();
        const plot = this.plot();
        let t = 1;
        if (this.anim !== null) {
            t = Math.min(1, (now - this.anim.t0) / 420);
            if (t >= 1) {
                this.anim = null;
            }
        }
        const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        const from = this.anim?.from ?? plot;
        const q = {
            x: from.x + (plot.x - from.x) * e, y: from.y + (plot.y - from.y) * e,
            w: from.w + (plot.w - from.w) * e, h: from.h + (plot.h - from.h) * e
        };
        const sx = plot.w > 0 ? q.w / plot.w : 1;
        const sy = plot.h > 0 ? q.h / plot.h : 1;
        const map = (c: TreemapRect): TreemapRect => ({x: q.x + (c.x - plot.x) * sx, y: q.y + (c.y - plot.y) * sy, w: c.w * sx, h: c.h * sy});

        ctx.save();
        ctx.beginPath();
        ctx.rect(plot.x, plot.y, plot.w, plot.h);
        ctx.clip();
        this.drawCells(ctx, map);
        ctx.restore();
        if (this.crumbHeight > 0) {
            this.drawCrumbs(ctx);
        }
        if (this.anim === null && this.showTooltip) {
            this.drawTooltip(ctx);
        }

        return this.anim !== null;
    }

    private drawCells(ctx: CanvasRenderingContext2D, map: (c: TreemapRect) => TreemapRect): void {
        const dark = this.dark;
        const stack = this.index.stack(this.tag);
        const hlIndex = this.highlightDigest === null ? -1 : stack.findIndex((l) => l.digest === this.highlightDigest);
        const hlBefore = this.highlightDigest === null || this.compareTag === null ? -1
            : this.index.stack(this.compareTag).findIndex((l) => l.digest === this.highlightDigest);
        const groupFill = dark ? 'rgba(255,255,255,0.035)' : 'rgba(20,40,80,0.035)';
        const groupStroke = dark ? 'rgba(255,255,255,0.12)' : 'rgba(20,40,80,0.16)';
        const gap = this.theme.background;
        const labels: {c: TreemapRect; cell: TreemapCell<DiffNode>; fill: string}[] = [];

        this.cells.forEach((cell) => {
            if (cell.depth === 0) {
                return;
            }
            const r = map(cell);
            if (r.w < 0.4 || r.h < 0.4) {
                return;
            }
            const n = cell.node;
            if (!cell.leaf) {
                ctx.fillStyle = groupFill;
                ctx.fillRect(r.x, r.y, r.w, r.h);
                ctx.strokeStyle = groupStroke;
                ctx.lineWidth = 1;
                ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
                labels.push({c: r, cell, fill: ''});

                return;
            }
            const fill = this.fillOf(n);
            ctx.globalAlpha = this.alphaOf(n, hlIndex, hlBefore);
            ctx.fillStyle = fill;
            ctx.fillRect(r.x, r.y, r.w, r.h);
            if (n.dir && r.w > 6 && r.h > 6) {
                // a directory too small to open: a darker inner frame tells it apart from a file
                ctx.strokeStyle = dark ? 'rgba(0,0,0,0.35)' : 'rgba(0,0,0,0.22)';
                ctx.strokeRect(r.x + 2.5, r.y + 2.5, r.w - 5, r.h - 5);
            }
            if (this.mode === 'diff' && n.status === 'removed' && r.w * r.h > 60) {
                this.hatch(ctx, r, dark ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.6)');
            }
            ctx.globalAlpha = 1;
            if (r.w > 2 && r.h > 2) {
                ctx.strokeStyle = gap;
                ctx.lineWidth = 1;
                ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
            }
            if (r.w > 44 && r.h > 15) {
                labels.push({c: r, cell, fill});
            }
        });

        // labels after all fills so group headers are never covered
        for (const {c, cell, fill} of labels) {
            this.drawLabel(ctx, c, cell, fill);
        }

        const outline = (path: string | null, color: string, width: number): void => {
            if (path === null) {
                return;
            }
            const cell = this.cells.find((c) => c.node.path === path);
            if (cell === undefined || cell.depth === 0) {
                return;
            }
            const r = map(cell);
            ctx.strokeStyle = color;
            ctx.lineWidth = width;
            ctx.strokeRect(r.x + width / 2, r.y + width / 2, r.w - width, r.h - width);
        };
        outline(this.selected, this.theme.select, 2);
        const hover = this.cells[this.hoverIndex];
        if (hover !== undefined && this.anim === null) {
            outline(hover.node.path, this.theme.hover, 2);
        }
    }

    private drawLabel(ctx: CanvasRenderingContext2D, r: TreemapRect, cell: TreemapCell<DiffNode>, fill: string): void {
        const n = cell.node;
        ctx.save();
        ctx.beginPath();
        ctx.rect(r.x, r.y, r.w, r.h);
        ctx.clip();
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        if (!cell.leaf) {
            if (r.w < 30) {
                ctx.restore();

                return;
            }
            const name = (this.chainLabels.get(n) ?? n.name) + '/';
            ctx.font = `600 11px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillStyle = this.theme.title;
            const nameText = LayerTreemap.fit(ctx, name, r.w - 10);
            ctx.fillText(nameText, r.x + 5, r.y + LayerTreemap.HEADER / 2 + 1);
            const used = ctx.measureText(nameText).width;
            ctx.font = ChartSurface.FONT;
            const size = this.sizeText(n);
            if (used + ctx.measureText(size).width + 18 < r.w) {
                ctx.fillStyle = this.theme.text;
                ctx.fillText(size, r.x + 5 + used + 8, r.y + LayerTreemap.HEADER / 2 + 1);
            }
            ctx.restore();

            return;
        }
        const ink = LayerTreemap.inkOn(fill);
        ctx.fillStyle = ink;
        ctx.font = `${n.dir ? '600 ' : ''}11px ${ChartSurface.FONT_FAMILY}`;
        const pad = n.dir ? 6 : 4;
        ctx.fillText(LayerTreemap.fit(ctx, (this.chainLabels.get(n) ?? n.name) + (n.dir ? '/' : ''), r.w - 2 * pad), r.x + pad, r.y + 9 + (n.dir ? 2 : 0));
        if (r.h > 30) {
            ctx.font = `10px ${ChartSurface.FONT_FAMILY}`;
            ctx.globalAlpha = 0.75;
            ctx.fillText(LayerTreemap.fit(ctx, this.sizeText(n), r.w - 2 * pad), r.x + pad, r.y + 22 + (n.dir ? 2 : 0));
            ctx.globalAlpha = 1;
        }
        ctx.restore();
    }

    private sizeText(n: DiffNode): string {
        if (this.mode === 'diff' && this.diffing) {
            if (n.status === 'removed') {
                return '−' + LayerIndex.formatBytes(n.before);
            }
            if (n.status === 'added') {
                return '+' + LayerIndex.formatBytes(n.after);
            }
            const d = n.after - n.before;
            if (d !== 0) {
                return `${LayerIndex.formatBytes(n.after)} (${d > 0 ? '+' : ''}${LayerIndex.formatBytes(d)})`;
            }
        }

        return LayerIndex.formatBytes(n.after);
    }

    private fillOf(n: DiffNode): string {
        const dark = this.dark;
        const neutral = dark ? '#3a4560' : '#c9d1de';
        if (this.mode === 'type') {
            return LayerTreemap.CATEGORY_COLORS[n.dir ? this.dominantCategory(n) : LayerIndex.category(n.path)] ?? neutral;
        }
        if (this.mode === 'diff') {
            if (!this.diffing) {
                return neutral;
            }
            let s: DiffStatus = n.status;
            if (n.dir && s === 'changed') {
                // a closed directory takes the colour of its biggest kind of change
                const b = n.bytes;
                const changes: [DiffStatus, number][] = [['added', b.added], ['changed', b.changed], ['removed', b.removed]];
                changes.sort((x, y) => y[1] - x[1]);
                const top = changes[0] as [DiffStatus, number];
                s = top[1] > 0 && top[1] >= 0.08 * n.weight ? top[0] : 'same';
            }

            return s === 'same' ? neutral : LayerTreemap.STATUS_COLORS[s];
        }
        const node = n.afterNode ?? n.beforeNode;

        return node === undefined || node.layer < 0 ? neutral : this.layerColor(node.layer);
    }

    private alphaOf(n: DiffNode, hl: number, hlBefore: number): number {
        if (this.highlightDigest === null) {
            return 1;
        }
        const node = n.afterNode ?? n.beforeNode;
        const index = n.afterNode !== undefined ? hl : hlBefore;
        if (node === undefined || index < 0) {
            return 0.16;
        }
        if (node.dir) {
            const frac = node.size > 0 ? (node.layerBytes[index] ?? 0) / node.size : 0;

            return 0.16 + 0.84 * frac;
        }
        if (node.layer === index) {
            return 1;
        }

        return node.writes.some((w) => w.layer === index) ? 0.5 : 0.16;
    }

    private hatch(ctx: CanvasRenderingContext2D, r: TreemapRect, color: string): void {
        ctx.save();
        ctx.beginPath();
        ctx.rect(r.x, r.y, r.w, r.h);
        ctx.clip();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let d = -r.h; d < r.w; d += 6) {
            ctx.moveTo(r.x + d, r.y + r.h);
            ctx.lineTo(r.x + d + r.h, r.y);
        }
        ctx.stroke();
        ctx.restore();
    }

    private drawCrumbs(ctx: CanvasRenderingContext2D): void {
        const y = LayerTreemap.CRUMB / 2;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        this.crumbs = [];
        if (this.viewRoot === null) {
            ctx.font = ChartSurface.FONT;
            ctx.fillStyle = this.theme.text;
            ctx.fillText('No image', 8, y);

            return;
        }
        const parts = this.rootPath === '/' ? [] : this.rootPath.split('/').filter((p) => p !== '');
        const segments = [{label: '/', path: '/'}, ...parts.map((p, i) => ({label: p, path: '/' + parts.slice(0, i + 1).join('/')}))];
        let x = 8;
        const hoverCrumb = this.pointer !== null && this.pointer.y < this.crumbHeight ? this.pointer.x : null;
        segments.forEach((s, i) => {
            const last = i === segments.length - 1;
            ctx.font = last ? `600 12px ${ChartSurface.FONT_FAMILY}` : `12px ${ChartSurface.FONT_FAMILY}`;
            const w = ctx.measureText(s.label).width;
            const hot = !last && hoverCrumb !== null && hoverCrumb >= x - 3 && hoverCrumb <= x + w + 3;
            ctx.fillStyle = last ? this.theme.title : hot ? this.theme.hover : this.theme.text;
            ctx.fillText(s.label, x, y);
            if (!last) {
                ctx.fillRect(x, y + 8, w, 1);
            }
            this.crumbs.push({path: s.path, x0: x - 3, x1: x + w + 3});
            x += w;
            if (!last) {
                ctx.font = `12px ${ChartSurface.FONT_FAMILY}`;
                ctx.fillStyle = this.theme.axis;
                ctx.fillText(i === 0 ? '' : ' / ', x, y);
                x += i === 0 ? 4 : ctx.measureText(' / ').width;
            }
        });
        // summary of the open directory on the right
        const n = this.viewRoot;
        const files = (n.afterNode?.files ?? 0);
        let text = `${LayerIndex.formatBytes(n.after)} · ${files.toLocaleString('en-US')} files`;
        if (this.diffing && this.compareTag !== null) {
            // the drawn tree is only a diff in 'diff' mode; otherwise look the folder up in the real one
            const real = this.mode === 'diff' ? n : LayerIndex.find(this.index.diff(this.compareTag, this.tag), this.rootPath);
            const d = real === null ? 0 : real.after - real.before;
            text += `  ·  ${d >= 0 ? '+' : ''}${LayerIndex.formatBytes(d)} vs ${this.compareTag}`;
        }
        ctx.font = ChartSurface.FONT;
        ctx.fillStyle = this.theme.text;
        ctx.textAlign = 'right';
        if (ctx.measureText(text).width + x + 30 < this.width) {
            ctx.fillText(text, this.width - 8, y);
        }
    }

    private drawTooltip(ctx: CanvasRenderingContext2D): void {
        const cell = this.cells[this.hoverIndex];
        if (this.pointer === null || cell === undefined || cell.depth === 0) {
            return;
        }
        const info = this.describe(cell.node);
        const lines: {text: string; color?: string; bold?: boolean}[] = [];
        lines.push({text: LayerTreemap.middle(info.path + (info.dir && info.path !== '/' ? '/' : ''), 64), bold: true});
        lines.push({text: info.dir
            ? `${LayerIndex.formatBytes(info.size)} · ${info.files.toLocaleString('en-US')} files`
            : `${LayerIndex.formatBytes(info.size)} · ${info.category}${cell.node.afterNode?.link !== undefined ? ' → ' + cell.node.afterNode.link : ''}`});
        if (info.status !== null && this.compareTag !== null) {
            const color = info.status === 'same' ? undefined : LayerTreemap.STATUS_COLORS[info.status];
            if (info.dir) {
                const c = info.counts;
                const d = info.size - info.before;
                lines.push({text: `vs ${this.compareTag}: +${c.added} · ~${c.changed} · −${c.removed} files (${d >= 0 ? '+' : ''}${LayerIndex.formatBytes(d)})`, color});
            } else if (info.status === 'changed') {
                lines.push({text: `vs ${this.compareTag}: changed ${LayerIndex.formatBytes(info.before)} → ${LayerIndex.formatBytes(info.size)}`, color});
            } else {
                lines.push({text: `vs ${this.compareTag}: ${info.status}${info.status === 'removed' ? ' (' + LayerIndex.formatBytes(info.before) + ')' : ''}`, color});
            }
        }
        if (info.layer >= 0) {
            const prefix = info.dir ? 'mostly layer' : 'layer';
            lines.push({text: `${prefix} #${info.layer} · ${LayerTreemap.middle(info.command, 52)}`, color: this.layerColor(info.layer)});
        }
        if (info.writes.length > 1) {
            const over = info.writes.slice(0, -1).reduce((s, w) => s + w.size, 0);
            lines.push({text: `written by ${info.writes.length} layers (#${info.writes.map((w) => w.layer).join(', #')}) — ${LayerIndex.formatBytes(over)} hidden`});
        }
        if (cell.leaf && info.dir) {
            lines.push({text: 'click to open'});
        }

        ctx.font = ChartSurface.FONT;
        const w = Math.max(...lines.map((l) => {
            ctx.font = l.bold === true ? `600 12px ${ChartSurface.FONT_FAMILY}` : ChartSurface.FONT;

            return ctx.measureText(l.text).width;
        })) + 22;
        const h = lines.length * 16 + 10;
        let x = this.pointer.x + 14;
        let y = this.pointer.y + 16;
        if (x + w > this.width - 4) {
            x = Math.max(4, this.pointer.x - w - 14);
        }
        if (y + h > this.height - 4) {
            y = Math.max(4, this.pointer.y - h - 12);
        }
        ctx.fillStyle = this.dark ? 'rgba(14,18,32,0.96)' : 'rgba(255,255,255,0.97)';
        ctx.strokeStyle = info.layer >= 0 && this.mode === 'layer' ? this.layerColor(info.layer) : this.theme.axis;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 6);
        ctx.fill();
        ctx.stroke();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        lines.forEach((l, i) => {
            ctx.font = l.bold === true ? `600 12px ${ChartSurface.FONT_FAMILY}` : ChartSurface.FONT;
            ctx.fillStyle = l.bold === true ? this.theme.title : l.color ?? this.theme.text;
            ctx.fillText(l.text, x + 11, y + 13 + i * 16);
        });
    }

    /** Dark or light text on a fill. */
    private static inkOn(fill: string): string {
        const c = Color.parse(fill);
        if (c === null) {
            return '#0d1322';
        }
        const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

        return l > 150 ? 'rgba(13,19,34,0.88)' : 'rgba(255,255,255,0.92)';
    }

    /** Cut `text` with an ellipsis to fit `max` px. */
    private static fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
        if (max <= 6) {
            return '';
        }
        if (ctx.measureText(text).width <= max) {
            return text;
        }
        let lo = 0;
        let hi = text.length;
        while (lo < hi) {
            const mid = Math.ceil((lo + hi) / 2);
            if (ctx.measureText(text.slice(0, mid) + '…').width <= max) {
                lo = mid;
            } else {
                hi = mid - 1;
            }
        }

        return lo === 0 ? '' : text.slice(0, lo) + '…';
    }

    /** Shorten in the middle ("/usr/lib/…/libssl.so.3"). */
    private static middle(text: string, max: number): string {
        if (text.length <= max) {
            return text;
        }
        const keep = Math.floor((max - 1) / 2);

        return text.slice(0, keep) + '…' + text.slice(text.length - keep);
    }

    // ---- input -------------------------------------------------------------------------------------------------

    private readonly onMove = (e: PointerEvent): void => {
        this.pointer = this.local(e);
        let i = -1;
        if (this.anim === null && this.pointer.y >= this.crumbHeight) {
            i = TreemapLayout.hit(this.cells, this.pointer.x, this.pointer.y);
            if (this.cells[i]?.depth === 0) {
                i = -1;
            }
        }
        const overCrumb = this.pointer.y < this.crumbHeight && this.crumbs.slice(0, -1).some((c) => this.pointer !== null
            && this.pointer.x >= c.x0 && this.pointer.x <= c.x1);
        const cell = this.cells[i];
        this.canvas.style.cursor = overCrumb || (cell !== undefined && cell.node.dir) ? 'pointer' : 'default';
        if (i !== this.hoverIndex) {
            this.hoverIndex = i;
            this.events.emit('hover', cell === undefined ? null : this.describe(cell.node));
        }
        this.redraw();
    };

    private readonly onLeave = (): void => {
        this.pointer = null;
        if (this.hoverIndex >= 0) {
            this.hoverIndex = -1;
            this.events.emit('hover', null);
        }
        this.redraw();
    };

    private readonly onClick = (e: MouseEvent): void => {
        const p = this.local(e);
        if (p.y < this.crumbHeight) {
            const c = this.crumbs.slice(0, -1).find((x) => p.x >= x.x0 && p.x <= x.x1);
            if (c !== undefined) {
                this.go(c.path, true);
            }

            return;
        }
        const i = TreemapLayout.hit(this.cells, p.x, p.y);
        const cell = this.cells[i];
        if (cell === undefined || cell.depth === 0) {
            return;
        }
        if (cell.node.dir) {
            // a group header or a closed directory opens it; the padding of an open group opens it too
            this.go(cell.node.path, true);

            return;
        }
        this.selected = cell.node.path;
        this.events.emit('select', this.describe(cell.node));
        this.redraw();
    };

    private readonly onDblClick = (e: MouseEvent): void => {
        const p = this.local(e);
        if (p.y >= this.crumbHeight) {
            const cell = this.cells[TreemapLayout.hit(this.cells, p.x, p.y)];
            if (cell === undefined || !cell.node.dir) {
                this.up();
            }
        }
    };

}
