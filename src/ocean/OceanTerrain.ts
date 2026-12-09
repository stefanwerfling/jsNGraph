import type { OceanPoint } from './OceanRoute';

export type OceanRgb = [number, number, number];

/** Colours of the default land look (rgb 0…255). */
export interface OceanTerrainPalette {
    /** Low, dry ground. */
    dry: OceanRgb;
    /** Bare rock higher up. */
    rock: OceanRgb;
    /** Vegetation on the wet side. */
    green: OceanRgb;
    /** Forest on the highest wet ground. */
    forest: OceanRgb;
    /** Cliff faces: low (near sea level) and high. */
    cliffLow: OceanRgb;
    cliffHigh: OceanRgb;
}

/**
 * Land for an ocean scene: anything that answers "how high is it here". The
 * scene, the painter, coastlines for radar shapes and routes only use this
 * interface, so an island, a mainland coast or measured heights can be swapped
 * without touching the rest. World units are metres, x east, z north.
 *
 * Subclasses implement `height` and `bounds`; `land` (> 0 on land, crossing 0
 * exactly at the coast) defaults to the height and should be overridden when
 * the height jumps at the coast (cliffs), so the coastline stays exact.
 */
export abstract class OceanTerrain {

    public static readonly PALETTE: Readonly<OceanTerrainPalette> = {
        dry: [178, 140, 94], rock: [138, 112, 86], green: [96, 130, 68], forest: [50, 92, 56],
        cliffLow: [96, 90, 84], cliffHigh: [120, 96, 76]
    };

    protected palette: OceanTerrainPalette = {...OceanTerrain.PALETTE};

    /** Area that contains all land: [x0, z0, x1, z1]. */
    public abstract get bounds(): readonly [number, number, number, number];

    /** Height above sea level in metres; ≤ 0 = water. */
    public abstract height(x: number, z: number): number;

    /** Highest height (for colouring); default: sampled over the bounds. */
    public get peak(): number {
        if (this.peakCache === undefined) {
            const [x0, z0, x1, z1] = this.bounds;
            let best = 1;

            for (let j = 0; j <= 64; j++) {
                for (let i = 0; i <= 64; i++) {
                    best = Math.max(best, this.height(x0 + (x1 - x0) * i / 64, z0 + (z1 - z0) * j / 64));
                }
            }
            this.peakCache = best;
        }

        return this.peakCache;
    }

    private peakCache: number | undefined;

    /** > 0 on land, < 0 at sea, 0 on the coastline. */
    public land(x: number, z: number): number {
        return this.height(x, z);
    }

    public isLand(x: number, z: number): boolean {
        return this.land(x, z) > 0;
    }

    /** 0…1: how wet / green the ground is here (default 0.5; an island's wind side is greener). */
    public wetness(_x: number, _z: number): number {
        return 0.5;
    }

    public setPalette(patch: Partial<OceanTerrainPalette>): this {
        this.palette = {...this.palette, ...patch};

        return this;
    }

    public getPalette(): OceanTerrainPalette {
        return {...this.palette};
    }

    /** Ground colour before lighting. */
    public color(x: number, z: number, h: number): OceanRgb {
        const p = this.palette, hn = h / this.peak, wet = this.wetness(x, z);
        let col = OceanTerrain.mix(p.dry, p.rock, hn * 0.7);

        col = OceanTerrain.mix(col, p.green, wet * (0.15 + 0.7 * hn));
        if (hn > 0.68) {
            col = OceanTerrain.mix(col, p.forest, (hn - 0.68) / 0.3);
        }

        return col;
    }

    /** Cliff colour before lighting (h = cliff height). */
    public cliffColor(_x: number, _z: number, h: number): OceanRgb {
        return h < 40 ? [...this.palette.cliffLow] : [...this.palette.cliffHigh];
    }

