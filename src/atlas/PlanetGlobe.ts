import { Color } from '../util/Color';
import { EventEmitter } from '../util/EventEmitter';
import { RenderLoop } from '../view/RenderLoop';
import { PlanetBake, PlanetCity, PlanetPalette, PlanetProbe, PlanetSpec, PlanetSurface, PlanetTexture } from './PlanetSurface';

export interface PlanetRing {
    /** Radii in planet radii. */
    inner: number;
    outer: number;
    color: string;
    /** 0…1 (default 0.6). */
    opacity?: number;
}

export interface PlanetMoon {
    /** Radius in planet radii. */
    size: number;
    /** Orbit radius in planet radii. */
    distance: number;
    /** Seconds per orbit (negative = retrograde). */
    period: number;
    /** Start angle in degrees. */
    phase?: number;
    /** Orbit tilt against the equator in degrees. */
    inclination?: number;
    color?: string;
}

export interface PlanetAurora {
    color: string;
    /** 0…1 (default 0.8). */
    strength?: number;
    /** Latitude of the oval in degrees (default 66). */
    latitude?: number;
}

export interface PlanetGlobeOptions {
    /** A spec to bake, or a bake to share between globes. */
    spec?: PlanetSpec;
    bake?: PlanetBake;
    /** Bake width in texels (default 512). */
    resolution?: number;
    /** 0…1, see PlanetSurface.compose (default 1). */
    life?: number;
    civilization?: number;
    palette?: Partial<PlanetPalette>;
    /** Degrees per second (default 6). */
    spin?: number;
    /** Extra cloud drift in degrees per second (default 2.5). */
    cloudSpeed?: number;
    /** 0…1 (default 0.85). */
    cloudOpacity?: number;
    /** View tilt in degrees: positive shows the north pole (default 16). */
    tilt?: number;
    /** Light direction in view space: azimuth 0 = from the viewer, negative = from the left; elevation up (default −55, 18). */
    light?: {azimuth: number; elevation: number};
    /** Star colour (default '#fff3e2'). */
    star?: string;
    /** Night side brightness 0…1 (default 0.035). */
    ambient?: number;
    /** Atmosphere colour and strength 0…1, or false (default '#7fb4ff', 0.55). */
    atmosphere?: {color: string; strength?: number} | false;
    aurora?: PlanetAurora | false;
    /** Colour of city lights on the night side, or false (default '#ffc777'). */
    nightLights?: string | false;
    /** Lines between neighbouring cities, or false (default false). */
    network?: {color: string; alpha?: number} | false;
    rings?: PlanetRing | false;
    moons?: PlanetMoon[];
    /** Globe radius as a share of half the smaller side (default 0.86, less with rings/moons). */
    scale?: number;
    /** Cap of the rendered disc diameter in device px (default 640). */
    maxResolution?: number;
    /** Drag to turn, hover/click to probe (default true). */
    interactive?: boolean;
    /** Canvas background ('' = transparent, default). */
    background?: string;
    /** Cap the animation frame rate (default 60; e.g. 30 for many small globes). */
    maxFps?: number;
}

export interface PlanetGlobeHit extends PlanetProbe {
    /** Index into `getCities()` when a lit city is under the pointer, else -1. */
    city: number;
}

export interface PlanetGlobeEvents extends Record<string, unknown> {
    hover: PlanetGlobeHit | null;
    click: PlanetGlobeHit;
    /** The view changed by dragging or `focus`. */
    viewChange: {rotation: number; tilt: number};
}

interface PixelTable {
    size: number;
    tilt: number;
    lightKey: string;
    count: number;
    offset: Int32Array;
    row: Int32Array;
    /** Next row (clamped) and the blend towards it, for bilinear albedo. */
    row2: Int32Array;
    fy: Float32Array;
    lon: Float32Array;
    diffuse: Float32Array;
    night: Float32Array;
    spec: Float32Array;
    rim: Float32Array;
    alpha: Float32Array;
    absLat: Float32Array;
}

/**
 * A procedural planet turning on a canvas: the baked surface
 * (`PlanetSurface`) is mapped onto the disc through a per-pixel table
 * (latitude row, base longitude, light terms) that only changes with the
 * tilt or the light, so turning the planet is one texture offset per frame.
 * Layers: albedo, clouds drifting faster than the ground, sun glint on
 * water, a soft terminator, city lights and an aurora oval on the night
 * side, atmosphere rim + halo, optional rings (back half behind the disc),
 * moons on inclined orbits and great-circle links between cities. Drag
 * turns and tilts, hover/click probe the surface.
 */
export class PlanetGlobe {

