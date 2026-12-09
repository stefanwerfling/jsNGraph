// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { VfxGraph } from '../src/vfx/VfxGraph';
import { VfxNoise } from '../src/vfx/VfxNoise';
import { VfxPalette } from '../src/vfx/VfxPalette';
import { VfxRenderer } from '../src/vfx/VfxRenderer';
import { VfxSprites } from '../src/vfx/VfxSprites';
import { VfxStage } from '../src/vfx/VfxStage';
import { VfxSystem } from '../src/vfx/VfxSystem';
import { VfxEffect, VfxParticleLayer } from '../src/vfx/VfxTypes';
import type { WorkflowDocument } from '../src/workflow/WorkflowTypes';
import { FakeCanvas } from './support/FakeCanvas';

/** Small LCG so runs repeat. */
const seeded = (s = 1): (() => number) => () => (s = (s * 16807) % 2147483647) / 2147483647;

const look = {sprite: 'glow', grad: 'fire', blend: 'add' as const, size: 30, end: 10, opacity: 90, stretch: 0};
const burst = (count: number, extra: Partial<VfxParticleLayer> = {}): VfxParticleLayer => ({
    key: 'b', kind: 'particles', delay: 0, look, mods: {},
    emit: {type: 'burst', count, life: 1, shape: 'sphere', radius: 10, height: 40}, ...extra
});

describe('VfxNoise / VfxPalette', () => {
    it('noise is deterministic and in 0…1', () => {
        for (let i = 0; i < 50; i++) {
            const v = VfxNoise.fbm(i * 0.37, i * 0.11);
            expect(v).toBeGreaterThanOrEqual(0);
            expect(v).toBeLessThanOrEqual(1);
            expect(VfxNoise.value(i * 0.37, 2)).toBe(VfxNoise.value(i * 0.37, 2));
        }
        expect(VfxNoise.value(3, 4)).toBeCloseTo(VfxNoise.hash2(3, 4));
    });

    it('samples gradients in 16 steps and resolves lights', () => {
        const p = new VfxPalette({gradients: {mono: ['#000000', '#ffffff']}, lights: {gold: '#ffcc00'}});
        expect(p.step('mono', 0)).toBe('rgb(0,0,0)');
        expect(p.step('mono', 1)).toBe('rgb(255,255,255)');
        expect(p.step('mono', 0.5)).toBe(p.step('mono', 0.53));
        expect(p.step('nope', 0.3)).toBe('rgb(255,255,255)');
        expect(p.light('gold')).toBe('#ffcc00');
        expect(p.light('cold')).toBe(VfxPalette.LIGHTS['cold']);
        expect(p.light('rebeccapurple')).toBe('rebeccapurple');
        expect(p.gradientNames()).toContain('mono');
    });
});