    /**
     * Coastlines as polylines (marching squares on `land`, `step` default =
     * 1/200 of the larger side). Closed loops repeat their first point.
     */
    public coast(step?: number): OceanPoint[][] {
        const [x0, z0, x1, z1] = this.bounds;
        const s = step ?? Math.max(x1 - x0, z1 - z0) / 200;
        const cols = Math.ceil((x1 - x0) / s) + 1, rows = Math.ceil((z1 - z0) / s) + 1;
        const v = new Float64Array(cols * rows);

        for (let j = 0; j < rows; j++) {
            for (let i = 0; i < cols; i++) {
                // the frame of the grid counts as sea, so land at the bounds still closes its loop
                const edge = i === 0 || j === 0 || i === cols - 1 || j === rows - 1;

                v[j * cols + i] = edge ? -1 : this.land(x0 + i * s, z0 + j * s);
            }
        }

        // edge ids: horizontal edge (i, j)→(i+1, j) = 2·(j·cols + i), vertical (i, j)→(i, j+1) = +1
        const point = (id: number): OceanPoint => {
            const k = id >> 1, i = k % cols, j = (k - i) / cols, a = v[k] as number;
            const b = (id & 1) === 0 ? v[k + 1] as number : v[k + cols] as number, t = a / (a - b);

            return (id & 1) === 0 ? {x: x0 + (i + t) * s, z: z0 + j * s} : {x: x0 + i * s, z: z0 + (j + t) * s};
        };
        const links = new Map<number, number[]>();
        const link = (a: number, b: number): void => {
            (links.get(a) ?? links.set(a, []).get(a) as number[]).push(b);
            (links.get(b) ?? links.set(b, []).get(b) as number[]).push(a);
        };

        for (let j = 0; j + 1 < rows; j++) {
            for (let i = 0; i + 1 < cols; i++) {
                const k = j * cols + i;
                const c = ((v[k] as number) > 0 ? 8 : 0) | ((v[k + 1] as number) > 0 ? 4 : 0)
                    | ((v[k + cols + 1] as number) > 0 ? 2 : 0) | ((v[k + cols] as number) > 0 ? 1 : 0);
                const e = [2 * k, 2 * (k + 1) + 1, 2 * (k + cols), 2 * k + 1];   // top, right, bottom, left

                for (const [a, b] of OceanTerrain.CASES[c] ?? []) {
                    link(e[a] as number, e[b] as number);
                }
            }
        }

        const used = new Set<number>(), out: OceanPoint[][] = [];

        for (const start of links.keys()) {
            if (used.has(start)) {
                continue;
            }

            const ids = [start];

            used.add(start);
            for (let at = start; ;) {
                const next = (links.get(at) ?? []).find((n) => !used.has(n));

                if (next === undefined) {
                    if ((links.get(at) ?? []).includes(start) && ids.length > 2) {
                        ids.push(start);
                    }
                    break;
                }
                used.add(next);
                ids.push(next);
                at = next;
            }
            if (ids.length > 2) {
                out.push(ids.map(point));
            }
        }

        return out.sort((a, b) => b.length - a.length);
    }

    /** Component-wise mix of two colours, u clamped to 0…1. */
    public static mix(a: readonly number[], b: readonly number[], u: number): OceanRgb {
        const t = Math.max(0, Math.min(1, u));

        return [0, 1, 2].map((i) => (a[i] as number) + ((b[i] as number) - (a[i] as number)) * t) as OceanRgb;
    }

    public static smoothstep(u: number): number {
        const t = Math.max(0, Math.min(1, u));

        return t * t * (3 - 2 * t);
    }

    /** Marching-squares cases: corner bits 8 top-left, 4 top-right, 2 bottom-right, 1 bottom-left. */
    private static readonly CASES: readonly (readonly (readonly [number, number])[])[] = [
        [], [[3, 2]], [[2, 1]], [[3, 1]], [[0, 1]], [[3, 0], [2, 1]], [[0, 2]], [[3, 0]],
        [[3, 0]], [[0, 2]], [[0, 1], [3, 2]], [[0, 1]], [[3, 1]], [[2, 1]], [[3, 2]], []
    ];

}

/** A valley cut into the land: where (angle in degrees for an island, distance along the coast for a mainland), how deep (0…1), how wide (×). */
export interface OceanValley {
    at: number;
    depth: number;
    width: number;
}

/** A gentle extra hill. */
export interface OceanBump {
    x: number;
    z: number;
    height: number;
    radius: number;
}

export interface IslandTerrainOptions {
    /** Centre (default 0, 0). */
    x?: number;
    z?: number;
    /** Mean coast radius in metres. */
    radius: number;
    /** Coast wobble: [amplitude (× radius), frequency (per turn), phase] (default none). */
    shape?: readonly (readonly [number, number, number])[];
    /** Highest plateau height (default 1450). */
    peak?: number;
    /** Share of the way inland where the plateau is reached (default 0.62). */
    plateau?: number;
    /** Cliff height at the coast as a share of the peak (default 0.16). */
    cliff?: number;
    /** Radial valleys (barrancos); `at` = compass angle in degrees from east, counter-clockwise. */
    valleys?: readonly OceanValley[];
    bumps?: readonly OceanBump[];
    /** Amplitude of the surface ripple in metres (default 110, 0 = smooth). */
    roughness?: number;
    /** Lowest land height (default 4). */
    floor?: number;
    /** Which way the wet wind comes from, degrees (default 90 = north). */
    wetFrom?: number;
}

