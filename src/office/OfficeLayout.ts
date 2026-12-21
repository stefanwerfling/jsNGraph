import { OfficeBox, OfficeDesk, OfficeFacing, OfficePart, OfficePlan, OfficePoint, OfficeProp, OfficeRoom, OfficeSide } from './OfficeTypes';

/** A box with what it is. */
export interface OfficePartBox {
    part: OfficePart;
    box: OfficeBox;
}

/** A wall piece of a room (floor rectangle, full height). */
export interface OfficeWallPiece {
    room: string;
    box: OfficeBox;
}

/** Walking grid of a plan: blocked cells at `cell` metres. */
export interface OfficeGrid {
    cell: number;
    cols: number;
    rows: number;
    blocked: Uint8Array;
}

/**
 * Pure geometry of `OfficeFloor`: desk parts as axis-aligned boxes (rotated by
 * the facing), seat points, cut-away room walls with door gaps, benches of
 * facing desks, a walking grid and A* routes that keep clear of desks and walls
 * (8 neighbours, then string-pulled to the corners that matter). Metres, z up.
 */
export class OfficeLayout {

    public static readonly DESK_W = 1.4;
    public static readonly DESK_D = 0.7;
    public static readonly DESK_H = 0.74;
    /** How far the seat sits from the desk centre (along the facing, backwards). */
    public static readonly SEAT_OFFSET = 0.72;
    public static readonly WALL = 0.12;

    /** Unit vector the person at a desk looks along. */
    public static facingVector(f: OfficeFacing | undefined): OfficePoint {
        switch (f ?? 0) {
            case 90: return {x: 1, y: 0};
            case 180: return {x: 0, y: -1};
            case 270: return {x: -1, y: 0};
            default: return {x: 0, y: 1};
        }
    }

    /** Where the chair (and the seated person) is. */
    public static seat(d: Readonly<OfficeDesk>): OfficePoint {
        const v = OfficeLayout.facingVector(d.facing);

        return {x: d.x - v.x * OfficeLayout.SEAT_OFFSET, y: d.y - v.y * OfficeLayout.SEAT_OFFSET};
    }

    /** Desk top rectangle on the floor (x0, y0, x1, y1). */
    public static footprint(d: Readonly<OfficeDesk>): [number, number, number, number] {
        const w = d.width ?? OfficeLayout.DESK_W, dp = d.depth ?? OfficeLayout.DESK_D;
        const across = d.facing === 90 || d.facing === 270;
        const hx = (across ? dp : w) / 2, hy = (across ? w : dp) / 2;

        return [d.x - hx, d.y - hy, d.x + hx, d.y + hy];
    }

    /**
     * A desk in local coordinates (u along the desk width, v along the facing),
     * turned onto the floor. Parts: two panel legs, the top, monitor stand +
     * screen at the far edge, chair seat + back on the near side.
     */
    public static deskBoxes(d: Readonly<OfficeDesk>): OfficePartBox[] {
        const w = d.width ?? OfficeLayout.DESK_W, dp = d.depth ?? OfficeLayout.DESK_D, H = OfficeLayout.DESK_H;
        const so = OfficeLayout.SEAT_OFFSET;
        // local: [u0, u1, v0, v1, z0, z1]
        const local: Array<[OfficePart, number, number, number, number, number, number]> = [
            ['leg', -w / 2 + 0.03, -w / 2 + 0.07, -dp / 2 + 0.06, dp / 2 - 0.06, 0, H - 0.04],
            ['leg', w / 2 - 0.07, w / 2 - 0.03, -dp / 2 + 0.06, dp / 2 - 0.06, 0, H - 0.04],
            ['top', -w / 2, w / 2, -dp / 2, dp / 2, H - 0.04, H],
            ['stand', -0.05, 0.05, dp / 2 - 0.16, dp / 2 - 0.1, H, H + 0.1],
            ['monitor', -0.3, 0.3, dp / 2 - 0.14, dp / 2 - 0.1, H + 0.1, H + 0.44],
            ['seat', -0.24, 0.24, -so - 0.24, -so + 0.22, 0.4, 0.47],
            ['back', -0.22, 0.22, -so - 0.31, -so - 0.25, 0.47, 0.98]
        ];

        return local.map(([part, u0, u1, v0, v1, z0, z1]) => ({part, box: OfficeLayout.turn(d, u0, u1, v0, v1, z0, z1)}));
    }

