import { ChartSurface } from './ChartSurface';
import { OrbMath, OrbMotion, OrbPoint3, OrbState } from './OrbMath';

/** Anything with `getByteFrequencyData` (a Web Audio `AnalyserNode`). */
export interface OrbAnalyser {
    readonly frequencyBinCount: number;
    getByteFrequencyData(array: Uint8Array): void;
}

export interface VoiceOrbOptions {
    state?: OrbState;
    /** Accent per state (#rrggbb). */
    colors?: Partial<Record<OrbState, string>>;
    /** Canvas background (default transparent, so the orb sits on the page). */
    background?: string;
    /** Orb radius as a share of the smaller side (default 0.2). */
    size?: number;
    /** Dots on the sphere (default 700). */
    dots?: number;
    /** Spectrum bars around the orb (default 64; 0 = none). */
    bands?: number;
    /** HUD rings, ticks and arcs (default true). */
    rings?: boolean;
    /** Make up a speech level while speaking and a faint one while listening when no audio drives it (default true). */
    simulate?: boolean;
    /** Text under the orb per state; '' hides it (default: the state name). */
    labels?: Partial<Record<OrbState, string>>;
}

export interface VoiceOrbEvents extends Record<string, unknown> {
    stateChange: {state: OrbState; previous: OrbState};
    orbClick: {state: OrbState};
    orbHover: boolean;
}

interface Pulse {
    born: number;
    strength: number;
}

/**
 * A voice-assistant orb on canvas: a glowing core inside a wobbling plasma
 * outline and a turning sphere of dots, with HUD rings, tick marks, rotating
 * arcs, a spectrum around it and orbiting sparks while thinking. Five states
 * (idle, listening, thinking, speaking, error) ease into each other — colour,
 * wobble, spin, breathing, how much the level swells it. The level comes from
 * a Web Audio analyser (`attachAnalyser`), from the host (`setLevel`,
 * `setBands`), or is made up (speech-like syllables) when nothing drives it.
 * `pulse()` sends a ripple (a wake word), `setProgress` draws a progress arc.
 * Zero dependencies; draws every frame only while visible and not paused.
 */
export class VoiceOrb extends ChartSurface<VoiceOrbEvents> {

    private static readonly COLORS: Readonly<Record<OrbState, string>> = {
        idle: '#29b6f6', listening: '#2ee6c8', thinking: '#8c7bff', speaking: '#38c8ff', error: '#ff4f64'
    };

    private static readonly LABELS: Readonly<Record<OrbState, string>> = {
        idle: 'STANDBY', listening: 'LISTENING', thinking: 'THINKING', speaking: 'SPEAKING', error: 'ERROR'
    };

    private state: OrbState;
    private readonly colors: Record<OrbState, string>;
    private readonly labels: Record<OrbState, string>;
    private readonly size: number;
    private readonly bandCount: number;
    private rings: boolean;
    private readonly simulate: boolean;
    private readonly points: OrbPoint3[];
    private motion: OrbMotion;
    private color: string;
    private level = 0;
    private hostLevel: number | null = null;
    private hostBands: number[] | null = null;
    private bandsNow: number[];
    private analyser: OrbAnalyser | null = null;
    private buffer: Uint8Array = new Uint8Array(0);
    private progress: number | null = null;
    private progressShown = 0;
    private pulses: Pulse[] = [];
    private isPaused = false;
    private hover = false;
    private last = -1;
    private clock = 0;
    private spinAngle = 0;
    private ringAngle = 0;
    private stateSince = 0;

