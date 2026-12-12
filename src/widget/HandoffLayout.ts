/** Who works in a lane. */
export type HandoffLaneKind = 'person' | 'agent' | 'tool';

export interface HandoffLane {
    id: string;
    label: string;
    /** Second line (role, what it does). */
    role?: string;
    kind?: HandoffLaneKind;
    /** Accent colour of the lane glyph and its cards. */
    color?: string;
    /** Glyph: one or two characters, or an SVG string ('<svg…'); default by kind. */
    icon?: string;
}

/** start/end = small circles, approval = a diamond someone has to approve. */
export type HandoffStepKind = 'task' | 'approval' | 'start' | 'end';

export interface HandoffStep {
    id: string;
    lane: string;
    label: string;
    kind?: HandoffStepKind;
    /** Steps that hand over to this one. */
    after?: string[];
    /** Fixed column (default: longest path from the first steps). */
    column?: number;
    /** Seconds it takes in a replay (default 1.2; 0 for start/end). */
    duration?: number;
    /** A replay lets it fail (for showing an error path). */
    fails?: boolean;
    detail?: string;
    data?: Record<string, unknown>;
}

export interface HandoffFlow {
    title?: string;
    lanes: HandoffLane[];
    steps: HandoffStep[];
}

export interface HandoffBox {
    id: string;
    lane: number;
    column: number;
    kind: HandoffStepKind;
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface HandoffEdge {
    from: string;
    to: string;
    /** Orthogonal route, first point on the source's right side, last on the target's left side. */
    points: {x: number; y: number}[];
    /** Changes lane. */
    handoff: boolean;
}

export interface HandoffLayoutResult {
    boxes: HandoffBox[];
    edges: HandoffEdge[];
    columns: number;
    width: number;
    height: number;
    laneHeight: number;
}

export interface HandoffLayoutOptions {
    laneHeight?: number;
    columnWidth?: number;
    cardWidth?: number;
    cardHeight?: number;
    /** Size of start/end circles and approval diamonds. */
    markerSize?: number;
    /** Width of a column that holds only markers (default 76). */
    markerColumnWidth?: number;
    padding?: number;
}

/**
 * Swimlane layout: one row per lane, steps in columns by the longest path
 * from the first steps (handoffs read left → right), edges routed
 * orthogonally through the gaps between columns — along the source lane, the
 * target lane, or (when both are blocked) along a lane border — with
 * parallel edges in one gap spread apart. Pure.
 */
export class HandoffLayout {

    /** Column of every step: given, or 1 + the largest column of its predecessors (cycles broken). */
    public static columns(steps: ReadonlyArray<HandoffStep>): Map<string, number> {
        const byId = new Map(steps.map((s) => [s.id, s]));
        const col = new Map<string, number>();
        const visiting = new Set<string>();
        const visit = (id: string): number => {
            const s = byId.get(id);
            if (s === undefined) {
                return -1;
            }
            const known = col.get(id);
            if (known !== undefined) {
                return known;
            }
            if (visiting.has(id)) {
                return -1;
            }
            visiting.add(id);
            let c = 0;
            for (const p of s.after ?? []) {
                c = Math.max(c, visit(p) + 1);
            }
            visiting.delete(id);
            const fixed = s.column !== undefined ? Math.max(0, Math.round(s.column)) : c;
            col.set(id, fixed);

            return fixed;
        };
        steps.forEach((s) => visit(s.id));

        return col;
    }

