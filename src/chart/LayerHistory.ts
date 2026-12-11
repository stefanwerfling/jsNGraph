import { Color } from '../util/Color';
import { ChartSurface } from './ChartSurface';
import { ChartThemeTokens } from './ChartTheme';
import { ImageHistory, LayerIndex, LayerSummary } from './LayerIndex';
import { LayerTreemap } from './LayerTreemap';

export interface LayerHistoryOptions {
    data?: ImageHistory | LayerIndex;
    /** Selected tag (default the newest). */
    version?: string;
    /** Compared tag (dashed frame; default none). */
    compare?: string | null;
    /** Layer colours by stack position (default LayerTreemap.PALETTE). */
    palette?: string[];
    /** Hatch the bytes of each layer a later layer hid (default true). */
    waste?: boolean;
    theme?: 'dark' | 'light' | Partial<ChartThemeTokens>;
}

export interface LayerHistoryHit {
    tag: string;
    digest: string;
    /** Stack position in that version. */
    index: number;
    layer: Readonly<LayerSummary>;
    /** Tags that contain the same layer. */
    usedBy: string[];
}

export interface LayerHistoryEvents extends Record<string, unknown> {
    versionClick: string;
    layerHover: LayerHistoryHit | null;
    layerClick: LayerHistoryHit;
}

interface Block {
    tag: string;
    col: number;
    index: number;
    digest: string;
    x: number;
    y: number;
    w: number;
    h: number;
    layer: LayerSummary;
}

/**
 * The versions of an image side by side: each a stacked bar of its layers
 * (bottom = base, height ∝ bytes, the part a later layer hid hatched), and
 * ribbons between neighbouring versions for every layer they share — the
 * build cache at a glance: where a rebuild started, what a new base image
 * replaced. Click a version to pick it, click a layer to pin it.
 */
export class LayerHistory extends ChartSurface<LayerHistoryEvents> {

    private static readonly LEFT = 60;
    private static readonly TOP = 14;
    private static readonly BOTTOM = 58;

    private index = new LayerIndex({layers: [], versions: []});
    private tag = '';
    private compareTag: string | null = null;
    private palette: string[];
    private showWaste: boolean;
    private highlightDigest: string | null = null;
    private blocks: Block[] = [];
    private columns: {tag: string; x: number; w: number}[] = [];
    private hover: Block | null = null;
    private hoverCol: string | null = null;
    private pointer: {x: number; y: number} | null = null;

    public constructor(container: HTMLElement, options: LayerHistoryOptions = {}) {
        super(container, options.theme ?? 'dark');
        this.palette = [...(options.palette ?? LayerTreemap.PALETTE)];
        this.showWaste = options.waste ?? true;
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.canvas.addEventListener('click', this.onClick);
        if (options.data !== undefined) {
            this.setData(options.data, options.version, options.compare ?? null);
        }
    }

    // ---- public API ------------------------------------------------------------------------------------------

    public setData(data: ImageHistory | LayerIndex, version?: string, compare?: string | null): void {
        this.index = data instanceof LayerIndex ? data : new LayerIndex(data);
        const tags = this.index.tags();
        this.setSelection(version !== undefined && tags.includes(version) ? version : tags.includes(this.tag) ? this.tag
            : tags[tags.length - 1] ?? '', compare === undefined ? this.compareTag : compare);
    }

    public getIndex(): LayerIndex {
        return this.index;
    }

    /** Selected version and the one it is compared with (null = none). */
    public setSelection(tag: string, compare: string | null = null): void {
        this.tag = tag;
        this.compareTag = compare !== tag ? compare : null;
        this.redraw();
    }

    public getVersion(): string {
        return this.tag;
    }

    public highlightLayer(digest: string | null): void {
        this.highlightDigest = digest;
        this.redraw();
    }

    public setWaste(on: boolean): void {
        this.showWaste = on;
        this.redraw();
    }

    public setPalette(palette: ReadonlyArray<string>): void {
        this.palette = palette.length > 0 ? [...palette] : [...LayerTreemap.PALETTE];
        this.redraw();
    }

