import { VfxNoise } from './VfxNoise';
import { VfxPalette } from './VfxPalette';
import { VfxCustomLayer, VfxEffect, VfxLayer, VfxParticleLayer, VfxPoint } from './VfxTypes';

/** One live particle (arena units, relative to its instance origin; y up). */
export interface VfxParticle {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    age: number;
    life: number;
    /** Size factor 0.75…1.25. */
    sz: number;
    rot: number;
    /** Spin per second. */
    rs: number;
    splat: boolean;
}

/** Run state of one layer of a cast. `scratch` is free space for renderers / custom drawers (e.g. the current bolt). */
export interface VfxLayerState {
    key: string;
    def: VfxLayer | VfxCustomLayer;
    ps: VfxParticle[];
    fired: boolean;
    carry: number;
    done: boolean;
    seed: number;
    scratch: Record<string, unknown>;
}

/** One cast of an effect at a floor point. */
export interface VfxInstance {
    effect: string;
    ox: number;
    oz: number;
    /** Seconds since the cast. */
    t: number;
    layers: VfxLayerState[];
}

/** A mark on the floor. `born` restarts when the same mark is cast again on the spot. */
export interface VfxDecal {
    x: number;
    z: number;
    r: number;
    mask: string;
    color: string;
    /** Drawn additively. */
    glow: boolean;
    /** Seconds before fading (over 6 s). */
    fade: number;
    born: number;
    appear: number;
    rot: number;
    /** Stretch along `rot` (splats of fast drops). */
    stretch: number;
}

/** What a 'mark' layer kind puts down. */
export interface VfxMarkStyle {
    mask: string;
    color: string;
    glow: boolean;
}

/** A running layer, for status displays (e.g. light up the graph wires it came from). */
export interface VfxActivity {
    effect: string;
    key: string;
    layer: Readonly<VfxLayer | VfxCustomLayer>;
    particles: number;
}

export interface VfxSystemOptions {
    palette?: VfxPalette;
    /** Particle cap over all casts (default 7000). */
    maxParticles?: number;
    /** Decal cap (default 600, oldest go). */
    maxDecals?: number;
    /** Extra / replaced mark kinds (built-ins: scorch, blood, frost, rune). */
    marks?: Record<string, VfxMarkStyle>;
    /** Repeat every effect by its `repeat` (default false). */
    auto?: boolean;
    /** Random source (default Math.random) — pass a seeded one for repeatable runs. */
    random?: () => number;
}

/**
 * The effect simulation, without drawing or DOM: casts effects at floor
 * points, steps particles (emitters, motion, turbulence, floor bounce and
 * splats), times the other layers, keeps decals and sums camera shake.
 * `setEffects` swaps definitions by layer key, so running casts pick up
 * edits (slider moves) at once. Drive it with `step(dt)`; draw it with
 * `VfxRenderer`.
 */
export class VfxSystem {

    public static readonly MARKS: Readonly<Record<string, VfxMarkStyle>> = {
        scorch: {mask: 'scorch', color: '#0b0706', glow: false},
        blood: {mask: 'splat', color: '#6a0812', glow: false},
        frost: {mask: 'frost', color: '#bfe8ff', glow: true},
        rune: {mask: 'rune', color: '#9d7bff', glow: true}
    };

    public readonly palette: VfxPalette;
    private readonly maxParticles: number;
    private readonly maxDecals: number;
    private readonly marks: Record<string, VfxMarkStyle>;
    private readonly rnd: () => number;
    private effects: VfxEffect[] = [];
    private readonly current = new Map<string, VfxLayer | VfxCustomLayer>();
    private readonly nextAt = new Map<string, number>();
    private live: VfxInstance[] = [];
    private decalList: VfxDecal[] = [];
    private simTime = 0;
    private total = 0;
    private autoOn: boolean;
    private originAt: VfxPoint = {x: 0, z: 0};

    public constructor(options: VfxSystemOptions = {}) {
        this.palette = options.palette ?? new VfxPalette();
        this.maxParticles = options.maxParticles ?? 7000;
        this.maxDecals = options.maxDecals ?? 600;
        this.marks = {...VfxSystem.MARKS, ...(options.marks ?? {})};
        this.rnd = options.random ?? Math.random;
        this.autoOn = options.auto === true;
    }

