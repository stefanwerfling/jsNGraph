import { EventEmitter } from '../util/EventEmitter';
import { RenderLoop } from '../view/RenderLoop';
import { VfxLayerDrawer, VfxRenderer, VfxView } from './VfxRenderer';
import { VfxSprites } from './VfxSprites';
import { VfxActivity, VfxSystem, VfxSystemOptions } from './VfxSystem';
import { VfxEffect, VfxPoint } from './VfxTypes';

/** Screen position helpers for background painters (no shake). */
export interface VfxProjector {
    x(x: number): number;
    y(y: number, z: number): number;
}

/** Paints the static backdrop (cached per resize) in CSS px; the context is scaled by dpr. */
export type VfxBackground = (ctx: CanvasRenderingContext2D, view: Readonly<VfxView>, project: VfxProjector) => void;

export interface VfxStageOptions {
    effects?: ReadonlyArray<VfxEffect>;
    /** Options for the stage's own `VfxSystem` (palette, caps, marks, random, auto). */
    system?: VfxSystemOptions;
    sprites?: VfxSprites;
    /** A renderer (subclass) to draw with; `sprites` / `drawers` are then the renderer's. */
    renderer?: VfxRenderer;
    /** Drawers for custom layer kinds. */
    drawers?: Record<string, VfxLayerDrawer>;
    /** Backdrop painter; null = plain fill in `fill`. Default: night sky + tiled floor. */
    background?: VfxBackground | null;
    /** Fill behind everything (also the strip a shaken backdrop uncovers). */
    fill?: string;
    /** The arena area that must fit (arena units) and how far below it the floor origin sits; default 960 × 610, 150. */
    design?: {width: number; height: number; floor: number};
    /** Floor squash: z → screen y factor (default 0.45). */
    squash?: number;
    /** Ring at the cast origin (default true). */
    marker?: boolean;
    /** Floor area clicks may cast in (default x ±400, z ±250); `depth` = how far back counts as floor (default 280). */
    bounds?: {x: number; z: number; depth?: number};
    /** A click on the floor casts every effect there (default true). */
    castOnClick?: boolean;
    auto?: boolean;
    /** Time scale (default 1). */
    speed?: number;
}

export interface VfxStageEvents extends Record<string, unknown> {
    /** Primary press on the floor, arena coordinates (clamped to `bounds`). */
    floorClick: VfxPoint;
    /** A press above the floor (e.g. to hint "click the floor"). */
    missClick: {x: number; y: number};
    /** After each drawn frame. */
    frame: {dt: number; ms: number};
}

/**
 * A ready 2.5D effect arena: one canvas, a `VfxSystem` and a `VfxRenderer`,
 * fitted to its container, with a cached backdrop, camera shake, casting by
 * floor click and an on-demand loop that idles when nothing moves. Feed it
 * effects (`setEffects`, e.g. from `VfxGraph.compile`) and cast them.
 */
export class VfxStage {

    public readonly system: VfxSystem;
    public readonly renderer: VfxRenderer;
    private readonly root: HTMLDivElement;
    private readonly canvas: HTMLCanvasElement;
    private readonly ctx: CanvasRenderingContext2D;
    private readonly events = new EventEmitter<VfxStageEvents>();
    private readonly loop: RenderLoop;
    private readonly resizeObserver: ResizeObserver;
    private readonly background: VfxBackground | null;
    private readonly fill: string;
    private readonly design: {width: number; height: number; floor: number};
    private readonly bounds: {x: number; z: number; depth: number};
    private readonly marker: boolean;
    private readonly castOnClick: boolean;
    private view: VfxView = {width: 0, height: 0, dpr: 1, k: 1, ox: 0, oy: 0, squash: 0.45};
    private bg: HTMLCanvasElement | null = null;
    private speedFactor: number;
    private isPaused = false;
    private last: number | null = null;
    private frameMs = 0;

