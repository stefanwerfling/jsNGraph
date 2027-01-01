import type { PanelData } from './PanelTypes';

export interface PanelPoint {
    x: number;
    y: number;
}

export interface PanelRect {
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface PanelTerminalBox extends PanelPoint {
    /** Where the wire leaves the terminal: up / down into a duct, left / right out of a device. */
    side: 'top' | 'bottom' | 'left' | 'right';
}

export interface PanelModuleBox extends PanelRect {
    id: string;
    rail: number;
    terminals: Map<string, PanelTerminalBox>;
}

export interface PanelDeviceBox extends PanelRect {
    id: string;
    side: 'left' | 'right';
    terminals: Map<string, PanelTerminalBox>;
}

export interface PanelDuct extends PanelRect {
    orientation: 'h' | 'v';
    lanes: number;
}

export interface PanelLayoutOptions {
    /** Width of one module unit in px (default 34). */
    unit?: number;
    /** Module height (default 118). */
    moduleHeight?: number;
    /** Distance between wires in a duct (default 5). */
    lane?: number;
    /** Smallest duct size (default 26). */
    minDuct?: number;
    /** Width of a field-device box (default 104). */
    deviceWidth?: number;
    /** Gap between the device columns and the enclosure (default 96). */
    deviceGap?: number;
}

export interface PanelLayoutResult {
    width: number;
    height: number;
    enclosure: PanelRect;
    /** DIN rails (the metal strip behind each module row). */
    rails: PanelRect[];
    ducts: PanelDuct[];
    modules: Map<string, PanelModuleBox>;
    devices: Map<string, PanelDeviceBox>;
    /** Orthogonal wire paths by wire id. */
    routes: Map<string, PanelPoint[]>;
    /** Wires whose ends were not found. */
    unresolved: string[];
}

interface End {
    ref: string;
    module: boolean;
    /** Module: duct index (0 = above rail 0). */
    duct: number;
    /** Module: x relative to the inner area. */
    x: number;
    side: 'left' | 'right';
    box: PanelTerminalBox | null;
}

interface Plan {
    id: string;
    a: End;
    b: End;
    /** Duct segments: horizontal (duct index, interval) and vertical (side, interval later). */
    hSegs: Array<{duct: number; from: number; to: number; lane: number; end: 'a' | 'b' | 'both'}>;
    vSide: 'left' | 'right' | null;
    vSide2: 'left' | 'right' | null;
    vLane: number;
    vLane2: number;
}

/**
 * Pure part of `PanelBoard`: an enclosure with DIN rails, modules packed left
 * to right per rail, wire ducts above / below every rail and at both sides,
 * field devices in a column left and right of the enclosure, and every wire
 * routed orthogonally through the ducts — from a module terminal straight
 * into the duct it faces, along that duct, if needed down a side duct into
 * another duct or out to a device. Each wire gets its own lane in every duct
 * it uses (greedy interval colouring), and the ducts grow with their lanes.
 */
export class PanelLayout {

