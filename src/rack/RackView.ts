import { HoloGeometry } from '../chart/HoloGeometry';
import { EventEmitter } from '../util/EventEmitter';
import { RenderLoop } from '../view/RenderLoop';
import { RackGeometry, RackVec } from './RackGeometry';
import { RackLook, RackLooks } from './RackLooks';
import { RackHop, RackNetwork } from './RackNetwork';
import { RackDrawCable, RackDrawDevice, RackFrameHits, RackRenderer, RackRole } from './RackRenderer';
import { RackTheme, RackThemeTokens } from './RackTheme';
import {
    RackCamera, RackData, RackDeviceData, RackExternalEnd, RackHit, RackLinkData, RackPortRef, RackScene, RackViewPreset
} from './RackTypes';

export interface RackViewOptions {
    scene?: Partial<RackScene>;
    /** Rack shown first (default the first rack). */
    rack?: string;
    theme?: 'light' | 'dark' | Partial<RackThemeTokens>;
    xray?: boolean;
    view?: RackViewPreset;
    /** Extra or replacing device looks by name, merged over `RackLooks.defaults()`. */
    looks?: Record<string, RackLook>;
    /** A renderer subclass to change how parts are drawn. */
    renderer?: RackRenderer;
    /** Tooltip: built-in text (default), a function (null = none for this hit) or false. */
    tooltip?: boolean | ((hit: RackHit, view: RackView) => string | null);
    /** Click selects devices (default true). */
    selectOnClick?: boolean;
    /** Vertical field of view in degrees (default 40). */
    fov?: number;
}

export interface RackViewEvents extends Record<string, unknown> {
    hover: RackHit | null;
    /** null = the background was clicked. */
    click: RackHit | null;
    selectionChange: {device: string | null};
    rackChange: {rack: string};
    viewChange: RackCamera;
}

/**
 * 3D network cabinet on a canvas: devices drawn port by port (looks are
 * pluggable), cables sagging from port to port with plugs, an X-ray mode with
 * traffic dots and the selected device's path to the uplink. The host owns the
 * scene and builds its own panels from the events; `highlight` links them back.
 *
 * Orbit by dragging, pan with the right button or Shift, wheel zoom,
 * double-click returns to the preset view.
 */
export class RackView {

    private static readonly DEFAULT_TIP = 'position:absolute;z-index:3;pointer-events:none;display:none;max-width:300px;' +
        'padding:6px 9px;border-radius:7px;font:12px/1.4 system-ui,sans-serif;white-space:pre-line;box-shadow:0 4px 14px rgba(0,0,0,.25)';

    private readonly root: HTMLDivElement;
    private readonly canvas: HTMLCanvasElement;
    private readonly ctx: CanvasRenderingContext2D;
    private readonly tip: HTMLDivElement;
    private readonly events = new EventEmitter<RackViewEvents>();
    private readonly loop: RenderLoop;
    private readonly resizeObserver: ResizeObserver;
    private readonly renderer: RackRenderer;
    private readonly looks: Record<string, RackLook>;
    private readonly fov: number;
    private readonly selectOnClick: boolean;
    private readonly tooltip: RackViewOptions['tooltip'];

    private scene: RackScene = {racks: [], devices: [], links: []};
    private byId = new Map<string, RackDeviceData>();
    private network = new RackNetwork([], []);
    private theme: RackThemeTokens;
    private rack = '';
    private isXray: boolean;
    private preset: RackViewPreset;
    private cam: RackCamera = {yaw: 28, pitch: 13, distance: 3000, tx: 0, ty: 300, tz: 600};
    private fly: {from: RackCamera; to: RackCamera; t0: number; ms: number} | null = null;
    private userMoved = false;
    private width = 0;
    private height = 0;
    private selected: string | null = null;
    private hover: RackHit | null = null;
    private external: RackHit | null = null;
    private trace = {links: new Set<string>(), devices: new Set<string>()};
    private slides = new Map<string, number>();
    private cables: RackDrawCable[] = [];
    private cablesDirty = true;
    private hits: RackFrameHits = {devices: [], cables: []};
    private drag: {x: number; y: number; sx: number; sy: number; id: number; pan: boolean; moved: boolean} | null = null;

