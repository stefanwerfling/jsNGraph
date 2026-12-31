import { Color } from '../util/Color';
import { ChartRange, ChartRect, ChartScale } from './ChartScale';
import { ChartSurface } from './ChartSurface';
import { ChartThemeTokens } from './ChartTheme';
import { PlacedRunStep, RunBreak, RunStep, RunStepStatus, RunTimelineLayout } from './RunTimelineLayout';

export interface RunTimelineOptions {
    /** Steps (times on one axis, e.g. from `RunTimelineLayout.squeeze`). */
    steps?: RunStep[];
    /** Cut idle gaps (see `RunTimelineLayout.squeeze`); axis labels show real time. */
    breaks?: RunBreak[];
    theme?: 'dark' | 'light' | Partial<ChartThemeTokens>;
    /** Lane caption (default: the lane id, shortened). */
    laneLabel?: (lane: string) => string;
    /** Text of a time in ms after the start (axis, tooltip). */
    timeFormat?: (ms: number) => string;
    /** Bar colour per status (any CSS colour). */
    colors?: Partial<Record<RunStepStatus, string>>;
    /** Height of a lane in px (default 26). */
    laneHeight?: number;
    /** Width of the lane captions in px (default 110, 0 = none). */
    labelWidth?: number;
}

export interface RunTimelineEvents extends Record<string, unknown> {
    /** The step under the pointer; null when it leaves. */
    stepHover: {step: RunStep; index: number} | null;
    stepClick: {step: RunStep; index: number; originalEvent: MouseEvent};
    /** Click beside the bars: the time there (for a replay seek). */
    seek: {time: number};
}

/**
 * Run timeline: the steps of a run over time as bars on one lane per token (a Gantt / waterfall of a process run).
 * Waiting steps are hatched, failed ones red; cut idle gaps are marked with their real length; a cursor follows a
 * replay (`setTime`). Hover tooltip, click on a step or beside it. Canvas, zero dependencies.
 *
 *     const t = new RunTimeline(el, {steps: [{lane: 'k1', node: 'a', start: 0, end: 40, status: 'success'}]});
 *     replay.on('time', (e) => t.setTime(e.time));
 */
export class RunTimeline extends ChartSurface<RunTimelineEvents> {

    /** Default bar colours. */
    public static readonly COLORS: Readonly<Record<RunStepStatus, string>> = {
        success: '#12a86b',
        error: '#e0365a',
        waiting: '#dc9a06',
        running: '#1597c4'
    };

    private static readonly AXIS_H = 24;
    private static readonly PAD = 8;

    private steps: RunStep[] = [];
    private breaks: RunBreak[] = [];
    private lanes: string[] = [];
    private placed: PlacedRunStep[] = [];
    private plot: ChartRect = {x: 0, y: 0, w: 0, h: 0};
    private range: ChartRange = {min: 0, max: 1};
    private time: number | null = null;
    private selected: number | null = null;
    private hovered: PlacedRunStep | null = null;
    private pointer: {x: number; y: number} | null = null;
    private readonly laneLabel: (lane: string) => string;
    private readonly timeFormat: (ms: number) => string;
    private readonly colors: Record<RunStepStatus, string>;
    private readonly laneHeight: number;
    private readonly labelWidth: number;

    public constructor(container: HTMLElement, options: RunTimelineOptions = {}) {
        super(container, options.theme);
        this.laneLabel = options.laneLabel ?? ((lane) => (lane.length > 14 ? `${lane.slice(0, 13)}…` : lane));
        this.timeFormat = options.timeFormat ?? RunTimeline.formatMs;
        this.colors = {...RunTimeline.COLORS, ...options.colors};
        this.laneHeight = options.laneHeight ?? 26;
        this.labelWidth = options.labelWidth ?? 110;
        this.root.addEventListener('pointermove', this.onMove);
        this.root.addEventListener('pointerleave', this.onLeave);
        this.root.addEventListener('click', this.onClick);
        this.setSteps(options.steps ?? [], options.breaks ?? []);
    }

    /** Height in px that shows `lanes` lanes (for the container). */
    public static heightFor(lanes: number, laneHeight = 26): number {
        return (Math.max(1, lanes) * laneHeight) + RunTimeline.AXIS_H + (2 * RunTimeline.PAD);
    }

    /** A duration as short text: 850 ms, 4.2 s, 3 m 10 s, 2 h 5 m, 3 d 4 h. */
    public static formatMs(ms: number): string {
        const v = Math.max(0, ms);

        if (v < 1000) {
            return `${Math.round(v)} ms`;
        }
        if (v < 60000) {
            return `${(Math.round(v / 100) / 10).toString()} s`;
        }

        const s = Math.floor(v / 1000);
        const d = Math.floor(s / 86400);
        const h = Math.floor((s % 86400) / 3600);
        const m = Math.floor((s % 3600) / 60);

        if (d > 0) {
            return h > 0 ? `${d} d ${h} h` : `${d} d`;
        }
        if (h > 0) {
            return m > 0 ? `${h} h ${m} m` : `${h} h`;
        }

        const rest = s % 60;
        return rest > 0 ? `${m} m ${rest} s` : `${m} m`;
    }

