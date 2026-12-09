// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { GalaxyPainter, InfluenceTerritory, LaneNetwork, PlanarLanes, SpiralArms } from '../src/atlas';
import type { LanePoint } from '../src/atlas';
import { FakeCanvas } from './support/FakeCanvas';

describe('SpiralArms', () => {
    it('winds logarithmically and stays put inside r0', () => {
        const s = new SpiralArms({arms: SpiralArms.pair(0.5), wind: 2, r0: 1000});
        const arm = s.arms[0]!;

        expect(s.angle(500, arm)).toBe(0.5);
        expect(s.angle(1000 * Math.E, arm)).toBeCloseTo(2.5, 10);
        const [x, y] = s.at(3000, arm);

        expect(Math.hypot(x, y)).toBeCloseTo(3000, 6);
        expect(s.armDistance(x, y)).toBeCloseTo(0, 6);
    });

    it('scatters repeatably with a seeded source and picks by weight', () => {
        const s = new SpiralArms({arms: SpiralArms.four(0, 0)});
        const a = s.point(20000, s.arms[0]!, 0.1, GalaxyPainter.seeded(4));
        const b = s.point(20000, s.arms[0]!, 0.1, GalaxyPainter.seeded(4));

        expect(a).toEqual(b);
        const r = GalaxyPainter.seeded(9);

        for (let i = 0; i < 50; i++) {
            expect(s.pickArm(r).w).toBe(1);   // minor arms weigh 0
        }
    });
});

describe('PlanarLanes', () => {
    const grid = (): LanePoint[] => {
        const out: LanePoint[] = [];

        for (let j = 0; j < 5; j++) {
            for (let i = 0; i < 5; i++) {
                out.push({id: `p${j}-${i}`, x: i * 10 + (j % 2) * 3, y: j * 10});
            }
        }

        return out;
    };

    it('builds a crossing-free network within the degree cap', () => {
        const pts = grid();
        const lanes = PlanarLanes.build(pts, {maxLength: 16, maxDegree: 3});
        const byId = new Map(pts.map((p) => [p.id, p]));
        const deg = new Map<string, number>();

        for (const l of lanes) {
            deg.set(l.a, (deg.get(l.a) ?? 0) + 1);
            deg.set(l.b, (deg.get(l.b) ?? 0) + 1);
        }
        for (const l of lanes.filter((x) => !x.long)) {
            expect(deg.get(l.a)!).toBeLessThanOrEqual(3);
        }
        for (const p of lanes) {
            for (const q of lanes) {
                if (p === q || [q.a, q.b].includes(p.a) || [q.a, q.b].includes(p.b)) {
                    continue;
                }
                expect(PlanarLanes.crosses(byId.get(p.a)!, byId.get(p.b)!, byId.get(q.a)!, byId.get(q.b)!)).toBe(false);
            }
        }
        expect(new LaneNetwork(lanes).components(pts.map((p) => p.id))).toHaveLength(1);
    });

    it('joins separate pieces with long lanes', () => {
        const pts: LanePoint[] = [{id: 'a', x: 0, y: 0}, {id: 'b', x: 1, y: 0}, {id: 'c', x: 100, y: 0}, {id: 'd', x: 101, y: 0}];
        const lanes = PlanarLanes.build(pts, {maxLength: 5});
        const long = lanes.filter((l) => l.long);

        expect(lanes).toHaveLength(3);
        expect(long).toHaveLength(1);
        expect([long[0]!.a, long[0]!.b].sort()).toEqual(['b', 'c']);
        expect(PlanarLanes.build(pts, {maxLength: 5, join: false})).toHaveLength(2);
    });

    it('routes the cheapest path and counts load', () => {
        const net = new LaneNetwork([
            {id: 'ab', a: 'a', b: 'b', length: 1}, {id: 'bc', a: 'b', b: 'c', length: 1},
            {id: 'ac', a: 'a', b: 'c', length: 5}, {id: 'cd', a: 'c', b: 'd', length: 1}
        ]);
        const p = net.shortest('a', 'd')!;

        expect(p.ids).toEqual(['a', 'b', 'c', 'd']);
        expect(p.legs).toEqual(['ab', 'bc', 'cd']);
        expect(p.distance).toBe(3);
        expect(net.shortest('a', 'd', (l) => (l.id === 'ac' ? 0.5 : l.length))!.legs).toEqual(['ac', 'cd']);
        expect(net.shortest('a', 'x')).toBeNull();
        expect(net.shortest('a', 'a')!.ids).toEqual(['a']);
        const load = net.load([['a', 'd'], ['b', 'd']]);

        expect(load.get('cd')).toBe(2);
        expect(load.get('ab')).toBe(1);
    });
});

