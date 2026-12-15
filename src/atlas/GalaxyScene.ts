import { ChartSurface } from '../chart/ChartSurface';
import { Random } from '../util/Random';
import { Camera3D, Camera3DFrame, Camera3DState } from '../view/Camera3D';
import { Camera3DControls } from '../view/Camera3DControls';
import { DiscBasis, GalaxySceneGeometry, LabelBox, SceneVec3 } from './GalaxySceneGeometry';

/** A galaxy (or any flat glowing thing): a square texture lying in a tilted plane. */
export interface SceneDisc {
    id: string;
    label?: string;
    sublabel?: string;
    /** Centre, world units (z up). */
    x: number;
    y: number;
    z: number;
    /** Radius used for fitting, picking and level of detail. */
    radius: number;
    /** Square texture covering [−extent, extent]² of the disc plane (e.g. a `GalaxyPainter` texture); null = a soft glow. */
    texture?: HTMLCanvasElement | null;
    /** Half size the texture covers (default 1.2 × radius, as `GalaxyPainter` paints). */
    extent?: number;
    /** Plane: see `GalaxySceneGeometry.discBasis` (degrees); ignored when `basis` is given. */
    inclination?: number;
    node?: number;
    spin?: number;
    /** The plane as two unit vectors (e.g. from `GalaxySceneGeometry.skyDisc`); wins over inclination/node/spin. */
    basis?: {u: SceneVec3; v: SceneVec3};
    /** Glow colour when there is no texture, and the colour of the selection ring. */
    color?: string;
    /** 0…1 (default 1). */
    opacity?: number;
    data?: unknown;
}

export type SceneMarkerKind = 'gate' | 'dot' | 'star' | 'square' | 'diamond' | 'ship';

/** A clickable point: a planet, a station, a ship. */
export interface SceneMarker {
    id: string;
    label: string;
    sublabel?: string;
    x: number;
    y: number;
    z: number;
    color?: string;
    kind?: SceneMarkerKind;
    /** Size in px (default 5). */
    size?: number;
    /** Detail of this disc: the marker fades in once the disc is `minDiscPx` px in radius on screen. */
    disc?: string;
    minDiscPx?: number;
    /** Label priority when labels collide (higher wins, default 0). */
    priority?: number;
    /** The label shows only once the marker's disc is this many px in radius (hover / selection always show it). */
    labelMinDiscPx?: number;
    /** Drawn crossed out (lost, destroyed). */
    lost?: boolean;
    /** World direction a 'ship' points to. */
    heading?: SceneVec3;
    /** Camera distance `focus` flies to (default: a tenth of the current distance, at least the scene's minimum). */
    focusDistance?: number;
    data?: unknown;
}

/** A polyline in space: a route, an arm, a ring. */
export interface ScenePath {
    id: string;
    points: SceneVec3[];
    color?: string;
    width?: number;
    dash?: number[];
    /** Dash flow speed in px/s (needs `dash`). */
    flow?: number;
    alpha?: number;
    /** Text drawn at `labelAt` (0…1 along the path, default 0.5). */
    label?: string;
    labelAt?: number;
    disc?: string;
    minDiscPx?: number;
    closed?: boolean;
}

/** A plain star for detail (no picking). */
export interface ScenePoint {
    x: number;
    y: number;
    z: number;
    color?: string;
    /** px, default 1. */
    size?: number;
    alpha?: number;
}

export interface GalaxySceneData {
    discs?: SceneDisc[];
    markers?: SceneMarker[];
    paths?: ScenePath[];
    points?: ScenePoint[];
    /** `points` fade in with this disc (radius in px, see `SceneMarker.minDiscPx`). */
    pointsDisc?: {disc: string; minDiscPx: number};
}

export interface GalaxySceneOptions extends GalaxySceneData {
    /** Start / home pose (degrees, world units). */
    view?: Partial<Camera3DState>;
    fov?: number;
    minDistance?: number;
    maxDistance?: number;
    /** Background sky stars (default 1400). */
    stars?: number;
    background?: string;
    /** Degrees per second the camera turns by itself while nobody drags (default 0). */
    autoRotate?: number;
    labels?: boolean;
    /** Fly to a clicked marker / disc (default true). */
    focusOnClick?: boolean;
    /** Ignore system reduced-motion (default 'auto'). */
    motion?: 'auto' | 'full' | 'reduced';
    seed?: number;
}

export interface SceneMarkerEvent {
    id: string;
    marker: SceneMarker;
    x: number;
    y: number;
}

export interface SceneDiscEvent {
    id: string;
    disc: SceneDisc;
    x: number;
    y: number;
}

export interface GalaxySceneEvents extends Record<string, unknown> {
    markerHover: SceneMarkerEvent | null;
    markerClick: SceneMarkerEvent;
    discHover: SceneDiscEvent | null;
    discClick: SceneDiscEvent;
    /** The camera moved (drag, wheel, fly). */
    viewChange: Camera3DState;
    /** Click on empty space. */
    backgroundClick: {x: number; y: number};
}

