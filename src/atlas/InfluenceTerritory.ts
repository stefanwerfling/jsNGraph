import { Color } from '../util/Color';

/** A disc of influence: strength = reach − distance, positive inside. `owner` is an index 0…owners−1. */
export interface InfluenceSource {
    x: number;
    y: number;
    reach: number;
    owner: number;
}

export interface InfluenceTerritoryOptions {
    /** Area covered: [x0, y0, x1, y1] (default ±60 000). */
    bounds?: readonly [number, number, number, number];
    /** Grid cells across the width (default 240); rows follow with the same step. */
    cells?: number;
    /** Strengths are computed this far beyond each reach; elsewhere the score floor is −margin (default 4 steps). */
    margin?: number;
}

export interface TerritoryPixelsOptions {
    /** Alpha (0…255) at the border and deep inside (default [28, 62]). */
    alpha?: readonly [number, number];
    /** Distance over which the fill fades in from the border (default 900 world units). */
    fade?: number;
}

/**
 * Territories from influence discs on a grid (pure, no DOM except
 * `toCanvas`). Every grid point belongs to the owner with the strongest
 * positive influence; `borders` traces the line where an owner's lead over
 * the runner-up (or over nothing) turns zero with marching squares, so
 * neighbouring realms share one line; `pixels` gives a tiny RGBA image of the
 * fill to stretch over the bounds (smoothing does the rest).
 */
export class InfluenceTerritory {

    public readonly x0: number;
    public readonly y0: number;
    public readonly step: number;
    /** Grid points per row / column (cells + 1). */
    public readonly cols: number;
    public readonly rows: number;
    public readonly owners: number;
    private readonly score: Float32Array[];
    private readonly best1: Float32Array;
    private readonly best2: Float32Array;
    private readonly own: Int16Array;

    public constructor(sources: readonly Readonly<InfluenceSource>[], owners: number, options: InfluenceTerritoryOptions = {}) {
        const [x0, y0, x1, y1] = options.bounds ?? [-60000, -60000, 60000, 60000];
        const cells = Math.max(1, Math.round(options.cells ?? 240));

        this.x0 = x0;
        this.y0 = y0;
        this.step = (x1 - x0) / cells;
        this.cols = cells + 1;
        this.rows = Math.max(1, Math.ceil((y1 - y0) / this.step)) + 1;
        this.owners = owners;

        const n = this.cols * this.rows, margin = options.margin ?? this.step * 4, floor = -margin;

        this.score = Array.from({length: owners}, () => new Float32Array(n).fill(floor));
        this.best1 = new Float32Array(n).fill(floor);
        this.best2 = new Float32Array(n).fill(floor);
        this.own = new Int16Array(n).fill(-1);

        for (const s of sources) {
            const sc = this.score[s.owner];

            if (sc === undefined) {
                continue;
            }

            const r = s.reach + margin;
            const i0 = Math.max(0, Math.floor((s.x - r - x0) / this.step)), i1 = Math.min(this.cols - 1, Math.ceil((s.x + r - x0) / this.step));
            const j0 = Math.max(0, Math.floor((s.y - r - y0) / this.step)), j1 = Math.min(this.rows - 1, Math.ceil((s.y + r - y0) / this.step));

            for (let j = j0; j <= j1; j++) {
                for (let i = i0; i <= i1; i++) {
                    const v = s.reach - Math.hypot(x0 + i * this.step - s.x, y0 + j * this.step - s.y);
                    const k = j * this.cols + i;

                    if (v > (sc[k] as number)) {
                        sc[k] = v;
                    }
                }
            }
        }
        for (let k = 0; k < n; k++) {
            for (let f = 0; f < owners; f++) {
                const v = (this.score[f] as Float32Array)[k] as number;

                if (v > (this.best1[k] as number)) {
                    this.best2[k] = this.best1[k] as number;
                    this.best1[k] = v;
                    this.own[k] = f;
                } else if (v > (this.best2[k] as number)) {
                    this.best2[k] = v;
                }
            }
            if ((this.best1[k] as number) <= 0) {
                this.own[k] = -1;
            }
        }
    }