    private readonly root: HTMLDivElement;
    private readonly canvas: HTMLCanvasElement;
    private readonly ctx: CanvasRenderingContext2D;
    private readonly buffer: HTMLCanvasElement;
    private readonly bctx: CanvasRenderingContext2D | null;
    private readonly events = new EventEmitter<PlanetGlobeEvents>();
    private readonly loop: RenderLoop;
    private readonly resizeObserver: ResizeObserver;
    private readonly intersection: IntersectionObserver | null;
    private options: Required<Omit<PlanetGlobeOptions, 'spec' | 'bake' | 'palette'>> & {palette: Partial<PlanetPalette>};
    private bake: PlanetBake;
    private texture: PlanetTexture;
    private network: {cities: PlanetCity[]; links: [number, number][]} = {cities: [], links: []};
    private table: PixelTable | null = null;
    private image: ImageData | null = null;
    private width = 0;
    private height = 0;
    private rotation = 0;
    private cloudRotation = 0;
    private tilt: number;
    private time = 0;
    private last = -1;
    private isPaused = false;
    private dirty = true;
    private visible = true;
    private drag: {x: number; y: number; rot: number; tilt: number; moved: boolean; id: number} | null = null;
    private tween: {from: [number, number]; to: [number, number]; start: number; ms: number} | null = null;
    private pointer: {x: number; y: number} | null = null;
    private hoverHit: PlanetGlobeHit | null = null;

    public constructor(container: HTMLElement, options: PlanetGlobeOptions = {}) {
        this.options = PlanetGlobe.defaults(options);
        this.tilt = this.options.tilt;
        this.root = document.createElement('div');
        this.root.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;touch-action:none;user-select:none';
        this.canvas = document.createElement('canvas');
        this.canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block';
        this.root.appendChild(this.canvas);
        container.appendChild(this.root);
        const ctx = this.canvas.getContext('2d');
        if (ctx === null) {
            throw new Error('PlanetGlobe: 2d context unavailable');
        }
        this.ctx = ctx;
        this.buffer = document.createElement('canvas');
        this.bctx = this.buffer.getContext('2d');
        this.bake = options.bake ?? PlanetSurface.bake(options.spec ?? {seed: 1}, this.options.resolution);
        this.texture = PlanetSurface.compose(this.bake, this.options.life, this.options.civilization, this.options.palette);
        this.network = PlanetSurface.network(this.bake, this.options.civilization);

        this.loop = new RenderLoop((t) => this.frame(t));
        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(this.root);
        this.intersection = typeof IntersectionObserver === 'function'
            ? new IntersectionObserver((entries) => {
                this.visible = entries.some((e) => e.isIntersecting);
                this.syncLoop();
            }) : null;
        this.intersection?.observe(this.root);
        document.addEventListener('visibilitychange', this.onVisibility);
        this.canvas.addEventListener('pointerdown', this.onDown);
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerup', this.onUp);
        this.canvas.addEventListener('pointercancel', this.onUp);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.resize();
    }

    private static defaults(o: PlanetGlobeOptions): PlanetGlobe['options'] {
        const reach = Math.max(1, o.rings ? o.rings.outer : 1, ...(o.moons ?? []).map((m) => m.distance + m.size));
        const scale = o.scale ?? Math.min(0.86, 0.96 / reach);

        return {
            resolution: o.resolution ?? 512,
            life: o.life ?? 1,
            civilization: o.civilization ?? 1,
            palette: {...o.palette},
            spin: o.spin ?? 6,
            cloudSpeed: o.cloudSpeed ?? 2.5,
            cloudOpacity: o.cloudOpacity ?? 0.85,
            tilt: o.tilt ?? 16,
            light: {...(o.light ?? {azimuth: -55, elevation: 18})},
            star: o.star ?? '#fff3e2',
            ambient: o.ambient ?? 0.035,
            atmosphere: o.atmosphere === false ? false : {strength: 0.55, ...(o.atmosphere ?? {color: '#7fb4ff'})},
            aurora: o.aurora === undefined || o.aurora === false ? false : {...o.aurora},
            nightLights: o.nightLights ?? '#ffc777',
            network: o.network === undefined || o.network === false ? false : {...o.network},
            rings: o.rings === undefined || o.rings === false ? false : {...o.rings},
            moons: (o.moons ?? []).map((m) => ({...m})),
            scale,
            maxResolution: o.maxResolution ?? 640,
            interactive: o.interactive ?? true,
            background: o.background ?? '',
            maxFps: o.maxFps ?? 60
        };
    }

    // ---- public API ------------------------------------------------------------------------------------------

    public get element(): HTMLDivElement {
        return this.root;
    }

    public get paused(): boolean {
        return this.isPaused;
    }

    public on<K extends keyof PlanetGlobeEvents>(event: K, listener: (payload: PlanetGlobeEvents[K]) => void): this {
        this.events.on(event, listener);

        return this;
    }

    public off<K extends keyof PlanetGlobeEvents>(event: K, listener: (payload: PlanetGlobeEvents[K]) => void): this {
        this.events.off(event, listener);

        return this;
    }

    /** Bake a new surface (expensive: ~50–150 ms at 512). */
    public setSpec(spec: PlanetSpec, resolution = this.options.resolution): void {
        this.setBake(PlanetSurface.bake(spec, resolution));
    }

