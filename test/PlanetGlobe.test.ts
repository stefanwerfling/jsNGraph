// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PlanetGlobe, PlanetGlobeHit } from '../src/atlas/PlanetGlobe';
import { PlanetSurface } from '../src/atlas/PlanetSurface';
import { FakeCanvas } from './support/FakeCanvas';

const rect = HTMLElement.prototype.getBoundingClientRect;
beforeAll(() => {
    FakeCanvas.install();
    HTMLElement.prototype.getBoundingClientRect = function (): DOMRect {
        return {x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 400, width: 400, height: 400, toJSON: () => ({})} as DOMRect;
    };
});
afterAll(() => {
    HTMLElement.prototype.getBoundingClientRect = rect;
});

const globes: PlanetGlobe[] = [];
afterEach(() => globes.splice(0).forEach((g) => g.destroy()));
const bake = PlanetSurface.bake({seed: 7, sea: 0.5, cities: 12}, 96);

describe('PlanetGlobe', () => {
    it('maps the centre of the disc to the view latitude/longitude and back', () => {
        const g = new PlanetGlobe(document.body.appendChild(document.createElement('div')), {bake, tilt: 20, spin: 0});
        globes.push(g);
        g.setView(35);
        const hit = g.hitAt(200, 200)!;
        expect(hit.lat).toBeCloseTo(20, 0);
        expect(hit.lon).toBeCloseTo(35, 0);
        expect(g.hitAt(2, 2)).toBeNull();
        const p = g.project(hit.lat * Math.PI / 180, hit.lon * Math.PI / 180);
        expect(p.x).toBeCloseTo(200, 0);
        expect(p.y).toBeCloseTo(200, 0);
        expect(p.z).toBeGreaterThan(0.99);
        // the far side is behind
        expect(g.project(-hit.lat * Math.PI / 180, (hit.lon + 180) * Math.PI / 180).z).toBeLessThan(-0.99);
        // a frame draws without throwing
        (g as unknown as {frame(t: number): boolean}).frame(16);
    });

    it('turns, focuses, follows life levels and reports hover/click', () => {
        const el = document.body.appendChild(document.createElement('div'));
        const g = new PlanetGlobe(el, {bake, spin: 10, civilization: 0, network: {color: '#8ff'}, rings: {inner: 1.3, outer: 2, color: '#ccb'},
            moons: [{size: 0.1, distance: 2.4, period: 10}], aurora: {color: '#6f9'}});
        globes.push(g);
        const frame = (t: number): boolean => (g as unknown as {frame(t: number): boolean}).frame(t);
        expect(frame(0)).toBe(true);
        frame(100);
        expect(g.getView().rotation).toBeCloseTo(1, 5);
        expect(g.getCities()).toHaveLength(0);
        g.setLife(1, 1);
        expect(g.getCities().length).toBe(bake.cities.length);
        g.getCities()[0]!.lat = 99;
        expect(g.getCities()[0]!.lat).not.toBe(99);

        g.focus(30, -120, 100);
        frame(200);
        frame(400);
        expect(g.getView().rotation).toBeCloseTo(-120, 5);
        expect(g.getView().tilt).toBeCloseTo(30, 5);

        const hovers: Array<PlanetGlobeHit | null> = [];
        const clicks: PlanetGlobeHit[] = [];
        g.on('hover', (h) => hovers.push(h)).on('click', (h) => clicks.push(h));
        const canvas = el.querySelector('canvas')!;
        canvas.dispatchEvent(new PointerEvent('pointermove', {clientX: 200, clientY: 200}));
        expect(hovers[0]?.lat).toBeCloseTo(30, 0);
        canvas.dispatchEvent(new PointerEvent('pointerdown', {clientX: 200, clientY: 200}));
        canvas.dispatchEvent(new PointerEvent('pointerup', {clientX: 200, clientY: 200}));
        expect(clicks).toHaveLength(1);
        // a drag turns instead of clicking
        canvas.dispatchEvent(new PointerEvent('pointerdown', {clientX: 200, clientY: 200}));
        canvas.dispatchEvent(new PointerEvent('pointermove', {clientX: 260, clientY: 200}));
        canvas.dispatchEvent(new PointerEvent('pointerup', {clientX: 260, clientY: 200}));
        expect(clicks).toHaveLength(1);
        expect(g.getView().rotation).toBeLessThan(-121);
        canvas.dispatchEvent(new PointerEvent('pointerleave'));
        expect(hovers[hovers.length - 1]).toBeNull();

        g.setPaused(true);
        expect(g.paused).toBe(true);
        g.setOptions({spin: 0, aurora: false, moons: []});
        expect(frame(500)).toBe(false);
        g.setSpec({seed: 2, kind: 'gas'}, 32);
        expect(g.getBake().spec.kind).toBe('gas');
        frame(600);
    });
});
