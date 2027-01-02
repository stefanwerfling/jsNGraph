import { ImageCache } from '../render/ImageCache';
import { ChartSurface } from './ChartSurface';
import { AtlasPlacement, AtlasRecord, AtlasRect, RecordAtlasData, RecordAtlasLayout } from './RecordAtlasLayout';

/** Colours of the atlas chrome (clusters and statuses bring their own). */
export interface RecordAtlasColors {
    background: string;
    /** Card paper. */
    paper: string;
    /** Group panels. */
    panel: string;
    ink: string;
    muted: string;
    line: string;
    hair: string;
}

export interface RecordAtlasOptions {
    data: RecordAtlasData;
    colors?: 'light' | 'dark' | Partial<RecordAtlasColors>;
    /** Band headings with their subtitles. */
    bands?: Partial<Record<'what' | 'where' | 'when', {title: string; sub?: string}>>;
    /** Deepest zoom (default 90). */
    maxZoom?: number;
    /** Font family of the headings (default a serif). */
    serif?: string;
}

/** What the pointer is on. */
export interface AtlasTarget {
    kind: 'record' | 'holder' | 'year' | 'group' | 'cluster' | 'holderGroup';
    id: string;
    /** Year under the pointer in the time band. */
    year?: number;
}

export interface RecordAtlasEvents extends Record<string, unknown> {
    hover: (AtlasTarget & {x: number; y: number}) | null;
    select: {kind: 'record' | 'holder'; id: string} | null;
    yearChange: {year: number | null};
    viewChange: {zoom: number};
}

interface Cam {
    x: number;
    y: number;
    z: number;
}

/**
 * A catalogue as one zoom map (after the "document atlas" of
 * kravtsovd/agentic-genealogy): record types packed in clusters → groups,
 * the places that keep them with a count and a colour stripe per cluster,
 * and a time band where every type is a bar and a year is as wide as the
 * types alive in it. Selecting a type runs curves to its holders and its
 * years; selecting a holder runs curves from everything it keeps. Filters
 * (`setFilter`, `setYear`) dim the rest, holders count only what is lit.
 * World = the view at zoom 1, so nothing rewraps while zooming: wheel zooms
 * at the pointer, drag pans, a click on a heading flies there.
 */
export class RecordAtlas extends ChartSurface<RecordAtlasEvents> {

    public static readonly LIGHT: Readonly<RecordAtlasColors> = Object.freeze({
        background: '#efe9dc', paper: '#fbf8f1', panel: '#f6f1e6', ink: '#23201b', muted: '#6f675a', line: '#d5cbb8', hair: '#e4dccb'
    });

    public static readonly DARK: Readonly<RecordAtlasColors> = Object.freeze({
        background: '#121416', paper: '#1e2124', panel: '#181b1e', ink: '#ece7dc', muted: '#a39c8e', line: '#3a3e42', hair: '#2a2e32'
    });

    private static readonly SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

    private data: RecordAtlasData;
    private colors: RecordAtlasColors;
    private readonly bandText: Record<'what' | 'where' | 'when', {title: string; sub?: string}>;
    private readonly maxZoom: number;
    private readonly serif: string;
    private readonly images: ImageCache;
    private place: AtlasPlacement | null = null;
    private cam: Cam = {x: 0, y: 0, z: 1};
    private flight: {t: number; a: Cam; b: Cam; d: number} | null = null;
    private recordById = new Map<string, AtlasRecord>();
    private clusterOf = new Map<string, string>();
    private colorOf = new Map<string, string>();
    private statusColor = new Map<string, string>();
    private heldBy = new Map<string, AtlasRecord[]>();
    private filter: ((r: Readonly<AtlasRecord>) => boolean) | null = null;
    private year: number | null = null;
    private lit = new Set<string>();
    private litHolders = new Set<string>();
    private highlighted: Set<string> | null = null;
    private selected: {kind: 'record' | 'holder'; id: string} | null = null;
    private hover: AtlasTarget | null = null;
    private drag: {x: number; y: number; moved: boolean} | null = null;
    private pinch = new Map<number, {x: number; y: number}>();
    private lastZoom = 1;

    public constructor(container: HTMLElement, options: RecordAtlasOptions) {
        super(container, 'light');
        this.data = RecordAtlas.copyData(options.data);
        this.colors = RecordAtlas.resolveColors(options.colors);
        this.bandText = {
            what: options.bands?.what ?? {title: 'What was written down'},
            where: options.bands?.where ?? {title: 'Where it is kept'},
            when: options.bands?.when ?? {title: 'When it existed'}
        };
        this.maxZoom = options.maxZoom ?? 90;
        this.serif = options.serif ?? '"PT Serif", Georgia, "Times New Roman", serif';
        this.images = new ImageCache(() => this.redraw());
        this.index();
        this.canvas.style.cursor = 'grab';
        this.canvas.addEventListener('pointerdown', this.onDown);
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerup', this.onUp);
        this.canvas.addEventListener('pointercancel', this.onUp);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.canvas.addEventListener('wheel', this.onWheel, {passive: false});
        this.canvas.addEventListener('dblclick', this.onDblClick);
        this.redraw();
    }

    // ---- public API -----------------------------------------------------------------------------------------

    /** New data (e.g. another language); the camera stays, the selection stays when its id still exists. */
    public setData(data: RecordAtlasData): this {
        this.data = RecordAtlas.copyData(data);
        this.index();
        this.place = null;
        if (this.selected !== null && !(this.selected.kind === 'record' ? this.recordById.has(this.selected.id) : this.data.holders.some((h) => h.id === this.selected!.id))) {
            this.selected = null;
            this.events.emit('select', null);
        }
        this.redraw();

        return this;
    }

    public getData(): RecordAtlasData {
        return RecordAtlas.copyData(this.data);
    }

    public setColors(colors: 'light' | 'dark' | Partial<RecordAtlasColors>): this {
        this.colors = RecordAtlas.resolveColors(colors);
        this.redraw();

        return this;
    }

    /** Keep only records passing `predicate` lit (null = all). */
    public setFilter(predicate: ((r: Readonly<AtlasRecord>) => boolean) | null): this {
        this.filter = predicate;
        this.relight();

        return this;
    }

