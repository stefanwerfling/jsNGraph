import { EventEmitter } from '../util/EventEmitter';
import { Camera3D, Camera3DOptions, Camera3DState } from './Camera3D';
import { Camera3DControls, Camera3DControlsOptions } from './Camera3DControls';

/** A 3D point (camera world units; `up` decides whether y or z points up). */
export type Graph3DPoint = readonly [number, number, number];

/** What a node looks like from the camera this frame. */
export interface Graph3DView {
    /** Screen position (px). */
    x: number;
    y: number;
    /** Distance along the view direction. */
    depth: number;
    /** How far in front of the camera target it lies (world units; > 0 = nearer than the target). */
    near: number;
    /** Size factor: 1 at the target's distance, larger when nearer (perspective). */
    k: number;
}

/** Anything with `setPositions` — an `NGraph` (kept structural so this file does not pull NGraph in). */
export interface Graph3DTarget {
    setPositions(positions: Record<string, {x: number; y: number}>, fix?: boolean): void;
}

export interface Graph3DSway {
    /** Swing amplitude in degrees (yaw, pitch); default [24, 6.9]. */
    amplitude?: readonly [number, number];
    /** Angular speeds (rad / s) of the two swings; default [0.12, 0.07]. */
    speed?: readonly [number, number];
}

export interface Graph3DOptions {
    /** Starting pose (degrees, world units). */
    camera?: Partial<Camera3DState>;
    /** Camera options (default up 'y', smoothing 6). */
    cameraOptions?: Camera3DOptions;
    /** Pointer input; false = none. */
    controls?: Camera3DControlsOptions | false;
    /** Focal length in px for a viewport (default min(w·0.3, h·0.4) · distance). */
    focal?: (width: number, height: number, distance: number) => number;
    /** Gentle automatic sway around the current pose; false = off (also off under reduced motion). */
    sway?: Graph3DSway | false;
    /** Run the frame loop right away (default true). */
    autoStart?: boolean;
}

export interface Graph3DEvents extends Record<string, unknown> {
    /** Before projecting: advance your simulation, call `setPoint` / `setDeform`. `dt` in seconds (clamped to 0…0.1). */
    frame: {dt: number; now: number};
    /** After positions went to the graph. */
    projected: {now: number};
}

/**
 * Shows an `NGraph` (static layout, panZoom off) in 3D: nodes get 3D points,
 * a `Camera3D` with `Camera3DControls` looks at them and every frame the
 * points (optionally bent by `setDeform`) are projected and handed to the
 * graph with `setPositions`. Style callbacks read `view(id)` for depth and
 * perspective size (`depthFade` for a ready-made fade). A slow sway keeps a
 * sheet-like mesh readable; it pauses while dragging and re-centres where a
 * drag left the view.
 */
export class Graph3D {

    public readonly camera: Camera3D;
    public readonly controls: Camera3DControls | null;
    private readonly events = new EventEmitter<Graph3DEvents>();
    private readonly points = new Map<string, Graph3DPoint>();
    private readonly views = new Map<string, Graph3DView>();
    private deform: ((id: string, p: Graph3DPoint) => Graph3DPoint) | null = null;
    private readonly focal: (w: number, h: number, d: number) => number;
    private readonly sway: {amplitude: readonly [number, number]; speed: readonly [number, number]} | null;
    private swayOn: boolean;
    private swayTime = 0;
    private swayBase: [number, number];
    private raf = 0;
    private last = -1;
    private releasedAt = -Infinity;
    private readonly onRelease = ({moved}: {moved: boolean}): void => {
        if (!moved) {
            return;
        }
        this.releasedAt = Graph3D.now();

        const g = this.camera.getGoal();

        this.swayBase = [g.yaw, g.pitch];
        this.swayTime = 0;
    };

    public constructor(private readonly graph: Graph3DTarget, private readonly element: HTMLElement, options: Graph3DOptions = {}) {
        this.camera = new Camera3D(options.camera ?? {}, {up: 'y', smoothing: 6, ...(options.cameraOptions ?? {})});
        this.controls = options.controls === false ? null : new Camera3DControls(element, this.camera, options.controls ?? {});
        this.controls?.on('release', this.onRelease);
        this.focal = options.focal ?? ((w, h, d) => Math.min(w * 0.3, h * 0.4) * d);

        const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

        this.sway = options.sway === false || options.sway === undefined ? null
            : {amplitude: options.sway.amplitude ?? [24, 6.9], speed: options.sway.speed ?? [0.12, 0.07]};
        this.swayOn = this.sway !== null && !reduced;

        const s = this.camera.getGoal();

        this.swayBase = [s.yaw, s.pitch];

        if (options.autoStart !== false) {
            this.start();
        }
    }

    public get running(): boolean {
        return this.raf !== 0;
    }

    public get swaying(): boolean {
        return this.swayOn;
    }

    /** True for `ms` after a drag ended — skip the click that follows it. */
    public recentlyDragged(ms = 250): boolean {
        return (this.controls?.dragging ?? false) || Graph3D.now() - this.releasedAt < ms;
    }

