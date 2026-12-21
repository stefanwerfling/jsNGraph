import { ChartSurface } from '../chart/ChartSurface';
import { RackGeometry, RackFaceSide, RackVec } from '../rack/RackGeometry';
import { Color } from '../util/Color';
import { Camera3D, Camera3DFrame, Camera3DState } from '../view/Camera3D';
import { Camera3DControls } from '../view/Camera3DControls';
import { OfficeGrid, OfficeLayout, OfficePartBox } from './OfficeLayout';
import { OfficeBox, OfficeDesk, OfficePart, OfficePlan, OfficePoint } from './OfficeTypes';

/** Who sits at a desk (or walks): drawn as a figure in `color` with `initials` on the head. */
export interface OfficeOccupant {
    id: string;
    name: string;
    color: string;
    initials?: string;
    /** Second line of the name pill (team, role). */
    sub?: string;
}

export interface OfficeThemeTokens {
    background: string;
    floor: string;
    floorSide: string;
    grid: string;
    room: string;
    wall: string;
    desk: string;
    leg: string;
    monitor: string;
    screen: string;
    chair: string;
    prop: string;
    plant: string;
    edge: string;
    text: string;
    muted: string;
    pill: string;
    pillText: string;
    select: string;
    shadow: string;
}

export interface OfficeFloorOptions {
    plan?: OfficePlan;
    theme?: 'dark' | 'light' | Partial<OfficeThemeTokens>;
    /** Home view (degrees). */
    view?: {yaw?: number; pitch?: number};
    fov?: number;
    /** Free space (px) the fit keeps around the floor, e.g. for overlay panels. */
    padding?: {top?: number; right?: number; bottom?: number; left?: number};
    /** Walking speed in m/s (default 2.4 — a brisk demo pace). */
    walkSpeed?: number;
    /** Name pills: 'auto' = hovered / selected / walking / just seated / highlighted, 'all', 'none'. */
    labels?: 'auto' | 'all' | 'none';
    /** Click selects a desk (default true). */
    selectOnClick?: boolean;
}

export interface OfficeDeskHit {
    desk: string;
    occupant: OfficeOccupant | null;
    x: number;
    y: number;
}

export interface OfficeFloorEvents extends Record<string, unknown> {
    deskHover: OfficeDeskHit | null;
    deskClick: OfficeDeskHit;
    zoneClick: {zone: string; x: number; y: number};
    roomClick: {room: string; x: number; y: number};
    backgroundClick: {x: number; y: number};
    select: string | null;
    /** A walk reached its end. */
    arrive: {id: string; desk: string | null};
    viewChange: Camera3DState;
}

export interface OfficeWalkOptions {
    /** Start: a desk id or a floor point (default the entrance). */
    from?: string | OfficePoint;
    /** End: a desk id (the walker sits down there) or a floor point. */
    to: string | OfficePoint;
    /** Speed factor on top of `walkSpeed`. */
    speed?: number;
    /** Leave the old desk empty as the walk starts (default true when `from` is a desk). */
    vacate?: boolean;
}

interface Walker {
    id: string;
    occ: OfficeOccupant;
    path: OfficePoint[];
    length: number;
    start: number;
    speed: number;
    desk: string | null;
    resolve: () => void;
}

interface DeskAnim {
    kind: 'fill' | 'leave';
    start: number;
    occ: OfficeOccupant;
}

interface Item {
    box: OfficeBox;
    part: OfficePart | 'person' | 'walker';
    desk?: OfficeDesk;
    deskIndex?: number;
    walker?: Walker;
    color?: string;
}

/**
 * An office floor in 3D on one canvas (`Camera3D`, z up, metres): a floor slab
 * with tinted team zones and their names printed on the floor, desks (panel
 * legs, top, monitor, chair) whose screen lights up in the sitter's colour,
 * cut-away walls around rooms with tables, props, and a badge reader at the
 * entrance. People are figures with initials; `walk` sends one along an A*
 * route that keeps clear of desks and walls and seats them on arrival (a light
 * column and ring as the desk fills). Hover / click desks, zones and rooms,
 * `highlight`, `select`, `focus` (fly), orbit / pan / wheel through
 * `Camera3DControls`. The host keeps the roster and calls `setOccupant`.
 */
export class OfficeFloor extends ChartSurface<OfficeFloorEvents> {

    private static readonly DARK: OfficeThemeTokens = {
        background: '#0c1018', floor: '#1a2130', floorSide: '#111722', grid: 'rgba(160,180,220,0.07)', room: 'rgba(150,170,210,0.06)',
        wall: '#2a3447', desk: '#d9dee8', leg: '#4a5263', monitor: '#1b1f27', screen: '#2a3140', chair: '#3a4356', prop: '#5b6478',
        plant: '#3f9c6b', edge: 'rgba(0,0,0,0.35)', text: '#c9d3e6', muted: '#7d8aa3', pill: 'rgba(14,18,28,0.88)', pillText: '#eef2fa',
        select: '#ffffff', shadow: 'rgba(0,0,0,0.35)'
    };

    private static readonly LIGHT: OfficeThemeTokens = {
        background: '#eef1f6', floor: '#ffffff', floorSide: '#d3d9e4', grid: 'rgba(40,60,100,0.07)', room: 'rgba(60,80,120,0.05)',
        wall: '#c9d1de', desk: '#f4f1ea', leg: '#9aa3b3', monitor: '#2b3038', screen: '#3a414d', chair: '#7f8899', prop: '#aab3c2',
        plant: '#4caf7d', edge: 'rgba(30,40,60,0.22)', text: '#2a3346', muted: '#7a8598', pill: 'rgba(255,255,255,0.94)', pillText: '#1c2434',
        select: '#1d4ed8', shadow: 'rgba(30,40,70,0.16)'
    };

