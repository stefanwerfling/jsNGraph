import { ChartSurface } from '../chart/ChartSurface';
import { Color } from '../util/Color';
import { GlobePoint, GlobeProjection, GlobeViewState } from './GlobeProjection';
import { GeoPoint, GeoPosition, SatelliteOrbit, SatOrbit, Vec3 } from './SatelliteOrbit';

export type GlobeSatStatus = 'ok' | 'warn' | 'alert' | 'off';

/** A satellite (or any tracked object) on a circular orbit. */
export interface GlobeSatellite {
    id: string;
    label?: string;
    orbit: SatOrbit;
    /** Dot colour; default by `status`. */
    color?: string;
    status?: GlobeSatStatus;
    /** 'debris' draws a small cross instead of a dot and never links to stations. */
    kind?: 'satellite' | 'debris';
    data?: unknown;
}

/** A ground station: links to satellites it sees above its minimum elevation. */
export interface GlobeStation {
    id: string;
    label?: string;
    lat: number;
    lon: number;
    color?: string;
    /** Degrees; default the globe's `minElevation`. */
    minElevation?: number;
    /** Down stations draw hollow and never link. */
    offline?: boolean;
    data?: unknown;
}

/** A marker at a place, on the ground or (with `alt`) above it. */
export interface GlobeMarker {
    id: string;
    lat: number;
    lon: number;
    /** km above the ground (drawn with the same altitude scale as the satellites). */
    alt?: number;
    label?: string;
    sublabel?: string;
    color?: string;
    /** Rings that keep growing out of the marker. */
    pulse?: boolean;
    data?: unknown;
}

/** A city light on the night side. */
export interface GlobeLight {
    lat: number;
    lon: number;
    /** 0…1, default 0.5. */
    weight?: number;
}

/** Colours (any CSS colour); `background` '' or 'transparent' lets the page show through. */
export interface SatelliteGlobeColors {
    background: string;
    oceanDay: string;
    oceanNight: string;
    landDay: string;
    landNight: string;
    grid: string;
    atmosphere: string;
    lights: string;
    orbit: string;
    satellite: string;
    warn: string;
    alert: string;
    off: string;
    debris: string;
    station: string;
    link: string;
    marker: string;
    text: string;
    pill: string;
    pillBorder: string;
    select: string;
    track: string;
}

export type GlobeShowMode = 'all' | 'selected' | 'none';

export interface SatelliteGlobeOptions {
    satellites?: GlobeSatellite[];
    stations?: GlobeStation[];
    markers?: GlobeMarker[];
    lights?: GlobeLight[];
    /** Simulation time, ms since 1970 (default now). */
    time?: number;
    /** Simulated seconds per real second (default 1). */
    speed?: number;
    paused?: boolean;
    /** Home view (default lat 20, lon 0, zoom 1). */
    view?: Partial<GlobeViewState>;
    /** Degrees per second the globe turns by itself until the user moves it (default 0). */
    autoRotate?: number;
    colors?: 'dark' | 'light' | Partial<SatelliteGlobeColors>;
    /** Which orbits are drawn (default 'selected'; highlighted satellites count as selected). */
    orbits?: GlobeShowMode;
    /** Which satellites link to the stations that see them (default 'all'). */
    links?: GlobeShowMode;
    /** Which satellites carry a name (default 'selected'). */
    labels?: GlobeShowMode;
    /** Ground track (± half an orbit) and coverage footprint of the selected satellite (default true). */
    track?: boolean;
    /** Default minimum elevation of a link, degrees (default 10). */
    minElevation?: number;
    /** Altitudes drawn × this (1 = true scale; LEO then hugs the globe). Default 1. */
    altitudeScale?: number;
    /** Keep the selected satellite under the view centre. */
    follow?: boolean;
    /** Free space around the globe in px (number or per side). */
    padding?: number | {top?: number; right?: number; bottom?: number; left?: number};
    /** Land dot spacing, degrees (default 1.6). */
    dotSpacing?: number;
}

/** Something under the pointer. */
export interface GlobeHit {
    kind: 'satellite' | 'station' | 'marker';
    id: string;
    x: number;
    y: number;
}

/** A live link between a station and a satellite. */
export interface GlobeLink {
    satellite: string;
    station: string;
    elevation: number;
    azimuth: number;
    range: number;
}

export interface SatelliteGlobeEvents extends Record<string, unknown> {
    hover: GlobeHit | null;
    click: GlobeHit;
    select: {id: string | null};
    backgroundClick: GeoPoint | null;
    viewChange: GlobeViewState;
    /** After every drawn frame (cards that follow a satellite move here). */
    frame: {time: number};
}

interface Tween {
    from: GlobeViewState;
    to: GlobeViewState;
    start: number;
    ms: number;
}

interface Projected {
    id: string;
    x: number;
    y: number;
    visible: boolean;
    depth: number;
}

/**
 * A satellite operations globe on canvas: an orthographic Earth with day
 * and night (ocean shaded per pixel from the real sun position, land as an
 * equal-area dot matrix, city lights on the night side), satellites
 * propagated on circular orbits with J2 drift from a simulation clock,
 * their orbits split into front and hidden parts, ground stations linked to
 * every satellite they see, the selected satellite's ground track and
 * footprint, markers with pulse and callout (also above the ground, e.g. a
 * conjunction point). Drag turns, wheel zooms, double-click goes home;
 * hover / click / select, `follow` keeps the selection centred. The maths is
 * in `SatelliteOrbit` and `GlobeProjection` (pure).
 */
export class SatelliteGlobe extends ChartSurface<SatelliteGlobeEvents> {

    public static readonly DARK: Readonly<SatelliteGlobeColors> = Object.freeze({
        background: 'transparent',
        oceanDay: '#1d4f86',
        oceanNight: '#060c1c',
        landDay: '#9fd6ff',
        landNight: '#2a3e63',
        grid: 'rgba(140,180,255,0.10)',
        atmosphere: '#5ab0ff',
        lights: '#ffc46b',
        orbit: '#7cc4ff',
        satellite: '#e8f3ff',
        warn: '#ffb648',
        alert: '#ff4d5e',
        off: '#6b7590',
        debris: '#ff8a5c',
        station: '#4de3b0',
        link: '#4de3b0',
        marker: '#ff4d5e',
        text: '#dfe8f7',
        pill: 'rgba(12,18,34,0.86)',
        pillBorder: 'rgba(140,180,255,0.28)',
        select: '#ffffff',
        track: '#ffd166'
    });

    public static readonly LIGHT: Readonly<SatelliteGlobeColors> = Object.freeze({
        background: 'transparent',
        oceanDay: '#cfe3f6',
        oceanNight: '#7d93b4',
        landDay: '#2e6fb0',
        landNight: '#22344f',
        grid: 'rgba(30,60,110,0.12)',
        atmosphere: '#6fb2ee',
        lights: '#ffcf7a',
        orbit: '#2c7fd0',
        satellite: '#11233f',
        warn: '#d9820b',
        alert: '#d7263d',
        off: '#8a93a6',
        debris: '#d9582b',
        station: '#0f9a72',
        link: '#0f9a72',
        marker: '#d7263d',
        text: '#1d2a40',
        pill: 'rgba(255,255,255,0.92)',
        pillBorder: 'rgba(30,60,110,0.22)',
        select: '#0b1830',
        track: '#c98a00'
    });