    /** The cut-away walls of a room, split around its doors. */
    public static walls(room: Readonly<OfficeRoom>, height = 1.1): OfficeWallPiece[] {
        const t = OfficeLayout.WALL, out: OfficeWallPiece[] = [];
        const sides: Array<[OfficeSide, number]> = [['s', room.w], ['n', room.w], ['w', room.h], ['e', room.h]];

        for (const [side, len] of sides) {
            const gaps = (room.doors ?? []).filter((g) => g.side === side)
                .map((g) => [Math.max(0, g.at), Math.min(len, g.at + (g.width ?? 0.9))] as [number, number])
                .sort((a, b) => a[0] - b[0]);
            const runs: Array<[number, number]> = [];
            let s = 0;

            for (const [a, b] of gaps) {
                if (a > s) {
                    runs.push([s, a]);
                }
                s = Math.max(s, b);
            }
            if (s < len) {
                runs.push([s, len]);
            }
            for (const [a, b] of runs) {
                const box: OfficeBox = side === 's' ? {x0: room.x + a, x1: room.x + b, y0: room.y, y1: room.y + t, z0: 0, z1: height}
                    : side === 'n' ? {x0: room.x + a, x1: room.x + b, y0: room.y + room.h - t, y1: room.y + room.h, z0: 0, z1: height}
                        : side === 'w' ? {x0: room.x, x1: room.x + t, y0: room.y + a, y1: room.y + b, z0: 0, z1: height}
                            : {x0: room.x + room.w - t, x1: room.x + room.w, y0: room.y + a, y1: room.y + b, z0: 0, z1: height};

                // corners: the s/n walls own them, so w/e pieces stop short and boxes never overlap
                if (side === 'w' || side === 'e') {
                    box.y0 = Math.max(box.y0, room.y + t);
                    box.y1 = Math.min(box.y1, room.y + room.h - t);
                    if (box.y1 - box.y0 < 1e-6) {
                        continue;
                    }
                }
                out.push({room: room.id, box});
            }
        }

        return out;
    }

    /** Table (and chairs around it) of a meeting room or kitchen. */
    public static roomFurniture(room: Readonly<OfficeRoom>): OfficePartBox[] {
        if (room.kind !== 'meeting' && room.kind !== 'kitchen' && room.kind !== 'focus') {
            return [];
        }

        const cx = room.x + room.w / 2, cy = room.y + room.h / 2;
        const long = room.w >= room.h;
        const tl = Math.max(0.8, (long ? room.w : room.h) - 2.2), tw = Math.min(1.1, Math.max(0.7, (long ? room.h : room.w) - 2.0));
        const hx = (long ? tl : tw) / 2, hy = (long ? tw : tl) / 2;
        const out: OfficePartBox[] = [{part: 'table', box: {x0: cx - hx, x1: cx + hx, y0: cy - hy, y1: cy + hy, z0: 0, z1: room.kind === 'kitchen' ? 0.92 : 0.74}}];
        const per = Math.max(1, Math.round((room.seats ?? Math.max(2, Math.floor(tl / 0.7) * 2)) / 2));

        for (let i = 0; i < per; i++) {
            const f = (i + 0.5) / per * 2 - 1;

            for (const s of [-1, 1]) {
                const px = long ? cx + f * (hx - 0.3) : cx + s * (hx + 0.32);
                const py = long ? cy + s * (hy + 0.32) : cy + f * (hy - 0.3);

                out.push({part: 'seat', box: {x0: px - 0.21, x1: px + 0.21, y0: py - 0.21, y1: py + 0.21, z0: 0.4, z1: 0.47}});
            }
        }

        return out;
    }

    /** Box of a free-standing prop. */
    public static propBox(p: Readonly<OfficeProp>): OfficeBox {
        const size: Record<OfficeProp['kind'], [number, number, number]> = {
            plant: [0.5, 0.5, 1.1], sofa: [2.0, 0.85, 0.75], printer: [0.6, 0.5, 1.0], column: [0.5, 0.5, 1.4],
            locker: [1.6, 0.45, 1.6], table: [1.2, 0.8, 0.74]
        };
        const [w0, d0, h] = size[p.kind];
        const w = p.w ?? w0, d = p.h ?? d0;

        return {x0: p.x - w / 2, x1: p.x + w / 2, y0: p.y - d / 2, y1: p.y + d / 2, z0: 0, z1: h};
    }