    public constructor(container: HTMLElement, options: RackViewOptions = {}) {
        this.theme = RackTheme.resolve(options.theme);
        this.isXray = options.xray === true;
        this.preset = options.view ?? 'angle';
        this.looks = {...RackLooks.defaults(), ...(options.looks ?? {})};
        this.renderer = options.renderer ?? new RackRenderer();
        this.fov = options.fov ?? 40;
        this.selectOnClick = options.selectOnClick !== false;
        this.tooltip = options.tooltip ?? true;

        this.root = document.createElement('div');
        this.root.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;touch-action:none;user-select:none';
        this.canvas = document.createElement('canvas');
        this.canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block;cursor:grab';
        this.tip = document.createElement('div');
        this.styleTip();
        this.root.append(this.canvas, this.tip);
        container.appendChild(this.root);

        const ctx = this.canvas.getContext('2d');

        if (ctx === null) {
            throw new Error('RackView: 2d context unavailable');
        }
        this.ctx = ctx;
        this.loop = new RenderLoop((t) => this.frame(t));
        this.bindPointer();
        this.setScene(options.scene ?? {}, options.rack);
        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(this.root);
        this.resize();
    }

    // ---- public API ------------------------------------------------------------------------------------

    public get element(): HTMLDivElement {
        return this.root;
    }

    public get xray(): boolean {
        return this.isXray;
    }

    public on<K extends keyof RackViewEvents>(event: K, listener: (payload: RackViewEvents[K]) => void): this {
        this.events.on(event, listener);
        return this;
    }

    public off<K extends keyof RackViewEvents>(event: K, listener: (payload: RackViewEvents[K]) => void): this {
        this.events.off(event, listener);
        return this;
    }

    /** Replaces the scene (copied). Keeps the shown rack and selection when they still exist. */
    public setScene(scene: Partial<RackScene>, rack?: string): void {
        this.scene = RackView.copyScene({racks: scene.racks ?? [], devices: scene.devices ?? [], links: scene.links ?? []});
        this.rebuild();

        const want = rack ?? this.rack;

        this.rack = this.scene.racks.some((r) => r.id === want) ? want : this.scene.racks[0]?.id ?? '';
        if (this.selected !== null && this.byId.get(this.selected)?.rack !== this.rack) {
            this.selected = null;
        }
        this.updateTrace();
        this.redraw();
    }

    public getScene(): RackScene {
        return RackView.copyScene(this.scene);
    }

    public getDevice(id: string): RackDeviceData | undefined {
        const d = this.byId.get(id);
        return d === undefined ? undefined : RackView.copyDevice(d);
    }

    /**
     * Changes one device (e.g. `{rack, u}` to place it). With `animate`, a device
     * that enters the shown rack slides in from the front.
     */
    public updateDevice(id: string, patch: Partial<Omit<RackDeviceData, 'id'>>, options: {animate?: boolean} = {}): void {
        const d = this.byId.get(id);

        if (d === undefined) {
            return;
        }

        const was = d.rack;

        Object.assign(d, RackView.copyDevice({...d, ...patch, id}));
        this.rebuild();
        if (options.animate === true && d.rack === this.rack && was !== this.rack) {
            this.slides.set(id, performance.now());
        }
        if (this.selected === id && d.rack !== this.rack) {
            this.select(null);
        }
        this.updateTrace();
        this.redraw();
    }

    /** Lowest free unit for a device of `height` units in `rack` (0 = full). */
    public freeUnit(rack: string, height: number, skip?: string): number {
        const r = this.scene.racks.find((q) => q.id === rack);
        return r === undefined ? 0 : RackGeometry.freeUnit(r, this.scene.devices, height, skip);
    }

