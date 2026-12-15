import { ArchPoint, ArchRect } from './ArchTypes';

export type ArchSide = 'top' | 'right' | 'bottom' | 'left';

export interface ArchRouteInput {
    nodes: Record<string, ArchRect>;
    groups?: Record<string, ArchRect>;
    /** Group of each node (frames the edge may cross freely). */
    nodeGroup?: Record<string, string | undefined>;
    edges: Array<{id: string; from: string; to: string}>;
}

export interface ArchRouteOptions {
    /** Grid pitch (default 8). */
    grid?: number;
    /** Free space around the drawing the router may use (default 48). */
    margin?: number;
    /** Clearance around cards (default 6). */
    clearance?: number;
    /** Extra cost per turn (default 5). */
    turn?: number;
    /** Extra cost per cell running along another edge (default 10). */
    overlap?: number;
    /** Extra cost per cell crossing another edge (default 2). */
    cross?: number;
    /** Extra cost per cell inside a group frame neither end belongs to (default 0.6). */
    foreignGroup?: number;
}

export interface ArchRoute {
    id: string;
    points: ArchPoint[];
    fromSide: ArchSide;
    toSide: ArchSide;
}

/**
 * Pure orthogonal edge router for `ArchDiagram`. Sides follow the relative
 * position (below → bottom to top, above → top to bottom, beside → facing
 * sides); ports on one side are spread in the order of the other ends. Each
 * edge is an A* search over a grid (state = cell + heading) with costs for
 * turns, running along or crossing earlier edges and entering foreign group
 * frames; cards are obstacles. Shorter edges are routed first. A failed search
 * falls back to a straight three-segment route.
 */
export class ArchRouter {

    private static readonly DIRS: ReadonlyArray<[number, number]> = [[1, 0], [0, 1], [-1, 0], [0, -1]];

