// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { GalaxyScene } from '../src/atlas/GalaxyScene';
import { GalaxySceneGeometry as G, SceneVec3 } from '../src/atlas/GalaxySceneGeometry';
import { FakeCanvas } from './support/FakeCanvas';

const close = (a: readonly number[], b: readonly number[], eps = 1e-6): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, -Math.log10(eps)));

describe('GalaxySceneGeometry', () => {
    it('builds orthonormal disc frames', () => {
        const flat = G.discBasis();
        close(flat.u, [1, 0, 0]);
        close(flat.v, [0, 1, 0]);
        close(flat.n, [0, 0, 1]);
        const b = G.discBasis(60, 30, 45);
        expect(G.dot(b.u, b.v)).toBeCloseTo(0, 9);
        expect(Math.hypot(...b.u)).toBeCloseTo(1, 9);
        expect(Math.hypot(...b.n)).toBeCloseTo(1, 9);
        expect(Math.abs(b.n[2])).toBeCloseTo(Math.cos((60 * Math.PI) / 180), 9);
        close(G.onDisc([1, 2, 3], flat, 2, -1), [3, 1, 3]);
    });

    it('converts equatorial to galactic coordinates and places objects around the Sun', () => {
        const sgr = G.equatorialToGalactic(266.41683, -29.00781);
        expect(Math.abs(((sgr.l + 180) % 360) - 180)).toBeLessThan(0.1);
        expect(Math.abs(sgr.b)).toBeLessThan(0.1);
        expect(G.equatorialToGalactic(192.85948, 27.12825).b).toBeCloseTo(90, 2);
        const sun: SceneVec3 = [-8150, 0, 20];
        close(G.galactic(0, 0, 8150, sun), [0, 0, 20]);
        close(G.galactic(90, 0, 100, sun), [-8150, 100, 20]);
        close(G.galactic(0, 90, 50, sun), [-8150, 0, 70]);
    });

    it('turns a sky position angle and inclination into a disc frame', () => {
        const face = G.skyDisc(10.6847, 41.269, 38, 0);
        // face-on: the normal points along the line of sight (towards M31's direction)
        const los = G.galactic(121.17, -21.57, 1, [0, 0, 0]);
        expect(Math.abs(G.dot(face.n, los))).toBeCloseTo(1, 2);
        const m31 = G.skyDisc(10.6847, 41.269, 38, 77);
        expect(Math.abs(G.dot(m31.n, los))).toBeCloseTo(Math.cos((77 * Math.PI) / 180), 3);
        expect(G.dot(m31.u, m31.n)).toBeCloseTo(0, 9);
        expect(Math.hypot(...m31.v)).toBeCloseTo(1, 9);
    });

    it('finds the point closest to several lines', () => {
        const target: SceneVec3 = [1, 2, 3];
        const through = (d: SceneVec3): [SceneVec3, SceneVec3] => [[target[0] - d[0], target[1] - d[1], target[2] - d[2]], [target[0] + 2 * d[0], target[1] + 2 * d[1], target[2] + 2 * d[2]]];
        close(G.closestToLines([through([1, 0, 0]), through([0, 1, 0]), through([0.3, 0.2, 1])]), target);
        // parallel lines: no unique point → mean of the points
        close(G.closestToLines([[[0, 0, 0], [1, 0, 0]], [[0, 2, 0], [1, 2, 0]]]), [0.5, 1, 0]);
    });

    it('follows Reid-style spiral arms in the galactocentric frame', () => {
        close(G.azimuth(8, 0), [-8, 0, 0]);
        close(G.azimuth(8, 90), [0, 8, 0]);
        const arm = G.arm({rKink: 8, betaKink: 0, pitch: [10, 20], beta: [-40, 40]}, 10);
        expect(arm).toHaveLength(9);
        const r = arm.map((p) => Math.hypot(p[0], p[1]));
        expect(r[4]).toBeCloseTo(8, 9);
        // radius falls with β for a positive pitch, faster above the kink
        expect(r[0]!).toBeGreaterThan(r[4]!);
        expect(r[8]!).toBeLessThan(r[4]!);
        expect(Math.log(r[4]! / r[8]!)).toBeGreaterThan(Math.log(r[0]! / r[4]!));
    });

    it('tiles, declutters, hits and reveals', () => {
        expect(G.tiles(3)).toHaveLength(9);
        expect(G.tiles(2)[3]).toEqual([0.5, 0.5, 1, 1]);
        expect(G.tileCount(100, 10000)).toBe(2);
        expect(G.tileCount(100, 50)).toBe(14);
        const m = G.triangleAffine([[0, 0], [10, 0], [0, 10]], [[5, 5], [5, 25], [-15, 5]])!;
        // (10, 0) → (5, 25); (0, 10) → (-15, 5); (10, 10) → (-15, 25)
        expect([m[0] * 10 + m[2] * 10 + m[4], m[1] * 10 + m[3] * 10 + m[5]]).toEqual([-15, 25]);
        expect(G.triangleAffine([[0, 0], [1, 1], [2, 2]], [[0, 0], [1, 0], [0, 1]])).toBe(null);
        const keep = G.declutter([{x: 0, y: 0, w: 50, h: 10, priority: 1}, {x: 20, y: 5, w: 50, h: 10, priority: 5}, {x: 200, y: 0, w: 10, h: 10, priority: 0}]);
        expect(keep).toEqual([false, true, true]);
        const pts = [{x: 10, y: 10, r: 4, depth: 5}, {x: 12, y: 10, r: 4, depth: 2}, {x: 100, y: 100, r: 4, depth: -1}];
        expect(G.hit(pts, 12, 10)).toBe(1);
        expect(G.hit(pts, 100, 100)).toBe(-1);
        expect(G.reveal(50, 100)).toBe(0);
        expect(G.reveal(160, 100)).toBe(1);
        expect(G.reveal(10, 0)).toBe(1);
    });
});