    public static place(data: Readonly<PanelData>, options: PanelLayoutOptions = {}): PanelLayoutResult {
        const U = options.unit ?? 34;
        const MH = options.moduleHeight ?? 118;
        const LANE = options.lane ?? 5;
        const MIN_DUCT = options.minDuct ?? 26;
        const DW = options.deviceWidth ?? 104;
        const DGAP = options.deviceGap ?? 96;
        const GAP = 2;
        const PAD = 14;
        const railCount = Math.max(data.rails ?? 0, ...data.modules.map((m) => m.rail + 1), 1);

        // 1. Module x (relative to the inner area) and terminal x.
        const railX = new Array<number>(railCount).fill(0);
        const relX = new Map<string, number>();
        for (const m of data.modules) {
            const r = Math.max(0, Math.min(railCount - 1, Math.floor(m.rail)));
            relX.set(m.id, railX[r]!);
            railX[r]! += (Math.max(1, m.width) * U) + GAP;
        }
        const innerW = Math.max(U * 6, ...railX.map((x) => x - GAP));
        const moduleById = new Map(data.modules.map((m) => [m.id, m]));
        const deviceById = new Map(data.devices.map((d) => [d.id, d]));
        const termX = (moduleId: string, name: string): {x: number; side: 'top' | 'bottom'} | null => {
            const m = moduleById.get(moduleId);
            if (m === undefined) {
                return null;
            }
            const w = Math.max(1, m.width) * U;
            const x0 = relX.get(moduleId)!;
            for (const side of ['top', 'bottom'] as const) {
                const list = m[side] ?? [];
                const i = list.indexOf(name);
                if (i >= 0) {
                    return {x: x0 + (((i + 0.5) * w) / list.length), side};
                }
            }

            return null;
        };

        // 2. Ends and plans.
        const unresolved: string[] = [];
        const plans: Plan[] = [];
        const endOf = (ref: string): End | null => {
            const cut = ref.lastIndexOf(':');
            if (cut <= 0) {
                return null;
            }
            const owner = ref.slice(0, cut);
            const name = ref.slice(cut + 1);
            const m = moduleById.get(owner);
            if (m !== undefined) {
                const t = termX(owner, name);
                if (t === null) {
                    return null;
                }
                const r = Math.max(0, Math.min(railCount - 1, Math.floor(m.rail)));

                return {ref, module: true, duct: t.side === 'top' ? r : r + 1, x: t.x, side: t.x < innerW / 2 ? 'left' : 'right', box: null};
            }
            const d = deviceById.get(owner);
            if (d !== undefined && d.terminals.includes(name)) {
                return {ref, module: false, duct: -1, x: d.side === 'left' ? -Infinity : Infinity, side: d.side, box: null};
            }

            return null;
        };

        for (const w of data.wires) {
            const a = endOf(w.from);
            const b = endOf(w.to);
            if (a === null || b === null) {
                unresolved.push(w.id);
                continue;
            }
            const plan: Plan = {id: w.id, a, b, hSegs: [], vSide: null, vSide2: null, vLane: 0, vLane2: 0};
            if (a.module && b.module) {
                if (a.duct === b.duct) {
                    plan.hSegs.push({duct: a.duct, from: Math.min(a.x, b.x), to: Math.max(a.x, b.x), lane: 0, end: 'both'});
                } else {
                    const side = ((a.x + b.x) / 2) < innerW / 2 ? 'left' : 'right';
                    const edge = side === 'left' ? -Infinity : Infinity;
                    plan.vSide = side;
                    plan.hSegs.push({duct: a.duct, from: Math.min(a.x, edge), to: Math.max(a.x, edge), lane: 0, end: 'a'});
                    plan.hSegs.push({duct: b.duct, from: Math.min(b.x, edge), to: Math.max(b.x, edge), lane: 0, end: 'b'});
                }
            } else if (a.module !== b.module) {
                const m = a.module ? a : b;
                const d = a.module ? b : a;
                const edge = d.side === 'left' ? -Infinity : Infinity;
                plan.vSide = d.side;
                plan.hSegs.push({duct: m.duct, from: Math.min(m.x, edge), to: Math.max(m.x, edge), lane: 0, end: a.module ? 'a' : 'b'});
            } else if (a.side === b.side) {
                plan.vSide = a.side;
            } else {
                // Across: down the one side, along the bottom duct, up the other.
                plan.vSide = a.side;
                plan.vSide2 = b.side;
                plan.hSegs.push({duct: railCount, from: -Infinity, to: Infinity, lane: 0, end: 'both'});
            }
            plans.push(plan);
        }

        // 3. Horizontal lanes per duct → duct heights → rail y.
        const hLanes = new Array<number>(railCount + 1).fill(0);
        for (let k = 0; k <= railCount; k++) {
            const segs = plans.flatMap((p) => p.hSegs.filter((s) => s.duct === k));
            hLanes[k] = PanelLayout.colour(segs.map((s) => ({from: s.from, to: s.to, set: (lane: number) => {
                s.lane = lane;
            }})), U * 0.35);
        }
        const ductH = hLanes.map((n) => Math.max(MIN_DUCT, (n * LANE) + 10));
        const top = 44;
        const ductY: number[] = [];
        const railY: number[] = [];
        let y = top + PAD;
        for (let k = 0; k <= railCount; k++) {
            ductY.push(y);
            y += ductH[k]!;
            if (k < railCount) {
                y += 8;
                railY.push(y);
                y += MH + 8;
            }
        }
        const innerBottom = y;
        const enclosureY = top;
        const enclosureH = (innerBottom + PAD) - top;

        // 4. Devices: spread down their column.
        const devices = new Map<string, PanelDeviceBox>();
        const columns: Record<'left' | 'right', typeof data.devices> = {left: [], right: []};
        for (const d of data.devices) {
            columns[d.side].push(d);
        }
        const devTerm = new Map<string, PanelTerminalBox>();
        const DTS = 16;
        for (const side of ['left', 'right'] as const) {
            const list = columns[side];
            const heights = list.map((d) => Math.max(46, 26 + (d.terminals.length * DTS)));
            const total = heights.reduce((s, h) => s + h, 0);
            const gap = list.length > 0 ? Math.max(10, (enclosureH - total) / (list.length + 1)) : 0;
            let dy = enclosureY + gap;
            if (total + (gap * (list.length + 1)) > enclosureH) {
                dy = enclosureY + ((enclosureH - (total + (gap * (list.length - 1)))) / 2);
            }
            list.forEach((d, i) => {
                const h = heights[i]!;
                devices.set(d.id, {id: d.id, side, x: 0, y: dy, w: DW, h, terminals: new Map()});
                d.terminals.forEach((t, j) => {
                    const ty = dy + 22 + ((j + 0.5) * DTS) + ((h - 26 - (d.terminals.length * DTS)) / 2);
                    devTerm.set(`${d.id}:${t}`, {x: 0, y: ty, side: side === 'left' ? 'right' : 'left'});
                });
                dy += h + gap;
            });
        }

        // 5. Vertical lanes per side duct (y of the ends).
        const laneY = (duct: number, lane: number): number => ductY[duct]! + 7 + (lane * LANE);
        const vSegs: Record<'left' | 'right', Array<{from: number; to: number; set: (lane: number) => void}>> = {left: [], right: []};
        const endY = (p: Plan, e: End, which: 'a' | 'b'): number => {
            if (!e.module) {
                return devTerm.get(e.ref)!.y;
            }
            const seg = p.hSegs.find((s) => s.end === which || s.end === 'both')!;

            return laneY(seg.duct, seg.lane);
        };
        for (const p of plans) {
            if (p.vSide === null) {
                continue;
            }
            if (p.vSide2 === null) {
                const y1 = endY(p, p.a, 'a');
                const y2 = endY(p, p.b, 'b');
                vSegs[p.vSide].push({from: Math.min(y1, y2), to: Math.max(y1, y2), set: (lane) => {
                    p.vLane = lane;
                }});
            } else {
                const yb = laneY(railCount, p.hSegs[0]!.lane);
                const ya = devTerm.get(p.a.ref)!.y;
                const yc = devTerm.get(p.b.ref)!.y;
                vSegs[p.vSide].push({from: Math.min(ya, yb), to: Math.max(ya, yb), set: (lane) => {
                    p.vLane = lane;
                }});
                vSegs[p.vSide2].push({from: Math.min(yc, yb), to: Math.max(yc, yb), set: (lane) => {
                    p.vLane2 = lane;
                }});
            }
        }
        const vLanes = {left: PanelLayout.colour(vSegs.left, 6), right: PanelLayout.colour(vSegs.right, 6)};
        const ductW = {left: Math.max(MIN_DUCT, (vLanes.left * LANE) + 10), right: Math.max(MIN_DUCT, (vLanes.right * LANE) + 10)};

        // 6. Absolute x.
        const encX = DW + DGAP;
        const leftDuctX = encX + PAD;
        const innerX = leftDuctX + ductW.left + 10;
        const rightDuctX = innerX + innerW + 10;
        const encW = (rightDuctX + ductW.right + PAD) - encX;
        const width = encX + encW + DGAP + DW;
        const enclosure: PanelRect = {x: encX, y: enclosureY, w: encW, h: enclosureH};

        for (const dev of devices.values()) {
            dev.x = dev.side === 'left' ? 0 : width - DW;
        }
        for (const [ref, t] of devTerm) {
            const dev = devices.get(ref.slice(0, ref.lastIndexOf(':')))!;
            t.x = dev.side === 'left' ? dev.x + dev.w : dev.x;
            dev.terminals.set(ref.slice(ref.lastIndexOf(':') + 1), t);
        }

        const modules = new Map<string, PanelModuleBox>();
        for (const m of data.modules) {
            const r = Math.max(0, Math.min(railCount - 1, Math.floor(m.rail)));
            const box: PanelModuleBox = {id: m.id, rail: r, x: innerX + relX.get(m.id)!, y: railY[r]!, w: Math.max(1, m.width) * U, h: MH, terminals: new Map()};
            for (const side of ['top', 'bottom'] as const) {
                for (const name of m[side] ?? []) {
                    const t = termX(m.id, name)!;
                    box.terminals.set(name, {x: innerX + t.x, y: side === 'top' ? box.y + 13 : box.y + MH - 13, side});
                }
            }
            modules.set(m.id, box);
        }

        const ducts: PanelDuct[] = [];
        for (let k = 0; k <= railCount; k++) {
            ducts.push({orientation: 'h', x: leftDuctX, y: ductY[k]!, w: (rightDuctX + ductW.right) - leftDuctX, h: ductH[k]!, lanes: hLanes[k]!});
        }
        ducts.push({orientation: 'v', x: leftDuctX, y: ductY[0]!, w: ductW.left, h: (ductY[railCount]! + ductH[railCount]!) - ductY[0]!, lanes: vLanes.left});
        ducts.push({orientation: 'v', x: rightDuctX, y: ductY[0]!, w: ductW.right, h: (ductY[railCount]! + ductH[railCount]!) - ductY[0]!, lanes: vLanes.right});
        const rails = railY.map((ry) => ({x: innerX - 6, y: ry + (MH / 2) - 9, w: innerW + 12, h: 18}));

        // 7. Polylines.
        const vx = (side: 'left' | 'right', lane: number): number => (side === 'left'
            ? leftDuctX + ductW.left - 7 - (lane * LANE)
            : rightDuctX + 7 + (lane * LANE));
        const termOf = (e: End): PanelTerminalBox => {
            if (!e.module) {
                return devTerm.get(e.ref)!;
            }
            const cut = e.ref.lastIndexOf(':');

            return modules.get(e.ref.slice(0, cut))!.terminals.get(e.ref.slice(cut + 1))!;
        };
        const routes = new Map<string, PanelPoint[]>();
        for (const p of plans) {
            const ta = termOf(p.a);
            const tb = termOf(p.b);
            const pts: PanelPoint[] = [{x: ta.x, y: ta.y}];
            if (p.a.module && p.b.module && p.vSide === null) {
                const ly = laneY(p.hSegs[0]!.duct, p.hSegs[0]!.lane);
                pts.push({x: ta.x, y: ly}, {x: tb.x, y: ly});
            } else if (p.a.module && p.b.module) {
                const sa = p.hSegs.find((s) => s.end === 'a')!;
                const sb = p.hSegs.find((s) => s.end === 'b')!;
                const x = vx(p.vSide!, p.vLane);
                pts.push({x: ta.x, y: laneY(sa.duct, sa.lane)}, {x, y: laneY(sa.duct, sa.lane)}, {x, y: laneY(sb.duct, sb.lane)},
                    {x: tb.x, y: laneY(sb.duct, sb.lane)});
            } else if (p.a.module !== p.b.module) {
                const seg = p.hSegs[0]!;
                const ly = laneY(seg.duct, seg.lane);
                const x = vx(p.vSide!, p.vLane);
                if (p.a.module) {
                    pts.push({x: ta.x, y: ly}, {x, y: ly}, {x, y: tb.y});
                } else {
                    pts.push({x, y: ta.y}, {x, y: ly}, {x: tb.x, y: ly});
                }
            } else if (p.vSide2 === null) {
                const x = vx(p.vSide!, p.vLane);
                pts.push({x, y: ta.y}, {x, y: tb.y});
            } else {
                const ly = laneY(railCount, p.hSegs[0]!.lane);
                const x1 = vx(p.vSide!, p.vLane);
                const x2 = vx(p.vSide2, p.vLane2);
                pts.push({x: x1, y: ta.y}, {x: x1, y: ly}, {x: x2, y: ly}, {x: x2, y: tb.y});
            }
            pts.push({x: tb.x, y: tb.y});
            routes.set(p.id, PanelLayout.simplify(pts));
        }

        return {width, height: enclosureY + enclosureH + 24, enclosure, rails, ducts, modules, devices, routes, unresolved};
    }

