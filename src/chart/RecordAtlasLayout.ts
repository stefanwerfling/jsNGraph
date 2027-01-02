/** A rectangle in atlas world units (world = the view at zoom 1). */
export interface AtlasRect {
    x: number;
    y: number;
    w: number;
    h: number;
}

/** A cluster of record groups ("Birth, marriage, death"). */
export interface AtlasCluster {
    id: string;
    label: string;
    color: string;
    groups: ReadonlyArray<{id: string; label: string}>;
}

/** One record type: lives from `from` to `to` (years, inclusive), kept by `holders`. */
export interface AtlasRecord {
    id: string;
    /** Group id inside a cluster. */
    group: string;
    label: string;
    from: number;
    to: number;
    holders: readonly string[];
    /** Status id (colour of the corner dot, see `statuses`). */
    status?: string;
    /** Longer text shown inside the card when zoomed in. */
    text?: string;
    /** Picture of a sample page (URL); a drawn sheet otherwise. */
    image?: string;
    data?: unknown;
}

/** A place that keeps records. */
export interface AtlasHolder {
    id: string;
    group: string;
    label: string;
    text?: string;
    data?: unknown;
}

export interface AtlasStatus {
    id: string;
    label: string;
    color: string;
}

/** A marked year on the time band. */
export interface AtlasEvent {
    year: number;
    label: string;
}

export interface RecordAtlasData {
    clusters: readonly AtlasCluster[];
    records: readonly AtlasRecord[];
    holderGroups: ReadonlyArray<{id: string; label: string}>;
    holders: readonly AtlasHolder[];
    statuses?: readonly AtlasStatus[];
    events?: readonly AtlasEvent[];
    /** First and last year of the time band (default: the records' extent). */
    range?: [number, number];
}

/** Where everything sits for one view size. */
export interface AtlasPlacement {
    width: number;
    height: number;
    /** Header height of a band / cluster / group (world units). */
    scale: number;
    bands: {what: AtlasRect; where: AtlasRect; when: AtlasRect};
    clusters: Map<string, AtlasRect>;
    groups: Map<string, AtlasRect>;
    records: Map<string, AtlasRect>;
    holderGroups: Map<string, AtlasRect>;
    holders: Map<string, AtlasRect>;
    /** Strip of each cluster in the time band. */
    lanes: Map<string, AtlasRect>;
    /** Bar of each record in the time band. */
    bars: Map<string, AtlasRect>;
    /** Top edge of the time rows (under the year ticks). */
    timeTop: number;
    /** Cumulative x fraction of every year from `from` (length = years + 1). */
    axis: number[];
    from: number;
    to: number;
}

/**
 * Pure part of `RecordAtlas`: three bands on one picture — record types in
 * clusters → groups (an ordered treemap that keeps the given order and tries
 * every split into runs), the holders in their groups, and a time band where
 * a year is as wide as the number of record types alive in it (plus a bump
 * where types begin), so the crowded decades get the room.
 */
export class RecordAtlasLayout {

    /** Inset: `top` for a header, `side` on the other three edges. */
    public static inset(r: AtlasRect, top: number, side: number): AtlasRect {
        return {x: r.x + side, y: r.y + top, w: Math.max(0, r.w - 2 * side), h: Math.max(0, r.h - top - side)};
    }

    /**
     * Ordered treemap: the weights stay in order, cut into consecutive runs
     * (rows or columns); every cut pattern and both directions are tried and
     * the one whose boxes are closest to the aspect `want` (w / h) wins. Exhaustive
     * up to 11 items, above that runs of about √n.
     */
    public static pack(weights: readonly number[], r: AtlasRect, want: number): AtlasRect[] {
        const n = weights.length;

        if (n === 0) {
            return [];
        }

        const total = weights.reduce((a, b) => a + Math.max(1e-9, b), 0);
        let best: {cost: number; out: AtlasRect[]} | null = null;
        const patterns: number[][] = [];

        if (n <= 11) {
            for (let m = 0; m < 1 << (n - 1); m++) {
                const cuts: number[] = [];

                for (let i = 0; i < n - 1; i++) {
                    if ((m >> i) & 1) {
                        cuts.push(i);
                    }
                }
                patterns.push(cuts);
            }
        } else {
            for (let k = Math.max(1, Math.floor(Math.sqrt(n)) - 1); k <= Math.ceil(Math.sqrt(n)) + 1; k++) {
                patterns.push(Array.from({length: Math.ceil(n / k) - 1}, (_, i) => (i + 1) * k - 1).filter((c) => c < n - 1));
            }
        }

        for (let dir = 0; dir < 2; dir++) {
            for (const cuts of patterns) {
                const runs: number[][] = [[]];

                for (let i = 0; i < n; i++) {
                    runs[runs.length - 1]!.push(i);
                    if (cuts.includes(i)) {
                        runs.push([]);
                    }
                }

                const out = new Array<AtlasRect>(n);
                let cost = 0, off = 0;

                for (const run of runs) {
                    const rw = run.reduce((a, i) => a + Math.max(1e-9, weights[i]!), 0);
                    const thick = rw / total * (dir === 1 ? r.w : r.h);
                    let along = 0;

                    for (const i of run) {
                        const len = Math.max(1e-9, weights[i]!) / rw * (dir === 1 ? r.h : r.w);
                        const q = dir === 1 ? {x: r.x + off, y: r.y + along, w: thick, h: len} : {x: r.x + along, y: r.y + off, w: len, h: thick};

                        out[i] = q;
                        cost += weights[i]! * Math.abs(Math.log(q.w / q.h / want)) ** 1.6;
                        along += len;
                    }
                    off += thick;
                }
                if (best === null || cost < best.cost) {
                    best = {cost: cost, out: out};
                }
            }
        }

        return best!.out;
    }

