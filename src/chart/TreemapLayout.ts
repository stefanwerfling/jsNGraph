export interface TreemapRect {
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface TreemapCell<T> extends TreemapRect {
    node: T;
    depth: number;
    /** No children drawn inside (a file, or a directory too small to open). */
    leaf: boolean;
    /** Index of the parent cell in the result (-1 for the root). */
    parent: number;
}

export interface TreemapOptions<T> {
    children: (node: T) => ReadonlyArray<T>;
    value: (node: T) => number;
    /** Header strip height of a group (default 16). */
    header?: number;
    /** Padding inside a group (default 2). */
    pad?: number;
    /** A group smaller than this (either side, px) is drawn as one leaf (default 22). */
    minGroup?: number;
    /** Children below this area (px²) are skipped (default 0.5). */
    minArea?: number;
    /** Deepest level to open (default unlimited). */
    maxDepth?: number;
}

/**
 * Squarified treemap (Bruls, Huizing, van Wijk): `squarify` splits one
 * rectangle by values into near-square cells, `nest` opens a hierarchy into
 * groups with a header strip, stopping where a group gets too small.
 */
export class TreemapLayout {

    /** Rectangles in input order; values ≤ 0 get an empty rect at the corner. */
    public static squarify(values: ReadonlyArray<number>, rect: TreemapRect): TreemapRect[] {
        const out: TreemapRect[] = values.map(() => ({x: rect.x, y: rect.y, w: 0, h: 0}));
        const order = values.map((v, i) => i).filter((i) => (values[i] ?? 0) > 0)
            .sort((a, b) => (values[b] ?? 0) - (values[a] ?? 0) || a - b);
        const total = order.reduce((s, i) => s + (values[i] ?? 0), 0);
        if (total <= 0 || rect.w <= 0 || rect.h <= 0) {
            return out;
        }
        const scale = (rect.w * rect.h) / total;
        const r = {...rect};
        let row: number[] = [];
        let rowSum = 0;
        const area = (i: number): number => (values[i] ?? 0) * scale;
        const worst = (sum: number, min: number, max: number, side: number): number => {
            const s2 = sum * sum;
            const w2 = side * side;

            return Math.max((w2 * max) / s2, s2 / (w2 * min));
        };
        const flush = (): void => {
            if (row.length === 0) {
                return;
            }
            if (r.w >= r.h) {
                const w = r.h > 0 ? rowSum / r.h : 0;
                let y = r.y;
                row.forEach((i, k) => {
                    const h = k === row.length - 1 ? r.y + r.h - y : (w > 0 ? area(i) / w : 0);
                    out[i] = {x: r.x, y, w, h};
                    y += h;
                });
                r.x += w;
                r.w = Math.max(0, r.w - w);
            } else {
                const h = r.w > 0 ? rowSum / r.w : 0;
                let x = r.x;
                row.forEach((i, k) => {
                    const w = k === row.length - 1 ? r.x + r.w - x : (h > 0 ? area(i) / h : 0);
                    out[i] = {x, y: r.y, w, h};
                    x += w;
                });
                r.y += h;
                r.h = Math.max(0, r.h - h);
            }
            row = [];
            rowSum = 0;
        };
        let min = Infinity;
        let max = 0;
        for (const i of order) {
            const a = area(i);
            const side = Math.min(r.w, r.h);
            if (row.length === 0) {
                row.push(i);
                rowSum = a;
                min = a;
                max = a;
                continue;
            }
            const before = worst(rowSum, min, max, side);
            const after = worst(rowSum + a, Math.min(min, a), Math.max(max, a), side);
            if (after <= before) {
                row.push(i);
                rowSum += a;
                min = Math.min(min, a);
                max = Math.max(max, a);
            } else {
                flush();
                row.push(i);
                rowSum = a;
                min = a;
                max = a;
            }
        }
        flush();

        return out;
    }

    /** The root fills `rect` (no header); groups below get a header strip and padding. */
    public static nest<T>(root: T, rect: TreemapRect, options: TreemapOptions<T>): TreemapCell<T>[] {
        const header = options.header ?? 16;
        const pad = options.pad ?? 2;
        const minGroup = options.minGroup ?? 22;
        const minArea = options.minArea ?? 0.5;
        const maxDepth = options.maxDepth ?? Infinity;
        const cells: TreemapCell<T>[] = [];
        const visit = (node: T, r: TreemapRect, depth: number, parent: number): void => {
            const kids = options.children(node).filter((c) => options.value(c) > 0);
            const index = cells.length;
            const inner = depth === 0 ? {...r}
                : {x: r.x + pad, y: r.y + header, w: r.w - 2 * pad, h: r.h - header - pad};
            const open = kids.length > 0 && depth < maxDepth && inner.w >= minGroup / 2 && inner.h >= minGroup / 2
                && (depth === 0 || (r.w >= minGroup && r.h >= minGroup));
            cells.push({...r, node, depth, leaf: !open, parent});
            if (!open) {
                return;
            }
            const rects = TreemapLayout.squarify(kids.map((c) => options.value(c)), inner);
            kids.forEach((c, i) => {
                const cr = rects[i];
                if (cr !== undefined && cr.w * cr.h >= minArea) {
                    visit(c, cr, depth + 1, index);
                }
            });
        };
        visit(root, rect, 0, -1);

        return cells;
    }

    /** Index of the deepest cell containing the point (-1 when none). */
    public static hit<T>(cells: ReadonlyArray<TreemapCell<T>>, x: number, y: number): number {
        let best = -1;
        cells.forEach((c, i) => {
            if (x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h && (best < 0 || c.depth >= (cells[best]?.depth ?? 0))) {
                best = i;
            }
        });

        return best;
    }

}
