import { Camera3D, Camera3DFrame, Camera3DState } from '../view/Camera3D';
import { Camera3DControls } from '../view/Camera3DControls';
import { ChartSurface } from './ChartSurface';
import { AtlasLayoutOptions, AtlasStage, AtlasStageKind, AtlasThread, ModelAtlasLayout } from './ModelAtlasLayout';

/** One routed expert of a stage in a pass. */
export interface AtlasExpertPick {
    id: number;
    weight: number;
}

/**
 * One token travelling through the model: its input, the predicted output,
 * and what every stage measured. Arrays are indexed like the model's stages;
 * missing / null entries are drawn empty.
 */
export interface AtlasPass {
    /** Token shown at the input. */
    input: string;
    /** Token shown at the output once the pulse arrives (omit = none). */
    output?: string;
    /** Activation vector per stage (any length; folded into the sheet's cells). */
    activations: ReadonlyArray<ArrayLike<number> | null | undefined>;
    /** Routed experts per stage (shown in the expert bank of an opened stage). */
    experts?: ReadonlyArray<readonly AtlasExpertPick[] | null | undefined>;
    /** Attention weights over `context` per stage (shown beside an opened stage). */
    attention?: ReadonlyArray<ArrayLike<number> | null | undefined>;
    /** Tokens the attention weights refer to (oldest first). */
    context?: readonly string[];
}

export interface AtlasModel {
    stages: AtlasStage[];
}

export type AtlasColorBy = 'depth' | 'kind';

export interface ModelAtlasOptions extends AtlasLayoutOptions {
    /** Canvas background (default '#070a11'). */
    background?: string;
    /** Sheet size in world units: width (across) × height (default 190 × 240). */
    sheet?: {width: number; height: number};
    /** Cells per sheet (default 24 × 30). */
    cells?: {cols: number; rows: number};
    /** Threads between neighbouring sheets (default 18). */
    threads?: number;
    /** 'depth' = blue → violet → pink along the layers, 'kind' = memory / attention colours (default 'depth'). */
    colorBy?: AtlasColorBy;
    /** Colours per kind; `depth` = the gradient stops for colorBy 'depth'. */
    colors?: Partial<Record<AtlasStageKind, string>> & {depth?: string[]};
    /** Stages that get a label in the scene: an id (label above the sheet) or {id, below: true}. */
    callouts?: Array<string | {id: string; below?: boolean}>;
    /** Vertical field of view in degrees (default 18; smaller = flatter perspective). */
    fov?: number;
    /** Overview angle: yaw / pitch in degrees (default −24 / 8). */
    view?: {yaw?: number; pitch?: number};
    /** Duration of one pass at speed 1 (ms, default 2600). */
    passMs?: number;
    /** Dots keep drifting along the threads after a pass (default true). */
    ambient?: boolean;
    /** Open a stage (fly to it, show its expert bank) on click (default true). */
    openOnClick?: boolean;
    /** Space kept free for host panels when fitting (px). */
    padding?: {top?: number; right?: number; bottom?: number; left?: number};
    /** Captions under the token pills ('' hides). */
    inputCaption?: string;
    outputCaption?: string;
}

export interface AtlasStageEvent {
    id: string;
    index: number;
    stage: AtlasStage;
    /** Screen position of the sheet's top edge (px, relative to the chart). */
    x: number;
    y: number;
}

export interface ModelAtlasEvents extends Record<string, unknown> {
    stageHover: AtlasStageEvent | null;
    stageClick: AtlasStageEvent;
    /** A stage was opened (id) or closed (null). */
    focusChange: {id: string | null};
    /** The pulse passed a stage (`stage` −1 = still before the first sheet). */
    progress: {value: number; stage: number; id: string | null};
    /** A playing pass reached the output. */
    passEnd: {output: string | null};
}

interface Sheet {
    x: number;
    cells: Float32Array | null;
    /** Cells painted once into a texture (null = rebuild on the next frame). */
    tex: HTMLCanvasElement | null;
    rgb: [number, number, number];
    alpha: number;
}

type V3 = [number, number, number];

/**
 * A language model as a row of glowing sheets in 3D: one sheet per stage
 * (embedding, every layer, output head), each showing the measured activation
 * vector of the current token folded into a grid of cells. Threads join the
 * strongest cells of neighbouring sheets; a pass sends a pulse from the input
 * token through every sheet to the predicted next token. Drag orbits, wheel
 * zooms, hover names a sheet, click opens it (camera flies to it, the others
 * fade, the expert bank with the routed experts and the attention over the
 * context appear beside it). Pure drawing: the host hands it a model and a
 * pass per token and builds its own panels from the events.
 */
export class ModelAtlas extends ChartSurface<ModelAtlasEvents> {

    private static readonly COLORS: Readonly<Record<AtlasStageKind, string>> = {
        embedding: '#36e2c6', memory: '#4f8dff', attention: '#ff8a5c', head: '#f4b84a', generic: '#8f9bb8'
    };

    private static readonly DEPTH = ['#3f7bff', '#6a5cff', '#9d58ff', '#d35cf0', '#ff6fc0'];

    /** Texture pixels per cell. */
    private static readonly CELL_PX = 6;

    /** Tiles per sheet side, each drawn with its own affine fit of the perspective. */
    private static readonly TILES = 3;