    /**
     * A bench of `count` desks side by side along x starting at (x, y); with
     * `facing` a second row opposite (looking −y) behind it. Ids are
     * `${prefix}${n}`, front row first.
     */
    public static bench(prefix: string, x: number, y: number, count: number,
        options: {zone?: string; facing?: boolean; start?: number; kind?: OfficeDesk['kind']; gap?: number} = {}): OfficeDesk[] {
        const out: OfficeDesk[] = [];
        const step = OfficeLayout.DESK_W + (options.gap ?? 0);
        let n = options.start ?? 1;

        for (let i = 0; i < count; i++) {
            out.push({id: `${prefix}${n++}`, x: x + i * step + OfficeLayout.DESK_W / 2, y, facing: 0,
                ...(options.zone !== undefined ? {zone: options.zone} : {}), ...(options.kind !== undefined ? {kind: options.kind} : {})});
        }
        if (options.facing !== false) {
            for (let i = 0; i < count; i++) {
                out.push({id: `${prefix}${n++}`, x: x + i * step + OfficeLayout.DESK_W / 2, y: y + OfficeLayout.DESK_D, facing: 180,
                    ...(options.zone !== undefined ? {zone: options.zone} : {}), ...(options.kind !== undefined ? {kind: options.kind} : {})});
            }
        }

        return out;
    }

    /** Zone id under a floor point (the last listed wins), or null. */
    public static zoneAt(plan: Readonly<OfficePlan>, p: OfficePoint): string | null {
        let hit: string | null = null;

        for (const z of plan.zones ?? []) {
            if (p.x >= z.x && p.x <= z.x + z.w && p.y >= z.y && p.y <= z.y + z.h) {
                hit = z.id;
            }
        }

        return hit;
    }

    /** Room id under a floor point, or null. */
    public static roomAt(plan: Readonly<OfficePlan>, p: OfficePoint): string | null {
        for (const r of plan.rooms ?? []) {
            if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) {
                return r.id;
            }
        }

