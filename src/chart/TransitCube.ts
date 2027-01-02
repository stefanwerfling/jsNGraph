import { Camera3D, Camera3DFrame, Camera3DState } from '../view/Camera3D';
import { Camera3DControls } from '../view/Camera3DControls';
import { ChartSurface } from './ChartSurface';
import { ChartThemeTokens } from './ChartTheme';
import { Ephemeris, EphemerisBody } from './Ephemeris';
import { TransitAspect, TransitHit, TransitMath, TransitPoint, TransitSeries } from './TransitMath';

/** A moving body: one lane of the cube. */
export interface TransitBody {
    id: string;
    label: string;
    glyph?: string;
    color: string;
    /** Longitude in degrees at `ms` (default: `Ephemeris.longitude` when `id` is a known body). */
    longitude?: (ms: number) => number;
    /** Sample step in hours (default 24; the Moon 3). */
    step?: number;
}

/** A fixed point (natal planet). */
export interface TransitNatal extends TransitPoint {
    label: string;
    glyph?: string;
    color?: string;
}

export interface TransitCubeColors {
    plane: string;
    box: string;
    grid: string;
    text: string;
    muted: string;
    pill: string;
    pillText: string;
    glow: boolean;
}

export interface TransitCubeOptions {
    from: number;
    to: number;
    natal?: TransitNatal[];
    bodies?: TransitBody[];
    /** Aspect ids (default ['conjunction']). */
    aspects?: string[];
    /** Cursor time (default `from`). */
    time?: number;
    /** Days per second while playing (default 12). */
    speed?: number;
    playing?: boolean;
    theme?: 'dark' | 'light' | Partial<ChartThemeTokens>;
    colors?: Partial<TransitCubeColors>;
    /** Hits with a pill: those within this many days of the cursor (default 24), all, or none. */
    labels?: number | 'all' | 'none';
    /** Label of the date plane (default "11 September"). */
    dateFormat?: (ms: number) => string;
    /** Pill text of a hit (default "Mars on Moon · 19 Sep"). */
    hitFormat?: (hit: TransitHit, body: TransitBody, natal: TransitNatal) => string;
    /** Where the box centre sits vertically, as a share of the height (default 0.5; less = higher, room for a caption below). */
    centreY?: number;
    /** Slow turn of the view in °/s while idle (default 0). */
    autoRotate?: number;
    locale?: string;
}

export interface TransitCubeEvents extends Record<string, unknown> {
    hover: {hit: TransitHit; x: number; y: number} | null;
    hitClick: {hit: TransitHit; x: number; y: number};
    /** The cursor moved (play, setTime); `passed` = hits crossed since the last one. */
    time: {time: number; passed: TransitHit[]};
    playChange: boolean;
    viewChange: Camera3DState;
}

interface Projected {
    hit: TransitHit;
    x: number;
    y: number;
    r: number;
}

/**
 * Transits as a glowing box: ecliptic longitude across (0° Aries at the left,
 * sign bands along the front), time into the depth (months along the right
 * floor edge), one height lane per moving body. Each body's path is its
 * longitude over time (retrograde loops turn back), the natal points are
 * lines along the floor with a tick on every lane, and where a path reaches
 * an aspect to a natal point a hit glows with a pill ("Mars on Moon · 19
 * Sep"). A translucent date plane walks through time (`play`, `setTime`);
 * drag turns, wheel zooms, double-click resets, hover / click a hit.
 * Longitudes come from `Ephemeris` unless a body brings its own function.
 */
export class TransitCube extends ChartSurface<TransitCubeEvents> {

    public static readonly DEFAULT_BODIES: readonly TransitBody[] = [
        {id: 'pluto', label: 'Pluto', glyph: '♇', color: '#b07cff'},
        {id: 'neptune', label: 'Neptune', glyph: '♆', color: '#6f8cff'},
        {id: 'uranus', label: 'Uranus', glyph: '♅', color: '#4fd8c4'},
        {id: 'saturn', label: 'Saturn', glyph: '♄', color: '#c9b8ff'},
        {id: 'jupiter', label: 'Jupiter', glyph: '♃', color: '#ffa94d'},
        {id: 'mars', label: 'Mars', glyph: '♂', color: '#ff4f6d'},
        {id: 'venus', label: 'Venus', glyph: '♀', color: '#ff9ad5'},
        {id: 'mercury', label: 'Mercury', glyph: '☿', color: '#8fdcff'},
        {id: 'sun', label: 'Sun', glyph: '☉', color: '#ffd34d'}
    ];