    /**
     * Greedy interval colouring: each interval gets the lowest lane whose last
     * interval ended more than `gap` before it starts. Returns the lane count.
     */
    public static colour(items: Array<{from: number; to: number; set: (lane: number) => void}>, gap = 0): number {
        const sorted = [...items].sort((a, b) => a.from - b.from || a.to - b.to);
        const ends: number[] = [];

        for (const it of sorted) {
            let lane = ends.findIndex((e) => e + gap < it.from);
            if (lane < 0) {
                lane = ends.length;
                ends.push(it.to);
            } else {
                ends[lane] = it.to;
            }
            it.set(lane);
        }

        return ends.length;
    }

    /** Drop repeated and collinear points. */
    public static simplify(points: readonly PanelPoint[]): PanelPoint[] {
        const out: PanelPoint[] = [];

        for (const p of points) {
            const last = out[out.length - 1];
            if (last !== undefined && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) {
                continue;
            }
            const prev = out[out.length - 2];
            if (prev !== undefined && last !== undefined
                && ((Math.abs(prev.x - last.x) < 0.01 && Math.abs(last.x - p.x) < 0.01)
                    || (Math.abs(prev.y - last.y) < 0.01 && Math.abs(last.y - p.y) < 0.01))) {
                out[out.length - 1] = {x: p.x, y: p.y};
                continue;
            }
            out.push({x: p.x, y: p.y});
        }

        return out;
    }