    private model: AtlasModel = {stages: []};
    private sheets: Sheet[] = [];
    private gaps: AtlasThread[][] = [];
    private pass: AtlasPass | null = null;
    private readonly opts: Required<Omit<ModelAtlasOptions, 'colors' | 'padding' | 'callouts' | 'fov' | 'view' | keyof AtlasLayoutOptions>>;
    private readonly layoutOpts: AtlasLayoutOptions;
    private readonly colors: Record<AtlasStageKind, string>;
    private readonly depthStops: string[];
    private readonly padding: {top: number; right: number; bottom: number; left: number};
    private callouts = new Map<string, boolean>();
    private readonly fov: number;
    private readonly view: {yaw: number; pitch: number};
    private colorBy: AtlasColorBy;
    private readonly camera: Camera3D;
    private readonly controls: Camera3DControls;
    private progress = 1;
    private isPlaying = false;
    private speed = 1;
    private isPaused = false;
    private clock = 0;
    private last = -1;
    private reached = -2;
    private hover = -1;
    private focus = -1;
    private focusMix = 0;
    private highlighted: Set<string> | null = null;
    private userMoved = false;
    private inX = 0;
    private outX = 0;
    private lastSize = '';

    public constructor(container: HTMLElement, options: ModelAtlasOptions = {}) {
        super(container, {background: options.background ?? '#070a11'});
        this.opts = {
            background: options.background ?? '#070a11',
            sheet: options.sheet ?? {width: 190, height: 240},
            cells: options.cells ?? {cols: 24, rows: 30},
            threads: Math.max(0, Math.round(options.threads ?? 18)),
            colorBy: options.colorBy ?? 'depth',
            passMs: Math.max(100, options.passMs ?? 2600),
            ambient: options.ambient ?? true,
            openOnClick: options.openOnClick ?? true,
            inputCaption: options.inputCaption ?? 'input',
            outputCaption: options.outputCaption ?? 'next token'
        };
        this.layoutOpts = {spacing: options.spacing, groupGap: options.groupGap, edgeGap: options.edgeGap};
        this.colors = {...ModelAtlas.COLORS, ...options.colors};
        this.depthStops = options.colors?.depth !== undefined && options.colors.depth.length > 0 ? [...options.colors.depth] : ModelAtlas.DEPTH;
        this.padding = {top: 0, right: 0, bottom: 0, left: 0, ...options.padding};
        this.setCallouts(options.callouts ?? []);
        this.fov = options.fov ?? 18;
        this.view = {yaw: options.view?.yaw ?? -24, pitch: options.view?.pitch ?? 8};
        this.colorBy = this.opts.colorBy;
        this.camera = new Camera3D({...this.view, distance: 900}, {up: 'z', fov: this.fov, smoothing: 7, limits: {pitch: [-70, 80], distance: [40, 80000]}});
        this.controls = new Camera3DControls(this.canvas, this.camera, {smooth: true, wheel: 'centre', pan: 'screen', home: null});
        this.controls.on('change', this.onCameraChange);
        this.controls.on('release', this.onRelease);
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.canvas.addEventListener('dblclick', this.onDblClick);
        this.canvas.style.cursor = 'grab';
        this.redraw();
    }

    public get playing(): boolean {
        return this.isPlaying;
    }

    public get paused(): boolean {
        return this.isPaused;
    }

    /** Sets the stages (copied); keeps the current pass when it still fits. */
    public setModel(model: AtlasModel): this {
        this.model = {stages: model.stages.map((s) => ({...s}))};
        this.focus = -1;
        this.hover = -1;
        this.rebuild();
        this.userMoved = false;

        return this;
    }

    public getModel(): AtlasModel {
        return {stages: this.model.stages.map((s) => ({...s}))};
    }

    /** Shows a token's pass. `animate` (default true) sends the pulse from the input; false shows it arrived. */
    public setPass(pass: AtlasPass | null, options: {animate?: boolean} = {}): this {
        this.pass = pass === null ? null : {
            input: pass.input,
            output: pass.output,
            activations: [...pass.activations],
            experts: pass.experts?.map((e) => (e === null || e === undefined ? null : e.map((p) => ({...p})))),
            attention: pass.attention?.map((a) => (a === null || a === undefined ? null : Array.from(a))),
            context: pass.context === undefined ? undefined : [...pass.context]
        };
        this.fillSheets();
        if (options.animate ?? true) {
            this.progress = 0;
            this.isPlaying = pass !== null;
        } else {
            this.progress = 1;
            this.isPlaying = false;
        }
        this.reached = -2;
        this.redraw();

        return this;
    }

    /** Progress of the pulse 0 (input) … 1 (output). */
    public getProgress(): number {
        return this.progress;
    }

    public setProgress(value: number): this {
        if (Number.isFinite(value)) {
            this.progress = Math.max(0, Math.min(1, value));
            this.redraw();
        }

        return this;
    }

    /** Progress at which the pulse reaches a stage. */
    public progressOf(id: string): number {
        const i = this.indexOf(id);

        return i < 0 ? 0 : ModelAtlasLayout.progressAt(i, this.sheets.length);
    }

    /** Plays the pulse (from the start when it had arrived). */
    public play(): this {
        if (this.pass !== null) {
            if (this.progress >= 1) {
                this.progress = 0;
            }
            this.isPlaying = true;
            this.redraw();
        }

        return this;
    }

    public pause(): this {
        this.isPlaying = false;

        return this;
    }

    /** Speed factor of the pulse (default 1). */
    public setSpeed(speed: number): this {
        if (speed > 0 && Number.isFinite(speed)) {
            this.speed = speed;
        }

        return this;
    }

    /** Stops all motion (pulse and ambient dots) without losing the position. */
    public setPaused(paused: boolean): this {
        this.isPaused = paused;
        if (!paused) {
            this.last = -1;
            this.redraw();
        }

        return this;
    }

    public setColorBy(mode: AtlasColorBy): this {
        this.colorBy = mode;
        this.paintColors();
        this.redraw();

        return this;
    }

