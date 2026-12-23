import { GanttData, GanttTask } from './GanttTypes';

/** A row of the timeline: a group's summary or one task. */
export interface GanttRow {
    kind: 'group' | 'task';
    id: string;
    group: string;
    /** Top of the row in px from the first row. */
    y: number;
    h: number;
}

/** Span and size of a group, from its tasks (null start/end when it has none). */
export interface GanttGroupStats {
    start: number | null;
    end: number | null;
    tasks: number;
    done: number;
    days: number;
}

export type GanttDragMode = 'move' | 'start' | 'end';

/** Horizontal placement of a bar in px. */
export interface GanttBox {
    x: number;
    w: number;
}

/**
 * Pure part of `GanttTimeline`: UTC day numbers, week ticks, rows, bar boxes,
 * drag maths and per-person load. Days are integers (days since 1970-01-01,
 * UTC), so daylight-saving shifts never move a bar.
 */
export class GanttLayout {

    private static readonly DAY_MS = 86400000;

    /** 'YYYY-MM-DD' → day number (NaN for anything else). */
    public static day(iso: string): number {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);

        if (m === null) {
            return NaN;
        }

        return Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / GanttLayout.DAY_MS);
    }

    /** Day number → 'YYYY-MM-DD'. */
    public static iso(day: number): string {
        return new Date(day * GanttLayout.DAY_MS).toISOString().slice(0, 10);
    }

    /** Weekday of a day number, 0 = Monday … 6 = Sunday. */
    public static weekday(day: number): number {
        // 1970-01-01 was a Thursday.
        return ((day % 7) + 7 + 3) % 7;
    }

    /** The Monday on or before `day`. */
    public static monday(day: number): number {
        return day - GanttLayout.weekday(day);
    }

    /** Mondays in [from, to]. */
    public static ticks(from: number, to: number): number[] {
        const out: number[] = [];
        let d = GanttLayout.monday(from);

        if (d < from) {
            d += 7;
        }
        for (; d <= to; d += 7) {
            out.push(d);
        }

        return out;
    }

    /** Monday to Friday between two days (inclusive). */
    public static workdays(start: number, end: number): number {
        let n = 0;

        for (let d = start; d <= end; d++) {
            if (GanttLayout.weekday(d) < 5) {
                n++;
            }
        }

        return n;
    }

    /** Short date label such as "Jan 4" (UTC, so the label is the day itself). */
    public static label(day: number, locale = 'en', options: Intl.DateTimeFormatOptions = {month: 'short', day: 'numeric'}): string {
        return new Intl.DateTimeFormat(locale, {...options, timeZone: 'UTC'}).format(new Date(day * GanttLayout.DAY_MS));
    }

    /** First start and last end over all tasks (null when there are none). */
    public static extent(tasks: ReadonlyArray<GanttTask>): {from: number; to: number} | null {
        let from = Infinity;
        let to = -Infinity;

        for (const t of tasks) {
            const s = GanttLayout.day(t.start);
            const e = GanttLayout.day(t.end);

            if (Number.isFinite(s) && Number.isFinite(e)) {
                from = Math.min(from, s, e);
                to = Math.max(to, s, e);
            }
        }

        return Number.isFinite(from) ? {from, to} : null;
    }

    /** Default visible range: the data from the Monday before to the Sunday after (+ `pad` days). */
    public static range(data: GanttData, pad = 0): {from: number; to: number} {
        const ext = GanttLayout.extent(data.tasks) ?? {from: GanttLayout.day(new Date().toISOString()), to: GanttLayout.day(new Date().toISOString()) + 27};
        const from = GanttLayout.monday(ext.from - pad);

        return {from, to: GanttLayout.monday(ext.to + pad) + 6};
    }

    public static stats(group: string, tasks: ReadonlyArray<GanttTask>): GanttGroupStats {
        let start: number | null = null;
        let end: number | null = null;
        let n = 0;
        let done = 0;

        for (const t of tasks) {
            if (t.group !== group) {
                continue;
            }
            const s = GanttLayout.day(t.start);
            const e = GanttLayout.day(t.end);

            n++;
            if (t.done === true) {
                done++;
            }
            if (Number.isFinite(s) && Number.isFinite(e)) {
                start = start === null ? Math.min(s, e) : Math.min(start, s, e);
                end = end === null ? Math.max(s, e) : Math.max(end, s, e);
            }
        }

        return {start, end, tasks: n, done, days: start !== null && end !== null ? end - start + 1 : 0};
    }

    /**
     * Rows top to bottom: every group's summary, then its tasks (in data order)
     * unless the group's id is in `collapsed`. Tasks of unknown groups are left out.
     */
    public static rows(data: GanttData, rowHeight: number, groupHeight: number, collapsed: ReadonlySet<string> = new Set()): GanttRow[] {
        const out: GanttRow[] = [];
        const byGroup = new Map<string, GanttTask[]>();
        let y = 0;

        for (const t of data.tasks) {
            const list = byGroup.get(t.group);

            if (list !== undefined) {
                list.push(t);
            } else {
                byGroup.set(t.group, [t]);
            }
        }
        for (const g of data.groups) {
            out.push({kind: 'group', id: g.id, group: g.id, y, h: groupHeight});
            y += groupHeight;
            if (collapsed.has(g.id)) {
                continue;
            }
            for (const t of byGroup.get(g.id) ?? []) {
                out.push({kind: 'task', id: t.id, group: g.id, y, h: rowHeight});
                y += rowHeight;
            }
        }

        return out;
    }

    /** Box of days [start, end] (inclusive) on a scale starting at `from`. */
    public static box(start: number, end: number, from: number, pxPerDay: number): GanttBox {
        const a = Math.min(start, end);
        const b = Math.max(start, end);

        return {x: (a - from) * pxPerDay, w: (b - a + 1) * pxPerDay};
    }

    /** Day under an x position (px from the scale start). */
    public static dayAt(x: number, from: number, pxPerDay: number): number {
        return from + Math.floor(x / pxPerDay);
    }

    /** Whole days a pointer moved. */
    public static snap(dx: number, pxPerDay: number): number {
        return pxPerDay > 0 ? Math.round(dx / pxPerDay) : 0;
    }

    /**
     * New [start, end] after dragging by `delta` days: 'move' shifts both,
     * 'start'/'end' resize one side but keep at least `minDays` days.
     */
    public static drag(start: number, end: number, mode: GanttDragMode, delta: number, minDays = 1): {start: number; end: number} {
        if (mode === 'move') {
            return {start: start + delta, end: end + delta};
        }
        const keep = Math.max(1, minDays) - 1;

        if (mode === 'start') {
            return {start: Math.min(start + delta, end - keep), end};
        }

        return {start, end: Math.max(end + delta, start + keep)};
    }

    /**
     * Load per person and day in [from, to]: every task adds `weight(task)` on
     * each of its workdays to each of its people (default 1 = "tasks at the
     * same time"); weekends stay 0.
     */
    public static load(tasks: ReadonlyArray<GanttTask>, from: number, to: number,
        weight: (task: GanttTask) => number = () => 1): Map<string, number[]> {
        const out = new Map<string, number[]>();
        const n = Math.max(0, to - from + 1);

        for (const t of tasks) {
            if (t.milestone === true || t.done === true) {
                continue;
            }
            const s = Math.max(from, GanttLayout.day(t.start));
            const e = Math.min(to, GanttLayout.day(t.end));
            const w = weight(t);

            if (!(e >= s) || !(w > 0)) {
                continue;
            }
            for (const p of t.people ?? []) {
                let row = out.get(p);

                if (row === undefined) {
                    row = new Array<number>(n).fill(0);
                    out.set(p, row);
                }
                for (let d = s; d <= e; d++) {
                    if (GanttLayout.weekday(d) < 5) {
                        row[d - from] = (row[d - from] ?? 0) + w;
                    }
                }
            }
        }

        return out;
    }

    /** Rough width of a label in px (no layout engine needed): average glyph width × length. */
    public static textWidth(text: string, size = 11): number {
        let w = 0;

        for (const ch of text) {
            w += /[il.,:;'|! ]/.test(ch) ? 0.3 : /[mwMW@]/.test(ch) ? 0.85 : /[A-Z0-9]/.test(ch) ? 0.64 : 0.54;
        }

        return w * size;
    }

    /** Chip text for a name: first letters of the first two words. */
    public static initials(name: string): string {
        const words = name.trim().split(/\s+/).filter((w) => w.length > 0);

        return words.slice(0, 2).map((w) => (w[0] as string).toUpperCase()).join('');
    }
}
