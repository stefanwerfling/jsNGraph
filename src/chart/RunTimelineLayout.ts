import { ChartRange, ChartRect } from './ChartScale';

/** Status of a run step: the colour of its bar (waiting = hatched). */
export type RunStepStatus = 'success' | 'error' | 'waiting' | 'running';

/** One step of a run on a lane (e.g. one entry run of one token). Times in ms (absolute or relative). */
export interface RunStep {
    /** Lane (e.g. the token id); lanes are ordered by their first step. */
    lane: string;
    /** Node / entry id (handed back in the events, e.g. to select it in a graph). */
    node: string;
    /** Bar text and tooltip title (default: node). */
    label?: string;
    start: number;
    end: number;
    status: RunStepStatus;
    /** Tooltip line. */
    message?: string;
    /** Badge glyph for a replay (see `WorkflowRun.fromSteps`). */
    icon?: 'person' | 'clock' | 'pause';
}

/** A cut idle gap: at `at` (squeezed time) `cut` ms of real time were left out. */
export interface RunBreak {
    at: number;
    cut: number;
}

/** Steps on a squeezed time axis starting at 0. */
export interface RunSqueezed {
    steps: RunStep[];
    breaks: RunBreak[];
    /** Real time of 0 (the earliest start). */
    origin: number;
}

/** A step placed in the plot. */
export interface PlacedRunStep {
    index: number;
    step: RunStep;
    lane: number;
    x: number;
    y: number;
    w: number;
    h: number;
}

/**
 * Pure geometry of the `RunTimeline`: lanes, the time extent, bar rectangles, hit testing and squeezing long idle
 * gaps (a process that waited two days for a person shows its steps side by side, the gap marked).
 */
export class RunTimelineLayout {

    /** Minimal bar width in px (instant steps stay visible). */
    public static readonly MIN_W = 2;

    /** Lane ids, ordered by their first step. */
    public static lanes(steps: readonly RunStep[]): string[] {
        const first = new Map<string, number>();

        for (const s of steps) {
            first.set(s.lane, Math.min(first.get(s.lane) ?? Infinity, s.start));
        }

        return [...first.entries()].sort((a, b) => a[1] - b[1]).map(([lane]) => lane);
    }

    /** Time extent of the steps ({0, 1} when empty). */
    public static extent(steps: readonly RunStep[]): ChartRange {
        if (steps.length === 0) {
            return {min: 0, max: 1};
        }

        let min = Infinity;
        let max = -Infinity;

        for (const s of steps) {
            min = Math.min(min, s.start);
            max = Math.max(max, s.end, s.start);
        }

        return {min, max: max > min ? max : min + 1};
    }

    /**
     * Shift the steps to start at 0 and shorten every idle gap longer than `maxGap` to `maxGap`: time in which no
     * step runs — waiting steps do not count, so a task open for days shrinks too (its bar spans the break), also
     * after the last step. Order and overlaps stay; `breaks` say where how much was cut.
     */
    public static squeeze(steps: readonly RunStep[], maxGap = Infinity): RunSqueezed {
        if (steps.length === 0) {
            return {steps: [], breaks: [], origin: 0};
        }

        const origin = RunTimelineLayout.extent(steps).min;
        // busy intervals (waiting steps are idle time), merged; the very end closes the last gap
        const sorted = steps.filter((s) => s.status !== 'waiting').sort((a, b) => a.start - b.start);
        const busy: [number, number][] = [];
        const extent = RunTimelineLayout.extent(steps);

        sorted.push({lane: '', node: '', start: extent.max, end: extent.max, status: 'success'});

        for (const s of sorted) {
            const last = busy[busy.length - 1];
            const end = Math.max(s.start, s.end);

            if (last !== undefined && s.start <= last[1]) {
                last[1] = Math.max(last[1], end);
            } else {
                busy.push([s.start, end]);
            }
        }

        // gaps longer than maxGap, each cut to maxGap
        const cuts: {from: number; to: number; cut: number}[] = [];

        for (let i = 1; i < busy.length; i++) {
            const from = busy[i - 1]![1];
            const to = busy[i]![0];

            if (to - from > maxGap) {
                cuts.push({from, to, cut: to - from - maxGap});
            }
        }

        // real -> squeezed: minus all cuts before t; inside a cut gap the kept part grows to maxGap, then stays
        const map = (t: number): number => {
            let shift = 0;

            for (const c of cuts) {
                if (t >= c.to) {
                    shift += c.cut;
                } else if (t > c.from) {
                    return c.from - origin - shift + Math.min(t - c.from, maxGap);
                }
            }

            return t - origin - shift;
        };

        const breaks: RunBreak[] = cuts.map((c) => ({at: map(c.from) + (maxGap / 2), cut: c.cut}));

        return {
            steps: steps.map((s) => ({...s, start: map(s.start), end: map(Math.max(s.start, s.end))})),
            breaks,
            origin
        };
    }

    /** Real time (ms after the origin) of a squeezed time. */
    public static realTime(t: number, breaks: readonly RunBreak[]): number {
        let real = t;

        for (const b of breaks) {
            if (t >= b.at) {
                real += b.cut;
            }
        }

        return real;
    }

    /** Bars of the steps in `rect` (lanes of `laneHeight` from the top, bars `barHeight` high). */
    public static place(steps: readonly RunStep[], lanes: readonly string[], rect: ChartRect, range: ChartRange,
        laneHeight: number, barHeight: number): PlacedRunStep[] {
        const span = range.max - range.min || 1;
        const index = new Map(lanes.map((l, i) => [l, i]));

        return steps.flatMap((step, i): PlacedRunStep[] => {
            const lane = index.get(step.lane);

            if (lane === undefined) {
                return [];
            }

            const x = rect.x + ((step.start - range.min) / span) * rect.w;
            const x2 = rect.x + ((Math.max(step.start, step.end) - range.min) / span) * rect.w;

            return [{
                index: i,
                step,
                lane,
                x,
                y: rect.y + (lane * laneHeight) + ((laneHeight - barHeight) / 2),
                w: Math.max(RunTimelineLayout.MIN_W, x2 - x),
                h: barHeight
            }];
        });
    }

    /** The bar under a point (the last drawn wins; 3 px tolerance around thin bars). */
    public static hit(placed: readonly PlacedRunStep[], x: number, y: number): PlacedRunStep | null {
        for (let i = placed.length - 1; i >= 0; i--) {
            const p = placed[i]!;
            const pad = p.w < 6 ? 3 : 0;

            if (x >= p.x - pad && x <= p.x + p.w + pad && y >= p.y && y <= p.y + p.h) {
                return p;
            }
        }

        return null;
    }

}