    public static layout(flow: HandoffFlow, options: HandoffLayoutOptions = {}): HandoffLayoutResult {
        const laneH = options.laneHeight ?? 64;
        const colW = options.columnWidth ?? 150;
        const cardW = options.cardWidth ?? 112;
        const cardH = options.cardHeight ?? 40;
        const mark = options.markerSize ?? 22;
        const pad = options.padding ?? 16;
        const markW = options.markerColumnWidth ?? 76;
        const laneIndex = new Map(flow.lanes.map((l, i) => [l.id, i]));
        const cols = HandoffLayout.columns(flow.steps);
        const placed: {s: HandoffStep; lane: number; column: number; kind: HandoffStepKind}[] = [];
        let columns = 0;
        for (const s of flow.steps) {
            const lane = laneIndex.get(s.lane);
            if (lane === undefined) {
                continue;
            }
            const column = cols.get(s.id) ?? 0;
            columns = Math.max(columns, column + 1);
            placed.push({s, lane, column, kind: s.kind ?? 'task'});
        }
        // a column of markers only (start/end/approval) is narrower than one with cards
        const widths = Array.from({length: columns}, (_, c) => placed.some((p) => p.column === c && p.kind === 'task') ? colW : markW);
        const colX: number[] = [pad];
        widths.forEach((w, c) => colX.push(colX[c]! + w));
        const boxes: HandoffBox[] = placed.map(({s, lane, column, kind}) => {
            const w = kind === 'task' ? cardW : mark;
            const h = kind === 'task' ? cardH : mark;
            const cx = colX[column]! + widths[column]! / 2;
            const cy = lane * laneH + laneH / 2;

            return {id: s.id, lane, column, kind, x: cx - w / 2, y: cy - h / 2, w, h};
        });
        const boxOf = new Map(boxes.map((b) => [b.id, b]));
        const gapX = (c: number): number => colX[Math.max(0, Math.min(columns, c))]!;
        const blocked = (lane: number, fromCol: number, toCol: number, skip: Set<string>): boolean =>
            boxes.some((b) => b.lane === lane && b.column > fromCol && b.column < toCol && !skip.has(b.id));

        // edges, then spread the vertical runs that share a gap
        const raw: {from: string; to: string; a: HandoffBox; b: HandoffBox; gap: number; route: 'source' | 'target' | 'border' | 'straight' | 'back'}[] = [];
        for (const s of flow.steps) {
            const b = boxOf.get(s.id);
            if (b === undefined) {
                continue;
            }
            for (const p of s.after ?? []) {
                const a = boxOf.get(p);
                if (a === undefined) {
                    continue;
                }
                const skip = new Set([a.id, b.id]);
                let route: typeof raw[number]['route'];
                let gap: number;
                if (b.column <= a.column) {
                    route = 'back';
                    gap = a.column + 1;
                } else if (a.lane === b.lane && !blocked(a.lane, a.column, b.column, skip)) {
                    route = 'straight';
                    gap = b.column;
                } else if (!blocked(a.lane, a.column, b.column, skip)) {
                    route = 'source';
                    gap = b.column;
                } else if (!blocked(b.lane, a.column, b.column, skip)) {
                    route = 'target';
                    gap = a.column + 1;
                } else {
                    route = 'border';
                    gap = a.column + 1;
                }
                raw.push({from: p, to: s.id, a, b, gap, route});
            }
        }
        const perGap = new Map<number, number>();
        const slot = raw.map((r) => {
            if (r.route === 'straight') {
                return 0;
            }
            const n = perGap.get(r.gap) ?? 0;
            perGap.set(r.gap, n + 1);

            return n;
        });
        const spread = (gap: number, k: number): number => {
            const n = perGap.get(gap) ?? 1;
            const step = Math.min(8, (Math.min(colW - cardW, markW - mark)) / Math.max(1, n + 1));

            return gapX(gap) + (k - (n - 1) / 2) * step;
        };

        const edges: HandoffEdge[] = raw.map((r, i) => {
            const ax = r.a.x + r.a.w, ay = r.a.y + r.a.h / 2;
            const bx = r.b.x, by = r.b.y + r.b.h / 2;
            const handoff = r.a.lane !== r.b.lane;
            if (r.route === 'straight') {
                return {from: r.from, to: r.to, handoff, points: [{x: ax, y: ay}, {x: bx, y: by}]};
            }
            const gx = spread(r.gap, slot[i]!);
            if (r.route === 'source' || r.route === 'target') {
                return {from: r.from, to: r.to, handoff, points: [{x: ax, y: ay}, {x: gx, y: ay}, {x: gx, y: by}, {x: bx, y: by}]};
            }
            // along a lane border next to the source (below it when the target is not above, else above it)
            const up = r.b.lane < r.a.lane;
            const borderY = up ? r.a.lane * laneH + 3 : (r.a.lane + 1) * laneH - 3;
            const gx2 = r.route === 'back' ? r.b.x - 12 : gapX(r.b.column);

            return {from: r.from, to: r.to, handoff, points: [{x: ax, y: ay}, {x: gx, y: ay}, {x: gx, y: borderY},
                {x: gx2, y: borderY}, {x: gx2, y: by}, {x: bx, y: by}]};
        });

        return {boxes, edges, columns, width: colX[columns]! + pad, height: flow.lanes.length * laneH, laneHeight: laneH};
    }


    /** SVG path through orthogonal points with rounded corners (radius clipped to half the shorter neighbour segment). */
    public static path(points: ReadonlyArray<{x: number; y: number}>, radius = 6): string {
        const p0 = points[0];
        if (p0 === undefined) {
            return '';
        }
        const f = (v: number): string => String(Math.round(v * 100) / 100);
        let d = `M${f(p0.x)} ${f(p0.y)}`;
        for (let i = 1; i < points.length; i++) {
            const p = points[i]!;
            const next = points[i + 1];
            if (next === undefined) {
                d += ` L${f(p.x)} ${f(p.y)}`;
                break;
            }
            const prev = points[i - 1]!;
            const l1 = Math.hypot(p.x - prev.x, p.y - prev.y), l2 = Math.hypot(next.x - p.x, next.y - p.y);
            const r = Math.min(radius, l1 / 2, l2 / 2);
            if (r <= 0.01) {
                d += ` L${f(p.x)} ${f(p.y)}`;
                continue;
            }
            const ax = p.x - (p.x - prev.x) / l1 * r, ay = p.y - (p.y - prev.y) / l1 * r;
            const bx = p.x + (next.x - p.x) / l2 * r, by = p.y + (next.y - p.y) / l2 * r;
            d += ` L${f(ax)} ${f(ay)} Q${f(p.x)} ${f(p.y)} ${f(bx)} ${f(by)}`;
        }

        return d;
    }

    /** The route shortened by `size` at its end, plus an arrowhead triangle filling that gap. */
    public static arrow(points: ReadonlyArray<{x: number; y: number}>, size = 6): {points: {x: number; y: number}[]; head: string} {
        const pts = points.map((p) => ({x: p.x, y: p.y}));
        const n = pts.length;
        if (n < 2) {
            return {points: pts, head: ''};
        }
        const end = pts[n - 1]!, before = pts[n - 2]!;
        const len = Math.hypot(end.x - before.x, end.y - before.y) || 1;
        const ux = (end.x - before.x) / len, uy = (end.y - before.y) / len;
        const s = Math.min(size, len * 0.8);
        const base = {x: end.x - ux * s, y: end.y - uy * s};
        pts[n - 1] = base;
        const w = s * 0.6;
        const f = (v: number): string => String(Math.round(v * 100) / 100);
        const head = `M${f(end.x)} ${f(end.y)} L${f(base.x - uy * w)} ${f(base.y + ux * w)} L${f(base.x + uy * w)} ${f(base.y - ux * w)}Z`;

        return {points: pts, head};
    }

    /** Length of a polyline. */
    public static measure(points: ReadonlyArray<{x: number; y: number}>): number {
        let sum = 0;
        for (let i = 1; i < points.length; i++) {
            sum += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
        }

        return sum;
    }

}
