/** A measured card: size in board px and the row (tier) it belongs to. */
export interface LabBox {
    id: string;
    w: number;
    h: number;
    tier: number;
}

/** A port on a card, relative to the card's top-left corner. */
export interface LabPortBox {
    node: string;
    port: string;
    /** Centre x of the port box. */
    x: number;
    /** Top / bottom edge of the port box (lines enter from above / leave below). */
    top: number;
    bottom: number;
}

/** One end of a link: a node, optionally one of its ports. */
export interface LabEnd {
    node: string;
    port?: string;
}

export interface LabLayoutLink {
    id: string;
    from: LabEnd;
    to: LabEnd;
}

/** A side column box (panel) — stacked, never part of the routing. */
export interface LabPanelBox {
    id: string;
    w: number;
    h: number;
    side: 'left' | 'right';
}

export interface LabLayoutOptions {
    /** Gap between cards in a row (px, default 28). */
    gap?: number;
    /** Minimum height of the channel between two rows (default 56). */
    channel?: number;
    /** Distance between parallel horizontal runs in a channel (default 9). */
    lane?: number;
    /** Gap between the main column and the side columns (default 40). */
    columnGap?: number;
    /** Gap between stacked panels (default 22). */
    panelGap?: number;
    /** Space above the first row (default 0). */
    top?: number;
    /** Keep clear of cards when a run drops past them (default 10). */
    clearance?: number;
}

export interface LabRect {
    x: number;
    y: number;
    w: number;
    h: number;
}

export type LabPoint = [number, number];

export interface LabLayoutResult {
    nodes: Map<string, LabRect>;
    panels: Map<string, LabRect>;
    /** Polyline per link (absolute board px), from the upper end to the lower one. */
    routes: Map<string, LabPoint[]>;
    /** Whether the route runs from `to` to `from` (the link points upwards). */
    flipped: Map<string, boolean>;
    bounds: {minX: number; minY: number; maxX: number; maxY: number};
    /** The main column (where the rows sit). */
    main: {x: number; w: number};
}

interface Anchor {
    x: number;
    top: number;
    bottom: number;
}

interface Run {
    link: string;
    channel: number;
    x1: number;
    x2: number;
    lane: number;
}

/**
 * Pure layout of a homelab sheet: cards in rows (tiers), each row ordered and
 * nudged so cards sit under the ports that feed them, side panels in columns
 * left and right, and links as orthogonal runs — down from the upper port into
 * the channel below its row, across on a lane of their own, down into the lower
 * port; a link that skips rows drops through a free gap in the rows between.
 */
export class LabLayout {

    /** Line width for a link speed in Mbit/s (10G 5 · 2.5G 3.5 · 1G 2.2 · 100M 1.2 · less 1). */
    public static width(speed: number | undefined): number {
        if (speed === undefined || !Number.isFinite(speed)) {
            return 1.6;
        }
        if (speed >= 10000) {
            return 5;
        }
        if (speed >= 2500) {
            return 3.5;
        }
        if (speed >= 1000) {
            return 2.2;
        }
        if (speed >= 100) {
            return 1.2;
        }

        return 1;
    }

    /** Short speed text: 10G, 2.5G, 1G, 100M, 600 Mbit/s → '600M'. */
    public static speedLabel(speed: number | undefined): string {
        if (speed === undefined || !Number.isFinite(speed)) {
            return '';
        }
        if (speed >= 1000) {
            const g = speed / 1000;

            return `${Number.isInteger(g) ? g : g.toFixed(1).replace(/\.0$/, '')}G`;
        }

        return `${Math.round(speed)}M`;
    }