interface DiscState {
    disc: SceneDisc;
    basis: DiscBasis;
    /** Screen radius and rim polygon of the last frame. */
    px: number;
    rim: Array<{x: number; y: number}>;
    sx: number;
    sy: number;
    depth: number;
}

interface MarkerScreen {
    x: number;
    y: number;
    r: number;
    depth: number;
    alpha: number;
}

/**
 * An interactive 3D map of galaxies and the worlds in them on one canvas:
 * textured discs (galaxies) in tilted planes, markers (planets, stations,
 * ships) that fade in once their galaxy is big enough on screen, paths
 * (routes, arms, rings) and crisp detail stars. Drag turns, right/Shift-drag
 * pans, the wheel zooms, a click flies to a marker or a disc (`focus`),
 * double-click goes home. Textures are drawn through per-tile affine maps,
 * more tiles the closer the camera is. Labels are decluttered by priority.
 */
export class GalaxyScene extends ChartSurface<GalaxySceneEvents> {

    private readonly camera: Camera3D;
    private readonly controls: Camera3DControls;
    private discs: DiscState[] = [];
    private markers: SceneMarker[] = [];
    private paths: ScenePath[] = [];
    private points: ScenePoint[] = [];
    private pointsDisc: {disc: string; minDiscPx: number} | null = null;
    private screens: MarkerScreen[] = [];
    private sky: Array<{d: SceneVec3; a: number; s: number; c: string; t: number}> = [];
    private readonly home: Camera3DState;
    private readonly bg: string;
    private autoRotate: number;
    private showLabels: boolean;
    private readonly focusOnClick: boolean;
    private readonly motion: 'auto' | 'full' | 'reduced';
    private readonly reducedQuery: MediaQueryList | null;
    private hoverMarker = -1;
    private hoverDisc = -1;
    private selected: string | null = null;
    private highlighted: Set<string> | null = null;
    private visible: Set<string> | null = null;
    private isPaused = false;
    private last = -1;
    private clock = 0;
    private lastSize = '';
    private readonly minDistance: number;

    public constructor(container: HTMLElement, options: GalaxySceneOptions = {}) {
        super(container, {background: options.background ?? '#03050b'});
        this.bg = options.background ?? '#03050b';
        this.minDistance = options.minDistance ?? 1;
        this.home = {yaw: 0, pitch: 35, distance: 1000, tx: 0, ty: 0, tz: 0, ...options.view};
        this.autoRotate = options.autoRotate ?? 0;
        this.showLabels = options.labels ?? true;
        this.focusOnClick = options.focusOnClick ?? true;
        this.motion = options.motion ?? 'auto';
        this.reducedQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
        this.camera = new Camera3D({...this.home}, {
            up: 'z', fov: options.fov ?? 40,
            limits: {pitch: [-89, 89], distance: [this.minDistance, options.maxDistance ?? 1e12]}
        });
        this.controls = new Camera3DControls(this.canvas, this.camera, {wheel: 'centre', pan: 'screen', home: null, wheelSpeed: 0.0016});
        this.controls.on('change', this.onCameraChange);
        this.controls.on('release', this.onRelease);
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.canvas.addEventListener('dblclick', this.onDblClick);
        this.canvas.style.cursor = 'grab';
        this.buildSky(options.seed ?? 11, Math.max(0, Math.round(options.stars ?? 1400)));
        this.setScene(options);
    }

    public get paused(): boolean {
        return this.isPaused;
    }

    public get reducedMotion(): boolean {
        return this.motion === 'reduced' || (this.motion === 'auto' && this.reducedQuery?.matches === true);
    }

    /** Replaces the given parts of the scene (copied); parts left out stay. */
    public setScene(data: GalaxySceneData): this {
        if (data.discs !== undefined) {
            this.discs = data.discs.map((d) => ({
                disc: {...d, basis: d.basis ? {u: [...d.basis.u] as SceneVec3, v: [...d.basis.v] as SceneVec3} : undefined},
                basis: d.basis ? {u: [...d.basis.u] as SceneVec3, v: [...d.basis.v] as SceneVec3, n: GalaxySceneGeometry.cross(d.basis.u, d.basis.v)}
                    : GalaxySceneGeometry.discBasis(d.inclination ?? 0, d.node ?? 0, d.spin ?? 0),
                px: 0, rim: [], sx: 0, sy: 0, depth: 0
            }));
            this.hoverDisc = -1;
        }
        if (data.markers !== undefined) {
            this.markers = data.markers.map((m) => ({...m, heading: m.heading ? [...m.heading] as SceneVec3 : undefined}));
            this.screens = [];
            this.hoverMarker = -1;
        }
        if (data.paths !== undefined) {
            this.paths = data.paths.map((p) => ({...p, points: p.points.map((q) => [...q] as SceneVec3), dash: p.dash ? [...p.dash] : undefined}));
        }
        if (data.points !== undefined) {
            this.points = data.points.map((p) => ({...p}));
        }
        if (data.pointsDisc !== undefined) {
            this.pointsDisc = {...data.pointsDisc};
        }
        this.redraw();

        return this;
    }

