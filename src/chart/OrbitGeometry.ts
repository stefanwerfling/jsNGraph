import { Random } from '../util/Random';

/** A circular orbit around the origin (z up). Angles in degrees, times in seconds. */
export interface OrbitPath {
    /** Distance from the centre, world units. */
    radius: number;
    /** Seconds per turn; ≤ 0 or missing = standing still. */
    period?: number;
    /** Angle at t = 0. */
    phase?: number;
    /** Tilt of the orbit plane against the x-y plane. */
    inclination?: number;
    /** Direction of the line the tilt turns about (longitude of the ascending node). */
    node?: number;
}

export type Vec3 = [number, number, number];

/** A background star: position on a far shell, brightness 0…1, size px, colour, twinkle phase. */
export interface StarPoint {
    x: number;
    y: number;
    z: number;
    mag: number;
    size: number;
    color: string;
    twinkle: number;
}

/**
 * A dot of the dust belt: its position at spin 0 (world units), brightness,
 * and the polar form the spin works on — angle (deg), radius, height above the
 * belt plane and a speed factor (each dot drifts a little faster or slower).
 */
export interface BeltPoint {
    x: number;
    y: number;
    z: number;
    mag: number;
    angle: number;
    r: number;
    h: number;
    drift: number;
    /** Star colour (mostly white, some blue, cyan, amber, rose). */
    color: string;
}

export interface BeltOptions {
    count?: number;
    radius?: number;
    /** Radial spread (σ of a clump), world units. */
    width?: number;
    /** Vertical spread, world units. */
    thickness?: number;
    /** Number of clumps the dots gather in. */
    clumps?: number;
    inclination?: number;
    node?: number;
}

/**
 * Pure geometry for an orbit scene: positions on tilted circular orbits,
 * sampled orbit paths, Kepler-like periods, a seeded star shell and a
 * clumpy dust belt, painter's order and a screen hit test. No DOM.
 */
export class OrbitGeometry {

    private static readonly STAR_COLORS = ['#ffffff', '#dfe8ff', '#bcd2ff', '#fff4dc', '#ffe2b8', '#ffc9a3', '#8fb8ff', '#ffb36b'];
    /** Belt colours with weights: white dominates, a few blue, cyan, amber, rose points. */
    private static readonly RING_COLORS: ReadonlyArray<[string, number]> = [
        ['#ffffff', 34], ['#dbe7ff', 14], ['#8db8ff', 13], ['#7fe3ff', 10], ['#ffc47e', 12], ['#ff9b78', 7], ['#f3a8dc', 6], ['#b9a2ff', 4]
    ];

    /** Position at time t (s) on the orbit. */
    public static position(orbit: Readonly<OrbitPath>, t: number): Vec3 {
        const period = orbit.period ?? 0;
        const deg = (orbit.phase ?? 0) + (period > 0 ? (360 * t) / period : 0);

        return OrbitGeometry.onOrbit(orbit, deg);
    }

    /** Point at an angle (deg) along the orbit. */
    public static onOrbit(orbit: Readonly<OrbitPath>, deg: number): Vec3 {
        const a = (deg * Math.PI) / 180;

        return OrbitGeometry.tilt([orbit.radius * Math.cos(a), orbit.radius * Math.sin(a), 0], orbit.inclination ?? 0, orbit.node ?? 0);
    }

    /** Turns a point of the x-y plane into a plane tilted by `inclination` about the axis at angle `node`. */
    public static tilt(p: Readonly<Vec3>, inclination: number, node: number): Vec3 {
        const n = (node * Math.PI) / 180, i = (inclination * Math.PI) / 180;
        const cn = Math.cos(n), sn = Math.sin(n);
        // into node frame (x along the node line), tilt about x, back
        const x = p[0] * cn + p[1] * sn, y = -p[0] * sn + p[1] * cn, z = p[2];
        const y2 = y * Math.cos(i) - z * Math.sin(i), z2 = y * Math.sin(i) + z * Math.cos(i);

        return [x * cn - y2 * sn, x * sn + y2 * cn, z2];
    }

    /** `segments` + 1 points around the orbit (closed: the last equals the first). */
    public static path(orbit: Readonly<OrbitPath>, segments = 96): Vec3[] {
        const n = Math.max(3, Math.round(segments));

        return Array.from({length: n + 1}, (_, k) => OrbitGeometry.onOrbit(orbit, (360 * k) / n));
    }

    /** Kepler's third law: period ∝ radius^1.5, scaled so `radius` = `ref` takes `refPeriod` seconds. */
    public static period(radius: number, ref: number, refPeriod: number): number {
        return radius > 0 && ref > 0 ? refPeriod * Math.pow(radius / ref, 1.5) : 0;
    }

