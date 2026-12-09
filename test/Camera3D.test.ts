// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { Camera3D } from '../src/view/Camera3D';
import { Camera3DControls } from '../src/view/Camera3DControls';
import { HoloGeometry } from '../src/chart/HoloGeometry';

const cam = (o = {}, opts = {}): Camera3D => {
    const c = new Camera3D({yaw: 30, pitch: 25, distance: 1000, tx: 40, ty: -20, tz: 0, ...o}, opts);
    c.setViewport(800, 600);
    return c;
};

describe('Camera3D', () => {
    it('projects like HoloGeometry for a z-up perspective pose', () => {
        const c = cam();
        const f = HoloGeometry.frame({yaw: 30, pitch: 25, distance: 1000, tx: 40, ty: -20}, 800, 600, 40);
        for (const p of [[0, 0, 0], [100, 50, 20], [-300, 200, 80]] as [number, number, number][]) {
            const a = c.project(...p), b = HoloGeometry.project(f, ...p);
            expect(a.x).toBeCloseTo(b.x, 6);
            expect(a.y).toBeCloseTo(b.y, 6);
            expect(a.depth).toBeCloseTo(b.depth, 6);
        }
    });

    it('puts the target at the viewport anchor and unprojects back onto its plane', () => {
        const c = cam({tz: 50});
        c.setViewport(800, 600, {cx: 300, cy: 200});
        const t = c.project(40, -20, 50);
        expect(t.x).toBeCloseTo(300);
        expect(t.y).toBeCloseTo(200);
        const p = c.project(120, 80, 50), back = c.unproject(p.x, p.y)!;
        expect(back[0]).toBeCloseTo(120);
        expect(back[1]).toBeCloseTo(80);
    });

    it('treats up "y" as a swapped axis and keeps orthographic scale constant', () => {
        const z = cam(), y = cam({}, {up: 'y'});
        y.setState({tx: 40, ty: 0, tz: -20});
        const a = z.project(10, 20, 30), b = y.project(10, 30, 20);
        expect(b.x).toBeCloseTo(a.x);
        expect(b.y).toBeCloseTo(a.y);
        const o = cam({}, {projection: 'orthographic'});
        expect(o.project(0, 0, 0).k).toBeCloseTo(o.project(500, 900, 0).k);
        const q = o.project(300, -100, 0), back = o.unproject(q.x, q.y, 0)!;
        expect(back[0]).toBeCloseTo(300);
        expect(back[1]).toBeCloseTo(-100);
    });

    it('builds a ground affine that matches projected points (exact for orthographic)', () => {
        const o = cam({}, {projection: 'orthographic'});
        const [a, b, c, d, e, f] = o.frame().groundAffine(0);
        const p = o.project(123, -45, 0);
        expect(a * 123 + c * -45 + e).toBeCloseTo(p.x);
        expect(b * 123 + d * -45 + f).toBeCloseTo(p.y);
    });

    it('keeps the ground point under the pointer while zooming', () => {
        const c = cam();
        const before = c.unproject(600, 450)!;
        c.zoomAt(600, 450, 0.5);
        const after = c.unproject(600, 450)!;
        expect(c.getState().distance).toBeCloseTo(500);
        expect(after[0]).toBeCloseTo(before[0], 3);
        expect(after[1]).toBeCloseTo(before[1], 3);
    });

    it('pans the grabbed ground point along with the pointer', () => {
        const c = cam();
        const g = c.unproject(500, 400)!;
        c.panBy(30, -20, 'ground', {x: 530, y: 380});
        const p = c.project(g[0], g[1], g[2]);
        expect(p.x).toBeCloseTo(530, 3);
        expect(p.y).toBeCloseTo(380, 3);
    });

    it('flies yaw the short way and distance in log space, then stops', () => {
        const c = cam({yaw: 170, distance: 100});
        c.flyTo({yaw: -170, distance: 10000}, 1000);
        expect(c.moving).toBe(true);
        c.step(0);
        c.step(500);
        expect(c.getState().yaw).toBeCloseTo(180);
        expect(c.getState().distance).toBeCloseTo(1000);
        expect(c.step(1000)).toBe(false);
        expect(c.getState().yaw).toBe(-170);
        expect(c.moving).toBe(false);
    });

    it('eases towards a goal and clamps, ignoring non-finite values', () => {
        const c = cam({}, {limits: {pitch: [5, 80], distance: [100, 5000]}});
        c.setGoal({pitch: 95, distance: 1e9, yaw: NaN});
        expect(c.getGoal()).toMatchObject({pitch: 80, distance: 5000, yaw: 30});
        let t = 0;
        c.step(t);
        while (c.step(t += 16) && t < 20000) { /* ease */ }
        expect(c.getState().pitch).toBe(80);
        expect(c.moving).toBe(false);
    });

    it('places the eye for fixed viewpoints', () => {
        for (const up of ['z', 'y'] as const) {
            const c = cam({}, {up});
            c.setEye([10, 20, 30], 40, -15, 500);
            const e = c.frame().eyeWorld;
            expect(e[0]).toBeCloseTo(10);
            expect(e[1]).toBeCloseTo(20);
            expect(e[2]).toBeCloseTo(30);
        }
    });

    it('fits a radius into the viewport', () => {
        const c = cam();
        const d = c.fitDistance(100, 1);
        c.setState({distance: d, tx: 0, ty: 0, tz: 0, pitch: 0, yaw: 0});
        expect(c.project(100, 0, 0).x - 400).toBeCloseTo(300, 0);
    });
});

