// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { CoastTerrain, GridTerrain, IslandTerrain, OceanBox, OceanRoute, OceanSprites, OceanTerrain, TerrainPainter } from '../src/ocean';
import type { OceanProjector } from '../src/ocean';
import { FakeCanvas } from './support/FakeCanvas';

/** Top-down orthographic projector: screen x = world x, screen y = −z; depth = −y (higher = nearer). */
const flat: OceanProjector = (x, y, z) => ({x, y: -z, k: 1, depth: -y});

describe('OceanRoute', () => {
    const square = [{x: 0, z: 0}, {x: 100, z: 0}, {x: 100, z: 100}, {x: 0, z: 100}];

    it('runs through every waypoint and closes the loop', () => {
        const r = new OceanRoute(square, {samples: 10});
        const pts = r.points();

        expect(pts).toHaveLength(41);
        for (let i = 0; i < 4; i++) {
            expect(pts[i * 10]).toEqual(square[i]);
        }
        expect(pts[40]).toEqual(square[0]);
        expect(r.at(0)).toMatchObject({x: 0, z: 0, i: 0});
        expect(r.at(1).x).toBeCloseTo(0, 9);
        expect(r.length).toBeGreaterThan(400);
    });

    it('times the trip by speed: slow parts take longer', () => {
        const even = new OceanRoute(square, {samples: 20});
        const slow = new OceanRoute(square, {samples: 20, speed: OceanRoute.slowNear([{x: 100, z: 0, radius: 30, depth: 0.8}])});

        // a quarter of the time gets less far when the first corner is slow
        expect(slow.distanceAt(0.25)).toBeLessThan(even.distanceAt(0.25) - 5);
        expect(OceanRoute.slowNear([{x: 0, z: 0, radius: 10, depth: 0.5}])(0, 0)).toBeCloseTo(0.5, 9);
    });

    it('opens when not closed', () => {
        const r = new OceanRoute(square, {closed: false, samples: 4});

        expect(r.points()[r.count - 1]).toEqual(square[3]);
        expect(r.count).toBe(13);
        expect(OceanRoute.catmullRom(0, 1, 2, 3, 0.5)).toBeCloseTo(1.5, 9);
    });
});

describe('IslandTerrain', () => {
    const island = new IslandTerrain({radius: 10000, shape: [[0.05, 3, 0]], valleys: [{at: 180, depth: 0.9, width: 1}], roughness: 0});

    it('is land inside the coast radius, sea outside, the coast exact', () => {
        expect(island.isLand(0, 0)).toBe(true);
        expect(island.isLand(20000, 0)).toBe(false);
        const c = island.coastPoint(90);

        expect(island.land(c.x, c.z)).toBeCloseTo(0, 9);
        expect(island.height(c.x * 1.01, c.z * 1.01)).toBe(0);
        expect(island.height(c.x * 0.99, c.z * 0.99)).toBeGreaterThan(100);   // a cliff coast
        expect(island.height(0, 0)).toBeCloseTo(1450, 0);
    });

    it('cuts valleys and turns the wet side', () => {
        const west = island.coastPoint(180, 0.8), north = island.coastPoint(90, 0.8);

        expect(island.valley(west.x, west.z, 0)).toBeGreaterThan(0.5);
        expect(island.height(west.x, west.z)).toBeLessThan(island.height(north.x, north.z) * 0.5);
        expect(island.wetness(0, 5000)).toBeCloseTo(1, 6);
        expect(island.wetness(0, -5000)).toBeCloseTo(0, 6);
    });

    it('traces the coastline as one closed loop on the coast', () => {
        const lines = island.coast(200);

        expect(lines).toHaveLength(1);
        const loop = lines[0]!;

        expect(loop[0]).toEqual(loop[loop.length - 1]);
        for (const p of loop) {
            expect(Math.abs(island.land(p.x, p.z))).toBeLessThan(0.02);
        }
    });
});

describe('CoastTerrain', () => {
    const coast = new CoastTerrain({x: 0, z: 0, inland: 0, length: 20000, depth: 10000, shape: [[300, 5000, 0]], roughness: 0});

    it('puts the land on the inland side of a wavy shore', () => {
        expect(coast.isLand(3000, 0)).toBe(true);
        expect(coast.isLand(-3000, 0)).toBe(false);
        expect(coast.isLand(3000, 15000)).toBe(false);   // past the end of the stretch
        const p = coast.coastPoint(1250);   // shore bulges inland by 300 at a quarter wave

        expect(p.x).toBeCloseTo(300, 6);
        expect(coast.land(p.x, p.z)).toBeCloseTo(0, 9);
        const out = coast.coastPoint(1250, 500);

        expect(out.x).toBeCloseTo(-200, 6);
        expect(coast.local(out.x, out.z).along).toBeCloseTo(1250, 6);
        expect(coast.height(8000, 0)).toBeGreaterThan(coast.height(1000, 0));
    });

    it('turns with the inland direction', () => {
        const north = new CoastTerrain({x: 0, z: 0, inland: 90, shape: []});

        expect(north.isLand(0, 2000)).toBe(true);
        expect(north.isLand(0, -2000)).toBe(false);
        expect(north.coast(400).length).toBeGreaterThan(0);
    });
});

describe('GridTerrain', () => {
    it('interpolates heights and bakes other terrains', () => {
        const g = new GridTerrain({x0: 0, z0: 0, step: 10, cols: 2, rows: 2, heights: [-10, 10, 10, 30]});

        expect(g.land(5, 5)).toBeCloseTo(10, 9);
        expect(g.height(0, 0)).toBe(0);
        expect(g.land(-1, 0)).toBe(-1);
        const island = new IslandTerrain({radius: 1000, roughness: 0});
        const baked = GridTerrain.bake(island, 50);

        expect(baked.isLand(0, 0)).toBe(true);
        expect(baked.isLand(1500, 0)).toBe(false);
        expect(baked.height(0, 0)).toBeCloseTo(island.height(0, 0), 0);
    });
});