    public constructor(container: HTMLElement, options: VoiceOrbOptions = {}) {
        super(container, {background: options.background ?? 'transparent'});
        this.state = options.state ?? 'idle';
        this.colors = {...VoiceOrb.COLORS, ...options.colors};
        this.labels = {...VoiceOrb.LABELS, ...options.labels};
        this.size = options.size ?? 0.2;
        this.bandCount = Math.max(0, Math.round(options.bands ?? 64));
        this.rings = options.rings ?? true;
        this.simulate = options.simulate ?? true;
        this.points = OrbMath.sphere(Math.max(0, Math.round(options.dots ?? 700)));
        this.motion = {...OrbMath.MOTION[this.state]};
        this.color = this.colors[this.state];
        this.bandsNow = Array.from({length: this.bandCount}, () => 0);
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.canvas.addEventListener('click', this.onClick);
        this.redraw();
    }

    public get paused(): boolean {
        return this.isPaused;
    }

    public getState(): OrbState {
        return this.state;
    }

    public setState(state: OrbState): this {
        if (state !== this.state) {
            const previous = this.state;
            this.state = state;
            this.stateSince = this.clock;
            if (state !== 'thinking') {
                this.progress = null;
            }
            this.events.emit('stateChange', {state, previous});
            this.redraw();
        }

        return this;
    }

    /** Level 0…1 from the host (null = back to the analyser or the made-up level). */
    public setLevel(level: number | null): this {
        this.hostLevel = level === null || !Number.isFinite(level) ? null : Math.max(0, Math.min(1, level));

        return this;
    }

    /** Spectrum 0…1 per band from the host (null = analyser or made up). */
    public setBands(bands: number[] | null): this {
        this.hostBands = bands === null ? null : bands.map((v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0)));