    public on<K extends keyof Graph3DEvents>(event: K, fn: (p: Graph3DEvents[K]) => void): this {
        this.events.on(event, fn);

        return this;
    }

    public off<K extends keyof Graph3DEvents>(event: K, fn: (p: Graph3DEvents[K]) => void): this {
        this.events.off(event, fn);

        return this;
    }

    /** Replaces all points (copied). */
    public setPoints(points: Readonly<Record<string, Graph3DPoint>> | ReadonlyMap<string, Graph3DPoint>): this {
        this.points.clear();
        this.views.clear();

        const entries = points instanceof Map ? [...points.entries()] : Object.entries(points as Record<string, Graph3DPoint>);

        for (const [id, p] of entries) {
            this.points.set(id, [p[0], p[1], p[2]]);
        }

        return this;
    }

    public setPoint(id: string, p: Graph3DPoint): this {
        this.points.set(id, [p[0], p[1], p[2]]);

        return this;
    }

    public removePoint(id: string): this {
        this.points.delete(id);
        this.views.delete(id);

        return this;
    }

    public getPoint(id: string): [number, number, number] | undefined {
        const p = this.points.get(id);

        return p === undefined ? undefined : [p[0], p[1], p[2]];
    }

    /** Bends points before projection (wobble, breathing, …); null = off. Called per point per frame. */
    public setDeform(fn: ((id: string, p: Graph3DPoint) => Graph3DPoint) | null): this {
        this.deform = fn;

        return this;
    }

    /** Turns the sway on / off (it carries on from where it stopped; a drag re-centres it). */
    public setSway(on: boolean): this {
        this.swayOn = on && this.sway !== null;

        return this;
    }

    /** Centres the sway on the camera's current goal (after a reset or a fly-to). */
    public recentreSway(): this {
        const g = this.camera.getGoal();

        this.swayBase = [g.yaw, g.pitch];
        this.swayTime = 0;

        return this;
    }

    /** The node's view from the last projection (undefined before the first one / unknown id). */
    public view(id: string): Readonly<Graph3DView> | undefined {
        return this.views.get(id);
    }

    /**
     * Opacity factor by depth: `min` far back, 1 near the viewer; `near` = 0
     * (the target's depth) maps to `atTarget`. Defaults fit a mesh of about ±1.
     */
    public depthFade(id: string, min = 0.22, atTarget = 0.62, range = 1): number {
        const v = this.views.get(id);

        return v === undefined ? 1 : Math.max(min, Math.min(1, atTarget * (1 + v.near / range)));
    }

    /** Projects every point now and hands the positions to the graph. */
    public project(): this {
        const w = Math.max(1, this.element.clientWidth), h = Math.max(1, this.element.clientHeight);
        const d = this.camera.getState().distance;

        this.camera.setViewport(w, h, {focal: this.focal(w, h, d)});

        const f = this.camera.frame(), positions: Record<string, {x: number; y: number}> = {};

        for (const [id, p0] of this.points) {
            const p = this.deform === null ? p0 : this.deform(id, p0);
            const s = f.project(p[0], p[1], p[2]);
            const v = {x: s.x, y: s.y, depth: s.depth, near: d - s.depth, k: s.depth > 0 ? d / s.depth : 0};

            this.views.set(id, v);
            positions[id] = {x: v.x, y: v.y};
        }
        this.graph.setPositions(positions);

        return this;
    }

    /** One frame: `frame` event, sway, camera easing, projection. Called by the loop; call it yourself when `autoStart` is off. */
    public tick(now: number): void {
        const dt = this.last < 0 ? 0 : Math.max(0, Math.min(0.1, (now - this.last) / 1000));

        this.last = now;
        this.events.emit('frame', {dt, now});
        if (this.swayOn && this.sway !== null && !(this.controls?.dragging ?? false)) {
            this.swayTime += dt;

            const [ay, ap] = this.sway.amplitude, [sy, sp] = this.sway.speed;

            this.camera.setGoal({yaw: this.swayBase[0] + Math.sin(this.swayTime * sy) * ay, pitch: this.swayBase[1] + Math.sin(this.swayTime * sp) * ap});
        }
        this.camera.step(now);
        this.project();
        this.events.emit('projected', {now});
    }

    public start(): this {
        if (this.raf === 0 && typeof requestAnimationFrame === 'function') {
            const loop = (now: number): void => {
                this.raf = requestAnimationFrame(loop);
                if (typeof document !== 'undefined' && document.hidden) {
                    this.last = -1;

                    return;
                }
                this.tick(now);
            };

            this.raf = requestAnimationFrame(loop);
        }

        return this;
    }

    public stop(): this {
        if (this.raf !== 0) {
            cancelAnimationFrame(this.raf);
            this.raf = 0;
        }
        this.last = -1;

        return this;
    }

    public destroy(): void {
        this.stop();
        this.controls?.off('release', this.onRelease);
        this.controls?.destroy();
        this.events.clear();
        this.points.clear();
        this.views.clear();
    }

    private static now(): number {
        return typeof performance !== 'undefined' ? performance.now() : Date.now();
    }

}
