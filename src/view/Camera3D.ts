/**
 * Pose of an orbit camera: it looks at the target (tx, ty, tz) from `distance`,
 * turned by `yaw` around the up axis and raised by `pitch` (degrees; pitch > 0
 * looks down). At yaw 0 the camera looks along the forward axis (+y with
 * up 'z', +z with up 'y') and +x is to the right.
 */
export interface Camera3DState {
    yaw: number;
    pitch: number;
    distance: number;
    tx: number;
    ty: number;
    tz: number;
}

export type Camera3DProjection = 'perspective' | 'orthographic';

/** Which world axis points up: 'z' (x right, y forward) or 'y' (x right, z forward). */
export type Camera3DUp = 'z' | 'y';

export interface Camera3DOptions {
    projection?: Camera3DProjection;
    up?: Camera3DUp;
    /** Vertical field of view in degrees (default 40); sets the focal length unless the viewport gives one. */
    fov?: number;
    /** Clamps applied to every pose (degrees / world units). */
    limits?: {yaw?: [number, number]; pitch?: [number, number]; distance?: [number, number]};
    /** How fast `setGoal` / `zoomAt` ease towards the goal (1/s, default 8). */
    smoothing?: number;
}

/** Screen the camera projects onto: size in px, the target's screen position and an optional focal length. */
export interface Camera3DViewport {
    width: number;
    height: number;
    /** Screen position of the target, default the centre. */
    cx?: number;
    cy?: number;
    /** Focal length in px (overrides `fov`). */
    focal?: number;
}

/** A projected point: screen x/y, px per world unit there (`k`) and the view depth (≤ 0 = behind the camera). */
export interface Camera3DPoint {
    x: number;
    y: number;
    k: number;
    depth: number;
}

/** A canvas transform [a, b, c, d, e, f]: screen = (a·u + c·v + e, b·u + d·v + f). */
export type Camera3DAffine = [number, number, number, number, number, number];

type V3 = [number, number, number];

/**
 * Immutable projection snapshot of one pose on one viewport (cheap to make;
 * use it for a whole frame). World coordinates in, screen px out.
 */
export class Camera3DFrame {

    /** Camera position, right / up / forward unit vectors — internal z-up space. */
    public readonly eye: Readonly<V3>;
    public readonly right: Readonly<V3>;
    public readonly up: Readonly<V3>;
    public readonly forward: Readonly<V3>;
    public readonly focal: number;
    public readonly cx: number;
    public readonly cy: number;

    public constructor(
        public readonly state: Readonly<Camera3DState>,
        public readonly viewport: Readonly<Camera3DViewport>,
        public readonly projection: Camera3DProjection,
        private readonly upAxis: Camera3DUp,
        fov: number
    ) {
        const D2R = Math.PI / 180;
        const yaw = state.yaw * D2R, pitch = Math.max(-89.9, Math.min(89.9, state.pitch)) * D2R;
        const t = Camera3D.toInternal(upAxis, state.tx, state.ty, state.tz);
        const e: V3 = [Math.cos(pitch) * Math.sin(yaw), -Math.cos(pitch) * Math.cos(yaw), Math.sin(pitch)];

        this.eye = [t[0] + e[0] * state.distance, t[1] + e[1] * state.distance, t[2] + e[2] * state.distance];
        this.forward = [-e[0], -e[1], -e[2]];
        this.right = [Math.cos(yaw), Math.sin(yaw), 0];
        this.up = Camera3DFrame.cross(this.right, this.forward);
        this.focal = viewport.focal ?? viewport.height / 2 / Math.tan(fov * D2R / 2);
        this.cx = viewport.cx ?? viewport.width / 2;
        this.cy = viewport.cy ?? viewport.height / 2;
    }

    /** px per world unit at the target (constant everywhere for orthographic). */
    public get scale(): number {
        return this.focal / Math.max(1e-9, this.state.distance);
    }

    /** The camera position in world coordinates. */
    public get eyeWorld(): V3 {
        return Camera3D.toWorld(this.upAxis, this.eye[0], this.eye[1], this.eye[2]);
    }