    /**
     * Row of every node: explicit tiers win; the others are the longest path
     * from a root along links (from → to), cycles cut.
     */
    public static tiers(ids: readonly string[], links: readonly LabLayoutLink[], fixed: ReadonlyMap<string, number> = new Map()): Map<string, number> {
        const out = new Map<string, number>();
        const known = new Set(ids);
        const children = new Map<string, string[]>();
        const hasParent = new Set<string>();

        for (const l of links) {
            if (!known.has(l.from.node) || !known.has(l.to.node) || l.from.node === l.to.node) {
                continue;
            }
            children.set(l.from.node, [...(children.get(l.from.node) ?? []), l.to.node]);
            hasParent.add(l.to.node);
        }

        // cut cycles first: a DFS from the roots drops edges back onto the stack
        const parents = new Map<string, string[]>();
        const state = new Map<string, 1 | 2>();
        const visit = (id: string): void => {
            state.set(id, 1);
            for (const c of children.get(id) ?? []) {
                if (state.get(c) === 1) {
                    continue;
                }
                parents.set(c, [...(parents.get(c) ?? []), id]);
                if (!state.has(c)) {
                    visit(c);
                }
            }
            state.set(id, 2);
        };

        for (const id of [...ids.filter((i) => !hasParent.has(i)), ...ids]) {
            if (!state.has(id)) {
                visit(id);
            }
        }

        const depth = (id: string): number => {
            const f = fixed.get(id);

            if (f !== undefined) {
                return f;
            }

            const done = out.get(id);

            if (done !== undefined) {
                return done;
            }

            let d = 0;

            for (const p of parents.get(id) ?? []) {
                d = Math.max(d, depth(p) + 1);
            }
            out.set(id, d);

            return d;
        };

        for (const id of ids) {
            out.set(id, depth(id));
        }

        return out;
    }