    /** New steps (and cut gaps). */
    public setSteps(steps: readonly RunStep[], breaks: readonly RunBreak[] = []): void {
        this.steps = steps.map((s) => ({...s}));
        this.breaks = breaks.map((b) => ({...b}));
        this.lanes = RunTimelineLayout.lanes(this.steps);
        this.range = RunTimelineLayout.extent(this.steps);
        this.range = {min: Math.min(0, this.range.min), max: this.range.max};
        this.hovered = null;
        if (this.selected !== null && this.selected >= this.steps.length) {
            this.selected = null;
        }
        this.redraw();
    }

    public getSteps(): RunStep[] {
        return this.steps.map((s) => ({...s}));
    }

    public getLanes(): string[] {
        return this.lanes.slice();
    }

    /** Cursor at a time (e.g. the replay time); null hides it. */
    public setTime(time: number | null): void {
        this.time = time;
        this.redraw();
    }

    public getTime(): number | null {
        return this.time;
    }

    /** Outline a step (index into the steps); null clears. */
    public select(index: number | null): void {
        this.selected = index;
        this.redraw();
    }

    public getSelected(): number | null {
        return this.selected;
    }

    public override destroy(): void {
        this.root.removeEventListener('pointermove', this.onMove);
        this.root.removeEventListener('pointerleave', this.onLeave);
        this.root.removeEventListener('click', this.onClick);
        super.destroy();
    }

    protected draw(ctx: CanvasRenderingContext2D): boolean {
        const {theme} = this;
        const pad = RunTimeline.PAD;
        const left = this.labelWidth > 0 ? this.labelWidth + pad : pad;

        ctx.clearRect(0, 0, this.width, this.height);
        this.plot = {
            x: left,
            y: pad,
            w: Math.max(10, this.width - left - (2 * pad)),
            h: Math.max(this.laneHeight, this.height - pad - RunTimeline.AXIS_H - pad)
        };

        const rect = this.plot;
        const laneH = Math.min(this.laneHeight, rect.h / Math.max(1, this.lanes.length));

        // lane bands and captions
        ctx.save();
        ctx.font = ChartSurface.FONT;
        ctx.textBaseline = 'middle';
        this.lanes.forEach((lane, i) => {
            const y = rect.y + (i * laneH);

            if (i % 2 === 1 && theme.band !== '') {
                ctx.fillStyle = theme.band;
                ctx.fillRect(rect.x, y, rect.w, laneH);
            }
            if (this.labelWidth > 0) {
                ctx.fillStyle = theme.text;
                ctx.textAlign = 'right';
                ctx.fillText(this.laneLabel(lane), rect.x - 8, y + (laneH / 2), this.labelWidth);
            }
        });
        ctx.restore();

        this.drawXAxis({x: rect.x, y: rect.y, w: rect.w, h: this.lanes.length * laneH}, this.range, {
            grid: true,
            format: (v) => this.timeFormat(RunTimelineLayout.realTime(v, this.breaks))
        });

        this.placed = RunTimelineLayout.place(this.steps, this.lanes, rect, this.range, laneH, Math.max(6, laneH - 8));

        for (const p of this.placed) {
            this.drawBar(ctx, p);
        }

        this.drawBreaks(ctx, rect, this.lanes.length * laneH);
        this.drawCursor(ctx, rect, this.lanes.length * laneH);
        this.drawTooltip(ctx);

        return false;
    }

    private toX(t: number): number {
        return ChartScale.toPx(t, this.range, this.plot.x, this.plot.x + this.plot.w);
    }

    private drawBar(ctx: CanvasRenderingContext2D, p: PlacedRunStep): void {
        const color = this.colors[p.step.status];
        const waiting = p.step.status === 'waiting';
        const active = this.hovered?.index === p.index || this.selected === p.index;

        ctx.save();
        ctx.beginPath();
        ctx.roundRect(p.x, p.y, p.w, p.h, Math.min(3, p.w / 2));
        ctx.fillStyle = waiting ? Color.withAlpha(color, 0.18) : color;
        ctx.fill();

        if (waiting) {
            // diagonal hatching
            ctx.clip();
            ctx.strokeStyle = Color.withAlpha(color, 0.7);
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (let x = p.x - p.h; x < p.x + p.w; x += 6) {
                ctx.moveTo(x, p.y + p.h);
                ctx.lineTo(x + p.h, p.y);
            }
            ctx.stroke();
        }
        ctx.restore();

        if (active) {
            ctx.save();
            ctx.beginPath();
            ctx.roundRect(p.x - 1.5, p.y - 1.5, p.w + 3, p.h + 3, 4);
            ctx.strokeStyle = this.selected === p.index ? this.theme.select : this.theme.hover;
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.restore();
        }

        // label inside when it fits
        const text = p.step.label ?? p.step.node;

        ctx.save();
        ctx.font = ChartSurface.FONT;

        if (p.w > ctx.measureText(text).width + 10) {
            ctx.fillStyle = waiting ? this.theme.title : '#ffffff';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(text, p.x + 5, p.y + (p.h / 2));
        }
        ctx.restore();
    }

