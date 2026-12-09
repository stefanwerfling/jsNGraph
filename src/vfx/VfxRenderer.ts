import { Color } from '../util/Color';
import { VfxNoise } from './VfxNoise';
import { VfxPalette } from './VfxPalette';
import { VfxSprites } from './VfxSprites';
import { VfxDecal, VfxInstance, VfxLayerState, VfxSystem } from './VfxSystem';
import { VfxBoltLayer, VfxBoltParams, VfxCustomLayer, VfxFlashLayer, VfxFlashParams, VfxParticleLayer, VfxWaveLayer } from './VfxTypes';

/**
 * The 2.5D arena projection: an oblique floor squashed by `squash` (z → screen
 * y), y straight up, `k` px per arena unit, the arena origin at (ox, oy).
 */
export interface VfxView {
    width: number;
    height: number;
    dpr: number;
    k: number;
    ox: number;
    oy: number;
    squash: number;
}

/** What a custom layer drawer gets. Positions through `renderer.x` / `renderer.y` include the shake. */
export interface VfxDrawContext {
    ctx: CanvasRenderingContext2D;
    view: Readonly<VfxView>;
    renderer: VfxRenderer;
    instance: Readonly<VfxInstance>;
    layer: VfxLayerState;
    /** Seconds since the layer started. */
    t: number;
    time: number;
}

export type VfxLayerDrawer = (c: VfxDrawContext) => void;

type V3 = [number, number, number];

/**
 * Draws a `VfxSystem` onto a 2d context: decals on the floor, then every
 * running layer in effect order — particles (tinted sprites, additive or
 * depth-sorted alpha, optional velocity stretch), lightning (midpoint-displaced
 * bolts with branches), flashes, shockwaves. Every stage is protected for
 * subclasses; unknown layer kinds go to `drawers[kind]`.
 */
export class VfxRenderer {

    protected ctx!: CanvasRenderingContext2D;
    protected view!: VfxView;
    protected system!: VfxSystem;
    protected shakeX = 0;
    protected shakeY = 0;

    public constructor(
        public readonly sprites: VfxSprites = new VfxSprites(),
        protected readonly drawers: Record<string, VfxLayerDrawer> = {},
        protected readonly rnd: () => number = Math.random
    ) {}

    public get palette(): VfxPalette {
        return this.system.palette;
    }

    /** Adds or replaces the drawer for a layer kind. */
    public setDrawer(kind: string, drawer: VfxLayerDrawer | null): void {
        if (drawer === null) {
            delete this.drawers[kind];
        } else {
            this.drawers[kind] = drawer;
        }
    }

    /** Screen x of an arena x (with shake). */
    public x(x: number): number {
        return this.view.ox + x * this.view.k + this.shakeX;
    }

    /** Screen y of a point at height y over floor depth z (with shake). */
    public y(y: number, z: number): number {
        return this.view.oy + (z * this.view.squash - y) * this.view.k + this.shakeY;
    }

    /**
     * Draws decals and layers. The context transform is set to dpr scale; the
     * caller paints the background first. `shake` is in screen px.
     */
    public render(ctx: CanvasRenderingContext2D, system: VfxSystem, view: VfxView, shake: {x: number; y: number} = {x: 0, y: 0}): void {
        this.ctx = ctx;
        this.system = system;
        this.view = view;
        this.shakeX = shake.x;
        this.shakeY = shake.y;
        ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
        this.drawDecals(system.decals());
        for (const inst of system.instances()) {
            for (const L of inst.layers as VfxLayerState[]) {
                const lt = inst.t - L.def.delay;

                if (lt < 0 || (L.done && L.def.kind !== 'particles')) {
                    continue;
                }
                this.drawLayer(L, inst, lt);
            }
        }
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
    }

    protected drawLayer(L: VfxLayerState, inst: Readonly<VfxInstance>, lt: number): void {
        switch (L.def.kind) {
            case 'particles':
                this.drawParticles(L, inst, L.def as VfxParticleLayer);
                break;
            case 'bolt':
                this.drawBolt(L, inst, L.def as VfxBoltLayer, lt);
                break;
            case 'flash':
                this.drawFlash(L, inst, L.def as VfxFlashLayer, lt);
                break;
            case 'wave':
                this.drawWave(inst, L.def as VfxWaveLayer, lt);
                break;
            default:
                this.drawCustom(L, inst, L.def as VfxCustomLayer, lt);
        }
    }

    protected drawCustom(L: VfxLayerState, inst: Readonly<VfxInstance>, def: VfxCustomLayer, lt: number): void {
        const d = this.drawers[def.kind];

        if (d !== undefined) {
            this.ctx.save();
            d({ctx: this.ctx, view: this.view, renderer: this, instance: inst, layer: L, t: lt, time: this.system.time});
            this.ctx.restore();
        }
    }

