import { HandoffFlow, HandoffLane, HandoffLaneKind, HandoffLayout, HandoffLayoutOptions, HandoffLayoutResult, HandoffStep } from './HandoffLayout';
import { Widget, WidgetDom } from './WidgetBase';

export type HandoffState = 'idle' | 'waiting' | 'running' | 'done' | 'failed' | 'skipped';

/** Status of the whole run. */
export type HandoffRunStatus = 'idle' | 'running' | 'waiting' | 'paused' | 'done' | 'failed';

export type HandoffStyleVar = 'surface' | 'surface2' | 'ink' | 'muted' | 'hair' | 'edge' | 'accent' | 'ok' | 'warn' | 'bad';

export interface HandoffStepInfo {
    step: HandoffStep;
    lane: HandoffLane;
    state: HandoffState;
    /** 0…1 while running. */
    progress: number;
    /** Run clock (s) when it started / finished, null if not yet. */
    startedAt: number | null;
    endedAt: number | null;
}

export interface HandoffLanesOptions extends HandoffLayoutOptions {
    flow?: HandoffFlow;
    theme?: 'auto' | 'light' | 'dark';
    /** Width of the lane label column in px (default 168). */
    labelWidth?: number;
    /** Run speed factor (default 1). */
    speed?: number;
    /** Approvals pass on their own after a short wait (default false = someone clicks Approve). */
    autoApprove?: boolean;
    /** Button texts. */
    approveText?: string;
    rejectText?: string;
    /** Header texts per run status. */
    statusText?: Partial<Record<HandoffRunStatus, string>>;
    ariaLabel?: string;
}

export interface HandoffLanesEvents extends Record<string, unknown> {
    stepClick: HandoffStepInfo;
    stepHover: HandoffStepInfo | null;
    laneHover: string | null;
    stateChange: {id: string; state: HandoffState; previous: HandoffState; time: number};
    approvalRequest: HandoffStepInfo;
    runEnd: {status: 'done' | 'failed'; time: number};
}

interface StepRun {
    state: HandoffState;
    elapsed: number;
    progress: number;
    startedAt: number | null;
    endedAt: number | null;
}

interface StepView {
    el: HTMLDivElement;
    glyph: HTMLSpanElement | null;
    bar: HTMLElement | null;
    shown: string;
}

interface EdgeView {
    from: string;
    to: string;
    g: SVGGElement;
    shown: string;
}

/**
 * Handoff swimlanes: who does what in a run and where the work changes hands.
 * One lane per person, agent or tool; steps are cards in their lane, ordered
 * in columns by their handoffs (orthogonal arrows), approvals are diamonds you
 * approve in place, start/end are small circles. `play()` runs the flow on its
 * own clock — a step starts once everything before it is done, approvals wait
 * for `approve`/`reject` (or the buttons), a failure skips what depends on it —
 * or a host drives a real run with `setStepState`. Header shows "n of m" and
 * the run status. DOM + one SVG for the arrows; text keeps its size, the board
 * scrolls sideways when narrow (lane labels stay put).
 */
export class HandoffLanes extends Widget<HandoffLanesEvents, HandoffStyleVar> {

    private static readonly ICONS: Readonly<Record<HandoffLaneKind | 'check' | 'cross' | 'skip' | 'wait', string>> = {
        person: '<circle cx="8" cy="5.4" r="2.6"/><path d="M3 14c.6-3 2.6-4.4 5-4.4s4.4 1.4 5 4.4"/>',
        agent: '<path d="M8 1.6l1.5 4.9 4.9 1.5-4.9 1.5L8 14.4 6.5 9.5 1.6 8l4.9-1.5z"/>',
        tool: '<path d="M8 1.8l5.5 3.1v6.2L8 14.2l-5.5-3.1V4.9z"/><path d="M2.5 4.9L8 8l5.5-3.1M8 8v6.2"/>',
        check: '<path d="M3.5 8.5l3 2.9 6-6.6"/>',
        cross: '<path d="M4.5 4.5l7 7m0-7l-7 7"/>',
        skip: '<path d="M4 8h8"/>',
        wait: '<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.2l2 1.3"/>'
    };

    private static readonly STATUS: Readonly<Record<HandoffRunStatus, string>> = {
        idle: 'Ready', running: 'Running', waiting: 'Waiting for approval', paused: 'Paused', done: 'Done', failed: 'Failed'
    };

    private flow: HandoffFlow = {lanes: [], steps: []};
    private layout: HandoffLayoutResult = {boxes: [], edges: [], columns: 0, width: 0, height: 0, laneHeight: 64};
    private readonly layoutOptions: HandoffLayoutOptions;
    private readonly labelWidth: number;
    private readonly approveText: string;
    private readonly rejectText: string;
    private readonly statusText: Record<HandoffRunStatus, string>;
    private speed: number;
    private autoApprove: boolean;
    private runs = new Map<string, StepRun>();
    private clock = 0;
    private started = false;
    private isPaused = false;
    private ended = false;
    private raf = 0;
    private last = 0;
    private selected: string | null = null;
    private hoverStep: string | null = null;
    private hoverLane: string | null = null;
    private highlighted: Set<string> | null = null;

