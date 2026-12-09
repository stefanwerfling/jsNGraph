/** A point on the sea surface (x east, z north). */
export interface OceanPoint {
    x: number;
    z: number;
}

/** Where along the route: position, sample index before it and the heading (unnormalised). */
export interface OceanRoutePosition extends OceanPoint {
    i: number;
    hx: number;
    hz: number;
}

export interface OceanRouteOptions {
    /** A loop back to the first waypoint (default true). */
    closed?: boolean;
    /** Samples per waypoint segment (default 28). */
    samples?: number;
    /**
     * Relative speed at a point (default 1). Time along the route follows
     * distance / speed — slow down near animals or the harbour.
     */
    speed?: (x: number, z: number) => number;
}

/**
 * A smooth route through waypoints (uniform Catmull-Rom, pure). `at(frac)`
 * walks it by travel time, so a `speed` function makes the boat slow down
 * where it matters while `frac` stays a plain 0…1 trip clock.
 */
export class OceanRoute {

    private readonly pts: OceanPoint[] = [];
    private readonly cum: number[] = [0];
    private readonly len: number[] = [0];

    public constructor(waypoints: readonly Readonly<OceanPoint>[], options: OceanRouteOptions = {}) {
        const closed = options.closed ?? true, seg = Math.max(1, Math.round(options.samples ?? 28)), n = waypoints.length;
        const w = (i: number): OceanPoint => {
            const k = closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i));

            return waypoints[k] as OceanPoint;
        };

        if (n === 1) {
            this.pts.push({...(waypoints[0] as OceanPoint)});
        }
        for (let i = 0; n > 1 && i < (closed ? n : n - 1); i++) {
            const p0 = w(i - 1), p1 = w(i), p2 = w(i + 1), p3 = w(i + 2);

            for (let j = 0; j < seg; j++) {
                const t = j / seg;

                this.pts.push({x: OceanRoute.catmullRom(p0.x, p1.x, p2.x, p3.x, t), z: OceanRoute.catmullRom(p0.z, p1.z, p2.z, p3.z, t)});
            }
        }
        if (n > 1) {
            this.pts.push({...(closed ? w(0) : w(n - 1))});
        }

        const speed = options.speed ?? ((): number => 1);

        for (let i = 1; i < this.pts.length; i++) {
            const a = this.pts[i - 1] as OceanPoint, b = this.pts[i] as OceanPoint, d = Math.hypot(b.x - a.x, b.z - a.z);

            this.len.push((this.len[i - 1] as number) + d);
            this.cum.push((this.cum[i - 1] as number) + d / Math.max(1e-3, speed((a.x + b.x) / 2, (a.z + b.z) / 2)));
        }
    }

    /** Uniform Catmull-Rom between b and c. */
    public static catmullRom(a: number, b: number, c: number, d: number, t: number): number {
        return 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
    }

    /** A bump of speed reduction: 1 − depth · exp(−(d / radius)²) around (x, z), for `speed`. */
    public static slowNear(spots: readonly {x: number; z: number; radius: number; depth: number}[]): (x: number, z: number) => number {
        return (x, z) => {
            let slow = 0;

            for (const s of spots) {
                slow = Math.max(slow, s.depth * Math.exp(-((Math.hypot(s.x - x, s.z - z) / s.radius) ** 2)));
            }

            return 1 - slow;
        };
    }

    /** Sample points (copies). */
    public points(from = 0, to = this.pts.length): OceanPoint[] {
        return this.pts.slice(from, to).map((p) => ({...p}));
    }

    public get count(): number {
        return this.pts.length;
    }

    /** Length in world units. */
    public get length(): number {
        return this.len[this.len.length - 1] as number;
    }

    /** Position after `frac` (0…1) of the travel time. */
    public at(frac: number): OceanRoutePosition {
        const cum = this.cum, target = Math.max(0, Math.min(1, frac)) * (cum[cum.length - 1] as number);
        let lo = 0, hi = cum.length - 1;

        if (hi === 0) {
            const p = this.pts[0] ?? {x: 0, z: 0};

            return {x: p.x, z: p.z, i: 0, hx: 0, hz: 0};
        }
        while (hi - lo > 1) {
            const m = (lo + hi) >> 1;

            if ((cum[m] as number) <= target) {
                lo = m;
            } else {
                hi = m;
            }
        }

        const u = (target - (cum[lo] as number)) / Math.max(1e-9, (cum[hi] as number) - (cum[lo] as number));
        const a = this.pts[lo] as OceanPoint, b = this.pts[hi] as OceanPoint;

        return {x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u, i: lo, hx: b.x - a.x, hz: b.z - a.z};
    }

    /** Travelled distance (world units) at `frac`. */
    public distanceAt(frac: number): number {
        const p = this.at(frac), a = this.pts[p.i] as OceanPoint;

        return (this.len[p.i] as number) + Math.hypot(p.x - a.x, p.z - a.z);
    }

}