    private drawBreaks(ctx: CanvasRenderingContext2D, rect: ChartRect, h: number): void {
        if (this.breaks.length === 0) {
            return;
        }

        ctx.save();
        ctx.font = ChartSurface.FONT;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';

        for (const b of this.breaks) {
            const x = this.toX(b.at);

            ctx.strokeStyle = this.theme.axis;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(Math.round(x) + 0.5, rect.y);
            ctx.lineTo(Math.round(x) + 0.5, rect.y + h);
            ctx.stroke();
            ctx.setLineDash([]);

            const text = `+${this.timeFormat(b.cut)}`;
            const w = ctx.measureText(text).width + 8;

            ctx.fillStyle = this.theme.pill;
            ctx.fillRect(x - (w / 2), rect.y + h - 16, w, 15);
            ctx.fillStyle = this.theme.text;
            ctx.fillText(text, x, rect.y + h - 3);
        }
        ctx.restore();
    }

    private drawCursor(ctx: CanvasRenderingContext2D, rect: ChartRect, h: number): void {
        if (this.time === null) {
            return;
        }

        const x = Math.round(this.toX(Math.min(this.range.max, Math.max(this.range.min, this.time)))) + 0.5;

        ctx.save();
        ctx.strokeStyle = this.theme.marker;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, rect.y - 4);
        ctx.lineTo(x, rect.y + h + 4);
        ctx.stroke();
        ctx.fillStyle = this.theme.marker;
        ctx.beginPath();
        ctx.moveTo(x - 4, rect.y - 6);
        ctx.lineTo(x + 4, rect.y - 6);
        ctx.lineTo(x, rect.y - 1);
        ctx.fill();
        ctx.restore();
    }

    private drawTooltip(ctx: CanvasRenderingContext2D): void {
        const p = this.hovered;
        const at = this.pointer;

        if (p === null || at === null) {
            return;
        }

        const s = p.step;
        const real = RunTimelineLayout.realTime(s.end, this.breaks) - RunTimelineLayout.realTime(s.start, this.breaks);
        const lines = [`${s.label ?? s.node} · ${this.timeFormat(real)}`];

        if (s.message !== undefined && s.message !== '') {
            lines.push(s.message.length > 90 ? `${s.message.slice(0, 89)}…` : s.message);
        }

        ctx.save();
        ctx.font = `600 ${ChartSurface.FONT}`;

        const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 22;
        const h = (lines.length * 16) + 8;
        const x = Math.max(4, Math.min(this.width - w - 4, at.x + 12));
        const y = Math.max(4, at.y - h - 6);
        const color = this.colors[s.status];

        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 5);
        ctx.fillStyle = Color.withAlpha(this.theme.background, 0.95);
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.fillRect(x + 7, y + 9, 8, 8);
        ctx.fillStyle = this.theme.title;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        lines.forEach((l, i) => {
            ctx.font = i === 0 ? `600 ${ChartSurface.FONT}` : ChartSurface.FONT;
            ctx.fillText(l, x + 19, y + 12 + (i * 16));
        });
        ctx.restore();
    }

    private readonly onMove = (e: PointerEvent): void => {
        const p = this.local(e);
        const hit = RunTimelineLayout.hit(this.placed, p.x, p.y);
        const before = this.hovered;

        this.pointer = p;
        this.hovered = hit;
        this.root.style.cursor = hit !== null ? 'pointer' : (this.inPlot(p.x, p.y) && this.events.has('seek') ? 'crosshair' : '');
        if (hit !== null || before !== null) {
            this.redraw();
        }
        if (hit?.index !== before?.index) {
            this.events.emit('stepHover', hit === null ? null : {step: {...hit.step}, index: hit.index});
        }
    };

    private readonly onLeave = (): void => {
        this.pointer = null;
        if (this.hovered !== null) {
            this.hovered = null;
            this.events.emit('stepHover', null);
            this.redraw();
        }
    };

    private readonly onClick = (e: MouseEvent): void => {
        const p = this.local(e);
        const hit = RunTimelineLayout.hit(this.placed, p.x, p.y);

        if (hit !== null) {
            this.selected = hit.index;
            this.redraw();
            this.events.emit('stepClick', {step: {...hit.step}, index: hit.index, originalEvent: e});
            return;
        }

        if (this.inPlot(p.x, p.y)) {
            this.events.emit('seek', {time: ChartScale.fromPx(p.x, this.range, this.plot.x, this.plot.x + this.plot.w)});
        }
    };

    private inPlot(x: number, y: number): boolean {
        const r = this.plot;

        return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + (this.lanes.length * this.laneHeight) + RunTimeline.AXIS_H;
    }

}
