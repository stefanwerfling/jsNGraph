import { Camera3D, Camera3DFrame, Camera3DState } from '../view/Camera3D';
import { Camera3DControls } from '../view/Camera3DControls';
import { ChartSurface } from './ChartSurface';
import { ChartThemeTokens } from './ChartTheme';
import { Ephemeris } from './Ephemeris';
import { HouseSystem, NatalAspect, NatalChart, NatalGate, NatalHouses } from './NatalChart';
import { TransitAspect, TransitHit, TransitMath, TransitPoint, TransitSeries } from './TransitMath';

/** Birth moment and place. */
export interface WheelBirth {
    /** UTC ms. */
    time: number;
    lat: number;
    /** East longitude. */
    lon: number;
    label?: string;
}

/** A moving body of the wheel (also its natal point). */
export interface WheelBody {
    id: string;
    label: string;
    glyph: string;
    color: string;
    /** Longitude at ms (default: `NatalChart.longitudeFn(id)`). */
    longitude?: (ms: number) => number;
    /** Sample step in hours (default 24; the Moon 6). */
    step?: number;
    /** Take part in transit hits (default true, the Moon false). */
    hits?: boolean;
    /** Natal point too (default true). */
    natal?: boolean;
}

/** A natal point: a body at birth or an angle (asc, mc). */
export interface WheelNatal extends TransitPoint {
    label: string;
    glyph: string;
    color: string;
    gate: NatalGate;
    house: number;
}

export interface WheelInfo {
    id: string;
    label: string;
    glyph: string;
    color: string;
    longitude: number;
    position: string;
    gate: NatalGate;
    house: number;
    /** Degrees per day (negative = retrograde). */
    motion: number;
    retrograde: boolean;
    next: TransitHit[];
}

export interface TransitWheelColors {
    background: string;
    backgroundGlow: string;
    ink: string;
    muted: string;
    line: string;
    ring: string;
    accent: string;
    /** Sign band tints per element (fire, earth, air, water). */
    elements: [string, string, string, string];
    harmonious: string;
    tense: string;
    pill: string;
    pillText: string;
    glow: boolean;
}

export type TransitWheelView = 'angle' | 'tunnel' | 'side' | 'front';

export interface TransitWheelOptions {
    birth: WheelBirth;
    bodies?: WheelBody[];
    /** Cursor time (default: now). */
    time?: number;
    /** Days per second while playing (default 3). */
    speed?: number;
    playing?: boolean;
    /** Days of future shown along the time axis (default 3650). */
    span?: number;
    /** Aspect ids for transit hits (default all five). */
    aspects?: string[];
    houses?: HouseSystem;
    /** Clamp for the cursor. */
    range?: {from: number; to: number};
    view?: TransitWheelView;
    theme?: 'dark' | 'light' | Partial<ChartThemeTokens>;
    colors?: Partial<TransitWheelColors>;
    /** Date pills for the next n hits ahead of the cursor (default 4). */
    labels?: number;
    /** Room the fit leaves for overlays, px. */
    padding?: {left?: number; right?: number; top?: number; bottom?: number};
    locale?: string;
    /** Hit label (default "Venus opposition Ascendant"). */
    hitFormat?: (hit: TransitHit, body: WheelBody, natal: WheelNatal) => string;
    /** Slow turn while idle, °/s (default 0). */
    autoRotate?: number;
}

export type WheelHoverKind = 'body' | 'natal' | 'hit' | 'gate' | 'sign';

export interface TransitWheelEvents extends Record<string, unknown> {
    hover: {kind: WheelHoverKind; id: string; x: number; y: number} | null;
    /** A transit body was selected (click) or cleared. */
    select: {id: string} | null;
    hitClick: {hit: TransitHit; x: number; y: number};
    natalClick: {id: string; x: number; y: number};
    time: {time: number; passed: TransitHit[]};
    playChange: boolean;
    viewChange: Camera3DState;
}

interface Chunk {
    year: number;
    series: Map<string, TransitSeries>;
    hits: TransitHit[] | null;
    used: number;
}

interface Pick {
    kind: WheelHoverKind;
    id: string;
    x: number;
    y: number;
    r: number;
    depth: number;
}

type V3 = [number, number, number];

/**
 * A birth chart as a glowing wheel in 3D with time as depth (after a
 * "ChartFlow 3D" video, own design): the wheel — sign band, the 64 Human
 * Design gates, houses from the birth place (Placidus by default), degree
 * ticks, natal planets with their aspect lines — stands at the cursor time,
 * and every transit body leaves a path into the future at its own radius
 * (longitude → angle, ASC on the left), so orbits become spirals and
 * retrograde loops fold back. Month / year rings mark the depth, transit hits
 * to natal points sit on the paths with date pills. Play / setTime move the
 * clock (`speed` days per second); drag turns, wheel zooms, double-click goes
 * home; `setView` flies to the angle / tunnel (down the time axis) / side /
 * front views; click a body = `select` (line from the centre, lines to the
 * natal points it aspects), `info(id)` has position, gate.line, house, motion
 * and the next contacts. Longitudes from `Ephemeris` (+ mean node).
 */
export class TransitWheel extends ChartSurface<TransitWheelEvents> {

    public static readonly DEFAULT_BODIES: readonly WheelBody[] = [
        {id: 'moon', label: 'Moon', glyph: '☽', color: '#dfe8ff', step: 6, hits: false},
        {id: 'sun', label: 'Sun', glyph: '☉', color: '#ffd166'},
        {id: 'mercury', label: 'Mercury', glyph: '☿', color: '#7fe3ff'},
        {id: 'venus', label: 'Venus', glyph: '♀', color: '#ff8fd0'},
        {id: 'mars', label: 'Mars', glyph: '♂', color: '#ff5d6c'},
        {id: 'jupiter', label: 'Jupiter', glyph: '♃', color: '#ffb057'},
        {id: 'saturn', label: 'Saturn', glyph: '♄', color: '#c7b6ff'},
        {id: 'uranus', label: 'Uranus', glyph: '♅', color: '#52e3c2'},
        {id: 'neptune', label: 'Neptune', glyph: '♆', color: '#6d8dff'},
        {id: 'pluto', label: 'Pluto', glyph: '♇', color: '#b77bff'},
        {id: 'node', label: 'North Node', glyph: '☊', color: '#9fb2d9', hits: false}
    ];

    public static readonly DARK: TransitWheelColors = {
        background: '#040a2a', backgroundGlow: '#0d2a7a', ink: '#e8f1ff', muted: '#7f95cc', line: 'rgba(120,175,255,0.34)', ring: 'rgba(110,190,255,0.75)',
        accent: '#4fd6ff', elements: ['#ff5e8a', '#3fe0a6', '#7aa8ff', '#39c6ff'], harmonious: '#4aa8ff', tense: '#ff5c7a',
        pill: 'rgba(6,14,46,0.86)', pillText: '#eef4ff', glow: true
    };

    public static readonly LIGHT: TransitWheelColors = {
        background: '#f3f6fc', backgroundGlow: '#dfe8fb', ink: '#18213a', muted: '#6a7899', line: 'rgba(40,70,140,0.28)', ring: 'rgba(40,90,180,0.7)',
        accent: '#1f7fd1', elements: ['#e2456f', '#1fa878', '#4a78d8', '#168fcb'], harmonious: '#2a7fd6', tense: '#d8405f',
        pill: 'rgba(255,255,255,0.94)', pillText: '#18213a', glow: false
    };