    public static readonly SIGNS: readonly string[] = ['♈', '♉', '♊', '♋', '♌', '♍', '♎', '♏', '♐', '♑', '♒', '♓'];
    public static readonly SIGN_NAMES: readonly string[] = ['Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo', 'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces'];

    private static readonly W = 300;
    private static readonly D = 380;
    private static readonly H = 190;

    private readonly camera: Camera3D;
    private readonly controls: Camera3DControls;
    private readonly home: Camera3DState;
    private from: number;
    private to: number;
    private natal: TransitNatal[] = [];
    private bodies: TransitBody[] = [];
    private aspectIds: string[];
    private series: TransitSeries[] = [];
    private hitList: TransitHit[] = [];
    private time: number;
    private speed: number;
    private isPlaying: boolean;
    private lastFrame = 0;
    private labels: number | 'all' | 'none';
    private readonly dateFormat: (ms: number) => string;
    private readonly hitFormat: (hit: TransitHit, body: TransitBody, natal: TransitNatal) => string;
    private readonly locale: string;
    private colors: TransitCubeColors;
    private readonly ownColors: Partial<TransitCubeColors>;
    private autoRotate: number;
    private centreY: number;
    private userMoved = false;
    private fitW = 0;
    private fitH = 0;
    private projected: Projected[] = [];
    private hovered: string | null = null;
    private lit: Set<string> | null = null;
    private selected: string | null = null;
    private readonly onMove = (e: PointerEvent): void => this.pointerMove(e);
    private readonly onLeave = (): void => this.setHover(null, 0, 0);
    private readonly onRelease = (r: {moved: boolean; x: number; y: number}): void => this.release(r);

    public constructor(container: HTMLElement, options: TransitCubeOptions) {
        super(container, options.theme ?? 'dark');
        this.from = options.from;
        this.to = Math.max(options.to, options.from + 86400000);
        this.aspectIds = options.aspects ?? ['conjunction'];
        this.time = options.time ?? this.from;
        this.speed = options.speed ?? 12;
        this.isPlaying = options.playing ?? false;
        this.labels = options.labels ?? 24;
        this.locale = options.locale ?? 'en';
        this.autoRotate = options.autoRotate ?? 0;
        this.centreY = options.centreY ?? 0.5;
        this.ownColors = {...options.colors};
        this.colors = this.resolveColors();

        const day = new Intl.DateTimeFormat(this.locale, {day: 'numeric', month: 'long', timeZone: 'UTC'});
        const short = new Intl.DateTimeFormat(this.locale, {day: 'numeric', month: 'short', timeZone: 'UTC'});

        this.dateFormat = options.dateFormat ?? ((ms: number): string => day.format(ms));
        this.hitFormat = options.hitFormat ?? ((h: TransitHit, b: TransitBody, n: TransitNatal): string => {
            const a = TransitMath.ASPECTS.find((x) => x.id === h.aspect);

            return `${b.label} ${a?.label ?? h.aspect} ${n.label}${h.retrograde ? ' ℞' : ''} · ${short.format(h.time)}`;
        });

        const r = Math.hypot(TransitCube.W, TransitCube.D, TransitCube.H) / 2;

        this.home = {yaw: -32, pitch: 22, distance: r * 3.5, tx: TransitCube.W / 2, ty: TransitCube.D / 2, tz: TransitCube.H * 0.42};
        this.camera = new Camera3D({...this.home}, {up: 'z', fov: 34, limits: {pitch: [-10, 85], distance: [r * 0.6, r * 8]}});
        this.controls = new Camera3DControls(this.canvas, this.camera, {wheel: true, pan: 'screen', home: {...this.home}});
        this.controls.on('change', (s) => {
            this.userMoved = true;
            this.events.emit('viewChange', s);
            this.redraw();
        });
        this.controls.on('release', this.onRelease);
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.canvas.style.cursor = 'grab';
        this.natal = (options.natal ?? []).map((n) => ({...n}));
        this.bodies = (options.bodies ?? [...TransitCube.DEFAULT_BODIES]).map((b) => ({...b}));
        this.recompute();
    }