    /** World point → screen. */
    public project(x: number, y: number, z: number): Camera3DPoint {
        const p = Camera3D.toInternal(this.upAxis, x, y, z);
        const v: V3 = [p[0] - this.eye[0], p[1] - this.eye[1], p[2] - this.eye[2]];
        const depth = Camera3DFrame.dot(v, this.forward);
        const k = this.projection === 'orthographic' ? this.scale : this.focal / Math.max(1e-6, depth);

        return {x: this.cx + Camera3DFrame.dot(v, this.right) * k, y: this.cy - Camera3DFrame.dot(v, this.up) * k, k, depth};
    }

    /** The world point at height `level` (along the up axis) under a screen point, or null when the ray misses it. */
    public unproject(sx: number, sy: number, level = 0): V3 | null {
        const a = (sx - this.cx), b = (this.cy - sy);
        let o: V3, d: V3;

        if (this.projection === 'orthographic') {
            const s = this.scale;
            o = [0, 1, 2].map((i) => this.eye[i]! + (this.right[i]! * a + this.up[i]! * b) / s) as V3;
            d = [...this.forward] as V3;
        } else {
            o = [...this.eye] as V3;
            d = [0, 1, 2].map((i) => this.forward[i]! + (this.right[i]! * a + this.up[i]! * b) / this.focal) as V3;
        }
        if (Math.abs(d[2]) < 1e-12) {
            return null;
        }

        const t = (level - o[2]) / d[2];

        if (t <= 0) {
            return null;
        }

        return Camera3D.toWorld(this.upAxis, o[0] + d[0] * t, o[1] + d[1] * t, level);
    }

    /**
     * Canvas transform that maps local coordinates of the plane through `origin`
     * spanned by `u` and `v` (world vectors) onto the screen — exact for
     * orthographic, a tangent fit at `origin` for perspective. Use it to draw
     * text or images lying on a surface.
     */
    public affine(origin: Readonly<V3>, u: Readonly<V3>, v: Readonly<V3>): Camera3DAffine {
        const O = this.project(origin[0], origin[1], origin[2]);
        const U = this.project(origin[0] + u[0], origin[1] + u[1], origin[2] + u[2]);
        const W = this.project(origin[0] + v[0], origin[1] + v[1], origin[2] + v[2]);

        return [U.x - O.x, U.y - O.y, W.x - O.x, W.y - O.y, O.x, O.y];
    }

    /**
     * Transform of the ground plane at height `level`: local (u, v) = the two
     * horizontal world coordinates (x, y for up 'z'; x, z for up 'y').
     */
    public groundAffine(level = 0): Camera3DAffine {
        const zUp = this.upAxis === 'z';
        const origin: V3 = zUp ? [0, 0, level] : [0, level, 0];

        return this.affine(origin, [1, 0, 0], zUp ? [0, 1, 0] : [0, 0, 1]);
    }

    private static dot(a: Readonly<V3>, b: Readonly<V3>): number {
        return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    }

    private static cross(a: Readonly<V3>, b: Readonly<V3>): V3 {
        return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    }

}

/**
 * Orbit camera for 3D canvas scenes: perspective or orthographic, z or y up,
 * pose limits, and three ways to move — `setState` (jump), `setGoal` /
 * `zoomAt` (eases exponentially, for continuous input) and `flyTo` (timed,
 * eased). Call `step(nowMs)` once per frame; it returns true while moving.
 * Yaw eases the short way round, distance in log space. No DOM — pair it
 * with `Camera3DControls` for pointer input.
 */
export class Camera3D {

    private cur: Camera3DState;
    private goal: Camera3DState;
    private proj: Camera3DProjection;
    private readonly upAxis: Camera3DUp;
    private readonly fov: number;
    private readonly limits: NonNullable<Camera3DOptions['limits']>;
    private readonly smoothing: number;
    private viewport: Camera3DViewport = {width: 1, height: 1};
    private flight: {from: Camera3DState; to: Camera3DState; startMs: number | null; ms: number} | null = null;
    private anchor: {sx: number; sy: number; point: V3; level: number} | null = null;
    private lastMs: number | null = null;
    private cached: Camera3DFrame | null = null;