describe('VfxSystem', () => {
    const sys = (o = {}): VfxSystem => new VfxSystem({random: seeded(7), ...o});

    it('bursts once, ages particles out and drops the finished cast', () => {
        const s = sys();
        s.setEffects([{id: 'e', repeat: 3, layers: [burst(40)]}]);
        expect(s.cast('e', {x: 5, z: 0})).toBe(true);
        expect(s.cast('missing')).toBe(false);
        s.step(0.01);
        expect(s.particleCount).toBe(40);
        expect(s.activity()[0]).toMatchObject({effect: 'e', key: 'b', particles: 40});
        for (let i = 0; i < 200; i++) s.step(0.01);
        expect(s.particleCount).toBe(0);
        expect(s.instances()).toHaveLength(0);
    });

    it('caps particles and streams at its rate', () => {
        const s = sys({maxParticles: 25});
        s.setEffects([{id: 'e', repeat: 3, layers: [burst(100)]}]);
        s.castAll();
        s.step(0.01);
        expect(s.particleCount).toBe(25);
        const t = sys();
        t.setEffects([{id: 's', repeat: 3, layers: [burst(0, {emit: {type: 'stream', rate: 100, life: 5, duration: 1, shape: 'disc', radius: 5, height: 0}})]}]);
        t.castAll();
        for (let i = 0; i < 50; i++) t.step(0.01);
        expect(t.particleCount).toBeGreaterThanOrEqual(49);
        expect(t.particleCount).toBeLessThanOrEqual(50);
    });

    it('lands falling particles on the floor and leaves splats', () => {
        const s = sys();
        s.setEffects([{id: 'e', repeat: 3, layers: [burst(30, {
            emit: {type: 'burst', count: 30, life: 3, shape: 'sphere', radius: 0, height: 60},
            mods: {motion: {dir: 'up', speed: 0, spread: 0, gravity: 1500, drag: 0}, collide: {bounce: 0, splat: 'on', splatSize: 10}}
        })]}]);
        s.castAll({x: 100, z: 20});
        for (let i = 0; i < 60; i++) s.step(1 / 60);
        expect(s.decals().length).toBeGreaterThan(0);
        expect(s.decals()[0]!.mask).toBe('splat');
        expect(Math.abs(s.decals()[0]!.x - 100)).toBeLessThan(5);
        expect(s.particleCount).toBe(0);   // bounce < 5 % → splatted drops vanish
    });

    it('waits for delays, times layers, refreshes a repeated mark and sums shake', () => {
        const s = sys();
        s.setEffects([{id: 'e', repeat: 3, layers: [
            {key: 'm', kind: 'mark', delay: 0.1, p: {kind: 'rune', size: 50, fade: 2}},
            {key: 'sh', kind: 'shake', delay: 0, p: {amount: 10, duration: 400}}
        ]}]);
        s.castAll();
        expect(s.shakeAmount()).toBeCloseTo(10);
        s.step(0.05);
        expect(s.decals()).toHaveLength(0);
        s.step(0.1);
        expect(s.decals()).toHaveLength(1);
        s.castAll();
        s.step(0.2);
        expect(s.decals()).toHaveLength(1);   // same spot, same mark: refreshed, not doubled
        s.step(0.5);
        expect(s.shakeAmount()).toBe(0);
        expect(VfxSystem.span({key: 'x', kind: 'bolt', delay: 0, p: {strikes: 2, branches: 0, jitter: 0, height: 100, color: 'cold'}})).toBeCloseTo(0.5);
        expect(VfxSystem.span({key: 'x', kind: 'glitter', delay: 0, p: {duration: 250}})).toBeCloseTo(0.25);
    });

    it('lets running casts follow edited layers by key', () => {
        const s = sys();
        const fx = (gravity: number): VfxEffect[] => [{id: 'e', repeat: 3, layers: [burst(5, {
            emit: {type: 'burst', count: 5, life: 5, shape: 'sphere', radius: 0, height: 100},
            mods: {motion: {dir: 'up', speed: 0, spread: 0, gravity, drag: 0}}
        })]}];
        s.setEffects(fx(0));
        s.castAll();
        s.step(0.1);
        const y0 = s.instances()[0]!.layers[0]!.ps[0]!.y;
        s.setEffects(fx(1000));
        s.step(0.1);
        expect(s.instances()[0]!.layers[0]!.ps[0]!.y).toBeLessThan(y0);
    });

    it('repeats automatically at the origin', () => {
        const s = sys({auto: true});
        s.setEffects([{id: 'e', repeat: 0.5, layers: [{key: 'f', kind: 'flash', delay: 0, p: {color: 'warm', radius: 100, intensity: 80, duration: 100, hold: 0, flicker: 0}}]}]);
        s.setOrigin({x: 30, z: -10});
        for (let i = 0; i < 15; i++) s.step(1 / 60);       // first cast at once, over after 0.1 s
        expect(s.instances()).toHaveLength(0);
        for (let i = 0; i < 20; i++) s.step(1 / 60);       // the repeat after 0.5 s
        expect(s.instances()).toHaveLength(1);
        expect(s.instances()[0]).toMatchObject({ox: 30, oz: -10});
    });

    it('copies effects in and out', () => {
        const s = sys(), fx: VfxEffect[] = [{id: 'e', repeat: 3, layers: [burst(5)]}];
        s.setEffects(fx);
        (fx[0]!.layers[0] as VfxParticleLayer).emit.life = 99;
        expect((s.getEffects()[0]!.layers[0] as VfxParticleLayer).emit.life).toBe(1);
    });
});

describe('VfxRenderer', () => {
    it('flash envelope: one-shot decays, held stays full in the middle', () => {
        const p = {color: 'warm', radius: 100, intensity: 100, duration: 1000, hold: 0, flicker: 0};
        expect(VfxRenderer.flashEnvelope(p, 0.05, 0, 0)).toBeGreaterThan(0.8);
        expect(VfxRenderer.flashEnvelope(p, 1, 0, 0)).toBe(0);
        expect(VfxRenderer.flashEnvelope({...p, hold: 60}, 0.5, 0, 0)).toBeCloseTo(1);
        expect(VfxRenderer.flashEnvelope({...p, hold: 60}, 0, 0, 0)).toBe(0);
    });
});