    /** Seconds simulated so far. */
    public get time(): number {
        return this.simTime;
    }

    public get particleCount(): number {
        return this.total;
    }

    public get auto(): boolean {
        return this.autoOn;
    }

    public setAuto(on: boolean): void {
        this.autoOn = on;
    }

    /** Replaces the effect definitions; running casts follow layers with the same key. */
    public setEffects(effects: ReadonlyArray<VfxEffect>): void {
        this.effects = effects.map((e) => ({...e, layers: e.layers.map((l) => VfxSystem.copyLayer(l))}));
        this.current.clear();
        for (const e of this.effects) {
            for (const l of e.layers) {
                this.current.set(l.key, l);
            }
        }
        for (const id of [...this.nextAt.keys()]) {
            if (!this.effects.some((e) => e.id === id)) {
                this.nextAt.delete(id);
            }
        }
    }

    public getEffects(): VfxEffect[] {
        return this.effects.map((e) => ({...e, layers: e.layers.map((l) => VfxSystem.copyLayer(l))}));
    }

    public registerMark(name: string, style: VfxMarkStyle): void {
        this.marks[name] = {...style};
    }

    public markStyle(name: string): VfxMarkStyle | undefined {
        return this.marks[name];
    }

    /** Where `castAll` cast last; automatic repeats and `cast` without a point use it. */
    public get origin(): VfxPoint {
        return {...this.originAt};
    }

    public setOrigin(at: VfxPoint): void {
        if (Number.isFinite(at.x) && Number.isFinite(at.z)) {
            this.originAt = {x: at.x, z: at.z};
        }
    }

    /** Casts one effect at a floor point (default the origin); false if the id is unknown. */
    public cast(effectId: string, at: VfxPoint = this.originAt): boolean {
        const e = this.effects.find((x) => x.id === effectId);

        if (e === undefined) {
            return false;
        }
        this.live.push({effect: e.id, ox: at.x, oz: at.z, t: 0, layers: e.layers.map((def) => ({
            key: def.key, def, ps: [], fired: false, carry: 0, done: false, seed: this.rnd() * 1000, scratch: {}
        }))});

        return true;
    }

    /** Casts every effect at a floor point (default the origin) and makes it the origin. */
    public castAll(at: VfxPoint = this.originAt): void {
        this.setOrigin(at);
        for (const e of this.effects) {
            this.cast(e.id, at);
            this.nextAt.set(e.id, this.simTime + e.repeat);
        }
    }

    /** Running casts (read-only views; mutate only through the API). */
    public instances(): ReadonlyArray<Readonly<VfxInstance>> {
        return this.live;
    }

    public decals(): ReadonlyArray<Readonly<VfxDecal>> {
        return this.decalList;
    }

    /** Removes every cast and decal. */
    public clear(): void {
        this.live = [];
        this.decalList = [];
        this.total = 0;
        this.nextAt.clear();
    }

    public clearDecals(): void {
        this.decalList = [];
    }

    /** Puts a mark on the floor; a repeat of the same mark on the same spot refreshes it instead of piling up. */
    public addDecal(d: Omit<VfxDecal, 'born' | 'appear' | 'rot' | 'stretch'> & {rot?: number; stretch?: number}): void {
        const same = this.decalList.find((q) => q.mask === d.mask && q.color === d.color && Math.hypot(q.x - d.x, q.z - d.z) < 4
            && Math.abs(q.r - d.r) < 2);

        if (same !== undefined) {
            same.born = this.simTime;
            return;
        }
        this.decalList.push({...d, born: this.simTime, appear: this.simTime, rot: d.rot ?? this.rnd() * Math.PI * 2, stretch: d.stretch ?? 1});
        if (this.decalList.length > this.maxDecals) {
            this.decalList.splice(0, this.decalList.length - this.maxDecals);
        }
    }

    /** Camera shake amplitude now (sum of running shake layers, eased out). */
    public shakeAmount(): number {
        let amp = 0;

        for (const inst of this.live) {
            for (const L of inst.layers) {
                const def = L.def, lt = inst.t - def.delay;

                if (def.kind === 'shake' && lt >= 0 && !L.done) {
                    const p = (def as {p: {amount: number; duration: number}}).p;

                    amp += p.amount * Math.max(0, 1 - lt / (p.duration / 1000)) ** 2;
                }
            }
        }

        return amp;
    }