    public layerColor(index: number): string {
        return this.palette[((index % this.palette.length) + this.palette.length) % this.palette.length] ?? '#888';
    }

    public override destroy(): void {
        this.canvas.removeEventListener('pointermove', this.onMove);
        this.canvas.removeEventListener('pointerleave', this.onLeave);
        this.canvas.removeEventListener('click', this.onClick);
        super.destroy();
    }

    // ---- drawing -------------------------------------------------------------------------------------------

    private get dark(): boolean {
        const c = Color.parse(this.theme.background);

        return c === null || c.r + c.g + c.b < 384;
    }

    private layout(): void {
        const tags = this.index.tags();
        const x0 = LayerHistory.LEFT;
        const x1 = this.width - 10;
        const y0 = LayerHistory.TOP;
        const y1 = this.height - LayerHistory.BOTTOM;
        const n = Math.max(1, tags.length);
        const slot = (x1 - x0) / n;
        const colW = Math.max(10, Math.min(64, slot * 0.5));
        const max = Math.max(1, ...tags.map((t) => this.index.summary(t).bytes)) * 1.04;
        const k = (y1 - y0) / max;
        this.blocks = [];
        this.columns = [];
        tags.forEach((tag, col) => {
            const cx = x0 + slot * (col + 0.5);
            const x = cx - colW / 2;
            this.columns.push({tag, x: x0 + slot * col, w: slot});
            let y = y1;
            const s = this.index.summary(tag);
            s.layers.forEach((l) => {
                const h = Math.max(2, l.bytes * k);
                this.blocks.push({tag, col, index: l.index, digest: l.digest, x, y: y - h, w: colW, h, layer: l});
                y -= h + 1;
            });
        });
    }

