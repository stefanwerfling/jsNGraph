import { RackData, RackDeviceData, RackPortKind } from './RackTypes';

/** An axis-aligned box in rack space (mm): x across (0 = centre), y into the rack (0 = front), z up. */
export interface RackBox {
    x0: number;
    x1: number;
    y0: number;
    y1: number;
    z0: number;
    z1: number;
}

/** A jack on a front face: centre (x, z) on the plane y, size w × h. */
export interface RackPort {
    n: number;
    x: number;
    y: number;
    z: number;
    w: number;
    h: number;
    kind: RackPortKind;
}

/** Cabinet measures derived from `RackData`. */
export interface RackDims {
    W: number;
    D: number;
    base: number;
    /** Bottom of unit 1. */
    z0: number;
    /** Top of the unit space. */
    top: number;
    /** Outer height. */
    H: number;
}

export type RackVec = [number, number, number];

export type RackFaceSide = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';

/**
 * Pure geometry of `RackView`: cabinet measures, device boxes, port layout,
 * cable routes (centripetal Catmull-Rom), box faces towards an eye, the
 * painter's order of disjoint boxes and near-plane polygon clipping. No DOM.
 */
export class RackGeometry {

    /** One rack unit in mm. */
    public static readonly RU = 44.45;

    /** Half the 19" front width (ears included). */
    public static readonly HALF_19 = 241.3;

    /** Where front faces of rack-mounted devices sit (behind the frame, in front of the rails). */
    public static readonly FRONT_Y = 38;

    /** Where devices on a shelf stand (behind the rails). */
    public static readonly SHELF_Y = 50;

    /** Plug length in front of a jack: clear body + boot. */
    public static readonly PLUG = 30;
    public static readonly PLUG_BODY = 14;

    /** Cable parts with y above this lie behind the front frame. */
    public static readonly FRAME_Y = -4;

    public static dims(r: RackData): RackDims {
        const base = r.base ?? 90;
        const z0 = base + 34;
        const top = z0 + r.units * RackGeometry.RU + 10;

        return {W: r.width ?? 600, D: r.depth ?? 800, base, z0, top, H: top + 64};
    }

    /**
     * Box of a device. `shelf` is the shelf device a shelf-standing device is on;
     * `slide` moves the device towards the viewer (negative y) for a slide-in animation.
     */
    public static deviceBox(r: RackData, d: RackDeviceData, shelf?: RackDeviceData, slide = 0): RackBox {
        const m = RackGeometry.dims(r), RU = RackGeometry.RU;

        if (d.on !== undefined && shelf !== undefined) {
            const z = m.z0 + ((shelf.u ?? 1) - 1) * RU + 6;
            const [x0, x1] = d.x ?? [-100, 100];
            const y0 = RackGeometry.SHELF_Y + slide;

            return {x0, x1, y0, y1: y0 + (d.depth ?? 120), z0: z, z1: z + (d.heightMm ?? 30)};
        }

        if (d.look === 'shelf') {
            const z = m.z0 + ((d.u ?? 1) - 1) * RU;

            return {x0: -RackGeometry.HALF_19, x1: RackGeometry.HALF_19, y0: RackGeometry.FRONT_Y,
                y1: RackGeometry.FRONT_Y + (d.depth ?? 400), z0: z, z1: z + 6};
        }

        const z0 = m.z0 + ((d.u ?? 1) - 1) * RU + 0.6, y0 = RackGeometry.FRONT_Y + slide;

        return {x0: -RackGeometry.HALF_19, x1: RackGeometry.HALF_19, y0, y1: y0 + (d.depth ?? 300),
            z0, z1: z0 + (d.height ?? 1) * RU - 1.2};
    }

    /** The front lip of a shelf (it stands in front of what sits on the shelf). */
    public static shelfLip(plate: RackBox): RackBox {
        return {x0: plate.x0, x1: plate.x1, y0: plate.y0 - 4, y1: plate.y0, z0: plate.z0, z1: plate.z0 + 18};
    }

