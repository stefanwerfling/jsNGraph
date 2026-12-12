import { FiberElement, LinkBudget, LinkBudgetResult } from './LinkBudget';

export interface LinkBudgetPoint {
    x: number;
    y: number;
}

export interface LinkBudgetNode {
    id: string;
    /** Index into the input elements. */
    index: number;
    element: FiberElement;
    x: number;
    y: number;
    /** dBm entering / leaving. */
    in: number;
    out: number;
    /** Distance along the main path (world px) where the node sits. */
    along: number;
}

export interface LinkBudgetWire {
    /** Element the cable leads into (index into the input). */
    index: number;
    id: string;
    kind: string;
    length: number;
    loss: number;
    points: LinkBudgetPoint[];
    /** Where the label sits (middle of the last straight run). */
    label: LinkBudgetPoint;
    along: number;
}

/** One of the other outputs of a splitter: a stub to a ghost of the next element, or a "+n more" pill. */
export interface LinkBudgetBranch {
    splitter: string;
    points: LinkBudgetPoint[];
    /** Ghost of this element kind at the end (null = the "+more" pill). */
    ghost: FiberElement | null;
    /** Outputs the pill stands for. */
    more: number;
    /** dBm at the end (same cable as the main output). */
    power: number;
    along: number;
}

export interface LinkBudgetPlan {
    nodes: LinkBudgetNode[];
    wires: LinkBudgetWire[];
    branches: LinkBudgetBranch[];
    /** The whole main path as one polyline (for the light). */
    path: LinkBudgetPoint[];
    width: number;
    height: number;
}

export interface LinkBudgetLayoutOptions {
    /** Column step (world px, default 150). */
    dx?: number;
    /** Spacing between splitter outputs (default 46). */
    gap?: number;
    /** Splitter outputs drawn besides the main one (default 3, the last becomes "+n"). */
    branches?: number;
    /** Half the node box (default 18). */
    half?: number;
    margin?: number;
}

/**
 * Schematic of a fibre path: elements in columns left → right, each splitter
 * steps the main path one row down and fans its other outputs out as a comb
 * between the two rows (ghosts of the next element, or a "+n" pill). Pure.
 */
export class LinkBudgetLayout {

    public static place(elements: ReadonlyArray<FiberElement>, result: LinkBudgetResult,
        options: LinkBudgetLayoutOptions = {}): LinkBudgetPlan {
        const dx = options.dx ?? 150;
        const gap = options.gap ?? 46;
        const maxBranches = Math.max(1, options.branches ?? 3);
        const half = options.half ?? 18;
        const margin = options.margin ?? 60;
        const active = LinkBudget.active(elements);
        const byIndex = new Map(result.steps.filter((s) => s.type === 'element').map((s) => [s.index, s]));
        const cableOf = new Map(result.steps.filter((s) => s.type === 'cable').map((s) => [s.index, s]));
        const nodes: LinkBudgetNode[] = [];
        const wires: LinkBudgetWire[] = [];
        const branches: LinkBudgetBranch[] = [];
        const path: LinkBudgetPoint[] = [];
        let y = margin;
        let along = 0;

        active.forEach(({element, index}, k) => {
            const x = margin + k * dx;
            const prev = nodes[nodes.length - 1];
            if (prev !== undefined) {
                const ratio = prev.element.ratio ?? 1;
                const shown = ratio > 1 ? Math.min(ratio - 1, maxBranches) : 0;
                const yNext = y + (shown > 0 ? (shown + 1) * gap : 0);
                const bend = prev.x + half + Math.min(dx * 0.3, 40);
                const points: LinkBudgetPoint[] = yNext === y
                    ? [{x: prev.x + half, y}, {x: x - half, y}]
                    : [{x: prev.x + half, y}, {x: bend, y}, {x: bend, y: yNext}, {x: x - half, y: yNext}];
                const start = along + half;
                const step = cableOf.get(index);
                const outPower = byIndex.get(index)?.in ?? prev.out;
                for (let j = 1; j <= shown; j++) {
                    const by = y + j * gap;
                    const pill = j === shown && ratio - 1 > shown;
                    branches.push({
                        splitter: prev.id,
                        points: [{x: prev.x + half, y}, {x: bend, y}, {x: bend, y: by}, {x: x - (pill ? 34 : half), y: by}],
                        ghost: pill ? null : element,
                        more: pill ? ratio - shown : 1,
                        power: outPower,
                        along: start
                    });
                }
                const last = points[points.length - 2]!;
                wires.push({
                    index, id: `${element.id}:cable`, kind: element.cable?.kind ?? 'patch', length: element.cable?.length ?? 0,
                    loss: step?.loss ?? 0, points,
                    label: {x: (last.x + x - half) / 2, y: yNext}, along: start
                });
                path.push(...points);
                along = start + LinkBudgetLayout.pathLength(points) + half;
                y = yNext;
            }
            const s = byIndex.get(index);
            nodes.push({id: element.id, index, element, x, y, in: s?.in ?? result.tx, out: s?.out ?? result.tx, along});
            if (path.length === 0) {
                path.push({x, y});
            }
        });
        const lastNode = nodes[nodes.length - 1];
        if (lastNode !== undefined) {
            path.push({x: lastNode.x, y: lastNode.y});
        }

        return {
            nodes, wires, branches, path,
            width: margin * 2 + Math.max(0, nodes.length - 1) * dx,
            height: y + margin
        };
    }

    public static pathLength(points: ReadonlyArray<LinkBudgetPoint>): number {
        let s = 0;
        for (let i = 1; i < points.length; i++) {
            s += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
        }

        return s;
    }

    /** Point at distance `d` along a polyline (clamped). */
    public static at(points: ReadonlyArray<LinkBudgetPoint>, d: number): LinkBudgetPoint {
        let rest = Math.max(0, d);
        for (let i = 1; i < points.length; i++) {
            const a = points[i - 1]!, b = points[i]!;
            const l = Math.hypot(b.x - a.x, b.y - a.y);
            if (rest <= l && l > 0) {
                return {x: a.x + (b.x - a.x) * rest / l, y: a.y + (b.y - a.y) * rest / l};
            }
            rest -= l;
        }
        const last = points[points.length - 1];

        return last !== undefined ? {...last} : {x: 0, y: 0};
    }

    /** Shortest distance from a point to a polyline. */
    public static distance(points: ReadonlyArray<LinkBudgetPoint>, x: number, y: number): number {
        let best = Infinity;
        for (let i = 1; i < points.length; i++) {
            const a = points[i - 1]!, b = points[i]!;
            const vx = b.x - a.x, vy = b.y - a.y;
            const l2 = vx * vx + vy * vy;
            const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * vx + (y - a.y) * vy) / l2)) : 0;
            best = Math.min(best, Math.hypot(x - a.x - vx * t, y - a.y - vy * t));
        }

        return best;
    }

}
