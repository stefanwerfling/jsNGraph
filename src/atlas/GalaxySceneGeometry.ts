export type SceneVec3 = [number, number, number];

/** Orthonormal frame of a disc: `u`, `v` span its plane, `n` is its normal. */
export interface DiscBasis {
    u: SceneVec3;
    v: SceneVec3;
    n: SceneVec3;
}

/** A log-spiral arm after Reid et al.: ln(R / rKink) = −(β − βKink) · tan ψ, ψ = `pitch[0]` before the kink, `pitch[1]` after it. */
export interface SpiralArmModel {
    /** Radius at the kink (same unit as the result). */
    rKink: number;
    /** Galactocentric azimuth of the kink in degrees (0 = towards the Sun, growing with the Galaxy's rotation). */
    betaKink: number;
    /** Pitch angles in degrees below / above βKink. */
    pitch: [number, number];
    /** Azimuth range drawn, degrees. */
    beta: [number, number];
}

/** A screen box that wants to show a label. Higher `priority` wins. */
export interface LabelBox {
    x: number;
    y: number;
    w: number;
    h: number;
    priority: number;
}

/**
 * Pure geometry for 3D sky / galaxy maps: disc frames, galactic and
 * equatorial coordinates, the closest point to a set of lines, Reid-style
 * spiral arms, texture tiles for perspective drawing, label decluttering and
 * a screen hit test. No DOM.
 *
 * Frame used by the galactic helpers: Galactic Centre at the origin, the Sun
 * at (−R0, 0, z☉), x towards the centre seen from the Sun (l = 0), y towards
 * l = 90° (the direction of the Galaxy's rotation at the Sun), z towards the
 * north galactic pole.
 */
export class GalaxySceneGeometry {

    /** J2000 equatorial → galactic rotation (rows = galactic x, y, z in equatorial coordinates). */
    private static readonly EQ_TO_GAL: ReadonlyArray<SceneVec3> = [
        [-0.0548755604162154, -0.8734370902348850, -0.4838350155487132],
        [0.4941094278755837, -0.4448296299600112, 0.7469822444972189],
        [-0.8676661490190047, -0.1980763734312015, 0.4559837761750669]
    ];

    /**
     * Frame of a disc: the x-y plane turned by `spin` about z, then tilted by
     * `inclination` about the line at angle `node` (degrees; 0, 0, 0 = flat).
     */
    public static discBasis(inclination = 0, node = 0, spin = 0): DiscBasis {
        const s = (spin * Math.PI) / 180;
        const u = GalaxySceneGeometry.tilt([Math.cos(s), Math.sin(s), 0], inclination, node);
        const v = GalaxySceneGeometry.tilt([-Math.sin(s), Math.cos(s), 0], inclination, node);

        return {u, v, n: GalaxySceneGeometry.cross(u, v)};
    }

    /** A point of the x-y plane tilted by `inclination` about the axis at angle `node` (degrees). */
    public static tilt(p: Readonly<SceneVec3>, inclination: number, node: number): SceneVec3 {
        const n = (node * Math.PI) / 180, i = (inclination * Math.PI) / 180;
        const cn = Math.cos(n), sn = Math.sin(n);
        const x = p[0] * cn + p[1] * sn, y = -p[0] * sn + p[1] * cn, z = p[2];
        const y2 = y * Math.cos(i) - z * Math.sin(i), z2 = y * Math.sin(i) + z * Math.cos(i);

        return [x * cn - y2 * sn, x * sn + y2 * cn, z2];
    }

    /** Point at (u, v) in a disc around `centre` (u, v in world units along the basis). */
    public static onDisc(centre: Readonly<SceneVec3>, basis: Readonly<DiscBasis>, u: number, v: number): SceneVec3 {
        return [
            centre[0] + basis.u[0] * u + basis.v[0] * v,
            centre[1] + basis.u[1] * u + basis.v[1] * v,
            centre[2] + basis.u[2] * u + basis.v[2] * v
        ];
    }

    /** Unit vector of galactic longitude / latitude (degrees) in the frame above. */
    public static direction(l: number, b: number): SceneVec3 {
        const L = (l * Math.PI) / 180, B = (b * Math.PI) / 180;

        return [Math.cos(B) * Math.cos(L), Math.cos(B) * Math.sin(L), Math.sin(B)];
    }

    /** Galactocentric position of an object at (l, b, distance) seen from the Sun at `sun`. */
    public static galactic(l: number, b: number, distance: number, sun: Readonly<SceneVec3>): SceneVec3 {
        const d = GalaxySceneGeometry.direction(l, b);

        return [sun[0] + d[0] * distance, sun[1] + d[1] * distance, sun[2] + d[2] * distance];
    }

    /** J2000 right ascension / declination (degrees) → galactic l (0…360) / b (degrees). */
    public static equatorialToGalactic(ra: number, dec: number): {l: number; b: number} {
        const A = (ra * Math.PI) / 180, D = (dec * Math.PI) / 180;
        const e: SceneVec3 = [Math.cos(D) * Math.cos(A), Math.cos(D) * Math.sin(A), Math.sin(D)];
        const [x, y, z] = GalaxySceneGeometry.EQ_TO_GAL.map((row) => GalaxySceneGeometry.dot(row, e)) as SceneVec3;
        const l = (Math.atan2(y, x) * 180) / Math.PI;

        return {l: (l + 360) % 360, b: (Math.asin(Math.max(-1, Math.min(1, z))) * 180) / Math.PI};
    }

