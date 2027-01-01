/** A point in layout space (hub at 0, 0; y down). */
export interface HubPoint {
    x: number;
    y: number;
}

/** A quadratic link from an item to the hub rim. */
export interface HubCurve {
    x0: number;
    y0: number;
    cx: number;
    cy: number;
    x1: number;
    y1: number;
}

/** Where one group sits: its centre, the unit vector towards the hub, and its label anchor. */
export interface HubGroupPlace {
    id: string;
    x: number;
    y: number;
    /** Unit vector from the group centre towards the hub. */
    hx: number;
    hy: number;
    /** Label anchor between the badge and the hub. */
    labelX: number;
    labelY: number;
    /** Radius around the centre that holds every member. */
    radius: number;
    count: number;
}

export interface ClusterHubLayoutOptions {
    /** Distance between neighbouring dots (default 13). */
    spacing?: number;
    /** Empty radius around a group centre for the count badge (default 1.6 × spacing). */
    hole?: number;
    /** Horizontal stretch of the ring the groups sit on (default 1.55). */
    aspect?: number;
    /** Angle of the first group in degrees, 0 = right, −90 = top (default −90). */
    start?: number;
    /** How strongly members keep to the side away from the hub, 0 = round clusters (default 0.6). */
    lean?: number;
    /** Smallest ring radius (default 200). */
    minRadius?: number;
}

export interface ClusterHubPlacement {
    groups: HubGroupPlace[];
    /** Member positions by item id. */
    items: Map<string, HubPoint>;
    radius: number;
}

/**
 * Pure part of `ClusterHub`: groups on an ellipse around a central hub, the
 * members of each group packed on a hexagonal lattice around its centre —
 * nearest first, but the side facing the hub is taken last, so a group
 * reads as a crescent that opens towards the hub (its links run through the
 * gap). Links are quadratic curves through a point between the group and the
 * hub, spread a little by the member's offset, so a group's links form one
 * loose bundle.
 */
export class ClusterHubLayout {

    private static readonly RAD = Math.PI / 180;

    /**
     * Lattice offsets for `count` members around (0, 0), taken nearest first
     * with the side towards (hx, hy) penalised by `lean`.
     */
    public static pack(count: number, hx: number, hy: number, spacing = 13, hole = spacing * 1.6, lean = 0.6): HubPoint[] {
        if (count <= 0) {
            return [];
        }

        const rowH = spacing * Math.sqrt(3) / 2;
        const needed = count * 3 + 24;
        let reach = spacing * (Math.sqrt(count) + 3);
        let cand: Array<HubPoint & {score: number}> = [];

        for (let attempt = 0; attempt < 6; attempt++) {
            cand = [];
            const rows = Math.ceil(reach / rowH);

            for (let r = -rows; r <= rows; r++) {
                const y = r * rowH;
                const shift = (Math.abs(r) % 2) * spacing / 2;
                const cols = Math.ceil(reach / spacing) + 1;

                for (let c = -cols; c <= cols; c++) {
                    const x = (c * spacing) + shift;
                    const d = Math.hypot(x, y);

                    if (d < hole || d > reach) {
                        continue;
                    }
                    const towards = d > 0 ? ((x * hx) + (y * hy)) / d : 0;
                    cand.push({x, y, score: d * (1 + (lean * Math.max(0, towards + 0.15) * 2.6) + (lean * 0.3 * towards))});
                }
            }
            if (cand.length >= needed) {
                break;
            }
            reach *= 1.4;
        }

        cand.sort((a, b) => a.score - b.score || a.y - b.y || a.x - b.x);

        return cand.slice(0, count).map((p) => ({x: p.x, y: p.y}));
    }