    private readonly head: HTMLDivElement;
    private readonly titleEl: HTMLSpanElement;
    private readonly countEl: HTMLSpanElement;
    private readonly statusEl: HTMLSpanElement;
    private readonly scroll: HTMLDivElement;
    private readonly board: HTMLDivElement;
    private stepViews = new Map<string, StepView>();
    private edgeViews: EdgeView[] = [];
    private laneEls = new Map<string, HTMLDivElement>();

    public constructor(container: HTMLElement, options: HandoffLanesOptions = {}) {
        super(container, '', {theme: options.theme ?? 'auto', animate: true, ariaLabel: options.ariaLabel}, 'hl');
        HandoffStyles.ensure();
        this.layoutOptions = {laneHeight: options.laneHeight, columnWidth: options.columnWidth, cardWidth: options.cardWidth,
            cardHeight: options.cardHeight, markerSize: options.markerSize, padding: options.padding};
        this.labelWidth = options.labelWidth ?? 168;
        this.speed = options.speed ?? 1;
        this.autoApprove = options.autoApprove ?? false;
        this.approveText = options.approveText ?? 'Approve';
        this.rejectText = options.rejectText ?? 'Reject';
        this.statusText = {...HandoffLanes.STATUS, ...(options.statusText ?? {})};

        this.head = HandoffLanes.div('hl-head');
        this.titleEl = document.createElement('span');
        this.titleEl.className = 'hl-title';
        this.countEl = document.createElement('span');
        this.countEl.className = 'hl-count';
        this.statusEl = document.createElement('span');
        this.statusEl.className = 'hl-status';
        this.head.append(this.titleEl, this.countEl, this.statusEl);
        this.scroll = HandoffLanes.div('hl-scroll');
        this.board = HandoffLanes.div('hl-board');
        this.scroll.appendChild(this.board);
        this.root.append(this.head, this.scroll);

        this.board.addEventListener('click', this.onClick);
        this.board.addEventListener('pointerover', this.onOver);
        this.board.addEventListener('pointerleave', this.onLeave);
        if (options.flow !== undefined) {
            this.setFlow(options.flow);
        }
    }

    // ---- data -------------------------------------------------------------------------------------------------

    /** Replace the flow (resets the run). */
    public setFlow(flow: HandoffFlow): void {
        this.flow = HandoffLanes.copyFlow(flow);
        this.layout = HandoffLayout.layout(this.flow, this.layoutOptions);
        if (this.selected !== null && !this.flow.steps.some((s) => s.id === this.selected)) {
            this.selected = null;
        }
        this.highlighted = null;
        this.hoverStep = null;
        this.hoverLane = null;
        this.resetRuns();
        this.build();
        this.paint();
    }

    public getFlow(): HandoffFlow {
        return HandoffLanes.copyFlow(this.flow);
    }

    public getLayout(): HandoffLayoutResult {
        return {...this.layout, boxes: this.layout.boxes.map((b) => ({...b})),
            edges: this.layout.edges.map((e) => ({...e, points: e.points.map((p) => ({...p}))}))};
    }

    // ---- run --------------------------------------------------------------------------------------------------

    public get playing(): boolean {
        return this.started && !this.isPaused && !this.ended;
    }

    public get paused(): boolean {
        return this.isPaused;
    }

    /** Run clock in seconds. */
    public getTime(): number {
        return this.clock;
    }

    /** Start (or continue) the built-in run; a finished run starts over. */
    public play(): this {
        if (this.ended) {
            this.reset();
        }
        this.started = true;
        this.isPaused = false;
        this.schedule();
        this.loop();
        this.paint();
        return this;
    }

    public pause(): this {
        if (this.started && !this.ended) {
            this.isPaused = true;
            this.stopLoop();
            this.paint();
        }
        return this;
    }

    /** Back to the start: every step idle, clock 0. */
    public reset(): this {
        this.stopLoop();
        this.resetRuns();
        this.paint();
        return this;
    }

    public setSpeed(speed: number): this {
        if (Number.isFinite(speed) && speed > 0) {
            this.speed = speed;
        }
        return this;
    }

    public setAutoApprove(on: boolean): this {
        this.autoApprove = on;
        if (on && this.started) {
            this.schedule();
            this.loop();
            this.paint();
        }
        return this;
    }

    /**
     * Move the built-in run on by `seconds` of run time (already scaled; used by
     * the frame loop, also for jumping ahead or tests). Starts the run if needed.
     */
    public advance(seconds: number): this {
        if (!this.started) {
            this.started = true;
            this.schedule();
        }
        let left = Math.max(0, seconds);
        let guard = 0;
        while (left > 0 && guard++ < 10000) {
            let next = Infinity;
            for (const s of this.flow.steps) {
                const r = this.runs.get(s.id)!;
                if (r.state === 'running') {
                    next = Math.min(next, Math.max(0, this.durationOf(s) - r.elapsed));
                }
            }
            if (next === Infinity) {
                this.clock += left;
                break;
            }
            const dt = Math.min(next, left);
            this.clock += dt;
            left -= dt;
            for (const s of this.flow.steps) {
                const r = this.runs.get(s.id)!;
                if (r.state === 'running') {
                    r.elapsed += dt;
                    const d = this.durationOf(s);
                    r.progress = d > 0 ? Math.min(1, r.elapsed / d) : 1;
                    if (r.elapsed >= d - 1e-9) {
                        this.finish(s.id, s.fails === true ? 'failed' : 'done');
                    }
                }
            }
            this.schedule();
        }
        this.checkEnd();
        this.paint();
        return this;
    }

