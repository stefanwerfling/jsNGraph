import { ArchPoint, ArchRect } from './ArchTypes';

export interface ArchBoxIn {
    id: string;
    w: number;
    h: number;
    group?: string | undefined;
    /** Fixed layer when outside a group. */
    row?: number | undefined;
}

export interface ArchLayoutInput {
    nodes: ArchBoxIn[];
    groups: Array<{id: string; row?: number | undefined}>;
    edges: Array<{from: string; to: string}>;
}

export interface ArchLayoutOptions {
    /** Gap between cards in a row (default 26). */
    colGap?: number;
    /** Gap between rows inside a group — room for edge labels (default 62). */
    rowGap?: number;
    /** Gap between groups side by side (default 70). */
    unitGapX?: number;
    /** Gap between group rows (default 84). */
    unitGapY?: number;
    /** Inner padding of a group frame (default 18). */
    groupPad?: number;
    /** Height of the group label band (default 26). */
    groupHead?: number;
    /** Margin around everything (default 24). */
    margin?: number;
    /** Barycentre sweeps (default 4). */
    sweeps?: number;
}

export interface ArchLayoutResult {
    nodes: Record<string, ArchRect>;
    groups: Record<string, ArchRect>;
    width: number;
    height: number;
}

interface Unit {
    id: string;
    w: number;
    h: number;
    /** Member offsets inside the unit (a loose node: itself at 0, 0). */
    members: Record<string, ArchRect>;
    group: string | null;
}

/**
 * Pure layout for `ArchDiagram`: two-level layered placement top → bottom.
 * Every group is laid out on its own (rows = longest path over its inner
 * edges, barycentre order, cards pulled under their parents), then groups and
 * loose nodes become units placed the same way on the edges between them.
 * Cycles are broken by a DFS; sources are pulled down next to what they feed.
 * Also: label spots along a routed polyline that avoid cards and other labels.
 */
export class ArchLayout {