describe('Camera3DControls', () => {
    const ev = (type: string, o: Record<string, unknown>): Event => Object.assign(new Event(type, {bubbles: true, cancelable: true}), o);

    it('orbits on drag past the threshold, reports release and chains on/off', () => {
        const el = document.createElement('div');
        el.setPointerCapture = vi.fn();
        el.hasPointerCapture = () => false;
        const c = cam(), ctl = new Camera3DControls(el, c);
        const change = vi.fn(), release = vi.fn();
        expect(ctl.on('change', change).on('release', release)).toBe(ctl);
        el.dispatchEvent(ev('pointerdown', {pointerId: 1, clientX: 100, clientY: 100, button: 0}));
        el.dispatchEvent(ev('pointermove', {pointerId: 1, clientX: 101, clientY: 100}));
        expect(change).not.toHaveBeenCalled();
        el.dispatchEvent(ev('pointermove', {pointerId: 1, clientX: 120, clientY: 110}));
        expect(change).toHaveBeenCalledTimes(1);
        expect(c.getState().yaw).toBeCloseTo(30 - 20 * 0.35);
        expect(c.getState().pitch).toBeCloseTo(25 + 10 * 0.25);
        el.dispatchEvent(ev('pointerup', {pointerId: 1, clientX: 120, clientY: 110}));
        expect(release).toHaveBeenCalledWith(expect.objectContaining({moved: true}));
        el.dispatchEvent(ev('pointerdown', {pointerId: 2, clientX: 5, clientY: 5, button: 0}));
        el.dispatchEvent(ev('pointerup', {pointerId: 2, clientX: 5, clientY: 5}));
        expect(release).toHaveBeenLastCalledWith(expect.objectContaining({moved: false}));
        ctl.destroy();
    });

    it('zooms on wheel and flies home on double-click', () => {
        const el = document.createElement('div');
        const c = cam(), ctl = new Camera3DControls(el, c);
        el.dispatchEvent(ev('wheel', {deltaY: -500, clientX: 400, clientY: 300}));
        expect(c.getState().distance).toBeLessThan(1000);
        el.dispatchEvent(new Event('dblclick'));
        expect(c.getGoal().distance).toBeCloseTo(1000);
        ctl.setEnabled(false);
        el.dispatchEvent(ev('wheel', {deltaY: -500, clientX: 400, clientY: 300}));
        expect(ctl.enabled).toBe(false);
        ctl.destroy();
    });
});