    protected draw(ctx: CanvasRenderingContext2D): boolean {
        this.layout();
        const tags = this.index.tags();
        if (tags.length === 0) {
            return false;
        }
        const dark = this.dark;
        const y0 = LayerHistory.TOP;
        const y1 = this.height - LayerHistory.BOTTOM;
        const max = Math.max(1, ...tags.map((t) => this.index.summary(t).bytes)) * 1.04;

        // selected / compared column backgrounds
        for (const c of this.columns) {
            if (c.tag === this.tag || c.tag === this.hoverCol) {
                ctx.fillStyle = c.tag === this.tag ? (dark ? 'rgba(255,255,255,0.06)' : 'rgba(20,40,80,0.06)')
                    : (dark ? 'rgba(255,255,255,0.03)' : 'rgba(20,40,80,0.03)');
                ctx.beginPath();
                ctx.roundRect(c.x + 3, y0 - 8, c.w - 6, this.height - y0 + 4, 6);
                ctx.fill();
            }
            if (c.tag === this.compareTag) {
                ctx.strokeStyle = this.theme.axis;
                ctx.setLineDash([4, 4]);
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.roundRect(c.x + 3.5, y0 - 7.5, c.w - 7, this.height - y0 + 3, 6);
                ctx.stroke();
                ctx.setLineDash([]);
            }
        }

        this.drawYAxis({x: LayerHistory.LEFT - 4, y: y0, w: this.width - LayerHistory.LEFT - 6, h: y1 - y0}, {min: 0, max},
            {grid: true, line: false, maxTicks: Math.max(2, Math.floor((y1 - y0) / 44)),
                format: (v) => LayerIndex.formatBytes(v, 0)});

        const hl = this.hover?.digest ?? this.highlightDigest;
        // ribbons between neighbours for shared layers
        for (let col = 0; col + 1 < tags.length; col++) {
            const left = this.blocks.filter((b) => b.col === col);
            const right = new Map(this.blocks.filter((b) => b.col === col + 1).map((b) => [b.digest, b]));
            for (const a of left) {
                const b = right.get(a.digest);
                if (b === undefined) {
                    continue;
                }
                const lit = hl === a.digest;
                ctx.fillStyle = Color.withAlpha(this.layerColor(a.index), lit ? 0.55 : hl !== null ? 0.08 : 0.28);
                const ax = a.x + a.w;
                const bx = b.x;
                const mx = (ax + bx) / 2;
                ctx.beginPath();
                ctx.moveTo(ax, a.y);
                ctx.bezierCurveTo(mx, a.y, mx, b.y, bx, b.y);
                ctx.lineTo(bx, b.y + b.h);
                ctx.bezierCurveTo(mx, b.y + b.h, mx, a.y + a.h, ax, a.y + a.h);
                ctx.closePath();
                ctx.fill();
            }
        }

        // layer blocks
        for (const b of this.blocks) {
            const color = this.layerColor(b.index);
            ctx.globalAlpha = hl === null || hl === b.digest ? 1 : 0.35;
            ctx.fillStyle = color;
            ctx.fillRect(b.x, b.y, b.w, b.h);
            if (this.showWaste && b.layer.wasted > 0 && b.layer.bytes > 0) {
                const wh = Math.max(1, b.h * Math.min(1, b.layer.wasted / b.layer.bytes));
                ctx.save();
                ctx.beginPath();
                ctx.rect(b.x, b.y, b.w, wh);
                ctx.clip();
                ctx.fillStyle = dark ? 'rgba(10,14,26,0.45)' : 'rgba(255,255,255,0.5)';
                ctx.fillRect(b.x, b.y, b.w, wh);
                ctx.strokeStyle = dark ? 'rgba(10,14,26,0.7)' : 'rgba(255,255,255,0.85)';
                ctx.lineWidth = 1.2;
                ctx.beginPath();
                for (let d = -wh; d < b.w; d += 5) {
                    ctx.moveTo(b.x + d, b.y + wh);
                    ctx.lineTo(b.x + d + wh, b.y);
                }
                ctx.stroke();
                ctx.restore();
            }
            // a layer first built in this version gets a bright edge on the left
            if (this.index.firstUse(b.digest) === b.tag && b.col > 0) {
                ctx.fillStyle = dark ? '#ffffff' : '#111827';
                ctx.fillRect(b.x - 3, b.y, 2, b.h);
            }
            ctx.globalAlpha = 1;
            if (hl === b.digest) {
                ctx.strokeStyle = this.theme.select;
                ctx.lineWidth = 1.5;
                ctx.strokeRect(b.x - 0.75, b.y - 0.75, b.w + 1.5, b.h + 1.5);
            }
        }

        this.drawLabels(ctx, y1);
        this.drawTooltip(ctx);

        return false;
    }

    private drawLabels(ctx: CanvasRenderingContext2D, y1: number): void {
        const tags = this.index.tags();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        this.columns.forEach((c, i) => {
            const cx = c.x + c.w / 2;
            const s = this.index.summary(c.tag);
            const sel = c.tag === this.tag;
            ctx.font = `${sel ? 700 : 600} 12px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillStyle = sel ? this.theme.marker : this.theme.title;
            ctx.fillText(c.tag, cx, y1 + 8);
            ctx.font = `10.5px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillStyle = this.theme.text;
            ctx.fillText(LayerIndex.formatBytes(s.bytes, 0), cx, y1 + 24);
            const prev = i > 0 ? tags[i - 1] : undefined;
            if (prev !== undefined) {
                const d = s.bytes - this.index.summary(prev).bytes;
                const pct = Math.round((d / Math.max(1, this.index.summary(prev).bytes)) * 100);
                ctx.fillStyle = d > 0 ? '#ff7a85' : d < 0 ? '#3ddc84' : this.theme.text;
                ctx.fillText(`${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(pct)} %`, cx, y1 + 39);
            } else {
                ctx.fillStyle = this.theme.text;
                ctx.fillText(`${s.layers.length} layers`, cx, y1 + 39);
            }
        });
    }