    /** Port jacks on the front face of `box`, numbered 1 … in group order. */
    public static ports(d: RackDeviceData, box: RackBox): RackPort[] {
        const W = box.x1 - box.x0, Hh = box.z1 - box.z0, zc = (box.z0 + box.z1) / 2;
        const out: RackPort[] = [];
        let n = 1;

        for (const s of d.ports ?? []) {
            const rows = s.rows ?? 1, kind = s.kind ?? 'rj45';
            const cols = Math.ceil(s.count / rows), gc = Math.max(1, Math.round((s.group ?? s.count) / rows));
            const ng = Math.ceil(cols / gc), pitch = (s.to - s.from) * W / (cols + (ng - 1) * 0.6);
            const pw = Math.min(kind === 'sfp' ? 13.5 : 12.5, pitch * 0.84);
            const ph = kind === 'sfp' ? Math.min(9, Hh * 0.3) : Math.min(10.5, Hh * 0.3);
            const gap = Math.min(ph + 3, Hh * 0.4);
            const drop = d.look === 'patch' && rows === 1 ? 3 : 0;

            for (let i = 0; i < s.count; i++) {
                const col = rows > 1 ? Math.floor(i / rows) : i, row = rows > 1 ? i % rows : 0;
                const x = box.x0 + s.from * W + (col + Math.floor(col / gc) * 0.6 + 0.5) * pitch;
                const z = rows > 1 ? zc + (row === 0 ? gap / 2 : -gap / 2) - 1 : zc - 1 - drop;
                out.push({n: n++, x, y: box.y0, z, w: pw, h: ph, kind});
            }
        }

        return out;
    }

    /** Lowest unit where a `height`-unit device fits, ignoring `skip`; 0 when the rack is full. */
    public static freeUnit(r: RackData, devices: ReadonlyArray<RackDeviceData>, height: number, skip?: string): number {
        const used = new Set<number>();

        for (const d of devices) {
            if (d.rack !== r.id || d.on !== undefined || d.id === skip) {
                continue;
            }
            for (let u = d.u ?? 1; u < (d.u ?? 1) + (d.height ?? 1); u++) {
                used.add(u);
            }
        }
        for (let u = 1; u + height - 1 <= r.units; u++) {
            let ok = true;

            for (let k = u; k < u + height; k++) {
                if (used.has(k)) {
                    ok = false;
                }
            }
            if (ok) {
                return u;
            }
        }

        return 0;
    }

    /** Stable 0 … 1 hash of a string (cable jitter). */
    public static hash(s: string): number {
        let h = 2166136261;

        for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }

        return ((h >>> 0) % 100003) / 100003;
    }

    /**
     * Control points of a cable between two plug ends (port positions already
     * moved out by the plug length). Neighbouring units sag in a short U in
     * front of both devices; farther ones run down a side channel between the
     * 19" faces and the frame. Starts at `a`.
     */
    public static routeBetween(a: RackVec, b: RackVec, h: number, h2: number): RackVec[] {
        const RU = RackGeometry.RU;
        const lerp = RackGeometry.lerp;
        const dz = Math.abs(a[2] - b[2]), dx = Math.abs(a[0] - b[0]), fy = -40 - h * 26;
        const out = (p: RackVec): RackVec => [p[0], p[1] - 26, p[2]];

        if (dz < 2.3 * RU) {
            const low = Math.min(a[2], b[2]) - 22 - dx * 0.05 - h * 14;

            return [a, out(a), [lerp(a[0], b[0], 0.2), fy + 6, lerp(a[2], low, 0.75)], [lerp(a[0], b[0], 0.5), fy, low],
                [lerp(a[0], b[0], 0.8), fy + 6, lerp(b[2], low, 0.75)], out(b), b];
        }

        const side = ((a[0] + b[0]) / 2 + (h2 - 0.5) * 140) < 0 ? -1 : 1, sx = side * (247 + h * 15);
        const [hi, lo] = a[2] > b[2] ? [a, b] : [b, a];
        const pts: RackVec[] = [hi, out(hi), [lerp(hi[0], sx, 0.6), fy, hi[2] - 16], [sx, fy, hi[2] - 40], [sx, fy, lo[2] + 10],
            [lerp(lo[0], sx, 0.6), fy, lo[2] - 18 - h2 * 10], out(lo), lo];

        return hi === a ? pts : pts.reverse();
    }

    /** Control points of a cable from a plug end up the side channel into the roof (its other end is not in this rack). */
    public static routeOut(a: RackVec, top: number, h: number, h2: number): RackVec[] {
        const lerp = RackGeometry.lerp;
        const side = a[0] < (h2 - 0.5) * 220 ? -1 : 1, sx = side * (247 + h * 15), fy = -38 - h * 26;
        const pts: RackVec[] = [a, [a[0], a[1] - 24, a[2]], [lerp(a[0], sx, 0.6), fy, a[2] - 10 - h * 8]];

        if (top - a[2] > 90) {
            pts.push([sx, fy, a[2] + 20], [sx, fy, top - 30]);
        }
        // under the top beam, back into the roof space above the highest unit
        pts.push([sx * 0.98, -18, top - 3], [sx * 0.96, 30, top], [sx * 0.93, 130, top + 32]);

        return pts;
    }

    /** Centripetal Catmull-Rom through the control points, sampled about every `step` mm (no loops on uneven spacing). */
    public static spline(ctrl: ReadonlyArray<RackVec>, step = 14): RackVec[] {
        const first = ctrl[0];

        if (first === undefined) {
            return [];
        }

        const pts: RackVec[] = [first];
        const ext = (a: RackVec, b: RackVec): RackVec => [2 * a[0] - b[0], 2 * a[1] - b[1], 2 * a[2] - b[2]];
        const knot = (a: RackVec, b: RackVec): number => Math.max(1e-3, Math.sqrt(RackGeometry.dist(a, b)));
        const mix = (a: RackVec, b: RackVec, ta: number, tb: number, t: number): RackVec => {
            const u = (t - ta) / (tb - ta);
            return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
        };

        for (let i = 0; i < ctrl.length - 1; i++) {
            const p1 = ctrl[i]!, p2 = ctrl[i + 1]!;
            const p0 = ctrl[i - 1] ?? ext(p1, p2), p3 = ctrl[i + 2] ?? ext(p2, p1);
            const t1 = knot(p0, p1), t2 = t1 + knot(p1, p2), t3 = t2 + knot(p2, p3);
            const n = Math.max(2, Math.ceil(RackGeometry.dist(p1, p2) / step));

            for (let s = 1; s <= n; s++) {
                const t = t1 + (t2 - t1) * s / n;
                const a1 = mix(p0, p1, 0, t1, t), a2 = mix(p1, p2, t1, t2, t), a3 = mix(p2, p3, t2, t3, t);
                pts.push(mix(mix(a1, a2, 0, t2, t), mix(a2, a3, t1, t3, t), t1, t2, t));
            }
        }

        return pts;
    }

    /** Cumulative lengths along a polyline (first entry 0). */
    public static cumulative(pts: ReadonlyArray<RackVec>): number[] {
        const cum = [0];

        for (let i = 1; i < pts.length; i++) {
            cum.push(cum[i - 1]! + RackGeometry.dist(pts[i - 1]!, pts[i]!));
        }

        return cum;
    }

    /** Point at distance `d` along a polyline with its cumulative lengths. */
    public static at(pts: ReadonlyArray<RackVec>, cum: ReadonlyArray<number>, d: number): RackVec {
        let lo = 0, hi = cum.length - 1;

        if (hi <= 0) {
            return pts[0] ?? [0, 0, 0];
        }
        while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;

            if (cum[mid]! < d) {
                lo = mid;
            } else {
                hi = mid;
            }
        }

        const seg = cum[hi]! - cum[lo]!, t = seg > 0 ? Math.max(0, Math.min(1, (d - cum[lo]!) / seg)) : 0;
        const a = pts[lo]!, b = pts[hi]!;

        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    }

    /** Faces of `b` turned towards `eye`, as corner lists. */
    public static faces(b: RackBox, eye: Readonly<RackVec>): {side: RackFaceSide; pts: RackVec[]}[] {
        const {x0, x1, y0, y1, z0, z1} = b;
        const f: {side: RackFaceSide; pts: RackVec[]}[] = [];

        if (eye[1] < y0) {
            f.push({side: 'front', pts: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]});
        }
        if (eye[1] > y1) {
            f.push({side: 'back', pts: [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]]});
        }
        if (eye[0] < x0) {
            f.push({side: 'left', pts: [[x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]]});
        }
        if (eye[0] > x1) {
            f.push({side: 'right', pts: [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]]});
        }
        if (eye[2] > z1) {
            f.push({side: 'top', pts: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]});
        }
        if (eye[2] < z0) {
            f.push({side: 'bottom', pts: [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]]});
        }

        return f;
    }

    /**
     * Painting order of two disjoint boxes: they are split by an axis plane and the
     * box on the eye's side is drawn later. true = a first, false = b first, null = they overlap.
     * `eps` = how far boxes may interpenetrate and still count as split (scene units; default 0.5 = mm).
     */
    public static before(a: RackBox, b: RackBox, eye: Readonly<RackVec>, eps = 0.5): boolean | null {

        if (a.z1 <= b.z0 + eps) {
            return eye[2] > a.z1;
        }
        if (b.z1 <= a.z0 + eps) {
            return eye[2] <= b.z1;
        }
        if (a.x1 <= b.x0 + eps) {
            return eye[0] > a.x1;
        }
        if (b.x1 <= a.x0 + eps) {
            return eye[0] <= b.x1;
        }
        if (a.y1 <= b.y0 + eps) {
            return eye[1] > a.y1;
        }
        if (b.y1 <= a.y0 + eps) {
            return eye[1] <= b.y1;
        }

        return null;
    }

    /**
     * Back-to-front order of boxes (topological over `before`, ties and overlaps by
     * centre distance, a cycle broken at the farthest box). Returns indices.
     */
    public static paintOrder(boxes: ReadonlyArray<RackBox>, eye: Readonly<RackVec>, eps = 0.5): number[] {
        const n = boxes.length, indeg = new Array<number>(n).fill(0), queued = new Array<boolean>(n).fill(false);
        const next: number[][] = boxes.map(() => []);

        for (let i = 0; i < n; i++) {
            for (let j = i + 1; j < n; j++) {
                const r = RackGeometry.before(boxes[i]!, boxes[j]!, eye, eps);

                if (r === true) {
                    next[i]!.push(j);
                    indeg[j]!++;
                } else if (r === false) {
                    next[j]!.push(i);
                    indeg[i]!++;
                }
            }
        }

        const far = boxes.map((b) => RackGeometry.dist([(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2], eye));
        const ready: number[] = [], out: number[] = [];

        for (let i = 0; i < n; i++) {
            if (indeg[i] === 0) {
                ready.push(i);
                queued[i] = true;
            }
        }
        while (out.length < n) {
            if (ready.length === 0) {
                let pick = -1;

                for (let i = 0; i < n; i++) {
                    if (!queued[i] && (pick < 0 || far[i]! > far[pick]!)) {
                        pick = i;
                    }
                }
                ready.push(pick);
                queued[pick] = true;
            }
            ready.sort((a, b) => far[b]! - far[a]!);

            const i = ready.shift()!;

            out.push(i);
            for (const j of next[i]!) {
                indeg[j]!--;
                if (indeg[j]! <= 0 && !queued[j]) {
                    ready.push(j);
                    queued[j] = true;
                }
            }
        }

        return out;
    }

    /**
     * Clips a polygon to `depth(p) ≥ near` (Sutherland–Hodgman; depth is linear in
     * world space, so edges are cut at their linear crossing). Fewer than 3 points → [].
     */
    public static clip(pts: ReadonlyArray<RackVec>, depth: (p: RackVec) => number, near: number): RackVec[] {
        const d = pts.map(depth);

        if (d.every((v) => v >= near)) {
            return pts.slice();
        }

        const out: RackVec[] = [];

        for (let i = 0; i < pts.length; i++) {
            const j = (i + 1) % pts.length, a = pts[i]!, b = pts[j]!, da = d[i]!, db = d[j]!;

            if (da >= near) {
                out.push(a);
            }
            if ((da >= near) !== (db >= near)) {
                const t = (near - da) / (db - da);
                out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
            }
        }

        return out.length >= 3 ? out : [];
    }

    public static dist(a: Readonly<RackVec>, b: Readonly<RackVec>): number {
        return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    }

    private static lerp(a: number, b: number, t: number): number {
        return a + (b - a) * t;
    }

}
