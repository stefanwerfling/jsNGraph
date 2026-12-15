import { Camera3D, Camera3DFrame, Camera3DState } from '../view/Camera3D';
import { Camera3DControls } from '../view/Camera3DControls';
import { Random } from '../util/Random';
import { ChartSurface } from './ChartSurface';
import { BeltOptions, BeltPoint, OrbitGeometry, OrbitPath, StarPoint, Vec3 } from './OrbitGeometry';

/** Surface style of a body. */
export type OrbitLook = 'rock' | 'gas' | 'ice' | 'ocean' | 'lava' | 'plain';

/** A body on an orbit: a service, a project, a planet. */
export interface OrbitBody extends OrbitPath {
    id: string;
    label: string;
    sublabel?: string;
    /** Disc radius, world units. Default 9. */
    size?: number;
    look?: OrbitLook;
    /** Main colour (any CSS colour the canvas understands). */
    color?: string;
    /** Second colour (bands, land, cracks). Default a lighter `color`. */
    accent?: string;
    /** A ring around it: true = default, or its colour and extent in body radii. */
    ring?: boolean | {color?: string; inner?: number; outer?: number; tilt?: number};
    /** Small moons circling it. */
    moons?: number;
    /** Status dot next to the label (CSS colour), e.g. online / experimental. */
    status?: string;
    /** Free host data, handed back in events. */
    data?: unknown;
}

/** The body in the middle. */
export interface OrbitCentre {
    label?: string;
    /** Disc radius, world units. Default 24. */
    size?: number;
    /** Glow colours inside → out. Default a warm sun. */
    colors?: [string, string, string];
}

export type OrbitMotion = 'auto' | 'full' | 'reduced';

export interface OrbitPortalOptions {
    bodies?: OrbitBody[];
    centre?: OrbitCentre | false;
    /** Background stars (default 2600; a third in low-power mode). */
    stars?: number;
    /** A dust belt around everything, or false. Default: radius 1.35 × the outermost orbit. */
    belt?: BeltOptions | false;
    /** How fast the belt turns about the centre, degrees per second (dots drift ±25 %). Default 0 = still. */
    beltSpin?: number;
    /** A second ring of far stars turning round the scene — thin, coloured points, the bright ones with a soft glow — or
     *  false. Default: radius 1.7 × the outermost orbit, 520 stars in 26 clumps, tilted 14°, `spin` 4 °/s, no `trails`. */
    flyers?: (BeltOptions & {spin?: number; trails?: boolean}) | false;
    seed?: number;
    /** Simulated seconds per second. Default 1. */
    speed?: number;
    /** Slow camera turn in degrees per second while nobody drags. Default 2.5. */
    autoRotate?: number;
    /** Starting yaw / pitch (deg). Default −20 / 28. */
    view?: {yaw?: number; pitch?: number};
    /** Free space around the scene in px (e.g. a text column on the left). */
    padding?: {top?: number; right?: number; bottom?: number; left?: number};
    /** Labels under the bodies. Default true. */
    labels?: boolean;
    /** Orbit lines. Default true. */
    orbits?: boolean;
    /** 'auto' (default) follows prefers-reduced-motion; 'reduced' stops orbits, turning and twinkle. */
    motion?: OrbitMotion;
    /** Fewer stars, no glows. Default false. */
    lowPower?: boolean;
    /** Click on a body focuses it (camera follows it). Default true. */
    focusOnClick?: boolean;
    background?: string;
    fov?: number;
}

export interface OrbitBodyEvent {
    id: string;
    body: OrbitBody;
    /** Screen position (px, relative to the element). */
    x: number;
    y: number;
}

export interface OrbitPortalEvents extends Record<string, unknown> {
    bodyHover: OrbitBodyEvent | null;
    bodyClick: OrbitBodyEvent;
    centreClick: {x: number; y: number};
    /** The followed body changed (null = back to the overview). */
    focusChange: {id: string | null};
}

/** A ring of dots turning about the centre (the dust belt, the flying stars). */
interface Layer {
    points: BeltPoint[];
    inclination: number;
    node: number;
    /** Degrees per second. */
    spin: number;
    angle: number;
    trails: boolean;
    /** Own colour per dot + glow for the bright ones (else one pale colour). */
    colored: boolean;
}

interface Placed {
    body: OrbitBody;
    seed: number;
    sprite: HTMLCanvasElement | null;
    pos: Vec3;
}

/**
 * An orbit scene as a portal: a glowing centre, bodies on tilted circular
 * orbits (painted surfaces, lit from the centre, rings, moons, labels with a
 * status dot), a far star shell and a clumpy dust belt, seen through an orbit
 * camera that turns slowly by itself. Drag turns, wheel zooms, hover names a
 * body, click follows it (`focus`), double-click / `resetView` goes back.
 * Honours prefers-reduced-motion (`motion`) and has a low-power mode. Pure
 * part: `OrbitGeometry`.
 */
export class OrbitPortal extends ChartSurface<OrbitPortalEvents> {

    private static readonly SPRITE = 96;
    private static readonly FOLLOW_MS = 1100;