    /** Seeded stars spread evenly over a shell between rMin and rMax. */
    public static stars(seed: number, count: number, rMin: number, rMax: number): StarPoint[] {
        const r = new Random(seed);
        const out: StarPoint[] = [];

        for (let k = 0; k < Math.max(0, Math.round(count)); k++) {
            const u = r.range(-1, 1), phi = r.range(0, Math.PI * 2);
            const s = Math.sqrt(1 - u * u), d = r.range(rMin, rMax);
            // many faint, few bright
            const mag = Math.pow(r.next(), 2.6);

            out.push({
                x: d * s * Math.cos(phi), y: d * s * Math.sin(phi), z: d * u,
                mag: 0.25 + 0.75 * mag,
                size: mag > 0.85 ? 2 : mag > 0.4 ? 1.4 : 1,
                color: OrbitGeometry.STAR_COLORS[Math.min(OrbitGeometry.STAR_COLORS.length - 1, Math.floor(r.next() * r.next() * OrbitGeometry.STAR_COLORS.length))]!,
                twinkle: r.range(0, Math.PI * 2)
            });
        }

        return out;
    }

    /** Seeded dust belt: dots gathered in clumps along a ring, tilted like an orbit. */
    public static belt(seed: number, options: BeltOptions = {}): BeltPoint[] {
        const r = new Random(seed);
        const count = Math.max(0, Math.round(options.count ?? 600));
        const radius = options.radius ?? 500;
        const width = options.width ?? radius * 0.04;
        const thickness = options.thickness ?? radius * 0.015;
        const clumps = Math.max(1, Math.round(options.clumps ?? 40));
        const centres = Array.from({length: clumps}, (_, k) => ({
            at: (360 * (k + r.range(-0.3, 0.3))) / clumps,
            weight: 0.3 + r.next(),
            off: r.normal(0, width * 0.6)
        }));
        const total = centres.reduce((s, c) => s + c.weight, 0);
        const out: BeltPoint[] = [];

        for (const c of centres) {
            const n = Math.round((count * c.weight) / total);

            for (let k = 0; k < n; k++) {
                const deg = c.at + r.normal(0, 180 / clumps);
                const rr = radius + c.off + r.normal(0, width);
                const a = (deg * Math.PI) / 180;
                const h = r.normal(0, thickness);
                const p = OrbitGeometry.tilt([rr * Math.cos(a), rr * Math.sin(a), h], options.inclination ?? 0, options.node ?? 0);

                out.push({x: p[0], y: p[1], z: p[2], mag: 0.25 + 0.75 * Math.pow(r.next(), 2), angle: deg, r: rr, h, drift: r.range(0.75, 1.25),
                    color: OrbitGeometry.weighted(OrbitGeometry.RING_COLORS, r.next())});
            }
        }

        return out;
    }

    /** Where a belt dot is when the belt has turned by `spin` degrees (its own `drift` applied). */
    public static beltAt(p: Readonly<BeltPoint>, spin: number, inclination = 0, node = 0): Vec3 {
        const a = ((p.angle + spin * p.drift) * Math.PI) / 180;

        return OrbitGeometry.tilt([p.r * Math.cos(a), p.r * Math.sin(a), p.h], inclination, node);
    }

    /** Indices sorted far → near (larger depth first) for painting. */
    public static order(depths: readonly number[]): number[] {
        return depths.map((_, i) => i).sort((a, b) => depths[b]! - depths[a]! || a - b);
    }

    /**
     * The disc under a screen point: among discs within their radius + `slack`
     * px, the nearest one to the viewer (smallest depth); −1 for none.
     */
    public static hit(discs: ReadonlyArray<{x: number; y: number; r: number; depth: number}>, px: number, py: number, slack = 6): number {
        let best = -1;

        discs.forEach((d, i) => {
            if (Math.hypot(px - d.x, py - d.y) <= d.r + slack && d.depth > 0 && (best < 0 || d.depth < discs[best]!.depth)) {
                best = i;
            }
        });

        return best;
    }

    /** The entry a uniform u (0…1) falls on in a weighted list. */
    public static weighted<T>(list: ReadonlyArray<[T, number]>, u: number): T {
        const total = list.reduce((sum, [, w]) => sum + w, 0);
        let acc = 0;

        for (const [v, w] of list) {
            acc += w / total;
            if (u < acc) {
                return v;
            }
        }

        return list[list.length - 1]![0];
    }

    /** Stable hash of a string (seeds per body). */
    public static hash(s: string): number {
        let h = 2166136261;

        for (let i = 0; i < s.length; i++) {
            h = Math.imul(h ^ s.charCodeAt(i), 16777619);
        }

        return h >>> 0;
    }

}