    public static route(input: ArchRouteInput, options: ArchRouteOptions = {}): ArchRoute[] {
        const o = {grid: 8, margin: 48, clearance: 6, turn: 5, overlap: 10, cross: 2, foreignGroup: 0.6, ...options};
        const G = o.grid;
        const rects = Object.values(input.nodes);

        if (rects.length === 0) {
            return [];
        }

        const minX = Math.min(...rects.map((r) => r.x), ...Object.values(input.groups ?? {}).map((r) => r.x)) - o.margin;
        const minY = Math.min(...rects.map((r) => r.y), ...Object.values(input.groups ?? {}).map((r) => r.y)) - o.margin;
        const maxX = Math.max(...rects.map((r) => r.x + r.w), ...Object.values(input.groups ?? {}).map((r) => r.x + r.w)) + o.margin;
        const maxY = Math.max(...rects.map((r) => r.y + r.h), ...Object.values(input.groups ?? {}).map((r) => r.y + r.h)) + o.margin;
        const cols = Math.ceil((maxX - minX) / G) + 1, rows = Math.ceil((maxY - minY) / G) + 1;
        const cellX = (c: number): number => minX + c * G, cellY = (r: number): number => minY + r * G;
        const toCol = (x: number): number => Math.max(0, Math.min(cols - 1, Math.round((x - minX) / G)));
        const toRow = (y: number): number => Math.max(0, Math.min(rows - 1, Math.round((y - minY) / G)));

        // obstacles + group membership per cell
        const blocked = new Uint8Array(cols * rows);
        for (const r of rects) {
            for (let c = toCol(r.x - o.clearance); c <= toCol(r.x + r.w + o.clearance); c++) {
                for (let rr = toRow(r.y - o.clearance); rr <= toRow(r.y + r.h + o.clearance); rr++) {
                    const x = cellX(c), y = cellY(rr);

                    if (x >= r.x - o.clearance && x <= r.x + r.w + o.clearance && y >= r.y - o.clearance && y <= r.y + r.h + o.clearance) {
                        blocked[rr * cols + c] = 1;
                    }
                }
            }
        }

        const groupIds = Object.keys(input.groups ?? {});
        const cellGroup = new Int16Array(cols * rows).fill(-1);

        groupIds.forEach((gid, gi) => {
            const r = input.groups![gid]!;

            for (let c = toCol(r.x); c <= toCol(r.x + r.w); c++) {
                for (let rr = toRow(r.y); rr <= toRow(r.y + r.h); rr++) {
                    if (cellX(c) > r.x && cellX(c) < r.x + r.w && cellY(rr) > r.y && cellY(rr) < r.y + r.h) {
                        cellGroup[rr * cols + c] = gi;
                    }
                }
            }
        });

        // sides + spread ports
        const edges = input.edges.filter((e) => input.nodes[e.from] && input.nodes[e.to] && e.from !== e.to);
        const sides = new Map<string, {from: ArchSide; to: ArchSide}>();

        for (const e of edges) {
            sides.set(e.id, ArchRouter.sides(input.nodes[e.from]!, input.nodes[e.to]!));
        }

        const ports = ArchRouter.ports(edges, input.nodes, sides, G, minX, minY);

        // route, short first
        const hUse = new Uint8Array(cols * rows), vUse = new Uint8Array(cols * rows);
        const order = [...edges].sort((a, b) => ArchRouter.manhattan(input.nodes[a.from]!, input.nodes[a.to]!) - ArchRouter.manhattan(input.nodes[b.from]!, input.nodes[b.to]!));
        const out = new Map<string, ArchRoute>();

        for (const e of order) {
            const s = sides.get(e.id)!;
            const p0 = ports.get(`${e.id}:from`)!, p1 = ports.get(`${e.id}:to`)!;
            const n0 = ArchRouter.normal(s.from), n1 = ArchRouter.normal(s.to);
            const stub = Math.ceil((o.clearance + 1) / G) + 1;
            const c0 = toCol(p0.x + n0[0] * stub * G), r0 = toRow(p0.y + n0[1] * stub * G);
            const c1 = toCol(p1.x + n1[0] * stub * G), r1 = toRow(p1.y + n1[1] * stub * G);
            const fromG = input.nodeGroup?.[e.from], toG = input.nodeGroup?.[e.to];
            const allowed = new Set([fromG, toG].filter((g): g is string => g !== undefined).map((g) => groupIds.indexOf(g)));
            const cells = ArchRouter.search({
                cols, rows, blocked, hUse, vUse, cellGroup, allowed,
                start: r0 * cols + c0, startDir: ArchRouter.dirOf(n0),
                goal: r1 * cols + c1, goalDir: ArchRouter.dirOf([-n1[0], -n1[1]]),
                turn: o.turn, overlap: o.overlap, cross: o.cross, foreign: o.foreignGroup
            });
            let pts: ArchPoint[];

            if (cells === null) {
                const mid = (p0.y + p1.y) / 2;

                pts = s.from === 'bottom' || s.from === 'top'
                    ? [p0, {x: p0.x, y: mid}, {x: p1.x, y: mid}, p1]
                    : [p0, {x: (p0.x + p1.x) / 2, y: p0.y}, {x: (p0.x + p1.x) / 2, y: p1.y}, p1];
            } else {
                for (let i = 0; i < cells.length; i++) {
                    const a = cells[i]!, b = cells[i + 1] ?? cells[i - 1];

                    if (b === undefined) {
                        continue;
                    }
                    if (Math.floor(a / cols) === Math.floor(b / cols)) {
                        hUse[a] = Math.min(255, hUse[a]! + 1);
                    } else {
                        vUse[a] = Math.min(255, vUse[a]! + 1);
                    }
                }
                pts = [p0, ...cells.map((c) => ({x: cellX(c % cols), y: cellY(Math.floor(c / cols))})), p1];
                // the stubs: keep the port coordinate on the axis of the side so the first / last leg is straight
                if (s.from === 'top' || s.from === 'bottom') {
                    pts[1] = {x: p0.x, y: pts[1]!.y};
                } else {
                    pts[1] = {x: pts[1]!.x, y: p0.y};
                }
                if (s.to === 'top' || s.to === 'bottom') {
                    pts[pts.length - 2] = {x: p1.x, y: pts[pts.length - 2]!.y};
                } else {
                    pts[pts.length - 2] = {x: pts[pts.length - 2]!.x, y: p1.y};
                }
            }
            out.set(e.id, {id: e.id, points: ArchRouter.simplify(pts), fromSide: s.from, toSide: s.to});
        }

        return edges.map((e) => out.get(e.id)!);
    }

    /** Sides by relative position. */
    public static sides(a: ArchRect, b: ArchRect): {from: ArchSide; to: ArchSide} {
        if (b.y >= a.y + a.h + 4) {
            return {from: 'bottom', to: 'top'};
        }
        if (b.y + b.h <= a.y - 4) {
            return {from: 'top', to: 'bottom'};
        }

        return b.x + b.w / 2 >= a.x + a.w / 2 ? {from: 'right', to: 'left'} : {from: 'left', to: 'right'};
    }