    /** Keep only records alive in `year` lit (null = any year). */
    public setYear(year: number | null): this {
        const y = year === null || !Number.isFinite(year) ? null : Math.round(year);

        if (y !== this.year) {
            this.year = y;
            this.relight();
            this.events.emit('yearChange', {year: y});
        }

        return this;
    }

    public getYear(): number | null {
        return this.year;
    }

    /** Ids of the records that pass the filters. */
    public getVisible(): string[] {
        return [...this.lit];
    }

    /** Ring these records / holders (null clears). */
    public highlight(ids: readonly string[] | null): this {
        this.highlighted = ids === null ? null : new Set(ids);
        this.redraw();

        return this;
    }

    /** Select a record or a holder (curves to its partners), null clears. */
    public select(id: string | null): this {
        const next = id === null ? null : this.recordById.has(id) ? {kind: 'record' as const, id: id} : this.data.holders.some((h) => h.id === id) ? {kind: 'holder' as const, id: id} : null;

        if (JSON.stringify(next) !== JSON.stringify(this.selected)) {
            this.selected = next;
            this.events.emit('select', next === null ? null : {...next});
        }
        this.redraw();

        return this;
    }

    public getSelection(): {kind: 'record' | 'holder'; id: string} | null {
        return this.selected === null ? null : {...this.selected};
    }

    /** Fly to a record, holder, group or cluster (its box fills the view). */
    public focus(id: string, durationMs = 620): this {
        const p = this.layout();
        const r = p?.records.get(id) ?? p?.holders.get(id);

        if (r !== undefined) {
            const pad = Math.max(r.w, r.h) * 0.9;

            this.flyTo({x: r.x - pad, y: r.y - pad * 0.7, w: r.w + 2 * pad, h: r.h + 2 * pad * 0.7}, durationMs);
        } else {
            const box = p?.groups.get(id) ?? p?.clusters.get(id) ?? p?.holderGroups.get(id) ?? p?.lanes.get(id);

            if (box !== undefined) {
                this.flyTo(box, durationMs);
            }
        }

        return this;
    }

    /** Back to the whole map. */
    public resetView(durationMs = 620): this {
        const p = this.layout();

        if (p !== null) {
            this.flyTo({x: 0, y: 0, w: p.width, h: p.height}, durationMs, 0);
        }

        return this;
    }

    /** Zoom by a factor about the centre. */
    public zoomBy(factor: number): this {
        this.zoomAt(this.width / 2, this.height / 2, factor);

        return this;
    }

    public get zoom(): number {
        return this.cam.z;
    }

    /** Screen point of a record / holder card centre (null when unknown). */
    public pointOf(id: string): {x: number; y: number} | null {
        const p = this.layout();
        const r = p?.records.get(id) ?? p?.holders.get(id);

        return r === undefined ? null : {x: this.sx(r.x + r.w / 2), y: this.sy(r.y + r.h / 2)};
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

    // ---- state ----------------------------------------------------------------------------------------------

    private index(): void {
        this.recordById = new Map(this.data.records.map((r) => [r.id, r]));
        this.clusterOf = new Map();
        this.colorOf = new Map();
        for (const k of this.data.clusters) {
            this.colorOf.set(k.id, k.color);
            for (const g of k.groups) {
                this.clusterOf.set(g.id, k.id);
            }
        }
        this.statusColor = new Map((this.data.statuses ?? []).map((s) => [s.id, s.color]));
        this.heldBy = new Map(this.data.holders.map((h) => [h.id, []]));
        for (const r of this.data.records) {
            for (const h of r.holders) {
                this.heldBy.get(h)?.push(r);
            }
        }
        this.relight();
    }

    private relight(): void {
        this.lit = new Set(this.data.records.filter((r) => (this.filter === null || this.filter(r)) && (this.year === null || (r.from <= this.year && r.to >= this.year))).map((r) => r.id));
        this.litHolders = new Set();
        for (const id of this.lit) {
            for (const h of this.recordById.get(id)!.holders) {
                this.litHolders.add(h);
            }
        }
        this.redraw();
    }

    private recordColor(r: AtlasRecord): string {
        return this.colorOf.get(this.clusterOf.get(r.group) ?? '') ?? this.colors.muted;
    }

    private layout(): AtlasPlacement | null {
        if (this.width <= 0 || this.height <= 0) {
            return null;
        }
        if (this.place === null || this.place.width !== this.width || this.place.height !== this.height) {
            const old = this.place;

            this.place = RecordAtlasLayout.place(this.data, this.width, this.height);
            if (old !== null && (old.width !== this.width || old.height !== this.height)) {
                const cx = (this.cam.x + old.width / 2 / this.cam.z) / old.width, cy = (this.cam.y + old.height / 2 / this.cam.z) / old.height;

                this.cam.x = cx * this.width - this.width / 2 / this.cam.z;
                this.cam.y = cy * this.height - this.height / 2 / this.cam.z;
                this.cam = this.clamp(this.cam);
            }
        }

        return this.place;
    }

    // ---- camera ---------------------------------------------------------------------------------------------

    private clamp(c: Cam): Cam {
        const z = Math.max(1, Math.min(this.maxZoom, c.z));
        const vw = this.width / z, vh = this.height / z;

        return {z: z, x: Math.max(0, Math.min(this.width - vw, c.x)), y: Math.max(0, Math.min(this.height - vh, c.y))};
    }

    private sx(x: number): number {
        return (x - this.cam.x) * this.cam.z;
    }

    private sy(y: number): number {
        return (y - this.cam.y) * this.cam.z;
    }

    private zoomAt(px: number, py: number, f: number): void {
        this.flight = null;

        const wx = this.cam.x + px / this.cam.z, wy = this.cam.y + py / this.cam.z;
        const z = Math.max(1, Math.min(this.maxZoom, this.cam.z * f));

        this.cam = this.clamp({z: z, x: wx - px / z, y: wy - py / z});
        this.redraw();
    }

    private flyTo(r: AtlasRect, durationMs: number, pad = 0.06): void {
        const z = Math.max(1, Math.min(this.maxZoom, Math.min(this.width * (1 - 2 * pad) / r.w, this.height * (1 - 2 * pad) / r.h)));
        const end = this.clamp({z: z, x: r.x + r.w / 2 - this.width / 2 / z, y: r.y + r.h / 2 - this.height / 2 / z});
        const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

        if (durationMs <= 0 || reduced) {
            this.cam = end;
            this.flight = null;
        } else {
            this.flight = {t: -1, a: {...this.cam}, b: end, d: durationMs};
        }
        this.redraw();
    }

    /** One flight step; zoom geometric, the centre follows the visible width so it looks even. */
    private step(now: number): boolean {
        const f = this.flight;

        if (f === null) {
            return false;
        }
        if (f.t < 0) {
            f.t = now;
        }

        const k = Math.min(1, (now - f.t) / f.d), e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
        const {a, b} = f, W = this.width, H = this.height;
        const z = a.z * (b.z / a.z) ** e;
        const m = Math.abs(b.z - a.z) < 1e-6 ? e : (1 / z - 1 / a.z) / (1 / b.z - 1 / a.z);
        const ax = a.x + W / 2 / a.z, ay = a.y + H / 2 / a.z, bx = b.x + W / 2 / b.z, by = b.y + H / 2 / b.z;

        this.cam = {z: z, x: ax + (bx - ax) * m - W / 2 / z, y: ay + (by - ay) * m - H / 2 / z};
        if (k >= 1) {
            this.cam = {...b};
            this.flight = null;
        }

        return this.flight !== null;
    }

    // ---- drawing --------------------------------------------------------------------------------------------

    protected draw(ctx: CanvasRenderingContext2D, timeMs: number): boolean {
        const p = this.layout();

        ctx.fillStyle = this.colors.background;
        ctx.fillRect(0, 0, this.width, this.height);
        if (p === null) {
            return false;
        }

        const flying = this.step(timeMs);

        this.drawRecords(ctx, p);
        this.drawHolders(ctx, p);
        this.drawTime(ctx, p);
        this.drawCurves(ctx, p);
        for (const k of ['what', 'where', 'when'] as const) {
            const t = this.bandText[k];

            this.heading(ctx, t.title, {...p.bands[k], h: 15 * p.scale}, 15 * p.scale, 11.6 * p.scale, 20, this.colors.ink, 700, t.sub);
        }
        if (Math.abs(this.cam.z - this.lastZoom) > 1e-3) {
            this.lastZoom = this.cam.z;
            this.events.emit('viewChange', {zoom: this.cam.z});
        }

        return flying;
    }

    private vis(r: AtlasRect): AtlasRect | null {
        const x = this.sx(r.x), y = this.sy(r.y), w = r.w * this.cam.z, h = r.h * this.cam.z;

        return x < this.width && y < this.height && x + w > 0 && y + h > 0 ? {x: x, y: y, w: w, h: h} : null;
    }

    private static rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
        const q = Math.max(0, Math.min(r, w / 2, h / 2));

        ctx.beginPath();
        ctx.moveTo(x + q, y);
        ctx.arcTo(x + w, y, x + w, y + h, q);
        ctx.arcTo(x + w, y + h, x, y + h, q);
        ctx.arcTo(x, y + h, x, y, q);
        ctx.arcTo(x, y, x + w, y, q);
        ctx.closePath();
    }