    /** Shows another rack (keeps the camera preset, clears the selection). */
    public setRack(id: string): void {
        if (id === this.rack || !this.scene.racks.some((r) => r.id === id)) {
            return;
        }
        this.rack = id;
        this.hover = null;
        this.external = null;
        this.cablesDirty = true;
        this.select(null);
        this.events.emit('rackChange', {rack: id});
        this.setView(this.preset, {animate: false});
    }

    public getRack(): string {
        return this.rack;
    }

    /** Selects a device of the shown rack (null clears). */
    public select(id: string | null): void {
        const next = id !== null && this.byId.get(id)?.rack === this.rack ? id : null;

        if (next === this.selected) {
            return;
        }
        this.selected = next;
        this.updateTrace();
        this.events.emit('selectionChange', {device: next});
        this.redraw();
    }

    public getSelection(): string | null {
        return this.selected;
    }

    /** Emphasis from outside (e.g. a hovered row in the host's port list); null clears. */
    public highlight(target: RackHit | null): void {
        this.external = target === null ? null : {...target};
        this.redraw();
    }

    public setXray(on: boolean): void {
        this.isXray = on;
        this.styleTip();
        this.redraw();
    }

    public setTheme(theme: 'light' | 'dark' | Partial<RackThemeTokens>): void {
        this.theme = RackTheme.resolve(theme);
        this.cablesDirty = true;
        this.styleTip();
        this.redraw();
    }

    /** Flies to a preset view ('angle' = three-quarter, 'front'). */
    public setView(preset: RackViewPreset, options: {animate?: boolean} = {}): void {
        this.preset = preset;
        this.userMoved = false;
        this.setCamera(this.presetCamera(preset), {animate: options.animate !== false});
    }

    public getView(): RackViewPreset | null {
        return this.userMoved ? null : this.preset;
    }

    public resetView(): void {
        this.setView(this.preset);
    }

    public getCamera(): RackCamera {
        return {...this.cam};
    }

    public setCamera(cam: Partial<RackCamera>, options: {animate?: boolean; ms?: number} = {}): void {
        const to = {...this.cam};

        for (const k of Object.keys(cam) as (keyof RackCamera)[]) {
            const v = cam[k];
            if (typeof v === 'number' && Number.isFinite(v)) {
                to[k] = v;
            }
        }
        to.yaw = RackView.clamp(to.yaw, -85, 85);
        to.pitch = RackView.clamp(to.pitch, 1, 80);
        to.distance = RackView.clamp(to.distance, 300, 15000);
        if (options.animate === true) {
            this.fly = {from: {...this.cam}, to, t0: performance.now(), ms: options.ms ?? 700};
        } else {
            this.fly = null;
            this.cam = to;
            this.events.emit('viewChange', this.getCamera());
        }
        this.redraw();
    }

    /** The cabling model (links in ports, paths to the uplink). */
    public getNetwork(): RackNetwork {
        return this.network;
    }

    /** Hops from a device to the uplink, or null. */
    public getPath(device: string): RackHop[] | null {
        return this.network.path(device);
    }

    /** Readable name of a link end ('Core Switch · Port 3', or the external label). */
    public endLabel(end: RackPortRef | RackExternalEnd): string {
        if (!RackNetwork.isPort(end)) {
            return end.label;
        }

        const d = this.byId.get(end.device);

        return `${d?.name ?? end.device} · ${RackView.portName(d, end.port)}`;
    }

    /** Name of a port ('WAN', or 'Port n'). */
    public static portName(d: Readonly<RackDeviceData> | undefined, port: number): string {
        return d?.portNames?.[port] ?? `Port ${port}`;
    }

    public redraw(): void {
        this.loop.request();
    }

    public destroy(): void {
        this.resizeObserver.disconnect();
        this.loop.destroy();
        this.events.clear();
        this.root.remove();
    }

    // ---- model -----------------------------------------------------------------------------------------

    private rebuild(): void {
        this.byId = new Map(this.scene.devices.map((d) => [d.id, d]));
        this.network = new RackNetwork(this.scene.devices, this.scene.links);
        this.cablesDirty = true;
    }

