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

/** One drawn piece of a prop: a box, an upright cylinder (inscribed in the box), a leaf tuft or a flat rug. */
export interface OfficePropPart {
    shape: 'box' | 'cylinder' | 'leaves' | 'rug';
    box: OfficeBox;
    /** Colour role: the renderer maps it to a theme colour or the prop's `color`. */
    role: 'main' | 'cushion' | 'wood' | 'metal' | 'pot' | 'leaf' | 'shade' | 'book' | 'seat' | 'dark';
    /** Index within the role (book colours, leaf seeds). */
    n?: number;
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

    /** Default footprint (w, d) and height of a prop kind. */
    public static propSize(kind: OfficeProp['kind']): [number, number, number] {
        const size: Record<OfficeProp['kind'], [number, number, number]> = {
            plant: [0.5, 0.5, 1.1], sofa: [2.2, 0.9, 0.82], printer: [0.6, 0.5, 1.0], column: [0.5, 0.5, 1.4],
            locker: [1.6, 0.45, 1.6], table: [1.2, 0.8, 0.74], lamp: [0.44, 0.44, 1.7], shelf: [1.6, 0.4, 1.05],
            pouf: [0.6, 0.6, 0.4], coffee: [0.8, 0.8, 0.42], meeting: [3.2, 1.1, 0.74], rug: [3, 2, 0.01]
        };

        return size[kind];
    }

    /** Box of a free-standing prop (meeting: table and chairs). */
    public static propBox(p: Readonly<OfficeProp>): OfficeBox {
        const [w0, d0, h0] = OfficeLayout.propSize(p.kind);
        const across = p.facing === 90 || p.facing === 270;
        let w = p.w ?? (across ? d0 : w0), d = p.h ?? (across ? w0 : d0);
        let h = h0 * (p.kind === 'plant' ? p.size ?? 1 : 1);

        if (p.kind === 'meeting') {
            w += 1.3;
            d += 1.3;
            h = 0.98;
        }

        return {x0: p.x - w / 2, x1: p.x + w / 2, y0: p.y - d / 2, y1: p.y + d / 2, z0: 0, z1: h};
    }

    /**
     * The pieces a prop is drawn from, in drawing order for a view from above
     * (low first). Sofas and shelves turn with `facing` (the side people use).
     */
    public static propParts(p: Readonly<OfficeProp>): OfficePropPart[] {
        const b = OfficeLayout.propBox(p);
        const {x0, x1, y0, y1} = b;
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        const box = (bx0: number, bx1: number, by0: number, by1: number, z0: number, z1: number): OfficeBox => ({x0: bx0, x1: bx1, y0: by0, y1: by1, z0, z1});
        const cyl = (r: number, z0: number, z1: number, x = cx, y = cy): OfficeBox => box(x - r, x + r, y - r, y + r, z0, z1);
        // local frame for facing props: u along the width, v towards the front
        const f = OfficeLayout.facingVector(p.facing);
        const along = Math.abs(f.y) > 0 ? x1 - x0 : y1 - y0, depth = Math.abs(f.y) > 0 ? y1 - y0 : x1 - x0;
        const local = (u0: number, u1: number, v0: number, v1: number, z0: number, z1: number): OfficeBox => {
            const r = {x: f.y, y: -f.x};
            const xs = [u0, u1].flatMap((u) => [v0, v1].map((v) => cx + r.x * u + f.x * v));
            const ys = [u0, u1].flatMap((u) => [v0, v1].map((v) => cy + r.y * u + f.y * v));

            return box(Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), z0, z1);
        };