    private bodies: Placed[] = [];
    private readonly centre: Required<OrbitCentre> | null;
    private readonly seed: number;
    private readonly starCount: number;
    private readonly beltOpts: BeltOptions | false | undefined;
    private stars: StarPoint[] = [];
    private belt: Layer = {points: [], inclination: 6, node: 30, spin: 0, angle: 0, trails: false, colored: false};
    private flyers: Layer = {points: [], inclination: 14, node: -40, spin: 4, angle: 0, trails: false, colored: true};
    private readonly flyerOpts: (BeltOptions & {spin?: number; trails?: boolean}) | false | undefined;
    private readonly glows = new Map<string, HTMLCanvasElement>();
    private readonly padding: {top: number; right: number; bottom: number; left: number};
    private readonly fov: number;
    private readonly view: {yaw: number; pitch: number};
    private readonly camera: Camera3D;
    private readonly controls: Camera3DControls;
    private readonly focusOnClick: boolean;
    private speed: number;
    private autoRotate: number;
    private showLabels: boolean;
    private showOrbits: boolean;
    private motion: OrbitMotion;
    private isLowPower: boolean;
    private isPaused = false;
    private clock = 0;
    private wall = 0;
    private last = -1;
    private hover = -1;
    private focusIdx = -1;
    /** 0 = overview … 1 = following the focused body. */
    private follow = 0;
    private followFrom: {x: number; y: number; z: number; d: number} = {x: 0, y: 0, z: 0, d: 1};
    private followDir = 0;
    private homeDistance = 1000;
    private highlighted: Set<string> | null = null;
    private lastSize = '';
    private discs: Array<{x: number; y: number; r: number; depth: number}> = [];
    private centreDisc: {x: number; y: number; r: number; depth: number} | null = null;
    private readonly reducedQuery: MediaQueryList | null;

    public constructor(container: HTMLElement, options: OrbitPortalOptions = {}) {
        super(container, {background: options.background ?? '#04070d'});
        this.centre = options.centre === false ? null : {
            label: options.centre?.label ?? '',
            size: options.centre?.size ?? 24,
            colors: options.centre?.colors ?? ['#fff7d6', '#ffb02e', '#e0541a']
        };
        this.seed = options.seed ?? 7;
        this.isLowPower = options.lowPower ?? false;
        this.starCount = Math.max(0, Math.round(options.stars ?? 2600));
        this.beltOpts = options.belt;
        this.belt.spin = options.beltSpin ?? 0;
        this.flyerOpts = options.flyers;
        this.flyers.spin = options.flyers === false ? 0 : options.flyers?.spin ?? 4;
        this.flyers.trails = options.flyers === false ? false : options.flyers?.trails ?? false;
        this.padding = {top: 0, right: 0, bottom: 0, left: 0, ...options.padding};
        this.fov = options.fov ?? 30;
        this.view = {yaw: options.view?.yaw ?? -20, pitch: options.view?.pitch ?? 28};
        this.speed = options.speed ?? 1;
        this.autoRotate = options.autoRotate ?? 2.5;
        this.showLabels = options.labels ?? true;
        this.showOrbits = options.orbits ?? true;
        this.motion = options.motion ?? 'auto';
        this.focusOnClick = options.focusOnClick ?? true;
        this.reducedQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
        this.camera = new Camera3D({...this.view, distance: 1000}, {up: 'z', fov: this.fov, limits: {pitch: [-85, 85], distance: [10, 200000]}});
        this.controls = new Camera3DControls(this.canvas, this.camera, {wheel: 'centre', pan: false, home: null});
        this.controls.on('change', this.onCameraChange);
        this.controls.on('release', this.onRelease);
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.canvas.addEventListener('dblclick', this.onDblClick);
        this.canvas.style.cursor = 'grab';
        this.setBodies(options.bodies ?? []);
    }

    public get paused(): boolean {
        return this.isPaused;
    }

    public get lowPower(): boolean {
        return this.isLowPower;
    }

    /** True when orbits, turning and twinkle are stopped (option or the system setting). */
    public get reducedMotion(): boolean {
        return this.motion === 'reduced' || (this.motion === 'auto' && this.reducedQuery?.matches === true);
    }

    /** Replaces the bodies (copied); a focused body that still exists stays focused. */
    public setBodies(bodies: readonly OrbitBody[]): this {
        const focused = this.focusIdx >= 0 ? this.bodies[this.focusIdx]!.body.id : null;

        this.bodies = bodies.map((b) => ({
            body: {...b, ring: typeof b.ring === 'object' ? {...b.ring} : b.ring},
            seed: OrbitGeometry.hash(b.id) ^ this.seed,
            sprite: null,
            pos: OrbitGeometry.position(b, this.clock)
        }));
        this.focusIdx = focused === null ? -1 : this.bodies.findIndex((p) => p.body.id === focused);
        if (focused !== null && this.focusIdx < 0) {
            this.follow = 0;
        }
        this.hover = -1;
        this.buildSky();
        this.lastSize = '';
        this.redraw();

        return this;
    }

    public getBodies(): OrbitBody[] {
        return this.bodies.map((p) => ({...p.body, ring: typeof p.body.ring === 'object' ? {...p.body.ring} : p.body.ring}));
    }