    public setCallouts(callouts: Array<string | {id: string; below?: boolean}>): this {
        this.callouts = new Map(callouts.map((c) => (typeof c === 'string' ? [c, false] : [c.id, c.below === true])));
        this.redraw();

        return this;
    }

    /** Lights these stages and fades the rest (null = all). */
    public highlight(ids: string[] | null): this {
        this.highlighted = ids === null ? null : new Set(ids);
        this.redraw();

        return this;
    }

    /** Opens a stage (camera flies to it, the rest fades) or closes it (null). */
    public focusStage(id: string | null): this {
        const i = id === null ? -1 : this.indexOf(id);

        if (i === this.focus) {
            return this;
        }
        this.focus = i;
        if (i < 0) {
            this.flyHome(800);
        } else {
            this.camera.flyTo(this.focusPose(i), 850);
        }
        this.events.emit('focusChange', {id: i < 0 ? null : this.model.stages[i]!.id});
        this.redraw();

        return this;
    }

    public getFocus(): string | null {
        return this.focus < 0 ? null : this.model.stages[this.focus]?.id ?? null;
    }

    /** Back to the fitted overview (closes an opened stage). */
    public resetView(): this {
        this.userMoved = false;
        if (this.focus >= 0) {
            this.focusStage(null);
        } else {
            this.flyHome(700);
        }

        return this;
    }

    /** Screen position of a stage's top edge (px), or null. */
    public stagePoint(id: string): {x: number; y: number} | null {
        const i = this.indexOf(id);

        if (i < 0) {
            return null;
        }

        const p = this.camera.frame().project(this.sheets[i]!.x, 0, this.opts.sheet.height / 2);

        return p.depth > 0 ? {x: p.x, y: p.y} : null;
    }

    /** The camera pose (copy). */
    public getCamera(): Camera3DState {
        return this.camera.getState();
    }

    /** Advance animation by `seconds` without drawing (tests, pre-warm). */
    public advance(seconds: number): this {
        this.step(Math.max(0, seconds));

        return this;
    }

    public destroy(): void {
        this.controls.destroy();
        this.canvas.removeEventListener('pointermove', this.onMove);
        this.canvas.removeEventListener('pointerleave', this.onLeave);
        this.canvas.removeEventListener('dblclick', this.onDblClick);
        super.destroy();
    }

    protected draw(ctx: CanvasRenderingContext2D, timeMs: number): boolean {
        const dt = this.last < 0 ? 0 : Math.max(0, Math.min(0.05, (timeMs - this.last) / 1000));

        this.last = timeMs;
        this.syncViewport();
        if (!this.isPaused) {
            this.step(dt);
        }

        const moving = this.camera.step(timeMs);

        this.paint(ctx);

        return moving || (!this.isPaused && (this.isPlaying || this.opts.ambient || Math.abs(this.focusMix - (this.focus >= 0 ? 1 : 0)) > 0.002 ||
            this.sheets.some((s) => Math.abs(s.alpha - this.targetAlpha(this.sheets.indexOf(s))) > 0.002)));
    }

    private step(dt: number): void {
        this.clock += dt;
        if (this.isPlaying) {
            this.progress = Math.min(1, this.progress + (dt * 1000 * this.speed) / this.opts.passMs);
            if (this.progress >= 1) {
                this.isPlaying = false;
                this.events.emit('passEnd', {output: this.pass?.output ?? null});
            }
        }

        const k = 1 - Math.exp(-dt * 6);

        this.focusMix += ((this.focus >= 0 ? 1 : 0) - this.focusMix) * (dt === 0 ? 0 : k);
        this.sheets.forEach((s, i) => {
            s.alpha += (this.targetAlpha(i) - s.alpha) * (dt === 0 ? 0 : k);
        });

        const n = this.sheets.length;
        const reached = n === 0 ? -1 : ModelAtlasLayout.front(this.progress, n).reached;

        if (reached !== this.reached) {
            this.reached = reached;
            this.events.emit('progress', {value: this.progress, stage: reached, id: reached >= 0 ? this.model.stages[reached]?.id ?? null : null});
        }
    }

    private targetAlpha(i: number): number {
        if (this.focus >= 0) {
            return i === this.focus ? 1 : 0.06;
        }
        if (this.highlighted !== null) {
            return this.highlighted.has(this.model.stages[i]?.id ?? '') ? 1 : 0.14;
        }

        return 1;
    }

    // ── model → sheets ──

    private rebuild(): void {
        const xs = ModelAtlasLayout.place(this.model.stages, this.layoutOpts);
        const step = (this.layoutOpts.spacing ?? 22) + (this.layoutOpts.edgeGap ?? 46);

        this.sheets = this.model.stages.map((_, i) => ({x: xs[i]!, cells: null, tex: null, rgb: [128, 128, 128], alpha: 1}));
        this.inX = (xs[0] ?? 0) - step * 1.25;
        this.outX = (xs[xs.length - 1] ?? 0) + step * 1.25;
        this.paintColors();
        this.fillSheets();
        this.redraw();
    }

    private paintColors(): void {
        const stages = this.model.stages;
        const layers = stages.map((s, i) => (s.kind === 'embedding' || s.kind === 'head' ? -1 : i)).filter((i) => i >= 0);
        const first = layers[0] ?? 0, lastL = layers[layers.length - 1] ?? 1;

        this.sheets.forEach((sheet, i) => {
            const s = stages[i]!;
            let hex: string;

            if (s.kind === 'embedding' || s.kind === 'head' || s.kind === 'generic' || this.colorBy === 'kind') {
                hex = this.colors[s.kind];
            } else {
                hex = ModelAtlas.gradient(this.depthStops, lastL === first ? 0 : (i - first) / (lastL - first));
            }
            sheet.rgb = ModelAtlas.rgb(hex);
            sheet.tex = null;
        });
    }