/**
 * A volcanic island: a radial plateau with a cliff coast, radial valleys
 * running down to the sea, optional hills and a ripple. All shape parameters
 * are plain data, so a different island is a different options object.
 */
export class IslandTerrain extends OceanTerrain {

    protected readonly o: Required<Omit<IslandTerrainOptions, 'shape' | 'valleys' | 'bumps'>> & {
        shape: (readonly [number, number, number])[]; valleys: OceanValley[]; bumps: OceanBump[];
    };
    private readonly box: readonly [number, number, number, number];
    /** Lengths of the built-in look are tuned at a 10.5 km island; they scale with the radius. */
    protected readonly unit: number;

    public constructor(options: IslandTerrainOptions) {
        super();
        this.o = {
            x: options.x ?? 0, z: options.z ?? 0, radius: options.radius, peak: options.peak ?? 1450, plateau: options.plateau ?? 0.62,
            cliff: options.cliff ?? 0.16, roughness: options.roughness ?? 110, floor: options.floor ?? 4, wetFrom: options.wetFrom ?? 90,
            shape: (options.shape ?? []).map((s) => [...s] as const), valleys: (options.valleys ?? []).map((v) => ({...v})),
            bumps: (options.bumps ?? []).map((b) => ({...b}))
        };
        this.unit = options.radius / 10500;

        const r = options.radius * (1 + this.o.shape.reduce((s, h) => s + Math.abs(h[0]), 0)) * 1.02;

        this.box = [this.o.x - r, this.o.z - r, this.o.x + r, this.o.z + r];
    }

    public get bounds(): readonly [number, number, number, number] {
        return this.box;
    }

    public override get peak(): number {
        return this.o.peak;
    }

    /** Coast radius in direction th (radians). */
    public radiusAt(th: number): number {
        return this.o.radius * (1 + this.o.shape.reduce((s, [a, f, p]) => s + a * Math.sin(f * th + p), 0));
    }

    /** A point on the coast at compass angle `deg`, `f` × the coast radius (1.05 = just off shore). */
    public coastPoint(deg: number, f = 1): OceanPoint {
        const th = deg * Math.PI / 180, r = this.radiusAt(th) * f;

        return {x: this.o.x + Math.cos(th) * r, z: this.o.z + Math.sin(th) * r};
    }

    public override land(x: number, z: number): number {
        const dx = x - this.o.x, dz = z - this.o.z;

        return 1 - Math.hypot(dx, dz) / this.radiusAt(Math.atan2(dz, dx));
    }

    /** How much valley `i` cuts at (x, z), 0…1 (before its depth). */
    public valley(x: number, z: number, i: number): number {
        const v = this.o.valleys[i];

        if (v === undefined) {
            return 0;
        }

        const dx = x - this.o.x, dz = z - this.o.z, d = Math.hypot(dx, dz), th = Math.atan2(dz, dx);

        return this.carve(d, th, 1 - d / this.radiusAt(th), v);
    }

    public height(x: number, z: number): number {
        const o = this.o, dx = x - o.x, dz = z - o.z, d = Math.hypot(dx, dz), th = Math.atan2(dz, dx);
        const t = 1 - d / this.radiusAt(th);

        if (t <= 0) {
            return 0;
        }

        let h = o.peak * (o.cliff + (1 - o.cliff) * OceanTerrain.smoothstep(t / o.plateau));

        for (const b of o.bumps) {
            h += b.height * Math.exp(-(((x - b.x) ** 2 + (z - b.z) ** 2) / (b.radius * b.radius)));
        }
        for (const v of o.valleys) {
            h *= 1 - v.depth * this.carve(d, th, t, v);
        }

        const u = this.unit;

        h += t * o.roughness * Math.sin(x / (520 * u) + z / (900 * u)) * Math.sin(z / (610 * u) - x / (1300 * u));

        return Math.max(h, o.floor);
    }