    private readonly camera: Camera3D;
    private readonly controls: Camera3DControls;
    private readonly opts: {view: {yaw: number; pitch: number}; fov: number; padding: {top: number; right: number; bottom: number; left: number};
        walkSpeed: number; labels: 'auto' | 'all' | 'none'; selectOnClick: boolean};
    private look: OfficeThemeTokens;
    private plan: OfficePlan = {width: 10, depth: 10, desks: [], entrance: {x: 5, y: 0.5}};
    private grid: OfficeGrid | null = null;
    private deskIndex = new Map<string, number>();
    private deskParts: OfficePartBox[][] = [];
    private staticItems: Item[] = [];
    private seats = new Map<string, OfficeOccupant>();
    private anims = new Map<string, DeskAnim>();
    private walkers = new Map<string, Walker>();
    private hoverDesk: string | null = null;
    private selected: string | null = null;
    private highlighted: Set<string> | null = null;
    private readerPulse: {start: number; color: string} | null = null;
    private clock = 0;
    private lastTime: number | null = null;
    private pausedFlag = false;
    private userMoved = false;
    private lastSize = '';
    private homeState: Camera3DState = {yaw: 24, pitch: 46, distance: 40, tx: 0, ty: 0, tz: 0};
    private order: number[] = [];
    private orderKey = '';
    private shades = new Map<string, string>();
    private lastFrame: Camera3DFrame | null = null;

    public constructor(container: HTMLElement, options: OfficeFloorOptions = {}) {
        super(container, {background: 'rgba(0,0,0,0)'});
        this.look = OfficeFloor.resolveTheme(options.theme);
        this.opts = {
            view: {yaw: options.view?.yaw ?? 24, pitch: options.view?.pitch ?? 46},
            fov: options.fov ?? 30,
            padding: {top: 0, right: 0, bottom: 0, left: 0, ...options.padding},
            walkSpeed: options.walkSpeed ?? 2.4,
            labels: options.labels ?? 'auto',
            selectOnClick: options.selectOnClick ?? true
        };
        this.root.style.background = this.look.background;
        this.camera = new Camera3D({...this.homeState}, {up: 'z', fov: this.opts.fov, limits: {pitch: [8, 89], distance: [3, 400]}});
        this.controls = new Camera3DControls(this.canvas, this.camera, {pan: 'ground', home: null});
        this.controls.on('change', this.onCameraChange);
        this.controls.on('release', this.onRelease);
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.canvas.addEventListener('dblclick', this.onDblClick);
        this.canvas.style.cursor = 'grab';
        if (options.plan) {
            this.setPlan(options.plan);
        }
    }

    // ── data ──

    public setPlan(plan: OfficePlan): this {
        this.plan = OfficeFloor.copyPlan(plan);
        this.grid = null;
        this.deskIndex = new Map(this.plan.desks.map((d, i) => [d.id, i]));
        this.deskParts = this.plan.desks.map((d) => OfficeLayout.deskBoxes(d));
        for (const id of [...this.seats.keys()]) {
            if (!this.deskIndex.has(id)) {
                this.seats.delete(id);
            }
        }
        this.buildStatic();
        this.lastSize = '';
        this.redraw();

        return this;
    }

    public getPlan(): OfficePlan {
        return OfficeFloor.copyPlan(this.plan);
    }

    /** Puts someone at a desk (null empties it); `animate` plays the fill / leave effect. */
    public setOccupant(desk: string, occupant: OfficeOccupant | null, options: {animate?: boolean} = {}): this {
        if (!this.deskIndex.has(desk)) {
            return this;
        }

        const before = this.seats.get(desk);

        if (occupant === null) {
            this.seats.delete(desk);
            if (options.animate && before) {
                this.anims.set(desk, {kind: 'leave', start: this.clock, occ: before});
            }
        } else {
            this.seats.set(desk, {...occupant});
            if (options.animate) {
                this.anims.set(desk, {kind: 'fill', start: this.clock, occ: {...occupant}});
            }
        }
        this.orderKey = '';
        this.redraw();

        return this;
    }

    /** Replaces every occupant at once (no animation). */
    public setOccupants(seats: Readonly<Record<string, OfficeOccupant>> | ReadonlyMap<string, OfficeOccupant>): this {
        this.seats.clear();
        this.anims.clear();

        const entries = seats instanceof Map ? [...seats.entries()] : Object.entries(seats as Record<string, OfficeOccupant>);

        for (const [desk, occ] of entries) {
            if (this.deskIndex.has(desk)) {
                this.seats.set(desk, {...occ});
            }
        }
        this.orderKey = '';
        this.redraw();

        return this;
    }

    public getOccupant(desk: string): OfficeOccupant | null {
        const o = this.seats.get(desk);

        return o ? {...o} : null;
    }

    /** Desk a person (occupant id) sits at, or null. */
    public deskOf(occupantId: string): string | null {
        for (const [desk, o] of this.seats) {
            if (o.id === occupantId) {
                return desk;
            }
        }

        return null;
    }

    /**
     * Sends someone along a walking route and, when `to` is a desk, seats them
     * there on arrival. Resolves when they arrive (or the walk is replaced).
     */
    public walk(occupant: OfficeOccupant, options: OfficeWalkOptions): Promise<void> {
        const from = this.pointOfTarget(options.from ?? this.plan.entrance, true);
        const to = this.pointOfTarget(options.to, true);
        const desk = typeof options.to === 'string' && this.deskIndex.has(options.to) ? options.to : null;

        if (typeof options.from === 'string' && (options.vacate ?? true) && this.seats.get(options.from)?.id === occupant.id) {
            this.seats.delete(options.from);
            this.orderKey = '';
        }
        this.walkers.get(occupant.id)?.resolve();

        const path = this.getRoute(from, to);

        return new Promise<void>((resolve) => {
            this.walkers.set(occupant.id, {id: occupant.id, occ: {...occupant}, path, length: OfficeLayout.pathLength(path), start: this.clock,
                speed: this.opts.walkSpeed * (options.speed ?? 1), desk, resolve});
            this.redraw();
        });
    }

    /** True while someone walks. */
    public get walking(): boolean {
        return this.walkers.size > 0;
    }

    /** Walking route between two floor points (corner points, both ends included). */
    public getRoute(from: OfficePoint, to: OfficePoint): OfficePoint[] {
        if (this.grid === null) {
            this.grid = OfficeLayout.grid(this.plan);
        }

        return OfficeLayout.route(this.grid, from, to);
    }

    /** Flashes the badge reader (green for in, any colour for other outcomes). */
    public pulseReader(color = '#34d399'): this {
        this.readerPulse = {start: this.clock, color};
        this.redraw();

        return this;
    }

    // ── selection, view ──

    public select(desk: string | null): this {
        if (desk !== null && !this.deskIndex.has(desk)) {
            return this;
        }
        if (desk !== this.selected) {
            this.selected = desk;
            this.events.emit('select', desk);
            this.redraw();
        }

        return this;
    }