    private fillSheets(): void {
        const {cols, rows} = this.opts.cells;

        this.sheets.forEach((sheet, i) => {
            const raw = this.pass?.activations[i];

            sheet.cells = raw === null || raw === undefined || raw.length === 0 ? null
                : ModelAtlasLayout.normalize(ModelAtlasLayout.fold(raw, cols, rows));
            sheet.tex = null;
        });

        const k = this.opts.threads;
        const n = this.sheets.length;

        // gap g joins sheet g − 1 and g; index 0 = input → first sheet, n = last sheet → output
        this.gaps = Array.from({length: n + 1}, (_, g) => {
            const a = this.sheets[g - 1]?.cells ?? null, b = this.sheets[g]?.cells ?? null;

            if (g === 0) {
                return b === null ? [] : ModelAtlasLayout.strongest(b, k).map((c, rank) => ({a: -1, b: c, rank}));
            }
            if (g === n) {
                return a === null ? [] : ModelAtlasLayout.strongest(a, k).map((c, rank) => ({a: c, b: -1, rank}));
            }

            return a === null || b === null ? [] : ModelAtlasLayout.threads(a, b, k);
        });
    }

    // ── camera ──

    private syncViewport(): void {
        const key = `${this.width}x${this.height}`;

        if (key === this.lastSize || this.width <= 0 || this.height <= 0) {
            return;
        }
        this.lastSize = key;

        const p = this.padding;
        const w = Math.max(60, this.width - p.left - p.right), h = Math.max(60, this.height - p.top - p.bottom);

        this.camera.setViewport(this.width, this.height, {cx: p.left + w / 2, cy: p.top + h / 2});
        if (!this.userMoved && this.focus < 0) {
            this.camera.setState(this.homePose());
        } else if (this.focus >= 0) {
            this.camera.setState(this.focusPose(this.focus));
        }
    }

    private flyHome(ms: number): void {
        this.camera.flyTo(this.homePose(), ms);
    }

    /** Overview pose: distance chosen so all sheets and both tokens fit the padded viewport. */
    private homePose(): Camera3DState {
        const vp = this.camera.getViewport();
        const p = this.padding;
        const availW = Math.max(60, vp.width - p.left - p.right) / 2 - 30;
        const availH = Math.max(60, vp.height - p.top - p.bottom) / 2 - 30;
        const pts = this.extentPoints();
        let pose: Camera3DState = {...this.view, distance: 900, tx: 0, ty: 0, tz: 0};

        if (pts.length === 0) {
            return pose;
        }
        for (let it = 0; it < 8; it++) {
            const f = new Camera3DFrame(pose, vp, 'perspective', 'z', this.fov);
            let need = 0;

            for (const q of pts) {
                const s = f.project(q[0], q[1], q[2]);

                if (s.depth <= 1) {
                    need = Math.max(need, 3);
                    continue;
                }
                need = Math.max(need, Math.abs(s.x - f.cx) / availW, Math.abs(s.y - f.cy) / availH);
            }
            pose = {...pose, distance: pose.distance * Math.max(0.25, Math.min(4, need))};
        }

        return pose;
    }

    private extentPoints(): V3[] {
        const {width: W, height: H} = this.opts.sheet;
        const pts: V3[] = [];

        for (const s of this.sheets) {
            for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
                pts.push([s.x, (u * W) / 2, (v * H) / 2 + (v > 0 ? 18 : 0)]);
            }
        }
        if (this.sheets.length > 0) {
            pts.push([this.inX - 30, 0, 0], [this.outX + 30, 0, 0]);
        }