    /** Layers that are playing now. */
    public activity(): VfxActivity[] {
        const out: VfxActivity[] = [];

        for (const inst of this.live) {
            for (const L of inst.layers) {
                if (!L.done && inst.t >= L.def.delay) {
                    out.push({effect: inst.effect, key: L.key, layer: L.def, particles: L.ps.length});
                }
            }
        }

        return out;
    }

    /** Advances by dt seconds (callers clamp dt; large steps are fine but coarse). */
    public step(dt: number): void {
        if (!(dt > 0)) {
            return;
        }
        this.simTime += dt;
        for (const inst of this.live) {
            inst.t += dt;
            for (const L of inst.layers) {
                if (L.done) {
                    continue;
                }

                const def = this.current.get(L.key) ?? L.def;

                L.def = def;

                const lt = inst.t - def.delay;

                if (lt < 0) {
                    continue;
                }
                if (def.kind === 'particles') {
                    this.stepParticles(L, inst, def as VfxParticleLayer, lt, dt);
                } else if (def.kind === 'mark') {
                    const p = (def as {p: {kind: string; size: number; fade: number}}).p, m = this.marks[p.kind];

                    if (m !== undefined) {
                        this.addDecal({x: inst.ox, z: inst.oz, r: p.size, mask: m.mask, color: m.color, glow: m.glow, fade: p.fade});
                    }
                    L.done = true;
                } else {
                    L.done = lt > VfxSystem.span(def);
                }
            }
        }
        this.live = this.live.filter((inst) => !inst.layers.every((L) => L.done));
        this.decalList = this.decalList.filter((d) => this.simTime - d.born < d.fade + 6);
        if (this.autoOn) {
            for (const e of this.effects) {
                const at = this.nextAt.get(e.id);

                if (at === undefined || at > this.simTime + e.repeat) {
                    this.nextAt.set(e.id, this.simTime + (at === undefined ? 0 : e.repeat));
                }
                if (this.simTime >= (this.nextAt.get(e.id) ?? Infinity)) {
                    this.cast(e.id);
                    this.nextAt.set(e.id, this.simTime + e.repeat);
                }
            }
        }
    }

    /** Seconds a non-particle layer lasts (a custom kind: `p.duration` ms, else 0). */
    public static span(def: Readonly<VfxLayer | VfxCustomLayer>): number {
        const p = (def as {p?: Record<string, unknown>}).p ?? {};

        if (def.kind === 'bolt') {
            return 0.2 + Number(p['strikes'] ?? 1) * 0.15;
        }
        if (def.kind === 'mark') {
            return 0;
        }

        const d = Number(p['duration']);

        return Number.isFinite(d) ? d / 1000 : 0;
    }

    private random(a = 0, b = 1): number {
        return a + this.rnd() * (b - a);
    }

    private randDir(): [number, number, number] {
        const z = this.random(-1, 1), a = this.random(0, Math.PI * 2), r = Math.sqrt(1 - z * z);

        return [Math.cos(a) * r, z, Math.sin(a) * r];
    }