    public getScene(): Required<Omit<GalaxySceneData, 'pointsDisc'>> {
        return {
            discs: this.discs.map((d) => ({...d.disc})),
            markers: this.markers.map((m) => ({...m})),
            paths: this.paths.map((p) => ({...p, points: p.points.map((q) => [...q] as SceneVec3)})),
            points: this.points.map((p) => ({...p}))
        };
    }

    /** Moves / changes one marker (e.g. a travelling ship) without rebuilding the scene. */
    public updateMarker(id: string, patch: Partial<Omit<SceneMarker, 'id'>>): this {
        const m = this.markers.find((x) => x.id === id);

        if (m !== undefined) {
            Object.assign(m, patch, patch.heading ? {heading: [...patch.heading]} : {});
            this.redraw();
        }

        return this;
    }

    /** Flies to a marker or disc (by id) or to a point; `distance` overrides the automatic one. */
    public focus(target: string | {x: number; y: number; z: number; radius?: number}, options: {distance?: number; ms?: number; pitch?: number; yaw?: number} = {}): this {
        let goal: {x: number; y: number; z: number; distance: number} | null = null;
        const cur = this.camera.getState();

        if (typeof target === 'string') {
            const m = this.markers.find((x) => x.id === target);
            const d = this.discs.find((x) => x.disc.id === target)?.disc;

            if (m !== undefined) {
                goal = {x: m.x, y: m.y, z: m.z, distance: options.distance ?? m.focusDistance ?? Math.max(this.minDistance, cur.distance * 0.1)};
            } else if (d !== undefined) {
                goal = {x: d.x, y: d.y, z: d.z, distance: options.distance ?? this.camera.fitDistance(d.radius, 1.15)};
            }
        } else {
            goal = {x: target.x, y: target.y, z: target.z,
                distance: options.distance ?? (target.radius !== undefined ? this.camera.fitDistance(target.radius, 1.15) : cur.distance)};
        }
        if (goal === null) {
            return this;
        }

        const pose: Partial<Camera3DState> = {tx: goal.x, ty: goal.y, tz: goal.z, distance: Math.max(this.minDistance, goal.distance)};

        if (options.pitch !== undefined) {
            pose.pitch = options.pitch;
        }
        if (options.yaw !== undefined) {
            pose.yaw = options.yaw;
        }
        if (this.reducedMotion || options.ms === 0) {
            this.camera.setState(pose);
        } else {
            this.camera.flyTo(pose, options.ms ?? 1200);
        }
        this.redraw();

        return this;
    }

    /** Back to the start pose. */
    public resetView(ms = 1000): this {
        if (this.reducedMotion || ms === 0) {
            this.camera.setState({...this.home});
        } else {
            this.camera.flyTo({...this.home}, ms);
        }
        this.redraw();

        return this;
    }

    /** Jumps (ms = 0) or flies to a pose. */
    public setCamera(state: Partial<Camera3DState>, ms = 0): this {
        if (ms > 0 && !this.reducedMotion) {
            this.camera.flyTo(state, ms);
        } else {
            this.camera.setState(state);
        }
        this.redraw();

        return this;
    }

    public getCamera(): Camera3DState {
        return this.camera.getState();
    }

    /** Sets the start pose `resetView` / double-click return to. */
    public setHome(state: Partial<Camera3DState>): this {
        Object.assign(this.home, state);

        return this;
    }

    /** Ring + bright label on one marker (null = none). */
    public select(id: string | null): this {
        this.selected = id;
        this.redraw();

        return this;
    }

    public getSelection(): string | null {
        return this.selected;
    }

    /** Dims everything but these markers / discs (null = none dimmed). */
    public highlight(ids: readonly string[] | null): this {
        this.highlighted = ids === null ? null : new Set(ids);
        this.redraw();

        return this;
    }

    /** Shows only these markers (null = all). Discs and paths stay. */
    public setVisible(ids: readonly string[] | null): this {
        this.visible = ids === null ? null : new Set(ids);
        this.hoverMarker = -1;
        this.redraw();

        return this;
    }

    public setLabels(on: boolean): this {
        this.showLabels = on;
        this.redraw();

        return this;
    }

    public setAutoRotate(degPerSecond: number): this {
        this.autoRotate = degPerSecond;
        this.redraw();

        return this;
    }

    public setPaused(paused: boolean): this {
        this.isPaused = paused;
        if (!paused) {
            this.last = -1;
            this.redraw();
        }

        return this;
    }

    /** Screen position of a marker in the last frame (null when hidden or behind the camera). */
    public markerPoint(id: string): {x: number; y: number} | null {
        const i = this.markers.findIndex((m) => m.id === id);
        const s = this.screens[i];

        return s !== undefined && s.depth > 0 && s.alpha > 0 ? {x: s.x, y: s.y} : null;
    }