    /** Pass a waiting approval. */
    public approve(id: string): this {
        return this.decide(id, true);
    }

    /** Turn a waiting approval down: it fails and what depends on it is skipped. */
    public reject(id: string): this {
        return this.decide(id, false);
    }

    /**
     * Show a state from outside (a host driving a real run instead of `play()`);
     * `progress` 0…1 for running steps.
     */
    public setStepState(id: string, state: HandoffState, progress = 0): this {
        const r = this.runs.get(id);
        if (r === undefined) {
            return this;
        }
        const previous = r.state;
        r.state = state;
        r.progress = Math.max(0, Math.min(1, progress));
        if (state === 'running' || state === 'waiting') {
            r.startedAt ??= this.clock;
        }
        if (state === 'done' || state === 'failed' || state === 'skipped') {
            r.endedAt = this.clock;
        }
        if (state === 'idle') {
            r.startedAt = null;
            r.endedAt = null;
        }
        if (previous !== state) {
            this.events.emit('stateChange', {id, state, previous, time: this.clock});
        }
        this.paint();
        return this;
    }

    public getState(id: string): HandoffState | null {
        return this.runs.get(id)?.state ?? null;
    }

    /** Every step with its state, in flow order. */
    public getSteps(): HandoffStepInfo[] {
        return this.flow.steps.map((s) => this.info(s.id)!);
    }

    public getStep(id: string): HandoffStepInfo | null {
        return this.info(id);
    }

    public getStatus(): HandoffRunStatus {
        const states = this.flow.steps.map((s) => this.runs.get(s.id)!.state);
        if (states.length > 0 && states.every((s) => s === 'done' || s === 'failed' || s === 'skipped')) {
            return states.includes('failed') ? 'failed' : 'done';
        }
        if (states.includes('waiting') && !states.includes('running')) {
            return 'waiting';
        }
        if (this.isPaused) {
            return 'paused';
        }
        if (states.includes('running') || states.includes('waiting')) {
            return 'running';
        }
        if (this.started && states.some((s) => s !== 'idle')) {
            // started, nothing running or waiting, not all finished: stuck (e.g. a step whose input never comes)
            return states.includes('failed') ? 'failed' : 'running';
        }

        return 'idle';
    }

    /** Finished / total, counting tasks and approvals (not start/end markers). */
    public getProgress(): {done: number; total: number} {
        const work = this.flow.steps.filter((s) => (s.kind ?? 'task') === 'task' || s.kind === 'approval');

        return {done: work.filter((s) => this.runs.get(s.id)!.state === 'done').length, total: work.length};
    }

    // ---- view -------------------------------------------------------------------------------------------------

    public select(id: string | null): this {
        this.selected = id !== null && this.runs.has(id) ? id : null;
        this.paint();
        return this;
    }

    public getSelection(): string | null {
        return this.selected;
    }

    /** Light steps (and the arrows between them), dim the rest; null clears. */
    public highlight(ids: ReadonlyArray<string> | null): this {
        this.highlighted = ids === null ? null : new Set(ids.filter((id) => this.runs.has(id)));
        this.paint();
        return this;
    }

    /** Scroll the board sideways so a step (and room right of it) is in view; no move when it already is. */
    public reveal(id: string): this {
        const box = this.layout.boxes.find((b) => b.id === id);
        if (box !== undefined) {
            const view = this.scroll.clientWidth - this.labelWidth;
            const from = this.scroll.scrollLeft, margin = 140;
            if (box.x < from || box.x + box.w + margin > from + view) {
                this.scroll.scrollLeft = Math.max(0, box.x + box.w / 2 - view / 2);
            }
        }
        return this;
    }

    public override destroy(): void {
        this.stopLoop();
        this.board.removeEventListener('click', this.onClick);
        this.board.removeEventListener('pointerover', this.onOver);
        this.board.removeEventListener('pointerleave', this.onLeave);
        super.destroy();
    }

    // ---- run internals ----------------------------------------------------------------------------------------

    private resetRuns(): void {
        this.runs = new Map(this.flow.steps.map((s) => [s.id, {state: 'idle', elapsed: 0, progress: 0, startedAt: null, endedAt: null}]));
        this.clock = 0;
        this.started = false;
        this.isPaused = false;
        this.ended = false;
    }

    private durationOf(s: HandoffStep): number {
        const kind = s.kind ?? 'task';
        if (kind === 'start' || kind === 'end') {
            return 0;
        }
        if (kind === 'approval') {
            return this.autoApprove ? 0.8 : Infinity;
        }

        return Math.max(0, s.duration ?? 1.6);
    }