    private updateTrace(): void {
        this.trace = {links: new Set(), devices: new Set()};

        const path = this.selected === null ? null : this.network.path(this.selected);

        for (const h of path ?? []) {
            this.trace.devices.add(h.device);
            if (h.link !== null) {
                this.trace.links.add(h.link);
            }
        }
    }

    private rackData(): RackData | undefined {
        return this.scene.racks.find((r) => r.id === this.rack);
    }

    private slideOf(id: string, now: number): number {
        const t0 = this.slides.get(id);

        if (t0 === undefined) {
            return 0;
        }

        const t = RackView.clamp((now - t0) / 750, 0, 1);

        return -620 * (1 - RackView.ease(t));
    }

    private drawDevices(now: number): RackDrawDevice[] {
        const r = this.rackData();

        if (r === undefined) {
            return [];
        }

        const out: RackDrawDevice[] = [];

        for (const d of this.scene.devices) {
            if (d.rack !== r.id) {
                continue;
            }

            const shelf = d.on !== undefined ? this.byId.get(d.on) : undefined;

            if (d.on !== undefined && shelf?.rack !== r.id) {
                continue;
            }

            const box = RackGeometry.deviceBox(r, d, shelf, this.slideOf(d.id, now));
            const used = new Map<number, {poe: number; flagged: boolean}>();
            const ports = RackGeometry.ports(d, box);

            for (const p of ports) {
                const id = this.network.linkAt(d.id, p.n);
                const l = id === null ? undefined : this.network.link(id);

                if (l !== undefined) {
                    used.set(p.n, {poe: l.poe ?? 0, flagged: l.flagged === true});
                }
            }
            out.push({device: d, box, ports, look: this.looks[d.look ?? 'appliance'] ?? this.looks.appliance, used});
        }

        return out;
    }

    private buildCables(devs: ReadonlyArray<RackDrawDevice>): void {
        const r = this.rackData();

        this.cables = [];
        if (r === undefined) {
            return;
        }

        const m = RackGeometry.dims(r), at = new Map(devs.map((d) => [d.device.id, d]));
        const portOf = (e: RackPortRef | RackExternalEnd): {dev: RackDrawDevice; p: RackDrawDevice['ports'][number]} | null => {
            if (!RackNetwork.isPort(e)) {
                return null;
            }

            const dev = at.get(e.device), p = dev?.ports[e.port - 1];

            return dev !== undefined && p !== undefined ? {dev, p} : null;
        };

        for (const l of this.scene.links) {
            const id = RackNetwork.linkId(l), pa = portOf(l.a), pb = portOf(l.b);

            if (pa === null && pb === null) {
                continue;
            }

            const h = RackGeometry.hash(id), h2 = RackGeometry.hash(`${id}#`);
            const out = (q: {p: {x: number; y: number; z: number}} | null): RackVec | null =>
                q === null ? null : [q.p.x, q.p.y - RackGeometry.PLUG, q.p.z];
            const qa = out(pa), qb = out(pb);
            const ctrl = qa !== null && qb !== null ? RackGeometry.routeBetween(qa, qb, h, h2)
                : RackGeometry.routeOut((qa ?? qb)!, m.top, h, h2);
            const pts = RackGeometry.spline(ctrl), cum = RackGeometry.cumulative(pts);
            // traffic flows away from the uplink: from the end nearer to it
            const da = this.network.distance(l.a.device), db = RackNetwork.isPort(l.b) ? this.network.distance(l.b.device) : Infinity;
            const startIsA = da <= db, firstIsA = qa !== null;

            this.cables.push({
                id, link: l, pts, cum, length: cum[cum.length - 1] ?? 0, dir: startIsA === firstIsA ? 1 : -1,
                color: l.color ?? this.theme.cables[l.kind ?? 'data'] ?? this.theme.cables.data ?? '#2f6fd6',
                width: l.kind === 'fiber' ? 3.6 : 5.4,
                plugs: [pa?.p, pb?.p].filter((p): p is NonNullable<typeof p> => p !== undefined),
                speed: 120 + h * 110
            });
        }
        this.cablesDirty = false;
    }

    // ---- roles -----------------------------------------------------------------------------------------