    /** J2000 equatorial unit vector → galactic frame (directions only). */
    public static eqVectorToGalactic(e: Readonly<SceneVec3>): SceneVec3 {
        return GalaxySceneGeometry.EQ_TO_GAL.map((row) => GalaxySceneGeometry.dot(row, e)) as SceneVec3;
    }

    /**
     * Plane of a galaxy seen on the sky at (ra, dec) with the major axis at
     * position angle `pa` (degrees, north through east) and inclination `incl`
     * (0 = face-on), as a disc frame in galactic directions (x towards l = 0,
     * y towards l = 90°, z north): `u` = major axis, `n` = normal. Which of the
     * two possible tilts is the real one the sky picture cannot tell; this
     * takes the near side towards the north.
     */
    public static skyDisc(ra: number, dec: number, pa: number, incl: number): DiscBasis {
        const A = (ra * Math.PI) / 180, D = (dec * Math.PI) / 180, P = (pa * Math.PI) / 180, I = (incl * Math.PI) / 180;
        const r: SceneVec3 = [Math.cos(D) * Math.cos(A), Math.cos(D) * Math.sin(A), Math.sin(D)];
        const north: SceneVec3 = [-Math.sin(D) * Math.cos(A), -Math.sin(D) * Math.sin(A), Math.cos(D)];
        const east: SceneVec3 = [-Math.sin(A), Math.cos(A), 0];
        const major: SceneVec3 = [0, 1, 2].map((k) => Math.cos(P) * north[k]! + Math.sin(P) * east[k]!) as SceneVec3;
        const minor: SceneVec3 = [0, 1, 2].map((k) => -Math.sin(P) * north[k]! + Math.cos(P) * east[k]!) as SceneVec3;
        const normal: SceneVec3 = [0, 1, 2].map((k) => Math.cos(I) * r[k]! + Math.sin(I) * minor[k]!) as SceneVec3;
        const u = GalaxySceneGeometry.eqVectorToGalactic(major);
        const n = GalaxySceneGeometry.eqVectorToGalactic(normal);

        return {u, v: GalaxySceneGeometry.cross(n, u), n};
    }

    /**
     * The point with the least summed squared distance to the given lines
     * (each through two points). Parallel / degenerate sets fall back to the
     * mean of the points.
     */
    public static closestToLines(lines: ReadonlyArray<readonly [Readonly<SceneVec3>, Readonly<SceneVec3>]>): SceneVec3 {
        // Σ (I − d dᵀ) x = Σ (I − d dᵀ) p
        const A = [0, 0, 0, 0, 0, 0, 0, 0, 0];
        const B = [0, 0, 0];
        const all: Array<Readonly<SceneVec3>> = [];

        for (const [p, q] of lines) {
            all.push(p, q);
            const d: SceneVec3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
            const len = Math.hypot(d[0], d[1], d[2]);

            if (len < 1e-12) {
                continue;
            }
            d[0] /= len; d[1] /= len; d[2] /= len;
            for (let i = 0; i < 3; i++) {
                for (let j = 0; j < 3; j++) {
                    const m = (i === j ? 1 : 0) - d[i]! * d[j]!;

                    A[i * 3 + j]! += m;
                    B[i]! += m * p[j]!;
                }
            }
        }

        const solved = GalaxySceneGeometry.solve3(A, B);

        if (solved !== null) {
            return solved;
        }

        const n = Math.max(1, all.length);

        return [all.reduce((s, p) => s + p[0], 0) / n, all.reduce((s, p) => s + p[1], 0) / n, all.reduce((s, p) => s + p[2], 0) / n];
    }

    /**
     * Points of a spiral arm (galactocentric, z = 0) every `step` degrees of
     * azimuth, in the frame above (Sun on the −x axis).
     */
    public static arm(model: Readonly<SpiralArmModel>, step = 2): SceneVec3[] {
        const out: SceneVec3[] = [];
        const [from, to] = model.beta;
        const n = Math.max(1, Math.ceil(Math.abs(to - from) / Math.max(0.1, step)));

        for (let k = 0; k <= n; k++) {
            const beta = from + ((to - from) * k) / n;
            const psi = (beta < model.betaKink ? model.pitch[0] : model.pitch[1]) * Math.PI / 180;
            const r = model.rKink * Math.exp(-((beta - model.betaKink) * Math.PI / 180) * Math.tan(psi));

            out.push(GalaxySceneGeometry.azimuth(r, beta));
        }

        return out;
    }

    /** Galactocentric point at radius r and azimuth β (degrees, 0 = towards the Sun, growing with the rotation). */
    public static azimuth(r: number, beta: number): SceneVec3 {
        const b = (beta * Math.PI) / 180;

        return [-r * Math.cos(b), r * Math.sin(b), 0];
    }