    /** SVG path with rounded corners (radius clamped to half of the shorter leg). */
    public static path(points: readonly PanelPoint[], radius = 5): string {
        if (points.length === 0) {
            return '';
        }

        const f = (n: number): string => (Math.round(n * 10) / 10).toString();
        let d = `M${f(points[0]!.x)},${f(points[0]!.y)}`;

        for (let i = 1; i < points.length - 1; i++) {
            const a = points[i - 1]!;
            const b = points[i]!;
            const c = points[i + 1]!;
            const l1 = Math.hypot(b.x - a.x, b.y - a.y);
            const l2 = Math.hypot(c.x - b.x, c.y - b.y);
            const r = Math.min(radius, l1 / 2, l2 / 2);
            const p1 = {x: b.x - (((b.x - a.x) / (l1 || 1)) * r), y: b.y - (((b.y - a.y) / (l1 || 1)) * r)};
            const p2 = {x: b.x + (((c.x - b.x) / (l2 || 1)) * r), y: b.y + (((c.y - b.y) / (l2 || 1)) * r)};
            d += ` L${f(p1.x)},${f(p1.y)} Q${f(b.x)},${f(b.y)} ${f(p2.x)},${f(p2.y)}`;
        }
        const last = points[points.length - 1]!;

        return `${d} L${f(last.x)},${f(last.y)}`;
    }

    public static pathLength(points: readonly PanelPoint[]): number {
        let s = 0;

        for (let i = 1; i < points.length; i++) {
            s += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
        }

        return s;
    }

    /** Point at fraction t of a polyline's length. */
    public static along(points: readonly PanelPoint[], t: number): PanelPoint {
        if (points.length === 0) {
            return {x: 0, y: 0};
        }

        const total = PanelLayout.pathLength(points);
        let left = Math.max(0, Math.min(1, t)) * total;

        for (let i = 1; i < points.length; i++) {
            const a = points[i - 1]!;
            const b = points[i]!;
            const l = Math.hypot(b.x - a.x, b.y - a.y);
            if (left <= l && l > 0) {
                return {x: a.x + (((b.x - a.x) * left) / l), y: a.y + (((b.y - a.y) * left) / l)};
            }
            left -= l;
        }

        return {...points[points.length - 1]!};
    }

}