    // ── public API ──────────────────────────────────────────────────────────

    public get playing(): boolean {
        return this.isPlaying;
    }

    public setNatal(natal: TransitNatal[]): this {
        this.natal = natal.map((n) => ({...n}));
        this.recompute(false);

        return this;
    }

    public getNatal(): TransitNatal[] {
        return this.natal.map((n) => ({...n}));
    }

    public setBodies(bodies: TransitBody[]): this {
        this.bodies = bodies.map((b) => ({...b}));
        this.recompute();

        return this;
    }

    public getBodies(): TransitBody[] {
        return this.bodies.map((b) => ({...b}));
    }

    public setAspects(ids: string[]): this {
        this.aspectIds = [...ids];
        this.recompute(false);

        return this;
    }

    public setRange(from: number, to: number): this {
        this.from = from;
        this.to = Math.max(to, from + 86400000);
        this.time = Math.min(this.to, Math.max(this.from, this.time));
        this.recompute();

        return this;
    }

    public getRange(): {from: number; to: number} {
        return {from: this.from, to: this.to};
    }

    /** All hits in the range, oldest first. */
    public getHits(): TransitHit[] {
        return this.hitList.map((h) => ({...h}));
    }

    /** Next `n` hits at or after `t` (default: the cursor). */
    public upcoming(n = 3, t = this.time): TransitHit[] {
        return TransitMath.upcoming(this.hitList, t, n).map((h) => ({...h}));
    }

    public setTime(ms: number): this {
        this.moveTime(Math.min(this.to, Math.max(this.from, ms)));

        return this;
    }

    public getTime(): number {
        return this.time;
    }

    public play(): this {
        if (!this.isPlaying) {
            if (this.time >= this.to) {
                this.time = this.from;
            }
            this.isPlaying = true;
            this.lastFrame = 0;
            this.events.emit('playChange', true);
            this.redraw();
        }

        return this;
    }

    public pause(): this {
        if (this.isPlaying) {
            this.isPlaying = false;
            this.events.emit('playChange', false);
        }

        return this;
    }

    /** Days per second while playing. */
    public setSpeed(daysPerSecond: number): this {
        if (Number.isFinite(daysPerSecond) && daysPerSecond > 0) {
            this.speed = daysPerSecond;
        }

        return this;
    }

    /** Advance the clock by `seconds` of play (also while paused; for tests and stills). */
    public advance(seconds: number): this {
        this.moveTime(Math.min(this.to, this.time + seconds * this.speed * 86400000));

        return this;
    }

    /** Light these hits or bodies (hit ids, body ids or natal ids) and dim the rest; null clears. */
    public highlight(ids: Iterable<string> | null): this {
        this.lit = ids === null ? null : new Set(ids);
        this.redraw();

        return this;
    }

    /** Pin a hit (ring + pill), move the cursor to it; null clears. */
    public select(id: string | null, options: {time?: boolean} = {}): this {
        const hit = id === null ? undefined : this.hitList.find((h) => h.id === id);

        this.selected = hit?.id ?? null;
        if (hit !== undefined && options.time !== false) {
            this.setTime(hit.time);
        }
        this.redraw();

        return this;
    }

    public getSelection(): string | null {
        return this.selected;
    }

    /** Turn the camera to look at a hit (or the whole box for null). */
    public focus(id: string | null, ms = 900): this {
        const hit = id === null ? undefined : this.hitList.find((h) => h.id === id);

        if (hit === undefined) {
            this.userMoved = false;
            this.camera.flyTo({...this.home, distance: this.homeDistance()}, ms);
        } else {
            const p = this.hitPoint(hit);
            const s = this.camera.getState();

            this.camera.flyTo({...s, tx: p[0], ty: p[1], tz: p[2], distance: this.home.distance * 0.55}, ms);
        }
        this.redraw();

        return this;
    }

    public resetView(): this {
        return this.focus(null);
    }