    /** Start every idle step whose inputs are settled; skip those behind a failure. */
    private schedule(): void {
        const ids = new Set(this.flow.steps.map((s) => s.id));
        let changed = true;
        let guard = 0;
        while (changed && guard++ < 1000) {
            changed = false;
            for (const s of this.flow.steps) {
                const r = this.runs.get(s.id)!;
                if (r.state === 'waiting' && this.autoApprove) {
                    this.set(s.id, 'running');
                    changed = true;
                    continue;
                }
                if (r.state !== 'idle') {
                    continue;
                }
                const preds = (s.after ?? []).filter((p) => ids.has(p) && p !== s.id);
                const states = preds.map((p) => this.runs.get(p)!.state);
                if (states.some((st) => st === 'failed' || st === 'skipped')) {
                    this.finish(s.id, 'skipped');
                    changed = true;
                } else if (states.every((st) => st === 'done')) {
                    const kind = s.kind ?? 'task';
                    if (kind === 'approval' && !this.autoApprove) {
                        this.set(s.id, 'waiting');
                        this.events.emit('approvalRequest', this.info(s.id)!);
                    } else if (this.durationOf(s) <= 0) {
                        this.set(s.id, 'running');
                        this.finish(s.id, s.fails === true ? 'failed' : 'done');
                    } else {
                        this.set(s.id, 'running');
                    }
                    changed = true;
                }
            }
        }
    }

    private set(id: string, state: HandoffState): void {
        const r = this.runs.get(id)!;
        const previous = r.state;
        if (previous === state) {
            return;
        }
        r.state = state;
        if (state === 'running' || state === 'waiting') {
            r.startedAt ??= this.clock;
            r.elapsed = state === 'running' && previous === 'waiting' ? 0 : r.elapsed;
        }
        this.events.emit('stateChange', {id, state, previous, time: this.clock});
    }

    private finish(id: string, state: 'done' | 'failed' | 'skipped'): void {
        const r = this.runs.get(id)!;
        r.progress = state === 'skipped' ? 0 : 1;
        r.endedAt = this.clock;
        if (state !== 'skipped') {
            r.startedAt ??= this.clock;
        }
        this.set(id, state);
    }

    private decide(id: string, ok: boolean): this {
        const r = this.runs.get(id);
        if (r === undefined || r.state !== 'waiting') {
            return this;
        }
        this.finish(id, ok ? 'done' : 'failed');
        this.schedule();
        this.checkEnd();
        if (!this.isPaused) {
            this.loop();
        }
        this.paint();
        return this;
    }

    private checkEnd(): void {
        if (this.ended || !this.started) {
            return;
        }
        const status = this.getStatus();
        if (status === 'done' || status === 'failed') {
            this.ended = true;
            this.stopLoop();
            this.events.emit('runEnd', {status, time: this.clock});
        }
    }

    private loop(): void {
        if (this.raf !== 0 || typeof requestAnimationFrame === 'undefined' || !this.playing) {
            return;
        }
        this.last = 0;
        this.raf = requestAnimationFrame(this.frame);
    }

    private stopLoop(): void {
        if (this.raf !== 0) {
            cancelAnimationFrame(this.raf);
            this.raf = 0;
        }
    }

    private readonly frame = (now: number): void => {
        this.raf = 0;
        if (!this.playing) {
            return;
        }
        const dt = this.last === 0 ? 0 : Math.max(0, Math.min(0.1, (now - this.last) / 1000));
        this.last = now;
        this.advance(dt * this.speed);
        if (this.playing && this.flow.steps.some((s) => this.runs.get(s.id)!.state === 'running')) {
            this.raf = requestAnimationFrame(this.frame);
        }
    };

    private info(id: string): HandoffStepInfo | null {
        const s = this.flow.steps.find((x) => x.id === id);
        const r = this.runs.get(id);
        const lane = s !== undefined ? this.flow.lanes.find((l) => l.id === s.lane) : undefined;
        if (s === undefined || r === undefined || lane === undefined) {
            return null;
        }

        return {step: HandoffLanes.copyStep(s), lane: {...lane}, state: r.state, progress: r.progress, startedAt: r.startedAt,
            endedAt: r.endedAt};
    }

    // ---- DOM --------------------------------------------------------------------------------------------------