    /** Use a bake (e.g. made once and shared). */
    public setBake(bake: PlanetBake): void {
        this.bake = bake;
        this.texture = PlanetSurface.compose(bake, this.options.life, this.options.civilization, this.options.palette);
        this.network = PlanetSurface.network(bake, this.options.civilization);
        this.redraw();
    }

    public getBake(): PlanetBake {
        return this.bake;
    }

    /** Life and civilisation level 0…1 (cheap: re-composes the texture). */
    public setLife(life: number, civilization = this.options.civilization): void {
        this.options.life = Math.max(0, Math.min(1.5, life));
        this.options.civilization = Math.max(0, Math.min(1, civilization));
        PlanetSurface.compose(this.bake, this.options.life, this.options.civilization, this.options.palette, this.texture);
        this.network = PlanetSurface.network(this.bake, this.options.civilization);
        this.redraw();
    }

    public getLife(): {life: number; civilization: number} {
        return {life: this.options.life, civilization: this.options.civilization};
    }

    /** Lit cities at the current civilisation level (copies). */
    public getCities(): PlanetCity[] {
        return this.network.cities.map((c) => ({...c}));
    }

    /** Change look options (spin, light, atmosphere, rings, moons, …); spec/bake via setSpec/setBake. */
    public setOptions(options: Omit<PlanetGlobeOptions, 'spec' | 'bake'>): void {
        const merged = PlanetGlobe.defaults({...this.options, atmosphere: this.options.atmosphere, ...options,
            scale: options.scale ?? (options.rings !== undefined || options.moons !== undefined ? undefined : this.options.scale)});
        const recompose = options.palette !== undefined;
        this.options = merged;
        if (options.tilt !== undefined) {
            this.tilt = options.tilt;
        }
        if (recompose) {
            PlanetSurface.compose(this.bake, merged.life, merged.civilization, merged.palette, this.texture);
        }
        this.table = null;
        this.resize();
    }

    public getView(): {rotation: number; tilt: number} {
        return {rotation: PlanetGlobe.wrap(this.rotation), tilt: this.tilt};
    }

    /** Rotation = longitude at the centre (degrees), tilt in degrees. */
    public setView(rotation: number, tilt = this.tilt): void {
        if (Number.isFinite(rotation)) {
            this.rotation = rotation;
        }
        if (Number.isFinite(tilt)) {
            this.tilt = Math.max(-80, Math.min(80, tilt));
        }
        this.tween = null;
        this.redraw();
    }

    /** Turn smoothly so that a latitude/longitude faces the viewer. */
    public focus(lat: number, lon: number, ms = 900): void {
        const from = this.rotation;
        let to = lon;
        while (to - from > 180) {
            to -= 360;
        }
        while (to - from < -180) {
            to += 360;
        }
        this.tween = {from: [from, this.tilt], to: [to, Math.max(-60, Math.min(60, lat))], start: -1, ms};
        this.redraw();
    }

    /** Back to the starting tilt (the planet keeps turning). */
    public resetView(): void {
        this.focus(this.options.tilt, this.rotation);
    }

    public setPaused(paused: boolean): void {
        this.isPaused = paused;
        this.last = -1;
        this.redraw();
    }

    public redraw(): void {
        this.dirty = true;
        this.loop.request();
    }

    /** What lies under a point of the canvas (CSS px), or null off the disc. */
    public hitAt(x: number, y: number): PlanetGlobeHit | null {
        const {cx, cy, r} = this.disc();
        const nx = (x - cx) / r;
        const ny = -(y - cy) / r;
        const r2 = nx * nx + ny * ny;
        if (r2 > 1 || r <= 0) {
            return null;
        }
        const nz = Math.sqrt(1 - r2);
        const {lat, lon0} = this.planetCoords(nx, ny, nz);
        const lon = PlanetGlobe.wrap(lon0 * 180 / Math.PI + this.rotation);
        const probe = PlanetSurface.probe(this.bake, lat * 180 / Math.PI, lon, this.options.life);
        let city = -1;
        let best = 9;
        this.network.cities.forEach((c, i) => {
            const p = this.project(c.lat, c.lon);
            const d = Math.hypot(p.x - x, p.y - y);
            if (p.z > 0 && d < best) {
                best = d;
                city = i;
            }
        });

        return {...probe, city};
    }

    /** Screen position (CSS px) and depth (> 0 = facing the viewer) of a lat/lon in radians. */
    public project(lat: number, lon: number): {x: number; y: number; z: number} {
        const {cx, cy, r} = this.disc();
        const v = this.toView(lat, lon);

        return {x: cx + v[0] * r, y: cy - v[1] * r, z: v[2]};
    }

    public destroy(): void {
        this.resizeObserver.disconnect();
        this.intersection?.disconnect();
        document.removeEventListener('visibilitychange', this.onVisibility);
        this.canvas.removeEventListener('pointerdown', this.onDown);
        this.canvas.removeEventListener('pointermove', this.onMove);
        this.canvas.removeEventListener('pointerup', this.onUp);
        this.canvas.removeEventListener('pointercancel', this.onUp);
        this.canvas.removeEventListener('pointerleave', this.onLeave);
        this.loop.destroy();
        this.events.clear();
        this.root.remove();
    }