    public constructor(container: HTMLElement, options: VfxStageOptions = {}) {
        this.system = new VfxSystem({...options.system, auto: options.auto ?? options.system?.auto});
        this.renderer = options.renderer ?? new VfxRenderer(options.sprites ?? new VfxSprites(), {...(options.drawers ?? {})},
            options.system?.random);
        if (options.renderer !== undefined) {
            for (const [k, d] of Object.entries(options.drawers ?? {})) {
                this.renderer.setDrawer(k, d);
            }
        }
        this.background = options.background === undefined ? VfxStage.defaultBackground : options.background;
        this.fill = options.fill ?? '#07060d';
        this.design = {width: 960, height: 610, floor: 150, ...(options.design ?? {})};
        this.view.squash = options.squash ?? 0.45;
        this.bounds = {x: 400, z: 250, depth: 280, ...(options.bounds ?? {})};
        this.marker = options.marker !== false;
        this.castOnClick = options.castOnClick !== false;
        this.speedFactor = options.speed ?? 1;

        this.root = document.createElement('div');
        this.root.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden';
        this.canvas = document.createElement('canvas');
        this.canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;cursor:crosshair';
        this.root.appendChild(this.canvas);
        container.appendChild(this.root);

        const ctx = this.canvas.getContext('2d');

        if (ctx === null) {
            throw new Error('VfxStage: 2d context unavailable');
        }
        this.ctx = ctx;
        this.loop = new RenderLoop((t) => this.frame(t));
        this.canvas.addEventListener('pointerdown', (e) => this.press(e));
        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(this.root);
        if (options.effects !== undefined) {
            this.system.setEffects(options.effects);
        }
        this.resize();
    }

    public get element(): HTMLDivElement {
        return this.root;
    }

    public get paused(): boolean {
        return this.isPaused;
    }

    public get auto(): boolean {
        return this.system.auto;
    }

    public get speed(): number {
        return this.speedFactor;
    }

    public on<K extends keyof VfxStageEvents>(event: K, fn: (p: VfxStageEvents[K]) => void): this {
        this.events.on(event, fn);
        return this;
    }

    public off<K extends keyof VfxStageEvents>(event: K, fn: (p: VfxStageEvents[K]) => void): this {
        this.events.off(event, fn);
        return this;
    }

    /** Replaces the effects; running casts follow layers with the same key. */
    public setEffects(effects: ReadonlyArray<VfxEffect>): void {
        this.system.setEffects(effects);
        this.loop.request();
    }

    public getEffects(): VfxEffect[] {
        return this.system.getEffects();
    }

    /** Casts every effect at a floor point (default the last one) and unpauses. */
    public castAll(at?: VfxPoint): void {
        this.isPaused = false;
        this.system.castAll(at);
        this.loop.request();
    }

    public cast(effectId: string, at?: VfxPoint): boolean {
        this.isPaused = false;

        const ok = this.system.cast(effectId, at);

        this.loop.request();

        return ok;
    }

    public getOrigin(): VfxPoint {
        return this.system.origin;
    }

    public setOrigin(at: VfxPoint): void {
        this.system.setOrigin(at);
        this.loop.request();
    }

    /** Removes every cast and decal. */
    public clear(): void {
        this.system.clear();
        this.loop.request();
    }

    public clearDecals(): void {
        this.system.clearDecals();
        this.loop.request();
    }

    public setAuto(on: boolean): void {
        this.system.setAuto(on);
        this.loop.request();
    }

    public setSpeed(factor: number): void {
        if (Number.isFinite(factor) && factor >= 0) {
            this.speedFactor = factor;
        }
    }

    /** Freezes the simulation (the picture stays). */
    public setPaused(on: boolean): void {
        this.isPaused = on;
        this.loop.request();
    }

    /** Simulates `seconds` at once in fixed steps (pre-warm continuous effects, freeze at a moment). */
    public advance(seconds: number, step = 1 / 60): void {
        for (let t = 0; t < seconds; t += step) {
            this.system.step(step);
        }
        this.loop.request();
    }

    public getActivity(): VfxActivity[] {
        return this.system.activity();
    }

    public getStats(): {particles: number; decals: number; casts: number; frameMs: number} {
        return {particles: this.system.particleCount, decals: this.system.decals().length, casts: this.system.instances().length,
            frameMs: this.frameMs};
    }

    /** The current projection (CSS px). */
    public getView(): VfxView {
        return {...this.view};
    }

    /** Arena floor point under a screen point (CSS px relative to the stage). */
    public toFloor(px: number, py: number): VfxPoint {
        return {x: (px - this.view.ox) / this.view.k, z: (py - this.view.oy) / (this.view.k * this.view.squash)};
    }

    /** Repaints the cached backdrop (after the page changed what its painter draws). */
    public repaintBackground(): void {
        this.bg = this.paintBackground();
        this.loop.request();
    }

    public redraw(): void {
        this.loop.request();
    }

    public destroy(): void {
        this.resizeObserver.disconnect();
        this.loop.destroy();
        this.events.clear();
        this.root.remove();
    }