    public constructor(state: Partial<Camera3DState> = {}, options: Camera3DOptions = {}) {
        this.proj = options.projection ?? 'perspective';
        this.upAxis = options.up ?? 'z';
        this.fov = options.fov ?? 40;
        this.limits = {...options.limits};
        this.smoothing = options.smoothing ?? 8;
        this.cur = this.clampState({yaw: 0, pitch: 20, distance: 1000, tx: 0, ty: 0, tz: 0, ...Camera3D.finite(state)});
        this.goal = {...this.cur};
    }

    public get projection(): Camera3DProjection {
        return this.proj;
    }

    public get up(): Camera3DUp {
        return this.upAxis;
    }

    /** True while a flight, an eased goal or a zoom anchor still moves the camera. */
    public get moving(): boolean {
        return this.flight !== null || !Camera3D.near(this.cur, this.goal);
    }

    public setProjection(p: Camera3DProjection): void {
        this.proj = p;
        this.cached = null;
    }

    public setViewport(width: number, height: number, options: Omit<Camera3DViewport, 'width' | 'height'> = {}): void {
        if (!(width > 0) || !(height > 0)) {
            return;
        }
        this.viewport = {width, height, ...options};
        this.cached = null;
    }

    public getViewport(): Camera3DViewport {
        return {...this.viewport};
    }

    /** The current pose. */
    public getState(): Camera3DState {
        return {...this.cur};
    }

    /** Where `setGoal` / `zoomAt` are easing to. */
    public getGoal(): Camera3DState {
        return {...this.goal};
    }

    /** Jumps there (current and goal); cancels flights and anchors. Non-finite values are ignored. */
    public setState(state: Partial<Camera3DState>): void {
        this.cur = this.clampState({...this.cur, ...Camera3D.finite(state)});
        this.goal = {...this.cur};
        this.flight = null;
        this.anchor = null;
        this.cached = null;
    }

    /**
     * Places the camera at `eye` (world) looking along yaw / pitch: the target
     * goes `distance` ahead (default: the current distance). For fixed viewpoints
     * such as a ship's bridge or a cut-away scene.
     */
    public setEye(eye: Readonly<V3>, yaw: number, pitch: number, distance = this.cur.distance): void {
        const f = this.frameOf({yaw, pitch, distance: 1, tx: 0, ty: 0, tz: 0}).forward;
        const fw = Camera3D.toWorld(this.upAxis, f[0], f[1], f[2]);

        this.setState({yaw, pitch, distance, tx: eye[0] + fw[0] * distance, ty: eye[1] + fw[1] * distance, tz: eye[2] + fw[2] * distance});
    }

    /** Eases towards this pose (exponential, `smoothing` per second); cancels a flight. */
    public setGoal(state: Partial<Camera3DState>): void {
        this.goal = this.clampState({...this.goal, ...Camera3D.finite(state)});
        this.flight = null;
    }

    /** Timed, eased flight (ease-in-out, yaw the short way, distance in log space). */
    public flyTo(state: Partial<Camera3DState>, ms = 700): void {
        const to = this.clampState({...this.cur, ...Camera3D.finite(state)});

        if (ms <= 0) {
            this.setState(to);
            return;
        }
        this.flight = {from: {...this.cur}, to, startMs: null, ms};
        this.goal = {...to};
        this.anchor = null;
    }

    /** Turns by degrees. `smooth` moves the goal (eased), otherwise the pose jumps. */
    public rotateBy(dYaw: number, dPitch: number, options: {smooth?: boolean} = {}): void {
        const base = options.smooth === true ? this.goal : this.cur;
        const next = {yaw: base.yaw + dYaw, pitch: base.pitch + dPitch};

        if (options.smooth === true) {
            this.setGoal(next);
        } else {
            this.setState(next);
        }
    }

