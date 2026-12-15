/** An edge between two node ids (undirected for every measure here). */
export interface InsightEdge {
    id?: string;
    source: string;
    target: string;
    /** Strength for `communities` (default 1). */
    weight?: number;
}

/** A path between two nodes: the node ids in order and the ids of the edges walked (edges without id are left out). */
export interface InsightPath {
    nodes: string[];
    edges: string[];
}

interface Adj {
    ids: string[];
    index: Map<string, number>;
    /** Neighbour index + edge (deduplicated per pair, the first edge wins for paths, weights add up). */
    out: Array<Array<{to: number; edge: string | undefined; weight: number}>>;
}

/**
 * Structure of a graph from plain ids and edges, for "who matters, who
 * connects whom, which groups are there": degree, betweenness (Brandes),
 * harmonic closeness, PageRank, communities (weighted label propagation,
 * deterministic), shortest path (BFS, optional nodes to avoid) and the top-k
 * of any score. Edges are treated as undirected; self-loops and edges to
 * unknown ids are ignored. Pure — no NGraph needed.
 */
export class GraphInsights {

    /** Number of distinct neighbours per node. */
    public static degree(ids: readonly string[], edges: readonly InsightEdge[]): Map<string, number> {
        const g = GraphInsights.adjacency(ids, edges);

        return new Map(g.ids.map((id, i) => [id, g.out[i]!.length]));
    }

    /**
     * Betweenness centrality (Brandes, unweighted): how many shortest paths
     * between other pairs run through a node — the "key connectors".
     * `normalized` (default true) divides by (n − 1)(n − 2) / 2.
     */
    public static betweenness(ids: readonly string[], edges: readonly InsightEdge[], options: {normalized?: boolean} = {}): Map<string, number> {
        const g = GraphInsights.adjacency(ids, edges);
        const n = g.ids.length;
        const cb = new Float64Array(n);

        for (let s = 0; s < n; s++) {
            const stack: number[] = [];
            const preds: number[][] = Array.from({length: n}, () => []);
            const sigma = new Float64Array(n), dist = new Int32Array(n).fill(-1), delta = new Float64Array(n);
            const queue = [s];

            sigma[s] = 1;
            dist[s] = 0;
            for (let qi = 0; qi < queue.length; qi++) {
                const v = queue[qi]!;

                stack.push(v);
                for (const {to: w} of g.out[v]!) {
                    if (dist[w]! < 0) {
                        dist[w] = dist[v]! + 1;
                        queue.push(w);
                    }
                    if (dist[w] === dist[v]! + 1) {
                        sigma[w] = sigma[w]! + sigma[v]!;
                        preds[w]!.push(v);
                    }
                }
            }
            while (stack.length > 0) {
                const w = stack.pop()!;

                for (const v of preds[w]!) {
                    delta[v] = delta[v]! + (sigma[v]! / sigma[w]!) * (1 + delta[w]!);
                }
                if (w !== s) {
                    cb[w] = cb[w]! + delta[w]!;
                }
            }
        }

        // every undirected pair was counted from both ends
        const scale = (options.normalized ?? true) && n > 2 ? 1 / ((n - 1) * (n - 2)) : 0.5;

        return new Map(g.ids.map((id, i) => [id, cb[i]! * scale]));
    }

    /** Harmonic closeness: mean of 1 / distance to every other node (0…1; unreachable nodes add 0). */
    public static closeness(ids: readonly string[], edges: readonly InsightEdge[]): Map<string, number> {
        const g = GraphInsights.adjacency(ids, edges);
        const n = g.ids.length;

        return new Map(g.ids.map((id, s) => {
            const dist = GraphInsights.bfs(g, s, null).dist;
            let sum = 0;

            dist.forEach((d, i) => {
                if (i !== s && d > 0) {
                    sum += 1 / d;
                }
            });

            return [id, n > 1 ? sum / (n - 1) : 0];
        }));
    }

    /** PageRank over the undirected graph (scores sum to 1; isolated nodes share the teleport mass). */
    public static pageRank(ids: readonly string[], edges: readonly InsightEdge[], options: {damping?: number; iterations?: number} = {}): Map<string, number> {
        const g = GraphInsights.adjacency(ids, edges);
        const n = g.ids.length;
        const d = options.damping ?? 0.85;
        let pr = new Float64Array(n).fill(n > 0 ? 1 / n : 0);

        for (let it = 0; it < (options.iterations ?? 60); it++) {
            const next = new Float64Array(n).fill((1 - d) / Math.max(1, n));
            let dangling = 0;

            for (let v = 0; v < n; v++) {
                const deg = g.out[v]!.length;

                if (deg === 0) {
                    dangling += pr[v]!;
                    continue;
                }
                for (const {to} of g.out[v]!) {
                    next[to] = next[to]! + (d * pr[v]!) / deg;
                }
            }
            for (let v = 0; v < n; v++) {
                next[v] = next[v]! + (d * dangling) / n;
            }
            pr = next;
        }

        return new Map(g.ids.map((id, i) => [id, pr[i]!]));
    }