    /** Follows a body with the camera (null = back to the overview). */
    public focus(id: string | null): this {
        const i = id === null ? -1 : this.bodies.findIndex((p) => p.body.id === id);

        if (i === this.focusIdx || (id !== null && i < 0)) {
            return this;
        }

        const s = this.camera.getState();

        if (this.focusIdx < 0) {
            this.homeDistance = s.distance;
        }
        this.followFrom = {x: s.tx, y: s.ty, z: s.tz, d: s.distance};
        this.follow = 0;
        this.followDir = 1;
        this.focusIdx = i;
        if (this.reducedMotion) {
            this.follow = 1;
        }
        this.events.emit('focusChange', {id: i < 0 ? null : this.bodies[i]!.body.id});
        this.redraw();

        return this;
    }

    public getFocus(): string | null {
        return this.focusIdx < 0 ? null : this.bodies[this.focusIdx]!.body.id;
    }

    /** Back to the fitted overview. */
    public resetView(): this {
        this.focus(null);
        this.lastSize = '';
        this.redraw();

        return this;
    }

    /** Lights these bodies and dims the others (null = all). */
    public highlight(ids: Iterable<string> | null): this {
        const set = ids === null ? null : new Set(ids);

        this.highlighted = set === null || set.size === 0 ? null : set;
        this.redraw();

        return this;
    }

    public setSpeed(speed: number): this {
        if (Number.isFinite(speed)) {
            this.speed = speed;
            this.redraw();
        }

        return this;
    }

    public getSpeed(): number {
        return this.speed;
    }

    public setAutoRotate(degPerSecond: number): this {
        if (Number.isFinite(degPerSecond)) {
            this.autoRotate = degPerSecond;
            this.redraw();
        }

        return this;
    }

    public setPaused(paused: boolean): this {
        this.isPaused = paused;
        this.last = -1;
        this.redraw();

        return this;
    }

    public setMotion(motion: OrbitMotion): this {
        this.motion = motion;
        this.redraw();

        return this;
    }

    public setLowPower(on: boolean): this {
        this.isLowPower = on;
        this.buildSky();
        this.redraw();

        return this;
    }

    /** Belt turn in degrees per second (0 = still). */
    public setBeltSpin(degPerSecond: number): this {
        if (Number.isFinite(degPerSecond)) {
            this.belt.spin = degPerSecond;
            this.redraw();
        }

        return this;
    }

    /** Speed of the flying stars in degrees per second (0 = they stand still, trails off). */
    public setFlyerSpin(degPerSecond: number): this {
        if (Number.isFinite(degPerSecond)) {
            this.flyers.spin = degPerSecond;
            this.redraw();
        }

        return this;
    }

    public setLabels(on: boolean): this {
        this.showLabels = on;
        this.redraw();

        return this;
    }

    public setOrbits(on: boolean): this {
        this.showOrbits = on;
        this.redraw();

        return this;
    }

    /** Moves the scene clock by s seconds (ignores pause and reduced motion; for tests and stills). */
    public advance(seconds: number): this {
        if (Number.isFinite(seconds)) {
            this.clock += seconds * this.speed;
            this.wall += seconds;
            this.belt.angle += this.belt.spin * seconds;
            this.flyers.angle += this.flyers.spin * seconds;
            this.bodies.forEach((p) => (p.pos = OrbitGeometry.position(p.body, this.clock)));
            this.redraw();
        }

        return this;
    }

    /** Scene time in seconds. */
    public getTime(): number {
        return this.clock;
    }

    /** Screen position of a body (px, relative to the element), or null. */
    public bodyPoint(id: string): {x: number; y: number} | null {
        const p = this.bodies.find((b) => b.body.id === id);

        if (p === undefined) {
            return null;
        }

        const s = this.camera.frame().project(p.pos[0], p.pos[1], p.pos[2]);

        return s.depth > 0 ? {x: s.x, y: s.y} : null;
    }

    public getCamera(): Camera3DState {
        return this.camera.getState();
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
            if (!still) {
                this.clock += dt * this.speed;
                this.wall += dt;
                this.belt.angle += this.belt.spin * dt;
                this.flyers.angle += this.flyers.spin * dt;
                if (this.autoRotate !== 0 && !this.controls.dragging) {
                    this.camera.setState({yaw: this.camera.getState().yaw + this.autoRotate * dt});
                }
            }
            this.bodies.forEach((p) => (p.pos = OrbitGeometry.position(p.body, this.clock)));
        }
        this.stepFollow(dt);

        const moving = this.camera.step(timeMs);

        this.paint(ctx);

        const animating = !this.isPaused && !still && (this.speed !== 0 || this.autoRotate !== 0 || this.belt.spin !== 0 || this.flyers.spin !== 0 || this.stars.length > 0);