    public setLabels(labels: number | 'all' | 'none'): this {
        this.labels = labels;
        this.redraw();

        return this;
    }

    public setAutoRotate(degPerSecond: number): this {
        this.autoRotate = degPerSecond;
        this.redraw();

        return this;
    }

    public setColors(colors: Partial<TransitCubeColors>): this {
        Object.assign(this.ownColors, colors);
        this.colors = this.resolveColors();
        this.redraw();

        return this;
    }

    /** Screen point of a hit (null when behind the camera). */
    public hitScreen(id: string): {x: number; y: number} | null {
        const hit = this.hitList.find((h) => h.id === id);

        if (hit === undefined) {
            return null;
        }

        const p = this.hitPoint(hit);
        const s = this.frameNow().project(p[0], p[1], p[2]);

        return s.depth > 0 ? {x: s.x, y: s.y} : null;
    }

    public override destroy(): void {
        this.controls.destroy();
        this.canvas.removeEventListener('pointermove', this.onMove);
        this.canvas.removeEventListener('pointerleave', this.onLeave);
        super.destroy();
    }

    // ── model ───────────────────────────────────────────────────────────────

    private recompute(resample = true): void {
        if (resample || this.series.length !== this.bodies.length) {
            this.series = this.bodies.map((b) => {
                const fn = this.lonFn(b);
                const hours = b.step ?? (b.id === 'moon' ? 3 : 24);

                return TransitMath.sample(b.id, fn, this.from, this.to, hours * 3600000);
            });
        }

        const aspects = this.aspectIds.map((id) => TransitMath.ASPECTS.find((a) => a.id === id)).filter((a): a is TransitAspect => a !== undefined);

        this.hitList = this.series.flatMap((s, i) => {
            const b = this.bodies[i];

            return b === undefined ? [] : TransitMath.hits(s, this.natal, aspects, this.lonFn(b));
        });
        this.hitList.sort((a, b) => a.time - b.time);
        if (this.selected !== null && !this.hitList.some((h) => h.id === this.selected)) {
            this.selected = null;
        }
        this.redraw();
    }

    private lonFn(b: TransitBody): (ms: number) => number {
        if (b.longitude !== undefined) {
            return b.longitude;
        }
        if ((Ephemeris.BODIES as readonly string[]).includes(b.id)) {
            const id = b.id as EphemerisBody;

            return (ms: number): number => Ephemeris.longitude(id, ms);
        }

        return (): number => 0;
    }

    private moveTime(t: number): void {
        const before = this.time;

        this.time = t;

        const lo = Math.min(before, t);
        const hi = Math.max(before, t);
        const passed = this.hitList.filter((h) => h.time > lo && h.time <= hi);

        this.events.emit('time', {time: t, passed: passed.map((h) => ({...h}))});
        this.redraw();
    }

    private resolveColors(): TransitCubeColors {
        const light = this.isLight();
        const base: TransitCubeColors = light
            ? {plane: '#e0457b', box: 'rgba(40,40,80,0.35)', grid: 'rgba(40,40,80,0.08)', text: '#2a2d3a', muted: '#7a7f92', pill: 'rgba(255,255,255,0.92)', pillText: '#1f2230', glow: false}
            : {plane: '#ff5c93', box: 'rgba(190,200,255,0.32)', grid: 'rgba(190,200,255,0.07)', text: '#e8eaf4', muted: '#8d93ab', pill: 'rgba(18,20,30,0.86)', pillText: '#f1f2f8', glow: true};

        return {...base, ...this.ownColors};
    }

    private isLight(): boolean {
        const m = /^#([0-9a-f]{6})$/i.exec(this.theme.background.trim());

        if (m === null) {
            return false;
        }

        const v = parseInt(m[1] ?? '0', 16);

        return ((v >> 16) & 255) * 0.3 + ((v >> 8) & 255) * 0.59 + (v & 255) * 0.11 > 150;
    }

    protected override themeChanged(): void {
        this.colors = this.resolveColors();
    }

    // ── geometry ────────────────────────────────────────────────────────────

    private xOf(lon: number): number {
        return (Ephemeris.norm(lon) / 360) * TransitCube.W;
    }