    private colors: SatelliteGlobeColors;
    private satellites: GlobeSatellite[] = [];
    private stations: GlobeStation[] = [];
    private markers: GlobeMarker[] = [];
    private lights: GlobeLight[] = [];
    private time: number;
    private speed: number;
    private isPaused: boolean;
    private home: GlobeViewState;
    private view: GlobeViewState;
    private autoRotate: number;
    private orbits: GlobeShowMode;
    private links: GlobeShowMode;
    private labels: GlobeShowMode;
    private track: boolean;
    private minElevation: number;
    private altitudeScale: number;
    private isFollowing: boolean;
    private padding: {top: number; right: number; bottom: number; left: number};
    private readonly dots: Float32Array;

    private selected: string | null = null;
    private highlighted = new Set<string>();
    private hovered: GlobeHit | null = null;
    private userMoved = false;
    private tween: Tween | null = null;
    private last = -1;
    private clock = 0;
    private liveLinks: GlobeLink[] = [];
    private satScreen: Projected[] = [];
    private stationScreen: Projected[] = [];
    private markerScreen: Projected[] = [];
    private drag: {x: number; y: number; lat: number; lon: number; moved: boolean; id: number} | null = null;

    private shade: HTMLCanvasElement | null = null;
    private shadeSize = 0;
    private shadeNormals: Float32Array | null = null;
    private glow: HTMLCanvasElement | null = null;
    private glowColor = '';

    public constructor(container: HTMLElement, options: SatelliteGlobeOptions = {}) {
        const colors = SatelliteGlobe.resolveColors(options.colors);
        super(container, {background: colors.background === '' ? 'transparent' : colors.background});
        this.colors = colors;
        this.time = options.time ?? Date.now();
        this.speed = SatelliteGlobe.finite(options.speed, 1);
        this.isPaused = options.paused ?? false;
        this.home = {lat: 20, lon: 0, zoom: 1, ...SatelliteGlobe.cleanView(options.view ?? {})};
        this.view = {...this.home};
        this.autoRotate = SatelliteGlobe.finite(options.autoRotate, 0);
        this.orbits = options.orbits ?? 'selected';
        this.links = options.links ?? 'all';
        this.labels = options.labels ?? 'selected';
        this.track = options.track ?? true;
        this.minElevation = SatelliteGlobe.finite(options.minElevation, 10);
        this.altitudeScale = Math.max(0, SatelliteGlobe.finite(options.altitudeScale, 1));
        this.isFollowing = options.follow ?? false;
        this.padding = SatelliteGlobe.resolvePadding(options.padding);
        this.dots = GlobeProjection.landDots(options.dotSpacing ?? 1.6);
        this.setSatellites(options.satellites ?? []);
        this.setStations(options.stations ?? []);
        this.setMarkers(options.markers ?? []);
        this.setLights(options.lights ?? []);

        this.canvas.addEventListener('pointerdown', this.onDown);
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerup', this.onUp);
        this.canvas.addEventListener('pointercancel', this.onUp);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.canvas.addEventListener('wheel', this.onWheel, {passive: false});
        this.canvas.addEventListener('dblclick', this.onDblClick);
        this.redraw();
    }

    public get paused(): boolean {
        return this.isPaused;
    }

    public get following(): boolean {
        return this.isFollowing;
    }

    // ---- data -------------------------------------------------------------------------------

    public setSatellites(satellites: GlobeSatellite[]): this {
        this.satellites = satellites.map((s) => ({...s, orbit: {...s.orbit}}));
        if (this.selected !== null && !this.satellites.some((s) => s.id === this.selected)
            && !this.stations.some((s) => s.id === this.selected) && !this.markers.some((m) => m.id === this.selected)) {
            this.selected = null;
        }
        this.redraw();

        return this;
    }

    public getSatellites(): GlobeSatellite[] {
        return this.satellites.map((s) => ({...s, orbit: {...s.orbit}}));
    }

    /** Change one satellite (status, colour, label, orbit …). */
    public updateSatellite(id: string, patch: Partial<Omit<GlobeSatellite, 'id'>>): this {
        this.satellites = this.satellites.map((s) => (s.id === id
            ? {...s, ...patch, orbit: {...(patch.orbit ?? s.orbit)}}
            : s));
        this.redraw();

        return this;
    }

    public setStations(stations: GlobeStation[]): this {
        this.stations = stations.map((s) => ({...s}));
        this.redraw();

        return this;
    }

    public getStations(): GlobeStation[] {
        return this.stations.map((s) => ({...s}));
    }

    public updateStation(id: string, patch: Partial<Omit<GlobeStation, 'id'>>): this {
        this.stations = this.stations.map((s) => (s.id === id ? {...s, ...patch} : s));
        this.redraw();

        return this;
    }

    public setMarkers(markers: GlobeMarker[]): this {
        this.markers = markers.map((m) => ({...m}));
        this.redraw();

        return this;
    }

    public getMarkers(): GlobeMarker[] {
        return this.markers.map((m) => ({...m}));
    }

    public updateMarker(id: string, patch: Partial<Omit<GlobeMarker, 'id'>>): this {
        this.markers = this.markers.map((m) => (m.id === id ? {...m, ...patch} : m));
        this.redraw();

        return this;
    }

    public setLights(lights: GlobeLight[]): this {
        this.lights = lights.map((l) => ({...l}));
        this.redraw();

        return this;
    }

    // ---- clock ------------------------------------------------------------------------------

    public getTime(): number {
        return this.time;
    }

    public setTime(ms: number): this {
        if (Number.isFinite(ms)) {
            this.time = ms;
            this.redraw();
        }

        return this;
    }

    public getSpeed(): number {
        return this.speed;
    }

    /** Simulated seconds per real second. */
    public setSpeed(speed: number): this {
        if (Number.isFinite(speed)) {
            this.speed = speed;
        }

        return this;
    }

    public setPaused(paused: boolean): this {
        this.isPaused = paused;
        this.last = -1;
        this.redraw();

        return this;
    }

    /** Move the simulation clock by `seconds` × speed and the animations by `seconds` (tests, pre-warm). */
    public advance(seconds: number): this {
        const s = Math.max(0, seconds);
        this.clock += s;
        if (!this.isPaused) {
            this.time += s * 1000 * this.speed;
        }
        this.redraw();

        return this;
    }

    // ---- selection --------------------------------------------------------------------------

    /** Select a satellite, station or marker by id (null clears). */
    public select(id: string | null): this {
        const known = id === null || this.satellites.some((s) => s.id === id)
            || this.stations.some((s) => s.id === id) || this.markers.some((m) => m.id === id);

        if (known && id !== this.selected) {
            this.selected = id;
            this.events.emit('select', {id});
            this.redraw();
        }

        return this;
    }