    // ---- geometry --------------------------------------------------------------------------------------------

    private static wrap(deg: number): number {
        return ((deg + 180) % 360 + 360) % 360 - 180;
    }

    private disc(): {cx: number; cy: number; r: number} {
        return {cx: this.width / 2, cy: this.height / 2, r: Math.min(this.width, this.height) / 2 * this.options.scale};
    }

    /** Planet axis and the in-view "front" direction for the current tilt. */
    private basis(): {a: [number, number, number]; w: [number, number, number]} {
        const t = this.tilt * Math.PI / 180;

        return {a: [0, Math.cos(t), Math.sin(t)], w: [0, -Math.sin(t), Math.cos(t)]};
    }

    private planetCoords(x: number, y: number, z: number): {lat: number; lon0: number} {
        const {a, w} = this.basis();
        const s = Math.max(-1, Math.min(1, y * a[1] + z * a[2]));

        return {lat: Math.asin(s), lon0: Math.atan2(x, y * w[1] + z * w[2])};
    }

    private toView(lat: number, lon: number): [number, number, number] {
        const {a, w} = this.basis();
        const l0 = lon - this.rotation * Math.PI / 180;
        const c = Math.cos(lat);
        const e = c * Math.sin(l0), s = Math.sin(lat), f = c * Math.cos(l0);

        return [e, s * a[1] + f * w[1], s * a[2] + f * w[2]];
    }