    /** Night sky over a tiled floor. */
    public static defaultBackground(b: CanvasRenderingContext2D, view: Readonly<VfxView>, P: VfxProjector): void {
        const {width: w, height: h, k} = view, horizon = P.y(0, -280);
        const sky = b.createLinearGradient(0, 0, 0, horizon);

        sky.addColorStop(0, '#04040a');
        sky.addColorStop(1, '#151226');
        b.fillStyle = sky;
        b.fillRect(0, 0, w, h);
        b.fillStyle = '#121119';
        b.fillRect(0, horizon, w, h - horizon);
        b.strokeStyle = 'rgba(150,140,200,0.07)';
        b.lineWidth = Math.max(0.5, k);
        b.beginPath();
        for (let x = -480; x <= 480; x += 60) {
            b.moveTo(P.x(x), P.y(0, -280));
            b.lineTo(P.x(x), P.y(0, 280));
        }
        for (let z = -280; z <= 280; z += 60) {
            b.moveTo(P.x(-480), P.y(0, z));
            b.lineTo(P.x(480), P.y(0, z));
        }
        b.stroke();
    }

    private project(): VfxProjector {
        const v = this.view;

        return {x: (x) => v.ox + x * v.k, y: (y, z) => v.oy + (z * v.squash - y) * v.k};
    }

    private resize(): void {
        const r = this.root.getBoundingClientRect();

        if (r.width < 2 || r.height < 2) {
            return;
        }

        const dpr = Math.min(2, window.devicePixelRatio || 1), k = Math.min(r.width / this.design.width, r.height / this.design.height);

        this.view = {...this.view, width: r.width, height: r.height, dpr, k, ox: r.width / 2, oy: r.height - this.design.floor * k};
        this.canvas.width = Math.round(r.width * dpr);
        this.canvas.height = Math.round(r.height * dpr);
        this.bg = this.paintBackground();
        this.loop.request();
    }

    private paintBackground(): HTMLCanvasElement | null {
        if (this.background === null || this.view.width === 0) {
            return null;
        }

        const c = document.createElement('canvas');

        c.width = this.canvas.width;
        c.height = this.canvas.height;

        const b = c.getContext('2d');

        if (b === null) {
            return null;
        }
        b.scale(this.view.dpr, this.view.dpr);
        this.background(b, this.view, this.project());

        return c;
    }

    private press(e: PointerEvent): void {
        if (e.button !== 0) {
            return;
        }

        const r = this.canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, f = this.toFloor(x, y);

        if (f.z < -this.bounds.depth) {
            this.events.emit('missClick', {x, y});
            return;
        }

        const at = {x: Math.max(-this.bounds.x, Math.min(this.bounds.x, f.x)), z: Math.max(-this.bounds.z, Math.min(this.bounds.z, f.z))};

        this.events.emit('floorClick', at);
        if (this.castOnClick) {
            this.castAll(at);
        }
    }

    private frame(now: number): boolean {
        const dt = this.last === null ? 0 : Math.max(0, Math.min(0.05, (now - this.last) / 1000));

        this.last = now;
        if (this.view.width === 0) {
            return false;
        }

        const t0 = performance.now();

        if (!this.isPaused) {
            this.system.step(dt * this.speedFactor);
        }
        this.draw();
        this.frameMs += (performance.now() - t0 - this.frameMs) * 0.1;
        this.events.emit('frame', {dt, ms: this.frameMs});

        const busy = this.system.instances().length > 0 || this.system.decals().length > 0 || this.system.auto;

        if (!busy || this.isPaused) {
            this.last = null;
        }

        return busy && !this.isPaused;
    }

    private draw(): void {
        const g = this.ctx, v = this.view, amp = this.isPaused ? 0 : this.system.shakeAmount();
        const shake = {x: (Math.random() * 2 - 1) * amp * v.k, y: (Math.random() * 2 - 1) * amp * v.k};

        g.setTransform(1, 0, 0, 1, 0, 0);
        g.globalCompositeOperation = 'source-over';
        g.globalAlpha = 1;
        // a shaken backdrop uncovers a strip at the edge: fill it instead of keeping the last frame
        g.fillStyle = this.fill;
        g.fillRect(0, 0, this.canvas.width, this.canvas.height);
        if (this.bg !== null) {
            g.drawImage(this.bg, shake.x * v.dpr, shake.y * v.dpr);
        }
        if (this.marker) {
            const o = this.system.origin;

            g.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
            g.save();
            g.translate(v.ox + o.x * v.k + shake.x, v.oy + o.z * v.squash * v.k + shake.y);
            g.scale(1, v.squash);
            g.strokeStyle = 'rgba(180,170,255,0.25)';
            g.lineWidth = 1.5;
            g.beginPath();
            g.arc(0, 0, 18 * v.k, 0, Math.PI * 2);
            g.stroke();
            g.restore();
        }
        this.renderer.render(g, this.system, v, shake);
    }

}
