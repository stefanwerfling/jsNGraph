import { ChartSurface } from '../chart/ChartSurface';
import { RackGeometry, RackFaceSide, RackVec } from '../rack/RackGeometry';
import { Color } from '../util/Color';
import { Camera3D, Camera3DFrame, Camera3DState } from '../view/Camera3D';
import { Camera3DControls } from '../view/Camera3DControls';
import { ImageCache } from '../render/ImageCache';
import { OfficeGrid, OfficeLayout, OfficeOuterEdge, OfficePartBox, OfficePropPart } from './OfficeLayout';
import { OfficeBox, OfficeDesk, OfficePart, OfficePlan, OfficePoint, OfficeProp, OfficeRoom, OfficeSide, OfficeWallItem } from './OfficeTypes';

/** Who sits at a desk (or walks): drawn as a figure in `color` with `initials` on the head. */
export interface OfficeOccupant {
    id: string;
    name: string;
    color: string;
    initials?: string;
    /** Second line of the name pill (team, role). */
    sub?: string;
    /** Avatar picture (URL or data: URL) for the 'avatars' markers; initials until it has loaded. */
    image?: string;
    /** Ring colour of the avatar marker (default white); with figures a ring on the floor round the seat. */
    ring?: string;
    /** A status dot floating over the head (figures), e.g. orange = waiting for you. */
    beacon?: string;
    /** Head colour of the figure (default `color`). */
    head?: string;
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
    /** Diorama look: wood, plank lines, plants, sofa, glass, inner wall face, lamp shade, cushions, free-desk marker. */
    wood?: string;
    planks?: string;
    leaf?: string;
    pot?: string;
    sofa?: string;
    glass?: string;
    wallInner?: string;
    shade?: string;
    cushion?: string;
    free?: string;
    /** Colours of the room walls and the outer walls (default `wall`). */
    partition?: string;
    outerWall?: string;
}

export interface OfficeFloorOptions {
    plan?: OfficePlan;
    theme?: 'dark' | 'light' | 'warm' | Partial<OfficeThemeTokens>;
    /**
     * 'plain' (default): tinted zones with printed names, grid floor, people as figures.
     * 'diorama': a cut-away room — wooden floor, zones as rugs, outer walls with windows,
     * chairs in the zone colour, avatars floating over the desks, "+" on free desks,
     * orthographic camera and the warm theme unless set otherwise.
     */
    look?: 'plain' | 'diorama';
    projection?: 'perspective' | 'orthographic';
    /** People as standing / seated 'figures' or round 'avatars' over their desk (default by look). */
    markers?: 'figures' | 'avatars';
    /** A "+" over free desks (default true in the diorama). */
    freeMarkers?: boolean;
    /** Print zone names on the floor (default true in the plain look). */
    zoneLabels?: boolean;
    /** Draw the badge reader and the entrance mark (default true in the plain look). */
    reader?: boolean;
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
    /** Dashed route ahead of walkers and the target ring (default true). */
    walkRoutes?: boolean;
    /** Print the desk id on the desk top when zoomed in (default true). */
    deskLabels?: boolean;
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
    /** After every drawn frame (overlays that follow `pointOf` / `personPoint` move here). */
    frame: {time: number};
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
    /** When `to` is a floor point: keep standing there (until walked again or `removePerson`) instead of vanishing. */
    stay?: boolean;
    /** Sit down without the light column / rings. */
    quiet?: boolean;
}

/** Someone on the floor who is not seated: walking or standing. */
export interface OfficePerson {
    id: string;
    x: number;
    y: number;
    walking: boolean;
    occupant: OfficeOccupant;
}

interface Walker {
    id: string;
    occ: OfficeOccupant;
    path: OfficePoint[];
    length: number;
    start: number;
    speed: number;
    desk: string | null;
    stay: boolean;
    quiet: boolean;
    resolve: () => void;
}

interface Stander {
    occ: OfficeOccupant;
    x: number;
    y: number;
}

interface DeskAnim {
    kind: 'fill' | 'leave';
    start: number;
    occ: OfficeOccupant;
}

interface Item {
    box: OfficeBox;
    part: OfficePart | 'person' | 'walker' | 'outer';
    desk?: OfficeDesk;
    deskIndex?: number;
    walker?: Walker;
    color?: string;
    prop?: OfficeProp;
    parts?: OfficePropPart[];
    side?: OfficeSide;
    edge?: OfficeOuterEdge;
    glass?: boolean;
}

interface Marker {
    x: number;
    y: number;
    depth: number;
    k: number;
    occ: OfficeOccupant | null;
    desk: string | null;
    alpha: number;
    scale: number;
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

    private static readonly WARM: OfficeThemeTokens = {
        background: '#f3f1ec', floor: '#ead9bd', floorSide: '#d9c19a', grid: 'rgba(120,90,50,0.08)', room: 'rgba(120,90,50,0.05)',
        wall: '#e6dccb', desk: '#f6f1e8', leg: '#c9c2b6', monitor: '#2a2d33', screen: '#3a3f48', chair: '#3b4150', prop: '#cdbfa8',
        plant: '#4f9a5b', edge: 'rgba(90,70,40,0.18)', text: '#3a3328', muted: '#8a7d68', pill: 'rgba(32,30,28,0.92)', pillText: '#ffffff',
        select: '#f26b3a', shadow: 'rgba(80,60,30,0.16)', wood: '#d8b88c', planks: 'rgba(150,110,60,0.13)', leaf: '#4f9a5b', pot: '#e9e3d8',
        sofa: '#ee6b35', glass: '#dfe9ee', wallInner: '#efe7da', shade: '#f6efe2', cushion: '#f1e4c8', free: '#4fb983'
    };

    private static readonly BOOKS = ['#e07a4f', '#5b8cc9', '#e8c35a', '#7aa874', '#b07cc9', '#d9d2c3'];

    private static readonly NOTES = ['#fde68a', '#fca5a5', '#a7f3d0', '#bfdbfe', '#fbcfe8'];

    private static readonly LIGHT: OfficeThemeTokens = {
        background: '#eef1f6', floor: '#ffffff', floorSide: '#d3d9e4', grid: 'rgba(40,60,100,0.07)', room: 'rgba(60,80,120,0.05)',
        wall: '#c9d1de', desk: '#f4f1ea', leg: '#9aa3b3', monitor: '#2b3038', screen: '#3a414d', chair: '#7f8899', prop: '#aab3c2',
        plant: '#4caf7d', edge: 'rgba(30,40,60,0.22)', text: '#2a3346', muted: '#7a8598', pill: 'rgba(255,255,255,0.94)', pillText: '#1c2434',
        select: '#1d4ed8', shadow: 'rgba(30,40,70,0.16)'
    };