    public getSelection(): string | null {
        return this.selected;
    }

    /** Keeps these desk / zone / room / occupant ids at full strength and fades the rest; null clears. */
    public highlight(ids: readonly string[] | null): this {
        this.highlighted = ids === null ? null : new Set(ids);
        this.redraw();

        return this;
    }

    /** Fly to a desk, a zone or a room ('all' = home). */
    public focus(id: string, ms = 800): this {
        if (id === 'all') {
            return this.resetView(ms);
        }

        this.syncViewport();

        const d = this.plan.desks.find((x) => x.id === id);
        const area = [...(this.plan.zones ?? []), ...(this.plan.rooms ?? [])].find((x) => x.id === id);
        const cur = this.camera.getState();

        if (d) {
            this.userMoved = true;
            this.camera.flyTo({tx: d.x, ty: d.y, tz: 0.6, distance: 9, pitch: Math.max(30, Math.min(cur.pitch, 50)), yaw: cur.yaw}, ms);
        } else if (area) {
            const r = Math.hypot(area.w, area.h) / 2;

            this.userMoved = true;
            this.camera.flyTo({tx: area.x + area.w / 2, ty: area.y + area.h / 2, tz: 0, distance: Math.max(10, this.camera.fitDistance(r, 1.35)),
                pitch: Math.max(36, cur.pitch), yaw: cur.yaw}, ms);
        }
        this.redraw();

        return this;
    }

    public resetView(ms = 800): this {
        this.userMoved = false;
        this.camera.flyTo({...this.homeState}, ms);
        this.redraw();

        return this;
    }

    public getView(): Camera3DState {
        return this.camera.getState();
    }

    public setView(state: Partial<Camera3DState>, ms = 0): this {
        this.userMoved = true;
        if (ms > 0) {
            this.camera.flyTo(state, ms);
        } else {
            this.camera.setState(state);
        }
        this.redraw();

        return this;
    }

    public setPadding(padding: {top?: number; right?: number; bottom?: number; left?: number}): this {
        this.opts.padding = {...this.opts.padding, ...padding};
        this.lastSize = '';
        this.redraw();

        return this;
    }

    public setLabels(mode: 'auto' | 'all' | 'none'): this {
        this.opts.labels = mode;
        this.redraw();

        return this;
    }

    /** Screen position (CSS px) of a desk's sitter head / a floor point; null when behind the camera. */
    public deskPoint(desk: string): {x: number; y: number} | null {
        const d = this.plan.desks[this.deskIndex.get(desk) ?? -1];

        if (!d) {
            return null;
        }

        const s = OfficeLayout.seat(d);
        const p = this.camera.frame().project(s.x, s.y, 1.5);

        return p.depth > 0 ? {x: p.x, y: p.y} : null;
    }

    public get paused(): boolean {
        return this.pausedFlag;
    }

    /** Freezes walks and effects (the camera still moves). */
    public setPaused(on: boolean): this {
        this.pausedFlag = on;
        this.redraw();

        return this;
    }

    /** Moves the animation clock forward (tests, pre-warming a still picture). */
    public advance(seconds: number): this {
        this.clock += Math.max(0, seconds);
        this.settleWalkers();
        this.redraw();

        return this;
    }

    public setTheme(theme: 'dark' | 'light' | Partial<OfficeThemeTokens>): void {
        this.look = OfficeFloor.resolveTheme(theme);
        this.root.style.background = this.look.background;
        this.shades.clear();
        this.redraw();
    }

    public destroy(): void {
        for (const w of this.walkers.values()) {
            w.resolve();
        }
        this.walkers.clear();
        this.controls.destroy();
        this.canvas.removeEventListener('pointermove', this.onMove);
        this.canvas.removeEventListener('pointerleave', this.onLeave);
        this.canvas.removeEventListener('dblclick', this.onDblClick);
        super.destroy();
    }

    /** Theme tokens for 'dark' / 'light' / a partial override of dark. */
    public static resolveTheme(theme: 'dark' | 'light' | Partial<OfficeThemeTokens> | undefined): OfficeThemeTokens {
        if (theme === 'light') {
            return {...OfficeFloor.LIGHT};
        }
        if (theme === undefined || theme === 'dark') {
            return {...OfficeFloor.DARK};
        }

        return {...OfficeFloor.DARK, ...theme};
    }

    // ── frame ──

    protected draw(ctx: CanvasRenderingContext2D, timeMs: number): boolean {
        this.syncViewport();

        const dt = this.lastTime === null ? 0 : Math.max(0, Math.min(0.1, (timeMs - this.lastTime) / 1000));

        this.lastTime = timeMs;
        if (!this.pausedFlag) {
            this.clock += dt;
        }
        this.settleWalkers();

        const moving = this.camera.step(timeMs);
        const f = this.camera.frame();

        this.lastFrame = f;
        this.paintFloor(ctx, f);
        this.paintItems(ctx, f);
        this.paintEffects(ctx, f);
        this.paintLabels(ctx, f);

        for (const [id, a] of this.anims) {
            if (this.clock - a.start > 2.6) {
                this.anims.delete(id);
            }
        }
        if (this.readerPulse && this.clock - this.readerPulse.start > 1.2) {
            this.readerPulse = null;
        }

        const animating = this.walkers.size > 0 || this.anims.size > 0 || this.readerPulse !== null;

        if (!animating) {
            this.lastTime = null;
        }

        return moving || (animating && !this.pausedFlag);
    }

    private syncViewport(): void {
        const pad = this.opts.padding;
        const key = `${this.width}x${this.height}|${pad.top},${pad.right},${pad.bottom},${pad.left}`;

        if (key === this.lastSize || this.width <= 0 || this.height <= 0) {
            return;
        }
        this.lastSize = key;

        const fit = OfficeFloor.fitView(this.plan, this.opts.view, this.opts.fov, this.width, this.height, pad);

        this.camera.setViewport(this.width, this.height, {cx: fit.cx, cy: fit.cy});
        this.homeState = fit.state;
        if (!this.userMoved) {
            this.camera.setState(this.homeState);
        }
    }