    public static layout(boxes: readonly LabBox[], ports: readonly LabPortBox[], links: readonly LabLayoutLink[], panels: readonly LabPanelBox[] = [],
        options: LabLayoutOptions = {}): LabLayoutResult {
        const gap = options.gap ?? 28, minChannel = options.channel ?? 56, laneGap = options.lane ?? 9;
        const colGap = options.columnGap ?? 40, panelGap = options.panelGap ?? 22, clearance = options.clearance ?? 10;
        const box = new Map(boxes.map((b) => [b.id, b]));
        const portAt = new Map(ports.map((p) => [`${p.node}\u0000${p.port}`, p]));
        const tiers = [...new Set(boxes.map((b) => b.tier))].sort((a, b) => a - b);
        const rows = tiers.map((t) => boxes.filter((b) => b.tier === t));
        const rowOf = new Map<string, number>();

        rows.forEach((r, i) => r.forEach((b) => rowOf.set(b.id, i)));

        // side columns
        const leftW = Math.max(0, ...panels.filter((p) => p.side === 'left').map((p) => p.w));
        const rightW = Math.max(0, ...panels.filter((p) => p.side === 'right').map((p) => p.w));
        const mainW = Math.max(1, ...rows.map((r) => r.reduce((s, b) => s + b.w, 0) + gap * Math.max(0, r.length - 1)));
        const mainX = leftW > 0 ? leftW + colGap : 0;
        const top = options.top ?? 0;

        // usable links: both ends known, on different rows or the same row
        const valid = links.filter((l) => box.has(l.from.node) && box.has(l.to.node) && l.from.node !== l.to.node);

        // where a link touches a card (relative to the card); several port-less ends on one card spread along its edge
        const count = new Map<string, number>();
        const slot = new Map<string, number>();

        for (const l of valid) {
            for (const which of ['from', 'to'] as const) {
                const e = l[which];

                if (e.port === undefined || !portAt.has(`${e.node}\u0000${e.port}`)) {
                    const k = count.get(e.node) ?? 0;

                    slot.set(`${l.id}\u0000${which}`, k);
                    count.set(e.node, k + 1);
                }
            }
        }

        const anchorOf = (l: LabLayoutLink, which: 'from' | 'to'): Anchor => {
            const e = l[which];
            const p = e.port === undefined ? undefined : portAt.get(`${e.node}\u0000${e.port}`);
            const b = box.get(e.node)!;

            if (p !== undefined) {
                return {x: p.x, top: p.top, bottom: p.bottom};
            }

            const n = count.get(e.node) ?? 1, k = slot.get(`${l.id}\u0000${which}`) ?? 0;

            return {x: (b.w * (k + 1)) / (n + 1), top: 0, bottom: b.h};
        };
        const anchors = new Map<string, {from: Anchor; to: Anchor}>();

        for (const l of valid) {
            anchors.set(l.id, {from: anchorOf(l, 'from'), to: anchorOf(l, 'to')});
        }

        // x per row: first row in input order centred; later rows under the ports that feed them
        const x = new Map<string, number>();

        rows.forEach((row, ri) => {
            const desire = row.map((b, i) => {
                const xs: number[] = [];

                for (const l of valid) {
                    const a = anchors.get(l.id)!;

                    if (l.to.node === b.id && (rowOf.get(l.from.node) ?? 0) < ri && x.has(l.from.node)) {
                        xs.push(x.get(l.from.node)! + a.from.x - a.to.x);
                    } else if (l.from.node === b.id && (rowOf.get(l.to.node) ?? 0) < ri && x.has(l.to.node)) {
                        xs.push(x.get(l.to.node)! + a.to.x - a.from.x);
                    }
                }

                return {b, i, want: xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : null};
            });
            const total = row.reduce((s, b) => s + b.w, 0) + gap * Math.max(0, row.length - 1);
            let cursor = mainX + (mainW - total) / 2;

            // cards without a feeder keep their slot in an even spread
            for (const d of desire) {
                if (d.want === null) {
                    d.want = cursor;
                }
                cursor += d.b.w + gap;
            }
            desire.sort((a, b) => a.want! + a.b.w / 2 - (b.want! + b.b.w / 2) || a.i - b.i);
            const pos = desire.map((d) => d.want!);

            // forward sweep (no overlap), then pull back inside the right edge, then inside the left
            for (let i = 1; i < pos.length; i++) {
                pos[i] = Math.max(pos[i]!, pos[i - 1]! + desire[i - 1]!.b.w + gap);
            }
            for (let i = pos.length - 1; i >= 0; i--) {
                const limit = i === pos.length - 1 ? mainX + mainW - desire[i]!.b.w : pos[i + 1]! - gap - desire[i]!.b.w;

                pos[i] = Math.min(pos[i]!, limit);
            }
            for (let i = 0; i < pos.length; i++) {
                pos[i] = Math.max(pos[i]!, i === 0 ? mainX : pos[i - 1]! + desire[i - 1]!.b.w + gap);
            }
            desire.forEach((d, i) => x.set(d.b.id, pos[i]!));
        });

        // horizontal runs per channel (channel k = below row k); same-row links use the channel below their row
        const runs: Run[] = [];
        const drops = new Map<string, {upper: string; lower: string; ux: number; lx: number; r1: number; r2: number; via: number | null}>();
        const usedCorridors: number[] = [];

        for (const l of valid) {
            const a = anchors.get(l.id)!;
            let r1 = rowOf.get(l.from.node)!, r2 = rowOf.get(l.to.node)!;
            let upper = l.from.node, lower = l.to.node, ua = a.from, la = a.to;

            if (r1 > r2) {
                [r1, r2] = [r2, r1];
                [upper, lower] = [lower, upper];
                [ua, la] = [la, ua];
            }

            const ux = x.get(upper)! + ua.x, lx = x.get(lower)! + la.x;
            let via: number | null = null;

            if (r2 - r1 > 1) {
                via = LabLayout.corridor(rows.slice(r1 + 1, r2).flat().map((b) => ({x: x.get(b.id)!, w: b.w})), ux, lx, clearance, usedCorridors);
                usedCorridors.push(via);
                runs.push({link: l.id, channel: r1, x1: Math.min(ux, via), x2: Math.max(ux, via), lane: 0});
                runs.push({link: l.id, channel: r2 - 1, x1: Math.min(via, lx), x2: Math.max(via, lx), lane: 0});
            } else {
                runs.push({link: l.id, channel: r1, x1: Math.min(ux, lx), x2: Math.max(ux, lx), lane: 0});
            }
            drops.set(l.id, {upper, lower, ux, lx, r1, r2, via});
        }

        // lanes: interval colouring per channel; a straight drop (x1 ≈ x2) needs no lane
        const lanes = new Map<number, number>();

        for (let c = 0; c < rows.length; c++) {
            const inC = runs.filter((r) => r.channel === c && r.x2 - r.x1 > 1).sort((a, b) => a.x1 - b.x1 || a.x2 - b.x2);
            const ends: number[] = [];

            for (const r of inC) {
                let k = ends.findIndex((e) => e + 8 < r.x1);

                if (k < 0) {
                    k = ends.length;
                    ends.push(r.x2);
                } else {
                    ends[k] = r.x2;
                }
                r.lane = k;
            }
            lanes.set(c, ends.length);
        }

        // y per row
        const y = new Map<string, number>();
        const rowTop: number[] = [], rowBottom: number[] = [], channelTop: number[] = [];
        let cursorY = top;

        rows.forEach((row, ri) => {
            const h = Math.max(0, ...row.map((b) => b.h));

            rowTop[ri] = cursorY;
            row.forEach((b) => y.set(b.id, cursorY));
            rowBottom[ri] = cursorY + h;
            channelTop[ri] = cursorY + h;
            const n = lanes.get(ri) ?? 0;

            cursorY += h + Math.max(minChannel, 28 + Math.max(0, n - 1) * laneGap + 28);
        });

        const laneY = (channel: number, lane: number): number => {
            const n = lanes.get(channel) ?? 1;
            const nextTop = rowTop[channel + 1] ?? channelTop[channel]! + minChannel;
            const mid = (channelTop[channel]! + nextTop) / 2;

            return mid - ((n - 1) * laneGap) / 2 + lane * laneGap;
        };

        const routes = new Map<string, LabPoint[]>();
        const flipped = new Map<string, boolean>();

        for (const l of valid) {
            const d = drops.get(l.id)!;
            const a = anchors.get(l.id)!;
            const up = d.upper === l.from.node ? a.from : a.to, low = d.upper === l.from.node ? a.to : a.from;
            // a run leaves the upper card at its bottom edge (under the port), so labels and bond rings sit between the cards
            const start: LabPoint = [d.ux, y.get(d.upper)! + Math.max(up.bottom, box.get(d.upper)!.h)];
            const sameRow = d.r1 === d.r2;
            const end: LabPoint = [d.lx, y.get(d.lower)! + (sameRow ? Math.max(low.bottom, box.get(d.lower)!.h) : low.top)];
            const mine = runs.filter((r) => r.link === l.id);
            const pts: LabPoint[] = [start];

            if (d.via === null) {
                const yy = laneY(d.r1, mine[0]!.lane);

                pts.push([d.ux, yy], [d.lx, yy]);
            } else {
                const y1 = laneY(d.r1, mine[0]!.lane), y2 = laneY(d.r2 - 1, mine[1]!.lane);

                pts.push([d.ux, y1], [d.via, y1], [d.via, y2], [d.lx, y2]);
            }
            pts.push(end);
            routes.set(l.id, LabLayout.simplify(pts));
            flipped.set(l.id, d.upper !== l.from.node);
        }

        // side panels
        const panelOut = new Map<string, LabRect>();
        let ly = top, ry = top;

        for (const p of panels) {
            if (p.side === 'left') {
                panelOut.set(p.id, {x: 0, y: ly, w: p.w, h: p.h});
                ly += p.h + panelGap;
            } else {
                panelOut.set(p.id, {x: mainX + mainW + colGap, y: ry, w: p.w, h: p.h});
                ry += p.h + panelGap;
            }
        }

        const nodes = new Map<string, LabRect>();

        for (const b of boxes) {
            nodes.set(b.id, {x: x.get(b.id)!, y: y.get(b.id)!, w: b.w, h: b.h});
        }

        const all = [...nodes.values(), ...panelOut.values()];
        const bounds = all.length === 0 ? {minX: 0, minY: 0, maxX: 1, maxY: 1} : {
            minX: Math.min(...all.map((r) => r.x)), minY: Math.min(...all.map((r) => r.y)),
            maxX: Math.max(...all.map((r) => r.x + r.w), rightW > 0 ? mainX + mainW + colGap + rightW : 0), maxY: Math.max(...all.map((r) => r.y + r.h))
        };

        for (const pts of routes.values()) {
            for (const [px] of pts) {
                bounds.minX = Math.min(bounds.minX, px);
                bounds.maxX = Math.max(bounds.maxX, px);
            }
        }

        return {nodes, panels: panelOut, routes, flipped, bounds, main: {x: mainX, w: mainW}};
    }

