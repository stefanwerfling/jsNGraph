// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { Camera3D, Graph3D } from '../src/graph';

const host = (w = 800, h = 600): HTMLElement => {
    const el = document.createElement('div');

    Object.defineProperty(el, 'clientWidth', {value: w});
    Object.defineProperty(el, 'clientHeight', {value: h});
    document.body.append(el);

    return el;
};
const sink = (): {last: Record<string, {x: number; y: number}>; setPositions: (p: Record<string, {x: number; y: number}>) => void} => {
    const s = {last: {} as Record<string, {x: number; y: number}>, setPositions: (p: Record<string, {x: number; y: number}>) => { s.last = p; }};

    return s;
};

describe('Graph3D', () => {
    it('projects points like its camera and hands them to the graph', () => {
        const graph = sink(), el = host();
        const g = new Graph3D(graph, el, {camera: {yaw: 20, pitch: 15, distance: 5}, controls: false, autoStart: false});

        g.setPoints({a: [0, 0, 0], b: [1, 0.5, -0.3]}).project();

        const cam = new Camera3D({yaw: 20, pitch: 15, distance: 5}, {up: 'y'});

        cam.setViewport(800, 600, {focal: Math.min(800 * 0.3, 600 * 0.4) * 5});
        const want = cam.frame().project(1, 0.5, -0.3);

        expect(graph.last['b']!.x).toBeCloseTo(want.x, 9);
        expect(graph.last['b']!.y).toBeCloseTo(want.y, 9);
        expect(graph.last['a']!.x).toBeCloseTo(400, 9);
        expect(graph.last['a']!.y).toBeCloseTo(300, 9);
        expect(g.view('a')!.near).toBeCloseTo(0, 9);
        expect(g.view('a')!.k).toBeCloseTo(1, 9);
        g.destroy();
    });

    it('reports depth: nearer points are larger and fade in', () => {
        const graph = sink();
        const g = new Graph3D(graph, host(), {camera: {yaw: 0, pitch: 0, distance: 4}, controls: false, autoStart: false});

        // with y up the camera sits on −z of the target looking along +z
        g.setPoints(new Map([['near', [0, 0, -1] as const], ['far', [0, 0, 1] as const]])).project();
        const n = g.view('near')!, f = g.view('far')!;

        expect(n.near).toBeCloseTo(1, 9);
        expect(f.near).toBeCloseTo(-1, 9);
        expect(n.k).toBeGreaterThan(1);
        expect(f.k).toBeLessThan(1);
        expect(g.depthFade('near')).toBe(1);
        expect(g.depthFade('far')).toBeCloseTo(0.22, 9);
        expect(g.depthFade('unknown')).toBe(1);
    });

    it('deforms before projecting and copies points', () => {
        const graph = sink();
        const g = new Graph3D(graph, host(), {camera: {distance: 4}, controls: false, autoStart: false});
        const p: [number, number, number] = [0, 0, 0];

        g.setPoints({a: p});
        p[0] = 5;
        expect(g.getPoint('a')).toEqual([0, 0, 0]);
        g.setDeform((id, q) => [q[0] + 1, q[1], q[2]]).project();
        expect(graph.last['a']!.x).toBeGreaterThan(400);
        g.removePoint('a').project();
        expect(graph.last['a']).toBeUndefined();
    });

    it('ticks: frame event first, then the sway moves the goal; dragging release re-centres', () => {
        const graph = sink(), el = host();
        const g = new Graph3D(graph, el, {camera: {yaw: 10, pitch: 20, distance: 4}, sway: {amplitude: [30, 0], speed: [1, 1]}, autoStart: false});
        const seen: number[] = [];

        g.on('frame', ({dt}) => seen.push(dt));
        g.setPoints({a: [0, 0, 0]});
        g.tick(1000);
        g.tick(1080);
        g.tick(5000);   // a long gap counts as 0.1 s
        expect(seen[0]).toBe(0);
        expect(seen[1]).toBeCloseTo(0.08, 9);
        expect(seen[2]).toBeCloseTo(0.1, 9);
        expect(g.swaying).toBe(true);
        expect(g.camera.getGoal().yaw).toBeCloseTo(10 + Math.sin(0.18) * 30, 6);
        g.setSway(false);
        g.tick(5050);
        expect(g.camera.getGoal().yaw).toBeCloseTo(10 + Math.sin(0.18) * 30, 6);
        g.camera.setGoal({yaw: 50});
        g.recentreSway().setSway(true);
        g.tick(5100);
        expect(g.camera.getGoal().yaw).toBeCloseTo(50 + Math.sin(0.05) * 30, 6);
        expect(g.recentlyDragged()).toBe(false);
        g.destroy();
    });

    it('starts and stops its own loop', () => {
        const g = new Graph3D(sink(), host(), {controls: false, autoStart: false});

        expect(g.running).toBe(false);
        g.start();
        expect(g.running).toBe(true);
        g.stop();
        expect(g.running).toBe(false);
    });
});