    /**
     * Home pose that fits the floor (corners and wall tops) into the padded
     * viewport: the distance is scaled until the projected box fills it, then
     * the target's screen point is shifted so the box sits in the middle.
     */
    public static fitView(plan: Readonly<OfficePlan>, view: {yaw: number; pitch: number}, fov: number, width: number, height: number,
        pad: {top: number; right: number; bottom: number; left: number}): {state: Camera3DState; cx: number; cy: number} {
        const iw = Math.max(40, width - pad.left - pad.right), ih = Math.max(40, height - pad.top - pad.bottom);
        const W = plan.width, D = plan.depth, H = plan.wallHeight ?? 1.1;
        const corners: RackVec[] = [];

        for (const x of [0, W]) {
            for (const y of [0, D]) {
                corners.push([x, y, -0.25], [x, y, H + 0.6]);
            }
        }

        const cam = new Camera3D({}, {up: 'z', fov});
        let cx = pad.left + iw / 2, cy = pad.top + ih / 2;
        let state: Camera3DState = {yaw: view.yaw, pitch: view.pitch, distance: cam.fitDistance(Math.hypot(W, D) / 2, 0.9), tx: W / 2, ty: D / 2, tz: 0};

        for (let i = 0; i < 6; i++) {
            cam.setViewport(width, height, {cx, cy});

            const f = cam.frameOf(state);
            const pts = corners.map((c) => f.project(c[0], c[1], c[2]));
            const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x));
            const y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));
            const s = Math.max((x1 - x0) / (iw * 0.94), (y1 - y0) / (ih * 0.92));

            state = {...state, distance: Math.max(4, state.distance * (Number.isFinite(s) && s > 0 ? s : 1))};
            cx += pad.left + iw / 2 - (x0 + x1) / 2;
            cy += pad.top + ih / 2 - (y0 + y1) / 2;
        }

        return {state, cx, cy};
    }

    private buildStatic(): void {
        const items: Item[] = [];
        const h = this.plan.wallHeight ?? 1.1;

        for (const room of this.plan.rooms ?? []) {
            for (const w of OfficeLayout.walls(room, h)) {
                items.push({box: w.box, part: 'wall'});
            }
            for (const p of OfficeLayout.roomFurniture(room)) {
                items.push({box: p.box, part: p.part});
            }
        }
        for (const p of this.plan.props ?? []) {
            items.push({box: OfficeLayout.propBox(p), part: 'prop', color: p.kind});
        }

        const r = this.plan.reader ?? {x: this.plan.entrance.x + 1.1, y: this.plan.entrance.y + 0.4};

        items.push({box: {x0: r.x - 0.09, x1: r.x + 0.09, y0: r.y - 0.06, y1: r.y + 0.06, z0: 0, z1: 1.25}, part: 'reader'});
        this.plan.desks.forEach((d, i) => {
            for (const p of this.deskParts[i]!) {
                items.push({box: p.box, part: p.part, desk: d, deskIndex: i});
            }
        });
        this.staticItems = items;
        this.orderKey = '';
    }

    private items(): Item[] {
        const out = this.staticItems.slice();

        this.plan.desks.forEach((d, i) => {
            if (this.seats.has(d.id) || this.anims.get(d.id)?.kind === 'leave') {
                const s = OfficeLayout.seat(d), v = OfficeLayout.facingVector(d.facing);
                const cx = s.x + v.x * 0.03, cy = s.y + v.y * 0.03;

                out.push({box: {x0: cx - 0.2, x1: cx + 0.2, y0: cy - 0.19, y1: cy + 0.19, z0: 0.47, z1: 1.45}, part: 'person', desk: d, deskIndex: i});
            }
        });
        for (const w of this.walkers.values()) {
            const p = this.walkerPos(w);

            out.push({box: {x0: p.x - 0.2, x1: p.x + 0.2, y0: p.y - 0.2, y1: p.y + 0.2, z0: 0, z1: 1.8}, part: 'walker', walker: w});
        }

        return out;
    }

    private paintFloor(ctx: CanvasRenderingContext2D, f: Camera3DFrame): void {
        const L = this.look, W = this.plan.width, D = this.plan.depth;
        const slab: OfficeBox = {x0: 0, x1: W, y0: 0, y1: D, z0: -0.25, z1: 0};
        const eye = f.eyeWorld as RackVec;

        for (const face of RackGeometry.faces(slab, eye)) {
            this.poly(ctx, f, face.pts, face.side === 'top' ? L.floor : this.shade(L.floorSide, face.side), null);
        }

        // grid every metre
        ctx.save();
        ctx.strokeStyle = L.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = 1; x < W; x++) {
            this.line(ctx, f, x, 0, x, D);
        }
        for (let y = 1; y < D; y++) {
            this.line(ctx, f, 0, y, W, y);
        }
        ctx.stroke();
        ctx.restore();

        // zones
        for (const z of this.plan.zones ?? []) {
            const dim = this.dimmed(z.id, z.team);
            const pts: RackVec[] = [[z.x, z.y, 0], [z.x + z.w, z.y, 0], [z.x + z.w, z.y + z.h, 0], [z.x, z.y + z.h, 0]];

            ctx.globalAlpha = dim ? 0.35 : 1;
            this.poly(ctx, f, pts, Color.withAlpha(z.color, 0.13), Color.withAlpha(z.color, 0.55), 1.4);
            ctx.globalAlpha = 1;
        }
        // rooms
        for (const r of this.plan.rooms ?? []) {
            this.poly(ctx, f, [[r.x, r.y, 0], [r.x + r.w, r.y, 0], [r.x + r.w, r.y + r.h, 0], [r.x, r.y + r.h, 0]], L.room, null);
        }

        // printed floor texts: zone names along the near edge, room names in the middle
        for (const z of this.plan.zones ?? []) {
            const taken = this.plan.desks.filter((d) => d.zone === z.id && this.seats.has(d.id)).length;
            const total = this.plan.desks.filter((d) => d.zone === z.id).length;

            ctx.globalAlpha = this.dimmed(z.id, z.team) ? 0.35 : 1;
            this.floorText(ctx, f, z.label.toUpperCase(), z.x + 0.35, z.y + 0.75, 0.42, z.color, '700', 'left');
            if (total > 0) {
                this.floorText(ctx, f, `${taken} / ${total} desks`, z.x + 0.35, z.y + 0.32, 0.26, L.muted, '500', 'left');
            }
            ctx.globalAlpha = 1;
        }
        for (const r of this.plan.rooms ?? []) {
            this.floorText(ctx, f, r.label, r.x + r.w / 2, r.y + 0.45, 0.3, L.muted, '600', 'center');
        }

        // entrance mark + walker shadows
        const e = this.plan.entrance;

        this.floorText(ctx, f, 'ENTRANCE', e.x, e.y + 0.1, 0.24, L.muted, '700', 'center');
        ctx.fillStyle = L.shadow;
        for (const w of this.walkers.values()) {
            const p = this.walkerPos(w);

            this.ellipse(ctx, f, p.x, p.y, 0.28);
        }
    }

    private paintItems(ctx: CanvasRenderingContext2D, f: Camera3DFrame): void {
        const items = this.items();
        const eye = f.eyeWorld as RackVec;
        const key = `${eye.map((v) => v.toFixed(2)).join(',')}|${items.length}|${this.walkers.size > 0 ? this.clock.toFixed(3) : ''}`;

        if (key !== this.orderKey) {
            this.order = RackGeometry.paintOrder(items.map((it) => it.box), eye, 1e-4);
            this.orderKey = key;
        }
        for (const i of this.order) {
            const it = items[i];

            if (!it) {
                continue;
            }
            if (it.part === 'person') {
                this.paintSeated(ctx, f, it);
            } else if (it.part === 'walker') {
                this.paintWalker(ctx, f, it.walker!);
            } else {
                this.paintBox(ctx, f, it, eye);
            }
        }
    }

    private paintBox(ctx: CanvasRenderingContext2D, f: Camera3DFrame, it: Item, eye: RackVec): void {
        const L = this.look;
        const d = it.desk;
        const occ = d ? this.seats.get(d.id) ?? null : null;
        const dim = d ? this.dimmed(d.id, d.zone, occ?.id) : this.highlighted !== null;
        let base: string;

        switch (it.part) {
            case 'top': base = occ ? Color.lerp(L.desk, occ.color, 0.12) : L.desk; break;
            case 'leg': case 'stand': base = L.leg; break;
            case 'monitor': base = L.monitor; break;
            case 'seat': case 'back': base = occ ? Color.lerp(L.chair, occ.color, 0.45) : L.chair; break;
            case 'wall': base = L.wall; break;
            case 'table': base = L.desk; break;
            case 'reader': base = L.monitor; break;
            default: base = it.color === 'plant' ? L.plant : L.prop;
        }

        ctx.globalAlpha = dim ? 0.28 : 1;
        for (const face of RackGeometry.faces(it.box, eye)) {
            let fill = this.shade(base, face.side);

            if (it.part === 'monitor' && d && face.side === OfficeFloor.screenSide(d)) {
                fill = occ ? Color.lerp(L.screen, occ.color, 0.75) : L.screen;
            }
            if (it.part === 'reader' && face.side === 'front') {
                const p = this.readerPulse, t = p ? (this.clock - p.start) / 1.2 : 1;

                fill = p && t < 1 ? Color.lerp('#1e293b', p.color, 1 - t) : '#334155';
            }
            this.poly(ctx, f, face.pts, fill, L.edge, 0.8);
        }

        // desk top extras: id printed on it, hot-desk dot, hover / selection outline
        if (it.part === 'top' && d) {
            const b = it.box, z = b.z1 + 0.001;
            const k = f.project(d.x, d.y, z).k;

            if (k > 16) {
                const back = OfficeLayout.facingVector(d.facing);

                this.floorText(ctx, f, d.id, d.x - back.x * 0.18, d.y - back.y * 0.18 - 0.06, 0.15, L.muted, '700', 'center', z);
            }
            if (d.kind === 'hot') {
                ctx.fillStyle = occ ? occ.color : '#38bdf8';
                this.ellipse(ctx, f, b.x0 + 0.12, b.y0 + 0.12, 0.05, z);
            }
            if (d.id === this.selected || d.id === this.hoverDesk) {
                const pts: RackVec[] = [[b.x0, b.y0, z], [b.x1, b.y0, z], [b.x1, b.y1, z], [b.x0, b.y1, z]];

                this.poly(ctx, f, pts, null, d.id === this.selected ? L.select : Color.withAlpha(L.select, 0.6), d.id === this.selected ? 2.2 : 1.4);
            }
        }
        ctx.globalAlpha = 1;
    }

    private paintSeated(ctx: CanvasRenderingContext2D, f: Camera3DFrame, it: Item): void {
        const d = it.desk!;
        const occ = this.seats.get(d.id) ?? this.anims.get(d.id)?.occ;

        if (!occ) {
            return;
        }

        const a = this.anims.get(d.id);
        let scale = 1, alpha = 1;

        if (a?.kind === 'fill') {
            const t = Math.min(1, (this.clock - a.start) / 0.55);

            scale = OfficeFloor.backOut(t);
        } else if (a?.kind === 'leave') {
            alpha = Math.max(0, 1 - (this.clock - a.start) / 0.5);
            if (alpha <= 0) {
                return;
            }
        }

        const s = OfficeLayout.seat(d), v = OfficeLayout.facingVector(d.facing);

        ctx.globalAlpha = (this.dimmed(d.id, d.zone, occ.id) ? 0.28 : 1) * alpha;
        this.figure(ctx, f, s.x + v.x * 0.03, s.y + v.y * 0.03, 0.47, 0.62 * scale, occ);
        ctx.globalAlpha = 1;
    }

    private paintWalker(ctx: CanvasRenderingContext2D, f: Camera3DFrame, w: Walker): void {
        const p = this.walkerPos(w);
        const bob = Math.abs(Math.sin(this.clock * 9)) * 0.04;

        ctx.globalAlpha = this.dimmed(w.id, undefined, w.id) ? 0.35 : 1;
        // legs
        const hip = f.project(p.x, p.y, 0.82 + bob), foot = f.project(p.x, p.y, 0.02);
        const k = hip.k, swing = Math.sin(this.clock * 9) * 0.09 * k;

        ctx.strokeStyle = Color.lerp(w.occ.color, '#000000', 0.45);
        ctx.lineCap = 'round';
        ctx.lineWidth = Math.max(1.5, 0.1 * k);
        ctx.beginPath();
        ctx.moveTo(hip.x - 0.06 * k, hip.y);
        ctx.lineTo(foot.x - 0.06 * k + swing, foot.y);
        ctx.moveTo(hip.x + 0.06 * k, hip.y);
        ctx.lineTo(foot.x + 0.06 * k - swing, foot.y);
        ctx.stroke();
        this.figure(ctx, f, p.x, p.y, 0.8 + bob, 0.72, w.occ);
        ctx.globalAlpha = 1;
    }

    /** Torso (rounded billboard) from z0 up `torso` m, head with initials on top. */
    private figure(ctx: CanvasRenderingContext2D, f: Camera3DFrame, x: number, y: number, z0: number, torso: number, occ: OfficeOccupant): void {
        if (torso <= 0.01) {
            return;
        }

        const lo = f.project(x, y, z0), hi = f.project(x, y, z0 + torso);
        const head = f.project(x, y, z0 + torso + 0.17);
        const k = head.k;

        if (lo.depth <= 0) {
            return;
        }

        const bw = 0.38 * k, top = hi.y, bottom = lo.y;

        ctx.fillStyle = Color.lerp(occ.color, '#0b1020', 0.25);
        ctx.beginPath();
        OfficeFloor.roundRect(ctx, hi.x - bw / 2, top, bw, Math.max(2, bottom - top), Math.min(bw / 2, 0.14 * k));
        ctx.fill();

        const r = Math.max(2.5, 0.15 * k);

        ctx.fillStyle = occ.color;
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = Math.max(1, 0.02 * k);
        ctx.beginPath();
        ctx.arc(head.x, head.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (r > 7) {
            ctx.fillStyle = '#ffffff';
            ctx.font = `700 ${Math.round(r * 0.95)}px ${ChartSurface.FONT_FAMILY}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(occ.initials ?? OfficeFloor.initials(occ.name), head.x, head.y + r * 0.05);
        }
    }

    private paintEffects(ctx: CanvasRenderingContext2D, f: Camera3DFrame): void {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const [id, a] of this.anims) {
            if (a.kind !== 'fill') {
                continue;
            }

            const d = this.plan.desks[this.deskIndex.get(id) ?? -1];

            if (!d) {
                continue;
            }

            const t = (this.clock - a.start) / 1.6;

            if (t >= 1) {
                continue;
            }

            const s = OfficeLayout.seat(d);
            // light column
            const base = f.project(d.x, d.y, 0), top = f.project(d.x, d.y, 0.4 + 2.6 * OfficeFloor.easeOut(Math.min(1, t * 1.6)));
            const w = 1.1 * base.k, fade = 1 - t;
            const g = ctx.createLinearGradient(0, base.y, 0, top.y);

            g.addColorStop(0, Color.withAlpha(a.occ.color, 0.55 * fade));
            g.addColorStop(1, Color.withAlpha(a.occ.color, 0));
            ctx.fillStyle = g;
            ctx.fillRect(base.x - w / 2, top.y, w, base.y - top.y);
            // rings on the floor
            for (const lag of [0, 0.22]) {
                const tt = Math.max(0, Math.min(1, (t - lag) / (1 - lag)));

                if (tt <= 0 || tt >= 1) {
                    continue;
                }
                ctx.strokeStyle = Color.withAlpha(a.occ.color, 0.9 * (1 - tt));
                ctx.lineWidth = 2;
                ctx.beginPath();
                this.ellipsePath(ctx, f, s.x, s.y, 0.25 + tt * 1.5, 0.01);
                ctx.stroke();
            }
        }

        // reader pulse
        if (this.readerPulse) {
            const r = this.plan.reader ?? {x: this.plan.entrance.x + 1.1, y: this.plan.entrance.y + 0.4};
            const t = (this.clock - this.readerPulse.start) / 1.2;

            if (t < 1) {
                ctx.strokeStyle = Color.withAlpha(this.readerPulse.color, 1 - t);
                ctx.lineWidth = 2.5;
                ctx.beginPath();
                this.ellipsePath(ctx, f, r.x, r.y, 0.2 + t * 1.8, 0.01);
                ctx.stroke();
            }
        }
        ctx.restore();

        // routes ahead of walkers + target ring
        for (const w of this.walkers.values()) {
            const done = (this.clock - w.start) * w.speed;
            const ahead: OfficePoint[] = [OfficeLayout.along(w.path, done)];
            let acc = 0;

            for (let i = 1; i < w.path.length; i++) {
                acc += Math.hypot(w.path[i]!.x - w.path[i - 1]!.x, w.path[i]!.y - w.path[i - 1]!.y);
                if (acc > done) {
                    ahead.push(w.path[i]!);
                }
            }
            ctx.save();
            ctx.strokeStyle = Color.withAlpha(w.occ.color, 0.85);
            ctx.lineWidth = 2;
            ctx.setLineDash([6, 5]);
            ctx.lineDashOffset = -this.clock * 30;
            ctx.beginPath();
            ahead.forEach((p, i) => {
                const s = f.project(p.x, p.y, 0.02);

                if (i === 0) {
                    ctx.moveTo(s.x, s.y);
                } else {
                    ctx.lineTo(s.x, s.y);
                }
            });
            ctx.stroke();
            ctx.setLineDash([]);

            const end = w.path[w.path.length - 1]!;
            const pulse = (Math.sin(this.clock * 5) + 1) / 2;

            ctx.strokeStyle = Color.withAlpha(w.occ.color, 0.5 + 0.4 * pulse);
            ctx.beginPath();
            this.ellipsePath(ctx, f, end.x, end.y, 0.32 + pulse * 0.1, 0.01);
            ctx.stroke();
            ctx.restore();
        }
    }

    private paintLabels(ctx: CanvasRenderingContext2D, f: Camera3DFrame): void {
        if (this.opts.labels === 'none') {
            return;
        }

        const pills: Array<{x: number; y: number; occ: OfficeOccupant; strong: boolean}> = [];

        for (const [desk, occ] of this.seats) {
            const d = this.plan.desks[this.deskIndex.get(desk)!]!;
            const a = this.anims.get(desk);
            const show = this.opts.labels === 'all' || desk === this.hoverDesk || desk === this.selected
                || (a?.kind === 'fill' && this.clock - a.start < 2.6) || (this.highlighted !== null && !this.dimmed(desk, d.zone, occ.id));

            if (!show) {
                continue;
            }

            const s = OfficeLayout.seat(d), p = f.project(s.x, s.y, 1.62);

            if (p.depth > 0) {
                pills.push({x: p.x, y: p.y, occ, strong: desk === this.selected || desk === this.hoverDesk});
            }
        }
        for (const w of this.walkers.values()) {
            const q = this.walkerPos(w), p = f.project(q.x, q.y, 1.95);

            if (p.depth > 0) {
                pills.push({x: p.x, y: p.y, occ: w.occ, strong: true});
            }
        }
        if (this.highlighted !== null && this.opts.labels === 'auto' && pills.length > 14) {
            pills.splice(14);
        }
        // strong pills first claim their space; weaker ones that would overlap are left out
        const placed: Array<[number, number, number, number]> = [];
        const keep = pills.slice().sort((a, b) => Number(b.strong) - Number(a.strong)).filter((p) => {
            const w = p.occ.name.length * 7 + 26, h = p.strong && p.occ.sub ? 34 : 20;
            const r: [number, number, number, number] = [p.x - w / 2, p.y - h - 6, p.x + w / 2, p.y - 6];

            if (!p.strong && placed.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1])) {
                return false;
            }
            placed.push(r);

            return true;
        });

        keep.sort((a, b) => Number(a.strong) - Number(b.strong) || a.y - b.y);
        for (const p of keep) {
            this.pill(ctx, p.x, p.y, p.occ, p.strong);
        }
    }

    private pill(ctx: CanvasRenderingContext2D, x: number, y: number, occ: OfficeOccupant, strong: boolean): void {
        const L = this.look;

        ctx.font = `600 12px ${ChartSurface.FONT_FAMILY}`;

        const w1 = ctx.measureText(occ.name).width;

        ctx.font = `11px ${ChartSurface.FONT_FAMILY}`;

        const w2 = strong && occ.sub ? ctx.measureText(occ.sub).width : 0;
        const w = Math.max(w1, w2) + 22, h = strong && occ.sub ? 34 : 20;
        const bx = x - w / 2, by = y - h - 6;

        ctx.fillStyle = L.pill;
        ctx.strokeStyle = Color.withAlpha(occ.color, 0.8);
        ctx.lineWidth = 1;
        ctx.beginPath();
        OfficeFloor.roundRect(ctx, bx, by, w, h, 7);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x - 4, by + h);
        ctx.lineTo(x, by + h + 5);
        ctx.lineTo(x + 4, by + h);
        ctx.fill();
        ctx.fillStyle = occ.color;
        ctx.beginPath();
        ctx.arc(bx + 9, by + 10, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = L.pillText;
        ctx.font = `600 12px ${ChartSurface.FONT_FAMILY}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(occ.name, bx + 16, by + 10.5);
        if (strong && occ.sub) {
            ctx.fillStyle = L.muted;
            ctx.font = `11px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillText(occ.sub, bx + 16, by + 25);
        }
    }

    // ── walkers ──

    private walkerPos(w: Walker): OfficePoint & {heading: number} {
        return OfficeLayout.along(w.path, (this.clock - w.start) * w.speed);
    }

    private settleWalkers(): void {
        for (const w of [...this.walkers.values()]) {
            if ((this.clock - w.start) * w.speed >= w.length) {
                this.walkers.delete(w.id);
                if (w.desk !== null) {
                    for (const [desk, o] of this.seats) {
                        if (o.id === w.id && desk !== w.desk) {
                            this.seats.delete(desk);
                        }
                    }
                    this.setOccupant(w.desk, w.occ, {animate: true});
                }
                this.orderKey = '';
                this.events.emit('arrive', {id: w.id, desk: w.desk});
                w.resolve();
            }
        }
    }

    private pointOfTarget(t: string | OfficePoint, seat: boolean): OfficePoint {
        if (typeof t !== 'string') {
            return {x: t.x, y: t.y};
        }

        const d = this.plan.desks[this.deskIndex.get(t) ?? -1];

        if (d) {
            return seat ? OfficeLayout.seat(d) : {x: d.x, y: d.y};
        }

        const area = [...(this.plan.zones ?? []), ...(this.plan.rooms ?? [])].find((x) => x.id === t);

        return area ? {x: area.x + area.w / 2, y: area.y + area.h / 2} : {...this.plan.entrance};
    }

    // ── hit testing ──

    /** Desk under a screen point (nearest to the eye), from its top, chair and sitter. */
    public deskAtScreen(sx: number, sy: number): string | null {
        const f = this.lastFrame ?? this.camera.frame();
        let best: string | null = null, bestDepth = Infinity;

        this.plan.desks.forEach((d, i) => {
            const boxes = this.deskParts[i]!.filter((p) => p.part === 'top' || p.part === 'seat' || p.part === 'back' || p.part === 'monitor').map((p) => p.box);

            if (this.seats.has(d.id)) {
                const s = OfficeLayout.seat(d);

                boxes.push({x0: s.x - 0.2, x1: s.x + 0.2, y0: s.y - 0.2, y1: s.y + 0.2, z0: 0.47, z1: 1.45});
            }
            for (const b of boxes) {
                const pts = [[b.x0, b.y0, b.z0], [b.x1, b.y0, b.z0], [b.x1, b.y1, b.z0], [b.x0, b.y1, b.z0],
                    [b.x0, b.y0, b.z1], [b.x1, b.y0, b.z1], [b.x1, b.y1, b.z1], [b.x0, b.y1, b.z1]].map((p) => f.project(p[0]!, p[1]!, p[2]!));

                if (pts.some((p) => p.depth <= 0)) {
                    continue;
                }

                const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x));
                const y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));

                if (sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1) {
                    const depth = pts.reduce((m, p) => Math.min(m, p.depth), Infinity);

                    if (depth < bestDepth) {
                        bestDepth = depth;
                        best = d.id;
                    }
                }
            }
        });

        return best;
    }

    private readonly onMove = (e: PointerEvent): void => {
        if (this.controls.dragging) {
            return;
        }

        const p = this.local(e);
        const desk = this.deskAtScreen(p.x, p.y);

        this.canvas.style.cursor = desk !== null ? 'pointer' : 'grab';
        if (desk !== this.hoverDesk) {
            this.hoverDesk = desk;
            this.events.emit('deskHover', desk === null ? null : {desk, occupant: this.getOccupant(desk), x: p.x, y: p.y});
            this.redraw();
        }
    };

    private readonly onLeave = (): void => {
        if (this.hoverDesk !== null) {
            this.hoverDesk = null;
            this.events.emit('deskHover', null);
            this.redraw();
        }
    };

    private readonly onRelease = (r: {moved: boolean; x: number; y: number}): void => {
        if (r.moved) {
            return;
        }

        const desk = this.deskAtScreen(r.x, r.y);

        if (desk !== null) {
            if (this.opts.selectOnClick) {
                this.select(desk === this.selected ? null : desk);
            }
            this.events.emit('deskClick', {desk, occupant: this.getOccupant(desk), x: r.x, y: r.y});

            return;
        }

        const g = this.camera.frame().unproject(r.x, r.y, 0);
        const pt = g ? {x: g[0], y: g[1]} : null;
        const room = pt ? OfficeLayout.roomAt(this.plan, pt) : null;
        const zone = pt && room === null ? OfficeLayout.zoneAt(this.plan, pt) : null;

        if (room !== null) {
            this.events.emit('roomClick', {room, x: r.x, y: r.y});
        } else if (zone !== null) {
            this.events.emit('zoneClick', {zone, x: r.x, y: r.y});
        } else {
            this.events.emit('backgroundClick', {x: r.x, y: r.y});
        }
        if (this.opts.selectOnClick) {
            this.select(null);
        }
    };

    private readonly onCameraChange = (s: Camera3DState): void => {
        this.userMoved = true;
        this.events.emit('viewChange', s);
        this.redraw();
    };

    private readonly onDblClick = (): void => {
        this.resetView();
    };

    // ── drawing helpers ──

    private dimmed(id: string, zone?: string, occupant?: string): boolean {
        const h = this.highlighted;

        if (h === null) {
            return false;
        }

        const teamOfZone = (this.plan.zones ?? []).find((z) => z.id === zone)?.team;

        return !(h.has(id) || (zone !== undefined && h.has(zone)) || (occupant !== undefined && h.has(occupant))
            || (teamOfZone !== undefined && h.has(teamOfZone)));
    }

    private shade(color: string, side: RackFaceSide): string {
        const key = `${color}|${side}`;
        let s = this.shades.get(key);

        if (s === undefined) {
            const k = side === 'top' ? 0 : side === 'front' ? 0.16 : side === 'right' ? 0.26 : side === 'left' ? 0.34 : side === 'back' ? 0.3 : 0.45;

            s = k === 0 ? color : Color.lerp(color, '#000000', k);
            this.shades.set(key, s);
        }

        return s;
    }

    private poly(ctx: CanvasRenderingContext2D, f: Camera3DFrame, pts: ReadonlyArray<RackVec>, fill: string | null, stroke: string | null, width = 1): void {
        const sp = pts.map((p) => f.project(p[0], p[1], p[2]));

        if (sp.some((p) => p.depth <= 0.05)) {
            return;
        }
        ctx.beginPath();
        sp.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.closePath();
        if (fill !== null) {
            ctx.fillStyle = fill;
            ctx.fill();
        }
        if (stroke !== null) {
            ctx.strokeStyle = stroke;
            ctx.lineWidth = width;
            ctx.lineJoin = 'round';
            ctx.stroke();
        }
    }

    private line(ctx: CanvasRenderingContext2D, f: Camera3DFrame, x0: number, y0: number, x1: number, y1: number): void {
        const a = f.project(x0, y0, 0.001), b = f.project(x1, y1, 0.001);

        if (a.depth > 0 && b.depth > 0) {
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
        }
    }

    private ellipse(ctx: CanvasRenderingContext2D, f: Camera3DFrame, x: number, y: number, r: number, z = 0.005): void {
        ctx.beginPath();
        this.ellipsePath(ctx, f, x, y, r, z);
        ctx.fill();
    }

    private ellipsePath(ctx: CanvasRenderingContext2D, f: Camera3DFrame, x: number, y: number, r: number, z: number): void {
        for (let i = 0; i <= 28; i++) {
            const a = i / 28 * Math.PI * 2, p = f.project(x + Math.cos(a) * r, y + Math.sin(a) * r, z);

            if (i === 0) {
                ctx.moveTo(p.x, p.y);
            } else {
                ctx.lineTo(p.x, p.y);
            }
        }
        ctx.closePath();
    }

    /** Text lying on the floor (or a top at height z); `size` in metres. Drawn at ×100 against font minimums. */
    private floorText(ctx: CanvasRenderingContext2D, f: Camera3DFrame, text: string, x: number, y: number, size: number, color: string,
        weight: string, align: CanvasTextAlign, z = 0.002): void {
        const o = f.project(x, y, z);

        if (o.depth <= 0 || size * o.k < 5) {
            return;
        }

        const m = f.affine([x, y, z], [0.01, 0, 0], [0, -0.01, 0]);

        ctx.save();
        ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
        ctx.fillStyle = color;
        ctx.font = `${weight} ${Math.round(size * 100)}px ${ChartSurface.FONT_FAMILY}`;
        ctx.textAlign = align;
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(text, 0, 0);
        ctx.restore();
    }

    private static screenSide(d: OfficeDesk): RackFaceSide {
        switch (d.facing ?? 0) {
            case 90: return 'left';
            case 180: return 'back';
            case 270: return 'right';
            default: return 'front';
        }
    }

    private static roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
        const rr = Math.max(0, Math.min(r, w / 2, h / 2));

        ctx.moveTo(x + rr, y);
        ctx.arcTo(x + w, y, x + w, y + h, rr);
        ctx.arcTo(x + w, y + h, x, y + h, rr);
        ctx.arcTo(x, y + h, x, y, rr);
        ctx.arcTo(x, y, x + w, y, rr);
        ctx.closePath();
    }

    /** "Ada Lovelace" → "AL". */
    public static initials(name: string): string {
        const parts = name.trim().split(/\s+/).filter((p) => p.length > 0);
        const first = parts[0]?.[0] ?? '?', last = parts.length > 1 ? parts[parts.length - 1]![0]! : '';

        return (first + last).toUpperCase();
    }

    private static easeOut(t: number): number {
        return 1 - Math.pow(1 - t, 3);
    }

    private static backOut(t: number): number {
        const c = 1.7;

        return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
    }

    private static copyPlan(p: OfficePlan): OfficePlan {
        return {
            ...p,
            entrance: {...p.entrance},
            ...(p.reader ? {reader: {...p.reader}} : {}),
            desks: p.desks.map((d) => ({...d})),
            ...(p.zones ? {zones: p.zones.map((z) => ({...z}))} : {}),
            ...(p.rooms ? {rooms: p.rooms.map((r) => ({...r, ...(r.doors ? {doors: r.doors.map((g) => ({...g}))} : {})}))} : {}),
            ...(p.props ? {props: p.props.map((x) => ({...x}))} : {})
        };
    }

}
