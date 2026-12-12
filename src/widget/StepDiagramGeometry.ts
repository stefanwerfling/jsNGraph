/** Side of a box an edge leaves or enters. */
export type StepSide = 'top' | 'right' | 'bottom' | 'left';

export interface StepPoint {
    x: number;
    y: number;
}

export interface StepRect {
    x: number;
    y: number;
    w: number;
    h: number;
}

/** Where an edge leaves and enters: sides and the spot along them (0…1, default 0.5). */
export interface StepEnds {
    fromSide?: StepSide;
    toSide?: StepSide;
    fromAt?: number;
    toAt?: number;
    /** Extra corner points (board coords) the route passes through, in order. */
    via?: StepPoint[];
}

/**
 * Geometry of a step diagram: anchors on box sides, orthogonal routes between
 * two boxes (straight, L, or Z through the middle), group frames and the
 * label spot of a route. Pure.
 */
export class StepDiagramGeometry {

    /** A point on a side of a box, `at` 0…1 along it (left → right, top → bottom). */
    public static anchor(r: StepRect, side: StepSide, at = 0.5): StepPoint {
        const t = Math.max(0, Math.min(1, at));
        switch (side) {
            case 'top': return {x: r.x + r.w * t, y: r.y};
            case 'bottom': return {x: r.x + r.w * t, y: r.y + r.h};
            case 'left': return {x: r.x, y: r.y + r.h * t};
            default: return {x: r.x + r.w, y: r.y + r.h * t};
        }
    }

    /** Sides facing each other: the axis with the clearer gap between the boxes wins. */
    public static sides(a: StepRect, b: StepRect): [StepSide, StepSide] {
        const gapX = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
        const gapY = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
        if (gapX >= gapY) {
            return b.x + b.w / 2 >= a.x + a.w / 2 ? ['right', 'left'] : ['left', 'right'];
        }

        return b.y + b.h / 2 >= a.y + a.h / 2 ? ['bottom', 'top'] : ['top', 'bottom'];
    }

    /** Orthogonal route from box a to box b; collinear and repeated points removed. */
    public static route(a: StepRect, b: StepRect, ends: StepEnds = {}): StepPoint[] {
        const auto = StepDiagramGeometry.sides(a, b);
        const fs = ends.fromSide ?? auto[0];
        const ts = ends.toSide ?? auto[1];
        const p = StepDiagramGeometry.anchor(a, fs, ends.fromAt);
        const q = StepDiagramGeometry.anchor(b, ts, ends.toAt);
        const horiz = (s: StepSide): boolean => s === 'left' || s === 'right';
        const pts: StepPoint[] = [p];
        if (ends.via !== undefined && ends.via.length > 0) {
            // leave along the start side, run through the corners, enter along the end side
            let last = p;
            for (const v of ends.via) {
                pts.push(horiz(fs) && last === p ? {x: v.x, y: last.y} : {x: last.x, y: v.y});
                pts.push(v);
                last = v;
            }
            pts.push(horiz(ts) ? {x: last.x, y: q.y} : {x: q.x, y: last.y});
        } else if (horiz(fs) && horiz(ts)) {
            if (p.y !== q.y) {
                const mx = (p.x + q.x) / 2;
                pts.push({x: mx, y: p.y}, {x: mx, y: q.y});
            }
        } else if (!horiz(fs) && !horiz(ts)) {
            if (p.x !== q.x) {
                const my = (p.y + q.y) / 2;
                pts.push({x: p.x, y: my}, {x: q.x, y: my});
            }
        } else if (horiz(fs)) {
            pts.push({x: q.x, y: p.y});
        } else {
            pts.push({x: p.x, y: q.y});
        }
        pts.push(q);

        return StepDiagramGeometry.simplify(pts);
    }

    /** Drop repeated points and middle points of straight runs. */
    public static simplify(points: ReadonlyArray<StepPoint>): StepPoint[] {
        const out: StepPoint[] = [];
        for (const p of points) {
            const last = out[out.length - 1];
            if (last !== undefined && Math.abs(last.x - p.x) < 1e-6 && Math.abs(last.y - p.y) < 1e-6) {
                continue;
            }
            const before = out[out.length - 2];
            if (last !== undefined && before !== undefined
                && ((Math.abs(before.x - last.x) < 1e-6 && Math.abs(last.x - p.x) < 1e-6)
                    || (Math.abs(before.y - last.y) < 1e-6 && Math.abs(last.y - p.y) < 1e-6))) {
                out[out.length - 1] = {x: p.x, y: p.y};
                continue;
            }
            out.push({x: p.x, y: p.y});
        }

        return out;
    }

    /** Bounding box of rects grown by `pad` (`top` adds room for a header). */
    public static frame(rects: ReadonlyArray<StepRect>, pad = 12, top = 0): StepRect | null {
        if (rects.length === 0) {
            return null;
        }
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const r of rects) {
            x0 = Math.min(x0, r.x);
            y0 = Math.min(y0, r.y);
            x1 = Math.max(x1, r.x + r.w);
            y1 = Math.max(y1, r.y + r.h);
        }

        return {x: x0 - pad, y: y0 - pad - top, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2 + top};
    }

    /** Point at fraction `t` of a polyline's length, with the direction of its segment. */
    public static along(points: ReadonlyArray<StepPoint>, t: number): {x: number; y: number; vertical: boolean} {
        let total = 0;
        for (let i = 1; i < points.length; i++) {
            total += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
        }
        let left = Math.max(0, Math.min(1, t)) * total;
        for (let i = 1; i < points.length; i++) {
            const a = points[i - 1]!, b = points[i]!;
            const len = Math.hypot(b.x - a.x, b.y - a.y);
            if (left <= len || i === points.length - 1) {
                const k = len > 0 ? Math.min(1, left / len) : 0;

                return {x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, vertical: Math.abs(b.x - a.x) < Math.abs(b.y - a.y)};
            }
            left -= len;
        }
        const p = points[0] ?? {x: 0, y: 0};

        return {x: p.x, y: p.y, vertical: false};
    }

    /** Replace `{key}` in a text by the variable's value (unknown keys stay). */
    public static fill(text: string, vars: Readonly<Record<string, string>>): string {
        return text.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
    }

}