    /** Port points per `${edgeId}:from|to`, spread along each side in the order of the far ends, on grid lines. */
    public static ports(edges: ReadonlyArray<{id: string; from: string; to: string}>, nodes: Record<string, ArchRect>,
        sides: ReadonlyMap<string, {from: ArchSide; to: ArchSide}>, grid: number, ox = 0, oy = 0): Map<string, ArchPoint> {
        const bySide = new Map<string, Array<{key: string; other: ArchRect}>>();

        for (const e of edges) {
            const s = sides.get(e.id)!;

            (bySide.get(`${e.from}|${s.from}`) ?? bySide.set(`${e.from}|${s.from}`, []).get(`${e.from}|${s.from}`)!).push({key: `${e.id}:from`, other: nodes[e.to]!});
            (bySide.get(`${e.to}|${s.to}`) ?? bySide.set(`${e.to}|${s.to}`, []).get(`${e.to}|${s.to}`)!).push({key: `${e.id}:to`, other: nodes[e.from]!});
        }

        const out = new Map<string, ArchPoint>();
        const snap = (v: number, o: number): number => o + Math.round((v - o) / grid) * grid;

        for (const [k, list] of bySide) {
            const [id, side] = k.split('|') as [string, ArchSide];
            const r = nodes[id]!;
            const horiz = side === 'top' || side === 'bottom';

            list.sort((p, q) => (horiz ? p.other.x + p.other.w / 2 - (q.other.x + q.other.w / 2) : p.other.y + p.other.h / 2 - (q.other.y + q.other.h / 2)));

            const span = horiz ? r.w : r.h;
            const step = Math.min(grid * 2, (span * 0.7) / Math.max(1, list.length));
            const lo = horiz ? r.x + r.w / 2 : r.y + r.h / 2;
            const used = new Set<number>();

            list.forEach((item, i) => {
                let v = snap(lo + (i - (list.length - 1) / 2) * step, horiz ? ox : oy);
                const min = (horiz ? r.x : r.y) + 4, max = (horiz ? r.x + r.w : r.y + r.h) - 4;

                while (used.has(v) && v + grid <= max) {
                    v += grid;
                }
                v = Math.max(min, Math.min(max, v));
                used.add(v);
                out.set(item.key, horiz ? {x: v, y: side === 'top' ? r.y : r.y + r.h} : {x: side === 'left' ? r.x : r.x + r.w, y: v});
            });
        }

        return out;
    }

    /** Drops points that continue straight on (and duplicates). */
    public static simplify(points: readonly ArchPoint[]): ArchPoint[] {
        const out: ArchPoint[] = [];

        for (const p of points) {
            const last = out[out.length - 1];

            if (last && Math.abs(last.x - p.x) < 1e-6 && Math.abs(last.y - p.y) < 1e-6) {
                continue;
            }
            if (out.length >= 2) {
                const a = out[out.length - 2]!, b = out[out.length - 1]!;
                const cross = (b.x - a.x) * (p.y - b.y) - (b.y - a.y) * (p.x - b.x);
                const dot = (b.x - a.x) * (p.x - b.x) + (b.y - a.y) * (p.y - b.y);

                if (Math.abs(cross) < 1e-6 && dot >= 0) {
                    out[out.length - 1] = {...p};
                    continue;
                }
            }
            out.push({...p});
        }

        return out;
    }

    /** SVG path through the points with rounded corners (radius r, shortened on short legs). */
    public static path(points: readonly ArchPoint[], r = 6): string {
        if (points.length === 0) {
            return '';
        }

        const f = (v: number): string => (Math.round(v * 10) / 10).toString();
        let d = `M${f(points[0]!.x)} ${f(points[0]!.y)}`;

        for (let i = 1; i < points.length - 1; i++) {
            const a = points[i - 1]!, b = points[i]!, c = points[i + 1]!;
            const l1 = Math.hypot(b.x - a.x, b.y - a.y), l2 = Math.hypot(c.x - b.x, c.y - b.y);
            const k = Math.min(r, l1 / 2, l2 / 2);

            if (k < 0.5) {
                d += ` L${f(b.x)} ${f(b.y)}`;
                continue;
            }

            const p = {x: b.x - ((b.x - a.x) / l1) * k, y: b.y - ((b.y - a.y) / l1) * k};
            const q = {x: b.x + ((c.x - b.x) / l2) * k, y: b.y + ((c.y - b.y) / l2) * k};

            d += ` L${f(p.x)} ${f(p.y)} Q${f(b.x)} ${f(b.y)} ${f(q.x)} ${f(q.y)}`;
        }

        const last = points[points.length - 1]!;

        return `${d} L${f(last.x)} ${f(last.y)}`;
    }

