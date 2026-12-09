import { EventEmitter } from '../util/EventEmitter';
import { Camera3D, Camera3DState } from './Camera3D';

export interface Camera3DControlsOptions {
    /** Degrees per px of drag (yaw, pitch); default [0.35, 0.25]. 0 disables that axis. */
    rotateSpeed?: [number, number];
    /** Sign of the yaw drag: 1 = the scene follows the pointer (default), -1 = the camera does. */
    yawDirection?: 1 | -1;
    /** Right-button / Shift drag: 'ground' keeps the grabbed point under the pointer, 'screen' moves in the view plane, false = off. */
    pan?: 'ground' | 'screen' | false;
    /** Left drag pans instead of orbiting (maps, top-down views); orbit then needs right / Shift. */
    panPrimary?: boolean;
    /** Wheel zoom about the pointer (default true; false = off, 'centre' = about the target). */
    wheel?: boolean | 'centre';
    /** Zoom per wheel delta unit (default 0.0012). */
    wheelSpeed?: number;
    /** Ease rotation and wheel zoom instead of jumping (default false). */
    smooth?: boolean;
    /** Pose double-click flies back to (default: the pose at construction); null = no double-click reset. */
    home?: Partial<Camera3DState> | null;
    /** px a press must move before it counts as a drag (default 3). */
    threshold?: number;
}

export interface Camera3DControlsEvents extends Record<string, unknown> {
    /** The user moved the camera (every drag step / wheel tick / reset). */
    change: Camera3DState;
    /** A press ended; `moved` = it was a drag, so the host should not treat it as a click. */
    release: {moved: boolean; x: number; y: number};
}

/**
 * Pointer input for a `Camera3D` on an element: drag orbits, right / Shift
 * drag pans, wheel zooms about the pointer, pinch zooms, double-click flies
 * home. Pointer capture starts only after the drag threshold so clicks still
 * reach the page. The host keeps drawing: listen to `change` (or poll
 * `camera.moving`) and request a frame.
 */
export class Camera3DControls {

    private readonly events = new EventEmitter<Camera3DControlsEvents>();
    private readonly opts: Required<Omit<Camera3DControlsOptions, 'home'>> & {home: Partial<Camera3DState> | null};
    private readonly pointers = new Map<number, {x: number; y: number}>();
    private press: {id: number; x: number; y: number; lastX: number; lastY: number; pan: boolean; moved: boolean} | null = null;
    private pinch: {dist: number} | null = null;
    private enabledFlag = true;
    private readonly listeners: Array<[EventTarget, string, EventListener, AddEventListenerOptions?]> = [];

    public constructor(public readonly element: HTMLElement, public readonly camera: Camera3D, options: Camera3DControlsOptions = {}) {
        this.opts = {
            rotateSpeed: options.rotateSpeed ?? [0.35, 0.25],
            yawDirection: options.yawDirection ?? 1,
            pan: options.pan ?? 'ground',
            panPrimary: options.panPrimary ?? false,
            wheel: options.wheel ?? true,
            wheelSpeed: options.wheelSpeed ?? 0.0012,
            smooth: options.smooth ?? false,
            home: options.home === undefined ? camera.getState() : options.home,
            threshold: options.threshold ?? 3
        };
        this.listen(element, 'pointerdown', (e) => this.down(e as PointerEvent));
        this.listen(element, 'pointermove', (e) => this.move(e as PointerEvent));
        this.listen(element, 'pointerup', (e) => this.up(e as PointerEvent));
        this.listen(element, 'pointercancel', (e) => this.up(e as PointerEvent));
        this.listen(element, 'wheel', (e) => this.wheel(e as WheelEvent), {passive: false});
        this.listen(element, 'dblclick', () => this.dblclick());
        this.listen(element, 'contextmenu', (e) => {
            if (this.opts.pan !== false) {
                e.preventDefault();
            }
        });
    }

    /** True while a press has turned into a drag. */
    public get dragging(): boolean {
        return this.press?.moved === true || this.pinch !== null;
    }

    public get enabled(): boolean {
        return this.enabledFlag;
    }

    public setEnabled(on: boolean): void {
        this.enabledFlag = on;
        if (!on) {
            this.press = null;
            this.pinch = null;
            this.pointers.clear();
        }
    }

    /** Where double-click flies to (null = off). */
    public setHome(state: Partial<Camera3DState> | null): void {
        this.opts.home = state === null ? null : {...state};
    }

    /** Flies to the home pose. */
    public goHome(ms = 600): void {
        if (this.opts.home !== null) {
            this.camera.flyTo(this.opts.home, ms);
            this.events.emit('change', this.camera.getGoal());
        }
    }