        return pts;
    }

    private focusPose(i: number): Camera3DState {
        const {width: W, height: H} = this.opts.sheet;
        const vp = this.camera.getViewport();
        const p = this.padding;
        const availW = Math.max(60, vp.width - p.left - p.right), availH = Math.max(60, vp.height - p.top - p.bottom);
        const side = this.bankSize() + 26;
        const spanW = W + side * 2 + 30, spanH = H + 60;
        const focal = vp.height / 2 / Math.tan((this.fov * Math.PI) / 360);
        const distance = Math.max((spanW * focal) / availW, (spanH * focal) / availH) * 1.08;

        return {yaw: -78, pitch: 6, distance, tx: this.sheets[i]?.x ?? 0, ty: 0, tz: 0};
    }

    private bankSize(): number {
        return this.opts.sheet.height * 0.62;
    }

    // ── drawing ──

    private paint(ctx: CanvasRenderingContext2D): void {
        const n = this.sheets.length;

        if (n === 0) {
            return;
        }

        const f = this.camera.frame();
        const glow = ModelAtlas.isDark(this.opts.background);
        const front = ModelAtlasLayout.front(this.progress, n);
        const order = this.sheets.map((s, i) => ({i, d: f.project(s.x, 0, 0).depth})).sort((a, b) => b.d - a.d);

        ctx.save();
        ctx.globalCompositeOperation = glow ? 'lighter' : 'source-over';
        this.paintThreads(ctx, f, front);
        for (const {i, d} of order) {
            if (d > 1) {
                this.paintSheet(ctx, f, i, front);
            }
        }
        this.paintDots(ctx, f, front);
        ctx.restore();

        this.paintTokens(ctx, f, front);
        this.paintCallouts(ctx, f);
        if (this.focus >= 0 && this.focusMix > 0.02) {
            this.paintBank(ctx, f, this.focus);
            this.paintAttention(ctx, f, this.focus);
        }
    }

    /** World position of a cell of sheet i (cell −1 = the token pill on that side). */
    private cellPoint(i: number, cell: number, out: V3): V3 {
        const {width: W, height: H} = this.opts.sheet;
        const {cols, rows} = this.opts.cells;

        if (cell < 0 || i < 0 || i >= this.sheets.length) {
            out[0] = i < 0 ? this.inX : this.outX;
            out[1] = 0;
            out[2] = 0;
            return out;
        }

        const c = ModelAtlasLayout.cell(cell, cols, rows, W, H);

        out[0] = this.sheets[i]!.x;
        out[1] = c.u;
        out[2] = c.v;

        return out;
    }

    private gapAlpha(g: number, front: {gap: number; s: number}): number {
        const n = this.sheets.length;
        const a = this.sheets[g - 1]?.alpha ?? 1, b = this.sheets[g]?.alpha ?? 1;
        const dim = g === 0 ? b : g === n ? a : Math.max(a, b) * Math.min(a, b) ** 0.3;
        const lit = g - 1 < front.gap ? 1 : g - 1 === front.gap ? 0.8 : 0.18;

        return dim * lit;
    }

    private paintThreads(ctx: CanvasRenderingContext2D, f: Camera3DFrame, front: {gap: number; s: number}): void {
        const A: V3 = [0, 0, 0], B: V3 = [0, 0, 0];

        ctx.lineWidth = 0.8;
        this.gaps.forEach((threads, g) => {
            const alpha = this.gapAlpha(g, front);

            if (threads.length === 0 || alpha < 0.01) {
                return;
            }

            const rgb = (this.sheets[g - 1] ?? this.sheets[g])!.rgb;

            ctx.strokeStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${(0.2 * alpha).toFixed(3)})`;
            ctx.beginPath();
            for (const t of threads) {
                this.cellPoint(g - 1, t.a, A);
                this.cellPoint(g, t.b, B);

                const p = f.project(A[0], A[1], A[2]), q = f.project(B[0], B[1], B[2]);

                if (p.depth > 1 && q.depth > 1) {
                    ctx.moveTo(p.x, p.y);
                    ctx.lineTo(q.x, q.y);
                }
            }
            ctx.stroke();
        });
    }

    private paintSheet(ctx: CanvasRenderingContext2D, f: Camera3DFrame, i: number, front: {s: number}): void {
        const sheet = this.sheets[i]!;
        const {width: W, height: H} = this.opts.sheet;
        const {cols, rows} = this.opts.cells;
        const [r, g, b] = sheet.rgb;
        const ahead = front.s < i;
        const since = front.s - i;
        const flash = since >= 0 && since < 0.9 && this.progress < 1 ? (1 - since / 0.9) ** 2 : 0;
        const lit = (ahead ? 0.32 : 1) * sheet.alpha;
        const hovered = i === this.hover;

        if (lit < 0.01) {
            return;
        }
        // an opened stage: the others keep only a faint outline (close ones would fill the screen with huge cells)
        const outline = this.focus >= 0 && i !== this.focus && sheet.alpha < 0.5;

        // panel
        const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => f.project(sheet.x, (u! * W) / 2, (v! * H) / 2));

        ctx.beginPath();
        corners.forEach((c, k) => (k === 0 ? ctx.moveTo(c.x, c.y) : ctx.lineTo(c.x, c.y)));
        ctx.closePath();
        ctx.fillStyle = `rgba(${r},${g},${b},${((0.05 + 0.1 * flash + (hovered ? 0.06 : 0)) * lit).toFixed(3)})`;
        ctx.fill();
        ctx.lineWidth = hovered || i === this.focus ? 1.6 : 1;
        ctx.strokeStyle = hovered ? `rgba(255,255,255,${(0.85 * lit).toFixed(3)})` : `rgba(${r},${g},${b},${((0.5 + 0.4 * flash) * lit).toFixed(3)})`;
        ctx.stroke();
        if (outline) {
            return;
        }

        // cells: the sheet's texture in tiles, each through the affine fit of the perspective at its corner
        const tex = this.texture(i);

        if (tex === null) {
            return;
        }

        const T = ModelAtlas.TILES;
        const tw = tex.width, th = tex.height;
        const du = W / tw, dv = H / th;
        const base = lit * (sheet.cells === null ? 0.5 : 1);

        for (const alpha of flash > 0.02 ? [base, flash * 0.75 * sheet.alpha] : [base]) {
            ctx.globalAlpha = Math.min(1, alpha);
            for (let ty = 0; ty < T; ty++) {
                for (let tx = 0; tx < T; tx++) {
                    const sx = Math.round((tx * tw) / T), sy = Math.round((ty * th) / T);
                    const sw = Math.round(((tx + 1) * tw) / T) - sx, sh = Math.round(((ty + 1) * th) / T) - sy;
                    const u = -W / 2 + sx * du, v = H / 2 - sy * dv;

                    if (f.project(sheet.x, u + (sw * du) / 2, v - (sh * dv) / 2).depth <= 1) {
                        continue;
                    }

                    const m = f.affine([sheet.x, u, v], [0, du, 0], [0, 0, -dv]);

                    ctx.save();
                    ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
                    ctx.drawImage(tex, sx, sy, sw, sh, 0, 0, sw + 0.4, sh + 0.4);
                    ctx.restore();
                }
            }
        }
        ctx.globalAlpha = 1;
    }

    /** The sheet's cells as an image: one square per cell, size and whiteness by |value|. */
    private texture(i: number): HTMLCanvasElement | null {
        const sheet = this.sheets[i]!;

        if (sheet.tex !== null) {
            return sheet.tex;
        }

        const {cols, rows} = this.opts.cells;
        const S = ModelAtlas.CELL_PX;
        const canvas = document.createElement('canvas');

        canvas.width = cols * S;
        canvas.height = rows * S;

        const g = canvas.getContext('2d');

        if (g === null) {
            return null;
        }

        const img = g.createImageData(canvas.width, canvas.height);
        const data = img.data;
        const [r, gr, b] = sheet.rgb;
        const W = canvas.width;

        for (let c = 0; c < cols * rows; c++) {
            const m = sheet.cells === null ? 0.12 + 0.1 * ModelAtlasLayout.hash(i * 7919 + c) : Math.abs(sheet.cells[c]!);
            const white = Math.min(1, (Math.max(0, m - 0.55) / 0.45) * 0.75);
            const cr = r + (255 - r) * white, cg = gr + (255 - gr) * white, cb = b + (255 - b) * white;
            const alpha = Math.round(255 * Math.min(1, 0.2 + 0.8 * m));
            const size = Math.max(1, Math.round(S * (0.3 + 0.45 * m)));
            const off = Math.floor((S - size) / 2);
            const x0 = (c % cols) * S + off, y0 = Math.floor(c / cols) * S + off;

            for (let y = y0; y < y0 + size; y++) {
                for (let x = x0; x < x0 + size; x++) {
                    const p = (y * W + x) * 4;

                    data[p] = cr;
                    data[p + 1] = cg;
                    data[p + 2] = cb;
                    data[p + 3] = alpha;
                }
            }
        }
        g.putImageData(img, 0, 0);
        sheet.tex = canvas;

        return canvas;
    }

    private paintDots(ctx: CanvasRenderingContext2D, f: Camera3DFrame, front: {gap: number; t: number; s: number}): void {
        const A: V3 = [0, 0, 0], B: V3 = [0, 0, 0];
        const n = this.sheets.length;
        const pulseGap = front.gap + 1;
        const running = this.progress < 1;

        this.gaps.forEach((threads, g) => {
            const alpha = this.gapAlpha(g, front);
            const pulse = running && g === pulseGap;
            const ambient = this.opts.ambient && g < pulseGap;

            if (threads.length === 0 || alpha < 0.03 || (!pulse && !ambient)) {
                return;
            }

            const rgb = (this.sheets[g] ?? this.sheets[g - 1])!.rgb;

            ctx.fillStyle = pulse ? `rgba(${Math.round((rgb[0] + 510) / 3)},${Math.round((rgb[1] + 510) / 3)},${Math.round((rgb[2] + 510) / 3)},${alpha.toFixed(3)})`
                : `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${(0.55 * alpha).toFixed(3)})`;
            for (const t of threads) {
                const h = ModelAtlasLayout.hash(g * 131 + t.rank * 17 + 3);
                let u: number;

                if (pulse) {
                    u = Math.max(0, Math.min(1, (front.t - h * 0.3) / 0.7));
                    if (u <= 0 || u >= 1) {
                        continue;
                    }
                } else {
                    u = (this.clock * (0.18 + 0.12 * h) + h) % 1;
                }
                this.cellPoint(g - 1, t.a, A);
                this.cellPoint(g, t.b, B);

                const p = f.project(A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u, A[2] + (B[2] - A[2]) * u);

                if (p.depth <= 1) {
                    continue;
                }

                const s = Math.max(1.2, Math.min(4, p.k * (pulse ? 1.6 : 0.9)));

                ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
            }
        });
        void n;
    }

    private paintTokens(ctx: CanvasRenderingContext2D, f: Camera3DFrame, front: {s: number}): void {
        if (this.pass === null) {
            return;
        }

        const n = this.sheets.length;
        const fade = this.focus >= 0 ? 1 - this.focusMix : 1;

        this.pill(ctx, f.project(this.inX, 0, 0), this.pass.input, this.colors.embedding, this.opts.inputCaption, fade);
        if (front.s >= n - 0.02 && this.pass.output !== undefined) {
            this.pill(ctx, f.project(this.outX, 0, 0), this.pass.output, this.colors.head, this.opts.outputCaption, fade);
        } else {
            const p = f.project(this.outX, 0, 0);

            if (p.depth > 1) {
                ctx.save();
                ctx.globalAlpha = 0.5 * fade;
                ctx.strokeStyle = this.colors.head;
                ctx.setLineDash([3, 3]);
                ctx.beginPath();
                ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
                ctx.stroke();
                ctx.restore();
            }
        }
    }

    private pill(ctx: CanvasRenderingContext2D, p: {x: number; y: number; depth: number}, text: string, color: string, caption: string, alpha: number): void {
        if (p.depth <= 1 || alpha < 0.02) {
            return;
        }

        const label = ModelAtlas.visible(text);

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.font = '600 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

        const w = Math.max(30, ctx.measureText(label).width + 18), h = 24;
        const x = p.x - w / 2, y = p.y - h / 2;
        const [r, g, b] = ModelAtlas.rgb(color);

        ctx.shadowColor = color;
        ctx.shadowBlur = 14;
        ctx.fillStyle = `rgba(${Math.round(r * 0.12)},${Math.round(g * 0.12)},${Math.round(b * 0.12)},0.92)`;
        ModelAtlas.roundRect(ctx, x, y, w, h, 6);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = `rgb(${Math.round(r * 0.35 + 166)},${Math.round(g * 0.35 + 166)},${Math.round(b * 0.35 + 166)})`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, p.x, p.y + 0.5);
        if (caption !== '') {
            ctx.font = `10.5px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillStyle = this.theme.text;
            ctx.fillText(caption, p.x, y + h + 11);
        }
        ctx.restore();
    }

    private paintCallouts(ctx: CanvasRenderingContext2D, f: Camera3DFrame): void {
        const H = this.opts.sheet.height, W = this.opts.sheet.width;

        ctx.save();
        this.model.stages.forEach((s, i) => {
            const sheet = this.sheets[i]!;
            const isFocus = i === this.focus;

            if (!(this.callouts.has(s.id) || i === this.hover) || isFocus || sheet.alpha < 0.3) {
                return;
            }

            const below = this.callouts.get(s.id) === true;
            const top = f.project(sheet.x, -W / 2, below ? -H / 2 : H / 2);

            if (top.depth <= 1) {
                return;
            }

            const lift = below ? -16 : 16;
            const [r, g, b] = sheet.rgb;

            ctx.globalAlpha = Math.min(1, sheet.alpha);
            ctx.strokeStyle = `rgba(${r},${g},${b},0.6)`;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(top.x, top.y);
            ctx.lineTo(top.x, top.y - lift);
            ctx.stroke();
            ctx.fillStyle = `rgb(${r},${g},${b})`;
            ctx.beginPath();
            ctx.arc(top.x, top.y - lift, 2.6, 0, Math.PI * 2);
            ctx.fill();
            ctx.font = `500 12px ${ChartSurface.FONT_FAMILY}`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = this.theme.title;
            ctx.fillText(s.label, top.x + 7, top.y - lift);
            if (s.sublabel !== undefined && s.sublabel !== '') {
                const lw = ctx.measureText(s.label).width;

                ctx.font = `10.5px ${ChartSurface.FONT_FAMILY}`;

                const sw = ctx.measureText(s.sublabel).width + 10;

                ctx.fillStyle = `rgba(${r},${g},${b},0.16)`;
                ModelAtlas.roundRect(ctx, top.x + 13 + lw, top.y - lift - 8, sw, 16, 4);
                ctx.fill();
                ctx.fillStyle = `rgb(${Math.round(r * 0.5 + 127)},${Math.round(g * 0.5 + 127)},${Math.round(b * 0.5 + 127)})`;
                ctx.fillText(s.sublabel, top.x + 18 + lw, top.y - lift);
            }
        });
        ctx.restore();
    }

    /** Expert bank of the opened stage: a grid of all experts, the routed ones lit by weight, the shared one apart. */
    private paintBank(ctx: CanvasRenderingContext2D, f: Camera3DFrame, i: number): void {
        const stage = this.model.stages[i]!;
        const count = stage.experts ?? 0;

        if (count <= 0) {
            return;
        }

        const {width: W, height: H} = this.opts.sheet;
        const size = this.bankSize();
        const {cols, rows} = ModelAtlasLayout.bankGrid(count);
        const cell = size / Math.max(cols, rows);
        const u0 = W / 2 + 26, v0 = H / 2;
        const x = this.sheets[i]!.x;
        const picks = this.pass?.experts?.[i] ?? null;
        const weights = new Map<number, number>();
        const maxW = picks === null ? 1 : Math.max(1e-9, ...picks.map((p) => p.weight));

        picks?.forEach((p) => weights.set(p.id, p.weight / maxW));

        const a = this.focusMix;
        const quad = (u: number, v: number, w: number, h: number): void => {
            const ps = [f.project(x, u, v), f.project(x, u + w, v), f.project(x, u + w, v - h), f.project(x, u, v - h)];

            ctx.beginPath();
            ps.forEach((p, k) => (k === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
            ctx.closePath();
        };
        const [r, g, b] = ModelAtlas.rgb('#a678ff');

        ctx.save();
        ctx.globalAlpha = a;
        for (let e = 0; e < count; e++) {
            const c = e % cols, rr = Math.floor(e / cols);
            const w = weights.get(e);

            quad(u0 + c * cell + cell * 0.12, v0 - rr * cell - cell * 0.12, cell * 0.76, cell * 0.76);
            if (w === undefined) {
                ctx.fillStyle = `rgba(${r},${g},${b},0.17)`;
                ctx.fill();
            } else {
                ctx.shadowColor = '#b48cff';
                ctx.shadowBlur = 10;
                ctx.fillStyle = `rgba(${Math.round(r + (255 - r) * w * 0.5)},${Math.round(g + (255 - g) * w * 0.5)},255,${(0.45 + 0.55 * w).toFixed(3)})`;
                ctx.fill();
                ctx.shadowBlur = 0;
            }
        }

        // shared expert under the grid
        const sv = v0 - rows * cell - cell * 0.9;

        quad(u0 + cell * 0.12, sv, cell * 2.6, cell * 0.76);
        ctx.fillStyle = this.colors.head;
        ctx.shadowColor = this.colors.head;
        ctx.shadowBlur = 10;
        ctx.fill();
        ctx.shadowBlur = 0;

        quad(u0 - cell * 0.2, v0 + cell * 0.2, cols * cell + cell * 0.4, rows * cell + cell * 0.4);
        ctx.strokeStyle = `rgba(${r},${g},${b},0.45)`;
        ctx.lineWidth = 1;
        ctx.stroke();

        const title = f.project(x, u0 + (cols * cell) / 2, v0 + 8), shared = f.project(x, u0 + cell * 1.4, sv - cell * 1.5);

        ctx.font = `500 11.5px ${ChartSurface.FONT_FAMILY}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = this.theme.title;
        ctx.fillText(`Experts · ${picks?.length ?? 0} of ${count}`, title.x, title.y);
        ctx.textBaseline = 'top';
        ctx.fillStyle = this.theme.text;
        ctx.fillText('shared expert', shared.x, shared.y);
        ctx.restore();
    }

    /** Attention of the opened stage over the context: one bar per earlier token. */
    private paintAttention(ctx: CanvasRenderingContext2D, f: Camera3DFrame, i: number): void {
        const weights = this.pass?.attention?.[i];
        const context = this.pass?.context;

        if (weights === null || weights === undefined || context === undefined || weights.length === 0) {
            return;
        }

        const {width: W, height: H} = this.opts.sheet;
        const x = this.sheets[i]!.x;
        const n = Math.min(weights.length, context.length, 14);
        const start = Math.min(weights.length, context.length) - n;
        const rowH = Math.min(14, (H * 0.9) / Math.max(1, n));
        const maxBar = this.bankSize() * 0.7;
        const u1 = -W / 2 - 26;
        const max = Math.max(1e-9, ...Array.from(weights));
        const color = this.colors.attention;

        ctx.save();
        ctx.globalAlpha = this.focusMix;
        ctx.font = `11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
        ctx.textBaseline = 'middle';

        const label = maxBar * 0.5;
        const head = f.project(x, u1, H / 2 + 8);

        ctx.textAlign = 'left';
        ctx.fillStyle = this.theme.title;
        ctx.font = `500 11.5px ${ChartSurface.FONT_FAMILY}`;
        ctx.textBaseline = 'bottom';
        ctx.fillText('Attention over the context', head.x, head.y);
        ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        ctx.textBaseline = 'middle';
        for (let k = 0; k < n; k++) {
            const w = weights[start + k]! / max;
            const v = H / 2 - (k + 0.5) * rowH;
            const t = f.project(x, u1, v);
            const a = f.project(x, u1 - label, v), b = f.project(x, u1 - label - maxBar * Math.max(0.02, w), v);
            const lw = Math.max(1.5, rowH * 0.5 * a.k);

            ctx.globalAlpha = this.focusMix;
            ctx.fillStyle = this.theme.text;
            ctx.fillText(ModelAtlas.visible(context[start + k]!), t.x, t.y);
            ctx.strokeStyle = color;
            ctx.globalAlpha = this.focusMix * (0.3 + 0.7 * w);
            ctx.lineWidth = lw;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
        }
        ctx.restore();
    }

    // ── input ──

    private pick(x: number, y: number): number {
        const n = this.sheets.length;

        if (n === 0) {
            return -1;
        }

        const f = this.camera.frame();
        const {width: W, height: H} = this.opts.sheet;
        const order = this.sheets.map((s, i) => ({i, d: f.project(s.x, 0, 0).depth})).filter((o) => o.d > 1).sort((a, b) => a.d - b.d);

        for (const {i} of order) {
            const s = this.sheets[i]!;

            if (s.alpha < 0.3) {
                continue;
            }

            const poly = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => f.project(s.x, (u! * W) / 2, (v! * H) / 2));

            if (ModelAtlasLayout.inPolygon(x, y, poly)) {
                return i;
            }
        }

        return -1;
    }

    private stageEvent(i: number): AtlasStageEvent {
        const stage = this.model.stages[i]!;
        const p = this.camera.frame().project(this.sheets[i]!.x, 0, this.opts.sheet.height / 2);

        return {id: stage.id, index: i, stage: {...stage}, x: p.x, y: p.y};
    }

    private indexOf(id: string): number {
        return this.model.stages.findIndex((s) => s.id === id);
    }

    private readonly onMove = (e: PointerEvent): void => {
        if (this.controls.dragging) {
            return;
        }

        const p = this.local(e);
        const i = this.pick(p.x, p.y);

        if (i !== this.hover) {
            this.hover = i;
            this.canvas.style.cursor = i >= 0 ? 'pointer' : 'grab';
            this.events.emit('stageHover', i >= 0 ? this.stageEvent(i) : null);
            this.redraw();
        }
    };

    private readonly onLeave = (): void => {
        if (this.hover >= 0) {
            this.hover = -1;
            this.canvas.style.cursor = 'grab';
            this.events.emit('stageHover', null);
            this.redraw();
        }
    };

    private readonly onRelease = (r: {moved: boolean; x: number; y: number}): void => {
        if (r.moved) {
            return;
        }

        const i = this.pick(r.x, r.y);

        if (i >= 0) {
            this.events.emit('stageClick', this.stageEvent(i));
            if (this.opts.openOnClick) {
                this.focusStage(i === this.focus ? null : this.model.stages[i]!.id);
            }
        }
    };

    private readonly onDblClick = (): void => {
        this.resetView();
    };

    private readonly onCameraChange = (): void => {
        this.userMoved = true;
        this.redraw();
    };

    // ── helpers ──

    private static gradient(stops: readonly string[], t: number): string {
        if (stops.length === 1) {
            return stops[0]!;
        }

        const x = Math.max(0, Math.min(1, t)) * (stops.length - 1);
        const k = Math.min(stops.length - 2, Math.floor(x));
        const a = ModelAtlas.rgb(stops[k]!), b = ModelAtlas.rgb(stops[k + 1]!);
        const m = x - k;
        const hex = (v: number): string => Math.round(v).toString(16).padStart(2, '0');

        return `#${hex(a[0] + (b[0] - a[0]) * m)}${hex(a[1] + (b[1] - a[1]) * m)}${hex(a[2] + (b[2] - a[2]) * m)}`;
    }

    private static rgb(hex: string): [number, number, number] {
        const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());

        if (m === null) {
            return [128, 128, 128];
        }

        const h = m[1]!.length === 3 ? m[1]!.split('').map((c) => c + c).join('') : m[1]!;

        return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }

    private static isDark(color: string): boolean {
        if (color === 'transparent') {
            return true;
        }

        const [r, g, b] = ModelAtlas.rgb(color);

        return 0.2126 * r + 0.7152 * g + 0.0722 * b < 110;
    }

    /** Leading/trailing spaces shown as a middle dot so a token like " fox" stays readable. */
    private static visible(token: string): string {
        return token.replace(/^ /, '·').replace(/\n/g, '↵');
    }

    private static roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
    }

}