    private yOf(t: number): number {
        return ((t - this.from) / (this.to - this.from)) * TransitCube.D;
    }

    private zOf(bodyIndex: number): number {
        const n = Math.max(1, this.bodies.length);

        return ((bodyIndex + 0.5) / n) * TransitCube.H;
    }

    private hitPoint(h: TransitHit): [number, number, number] {
        const i = this.bodies.findIndex((b) => b.id === h.body);

        return [this.xOf(h.longitude), this.yOf(h.time), this.zOf(Math.max(0, i))];
    }

    /** Home distance for the current viewport: portrait screens need more room across. */
    private homeDistance(): number {
        const aspect = this.width > 0 && this.height > 0 ? this.width / this.height : 1.6;

        return this.home.distance * Math.max(1, Math.pow(1.3 / aspect, 0.55));
    }

    private frameNow(): Camera3DFrame {
        this.camera.setViewport(Math.max(1, this.width), Math.max(1, this.height), {cy: this.height * this.centreY});

        return this.camera.frame();
    }

    private dim(...ids: string[]): boolean {
        return this.lit !== null && !ids.some((id) => this.lit?.has(id));
    }

    // ── drawing ─────────────────────────────────────────────────────────────

    protected draw(ctx: CanvasRenderingContext2D, timeMs: number): boolean {
        const dt = this.lastFrame === 0 ? 0 : Math.max(0, Math.min(0.1, (timeMs - this.lastFrame) / 1000));

        this.lastFrame = timeMs;
        if (this.isPlaying && dt > 0) {
            const next = this.time + dt * this.speed * 86400000;

            if (next >= this.to) {
                this.moveTime(this.to);
                this.pause();
            } else {
                this.moveTime(next);
            }
        }
        if (this.autoRotate !== 0 && !this.controls.dragging && dt > 0) {
            this.camera.setState({yaw: this.camera.getState().yaw + this.autoRotate * dt});
        }

        if (this.width !== this.fitW || this.height !== this.fitH) {
            this.fitW = this.width;
            this.fitH = this.height;
            this.controls.setHome({...this.home, distance: this.homeDistance()});
            if (!this.userMoved) {
                this.camera.setState({distance: this.homeDistance()});
            }
        }

        const moving = this.camera.step(timeMs);
        const f = this.frameNow();
        const c = this.colors;
        const W = TransitCube.W;
        const D = TransitCube.D;
        const H = TransitCube.H;

        ctx.fillStyle = this.theme.background;
        ctx.fillRect(0, 0, this.width, this.height);
        if (c.glow) {
            const g = ctx.createRadialGradient(this.width * 0.5, this.height * 0.45, 0, this.width * 0.5, this.height * 0.45, Math.max(this.width, this.height) * 0.7);

            g.addColorStop(0, 'rgba(90,70,160,0.16)');
            g.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, this.width, this.height);
        }

        const P = (x: number, y: number, z: number): {x: number; y: number; ok: boolean} => {
            const p = f.project(x, y, z);

            return {x: p.x, y: p.y, ok: p.depth > 1};
        };
        const line = (pts: Array<{x: number; y: number; ok: boolean}>): void => {
            let open = false;

            ctx.beginPath();
            for (const p of pts) {
                if (!p.ok) {
                    open = false;
                    continue;
                }
                if (open) {
                    ctx.lineTo(p.x, p.y);
                } else {
                    ctx.moveTo(p.x, p.y);
                    open = true;
                }
            }
            ctx.stroke();
        };

        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // lanes: faint shelves
        this.bodies.forEach((b, i) => {
            const z = this.zOf(i);
            const a = P(0, 0, z);
            const bb = P(W, 0, z);
            const cc = P(W, D, z);
            const d = P(0, D, z);

            if (a.ok && bb.ok && cc.ok && d.ok) {
                ctx.fillStyle = TransitCube.alpha(b.color, this.dim(b.id) ? 0.008 : 0.028);
                ctx.beginPath();
                ctx.moveTo(a.x, a.y);
                ctx.lineTo(bb.x, bb.y);
                ctx.lineTo(cc.x, cc.y);
                ctx.lineTo(d.x, d.y);
                ctx.closePath();
                ctx.fill();
                ctx.strokeStyle = c.grid;
                ctx.lineWidth = 1;
                ctx.stroke();
            }
        });