    private readonly camera: Camera3D;
    private readonly controls: Camera3DControls;
    private readonly opts: {view: {yaw: number; pitch: number}; fov: number; padding: {top: number; right: number; bottom: number; left: number};
        walkSpeed: number; labels: 'auto' | 'all' | 'none'; selectOnClick: boolean; diorama: boolean; avatars: boolean; freeMarkers: boolean;
        zoneLabels: boolean; reader: boolean; walkRoutes: boolean; deskLabels: boolean};
    private readonly images: ImageCache;
    private markers: Marker[] = [];
    private look: OfficeThemeTokens;
    private plan: OfficePlan = {width: 10, depth: 10, desks: [], entrance: {x: 5, y: 0.5}};
    private grid: OfficeGrid | null = null;
    private deskIndex = new Map<string, number>();
    private deskParts: OfficePartBox[][] = [];
    private staticItems: Item[] = [];
    private seats = new Map<string, OfficeOccupant>();
    private anims = new Map<string, DeskAnim>();
    private walkers = new Map<string, Walker>();
    private standers = new Map<string, Stander>();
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
        const diorama = options.look === 'diorama';

        this.look = OfficeFloor.resolveTheme(options.theme ?? (diorama ? 'warm' : 'dark'));
        this.images = new ImageCache(() => this.redraw());
        this.opts = {
            diorama,
            avatars: (options.markers ?? (diorama ? 'avatars' : 'figures')) === 'avatars',
            freeMarkers: options.freeMarkers ?? diorama,
            zoneLabels: options.zoneLabels ?? !diorama,
            reader: options.reader ?? !diorama,
            view: {yaw: options.view?.yaw ?? 24, pitch: options.view?.pitch ?? 46},
            fov: options.fov ?? 30,
            padding: {top: 0, right: 0, bottom: 0, left: 0, ...options.padding},
            walkSpeed: options.walkSpeed ?? 2.4,
            labels: options.labels ?? 'auto',
            selectOnClick: options.selectOnClick ?? true,
            walkRoutes: options.walkRoutes ?? true,
            deskLabels: options.deskLabels ?? true
        };
        this.root.style.background = this.look.background;
        this.camera = new Camera3D({...this.homeState}, {up: 'z', fov: this.opts.fov, limits: {pitch: [8, 89], distance: [3, 400]},
            projection: options.projection ?? (diorama ? 'orthographic' : 'perspective')});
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
        const standing = this.standers.get(occupant.id);
        const walking = this.walkers.get(occupant.id);
        const from = options.from !== undefined ? this.pointOfTarget(options.from, true)
            : walking ? this.walkerPos(walking) : standing ? {x: standing.x, y: standing.y} : this.pointOfTarget(this.plan.entrance, true);