    /** Facing the wet wind: 1 on that side, 0 on the lee. */
    public override wetness(x: number, z: number): number {
        const dx = x - this.o.x, dz = z - this.o.z, a = this.o.wetFrom * Math.PI / 180;

        return Math.max(0, Math.min(1, 0.5 + 0.5 * (dx * Math.cos(a) + dz * Math.sin(a)) / Math.max(1, Math.hypot(dx, dz))));
    }

    protected carve(d: number, th: number, t: number, v: OceanValley): number {
        const lat = Math.abs(Math.atan2(Math.sin(th - v.at * Math.PI / 180), Math.cos(th - v.at * Math.PI / 180))) * d;
        const width = (900 - 560 * t) * this.unit * v.width;

        return Math.exp(-((lat / width) ** 2)) * Math.max(0, Math.min(1, 1 - t / 0.85)) ** 0.8;
    }

}

export interface CoastTerrainOptions {
    /** A point on the (mean) coastline. */
    x: number;
    z: number;
    /** Compass direction pointing inland, degrees from east counter-clockwise (0 = land to the east). */
    inland: number;
    /** Length of coast drawn (centred on x, z; default 40 000). */
    length?: number;
    /** How far inland the land reaches (default 20 000). */
    depth?: number;
    /** Coast wobble along the shore: [amplitude m, wavelength m, phase] (default a few bays). */
    shape?: readonly (readonly [number, number, number])[];
    /** Highest height (default 1200). */
    peak?: number;
    /** Distance inland where the peak height is reached (default 9000). */
    rise?: number;
    /** Cliff height at the coast as a share of the peak (default 0.08). */
    cliff?: number;
    /** Valleys running inland; `at` = position along the coast in metres from (x, z), to the left looking inland. */
    valleys?: readonly OceanValley[];
    bumps?: readonly OceanBump[];
    roughness?: number;
    floor?: number;
}

/**
 * A mainland coast: the sea on one side of a wavy shoreline, land rising
 * inland with valleys and hills — the same scene can show a stretch of
 * continent instead of an island.
 */
export class CoastTerrain extends OceanTerrain {

    protected readonly o: Required<Omit<CoastTerrainOptions, 'shape' | 'valleys' | 'bumps'>> & {
        shape: (readonly [number, number, number])[]; valleys: OceanValley[]; bumps: OceanBump[];
    };
    private readonly ix: number;
    private readonly iz: number;
    private readonly box: readonly [number, number, number, number];

    public constructor(options: CoastTerrainOptions) {
        super();
        this.o = {
            x: options.x, z: options.z, inland: options.inland, length: options.length ?? 40000, depth: options.depth ?? 20000,
            peak: options.peak ?? 1200, rise: options.rise ?? 9000, cliff: options.cliff ?? 0.08, roughness: options.roughness ?? 90,
            floor: options.floor ?? 4,
            shape: (options.shape ?? [[900, 9000, 0.4], [450, 3700, 2.1], [180, 1300, 1]]).map((s) => [...s] as const),
            valleys: (options.valleys ?? []).map((v) => ({...v})), bumps: (options.bumps ?? []).map((b) => ({...b}))
        };

        const a = options.inland * Math.PI / 180;

        this.ix = Math.cos(a);
        this.iz = Math.sin(a);

        const wobble = this.o.shape.reduce((s, h) => s + Math.abs(h[0]), 0);
        const corners = [[-this.o.length / 2, -wobble], [this.o.length / 2, -wobble], [-this.o.length / 2, this.o.depth], [this.o.length / 2, this.o.depth]]
            .map(([u, w]) => this.world(u as number, w as number));

        this.box = [Math.min(...corners.map((c) => c.x)), Math.min(...corners.map((c) => c.z)),
            Math.max(...corners.map((c) => c.x)), Math.max(...corners.map((c) => c.z))];
    }

    public get bounds(): readonly [number, number, number, number] {
        return this.box;
    }

    public override get peak(): number {
        return this.o.peak * 1.1;
    }

    /** World point from (along the coast, inland distance). */
    public world(along: number, inland: number): OceanPoint {
        return {x: this.o.x + this.ix * inland - this.iz * along, z: this.o.z + this.iz * inland + this.ix * along};
    }

    /** (along, inland) of a world point. */
    public local(x: number, z: number): {along: number; inland: number} {
        const dx = x - this.o.x, dz = z - this.o.z;

        return {along: -dx * this.iz + dz * this.ix, inland: dx * this.ix + dz * this.iz};
    }