    public getSelection(): string | null {
        return this.selected;
    }

    /** Emphasise these ids (orbits and names like the selection); null or [] clears. */
    public highlight(ids: string[] | null): this {
        this.highlighted = new Set(ids ?? []);
        this.redraw();

        return this;
    }

    // ---- view -------------------------------------------------------------------------------

    public getView(): GlobeViewState {
        return {...this.view};
    }

    /** Jump to a view (stops auto-rotation). */
    public setView(view: Partial<GlobeViewState>): this {
        this.tween = null;
        this.userMoved = true;
        this.view = {...this.view, ...SatelliteGlobe.cleanView(view)};
        this.events.emit('viewChange', {...this.view});
        this.redraw();

        return this;
    }

    /** Fly to a place (eased, the short way round). */
    public focus(target: {lat: number; lon: number; zoom?: number}, ms = 900): this {
        const to = {...this.view, ...SatelliteGlobe.cleanView(target)};

        this.userMoved = true;
        this.tween = {from: {...this.view}, to, start: -1, ms: Math.max(1, ms)};
        this.redraw();

        return this;
    }

    /** Fly to the point under a satellite, station or marker. */
    public focusOn(id: string, zoom?: number, ms = 900): this {
        const p = this.placeOf(id);

        if (p !== null) {
            this.focus({lat: Math.max(-70, Math.min(70, p.lat)), lon: p.lon, zoom}, ms);
        }

        return this;
    }

    /** Back to the home view (auto-rotation resumes). */
    public resetView(ms = 700): this {
        this.isFollowing = false;
        this.tween = {from: {...this.view}, to: {...this.home}, start: -1, ms: Math.max(1, ms)};
        this.userMoved = false;
        this.redraw();

        return this;
    }

    /** Keep the selected satellite under the centre. */
    public setFollow(follow: boolean): this {
        this.isFollowing = follow;
        if (follow) {
            this.userMoved = true;
            this.tween = null;
        }
        this.redraw();

        return this;
    }

    public setAutoRotate(degPerSecond: number): this {
        this.autoRotate = SatelliteGlobe.finite(degPerSecond, 0);
        this.redraw();

        return this;
    }

    public setOrbits(mode: GlobeShowMode): this {
        this.orbits = mode;
        this.redraw();

        return this;
    }

    public setLinks(mode: GlobeShowMode): this {
        this.links = mode;
        this.redraw();

        return this;
    }

    public setLabels(mode: GlobeShowMode): this {
        this.labels = mode;
        this.redraw();

        return this;
    }

    public setTrack(on: boolean): this {
        this.track = on;
        this.redraw();

        return this;
    }

    public setAltitudeScale(scale: number): this {
        if (Number.isFinite(scale) && scale >= 0) {
            this.altitudeScale = scale;
            this.redraw();
        }

        return this;
    }

    public setPadding(padding: SatelliteGlobeOptions['padding']): this {
        this.padding = SatelliteGlobe.resolvePadding(padding);
        this.redraw();

        return this;
    }

    public setColors(colors: 'dark' | 'light' | Partial<SatelliteGlobeColors>): this {
        this.colors = SatelliteGlobe.resolveColors(colors);
        this.glow = null;
        this.setTheme({background: this.colors.background === '' ? 'transparent' : this.colors.background});

        return this;
    }

    // ---- queries ----------------------------------------------------------------------------

    /** Where a satellite is over the ground now. */
    public subpoint(id: string): GeoPosition | null {
        const s = this.satellites.find((x) => x.id === id);

        return s === undefined ? null : SatelliteOrbit.subpoint(s.orbit, this.time);
    }

    /** Screen position (px) of a satellite, station or marker now; `visible` = not behind the Earth. */
    public pointOf(id: string): {x: number; y: number; visible: boolean} | null {
        const s = this.satellites.find((x) => x.id === id);

        if (s !== undefined) {
            const p = this.toScreen(this.satVector(s));

            return {x: p.x, y: p.y, visible: p.visible};
        }

        const place = this.placeOf(id);

        if (place === null) {
            return null;
        }

        const p = this.toScreen(this.geoVector(place.lat, place.lon, place.alt));

        return {x: p.x, y: p.y, visible: p.visible};
    }

    /** Screen position of any place (+ km altitude). */
    public project(lat: number, lon: number, alt = 0): {x: number; y: number; visible: boolean} {
        const p = this.toScreen(this.geoVector(lat, lon, alt));

        return {x: p.x, y: p.y, visible: p.visible};
    }

    /** The place under a screen point, null off the disc. */
    public placeAt(x: number, y: number): GeoPoint | null {
        const {cx, cy, r} = this.disc();

        return GlobeProjection.invert((x - cx) / r, (cy - y) / r, this.view);
    }

    /** Station ↔ satellite links as of the last frame. */
    public getLinks(): GlobeLink[] {
        return this.computeLinks().map((l) => ({...l}));
    }

    public destroy(): void {
        this.canvas.removeEventListener('pointerdown', this.onDown);
        this.canvas.removeEventListener('pointermove', this.onMove);
        this.canvas.removeEventListener('pointerup', this.onUp);
        this.canvas.removeEventListener('pointercancel', this.onUp);
        this.canvas.removeEventListener('pointerleave', this.onLeave);
        this.canvas.removeEventListener('wheel', this.onWheel);
        this.canvas.removeEventListener('dblclick', this.onDblClick);
        super.destroy();
    }

    // ---- frame ------------------------------------------------------------------------------

    protected draw(ctx: CanvasRenderingContext2D, timeMs: number): boolean {
        const dt = this.last < 0 ? 0 : Math.max(0, Math.min(0.25, (timeMs - this.last) / 1000));
        this.last = timeMs;
        this.clock += dt;

        if (!this.isPaused) {
            this.time += dt * 1000 * this.speed;
        }

        const moving = this.stepView(timeMs, dt);

        this.paint(ctx);
        this.events.emit('frame', {time: this.time});

        const animated = this.markers.some((m) => m.pulse === true) || this.liveLinks.length > 0;

        return !this.isPaused || moving || animated;
    }

    private stepView(timeMs: number, dt: number): boolean {
        if (this.tween !== null) {
            const tw = this.tween;
            if (tw.start < 0) {
                tw.start = timeMs;
            }
            const k = Math.min(1, (timeMs - tw.start) / tw.ms);
            const e = k < 0.5 ? 4 * k * k * k : 1 - (((-2 * k) + 2) ** 3) / 2;
            this.view = GlobeProjection.lerp(tw.from, tw.to, e);
            this.events.emit('viewChange', {...this.view});
            if (k >= 1) {
                this.tween = null;
            }

            return true;
        }

        if (this.isFollowing && this.drag === null && this.selected !== null) {
            const s = this.satellites.find((x) => x.id === this.selected);
            if (s !== undefined) {
                const g = SatelliteOrbit.subpoint(s.orbit, this.time);
                const target = {lat: Math.max(-60, Math.min(60, g.lat)), lon: g.lon, zoom: this.view.zoom};
                const k = 1 - Math.exp(-dt * 4);
                this.view = GlobeProjection.lerp(this.view, target, k);
                this.events.emit('viewChange', {...this.view});

                return true;
            }
        }

        if (this.autoRotate !== 0 && !this.userMoved && this.drag === null) {
            this.view = {...this.view, lon: GlobeProjection.wrap(this.view.lon + (this.autoRotate * dt))};

            return true;
        }

        return false;
    }