        this.standers.delete(occupant.id);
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
                speed: this.opts.walkSpeed * (options.speed ?? 1), desk, stay: desk === null && options.stay === true, quiet: options.quiet === true, resolve});
            this.redraw();
        });
    }

    /** True while someone walks. */
    public get walking(): boolean {
        return this.walkers.size > 0;
    }

    /** Everyone walking or standing (not the seated). */
    public getPeople(): OfficePerson[] {
        const out: OfficePerson[] = [];

        for (const w of this.walkers.values()) {
            const p = this.walkerPos(w);

            out.push({id: w.id, x: p.x, y: p.y, walking: true, occupant: {...w.occ}});
        }
        for (const [id, st] of this.standers) {
            out.push({id, x: st.x, y: st.y, walking: false, occupant: {...st.occ}});
        }

        return out;
    }

    /** Takes a walking or standing person off the floor (a seated one stays: `setOccupant(desk, null)`). */
    public removePerson(id: string): this {
        this.walkers.get(id)?.resolve();
        this.walkers.delete(id);
        this.standers.delete(id);
        this.orderKey = '';
        this.redraw();

        return this;
    }

    /** Changes how a walking / standing person looks (beacon, colours) without restarting the walk. */
    public updatePerson(id: string, patch: Partial<OfficeOccupant>): this {
        const w = this.walkers.get(id), st = this.standers.get(id);

        if (w) {
            w.occ = {...w.occ, ...patch, id};
        }
        if (st) {
            st.occ = {...st.occ, ...patch, id};
        }
        for (const [desk, o] of this.seats) {
            if (o.id === id) {
                this.seats.set(desk, {...o, ...patch, id});
            }
        }
        this.redraw();

        return this;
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

    /** Turns the view a quarter round (1 = clockwise as seen from above) about the current target. */
    public rotate(direction: 1 | -1 = 1, ms = 650): this {
        const goal = this.camera.getGoal();

        this.userMoved = true;
        this.camera.flyTo({yaw: Math.round((goal.yaw + direction * 90) / 90) * 90 + (this.opts.view.yaw % 90)}, ms);
        this.redraw();

        return this;
    }

    /** Zooms by a factor (> 1 = closer). */
    public zoomBy(factor: number, ms = 350): this {
        const goal = this.camera.getGoal();

        if (Number.isFinite(factor) && factor > 0) {
            this.userMoved = true;
            this.camera.flyTo({distance: goal.distance / factor}, ms);
            this.redraw();
        }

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

    /** Screen position (CSS px) of a point in the office (metres, z up); null when behind the camera. */
    public pointOf(x: number, y: number, z = 0): {x: number; y: number} | null {
        this.syncViewport();

        const p = (this.lastFrame ?? this.camera.frame()).project(x, y, z);

        return p.depth > 0 ? {x: p.x, y: p.y} : null;
    }

    /** Screen position over the head of someone seated or walking (occupant id); null when not on the floor. */
    public personPoint(id: string, z = 2.0): {x: number; y: number} | null {
        const w = this.walkers.get(id);

        if (w) {
            const q = this.walkerPos(w);

            return this.pointOf(q.x, q.y, z + 0.2);
        }

        const st = this.standers.get(id);

        if (st) {
            return this.pointOf(st.x, st.y, z + 0.2);
        }

        const desk = this.deskOf(id);
        const d = desk === null ? undefined : this.plan.desks[this.deskIndex.get(desk) ?? -1];

        if (!d) {
            return null;
        }

        const s = OfficeLayout.seat(d);

        return this.pointOf(s.x, s.y, z);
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

    public setTheme(theme: 'dark' | 'light' | 'warm' | Partial<OfficeThemeTokens>): void {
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
        this.standers.clear();
        this.controls.destroy();
        this.canvas.removeEventListener('pointermove', this.onMove);
        this.canvas.removeEventListener('pointerleave', this.onLeave);
        this.canvas.removeEventListener('dblclick', this.onDblClick);
        super.destroy();
    }

    /** Theme tokens for 'dark' / 'light' / a partial override of dark. */
    public static resolveTheme(theme: 'dark' | 'light' | 'warm' | Partial<OfficeThemeTokens> | undefined): OfficeThemeTokens {
        if (theme === 'light') {
            return {...OfficeFloor.LIGHT};
        }
        if (theme === 'warm') {
            return {...OfficeFloor.WARM};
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
        this.paintMarkers(ctx, f);
        this.paintBeacons(ctx, f);
        this.paintLabels(ctx, f);

        for (const [id, a] of this.anims) {
            if (this.clock - a.start > 2.6) {
                this.anims.delete(id);
            }
        }
        if (this.readerPulse && this.clock - this.readerPulse.start > 1.2) {
            this.readerPulse = null;
        }

        this.events.emit('frame', {time: timeMs});

        const animating = this.walkers.size > 0 || this.anims.size > 0 || this.readerPulse !== null
            || (!this.opts.avatars && [...this.seats.values()].some((o) => o.beacon !== undefined));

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
        const W = plan.width, D = plan.depth;
        // outer walls (diorama) reach higher than the cut-away room walls
        const H = plan.outerWalls ? Math.max(plan.outerWalls.height ?? 2.6, plan.wallHeight ?? 1.1) : (plan.wallHeight ?? 1.1) + 0.6;
        const corners: RackVec[] = [];

        for (const c of OfficeLayout.outline(plan)) {
            corners.push([c.x, c.y, -0.45], [c.x, c.y, H]);
        }

        const cam = new Camera3D({}, {up: 'z', fov});
        let cx = pad.left + iw / 2, cy = pad.top + ih / 2;
        const bb = OfficeLayout.bounds(plan);
        let state: Camera3DState = {yaw: view.yaw, pitch: view.pitch, distance: cam.fitDistance(Math.hypot(W, D) / 2, 0.9),
            tx: (bb.x0 + bb.x1) / 2, ty: (bb.y0 + bb.y1) / 2, tz: 0};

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
                items.push({box: w.box, part: 'wall', ...(w.glass ? {glass: true} : {})});
            }
            for (const p of OfficeLayout.roomFurniture(room)) {
                items.push({box: p.box, part: p.part});
            }
        }
        for (const p of this.plan.props ?? []) {
            if (p.kind !== 'rug') {
                items.push({box: OfficeLayout.propBox(p), part: 'prop', color: p.kind, prop: p, parts: OfficeLayout.propParts(p)});
            }
        }
        if (this.plan.outerWalls) {
            for (const edge of OfficeLayout.outerEdges(this.plan)) {
                items.push({box: edge.box, part: 'outer', side: edge.side, edge});
            }
        }

        const r = this.plan.reader ?? {x: this.plan.entrance.x + 1.1, y: this.plan.entrance.y + 0.4};

        if (this.opts.reader) {
            items.push({box: {x0: r.x - 0.09, x1: r.x + 0.09, y0: r.y - 0.06, y1: r.y + 0.06, z0: 0, z1: 1.25}, part: 'reader'});
        }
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
            if (!this.opts.avatars && (this.seats.has(d.id) || this.anims.get(d.id)?.kind === 'leave')) {
                const s = OfficeLayout.seat(d), v = OfficeLayout.facingVector(d.facing);
                const cx = s.x + v.x * 0.03, cy = s.y + v.y * 0.03;

                out.push({box: {x0: cx - 0.2, x1: cx + 0.2, y0: cy - 0.19, y1: cy + 0.19, z0: 0.47, z1: 1.45}, part: 'person', desk: d, deskIndex: i});
            }
        });
        for (const w of this.walkers.values()) {
            const p = this.walkerPos(w);

            if (!this.opts.avatars) {
                out.push({box: {x0: p.x - 0.2, x1: p.x + 0.2, y0: p.y - 0.2, y1: p.y + 0.2, z0: 0, z1: 1.8}, part: 'walker', walker: w});
            }
        }
        for (const [id, st] of this.standers) {
            if (!this.opts.avatars) {
                out.push({box: {x0: st.x - 0.2, x1: st.x + 0.2, y0: st.y - 0.2, y1: st.y + 0.2, z0: 0, z1: 1.8}, part: 'walker',
                    walker: {id, occ: st.occ, path: [{x: st.x, y: st.y}], length: 0, start: 0, speed: 0, desk: null, stay: true, quiet: true, resolve: () => undefined}});
            }
        }

        return out;
    }

    private paintFloor(ctx: CanvasRenderingContext2D, f: Camera3DFrame): void {
        const L = this.look, W = this.plan.width, D = this.plan.depth;
        const eye = f.eyeWorld as RackVec;
        const z0 = this.opts.diorama ? -0.45 : -0.25;
        const outline = OfficeLayout.outline(this.plan);

        // slab: side faces that look at the eye (counter-clockwise outline: outside is on the right), then the top
        outline.forEach((a, i) => {
            const b = outline[(i + 1) % outline.length]!;
            const nx = b.y - a.y, ny = -(b.x - a.x);

            if ((eye[0] - a.x) * nx + (eye[1] - a.y) * ny <= 0) {
                return;
            }

            const side: RackFaceSide = Math.abs(ny) >= Math.abs(nx) ? (ny < 0 ? 'front' : 'back') : (nx < 0 ? 'left' : 'right');

            this.poly(ctx, f, [[a.x, a.y, z0], [b.x, b.y, z0], [b.x, b.y, 0], [a.x, a.y, 0]], this.shade(L.floorSide, side), this.opts.diorama ? L.edge : null, 0.8);
        });
        this.poly(ctx, f, outline.map((p) => [p.x, p.y, 0] as RackVec), L.floor, this.opts.diorama ? L.edge : null, 0.8);

        ctx.save();
        ctx.beginPath();
        outline.forEach((p, i) => {
            const q = f.project(p.x, p.y, 0);

            if (i === 0) {
                ctx.moveTo(q.x, q.y);
            } else {
                ctx.lineTo(q.x, q.y);
            }
        });
        ctx.closePath();
        ctx.clip();
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (this.opts.diorama) {
            // planks along x, 0.2 m wide, butt joints staggered
            ctx.strokeStyle = L.planks ?? L.grid;
            for (let y = 0.2, row = 0; y < D; y += 0.2, row++) {
                this.line(ctx, f, 0, y, W, y);
                for (let x = ((row * 0.73) % 1.6) + 0.4; x < W; x += 1.6) {
                    this.line(ctx, f, x, y - 0.2, x, y);
                }
            }
        } else {
            // grid every metre
            ctx.strokeStyle = L.grid;
            for (let x = 1; x < W; x++) {
                this.line(ctx, f, x, 0, x, D);
            }
            for (let y = 1; y < D; y++) {
                this.line(ctx, f, 0, y, W, y);
            }
        }
        ctx.stroke();
        ctx.restore();

        // rooms: own floor + pattern, or a faint tint; pools of light
        for (const r of this.plan.rooms ?? []) {
            this.paintRoomFloor(ctx, f, r);
        }

        // zones: tinted areas, or soft rugs in the diorama; rug props lie on the floor too
        for (const z of this.plan.zones ?? []) {
            const dim = this.dimmed(z.id, z.team);

            ctx.globalAlpha = dim ? 0.35 : 1;
            if (this.opts.diorama) {
                this.roundFloorRect(ctx, f, z.x + 0.12, z.y + 0.12, z.w - 0.24, z.h - 0.24, 0.35, Color.withAlpha(z.color, 0.2));
            } else {
                const pts: RackVec[] = [[z.x, z.y, 0], [z.x + z.w, z.y, 0], [z.x + z.w, z.y + z.h, 0], [z.x, z.y + z.h, 0]];

                this.poly(ctx, f, pts, Color.withAlpha(z.color, 0.13), Color.withAlpha(z.color, 0.55), 1.4);
            }
            ctx.globalAlpha = 1;
        }
        for (const p of this.plan.props ?? []) {
            if (p.kind === 'rug') {
                const b = OfficeLayout.propBox(p);

                ctx.globalAlpha = this.highlighted !== null ? 0.4 : 1;
                this.roundFloorRect(ctx, f, b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0, 0.3, p.color ?? Color.withAlpha(L.prop, 0.5));
                ctx.globalAlpha = 1;
            }
        }
        // seat rings
        for (const d of this.plan.desks) {
            const occ = this.seats.get(d.id);

            if (occ?.ring && !this.opts.avatars) {
                const s = OfficeLayout.seat(d);

                ctx.globalAlpha = this.dimmed(d.id, d.zone, occ.id) ? 0.3 : 1;
                ctx.strokeStyle = occ.ring;
                ctx.lineWidth = Math.max(1.5, 0.045 * f.project(s.x, s.y, 0).k);
                ctx.beginPath();
                this.ellipsePath(ctx, f, s.x, s.y, 0.42, 0.006);
                ctx.stroke();
                ctx.fillStyle = Color.withAlpha(occ.ring, 0.16);
                ctx.fill();
                ctx.globalAlpha = 1;
            }
        }

        // printed floor texts: zone names along the near edge, room names in the middle
        for (const z of this.opts.zoneLabels ? this.plan.zones ?? [] : []) {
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

        if (this.opts.reader) {
            this.floorText(ctx, f, 'ENTRANCE', e.x, e.y + 0.1, 0.24, L.muted, '700', 'center');
        }
        ctx.fillStyle = L.shadow;
        for (const w of this.walkers.values()) {
            const p = this.walkerPos(w);

            this.ellipse(ctx, f, p.x, p.y, 0.28);
        }
        for (const st of this.standers.values()) {
            this.ellipse(ctx, f, st.x, st.y, 0.28);
        }
    }

    private paintRoomFloor(ctx: CanvasRenderingContext2D, f: Camera3DFrame, r: Readonly<OfficeRoom>): void {
        const L = this.look;
        const rect: RackVec[] = [[r.x, r.y, 0], [r.x + r.w, r.y, 0], [r.x + r.w, r.y + r.h, 0], [r.x, r.y + r.h, 0]];

        if (r.floor === undefined) {
            this.poly(ctx, f, rect, L.room, null);
        } else {
            this.poly(ctx, f, rect, r.floor, null);

            const pattern = r.floorPattern ?? 'planks';

            ctx.save();
            ctx.lineWidth = 1;
            ctx.strokeStyle = Color.lerp(r.floor, '#000000', 0.22);
            ctx.globalAlpha = 0.45;
            ctx.beginPath();
            if (pattern === 'planks') {
                for (let y = r.y + 0.2, row = 0; y < r.y + r.h - 0.01; y += 0.2, row++) {
                    this.line(ctx, f, r.x, y, r.x + r.w, y);
                    for (let x = r.x + ((row * 0.73) % 1.6) + 0.4; x < r.x + r.w; x += 1.6) {
                        this.line(ctx, f, x, y - 0.2, x, y);
                    }
                }
            } else if (pattern === 'tiles') {
                for (let x = r.x + 0.6; x < r.x + r.w - 0.01; x += 0.6) {
                    this.line(ctx, f, x, r.y, x, r.y + r.h);
                }
                for (let y = r.y + 0.6; y < r.y + r.h - 0.01; y += 0.6) {
                    this.line(ctx, f, r.x, y, r.x + r.w, y);
                }
            }
            ctx.stroke();
            ctx.restore();
        }
        if (r.light) {
            const cx = r.x + r.w / 2, cy = r.y + r.h / 2, rad = Math.max(r.w, r.h) * 0.62;
            const a = f.affine([cx, cy, 0.002], [rad, 0, 0], [0, rad, 0]);

            ctx.save();
            ctx.beginPath();
            rect.forEach((p, i) => {
                const q = f.project(p[0], p[1], p[2]);

                if (i === 0) {
                    ctx.moveTo(q.x, q.y);
                } else {
                    ctx.lineTo(q.x, q.y);
                }
            });
            ctx.closePath();
            ctx.clip();
            ctx.transform(a[0], a[1], a[2], a[3], a[4], a[5]);

            const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);

            g.addColorStop(0, r.light);
            g.addColorStop(1, Color.withAlpha(r.light, 0));
            ctx.fillStyle = g;
            ctx.globalCompositeOperation = 'lighter';
            ctx.fillRect(-1.2, -1.2, 2.4, 2.4);
            ctx.restore();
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
            } else if (it.part === 'prop' && it.parts) {
                this.paintProp(ctx, f, it, eye);
            } else if (it.part === 'outer') {
                this.paintOuterWall(ctx, f, it, eye);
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
            case 'seat': case 'back': {
                const zc = this.opts.diorama ? (this.plan.zones ?? []).find((z) => z.id === d?.zone)?.color : undefined;

                base = zc !== undefined ? Color.lerp(zc, '#ffffff', 0.12) : occ ? Color.lerp(L.chair, occ.color, 0.45) : L.chair;
                break;
            }
            case 'wall': base = L.partition ?? L.wall; break;
            case 'table': base = L.desk; break;
            case 'reader': base = L.monitor; break;
            default: base = it.color === 'plant' ? L.plant : L.prop;
        }

        if (it.glass) {
            ctx.globalAlpha = dim ? 0.2 : 1;
            for (const face of RackGeometry.faces(it.box, eye)) {
                const top = face.side === 'top';

                this.poly(ctx, f, face.pts, top ? this.shade(base, 'top') : Color.withAlpha(L.glass ?? '#cfe3ee', 0.16), top ? L.edge : 'rgba(210,230,245,0.35)', 0.8);
            }
            ctx.globalAlpha = 1;

            return;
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

            if (this.opts.deskLabels && k > (this.opts.diorama ? 34 : 16)) {
                const back = OfficeLayout.facingVector(d.facing);

                this.floorText(ctx, f, d.id, d.x - back.x * 0.18, d.y - back.y * 0.18 - 0.06, 0.15, L.muted, '700', 'center', z);
            }
            if (d.kind === 'hot' && !this.opts.diorama) {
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

    /** A prop from its parts: boxes by face, cylinders as ellipse stacks, leaf tufts as screen-space blades. */
    private paintProp(ctx: CanvasRenderingContext2D, f: Camera3DFrame, it: Item, eye: RackVec): void {
        const L = this.look, p = it.prop!;
        const parts = it.parts!.slice();
        // inside one prop: lower first, then far to near
        const dist = (b: OfficeBox): number => Math.hypot((b.x0 + b.x1) / 2 - eye[0], (b.y0 + b.y1) / 2 - eye[1]);

        parts.sort((a, b) => (a.shape === 'leaves' ? 1 : 0) - (b.shape === 'leaves' ? 1 : 0) || a.box.z0 - b.box.z0 || dist(b.box) - dist(a.box));
        ctx.globalAlpha = this.highlighted !== null && !(p.id && this.highlighted.has(p.id)) ? 0.4 : 1;
        for (const part of parts) {
            const color = this.propColor(p, part);

            if (part.shape === 'box') {
                for (const face of RackGeometry.faces(part.box, eye)) {
                    this.poly(ctx, f, face.pts, part.role === 'glow' ? color : this.shade(color, face.side), part.role === 'glow' ? null : L.edge, 0.7);
                }
            } else if (part.shape === 'ring') {
                const b = part.box, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, r = (b.x1 - b.x0) / 2;
                const k = f.project(cx, cy, b.z0).k;

                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                for (const [w, a] of [[0.16, 0.18], [0.07, 0.4], [0.025, 1]] as const) {
                    ctx.strokeStyle = Color.withAlpha(color, a);
                    ctx.lineWidth = Math.max(1, w * k);
                    ctx.beginPath();
                    this.ellipsePath(ctx, f, cx, cy, r, b.z0);
                    ctx.stroke();
                }
                ctx.restore();
            } else if (part.shape === 'cylinder') {
                this.cylinder(ctx, f, part.box, color);
            } else if (part.shape === 'leaves') {
                this.leaves(ctx, f, part.box, color, part.n ?? 0);
            }
        }
        ctx.globalAlpha = 1;
    }

    private propColor(p: OfficeProp, part: OfficePropPart): string {
        const L = this.look;

        switch (part.role) {
            case 'main':
                return p.color ?? (p.kind === 'sofa' || p.kind === 'armchair' ? L.sofa ?? '#ee6b35' : p.kind === 'table' || p.kind === 'meeting' || p.kind === 'coffee' ? L.desk
                    : p.kind === 'cone' ? '#f97316' : p.kind === 'barrier' ? '#f5c518' : p.kind === 'ladder' || p.kind === 'bench' ? L.wood ?? '#c8935a'
                        : p.kind === 'foosball' ? '#5a3b26' : L.prop);
            case 'cushion': return part.n === 0 ? L.cushion ?? '#f1e4c8' : Color.lerp(L.cushion ?? '#f1e4c8', '#f2c94c', 0.6);
            case 'wood': return L.wood ?? L.prop;
            case 'metal': return L.leg;
            case 'pot': return L.pot ?? L.prop;
            case 'leaf': return L.leaf ?? L.plant;
            case 'shade': return L.shade ?? '#f6efe2';
            case 'book': return OfficeFloor.BOOKS[(part.n ?? 0) % OfficeFloor.BOOKS.length]!;
            case 'seat': return p.accent ?? L.chair;
            case 'accent': return p.accent ?? L.desk;
            case 'glow': return p.accent ?? '#38bdf8';
            case 'light': return '#f4f4f0';
            case 'field': return '#2f8f4e';
            case 'cork': return '#b98a5a';
            case 'note': return OfficeFloor.NOTES[(part.n ?? 0) % OfficeFloor.NOTES.length]!;
            case 'paint': return [p.color ?? '#e879f9', p.accent ?? '#22d3ee', '#a3e635'][(part.n ?? 0) % 3]!;
            default: return L.monitor;
        }
    }

    /** An upright cylinder inscribed in `b`: side band, then the top ellipse. */
    private cylinder(ctx: CanvasRenderingContext2D, f: Camera3DFrame, b: OfficeBox, color: string): void {
        const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, r = (b.x1 - b.x0) / 2;
        const ring = (z: number): Array<{x: number; y: number}> => {
            const out: Array<{x: number; y: number}> = [];

            for (let i = 0; i < 28; i++) {
                const a = i / 28 * Math.PI * 2, q = f.project(cx + Math.cos(a) * r, cy + Math.sin(a) * r, z);

                out.push({x: q.x, y: q.y});
            }

            return out;
        };
        const lo = ring(b.z0), hi = ring(b.z1);
        // side: the silhouette between the leftmost and rightmost points of both rings
        let li = 0, ri = 0;

        hi.forEach((q, i) => {
            if (q.x < hi[li]!.x) {
                li = i;
            }
            if (q.x > hi[ri]!.x) {
                ri = i;
            }
        });

        const lowerArc = (ring: Array<{x: number; y: number}>): Array<{x: number; y: number}> => {
            // the half of the ring from right to left that lies lower on screen
            const a: Array<{x: number; y: number}> = [], b2: Array<{x: number; y: number}> = [];

            for (let i = ri; i !== li; i = (i + 1) % ring.length) {
                a.push(ring[i]!);
            }
            a.push(ring[li]!);
            for (let i = ri; i !== li; i = (i - 1 + ring.length) % ring.length) {
                b2.push(ring[i]!);
            }
            b2.push(ring[li]!);

            const avg = (pts: Array<{x: number; y: number}>): number => pts.reduce((s, q) => s + q.y, 0) / pts.length;

            return avg(a) > avg(b2) ? a : b2;
        };

        ctx.fillStyle = this.shade(color, 'front');
        ctx.strokeStyle = this.look.edge;
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        const bottom = lowerArc(lo);

        ctx.moveTo(hi[ri]!.x, hi[ri]!.y);
        for (const q of bottom) {
            ctx.lineTo(q.x, q.y);
        }
        ctx.lineTo(hi[li]!.x, hi[li]!.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.beginPath();
        hi.forEach((q, i) => (i === 0 ? ctx.moveTo(q.x, q.y) : ctx.lineTo(q.x, q.y)));
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
    }

    /** A tuft of long leaves from the pot top, fanned in screen space (seeded per plant). */
    private leaves(ctx: CanvasRenderingContext2D, f: Camera3DFrame, b: OfficeBox, color: string, seed: number): void {
        const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
        const base = f.project(cx, cy, b.z0), k = base.k, size = (b.z1 - b.z0) * k;
        const n = 11;
        const dark = Color.lerp(color, '#0b2a12', 0.35), light = Color.lerp(color, '#d8f0a0', 0.25);

        for (let i = 0; i < n; i++) {
            const h = Math.sin((seed + 1) * 12.9898 + i * 78.233) * 43758.5453;
            const rnd = h - Math.floor(h);
            const ang = -Math.PI / 2 + (i / (n - 1) - 0.5) * 2.5 + (rnd - 0.5) * 0.35;
            const len = size * (0.62 + rnd * 0.42) * (1 - Math.abs(i / (n - 1) - 0.5) * 0.5);
            const tx = base.x + Math.cos(ang) * len, ty = base.y + Math.sin(ang) * len * 0.95;
            const nx = -Math.sin(ang), ny = Math.cos(ang), w = Math.max(1.5, len * 0.17);
            const mx = (base.x + tx) / 2, my = (base.y + ty) / 2 - len * 0.12;

            ctx.fillStyle = i % 3 === 0 ? dark : i % 3 === 1 ? color : light;
            ctx.beginPath();
            ctx.moveTo(base.x, base.y);
            ctx.quadraticCurveTo(mx + nx * w, my + ny * w, tx, ty);
            ctx.quadraticCurveTo(mx - nx * w, my - ny * w, base.x, base.y);
            ctx.fill();
        }
    }

    /** One outer wall, only when the camera sees its inner face; windows, pictures and clocks on it. */
    private paintOuterWall(ctx: CanvasRenderingContext2D, f: Camera3DFrame, it: Item, eye: RackVec): void {
        const edge = it.edge!, side = edge.side;

        if (!OfficeLayout.edgeFacesEye(edge, {x: eye[0], y: eye[1]})) {
            return;
        }

        const L = this.look, b = it.box, wall = L.outerWall ?? L.wall;
        const inner: RackFaceSide = side === 'n' ? 'front' : side === 's' ? 'back' : side === 'w' ? 'right' : 'left';

        ctx.globalAlpha = this.highlighted !== null ? 0.55 : 1;
        for (const face of RackGeometry.faces(b, eye)) {
            const fill = face.side === inner ? L.wallInner ?? wall : face.side === 'top' ? Color.lerp(wall, '#ffffff', 0.3) : this.shade(wall, face.side);

            this.poly(ctx, f, face.pts, fill, L.edge, 0.8);
        }

        // a skirting line and the hung things, a hair inside the room
        const c = edge.c + (side === 'n' || side === 'e' ? -0.005 : 0.005);
        const at = (u: number, z: number): RackVec => side === 'n' || side === 's' ? [u, c, z] : [c, u, z];
        const quad = (u0: number, u1: number, z0: number, z1: number): RackVec[] => [at(u0, z0), at(u1, z0), at(u1, z1), at(u0, z1)];

        this.poly(ctx, f, quad(edge.u0, edge.u1, 0, 0.08), Color.lerp(wall, '#000000', 0.08), null);
        for (const w of this.plan.outerWalls?.items ?? []) {
            if (w.side === side && (w.edge !== undefined ? w.edge === edge.index : w.at >= edge.u0 - 1e-6 && w.at + w.width <= edge.u1 + 1e-6)) {
                this.wallItem(ctx, f, w, quad);
            }
        }
        ctx.globalAlpha = 1;
    }

    private wallItem(ctx: CanvasRenderingContext2D, f: Camera3DFrame, w: OfficeWallItem, quad: (u0: number, u1: number, z0: number, z1: number) => RackVec[]): void {
        const L = this.look, u0 = w.at, u1 = w.at + w.width;

        if (w.kind === 'window') {
            const z0 = w.bottom ?? 0.8, z1 = w.top ?? 2.3, frame = '#ffffff';
            const panes = Math.max(1, Math.round(w.width / 1.1));

            this.poly(ctx, f, quad(u0 - 0.05, u1 + 0.05, z0 - 0.06, z1 + 0.05), frame, L.edge, 0.8);
            for (let i = 0; i < panes; i++) {
                const a = u0 + (i / panes) * w.width + 0.04, b = u0 + ((i + 1) / panes) * w.width - 0.04;
                const pts = quad(a, b, z0 + 0.03, z1 - 0.03);

                this.poly(ctx, f, pts, L.glass ?? '#dfe9ee', null);
                // a soft diagonal reflection
                const r = quad(a + (b - a) * 0.15, a + (b - a) * 0.35, z0 + 0.1, z1 - 0.1);

                this.poly(ctx, f, [r[0]!, r[1]!, r[2]!, r[3]!], 'rgba(255,255,255,0.35)', null);
            }
            this.poly(ctx, f, quad(u0 - 0.08, u1 + 0.08, z0 - 0.1, z0 - 0.04), Color.lerp(frame, '#000000', 0.1), null);
        } else if (w.kind === 'screen') {
            const z0 = w.bottom ?? 1.1, z1 = w.top ?? 2.1, glow = w.colors?.[0] ?? '#3b82f6', frame = w.colors?.[1] ?? '#0b0f1a';

            this.poly(ctx, f, quad(u0, u1, z0, z1), frame, L.edge, 1);
            this.poly(ctx, f, quad(u0 + 0.05, u1 - 0.05, z0 + 0.05, z1 - 0.05), Color.lerp(frame, glow, 0.35), null);
            // a picture: soft blobs + a few lines in the glow colour
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            for (let i = 0; i < 7; i++) {
                const h = Math.sin((u0 * 31 + i * 17.3) * 12.9898) * 43758.5453, r1 = h - Math.floor(h);
                const h2 = Math.sin((u0 * 13 + i * 7.1) * 78.233) * 12345.678, r2 = h2 - Math.floor(h2);
                const ua = u0 + 0.12 + r1 * (u1 - u0 - 0.5), ub = ua + 0.15 + r2 * 0.3;
                const za = z0 + 0.12 + r2 * (z1 - z0 - 0.35), zb = za + 0.08 + r1 * 0.12;

                this.poly(ctx, f, quad(ua, ub, za, zb), Color.withAlpha(glow, 0.35 + r1 * 0.35), null);
            }
            ctx.restore();
        } else if (w.kind === 'board') {
            const z0 = w.bottom ?? 1.1, z1 = w.top ?? 2.0;

            this.poly(ctx, f, quad(u0, u1, z0, z1), '#8a6a45', L.edge, 1);
            this.poly(ctx, f, quad(u0 + 0.05, u1 - 0.05, z0 + 0.05, z1 - 0.05), '#b98a5a', null);
            let n = 0;

            for (let z = z0 + 0.12; z < z1 - 0.2; z += 0.24) {
                for (let u = u0 + 0.12; u < u1 - 0.22; u += 0.26) {
                    this.poly(ctx, f, quad(u, u + 0.17, z, z + 0.16), (w.colors ?? OfficeFloor.NOTES)[n++ % (w.colors ?? OfficeFloor.NOTES).length]!, null);
                }
            }
        } else if (w.kind === 'art') {
            const z0 = w.bottom ?? 1.3, z1 = w.top ?? 2.0, cols = w.colors ?? ['#f0a35e', '#6aa6a0', '#f3d7a7'];

            this.poly(ctx, f, quad(u0, u1, z0, z1), '#fbf7f0', '#cdbfa8', 1.5);
            this.poly(ctx, f, quad(u0 + 0.08, u0 + (u1 - u0) * 0.55, z0 + 0.08, z0 + (z1 - z0) * 0.55), cols[0]!, null);
            this.poly(ctx, f, quad(u0 + (u1 - u0) * 0.45, u1 - 0.08, z0 + 0.08, z1 - 0.25), cols[1 % cols.length]!, null);
            this.poly(ctx, f, quad(u0 + (u1 - u0) * 0.2, u0 + (u1 - u0) * 0.5, z1 - 0.3, z1 - 0.1), cols[2 % cols.length]!, null);
        } else {
            const zc = ((w.bottom ?? 1.9) + (w.top ?? 2.3)) / 2, r = w.width / 2;
            const pts: RackVec[] = [];

            for (let i = 0; i < 24; i++) {
                const a = i / 24 * Math.PI * 2;

                pts.push(quad(u0 + r + Math.cos(a) * r, u0 + r + Math.cos(a) * r, zc + Math.sin(a) * r, zc + Math.sin(a) * r)[0]!);
            }
            this.poly(ctx, f, pts, '#ffffff', '#3a3328', 1.6);

            const c = quad(u0 + r, u0 + r, zc, zc)[0]!, h1 = quad(u0 + r, u0 + r, zc + r * 0.6, zc)[3]!, h2 = quad(u0 + r + r * 0.45, u0 + r, zc, zc)[0]!;
            const C = f.project(c[0], c[1], c[2]), H1 = f.project(h1[0], h1[1], h1[2]), H2 = f.project(h2[0], h2[1], h2[2]);

            ctx.strokeStyle = '#3a3328';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(H1.x, H1.y);
            ctx.lineTo(C.x, C.y);
            ctx.lineTo(H2.x, H2.y);
            ctx.stroke();
        }
    }

    /** A rounded rectangle lying on the floor (rugs, diorama zones). */
    private roundFloorRect(ctx: CanvasRenderingContext2D, f: Camera3DFrame, x: number, y: number, w: number, h: number, r: number, fill: string): void {
        const rr = Math.min(r, w / 2, h / 2), z = 0.003;
        const pts: RackVec[] = [];
        const corner = (cx: number, cy: number, a0: number): void => {
            for (let i = 0; i <= 6; i++) {
                const a = a0 + i / 6 * Math.PI / 2;

                pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, z]);
            }
        };

        corner(x + w - rr, y + rr, -Math.PI / 2);
        corner(x + w - rr, y + h - rr, 0);
        corner(x + rr, y + h - rr, Math.PI / 2);
        corner(x + rr, y + rr, Math.PI);
        this.poly(ctx, f, pts, fill, null);
    }

    // ── avatar markers (diorama) ──

    /** Collects avatars of seated people / walkers and "+" over free desks, far to near. */
    private collectMarkers(f: Camera3DFrame): Marker[] {
        const out: Marker[] = [];

        if (!this.opts.avatars && !this.opts.freeMarkers) {
            return out;
        }
        this.plan.desks.forEach((d) => {
            const occ = this.seats.get(d.id) ?? null;
            const a = this.anims.get(d.id);
            const s = OfficeLayout.seat(d);

            if (occ !== null && this.opts.avatars) {
                const p = f.project(s.x, s.y, 1.55);
                const scale = a?.kind === 'fill' ? OfficeFloor.backOut(Math.min(1, (this.clock - a.start) / 0.55)) : 1;

                out.push({x: p.x, y: p.y, depth: p.depth, k: p.k, occ, desk: d.id, alpha: this.dimmed(d.id, d.zone, occ.id) ? 0.3 : 1, scale});
            } else if (occ === null && a?.kind === 'leave' && this.opts.avatars) {
                const p = f.project(s.x, s.y, 1.55), t = (this.clock - a.start) / 0.5;

                if (t < 1) {
                    out.push({x: p.x, y: p.y, depth: p.depth, k: p.k, occ: a.occ, desk: d.id, alpha: 1 - t, scale: 1 - t * 0.4});
                }
            } else if (occ === null && this.opts.freeMarkers && ![...this.walkers.values()].some((w) => w.desk === d.id)) {
                const p = f.project(s.x, s.y, 1.15);

                out.push({x: p.x, y: p.y, depth: p.depth, k: p.k, occ: null, desk: d.id, alpha: this.dimmed(d.id, d.zone) ? 0.3 : 1, scale: 1});
            }
        });
        if (this.opts.avatars) {
            for (const w of this.walkers.values()) {
                const q = this.walkerPos(w), bob = Math.abs(Math.sin(this.clock * 8)) * 0.06;
                const p = f.project(q.x, q.y, 1.6 + bob);

                out.push({x: p.x, y: p.y, depth: p.depth, k: p.k, occ: w.occ, desk: null, alpha: 1, scale: 1});
            }
        }

        return out.filter((m) => m.depth > 0).sort((a, b) => b.depth - a.depth);
    }

    /** Status dots over seated figures and walkers (`OfficeOccupant.beacon`), over everything else. */
    private paintBeacons(ctx: CanvasRenderingContext2D, f: Camera3DFrame): void {
        if (this.opts.avatars) {
            return;
        }

        const dots: Array<{x: number; y: number; depth: number; k: number; color: string; alpha: number}> = [];

        this.plan.desks.forEach((d) => {
            const occ = this.seats.get(d.id);

            if (occ?.beacon) {
                const s = OfficeLayout.seat(d), p = f.project(s.x, s.y, 1.72);

                dots.push({x: p.x, y: p.y, depth: p.depth, k: p.k, color: occ.beacon, alpha: this.dimmed(d.id, d.zone, occ.id) ? 0.3 : 1});
            }
        });
        for (const w of [...this.walkers.values(), ...[...this.standers.values()].map((st) => ({occ: st.occ, path: [{x: st.x, y: st.y}], length: 0}) as unknown as Walker)]) {
            if (w.occ.beacon) {
                const q = w.length === 0 ? w.path[0]! : this.walkerPos(w), p = f.project(q.x, q.y, 2.05);

                dots.push({x: p.x, y: p.y, depth: p.depth, k: p.k, color: w.occ.beacon, alpha: 1});
            }
        }
        dots.sort((a, b) => b.depth - a.depth);
        for (const m of dots) {
            if (m.depth <= 0) {
                continue;
            }

            const r = Math.max(3.5, Math.min(8, 0.1 * m.k)), pulse = (Math.sin(this.clock * 3.2 + m.x * 0.05) + 1) / 2;

            ctx.globalAlpha = m.alpha;
            ctx.fillStyle = Color.withAlpha(m.color, 0.18 + 0.14 * pulse);
            ctx.beginPath();
            ctx.arc(m.x, m.y, r * (1.8 + 0.5 * pulse), 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(m.x, m.y, r + 1.6, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = m.color;
            ctx.beginPath();
            ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 1;
    }

    private paintMarkers(ctx: CanvasRenderingContext2D, f: Camera3DFrame): void {
        this.markers = this.collectMarkers(f);
        for (const m of this.markers) {
            ctx.globalAlpha = m.alpha;
            if (m.occ === null) {
                this.freeMarker(ctx, m);
            } else {
                this.avatar(ctx, m, f);
            }
        }
        ctx.globalAlpha = 1;
    }

    /** Radius (px) of an avatar marker at a projected point. */
    private markerRadius(m: Marker, free = false): number {
        const r = (free ? 0.2 : 0.34) * m.k;

        return Math.max(free ? 6 : 9, Math.min(free ? 13 : 24, r)) * m.scale;
    }

    private avatar(ctx: CanvasRenderingContext2D, m: Marker, f: Camera3DFrame): void {
        const occ = m.occ!, r = this.markerRadius(m);

        if (r <= 0.5) {
            return;
        }

        const sel = m.desk !== null && (m.desk === this.selected || m.desk === this.hoverDesk);
        const ring = m.desk !== null && m.desk === this.selected ? this.look.select : occ.ring ?? '#ffffff';

        void f;
        // soft drop shadow
        ctx.fillStyle = 'rgba(40,30,20,0.22)';
        ctx.beginPath();
        ctx.ellipse(m.x, m.y + r * 0.9, r * 0.8, r * 0.28, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = ring;
        ctx.beginPath();
        ctx.arc(m.x, m.y, r + (sel ? 3 : 2), 0, Math.PI * 2);
        ctx.fill();
        if (sel && m.desk === this.selected) {
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(m.x, m.y, r + 4.2, 0, Math.PI * 2);
            ctx.stroke();
        }

        const img = occ.image ? this.images.get(occ.image) : null;

        ctx.save();
        ctx.beginPath();
        ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
        ctx.clip();
        if (img) {
            ctx.drawImage(img, m.x - r, m.y - r, r * 2, r * 2);
        } else {
            ctx.fillStyle = occ.color;
            ctx.fillRect(m.x - r, m.y - r, r * 2, r * 2);
            ctx.fillStyle = '#ffffff';
            ctx.font = `700 ${Math.round(r * 0.8)}px ${ChartSurface.FONT_FAMILY}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(occ.initials ?? OfficeFloor.initials(occ.name), m.x, m.y + r * 0.05);
        }
        ctx.restore();
    }

    private freeMarker(ctx: CanvasRenderingContext2D, m: Marker): void {
        const r = this.markerRadius(m, true), c = this.look.free ?? '#4fb983';
        const hover = m.desk !== null && (m.desk === this.hoverDesk || m.desk === this.selected);

        ctx.fillStyle = hover ? c : 'rgba(255,255,255,0.92)';
        ctx.strokeStyle = Color.withAlpha(c, 0.55);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(m.x, m.y, r + (hover ? 2 : 0), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = hover ? '#ffffff' : c;
        ctx.lineWidth = Math.max(1.6, r * 0.22);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(m.x - r * 0.45, m.y);
        ctx.lineTo(m.x + r * 0.45, m.y);
        ctx.moveTo(m.x, m.y - r * 0.45);
        ctx.lineTo(m.x, m.y + r * 0.45);
        ctx.stroke();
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
        const still = w.length === 0;
        const bob = still ? 0 : Math.abs(Math.sin(this.clock * 9)) * 0.04;

        ctx.globalAlpha = this.dimmed(w.id, undefined, w.id) ? 0.35 : 1;
        // legs
        const hip = f.project(p.x, p.y, 0.82 + bob), foot = f.project(p.x, p.y, 0.02);
        const k = hip.k, swing = still ? 0 : Math.sin(this.clock * 9) * 0.09 * k;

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

        ctx.fillStyle = occ.head ?? occ.color;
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
        for (const w of this.opts.walkRoutes ? this.walkers.values() : []) {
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

            const s = OfficeLayout.seat(d), p = f.project(s.x, s.y, this.opts.avatars ? 2.0 : 1.62);

            if (p.depth > 0) {
                pills.push({x: p.x, y: p.y, occ, strong: desk === this.selected || desk === this.hoverDesk});
            }
        }
        for (const w of this.walkers.values()) {
            const q = this.walkerPos(w), p = f.project(q.x, q.y, this.opts.avatars ? 2.05 : 1.95);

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
                    this.setOccupant(w.desk, w.occ, {animate: !w.quiet});
                } else if (w.stay) {
                    const end = w.path[w.path.length - 1]!;

                    this.standers.set(w.id, {occ: w.occ, x: end.x, y: end.y});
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

        // floating markers are drawn last, so they win (nearest first)
        for (let i = this.markers.length - 1; i >= 0; i--) {
            const m = this.markers[i]!;

            if (m.desk !== null && Math.hypot(sx - m.x, sy - m.y) <= this.markerRadius(m, m.occ === null) + 3) {
                return m.desk;
            }
        }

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
