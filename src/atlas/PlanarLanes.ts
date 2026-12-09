/** A place lanes connect (z only counts for the lane length). */
export interface LanePoint {
    id: string;
    x: number;
    y: number;
    z?: number;
}

/** A lane between two points. `long` = added to join otherwise separate pieces. */
export interface Lane {
    id: string;
    a: string;
    b: string;
    length: number;
    long?: boolean;
}

export interface PlanarLanesOptions {
    /** Longest lane of the first pass (default 5600). */
    maxLength?: number;
    /** Lanes per point: a number for all (default 4) or per point. */
    maxDegree?: number | ((p: Readonly<LanePoint>) => number);
    /** Join separate pieces with the shortest lane between them until one remains (default true). */
    join?: boolean;
    /** Lane id prefix (ids are prefix + index; default 'L'). */
    idPrefix?: string;
}

export interface LanePath {
    /** Point ids from start to end. */
    ids: string[];
    /** Lane ids along the way. */
    legs: string[];
    /** Summed cost. */
    distance: number;
}

/**
 * Hyperlane-style networks over scattered points (pure): `build` takes pairs
 * shortest first and keeps one when neither end is full and it crosses no
 * lane taken so far, so the network is planar and local; then it joins the
 * pieces with the shortest lane between the first piece and the rest.
 */
export class PlanarLanes {

    /** Whether segments p1–p2 and p3–p4 cross properly (touching ends do not count). */
    public static crosses(p1: Readonly<LanePoint>, p2: Readonly<LanePoint>, p3: Readonly<LanePoint>, p4: Readonly<LanePoint>): boolean {
        const d = (a: Readonly<LanePoint>, b: Readonly<LanePoint>, c: Readonly<LanePoint>): number =>
            (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

        return d(p1, p2, p3) * d(p1, p2, p4) < 0 && d(p3, p4, p1) * d(p3, p4, p2) < 0;
    }

    public static build(points: readonly Readonly<LanePoint>[], options: PlanarLanesOptions = {}): Lane[] {
        const maxLength = options.maxLength ?? 5600;
        const degree = options.maxDegree ?? 4;
        const cap = (p: Readonly<LanePoint>): number => typeof degree === 'number' ? degree : degree(p);
        const prefix = options.idPrefix ?? 'L';
        const lanes: Lane[] = [];
        const ends: [Readonly<LanePoint>, Readonly<LanePoint>][] = [];
        const deg = new Map(points.map((p) => [p.id, 0]));
        const add = (a: Readonly<LanePoint>, b: Readonly<LanePoint>, long: boolean): void => {
            const lane: Lane = {id: `${prefix}${lanes.length}`, a: a.id, b: b.id, length: Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0))};

            if (long) {
                lane.long = true;
            }
            lanes.push(lane);
            ends.push([a, b]);
            deg.set(a.id, (deg.get(a.id) ?? 0) + 1);
            deg.set(b.id, (deg.get(b.id) ?? 0) + 1);
        };
        const cand: [number, Readonly<LanePoint>, Readonly<LanePoint>][] = [];

        for (let i = 0; i < points.length; i++) {
            const p = points[i] as Readonly<LanePoint>;

            for (let j = i + 1; j < points.length; j++) {
                const q = points[j] as Readonly<LanePoint>;
                const d = Math.hypot(p.x - q.x, p.y - q.y);

                if (d < maxLength) {
                    cand.push([d, p, q]);
                }
            }
        }
        cand.sort((p, q) => p[0] - q[0]);

        for (const [, a, b] of cand) {
            if ((deg.get(a.id) ?? 0) >= cap(a) || (deg.get(b.id) ?? 0) >= cap(b)) {
                continue;
            }
            if (ends.some(([c, d]) => c.id !== a.id && c.id !== b.id && d.id !== a.id && d.id !== b.id && PlanarLanes.crosses(a, b, c, d))) {
                continue;
            }
            add(a, b, false);
        }

        if (options.join !== false && points.length > 1) {
            const parent = new Map(points.map((p) => [p.id, p.id]));
            const root = (id: string): string => {
                let at = id;

                while (parent.get(at) !== at) {
                    const up = parent.get(at) as string;

                    parent.set(at, parent.get(up) as string);
                    at = up;
                }

                return at;
            };

            for (const l of lanes) {
                parent.set(root(l.a), root(l.b));
            }
            for (;;) {
                const main = root((points[0] as LanePoint).id);
                let best: {a: Readonly<LanePoint>; b: Readonly<LanePoint>; d: number} | null = null;

                for (const a of points) {
                    if (root(a.id) !== main) {
                        continue;
                    }
                    for (const b of points) {
                        if (root(b.id) === main) {
                            continue;
                        }

                        const d = Math.hypot(a.x - b.x, a.y - b.y);

                        if (best === null || d < best.d) {
                            best = {a, b, d};
                        }
                    }
                }
                if (best === null) {
                    break;
                }
                add(best.a, best.b, true);
                parent.set(root(best.b.id), main);
            }
        }