    /** World length of the future span along the time axis. */
    private static readonly DEPTH = 760;
    private static readonly DAY = 86400000;
    private static readonly PAST = 0.12;

    private readonly camera: Camera3D;
    private readonly controls: Camera3DControls;
    private birth: WheelBirth;
    private bodies: WheelBody[];
    private fns = new Map<string, (ms: number) => number>();
    private natal: WheelNatal[] = [];
    private natalAspects: NatalAspect[] = [];
    private houses: NatalHouses;
    private houseSystem: HouseSystem;
    private aspects: TransitAspect[];
    private chunks = new Map<number, Chunk>();
    private tick = 0;
    private time: number;
    private speed: number;
    private isPlaying: boolean;
    private span: number;
    private range: {from: number; to: number} | null;
    private view: TransitWheelView;
    private colors: TransitWheelColors;
    private readonly ownColors: Partial<TransitWheelColors>;
    private labels: number;
    private padding: {left: number; right: number; top: number; bottom: number};
    private readonly locale: string;
    private readonly hitFormat: (hit: TransitHit, body: WheelBody, natal: WheelNatal) => string;
    private readonly dateFmt: Intl.DateTimeFormat;
    private readonly monthFmt: Intl.DateTimeFormat;
    private autoRotate: number;
    private hidden = new Set<string>();
    private selected: string | null = null;
    private lit: Set<string> | null = null;
    private hovered: Pick | null = null;
    private picks: Pick[] = [];
    private pointer: {x: number; y: number} | null = null;
    private userMoved = false;
    private lastFrame = 0;
    private readonly onMove = (e: PointerEvent): void => this.pointerMove(e);
    private readonly onLeave = (): void => {
        this.pointer = null;
        this.setHover(null);
    };