    /** Radius of a disc on screen in the last frame (px). */
    public discPx(id: string): number {
        return this.discs.find((d) => d.disc.id === id)?.px ?? 0;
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
        const still = this.reducedMotion;

        this.last = timeMs;
        this.syncViewport();
        if (!this.isPaused) {
            this.clock += dt;
            if (!still && this.autoRotate !== 0 && !this.controls.dragging && !this.camera.moving) {
                this.camera.setState({yaw: this.camera.getState().yaw + this.autoRotate * dt});
            }
        }

        const moving = this.camera.step(timeMs);

        if (moving) {
            this.events.emit('viewChange', this.camera.getState());
        }

        const animated = this.paint(ctx);

        return moving || (!this.isPaused && !still && (this.autoRotate !== 0 || animated));
    }

    // ── painting ──

    private paint(ctx: CanvasRenderingContext2D): boolean {
        const f = this.camera.frame();
        let animated = false;

        ctx.fillStyle = this.bg;
        ctx.fillRect(0, 0, this.width, this.height);
        this.paintSky(ctx, f);
        this.measureDiscs(f);
        this.paintDiscs(ctx, f);
        this.paintPoints(ctx, f);
        animated = this.paintPaths(ctx, f) || animated;
        animated = this.paintMarkers(ctx, f) || animated;
        if (this.showLabels) {
            this.paintLabels(ctx);
        }

        return animated;
    }

    private paintSky(ctx: CanvasRenderingContext2D, f: Camera3DFrame): void {
        const eye = f.eyeWorld;
        const far = this.camera.getState().distance * 1e4;

        ctx.globalAlpha = 1;
        for (const s of this.sky) {
            const p = f.project(eye[0] + s.d[0] * far, eye[1] + s.d[1] * far, eye[2] + s.d[2] * far);

            if (p.depth <= 0 || p.x < -2 || p.y < -2 || p.x > this.width + 2 || p.y > this.height + 2) {
                continue;
            }
            ctx.globalAlpha = s.a * (this.reducedMotion ? 1 : 0.8 + 0.2 * Math.sin(this.clock * 1.3 + s.t));
            ctx.fillStyle = s.c;
            ctx.fillRect(p.x, p.y, s.s, s.s);
        }
        ctx.globalAlpha = 1;
    }

    private measureDiscs(f: Camera3DFrame): void {
        for (const d of this.discs) {
            const c = f.project(d.disc.x, d.disc.y, d.disc.z);

            d.sx = c.x;
            d.sy = c.y;
            d.depth = c.depth;
            d.px = c.depth > 0 ? c.k * d.disc.radius : 0;
            d.rim = [];
            if (c.depth > 0) {
                const centre: SceneVec3 = [d.disc.x, d.disc.y, d.disc.z];

                for (let k = 0; k < 24; k++) {
                    const a = (k / 24) * Math.PI * 2;
                    const w = GalaxySceneGeometry.onDisc(centre, d.basis, Math.cos(a) * d.disc.radius, Math.sin(a) * d.disc.radius);
                    const p = f.project(w[0], w[1], w[2]);

                    if (p.depth > 0) {
                        d.rim.push({x: p.x, y: p.y});
                    }
                }
            }
        }
    }