    /** n × n tiles of the unit square as [u0, v0, u1, v1]. */
    public static tiles(n: number): Array<[number, number, number, number]> {
        const k = Math.max(1, Math.round(n));
        const out: Array<[number, number, number, number]> = [];

        for (let j = 0; j < k; j++) {
            for (let i = 0; i < k; i++) {
                out.push([i / k, j / k, (i + 1) / k, (j + 1) / k]);
            }
        }

        return out;
    }

    /** How many tiles per side a disc needs so the per-tile affine stays close to the true perspective. */
    public static tileCount(radius: number, distance: number, max = 14): number {
        if (!(distance > 0)) {
            return max;
        }

        return Math.max(2, Math.min(max, Math.ceil((radius / distance) * 8)));
    }

    /**
     * Canvas transform [a, b, c, d, e, f] that maps three source points
     * exactly onto three destination points (screen = (a·x + c·y + e, b·x + d·y + f));
     * null for a degenerate source triangle.
     */
    public static triangleAffine(src: ReadonlyArray<readonly [number, number]>, dst: ReadonlyArray<readonly [number, number]>): [number, number, number, number, number, number] | null {
        const [A, B, C] = src as [readonly [number, number], readonly [number, number], readonly [number, number]];
        const [a, b, c] = dst as [readonly [number, number], readonly [number, number], readonly [number, number]];
        const ux = B[0] - A[0], uy = B[1] - A[1], vx = C[0] - A[0], vy = C[1] - A[1];
        const det = ux * vy - uy * vx;

        if (Math.abs(det) < 1e-12) {
            return null;
        }

        const px = b[0] - a[0], py = b[1] - a[1], qx = c[0] - a[0], qy = c[1] - a[1];
        // [m0 m2; m1 m3] = [p q] · inverse([u v])
        const m0 = (px * vy - qx * uy) / det, m2 = (qx * ux - px * vx) / det;
        const m1 = (py * vy - qy * uy) / det, m3 = (qy * ux - py * vx) / det;

        return [m0, m1, m2, m3, a[0] - m0 * A[0] - m2 * A[1], a[1] - m1 * A[0] - m3 * A[1]];
    }

    /** Greedy label placement: boxes in priority order, each kept when it overlaps none kept before (with `gap` px). */
    public static declutter(boxes: ReadonlyArray<Readonly<LabelBox>>, gap = 2): boolean[] {
        const order = boxes.map((_, i) => i).sort((a, b) => boxes[b]!.priority - boxes[a]!.priority || a - b);
        const kept: Array<Readonly<LabelBox>> = [];
        const out = boxes.map(() => false);

        for (const i of order) {
            const b = boxes[i]!;
            const clash = kept.some((k) => b.x < k.x + k.w + gap && k.x < b.x + b.w + gap && b.y < k.y + k.h + gap && k.y < b.y + b.h + gap);

            if (!clash) {
                kept.push(b);
                out[i] = true;
            }
        }

        return out;
    }

    /** Index of the nearest point within its radius + `slack` px (ties: the one nearer the viewer), −1 for none. */
    public static hit(points: ReadonlyArray<{x: number; y: number; r: number; depth: number}>, px: number, py: number, slack = 6): number {
        let best = -1, bestD = Infinity;

        points.forEach((p, i) => {
            const d = Math.hypot(px - p.x, py - p.y);

            if (p.depth > 0 && d <= p.r + slack && (d < bestD - 0.5 || (Math.abs(d - bestD) <= 0.5 && p.depth < points[best]!.depth))) {
                best = i;
                bestD = d;
            }
        });

        return best;
    }

    /** 0 … 1 fade of detail that appears once a disc is `min` px in radius on screen (fully at 1.6 × min). */
    public static reveal(discPx: number, min: number): number {
        if (min <= 0) {
            return 1;
        }

        return Math.max(0, Math.min(1, (discPx - min) / (min * 0.6)));
    }

    public static dot(a: Readonly<SceneVec3>, b: Readonly<SceneVec3>): number {
        return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    }

    public static cross(a: Readonly<SceneVec3>, b: Readonly<SceneVec3>): SceneVec3 {
        return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    }

    /** Solves the 3 × 3 system A x = b (row-major), null when singular. */
    private static solve3(A: readonly number[], b: readonly number[]): SceneVec3 | null {
        const [a, c, d, e, f, g, h, i, j] = A as [number, number, number, number, number, number, number, number, number];
        const det = a * (f * j - g * i) - c * (e * j - g * h) + d * (e * i - f * h);

        if (Math.abs(det) < 1e-12) {
            return null;
        }

        const inv = [
            f * j - g * i, d * i - c * j, c * g - d * f,
            g * h - e * j, a * j - d * h, d * e - a * g,
            e * i - f * h, c * h - a * i, a * f - c * e
        ];

        return [0, 1, 2].map((r) => (inv[r * 3]! * b[0]! + inv[r * 3 + 1]! * b[1]! + inv[r * 3 + 2]! * b[2]!) / det) as SceneVec3;
    }

}