    public static normal(side: ArchSide): [number, number] {
        return side === 'top' ? [0, -1] : side === 'bottom' ? [0, 1] : side === 'left' ? [-1, 0] : [1, 0];
    }

    private static dirOf(v: readonly [number, number]): number {
        return ArchRouter.DIRS.findIndex(([x, y]) => x === v[0] && y === v[1]);
    }

    private static manhattan(a: ArchRect, b: ArchRect): number {
        return Math.abs(a.x + a.w / 2 - b.x - b.w / 2) + Math.abs(a.y + a.h / 2 - b.y - b.h / 2);
    }

    private static search(s: {cols: number; rows: number; blocked: Uint8Array; hUse: Uint8Array; vUse: Uint8Array; cellGroup: Int16Array;
        allowed: Set<number>; start: number; startDir: number; goal: number; goalDir: number; turn: number; overlap: number; cross: number; foreign: number}): number[] | null {
        const {cols, rows} = s;
        const N = cols * rows;
        const g = new Float32Array(N * 4).fill(Infinity);
        const prev = new Int32Array(N * 4).fill(-1);
        const gc = s.goal % cols, gr = Math.floor(s.goal / cols);
        const h = (c: number): number => Math.abs((c % cols) - gc) + Math.abs(Math.floor(c / cols) - gr);
        const heap = new ArchHeap();
        const st0 = s.start * 4 + s.startDir;

        g[st0] = 0;
        heap.push(h(s.start), st0);

        let found = -1, budget = N * 6;

        while (heap.size > 0 && budget-- > 0) {
            const [f, st] = heap.pop();
            const cell = st >> 2, dir = st & 3, cost = g[st]!;

            if (f - h(cell) > cost + 1e-6) {
                continue;
            }
            if (cell === s.goal && dir === s.goalDir) {
                found = st;
                break;
            }

            const cc = cell % cols, cr = Math.floor(cell / cols);

            for (let nd = 0; nd < 4; nd++) {
                if (nd === ((dir + 2) & 3)) {
                    continue;
                }

                const [dx, dy] = ArchRouter.DIRS[nd]!;
                const nc = cc + dx, nr = cr + dy;

                if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) {
                    continue;
                }

                const n = nr * cols + nc;

                if (s.blocked[n] && n !== s.goal) {
                    continue;
                }

                const horiz = dy === 0;
                let step = 1 + (nd !== dir ? s.turn : 0);

                step += (horiz ? s.hUse[n]! : s.vUse[n]!) * s.overlap + (horiz ? s.vUse[n]! : s.hUse[n]!) * s.cross;
                if (s.cellGroup[n]! >= 0 && !s.allowed.has(s.cellGroup[n]!)) {
                    step += s.foreign;
                }

                const ns = n * 4 + nd, ng = cost + step;

                if (ng < g[ns]!) {
                    g[ns] = ng;
                    prev[ns] = st;
                    heap.push(ng + h(n), ns);
                }
            }
        }
        if (found < 0) {
            return null;
        }

        const cells: number[] = [];

        for (let st = found; st >= 0; st = prev[st]!) {
            const c = st >> 2;

            if (cells[cells.length - 1] !== c) {
                cells.push(c);
            }
            if (st === st0) {
                break;
            }
        }

        return cells.reverse();
    }
}

/** Binary min-heap of (priority, value). */
class ArchHeap {

    private readonly keys: number[] = [];
    private readonly vals: number[] = [];

    public get size(): number {
        return this.keys.length;
    }

    public push(k: number, v: number): void {
        const keys = this.keys, vals = this.vals;
        let i = keys.length;

        keys.push(k);
        vals.push(v);
        while (i > 0) {
            const p = (i - 1) >> 1;

            if (keys[p]! <= k) {
                break;
            }
            keys[i] = keys[p]!;
            vals[i] = vals[p]!;
            i = p;
        }
        keys[i] = k;
        vals[i] = v;
    }

    public pop(): [number, number] {
        const keys = this.keys, vals = this.vals;
        const top: [number, number] = [keys[0]!, vals[0]!];
        const k = keys.pop()!, v = vals.pop()!;
        const n = keys.length;

        if (n > 0) {
            let i = 0;

            for (;;) {
                const l = 2 * i + 1, r = l + 1;
                let m = i, mk = k;

                if (l < n && keys[l]! < mk) {
                    m = l;
                    mk = keys[l]!;
                }
                if (r < n && keys[r]! < mk) {
                    m = r;
                }
                if (m === i) {
                    break;
                }
                keys[i] = keys[m]!;
                vals[i] = vals[m]!;
                i = m;
            }
            keys[i] = k;
            vals[i] = v;
        }

        return top;
    }
}