    /**
     * `n` equal cards in rows inside `r`, aspect kept between `lo` and `hi`
     * (w / h), the column count that gives the biggest card.
     */
    public static grid(n: number, r: AtlasRect, lo: number, hi: number, gap: number): AtlasRect[] {
        if (n === 0) {
            return [];
        }

        let best: {area: number; cols: number; w: number; h: number; cw: number; ch: number} | null = null;

        for (let cols = 1; cols <= n; cols++) {
            const rows = Math.ceil(n / cols), cw = r.w / cols, ch = r.h / rows;
            let w = cw - gap, h = ch - gap;

            if (w <= 0 || h <= 0) {
                continue;
            }
            if (w / h > hi) {
                w = h * hi;
            }
            if (w / h < lo) {
                h = w / lo;
            }
            if (best === null || w * h > best.area) {
                best = {area: w * h, cols: cols, w: w, h: h, cw: Math.min(cw, w * 1.18 + gap), ch: Math.min(ch, h * 1.18 + gap)};
            }
        }
        if (best === null) {
            return Array.from({length: n}, () => ({x: r.x, y: r.y, w: 0, h: 0}));
        }

        const b = best;

        return Array.from({length: n}, (_, i) => ({x: r.x + (i % b.cols) * b.cw, y: r.y + Math.floor(i / b.cols) * b.ch, w: b.w, h: b.h}));
    }

    /**
     * Cumulative x fraction per year from `from` to `to` + 1: a year weighs
     * `base` + the records alive in it + `bump` for records beginning within
     * two years, so the time band stretches where the records are thick.
     */
    public static axis(records: ReadonlyArray<{from: number; to: number}>, from: number, to: number, base = 5, bump = 1.2): number[] {
        const n = Math.max(1, to - from + 1);
        const w = new Array<number>(n).fill(base);

        for (const r of records) {
            for (let y = Math.max(from, r.from); y <= Math.min(to, r.to); y++) {
                w[y - from]! += 1;
            }
            for (let y = Math.max(from, r.from - 2); y <= Math.min(to, r.from + 2); y++) {
                w[y - from]! += bump;
            }
        }

        const total = w.reduce((a, b) => a + b, 0);
        const out: number[] = [];
        let acc = 0;

        for (const v of w) {
            out.push(acc / total);
            acc += v;
        }
        out.push(1);

        return out;
    }

    /** x fraction (0…1) of a (fractional) year on an axis. */
    public static yearFraction(axis: readonly number[], from: number, year: number): number {
        const last = axis.length - 1;
        const y = Math.max(0, Math.min(last, year - from));
        const i = Math.min(last - 1, Math.floor(y));
        const a = axis[i] ?? 0, b = axis[i + 1] ?? 1;

        return a + (b - a) * (y - i);
    }

    /** Year whose slot holds the x fraction `f`. */
    public static yearAt(axis: readonly number[], from: number, f: number): number {
        let lo = 0, hi = axis.length - 2;

        while (lo < hi) {
            const m = (lo + hi + 1) >> 1;

            if ((axis[m] ?? 0) <= f) {
                lo = m;
            } else {
                hi = m - 1;
            }
        }

        return from + lo;
    }

    /**
     * Year ticks for a band `px` wide: round years (every 500 / 100 / 50 / 25 /
     * 10 / 5 / 1) placed greedily coarse to fine, at least `gap` px apart.
     */
    public static ticks(axis: readonly number[], from: number, to: number, px: number, gap: number, x0 = 0, x1 = px): number[] {
        const taken: number[] = [];
        const out: number[] = [];

        for (const step of [500, 100, 50, 25, 10, 5, 1]) {
            for (let y = Math.ceil(from / step) * step; y <= to; y += step) {
                if (out.includes(y)) {
                    continue;
                }

                const x = RecordAtlasLayout.yearFraction(axis, from, y) * px;

                if (x < x0 - gap || x > x1 + gap) {
                    continue;
                }
                if (taken.every((t) => Math.abs(t - x) >= gap)) {
                    taken.push(x);
                    out.push(y);
                }
            }
        }
        out.sort((a, b) => a - b);
        if (out.length === 0 || out[0] !== from) {
            const x = 0;

            if (taken.every((t) => Math.abs(t - x) >= gap * 0.8)) {
                out.unshift(from);
            }
        }

        return out;
    }

