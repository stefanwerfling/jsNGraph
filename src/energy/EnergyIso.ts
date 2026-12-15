/** A point in the scene in metres (x, y on the ground, z up); see `EnergyIso.project`. */
export type IsoVec = [number, number, number];
export type IsoPt = [number, number];

/** A visible face of a box, in scene coordinates, with its shade. */
export interface IsoFace {
    side: 'top' | 'left' | 'right';
    points: IsoVec[];
}

/**
 * Isometric scene helpers for the energy widgets (pure): projection with a
 * blend towards a top-down plan view, box faces seen from the front, panels on
 * a sloped roof plane, polylines with their length and points along them.
 */
export class EnergyIso {

    /**
     * Scene → screen. x grows to the lower right, y to the lower left, z up.
     * `plan` 0 = isometric, 1 = straight from above (x right, y down, no height).
     */
    public static project(p: IsoVec, scale = 20, plan = 0): IsoPt {
        const [x, y, z] = p;
        const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
        const ix = (x - y) * c * scale, iy = ((x + y) * s - z) * scale;
        const px = x * scale, py = y * scale;

        return [ix + (px - ix) * plan, iy + (py - iy) * plan];
    }

    /** Depth for painter's order (bigger = nearer the viewer). */
    public static depth(p: IsoVec): number {
        return p[0] + p[1] + p[2] * 0.01;
    }

    /** The three faces of a box you see from the front: top, left (+y side), right (+x side). */
    public static box(x: number, y: number, z: number, w: number, d: number, h: number): IsoFace[] {
        const x1 = x + w, y1 = y + d, z1 = z + h;

        return [
            {side: 'left', points: [[x, y1, z], [x1, y1, z], [x1, y1, z1], [x, y1, z1]]},
            {side: 'right', points: [[x1, y, z], [x1, y1, z], [x1, y1, z1], [x1, y, z1]]},
            {side: 'top', points: [[x, y, z1], [x1, y, z1], [x1, y1, z1], [x, y1, z1]]}
        ];
    }

    /**
     * A point on a plane given by an origin and two edge vectors (u along, v across), at fractions (a, b).
     */
    public static onPlane(o: IsoVec, u: IsoVec, v: IsoVec, a: number, b: number): IsoVec {
        return [o[0] + u[0] * a + v[0] * b, o[1] + u[1] * a + v[1] * b, o[2] + u[2] * a + v[2] * b];
    }

    /**
     * Panel quads on a plane: `cols` × `rows`, a `gap` share between them and a `margin` share around.
     * Returned row by row, each as four corners (counter-clockwise from the origin corner).
     */
    public static panels(o: IsoVec, u: IsoVec, v: IsoVec, cols: number, rows: number, gap = 0.06, margin = 0.06): IsoVec[][] {
        const out: IsoVec[][] = [];
        const cw = (1 - 2 * margin - gap * (cols - 1)) / cols;
        const rh = (1 - 2 * margin - gap * (rows - 1)) / rows;

        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const a0 = margin + c * (cw + gap), b0 = margin + r * (rh + gap);

                out.push([
                    EnergyIso.onPlane(o, u, v, a0, b0), EnergyIso.onPlane(o, u, v, a0 + cw, b0),
                    EnergyIso.onPlane(o, u, v, a0 + cw, b0 + rh), EnergyIso.onPlane(o, u, v, a0, b0 + rh)
                ]);
            }
        }

        return out;
    }

    /** Centre of a polygon (vertex mean). */
    public static centre<T extends number[]>(points: readonly T[]): T {
        const n = Math.max(1, points.length);
        const dim = points[0]?.length ?? 0;
        const out = new Array(dim).fill(0) as T;

        for (const p of points) {
            for (let i = 0; i < dim; i++) {
                out[i] = (out[i] as number) + (p[i] as number) / n;
            }
        }

        return out;
    }

    /** SVG path of a closed polygon. */
    public static polygon(points: readonly IsoPt[]): string {
        return points.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('') + 'Z';
    }

    /** SVG path of an open polyline. */
    public static polyline(points: readonly IsoPt[]): string {
        return points.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');
    }

    public static polylineLength(points: readonly IsoPt[]): number {
        let l = 0;

        for (let i = 1; i < points.length; i++) {
            l += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
        }

        return l;
    }

    /** The point at a fraction 0…1 of a polyline's length. */
    public static along(points: readonly IsoPt[], f: number): IsoPt {
        if (points.length === 0) {
            return [0, 0];
        }
        if (points.length === 1) {
            return [points[0]![0], points[0]![1]];
        }

        const total = EnergyIso.polylineLength(points);
        let left = Math.max(0, Math.min(1, f)) * total;

        for (let i = 1; i < points.length; i++) {
            const a = points[i - 1]!, b = points[i]!;
            const l = Math.hypot(b[0] - a[0], b[1] - a[1]);

            if (left <= l || i === points.length - 1) {
                const k = l > 0 ? Math.min(1, left / l) : 0;

                return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
            }
            left -= l;
        }

        return [points[points.length - 1]![0], points[points.length - 1]![1]];
    }

    /** Hex colour lightened (k > 0) or darkened (k < 0), k in −1…1. */
    public static shade(hex: string, k: number): string {
        const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());

        if (m === null) {
            return hex;
        }

        const n = parseInt(m[1]!, 16);
        const ch = (v: number): number => Math.round(k >= 0 ? v + (255 - v) * k : v * (1 + k));
        const r = ch((n >> 16) & 255), g = ch((n >> 8) & 255), b = ch(n & 255);

        return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
    }

    /** Blend two hex colours. */
    public static mix(a: string, b: string, k: number): string {
        const pa = /^#?([0-9a-f]{6})$/i.exec(a.trim()), pb = /^#?([0-9a-f]{6})$/i.exec(b.trim());

        if (pa === null || pb === null) {
            return k < 0.5 ? a : b;
        }

        const na = parseInt(pa[1]!, 16), nb = parseInt(pb[1]!, 16);
        const c = (s: number): number => Math.round(((na >> s) & 255) + ((((nb >> s) & 255) - ((na >> s) & 255)) * Math.max(0, Math.min(1, k))));

        return `#${((1 << 24) | (c(16) << 16) | (c(8) << 8) | c(0)).toString(16).slice(1)}`;
    }

    /** Sun position over the scene for an hour: an arc from the left (sunrise) over the top to the right (sunset); null at night. */
    public static sun(hour: number, sunrise = 6.5, sunset = 19.5): {x: number; y: number; height: number} | null {
        if (hour <= sunrise || hour >= sunset) {
            return null;
        }

        const f = (hour - sunrise) / (sunset - sunrise);
        const a = Math.PI * (1 - f);

        return {x: 0.5 + 0.42 * Math.cos(a), y: 1 - Math.sin(a), height: Math.sin(a)};
    }
}