        return null;
    }

    /** Desk whose top or chair covers a floor point, or null. */
    public static deskAt(plan: Readonly<OfficePlan>, p: OfficePoint): string | null {
        for (const d of plan.desks) {
            const [x0, y0, x1, y1] = OfficeLayout.footprint(d);
            const s = OfficeLayout.seat(d);

            if ((p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) || Math.hypot(p.x - s.x, p.y - s.y) < 0.3) {
                return d.id;
            }
        }

        return null;
    }

    // ── walking ──

    /** Blocked cells: desk tops, walls, props and room furniture, grown by `clearance`; the floor edge is blocked too. */
    public static grid(plan: Readonly<OfficePlan>, cell = 0.25, clearance = 0.18): OfficeGrid {
        const cols = Math.max(1, Math.ceil(plan.width / cell)), rows = Math.max(1, Math.ceil(plan.depth / cell));
        const blocked = new Uint8Array(cols * rows);
        const mark = (x0: number, y0: number, x1: number, y1: number): void => {
            const c0 = Math.max(0, Math.floor((x0 - clearance) / cell)), c1 = Math.min(cols - 1, Math.floor((x1 + clearance) / cell));
            const r0 = Math.max(0, Math.floor((y0 - clearance) / cell)), r1 = Math.min(rows - 1, Math.floor((y1 + clearance) / cell));

            for (let r = r0; r <= r1; r++) {
                for (let c = c0; c <= c1; c++) {
                    blocked[r * cols + c] = 1;
                }
            }
        };

        for (const d of plan.desks) {
            const [x0, y0, x1, y1] = OfficeLayout.footprint(d);

            mark(x0, y0, x1, y1);
        }
        for (const room of plan.rooms ?? []) {
            for (const w of OfficeLayout.walls(room)) {
                mark(w.box.x0, w.box.y0, w.box.x1, w.box.y1);
            }
            for (const f of OfficeLayout.roomFurniture(room)) {
                if (f.part === 'table') {
                    mark(f.box.x0, f.box.y0, f.box.x1, f.box.y1);
                }
            }
        }
        for (const p of plan.props ?? []) {
            const b = OfficeLayout.propBox(p);

            mark(b.x0, b.y0, b.x1, b.y1);
        }
        for (let c = 0; c < cols; c++) {
            blocked[c] = 1;
            blocked[(rows - 1) * cols + c] = 1;
        }
        for (let r = 0; r < rows; r++) {
            blocked[r * cols] = 1;
            blocked[r * cols + cols - 1] = 1;
        }

        return {cell, cols, rows, blocked};
    }

    /**
     * Walking route from `a` to `b` (A* on the grid, 8 neighbours without
     * cutting blocked corners, then string-pulled). Starts / ends inside a
     * blocked cell walk out to the nearest free one first. Returns the corner
     * points including both ends; a straight line when no route exists.
     */
    public static route(g: Readonly<OfficeGrid>, a: OfficePoint, b: OfficePoint): OfficePoint[] {
        const {cols, rows, cell, blocked} = g;
        const idx = (p: OfficePoint): number => {
            const c = Math.max(0, Math.min(cols - 1, Math.floor(p.x / cell))), r = Math.max(0, Math.min(rows - 1, Math.floor(p.y / cell)));

            return r * cols + c;
        };
        const s = OfficeLayout.nearestFree(g, idx(a)), t = OfficeLayout.nearestFree(g, idx(b));

        if (s < 0 || t < 0) {
            return [{...a}, {...b}];
        }

        const n = cols * rows;
        const gScore = new Float64Array(n).fill(Infinity);
        const from = new Int32Array(n).fill(-1);
        const closed = new Uint8Array(n);
        const tc = t % cols, tr = Math.floor(t / cols);
        const h = (i: number): number => {
            const dx = Math.abs(i % cols - tc), dy = Math.abs(Math.floor(i / cols) - tr);

            return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
        };
        const heap = new OfficeHeap();

        gScore[s] = 0;
        heap.push(s, h(s));
        while (heap.size > 0) {
            const i = heap.pop();

            if (closed[i]) {
                continue;
            }
            if (i === t) {
                break;
            }
            closed[i] = 1;

            const c = i % cols, r = Math.floor(i / cols);

            for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                    if (dx === 0 && dy === 0) {
                        continue;
                    }

                    const nc = c + dx, nr = r + dy;

                    if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) {
                        continue;
                    }

                    const j = nr * cols + nc;

                    if (blocked[j] || closed[j]) {
                        continue;
                    }
                    if (dx !== 0 && dy !== 0 && (blocked[r * cols + nc] || blocked[nr * cols + c])) {
                        continue;
                    }

                    const ng = gScore[i]! + (dx !== 0 && dy !== 0 ? Math.SQRT2 : 1);

                    if (ng < gScore[j]!) {
                        gScore[j] = ng;
                        from[j] = i;
                        heap.push(j, ng + h(j));
                    }
                }
            }
        }
        if (s !== t && from[t] === -1) {
            return [{...a}, {...b}];
        }

        const cells: number[] = [];

        for (let i = t; i !== -1; i = i === s ? -1 : from[i]!) {
            cells.push(i);
        }
        cells.reverse();

        const centre = (i: number): OfficePoint => ({x: (i % cols + 0.5) * cell, y: (Math.floor(i / cols) + 0.5) * cell});
        const pts: OfficePoint[] = [{...a}, ...cells.map(centre), {...b}];

        return OfficeLayout.pull(g, pts);
    }

    /** Length of a polyline. */
    public static pathLength(pts: ReadonlyArray<OfficePoint>): number {
        let L = 0;

        for (let i = 1; i < pts.length; i++) {
            L += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
        }

        return L;
    }

    /** Point at distance `d` along a polyline (clamped) and the heading there (radians, atan2(dy, dx)). */
    public static along(pts: ReadonlyArray<OfficePoint>, d: number): OfficePoint & {heading: number} {
        if (pts.length === 0) {
            return {x: 0, y: 0, heading: 0};
        }

        let left = Math.max(0, d);

        for (let i = 1; i < pts.length; i++) {
            const a = pts[i - 1]!, b = pts[i]!, L = Math.hypot(b.x - a.x, b.y - a.y);

            if (left <= L || i === pts.length - 1) {
                const f = L > 0 ? Math.min(1, left / L) : 1;

                return {x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, heading: Math.atan2(b.y - a.y, b.x - a.x)};
            }
            left -= L;
        }

        return {...pts[0]!, heading: 0};
    }

    /** Floor extent of everything in the plan. */
    public static bounds(plan: Readonly<OfficePlan>): {x0: number; y0: number; x1: number; y1: number} {
        return {x0: 0, y0: 0, x1: plan.width, y1: plan.depth};
    }

    /** True when the straight line a → b crosses no blocked cell (sampled at a quarter cell). */
    public static clear(g: Readonly<OfficeGrid>, a: OfficePoint, b: OfficePoint): boolean {
        const L = Math.hypot(b.x - a.x, b.y - a.y), steps = Math.max(1, Math.ceil(L / (g.cell / 4)));

        for (let k = 0; k <= steps; k++) {
            const x = a.x + (b.x - a.x) * k / steps, y = a.y + (b.y - a.y) * k / steps;
            const c = Math.floor(x / g.cell), r = Math.floor(y / g.cell);

            if (c >= 0 && r >= 0 && c < g.cols && r < g.rows && g.blocked[r * g.cols + c]) {
                return false;
            }
        }

        return true;
    }

    private static pull(g: Readonly<OfficeGrid>, pts: OfficePoint[]): OfficePoint[] {
        if (pts.length <= 2) {
            return pts;
        }

        // the ends may sit in blocked cells (a seat beside a desk): keep the first / last hop as is
        const out: OfficePoint[] = [pts[0]!, pts[1]!];
        let i = 1;

        while (i < pts.length - 2) {
            let j = pts.length - 2;

            while (j > i + 1 && !OfficeLayout.clear(g, pts[i]!, pts[j]!)) {
                j--;
            }
            out.push(pts[j]!);
            i = j;
        }
        out.push(pts[pts.length - 1]!);

        return out.filter((p, k) => k === 0 || Math.hypot(p.x - out[k - 1]!.x, p.y - out[k - 1]!.y) > 1e-6);
    }

    private static nearestFree(g: Readonly<OfficeGrid>, start: number): number {
        if (!g.blocked[start]) {
            return start;
        }

        const seen = new Uint8Array(g.cols * g.rows);
        const queue = [start];

        seen[start] = 1;
        for (let q = 0; q < queue.length; q++) {
            const i = queue[q]!, c = i % g.cols, r = Math.floor(i / g.cols);

            if (!g.blocked[i]) {
                return i;
            }
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
                const nc = c + dx, nr = r + dy;

                if (nc >= 0 && nr >= 0 && nc < g.cols && nr < g.rows && !seen[nr * g.cols + nc]) {
                    seen[nr * g.cols + nc] = 1;
                    queue.push(nr * g.cols + nc);
                }
            }
        }

        return -1;
    }

    private static turn(d: Readonly<OfficeDesk>, u0: number, u1: number, v0: number, v1: number, z0: number, z1: number): OfficeBox {
        // u = right of the facing direction, v = the facing direction
        const f = OfficeLayout.facingVector(d.facing);
        const r = {x: f.y, y: -f.x};
        const xs = [u0, u1].flatMap((u) => [v0, v1].map((v) => d.x + r.x * u + f.x * v));
        const ys = [u0, u1].flatMap((u) => [v0, v1].map((v) => d.y + r.y * u + f.y * v));

        return {x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), z0, z1};
    }

}