    private drawTooltip(ctx: CanvasRenderingContext2D): void {
        const b = this.hover;
        if (b === null || this.pointer === null) {
            return;
        }
        const used = this.index.usedBy(b.digest);
        const l = b.layer;
        const lines: {text: string; color?: string; bold?: boolean}[] = [
            {text: `${b.tag} · layer #${b.index}`, bold: true},
            {text: l.command, color: this.layerColor(b.index)},
            {text: `${LayerIndex.formatBytes(l.bytes)} · ${l.files.toLocaleString('en-US')} files`},
            {text: `+${l.added} new · ~${l.modified} changed · −${l.removed} deleted`},
            {text: l.wasted > 0 ? `${LayerIndex.formatBytes(l.wasted)} hidden by later layers` : 'nothing hidden by later layers',
                color: l.wasted > 0 ? '#ff7a85' : undefined},
            {text: used.length > 1 ? `shared by ${used.join(', ')}` : `only in ${b.tag}`},
            {text: b.digest}
        ];
        // the panel is narrow: every line is cut to the canvas width
        const maxText = Math.max(40, this.width - 30);
        for (const line of lines) {
            ctx.font = line.bold === true ? `600 12px ${ChartSurface.FONT_FAMILY}` : ChartSurface.FONT;
            line.text = LayerHistory.fit(ctx, line.text, maxText);
        }
        const w = Math.max(...lines.map((x) => {
            ctx.font = x.bold === true ? `600 12px ${ChartSurface.FONT_FAMILY}` : ChartSurface.FONT;

            return ctx.measureText(x.text).width;
        })) + 22;
        const h = lines.length * 16 + 10;
        let x = this.pointer.x + 14;
        let y = this.pointer.y + 14;
        if (x + w > this.width - 4) {
            x = this.pointer.x - w - 14;
        }
        x = Math.max(4, Math.min(x, this.width - w - 4));
        if (y + h > this.height - 4) {
            y = Math.max(4, this.height - h - 4);
        }
        ctx.fillStyle = this.dark ? 'rgba(14,18,32,0.96)' : 'rgba(255,255,255,0.97)';
        ctx.strokeStyle = this.layerColor(b.index);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 6);
        ctx.fill();
        ctx.stroke();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        lines.forEach((line, i) => {
            ctx.font = line.bold === true ? `600 12px ${ChartSurface.FONT_FAMILY}` : ChartSurface.FONT;
            ctx.fillStyle = line.bold === true ? this.theme.title : line.color ?? this.theme.text;
            ctx.fillText(line.text, x + 11, y + 13 + i * 16);
        });
    }

    /** Cut `text` with an ellipsis to fit `max` px. */
    private static fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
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

        return text.slice(0, lo) + '…';
    }

    // ---- input -------------------------------------------------------------------------------------------------

    private hitAt(x: number, y: number): {block: Block | null; col: string | null} {
        const block = this.blocks.find((b) => x >= b.x - 3 && x <= b.x + b.w + 3 && y >= b.y - 0.5 && y <= b.y + b.h + 0.5) ?? null;
        const col = this.columns.find((c) => x >= c.x && x < c.x + c.w)?.tag ?? null;

        return {block, col};
    }

    private toHit(b: Block): LayerHistoryHit {
        return {tag: b.tag, digest: b.digest, index: b.index, layer: {...b.layer}, usedBy: this.index.usedBy(b.digest)};
    }

    private readonly onMove = (e: PointerEvent): void => {
        this.pointer = this.local(e);
        const {block, col} = this.hitAt(this.pointer.x, this.pointer.y);
        this.canvas.style.cursor = block !== null || col !== null ? 'pointer' : 'default';
        if (block !== this.hover) {
            this.hover = block;
            this.events.emit('layerHover', block === null ? null : this.toHit(block));
        }
        this.hoverCol = col;
        this.redraw();
    };

    private readonly onLeave = (): void => {
        this.pointer = null;
        this.hoverCol = null;
        if (this.hover !== null) {
            this.hover = null;
            this.events.emit('layerHover', null);
        }
        this.redraw();
    };

    private readonly onClick = (e: MouseEvent): void => {
        const p = this.local(e);
        const {block, col} = this.hitAt(p.x, p.y);
        if (block !== null) {
            if (block.tag !== this.tag) {
                this.events.emit('versionClick', block.tag);
            }
            this.events.emit('layerClick', this.toHit(block));
        } else if (col !== null) {
            this.events.emit('versionClick', col);
        }
    };

}