        return lanes;
    }

}

/**
 * Routing over lanes (pure): Dijkstra with a binary heap, connected pieces,
 * and how many of a set of trips run over each lane (`load`).
 */
export class LaneNetwork {

    private readonly lanes = new Map<string, Lane>();
    private readonly adj = new Map<string, {to: string; lane: string}[]>();

    public constructor(lanes: readonly Readonly<Lane>[] = []) {
        for (const l of lanes) {
            this.add(l);
        }
    }

    public add(lane: Readonly<Lane>): this {
        this.lanes.set(lane.id, {...lane});

        for (const [from, to] of [[lane.a, lane.b], [lane.b, lane.a]] as const) {
            const list = this.adj.get(from) ?? [];

            list.push({to, lane: lane.id});
            this.adj.set(from, list);
        }

        return this;
    }

    public getLane(id: string): Lane | undefined {
        const l = this.lanes.get(id);

        return l === undefined ? undefined : {...l};
    }

    public getLanes(): Lane[] {
        return [...this.lanes.values()].map((l) => ({...l}));
    }

    /** Neighbour point ids with the lane to each. */
    public neighbours(id: string): {to: string; lane: string}[] {
        return (this.adj.get(id) ?? []).map((n) => ({...n}));
    }

    /** Cheapest path; `cost` defaults to the lane length. null when unreachable. */
    public shortest(from: string, to: string, cost: (lane: Readonly<Lane>) => number = (l) => l.length): LanePath | null {
        const dist = new Map<string, number>([[from, 0]]);
        const prev = new Map<string, {from: string; lane: string}>();
        const heap: [number, string][] = [[0, from]];
        const done = new Set<string>();

        while (heap.length > 0) {
            const [du, u] = LaneNetwork.pop(heap);

            if (done.has(u)) {
                continue;
            }
            if (u === to) {
                break;
            }
            done.add(u);

            for (const n of this.adj.get(u) ?? []) {
                const nd = du + cost(this.lanes.get(n.lane) as Lane);

                if (nd < (dist.get(n.to) ?? Infinity)) {
                    dist.set(n.to, nd);
                    prev.set(n.to, {from: u, lane: n.lane});
                    LaneNetwork.push(heap, [nd, n.to]);
                }
            }
        }

        const total = dist.get(to);

        if (total === undefined) {
            return null;
        }

        const ids = [to], legs: string[] = [];

        for (let at = to; at !== from;) {
            const p = prev.get(at) as {from: string; lane: string};

            legs.unshift(p.lane);
            ids.unshift(p.from);
            at = p.from;
        }

        return {ids, legs, distance: total};
    }

    /** Trips per lane when every pair travels its shortest path. */
    public load(pairs: readonly (readonly [string, string])[], cost?: (lane: Readonly<Lane>) => number): Map<string, number> {
        const out = new Map<string, number>();

        for (const [a, b] of pairs) {
            for (const l of this.shortest(a, b, cost)?.legs ?? []) {
                out.set(l, (out.get(l) ?? 0) + 1);
            }
        }

        return out;
    }

    /** Connected pieces (point ids), largest first. */
    public components(ids: readonly string[]): string[][] {
        const seen = new Set<string>(), out: string[][] = [];

        for (const id of ids) {
            if (seen.has(id)) {
                continue;
            }

            const piece = [id], stack = [id];

            seen.add(id);

            while (stack.length > 0) {
                for (const n of this.adj.get(stack.pop() as string) ?? []) {
                    if (!seen.has(n.to)) {
                        seen.add(n.to);
                        piece.push(n.to);
                        stack.push(n.to);
                    }
                }
            }
            out.push(piece);
        }

        return out.sort((a, b) => b.length - a.length);
    }

    private static push(heap: [number, string][], item: [number, string]): void {
        heap.push(item);

        for (let i = heap.length - 1; i > 0;) {
            const p = (i - 1) >> 1;

            if ((heap[p] as [number, string])[0] <= item[0]) {
                break;
            }
            heap[i] = heap[p] as [number, string];
            heap[p] = item;
            i = p;
        }
    }

    private static pop(heap: [number, string][]): [number, string] {
        const top = heap[0] as [number, string], last = heap.pop() as [number, string];

        if (heap.length > 0) {
            heap[0] = last;

            for (let i = 0; ;) {
                const l = 2 * i + 1, r = l + 1;
                let m = i;

                if (l < heap.length && (heap[l] as [number, string])[0] < (heap[m] as [number, string])[0]) {
                    m = l;
                }
                if (r < heap.length && (heap[r] as [number, string])[0] < (heap[m] as [number, string])[0]) {
                    m = r;
                }
                if (m === i) {
                    break;
                }
                [heap[i], heap[m]] = [heap[m] as [number, string], heap[i] as [number, string]];
                i = m;
            }
        }

        return top;
    }

}