    private paint(ctx: CanvasRenderingContext2D): void {
        const {cx, cy, r} = this.disc();
        const sun = SatelliteOrbit.sun(this.time);

        this.paintHalo(ctx, cx, cy, r);
        this.paintOcean(ctx, cx, cy, r, sun);
        this.paintGrid(ctx);
        this.paintLand(ctx, cx, cy, r, sun);
        this.paintLights(ctx, cx, cy, r, sun);

        const emphasised = (id: string): boolean => id === this.selected || this.highlighted.has(id);
        const orbitIds = this.satellites.filter((s) => this.orbits === 'all' || (this.orbits === 'selected' && emphasised(s.id)));

        for (const s of orbitIds) {
            this.paintOrbit(ctx, s, false, emphasised(s.id));
        }

        const sel = this.satellites.find((s) => s.id === this.selected);

        if (sel !== undefined && this.track) {
            this.paintTrack(ctx, sel);
        }

        this.liveLinks = this.computeLinks();
        this.paintStations(ctx);
        this.paintLinks(ctx);

        for (const s of orbitIds) {
            this.paintOrbit(ctx, s, true, emphasised(s.id));
        }

        this.paintSatellites(ctx);
        this.paintMarkers(ctx);
        this.paintRim(ctx, cx, cy, r);
    }

    // ---- painters ---------------------------------------------------------------------------

