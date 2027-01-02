import { GitCommit } from './GitTypes';

export type GitOrder = 'date' | 'topo' | 'given';

export interface GitLayoutOptions {
    /** Row order: newest first with parents after children ('date', default), branch lines kept together ('topo'), or as given. */
    order?: GitOrder;
    /** Tip commit ids that keep lanes 0, 1, … (main, develop) from the top of the graph down. */
    mainline?: string[];
}

/** A commit placed on a row and a lane. */
export interface GitNode {
    id: string;
    row: number;
    lane: number;
    track: number;
    /** Parent ids inside the data. */
    parents: string[];
    /** Children ids inside the data. */
    children: string[];
    merge: boolean;
}

/**
 * A child → parent line. It leaves the child on `fromLane`, runs down `lane`
 * and enters the parent on `toLane`. A stub (parent not in the data) ends
 * just below the child.
 */
export interface GitLink {
    from: string;
    to: string;
    /** Parent index in the child's parents (0 = first parent). */
    index: number;
    fromRow: number;
    toRow: number;
    fromLane: number;
    lane: number;
    toLane: number;
    track: number;
    stub: boolean;
}

/** A continuous line of lanes: a branch as drawn, from its top commit down. */
export interface GitTrack {
    id: number;
    /** First commit placed on it (its tip), '' while none was. */
    start: string;
    lane: number;
}

export interface GitLayoutResult {
    order: string[];
    nodes: GitNode[];
    byId: Map<string, GitNode>;
    links: GitLink[];
    /** Lanes in use at the widest row. */
    lanes: number;
    tracks: GitTrack[];
}

/**
 * Pure part of `CommitGraph`: row order and lanes, the way `git log --graph`
 * draws them. A commit takes the leftmost lane that waits for it (or a free
 * one as a branch tip), its first parent continues that lane, further parents
 * take the lane already waiting for them or a new one. Lanes that waited for
 * the same commit join there — a branch runs beside its base until the commit
 * it forked from. `mainline` tips reserve the first lanes from the top, so
 * main stays on the left even when feature tips are newer.
 */
export class GitLayout {

    /** ms of a commit date (NaN → 0). */
    public static time(date: string | number): number {
        const t = typeof date === 'number' ? date : Date.parse(date);

        return Number.isFinite(t) ? t : 0;
    }

    /** Row order: every child before its parents; among the ready ones the newest first ('topo' prefers the first parent of the last one). */
    public static order(commits: readonly GitCommit[], mode: GitOrder = 'date'): string[] {
        if (mode === 'given') {
            return commits.map((c) => c.id);
        }

        const index = new Map<string, number>();

        commits.forEach((c, i) => index.set(c.id, i));

        const waiting = new Array<number>(commits.length).fill(0);

        for (const c of commits) {
            for (const p of new Set(c.parents)) {
                const j = index.get(p);

                if (j !== undefined) {
                    waiting[j] = (waiting[j] ?? 0) + 1;
                }
            }
        }

        const times = commits.map((c) => GitLayout.time(c.date));
        // newest first; ties keep the input order
        const before = (a: number, b: number): boolean => (times[a] ?? 0) > (times[b] ?? 0) || ((times[a] ?? 0) === (times[b] ?? 0) && a < b);
        const heap: number[] = [];

        commits.forEach((_, i) => {
            if (waiting[i] === 0) {
                GitLayout.push(heap, i, before);
            }
        });

        const out: string[] = [];
        const done = new Uint8Array(commits.length);
        let preferred = -1;

        while (out.length < commits.length) {
            let i: number;

            if (mode === 'topo' && preferred >= 0 && done[preferred] === 0 && waiting[preferred] === 0) {
                i = preferred;
            } else {
                let next = GitLayout.pop(heap, before);

                while (next !== undefined && done[next] === 1) {
                    next = GitLayout.pop(heap, before);
                }
                if (next === undefined) {
                    // a cycle (bad data): take what is left in input order
                    next = done.indexOf(0);
                }
                i = next;
            }
            done[i] = 1;
            preferred = -1;

            const c = commits[i];

            if (c === undefined) {
                break;
            }
            out.push(c.id);
            for (const p of new Set(c.parents)) {
                const j = index.get(p);

                if (j === undefined) {
                    continue;
                }
                waiting[j] = (waiting[j] ?? 1) - 1;
                if (waiting[j] === 0) {
                    GitLayout.push(heap, j, before);
                    // the last parent that got free: a merged side line is shown before its base continues
                    preferred = j;
                }
            }
        }

        return out;
    }