    private static fit(ctx: CanvasRenderingContext2D, s: string, w: number): string {
        if (ctx.measureText(s).width <= w) {
            return s;
        }

        let lo = 0, hi = s.length;

        while (lo < hi) {
            const m = (lo + hi + 1) >> 1;

            if (ctx.measureText(s.slice(0, m) + '…').width <= w) {
                lo = m;
            } else {
                hi = m - 1;
            }
        }

        return lo > 2 ? s.slice(0, lo).trimEnd() + '…' : '';
    }

    private static wrap(ctx: CanvasRenderingContext2D, s: string, w: number, max: number): string[] {
        const out: string[] = [];
        let line = '';

        for (const word of s.split(' ')) {
            const next = line ? line + ' ' + word : word;

            if (ctx.measureText(next).width <= w || !line) {
                line = next;
            } else {
                out.push(line);
                line = word;
            }
        }
        out.push(line);
        if (out.length > max) {
            out.length = max;
            out[max - 1] = RecordAtlas.fit(ctx, out[max - 1] + ' …', w) || out[max - 1]!;
        }

        return out.map((q) => ctx.measureText(q).width > w ? RecordAtlas.fit(ctx, q, w) || q : q);
    }

    /** A heading that grows with the zoom up to `max` px and stays inside the visible part of its box. */
    private heading(ctx: CanvasRenderingContext2D, text: string, r: AtlasRect, hdr: number, size: number, max: number, color: string, weight: number, extra?: string): void {
        const v = this.vis(r);

        if (v === null) {
            return;
        }

        const f = Math.min(size * this.cam.z, max);

        if (f < 7.4) {
            return;
        }

        const h = hdr * this.cam.z, x = Math.max(v.x + 3, 8), room = Math.min(v.x + v.w, this.width) - x - 4;

        if (room < 24 || v.y + h < 0) {
            return;
        }

        const y = v.y + Math.min(h, Math.max(f * 1.25, h * 0.86)) - f * 0.12;

        ctx.font = `${weight} ${f}px ${this.serif}`;
        ctx.fillStyle = color;
        ctx.textBaseline = 'alphabetic';
        ctx.textAlign = 'left';

        const t = RecordAtlas.fit(ctx, text, room);

        ctx.fillText(t, x, y);
        if (extra !== undefined && t === text) {
            const w = ctx.measureText(t).width;

            ctx.font = `${Math.max(8, f * 0.72)}px ${RecordAtlas.SANS}`;

            const e = ' ' + extra;

            if (w + ctx.measureText(e).width < room) {
                ctx.fillStyle = this.colors.muted;
                ctx.fillText(e, x + w, y);
            }
        }
    }

    private isLit(id: string): boolean {
        return this.lit.has(id);
    }