    private build(): void {
        this.board.textContent = '';
        this.stepViews.clear();
        this.edgeViews = [];
        this.laneEls.clear();
        const L = this.layout;
        const lw = this.labelWidth;
        this.board.style.width = `${lw + L.width}px`;
        this.board.style.height = `${L.height}px`;
        this.titleEl.textContent = this.flow.title ?? '';

        this.flow.lanes.forEach((lane, i) => {
            const row = HandoffLanes.div(`hl-lane${i === this.flow.lanes.length - 1 ? ' is-last' : ''}`);
            row.style.top = `${i * L.laneHeight}px`;
            row.style.height = `${L.laneHeight}px`;
            row.dataset.lane = lane.id;
            if (lane.color !== undefined) {
                row.style.setProperty('--hl-lane-color', lane.color);
            }
            const label = HandoffLanes.div('hl-lane-label');
            label.style.width = `${lw}px`;
            const icon = HandoffLanes.div('hl-lane-icon');
            const glyph = lane.icon ?? '';
            if (glyph.trim().startsWith('<svg')) {
                icon.innerHTML = glyph;
            } else if (glyph !== '') {
                icon.textContent = glyph;
            } else {
                icon.appendChild(HandoffLanes.glyph(HandoffLanes.ICONS[lane.kind ?? 'agent']));
            }
            const text = HandoffLanes.div('hl-lane-text');
            const name = HandoffLanes.div('hl-lane-name');
            name.textContent = lane.label;
            text.appendChild(name);
            if (lane.role !== undefined) {
                const role = HandoffLanes.div('hl-lane-role');
                role.textContent = lane.role;
                role.title = lane.role;
                text.appendChild(role);
            }
            label.append(icon, text);
            row.appendChild(label);
            this.board.appendChild(row);
            this.laneEls.set(lane.id, row);
        });

        const svg = WidgetDom.svg('svg', {class: 'hl-edges', width: L.width, height: L.height, viewBox: `0 0 ${L.width} ${L.height}`});
        svg.style.left = `${lw}px`;
        for (const e of L.edges) {
            const g = WidgetDom.svg('g', {class: `hl-edge${e.handoff ? ' is-handoff' : ''}`});
            const {points, head} = HandoffLayout.arrow(e.points, 6);
            const d = HandoffLayout.path(points, 6);
            g.appendChild(WidgetDom.svg('path', {class: 'hl-line', d}));
            g.appendChild(WidgetDom.svg('path', {class: 'hl-arrow', d: head}));
            const dot = WidgetDom.svg('circle', {class: 'hl-dot', r: 3});
            const motion = WidgetDom.svg('animateMotion', {dur: `${Math.max(0.6, HandoffLayout.measure(points) / 140).toFixed(2)}s`,
                repeatCount: 'indefinite', path: d});
            dot.appendChild(motion);
            g.appendChild(dot);
            svg.appendChild(g);
            this.edgeViews.push({from: e.from, to: e.to, g, shown: ''});
        }
        this.board.appendChild(svg);

        const laneOf = new Map(this.flow.lanes.map((l) => [l.id, l]));
        for (const b of L.boxes) {
            const s = this.flow.steps.find((x) => x.id === b.id)!;
            const lane = laneOf.get(s.lane);
            const el = HandoffLanes.div(`hl-step hl-${b.kind}`);
            el.dataset.step = s.id;
            el.style.left = `${lw + b.x}px`;
            el.style.top = `${b.y}px`;
            el.style.width = `${b.w}px`;
            el.style.height = `${b.h}px`;
            el.tabIndex = 0;
            el.setAttribute('role', 'button');
            el.setAttribute('aria-label', `${lane?.label ?? ''}: ${s.label}`);
            if (lane?.color !== undefined) {
                el.style.setProperty('--hl-lane-color', lane.color);
            }
            let glyph: HTMLSpanElement | null = null;
            let bar: HTMLElement | null = null;
            if (b.kind === 'task') {
                glyph = document.createElement('span');
                glyph.className = 'hl-glyph';
                const label = document.createElement('span');
                label.className = 'hl-label';
                label.textContent = s.label;
                el.title = s.label;
                const track = HandoffLanes.div('hl-bar');
                bar = document.createElement('i');
                track.appendChild(bar);
                el.append(glyph, label, track);
            } else if (b.kind === 'approval') {
                el.appendChild(HandoffLanes.div('hl-diamond'));
                glyph = document.createElement('span');
                glyph.className = 'hl-glyph';
                el.appendChild(glyph);
                const cap = HandoffLanes.div('hl-caption');
                cap.textContent = s.label;
                el.appendChild(cap);
                const actions = HandoffLanes.div('hl-actions');
                const ok = document.createElement('button');
                ok.type = 'button';
                ok.className = 'hl-ok';
                ok.dataset.act = 'approve';
                ok.textContent = this.approveText;
                const no = document.createElement('button');
                no.type = 'button';
                no.className = 'hl-no';
                no.dataset.act = 'reject';
                no.textContent = this.rejectText;
                actions.append(ok, no);
                el.appendChild(actions);
            } else {
                el.appendChild(HandoffLanes.div('hl-mark'));
                el.title = s.label;
            }
            this.board.appendChild(el);
            this.stepViews.set(s.id, {el, glyph, bar, shown: ''});
        }
    }

    private paint(): void {
        const lit = this.litSet();
        this.root.classList.toggle('hl-dim', lit !== null);
        for (const s of this.flow.steps) {
            const v = this.stepViews.get(s.id);
            const r = this.runs.get(s.id)!;
            if (v === undefined) {
                continue;
            }
            const key = `${r.state}|${this.selected === s.id ? 1 : 0}|${lit?.has(s.id) === true ? 1 : 0}`;
            if (key !== v.shown) {
                v.shown = key;
                v.el.className = `hl-step hl-${s.kind ?? 'task'} is-${r.state}${this.selected === s.id ? ' is-selected' : ''}`
                    + `${lit?.has(s.id) === true ? ' is-lit' : ''}`;
                if (v.glyph !== null) {
                    v.glyph.textContent = '';
                    if (r.state === 'running') {
                        v.glyph.appendChild(HandoffLanes.div('hl-spin'));
                    } else if (r.state === 'done') {
                        v.glyph.appendChild(HandoffLanes.glyph(HandoffLanes.ICONS.check));
                    } else if (r.state === 'failed') {
                        v.glyph.appendChild(HandoffLanes.glyph(HandoffLanes.ICONS.cross));
                    } else if (r.state === 'skipped') {
                        v.glyph.appendChild(HandoffLanes.glyph(HandoffLanes.ICONS.skip));
                    } else if (r.state === 'waiting') {
                        v.glyph.appendChild(HandoffLanes.glyph(HandoffLanes.ICONS.wait));
                    } else if ((s.kind ?? 'task') === 'task') {
                        const lane = this.flow.lanes.find((l) => l.id === s.lane);
                        v.glyph.appendChild(HandoffLanes.glyph(HandoffLanes.ICONS[lane?.kind ?? 'agent']));
                    }
                }
            }
            if (v.bar !== null) {
                v.bar.style.width = `${(r.state === 'running' ? r.progress : 0) * 100}%`;
            }
        }
        for (const e of this.edgeViews) {
            const a = this.runs.get(e.from)?.state ?? 'idle';
            const b = this.runs.get(e.to)?.state ?? 'idle';
            let state = 'idle';
            if (a === 'failed' || b === 'skipped') {
                state = 'dead';
            } else if (a === 'done' && (b === 'running' || b === 'waiting')) {
                state = 'active';
            } else if (a === 'done' && b !== 'idle') {
                state = 'done';
            }
            const on = lit !== null && lit.has(e.from) && lit.has(e.to);
            const key = `${state}|${on ? 1 : 0}`;
            if (key !== e.shown) {
                e.shown = key;
                e.g.setAttribute('class', `hl-edge is-${state}${on ? ' is-lit' : ''}`);
            }
        }
        for (const [id, row] of this.laneEls) {
            row.classList.toggle('is-hover', this.hoverLane === id);
        }
        const {done, total} = this.getProgress();
        this.countEl.textContent = `${done} of ${total}`;
        const status = this.getStatus();
        this.statusEl.dataset.s = status;
        this.statusEl.textContent = this.statusText[status];
    }