    public static layout(commits: readonly GitCommit[], options: GitLayoutOptions = {}): GitLayoutResult {
        const byCommit = new Map<string, GitCommit>();

        for (const c of commits) {
            byCommit.set(c.id, c);
        }

        const order = GitLayout.order(commits, options.order ?? 'date');
        const nodes: GitNode[] = [];
        const byId = new Map<string, GitNode>();
        const links: GitLink[] = [];
        const tracks: GitTrack[] = [];
        const lanes: Array<string | null> = [];
        const laneTrack: number[] = [];
        const pending = new Map<string, GitLink[]>();
        let width = 0;

        const track = (lane: number, start: string): number => {
            tracks.push({id: tracks.length, start: start, lane: lane});

            return tracks.length - 1;
        };
        const free = (): number => {
            const i = lanes.indexOf(null);

            if (i >= 0) {
                return i;
            }
            lanes.push(null);
            laneTrack.push(-1);

            return lanes.length - 1;
        };

        for (const tip of new Set(options.mainline ?? [])) {
            if (byCommit.has(tip) && !lanes.includes(tip)) {
                const lane = free();

                lanes[lane] = tip;
                laneTrack[lane] = track(lane, '');
            }
        }

        order.forEach((id, row) => {
            const c = byCommit.get(id);

            if (c === undefined) {
                return;
            }

            const mine: number[] = [];

            lanes.forEach((e, i) => {
                if (e === id) {
                    mine.push(i);
                }
            });

            let lane: number;
            let t: number;

            if (mine.length === 0) {
                lane = free();
                t = track(lane, id);
                laneTrack[lane] = t;
            } else {
                lane = Math.min(...mine);
                t = laneTrack[lane] ?? track(lane, id);
                const tr = tracks[t];

                if (tr !== undefined && tr.start === '') {
                    tr.start = id;
                }
                for (const i of mine) {
                    if (i !== lane) {
                        lanes[i] = null;
                    }
                }
            }
            lanes[lane] = null;

            const parents = [...new Set(c.parents)];
            const inside = parents.filter((p) => byCommit.has(p));
            const node: GitNode = {id: id, row: row, lane: lane, track: t, parents: inside, children: [], merge: parents.length > 1};

            nodes.push(node);
            byId.set(id, node);
            for (const l of pending.get(id) ?? []) {
                l.toRow = row;
                l.toLane = lane;
            }
            pending.delete(id);

            parents.forEach((p, index) => {
                if (!byCommit.has(p)) {
                    links.push({
                        from: id, to: p, index: index, fromRow: row, toRow: row + 1, fromLane: lane, lane: lane, toLane: lane,
                        track: t, stub: true
                    });

                    return;
                }

                let k: number;

                if (index === 0) {
                    k = lane;
                    lanes[lane] = p;
                } else {
                    k = lanes.indexOf(p);
                    if (k < 0) {
                        k = free();
                        lanes[k] = p;
                        laneTrack[k] = track(k, '');
                    }
                }

                const link: GitLink = {
                    from: id, to: p, index: index, fromRow: row, toRow: -1, fromLane: lane, lane: k, toLane: k,
                    track: laneTrack[k] ?? t, stub: false
                };

                links.push(link);
                const list = pending.get(p);

                if (list === undefined) {
                    pending.set(p, [link]);
                } else {
                    list.push(link);
                }
            });

            let used = 0;

            lanes.forEach((e, i) => {
                if (e !== null) {
                    used = i + 1;
                }
            });
            width = Math.max(width, used, lane + 1);
        });

        for (const n of nodes) {
            for (const p of n.parents) {
                byId.get(p)?.children.push(n.id);
            }
        }

        return {order: order, nodes: nodes, byId: byId, links: links.filter((l) => l.toRow >= 0), lanes: width, tracks: tracks};
    }

    /**
     * Points (lane, row) of a link. A step that changes lane and row is drawn
     * as an S-curve across one row gap: out of the child into its lane in the
     * first gap, into the parent in the last gap; vertical steps are straight.
     */
    public static path(link: GitLink): Array<[number, number]> {
        if (link.stub) {
            return [[link.fromLane, link.fromRow], [link.fromLane, link.fromRow + 0.75]];
        }

        const span = link.toRow - link.fromRow;

        if (span <= 1) {
            return [[link.fromLane, link.fromRow], [link.toLane, link.toRow]];
        }

        const pts: Array<[number, number]> = [[link.fromLane, link.fromRow]];

        if (link.lane !== link.fromLane) {
            pts.push([link.lane, link.fromRow + 1]);
        }
        if (link.lane !== link.toLane) {
            pts.push([link.lane, link.toRow - 1]);
        }
        pts.push([link.toLane, link.toRow]);

        return pts.filter((p, i) => i === 0 || p[0] !== pts[i - 1]?.[0] || p[1] !== pts[i - 1]?.[1]);
    }

    /** Links crossing rows first … last (inclusive). */
    public static visible(links: readonly GitLink[], first: number, last: number): GitLink[] {
        return links.filter((l) => l.toRow >= first && l.fromRow <= last);
    }

    /** Two-letter initials of a name ("Ana Ruiz" → "AR", "ana" → "AN"). */
    public static initials(name: string): string {
        const parts = name.trim().split(/[\s._-]+/).filter((p) => p.length > 0);

        if (parts.length === 0) {
            return '?';
        }
        if (parts.length === 1) {
            return (parts[0] ?? '').slice(0, 2).toUpperCase();
        }

        return ((parts[0] ?? '').charAt(0) + (parts[parts.length - 1] ?? '').charAt(0)).toUpperCase();
    }

    /** Small stable string hash (for colours). */
    public static hash(text: string): number {
        let h = 2166136261;

        for (let i = 0; i < text.length; i++) {
            h ^= text.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }

        return h >>> 0;
    }

    private static push(heap: number[], v: number, before: (a: number, b: number) => boolean): void {
        heap.push(v);
        let i = heap.length - 1;

        while (i > 0) {
            const up = (i - 1) >> 1;

            if (!before(heap[i] ?? 0, heap[up] ?? 0)) {
                break;
            }
            [heap[i], heap[up]] = [heap[up] ?? 0, heap[i] ?? 0];
            i = up;
        }
    }

    private static pop(heap: number[], before: (a: number, b: number) => boolean): number | undefined {
        const top = heap[0];
        const last = heap.pop();

        if (heap.length > 0 && last !== undefined) {
            heap[0] = last;
            let i = 0;

            for (;;) {
                const l = i * 2 + 1;
                const r = l + 1;
                let m = i;

                if (l < heap.length && before(heap[l] ?? 0, heap[m] ?? 0)) {
                    m = l;
                }
                if (r < heap.length && before(heap[r] ?? 0, heap[m] ?? 0)) {
                    m = r;
                }
                if (m === i) {
                    break;
                }
                [heap[i], heap[m]] = [heap[m] ?? 0, heap[i] ?? 0];
                i = m;
            }
        }

        return top;
    }

}
