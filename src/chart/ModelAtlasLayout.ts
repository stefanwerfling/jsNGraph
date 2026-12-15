/** Stage of a model as the atlas draws it: one sheet. */
export type AtlasStageKind = 'embedding' | 'memory' | 'attention' | 'head' | 'generic';

export interface AtlasStage {
    id: string;
    label: string;
    kind: AtlasStageKind;
    /** Sheets with the same group sit closer together (e.g. blocks of four layers). */
    group?: number;
    /** Second line in tooltips and callouts. */
    sublabel?: string;
    /** Size of the expert bank (e.g. 256), drawn as a grid when the stage is opened. */
    experts?: number;
}

export interface AtlasLayoutOptions {
    /** Distance between neighbouring sheets of one group (world units, default 22). */
    spacing?: number;
    /** Extra distance between groups (default 22). */
    groupGap?: number;
    /** Extra distance around the first and last sheet (default 46). */
    edgeGap?: number;
}

/** A thread between two sheets: cell index in the first and in the second sheet, rank 0 = strongest. */
export interface AtlasThread {
    a: number;
    b: number;
    rank: number;
}

/**
 * Pure geometry of the model atlas: where the sheets sit along the x axis,
 * how a long activation vector folds into a sheet's cell grid, which cells
 * are joined by threads, where the pulse of a pass is, and point-in-polygon
 * picking. No DOM.
 */
export class ModelAtlasLayout {

    /** x of every stage, centred on 0. */
    public static place(stages: readonly AtlasStage[], options: AtlasLayoutOptions = {}): number[] {
        const spacing = options.spacing ?? 22, groupGap = options.groupGap ?? 22, edgeGap = options.edgeGap ?? 46;
        const xs: number[] = [];
        let x = 0;

        stages.forEach((s, i) => {
            if (i > 0) {
                const prev = stages[i - 1]!;
                x += spacing;
                if (i === 1 || i === stages.length - 1) {
                    x += edgeGap;
                } else if ((s.group ?? 0) !== (prev.group ?? 0)) {
                    x += groupGap;
                }
            }
            xs.push(x);
        });

        const mid = xs.length === 0 ? 0 : (xs[0]! + xs[xs.length - 1]!) / 2;

        return xs.map((v) => v - mid);
    }

    /**
     * Folds a vector into cols × rows cells (row-major, top row first). Every
     * cell keeps the signed value of its largest-magnitude entry, so one strong
     * dimension stays visible instead of averaging away.
     */
    public static fold(values: ArrayLike<number>, cols: number, rows: number): Float32Array {
        const count = Math.max(1, Math.round(cols) * Math.round(rows));
        const out = new Float32Array(count);
        const n = values.length;

        if (n === 0) {
            return out;
        }
        for (let c = 0; c < count; c++) {
            const from = Math.floor((c * n) / count);
            const to = Math.max(from + 1, Math.floor(((c + 1) * n) / count));
            let best = 0;

            for (let i = from; i < to && i < n; i++) {
                const v = values[i]!;

                if (Number.isFinite(v) && Math.abs(v) > Math.abs(best)) {
                    best = v;
                }
            }
            out[c] = best;
        }

        return out;
    }

    /**
     * Scales cells so the `percentile` of |v| lands at 1 (clamped to ±1):
     * a typical vector fills the sheet evenly, outliers saturate.
     */
    public static normalize(cells: ArrayLike<number>, percentile = 0.95): Float32Array {
        const out = new Float32Array(cells.length);
        const mags = Array.from(cells, (v) => Math.abs(Number.isFinite(v) ? v : 0)).sort((a, b) => a - b);

        if (mags.length === 0) {
            return out;
        }

        const q = mags[Math.min(mags.length - 1, Math.max(0, Math.floor(percentile * (mags.length - 1))))]!;
        const top = mags[mags.length - 1]!;
        const scale = q > 1e-12 ? q : top > 1e-12 ? top : 1;

        for (let i = 0; i < cells.length; i++) {
            const v = cells[i]!;
            out[i] = Number.isFinite(v) ? Math.max(-1, Math.min(1, v / scale)) : 0;
        }

        return out;
    }

    /** Indices of the k largest |v|, strongest first (ties: lower index first). */
    public static strongest(cells: ArrayLike<number>, k: number): number[] {
        const idx = Array.from({length: cells.length}, (_, i) => i);

        idx.sort((a, b) => Math.abs(cells[b]!) - Math.abs(cells[a]!) || a - b);

        return idx.slice(0, Math.max(0, Math.min(cells.length, Math.round(k))));
    }

    /** Threads between two sheets: the k strongest cells of each, matched by rank. */
    public static threads(a: ArrayLike<number>, b: ArrayLike<number>, k: number): AtlasThread[] {
        const sa = ModelAtlasLayout.strongest(a, k), sb = ModelAtlasLayout.strongest(b, k);
        const n = Math.min(sa.length, sb.length);

        return Array.from({length: n}, (_, rank) => ({a: sa[rank]!, b: sb[rank]!, rank}));
    }

    /** Local position of a cell centre on a sheet of width w and height h, centred on 0 (u to the right, v up). */
    public static cell(index: number, cols: number, rows: number, w: number, h: number): {u: number; v: number} {
        const c = index % cols, r = Math.floor(index / cols);

        return {u: ((c + 0.5) / cols - 0.5) * w, v: (0.5 - (r + 0.5) / rows) * h};
    }

    /**
     * Where the pulse of a pass is. Progress 0…1 runs from the input token
     * through every sheet to the output: `s` in [−1, n] (stage units, −1 = the
     * input, n = the output), `gap` = the stretch it is in (−1 = input → first
     * sheet, n − 1 = last sheet → output), `t` 0…1 inside it, `reached` = the
     * last sheet it has passed (−1 = none).
     */
    public static front(progress: number, n: number): {s: number; gap: number; t: number; reached: number} {
        const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
        const s = p * (n + 1) - 1;
        const gap = Math.min(n - 1, Math.floor(s));

        return {s, gap, t: s - gap, reached: Math.min(n - 1, Math.floor(s + 1e-9))};
    }

    /** Progress at which the pulse reaches stage i (inverse of `front`). */
    public static progressAt(i: number, n: number): number {
        return n <= 0 ? 0 : Math.max(0, Math.min(1, (i + 1) / (n + 1)));
    }

    /** Grid for an expert bank: near-square, columns ≥ rows. */
    public static bankGrid(count: number): {cols: number; rows: number} {
        const n = Math.max(0, Math.round(count));
        const cols = Math.max(1, Math.ceil(Math.sqrt(n)));

        return {cols, rows: Math.max(1, Math.ceil(n / cols))};
    }

    /** Point in polygon (even-odd rule). */
    public static inPolygon(x: number, y: number, poly: readonly {x: number; y: number}[]): boolean {
        let inside = false;

        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const a = poly[i]!, b = poly[j]!;

            if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) {
                inside = !inside;
            }
        }

        return inside;
    }

    /** Small integer hash (for per-thread phases that stay put between frames). */
    public static hash(n: number): number {
        let h = (n | 0) ^ 0x9e3779b9;

        h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
        h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);

        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }

}