    private drawRecords(ctx: CanvasRenderingContext2D, p: AtlasPlacement): void {
        const c = this.colors, S = p.scale, z = this.cam.z;

        for (const k of this.data.clusters) {
            const kr = p.clusters.get(k.id);
            const v = kr === undefined ? null : this.vis(kr);

            if (v === null) {
                continue;
            }

            const n = k.groups.reduce((a, g) => a + this.data.records.filter((r) => r.group === g.id && this.isLit(r.id)).length, 0);

            ctx.fillStyle = c.background;
            RecordAtlas.rr(ctx, v.x, v.y, v.w, v.h, 6 * z);
            ctx.fill();
            ctx.globalAlpha = 0.1;
            ctx.fillStyle = k.color;
            ctx.fill();
            ctx.globalAlpha = 0.55;
            ctx.strokeStyle = k.color;
            ctx.lineWidth = 1.2;
            ctx.stroke();
            ctx.globalAlpha = 1;
            this.heading(ctx, k.label, kr!, 17 * S, 13.5 * S, 24, k.color, 700, String(n));
            for (const g of k.groups) {
                const gr = p.groups.get(g.id);
                const gv = gr === undefined ? null : this.vis(gr);

                if (gv === null) {
                    continue;
                }
                ctx.fillStyle = c.panel;
                ctx.globalAlpha = 0.72;
                RecordAtlas.rr(ctx, gv.x, gv.y, gv.w, gv.h, 4 * z);
                ctx.fill();
                ctx.globalAlpha = 1;
                if (this.hover?.kind === 'group' && this.hover.id === g.id) {
                    ctx.strokeStyle = k.color;
                    ctx.lineWidth = 1.5;
                    ctx.stroke();
                }
                this.heading(ctx, g.label, gr!, 12 * S, 9.6 * S, 18, c.ink, 700);
            }
        }
        for (const r of this.data.records) {
            const rect = p.records.get(r.id);
            const v = rect === undefined ? null : this.vis(rect);

            if (v !== null) {
                this.drawCard(ctx, r, v);
            }
        }
    }

    /** Stable small hash for per-record variety. */
    private static hash(s: string): number {
        let h = 2166136261;

        for (let i = 0; i < s.length; i++) {
            h = Math.imul(h ^ s.charCodeAt(i), 16777619);
        }

        return h >>> 0;
    }