        switch (p.kind) {
            case 'plant': {
                const s = p.size ?? 1, r = 0.17 * s;

                return [{shape: 'cylinder', role: 'pot', box: cyl(r, 0, 0.34 * s)},
                    {shape: 'leaves', role: 'leaf', box: box(cx - 0.45 * s, cx + 0.45 * s, cy - 0.45 * s, cy + 0.45 * s, 0.3 * s, 1.1 * s), n: Math.round(cx * 7 + cy * 13)}];
            }
            case 'sofa': {
                const hw = along / 2, hd = depth / 2;

                return [
                    {shape: 'box', role: 'main', box: local(-hw, hw, -hd, hd, 0.08, 0.42)},
                    {shape: 'box', role: 'main', box: local(-hw, hw, -hd, -hd + 0.24, 0.42, 0.82)},
                    {shape: 'box', role: 'main', box: local(-hw, -hw + 0.2, -hd + 0.24, hd, 0.42, 0.6)},
                    {shape: 'box', role: 'main', box: local(hw - 0.2, hw, -hd + 0.24, hd, 0.42, 0.6)},
                    {shape: 'box', role: 'cushion', box: local(-hw + 0.3, -hw + 0.62, -hd + 0.26, -hd + 0.38, 0.5, 0.78), n: 0},
                    {shape: 'box', role: 'cushion', box: local(hw - 0.62, hw - 0.3, -hd + 0.26, -hd + 0.38, 0.5, 0.78), n: 1}
                ];
            }
            case 'lamp':
                return [{shape: 'cylinder', role: 'dark', box: cyl(0.15, 0, 0.03)}, {shape: 'box', role: 'dark', box: cyl(0.02, 0.03, 1.38)},
                    {shape: 'cylinder', role: 'shade', box: cyl(0.21, 1.34, 1.7)}];
            case 'shelf': {
                const hw = along / 2, hd = depth / 2, H = 1.05;
                const out: OfficePropPart[] = [
                    {shape: 'box', role: 'wood', box: local(-hw, hw, -hd, -hd + 0.03, 0, H)},
                    {shape: 'box', role: 'wood', box: local(-hw, -hw + 0.04, -hd + 0.03, hd, 0, H)},
                    {shape: 'box', role: 'wood', box: local(hw - 0.04, hw, -hd + 0.03, hd, 0, H)},
                    {shape: 'box', role: 'wood', box: local(-hw + 0.04, hw - 0.04, -hd + 0.03, hd, 0, 0.06)},
                    {shape: 'box', role: 'wood', box: local(-hw + 0.04, hw - 0.04, -hd + 0.03, hd, H / 2 - 0.02, H / 2 + 0.02)}
                ];
                let n = 0;

                for (const [z0, z1] of [[0.06, H / 2 - 0.02], [H / 2 + 0.02, H - 0.04]] as const) {
                    for (let u = -hw + 0.1; u < hw - 0.2; u += 0.2 + (n % 3) * 0.04) {
                        const tall = (z1 - z0) * (0.62 + ((n * 37) % 30) / 100);

                        out.push({shape: 'box', role: 'book', n: n++, box: local(u, u + 0.08 + (n % 2) * 0.03, -hd + 0.06, hd - 0.06, z0, z0 + tall)});
                    }
                }
                out.push({shape: 'box', role: 'wood', box: local(-hw, hw, -hd, hd, H - 0.04, H)});

                return out;
            }
            case 'pouf':
                return [{shape: 'cylinder', role: 'main', box: cyl((x1 - x0) / 2, 0, 0.4)}];
            case 'coffee':
                return [{shape: 'cylinder', role: 'metal', box: cyl(0.05, 0, 0.38)}, {shape: 'cylinder', role: 'main', box: cyl((x1 - x0) / 2, 0.38, 0.42)}];
            case 'table':
                return [
                    {shape: 'box', role: 'metal', box: box(x0 + 0.06, x0 + 0.12, y0 + 0.1, y1 - 0.1, 0, 0.7)},
                    {shape: 'box', role: 'metal', box: box(x1 - 0.12, x1 - 0.06, y0 + 0.1, y1 - 0.1, 0, 0.7)},
                    {shape: 'box', role: 'main', box: box(x0, x1, y0, y1, 0.7, 0.74)}
                ];
            case 'meeting': {
                const [w0, d0] = OfficeLayout.propSize('meeting');
                const across = p.facing === 90 || p.facing === 270;
                const tw = p.w ?? (across ? d0 : w0), td = p.h ?? (across ? w0 : d0);
                const out: OfficePropPart[] = [
                    {shape: 'box', role: 'metal', box: box(cx - tw / 2 + 0.3, cx - tw / 2 + 0.4, cy - 0.05, cy + 0.05, 0, 0.7)},
                    {shape: 'box', role: 'metal', box: box(cx + tw / 2 - 0.4, cx + tw / 2 - 0.3, cy - 0.05, cy + 0.05, 0, 0.7)},
                    {shape: 'box', role: 'main', box: box(cx - tw / 2, cx + tw / 2, cy - td / 2, cy + td / 2, 0.7, 0.75)}
                ];
                const long = tw >= td, len = long ? tw : td, n = Math.max(1, Math.floor((len - 0.2) / 0.75));

                for (let i = 0; i < n; i++) {
                    const t = (i + 0.5) / n * (len - 0.4) - (len - 0.4) / 2;

                    for (const s of [-1, 1]) {
                        const sx = long ? cx + t : cx + s * (tw / 2 + 0.38), sy = long ? cy + s * (td / 2 + 0.38) : cy + t;
                        const bx = long ? sx : sx + s * 0.24, by = long ? sy + s * 0.24 : sy;

                        out.push({shape: 'box', role: 'seat', box: box(sx - 0.21, sx + 0.21, sy - 0.21, sy + 0.21, 0.4, 0.47)});
                        out.push({shape: 'box', role: 'seat', box: long ? box(bx - 0.2, bx + 0.2, by - 0.03, by + 0.03, 0.47, 0.9)
                            : box(bx - 0.03, bx + 0.03, by - 0.2, by + 0.2, 0.47, 0.9)});
                    }
                }

                return out;
            }
            case 'rug':
                return [{shape: 'rug', role: 'main', box: box(x0, x1, y0, y1, 0, 0.004)}];
            default:
                return [{shape: 'box', role: p.kind === 'printer' ? 'dark' : 'wood', box: b}];
        }
    }

    /** Box of an outer wall on one side (outside the floor rectangle; n/s walls own the corners). */
    public static outerWall(plan: Readonly<OfficePlan>, side: OfficeSide): OfficeBox {
        const t = plan.outerWalls?.thickness ?? 0.18, H = plan.outerWalls?.height ?? 2.6, W = plan.width, D = plan.depth;

        switch (side) {
            case 'n': return {x0: -t, x1: W + t, y0: D, y1: D + t, z0: -0.25, z1: H};
            case 's': return {x0: -t, x1: W + t, y0: -t, y1: 0, z0: -0.25, z1: H};
            case 'w': return {x0: -t, x1: 0, y0: 0, y1: D, z0: -0.25, z1: H};
            default: return {x0: W, x1: W + t, y0: 0, y1: D, z0: -0.25, z1: H};
        }
    }

    /** True when the camera at `eye` (floor coords) looks at the inside of that outer wall, so it stays drawn. */
    public static wallFacesEye(plan: Readonly<OfficePlan>, side: OfficeSide, eye: Readonly<OfficePoint>): boolean {
        switch (side) {
            case 'n': return eye.y < plan.depth;
            case 's': return eye.y > 0;
            case 'w': return eye.x > 0;
            default: return eye.x < plan.width;
        }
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
            if (p.kind === 'rug') {
                continue;
            }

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