    /** Ids lit by hover / highlight (null = nothing dimmed). */
    private litSet(): Set<string> | null {
        if (this.hoverStep !== null) {
            const s = this.flow.steps.find((x) => x.id === this.hoverStep);
            const set = new Set<string>([this.hoverStep, ...(s?.after ?? [])]);
            this.flow.steps.forEach((x) => (x.after ?? []).includes(this.hoverStep!) && set.add(x.id));
            return set;
        }
        if (this.hoverLane !== null) {
            return new Set(this.flow.steps.filter((s) => s.lane === this.hoverLane).map((s) => s.id));
        }

        return this.highlighted;
    }

    private readonly onClick = (e: MouseEvent): void => {
        const target = e.target as Element | null;
        const button = target?.closest('button[data-act]') as HTMLButtonElement | null;
        const stepEl = target?.closest('.hl-step') as HTMLElement | null;
        const id = stepEl?.dataset.step;
        if (button !== null && button !== undefined && id !== undefined) {
            e.stopPropagation();
            if (button.dataset.act === 'approve') {
                this.approve(id);
            } else {
                this.reject(id);
            }
            return;
        }
        if (id !== undefined) {
            this.selected = this.selected === id ? null : id;
            this.paint();
            this.events.emit('stepClick', this.info(id)!);
        }
    };

    private readonly onOver = (e: PointerEvent): void => {
        const target = e.target as Element | null;
        const stepEl = target?.closest('.hl-step') as HTMLElement | null;
        const step = stepEl?.dataset.step ?? null;
        const laneEl = target?.closest('.hl-lane-label') ? (target.closest('.hl-lane') as HTMLElement | null) : null;
        const lane = step === null ? laneEl?.dataset.lane ?? null : null;
        if (step !== this.hoverStep) {
            this.hoverStep = step;
            this.events.emit('stepHover', step !== null ? this.info(step) : null);
        }
        if (lane !== this.hoverLane) {
            this.hoverLane = lane;
            this.events.emit('laneHover', lane);
        }
        this.paint();
    };

    private readonly onLeave = (): void => {
        if (this.hoverStep !== null) {
            this.hoverStep = null;
            this.events.emit('stepHover', null);
        }
        if (this.hoverLane !== null) {
            this.hoverLane = null;
            this.events.emit('laneHover', null);
        }
        this.paint();
    };

    private static div(className: string): HTMLDivElement {
        const d = document.createElement('div');
        d.className = className;
        return d;
    }

    private static glyph(inner: string): SVGSVGElement {
        const svg = WidgetDom.svg('svg', {viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6,
            'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true'});
        svg.innerHTML = inner;
        return svg;
    }

    private static copyStep(s: HandoffStep): HandoffStep {
        return {...s, after: s.after !== undefined ? [...s.after] : undefined, data: s.data !== undefined ? {...s.data} : undefined};
    }

    private static copyFlow(f: HandoffFlow): HandoffFlow {
        return {title: f.title, lanes: f.lanes.map((l) => ({...l})), steps: f.steps.map((s) => HandoffLanes.copyStep(s))};
    }

}

/** Default look of `HandoffLanes`, injected once: `:where()` rules over `--hl-*`. */
export class HandoffStyles {

    private static injected = false;

    public static ensure(): void {
        if (HandoffStyles.injected || typeof document === 'undefined') {
            return;
        }
        HandoffStyles.injected = true;
        const style = document.createElement('style');
        style.dataset.jsngraph = 'handoff';
        style.textContent = HandoffStyles.css();
        document.head.appendChild(style);
    }