describe('GalaxyScene', () => {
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
    const made: GalaxyScene[] = [];
    afterEach(() => made.splice(0).forEach((c) => c.destroy()));
    const create = (): GalaxyScene => {
        const tex = document.createElement('canvas');
        tex.width = 64;
        tex.height = 64;
        const c = new GalaxyScene(document.body.appendChild(document.createElement('div')), {
            motion: 'full', stars: 20, view: {yaw: 0, pitch: 40, distance: 5000},
            discs: [{id: 'mw', label: 'Milky Way', x: 0, y: 0, z: 0, radius: 1000, texture: tex}, {id: 'far', label: 'Far', x: 4000, y: 0, z: 0, radius: 300}],
            markers: [{id: 'sol', label: 'Sol', x: -500, y: 0, z: 0, disc: 'mw', minDiscPx: 1}, {id: 'ship', label: 'Ship', x: 2000, y: 0, z: 0, kind: 'ship', heading: [1, 0, 0]}],
            paths: [{id: 'route', points: [[0, 0, 0], [4000, 0, 0]], dash: [3, 4], flow: 10, label: 'route'}],
            points: [{x: 10, y: 10, z: 0}]
        });
        made.push(c);
        return c;
    };
    const draw = (c: GalaxyScene, ms: number): boolean =>
        (c as unknown as {draw(x: CanvasRenderingContext2D, t: number): boolean}).draw(c.element.querySelector('canvas')!.getContext('2d')!, ms);

    it('draws the scene, copies its inputs and reports screen positions', () => {
        const c = create();
        expect(draw(c, 0)).toBe(true); // flowing route
        expect(c.markerPoint('sol')).not.toBe(null);
        expect(c.markerPoint('nope')).toBe(null);
        expect(c.discPx('mw')).toBeGreaterThan(10);
        const got = c.getScene();
        got.markers[0]!.label = 'changed';
        expect(c.getScene().markers[0]!.label).toBe('Sol');
        c.updateMarker('ship', {x: 2500});
        expect(c.getScene().markers[1]!.x).toBe(2500);
        c.setVisible(['ship']);
        draw(c, 16);
        expect(c.markerPoint('sol')).toBe(null);
    });

    it('focuses markers and discs and goes home', () => {
        const c = create();
        draw(c, 0);
        c.focus('far', {ms: 0});
        expect(c.getCamera().tx).toBe(4000);
        c.focus('sol', {distance: 50, ms: 0});
        expect(c.getCamera()).toMatchObject({tx: -500, distance: 50});
        c.resetView(0);
        expect(c.getCamera()).toMatchObject({tx: 0, distance: 5000});
        c.select('sol').highlight(['sol']);
        expect(c.getSelection()).toBe('sol');
        c.setPaused(true);
        expect(c.paused).toBe(true);
    });

    it('emits hover and click for markers', () => {
        const c = create();
        draw(c, 0);
        const p = c.markerPoint('sol')!;
        const hovered: Array<string | null> = [];
        const clicked: string[] = [];
        c.on('markerHover', (e) => hovered.push(e?.id ?? null)).on('markerClick', (e) => clicked.push(e.id));
        const canvas = c.element.querySelector('canvas')!;
        canvas.dispatchEvent(new PointerEvent('pointermove', {clientX: p.x, clientY: p.y}));
        expect(hovered).toEqual(['sol']);
        (c as unknown as {onRelease(r: {moved: boolean; x: number; y: number}): void}).onRelease({moved: false, x: p.x, y: p.y});
        expect(clicked).toEqual(['sol']);
    });
});
