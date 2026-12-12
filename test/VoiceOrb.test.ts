// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { OrbMath } from '../src/chart/OrbMath';
import { VoiceOrb } from '../src/chart/VoiceOrb';
import { FakeCanvas } from './support/FakeCanvas';

describe('OrbMath', () => {
    it('spreads points over the unit sphere and rotates them without changing length', () => {
        const pts = OrbMath.sphere(200);
        expect(pts).toHaveLength(200);
        for (const p of pts) {
            expect(Math.hypot(p.x, p.y, p.z)).toBeCloseTo(1, 9);
        }
        // even spread: centroid near the origin
        const c = pts.reduce((a, p) => ({x: a.x + p.x / 200, y: a.y + p.y / 200, z: a.z + p.z / 200}), {x: 0, y: 0, z: 0});
        expect(Math.hypot(c.x, c.y, c.z)).toBeLessThan(0.02);
        const r = OrbMath.rotate({x: 1, y: 0, z: 0}, Math.PI / 2, 0);
        expect(r.x).toBeCloseTo(0, 9);
        expect(r.z).toBeCloseTo(-1, 9);
        expect(Math.hypot(...Object.values(OrbMath.rotate({x: 0.3, y: 0.4, z: 0.5}, 1.2, -0.7)))).toBeCloseTo(Math.hypot(0.3, 0.4, 0.5), 9);
    });

    it('wobbles around 1 within the amount and makes up a speech level with pauses', () => {
        for (let a = 0; a < 6.3; a += 0.1) {
            const k = OrbMath.wobble(a, 3.3, 0.1, 2);
            expect(Math.abs(k - 1)).toBeLessThanOrEqual(0.1 * 1.4 + 1e-9);
        }
        expect(OrbMath.wobble(1, 1, 0)).toBe(1);
        const samples = Array.from({length: 2000}, (_, i) => OrbMath.speech(i * 0.01, 3));
        expect(Math.max(...samples)).toBeGreaterThan(0.5);
        expect(Math.min(...samples)).toBeGreaterThanOrEqual(0);
        expect(samples.some((v) => v === 0)).toBe(true);
        expect(OrbMath.speech(1.234, 3)).toBe(OrbMath.speech(1.234, 3));
        expect(OrbMath.speech(-1)).toBe(0);
    });

    it('groups analyser bytes into log bands, measures a level, eases and mixes', () => {
        const data = new Uint8Array(256).fill(255);
        expect(OrbMath.bands(data, 8)).toEqual(Array.from({length: 8}, () => 1));
        expect(OrbMath.bands(new Uint8Array(0), 3)).toEqual([0, 0, 0]);
        expect(OrbMath.level(new Uint8Array(64))).toBe(0);
        expect(OrbMath.level(data)).toBe(1);
        expect(OrbMath.ease(0, 1, 0, 5)).toBe(0);
        expect(OrbMath.ease(0, 1, 10, 5)).toBeCloseTo(1, 6);
        // frame-rate independent: two half steps = one full step
        expect(OrbMath.ease(OrbMath.ease(0, 1, 0.05, 4), 1, 0.05, 4)).toBeCloseTo(OrbMath.ease(0, 1, 0.1, 4), 12);
        expect(OrbMath.mix('#000000', '#ffffff', 0.5)).toBe('#808080');
        expect(OrbMath.rgb('#0af')).toEqual([0, 170, 255]);
        expect(OrbMath.rgb('nope')).toEqual([0, 0, 0]);
    });
});

describe('VoiceOrb', () => {
    beforeAll(() => FakeCanvas.install());
    const rect = HTMLElement.prototype.getBoundingClientRect;
    beforeAll(() => {
        HTMLElement.prototype.getBoundingClientRect = function (): DOMRect {
            return {x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 400, width: 400, height: 400, toJSON: () => ({})} as DOMRect;
        };
    });
    afterAll(() => {
        HTMLElement.prototype.getBoundingClientRect = rect;
    });
    const made: VoiceOrb[] = [];
    afterEach(() => made.splice(0).forEach((o) => o.destroy()));
    const create = (): VoiceOrb => {
        const el = document.body.appendChild(document.createElement('div'));
        const o = new VoiceOrb(el);
        made.push(o);
        return o;
    };
    const draw = (o: VoiceOrb, ms: number): boolean =>
        (o as unknown as {draw(c: CanvasRenderingContext2D, t: number): boolean}).draw(o.element.querySelector('canvas')!.getContext('2d')!, ms);

    it('changes state with an event, makes up a level while speaking, follows host and analyser levels', () => {
        const o = create();
        const changes: string[] = [];
        o.on('stateChange', (c) => changes.push(`${c.previous}>${c.state}`));
        o.setState('speaking').setState('speaking');
        expect(changes).toEqual(['idle>speaking']);
        o.advance(0);
        let peak = 0;
        for (let i = 0; i < 120; i++) {
            o.advance(1 / 60);
            peak = Math.max(peak, o.getLevel());
        }
        expect(peak).toBeGreaterThan(0.2);
        o.setLevel(0);
        o.advance(1);
        expect(o.getLevel()).toBeLessThan(0.01);
        o.setLevel(null).setState('idle');
        o.attachAnalyser({frequencyBinCount: 32, getByteFrequencyData: (a: Uint8Array) => a.fill(255)});
        o.advance(0.5);
        expect(o.getLevel()).toBeGreaterThan(0.95);
        expect(draw(o, 16)).toBe(true);
        o.setProgress(0.5).pulse().setRings(false);
        expect(draw(o, 32)).toBe(true);
        o.setPaused(true);
        expect(o.paused).toBe(true);
        expect(draw(o, 48)).toBe(false);
    });

    it('reports clicks and hover on the orb only', () => {
        const o = create();
        const clicks: string[] = [];
        const hovers: boolean[] = [];
        o.on('orbClick', (c) => clicks.push(c.state)).on('orbHover', (h) => hovers.push(h));
        const canvas = o.element.querySelector('canvas')!;
        canvas.dispatchEvent(new MouseEvent('click', {clientX: 200, clientY: 200}));
        canvas.dispatchEvent(new MouseEvent('click', {clientX: 5, clientY: 5}));
        expect(clicks).toEqual(['idle']);
        canvas.dispatchEvent(new PointerEvent('pointermove', {clientX: 210, clientY: 190}));
        canvas.dispatchEvent(new PointerEvent('pointerleave'));
        expect(hovers).toEqual([true, false]);
    });
});