    private paintHalo(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
        const g = ctx.createRadialGradient(cx, cy, r * 0.96, cx, cy, r * 1.22);

        g.addColorStop(0, Color.withAlpha(this.colors.atmosphere, 0.34));
        g.addColorStop(0.35, Color.withAlpha(this.colors.atmosphere, 0.1));
        g.addColorStop(1, Color.withAlpha(this.colors.atmosphere, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 1.22, 0, Math.PI * 2);
        ctx.fill();
    }

    /** Ocean shaded per pixel on a small offscreen image (day, night, haze at the limb, glint). */
    private paintOcean(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, sun: Vec3): void {
        const size = Math.max(48, Math.min(240, Math.round(r * 0.7)));

        if (this.shade === null || this.shadeSize !== size) {
            this.shade = document.createElement('canvas');
            this.shade.width = size;
            this.shade.height = size;
            this.shadeSize = size;
            this.shadeNormals = SatelliteGlobe.normals(size);
        }

        const sctx = this.shade.getContext('2d');
        const normals = this.shadeNormals;

        if (sctx === null || normals === null) {
            ctx.fillStyle = this.colors.oceanNight;
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.fill();

            return;
        }

        const s = GlobeProjection.project(sun, this.view);
        const day = Color.parse(this.colors.oceanDay) ?? {r: 29, g: 79, b: 134, a: 1};
        const night = Color.parse(this.colors.oceanNight) ?? {r: 6, g: 12, b: 28, a: 1};
        const air = Color.parse(this.colors.atmosphere) ?? {r: 90, g: 176, b: 255, a: 1};
        const img = sctx.createImageData(size, size);
        const data = img.data;

        for (let i = 0, p = 0; i < size * size; i++, p += 4) {
            const nz = normals[(i * 3) + 2]!;

            if (nz < 0) {
                data[p + 3] = 0;
                continue;
            }

            const nx = normals[i * 3]!;
            const ny = normals[(i * 3) + 1]!;
            const l = (nx * s.x) + (ny * s.y) + (nz * s.depth);
            const t = SatelliteGlobe.smooth(-0.18, 0.35, l);
            const limb = (1 - nz) ** 3;
            const haze = limb * (0.15 + (0.85 * t)) * 0.9;
            const glint = Math.max(0, l) ** 24 * 0.35;
            const shadeDepth = 0.72 + (0.28 * nz);

            data[p] = Math.min(255, ((night.r + ((day.r - night.r) * t)) * shadeDepth) + (air.r * haze) + (255 * glint));
            data[p + 1] = Math.min(255, ((night.g + ((day.g - night.g) * t)) * shadeDepth) + (air.g * haze) + (255 * glint));
            data[p + 2] = Math.min(255, ((night.b + ((day.b - night.b) * t)) * shadeDepth) + (air.b * haze) + (255 * glint));
            data[p + 3] = 255;
        }

        sctx.putImageData(img, 0, 0);
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.clip();
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(this.shade, cx - r, cy - r, r * 2, r * 2);
        ctx.restore();
    }

    private paintGrid(ctx: CanvasRenderingContext2D): void {
        ctx.save();
        ctx.strokeStyle = this.colors.grid;
        ctx.lineWidth = 0.8;
        ctx.beginPath();

        for (let lat = -60; lat <= 60; lat += 30) {
            const pts: Vec3[] = [];
            for (let lon = -180; lon <= 180; lon += 5) {
                pts.push(GlobeProjection.unit(lat, lon));
            }
            this.tracePath(ctx, pts, true);
        }

        for (let lon = -180; lon < 180; lon += 30) {
            const pts: Vec3[] = [];
            for (let lat = -85; lat <= 85; lat += 5) {
                pts.push(GlobeProjection.unit(lat, lon));
            }
            this.tracePath(ctx, pts, true);
        }

        ctx.stroke();
        ctx.restore();
    }

    private paintLand(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, sun: Vec3): void {
        const lo = this.view.lon * (Math.PI / 180);
        const la = this.view.lat * (Math.PI / 180);
        const cl = Math.cos(lo);
        const sl = Math.sin(lo);
        const cp = Math.cos(la);
        const sp = Math.sin(la);
        const spacing = Math.max(0.6, r * 0.0105);
        const paths = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
        const d = this.dots;

        for (let i = 0; i < d.length; i += 3) {
            const x = d[i]!;
            const y = d[i + 1]!;
            const z = d[i + 2]!;
            const forward = (x * cl) + (y * sl);
            const depth = (forward * cp) + (z * sp);

            if (depth < 0.02) {
                continue;
            }

            const east = (-x * sl) + (y * cl);
            const north = (-forward * sp) + (z * cp);
            const light = (x * sun[0]) + (y * sun[1]) + (z * sun[2]);
            const size = spacing * (0.45 + (0.55 * depth));
            const bucket = light > 0.12 ? 0 : light > -0.05 ? 1 : 2;
            const path = depth < 0.25 ? paths[3]! : paths[bucket]!;

            path.rect(cx + (east * r) - (size / 2), cy - (north * r) - (size / 2), size, size);
        }

        ctx.save();
        ctx.fillStyle = this.colors.landDay;
        ctx.fill(paths[0]!);
        ctx.fillStyle = Color.lerp(this.colors.landDay, this.colors.landNight, 0.55);
        ctx.fill(paths[1]!);
        ctx.fillStyle = this.colors.landNight;
        ctx.fill(paths[2]!);
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = Color.lerp(this.colors.landDay, this.colors.landNight, 0.5);
        ctx.fill(paths[3]!);
        ctx.restore();
    }

    private paintLights(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, sun: Vec3): void {
        if (this.lights.length === 0) {
            return;
        }

        const sprite = this.glowSprite();

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';

        for (const l of this.lights) {
            const u = GlobeProjection.unit(l.lat, l.lon);
            const light = (u[0] * sun[0]) + (u[1] * sun[1]) + (u[2] * sun[2]);

            if (light > 0.02) {
                continue;
            }

            const p = GlobeProjection.project(u, this.view);

            if (p.depth < 0.05) {
                continue;
            }

            const w = Math.max(0.1, Math.min(1, l.weight ?? 0.5));
            const size = r * (0.025 + (0.05 * w)) * (0.5 + (0.5 * p.depth));

            ctx.globalAlpha = Math.min(1, (0.02 - light) * 6) * Math.min(1, p.depth * 3) * (0.55 + (0.45 * w));
            ctx.drawImage(sprite, cx + (p.x * r) - size, cy - (p.y * r) - size, size * 2, size * 2);
        }

        ctx.restore();
    }

    private paintOrbit(ctx: CanvasRenderingContext2D, s: GlobeSatellite, front: boolean, strong: boolean): void {
        const ring = SatelliteOrbit.ring(s.orbit, this.time, 160).map((v) => this.scaleVector(v));
        const pts = ring.map((v) => GlobeProjection.project(v, this.view));
        const color = s.color ?? (s.kind === 'debris' ? this.colors.debris : this.colors.orbit);

        ctx.save();
        ctx.lineWidth = strong ? 1.4 : 0.9;

        for (const run of GlobeProjection.runs(pts)) {
            if (run.visible !== front) {
                continue;
            }
            ctx.strokeStyle = Color.withAlpha(color, front ? (strong ? 0.85 : 0.35) : (strong ? 0.16 : 0.07));
            ctx.setLineDash(front ? [] : [3, 4]);
            ctx.beginPath();
            this.traceRun(ctx, run.points);
            ctx.stroke();
        }

        ctx.restore();
    }

    private paintTrack(ctx: CanvasRenderingContext2D, s: GlobeSatellite): void {
        const half = (SatelliteOrbit.period(s.orbit) * 1000) / 2;
        const past = SatelliteOrbit.groundTrack(s.orbit, this.time - half, this.time, 60).map((g) => GlobeProjection.unit(g.lat, g.lon));
        const ahead = SatelliteOrbit.groundTrack(s.orbit, this.time, this.time + half, 60).map((g) => GlobeProjection.unit(g.lat, g.lon));
        const g = SatelliteOrbit.subpoint(s.orbit, this.time);
        const foot = GlobeProjection.circle(g, SatelliteOrbit.footprint(g.alt, this.minElevation), 90);

        ctx.save();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = Color.withAlpha(this.colors.track, 0.35);
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        this.tracePath(ctx, past, true);
        ctx.stroke();
        ctx.strokeStyle = Color.withAlpha(this.colors.track, 0.8);
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        this.tracePath(ctx, ahead, true);
        ctx.stroke();

        const fp = foot.map((v) => GlobeProjection.project(v, this.view));
        ctx.setLineDash([]);
        ctx.strokeStyle = Color.withAlpha(this.colors.track, 0.55);
        ctx.fillStyle = Color.withAlpha(this.colors.track, 0.07);
        ctx.beginPath();
        this.tracePath(ctx, foot, true);
        ctx.stroke();

        if (fp.every((p) => p.depth >= 0)) {
            ctx.beginPath();
            this.traceRun(ctx, fp);
            ctx.closePath();
            ctx.fill();
        }

        // Drop line from the satellite to its subpoint.
        const sp = this.toScreen(this.geoVector(g.lat, g.lon, 0));
        const sv = this.toScreen(this.satVector(s));

        if (sp.visible && sv.visible) {
            ctx.strokeStyle = Color.withAlpha(this.colors.track, 0.5);
            ctx.setLineDash([2, 3]);
            ctx.beginPath();
            ctx.moveTo(sp.x, sp.y);
            ctx.lineTo(sv.x, sv.y);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = this.colors.track;
            ctx.beginPath();
            ctx.arc(sp.x, sp.y, 2.2, 0, Math.PI * 2);
            ctx.fill();
        }

        ctx.restore();
    }

    private paintStations(ctx: CanvasRenderingContext2D): void {
        const linked = new Set(this.liveLinks.map((l) => l.station));

        this.stationScreen = [];
        const boxes: Array<[number, number, number, number]> = [];
        ctx.save();
        ctx.font = `10.5px ${ChartSurface.FONT_FAMILY}`;
        ctx.textBaseline = 'middle';

        for (const st of this.stations) {
            const p = this.toScreen(this.geoVector(st.lat, st.lon, 0));
            this.stationScreen.push({id: st.id, ...p});

            if (!p.visible) {
                continue;
            }

            const color = st.offline === true ? this.colors.off : (st.color ?? this.colors.station);
            const on = linked.has(st.id);
            const strong = st.id === this.selected || this.highlighted.has(st.id) || this.hovered?.id === st.id;
            const a = Math.min(1, 0.35 + (p.depth * 1.2));

            ctx.globalAlpha = a;

            if (on) {
                const k = (this.clock % 1.4) / 1.4;
                ctx.strokeStyle = Color.withAlpha(color, 0.6 * (1 - k));
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.arc(p.x, p.y, 4 + (k * 10), 0, Math.PI * 2);
                ctx.stroke();
            }

            ctx.beginPath();
            ctx.moveTo(p.x, p.y - 5);
            ctx.lineTo(p.x + 4.5, p.y + 3);
            ctx.lineTo(p.x - 4.5, p.y + 3);
            ctx.closePath();

            if (st.offline === true) {
                ctx.strokeStyle = color;
                ctx.lineWidth = 1.3;
                ctx.stroke();
            } else {
                ctx.fillStyle = color;
                ctx.fill();
            }

            if (strong) {
                ctx.strokeStyle = this.colors.select;
                ctx.lineWidth = 1.2;
                ctx.beginPath();
                ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
                ctx.stroke();
            }

            if (st.label !== undefined && this.labels !== 'none' && p.depth > 0.2) {
                // Greedy declutter: a name that would overlap an earlier one is left out (unless emphasised).
                const box: [number, number, number, number] = [p.x + 7, p.y - 7, p.x + 10 + ctx.measureText(st.label).width, p.y + 7];
                const clash = boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]);

                if (!clash || strong) {
                    boxes.push(box);
                    ctx.fillStyle = Color.withAlpha(this.colors.text, strong ? 1 : 0.75);
                    ctx.fillText(st.label, p.x + 8, p.y);
                }
            }
        }