describe('TerrainPainter', () => {
    it('makes ground faces only over land and cliff walls along the coast, sorted far to near', () => {
        const island = new IslandTerrain({radius: 1000, roughness: 0});
        const painter = new TerrainPainter({step: 100, exaggeration: 1});
        const faces = painter.faces(island, flat);

        expect(faces.length).toBeGreaterThan(300);
        for (let i = 1; i < faces.length; i++) {
            expect(faces[i - 1]!.depth).toBeGreaterThanOrEqual(faces[i]!.depth);
        }
        for (const f of faces) {
            for (const p of f.points) {
                expect(Math.hypot(p.x, p.y)).toBeLessThan(1001);
            }
        }
        expect(faces.some((f) => f.points.length === 4 && f.depth === 0)).toBe(true);   // walls sit on the water
        expect(new TerrainPainter({step: 100, cliffs: false}).faces(island, flat).every((f) => f.depth < 0)).toBe(true);
    });

    it('colours by height and lets a subclass recolour', () => {
        class Red extends IslandTerrain {
            public override color(): [number, number, number] { return [255, 0, 0]; }
        }
        const faces = new TerrainPainter({step: 200, cliffs: false}).faces(new Red({radius: 1000}), flat);

        expect(faces.every((f) => /^rgb\(\d+,0,0\)$/.test(f.fill))).toBe(true);
        expect(OceanTerrain.mix([0, 0, 0], [100, 200, 50], 0.5)).toEqual([50, 100, 25]);
        expect(new IslandTerrain({radius: 1000}).setPalette({dry: [1, 2, 3]}).getPalette().dry).toEqual([1, 2, 3]);
    });

    it('paints onto a canvas', () => {
        FakeCanvas.install();
        const ctx = document.createElement('canvas').getContext('2d')!;

        expect(() => new TerrainPainter({step: 250}).paint(ctx, new CoastTerrain({x: 0, z: 0, inland: 0, length: 4000, depth: 3000}), flat)).not.toThrow();
    });
});

describe('OceanBox', () => {
    it('maps the cut and orders the faces for every side', () => {
        const south = new OceanBox({bounds: [0, 0, 100, 50], depth: 30, cut: 'south', depthScale: 2, project: (x, y, z) => ({x, y: -y, k: 1, depth: z})});

        expect(south.span).toEqual([0, 100]);
        expect(south.cutWorld(40, 10)).toEqual([40, -20, 0]);
        const face = south.cutFace();

        expect(face.map((p) => [p.x, p.y])).toEqual([[0, -0], [100, -0], [100, 60], [0, 60]]);
        for (const cut of ['north', 'west', 'east'] as const) {
            const box = new OceanBox({bounds: [0, 0, 100, 50], depth: 30, cut, project: (x, y, z) => ({x: x + z, y: -y, k: 1, depth: 0})});
            const s = box.surface(), f = box.cutFace();

            // the cut face starts with the surface's cut edge, then drops straight down from it in reverse
            expect(f[0]).toEqual(s[3]);
            expect(f[1]).toEqual(s[2]);
            expect(f[2]!.x).toBe(f[1]!.x);
            expect(f[3]!.x).toBe(f[0]!.x);
        }
    });

    it('draws without errors', () => {
        FakeCanvas.install();
        const ctx = document.createElement('canvas').getContext('2d')!;
        const box = new OceanBox({bounds: [0, 0, 100, 50], depth: 30, cut: 'west', project: flat});

        expect(() => {
            box.fillSurface(ctx, [[0, '#00f'], [1, '#0ff']]);
            box.drawSwell(ctx, 1, {spacing: 10, sample: 5, amplitude: 2, along: 10, across: 10, speed: 1});
            box.drawCut(ctx, [[0, '#0af'], [1, '#004']]);
            box.drawRays(ctx, 1);
            box.drawDepthScale(ctx, 50, [10, 20]);
            box.ring(ctx, 10, 10, 5);
        }).not.toThrow();
    });
});

describe('OceanSprites', () => {
    it('draws every figure', () => {
        FakeCanvas.install();
        const ctx = document.createElement('canvas').getContext('2d')!;

        expect(() => {
            OceanSprites.gannet(ctx, 0, 0, 10, 1, 0.5, 'fly', 0);
            OceanSprites.gannet(ctx, 0, 0, 10, -1, 0, 'dive', 0.5);
            OceanSprites.gull(ctx, 0, 0, 10, 0);
            OceanSprites.tuna(ctx, 0, 0, 10, 1, 0);
            for (const sp of ['common', 'bottlenose', 'spotted', 'unknown']) {
                OceanSprites.dolphin(ctx, 0, 0, 10, 0, 1, 1, sp);
            }
            OceanSprites.humpback(ctx, 0, 0, 10, 1);
            OceanSprites.fluke(ctx, 0, 0, 10, 0.5);
            OceanSprites.pilot(ctx, 0, 0, 10, 1);
            OceanSprites.sperm(ctx, 0, 0, 10, -1);
            OceanSprites.shearwater(ctx, 0, 0, 10, 1, 0.3);
            OceanSprites.boat(ctx, 0, 0, 10, 1, 0.2);
            OceanSprites.squid(ctx, 0, 0, 10, 1);
        }).not.toThrow();
        expect(OceanSprites.BLOW_ANGLE['sperm']).toBeLessThan(0);
    });
});