    protected drawParticles(L: VfxLayerState, inst: Readonly<VfxInstance>, def: VfxParticleLayer): void {
        const g = this.ctx, {k, dpr, squash} = this.view, look = def.look, add = look.blend === 'add';
        const ps = add ? L.ps : [...L.ps].sort((a, b) => a.z - b.z);
        const stretch = look.stretch / 10;

        g.globalCompositeOperation = add ? 'lighter' : 'source-over';
        for (const p of ps) {
            const t = p.age / p.life;
            const a = look.opacity / 100 * VfxRenderer.clamp(t / 0.08) * (1 - VfxRenderer.clamp((t - 0.55) / 0.45) ** 2);

            if (a <= 0.004) {
                continue;
            }

            const size = Math.max(0.5, (look.size + (look.end - look.size) * t) * p.sz * k);
            const img = this.sprites.tint(look.sprite, this.palette.step(look.grad, t));
            const x = this.x(inst.ox + p.x), y = this.y(p.y, inst.oz + p.z);
            let c: number, s: number, lx = size, ly = size;

            if (stretch > 0) {
                const vx = p.vx, vy = p.vz * squash - p.vy, ang = Math.atan2(vy, vx);

                c = Math.cos(ang);
                s = Math.sin(ang);
                lx = size * (1 + stretch * Math.hypot(vx, vy) / 300);
                ly = size * (look.sprite === 'spark' ? 1 : 0.9);
            } else {
                const r = p.rot + p.rs * p.age;

                c = Math.cos(r);
                s = Math.sin(r);
            }
            g.globalAlpha = a;
            g.setTransform(dpr * c * lx, dpr * s * lx, -dpr * s * ly, dpr * c * ly, dpr * x, dpr * y);
            g.drawImage(img, -0.5, -0.5, 1, 1);
        }
        g.globalAlpha = 1;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    protected drawBolt(L: VfxLayerState, inst: Readonly<VfxInstance>, def: VfxBoltLayer, lt: number): void {
        const p = def.p, per = 0.15, g = this.ctx, k = this.view.k;
        const i = Math.min(p.strikes - 1, Math.floor(lt / per));

        if (i !== L.scratch['strike']) {
            L.scratch['strike'] = i;
            L.scratch['bolt'] = this.makeBolt(p);
        }

        const u = (lt - i * per) / per;

        if (u > 1) {
            return;
        }

        const bolt = L.scratch['bolt'] as {main: V3[]; branches: V3[][]};
        const a = (1 - u) ** 1.4 * (0.6 + 0.4 * this.rnd()), col = this.palette.light(p.color);

        g.globalCompositeOperation = 'lighter';
        g.lineJoin = g.lineCap = 'round';
        for (const [pts, w] of [[bolt.main, 1], ...bolt.branches.map((b) => [b, 0.45])] as [V3[], number][]) {
            g.beginPath();
            pts.forEach((q, n) => {
                const X = this.x(inst.ox + q[0]), Y = this.y(q[1], inst.oz + q[2]);

                if (n === 0) {
                    g.moveTo(X, Y);
                } else {
                    g.lineTo(X, Y);
                }
            });
            for (const [lw, al, c] of [[16, 0.08, col], [6, 0.3, col], [1.8, 0.95, '#ffffff']] as [number, number, string][]) {
                g.lineWidth = Math.max(0.8, lw * w * k);
                g.strokeStyle = c;
                g.globalAlpha = al * a;
                g.stroke();
            }
        }
        this.groundGlow(inst, col, 120, 0.7 * a);
        g.globalAlpha = 1;
    }

    /** A bolt from above down to the origin: main channel + branches, in arena units. */
    protected makeBolt(p: VfxBoltParams): {main: V3[]; branches: V3[][]} {
        const r = (a: number, b: number): number => a + this.rnd() * (b - a);
        const j = p.jitter / 100;
        const main = this.crack([r(-80, 80), p.height, r(-30, 30)], [0, 0, 0], 7, j * 0.9);
        const branches: V3[][] = [];

        for (let i = 0; i < p.branches; i++) {
            const at = main[Math.floor(r(0.12, 0.75) * main.length)]!, len = r(0.25, 0.6) * p.height;
            const end: V3 = [at[0] + r(-1, 1) * len * 0.8, Math.max(8, at[1] - len * r(0.4, 0.9)), at[2] + r(-1, 1) * len * 0.3];

            branches.push(this.crack(at, end, 5, j));
        }

        return {main, branches};
    }

    /** Midpoint displacement between two points, `depth` levels deep. */
    protected crack(a: V3, b: V3, depth: number, jitter: number): V3[] {
        if (depth === 0) {
            return [a, b];
        }

        const r = (): number => this.rnd() * 2 - 1;
        const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        const m: V3 = [(a[0] + b[0]) / 2 + r() * len * jitter * 0.5, Math.max(0, (a[1] + b[1]) / 2 + r() * len * jitter * 0.12),
            (a[2] + b[2]) / 2 + r() * len * jitter * 0.3];

        return [...this.crack(a, m, depth - 1, jitter).slice(0, -1), ...this.crack(m, b, depth - 1, jitter)];
    }

    /** A radial glow lying on the floor around the instance origin. */
    protected groundGlow(inst: Readonly<VfxInstance>, color: string, radius: number, alpha: number): void {
        const g = this.ctx, k = this.view.k;

        g.save();
        g.globalCompositeOperation = 'lighter';
        g.translate(this.x(inst.ox), this.y(0, inst.oz));
        g.scale(1, this.view.squash);

        const gr = g.createRadialGradient(0, 0, 0, 0, 0, radius * k);

        gr.addColorStop(0, color);
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.globalAlpha = VfxRenderer.clamp(alpha);
        g.fillStyle = gr;
        g.beginPath();
        g.arc(0, 0, radius * k, 0, Math.PI * 2);
        g.fill();
        g.restore();
    }

    /**
     * Brightness 0…1 of a flash `lt` seconds in. One-shot (hold 0): fast attack,
     * squared decay. Held: smooth in and out, each (1 − hold) × duration long, so a
     * repeat every hold × duration cross-fades at constant brightness.
     */
    public static flashEnvelope(p: Readonly<VfxFlashParams>, lt: number, seed: number, time: number): number {
        const D = p.duration / 1000, hold = p.hold / 100, cl = VfxRenderer.clamp;
        const smooth = (x: number): number => {
            const c = cl(x);
            return c * c * (3 - 2 * c);
        };
        let e: number;

        if (hold > 0) {
            const f = Math.max(0.001, (1 - hold) * D);

            e = smooth(lt / f) * smooth((D - lt) / f);
        } else {
            e = (1 - cl(lt / D)) ** 2 * cl(lt / 0.04);
        }
        if (p.flicker) {
            e *= 1 - p.flicker / 100 * 0.6 * VfxNoise.value(time * 14, seed);
        }

        return cl(e) * p.intensity / 100;
    }

    protected drawFlash(L: VfxLayerState, inst: Readonly<VfxInstance>, def: VfxFlashLayer, lt: number): void {
        const p = def.p, e = VfxRenderer.flashEnvelope(p, lt, L.seed, this.system.time), col = this.palette.light(p.color);
        const g = this.ctx, k = this.view.k;

        if (e <= 0.003) {
            return;
        }
        g.globalCompositeOperation = 'lighter';

        const x = this.x(inst.ox), y = this.y(45, inst.oz), R = p.radius * k;
        const gr = g.createRadialGradient(x, y, 0, x, y, R);

        gr.addColorStop(0, col);
        gr.addColorStop(0.35, Color.withAlpha(col, 0.33));
        gr.addColorStop(1, Color.withAlpha(col, 0));
        g.globalAlpha = e * 0.75;
        g.fillStyle = gr;
        g.fillRect(x - R, y - R, R * 2, R * 2);
        g.globalAlpha = 1;
        this.groundGlow(inst, col, p.radius * 1.3, e * 0.55);
    }

    protected drawWave(inst: Readonly<VfxInstance>, def: VfxWaveLayer, lt: number): void {
        const p = def.p, u = VfxRenderer.clamp(lt / (p.duration / 1000)), g = this.ctx, k = this.view.k;
        const r = p.radius * (1 - (1 - u) ** 3);

        g.save();
        g.globalCompositeOperation = 'lighter';
        g.translate(this.x(inst.ox), this.y(0, inst.oz));
        g.scale(1, this.view.squash);
        g.strokeStyle = this.palette.light(p.color);
        g.globalAlpha = (1 - u) ** 1.5 * 0.85;
        g.lineWidth = p.thickness * k * (1 - u * 0.6);
        g.beginPath();
        g.arc(0, 0, r * k, 0, Math.PI * 2);
        g.stroke();
        g.globalAlpha *= 0.35;
        g.lineWidth *= 3;
        g.beginPath();
        g.arc(0, 0, r * 0.94 * k, 0, Math.PI * 2);
        g.stroke();
        g.restore();
    }

    protected drawDecals(decals: ReadonlyArray<Readonly<VfxDecal>>): void {
        const g = this.ctx, k = this.view.k, now = this.system.time;

        for (const d of decals) {
            let a = 1 - VfxRenderer.clamp((now - d.born - d.fade) / 6);

            if (d.mask === 'rune') {
                a *= VfxRenderer.clamp((now - d.appear) / 0.4) * (0.75 + 0.25 * Math.sin(now * 3));
            }
            if (a <= 0.01) {
                continue;
            }
            g.save();
            g.globalCompositeOperation = d.glow ? 'lighter' : 'source-over';
            g.globalAlpha = a * (d.glow ? 0.8 : 0.9);
            g.translate(this.x(d.x), this.y(0, d.z));
            g.scale(1, this.view.squash);
            g.rotate(d.rot);
            g.scale(d.stretch, 1 / Math.sqrt(d.stretch));

            const r = d.r * k;

            g.drawImage(this.sprites.tint(d.mask, d.color), -r, -r, r * 2, r * 2);
            g.restore();
        }
    }

    protected static clamp(v: number): number {
        return Math.max(0, Math.min(1, v));
    }

}