    public static layout(input: ArchLayoutInput, options: ArchLayoutOptions = {}): ArchLayoutResult {
        const o = {colGap: 26, rowGap: 62, unitGapX: 70, unitGapY: 84, groupPad: 18, groupHead: 26, margin: 24, sweeps: 4, ...options};
        const groupIds = new Set(input.groups.map((g) => g.id));
        const nodeById = new Map(input.nodes.map((n) => [n.id, n]));
        const groupOf = (id: string): string | null => {
            const g = nodeById.get(id)?.group;

            return g !== undefined && groupIds.has(g) ? g : null;
        };
        const edges = input.edges.filter((e) => nodeById.has(e.from) && nodeById.has(e.to) && e.from !== e.to);

        // ── units: groups laid out inside, loose nodes as themselves ──
        const units: Unit[] = [];
        const unitOf = new Map<string, string>();

        for (const g of input.groups) {
            const members = input.nodes.filter((n) => groupOf(n.id) === g.id);

            if (members.length === 0) {
                continue;
            }

            const inner = edges.filter((e) => groupOf(e.from) === g.id && groupOf(e.to) === g.id);
            const placed = ArchLayout.rows(members, inner, o.colGap, o.rowGap, o.sweeps);
            const offs: Record<string, ArchRect> = {};

            for (const [id, r] of Object.entries(placed.rects)) {
                offs[id] = {x: r.x + o.groupPad, y: r.y + o.groupHead + o.groupPad * 0.4, w: r.w, h: r.h};
                unitOf.set(id, g.id);
            }
            units.push({id: g.id, w: placed.width + o.groupPad * 2, h: placed.height + o.groupHead + o.groupPad * 1.4, members: offs, group: g.id});
        }
        for (const n of input.nodes) {
            if (groupOf(n.id) === null) {
                units.push({id: `node:${n.id}`, w: n.w, h: n.h, members: {[n.id]: {x: 0, y: 0, w: n.w, h: n.h}}, group: null});
                unitOf.set(n.id, `node:${n.id}`);
            }
        }

        // ── units in rows ──
        const unitEdges: Array<[string, string]> = [];
        const seen = new Set<string>();

        for (const e of edges) {
            const a = unitOf.get(e.from)!, b = unitOf.get(e.to)!;

            if (a !== b && !seen.has(`${a}\u0000${b}`)) {
                seen.add(`${a}\u0000${b}`);
                unitEdges.push([a, b]);
            }
        }

        const unitById = new Map(units.map((u) => [u.id, u]));
        const fixed = new Map<string, number>();

        for (const g of input.groups) {
            if (g.row !== undefined && unitById.has(g.id)) {
                fixed.set(g.id, g.row);
            }
        }
        for (const n of input.nodes) {
            if (n.row !== undefined && unitById.has(`node:${n.id}`)) {
                fixed.set(`node:${n.id}`, n.row);
            }
        }

        const rank = ArchLayout.ranks(units.map((u) => u.id), unitEdges, fixed);
        const rows = ArchLayout.bucket(units.map((u) => u.id), rank);

        ArchLayout.order(rows, unitEdges, o.sweeps);

        // x: centre each unit under the members it is wired to in rows above
        const centre = new Map<string, number>();
        const memberAbs = new Map<string, number>();     // node id → absolute centre x (rows placed so far)
        const unitLeft = new Map<string, number>();
        const unitTop = new Map<string, number>();
        let y = 0;

        rows.forEach((row) => {
            const desired = row.map((uid) => {
                const u = unitById.get(uid)!;
                const xs: number[] = [];

                for (const e of edges) {
                    const into = unitOf.get(e.to) === uid && memberAbs.has(e.from) ? e : unitOf.get(e.from) === uid && memberAbs.has(e.to) ? e : null;

                    if (into === null) {
                        continue;
                    }

                    const mine = unitOf.get(e.to) === uid ? e.to : e.from, other = mine === e.to ? e.from : e.to;
                    const m = u.members[mine]!;

                    xs.push(memberAbs.get(other)! - (m.x + m.w / 2) + u.w / 2);
                }

                return xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : NaN;
            });
            const lefts = ArchLayout.place1d(row.map((uid) => unitById.get(uid)!.w), desired, o.unitGapX);
            const h = Math.max(...row.map((uid) => unitById.get(uid)!.h));

            row.forEach((uid, i) => {
                const u = unitById.get(uid)!;

                unitLeft.set(uid, lefts[i]!);
                unitTop.set(uid, y);
                centre.set(uid, lefts[i]! + u.w / 2);
                for (const [id, r] of Object.entries(u.members)) {
                    memberAbs.set(id, lefts[i]! + r.x + r.w / 2);
                }
            });
            y += h + o.unitGapY;
        });

        // ── absolute rects, normalised to the margin ──
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

        for (const u of units) {
            const x = unitLeft.get(u.id)!, t = unitTop.get(u.id)!;

            minX = Math.min(minX, x);
            minY = Math.min(minY, t);
            maxX = Math.max(maxX, x + u.w);
            maxY = Math.max(maxY, t + u.h);
        }

        const dx = o.margin - (Number.isFinite(minX) ? minX : 0), dy = o.margin - (Number.isFinite(minY) ? minY : 0);
        const nodes: Record<string, ArchRect> = {}, groups: Record<string, ArchRect> = {};

        for (const u of units) {
            const x = unitLeft.get(u.id)! + dx, t = unitTop.get(u.id)! + dy;

            if (u.group !== null) {
                groups[u.group] = {x, y: t, w: u.w, h: u.h};
            }
            for (const [id, r] of Object.entries(u.members)) {
                nodes[id] = {x: x + r.x, y: t + r.y, w: r.w, h: r.h};
            }
        }

        return {
            nodes, groups,
            width: Number.isFinite(maxX) ? maxX - minX + 2 * o.margin : 2 * o.margin,
            height: Number.isFinite(maxY) ? maxY - minY + 2 * o.margin : 2 * o.margin
        };
    }