describe('InfluenceTerritory', () => {
    const t = new InfluenceTerritory([
        {x: -40, y: 0, reach: 50, owner: 0},
        {x: 40, y: 0, reach: 50, owner: 1},
        {x: 0, y: 80, reach: 10, owner: 0}
    ], 2, {bounds: [-100, -100, 100, 100], cells: 100});

    it('gives each point to the strongest influence', () => {
        expect(t.cols).toBe(101);
        expect(t.rows).toBe(101);
        expect(t.ownerAt(-30, 0)).toBe(0);
        expect(t.ownerAt(30, 0)).toBe(1);
        expect(t.ownerAt(0, -90)).toBe(-1);
        expect(t.ownerAt(500, 0)).toBe(-1);
        expect(t.strengthAt(-40, 0)).toBeCloseTo(50, 6);
        expect(t.leadAt(-40, 0)).toBeCloseTo(50 - 0, 0);
    });

    it('traces borders along the shared line and the outer edge', () => {
        const seg = t.borders(0);

        expect(seg.length % 4).toBe(0);
        expect(seg.length).toBeGreaterThan(0);
        let shared = 0;

        for (let i = 0; i < seg.length; i += 2) {
            const x = seg[i]!, y = seg[i + 1]!;

            // every point sits where the lead turns zero: on x = 0 between the two, or on a reach circle
            const onLine = Math.abs(x) < 1.01 && Math.abs(y) < 31;
            const onCircle = Math.abs(Math.hypot(x + 40, y) - 50) < 1.5 || Math.abs(Math.hypot(x, y - 80) - 10) < 1.5;

            expect(onLine || onCircle).toBe(true);
            if (onLine) {
                shared++;
            }
        }
        expect(shared).toBeGreaterThan(10);
    });

    it('finds pieces, rims and centroids', () => {
        const main = t.piece(0, -40, 0), island = t.piece(0, 0, 80);
        const count = (m: Uint8Array): number => m.reduce((s, v) => s + v, 0);

        expect(count(main) + count(island)).toBe(t.cells(0).count);
        expect(count(t.piece(0, 40, 0))).toBe(0);
        const rim = t.rim(0, 0, 80);

        for (let i = 0; i < rim.length; i += 2) {
            expect(Math.hypot(rim[i]!, rim[i + 1]! - 80)).toBeLessThan(12);
        }
        expect(rim.length).toBeGreaterThan(0);
        const c = t.cells(1);

        expect(c.x).toBeGreaterThan(30);
        expect(c.y).toBeCloseTo(0, 6);
        expect(t.cells(1, (x) => x > 40).count).toBeLessThan(c.count);
    });

    it('fills pixels in the owner colour, fading in from the border', () => {
        const px = t.pixels(['#ff0000', '#0000ff'], {alpha: [10, 90], fade: 20});
        const at = (x: number, y: number): number[] => {
            const k = (Math.round((y + 100) / 2) * t.cols + Math.round((x + 100) / 2)) * 4;

            return [...px.slice(k, k + 4)];
        };

        expect(at(-40, 0)).toEqual([255, 0, 0, 90]);
        expect(at(40, 0)).toEqual([0, 0, 255, 90]);
        expect(at(0, -90)[3]).toBe(0);
        expect(at(-89, 0)[3]).toBeLessThan(90);
        expect(t.imageTransform()).toEqual([2, 0, 0, 2, -100, -100]);
    });
});

describe('GalaxyPainter', () => {
    it('paints every kind and keeps a palette registry', () => {
        FakeCanvas.install();
        const p = new GalaxyPainter({palettes: {mine: {...GalaxyPainter.PALETTES['ice']!, core: '1,2,3'}}});

        expect(p.paletteNames()).toEqual(expect.arrayContaining(['classic', 'ember', 'ice', 'gold', 'mine']));
        expect(p.getPalette('mine')!.core).toBe('1,2,3');
        for (const kind of ['spiral', 'lens', 'elliptical', 'irregular'] as const) {
            const c = p.paint({size: 64, seed: 3, kind, arms: SpiralArms.pair(0), bar: kind === 'spiral' ? 0.4 : null, density: 0.02});

            expect(c.width).toBe(64);
        }
    });

    it('runs the stages in order, overridable by a subclass', () => {
        FakeCanvas.install();
        const calls: string[] = [];

        class Traced extends GalaxyPainter {
            protected override halo(): void { calls.push('halo'); }
            protected override nebulae(): void { calls.push('nebulae'); }
            protected override bar(): void { calls.push('bar'); }
            protected override core(): void { calls.push('core'); }
        }
        new Traced().paint({size: 32, seed: 1, arms: SpiralArms.pair(0), bar: 0.3, density: 0.01});
        expect(calls).toEqual(['halo', 'nebulae', 'bar', 'core']);
        calls.length = 0;
        new Traced().paint({size: 32, seed: 1, density: 0.01});
        expect(calls).toEqual(['halo', 'core']);
    });

    it('seeds deterministically', () => {
        const a = GalaxyPainter.seeded(42), b = GalaxyPainter.seeded(42);

        expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    });
});