    private spawn(L: VfxLayerState, def: VfxParticleLayer): void {
        if (this.total >= this.maxParticles) {
            return;
        }

        const e = def.emit, mo = def.mods.motion, R = e.radius, H = e.height, TAU = Math.PI * 2;
        let pos: [number, number, number], out: [number, number, number];

        if (e.shape === 'ring') {
            const a = this.random(0, TAU);
            pos = [Math.cos(a) * R, H, Math.sin(a) * R];
            out = [Math.cos(a), 0, Math.sin(a)];
        } else if (e.shape === 'disc') {
            const a = this.random(0, TAU), r = R * Math.sqrt(this.rnd());
            pos = [Math.cos(a) * r, H, Math.sin(a) * r];
            out = [Math.cos(a) * 0.9, 0.44, Math.sin(a) * 0.9];
        } else if (e.shape === 'area') {
            const a = this.random(0, TAU);
            pos = [this.random(-R, R), H * this.rnd(), this.random(-R, R) * 0.6];
            out = [Math.cos(a), 0, Math.sin(a)];
        } else if (e.shape === 'column') {
            const a = this.random(0, TAU);
            pos = [0, H + R * this.rnd(), 0];
            out = [Math.cos(a), 0, Math.sin(a)];
        } else {
            const d = this.randDir(), r = R * Math.cbrt(this.rnd());
            pos = [d[0] * r, H + d[1] * r, d[2] * r];
            out = d;
        }

        let v = [0, 0, 0];

        if (mo !== undefined) {
            const dir = mo.dir === 'up' ? [0, 1, 0] : mo.dir === 'random' ? this.randDir() : out;
            const s = mo.spread / 100, rd = this.randDir();
            const d = [dir[0]! + rd[0] * s * 1.2, dir[1]! + rd[1] * s * 1.2, dir[2]! + rd[2] * s * 1.2];
            const len = Math.hypot(d[0]!, d[1]!, d[2]!) || 1, sp = mo.speed * (1 - s * 0.5 * this.rnd());

            v = d.map((c) => c / len * sp);
        }
        L.ps.push({x: pos[0], y: pos[1], z: pos[2], vx: v[0]!, vy: v[1]!, vz: v[2]!, age: 0,
            life: e.life * this.random(0.7, 1.3), sz: this.random(0.75, 1.25), rot: this.random(0, 6.283), rs: this.random(-1.5, 1.5),
            splat: false});
        this.total++;
    }

    private stepParticles(L: VfxLayerState, inst: VfxInstance, def: VfxParticleLayer, lt: number, dt: number): void {
        const e = def.emit;

        if (e.type === 'burst') {
            if (!L.fired) {
                L.fired = true;
                for (let i = 0; i < e.count; i++) {
                    this.spawn(L, def);
                }
            }
        } else if (lt < e.duration) {
            L.carry += e.rate * dt;
            while (L.carry >= 1) {
                L.carry--;
                this.spawn(L, def);
            }
        }

        const mo = def.mods.motion, no = def.mods.noise, co = def.mods.collide;
        const grav = mo?.gravity ?? 0, drag = Math.exp(-(mo?.drag ?? 0) * dt);
        const f = (no?.scale ?? 10) / 1000, str = no?.strength ?? 0, wind = no?.wind ?? 0;
        const keep: VfxParticle[] = [];

        for (const p of L.ps) {
            p.age += dt;
            if (p.age >= p.life) {
                this.total--;
                continue;
            }
            p.vy -= grav * dt;
            if (str) {
                const a = VfxNoise.value(p.x * f + L.seed, p.y * f + this.simTime * 0.35) * Math.PI * 4;

                p.vx += Math.cos(a) * str * dt;
                p.vy += Math.sin(a) * str * dt;
                p.vz += Math.cos(a * 1.3 + 1) * str * 0.5 * dt;
            }
            p.vx += wind * dt;
            p.vx *= drag;
            p.vy *= drag;
            p.vz *= drag;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.z += p.vz * dt;
            if (co !== undefined && p.y < 0 && p.vy < 0) {
                const hit = -p.vy;

                p.y = 0;
                if (co.splat === 'on' && !p.splat && hit > 60) {
                    p.splat = true;

                    const t = p.age / p.life, along = Math.hypot(p.vx, p.vz);

                    // a streak along the way the drop travelled, darker than the drop itself
                    this.addDecal({x: inst.ox + p.x, z: inst.oz + p.z, r: co.splatSize * this.random(0.6, 1.4) * p.sz, mask: 'splat',
                        color: this.palette.step(def.look.grad, Math.min(1, t + this.random(0.3, 0.7))), glow: false, fade: 18,
                        rot: Math.atan2(p.vz, p.vx), stretch: Math.min(2.4, 1 + along / 260)});
                    if (co.bounce < 5) {
                        this.total--;
                        continue;
                    }
                }
                p.vy = hit * co.bounce / 100;
                p.vx *= 0.7;
                p.vz *= 0.7;
                if (p.vy < 25) {
                    p.vy = 0;
                }
            }
            keep.push(p);
        }
        L.ps = keep;

        const emitting = e.type === 'burst' ? !L.fired : lt < e.duration;

        L.done = !emitting && L.ps.length === 0;
    }

    private static copyLayer<T extends VfxLayer | VfxCustomLayer>(l: T): T {
        return JSON.parse(JSON.stringify(l)) as T;
    }

}