    /** Layered rows for a set of boxes: rects relative to (0, 0), rows centred vertically. */
    public static rows(boxes: readonly ArchBoxIn[], edges: ReadonlyArray<{from: string; to: string}>, colGap: number, rowGap: number, sweeps = 4)
        : {rects: Record<string, ArchRect>; width: number; height: number} {
        const ids = boxes.map((b) => b.id);
        const byId = new Map(boxes.map((b) => [b.id, b]));
        const pairs = edges.map((e) => [e.from, e.to] as [string, string]);
        const rank = ArchLayout.ranks(ids, pairs);
        const rows = ArchLayout.bucket(ids, rank);

        ArchLayout.order(rows, pairs, sweeps);

        const cx = new Map<string, number>();
        const rects: Record<string, ArchRect> = {};
        let y = 0;

        for (const row of rows) {
            const desired = row.map((id) => {
                const xs = pairs.filter(([a, b]) => (b === id && cx.has(a)) || (a === id && cx.has(b))).map(([a, b]) => cx.get(a === id ? b : a)!);

                return xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length - byId.get(id)!.w / 2 : NaN;
            });
            const lefts = ArchLayout.place1d(row.map((id) => byId.get(id)!.w), desired, colGap);
            const h = Math.max(...row.map((id) => byId.get(id)!.h));

            row.forEach((id, i) => {
                const b = byId.get(id)!;

                rects[id] = {x: lefts[i]!, y: y + (h - b.h) / 2, w: b.w, h: b.h};
                cx.set(id, lefts[i]! + b.w / 2);
            });
            y += h + rowGap;
        }

        const minX = Math.min(...Object.values(rects).map((r) => r.x));
        let width = 0;

        for (const r of Object.values(rects)) {
            r.x -= minX;
            width = Math.max(width, r.x + r.w);
        }

        return {rects, width, height: Math.max(0, y - rowGap)};
    }

    /**
     * Longest-path ranks after breaking cycles by a DFS in input order (edges
     * back into the current path are ignored); sources are pulled down to one rank above
     * their highest successor; `fixed` ranks win over both. Minimum rank 0
     * (unless fixed ranks say otherwise).
     */
    public static ranks(ids: readonly string[], edges: ReadonlyArray<[string, string]>, fixed: ReadonlyMap<string, number> = new Map()): Map<string, number> {
        const known = new Set(ids);
        const out = new Map<string, string[]>(ids.map((id) => [id, []]));

        for (const [a, b] of edges) {
            if (known.has(a) && known.has(b) && a !== b) {
                out.get(a)!.push(b);
            }
        }

        // DFS: keep tree / forward / cross edges, drop back edges
        const state = new Map<string, number>();
        const keep: Array<[string, string]> = [];
        const visit = (id: string): void => {
            state.set(id, 1);
            for (const n of out.get(id)!) {
                const s = state.get(n) ?? 0;

                if (s === 1) {
                    continue;
                }
                keep.push([id, n]);
                if (s === 0) {
                    visit(n);
                }
            }
            state.set(id, 2);
        };
        // input order = the author's intent: the first node of a cycle stays on top
        for (const id of ids) {
            if (!state.has(id)) {
                visit(id);
            }
        }

        const inn = new Map<string, string[]>(ids.map((id) => [id, []]));
        const succ = new Map<string, string[]>(ids.map((id) => [id, []]));

        for (const [a, b] of keep) {
            inn.get(b)!.push(a);
            succ.get(a)!.push(b);
        }

        const rank = new Map<string, number>();
        const rankOf = (id: string): number => {
            const r = rank.get(id);

            if (r !== undefined) {
                return r;
            }
            rank.set(id, fixed.get(id) ?? 0);
            if (fixed.has(id)) {
                return fixed.get(id)!;
            }

            const v = Math.max(0, ...inn.get(id)!.map((p) => rankOf(p) + 1));

            rank.set(id, v);

            return v;
        };

        ids.forEach(rankOf);
        for (const id of ids) {
            if (!fixed.has(id) && inn.get(id)!.length === 0 && succ.get(id)!.length > 0) {
                rank.set(id, Math.max(0, Math.min(...succ.get(id)!.map((s) => rank.get(s)!)) - 1));
            }
        }

        const min = fixed.size > 0 ? Math.min(0, ...rank.values()) : Math.min(...rank.values());

        for (const [id, r] of rank) {
            rank.set(id, r - (Number.isFinite(min) ? min : 0));
        }

        return rank;
    }

    /** Ids grouped by rank, input order inside a rank, empty ranks dropped. */
    public static bucket(ids: readonly string[], rank: ReadonlyMap<string, number>): string[][] {
        const rows: string[][] = [];

        for (const id of ids) {
            (rows[rank.get(id) ?? 0] ??= []).push(id);
        }

        return rows.filter((r) => r !== undefined && r.length > 0);
    }