    public constructor(container: HTMLElement, options: TransitWheelOptions) {
        super(container, options.theme ?? {background: TransitWheel.DARK.background});
        this.birth = {...options.birth};
        this.bodies = (options.bodies ?? [...TransitWheel.DEFAULT_BODIES]).map((b) => ({...b}));
        this.houseSystem = options.houses ?? 'placidus';
        this.houses = NatalChart.houses(this.birth.time, this.birth.lat, this.birth.lon, this.houseSystem);
        this.aspects = TransitWheel.aspectList(options.aspects);
        this.time = options.time ?? Date.now();
        this.speed = options.speed ?? 3;
        this.isPlaying = options.playing ?? false;
        this.span = Math.max(30, options.span ?? 3650);
        this.range = options.range === undefined ? null : {...options.range};
        this.view = options.view ?? 'angle';
        this.ownColors = {...options.colors};
        this.colors = this.resolveColors();
        this.labels = options.labels ?? 4;
        this.padding = {left: 0, right: 0, top: 0, bottom: 0, ...options.padding};
        this.locale = options.locale ?? 'en';
        this.autoRotate = options.autoRotate ?? 0;
        this.dateFmt = new Intl.DateTimeFormat(this.locale, {month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'});
        this.monthFmt = new Intl.DateTimeFormat(this.locale, {month: 'short', timeZone: 'UTC'});
        this.hitFormat = options.hitFormat ?? ((h, b, n): string => `${b.label} ${h.aspect} ${n.label}`);

        const home = TransitWheel.pose(this.view);

        this.camera = new Camera3D(home, {up: 'z', fov: 36, limits: {pitch: [-80, 80], distance: [60, 2400]}});
        this.controls = new Camera3DControls(this.canvas, this.camera, {wheel: true, pan: 'screen', home: home});
        this.controls.on('change', (s) => {
            this.userMoved = true;
            this.events.emit('viewChange', s);
            this.redraw();
        });
        this.controls.on('release', (r) => {
            if (!r.moved) {
                this.click(r.x, r.y);
            }
        });
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.canvas.style.cursor = 'grab';
        this.rebuild();
    }

    // ── public API ──────────────────────────────────────────────────────────

    public get playing(): boolean {
        return this.isPlaying;
    }

    public setBirth(birth: WheelBirth): this {
        this.birth = {...birth};
        this.rebuild();

        return this;
    }

    public getBirth(): WheelBirth {
        return {...this.birth};
    }

    public setHouseSystem(system: HouseSystem): this {
        this.houseSystem = system;
        this.rebuild();

        return this;
    }

    public getHouses(): NatalHouses {
        return {...this.houses, cusps: [...this.houses.cusps]};
    }

    public getNatal(): WheelNatal[] {
        return this.natal.map((n) => ({...n, gate: {...n.gate}}));
    }

    public getNatalAspects(): NatalAspect[] {
        return this.natalAspects.map((a) => ({...a}));
    }

    public getBodies(): WheelBody[] {
        return this.bodies.map((b) => ({...b}));
    }

    public setBodies(bodies: WheelBody[]): this {
        this.bodies = bodies.map((b) => ({...b}));
        this.rebuild();

        return this;
    }

    public setAspects(ids: string[]): this {
        this.aspects = TransitWheel.aspectList(ids);
        for (const c of this.chunks.values()) {
            c.hits = null;
        }
        this.redraw();

        return this;
    }

    public setBodyVisible(id: string, visible: boolean): this {
        if (visible) {
            this.hidden.delete(id);
        } else {
            this.hidden.add(id);
        }
        this.redraw();

        return this;
    }

    public isBodyVisible(id: string): boolean {
        return !this.hidden.has(id);
    }

    public setTime(ms: number): this {
        this.moveTime(this.clamp(ms));

        return this;
    }

    public getTime(): number {
        return this.time;
    }

    public play(): this {
        if (!this.isPlaying) {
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

    /** Days per second while playing (negative plays backwards). */
    public setSpeed(daysPerSecond: number): this {
        if (Number.isFinite(daysPerSecond) && daysPerSecond !== 0) {
            this.speed = daysPerSecond;
        }

        return this;
    }

    public getSpeed(): number {
        return this.speed;
    }

    /** Advance by `seconds` of play (also while paused). */
    public advance(seconds: number): this {
        this.moveTime(this.clamp(this.time + seconds * this.speed * TransitWheel.DAY));

        return this;
    }

    /** Jump to the next (1) or previous (−1) hit, of one body when given. */
    public step(direction: 1 | -1, body?: string): TransitHit | null {
        const yr = new Date(this.time).getUTCFullYear();
        const list = this.hitsBetween(Date.UTC(yr - (direction < 0 ? 2 : 0), 0, 1), Date.UTC(yr + (direction > 0 ? 3 : 1), 0, 1))
            .filter((h) => body === undefined || h.body === body);
        const hit = direction > 0 ? list.find((h) => h.time > this.time + 60000) : [...list].reverse().find((h) => h.time < this.time - 60000);

        if (hit !== undefined) {
            this.setTime(hit.time);
        }

        return hit === undefined ? null : {...hit};
    }

    /** Days of future along the time axis. */
    public setSpan(days: number): this {
        if (Number.isFinite(days) && days >= 30) {
            this.span = days;
            this.redraw();
        }

        return this;
    }

    public getSpan(): number {
        return this.span;
    }

    public setRange(range: {from: number; to: number} | null): this {
        this.range = range === null ? null : {...range};
        this.time = this.clamp(this.time);
        this.redraw();

        return this;
    }

    /** Hits with an exact time in [from, to], oldest first. */
    public hitsBetween(from: number, to: number): TransitHit[] {
        const out: TransitHit[] = [];
        const y0 = new Date(from).getUTCFullYear(), y1 = new Date(to).getUTCFullYear();

        if (y1 - y0 > 200) {
            return out;
        }
        for (let y = y0; y <= y1; y++) {
            for (const h of this.chunkHits(y)) {
                if (h.time >= from && h.time <= to) {
                    out.push({...h});
                }
            }
        }

        return out;
    }

    /** Next `n` hits after the cursor (of one body when given). */
    public upcoming(n = 3, body?: string, at = this.time): TransitHit[] {
        const out: TransitHit[] = [];
        let y = new Date(at).getUTCFullYear();

        while (out.length < n && y < new Date(at).getUTCFullYear() + 30) {
            for (const h of this.chunkHits(y)) {
                if (h.time > at && (body === undefined || h.body === body) && out.length < n) {
                    out.push({...h});
                }
            }
            y++;
        }

        return out;
    }

    /** Where a body is at `at` (default the cursor): position, gate, house, motion, next contacts. */
    public info(id: string, at = this.time, next = 3): WheelInfo | null {
        const b = this.bodies.find((x) => x.id === id);
        const fn = this.fns.get(id);

        if (b === undefined || fn === undefined) {
            return null;
        }

        const lon = fn(at);
        const motion = NatalChart.motion(fn, at);

        return {
            id: id, label: b.label, glyph: b.glyph, color: b.color, longitude: lon, position: NatalChart.format(lon), gate: NatalChart.gate(lon),
            house: NatalChart.houseOf(lon, this.houses.cusps), motion: motion, retrograde: motion < 0, next: b.hits === false ? [] : this.upcoming(next, id, at)
        };
    }

    /** Label of a hit ("Venus square Jupiter"). */
    public hitLabel(hit: TransitHit): string {
        const b = this.bodies.find((x) => x.id === hit.body);
        const n = this.natal.find((x) => x.id === hit.point);

        return b === undefined || n === undefined ? hit.id : this.hitFormat(hit, b, n);
    }

    public select(id: string | null): this {
        const next = id !== null && this.bodies.some((b) => b.id === id) ? id : null;

        if (next !== this.selected) {
            this.selected = next;
            this.events.emit('select', next === null ? null : {id: next});
            this.redraw();
        }

        return this;
    }

    public getSelection(): string | null {
        return this.selected;
    }

    /** Light these bodies / natal points / hits and dim the rest; null clears. */
    public highlight(ids: Iterable<string> | null): this {
        this.lit = ids === null ? null : new Set(ids);
        this.redraw();

        return this;
    }

    public setView(view: TransitWheelView, ms = 900): this {
        this.view = view;
        this.userMoved = false;
        this.controls.setHome(TransitWheel.pose(view));
        this.camera.flyTo(this.fitted(TransitWheel.pose(view)), ms);
        this.redraw();

        return this;
    }

    public getView(): TransitWheelView {
        return this.view;
    }

    public resetView(ms = 700): this {
        return this.setView(this.view, ms);
    }

    public zoomBy(factor: number): this {
        this.camera.zoomBy(factor, {smooth: true});
        this.userMoved = true;
        this.redraw();

        return this;
    }

    public setPadding(padding: {left?: number; right?: number; top?: number; bottom?: number}): this {
        this.padding = {...this.padding, ...padding};
        this.redraw();

        return this;
    }

    public setLabels(n: number): this {
        this.labels = Math.max(0, n);
        this.redraw();

        return this;
    }

    public setAutoRotate(degPerSecond: number): this {
        this.autoRotate = degPerSecond;
        this.redraw();

        return this;
    }

    public setColors(colors: Partial<TransitWheelColors>): this {
        Object.assign(this.ownColors, colors);
        this.colors = this.resolveColors();
        this.redraw();

        return this;
    }

    /** Screen point of a body's disc on the wheel (null when behind the camera). */
    public bodyPoint(id: string): {x: number; y: number} | null {
        const i = this.bodies.findIndex((b) => b.id === id);
        const fn = this.fns.get(id);

        if (i < 0 || fn === undefined) {
            return null;
        }

        const p = this.wheelPoint(fn(this.time), this.bodyRadius(i), 0);
        const s = this.frameNow().project(p[0], p[1], p[2]);

        return s.depth > 1 ? {x: s.x, y: s.y} : null;
    }

    public override destroy(): void {
        this.controls.destroy();
        this.canvas.removeEventListener('pointermove', this.onMove);
        this.canvas.removeEventListener('pointerleave', this.onLeave);
        super.destroy();
    }

    // ── model ───────────────────────────────────────────────────────────────

    private static aspectList(ids: string[] | undefined): TransitAspect[] {
        return (ids ?? TransitMath.ASPECTS.map((a) => a.id)).map((id) => TransitMath.ASPECTS.find((a) => a.id === id)).filter((a): a is TransitAspect => a !== undefined);
    }

    private rebuild(): void {
        this.fns = new Map();
        for (const b of this.bodies) {
            const fn = b.longitude ?? NatalChart.longitudeFn(b.id);

            if (fn !== null) {
                this.fns.set(b.id, fn);
            }
        }
        this.houses = NatalChart.houses(this.birth.time, this.birth.lat, this.birth.lon, this.houseSystem);

        const cusps = this.houses.cusps;
        const point = (id: string, label: string, glyph: string, color: string, lon: number): WheelNatal => ({
            id: id, label: label, glyph: glyph, color: color, longitude: lon, gate: NatalChart.gate(lon), house: NatalChart.houseOf(lon, cusps)
        });

        this.natal = this.bodies.filter((b) => b.natal !== false && this.fns.has(b.id)).map((b) => point(b.id, b.label, b.glyph, b.color, this.fns.get(b.id)!(this.birth.time)));
        this.natal.push(point('asc', 'Ascendant', 'AC', this.colors.accent, this.houses.asc), point('mc', 'Midheaven', 'MC', this.colors.accent, this.houses.mc));
        this.natalAspects = NatalChart.aspects(this.natal.filter((n) => n.id !== 'node'));
        this.chunks.clear();
        this.time = this.clamp(this.time);
        this.redraw();
    }

    private chunk(year: number): Chunk {
        let c = this.chunks.get(year);

        if (c === undefined) {
            const from = Date.UTC(year, 0, 1), to = Date.UTC(year + 1, 0, 1);
            const series = new Map<string, TransitSeries>();

            for (const b of this.bodies) {
                const fn = this.fns.get(b.id);

                if (fn !== undefined) {
                    series.set(b.id, TransitMath.sample(b.id, fn, from, to, (b.step ?? (b.id === 'moon' ? 6 : 24)) * 3600000));
                }
            }
            c = {year: year, series: series, hits: null, used: 0};
            this.chunks.set(year, c);
            if (this.chunks.size > 48) {
                const oldest = [...this.chunks.values()].sort((a, b) => a.used - b.used)[0];

                if (oldest !== undefined && oldest !== c) {
                    this.chunks.delete(oldest.year);
                }
            }
        }
        c.used = ++this.tick;

        return c;
    }

    private chunkHits(year: number): TransitHit[] {
        const c = this.chunk(year);

        if (c.hits === null) {
            const hits: TransitHit[] = [];
            const points = this.natal.map((n) => ({id: n.id, longitude: n.longitude}));

            for (const b of this.bodies) {
                const s = c.series.get(b.id);
                const fn = this.fns.get(b.id);

                if (s !== undefined && fn !== undefined && b.hits !== false && b.id !== 'moon') {
                    hits.push(...TransitMath.hits(s, points, this.aspects, fn));
                }
            }
            hits.sort((a, b) => a.time - b.time);
            c.hits = hits;
        }

        return c.hits;
    }

    /** Longitude of a body at t from the cached samples (exact function for the current instant). */
    private lonAt(id: string, t: number): number {
        const c = this.chunk(new Date(t).getUTCFullYear());
        const s = c.series.get(id);

        return s === undefined ? 0 : TransitMath.at(s, t);
    }

    private clamp(ms: number): number {
        return this.range === null ? ms : Math.min(this.range.to, Math.max(this.range.from, ms));
    }

    private moveTime(t: number): void {
        const before = this.time;

        this.time = t;

        const lo = Math.min(before, t), hi = Math.max(before, t);
        const passed = hi - lo > 400 * TransitWheel.DAY ? [] : this.hitsBetween(lo, hi).filter((h) => h.time > lo && h.time <= hi);

        this.events.emit('time', {time: t, passed: passed});
        this.redraw();
    }

    private resolveColors(): TransitWheelColors {
        const m = /^#([0-9a-f]{6})$/i.exec(this.theme.background.trim());
        const v = m === null ? 0 : parseInt(m[1] ?? '0', 16);
        const light = m !== null && ((v >> 16) & 255) * 0.3 + ((v >> 8) & 255) * 0.59 + (v & 255) * 0.11 > 150;

        return {...(light ? TransitWheel.LIGHT : TransitWheel.DARK), ...this.ownColors};
    }

    protected override themeChanged(): void {
        this.colors = this.resolveColors();
        for (const n of this.natal) {
            if (n.id === 'asc' || n.id === 'mc') {
                n.color = this.colors.accent;
            }
        }
    }

    // ── geometry ────────────────────────────────────────────────────────────

    private static pose(view: TransitWheelView): Camera3DState {
        switch (view) {
            case 'tunnel':
                return {yaw: 0, pitch: 0, distance: 440, tx: 0, ty: 0, tz: 0};
            case 'side':
                return {yaw: 80, pitch: 6, distance: 900, tx: 0, ty: 300, tz: 0};
            case 'front':
                return {yaw: 0, pitch: 0, distance: 520, tx: 0, ty: 0, tz: 0};
            default:
                return {yaw: -34, pitch: 9, distance: 560, tx: 0, ty: 120, tz: 0};
        }
    }

    /** Pose with the distance fitted to the free area. */
    private fitted(pose: Camera3DState): Camera3DState {
        const w = Math.max(1, this.width - this.padding.left - this.padding.right), h = Math.max(1, this.height - this.padding.top - this.padding.bottom);
        const aspect = w / h;
        const grow = aspect < 1 ? Math.pow(1 / aspect, 0.85) : 1;

        // portrait: look more head-on so the wheel stays in the narrow frame
        const turn = aspect < 1 && this.view === 'angle' ? {yaw: -16, ty: 30} : {};

        return {...pose, ...turn, distance: pose.distance * grow};
    }

    private angle(lon: number): number {
        return (180 + lon - this.houses.asc) * Math.PI / 180;
    }

    /** World point on the wheel plane at time depth y. */
    private wheelPoint(lon: number, r: number, y: number): V3 {
        const a = this.angle(lon);

        return [Math.cos(a) * r, y, Math.sin(a) * r];
    }

    /** Days of future path a body gets: fast bodies about one turn, so orbits do not pile up into a coil. */
    private reach(b: WheelBody): number {
        const turn: Record<string, number> = {moon: 30, sun: 365, mercury: 365, venus: 450, mars: 700};

        return Math.min(this.span, turn[b.id] ?? this.span);
    }

    private bodyRadius(i: number): number {
        return 106 + i * 3.8;
    }

    private yOf(t: number): number {
        return ((t - this.time) / (this.span * TransitWheel.DAY)) * TransitWheel.DEPTH;
    }

    private frameNow(): Camera3DFrame {
        const p = this.padding;

        this.camera.setViewport(Math.max(1, this.width), Math.max(1, this.height), {
            cx: p.left + (this.width - p.left - p.right) / 2, cy: p.top + (this.height - p.top - p.bottom) / 2
        });

        return this.camera.frame();
    }

    private dim(...ids: string[]): boolean {
        return this.lit !== null && !ids.some((id) => this.lit?.has(id));
    }

    /** Alpha along the time axis: full at the wheel, fading into the future and quickly into the past. */
    private fade(y: number): number {
        if (y >= 0) {
            return Math.max(0, Math.pow(1 - y / TransitWheel.DEPTH, 1.4));
        }

        return Math.max(0, 1 + y / (TransitWheel.DEPTH * TransitWheel.PAST));
    }

    // ── input ───────────────────────────────────────────────────────────────

    private pointerMove(e: PointerEvent): void {
        const p = this.local(e);

        this.pointer = p;
        if (this.controls.dragging) {
            return;
        }
        this.setHover(this.pickAt(p.x, p.y));
    }

    private pickAt(x: number, y: number): Pick | null {
        let best: Pick | null = null;
        let bestD = Infinity;

        for (const p of this.picks) {
            const d = Math.hypot(p.x - x, p.y - y);

            if (d <= p.r && (d < bestD - 0.5 || (Math.abs(d - bestD) <= 0.5 && best !== null && p.depth < best.depth))) {
                best = p;
                bestD = d;
            }
        }

        return best;
    }

    private setHover(p: Pick | null): void {
        const same = (this.hovered?.kind ?? null) === (p?.kind ?? null) && (this.hovered?.id ?? null) === (p?.id ?? null);

        this.hovered = p;
        this.canvas.style.cursor = p === null ? 'grab' : 'pointer';
        if (!same) {
            this.events.emit('hover', p === null ? null : {kind: p.kind, id: p.id, x: p.x, y: p.y});
            this.redraw();
        }
    }

    private click(x: number, y: number): void {
        const p = this.pickAt(x, y);

        if (p === null) {
            this.select(null);
        } else if (p.kind === 'body') {
            this.select(this.selected === p.id ? null : p.id);
        } else if (p.kind === 'hit') {
            const hit = this.findHit(p.id);

            if (hit !== null) {
                this.events.emit('hitClick', {hit: hit, x: p.x, y: p.y});
            }
        } else if (p.kind === 'natal') {
            this.events.emit('natalClick', {id: p.id, x: p.x, y: p.y});
        }
    }

    private findHit(id: string): TransitHit | null {
        const minutes = Number(id.split(':').pop());

        if (!Number.isFinite(minutes)) {
            return null;
        }

        const year = new Date(minutes * 60000).getUTCFullYear();
        const h = this.chunkHits(year).find((x) => x.id === id);

        return h === undefined ? null : {...h};
    }

    // ── drawing ─────────────────────────────────────────────────────────────

    protected draw(ctx: CanvasRenderingContext2D, timeMs: number): boolean {
        const dt = this.lastFrame === 0 ? 0 : Math.max(0, Math.min(0.1, (timeMs - this.lastFrame) / 1000));

        this.lastFrame = timeMs;
        if (this.isPlaying && dt > 0) {
            const next = this.clamp(this.time + dt * this.speed * TransitWheel.DAY);

            this.moveTime(next);
            if (this.range !== null && (next === this.range.to || next === this.range.from)) {
                this.pause();
            }
        }
        if (this.autoRotate !== 0 && !this.controls.dragging && dt > 0) {
            this.camera.setState({yaw: this.camera.getState().yaw + this.autoRotate * dt});
        }
        if (!this.userMoved && this.autoRotate === 0) {
            const goal = this.fitted(TransitWheel.pose(this.view));
            const cur = this.camera.getState();

            if (!this.camera.moving && (Math.abs(cur.distance - goal.distance) > 0.5 || Math.abs(cur.yaw - goal.yaw) > 0.01 || Math.abs(cur.ty - goal.ty) > 0.01)) {
                this.camera.setState({distance: goal.distance, yaw: goal.yaw, ty: goal.ty});
            }
        }

        const moving = this.camera.step(timeMs);
        const f = this.frameNow();

        this.picks = [];
        this.drawBackground(ctx);

        const eyeY = f.eyeWorld[1];
        const future = (): void => {
            this.drawTimeRings(ctx, f, true);
            this.drawPaths(ctx, f, true);
            this.drawHits(ctx, f);
        };
        const past = (): void => {
            this.drawTimeRings(ctx, f, false);
            this.drawPaths(ctx, f, false);
        };

        if (eyeY < 0) {
            future();
            this.drawWheel(ctx, f);
            past();
        } else {
            past();
            this.drawWheel(ctx, f);
            future();
        }
        this.drawBodies(ctx, f);
        this.drawHover(ctx);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';

        return moving || this.isPlaying || this.autoRotate !== 0;
    }

    private drawBackground(ctx: CanvasRenderingContext2D): void {
        const c = this.colors;
        const g = ctx.createRadialGradient(this.width * 0.55, this.height * 0.45, 0, this.width * 0.55, this.height * 0.45, Math.max(this.width, this.height) * 0.75);

        g.addColorStop(0, c.backgroundGlow);
        g.addColorStop(1, c.background);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, this.width, this.height);
    }

    private ring(ctx: CanvasRenderingContext2D, f: Camera3DFrame, r: number, y: number, segments = 144): boolean {
        let started = false;
        let any = false;

        ctx.beginPath();
        for (let i = 0; i <= segments; i++) {
            const a = (i / segments) * Math.PI * 2;
            const p = f.project(Math.cos(a) * r, y, Math.sin(a) * r);

            if (p.depth < 2) {
                started = false;
                continue;
            }
            any = true;
            if (started) {
                ctx.lineTo(p.x, p.y);
            } else {
                ctx.moveTo(p.x, p.y);
                started = true;
            }
        }

        return any;
    }

    /** Filled ring sector between radii r0 < r1 and angles a0 → a1 (radians) on the wheel plane. */
    private sector(ctx: CanvasRenderingContext2D, f: Camera3DFrame, r0: number, r1: number, a0: number, a1: number, y = 0): boolean {
        const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / 0.05));
        const pts: Array<[number, number]> = [];

        for (let i = 0; i <= n; i++) {
            const a = a0 + (a1 - a0) * (i / n);
            const p = f.project(Math.cos(a) * r1, y, Math.sin(a) * r1);

            if (p.depth < 2) {
                return false;
            }
            pts.push([p.x, p.y]);
        }
        for (let i = n; i >= 0; i--) {
            const a = a0 + (a1 - a0) * (i / n);
            const p = f.project(Math.cos(a) * r0, y, Math.sin(a) * r0);

            if (p.depth < 2) {
                return false;
            }
            pts.push([p.x, p.y]);
        }
        ctx.beginPath();
        pts.forEach((q, i) => (i === 0 ? ctx.moveTo(q[0], q[1]) : ctx.lineTo(q[0], q[1])));
        ctx.closePath();

        return true;
    }

    private radial(ctx: CanvasRenderingContext2D, f: Camera3DFrame, a: number, r0: number, r1: number, y = 0): void {
        const p = f.project(Math.cos(a) * r0, y, Math.sin(a) * r0), q = f.project(Math.cos(a) * r1, y, Math.sin(a) * r1);

        if (p.depth > 2 && q.depth > 2) {
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(q.x, q.y);
        }
    }

    /** Text lying on the wheel plane, tangent to the circle at angle a (radians), upright for the viewer. */
    private planeText(ctx: CanvasRenderingContext2D, f: Camera3DFrame, text: string, a: number, r: number, size: number, y = 0, radial = false): void {
        const o: V3 = [Math.cos(a) * r, y, Math.sin(a) * r];
        let u: V3 = radial ? [Math.cos(a), 0, Math.sin(a)] : [Math.sin(a), 0, -Math.cos(a)];
        let v: V3 = radial ? [Math.sin(a), 0, -Math.cos(a)] : [-Math.cos(a), 0, -Math.sin(a)];

        if ((!radial && Math.sin(a) < -0.05) || (radial && Math.cos(a) < 0)) {
            u = [-u[0], -u[1], -u[2]];
            v = [-v[0], -v[1], -v[2]];
        }

        const m = f.affine(o, u, v);
        const det = m[0] * m[3] - m[1] * m[2];

        if (f.project(o[0], o[1], o[2]).depth < 2 || Math.abs(det) < 0.02) {
            return;
        }
        // mirrored when seen from behind: flip u
        if (det < 0) {
            m[0] = -m[0];
            m[1] = -m[1];
        }
        ctx.save();
        ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
        // drawn ×10 and scaled down: browsers clamp tiny font sizes
        ctx.scale(0.1, 0.1);
        ctx.font = `600 ${size * 10}px ${ChartSurface.FONT_FAMILY}`;
        ctx.fillText(text, 0, 0);
        ctx.restore();
    }

    private drawWheel(ctx: CanvasRenderingContext2D, f: Camera3DFrame): void {
        const c = this.colors;
        const glow = c.glow;
        const transitGates = new Map<number, string>();
        const natalGates = new Map<number, string>();

        for (const b of this.bodies) {
            const fn = this.fns.get(b.id);

            if (fn !== undefined && !this.hidden.has(b.id)) {
                transitGates.set(NatalChart.gate(fn(this.time)).index, b.color);
            }
        }
        for (const n of this.natal) {
            if (n.id !== 'asc' && n.id !== 'mc') {
                natalGates.set(n.gate.index, n.color);
            }
        }

        // disc
        ctx.globalCompositeOperation = 'source-over';
        if (this.ring(ctx, f, 100, 0)) {
            const centre = f.project(0, 0, 0);
            const g = ctx.createRadialGradient(centre.x, centre.y, 0, centre.x, centre.y, Math.max(1, 100 * centre.k));

            g.addColorStop(0, glow ? 'rgba(40,110,255,0.34)' : 'rgba(255,255,255,0.7)');
            g.addColorStop(0.6, glow ? 'rgba(12,40,130,0.32)' : 'rgba(255,255,255,0.55)');
            g.addColorStop(1, glow ? 'rgba(10,30,110,0.55)' : 'rgba(230,238,252,0.8)');
            ctx.fillStyle = g;
            ctx.fill();
        }

        // sign band 92…100
        for (let s = 0; s < 12; s++) {
            const a0 = this.angle(s * 30), a1 = this.angle(s * 30 + 30);

            if (this.sector(ctx, f, 92, 100, a0, a1)) {
                ctx.globalAlpha = glow ? 0.3 : 0.18;
                ctx.fillStyle = c.elements[s % 4]!;
                ctx.fill();
                ctx.globalAlpha = 1;
            }
        }
        // gate ring 82…92
        for (let i = 0; i < 64; i++) {
            const l0 = NatalChart.gateStart(i);
            const a0 = this.angle(l0) + 0.004, a1 = this.angle(l0 + 5.625) - 0.004;
            const tc = transitGates.get(i), nc = natalGates.get(i);

            if (this.sector(ctx, f, 83, 91.4, a0, a1)) {
                ctx.fillStyle = tc ?? nc ?? c.ring;
                ctx.globalAlpha = tc !== undefined ? (glow ? 0.75 : 0.55) : nc !== undefined ? 0.38 : (glow ? 0.1 : 0.07);
                ctx.fill();
                ctx.globalAlpha = 1;
            }
        }

        // rings
        ctx.strokeStyle = c.ring;
        for (const [r, w, a] of [[100, 1.4, 1], [92, 1, 0.7], [82.6, 0.8, 0.6], [76, 0.7, 0.45], [70, 0.6, 0.35], [46, 0.9, 0.5], [30, 0.6, 0.3]] as const) {
            if (this.ring(ctx, f, r, 0)) {
                ctx.globalAlpha = a;
                ctx.lineWidth = w;
                ctx.stroke();
            }
        }
        ctx.globalAlpha = 1;
        // glow rim
        if (glow && this.ring(ctx, f, 100.5, 0)) {
            ctx.globalCompositeOperation = 'lighter';
            ctx.strokeStyle = c.accent;
            ctx.globalAlpha = 0.18;
            ctx.lineWidth = 6;
            ctx.stroke();
            ctx.globalAlpha = 0.5;
            ctx.lineWidth = 1.6;
            ctx.stroke();
            ctx.globalCompositeOperation = 'source-over';
            ctx.globalAlpha = 1;
        }

        // sign + gate separators, degree ticks
        ctx.beginPath();
        for (let s = 0; s < 12; s++) {
            this.radial(ctx, f, this.angle(s * 30), 82.6, 100);
        }
        ctx.strokeStyle = c.ring;
        ctx.globalAlpha = 0.6;
        ctx.lineWidth = 0.9;
        ctx.stroke();
        ctx.beginPath();
        for (let d = 0; d < 360; d += 1) {
            this.radial(ctx, f, this.angle(d), 70, d % 10 === 0 ? 73.5 : d % 5 === 0 ? 72.4 : 71.2);
        }
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 0.6;
        ctx.stroke();
        ctx.globalAlpha = 1;

        // house cusps + numbers
        const cusps = this.houses.cusps;

        ctx.beginPath();
        cusps.forEach((cl, i) => {
            if (i % 3 !== 0) {
                this.radial(ctx, f, this.angle(cl), 46, 82.6);
            }
        });
        ctx.strokeStyle = c.line;
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.beginPath();
        for (const cl of [cusps[0]!, cusps[3]!, cusps[6]!, cusps[9]!]) {
            this.radial(ctx, f, this.angle(cl), 30, 104);
        }
        ctx.strokeStyle = c.accent;
        ctx.globalAlpha = 0.7;
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.globalAlpha = 1;

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = c.muted;
        cusps.forEach((cl, i) => {
            const next = cusps[(i + 1) % 12]!;
            const mid = cl + Ephemeris.norm(next - cl) / 2;

            this.planeText(ctx, f, String(i + 1), this.angle(mid), 79.1, 3.6);
        });
        ctx.fillStyle = c.accent;
        this.planeText(ctx, f, 'AC', this.angle(this.houses.asc) + 0.05, 108, 4);
        this.planeText(ctx, f, 'MC', this.angle(this.houses.mc) + 0.05, 108, 4);
        this.planeText(ctx, f, 'DC', this.angle(this.houses.asc + 180) - 0.05, 108, 4);
        this.planeText(ctx, f, 'IC', this.angle(this.houses.mc + 180) - 0.05, 108, 4);

        // sign names + gate numbers
        for (let s = 0; s < 12; s++) {
            ctx.fillStyle = c.ink;
            ctx.globalAlpha = 0.85;
            this.planeText(ctx, f, NatalChart.SIGN_NAMES[s]!.toUpperCase(), this.angle(s * 30 + 15), 96, 3.9);
        }
        ctx.globalAlpha = 1;
        for (let i = 0; i < 64; i++) {
            const mid = NatalChart.gateStart(i) + 2.8125;

            ctx.fillStyle = transitGates.has(i) ? '#ffffff' : c.ink;
            ctx.globalAlpha = transitGates.has(i) || natalGates.has(i) ? 1 : 0.6;
            this.planeText(ctx, f, String(NatalChart.GATES[i]), this.angle(mid), 87.2, 3.2, 0, true);
        }
        ctx.globalAlpha = 1;

        // natal aspect lines
        const byId = new Map(this.natal.map((n) => [n.id, n]));

        for (const asp of this.natalAspects) {
            if (asp.aspect === 'conjunction') {
                continue;
            }

            const a = byId.get(asp.a), b = byId.get(asp.b);

            if (a === undefined || b === undefined) {
                continue;
            }

            const p = f.project(...this.wheelPoint(a.longitude, 46, 0)), q = f.project(...this.wheelPoint(b.longitude, 46, 0));

            if (p.depth < 2 || q.depth < 2) {
                continue;
            }
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(q.x, q.y);
            ctx.strokeStyle = asp.aspect === 'trine' || asp.aspect === 'sextile' ? c.harmonious : c.tense;
            ctx.globalAlpha = this.dim(asp.a, asp.b) ? 0.12 : Math.max(0.25, 0.75 - asp.orb / 10);
            ctx.lineWidth = 0.9;
            ctx.setLineDash(asp.aspect === 'sextile' ? [3, 3] : []);
            ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;

        // natal planets at r≈62 (spread when crowded)
        const sorted = this.natal.filter((n) => n.id !== 'asc' && n.id !== 'mc').sort((a, b) => a.longitude - b.longitude);
        let lastLon = -99, lane = 0;

        for (const n of sorted) {
            lane = n.longitude - lastLon < 7 ? lane + 1 : 0;
            lastLon = n.longitude;

            const r = 62 - (lane % 3) * 7.5;
            const tick0 = f.project(...this.wheelPoint(n.longitude, 70, 0)), tick1 = f.project(...this.wheelPoint(n.longitude, r + 3.6, 0));
            const p = f.project(...this.wheelPoint(n.longitude, r, 0));

            if (p.depth < 2) {
                continue;
            }

            const dim = this.dim(n.id);
            const rad = 3.6 * p.k;

            ctx.globalAlpha = dim ? 0.3 : 1;
            ctx.beginPath();
            ctx.moveTo(tick0.x, tick0.y);
            ctx.lineTo(tick1.x, tick1.y);
            ctx.strokeStyle = n.color;
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
            ctx.fillStyle = glow ? 'rgba(5,14,50,0.9)' : '#ffffff';
            ctx.fill();
            ctx.strokeStyle = n.color;
            ctx.lineWidth = Math.max(0.8, 0.5 * p.k);
            ctx.stroke();
            ctx.fillStyle = n.color;
            ctx.font = `${Math.max(7, 4.4 * p.k)}px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillText(n.glyph + '︎', p.x, p.y + 0.3 * p.k);
            ctx.globalAlpha = 1;
            this.picks.push({kind: 'natal', id: n.id, x: p.x, y: p.y, r: Math.max(8, rad + 2), depth: p.depth});
        }
    }

    /** Month / quarter / year rings along the time axis. */
    private drawTimeRings(ctx: CanvasRenderingContext2D, f: Camera3DFrame, future: boolean): void {
        const c = this.colors;
        const spanMs = this.span * TransitWheel.DAY;
        const from = future ? this.time : this.time - spanMs * TransitWheel.PAST;
        const to = future ? this.time + spanMs : this.time;
        const monthStep = this.span <= 500 ? 1 : this.span <= 2200 ? 3 : this.span <= 8000 ? 6 : 12;
        const d = new Date(from);
        let y = d.getUTCFullYear(), m = Math.ceil((d.getUTCMonth() + (d.getUTCDate() > 1 ? 1 : 0)) / monthStep) * monthStep;
        const rings: Array<{t: number; year: boolean; m: number; yr: number}> = [];

        for (let guard = 0; guard < 400; guard++) {
            if (m >= 12) {
                y += Math.floor(m / 12);
                m %= 12;
            }

            const t = Date.UTC(y, m, 1);

            if (t > to) {
                break;
            }
            if (t >= from) {
                rings.push({t: t, year: m === 0, m: m, yr: y});
            }
            m += monthStep;
        }
        // far first
        rings.sort((a, b) => (future ? b.t - a.t : a.t - b.t));
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const r of rings) {
            const yy = this.yOf(r.t);
            const a = this.fade(yy);

            if (a < 0.03) {
                continue;
            }
            if (this.ring(ctx, f, 100, yy, 96)) {
                ctx.strokeStyle = c.ring;
                ctx.globalAlpha = a * (r.year ? 0.5 : 0.2);
                ctx.lineWidth = r.year ? 1.2 : 0.7;
                ctx.stroke();
            }
            ctx.fillStyle = r.year ? c.ink : c.muted;
            ctx.globalAlpha = a * (r.year ? 0.9 : 0.65);
            this.planeText(ctx, f, r.year ? String(r.yr) : this.monthFmt.format(r.t), Math.PI / 2, 110, r.year ? 8 : 5.5, yy);
        }
        ctx.globalAlpha = 1;
    }

    private drawPaths(ctx: CanvasRenderingContext2D, f: Camera3DFrame, future: boolean): void {
        const c = this.colors;
        const spanMs = this.span * TransitWheel.DAY;
        const from = future ? this.time : this.time - spanMs * TransitWheel.PAST;
        const to = future ? this.time + spanMs : this.time;

        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        this.bodies.forEach((b, i) => {
            if (this.hidden.has(b.id) || !this.fns.has(b.id)) {
                return;
            }

            const r = this.bodyRadius(i);
            // the Moon circles ~13 times a year: keep its path short
            const end = future ? Math.min(to, this.time + this.reach(b) * TransitWheel.DAY) : to;
            const start = b.id === 'moon' ? Math.max(from, this.time - 6 * TransitWheel.DAY) : from;

            if (end <= start) {
                return;
            }

            const step = b.id === 'moon' ? 0.25 * TransitWheel.DAY : Math.max(TransitWheel.DAY, (end - start) / 700);
            const n = Math.ceil((end - start) / step);
            const dim = this.dim(b.id) || (this.selected !== null && this.selected !== b.id);
            const buckets = 10;
            const paths: Path2D[] = Array.from({length: buckets}, () => new Path2D());
            let prev: {x: number; y: number; ok: boolean} = {x: 0, y: 0, ok: false};

            for (let k = 0; k <= n; k++) {
                const t = Math.min(end, start + k * step);
                const yy = this.yOf(t);
                const p = f.project(...this.wheelPoint(this.lonAt(b.id, t), r, yy));

                if (p.depth < 3) {
                    prev = {x: 0, y: 0, ok: false};
                    continue;
                }
                if (prev.ok) {
                    const bucket = Math.min(buckets - 1, Math.floor(this.fade(yy) * buckets));

                    paths[bucket]!.moveTo(prev.x, prev.y);
                    paths[bucket]!.lineTo(p.x, p.y);
                }
                prev = {x: p.x, y: p.y, ok: true};
            }
            ctx.strokeStyle = b.color;
            if (c.glow) {
                ctx.globalCompositeOperation = 'lighter';
            }
            paths.forEach((path, k) => {
                const a = ((k + 0.5) / buckets) * (dim ? 0.25 : 1) * (future ? 1 : 0.6);

                if (c.glow) {
                    ctx.globalAlpha = a * 0.16;
                    ctx.lineWidth = this.selected === b.id ? 7 : 4.5;
                    ctx.stroke(path);
                }
                ctx.globalAlpha = a * (c.glow ? 0.85 : 0.7);
                ctx.lineWidth = this.selected === b.id ? 2.2 : 1.2;
                ctx.stroke(path);
            });
            ctx.globalCompositeOperation = 'source-over';
        });
        ctx.globalAlpha = 1;
    }

    private drawHits(ctx: CanvasRenderingContext2D, f: Camera3DFrame): void {
        const c = this.colors;
        const to = this.time + this.span * TransitWheel.DAY;
        const hits = this.hitsBetween(this.time - this.span * TransitWheel.DAY * TransitWheel.PAST, to);
        const index = new Map(this.bodies.map((b, i) => [b.id, i]));
        const ahead = hits.filter((h) => h.time > this.time && !this.hidden.has(h.body) && (this.selected === null || this.selected === h.body));
        const pills = new Set(ahead.slice(0, this.labels).map((h) => h.id));
        const drawn: Array<{x: number; y: number; w: number; h: number}> = [];

        if (this.hovered?.kind === 'hit') {
            pills.add(this.hovered.id);
        }
        ctx.textBaseline = 'middle';
        for (const h of hits) {
            const i = index.get(h.body);
            const b = i === undefined ? undefined : this.bodies[i];

            if (b === undefined || i === undefined || this.hidden.has(h.body) || h.time > this.time + this.reach(b) * TransitWheel.DAY) {
                continue;
            }

            const yy = this.yOf(h.time);
            const a = this.fade(yy);
            const p = f.project(...this.wheelPoint(h.longitude, this.bodyRadius(i), yy));

            if (p.depth < 3 || a < 0.04) {
                continue;
            }

            const dim = this.dim(h.id, h.body, h.point) || (this.selected !== null && this.selected !== h.body);
            const s = Math.max(1.5, Math.min(3.6, 1.1 * p.k));

            ctx.globalAlpha = a * (dim ? 0.25 : 1);
            ctx.beginPath();
            ctx.moveTo(p.x, p.y - s);
            ctx.lineTo(p.x + s, p.y);
            ctx.lineTo(p.x, p.y + s);
            ctx.lineTo(p.x - s, p.y);
            ctx.closePath();
            ctx.fillStyle = h.aspect === 'trine' || h.aspect === 'sextile' ? c.harmonious : h.aspect === 'conjunction' ? b.color : c.tense;
            ctx.fill();
            ctx.strokeStyle = b.color;
            ctx.lineWidth = 1;
            ctx.stroke();
            this.picks.push({kind: 'hit', id: h.id, x: p.x, y: p.y, r: Math.max(6, s + 3), depth: p.depth});
            if (pills.has(h.id) && !dim) {
                const n = this.natal.find((x) => x.id === h.point);
                const asp = TransitMath.ASPECTS.find((x) => x.id === h.aspect);
                const text = `${b.glyph}︎ ${asp?.glyph ?? ''}︎ ${n?.glyph ?? ''}︎  ${this.dateFmt.format(h.time)}`;

                ctx.font = `600 11px ${ChartSurface.FONT_FAMILY}`;

                const w = ctx.measureText(text).width + 14;
                const box = {x: p.x + 8, y: p.y - 10, w: w, h: 20};

                if (drawn.some((d) => box.x < d.x + d.w && box.x + box.w > d.x && box.y < d.y + d.h && box.y + box.h > d.y)) {
                    continue;
                }
                drawn.push(box);
                ctx.globalAlpha = Math.min(1, a * 1.6);
                this.pill(ctx, box.x, box.y, box.w, box.h, b.color);
                ctx.fillStyle = c.pillText;
                ctx.textAlign = 'left';
                ctx.fillText(text, box.x + 7, box.y + 10.5);
            }
        }
        ctx.globalAlpha = 1;
    }

    private pill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, edge: string): void {
        const r = h / 2;

        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
        ctx.fillStyle = this.colors.pill;
        ctx.fill();
        ctx.strokeStyle = edge;
        ctx.lineWidth = 1;
        ctx.stroke();
    }

    /** Transit discs on the wheel plane, the selection line and its live aspects. */
    private drawBodies(ctx: CanvasRenderingContext2D, f: Camera3DFrame): void {
        const c = this.colors;
        const centre = f.project(0, 0, 0);

        this.bodies.forEach((b, i) => {
            const fn = this.fns.get(b.id);

            if (fn === undefined || this.hidden.has(b.id)) {
                return;
            }

            const lon = fn(this.time);
            const r = this.bodyRadius(i);
            const p = f.project(...this.wheelPoint(lon, r, 0));

            if (p.depth < 3) {
                return;
            }

            const sel = this.selected === b.id;
            const hov = this.hovered?.kind === 'body' && this.hovered.id === b.id;
            const dim = this.dim(b.id) || (this.selected !== null && !sel);
            const rad = Math.max(6, Math.min(16, 4.2 * p.k)) * (sel || hov ? 1.15 : 1);

            if (sel && centre.depth > 2) {
                ctx.beginPath();
                ctx.moveTo(centre.x, centre.y);
                ctx.lineTo(p.x, p.y);
                ctx.strokeStyle = '#ffffff';
                ctx.globalAlpha = 0.85;
                ctx.lineWidth = 2;
                ctx.stroke();
                // live aspects (orb ≤ 3°) to natal points
                for (const n of this.natal) {
                    const sep = Math.abs(TransitMath.diff(lon, n.longitude));
                    const asp = TransitMath.ASPECTS.find((a) => Math.abs(sep - a.angle) <= 3);

                    if (asp === undefined) {
                        continue;
                    }

                    const q = f.project(...this.wheelPoint(n.longitude, n.id === 'asc' || n.id === 'mc' ? 82 : 62, 0));

                    ctx.beginPath();
                    ctx.moveTo(p.x, p.y);
                    ctx.lineTo(q.x, q.y);
                    ctx.strokeStyle = asp.id === 'trine' || asp.id === 'sextile' ? c.harmonious : asp.id === 'conjunction' ? b.color : c.tense;
                    ctx.globalAlpha = 0.9;
                    ctx.lineWidth = 1.4;
                    ctx.setLineDash([4, 3]);
                    ctx.stroke();
                    ctx.setLineDash([]);
                }
            }
            ctx.globalAlpha = dim ? 0.35 : 1;
            if (c.glow) {
                const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad * 2.6);

                g.addColorStop(0, b.color);
                g.addColorStop(1, 'rgba(0,0,0,0)');
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = (dim ? 0.15 : sel || hov ? 0.6 : 0.35);
                ctx.fillStyle = g;
                ctx.beginPath();
                ctx.arc(p.x, p.y, rad * 2.6, 0, Math.PI * 2);
                ctx.fill();
                ctx.globalCompositeOperation = 'source-over';
                ctx.globalAlpha = dim ? 0.35 : 1;
            }
            ctx.beginPath();
            ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
            ctx.fillStyle = c.glow ? 'rgba(4,12,44,0.92)' : '#ffffff';
            ctx.fill();
            ctx.strokeStyle = b.color;
            ctx.lineWidth = sel ? 2.4 : 1.5;
            ctx.stroke();
            ctx.fillStyle = b.color;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = `${rad * 1.15}px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillText(b.glyph + '︎', p.x, p.y + rad * 0.06);
            if (NatalChart.motion(fn, this.time) < 0) {
                ctx.font = `700 ${Math.max(8, rad * 0.62)}px ${ChartSurface.FONT_FAMILY}`;
                ctx.fillText('℞', p.x + rad * 1.05, p.y + rad * 0.85);
            }
            ctx.globalAlpha = 1;
            this.picks.push({kind: 'body', id: b.id, x: p.x, y: p.y, r: rad + 3, depth: p.depth - 1});
        });
    }

    private drawHover(ctx: CanvasRenderingContext2D): void {
        const h = this.hovered;

        if (h === null) {
            return;
        }

        let text = '';

        if (h.kind === 'body') {
            const inf = this.info(h.id, this.time, 0);

            text = inf === null ? '' : `${inf.label} · ${inf.position} · gate ${inf.gate.gate}.${inf.gate.line}${inf.retrograde ? ' · ℞' : ''}`;
        } else if (h.kind === 'natal') {
            const n = this.natal.find((x) => x.id === h.id);

            text = n === undefined ? '' : `Natal ${n.label} · ${NatalChart.format(n.longitude)} · house ${n.house} · gate ${n.gate.gate}.${n.gate.line}`;
        } else if (h.kind === 'hit') {
            const hit = this.findHit(h.id);

            text = hit === null ? '' : `${this.hitLabel(hit)} · ${this.dateFmt.format(hit.time)}${hit.passes > 1 ? ` · pass ${hit.pass}/${hit.passes}` : ''}`;
        }
        if (text === '') {
            return;
        }
        ctx.font = `600 12px ${ChartSurface.FONT_FAMILY}`;

        const w = ctx.measureText(text).width + 18;
        const x = Math.min(this.width - w - 8, Math.max(8, h.x - w / 2));
        const y = h.y - 38 < 8 ? h.y + 18 : h.y - 38;

        this.pill(ctx, x, y, w, 24, this.colors.accent);
        ctx.fillStyle = this.colors.pillText;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, x + 9, y + 12.5);
    }

}