    /**
     * Place groups (in the given order, clockwise from `start`) and their
     * members. `members` maps a group id to its item ids in drawing order.
     */
    public static place(groupIds: readonly string[], members: ReadonlyMap<string, readonly string[]>,
        options: ClusterHubLayoutOptions = {}): ClusterHubPlacement {
        const spacing = options.spacing ?? 13;
        const hole = options.hole ?? spacing * 1.6;
        const aspect = options.aspect ?? 1.55;
        const start = options.start ?? -90;
        const lean = options.lean ?? 0.6;
        const n = groupIds.length;
        const sizes = groupIds.map((id) => members.get(id)?.length ?? 0);
        const reachOf = (count: number): number => spacing * (Math.sqrt(count * 1.1) + 1.2) + hole * 0.5;
        const biggest = sizes.reduce((m, s) => Math.max(m, reachOf(s)), 0);
        // The ring must leave room for neighbouring groups side by side (chord ≈ 2 reaches) and for the hub.
        const chordNeed = n > 1 ? (biggest * 1.7) / (2 * Math.sin(Math.PI / n)) : 0;
        const radius = Math.max(options.minRadius ?? 200, chordNeed / ((1 + aspect) / 2), biggest * 1.55);
        const groups: HubGroupPlace[] = [];
        const items = new Map<string, HubPoint>();

        groupIds.forEach((id, i) => {
            const a = (start + ((360 * i) / Math.max(1, n))) * ClusterHubLayout.RAD;
            const x = n === 1 ? 0 : Math.cos(a) * radius * aspect;
            const y = n === 1 ? 0 : Math.sin(a) * radius;
            const d = Math.hypot(x, y);
            const hx = d > 0 ? -x / d : 0;
            const hy = d > 0 ? -y / d : -1;
            const ids = members.get(id) ?? [];
            const offsets = ClusterHubLayout.pack(ids.length, hx, hy, spacing, hole, lean);
            let far = hole;

            ids.forEach((itemId, k) => {
                const o = offsets[k]!;
                far = Math.max(far, Math.hypot(o.x, o.y));
                items.set(itemId, {x: x + o.x, y: y + o.y});
            });
            groups.push({
                id, x, y, hx, hy, count: ids.length, radius: far + spacing * 0.5,
                labelX: x + (hx * (hole + spacing * 1.2)),
                labelY: y + (hy * (hole + spacing * 1.2))
            });
        });

        return {groups, items, radius};
    }

    /**
     * Link from an item to the rim of a hub of radius `hubRadius` at (0, 0),
     * bent through a point `bundle` of the way from the hub to the group
     * centre, pushed sideways by the item's offset from that centre.
     */
    public static curve(item: Readonly<HubPoint>, group: Readonly<HubPoint>, hubRadius: number, bundle = 0.5): HubCurve {
        const gd = Math.hypot(group.x, group.y) || 1;
        const ux = group.x / gd;
        const uy = group.y / gd;
        // Sideways offset of the item relative to the hub→group axis.
        const side = ((item.x - group.x) * -uy) + ((item.y - group.y) * ux);
        const cx = (group.x * bundle) + (-uy * side * 0.35);
        const cy = (group.y * bundle) + (ux * side * 0.35);
        const cd = Math.hypot(cx, cy) || 1;

        return {x0: item.x, y0: item.y, cx, cy, x1: (cx / cd) * hubRadius, y1: (cy / cd) * hubRadius};
    }

    /** Point on a curve at t ∈ [0, 1]. */
    public static along(c: Readonly<HubCurve>, t: number): HubPoint {
        const u = 1 - t;

        return {
            x: (u * u * c.x0) + (2 * u * t * c.cx) + (t * t * c.x1),
            y: (u * u * c.y0) + (2 * u * t * c.cy) + (t * t * c.y1)
        };
    }

    /** Shortest distance from p to a curve (sampled; fine for hit tests). */
    public static distance(c: Readonly<HubCurve>, p: Readonly<HubPoint>, steps = 24): number {
        let best = Infinity;
        let prev = ClusterHubLayout.along(c, 0);

        for (let i = 1; i <= steps; i++) {
            const q = ClusterHubLayout.along(c, i / steps);
            best = Math.min(best, ClusterHubLayout.segment(p, prev, q));
            prev = q;
        }

        return best;
    }

    /** Bounding box of hub, groups and members (with `pad`). */
    public static bounds(placement: Readonly<ClusterHubPlacement>, hubRadius: number, pad = 0):
        {minX: number; minY: number; maxX: number; maxY: number} {
        let minX = -hubRadius;
        let minY = -hubRadius;
        let maxX = hubRadius;
        let maxY = hubRadius;

        for (const g of placement.groups) {
            minX = Math.min(minX, g.x - g.radius);
            maxX = Math.max(maxX, g.x + g.radius);
            minY = Math.min(minY, g.y - g.radius);
            maxY = Math.max(maxY, g.y + g.radius);
        }

        return {minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad};
    }

    /** Ease-in-out cubic. */
    public static ease(t: number): number {
        const c = Math.max(0, Math.min(1, t));

        return c < 0.5 ? 4 * c * c * c : 1 - (Math.pow((-2 * c) + 2, 3) / 2);
    }

    private static segment(p: Readonly<HubPoint>, a: Readonly<HubPoint>, b: Readonly<HubPoint>): number {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = (dx * dx) + (dy * dy);
        const t = len > 0 ? Math.max(0, Math.min(1, (((p.x - a.x) * dx) + ((p.y - a.y) * dy)) / len)) : 0;

        return Math.hypot(p.x - (a.x + (t * dx)), p.y - (a.y + (t * dy)));
    }

}