    private paintDiscs(ctx: CanvasRenderingContext2D, f: Camera3DFrame): void {
        const eye = f.eyeWorld;
        const order = this.discs.map((_, i) => i).sort((a, b) => this.discs[b]!.depth - this.discs[a]!.depth);

        for (const i of order) {
            const d = this.discs[i]!;
            const disc = d.disc;
            const dim = this.highlighted !== null && !this.highlighted.has(disc.id) ? 0.35 : 1;

            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = (disc.opacity ?? 1) * dim;
            if (disc.texture && d.depth > 0 && d.px < 14) {
                // too small to read: a soft dot so a far galaxy stays findable
                const r = Math.max(5, d.px * 2);
                const g = ctx.createRadialGradient(d.sx, d.sy, 0, d.sx, d.sy, r);

                g.addColorStop(0, disc.color ?? '#cfe0ff');
                g.addColorStop(1, 'rgba(0,0,0,0)');
                ctx.globalAlpha *= 0.9 * Math.max(0, 1 - d.px / 14);
                ctx.fillStyle = g;
                ctx.beginPath();
                ctx.arc(d.sx, d.sy, r, 0, Math.PI * 2);
                ctx.fill();
                ctx.globalAlpha = (disc.opacity ?? 1) * dim;
            }
            if (disc.texture) {
                this.paintTexture(ctx, f, d, eye);
            } else if (d.depth > 0 && d.px > 0.5) {
                const r = Math.max(2, d.px);
                const g = ctx.createRadialGradient(d.sx, d.sy, 0, d.sx, d.sy, r);

                g.addColorStop(0, disc.color ?? '#cfe0ff');
                g.addColorStop(1, 'rgba(0,0,0,0)');
                ctx.fillStyle = g;
                ctx.beginPath();
                ctx.arc(d.sx, d.sy, r, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.restore();
            if ((this.hoverDisc === i || this.selected === disc.id) && d.rim.length > 2) {
                ctx.save();
                ctx.strokeStyle = disc.color ?? 'rgba(111,195,255,.6)';
                ctx.globalAlpha = 0.6;
                ctx.setLineDash([4, 6]);
                ctx.lineWidth = 1.2;
                ctx.beginPath();
                d.rim.forEach((p, k) => (k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
                ctx.closePath();
                ctx.stroke();
                ctx.restore();
            }
        }
    }

    /** The texture in n × n tiles, each split into two triangles mapped exactly (the perspective error stays inside a tile). */
    private paintTexture(ctx: CanvasRenderingContext2D, f: Camera3DFrame, d: DiscState, eye: SceneVec3): void {
        const tex = d.disc.texture!;
        const E = d.disc.extent ?? d.disc.radius * 1.2;
        const S = tex.width;
        const dist = Math.hypot(eye[0] - d.disc.x, eye[1] - d.disc.y, eye[2] - d.disc.z);
        const n = d.px < 40 ? 1 : GalaxySceneGeometry.tileCount(E, dist);
        const centre: SceneVec3 = [d.disc.x, d.disc.y, d.disc.z];
        const near = this.camera.getState().distance * 0.02;

        if (d.px < 0.3) {
            return;
        }

        // projected grid corners, shared by neighbouring tiles
        const grid: Array<{x: number; y: number; depth: number}> = [];

        for (let j = 0; j <= n; j++) {
            for (let i = 0; i <= n; i++) {
                const w = GalaxySceneGeometry.onDisc(centre, d.basis, -E + (2 * E * i) / n, -E + (2 * E * j) / n);

                grid.push(f.project(w[0], w[1], w[2]));
            }
        }
        for (let j = 0; j < n; j++) {
            for (let i = 0; i < n; i++) {
                const k = [j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i].map((x) => grid[x]!);

                if (k.some((c) => c.depth < near)) {
                    continue;
                }

                const xs = k.map((c) => c.x), ys = k.map((c) => c.y);

                if (Math.max(...xs) < 0 || Math.min(...xs) > this.width || Math.max(...ys) < 0 || Math.min(...ys) > this.height) {
                    continue;
                }

                const t = (S * i) / n, tt = (S * (i + 1)) / n, s = (S * j) / n, ss = (S * (j + 1)) / n;
                const src: Array<[number, number]> = [[t, s], [tt, s], [tt, ss], [t, ss]];

                for (const tri of [[0, 1, 2], [0, 2, 3]]) {
                    const m = GalaxySceneGeometry.triangleAffine(tri.map((q) => src[q]!), tri.map((q) => [k[q]!.x, k[q]!.y] as [number, number]));

                    if (m === null) {
                        continue;
                    }

                    // clip a hair outside the triangle so neighbours meet without a seam
                    const cx = (k[tri[0]!]!.x + k[tri[1]!]!.x + k[tri[2]!]!.x) / 3, cy = (k[tri[0]!]!.y + k[tri[1]!]!.y + k[tri[2]!]!.y) / 3;

                    ctx.save();
                    ctx.beginPath();
                    tri.forEach((q, z) => {
                        const p = k[q]!, dx = p.x - cx, dy = p.y - cy, l = Math.hypot(dx, dy) || 1;
                        const x = p.x + (dx / l) * 0.6, y = p.y + (dy / l) * 0.6;

                        if (z === 0) {
                            ctx.moveTo(x, y);
                        } else {
                            ctx.lineTo(x, y);
                        }
                    });
                    ctx.closePath();
                    ctx.clip();
                    ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
                    ctx.drawImage(tex, t, s, tt - t, ss - s, t, s, tt - t, ss - s);
                    ctx.restore();
                }
            }
        }
    }

    private discReveal(id: string | undefined, min: number | undefined): number {
        if (id === undefined) {
            return 1;
        }

        const d = this.discs.find((x) => x.disc.id === id);

        return d === undefined ? 1 : GalaxySceneGeometry.reveal(d.px, min ?? 140);
    }

    private paintPoints(ctx: CanvasRenderingContext2D, f: Camera3DFrame): void {
        const a = this.pointsDisc === null ? 1 : this.discReveal(this.pointsDisc.disc, this.pointsDisc.minDiscPx);

        if (a <= 0.01 || this.points.length === 0) {
            return;
        }
        for (const p of this.points) {
            const s = f.project(p.x, p.y, p.z);

            if (s.depth <= 0 || s.x < -2 || s.y < -2 || s.x > this.width + 2 || s.y > this.height + 2) {
                continue;
            }
            ctx.globalAlpha = a * (p.alpha ?? 0.8);
            ctx.fillStyle = p.color ?? '#dfe8ff';
            const z = p.size ?? 1;

            ctx.fillRect(s.x - z / 2, s.y - z / 2, z, z);
        }
        ctx.globalAlpha = 1;
    }

    private paintPaths(ctx: CanvasRenderingContext2D, f: Camera3DFrame): boolean {
        let animated = false;

        for (const p of this.paths) {
            const a = this.discReveal(p.disc, p.minDiscPx) * (p.alpha ?? 0.7);

            if (a <= 0.01 || p.points.length < 2) {
                continue;
            }

            const pts = p.points.map((q) => f.project(q[0], q[1], q[2]));

            ctx.save();
            ctx.globalAlpha = a;
            ctx.strokeStyle = p.color ?? '#8fb8ff';
            ctx.lineWidth = p.width ?? 1.2;
            if (p.dash) {
                ctx.setLineDash(p.dash);
                if (p.flow) {
                    ctx.lineDashOffset = -this.clock * p.flow;
                    animated = true;
                }
            }
            ctx.beginPath();
            let open = false;

            pts.forEach((s) => {
                if (s.depth <= 0) {
                    open = false;
                    return;
                }
                if (open) {
                    ctx.lineTo(s.x, s.y);
                } else {
                    ctx.moveTo(s.x, s.y);
                    open = true;
                }
            });
            if (p.closed && pts[0]!.depth > 0 && pts[pts.length - 1]!.depth > 0) {
                ctx.lineTo(pts[0]!.x, pts[0]!.y);
            }
            ctx.stroke();
            ctx.restore();
            if (p.label && this.showLabels) {
                const at = Math.max(0, Math.min(pts.length - 1, Math.round((p.labelAt ?? 0.5) * (pts.length - 1))));
                const s = pts[at]!;

                if (s.depth > 0) {
                    this.text(ctx, p.label, s.x, s.y - 6, p.color ?? '#8fb8ff', 10.5, 500, a, 'center', 'bottom');
                }
            }
        }

        return animated;
    }

    private paintMarkers(ctx: CanvasRenderingContext2D, f: Camera3DFrame): boolean {
        const pulse = this.selected !== null;

        this.screens = this.markers.map((m) => {
            const s = f.project(m.x, m.y, m.z);
            const shown = this.visible === null || this.visible.has(m.id);
            const alpha = shown && s.depth > 0 ? this.discReveal(m.disc, m.minDiscPx) : 0;

            return {x: s.x, y: s.y, r: (m.size ?? 5) + 2, depth: s.depth, alpha};
        });

        const order = GalaxyScene.farToNear(this.screens.map((s) => s.depth));

        for (const i of order) {
            const m = this.markers[i]!, s = this.screens[i]!;

            if (s.alpha <= 0.02 || s.x < -30 || s.y < -30 || s.x > this.width + 30 || s.y > this.height + 30) {
                continue;
            }

            const dim = this.highlighted !== null && !this.highlighted.has(m.id) ? 0.25 : 1;
            const hot = i === this.hoverMarker || m.id === this.selected;
            const size = (m.size ?? 5) * (hot ? 1.3 : 1);
            const color = m.color ?? '#cfe0ff';

            ctx.globalAlpha = s.alpha * dim;
            if (m.id === this.selected) {
                ctx.strokeStyle = '#ffffff';
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.arc(s.x, s.y, size + 5 + Math.sin(this.clock * 3), 0, Math.PI * 2);
                ctx.stroke();
            }
            this.marker(ctx, f, m, s.x, s.y, size, color);
            if (m.lost) {
                ctx.strokeStyle = '#ff8a7a';
                ctx.lineWidth = 1.3;
                ctx.beginPath();
                ctx.moveTo(s.x - size * 0.8, s.y - size * 0.8);
                ctx.lineTo(s.x + size * 0.8, s.y + size * 0.8);
                ctx.stroke();
            }
        }
        ctx.globalAlpha = 1;

        return pulse;
    }

    private marker(ctx: CanvasRenderingContext2D, f: Camera3DFrame, m: SceneMarker, x: number, y: number, r: number, color: string): void {
        const kind = m.kind ?? 'gate';
        const a = ctx.globalAlpha;

        ctx.fillStyle = color;
        ctx.strokeStyle = color;
        switch (kind) {
        case 'gate':
            ctx.lineWidth = Math.max(1.2, r * 0.32);
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.stroke();
            for (let k = 0; k < 9; k++) {
                const t = -Math.PI / 2 + (k * 2 * Math.PI) / 9;

                ctx.fillRect(x + Math.cos(t) * r - 1, y + Math.sin(t) * r - 1, 2, 2);
            }
            ctx.globalAlpha = a * 0.35;
            ctx.fillStyle = '#7fc4ff';
            ctx.beginPath();
            ctx.arc(x, y, r * 0.6, 0, Math.PI * 2);
            ctx.fill();
            break;
        case 'star': {
            const g = ctx.createRadialGradient(x, y, 0, x, y, r * 2.4);

            g.addColorStop(0, color);
            g.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(x, y, r * 2.4, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(x, y, Math.max(1, r * 0.35), 0, Math.PI * 2);
            ctx.fill();
            break;
        }
        case 'square':
            ctx.fillRect(x - r, y - r, r * 2, r * 2);
            ctx.strokeStyle = this.bg;
            ctx.lineWidth = 2;
            ctx.strokeRect(x - r * 0.4, y - r * 0.4, r * 0.8, r * 0.8);
            break;
        case 'diamond':
            ctx.beginPath();
            ctx.moveTo(x, y - r);
            ctx.lineTo(x + r, y);
            ctx.lineTo(x, y + r);
            ctx.lineTo(x - r, y);
            ctx.closePath();
            ctx.fill();
            break;
        case 'ship': {
            let ang = 0;

            if (m.heading) {
                const step = this.camera.getState().distance * 0.01;
                const p = f.project(m.x, m.y, m.z), q = f.project(m.x + m.heading[0] * step, m.y + m.heading[1] * step, m.z + m.heading[2] * step);

                ang = Math.atan2(q.y - p.y, q.x - p.x);
            }
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(ang);
            ctx.beginPath();
            ctx.moveTo(r * 1.8, 0);
            ctx.lineTo(-r * 1.4, -r * 0.8);
            ctx.lineTo(-r * 0.8, 0);
            ctx.lineTo(-r * 1.4, r * 0.8);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
            break;
        }
        default:
            ctx.beginPath();
            ctx.arc(x, y, r * 0.7, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = a;
    }

    private paintLabels(ctx: CanvasRenderingContext2D): void {
        type Item = {box: LabelBox; text: string; sub?: string; x: number; y: number; color: string; alpha: number; bold: boolean; size: number};
        const items: Item[] = [];

        ctx.font = `600 11px ${ChartSurface.FONT_FAMILY}`;
        this.discs.forEach((d, i) => {
            const disc = d.disc;
            // a galaxy's name while it is a few px to a few hundred px big; fades once the camera is inside it
            const a = Math.min(1, d.px / 4) * Math.max(0, Math.min(1, 1 - (d.px - 380) / 260));

            if (!disc.label || a <= 0.03 || d.depth <= 0) {
                return;
            }

            const lowest = d.rim.reduce((m, p) => Math.max(m, p.y), d.sy);
            const y = Math.min(lowest + 6, d.sy + Math.max(10, d.px * 0.9));

            ctx.font = `700 13px ${ChartSurface.FONT_FAMILY}`;
            const w = Math.max(ctx.measureText(disc.label).width, disc.sublabel ? ctx.measureText(disc.sublabel).width * 0.85 : 0);

            items.push({box: {x: d.sx - w / 2, y, w, h: disc.sublabel ? 30 : 16, priority: 500 + (this.selected === disc.id || this.hoverDisc === i ? 1000 : 0) + Math.min(400, d.px)},
                text: disc.label, sub: disc.sublabel, x: d.sx, y, color: '#e8eef8', alpha: a, bold: true, size: 13});
        });
        this.markers.forEach((m, i) => {
            const s = this.screens[i];

            if (s === undefined || s.alpha <= 0.3 || s.depth <= 0 || s.x < -50 || s.x > this.width + 50 || s.y < -20 || s.y > this.height + 20) {
                return;
            }

            const hot = i === this.hoverMarker || m.id === this.selected;
            const size = hot ? 12 : 10.5;

            if (!hot && m.labelMinDiscPx !== undefined && m.disc !== undefined && (this.discs.find((d) => d.disc.id === m.disc)?.px ?? Infinity) < m.labelMinDiscPx) {
                return;
            }

            ctx.font = `600 ${size}px ${ChartSurface.FONT_FAMILY}`;
            const w = ctx.measureText(m.label).width;
            const y = s.y + (m.size ?? 5) + 4;
            const dim = this.highlighted !== null && !this.highlighted.has(m.id) ? 0.3 : 1;

            items.push({box: {x: s.x - w / 2, y, w, h: size + 3, priority: (hot ? 2000 : 0) + (m.priority ?? 0) + (this.highlighted?.has(m.id) ? 300 : 0)},
                text: m.label, sub: hot ? m.sublabel : undefined, x: s.x, y, color: hot ? '#ffffff' : '#cbd6e6', alpha: s.alpha * dim, bold: hot, size});
        });

        const keep = GalaxySceneGeometry.declutter(items.map((it) => it.box), 3);

        items.forEach((it, k) => {
            if (!keep[k]) {
                return;
            }
            this.text(ctx, it.text, it.x, it.y, it.color, it.size, it.bold ? 700 : 600, it.alpha, 'center', 'top');
            if (it.sub) {
                this.text(ctx, it.sub, it.x, it.y + it.size + 3, '#8fa0b8', Math.max(10, it.size - 2), 500, it.alpha, 'center', 'top');
            }
        });
    }

    private text(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, size: number, weight: number, alpha: number,
        align: CanvasTextAlign, base: CanvasTextBaseline): void {
        if (alpha <= 0.01) {
            return;
        }
        ctx.globalAlpha = alpha;
        ctx.font = `${weight} ${size}px ${ChartSurface.FONT_FAMILY}`;
        ctx.textAlign = align;
        ctx.textBaseline = base;
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(3,5,11,.85)';
        ctx.strokeText(text, x, y);
        ctx.fillStyle = color;
        ctx.fillText(text, x, y);
        ctx.globalAlpha = 1;
    }

    // ── setup / input ──

    private buildSky(seed: number, count: number): void {
        const r = new Random(seed);
        const colors = ['#ffffff', '#dfe8ff', '#bcd2ff', '#fff4dc', '#ffe2b8', '#ffc9a3'];

        this.sky = Array.from({length: count}, () => {
            const u = r.range(-1, 1), phi = r.range(0, Math.PI * 2), s = Math.sqrt(1 - u * u);
            const mag = Math.pow(r.next(), 2.4);

            return {d: [s * Math.cos(phi), s * Math.sin(phi), u] as SceneVec3, a: 0.15 + 0.6 * mag, s: mag > 0.8 ? 1.6 : 1,
                c: colors[Math.floor(r.next() * r.next() * colors.length)]!, t: r.range(0, 6.3)};
        });
    }

    private syncViewport(): void {
        const key = `${this.width}x${this.height}`;

        if (key === this.lastSize || this.width <= 0 || this.height <= 0) {
            return;
        }
        this.lastSize = key;
        this.camera.setViewport(this.width, this.height);
    }

    private pick(x: number, y: number): {marker: number; disc: number} {
        const marker = GalaxySceneGeometry.hit(this.screens.map((s) => (s.alpha > 0.3 ? s : {...s, depth: -1})), x, y, 5);

        if (marker >= 0) {
            return {marker, disc: -1};
        }

        // the nearest disc whose outline contains the point (small discs: a minimum radius)
        let disc = -1, best = Infinity;

        this.discs.forEach((d, i) => {
            if (d.depth <= 0) {
                return;
            }

            const inside = d.px < 14 ? Math.hypot(x - d.sx, y - d.sy) < 14 : GalaxyScene.inPolygon(d.rim, x, y);

            if (inside && d.depth < best && d.px < Math.max(this.width, this.height) * 0.9) {
                best = d.depth;
                disc = i;
            }
        });

        return {marker: -1, disc};
    }

    private readonly onMove = (e: PointerEvent): void => {
        if (this.controls.dragging) {
            return;
        }

        const p = this.local(e);
        const h = this.pick(p.x, p.y);

        if (h.marker !== this.hoverMarker) {
            this.hoverMarker = h.marker;
            this.events.emit('markerHover', h.marker >= 0 ? this.markerEvent(h.marker) : null);
            this.redraw();
        }
        if (h.disc !== this.hoverDisc) {
            this.hoverDisc = h.disc;
            this.events.emit('discHover', h.disc >= 0 ? this.discEvent(h.disc) : null);
            this.redraw();
        }
        this.canvas.style.cursor = h.marker >= 0 || h.disc >= 0 ? 'pointer' : 'grab';
    };

    private readonly onLeave = (): void => {
        if (this.hoverMarker >= 0) {
            this.hoverMarker = -1;
            this.events.emit('markerHover', null);
        }
        if (this.hoverDisc >= 0) {
            this.hoverDisc = -1;
            this.events.emit('discHover', null);
        }
        this.canvas.style.cursor = 'grab';
        this.redraw();
    };

    private readonly onRelease = (r: {moved: boolean; x: number; y: number}): void => {
        if (r.moved) {
            return;
        }

        const h = this.pick(r.x, r.y);

        if (h.marker >= 0) {
            const m = this.markers[h.marker]!;

            this.events.emit('markerClick', this.markerEvent(h.marker));
            if (this.focusOnClick) {
                this.focus(m.id);
            }
        } else if (h.disc >= 0) {
            const d = this.discs[h.disc]!.disc;

            this.events.emit('discClick', this.discEvent(h.disc));
            if (this.focusOnClick) {
                this.focus(d.id);
            }
        } else {
            this.events.emit('backgroundClick', {x: r.x, y: r.y});
        }
    };

    private readonly onDblClick = (): void => {
        this.resetView();
    };

    private readonly onCameraChange = (): void => {
        this.events.emit('viewChange', this.camera.getState());
        this.redraw();
    };

    private markerEvent(i: number): SceneMarkerEvent {
        const m = this.markers[i]!, s = this.screens[i];

        return {id: m.id, marker: {...m}, x: s?.x ?? 0, y: s?.y ?? 0};
    }

    private discEvent(i: number): SceneDiscEvent {
        const d = this.discs[i]!;

        return {id: d.disc.id, disc: {...d.disc}, x: d.sx, y: d.sy};
    }

    private static farToNear(depths: readonly number[]): number[] {
        return depths.map((_, i) => i).sort((a, b) => depths[b]! - depths[a]! || a - b);
    }

    private static inPolygon(poly: ReadonlyArray<{x: number; y: number}>, x: number, y: number): boolean {
        let inside = false;

        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const a = poly[i]!, b = poly[j]!;

            if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) {
                inside = !inside;
            }
        }

        return inside;
    }

}