    public static css(): string {
        const light = '--hl-surface:#ffffff;--hl-surface2:#f5f7fa;--hl-ink:#17202b;--hl-muted:#6b7684;--hl-hair:#e3e7ed;'
            + '--hl-edge:#aab3c0;--hl-accent:#2f7de1;--hl-ok:#1f9d63;--hl-warn:#d98a0b;--hl-bad:#d64545';
        const dark = '--hl-surface:#161a21;--hl-surface2:#1c212a;--hl-ink:#e6eaf0;--hl-muted:#909aa9;--hl-hair:#29303b;'
            + '--hl-edge:#4d5767;--hl-accent:#5aa2f5;--hl-ok:#3cc483;--hl-warn:#f0b03c;--hl-bad:#f06a6a';
        const mix = (v: string, p: number): string => `color-mix(in srgb,var(--hl-${v}) ${p}%,transparent)`;

        return [
            `:where(.hl-root){${light};--hl-lane-color:var(--hl-accent);color:var(--hl-ink);background:var(--hl-surface);`
                + 'border:1px solid var(--hl-hair);border-radius:12px;font-family:inherit;font-size:13px;overflow:hidden}',
            `:where(.hl-root[data-hl-theme="dark"]){${dark}}`,
            `@media (prefers-color-scheme:dark){:where(.hl-root[data-hl-theme="auto"]){${dark}}}`,
            ':where(.hl-head){display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid var(--hl-hair)}',
            ':where(.hl-title){flex:1;min-width:0;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            ':where(.hl-count){color:var(--hl-muted);font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap}',
            `:where(.hl-status){display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:600;padding:2px 9px 2px 8px;`
                + `border-radius:10px;color:var(--hl-muted);background:${mix('muted', 14)};white-space:nowrap}`,
            ':where(.hl-status)::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}',
            `:where(.hl-status[data-s="running"]){color:var(--hl-accent);background:${mix('accent', 14)}}`,
            `:where(.hl-status[data-s="waiting"]){color:var(--hl-warn);background:${mix('warn', 15)}}`,
            `:where(.hl-status[data-s="done"]){color:var(--hl-ok);background:${mix('ok', 14)}}`,
            `:where(.hl-status[data-s="failed"]){color:var(--hl-bad);background:${mix('bad', 14)}}`,
            ':where(.hl-scroll){overflow-x:auto;overflow-y:hidden;padding-bottom:4px}',
            ':where(.hl-board){position:relative}',
            ':where(.hl-lane){position:absolute;left:0;right:0;border-bottom:1px solid var(--hl-hair);box-sizing:border-box}',
            ':where(.hl-lane.is-last){border-bottom:0}',
            ':where(.hl-lane.is-hover){background:var(--hl-surface2)}',
            ':where(.hl-lane-label){position:sticky;left:0;z-index:3;height:100%;display:flex;align-items:center;gap:10px;'
                + 'padding:0 10px 0 16px;box-sizing:border-box;background:var(--hl-surface)}',
            ':where(.hl-lane.is-hover .hl-lane-label){background:var(--hl-surface2)}',
            `:where(.hl-lane-icon){width:26px;height:26px;border-radius:8px;display:grid;place-items:center;flex-shrink:0;`
                + `color:var(--hl-lane-color);background:color-mix(in srgb,var(--hl-lane-color) 14%,transparent);font-size:11px;font-weight:700}`,
            ':where(.hl-lane-icon svg){width:15px;height:15px}',
            ':where(.hl-lane-text){min-width:0;line-height:1.25}',
            ':where(.hl-lane-name){font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            ':where(.hl-lane-role){color:var(--hl-muted);font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            ':where(.hl-edges){position:absolute;top:0;overflow:visible;pointer-events:none;z-index:1}',
            ':where(.hl-edge){color:var(--hl-edge);transition:opacity .2s}',
            ':where(.hl-edge .hl-line){fill:none;stroke:currentColor;stroke-width:1.3;stroke-dasharray:4 3}',
            ':where(.hl-edge .hl-arrow){fill:currentColor}',
            ':where(.hl-edge .hl-dot){fill:currentColor;display:none}',
            ':where(.hl-edge.is-done){color:color-mix(in srgb,var(--hl-ink) 45%,var(--hl-edge))}',
            ':where(.hl-edge.is-done .hl-line){stroke-dasharray:none}',
            ':where(.hl-edge.is-active){color:var(--hl-accent)}',
            ':where(.hl-edge.is-active .hl-line){stroke-width:1.8;stroke-dasharray:6 4;animation:hl-flow .6s linear infinite}',
            ':where(.hl-edge.is-active .hl-dot){display:inline}',
            ':where(.hl-edge.is-dead){opacity:.35}',
            ':where(.hl-edge.is-lit){color:var(--hl-ink)}',
            ':where(.hl-dim .hl-edge:not(.is-lit)){opacity:.22}',
            ':where(.hl-step){position:absolute;box-sizing:border-box;cursor:pointer;z-index:2;transition:opacity .2s,box-shadow .2s,border-color .2s}',
            ':where(.hl-step:focus-visible){outline:2px solid var(--hl-accent);outline-offset:2px}',
            ':where(.hl-dim .hl-step:not(.is-lit)){opacity:.35}',
            ':where(.hl-task){display:flex;align-items:center;gap:7px;padding:4px 8px;background:var(--hl-surface);'
                + 'border:1px solid var(--hl-hair);border-left:3px solid var(--hl-lane-color);border-radius:8px;box-shadow:0 1px 2px rgba(0,0,0,.06)}',
            ':where(.hl-label){font-size:12px;line-height:1.25;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
            ':where(.hl-task.is-idle .hl-label){color:var(--hl-muted)}',
            ':where(.hl-glyph){width:14px;height:14px;flex-shrink:0;display:grid;place-items:center;color:var(--hl-muted)}',
            ':where(.hl-glyph svg){width:14px;height:14px}',
            ':where(.hl-task.is-idle .hl-glyph){color:var(--hl-lane-color);opacity:.7}',
            `:where(.hl-task.is-running){box-shadow:0 0 0 3px ${mix('accent', 22)};border-top-color:var(--hl-accent);`
                + 'border-right-color:var(--hl-accent);border-bottom-color:var(--hl-accent)}',
            ':where(.hl-step.is-done .hl-glyph){color:var(--hl-ok)}',
            ':where(.hl-step.is-failed .hl-glyph){color:var(--hl-bad)}',
            ':where(.hl-task.is-failed){border-top-color:var(--hl-bad);border-right-color:var(--hl-bad);border-bottom-color:var(--hl-bad)}',
            ':where(.hl-step.is-skipped){opacity:.45}',
            ':where(.hl-step.is-skipped .hl-label){text-decoration:line-through}',
            ':where(.hl-step.is-selected){outline:2px solid var(--hl-accent);outline-offset:2px}',
            ':where(.hl-bar){position:absolute;left:8px;right:8px;bottom:3px;height:2px;border-radius:1px;background:var(--hl-hair);overflow:hidden;display:none}',
            ':where(.hl-task.is-running .hl-bar){display:block}',
            ':where(.hl-bar i){display:block;height:100%;width:0;background:var(--hl-accent)}',
            `:where(.hl-spin){width:9px;height:9px;border:2px solid ${mix('accent', 25)};border-top-color:var(--hl-accent);`
                + 'border-radius:50%;animation:hl-spin .8s linear infinite}',
            ':where(.hl-diamond){position:absolute;inset:3px;transform:rotate(45deg);border:1.5px solid var(--hl-edge);'
                + 'background:var(--hl-surface);border-radius:3px;box-sizing:border-box}',
            ':where(.hl-approval .hl-glyph){position:absolute;inset:0;margin:auto;width:11px;height:11px}',
            ':where(.hl-approval .hl-glyph svg){width:11px;height:11px}',
            `:where(.hl-approval.is-waiting .hl-diamond){border-color:var(--hl-warn);background:${mix('warn', 18)};animation:hl-pulse 1.4s ease-in-out infinite}`,
            ':where(.hl-approval.is-waiting .hl-glyph){color:var(--hl-warn)}',
            `:where(.hl-approval.is-running .hl-diamond){border-color:var(--hl-accent);background:${mix('accent', 18)}}`,
            `:where(.hl-approval.is-done .hl-diamond){border-color:var(--hl-ok);background:${mix('ok', 16)}}`,
            `:where(.hl-approval.is-failed .hl-diamond){border-color:var(--hl-bad);background:${mix('bad', 16)}}`,
            ':where(.hl-caption){position:absolute;top:100%;left:50%;transform:translateX(-50%);margin-top:5px;font-size:11px;'
                + 'white-space:nowrap;color:var(--hl-muted);background:var(--hl-surface);padding:0 5px;border-radius:4px;border:1px solid var(--hl-hair)}',
            ':where(.hl-approval.is-waiting .hl-caption){color:var(--hl-ink);border-color:var(--hl-warn)}',
            ':where(.hl-actions){position:absolute;left:calc(100% + 8px);top:50%;transform:translateY(-50%);display:none;gap:4px;z-index:4}',
            ':where(.hl-approval.is-waiting .hl-actions){display:flex}',
            ':where(.hl-approval.is-waiting){z-index:4}',
            ':where(.hl-actions button){font:inherit;font-size:11px;font-weight:600;padding:3px 9px;border-radius:6px;cursor:pointer;'
                + 'border:1px solid var(--hl-hair);background:var(--hl-surface);color:var(--hl-ink);white-space:nowrap;'
                + 'box-shadow:0 2px 6px rgba(0,0,0,.12)}',
            ':where(.hl-actions .hl-ok){background:var(--hl-ok);border-color:var(--hl-ok);color:#fff}',
            ':where(.hl-mark){position:absolute;inset:0;border-radius:50%;border:1.5px solid var(--hl-edge);background:var(--hl-surface);box-sizing:border-box}',
            ':where(.hl-end .hl-mark){border-width:2.5px}',
            ':where(.hl-step.is-done .hl-mark){border-color:var(--hl-ok)}',
            ':where(.hl-end.is-done .hl-mark){background:var(--hl-ok)}',
            ':where(.hl-step.is-skipped .hl-mark){border-style:dashed}',
            '@keyframes hl-flow{to{stroke-dashoffset:-10}}',
            '@keyframes hl-spin{to{transform:rotate(360deg)}}',
            `@keyframes hl-pulse{0%,100%{box-shadow:0 0 0 0 ${mix('warn', 45)}}50%{box-shadow:0 0 0 5px ${mix('warn', 0)}}}`,
            '@media (prefers-reduced-motion:reduce){:where(.hl-root) *{animation:none!important}}'
        ].join('\n');
    }

}