    /** Lay everything out for a `width` × `height` world. */
    public static place(data: RecordAtlasData, width: number, height: number): AtlasPlacement {
        const S = Math.max(0.72, Math.min(1.7, Math.sqrt(width * height) / 800));
        const P = 7 * S, cap = 15 * S;
        const a = height * 0.53, c = height * 0.74;
        const bands = {
            what: {x: P, y: P * 0.4, w: width - 2 * P, h: a - P * 0.4},
            where: {x: P, y: a + 3 * S, w: width - 2 * P, h: c - a - 3 * S},
            when: {x: P, y: c + 3 * S, w: width - 2 * P, h: height - c - 3 * S - P * 0.5}
        };
        const clusters = new Map<string, AtlasRect>(), groups = new Map<string, AtlasRect>(), records = new Map<string, AtlasRect>();
        const holderGroups = new Map<string, AtlasRect>(), holders = new Map<string, AtlasRect>();
        const lanes = new Map<string, AtlasRect>(), bars = new Map<string, AtlasRect>();
        const inset = RecordAtlasLayout.inset;
        const byGroup = new Map<string, AtlasRecord[]>();

        for (const r of data.records) {
            const list = byGroup.get(r.group) ?? [];

            list.push(r);
            byGroup.set(r.group, list);
        }

        const clusterRecords = data.clusters.map((k) => k.groups.flatMap((g) => byGroup.get(g.id) ?? []));
        const clusterBoxes = RecordAtlasLayout.pack(clusterRecords.map((l) => l.length + 3), inset(bands.what, cap, 0), 1.35);

        data.clusters.forEach((k, i) => {
            const kr = inset(clusterBoxes[i]!, 2 * S, 2 * S);

            clusters.set(k.id, kr);

            const boxes = RecordAtlasLayout.pack(k.groups.map((g) => (byGroup.get(g.id)?.length ?? 0) + 0.7), inset(kr, 17 * S, 3 * S), 1.5);

            k.groups.forEach((g, j) => {
                const gr = inset(boxes[j]!, S, 1.5 * S);
                const list = byGroup.get(g.id) ?? [];

                groups.set(g.id, gr);
                RecordAtlasLayout.grid(list.length, inset(gr, 12 * S, 1.5 * S), 1.28, 1.62, 2.4 * S).forEach((q, n) => records.set(list[n]!.id, q));
            });
        });

        const byHolderGroup = data.holderGroups.map((g) => data.holders.filter((h) => h.group === g.id));
        const hBoxes = RecordAtlasLayout.pack(byHolderGroup.map((l) => l.length + 1), inset(bands.where, cap, 0), 1.7);

        data.holderGroups.forEach((g, i) => {
            const gr = inset(hBoxes[i]!, 1.5 * S, 1.5 * S);

            holderGroups.set(g.id, gr);
            RecordAtlasLayout.grid(byHolderGroup[i]!.length, inset(gr, 13 * S, 2 * S), 1.28, 1.75, 2.2 * S).forEach((q, n) => holders.set(byHolderGroup[i]![n]!.id, q));
        });

        const ext = data.records.length ? [Math.min(...data.records.map((r) => r.from)), Math.max(...data.records.map((r) => r.to))] : [1900, 2000];
        const from = data.range?.[0] ?? ext[0]!, to = data.range?.[1] ?? ext[1]!;
        const axis = RecordAtlasLayout.axis(data.records, from, to);
        const timeTop = bands.when.y + cap + 13 * S;
        const gap = 1.6 * S;
        const total = clusterRecords.reduce((n, l) => n + l.length, 0);
        const rowH = Math.max(0, (bands.when.y + bands.when.h - timeTop - gap * (data.clusters.length - 1)) / Math.max(1, total));
        const xOf = (year: number): number => bands.when.x + RecordAtlasLayout.yearFraction(axis, from, year) * bands.when.w;
        let y = timeTop;

        data.clusters.forEach((k, i) => {
            const list = clusterRecords[i]!;

            lanes.set(k.id, {x: bands.when.x, y: y, w: bands.when.w, h: rowH * list.length});
            [...list].sort((p, q) => p.from - q.from || p.to - q.to).forEach((r) => {
                const x = xOf(r.from), x2 = xOf(r.to + 1);

                bars.set(r.id, {x: x, y: y, w: Math.max(x2 - x, 1.2), h: rowH});
                y += rowH;
            });
            y += gap;
        });

        return {width: width, height: height, scale: S, bands: bands, clusters: clusters, groups: groups, records: records, holderGroups: holderGroups,
            holders: holders, lanes: lanes, bars: bars, timeTop: timeTop, axis: axis, from: from, to: to};
    }

    /** Is (x, y) inside r? */
    public static inside(r: AtlasRect | undefined, x: number, y: number): boolean {
        return r !== undefined && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
    }

}