    private drawCard(ctx: CanvasRenderingContext2D, r: AtlasRecord, v: AtlasRect): void {
        const c = this.colors, col = this.recordColor(r), lit = this.isLit(r.id);
        const sel = this.selected?.kind === 'record' && this.selected.id === r.id;
        const hov = this.hover?.kind === 'record' && this.hover.id === r.id;
        const ring = this.highlighted?.has(r.id) === true;

        ctx.globalAlpha = lit ? 1 : 0.22;
        if (v.w < 4) {
            ctx.fillStyle = col;
            ctx.fillRect(v.x, v.y, v.w, v.h);
            ctx.globalAlpha = 1;

            return;
        }
        if (lit && v.w > 14) {
            ctx.fillStyle = 'rgba(0,0,0,0.16)';
            ctx.fillRect(v.x + 1, v.y + 1.5, v.w, v.h);
        }

        const detail = v.w > 130;
        const pic = detail ? {x: v.x, y: v.y, w: v.w, h: v.h * (v.w > 260 ? 0.46 : 0.6)} : v;

        ctx.save();
        ctx.beginPath();
        ctx.rect(v.x, v.y, v.w, v.h);
        ctx.clip();
        ctx.fillStyle = c.paper;
        ctx.fillRect(v.x, v.y, v.w, v.h);

        const img = r.image === undefined ? null : this.images.get(r.image);

        if (img !== null) {
            const s = Math.max(pic.w / img.naturalWidth, pic.h / img.naturalHeight), sw = pic.w / s, sh = pic.h / s;

            ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) * 0.2, sw, sh, pic.x, pic.y, pic.w, pic.h);
        } else {
            this.sheet(ctx, r, pic, col);
        }
        if (detail) {
            this.cardText(ctx, r, v, pic.h, col);
        }
        ctx.restore();

        const st = r.status === undefined ? undefined : this.statusColor.get(r.status);

        if (st !== undefined && v.w > 9) {
            const rad = Math.max(1.6, Math.min(7, v.w * 0.055));
            const x = v.x + v.w - rad * 1.2, y = v.y + rad * 1.2;

            ctx.beginPath();
            ctx.arc(x, y, rad + 1.2, 0, Math.PI * 2);
            ctx.fillStyle = c.paper;
            ctx.fill();
            ctx.beginPath();
            ctx.arc(x, y, rad, 0, Math.PI * 2);
            ctx.fillStyle = st;
            ctx.fill();
        }
        ctx.globalAlpha = 1;
        if (sel || hov || ring) {
            ctx.strokeStyle = sel ? c.ink : col;
            ctx.lineWidth = sel ? 2.4 : ring ? 2 : 1.6;
            ctx.strokeRect(v.x - 1, v.y - 1, v.w + 2, v.h + 2);
        } else if (v.w > 20) {
            ctx.strokeStyle = c.line;
            ctx.lineWidth = 0.6;
            ctx.strokeRect(v.x + 0.3, v.y + 0.3, v.w - 0.6, v.h - 0.6);
        }
    }

    /** A drawn page for a record without a picture: form, ledger, card with a photo or a letter. */
    private sheet(ctx: CanvasRenderingContext2D, r: AtlasRecord, v: AtlasRect, col: string): void {
        const h = RecordAtlas.hash(r.id), kind = h % 4, m = v.w * 0.14;
        const a = ctx.globalAlpha;

        ctx.fillStyle = this.colors.panel;
        ctx.fillRect(v.x, v.y, v.w, v.h);
        ctx.globalAlpha = a * 0.55;
        ctx.fillStyle = col;
        ctx.fillRect(v.x + m, v.y + v.h * 0.14, v.w * (0.3 + (h >> 3) % 20 / 100), Math.max(0.8, v.h * 0.06));
        ctx.fillStyle = this.colors.muted;
        if (kind === 0) {
            // ledger: ruled columns
            const rows = 5 + (h >> 5) % 3;

            for (let i = 0; i < rows; i++) {
                ctx.fillRect(v.x + m, v.y + v.h * (0.3 + i * 0.6 / rows), v.w - 2 * m, Math.max(0.5, v.h * 0.018));
            }
            ctx.fillRect(v.x + v.w * 0.42, v.y + v.h * 0.3, Math.max(0.5, v.w * 0.012), v.h * 0.56);
        } else if (kind === 1) {
            // card with a photo corner
            ctx.globalAlpha = a * 0.35;
            ctx.fillRect(v.x + m, v.y + v.h * 0.3, v.w * 0.24, v.h * 0.44);
            ctx.globalAlpha = a * 0.55;
            for (let i = 0; i < 4; i++) {
                ctx.fillRect(v.x + m + v.w * 0.3, v.y + v.h * (0.34 + i * 0.11), (v.w - 2 * m - v.w * 0.3) * (i % 2 ? 0.7 : 1), Math.max(0.5, v.h * 0.03));
            }
        } else if (kind === 2) {
            // form: boxes
            for (let i = 0; i < 3; i++) {
                for (let j = 0; j < 2; j++) {
                    ctx.globalAlpha = a * 0.3;
                    ctx.fillRect(v.x + m + j * (v.w - 2 * m) / 2, v.y + v.h * (0.3 + i * 0.19), (v.w - 2 * m) / 2 - v.w * 0.03, v.h * 0.13);
                }
            }
        } else {
            // letter: flowing lines and a stamp
            for (let i = 0; i < 5; i++) {
                ctx.fillRect(v.x + m, v.y + v.h * (0.32 + i * 0.1), (v.w - 2 * m) * (i % 2 ? 0.78 : 1), Math.max(0.5, v.h * 0.022));
            }
            ctx.globalAlpha = a * 0.5;
            ctx.strokeStyle = col;
            ctx.lineWidth = Math.max(0.6, v.w * 0.015);
            ctx.beginPath();
            ctx.arc(v.x + v.w * 0.78, v.y + v.h * 0.82, v.h * 0.1, 0, Math.PI * 2);
            ctx.stroke();
        }
        ctx.globalAlpha = a;
    }

    private cardText(ctx: CanvasRenderingContext2D, r: AtlasRecord, v: AtlasRect, top: number, col: string): void {
        const c = this.colors, pad = Math.max(5, v.w * 0.045);
        const y0 = v.y + top;

        ctx.fillStyle = c.paper;
        ctx.fillRect(v.x, y0, v.w, v.h - top);
        ctx.fillStyle = col;
        ctx.fillRect(v.x, y0, v.w, Math.max(1, v.w * 0.008));

        const f = Math.max(9, Math.min(16, v.w * 0.055));

        ctx.font = `700 ${f}px ${this.serif}`;
        ctx.fillStyle = c.ink;
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';

        const title = RecordAtlas.wrap(ctx, r.label, v.w - 2 * pad, 2);
        let y = y0 + pad * 0.8;

        for (const t of title) {
            ctx.fillText(t, v.x + pad, y);
            y += f * 1.2;
        }

        const fs = Math.max(8, f * 0.72);

        ctx.font = `${fs}px ${RecordAtlas.SANS}`;
        ctx.fillStyle = c.muted;
        ctx.fillText(`${r.from}–${r.to >= (this.place?.to ?? 9999) ? 'today' : r.to}`, v.x + pad, y);
        y += fs * 1.5;
        if (r.text !== undefined && v.w > 200) {
            ctx.fillStyle = c.ink;

            const lines = RecordAtlas.wrap(ctx, r.text, v.w - 2 * pad, Math.max(1, Math.floor((v.y + v.h - y - pad * 0.5) / (fs * 1.3))));

            for (const t of lines) {
                ctx.fillText(t, v.x + pad, y);
                y += fs * 1.3;
            }
        }
    }

    private drawHolders(ctx: CanvasRenderingContext2D, p: AtlasPlacement): void {
        const c = this.colors, S = p.scale, z = this.cam.z;

        for (const g of this.data.holderGroups) {
            const gr = p.holderGroups.get(g.id);
            const gv = gr === undefined ? null : this.vis(gr);

            if (gv === null) {
                continue;
            }
            ctx.fillStyle = c.hair;
            ctx.globalAlpha = 0.8;
            RecordAtlas.rr(ctx, gv.x, gv.y, gv.w, gv.h, 4 * z);
            ctx.fill();
            ctx.globalAlpha = 1;
            this.heading(ctx, g.label, gr!, 13 * S, 10.2 * S, 18, c.ink, 700);
        }
        for (const h of this.data.holders) {
            const rect = p.holders.get(h.id);
            const v = rect === undefined ? null : this.vis(rect);

            if (v === null) {
                continue;
            }

            const held = (this.heldBy.get(h.id) ?? []).filter((r) => this.isLit(r.id));
            const lit = held.length > 0;
            const sel = this.selected?.kind === 'holder' && this.selected.id === h.id;
            const linked = this.selected?.kind === 'record' && this.recordById.get(this.selected.id)?.holders.includes(h.id) === true;
            const hov = this.hover?.kind === 'holder' && this.hover.id === h.id;

            ctx.globalAlpha = lit ? 1 : 0.3;
            ctx.fillStyle = 'rgba(0,0,0,0.12)';
            ctx.fillRect(v.x + 1, v.y + 1.5, v.w, v.h);
            ctx.fillStyle = c.paper;
            ctx.fillRect(v.x, v.y, v.w, v.h);

            // colour stripe: share of each cluster among the lit records it keeps
            const bh = Math.max(1.2, v.h * 0.07), by = v.y + v.h - bh - v.h * 0.06;
            let bx = v.x + v.w * 0.06;
            const bw = v.w * 0.88;

            for (const k of this.data.clusters) {
                const n = held.filter((r) => this.clusterOf.get(r.group) === k.id).length;

                if (n > 0) {
                    const w = bw * n / held.length;

                    ctx.fillStyle = k.color;
                    ctx.fillRect(bx, by, w, bh);
                    bx += w;
                }
            }
            if (held.length === 0) {
                ctx.fillStyle = c.line;
                ctx.fillRect(bx, by, bw, bh);
            }

            const detail = v.w > 110;
            const f = Math.min(v.h * (detail ? 0.26 : 0.5), 60);

            ctx.textBaseline = 'middle';
            if (f >= 5) {
                ctx.font = `700 ${f}px ${this.serif}`;
                ctx.fillStyle = c.ink;
                ctx.textAlign = detail ? 'left' : 'center';
                ctx.fillText(String(held.length), detail ? v.x + v.w * 0.06 : v.x + v.w / 2, v.y + (detail ? v.h * 0.22 : v.h * 0.45));
            }
            if (detail) {
                const pad = v.w * 0.06, fl = Math.max(8, Math.min(15, v.w * 0.06));

                ctx.textAlign = 'left';
                ctx.textBaseline = 'top';
                ctx.font = `700 ${fl}px ${this.serif}`;
                ctx.fillStyle = c.ink;

                let y = v.y + v.h * 0.4;

                for (const t of RecordAtlas.wrap(ctx, h.label, v.w - 2 * pad, 2)) {
                    ctx.fillText(t, v.x + pad, y);
                    y += fl * 1.2;
                }
                if (h.text !== undefined && v.w > 220) {
                    const fs = fl * 0.74;

                    ctx.font = `${fs}px ${RecordAtlas.SANS}`;
                    ctx.fillStyle = c.muted;
                    for (const t of RecordAtlas.wrap(ctx, h.text, v.w - 2 * pad, Math.max(1, Math.floor((by - y - 2) / (fs * 1.3))))) {
                        ctx.fillText(t, v.x + pad, y);
                        y += fs * 1.3;
                    }
                }
            }
            ctx.globalAlpha = 1;
            if (sel || hov || linked || this.highlighted?.has(h.id) === true) {
                ctx.strokeStyle = sel ? c.ink : linked ? this.recordColor(this.recordById.get(this.selected!.id)!) : c.muted;
                ctx.lineWidth = sel || linked ? 2.2 : 1.4;
                ctx.strokeRect(v.x - 1, v.y - 1, v.w + 2, v.h + 2);
            }
        }
    }

    private xOfYear(p: AtlasPlacement, year: number): number {
        return this.sx(p.bands.when.x + RecordAtlasLayout.yearFraction(p.axis, p.from, year) * p.bands.when.w);
    }

    private drawTime(ctx: CanvasRenderingContext2D, p: AtlasPlacement): void {
        const c = this.colors, S = p.scale, z = this.cam.z, when = p.bands.when;
        const band = this.vis(when);

        if (band === null) {
            return;
        }

        // the year row sticks to the top edge while the band is scrolled up
        const bottom = this.sy(when.y + when.h), rowY = this.sy(when.y + 15 * S), stuck = rowY < 0 && bottom > 40;
        const axH = stuck ? 18 : 13 * S * z, axY = stuck ? 0 : rowY;
        const top = stuck ? Math.max(axH, this.sy(p.timeTop)) : this.sy(p.timeTop);

        // year ticks along the top
        const px = when.w * z, left = this.sx(when.x);
        const ticks = RecordAtlasLayout.ticks(p.axis, p.from, p.to, px, 46, -left, this.width - left);

        ctx.font = `600 ${Math.min(11, Math.max(8, 7.5 * S * Math.sqrt(z)))}px ${RecordAtlas.SANS}`;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        for (const y of ticks) {
            const x = this.xOfYear(p, y);

            if (x < -30 || x > this.width + 30) {
                continue;
            }
            const label = String(y), half = ctx.measureText(label).width / 2 + 2;

            ctx.fillStyle = c.ink;
            ctx.fillText(label, Math.max(half, Math.min(this.width - half, x)), axY + axH * 0.5);
            ctx.fillStyle = c.line;
            ctx.fillRect(x, axY + axH * 0.9, 1, Math.max(0, bottom - axY - axH * 0.9));
        }

        // lanes and bars
        for (const k of this.data.clusters) {
            const lane = p.lanes.get(k.id);
            const lv = lane === undefined ? null : this.vis(lane);

            if (lv === null) {
                continue;
            }
            ctx.globalAlpha = 0.12;
            ctx.fillStyle = k.color;
            ctx.fillRect(lv.x, lv.y, lv.w, lv.h);
            ctx.globalAlpha = 1;
        }
        for (const r of this.data.records) {
            const b = p.bars.get(r.id);
            const v = b === undefined ? null : this.vis(b);

            if (v === null) {
                continue;
            }

            const sel = this.selected?.kind === 'record' && this.selected.id === r.id;
            const kept = this.selected?.kind === 'holder' && r.holders.includes(this.selected.id);
            const hov = this.hover?.kind === 'record' && this.hover.id === r.id;

            ctx.globalAlpha = this.isLit(r.id) ? (sel || kept || hov ? 1 : 0.6) : 0.14;
            ctx.fillStyle = this.recordColor(r);
            ctx.fillRect(v.x, v.y + v.h * 0.12, v.w, Math.max(0.6, v.h * 0.76));
            if (v.h > 11 && this.isLit(r.id)) {
                ctx.globalAlpha = 0.85;
                ctx.fillRect(v.x, v.y + v.h * 0.12, v.w, Math.max(0.6, v.h * 0.76));
            }
            if ((sel || hov) && v.h > 5) {
                ctx.globalAlpha = 1;
                ctx.strokeStyle = c.ink;
                ctx.lineWidth = 1.2;
                ctx.strokeRect(v.x - 0.5, v.y, v.w + 1, v.h);
            }
            if (v.h > 11 && this.isLit(r.id)) {
                const fs = Math.min(12, v.h * 0.62);

                ctx.globalAlpha = 1;
                ctx.font = `${fs}px ${RecordAtlas.SANS}`;
                ctx.textAlign = 'left';
                ctx.fillStyle = c.ink;

                // inside the visible part of the bar when it fits, else behind its end
                const x0 = Math.max(v.x, 0), inside = Math.min(v.x + v.w, this.width) - x0;

                if (inside > ctx.measureText(r.label).width + 12) {
                    ctx.fillStyle = c.paper;
                    ctx.fillText(r.label, x0 + 6, v.y + v.h / 2);
                } else {
                    const x = Math.max(v.x + v.w + 4, 6);

                    ctx.fillText(RecordAtlas.fit(ctx, r.label, Math.max(0, this.width - x - 6)), x, v.y + v.h / 2);
                }
            }
        }
        ctx.globalAlpha = 1;
        for (const k of this.data.clusters) {
            const lane = p.lanes.get(k.id);
            const lv = lane === undefined ? null : this.vis(lane);

            if (lv === null) {
                continue;
            }

            const f = Math.min(lv.h * 0.72, 15, 7 * S * z + 4);

            if (f < 7) {
                continue;
            }
            ctx.font = `700 ${f}px ${this.serif}`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';

            const x = Math.max(lv.x + 4, 6), y = Math.max(lv.y + f * 0.7, Math.min(lv.y + lv.h - f * 0.6, lv.y + f * 0.75));
            const t = RecordAtlas.fit(ctx, k.label, this.width - x - 8);
            const w = ctx.measureText(t).width;

            ctx.globalAlpha = 0.78;
            ctx.fillStyle = c.background;
            ctx.fillRect(x - 3, y - f * 0.62, w + 6, f * 1.24);
            ctx.globalAlpha = 1;
            ctx.fillStyle = k.color;
            ctx.fillText(t, x, y);
        }

        // events
        let used = -99;

        for (const e of this.data.events ?? []) {
            const x = this.xOfYear(p, e.year + 0.5);

            if (x < -10 || x > this.width + 10) {
                continue;
            }
            ctx.globalAlpha = z > 1.8 ? 0.6 : 0.2;
            ctx.strokeStyle = c.ink;
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(x, axY + axH);
            ctx.lineTo(x, bottom);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.globalAlpha = 1;
            if (z > 1.8) {
                const f = 11;

                ctx.font = `italic ${f}px ${this.serif}`;
                ctx.textAlign = 'left';

                const s = `${e.year} ${e.label}`, w = ctx.measureText(s).width;
                const lx = Math.min(x + 4, this.width - w - 4);

                if (lx < used || lx < 0) {
                    continue;
                }
                ctx.globalAlpha = 0.85;
                ctx.fillStyle = c.background;
                ctx.fillRect(lx - 2, top + 1, w + 4, f + 4);
                ctx.globalAlpha = 1;
                ctx.fillStyle = c.ink;
                ctx.fillText(s, lx, top + 3 + f / 2);
                used = lx + w + 8;
            }
        }

        if (stuck) {
            ctx.globalAlpha = 0.92;
            ctx.fillStyle = c.background;
            ctx.fillRect(0, 0, this.width, axH);
            ctx.globalAlpha = 1;
            ctx.font = `600 11px ${RecordAtlas.SANS}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            for (const y of ticks) {
                const x = this.xOfYear(p, y), label = String(y), half = ctx.measureText(label).width / 2 + 2;

                if (x > -30 && x < this.width + 30) {
                    ctx.fillStyle = c.ink;
                    ctx.fillText(label, Math.max(half, Math.min(this.width - half, x)), axH / 2);
                }
            }
        }

        // year filter and hovered year
        const mark = (year: number, strong: boolean): void => {
            const x0 = this.xOfYear(p, year), x1 = this.xOfYear(p, year + 1);
            const w = Math.max(2, x1 - x0);

            ctx.globalAlpha = strong ? 0.28 : 0.14;
            ctx.fillStyle = c.ink;
            ctx.fillRect(x0 + (x1 - x0) / 2 - w / 2, axY + axH, w, bottom - axY - axH);
            ctx.globalAlpha = 1;

            const s = String(year);

            ctx.font = `700 11px ${RecordAtlas.SANS}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';

            const tw = ctx.measureText(s).width + 10, cx = Math.max(tw / 2 + 2, Math.min(this.width - tw / 2 - 2, (x0 + x1) / 2));

            ctx.fillStyle = strong ? c.ink : c.muted;
            RecordAtlas.rr(ctx, cx - tw / 2, axY + axH * 0.5 - 8, tw, 16, 8);
            ctx.fill();
            ctx.fillStyle = c.background;
            ctx.fillText(s, cx, axY + axH * 0.5);
        };

        if (this.year !== null) {
            mark(this.year, true);
        }
        if (this.hover?.kind === 'year' && this.hover.year !== undefined && this.hover.year !== this.year) {
            mark(this.hover.year, false);
        }
    }

    private curve(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, color: string, w: number): void {
        const m = (y1 + y2) / 2;

        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.bezierCurveTo(x1, m, x2, m, x2, y2);
        ctx.lineWidth = w + 2.4;
        ctx.strokeStyle = this.colors.background;
        ctx.globalAlpha = 0.5;
        ctx.stroke();
        ctx.lineWidth = w;
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.95;
        ctx.stroke();
        ctx.globalAlpha = 1;
    }

    private drawCurves(ctx: CanvasRenderingContext2D, p: AtlasPlacement): void {
        const s = this.selected;

        if (s === null) {
            return;
        }

        const down = (r: AtlasRect): [number, number] => [this.sx(r.x + r.w / 2), this.sy(r.y + r.h)];
        const up = (r: AtlasRect): [number, number] => [this.sx(r.x + r.w / 2), this.sy(r.y)];

        if (s.kind === 'record') {
            const r = this.recordById.get(s.id), card = p.records.get(s.id), bar = p.bars.get(s.id);

            if (r === undefined || card === undefined) {
                return;
            }

            const [x, y] = down(card), col = this.recordColor(r);

            for (const h of r.holders) {
                const hr = p.holders.get(h);

                if (hr !== undefined) {
                    const [a, b] = up(hr);

                    this.curve(ctx, x, y, a, b, col, 1.8);
                }
            }
            if (bar !== undefined) {
                this.curve(ctx, x, y, this.sx(bar.x + bar.w / 2), this.sy(bar.y), col, 1.2);
            }
        } else {
            const hr = p.holders.get(s.id);

            if (hr === undefined) {
                return;
            }

            const [a, b] = up(hr);

            for (const r of this.heldBy.get(s.id) ?? []) {
                const card = p.records.get(r.id);

                if (card !== undefined && this.isLit(r.id)) {
                    const [x, y] = down(card);

                    this.curve(ctx, x, y, a, b, this.recordColor(r), 1.1);
                }
            }
        }
    }

    // ---- picking --------------------------------------------------------------------------------------------

    private pick(px: number, py: number): AtlasTarget | null {
        const p = this.layout();

        if (p === null) {
            return null;
        }

        const x = this.cam.x + px / this.cam.z, y = this.cam.y + py / this.cam.z;
        const inside = RecordAtlasLayout.inside;

        for (const r of this.data.records) {
            if (inside(p.records.get(r.id), x, y)) {
                return {kind: 'record', id: r.id};
            }
        }
        for (const h of this.data.holders) {
            if (inside(p.holders.get(h.id), x, y)) {
                return {kind: 'holder', id: h.id};
            }
        }
        if (inside(p.bands.when, x, y) && y >= p.bands.when.y + 15 * p.scale) {
            if (this.cam.z > 2.5) {
                for (const r of this.data.records) {
                    const b = p.bars.get(r.id);

                    if (b !== undefined && inside({x: b.x - 2 / this.cam.z, y: b.y, w: b.w + 4 / this.cam.z, h: b.h}, x, y)) {
                        return {kind: 'record', id: r.id};
                    }
                }
            }

            const f = (x - p.bands.when.x) / p.bands.when.w;

            return {kind: 'year', id: 'year', year: RecordAtlasLayout.yearAt(p.axis, p.from, Math.max(0, Math.min(0.999999, f)))};
        }
        for (const [id, r] of p.groups) {
            if (inside(r, x, y)) {
                return {kind: 'group', id: id};
            }
        }
        for (const [id, r] of p.clusters) {
            if (inside(r, x, y)) {
                return {kind: 'cluster', id: id};
            }
        }
        for (const [id, r] of p.holderGroups) {
            if (inside(r, x, y)) {
                return {kind: 'holderGroup', id: id};
            }
        }

        return null;
    }

    private readonly onDown = (e: PointerEvent): void => {
        const p = this.local(e);

        this.pinch.set(e.pointerId, p);
        this.drag = {...p, moved: false};
        this.canvas.setPointerCapture?.(e.pointerId);
    };

    private readonly onMove = (e: PointerEvent): void => {
        const p = this.local(e);

        if (this.pinch.has(e.pointerId) && this.pinch.size === 2) {
            const [a, b] = [...this.pinch.values()];
            const before = Math.hypot(a!.x - b!.x, a!.y - b!.y);

            this.pinch.set(e.pointerId, p);

            const [c, d] = [...this.pinch.values()];
            const after = Math.hypot(c!.x - d!.x, c!.y - d!.y);

            if (before > 0) {
                this.zoomAt((c!.x + d!.x) / 2, (c!.y + d!.y) / 2, after / before);
            }
            if (this.drag !== null) {
                this.drag.moved = true;
            }

            return;
        }
        if (this.pinch.has(e.pointerId)) {
            this.pinch.set(e.pointerId, p);
        }
        if (this.drag !== null) {
            const dx = p.x - this.drag.x, dy = p.y - this.drag.y;

            if (this.drag.moved || Math.hypot(dx, dy) > 3) {
                this.drag.moved = true;
                this.flight = null;
                this.cam = this.clamp({z: this.cam.z, x: this.cam.x - dx / this.cam.z, y: this.cam.y - dy / this.cam.z});
                this.drag.x = p.x;
                this.drag.y = p.y;
                this.canvas.style.cursor = 'grabbing';
                this.redraw();

                return;
            }
        }

        const hit = this.pick(p.x, p.y);

        this.canvas.style.cursor = hit === null ? 'grab' : 'pointer';
        if (JSON.stringify(hit) !== JSON.stringify(this.hover)) {
            this.hover = hit;
            this.events.emit('hover', hit === null ? null : {...hit, x: p.x, y: p.y});
            this.redraw();
        } else if (hit !== null) {
            this.events.emit('hover', {...hit, x: p.x, y: p.y});
        }
    };

    private readonly onUp = (e: PointerEvent): void => {
        const d = this.drag;

        this.pinch.delete(e.pointerId);
        this.drag = null;
        if (this.canvas.hasPointerCapture?.(e.pointerId)) {
            this.canvas.releasePointerCapture(e.pointerId);
        }
        this.canvas.style.cursor = 'grab';
        if (d === null || d.moved || e.type !== 'pointerup') {
            return;
        }

        const p = this.local(e);
        const hit = this.pick(p.x, p.y);

        if (hit === null) {
            this.select(null);
        } else if (hit.kind === 'record' || hit.kind === 'holder') {
            this.select(this.selected?.id === hit.id ? null : hit.id);
        } else if (hit.kind === 'year') {
            this.setYear(this.year === hit.year ? null : hit.year ?? null);
        } else {
            this.focus(hit.id);
        }
    };

    private readonly onLeave = (): void => {
        if (this.hover !== null) {
            this.hover = null;
            this.events.emit('hover', null);
            this.redraw();
        }
    };

    private readonly onWheel = (e: WheelEvent): void => {
        e.preventDefault();

        const p = this.local(e);

        this.zoomAt(p.x, p.y, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)));
    };

    private readonly onDblClick = (): void => {
        this.resetView();
    };

    // ---- helpers --------------------------------------------------------------------------------------------

    private static resolveColors(c: RecordAtlasOptions['colors']): RecordAtlasColors {
        if (c === undefined || c === 'light') {
            return {...RecordAtlas.LIGHT};
        }
        if (c === 'dark') {
            return {...RecordAtlas.DARK};
        }

        return {...RecordAtlas.LIGHT, ...c};
    }

    private static copyData(d: RecordAtlasData): RecordAtlasData {
        return {
            clusters: d.clusters.map((k) => ({...k, groups: k.groups.map((g) => ({...g}))})),
            records: d.records.map((r) => ({...r, holders: r.holders.slice()})),
            holderGroups: d.holderGroups.map((g) => ({...g})),
            holders: d.holders.map((h) => ({...h})),
            ...(d.statuses ? {statuses: d.statuses.map((s) => ({...s}))} : {}),
            ...(d.events ? {events: d.events.map((e) => ({...e}))} : {}),
            ...(d.range ? {range: [d.range[0], d.range[1]] as [number, number]} : {})
        };
    }

}