    /** World position of grid point (i, j). */
    public point(i: number, j: number): [number, number] {
        return [this.x0 + i * this.step, this.y0 + j * this.step];
    }

    /** Owner index at the nearest grid point, −1 = nobody (or outside). */
    public ownerAt(x: number, y: number): number {
        const k = this.index(x, y);

        return k < 0 ? -1 : this.own[k] as number;
    }

    /** Strongest influence at the nearest grid point (≤ 0 = unclaimed). */
    public strengthAt(x: number, y: number): number {
        const k = this.index(x, y);

        return k < 0 ? 0 : this.best1[k] as number;
    }

    /** How far the owner leads the runner-up at the nearest grid point (0 when unclaimed). */
    public leadAt(x: number, y: number): number {
        const k = this.index(x, y);

        return k < 0 || (this.own[k] as number) < 0 ? 0 : (this.best1[k] as number) - Math.max(0, this.best2[k] as number);
    }

    /** Grid points owned, and their mean position (the region's centroid), optionally only those `inside`. */
    public cells(owner: number, inside?: (x: number, y: number) => boolean): {count: number; x: number; y: number} {
        let count = 0, sx = 0, sy = 0;

        for (let j = 0; j < this.rows; j++) {
            for (let i = 0; i < this.cols; i++) {
                if (this.own[j * this.cols + i] !== owner) {
                    continue;
                }

                const [x, y] = this.point(i, j);

                if (inside !== undefined && !inside(x, y)) {
                    continue;
                }
                count++;
                sx += x;
                sy += y;
            }
        }

        return {count, x: count > 0 ? sx / count : NaN, y: count > 0 ? sy / count : NaN};
    }

    /** Border segments of one owner as [x1, y1, x2, y2, …] in world units. */
    public borders(owner: number): Float32Array {
        const sc = this.score[owner];

        if (sc === undefined) {
            return new Float32Array(0);
        }

        const g = (k: number): number => (sc[k] as number) - Math.max(0, (this.own[k] === owner ? this.best2[k] : this.best1[k]) as number);
        const T = InfluenceTerritory.CASES, out: number[] = [], C = this.cols, s = this.step;

        for (let j = 0; j + 1 < this.rows; j++) {
            for (let i = 0; i + 1 < C; i++) {
                const v0 = g(j * C + i), v1 = g(j * C + i + 1), v2 = g((j + 1) * C + i + 1), v3 = g((j + 1) * C + i);
                const edges = T[(v0 > 0 ? 8 : 0) | (v1 > 0 ? 4 : 0) | (v2 > 0 ? 2 : 0) | (v3 > 0 ? 1 : 0)];

                if (edges === undefined || edges.length === 0) {
                    continue;
                }

                const [x0, y0] = this.point(i, j);
                const pt = (edge: number): [number, number] => {
                    const t = (a: number, b: number): number => a / (a - b);

                    if (edge === 0) {
                        return [x0 + t(v0, v1) * s, y0];
                    }
                    if (edge === 1) {
                        return [x0 + s, y0 + t(v1, v2) * s];
                    }
                    if (edge === 2) {
                        return [x0 + t(v3, v2) * s, y0 + s];
                    }

                    return [x0, y0 + t(v0, v3) * s];
                };

                for (const [ea, eb] of edges) {
                    out.push(...pt(ea), ...pt(eb));
                }
            }
        }

        return new Float32Array(out);
    }

    /** Grid points of the owner's connected piece around (x, y) (4-neighbour flood fill), as a mask. */
    public piece(owner: number, x: number, y: number): Uint8Array {
        const mask = new Uint8Array(this.cols * this.rows), start = this.index(x, y);

        if (start < 0 || this.own[start] !== owner) {
            return mask;
        }

        const stack = [start];

        mask[start] = 1;

        while (stack.length > 0) {
            const k = stack.pop() as number, i = k % this.cols, j = (k - i) / this.cols;

            for (const [di, dj] of InfluenceTerritory.N4) {
                const ni = i + di, nj = j + dj, nk = nj * this.cols + ni;

                if (ni < 0 || nj < 0 || ni >= this.cols || nj >= this.rows || mask[nk] === 1 || this.own[nk] !== owner) {
                    continue;
                }
                mask[nk] = 1;
                stack.push(nk);
            }
        }

        return mask;
    }