    /**
     * Communities by weighted label propagation: every node repeatedly takes
     * the label carrying the most weight among its neighbours (ties: its own
     * label if tied, else the smallest). Nodes are visited in id order, so the
     * result is deterministic. Returns node → community number, 0 = largest.
     */
    public static communities(ids: readonly string[], edges: readonly InsightEdge[], options: {iterations?: number} = {}): Map<string, number> {
        const g = GraphInsights.adjacency(ids, edges);
        const n = g.ids.length;
        const label = Array.from({length: n}, (_, i) => i);
        const order = Array.from({length: n}, (_, i) => i).sort((a, b) => (g.ids[a]! < g.ids[b]! ? -1 : 1));

        for (let it = 0; it < (options.iterations ?? 30); it++) {
            let changed = false;

            for (const v of order) {
                if (g.out[v]!.length === 0) {
                    continue;
                }

                const score = new Map<number, number>();

                for (const {to, weight} of g.out[v]!) {
                    score.set(label[to]!, (score.get(label[to]!) ?? 0) + weight);
                }

                const max = Math.max(...score.values());
                const tied = [...score].filter(([, sc]) => sc >= max - 1e-12).map(([l]) => l);
                const best = tied.includes(label[v]!) ? label[v]! : Math.min(...tied);

                if (best !== label[v]) {
                    label[v] = best;
                    changed = true;
                }
            }
            if (!changed) {
                break;
            }
        }

        // renumber: 0 = largest community (ties: smallest first member id)
        const groups = new Map<number, number[]>();

        label.forEach((l, i) => groups.set(l, [...(groups.get(l) ?? []), i]));

        const ranked = [...groups.values()].sort((a, b) => b.length - a.length || (g.ids[a[0]!]! < g.ids[b[0]!]! ? -1 : 1));
        const out = new Map<string, number>();

        ranked.forEach((members, k) => members.forEach((i) => out.set(g.ids[i]!, k)));

        return out;
    }

    /** Shortest path (fewest hops) from one node to another, or null. `avoid` = node ids that may not be walked through. */
    public static shortestPath(from: string, to: string, ids: readonly string[], edges: readonly InsightEdge[],
        options: {avoid?: Iterable<string>} = {}): InsightPath | null {
        const g = GraphInsights.adjacency(ids, edges);
        const s = g.index.get(from), t = g.index.get(to);

        if (s === undefined || t === undefined) {
            return null;
        }
        if (s === t) {
            return {nodes: [from], edges: []};
        }

        const avoid = new Set<number>();

        for (const id of options.avoid ?? []) {
            const i = g.index.get(id);

            if (i !== undefined && i !== s && i !== t) {
                avoid.add(i);
            }
        }

        const {dist, prev} = GraphInsights.bfs(g, s, avoid);

        if (dist[t]! < 0) {
            return null;
        }

        const nodes: string[] = [], path: string[] = [];

        for (let v = t; v !== s; v = prev[v]!.from) {
            nodes.push(g.ids[v]!);

            const e = prev[v]!.edge;

            if (e !== undefined) {
                path.push(e);
            }
        }
        nodes.push(from);

        return {nodes: nodes.reverse(), edges: path.reverse()};
    }

    /** The k entries with the highest score (ties: id order). */
    public static top(scores: ReadonlyMap<string, number>, k: number): Array<[string, number]> {
        return [...scores].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, Math.max(0, k));
    }

    private static adjacency(ids: readonly string[], edges: readonly InsightEdge[]): Adj {
        const unique = [...new Set(ids)];
        const index = new Map(unique.map((id, i) => [id, i]));
        const out: Adj['out'] = unique.map(() => []);
        const pair = new Map<string, {to: number; edge: string | undefined; weight: number}[]>();

        for (const e of edges) {
            const a = index.get(e.source), b = index.get(e.target);

            if (a === undefined || b === undefined || a === b) {
                continue;
            }

            const w = Number.isFinite(e.weight) && e.weight! > 0 ? e.weight! : 1;
            const key = a < b ? `${a}:${b}` : `${b}:${a}`;
            const known = pair.get(key);

            if (known !== undefined) {
                known.forEach((x) => (x.weight += w));
                continue;
            }

            const ab = {to: b, edge: e.id, weight: w}, ba = {to: a, edge: e.id, weight: w};

            out[a]!.push(ab);
            out[b]!.push(ba);
            pair.set(key, [ab, ba]);
        }

        return {ids: unique, index, out};
    }

    private static bfs(g: Adj, s: number, avoid: ReadonlySet<number> | null): {dist: Int32Array; prev: Array<{from: number; edge: string | undefined} | undefined>} {
        const dist = new Int32Array(g.ids.length).fill(-1);
        const prev: Array<{from: number; edge: string | undefined} | undefined> = [];
        const queue = [s];

        dist[s] = 0;
        for (let qi = 0; qi < queue.length; qi++) {
            const v = queue[qi]!;

            for (const {to, edge} of g.out[v]!) {
                if (dist[to]! < 0 && (avoid === null || !avoid.has(to))) {
                    dist[to] = dist[v]! + 1;
                    prev[to] = {from: v, edge};
                    queue.push(to);
                }
            }
        }

        return {dist, prev};
    }

}
