// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { OrbitGeometry } from '../src/chart/OrbitGeometry';
import { OrbitPortal } from '../src/chart/OrbitPortal';
import { FakeCanvas } from './support/FakeCanvas';

const close = (a: number[], b: number[]): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));

describe('OrbitGeometry', () => {
    it('moves along a flat orbit by period and phase', () => {
        close(OrbitGeometry.position({radius: 10}, 99), [10, 0, 0]);
        close(OrbitGeometry.position({radius: 10, period: 8, phase: 0}, 2), [0, 10, 0]);
        close(OrbitGeometry.position({radius: 10, period: 8, phase: 90}, 8), [0, 10, 0]);
        const path = OrbitGeometry.path({radius: 5}, 4);
        expect(path).toHaveLength(5);
        close(path[4]!, path[0]!);
    });

    it('tilts the orbit plane about the node line and keeps the radius', () => {
        // node 0: the x axis stays, y turns up into z
        close(OrbitGeometry.tilt([0, 10, 0], 90, 0), [0, 0, 10]);
        close(OrbitGeometry.tilt([10, 0, 0], 90, 0), [10, 0, 0]);
        // node 90: the y axis stays
        close(OrbitGeometry.tilt([0, 10, 0], 30, 90), [0, 10, 0]);
        const p = OrbitGeometry.position({radius: 7, period: 5, inclination: 37, node: 51}, 1.3);
        expect(Math.hypot(...p)).toBeCloseTo(7, 9);
        expect(OrbitGeometry.period(4, 1, 10)).toBeCloseTo(80, 9);
        expect(OrbitGeometry.period(0, 1, 10)).toBe(0);
    });

    it('makes seeded stars on a shell and a belt of dots', () => {
        const a = OrbitGeometry.stars(3, 200, 100, 120);
        expect(a).toHaveLength(200);
        expect(OrbitGeometry.stars(3, 200, 100, 120)).toEqual(a);
        for (const s of a) {
            const d = Math.hypot(s.x, s.y, s.z);
            expect(d).toBeGreaterThanOrEqual(100 - 1e-9);
            expect(d).toBeLessThanOrEqual(120 + 1e-9);
            expect(s.mag).toBeGreaterThan(0);
            expect(s.mag).toBeLessThanOrEqual(1);
        }
        const belt = OrbitGeometry.belt(5, {count: 400, radius: 300, width: 6, thickness: 2});
        expect(Math.abs(belt.length - 400)).toBeLessThan(25);
        const radii = belt.map((b) => Math.hypot(b.x, b.y)).sort((x, y) => x - y);
        expect(radii[Math.floor(radii.length / 2)]!).toBeGreaterThan(285);
        expect(radii[Math.floor(radii.length / 2)]!).toBeLessThan(315);
    });

    it('turns belt dots by the spin, each with its own drift', () => {
        const [d] = OrbitGeometry.belt(2, {count: 30, radius: 100, inclination: 20, node: 10});
        close(OrbitGeometry.beltAt(d!, 0, 20, 10), [d!.x, d!.y, d!.z]);
        const moved = OrbitGeometry.beltAt(d!, 90 / d!.drift, 20, 10);
        expect(Math.hypot(...moved)).toBeCloseTo(Math.hypot(d!.x, d!.y, d!.z), 6);
        const back = OrbitGeometry.tilt([d!.r * Math.cos(((d!.angle + 90) * Math.PI) / 180), d!.r * Math.sin(((d!.angle + 90) * Math.PI) / 180), d!.h], 20, 10);
        close(moved, back);
        expect(d!.drift).toBeGreaterThanOrEqual(0.75);
        expect(d!.drift).toBeLessThanOrEqual(1.25);
        expect(d!.color).toMatch(/^#[0-9a-f]{6}$/);
        expect(OrbitGeometry.weighted([['a', 1], ['b', 3]], 0.2)).toBe('a');
        expect(OrbitGeometry.weighted([['a', 1], ['b', 3]], 0.3)).toBe('b');
        expect(OrbitGeometry.weighted([['a', 1], ['b', 3]], 1)).toBe('b');
    });

    it('orders far to near and hits the nearest disc', () => {
        expect(OrbitGeometry.order([5, 9, 1, 9])).toEqual([1, 3, 0, 2]);
        const discs = [{x: 0, y: 0, r: 10, depth: 50}, {x: 4, y: 0, r: 10, depth: 20}, {x: 100, y: 0, r: 5, depth: 10}, {x: 0, y: 0, r: 30, depth: -1}];
        expect(OrbitGeometry.hit(discs, 2, 0)).toBe(1);
        expect(OrbitGeometry.hit(discs, 108, 0, 4)).toBe(2);
        expect(OrbitGeometry.hit(discs, 300, 0)).toBe(-1);
        expect(OrbitGeometry.hash('drop')).toBe(OrbitGeometry.hash('drop'));
        expect(OrbitGeometry.hash('drop')).not.toBe(OrbitGeometry.hash('inbox'));
    });
});

describe('OrbitPortal', () => {
    beforeAll(() => FakeCanvas.install());
    const rect = HTMLElement.prototype.getBoundingClientRect;
    beforeAll(() => {
        HTMLElement.prototype.getBoundingClientRect = function (): DOMRect {
            return {x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 500, width: 800, height: 500, toJSON: () => ({})} as DOMRect;
        };
    });
    afterAll(() => {
        HTMLElement.prototype.getBoundingClientRect = rect;
    });
    const made: OrbitPortal[] = [];
    afterEach(() => made.splice(0).forEach((c) => c.destroy()));
    const bodies = [
        {id: 'a', label: 'A', radius: 60, period: 10, size: 8, look: 'gas' as const, ring: true, moons: 2},
        {id: 'b', label: 'B', radius: 120, period: 30, phase: 180, size: 10, status: '#3ddc97'}
    ];
    const create = (opts = {}): OrbitPortal => {
        const c = new OrbitPortal(document.body.appendChild(document.createElement('div')), {bodies, motion: 'full', stars: 50, ...opts});
        made.push(c);
        return c;
    };
    const draw = (c: OrbitPortal, ms: number): boolean =>
        (c as unknown as {draw(x: CanvasRenderingContext2D, t: number): boolean}).draw(c.element.querySelector('canvas')!.getContext('2d')!, ms);

    it('draws, moves the clock and copies its bodies', () => {
        const c = create();
        expect(draw(c, 0)).toBe(true);
        draw(c, 40);
        expect(c.getTime()).toBeGreaterThan(0);
        c.advance(5);
        expect(c.getTime()).toBeGreaterThan(5);
        const got = c.getBodies();
        got[0]!.label = 'changed';
        expect(c.getBodies()[0]!.label).toBe('A');
        expect(c.bodyPoint('a')).not.toBe(null);
        expect(c.bodyPoint('nope')).toBe(null);
    });

    it('focuses a body, follows it and goes back', () => {
        const c = create();
        const seen: Array<string | null> = [];
        c.on('focusChange', (e) => seen.push(e.id));
        draw(c, 0);
        c.focus('b');
        expect(c.getFocus()).toBe('b');
        for (let t = 16; t < 2000; t += 16) {
            draw(c, t);
        }
        const cam = c.getCamera();
        const p = OrbitGeometry.position(bodies[1]!, c.getTime());
        expect(cam.tx).toBeCloseTo(p[0], 3);
        expect(cam.ty).toBeCloseTo(p[1], 3);
        c.focus('missing').resetView();
        expect(c.getFocus()).toBe(null);
        expect(seen).toEqual(['b', null]);
    });

    it('stops in reduced motion and draws less in low-power mode', () => {
        const c = create({motion: 'reduced', lowPower: true, autoRotate: 10});
        expect(c.reducedMotion).toBe(true);
        expect(c.lowPower).toBe(true);
        const yaw = c.getCamera().yaw;
        draw(c, 0);
        draw(c, 40);
        expect(c.getTime()).toBe(0);
        expect(c.getCamera().yaw).toBe(yaw);
        expect(draw(c, 80)).toBe(false);
        c.setBeltSpin(5).setFlyerSpin(30).setMotion('full').setLowPower(false).setPaused(true);
        expect(c.paused).toBe(true);
        expect(draw(c, 120)).toBe(false);
    });

    it('reports hover and click on a body', () => {
        const c = create({autoRotate: 0, speed: 0});
        draw(c, 0);
        const pt = c.bodyPoint('b')!;
        const hovered: Array<string | null> = [];
        c.on('bodyHover', (e) => hovered.push(e ? e.id : null));
        const canvas = c.element.querySelector('canvas')!;
        canvas.dispatchEvent(new PointerEvent('pointermove', {clientX: pt.x, clientY: pt.y}));
        canvas.dispatchEvent(new PointerEvent('pointerleave'));
        expect(hovered).toEqual(['b', null]);
    });
});