    public on<K extends keyof Camera3DControlsEvents>(event: K, fn: (p: Camera3DControlsEvents[K]) => void): this {
        this.events.on(event, fn);
        return this;
    }

    public off<K extends keyof Camera3DControlsEvents>(event: K, fn: (p: Camera3DControlsEvents[K]) => void): this {
        this.events.off(event, fn);
        return this;
    }

    public destroy(): void {
        for (const [t, n, fn, o] of this.listeners) {
            t.removeEventListener(n, fn, o);
        }
        this.listeners.length = 0;
        this.events.clear();
        this.pointers.clear();
    }

    private listen(t: EventTarget, name: string, fn: EventListener, o?: AddEventListenerOptions): void {
        t.addEventListener(name, fn, o);
        this.listeners.push([t, name, fn, o]);
    }

    private local(e: {clientX: number; clientY: number}): {x: number; y: number} {
        const r = this.element.getBoundingClientRect();

        return {x: e.clientX - r.left, y: e.clientY - r.top};
    }

    private down(e: PointerEvent): void {
        if (!this.enabledFlag) {
            return;
        }
        this.pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
        if (this.pointers.size === 2) {
            const [a, b] = [...this.pointers.values()] as [{x: number; y: number}, {x: number; y: number}];

            this.pinch = {dist: Math.hypot(a.x - b.x, a.y - b.y)};
            this.press = null;
            return;
        }

        const alt = e.button === 2 || e.shiftKey;

        this.press = {id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY,
            pan: this.opts.panPrimary ? !alt : alt, moved: false};
    }

    private move(e: PointerEvent): void {
        if (!this.enabledFlag || !this.pointers.has(e.pointerId)) {
            return;
        }
        this.pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
        if (this.pinch !== null && this.pointers.size >= 2) {
            const [a, b] = [...this.pointers.values()] as [{x: number; y: number}, {x: number; y: number}];
            const dist = Math.hypot(a.x - b.x, a.y - b.y);

            if (dist > 0 && this.pinch.dist > 0) {
                const m = this.local({clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2});

                this.camera.zoomAt(m.x, m.y, this.pinch.dist / dist);
                this.pinch.dist = dist;
                this.events.emit('change', this.camera.getState());
            }
            return;
        }

        const p = this.press;

        if (p === null || p.id !== e.pointerId) {
            return;
        }
        if (!p.moved) {
            if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < this.opts.threshold) {
                return;
            }
            p.moved = true;
            try {
                this.element.setPointerCapture(e.pointerId);
            } catch {
                // synthetic events have no active pointer
            }
        }

        const dx = e.clientX - p.lastX, dy = e.clientY - p.lastY;

        p.lastX = e.clientX;
        p.lastY = e.clientY;
        if (p.pan && this.opts.pan !== false) {
            this.camera.panBy(dx, dy, this.opts.pan, this.local(e));
        } else if (!p.pan) {
            const [sy, sp] = this.opts.rotateSpeed;

            this.camera.rotateBy(-dx * sy * this.opts.yawDirection, dy * sp, {smooth: this.opts.smooth});
        }
        this.events.emit('change', this.opts.smooth ? this.camera.getGoal() : this.camera.getState());
    }

    private up(e: PointerEvent): void {
        if (!this.pointers.delete(e.pointerId)) {
            return;
        }
        if (this.pinch !== null) {
            if (this.pointers.size < 2) {
                this.pinch = null;
            }
            return;
        }

        const p = this.press;

        if (p !== null && p.id === e.pointerId) {
            const at = this.local(e);

            this.press = null;
            try {
                if (this.element.hasPointerCapture(e.pointerId)) {
                    this.element.releasePointerCapture(e.pointerId);
                }
            } catch {
                // nothing captured
            }
            this.events.emit('release', {moved: p.moved, x: at.x, y: at.y});
        }
    }

    private wheel(e: WheelEvent): void {
        if (!this.enabledFlag || this.opts.wheel === false) {
            return;
        }
        e.preventDefault();

        const factor = Math.exp(e.deltaY * this.opts.wheelSpeed);

        if (this.opts.wheel === 'centre') {
            this.camera.zoomBy(factor, {smooth: this.opts.smooth});
        } else {
            const at = this.local(e);

            this.camera.zoomAt(at.x, at.y, factor, {smooth: this.opts.smooth});
        }
        this.events.emit('change', this.opts.smooth ? this.camera.getGoal() : this.camera.getState());
    }

    private dblclick(): void {
        if (this.enabledFlag) {
            this.goHome();
        }
    }

}