describe('VfxGraph', () => {
    const doc: WorkflowDocument = {
        nodes: [
            {id: 'b', type: 'burst', x: 0, y: 0, meta: {count: 12}},
            {id: 'm', type: 'motion', x: 0, y: 0, meta: {speed: 300}},
            {id: 'n', type: 'noise', x: 0, y: 0, disabled: true},
            {id: 'r', type: 'sprite', x: 0, y: 0, meta: {sprite: 'spark'}},
            {id: 'f', type: 'flash', x: 0, y: 0},
            {id: 'd', type: 'delay', x: 0, y: 0, meta: {delay: 250}},
            {id: 'x', type: 'bolt', x: 0, y: 0, disabled: true},
            {id: 'o', type: 'effect', x: 0, y: 0, meta: {repeat: 2}}
        ],
        connections: [
            {id: 'c1', from: {node: 'b', port: 'out'}, to: {node: 'm', port: 'in'}},
            {id: 'c2', from: {node: 'm', port: 'out'}, to: {node: 'n', port: 'in'}},
            {id: 'c3', from: {node: 'n', port: 'out'}, to: {node: 'r', port: 'in'}},
            {id: 'c4', from: {node: 'r', port: 'out'}, to: {node: 'o', port: 'in'}},
            {id: 'c5', from: {node: 'f', port: 'out'}, to: {node: 'd', port: 'in'}},
            {id: 'c6', from: {node: 'd', port: 'out'}, to: {node: 'o', port: 'in'}},
            {id: 'c7', from: {node: 'x', port: 'out'}, to: {node: 'o', port: 'in'}}
        ]
    };

    it('compiles chains, bypasses disabled modules, adds delays and drops disabled sources', () => {
        const [e] = VfxGraph.compile(doc);
        expect(e!.id).toBe('o');
        expect(e!.repeat).toBe(2);
        expect(e!.layers).toHaveLength(2);
        const p = e!.layers[0] as VfxParticleLayer;
        expect(p.kind).toBe('particles');
        expect(p.emit).toMatchObject({type: 'burst', count: 12, life: 1});
        expect(p.mods.motion?.speed).toBe(300);
        expect(p.mods.noise).toBeUndefined();
        expect(p.look.sprite).toBe('spark');
        expect(p.key).toBe('b>m>n>r>o');
        expect(p.conns).toEqual(['c1', 'c2', 'c3', 'c4']);
        const f = e!.layers[1]!;
        expect(f).toMatchObject({kind: 'flash', delay: 0.25, key: 'f>d>o', conns: ['c5', 'c6']});
    });

    it('takes extra source types and a params function', () => {
        const d: WorkflowDocument = {
            nodes: [{id: 'g', type: 'glitter', x: 0, y: 0, meta: {duration: 300}}, {id: 'o', type: 'effect', x: 0, y: 0}],
            connections: [{id: 'c', from: {node: 'g', port: 'out'}, to: {node: 'o', port: 'in'}}]
        };
        expect(VfxGraph.compile(d)[0]!.layers).toHaveLength(0);
        const [e] = VfxGraph.compile(d, {sources: ['glitter'], params: (n) => ({...VfxGraph.params(n), extra: 1})});
        expect(e!.layers[0]).toMatchObject({kind: 'glitter', p: {duration: 300, extra: 1}});
        expect(e!.repeat).toBe(3);
    });
});

describe('VfxStage', () => {
    beforeAll(() => FakeCanvas.install());
    const stages: VfxStage[] = [];
    afterEach(() => stages.splice(0).forEach((s) => s.destroy()));

    it('builds, casts, chains on/off and renders with custom drawers and sprites', () => {
        const el = document.createElement('div');
        document.body.appendChild(el);
        const drawn = vi.fn();
        const sprites = new VfxSprites(32);
        sprites.register('star', (g, S) => g.fillRect(0, 0, S, S));
        expect(sprites.particles()).toContain('star');
        expect(sprites.decals()).toEqual(['splat', 'scorch', 'frost', 'rune']);
        const stage = new VfxStage(el, {sprites, drawers: {glitter: drawn}, system: {random: seeded(3)}, background: null});
        stages.push(stage);
        const fn = vi.fn();
        expect(stage.on('floorClick', fn)).toBe(stage);
        expect(stage.off('floorClick', fn)).toBe(stage);
        stage.setEffects([{id: 'e', repeat: 3, layers: [
            burst(10, {look: {...look, sprite: 'star', blend: 'alpha', stretch: 10}}),
            {key: 'g', kind: 'glitter', delay: 0, p: {duration: 500}},
            {key: 'bo', kind: 'bolt', delay: 0, p: {strikes: 2, branches: 2, jitter: 50, height: 200, color: 'cold'}},
            {key: 'w', kind: 'wave', delay: 0, p: {color: '#ff0000', radius: 100, duration: 300, thickness: 4}},
            {key: 'm', kind: 'mark', delay: 0, p: {kind: 'frost', size: 40, fade: 3}}
        ]}]);
        stage.castAll({x: 10, z: 5});
        stage.advance(0.1);
        expect(stage.getStats().particles).toBe(10);
        expect(stage.getOrigin()).toEqual({x: 10, z: 5});
        const ctx = document.createElement('canvas').getContext('2d')!;
        stage.renderer.render(ctx, stage.system, {width: 800, height: 600, dpr: 1, k: 1, ox: 400, oy: 450, squash: 0.45});
        expect(drawn).toHaveBeenCalledTimes(1);
        expect(drawn.mock.calls[0]![0]).toMatchObject({t: expect.any(Number)});
        stage.setPaused(true);
        expect(stage.paused).toBe(true);
        stage.castAll();
        expect(stage.paused).toBe(false);
        stage.clear();
        expect(stage.getStats()).toMatchObject({particles: 0, decals: 0, casts: 0});
    });
});