    private deviceRole(id: string): RackRole {
        for (const t of [this.hover, this.external]) {
            if (t !== null && t.device === id && t.kind !== 'cable') {
                return 'hot';
            }
        }
        if (id === this.selected || (this.isXray && this.trace.devices.has(id))) {
            return 'hot';
        }

        return 'normal';
    }

    private cableRole(id: string): RackRole {
        for (const t of [this.hover, this.external]) {
            if (t === null) {
                continue;
            }
            if (t.link === id) {
                return 'hot';
            }
            if (t.kind === 'port' && t.device !== undefined && t.port !== undefined && this.network.linkAt(t.device, t.port) === id) {
                return 'hot';
            }
            if (t.kind === 'device' && t.device !== undefined && this.network.touches(id, t.device)) {
                return 'hot';
            }
        }
        if (this.selected !== null) {
            return this.network.touches(id, this.selected) || (this.isXray && this.trace.links.has(id)) ? 'hot' : 'dim';
        }

        return 'normal';
    }

    // ---- frame -----------------------------------------------------------------------------------------

    private frame(now: number): boolean {
        if (this.width <= 0 || this.height <= 0) {
            return false;
        }

        let more = this.isXray;

        if (this.fly !== null) {
            const t = RackView.clamp((now - this.fly.t0) / this.fly.ms, 0, 1);
            const a = this.fly.from, b = this.fly.to;

            this.cam = {...HoloGeometry.lerp(a, b, t), tz: a.tz + (b.tz - a.tz) * RackView.ease(t)};
            if (t >= 1) {
                this.fly = null;
            } else {
                more = true;
            }
            this.events.emit('viewChange', this.getCamera());
        }
        for (const [id, t0] of this.slides) {
            if (now - t0 > 760) {
                this.slides.delete(id);
                this.cablesDirty = true;
            } else {
                more = true;
            }
        }

        const r = this.rackData(), dpr = window.devicePixelRatio || 1, ctx = this.ctx;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (r === undefined) {
            ctx.fillStyle = this.theme.backgroundBottom;
            ctx.fillRect(0, 0, this.width, this.height);
            return false;
        }

        const devs = this.drawDevices(now);

        if (this.cablesDirty || this.slides.size > 0) {
            this.buildCables(devs);
        }
        this.hits = this.renderer.render({
            ctx, width: this.width, height: this.height, dpr, camera: this.cam, fov: this.fov, rack: r,
            devices: devs, cables: this.cables, theme: this.theme, xray: this.isXray, time: now,
            deviceRole: (id) => this.deviceRole(id),
            cableRole: (id) => this.cableRole(id),
            ringPort: [this.hover, this.external].map((t) => t?.kind === 'port' && t.device !== undefined && t.port !== undefined
                ? {device: t.device, port: t.port} : null).find((t) => t !== null) ?? null
        });

        return more;
    }

    private presetCamera(name: RackViewPreset): RackCamera {
        const r = this.rackData();
        const m = r === undefined ? {H: 1200, W: 600, D: 800} : RackGeometry.dims(r);
        const tan = Math.tan(this.fov * Math.PI / 360), aspect = this.width / Math.max(1, this.height) || 1.6;
        const half = Math.max(m.H * 0.58, (m.W * 0.5 + 230) / aspect);
        const front = name === 'front';

        return {yaw: front ? 0 : 28, pitch: front ? 3 : 13, distance: half / tan + m.D * (front ? 0.15 : 0.45),
            tx: 0, ty: m.D * 0.4, tz: m.H * 0.5};
    }

    private resize(): void {
        const rect = this.root.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;

        this.width = rect.width;
        this.height = rect.height;
        this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
        this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
        if (!this.userMoved && this.fly === null) {
            this.cam = this.presetCamera(this.preset);
        }
        this.redraw();
    }

    // ---- picking + pointer -----------------------------------------------------------------------------