        return moving || animating || (this.followDir !== 0 && !this.isPaused);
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
        this.homeDistance = this.fitDistance(w, h);
        if (this.focusIdx < 0 && this.follow === 0) {
            this.camera.setState({...this.view, distance: this.homeDistance, tx: 0, ty: 0, tz: 0, yaw: this.camera.getState().yaw});
        }
    }

    /** Distance at which the outermost orbit (and the belt) fits the free area. */
    private fitDistance(w: number, h: number): number {
        const outer = Math.max(this.centre?.size ?? 0, ...this.bodies.map((p) => p.body.radius + (p.body.size ?? 9) * 2));
        const focal = (h / 2) / Math.tan((this.fov * Math.PI) / 360);
        const pitch = (Math.max(10, Math.abs(this.view.pitch)) * Math.PI) / 180;
        // the orbit plane seen from above at `pitch`: full width, height × sin(pitch) (+ a margin for labels)
        const needW = (outer * 2.25) / w, needH = (outer * 2 * Math.sin(pitch) + 120) / h;

        return Math.max(50, focal * Math.max(needW, needH));
    }

    private stepFollow(dt: number): void {
        if (this.followDir === 0) {
            if (this.focusIdx >= 0) {
                const p = this.bodies[this.focusIdx]!.pos;

                this.camera.setState({tx: p[0], ty: p[1], tz: p[2]});
            }
            return;
        }

        this.follow = this.reducedMotion ? 1 : Math.min(1, this.follow + (dt * 1000) / OrbitPortal.FOLLOW_MS);

        const e = Camera3D.ease(this.follow);
        const f = this.followFrom;
        const target: Vec3 = this.focusIdx >= 0 ? this.bodies[this.focusIdx]!.pos : [0, 0, 0];
        const size = this.focusIdx >= 0 ? (this.bodies[this.focusIdx]!.body.size ?? 9) : 0;
        const toD = this.focusIdx >= 0 ? Math.max(30, size * 22) : this.homeDistance;

        this.camera.setState({
            tx: f.x + (target[0] - f.x) * e,
            ty: f.y + (target[1] - f.y) * e,
            tz: f.z + (target[2] - f.z) * e,
            distance: Math.exp(Math.log(f.d) + (Math.log(toD) - Math.log(f.d)) * e)
        });
        if (this.follow >= 1) {
            this.followDir = 0;
        }
    }

    // ── sky ──

    private buildSky(): void {
        const outer = Math.max(100, ...this.bodies.map((p) => p.body.radius));
        const n = this.isLowPower ? Math.round(this.starCount / 3) : this.starCount;

        this.stars = OrbitGeometry.stars(this.seed, n, outer * 8, outer * 12);
        if (this.beltOpts === false) {
            this.belt.points = [];
        } else {
            const b = this.beltOpts ?? {};
            const count = b.count ?? 900;

            this.belt.inclination = b.inclination ?? 6;
            this.belt.node = b.node ?? 30;
            this.belt.points = OrbitGeometry.belt(this.seed + 1, {
                ...b,
                radius: b.radius ?? outer * 1.35,
                count: this.isLowPower ? Math.round(count / 2) : count,
                inclination: this.belt.inclination,
                node: this.belt.node
            });
        }
        if (this.flyerOpts === false) {
            this.flyers.points = [];
        } else {
            const o = this.flyerOpts ?? {};
            const count = o.count ?? 520;

            this.flyers.inclination = o.inclination ?? 14;
            this.flyers.node = o.node ?? -40;
            this.flyers.points = OrbitGeometry.belt(this.seed + 2, {
                ...o,
                radius: o.radius ?? outer * 1.7,
                width: o.width ?? outer * 0.035,
                thickness: o.thickness ?? outer * 0.02,
                clumps: o.clumps ?? 26,
                count: this.isLowPower ? Math.round(count / 2) : count,
                inclination: this.flyers.inclination,
                node: this.flyers.node
            });
        }
    }

    // ── painting ──

    private paint(ctx: CanvasRenderingContext2D): void {
        const f = this.camera.frame();
        const w = this.width, h = this.height;
        const glow = !this.isLowPower;
        const twinkle = !this.reducedMotion;

        ctx.fillStyle = this.theme.background;
        ctx.fillRect(0, 0, w, h);

        const sun = f.project(0, 0, 0);

        // nebula glow around the centre
        if (sun.depth > 0) {
            const r = Math.max(w, h) * 0.6;
            const g = ctx.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, r);

            g.addColorStop(0, 'rgba(46, 92, 140, 0.32)');
            g.addColorStop(0.45, 'rgba(24, 50, 86, 0.14)');
            g.addColorStop(1, 'rgba(0, 0, 0, 0)');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, w, h);
        }

        this.paintStars(ctx, f, twinkle);
        this.paintBelt(ctx, f, twinkle, this.belt);
        this.paintBelt(ctx, f, twinkle, this.flyers);
        if (this.showOrbits) {
            this.paintOrbits(ctx, f);
        }

        // centre + bodies (+ moons, rings) in painter's order
        const items: Array<{depth: number; draw: () => void}> = [];

        this.discs = [];
        this.bodies.forEach((p, i) => {
            const s = f.project(p.pos[0], p.pos[1], p.pos[2]);
            const r = Math.max(1.5, (p.body.size ?? 9) * s.k);

            this.discs.push({x: s.x, y: s.y, r, depth: s.depth});
            if (s.depth <= 0) {
                return;
            }
            items.push({depth: s.depth, draw: () => this.paintBody(ctx, f, p, i, s, r, sun)});
            for (let m = 0; m < (p.body.moons ?? 0); m++) {
                const q = this.moonPos(p, m);
                const ms = f.project(q[0], q[1], q[2]);

                if (ms.depth > 0) {
                    items.push({depth: ms.depth, draw: () => this.paintMoon(ctx, ms, p, sun)});
                }
            }
        });
        if (this.centre !== null && sun.depth > 0) {
            const r = this.centre.size * sun.k;

            this.centreDisc = {x: sun.x, y: sun.y, r, depth: sun.depth};
            items.push({depth: sun.depth, draw: () => this.paintCentre(ctx, sun.x, sun.y, r, glow)});
        } else {
            this.centreDisc = null;
        }
        for (const k of OrbitGeometry.order(items.map((it) => it.depth))) {
            items[k]!.draw();
        }
        if (this.showLabels) {
            this.paintLabels(ctx);
        }
    }

    private paintStars(ctx: CanvasRenderingContext2D, f: Camera3DFrame, twinkle: boolean): void {
        const t = this.wall;

        for (const st of this.stars) {
            const s = f.project(st.x, st.y, st.z);

            if (s.depth <= 0 || s.x < -2 || s.y < -2 || s.x > this.width + 2 || s.y > this.height + 2) {
                continue;
            }
            const a = st.mag * (twinkle ? 0.75 + 0.25 * Math.sin(t * 1.7 + st.twinkle * 3) : 1);

            if (st.size >= 2 && !this.isLowPower) {
                // the brightest far stars are soft coloured blurs
                ctx.globalAlpha = a * 0.45;
                ctx.drawImage(this.glow(st.color), s.x - 6, s.y - 6, 12, 12);
            }
            ctx.globalAlpha = a;
            ctx.fillStyle = st.color;
            ctx.fillRect(s.x - st.size / 2, s.y - st.size / 2, st.size, st.size);
        }
        ctx.globalAlpha = 1;
    }

    private paintBelt(ctx: CanvasRenderingContext2D, f: Camera3DFrame, twinkle: boolean, layer: Layer): void {
        const t = this.wall;
        const {inclination, node} = layer;
        // bright dots trail a short streak behind them while their ring turns
        const tail = layer.trails && twinkle && !this.isLowPower ? Math.max(-3.5, Math.min(3.5, layer.spin * 0.3)) : 0;
        const streaks: Array<{x: number; y: number; px: number; py: number; a: number; w: number}> = [];

        ctx.fillStyle = '#dfeaff';
        layer.points.forEach((b, i) => {
            const q = OrbitGeometry.beltAt(b, layer.angle, inclination, node);
            const s = f.project(q[0], q[1], q[2]);

            if (s.depth <= 0) {
                return;
            }

            const size = Math.max(0.8, Math.min(2.6, 1.6 * s.k * (0.6 + b.mag)));
            const a = Math.min(1, b.mag * (twinkle ? 0.8 + 0.2 * Math.sin(t * 2.3 + i) : 1));

            if (layer.colored) {
                ctx.fillStyle = b.color;
                if (b.mag > 0.78 && !this.isLowPower) {
                    const g = size * 7;

                    ctx.globalAlpha = a * 0.7;
                    ctx.drawImage(this.glow(b.color), s.x - g / 2, s.y - g / 2, g, g);
                }
            }
            ctx.globalAlpha = a;
            ctx.fillRect(s.x - size / 2, s.y - size / 2, size, size);
            if (tail !== 0 && b.mag > 0.45) {
                const e = OrbitGeometry.beltAt(b, layer.angle - tail / b.drift, inclination, node);
                const ps = f.project(e[0], e[1], e[2]);

                if (ps.depth > 0) {
                    streaks.push({x: s.x, y: s.y, px: ps.x, py: ps.y, a, w: Math.max(0.8, size * 0.8)});
                }
            }
        });
        ctx.globalAlpha = 1;
        ctx.lineCap = 'round';
        for (const st of streaks) {
            const g = ctx.createLinearGradient(st.px, st.py, st.x, st.y);

            g.addColorStop(0, 'rgba(190, 220, 255, 0)');
            g.addColorStop(1, `rgba(225, 240, 255, ${(0.75 * st.a).toFixed(3)})`);
            ctx.strokeStyle = g;
            ctx.lineWidth = st.w;
            ctx.beginPath();
            ctx.moveTo(st.px, st.py);
            ctx.lineTo(st.x, st.y);
            ctx.stroke();
        }
        ctx.lineCap = 'butt';
    }

    /** Soft round glow in one colour (made once per colour). */
    private glow(color: string): HTMLCanvasElement {
        let c = this.glows.get(color);

        if (c === undefined) {
            c = document.createElement('canvas');
            c.width = 32;
            c.height = 32;

            const g = c.getContext('2d');

            if (g !== null) {
                const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);

                grad.addColorStop(0, OrbitPortal.alpha(color, 0.9));
                grad.addColorStop(0.25, OrbitPortal.alpha(color, 0.35));
                grad.addColorStop(1, OrbitPortal.alpha(color, 0));
                g.fillStyle = grad;
                g.fillRect(0, 0, 32, 32);
            }
            this.glows.set(color, c);
        }

        return c;
    }

    private paintOrbits(ctx: CanvasRenderingContext2D, f: Camera3DFrame): void {
        ctx.lineWidth = 1;
        this.bodies.forEach((p, i) => {
            const pts = OrbitGeometry.path(p.body, 120);
            const lit = i === this.hover || i === this.focusIdx || this.highlighted?.has(p.body.id) === true;

            ctx.strokeStyle = lit ? 'rgba(150, 205, 255, 0.55)' : 'rgba(150, 190, 235, 0.16)';
            ctx.setLineDash(lit ? [] : [2, 5]);
            ctx.beginPath();

            let open = false;

            for (const q of pts) {
                const s = f.project(q[0], q[1], q[2]);

                if (s.depth <= 0) {
                    open = false;
                    continue;
                }
                if (open) {
                    ctx.lineTo(s.x, s.y);
                } else {
                    ctx.moveTo(s.x, s.y);
                    open = true;
                }
            }
            ctx.stroke();
        });
        ctx.setLineDash([]);
    }

    private paintCentre(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, glow: boolean): void {
        const [c0, c1, c2] = this.centre!.colors;

        if (glow) {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';

            const halo = ctx.createRadialGradient(x, y, r * 0.6, x, y, r * 4);

            halo.addColorStop(0, OrbitPortal.alpha(c1, 0.45));
            halo.addColorStop(0.35, OrbitPortal.alpha(c2, 0.14));
            halo.addColorStop(1, OrbitPortal.alpha(c2, 0));
            ctx.fillStyle = halo;
            ctx.beginPath();
            ctx.arc(x, y, r * 4, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }

        const body = ctx.createRadialGradient(x - r * 0.25, y - r * 0.3, r * 0.05, x, y, r);

        body.addColorStop(0, c0);
        body.addColorStop(0.55, c1);
        body.addColorStop(1, c2);
        ctx.fillStyle = body;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();

        // slow granulation: a few soft spots turning with the clock
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.clip();
        for (let k = 0; k < 7; k++) {
            const a = k * 2.4 + this.wall * 0.08 * (k % 2 === 0 ? 1 : -1);
            const d = r * (0.25 + 0.5 * ((k * 0.37) % 1));
            const sx = x + Math.cos(a) * d, sy = y + Math.sin(a) * d * 0.8;
            const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, r * 0.35);

            g.addColorStop(0, OrbitPortal.alpha(c2, 0.22));
            g.addColorStop(1, OrbitPortal.alpha(c2, 0));
            ctx.fillStyle = g;
            ctx.fillRect(x - r, y - r, r * 2, r * 2);
        }
        ctx.restore();

        ctx.strokeStyle = OrbitPortal.alpha(c1, 0.35);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(x, y, r * 1.28, 0, Math.PI * 2);
        ctx.stroke();
    }

    private paintBody(ctx: CanvasRenderingContext2D, f: Camera3DFrame, p: Placed, i: number,
        s: {x: number; y: number; k: number; depth: number}, r: number, sun: {x: number; y: number}): void {
        const dim = this.highlighted !== null && !this.highlighted.has(p.body.id);
        const ring = p.body.ring === undefined || p.body.ring === false ? null : (p.body.ring === true ? {} : p.body.ring);
        const ringQuads = ring === null ? [] : this.ringQuads(f, p, ring);

        ctx.globalAlpha = dim ? 0.3 : 1;
        // ring half behind the disc
        this.paintRing(ctx, ringQuads.filter((q) => q.depth > s.depth), ring);

        if (i === this.hover || i === this.focusIdx) {
            ctx.strokeStyle = 'rgba(160, 215, 255, 0.85)';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(s.x, s.y, r + 5, 0, Math.PI * 2);
            ctx.stroke();
        }

        const sprite = this.sprite(p);

        ctx.drawImage(sprite, s.x - r, s.y - r, r * 2, r * 2);

        // light from the centre: bright side towards it, night side away
        const dx = sun.x - s.x, dy = sun.y - s.y, dl = Math.hypot(dx, dy) || 1;
        const lx = s.x + (dx / dl) * r * 0.55, ly = s.y + (dy / dl) * r * 0.55;
        const shade = ctx.createRadialGradient(lx, ly, r * 0.1, lx, ly, r * 2.1);

        shade.addColorStop(0, 'rgba(255, 245, 220, 0.18)');
        shade.addColorStop(0.45, 'rgba(0, 0, 0, 0)');
        shade.addColorStop(0.8, 'rgba(2, 4, 10, 0.62)');
        shade.addColorStop(1, 'rgba(2, 4, 10, 0.8)');
        ctx.fillStyle = shade;
        ctx.beginPath();
        ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        ctx.fill();

        // ring half in front
        this.paintRing(ctx, ringQuads.filter((q) => q.depth <= s.depth), ring);
        ctx.globalAlpha = 1;
    }

    private ringQuads(f: Camera3DFrame, p: Placed, ring: {color?: string; inner?: number; outer?: number; tilt?: number}): Array<{pts: number[]; depth: number}> {
        const size = p.body.size ?? 9;
        const inner = size * (ring.inner ?? 1.45), outer = size * (ring.outer ?? 2.25);
        const tilt = ring.tilt ?? 24;
        const n = 36;
        const at = (rad: number, k: number): {x: number; y: number; depth: number} => {
            const a = (2 * Math.PI * k) / n;
            const q = OrbitGeometry.tilt([rad * Math.cos(a), rad * Math.sin(a), 0], tilt, (p.seed % 360));

            return f.project(p.pos[0] + q[0], p.pos[1] + q[1], p.pos[2] + q[2]);
        };
        const out: Array<{pts: number[]; depth: number}> = [];

        for (let k = 0; k < n; k++) {
            const a = at(outer, k), b = at(outer, k + 1), c = at(inner, k + 1), d = at(inner, k);

            if (a.depth > 0 && b.depth > 0 && c.depth > 0 && d.depth > 0) {
                out.push({pts: [a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y], depth: (a.depth + b.depth + c.depth + d.depth) / 4});
            }
        }

        return out;
    }

    private paintRing(ctx: CanvasRenderingContext2D, quads: Array<{pts: number[]}>, ring: {color?: string} | null): void {
        if (ring === null || quads.length === 0) {
            return;
        }
        ctx.fillStyle = OrbitPortal.alpha(ring.color ?? '#d9c7a0', 0.55);
        ctx.beginPath();
        for (const q of quads) {
            const v = q.pts;

            ctx.moveTo(v[0]!, v[1]!);
            ctx.lineTo(v[2]!, v[3]!);
            ctx.lineTo(v[4]!, v[5]!);
            ctx.lineTo(v[6]!, v[7]!);
            ctx.closePath();
        }
        ctx.fill();
    }

    private moonPos(p: Placed, m: number): Vec3 {
        const size = p.body.size ?? 9;
        const q = OrbitGeometry.position({radius: size * (2.4 + m * 0.9), period: 6 + m * 4, phase: (p.seed % 360) + m * 137, inclination: 12 + m * 9, node: m * 60}, this.clock);

        return [p.pos[0] + q[0], p.pos[1] + q[1], p.pos[2] + q[2]];
    }

    private paintMoon(ctx: CanvasRenderingContext2D, s: {x: number; y: number; k: number}, p: Placed, sun: {x: number; y: number}): void {
        const r = Math.max(1, (p.body.size ?? 9) * 0.22 * s.k);
        const dx = sun.x - s.x, dy = sun.y - s.y, dl = Math.hypot(dx, dy) || 1;
        const g = ctx.createRadialGradient(s.x + (dx / dl) * r * 0.5, s.y + (dy / dl) * r * 0.5, 0, s.x, s.y, r);

        g.addColorStop(0, '#e9edf2');
        g.addColorStop(1, '#5d6570');
        ctx.globalAlpha = this.highlighted !== null && !this.highlighted.has(p.body.id) ? 0.3 : 1;
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
    }

    private paintLabels(ctx: CanvasRenderingContext2D): void {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        this.bodies.forEach((p, i) => {
            const d = this.discs[i];

            if (d === undefined || d.depth <= 0) {
                return;
            }

            const lit = i === this.hover || i === this.focusIdx;
            const dim = this.highlighted !== null && !this.highlighted.has(p.body.id);
            const y = d.y + d.r + (p.body.ring ? d.r * 0.5 : 0) + 6;

            ctx.globalAlpha = dim ? 0.35 : lit ? 1 : 0.78;
            ctx.font = `${lit ? 700 : 600} ${lit ? 12 : 10.5}px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillStyle = lit ? '#ffffff' : '#a9bad0';

            const tw = ctx.measureText(p.body.label).width;

            ctx.fillText(p.body.label, d.x, y);
            if (p.body.status !== undefined) {
                ctx.fillStyle = p.body.status;
                ctx.beginPath();
                ctx.arc(d.x - tw / 2 - 7, y + (lit ? 6.5 : 5.5), 2.6, 0, Math.PI * 2);
                ctx.fill();
            }
            if (lit && p.body.sublabel !== undefined) {
                ctx.font = `10.5px ${ChartSurface.FONT_FAMILY}`;
                ctx.fillStyle = '#8fa3bd';
                ctx.fillText(p.body.sublabel, d.x, y + 16);
            }
        });
        if (this.centreDisc !== null && this.centre !== null && this.centre.label !== '') {
            const c = this.centreDisc;

            ctx.globalAlpha = 0.85;
            ctx.font = `600 10.5px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillStyle = '#ffd89a';
            ctx.fillText(this.centre.label, c.x, c.y + c.r * 1.28 + 6);
        }
        ctx.globalAlpha = 1;
    }

    /** Painted surface of a body, made once (unlit; the light goes on top per frame). */
    private sprite(p: Placed): HTMLCanvasElement {
        if (p.sprite !== null) {
            return p.sprite;
        }

        const n = OrbitPortal.SPRITE;
        const c = document.createElement('canvas');

        c.width = n;
        c.height = n;

        const g = c.getContext('2d');

        p.sprite = c;
        if (g === null) {
            return c;
        }

        const base = p.body.color ?? '#7fa7d9';
        const accent = p.body.accent ?? '#ffffff';
        const rnd = new Random(p.seed || 1).fn();
        const look = p.body.look ?? 'rock';

        g.save();
        g.beginPath();
        g.arc(n / 2, n / 2, n / 2, 0, Math.PI * 2);
        g.clip();
        g.fillStyle = base;
        g.fillRect(0, 0, n, n);
        if (look === 'gas') {
            const tilt = (rnd() - 0.5) * 0.35;

            g.translate(n / 2, n / 2);
            g.rotate(tilt);
            for (let y = -n; y < n; y += 3 + rnd() * 7) {
                g.globalAlpha = 0.18 + rnd() * 0.45;
                g.fillStyle = rnd() < 0.5 ? accent : OrbitPortal.shadeHex(base, -0.25);
                g.fillRect(-n, y, n * 2, 2 + rnd() * 6);
            }
            g.globalAlpha = 0.8;
            g.fillStyle = OrbitPortal.shadeHex(accent, -0.35);
            g.beginPath();
            g.ellipse(n * 0.12, n * 0.14, n * 0.09, n * 0.055, 0, 0, Math.PI * 2);
            g.fill();
        } else if (look === 'ocean') {
            for (let k = 0; k < 9; k++) {
                g.globalAlpha = 0.85;
                g.fillStyle = accent;
                OrbitPortal.blob(g, rnd() * n, rnd() * n, n * (0.06 + rnd() * 0.14), rnd);
            }
            g.globalAlpha = 0.5;
            g.fillStyle = '#ffffff';
            for (let k = 0; k < 6; k++) {
                g.fillRect(rnd() * n, rnd() * n, n * (0.15 + rnd() * 0.3), 2);
            }
        } else if (look === 'ice') {
            g.globalAlpha = 0.35;
            g.strokeStyle = accent;
            g.lineWidth = 1.2;
            for (let k = 0; k < 10; k++) {
                g.beginPath();
                g.moveTo(rnd() * n, rnd() * n);
                g.lineTo(rnd() * n, rnd() * n);
                g.stroke();
            }
        } else if (look === 'lava') {
            g.globalAlpha = 1;
            g.strokeStyle = accent;
            g.lineWidth = 1.6;
            for (let k = 0; k < 12; k++) {
                let x = rnd() * n, y = rnd() * n;

                g.beginPath();
                g.moveTo(x, y);
                for (let s = 0; s < 4; s++) {
                    x += (rnd() - 0.5) * 22;
                    y += (rnd() - 0.5) * 22;
                    g.lineTo(x, y);
                }
                g.stroke();
            }
        } else if (look === 'rock') {
            for (let k = 0; k < 16; k++) {
                g.globalAlpha = 0.25 + rnd() * 0.35;
                g.fillStyle = rnd() < 0.5 ? accent : OrbitPortal.shadeHex(base, -0.3);
                OrbitPortal.blob(g, rnd() * n, rnd() * n, n * (0.04 + rnd() * 0.1), rnd);
            }
        }
        g.restore();

        return c;
    }

    // ── input ──

    private pick(x: number, y: number): number {
        return OrbitGeometry.hit(this.discs, x, y, 6);
    }

    private bodyEvent(i: number): OrbitBodyEvent {
        const p = this.bodies[i]!, d = this.discs[i];

        return {id: p.body.id, body: {...p.body}, x: d?.x ?? 0, y: d?.y ?? 0};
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
            this.events.emit('bodyHover', i >= 0 ? this.bodyEvent(i) : null);
            this.redraw();
        }
    };

    private readonly onLeave = (): void => {
        if (this.hover >= 0) {
            this.hover = -1;
            this.canvas.style.cursor = 'grab';
            this.events.emit('bodyHover', null);
            this.redraw();
        }
    };

    private readonly onRelease = (r: {moved: boolean; x: number; y: number}): void => {
        if (r.moved) {
            return;
        }

        const i = this.pick(r.x, r.y);

        if (i >= 0) {
            this.events.emit('bodyClick', this.bodyEvent(i));
            if (this.focusOnClick) {
                this.focus(i === this.focusIdx ? null : this.bodies[i]!.body.id);
            }
            return;
        }

        const c = this.centreDisc;

        if (c !== null && Math.hypot(r.x - c.x, r.y - c.y) <= c.r + 4) {
            this.events.emit('centreClick', {x: c.x, y: c.y});
        }
    };

    private readonly onDblClick = (): void => {
        this.resetView();
    };

    private readonly onCameraChange = (): void => {
        this.redraw();
    };

    // ── helpers ──

    private static blob(g: CanvasRenderingContext2D, x: number, y: number, r: number, rnd: () => number): void {
        g.beginPath();
        for (let k = 0; k <= 10; k++) {
            const a = (k / 10) * Math.PI * 2, rr = r * (0.7 + rnd() * 0.5);

            if (k === 0) {
                g.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
            } else {
                g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
            }
        }
        g.closePath();
        g.fill();
    }

    /** `#rrggbb` lighter (amount > 0) or darker (< 0); other colours pass through. */
    private static shadeHex(hex: string, amount: number): string {
        const m = /^#([0-9a-f]{6})$/i.exec(hex);

        if (m === null) {
            return hex;
        }

        const v = parseInt(m[1]!, 16);
        const ch = (c: number): number => Math.round(amount >= 0 ? c + (255 - c) * amount : c * (1 + amount));
        const r = ch((v >> 16) & 255), g = ch((v >> 8) & 255), b = ch(v & 255);

        return `rgb(${r}, ${g}, ${b})`;
    }

    /** `#rrggbb` with an alpha; other colours pass through unchanged. */
    private static alpha(hex: string, a: number): string {
        const m = /^#([0-9a-f]{6})$/i.exec(hex);

        if (m === null) {
            return hex;
        }

        const v = parseInt(m[1]!, 16);

        return `rgba(${(v >> 16) & 255}, ${(v >> 8) & 255}, ${v & 255}, ${a})`;
    }

}