    private lightVector(): [number, number, number] {
        const az = this.options.light.azimuth * Math.PI / 180;
        const el = this.options.light.elevation * Math.PI / 180;

        return [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
    }

    private buildTable(size: number): PixelTable {
        const R = size / 2 - 0.5;
        const L = this.lightVector();
        const hx = L[0], hy = L[1], hz = L[2] + 1;
        const hl = Math.hypot(hx, hy, hz) || 1;
        const {a, w} = this.basis();
        const W = this.bake.width, H = this.bake.height;
        const cap = size * size;
        const t: PixelTable = {
            size, tilt: this.tilt, lightKey: L.join(','), count: 0,
            offset: new Int32Array(cap), row: new Int32Array(cap), row2: new Int32Array(cap), fy: new Float32Array(cap), lon: new Float32Array(cap), diffuse: new Float32Array(cap),
            night: new Float32Array(cap), spec: new Float32Array(cap), rim: new Float32Array(cap), alpha: new Float32Array(cap),
            absLat: new Float32Array(cap)
        };
        let k = 0;
        for (let j = 0; j < size; j++) {
            const y = -(j + 0.5 - size / 2) / R;
            for (let i = 0; i < size; i++) {
                const x = (i + 0.5 - size / 2) / R;
                const d = Math.sqrt(x * x + y * y);
                const alpha = Math.max(0, Math.min(1, (1 - d) * R + 0.5));
                if (alpha <= 0) {
                    continue;
                }
                const nx = d > 1 ? x / d : x, ny = d > 1 ? y / d : y;
                const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
                const lat = Math.asin(Math.max(-1, Math.min(1, ny * a[1] + nz * a[2])));
                const lon0 = Math.atan2(nx, ny * w[1] + nz * w[2]);
                const dif = nx * L[0] + ny * L[1] + nz * L[2];
                t.offset[k] = (j * size + i) * 4;
                const rf = Math.max(0, Math.min(H - 1, (Math.PI / 2 - lat) / Math.PI * H - 0.5));
                const r0 = Math.floor(rf);
                t.row[k] = r0 * W;
                t.row2[k] = Math.min(H - 1, r0 + 1) * W;
                t.fy[k] = rf - r0;
                t.lon[k] = (lon0 + Math.PI) / (Math.PI * 2) * W;
                t.diffuse[k] = dif;
                const tt = Math.max(0, Math.min(1, (dif + 0.18) / 0.3));
                t.night[k] = 1 - tt * tt * (3 - 2 * tt);
                t.spec[k] = Math.pow(Math.max(0, (nx * hx + ny * hy + nz * hz) / hl), 60);
                t.rim[k] = Math.pow(1 - nz, 2.4);
                t.alpha[k] = alpha;
                t.absLat[k] = Math.abs(lat) * 180 / Math.PI;
                k++;
            }
        }
        t.count = k;

        return t;
    }

    // ---- drawing ---------------------------------------------------------------------------------------------

    private resize(): void {
        const r = this.root.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        this.width = r.width;
        this.height = r.height;
        this.canvas.width = Math.max(1, Math.round(r.width * dpr));
        this.canvas.height = Math.max(1, Math.round(r.height * dpr));
        this.table = null;
        this.redraw();
    }

    private readonly onVisibility = (): void => this.syncLoop();

    private syncLoop(): void {
        if (this.visible && document.visibilityState !== 'hidden') {
            this.last = -1;
            this.loop.resume();
            this.loop.request();
        } else {
            this.loop.pause();
        }
    }

    private animating(): boolean {
        const o = this.options;

        return !this.isPaused && (o.spin !== 0 || o.cloudSpeed !== 0 || o.aurora !== false || o.moons.length > 0)
            || this.tween !== null;
    }

    private frame(now: number): boolean {
        if (this.width <= 0 || this.height <= 0) {
            return false;
        }
        if (this.last >= 0 && now - this.last < 1000 / Math.max(1, this.options.maxFps) - 4 && this.drag === null
            && this.tween === null && this.dirty === false) {
            return this.animating();
        }
        this.dirty = false;
        const dt = this.last < 0 ? 0 : Math.max(0, Math.min(0.1, (now - this.last) / 1000));
        this.last = now;
        if (!this.isPaused) {
            this.time += dt;
            if (this.drag === null && this.tween === null) {
                this.rotation += this.options.spin * dt;
            }
            this.cloudRotation += (this.options.spin + this.options.cloudSpeed) * dt;
        }
        if (this.tween !== null) {
            if (this.tween.start < 0) {
                this.tween.start = now;
            }
            const u = Math.min(1, (now - this.tween.start) / this.tween.ms);
            const e = 1 - Math.pow(1 - u, 3);
            this.rotation = this.tween.from[0] + (this.tween.to[0] - this.tween.from[0]) * e;
            this.tilt = this.tween.from[1] + (this.tween.to[1] - this.tween.from[1]) * e;
            if (u >= 1) {
                this.tween = null;
            }
            this.events.emit('viewChange', this.getView());
        }
        this.draw();
        if (this.pointer !== null && this.drag === null && this.options.interactive) {
            this.updateHover();
        }

        return this.animating();
    }

    private draw(): void {
        const ctx = this.ctx;
        const dpr = window.devicePixelRatio || 1;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        if (this.options.background !== '') {
            ctx.fillStyle = this.options.background;
            ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const {cx, cy, r} = this.disc();
        if (r < 2) {
            return;
        }
        const moons = this.moonPositions();
        moons.filter((m) => m.z < 0).forEach((m) => this.drawMoon(m));
        this.drawRings(false);
        this.drawHalo(cx, cy, r);
        this.drawSurface(cx, cy, r, dpr);
        this.drawRings(true);
        this.drawNetwork();
        moons.filter((m) => m.z >= 0).forEach((m) => this.drawMoon(m));
        this.drawHover();
    }

    private drawSurface(cx: number, cy: number, r: number, dpr: number): void {
        const size = Math.max(8, Math.min(this.options.maxResolution, Math.round(r * 2 * dpr)));
        const L = this.lightVector().join(',');
        if (this.table === null || this.table.size !== size || this.table.tilt !== this.tilt || this.table.lightKey !== L) {
            this.table = this.buildTable(size);
        }
        if (this.image === null || this.image.width !== size) {
            this.buffer.width = size;
            this.buffer.height = size;
            this.image = this.bctx !== null ? this.bctx.createImageData(size, size) : null;
        }
        const img = this.image;
        if (img === null || this.bctx === null) {
            return;
        }
        const data = img.data;
        const t = this.table;
        const o = this.options;
        const W = this.bake.width;
        const tex = this.texture;
        const col = tex.color;
        const clouds = this.bake.clouds;
        const lights = tex.lights;
        const water = tex.water;
        const rgb = (s: string, fb: [number, number, number]): [number, number, number] => {
            const c = Color.parse(s);
            return c === null ? fb : [c.r, c.g, c.b];
        };
        const star = rgb(o.star, [255, 243, 226]).map((v) => v / 255) as [number, number, number];
        const atm = o.atmosphere === false ? null : rgb(o.atmosphere.color, [127, 180, 255]);
        const atmK = o.atmosphere === false ? 0 : o.atmosphere.strength ?? 0.55;
        const night = o.nightLights === false ? null : rgb(o.nightLights, [255, 199, 119]);
        const aur = o.aurora === false ? null : rgb(o.aurora.color, [80, 255, 170]);
        const aurK = o.aurora === false ? 0 : o.aurora.strength ?? 0.8;
        const aurLat = o.aurora === false ? 66 : o.aurora.latitude ?? 66;
        const cloudA = o.cloudOpacity / 255;
        const amb = o.ambient;
        const off = ((this.rotation / 360 * W) % W + W) % W;
        const coff = ((this.cloudRotation / 360 * W) % W + W) % W;
        const time = this.time;
        const gas = this.bake.spec.kind === 'gas';
        const tabLon = t.lon;
        const tabRow = t.row;
        const tabRow2 = t.row2;
        const tabFy = t.fy;
        const tabDiffuse = t.diffuse;
        const tabSpec = t.spec;
        const tabNight = t.night;
        const tabAbsLat = t.absLat;
        const tabRim = t.rim;
        const tabOffset = t.offset;
        const tabAlpha = t.alpha;
        const count = t.count;
        // packed RGBA reads/writes (little-endian byte order r, g, b, a)
        const col32 = new Uint32Array(col.buffer, col.byteOffset, col.length >> 2);
        const out32 = new Uint32Array(data.buffer, data.byteOffset, data.length >> 2);
        const sr = star[0], sg = star[1], sb = star[2];
        const atmR = atm?.[0] ?? 0, atmG = atm?.[1] ?? 0, atmB = atm?.[2] ?? 0;
        const nR = night?.[0] ?? 0, nG = night?.[1] ?? 0, nB = night?.[2] ?? 0;
        const aR = aur?.[0] ?? 0, aG = aur?.[1] ?? 0, aB = aur?.[2] ?? 0;
        const hasNight = night !== null, hasAur = aur !== null, hasAtm = atm !== null, hasClouds = !gas && cloudA > 0;
        const twoPi = Math.PI * 2;
        for (let k = 0; k < count; k++) {
            const lonK = tabLon[k]!;
            // bilinear albedo (texel centres sit half a texel in)
            let xf = lonK + off - 0.5;
            if (xf < 0) {
                xf += W;
            } else if (xf >= W) {
                xf -= W;
            }
            const c0 = xf | 0;
            const fx = xf - c0;
            const c1 = c0 + 1 === W ? 0 : c0 + 1;
            const fy = tabFy[k]!;
            const ra = tabRow[k]!, rb = tabRow2[k]!;
            const v00 = col32[ra + c0]!, v01 = col32[ra + c1]!, v10 = col32[rb + c0]!, v11 = col32[rb + c1]!;
            const w00 = (1 - fx) * (1 - fy), w01 = fx * (1 - fy), w10 = (1 - fx) * fy, w11 = fx * fy;
            let red = (v00 & 255) * w00 + (v01 & 255) * w01 + (v10 & 255) * w10 + (v11 & 255) * w11;
            let green = ((v00 >> 8) & 255) * w00 + ((v01 >> 8) & 255) * w01 + ((v10 >> 8) & 255) * w10 + ((v11 >> 8) & 255) * w11;
            let blue = ((v00 >> 16) & 255) * w00 + ((v01 >> 16) & 255) * w01 + ((v10 >> 16) & 255) * w10 + ((v11 >> 16) & 255) * w11;
            const ti = (fy < 0.5 ? ra : rb) + (fx < 0.5 ? c0 : c1);
            let ca = 0;
            if (hasClouds) {
                let cc = (lonK + coff) | 0;
                if (cc >= W) {
                    cc -= W;
                }
                ca = clouds[ra + cc]! * cloudA;
                if (ca > 0) {
                    red += (255 - red) * ca;
                    green += (255 - green) * ca;
                    blue += (255 - blue) * ca;
                }
            }
            const d = tabDiffuse[k]!;
            const lit = d > -0.08 ? (d > 0.87 ? 1 : (d + 0.08) * 1.05) : 0;
            red *= amb + lit * sr;
            green *= amb + lit * sg;
            blue *= amb + lit * sb;
            if (water[ti] === 1 && ca < 0.6) {
                const sp = tabSpec[k]!;
                if (sp > 0.002) {
                    const s2 = sp * (1 - ca) * 150;
                    red += s2 * sr;
                    green += s2 * sg;
                    blue += s2 * sb;
                }
            }
            const nk = tabNight[k]!;
            if (hasNight && nk > 0) {
                const lv = lights[ti]!;
                if (lv > 0) {
                    const l2 = lv * nk * (1 - ca * 0.7) * 1.3;
                    red += nR * l2;
                    green += nG * l2;
                    blue += nB * l2;
                }
            }
            if (hasAur) {
                const dl = (tabAbsLat[k]! - aurLat) / 5;
                if (dl > -3 && dl < 3) {
                    const lon = xf / W * twoPi;
                    const flick = 0.55 + 0.45 * Math.sin(lon * 6 + time * 1.2 + Math.sin(lon * 2 - time * 0.5) * 2.5);
                    const a = Math.exp(-dl * dl) * flick * aurK * (0.25 + 0.75 * nk);
                    red += aR * a;
                    green += aG * a;
                    blue += aB * a;
                }
            }
            if (hasAtm) {
                const a = tabRim[k]! * atmK;
                if (a > 0.001) {
                    const glow = 0.15 + (d > -0.2 ? d + 0.2 : 0);
                    red += (atmR * glow - red) * a;
                    green += (atmG * glow - green) * a;
                    blue += (atmB * glow - blue) * a;
                }
            }
            const R = red > 255 ? 255 : red | 0;
            const G = green > 255 ? 255 : green | 0;
            const B = blue > 255 ? 255 : blue | 0;
            out32[tabOffset[k]! >> 2] = ((tabAlpha[k]! * 255) << 24 | B << 16 | G << 8 | R) >>> 0;
        }
        this.bctx.putImageData(img, 0, 0);
        this.ctx.imageSmoothingEnabled = true;
        this.ctx.drawImage(this.buffer, cx - r, cy - r, r * 2, r * 2);
    }

    private drawHalo(cx: number, cy: number, r: number): void {
        const o = this.options;
        if (o.atmosphere === false) {
            return;
        }
        const L = this.lightVector();
        const c = Color.parse(o.atmosphere.color) ?? {r: 127, g: 180, b: 255, a: 1};
        const k = o.atmosphere.strength ?? 0.55;
        const ctx = this.ctx;
        const ox = cx + L[0] * r * 0.06, oy = cy - L[1] * r * 0.06;
        const g = ctx.createRadialGradient(ox, oy, r * 0.96, ox, oy, r * 1.16);
        g.addColorStop(0, `rgba(${c.r},${c.g},${c.b},${0.55 * k})`);
        g.addColorStop(0.35, `rgba(${c.r},${c.g},${c.b},${0.18 * k})`);
        g.addColorStop(1, `rgba(${c.r},${c.g},${c.b},0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(ox, oy, r * 1.16, 0, Math.PI * 2);
        ctx.fill();
    }

    private drawRings(front: boolean): void {
        const ring = this.options.rings;
        if (ring === false) {
            return;
        }
        const {cx, cy, r} = this.disc();
        const ctx = this.ctx;
        const t = this.tilt * Math.PI / 180;
        const flat = Math.max(0.03, Math.abs(Math.sin(t)));
        const c = Color.parse(ring.color) ?? {r: 210, g: 190, b: 160, a: 1};
        const opacity = ring.opacity ?? 0.6;
        const steps = 46;
        const lower = Math.sin(t) >= 0;
        // the half nearer the viewer is the lower one when the north pole leans towards us
        const [a0, a1] = front === lower ? [0, Math.PI] : [Math.PI, Math.PI * 2];
        ctx.save();
        const L = this.lightVector();
        const lit = 0.35 + 0.65 * Math.max(0, Math.abs(L[1]) * 0.6 + 0.4);
        for (let s = 0; s < steps; s++) {
            const u = (s + 0.5) / steps;
            const rr = (ring.inner + (ring.outer - ring.inner) * u) * r;
            const band = 0.45 + 0.55 * Math.abs(Math.sin(s * 12.9898 + 4.1) * Math.cos(s * 3.7));
            const gap = Math.abs(u - 0.62) < 0.03 ? 0.15 : 1;
            ctx.strokeStyle = `rgba(${Math.round(c.r * lit)},${Math.round(c.g * lit)},${Math.round(c.b * lit)},${opacity * band * gap})`;
            ctx.lineWidth = (ring.outer - ring.inner) * r / steps + 0.6;
            ctx.beginPath();
            ctx.ellipse(cx, cy, rr, rr * flat, 0, a0, a1);
            ctx.stroke();
        }
        ctx.restore();
    }

    private moonPositions(): {x: number; y: number; z: number; r: number; color: string}[] {
        const {cx, cy, r} = this.disc();
        const {a, w} = this.basis();

        return this.options.moons.map((m) => {
            const ang = (m.phase ?? 0) * Math.PI / 180 + (m.period !== 0 ? this.time / m.period * Math.PI * 2 : 0);
            const inc = (m.inclination ?? 0) * Math.PI / 180;
            const pc = Math.cos(ang) * m.distance, ps = Math.sin(ang) * m.distance;
            // orbit plane spanned by x and the front direction, tipped by the inclination towards the axis
            const vx = pc;
            const vy = ps * (Math.cos(inc) * w[1] + Math.sin(inc) * a[1]);
            const vz = ps * (Math.cos(inc) * w[2] + Math.sin(inc) * a[2]);

            return {x: cx + vx * r, y: cy - vy * r, z: vz, r: m.size * r, color: m.color ?? '#b9b4ad'};
        });
    }

    private drawMoon(m: {x: number; y: number; r: number; color: string}): void {
        const ctx = this.ctx;
        const L = this.lightVector();
        const c = Color.parse(m.color) ?? {r: 185, g: 180, b: 173, a: 1};
        const g = ctx.createRadialGradient(m.x + L[0] * m.r * 0.55, m.y - L[1] * m.r * 0.55, m.r * 0.05, m.x, m.y, m.r * 1.05);
        g.addColorStop(0, `rgb(${c.r},${c.g},${c.b})`);
        g.addColorStop(0.55, `rgb(${Math.round(c.r * 0.55)},${Math.round(c.g * 0.55)},${Math.round(c.b * 0.55)})`);
        g.addColorStop(1, `rgb(${Math.round(c.r * 0.06)},${Math.round(c.g * 0.06)},${Math.round(c.b * 0.08)})`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(m.x, m.y, Math.max(1, m.r), 0, Math.PI * 2);
        ctx.fill();
    }

    private drawNetwork(): void {
        const net = this.options.network;
        if (net === false || this.network.cities.length === 0) {
            return;
        }
        const ctx = this.ctx;
        const c = Color.parse(net.color) ?? {r: 140, g: 255, b: 200, a: 1};
        const alpha = net.alpha ?? 0.7;
        const cities = this.network.cities;
        const vec = (city: PlanetCity): [number, number, number] =>
            [Math.cos(city.lat) * Math.sin(city.lon), Math.sin(city.lat), Math.cos(city.lat) * Math.cos(city.lon)];
        ctx.save();
        ctx.lineWidth = 0.8;
        for (const [i, j] of this.network.links) {
            const p = vec(cities[i]!), q = vec(cities[j]!);
            const dot = Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]));
            const om = Math.acos(dot);
            const steps = Math.max(4, Math.ceil(om * 24));
            let prev: {x: number; y: number; z: number} | null = null;
            for (let s = 0; s <= steps; s++) {
                const u = s / steps;
                const so = Math.sin(om) || 1;
                const ka = om < 1e-4 ? 1 - u : Math.sin((1 - u) * om) / so;
                const kb = om < 1e-4 ? u : Math.sin(u * om) / so;
                const x = p[0] * ka + q[0] * kb, y = p[1] * ka + q[1] * kb, z = p[2] * ka + q[2] * kb;
                const pt = this.project(Math.asin(Math.max(-1, Math.min(1, y))), Math.atan2(x, z));
                if (prev !== null && prev.z > 0 && pt.z > 0) {
                    ctx.strokeStyle = `rgba(${c.r},${c.g},${c.b},${alpha * Math.min(1, Math.min(prev.z, pt.z) * 4)})`;
                    ctx.beginPath();
                    ctx.moveTo(prev.x, prev.y);
                    ctx.lineTo(pt.x, pt.y);
                    ctx.stroke();
                }
                prev = pt;
            }
        }
        for (const city of cities) {
            const pt = this.project(city.lat, city.lon);
            if (pt.z > 0) {
                ctx.fillStyle = `rgba(${c.r},${c.g},${c.b},${Math.min(1, pt.z * 4) * Math.min(1, alpha + 0.25)})`;
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, 1.2 + city.size * 0.9, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        ctx.restore();
    }

    private drawHover(): void {
        const h = this.hoverHit;
        if (h === null || this.pointer === null) {
            return;
        }
        const ctx = this.ctx;
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = 1.2;
        const target = h.city >= 0 ? this.network.cities[h.city] : undefined;
        const p = target !== undefined ? this.project(target.lat, target.lon) : this.pointer;
        ctx.beginPath();
        ctx.arc(p.x, p.y, target !== undefined ? 7 : 5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
    }

    // ---- interaction -----------------------------------------------------------------------------------------

    private local(e: MouseEvent): {x: number; y: number} {
        const r = this.root.getBoundingClientRect();

        return {x: e.clientX - r.left, y: e.clientY - r.top};
    }

    private updateHover(): void {
        const p = this.pointer;
        const hit = p !== null ? this.hitAt(p.x, p.y) : null;
        const prev = this.hoverHit;
        this.hoverHit = hit;
        const changed = (prev === null) !== (hit === null) || (prev !== null && hit !== null
            && (prev.biome !== hit.biome || prev.city !== hit.city || Math.abs(prev.lat - hit.lat) > 0.5 || Math.abs(prev.lon - hit.lon) > 0.5));
        if (changed) {
            this.events.emit('hover', hit);
        }
    }

    private readonly onDown = (e: PointerEvent): void => {
        if (!this.options.interactive) {
            return;
        }
        const p = this.local(e);
        this.drag = {x: p.x, y: p.y, rot: this.rotation, tilt: this.tilt, moved: false, id: e.pointerId};
        this.tween = null;
    };

    private readonly onMove = (e: PointerEvent): void => {
        if (!this.options.interactive) {
            return;
        }
        const p = this.local(e);
        this.pointer = p;
        const d = this.drag;
        if (d !== null) {
            const dx = p.x - d.x, dy = p.y - d.y;
            if (!d.moved && Math.hypot(dx, dy) > 3) {
                d.moved = true;
                try {
                    this.canvas.setPointerCapture(d.id);
                } catch {
                    // no capture (tests)
                }
            }
            if (d.moved) {
                const r = Math.max(20, this.disc().r);
                this.rotation = d.rot - dx / r * 180 / Math.PI;
                this.tilt = Math.max(-80, Math.min(80, d.tilt + dy / r * 180 / Math.PI));
                if (this.hoverHit !== null) {
                    this.hoverHit = null;
                    this.events.emit('hover', null);
                }
                this.events.emit('viewChange', this.getView());
            }
        } else {
            this.updateHover();
        }
        this.canvas.style.cursor = d?.moved === true ? 'grabbing' : this.hoverHit !== null ? 'grab' : 'default';
        this.redraw();
    };

    private readonly onUp = (e: PointerEvent): void => {
        const d = this.drag;
        this.drag = null;
        if (d === null) {
            return;
        }
        if (!d.moved) {
            const hit = this.hitAt(this.local(e).x, this.local(e).y);
            if (hit !== null) {
                this.events.emit('click', hit);
            }
        }
        this.redraw();
    };

    private readonly onLeave = (): void => {
        this.pointer = null;
        if (this.drag === null && this.hoverHit !== null) {
            this.hoverHit = null;
            this.events.emit('hover', null);
        }
        this.redraw();
    };

}