        ctx.restore();
    }

    private paintLinks(ctx: CanvasRenderingContext2D): void {
        ctx.save();
        ctx.lineWidth = 1;

        for (const l of this.liveLinks) {
            const st = this.stationScreen.find((s) => s.id === l.station);
            const sat = this.satellites.find((s) => s.id === l.satellite);

            if (st === undefined || sat === undefined || !st.visible) {
                continue;
            }

            const p = this.toScreen(this.satVector(sat));

            if (!p.visible) {
                continue;
            }

            const strong = l.satellite === this.selected || l.station === this.selected;
            const color = this.colors.link;
            const g = ctx.createLinearGradient(st.x, st.y, p.x, p.y);

            g.addColorStop(0, Color.withAlpha(color, strong ? 0.9 : 0.45));
            g.addColorStop(1, Color.withAlpha(color, strong ? 0.5 : 0.12));
            ctx.strokeStyle = g;
            ctx.setLineDash([3, 3]);
            ctx.lineDashOffset = -this.clock * 14;
            ctx.beginPath();
            ctx.moveTo(st.x, st.y);
            ctx.lineTo(p.x, p.y);
            ctx.stroke();

            const k = ((this.clock * 0.7) + (SatelliteGlobe.hash(l.satellite + l.station) % 100) / 100) % 1;
            ctx.setLineDash([]);
            ctx.fillStyle = Color.withAlpha(color, strong ? 1 : 0.7);
            ctx.beginPath();
            ctx.arc(p.x + ((st.x - p.x) * k), p.y + ((st.y - p.y) * k), strong ? 2 : 1.5, 0, Math.PI * 2);
            ctx.fill();
        }

        ctx.restore();
    }

    private paintSatellites(ctx: CanvasRenderingContext2D): void {
        this.satScreen = [];

        const order: Array<{s: GlobeSatellite; p: Projected & {vx: number; vy: number}}> = [];

        for (const s of this.satellites) {
            const p = this.toScreen(this.satVector(s));
            const ahead = this.toScreen(this.scaleVector(SatelliteOrbit.ecef(s.orbit, this.time + 20000)));
            this.satScreen.push({id: s.id, ...p});
            order.push({s, p: {id: s.id, ...p, vx: ahead.x - p.x, vy: ahead.y - p.y}});
        }

        order.sort((a, b) => a.p.depth - b.p.depth);

        ctx.save();
        ctx.font = `600 11px ${ChartSurface.FONT_FAMILY}`;
        ctx.textBaseline = 'middle';

        for (const {s, p} of order) {
            if (!p.visible) {
                continue;
            }

            const color = this.satColor(s);
            const sel = s.id === this.selected;
            const strong = sel || this.highlighted.has(s.id) || this.hovered?.id === s.id;
            const a = p.depth < 0 ? 0.55 : 1;

            ctx.globalAlpha = a;

            if (s.kind === 'debris') {
                ctx.strokeStyle = color;
                ctx.lineWidth = 1.4;
                ctx.beginPath();
                ctx.moveTo(p.x - 3, p.y - 3);
                ctx.lineTo(p.x + 3, p.y + 3);
                ctx.moveTo(p.x + 3, p.y - 3);
                ctx.lineTo(p.x - 3, p.y + 3);
                ctx.stroke();
            } else if (sel) {
                this.paintCraft(ctx, p.x, p.y, Math.atan2(p.vy, p.vx), color);
            } else {
                const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 7);
                g.addColorStop(0, Color.withAlpha(color, 0.55));
                g.addColorStop(1, Color.withAlpha(color, 0));
                ctx.fillStyle = g;
                ctx.beginPath();
                ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.arc(p.x, p.y, s.status === 'off' ? 1.6 : 2.2, 0, Math.PI * 2);
                ctx.fill();
            }

            if (strong) {
                ctx.strokeStyle = sel ? this.colors.select : Color.withAlpha(this.colors.select, 0.7);
                ctx.lineWidth = 1.2;
                ctx.beginPath();
                ctx.arc(p.x, p.y, sel ? 13 : 8, 0, Math.PI * 2);
                ctx.stroke();

                if (sel) {
                    const k = (this.clock % 2) / 2;
                    ctx.strokeStyle = Color.withAlpha(color, 0.5 * (1 - k));
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, 13 + (k * 14), 0, Math.PI * 2);
                    ctx.stroke();
                }
            }

            const named = this.labels === 'all' || (this.labels === 'selected' && strong);

            if (named && s.label !== undefined) {
                const gap = sel ? 18 : 11;
                const w = ctx.measureText(s.label).width + 14;
                const x = p.x + gap + w > this.width - 4 ? p.x - gap - w : p.x + gap;
                this.pill(ctx, s.label, x, p.y, color);
            }
        }

        ctx.restore();
    }

    /** The selected satellite as a small craft: body + two panels across its direction of flight. */
    private paintCraft(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, color: string): void {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(angle);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 16);
        g.addColorStop(0, Color.withAlpha(color, 0.5));
        g.addColorStop(1, Color.withAlpha(color, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, 16, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = Color.withAlpha(this.colors.orbit, 0.9);
        ctx.strokeStyle = Color.withAlpha(this.colors.select, 0.8);
        ctx.lineWidth = 0.8;

        for (const side of [-1, 1]) {
            ctx.beginPath();
            ctx.rect(-3, side < 0 ? -11 : 4, 6, 7);
            ctx.fill();
            ctx.stroke();
        }

        ctx.beginPath();
        ctx.moveTo(0, -4);
        ctx.lineTo(0, 4);
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.rect(-3.5, -2.5, 7, 5);
        ctx.fill();
        ctx.restore();
    }

    private paintMarkers(ctx: CanvasRenderingContext2D): void {
        this.markerScreen = [];
        ctx.save();

        for (const m of this.markers) {
            const p = this.toScreen(this.geoVector(m.lat, m.lon, m.alt ?? 0));
            this.markerScreen.push({id: m.id, ...p});

            if (!p.visible) {
                continue;
            }

            const color = m.color ?? this.colors.marker;
            const strong = m.id === this.selected || this.highlighted.has(m.id) || this.hovered?.id === m.id;

            if (m.pulse === true) {
                for (let i = 0; i < 2; i++) {
                    const k = ((this.clock / 1.6) + (i / 2)) % 1;
                    ctx.strokeStyle = Color.withAlpha(color, 0.75 * (1 - k));
                    ctx.lineWidth = 1.2;
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, 5 + (k * 20), 0, Math.PI * 2);
                    ctx.stroke();
                }
            }

            ctx.fillStyle = Color.withAlpha(color, 0.25);
            ctx.beginPath();
            ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = color;
            ctx.strokeStyle = this.colors.select;
            ctx.lineWidth = strong ? 1.6 : 1;
            ctx.beginPath();
            ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            if (m.label !== undefined) {
                const w = this.calloutWidth(ctx, m.label, m.sublabel);
                // Right of the marker, or left when it would leave the canvas.
                const left = p.x + 26 + w > this.width - 4 && p.x - 26 - w >= 4;
                const lx = left ? p.x - 26 : p.x + 26;
                const ly = Math.max(m.sublabel === undefined ? 24 : 38, p.y - 24);
                ctx.strokeStyle = Color.withAlpha(color, 0.7);
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(p.x + (left ? -4 : 4), p.y - 4);
                ctx.lineTo(lx, ly);
                ctx.stroke();
                this.callout(ctx, m.label, m.sublabel, left ? lx - w : lx, ly, color);
            }
        }

        ctx.restore();
    }

    private paintRim(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
        ctx.save();
        ctx.strokeStyle = Color.withAlpha(this.colors.atmosphere, 0.45);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
    }

    private pill(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, accent: string): void {
        const w = ctx.measureText(text).width + 14;
        const h = 19;

        ctx.fillStyle = this.colors.pill;
        ctx.strokeStyle = Color.withAlpha(accent, 0.6);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(x, y - (h / 2), w, h, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = this.colors.text;
        ctx.fillText(text, x + 7, y + 0.5);
    }

    private calloutWidth(ctx: CanvasRenderingContext2D, label: string, sub: string | undefined): number {
        ctx.font = `600 11px ${ChartSurface.FONT_FAMILY}`;
        const w1 = ctx.measureText(label).width;
        ctx.font = `10px ${ChartSurface.FONT_FAMILY}`;
        const w2 = sub === undefined ? 0 : ctx.measureText(sub).width;

        return Math.max(w1, w2) + 16;
    }

    private callout(ctx: CanvasRenderingContext2D, label: string, sub: string | undefined, x: number, y: number, accent: string): void {
        const w = this.calloutWidth(ctx, label, sub);
        const h = sub === undefined ? 20 : 34;
        const top = y - h;

        ctx.fillStyle = this.colors.pill;
        ctx.strokeStyle = Color.withAlpha(accent, 0.75);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(x, top, w, h, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = accent;
        ctx.fillRect(x, top + 5, 2, h - 10);
        ctx.textBaseline = 'middle';
        ctx.font = `600 11px ${ChartSurface.FONT_FAMILY}`;
        ctx.fillStyle = this.colors.text;
        ctx.fillText(label, x + 8, top + 10.5);

        if (sub !== undefined) {
            ctx.font = `10px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillStyle = Color.withAlpha(this.colors.text, 0.7);
            ctx.fillText(sub, x + 8, top + 24);
        }
    }

    // ---- geometry helpers ---------------------------------------------------------------------

    private disc(): {cx: number; cy: number; r: number} {
        const p = this.padding;
        const w = Math.max(10, this.width - p.left - p.right);
        const h = Math.max(10, this.height - p.top - p.bottom);
        const maxAlt = this.satellites.reduce((m, s) => Math.max(m, s.orbit.altitude), 0);
        const reach = 1 + Math.min(0.6, (maxAlt / SatelliteOrbit.RADIUS) * this.altitudeScale);
        const r = ((Math.min(w, h) / 2) / Math.max(1.12, reach + 0.04)) * this.view.zoom;

        return {cx: p.left + (w / 2), cy: p.top + (h / 2), r};
    }

    /** Earth-fixed km → display units (Earth radius 1, altitude scaled). */
    private scaleVector(v: Vec3): Vec3 {
        const len = Math.hypot(v[0], v[1], v[2]);
        const alt = len - SatelliteOrbit.RADIUS;
        const k = (1 + ((alt / SatelliteOrbit.RADIUS) * this.altitudeScale)) / len;

        return [v[0] * k, v[1] * k, v[2] * k];
    }

    private satVector(s: GlobeSatellite): Vec3 {
        return this.scaleVector(SatelliteOrbit.ecef(s.orbit, this.time));
    }

    private geoVector(lat: number, lon: number, alt: number): Vec3 {
        const u = GlobeProjection.unit(lat, lon);
        const k = 1 + ((alt / SatelliteOrbit.RADIUS) * this.altitudeScale);

        return [u[0] * k, u[1] * k, u[2] * k];
    }

    private toScreen(v: Vec3): {x: number; y: number; visible: boolean; depth: number} {
        const {cx, cy, r} = this.disc();
        const p = GlobeProjection.project(v, this.view);

        return {x: cx + (p.x * r), y: cy - (p.y * r), visible: GlobeProjection.visible(p), depth: p.depth};
    }

    /** Add the front-facing parts of a path on the sphere to the current path. */
    private tracePath(ctx: CanvasRenderingContext2D, pts: Vec3[], frontOnly: boolean): void {
        const projected = pts.map((v) => GlobeProjection.project(v, this.view));

        for (const run of GlobeProjection.runs(projected)) {
            if (frontOnly && !run.visible) {
                continue;
            }
            this.traceRun(ctx, run.points);
        }
    }

    private traceRun(ctx: CanvasRenderingContext2D, pts: GlobePoint[]): void {
        const {cx, cy, r} = this.disc();

        pts.forEach((p, i) => {
            const x = cx + (p.x * r);
            const y = cy - (p.y * r);
            if (i === 0) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }
        });
    }

    private computeLinks(): GlobeLink[] {
        if (this.links === 'none') {
            return [];
        }

        const out: GlobeLink[] = [];

        for (const s of this.satellites) {
            if (s.kind === 'debris' || s.status === 'off') {
                continue;
            }
            if (this.links === 'selected' && s.id !== this.selected && !this.highlighted.has(s.id)) {
                continue;
            }

            const v = SatelliteOrbit.ecef(s.orbit, this.time);

            for (const st of this.stations) {
                if (st.offline === true) {
                    continue;
                }
                const look = SatelliteOrbit.look(st, v);
                if (look.elevation >= (st.minElevation ?? this.minElevation)) {
                    out.push({satellite: s.id, station: st.id, elevation: look.elevation, azimuth: look.azimuth, range: look.range});
                }
            }
        }

        return out;
    }

    private satColor(s: GlobeSatellite): string {
        if (s.color !== undefined) {
            return s.color;
        }
        if (s.kind === 'debris') {
            return this.colors.debris;
        }

        switch (s.status) {
            case 'warn':
                return this.colors.warn;
            case 'alert':
                return this.colors.alert;
            case 'off':
                return this.colors.off;
            default:
                return this.colors.satellite;
        }
    }

    private placeOf(id: string): GeoPosition | null {
        const sat = this.satellites.find((s) => s.id === id);

        if (sat !== undefined) {
            return SatelliteOrbit.subpoint(sat.orbit, this.time);
        }

        const st = this.stations.find((s) => s.id === id);

        if (st !== undefined) {
            return {lat: st.lat, lon: st.lon, alt: 0};
        }

        const m = this.markers.find((x) => x.id === id);

        return m === undefined ? null : {lat: m.lat, lon: m.lon, alt: m.alt ?? 0};
    }

    private glowSprite(): HTMLCanvasElement {
        if (this.glow !== null && this.glowColor === this.colors.lights) {
            return this.glow;
        }

        const c = document.createElement('canvas');
        c.width = 32;
        c.height = 32;
        const g = c.getContext('2d');

        if (g !== null) {
            const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
            grad.addColorStop(0, Color.withAlpha(this.colors.lights, 0.95));
            grad.addColorStop(0.25, Color.withAlpha(this.colors.lights, 0.45));
            grad.addColorStop(1, Color.withAlpha(this.colors.lights, 0));
            g.fillStyle = grad;
            g.fillRect(0, 0, 32, 32);
        }

        this.glow = c;
        this.glowColor = this.colors.lights;

        return c;
    }

    // ---- pointer ----------------------------------------------------------------------------

    private hitAt(x: number, y: number): GlobeHit | null {
        const near = (list: Projected[], radius: number): Projected | null => {
            let best: Projected | null = null;
            let bestD = radius * radius;

            for (const p of list) {
                if (!p.visible) {
                    continue;
                }
                const d = ((p.x - x) ** 2) + ((p.y - y) ** 2);
                if (d <= bestD) {
                    bestD = d;
                    best = p;
                }
            }

            return best;
        };
        const marker = near(this.markerScreen, 11);

        if (marker !== null) {
            return {kind: 'marker', id: marker.id, x: marker.x, y: marker.y};
        }

        const sat = near(this.satScreen, 11);

        if (sat !== null) {
            return {kind: 'satellite', id: sat.id, x: sat.x, y: sat.y};
        }

        const st = near(this.stationScreen, 10);

        return st === null ? null : {kind: 'station', id: st.id, x: st.x, y: st.y};
    }

    private readonly onDown = (e: PointerEvent): void => {
        const p = this.local(e);

        this.drag = {x: p.x, y: p.y, lat: this.view.lat, lon: this.view.lon, moved: false, id: e.pointerId};
    };

    private readonly onMove = (e: PointerEvent): void => {
        const p = this.local(e);

        if (this.drag !== null) {
            const dx = p.x - this.drag.x;
            const dy = p.y - this.drag.y;

            if (!this.drag.moved && Math.hypot(dx, dy) > 3) {
                this.drag.moved = true;
                this.userMoved = true;
                this.isFollowing = false;
                this.tween = null;
                try {
                    this.canvas.setPointerCapture(this.drag.id);
                } catch {
                    // not supported (tests)
                }
            }

            if (this.drag.moved) {
                const {r} = this.disc();
                const k = 180 / Math.PI / Math.max(1, r);
                this.view = {
                    ...this.view,
                    lon: GlobeProjection.wrap(this.drag.lon - (dx * k)),
                    lat: Math.max(-85, Math.min(85, this.drag.lat + (dy * k)))
                };
                this.events.emit('viewChange', {...this.view});
                this.redraw();

                return;
            }
        }

        const hit = this.hitAt(p.x, p.y);

        if (hit?.id !== this.hovered?.id || hit?.kind !== this.hovered?.kind) {
            this.hovered = hit;
            this.canvas.style.cursor = hit === null ? 'grab' : 'pointer';
            this.events.emit('hover', hit);
            this.redraw();
        }
    };

    private readonly onUp = (e: PointerEvent): void => {
        const drag = this.drag;

        this.drag = null;

        if (drag === null) {
            return;
        }

        try {
            if (this.canvas.hasPointerCapture(drag.id)) {
                this.canvas.releasePointerCapture(drag.id);
            }
        } catch {
            // not supported (tests)
        }

        if (drag.moved || e.type === 'pointercancel') {
            return;
        }

        const p = this.local(e);
        const hit = this.hitAt(p.x, p.y);

        if (hit !== null) {
            this.events.emit('click', hit);
            this.select(hit.id);
        } else {
            this.events.emit('backgroundClick', this.placeAt(p.x, p.y));
            this.select(null);
        }
    };

    private readonly onLeave = (): void => {
        if (this.hovered !== null && this.drag === null) {
            this.hovered = null;
            this.events.emit('hover', null);
            this.redraw();
        }
    };

    private readonly onWheel = (e: WheelEvent): void => {
        e.preventDefault();
        this.tween = null;
        this.userMoved = true;
        this.view = {...this.view, zoom: Math.max(0.5, Math.min(8, this.view.zoom * Math.exp(-e.deltaY * 0.0015)))};
        this.events.emit('viewChange', {...this.view});
        this.redraw();
    };

    private readonly onDblClick = (): void => {
        this.resetView();
    };

    // ---- statics ----------------------------------------------------------------------------

    private static resolveColors(colors: SatelliteGlobeOptions['colors']): SatelliteGlobeColors {
        if (colors === undefined || colors === 'dark') {
            return {...SatelliteGlobe.DARK};
        }
        if (colors === 'light') {
            return {...SatelliteGlobe.LIGHT};
        }

        return {...SatelliteGlobe.DARK, ...colors};
    }

    private static resolvePadding(padding: SatelliteGlobeOptions['padding']): {top: number; right: number; bottom: number; left: number} {
        if (typeof padding === 'number') {
            return {top: padding, right: padding, bottom: padding, left: padding};
        }

        return {top: padding?.top ?? 12, right: padding?.right ?? 12, bottom: padding?.bottom ?? 12, left: padding?.left ?? 12};
    }

    private static cleanView(view: Partial<GlobeViewState>): Partial<GlobeViewState> {
        const out: Partial<GlobeViewState> = {};

        if (view.lat !== undefined && Number.isFinite(view.lat)) {
            out.lat = Math.max(-85, Math.min(85, view.lat));
        }
        if (view.lon !== undefined && Number.isFinite(view.lon)) {
            out.lon = GlobeProjection.wrap(view.lon);
        }
        if (view.zoom !== undefined && Number.isFinite(view.zoom) && view.zoom > 0) {
            out.zoom = Math.max(0.5, Math.min(8, view.zoom));
        }

        return out;
    }

    private static finite(v: number | undefined, fallback: number): number {
        return v !== undefined && Number.isFinite(v) ? v : fallback;
    }

    private static smooth(a: number, b: number, x: number): number {
        const t = Math.max(0, Math.min(1, (x - a) / (b - a)));

        return t * t * (3 - (2 * t));
    }

    /** View-space normals of the shading image's pixels (x right, y up, z towards the viewer; z < 0 = off the disc). */
    private static normals(size: number): Float32Array {
        const out = new Float32Array(size * size * 3);

        for (let j = 0; j < size; j++) {
            for (let i = 0; i < size; i++) {
                const x = (((i + 0.5) / size) * 2) - 1;
                const y = 1 - (((j + 0.5) / size) * 2);
                const rr = (x * x) + (y * y);
                const k = ((j * size) + i) * 3;
                const z = rr <= 1.02 ? Math.sqrt(Math.max(0, 1 - rr)) : -1;

                out[k] = x;
                out[k + 1] = y;
                out[k + 2] = z;
            }
        }

        return out;
    }

    private static hash(s: string): number {
        let h = 2166136261;

        for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }

        return h >>> 0;
    }

}