    /** What is under a point (CSS px relative to the view). */
    public hitAt(x: number, y: number): RackHit | null {
        for (let i = this.hits.cables.length - 1; i >= 0; i--) {
            const c = this.hits.cables[i]!, tol = Math.max(3, c.width * 0.5 + 2);

            if (c.runs.some((r) => HoloGeometry.polylineDistance(x, y, r) < tol)) {
                return {kind: 'cable', link: c.id};
            }
        }
        for (let i = this.hits.devices.length - 1; i >= 0; i--) {
            const h = this.hits.devices[i]!;

            if (!h.faces.some((f) => HoloGeometry.inPolygon(x, y, f))) {
                continue;
            }

            const port = h.ports.find((p) => HoloGeometry.inPolygon(x, y, p.pts));

            return port !== undefined ? {kind: 'port', device: h.id, port: port.n} : {kind: 'device', device: h.id};
        }

        return null;
    }

    private bindPointer(): void {
        const cv = this.canvas;
        const local = (e: MouseEvent): {x: number; y: number} => {
            const r = this.root.getBoundingClientRect();
            return {x: e.clientX - r.left, y: e.clientY - r.top};
        };

        cv.addEventListener('contextmenu', (e) => e.preventDefault());
        cv.addEventListener('pointerdown', (e) => {
            const {x, y} = local(e);
            this.drag = {x, y, sx: x, sy: y, id: e.pointerId, pan: e.button === 2 || e.shiftKey, moved: false};
            this.fly = null;
        });
        cv.addEventListener('pointermove', (e) => {
            const {x, y} = local(e), d = this.drag;

            if (d !== null && d.id === e.pointerId) {
                if (!d.moved && Math.hypot(x - d.sx, y - d.sy) > 3) {
                    d.moved = true;
                    cv.setPointerCapture?.(e.pointerId);
                    this.showTip(null, 0, 0);
                }
                if (d.moved) {
                    this.dragBy(x - d.x, y - d.y, d.pan);
                    d.x = x;
                    d.y = y;
                    return;
                }
            }
            this.setHover(this.hitAt(x, y), x, y);
        });
        cv.addEventListener('pointerup', (e) => {
            const d = this.drag;

            if (d === null || d.id !== e.pointerId) {
                return;
            }
            this.drag = null;
            if (!d.moved) {
                const {x, y} = local(e);
                this.clickAt(this.hitAt(x, y));
            }
        });
        cv.addEventListener('pointercancel', () => {
            this.drag = null;
        });
        cv.addEventListener('pointerleave', () => {
            if (this.drag === null) {
                this.setHover(null, 0, 0);
            }
        });
        cv.addEventListener('wheel', (e) => {
            e.preventDefault();
            this.fly = null;
            this.userMoved = true;
            this.cam.distance = RackView.clamp(this.cam.distance * Math.exp(e.deltaY * 0.0012), 300, 15000);
            this.events.emit('viewChange', this.getCamera());
            this.redraw();
        }, {passive: false});
        cv.addEventListener('dblclick', () => this.resetView());
    }

    private dragBy(dx: number, dy: number, pan: boolean): void {
        if (pan) {
            const f = HoloGeometry.frame(this.cam, this.width, this.height, this.fov), s = this.cam.distance / f.focal;

            this.cam.tx -= dx * s * f.right[0];
            this.cam.ty -= dx * s * f.right[1];
            this.cam.tz = RackView.clamp(this.cam.tz + dy * s, -200, 4000);
        } else {
            this.cam.yaw = RackView.clamp(this.cam.yaw - dx * 0.35, -85, 85);
            this.cam.pitch = RackView.clamp(this.cam.pitch + dy * 0.25, 1, 80);
        }
        this.userMoved = true;
        this.events.emit('viewChange', this.getCamera());
        this.redraw();
    }

    private setHover(hit: RackHit | null, x: number, y: number): void {
        const same = (a: RackHit | null, b: RackHit | null): boolean =>
            a === b || (a !== null && b !== null && a.kind === b.kind && a.device === b.device && a.port === b.port && a.link === b.link);

        this.canvas.style.cursor = hit === null ? 'grab' : 'pointer';
        if (!same(hit, this.hover)) {
            this.hover = hit;
            this.events.emit('hover', hit === null ? null : {...hit});
            this.redraw();
        }
        this.showTip(hit, x, y);
    }