        // floor grid: sign boundaries along time, months across
        ctx.strokeStyle = c.grid;
        ctx.lineWidth = 1;
        for (let s = 0; s <= 12; s++) {
            const x = (s / 12) * W;

            line([P(x, 0, 0), P(x, D, 0)]);
        }

        const months = this.months();

        for (const m of months) {
            const y = this.yOf(m);

            line([P(0, y, 0), P(W, y, 0)]);
        }

        // box edges
        ctx.strokeStyle = c.box;
        ctx.lineWidth = 1;
        const corners: Array<[number, number, number]> = [[0, 0, 0], [W, 0, 0], [W, D, 0], [0, D, 0], [0, 0, H], [W, 0, H], [W, D, H], [0, D, H]];
        const edges = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];

        for (const [a, b] of edges) {
            const p = corners[a ?? 0] ?? [0, 0, 0];
            const q = corners[b ?? 0] ?? [0, 0, 0];

            line([P(p[0], p[1], p[2]), P(q[0], q[1], q[2])]);
        }

        // sign glyphs along the front, months along the right
        ctx.font = `12px ${ChartSurface.FONT_FAMILY}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        for (let s = 0; s < 12; s++) {
            const p = P(((s + 0.5) / 12) * W, -6, 0);

            if (p.ok) {
                ctx.fillStyle = c.muted;
                ctx.fillText(TransitCube.SIGNS[s] ?? '', p.x, p.y);
            }
        }
        ctx.font = `10px ${ChartSurface.FONT_FAMILY}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const mfmt = new Intl.DateTimeFormat(this.locale, {month: 'short', timeZone: 'UTC'});

        months.forEach((m) => {
            const p = P(W + 6, this.yOf(m), 0);

            if (p.ok) {
                const d = new Date(m);

                ctx.fillStyle = c.muted;
                ctx.fillText(d.getUTCMonth() === 0 ? `${mfmt.format(m)} ${d.getUTCFullYear()}` : mfmt.format(m), p.x, p.y);
            }
        });

        // natal points: line on the floor, a tick through every lane at the cursor
        const yt = this.yOf(this.time);

        for (const n of this.natal) {
            const x = this.xOf(n.longitude);
            const col = n.color ?? c.text;
            const dim = this.dim(n.id);

            ctx.strokeStyle = TransitCube.alpha(col, dim ? 0.06 : 0.28);
            ctx.setLineDash([2, 4]);
            line([P(x, 0, 0), P(x, D, 0)]);
            ctx.setLineDash([]);
            ctx.strokeStyle = TransitCube.alpha(col, dim ? 0.08 : 0.35);
            line([P(x, yt, 0), P(x, yt, H)]);

            const p = P(x, 0, 0);

            if (p.ok) {
                ctx.fillStyle = TransitCube.alpha(col, dim ? 0.3 : 0.95);
                ctx.beginPath();
                ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2);
                ctx.fill();
            }
        }

        // date plane
        const q = [P(0, yt, 0), P(W, yt, 0), P(W, yt, H), P(0, yt, H)];

        if (q.every((p) => p.ok)) {
            const g = ctx.createLinearGradient(0, q[3]?.y ?? 0, 0, q[0]?.y ?? 0);

            g.addColorStop(0, TransitCube.alpha(c.plane, 0.2));
            g.addColorStop(1, TransitCube.alpha(c.plane, 0.06));
            ctx.fillStyle = g;
            ctx.beginPath();
            q.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = TransitCube.alpha(c.plane, 0.75);
            ctx.lineWidth = 1.2;
            ctx.stroke();
        }

        // paths
        if (c.glow) {
            ctx.globalCompositeOperation = 'lighter';
        }
        this.series.forEach((s, i) => {
            const b = this.bodies[i];

            if (b === undefined) {
                return;
            }

            const z = this.zOf(i);
            const dim = this.dim(b.id);

            for (const [a, e] of TransitMath.runs(s.lons)) {
                const pts: Array<{x: number; y: number; ok: boolean}> = [];

                for (let k = a; k <= e; k++) {
                    pts.push(P(this.xOf(s.lons[k] ?? 0), this.yOf(s.times[k] ?? 0), z));
                }
                if (c.glow && !dim) {
                    ctx.strokeStyle = TransitCube.alpha(b.color, 0.12);
                    ctx.lineWidth = 6;
                    line(pts);
                }
                ctx.strokeStyle = TransitCube.alpha(b.color, dim ? 0.12 : 0.85);
                ctx.lineWidth = 1.6;
                line(pts);
            }

            // where the body is now
            const lon = TransitMath.at(s, this.time);

            if (!Number.isNaN(lon)) {
                const p = P(this.xOf(lon), yt, z);

                if (p.ok) {
                    ctx.fillStyle = TransitCube.alpha(b.color, dim ? 0.25 : 1);
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, 3.4, 0, Math.PI * 2);
                    ctx.fill();
                    if (c.glow && !dim) {
                        ctx.fillStyle = TransitCube.alpha(b.color, 0.18);
                        ctx.beginPath();
                        ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
                        ctx.fill();
                    }
                }
            }
        });

        // hits
        const proj: Projected[] = [];
        const near = this.labels === 'all' ? Infinity : this.labels === 'none' ? -1 : this.labels * 86400000;

        for (const h of this.hitList) {
            const b = this.bodies.find((x) => x.id === h.body);

            if (b === undefined) {
                continue;
            }

            const pt = this.hitPoint(h);
            const p = f.project(pt[0], pt[1], pt[2]);

            if (p.depth <= 1) {
                continue;
            }

            const dim = this.dim(h.id, h.body, h.point);
            const closeness = Math.max(0, 1 - Math.abs(h.time - this.time) / (20 * 86400000));
            const r = 2.6 + closeness * 2.6 + (h.id === this.hovered || h.id === this.selected ? 1.5 : 0);

            if (c.glow && !dim) {
                const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 4);

                g.addColorStop(0, TransitCube.alpha(b.color, 0.5 + closeness * 0.3));
                g.addColorStop(1, TransitCube.alpha(b.color, 0));
                ctx.fillStyle = g;
                ctx.beginPath();
                ctx.arc(p.x, p.y, r * 4, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.fillStyle = dim ? TransitCube.alpha(b.color, 0.2) : c.glow ? '#ffffff' : b.color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, r * 0.6, 0, Math.PI * 2);
            ctx.fill();
            proj.push({hit: h, x: p.x, y: p.y, r: r});
        }
        ctx.globalCompositeOperation = 'source-over';
        this.projected = proj;

        // drop lines + rings for hovered / selected
        for (const id of [this.selected, this.hovered]) {
            const pr = id === null ? undefined : proj.find((p) => p.hit.id === id);

            if (pr === undefined) {
                continue;
            }

            const pt = this.hitPoint(pr.hit);
            const fl = P(pt[0], pt[1], 0);

            ctx.strokeStyle = TransitCube.alpha(c.text, 0.5);
            ctx.setLineDash([2, 3]);
            ctx.lineWidth = 1;
            if (fl.ok) {
                line([{x: pr.x, y: pr.y, ok: true}, fl]);
            }
            ctx.setLineDash([]);
            ctx.strokeStyle = c.text;
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.arc(pr.x, pr.y, pr.r + 4, 0, Math.PI * 2);
            ctx.stroke();
        }

        // pills: selected / hovered first, then nearest in time, no overlaps
        const cand = proj.filter((p) => p.hit.id === this.selected || p.hit.id === this.hovered
            || (!this.dim(p.hit.id, p.hit.body, p.hit.point) && Math.abs(p.hit.time - this.time) <= near));

        cand.sort((a, b) => this.rank(a.hit) - this.rank(b.hit));

        const placed: Array<[number, number, number, number]> = [];

        ctx.font = `600 10.5px ${ChartSurface.FONT_FAMILY}`;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        for (const p of cand.slice(0, 40)) {
            const b = this.bodies.find((x) => x.id === p.hit.body);
            const n = this.natal.find((x) => x.id === p.hit.point);

            if (b === undefined || n === undefined) {
                continue;
            }

            const text = this.hitFormat(p.hit, b, n);
            const w = ctx.measureText(text).width + 14;
            const h = 18;
            const x = p.x + 9;
            const y = p.y - h - 5;
            const box: [number, number, number, number] = [x, y, x + w, y + h];
            const must = p.hit.id === this.selected || p.hit.id === this.hovered;

            if (!must && placed.some((o) => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1])) {
                continue;
            }
            placed.push(box);
            ctx.fillStyle = c.pill;
            ctx.strokeStyle = TransitCube.alpha(b.color, 0.7);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect(x, y, w, h, 4);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = c.pillText;
            ctx.fillText(text, x + 7, y + h / 2 + 0.5);
        }

        // date label over the plane
        const top = P(W / 2, yt, H);

        if (top.ok) {
            const text = this.dateFormat(this.time);

            ctx.font = `700 12px ${ChartSurface.FONT_FAMILY}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            ctx.fillStyle = c.plane;
            ctx.fillText(text, top.x, top.y - 6);
        }

        // lane labels at the left front edge
        ctx.font = `11px ${ChartSurface.FONT_FAMILY}`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        this.bodies.forEach((b, i) => {
            const p = P(-5, 0, this.zOf(i));

            if (p.ok) {
                const dim = this.dim(b.id);
                const label = `${b.label} ${b.glyph ?? ''}`.trim();

                if (c.glow) {
                    ctx.fillStyle = TransitCube.alpha(b.color, dim ? 0.3 : 0.95);
                    ctx.fillText(label, p.x, p.y);
                } else {
                    // pale planet colours vanish on a light background: ink text, colour dot
                    ctx.globalAlpha = dim ? 0.35 : 1;
                    ctx.fillStyle = c.text;
                    ctx.fillText(label, p.x - 9, p.y);
                    ctx.fillStyle = b.color;
                    ctx.beginPath();
                    ctx.arc(p.x - 3, p.y, 3, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.globalAlpha = 1;
                }
            }
        });
        ctx.restore();

        return this.isPlaying || moving || this.autoRotate !== 0;
    }

    private rank(h: TransitHit): number {
        if (h.id === this.selected) {
            return -2e15;
        }
        if (h.id === this.hovered) {
            return -1e15;
        }

        return Math.abs(h.time - this.time) + (h.time < this.time ? 86400000 * 3 : 0);
    }

    private months(): number[] {
        const out: number[] = [];
        const d = new Date(this.from);
        let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);

        if (t < this.from) {
            t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
        }
        while (t <= this.to && out.length < 240) {
            out.push(t);

            const n = new Date(t);

            t = Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 1);
        }

        return out;
    }

    // ── input ───────────────────────────────────────────────────────────────

    private pick(x: number, y: number): Projected | null {
        let best: Projected | null = null;
        let bd = 12;

        for (const p of this.projected) {
            const d = Math.hypot(p.x - x, p.y - y);

            if (d < bd) {
                bd = d;
                best = p;
            }
        }

        return best;
    }

    private pointerMove(e: PointerEvent): void {
        if (this.controls.dragging) {
            return;
        }

        const l = this.local(e);
        const p = this.pick(l.x, l.y);

        this.setHover(p, l.x, l.y);
    }

    private setHover(p: Projected | null, x: number, y: number): void {
        const id = p?.hit.id ?? null;

        if (id !== this.hovered) {
            this.hovered = id;
            this.canvas.style.cursor = id === null ? 'grab' : 'pointer';
            this.events.emit('hover', p === null ? null : {hit: {...p.hit}, x: x, y: y});
            this.redraw();
        }
    }

    private release(r: {moved: boolean; x: number; y: number}): void {
        if (r.moved) {
            return;
        }

        const p = this.pick(r.x, r.y);

        if (p !== null) {
            this.events.emit('hitClick', {hit: {...p.hit}, x: p.x, y: p.y});
        }
    }

    private static alpha(color: string, a: number): string {
        const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());

        if (m === null) {
            return color;
        }

        let h = m[1] ?? '000';

        if (h.length === 3) {
            h = h.split('').map((ch) => ch + ch).join('');
        }

        const v = parseInt(h, 16);

        return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
    }

}