    /** Shoreline offset (inland) at a position along the coast. */
    public shoreAt(along: number): number {
        return this.o.shape.reduce((s, [a, w, p]) => s + a * Math.sin(along / w * 2 * Math.PI + p), 0);
    }

    /** A point on the shore at `along`, `off` metres out to sea (negative = inland). */
    public coastPoint(along: number, off = 0): OceanPoint {
        return this.world(along, this.shoreAt(along) - off);
    }

    public override land(x: number, z: number): number {
        const {along, inland} = this.local(x, z);

        if (Math.abs(along) > this.o.length / 2 || inland > this.o.depth) {
            return -1;
        }

        return (inland - this.shoreAt(along)) / 1000;
    }

    public height(x: number, z: number): number {
        const o = this.o, {along, inland} = this.local(x, z), d = inland - this.shoreAt(along);

        if (d <= 0 || Math.abs(along) > o.length / 2 || inland > o.depth) {
            return 0;
        }

        let h = o.peak * (o.cliff + (1 - o.cliff) * OceanTerrain.smoothstep(d / o.rise));

        for (const b of o.bumps) {
            h += b.height * Math.exp(-(((x - b.x) ** 2 + (z - b.z) ** 2) / (b.radius * b.radius)));
        }
        for (const v of o.valleys) {
            const lat = Math.abs(along - v.at), width = (700 + d * 0.06) * v.width;

            h *= 1 - v.depth * Math.exp(-((lat / width) ** 2)) * Math.max(0, Math.min(1, 1 - d / (o.rise * 1.6))) ** 0.6;
        }
        h += Math.min(1, d / o.rise) * o.roughness * Math.sin(x / 520 + z / 900) * Math.sin(z / 610 - x / 1300);

        return Math.max(h, o.floor);
    }

}

export interface GridTerrainOptions {
    /** World position of grid point (0, 0). */
    x0: number;
    z0: number;
    /** Grid spacing in metres. */
    step: number;
    cols: number;
    rows: number;
    /** Heights row by row (z rows, x fastest); negative = sea floor. */
    heights: ArrayLike<number>;
}

/** Measured or baked heights on a regular grid (bilinear); the coast is the 0 m contour. */
export class GridTerrain extends OceanTerrain {

    private readonly g: Readonly<Omit<GridTerrainOptions, 'heights'>>;
    private readonly h: Float32Array;

    public constructor(options: GridTerrainOptions) {
        super();
        this.g = {x0: options.x0, z0: options.z0, step: options.step, cols: options.cols, rows: options.rows};
        this.h = Float32Array.from(options.heights);
    }

    /** Samples any height function onto a grid (e.g. to freeze an expensive terrain). */
    public static bake(terrain: OceanTerrain, step: number): GridTerrain {
        const [x0, z0, x1, z1] = terrain.bounds, cols = Math.ceil((x1 - x0) / step) + 1, rows = Math.ceil((z1 - z0) / step) + 1;
        const heights = new Float32Array(cols * rows);

        for (let j = 0; j < rows; j++) {
            for (let i = 0; i < cols; i++) {
                const x = x0 + i * step, z = z0 + j * step;

                heights[j * cols + i] = terrain.isLand(x, z) ? terrain.height(x, z) : -1;
            }
        }

        return new GridTerrain({x0, z0, step, cols, rows, heights});
    }

    public get bounds(): readonly [number, number, number, number] {
        const g = this.g;

        return [g.x0, g.z0, g.x0 + (g.cols - 1) * g.step, g.z0 + (g.rows - 1) * g.step];
    }

    public override land(x: number, z: number): number {
        const g = this.g, u = (x - g.x0) / g.step, v = (z - g.z0) / g.step;

        if (u < 0 || v < 0 || u > g.cols - 1 || v > g.rows - 1) {
            return -1;
        }

        const i = Math.min(g.cols - 2, Math.floor(u)), j = Math.min(g.rows - 2, Math.floor(v)), fu = u - i, fv = v - j;
        const at = (a: number, b: number): number => this.h[b * g.cols + a] as number;

        return (at(i, j) * (1 - fu) + at(i + 1, j) * fu) * (1 - fv) + (at(i, j + 1) * (1 - fu) + at(i + 1, j + 1) * fu) * fv;
    }

    public height(x: number, z: number): number {
        return Math.max(0, this.land(x, z));
    }

}
