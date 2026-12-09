/** A point as [x, y]. */
export type VoronoiPoint = [number, number];

/**
 * Voronoi cells clipped to an outline (pure): each site's cell starts as the
 * outline and is cut by the half-plane towards every nearer neighbour
 * (Sutherland–Hodgman), nearest first, stopping once the next neighbour is
 * farther than twice the cell's reach. O(n² log n) — fine for a few hundred
 * sites (districts, regions, territories). The outline may be concave; a
 * cut can then leave a cell in one polygon that crosses a bay, which is fine
 * for maps drawn on top of the outline.
 */
export class Voronoi {

    /** One polygon per site (may be empty when a site lies outside a convex outline). */
    public static cells(sites: readonly Readonly<VoronoiPoint>[], outline: readonly Readonly<VoronoiPoint>[]): VoronoiPoint[][] {
        return sites.map((s, i) => {
            let cell: VoronoiPoint[] = outline.map((p) => [p[0], p[1]]);
            const others = sites.map((o, j): [number, number] => [j, Math.hypot(o[0] - s[0], o[1] - s[1])])
                .filter(([j]) => j !== i).sort((a, b) => a[1] - b[1]);

            for (const [j, d] of others) {
                let reach = 0;

                for (const p of cell) {
                    reach = Math.max(reach, Math.hypot(p[0] - s[0], p[1] - s[1]));
                }
                if (d > 2 * reach) {
                    break;
                }
                cell = Voronoi.clip(cell, s, sites[j] as VoronoiPoint);
                if (cell.length < 3) {
                    break;
                }
            }

            return cell;
        });
    }

    /** The part of `poly` closer to `a` than to `b`. */
    public static clip(poly: readonly Readonly<VoronoiPoint>[], a: Readonly<VoronoiPoint>, b: Readonly<VoronoiPoint>): VoronoiPoint[] {
        const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, nx = b[0] - a[0], ny = b[1] - a[1];
        const side = (p: Readonly<VoronoiPoint>): number => (p[0] - mx) * nx + (p[1] - my) * ny;   // < 0: closer to a
        const out: VoronoiPoint[] = [];

        for (let i = 0; i < poly.length; i++) {
            const p = poly[i] as VoronoiPoint, q = poly[(i + 1) % poly.length] as VoronoiPoint;
            const sp = side(p), sq = side(q);

            if (sp <= 0) {
                out.push([p[0], p[1]]);
            }
            if ((sp < 0) !== (sq < 0) && sp !== sq) {
                const t = sp / (sp - sq);

                out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
            }
        }

        return out;
    }

    /** Even-odd point-in-polygon test. */
    public static inside(p: Readonly<VoronoiPoint>, poly: readonly Readonly<VoronoiPoint>[]): boolean {
        let c = false;

        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const [xi, yi] = poly[i] as VoronoiPoint, [xj, yj] = poly[j] as VoronoiPoint;

            if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) {
                c = !c;
            }
        }

        return c;
    }

    /** Signed-area centroid (falls back to the vertex mean for a degenerate polygon). */
    public static centroid(poly: readonly Readonly<VoronoiPoint>[]): VoronoiPoint {
        let a = 0, cx = 0, cy = 0;

        for (let i = 0; i < poly.length; i++) {
            const p = poly[i] as VoronoiPoint, q = poly[(i + 1) % poly.length] as VoronoiPoint, f = p[0] * q[1] - q[0] * p[1];

            a += f;
            cx += (p[0] + q[0]) * f;
            cy += (p[1] + q[1]) * f;
        }
        if (Math.abs(a) < 1e-12) {
            const n = Math.max(1, poly.length);

            return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n];
        }

        return [cx / (3 * a), cy / (3 * a)];
    }

}