    /**
     * Moves the target by a screen drag. 'ground' keeps it on its plane — the
     * ground point under the pointer (`at` = where the pointer is now, default
     * the target's screen position) stays under it —, 'screen' moves it in the
     * view plane.
     */
    public panBy(dx: number, dy: number, mode: 'ground' | 'screen' = 'ground', at?: {x: number; y: number}): void {
        const f = this.frame(), s = this.cur;
        let delta: V3;

        if (mode === 'screen') {
            const k = f.scale;
            const r = f.right, u = f.up;
            const internal: V3 = [(-dx * r[0] + dy * u[0]) / k, (-dx * r[1] + dy * u[1]) / k, (-dx * r[2] + dy * u[2]) / k];
            delta = Camera3D.toWorld(this.upAxis, internal[0], internal[1], internal[2]);
        } else {
            const level = this.levelOf(s);
            const x = at?.x ?? f.cx + dx, y = at?.y ?? f.cy + dy;
            const a = f.unproject(x - dx, y - dy, level), b = f.unproject(x, y, level);

            if (a === null || b === null) {
                return;
            }
            delta = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
        }
        this.setState({tx: s.tx + delta[0], ty: s.ty + delta[1], tz: s.tz + delta[2]});
    }

    /** Multiplies the distance (factor < 1 zooms in). `smooth` eases it. */
    public zoomBy(factor: number, options: {smooth?: boolean} = {}): void {
        if (!(factor > 0) || !Number.isFinite(factor)) {
            return;
        }
        if (options.smooth === true) {
            this.setGoal({distance: this.goal.distance * factor});
        } else {
            this.setState({distance: this.cur.distance * factor});
        }
    }

    /**
     * Zooms by `factor` keeping the ground point under (sx, sy) under it
     * (eased when `smooth`, the anchor is re-solved every step).
     */
    public zoomAt(sx: number, sy: number, factor: number, options: {smooth?: boolean} = {}): void {
        if (!(factor > 0) || !Number.isFinite(factor)) {
            return;
        }

        const level = this.levelOf(this.cur), point = this.frame().unproject(sx, sy, level);

        if (options.smooth === true) {
            this.goal = this.clampState({...this.goal, distance: this.goal.distance * factor});
            this.flight = null;
            this.anchor = point === null ? null : {sx, sy, point, level};
            return;
        }
        this.setState({distance: this.cur.distance * factor});
        if (point !== null) {
            this.keepUnder(sx, sy, point, level, false);
        }
    }

    /** Advances flights and easing; returns true while still moving. */
    public step(nowMs: number): boolean {
        const dt = this.lastMs === null ? 0 : Math.max(0, Math.min(0.1, (nowMs - this.lastMs) / 1000));

        this.lastMs = nowMs;
        if (this.flight !== null) {
            const f = this.flight;

            f.startMs ??= nowMs;

            const t = Math.max(0, Math.min(1, (nowMs - f.startMs) / f.ms));

            this.cur = Camera3D.lerp(f.from, f.to, Camera3D.ease(t));
            this.cached = null;
            if (t >= 1) {
                this.flight = null;
                this.cur = {...f.to};
                return false;
            }
            return true;
        }
        if (Camera3D.near(this.cur, this.goal)) {
            this.cur = {...this.goal};
            this.anchor = null;
            this.cached = null;
            return false;
        }

        const blend = 1 - Math.exp(-dt * this.smoothing);

        this.cur = Camera3D.lerp(this.cur, this.goal, blend);
        this.cached = null;
        if (this.anchor !== null) {
            this.keepUnder(this.anchor.sx, this.anchor.sy, this.anchor.point, this.anchor.level, true);
        }

        return true;
    }

    /** Projection of the current pose (cached until the pose or viewport changes). */
    public frame(): Camera3DFrame {
        this.cached ??= new Camera3DFrame({...this.cur}, {...this.viewport}, this.proj, this.upAxis, this.fov);

        return this.cached;
    }

    /** Projection of any pose on the current viewport (e.g. to test a goal). */
    public frameOf(state: Camera3DState): Camera3DFrame {
        return new Camera3DFrame({...state}, {...this.viewport}, this.proj, this.upAxis, this.fov);
    }

    public project(x: number, y: number, z: number): Camera3DPoint {
        return this.frame().project(x, y, z);
    }