    /**
     * An x where a vertical run can pass the given cards (with `clearance`):
     * the free x closest to both ends, away from corridors already in use.
     */
    public static corridor(cards: ReadonlyArray<{x: number; w: number}>, from: number, to: number, clearance = 10, used: readonly number[] = []): number {
        const blocked = (v: number): boolean => cards.some((c) => v > c.x - clearance && v < c.x + c.w + clearance)
            || used.some((u) => Math.abs(u - v) < 8);
        const candidates = new Set<number>([from, to]);
        const sorted = [...cards].sort((a, b) => a.x - b.x);

        for (let i = 0; i < sorted.length; i++) {
            const c = sorted[i]!;
            const next = sorted[i + 1];

            for (let k = 0; k < 6; k++) {
                candidates.add(c.x - clearance - 4 - k * 9);
                candidates.add(c.x + c.w + clearance + 4 + k * 9);
            }
            if (next !== undefined) {
                candidates.add((c.x + c.w + next.x) / 2);
            }
        }

        let best = from, cost = Infinity;

        for (const v of candidates) {
            if (blocked(v)) {
                continue;
            }

            const c = Math.abs(v - from) + Math.abs(v - to);

            if (c < cost) {
                cost = c;
                best = v;
            }
        }

        return best;
    }

    /** Drop repeated points and points on a straight line between their neighbours. */
    public static simplify(points: readonly LabPoint[]): LabPoint[] {
        const out: LabPoint[] = [];

        for (const p of points) {
            const last = out[out.length - 1];

            if (last !== undefined && Math.abs(last[0] - p[0]) < 0.01 && Math.abs(last[1] - p[1]) < 0.01) {
                continue;
            }
            out.push([p[0], p[1]]);
        }
        for (let i = out.length - 2; i >= 1; i--) {
            const a = out[i - 1]!, b = out[i]!, c = out[i + 1]!;

            if ((Math.abs(a[0] - b[0]) < 0.01 && Math.abs(b[0] - c[0]) < 0.01) || (Math.abs(a[1] - b[1]) < 0.01 && Math.abs(b[1] - c[1]) < 0.01)) {
                out.splice(i, 1);
            }
        }

        return out;
    }