    /**
     * Border points of the piece around (x, y) as [x, y, …] — where a label for
     * that piece goes (e.g. above its topmost screen point).
     */
    public rim(owner: number, x: number, y: number): Float32Array {
        const mask = this.piece(owner, x, y), seg = this.borders(owner), out: number[] = [], C = this.cols;

        for (let i = 0; i < seg.length; i += 4) {
            const ci = Math.floor((((seg[i] as number) + (seg[i + 2] as number)) / 2 - this.x0) / this.step);
            const cj = Math.floor((((seg[i + 1] as number) + (seg[i + 3] as number)) / 2 - this.y0) / this.step);
            const k = cj * C + ci;

            if (mask[k] === 1 || mask[k + 1] === 1 || mask[k + C] === 1 || mask[k + C + 1] === 1) {
                out.push(seg[i] as number, seg[i + 1] as number);
            }
        }

        return new Float32Array(out);
    }

    /** RGBA fill (cols × rows), each owner in its colour, fading in from the border. */
    public pixels(colors: readonly string[], options: TerritoryPixelsOptions = {}): Uint8ClampedArray {
        const [lo, hi] = options.alpha ?? [28, 62], fade = options.fade ?? 900;
        const rgb = colors.map((c) => Color.parse(c) ?? {r: 255, g: 255, b: 255, a: 1});
        const out = new Uint8ClampedArray(this.cols * this.rows * 4);

        for (let k = 0; k < this.own.length; k++) {
            const o = this.own[k] as number, c = rgb[o];

            if (o < 0 || c === undefined) {
                continue;
            }

            const edge = Math.min(1, (this.best1[k] as number) / fade);

            out[k * 4] = c.r;
            out[k * 4 + 1] = c.g;
            out[k * 4 + 2] = c.b;
            out[k * 4 + 3] = Math.round(lo + (hi - lo) * edge);
        }

        return out;
    }

    /** The fill as a canvas of cols × rows pixels (draw it scaled by `step` at (x0, y0) with smoothing on). */
    public toCanvas(colors: readonly string[], options: TerritoryPixelsOptions = {}): HTMLCanvasElement {
        const canvas = document.createElement('canvas');

        canvas.width = this.cols;
        canvas.height = this.rows;

        const ctx = canvas.getContext('2d');

        if (ctx !== null) {
            const img = ctx.createImageData(this.cols, this.rows);

            img.data.set(this.pixels(colors, options));
            ctx.putImageData(img, 0, 0);
        }

        return canvas;
    }

    /** Canvas transform that maps the `toCanvas` image onto the bounds: [a, b, c, d, e, f]. */
    public imageTransform(): [number, number, number, number, number, number] {
        return [this.step, 0, 0, this.step, this.x0, this.y0];
    }

    private index(x: number, y: number): number {
        const i = Math.round((x - this.x0) / this.step), j = Math.round((y - this.y0) / this.step);

        return i < 0 || j < 0 || i >= this.cols || j >= this.rows ? -1 : j * this.cols + i;
    }

    private static readonly N4: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

    /** Marching-squares cases: corner bits v0 8, v1 4, v2 2, v3 1 → edge pairs (0 top, 1 right, 2 bottom, 3 left). */
    private static readonly CASES: readonly (readonly (readonly [number, number])[])[] = [
        [], [[3, 2]], [[2, 1]], [[3, 1]], [[0, 1]], [[3, 0], [2, 1]], [[0, 2]], [[3, 0]],
        [[3, 0]], [[0, 2]], [[0, 1], [3, 2]], [[0, 1]], [[3, 1]], [[2, 1]], [[3, 2]], []
    ];

}