    /** The world point at height `level` (along the up axis; default the target's) under a screen point. */
    public unproject(sx: number, sy: number, level?: number): V3 | null {
        return this.frame().unproject(sx, sy, level ?? this.levelOf(this.cur));
    }

    /** Distance at which a sphere of `radius` around the target fills the viewport (with `margin`). */
    public fitDistance(radius: number, margin = 1.1): number {
        const vp = this.viewport, f = this.frame().focal;
        const half = Math.min(vp.width, vp.height) / 2;

        return Math.max(1e-6, radius * margin * f / Math.max(1, half));
    }

    /** Pose between a and b (t 0 … 1, linear — ease before): yaw the short way, distance in log space. */
    public static lerp(a: Camera3DState, b: Camera3DState, t: number): Camera3DState {
        let dy = (b.yaw - a.yaw) % 360;

        if (dy > 180) {
            dy -= 360;
        } else if (dy < -180) {
            dy += 360;
        }

        return {
            yaw: a.yaw + dy * t,
            pitch: a.pitch + (b.pitch - a.pitch) * t,
            distance: Math.exp(Math.log(a.distance) + (Math.log(b.distance) - Math.log(a.distance)) * t),
            tx: a.tx + (b.tx - a.tx) * t,
            ty: a.ty + (b.ty - a.ty) * t,
            tz: a.tz + (b.tz - a.tz) * t
        };
    }

    /** Cubic ease-in-out. */
    public static ease(t: number): number {
        return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    }

    /** World → internal z-up coordinates. */
    public static toInternal(up: Camera3DUp, x: number, y: number, z: number): V3 {
        return up === 'z' ? [x, y, z] : [x, z, y];
    }

    /** Internal z-up → world coordinates. */
    public static toWorld(up: Camera3DUp, x: number, y: number, z: number): V3 {
        return up === 'z' ? [x, y, z] : [x, z, y];
    }

    private levelOf(s: Camera3DState): number {
        return this.upAxis === 'z' ? s.tz : s.ty;
    }

    /** Shifts the target so that `point` (on plane `level`) projects to (sx, sy). */
    private keepUnder(sx: number, sy: number, point: V3, level: number, alsoGoal: boolean): void {
        const now = this.frame().unproject(sx, sy, level);

        if (now === null) {
            return;
        }

        const d: V3 = [point[0] - now[0], point[1] - now[1], point[2] - now[2]];

        this.cur = this.clampState({...this.cur, tx: this.cur.tx + d[0], ty: this.cur.ty + d[1], tz: this.cur.tz + d[2]});
        if (alsoGoal) {
            this.goal = {...this.goal, tx: this.goal.tx + d[0], ty: this.goal.ty + d[1], tz: this.goal.tz + d[2]};
        }
        this.cached = null;
    }

    private clampState(s: Camera3DState): Camera3DState {
        const c = (v: number, r: [number, number] | undefined): number => r === undefined ? v : Math.max(r[0], Math.min(r[1], v));

        return {
            ...s,
            yaw: c(s.yaw, this.limits.yaw),
            pitch: c(s.pitch, this.limits.pitch ?? [-89.9, 89.9]),
            distance: c(Math.max(1e-6, s.distance), this.limits.distance)
        };
    }

    private static finite(s: Partial<Camera3DState>): Partial<Camera3DState> {
        const out: Partial<Camera3DState> = {};

        for (const k of Object.keys(s) as (keyof Camera3DState)[]) {
            const v = s[k];

            if (typeof v === 'number' && Number.isFinite(v)) {
                out[k] = v;
            }
        }

        return out;
    }

    private static near(a: Camera3DState, b: Camera3DState): boolean {
        const scale = Math.max(1e-6, b.distance);

        return Math.abs(a.yaw - b.yaw) < 1e-3 && Math.abs(a.pitch - b.pitch) < 1e-3
            && Math.abs(Math.log(a.distance / b.distance)) < 1e-4
            && Math.abs(a.tx - b.tx) + Math.abs(a.ty - b.ty) + Math.abs(a.tz - b.tz) < scale * 1e-4;
    }

}