    private clickAt(hit: RackHit | null): void {
        this.events.emit('click', hit === null ? null : {...hit});
        if (!this.selectOnClick) {
            return;
        }
        if (hit === null) {
            this.select(null);
        } else if (hit.kind === 'cable' && hit.link !== undefined) {
            const l = this.network.link(hit.link);
            const ends = l === undefined ? [] : [l.a, l.b].filter(RackNetwork.isPort).map((p) => p.device)
                .filter((id) => this.byId.get(id)?.rack === this.rack);

            if (ends.length) {
                this.select(ends.find((id) => id !== this.selected) ?? ends[0]!);
            }
        } else if (hit.device !== undefined) {
            this.select(hit.kind === 'device' && hit.device === this.selected ? null : hit.device);
        }
    }

    // ---- tooltip ---------------------------------------------------------------------------------------

    private styleTip(): void {
        const t = this.theme;

        this.tip.style.cssText = `${RackView.DEFAULT_TIP};background:${t.tooltipBackground};color:${t.tooltipText}`;
    }

    private showTip(hit: RackHit | null, x: number, y: number): void {
        const text = hit === null || this.tooltip === false ? null
            : typeof this.tooltip === 'function' ? this.tooltip({...hit}, this) : this.tipText(hit);

        if (text === null || text === '') {
            this.tip.style.display = 'none';
            return;
        }
        this.tip.textContent = text;
        this.tip.style.display = 'block';
        this.tip.style.left = `${RackView.clamp(x + 14, 6, this.width - this.tip.offsetWidth - 6)}px`;
        this.tip.style.top = `${RackView.clamp(y + 16, 6, this.height - this.tip.offsetHeight - 6)}px`;
    }

    /** The built-in tooltip text. */
    private tipText(hit: RackHit): string {
        if (hit.kind === 'cable' && hit.link !== undefined) {
            const l = this.network.link(hit.link);

            if (l === undefined) {
                return '';
            }

            return `${this.endLabel(l.a)}\n↔ ${this.endLabel(l.b)}${l.poe ? `\nPoE ${l.poe.toFixed(1)} W` : ''}${l.flagged ? '\n⚑ flagged' : ''}`;
        }

        const d = hit.device === undefined ? undefined : this.byId.get(hit.device);

        if (d === undefined) {
            return '';
        }
        if (hit.kind === 'port' && hit.port !== undefined) {
            const id = this.network.linkAt(d.id, hit.port), o = id === null ? null : this.network.otherEnd(id, d.id, hit.port);

            return `${d.name ?? d.id} · ${RackView.portName(d, hit.port)}\n${o === null ? 'free' : `→ ${this.endLabel(o)}`}`;
        }

        const shelf = d.on !== undefined ? this.byId.get(d.on) : undefined;
        const lo = shelf?.u ?? d.u ?? 1, hi = lo + (shelf?.height ?? d.height ?? 1) - 1;

        return `${d.name ?? d.id}\n${lo === hi ? `U${lo}` : `U${lo}–U${hi}`}`;
    }

    // ---- helpers ---------------------------------------------------------------------------------------

    private static copyDevice(d: RackDeviceData): RackDeviceData {
        return {
            ...d,
            ports: d.ports?.map((p) => ({...p})),
            portNames: d.portNames === undefined ? undefined : {...d.portNames},
            x: d.x === undefined ? undefined : [d.x[0], d.x[1]]
        };
    }

    private static copyScene(s: RackScene): RackScene {
        return {
            racks: s.racks.map((r) => ({...r})),
            devices: s.devices.map((d) => RackView.copyDevice(d)),
            links: s.links.map((l) => ({...l, a: {...l.a}, b: {...l.b}}))
        };
    }

    private static clamp(v: number, a: number, b: number): number {
        return Math.max(a, Math.min(b, v));
    }

    private static ease(t: number): number {
        return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    }

}