    /** SVG path for an orthogonal polyline with rounded corners (radius clamped to half the shorter leg). */
    public static path(points: readonly LabPoint[], radius = 8, offset = 0): string {
        const pts = offset === 0 ? points : LabLayout.offset(points, offset);

        if (pts.length === 0) {
            return '';
        }

        const f = (v: number): string => String(Math.round(v * 100) / 100);
        let d = `M${f(pts[0]![0])} ${f(pts[0]![1])}`;

        for (let i = 1; i < pts.length - 1; i++) {
            const p = pts[i - 1]!, c = pts[i]!, n = pts[i + 1]!;
            const l1 = Math.hypot(c[0] - p[0], c[1] - p[1]), l2 = Math.hypot(n[0] - c[0], n[1] - c[1]);
            const r = Math.min(radius, l1 / 2, l2 / 2);

            if (r < 0.5 || l1 === 0 || l2 === 0) {
                d += ` L${f(c[0])} ${f(c[1])}`;
                continue;
            }

            const a: LabPoint = [c[0] + ((p[0] - c[0]) / l1) * r, c[1] + ((p[1] - c[1]) / l1) * r];
            const b: LabPoint = [c[0] + ((n[0] - c[0]) / l2) * r, c[1] + ((n[1] - c[1]) / l2) * r];

            d += ` L${f(a[0])} ${f(a[1])} Q${f(c[0])} ${f(c[1])} ${f(b[0])} ${f(b[1])}`;
        }

        const last = pts[pts.length - 1]!;

        return `${d} L${f(last[0])} ${f(last[1])}`;
    }

    /** The polyline moved sideways by `d` px (left of the direction of travel), for a pair of parallel lines. */
    public static offset(points: readonly LabPoint[], d: number): LabPoint[] {
        return points.map((p, i) => {
            const a = points[Math.max(0, i - 1)]!, b = points[Math.min(points.length - 1, i + 1)]!;
            const n1 = LabLayout.normal(i > 0 ? points[i - 1]! : p, i > 0 ? p : b);
            const n2 = LabLayout.normal(i < points.length - 1 ? p : a, i < points.length - 1 ? points[i + 1]! : p);
            // corner: move along both normals (orthogonal legs)
            const nx = Math.abs(n1[0]) > Math.abs(n2[0]) ? n1[0] : n2[0];
            const ny = Math.abs(n1[1]) > Math.abs(n2[1]) ? n1[1] : n2[1];

            return [p[0] + nx * d, p[1] + ny * d];
        });
    }

    /** Point and segment direction at the middle of the longest vertical leg (for a link label). */
    public static labelAt(points: readonly LabPoint[], prefer: 'last' | 'longest' = 'last'): {x: number; y: number} | null {
        let best: {x: number; y: number; len: number} | null = null;

        for (let i = 1; i < points.length; i++) {
            const a = points[i - 1]!, b = points[i]!;

            if (Math.abs(a[0] - b[0]) > 0.01) {
                continue;
            }

            const len = Math.abs(b[1] - a[1]);

            if (len < 18) {
                continue;
            }
            if (best === null || prefer === 'last' || len > best.len) {
                best = {x: a[0], y: (a[1] + b[1]) / 2, len};
            }
        }

        return best === null ? null : {x: best.x, y: best.y};
    }

    /** Total length of a polyline. */
    public static polylineLength(points: readonly LabPoint[]): number {
        let s = 0;

        for (let i = 1; i < points.length; i++) {
            s += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
        }

        return s;
    }

    private static normal(a: LabPoint, b: LabPoint): LabPoint {
        const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;

        return [-dy / l, dx / l];
    }
}