/** Binary min-heap of (index, priority) for the A*. */
class OfficeHeap {

    private readonly ids: number[] = [];
    private readonly keys: number[] = [];

    public get size(): number {
        return this.ids.length;
    }

    public push(id: number, key: number): void {
        let i = this.ids.length;

        this.ids.push(id);
        this.keys.push(key);
        while (i > 0) {
            const p = (i - 1) >> 1;

            if (this.keys[p]! <= key) {
                break;
            }
            this.ids[i] = this.ids[p]!;
            this.keys[i] = this.keys[p]!;
            i = p;
        }
        this.ids[i] = id;
        this.keys[i] = key;
    }

    public pop(): number {
        const top = this.ids[0]!;
        const lastId = this.ids.pop()!, lastKey = this.keys.pop()!;
        const n = this.ids.length;

        if (n > 0) {
            let i = 0;

            for (;;) {
                const l = i * 2 + 1, r = l + 1;
                let m = i, mk = lastKey;

                if (l < n && this.keys[l]! < mk) {
                    m = l;
                    mk = this.keys[l]!;
                }
                if (r < n && this.keys[r]! < mk) {
                    m = r;
                }
                if (m === i) {
                    break;
                }
                this.ids[i] = this.ids[m]!;
                this.keys[i] = this.keys[m]!;
                i = m;
            }
            this.ids[i] = lastId;
            this.keys[i] = lastKey;
        }

        return top;
    }

}