        return this;
    }

    /** Read level and spectrum from an analyser every frame (null detaches). */
    public attachAnalyser(analyser: OrbAnalyser | null): this {
        this.analyser = analyser;
        this.buffer = new Uint8Array(analyser?.frequencyBinCount ?? 0);

        return this;
    }

    /** Progress arc 0…1 (e.g. while thinking); null hides it. Cleared when the state changes away from thinking. */
    public setProgress(value: number | null): this {
        this.progress = value === null || !Number.isFinite(value) ? null : Math.max(0, Math.min(1, value));

        return this;
    }

    /** A ripple out of the orb. */
    public pulse(strength = 1): this {
        this.pulses.push({born: this.clock, strength: Math.max(0.1, Math.min(2, strength))});
        this.redraw();

        return this;
    }

    public setRings(on: boolean): this {
        this.rings = on;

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

    /** Current level 0…1 as drawn. */
    public getLevel(): number {
        return this.level;
    }

    public destroy(): void {
        this.canvas.removeEventListener('pointermove', this.onMove);
        this.canvas.removeEventListener('pointerleave', this.onLeave);
        this.canvas.removeEventListener('click', this.onClick);
        super.destroy();
    }

    /** Advance the animation by `seconds` without drawing (tests, pre-warm). */
    public advance(seconds: number): this {
        this.step(Math.max(0, seconds));

        return this;
    }

    protected draw(ctx: CanvasRenderingContext2D, timeMs: number): boolean {
        const dt = this.last < 0 ? 0 : Math.max(0, Math.min(0.05, (timeMs - this.last) / 1000));
        this.last = timeMs;
        if (!this.isPaused) {
            this.step(dt);
        }
        this.paint(ctx);

        return !this.isPaused;
    }

    private step(dt: number): void {
        this.clock += dt;
        const m = OrbMath.MOTION[this.state];
        this.motion = OrbMath.easeMotion(this.motion, m, dt, 3.2);
        this.color = OrbMath.mix(this.color, this.colors[this.state], 1 - Math.exp(-4 * dt));
        this.spinAngle += this.motion.spin * Math.PI * 2 * dt;
        this.ringAngle += this.motion.rings * Math.PI * 2 * dt;

        // level + bands
        let target = 0;
        let bands: number[] | null = null;
        if (this.hostLevel !== null) {
            target = this.hostLevel;
        } else if (this.analyser !== null && this.buffer.length > 0) {
            this.analyser.getByteFrequencyData(this.buffer);
            target = OrbMath.level(this.buffer);
            bands = OrbMath.bands(this.buffer, this.bandCount);
        } else if (this.simulate) {
            const t = this.clock - this.stateSince;
            if (this.state === 'speaking') {
                target = OrbMath.speech(t, 7);
            } else if (this.state === 'listening') {
                target = 0.08 + 0.06 * Math.sin(t * 2.1) ** 2 + 0.05 * Math.max(0, Math.sin(t * 7.3 + Math.sin(t * 1.7) * 3));
            }
        }
        if (this.hostBands !== null) {
            bands = this.hostBands;
        }
        this.level = OrbMath.ease(this.level, target, dt, target > this.level ? 22 : 9);
        const n = this.bandCount;
        for (let i = 0; i < n; i++) {
            let v: number;
            if (bands !== null) {
                v = bands[Math.floor(i * bands.length / n)] ?? 0;
            } else {
                // a made-up spectrum: falls with frequency, shimmers with the level
                const f = i / Math.max(1, n - 1);
                v = this.level * (1 - f * 0.65) * (0.55 + 0.45 * Math.sin(this.clock * (5 + i * 0.37) + i * 1.7) ** 2);
            }
            const cur = this.bandsNow[i] ?? 0;
            this.bandsNow[i] = OrbMath.ease(cur, v, dt, v > cur ? 30 : 7);
        }
        if (this.progress !== null) {
            this.progressShown = OrbMath.ease(this.progressShown, this.progress, dt, 6);
        } else {
            this.progressShown = 0;
        }
        this.pulses = this.pulses.filter((p) => this.clock - p.born < 1.6);
    }

    private paint(ctx: CanvasRenderingContext2D): void {
        const w = this.width, h = this.height;
        const cx = w / 2, cy = h / 2;
        const R = Math.min(w, h) * this.size;
        if (R <= 1) {
            return;
        }
        const m = this.motion;
        const t = this.clock;
        const col = this.color;
        const [r, g, b] = OrbMath.rgb(col);
        const rgba = (a: number): string => `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
        const breath = 1 + Math.sin(t * Math.PI * 2 * m.breathRate) * m.breath;
        const swell = 1 + this.level * m.react * 0.35;
        const radius = R * breath * swell;

        // ambient glow
        const glow = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 3);
        glow.addColorStop(0, rgba(0.22 + this.level * 0.15 + (this.hover ? 0.05 : 0)));
        glow.addColorStop(0.45, rgba(0.06));
        glow.addColorStop(1, rgba(0));
        ctx.fillStyle = glow;
        ctx.fillRect(cx - R * 3, cy - R * 3, R * 6, R * 6);

        if (this.rings) {
            this.paintRings(ctx, cx, cy, R, rgba);
        }

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';

        // core
        const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius * 0.95);
        core.addColorStop(0, `rgba(255,255,255,${(0.75 + this.level * 0.25).toFixed(3)})`);
        core.addColorStop(0.12, rgba(0.9));
        core.addColorStop(0.45, rgba(0.28 + this.level * 0.2));
        core.addColorStop(1, rgba(0));
        ctx.fillStyle = core;
        ctx.beginPath();
        ctx.arc(cx, cy, radius * 0.95, 0, Math.PI * 2);
        ctx.fill();

        // plasma outline: a few wobbling layers
        const wob = m.wobble * (1 + this.level * 1.6);
        for (let layer = 0; layer < 4; layer++) {
            ctx.beginPath();
            const steps = 120;
            for (let i = 0; i <= steps; i++) {
                const a = i / steps * Math.PI * 2;
                const k = OrbMath.wobble(a, t * (1 + layer * 0.15), wob, layer) * (0.9 + layer * 0.035);
                const x = cx + Math.cos(a) * radius * k, y = cy + Math.sin(a) * radius * k;
                if (i === 0) {
                    ctx.moveTo(x, y);
                } else {
                    ctx.lineTo(x, y);
                }
            }
            ctx.closePath();
            ctx.strokeStyle = rgba(0.5 - layer * 0.09);
            ctx.lineWidth = layer === 0 ? 2 : 1.1;
            ctx.stroke();
        }

        // dot sphere
        const pitch = 0.35 + Math.sin(t * 0.21) * 0.12;
        for (let i = 0; i < this.points.length; i++) {
            const p0 = this.points[i]!;
            const p = OrbMath.rotate(p0, this.spinAngle, pitch);
            const ang = Math.atan2(p.y, p.x);
            const k = OrbMath.wobble(ang, t, wob * 0.6, 1) * 0.86;
            const depth = (p.z + 1) / 2;
            const x = cx + p.x * radius * k, y = cy + p.y * radius * k;
            const a = 0.08 + depth * 0.55;
            ctx.fillStyle = depth > 0.75 ? `rgba(220,245,255,${(a * 0.9).toFixed(3)})` : rgba(a);
            const s = 0.6 + depth * 1.1;
            ctx.fillRect(x - s / 2, y - s / 2, s, s);
        }

        // sparks orbiting while thinking
        if (m.swirl > 0.02) {
            const count = 18;
            for (let i = 0; i < count; i++) {
                const tilt = OrbMath.hash(3, i, 1) * Math.PI;
                const speed = 0.6 + OrbMath.hash(3, i, 2) * 0.9;
                const orbit = radius * (1.12 + OrbMath.hash(3, i, 3) * 0.3);
                for (let tail = 0; tail < 6; tail++) {
                    const a = (t - tail * 0.025) * speed * Math.PI * 2 + OrbMath.hash(3, i, 4) * 6.28;
                    const ox = Math.cos(a) * orbit, oy = Math.sin(a) * orbit * Math.cos(tilt);
                    const front = Math.sin(a) * Math.sin(tilt) > -0.2;
                    ctx.fillStyle = rgba((front ? 0.85 : 0.25) * m.swirl * (1 - tail / 6));
                    const s = (2.2 - tail * 0.3) * (front ? 1 : 0.7);
                    ctx.beginPath();
                    ctx.arc(cx + ox * Math.cos(tilt * 0.3) - oy * Math.sin(tilt * 0.3), cy + ox * Math.sin(tilt * 0.3) + oy * Math.cos(tilt * 0.3),
                        Math.max(0.3, s), 0, Math.PI * 2);
                    ctx.fill();
                }
            }
        }

        // pulses
        for (const p of this.pulses) {
            const age = (t - p.born) / 1.6;
            ctx.strokeStyle = rgba((1 - age) * 0.7 * p.strength);
            ctx.lineWidth = 2 * (1 - age) + 0.5;
            ctx.beginPath();
            ctx.arc(cx, cy, radius * (1 + age * 1.6 * p.strength), 0, Math.PI * 2);
            ctx.stroke();
        }
        ctx.restore();

        // state label
        const label = this.labels[this.state];
        if (label !== '') {
            ctx.fillStyle = rgba(0.85);
            ctx.font = `${Math.max(9, Math.round(R * 0.085))}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const dots = this.state === 'idle' || this.state === 'error' ? '' : '.'.repeat(1 + Math.floor(t * 2.5) % 3);
            ctx.fillText(label.split('').join(' ') + dots, cx, cy + R * (this.rings ? 2.3 : 1.45));
        }
    }

    private paintRings(ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, rgba: (a: number) => string): void {
        const a0 = this.ringAngle;
        ctx.save();
        ctx.lineCap = 'butt';

        // spectrum, mirrored left/right
        const n = this.bandCount;
        if (n > 0) {
            const inner = R * 1.2;
            ctx.lineWidth = Math.max(1, (Math.PI * inner) / (n * 1.6));
            for (let side = 0; side < 2; side++) {
                for (let i = 0; i < n; i++) {
                    const v = this.bandsNow[i] ?? 0;
                    const ang = -Math.PI / 2 + (side === 0 ? 1 : -1) * (i + 0.5) / n * Math.PI;
                    const len = R * (0.03 + v * 0.42);
                    ctx.strokeStyle = rgba(0.25 + v * 0.7);
                    ctx.beginPath();
                    ctx.moveTo(cx + Math.cos(ang) * inner, cy + Math.sin(ang) * inner);
                    ctx.lineTo(cx + Math.cos(ang) * (inner + len), cy + Math.sin(ang) * (inner + len));
                    ctx.stroke();
                }
            }
        }

        // dashed thin circle
        ctx.setLineDash([2, 6]);
        ctx.lineWidth = 1;
        ctx.strokeStyle = rgba(0.35);
        ctx.beginPath();
        ctx.arc(cx, cy, R * 1.12, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // tick ring
        const tr = R * 1.7;
        ctx.strokeStyle = rgba(0.45);
        for (let i = 0; i < 120; i++) {
            const a = a0 * 0.5 + i / 120 * Math.PI * 2;
            const long = i % 10 === 0;
            const l = long ? R * 0.07 : R * 0.03;
            ctx.lineWidth = long ? 1.4 : 0.8;
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(a) * tr, cy + Math.sin(a) * tr);
            ctx.lineTo(cx + Math.cos(a) * (tr + l), cy + Math.sin(a) * (tr + l));
            ctx.stroke();
        }

        // rotating arc segments, two rings turning opposite ways
        const arcs: [number, number, number, number, number][] = [
            // radius, start (turns), length (turns), width, direction
            [1.86, 0.02, 0.16, 3, 1], [1.86, 0.3, 0.08, 3, 1], [1.86, 0.52, 0.22, 3, 1], [1.86, 0.84, 0.05, 3, 1],
            [1.98, 0.1, 0.3, 1.2, -1], [1.98, 0.55, 0.12, 1.2, -1], [1.98, 0.75, 0.18, 1.2, -1],
            [1.55, 0.2, 0.1, 6, 1.6], [1.55, 0.7, 0.1, 6, 1.6]
        ];
        for (const [rr, s, len, lw, dir] of arcs) {
            const start = a0 * dir + s * Math.PI * 2;
            ctx.strokeStyle = rgba(lw > 4 ? 0.22 : 0.55);
            ctx.lineWidth = lw;
            ctx.beginPath();
            ctx.arc(cx, cy, R * rr, start, start + len * Math.PI * 2);
            ctx.stroke();
        }

        // progress arc
        if (this.progress !== null) {
            ctx.strokeStyle = rgba(0.95);
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(cx, cy, R * 2.08, -Math.PI / 2, -Math.PI / 2 + this.progressShown * Math.PI * 2);
            ctx.stroke();
            ctx.strokeStyle = rgba(0.15);
            ctx.beginPath();
            ctx.arc(cx, cy, R * 2.08, -Math.PI / 2 + this.progressShown * Math.PI * 2, Math.PI * 1.5);
            ctx.stroke();
        }
        ctx.restore();
    }

    private inside(e: MouseEvent): boolean {
        const p = this.local(e);
        const R = Math.min(this.width, this.height) * this.size;

        return Math.hypot(p.x - this.width / 2, p.y - this.height / 2) <= R * 1.15;
    }

    private readonly onMove = (e: PointerEvent): void => {
        const over = this.inside(e);
        if (over !== this.hover) {
            this.hover = over;
            this.canvas.style.cursor = over ? 'pointer' : '';
            this.events.emit('orbHover', over);
        }
    };

    private readonly onLeave = (): void => {
        if (this.hover) {
            this.hover = false;
            this.canvas.style.cursor = '';
            this.events.emit('orbHover', false);
        }
    };

    private readonly onClick = (e: MouseEvent): void => {
        if (this.inside(e)) {
            this.events.emit('orbClick', {state: this.state});
        }
    };

}