    /** Barycentre sweeps (down, then up) over neighbours in any other row; reorders `rows` in place. */
    public static order(rows: string[][], edges: ReadonlyArray<[string, string]>, sweeps = 4): void {
        const rowOf = new Map<string, number>();

        rows.forEach((row, r) => row.forEach((id) => rowOf.set(id, r)));

        const nb = new Map<string, string[]>();

        for (const [a, b] of edges) {
            if (rowOf.has(a) && rowOf.has(b) && rowOf.get(a) !== rowOf.get(b)) {
                (nb.get(a) ?? nb.set(a, []).get(a)!).push(b);
                (nb.get(b) ?? nb.set(b, []).get(b)!).push(a);
            }
        }

        const pos = new Map<string, number>();
        const index = (): void => rows.forEach((row) => row.forEach((id, i) => pos.set(id, (i + 0.5) / row.length)));

        index();
        for (let s = 0; s < sweeps; s++) {
            const down = s % 2 === 0;
            const order = down ? rows.map((_, i) => i) : rows.map((_, i) => rows.length - 1 - i);

            for (const r of order) {
                const row = rows[r]!;
                const key = new Map(row.map((id) => {
                    const ns = (nb.get(id) ?? []).filter((n) => (down ? rowOf.get(n)! < r : rowOf.get(n)! > r));

                    return [id, ns.length ? ns.reduce((sum, n) => sum + pos.get(n)!, 0) / ns.length : pos.get(id)!];
                }));

                row.sort((a, b) => key.get(a)! - key.get(b)!);
                row.forEach((id, i) => pos.set(id, (i + 0.5) / row.length));
            }
        }
    }

    /**
     * Left edges for boxes in a fixed order: each as close to its desired left
     * (NaN = after its neighbour) as the gaps allow, then the row shifted so
     * the boxes with a wish are off by zero on average.
     */
    public static place1d(widths: readonly number[], desired: readonly number[], gap: number): number[] {
        const x: number[] = [];
        let cursor = -Infinity;

        widths.forEach((w, i) => {
            const d = desired[i]!;
            const v = Number.isFinite(d) ? Math.max(d, cursor) : (Number.isFinite(cursor) ? cursor : 0);

            x.push(v);
            cursor = v + w + gap;
        });

        const wished = desired.map((d, i) => (Number.isFinite(d) ? d - x[i]! : NaN)).filter((v) => Number.isFinite(v));

        if (wished.length > 0) {
            const shift = wished.reduce((s, v) => s + v, 0) / wished.length;

            return x.map((v) => v + shift);
        }

        const total = x.length ? x[x.length - 1]! + widths[widths.length - 1]! - x[0]! : 0;

        return x.map((v) => v - total / 2);
    }

    /**
     * Centre of a w × h label on a polyline: midpoints of the segments,
     * longest first (then their quarter points), the first spot that overlaps
     * no rect in `avoid`; the longest segment's midpoint as a fallback.
     */
    public static labelAt(points: readonly ArchPoint[], w: number, h: number, avoid: readonly ArchRect[]): ArchPoint {
        const segs: Array<{a: ArchPoint; b: ArchPoint; len: number}> = [];

        for (let i = 1; i < points.length; i++) {
            const a = points[i - 1]!, b = points[i]!;

            segs.push({a, b, len: Math.hypot(b.x - a.x, b.y - a.y)});
        }
        if (segs.length === 0) {
            return points[0] ? {...points[0]} : {x: 0, y: 0};
        }
        segs.sort((p, q) => q.len - p.len);

        const at = (s: {a: ArchPoint; b: ArchPoint}, t: number): ArchPoint => ({x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t});
        const free = (p: ArchPoint): boolean => avoid.every((r) => p.x + w / 2 <= r.x || p.x - w / 2 >= r.x + r.w || p.y + h / 2 <= r.y || p.y - h / 2 >= r.y + r.h);

        for (const t of [0.5, 0.3, 0.7]) {
            for (const s of segs) {
                if (s.len < 12) {
                    continue;
                }

                const p = at(s, t);

                if (free(p)) {
                    return p;
                }
            }
        }

        return at(segs[0]!, 0.5);
    }
}
