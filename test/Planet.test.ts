import { describe, expect, it } from 'vitest';
import { PlanetNoise, PlanetSurface } from '../src/atlas/PlanetSurface';

describe('PlanetNoise', () => {
    it('is deterministic per seed and roughly in [-1, 1]', () => {
        const a = new PlanetNoise(5), b = new PlanetNoise(5), c = new PlanetNoise(6);
        let max = 0, diff = 0;
        for (let i = 0; i < 400; i++) {
            const x = i * 0.137, y = i * 0.071, z = i * 0.311;
            const v = a.fbm(x, y, z, 5);
            expect(v).toBe(b.fbm(x, y, z, 5));
            diff += Math.abs(v - c.fbm(x, y, z, 5));
            max = Math.max(max, Math.abs(a.noise(x, y, z)));
            const r = a.ridged(x, y, z, 3);
            expect(r).toBeGreaterThanOrEqual(0);
            expect(r).toBeLessThanOrEqual(1);
        }
        expect(max).toBeLessThanOrEqual(1.2);
        expect(diff).toBeGreaterThan(10);
        // integer lattice points are zero for gradient noise
        expect(a.noise(3, 4, 5)).toBe(0);
    });
});

describe('PlanetSurface', () => {
    const spec = {seed: 42, sea: 0.6, temperature: 0.2, cities: 20};
    const bake = PlanetSurface.bake(spec, 128);

    it('bakes an equirectangular grid with the asked ocean share and cold poles', () => {
        expect(bake.width).toBe(128);
        expect(bake.height).toBe(64);
        const n = bake.width * bake.height;
        let sea = 0;
        bake.elevation.forEach((e) => { sea += e < 0 ? 1 : 0; });
        expect(sea / n).toBeCloseTo(0.6, 1);
        const rowMean = (r: number): number => {
            let s = 0;
            for (let c = 0; c < bake.width; c++) {
                s += bake.temperature[r * bake.width + c]!;
            }
            return s / bake.width;
        };
        expect(rowMean(0)).toBeLessThan(rowMean(32) - 0.8);
        expect(rowMean(63)).toBeLessThan(rowMean(32) - 0.8);
        const dry = PlanetSurface.bake({seed: 42, sea: 0}, 64);
        expect(dry.elevation.every((e) => e >= 0)).toBe(true);
    });

    it('places settlements on land, lit by civilisation level', () => {
        expect(bake.cities.length).toBeGreaterThan(5);
        expect(bake.cities.length).toBeLessThanOrEqual(20);
        for (const c of bake.cities) {
            const p = PlanetSurface.probe(bake, c.lat * 180 / Math.PI, c.lon * 180 / Math.PI);
            expect(p.ocean).toBe(false);
            expect(c.birth).toBeGreaterThanOrEqual(0);
            expect(c.birth).toBeLessThanOrEqual(1);
        }
        const none = PlanetSurface.compose(bake, 1, 0);
        expect(none.lights.every((v) => v === 0)).toBe(true);
        const all = PlanetSurface.compose(bake, 1, 1);
        expect(all.lights.some((v) => v > 0.5)).toBe(true);
        const net = PlanetSurface.network(bake, 1);
        expect(net.cities).toHaveLength(bake.cities.length);
        const keys = net.links.map(([a, b]) => `${a}-${b}`);
        expect(new Set(keys).size).toBe(keys.length);
        net.links.forEach(([a, b]) => expect(a).toBeLessThan(b));
        expect(PlanetSurface.network(bake, 0).cities.length).toBeLessThan(net.cities.length);
    });

    it('composes life without touching the bake and reuses the target', () => {
        const barren = PlanetSurface.compose(bake, 0, 0);
        const green = PlanetSurface.compose(bake, 1, 0);
        let changed = 0;
        for (let i = 0; i < barren.color.length; i += 4) {
            changed += barren.color[i + 1] !== green.color[i + 1] ? 1 : 0;
        }
        expect(changed).toBeGreaterThan(100);
        const again = PlanetSurface.compose(bake, 0, 0, undefined, green);
        expect(again).toBe(green);
        expect(Array.from(again.color.slice(0, 400))).toEqual(Array.from(barren.color.slice(0, 400)));
        expect(barren.water.some((v) => v === 1)).toBe(true);
    });

    it('probes biomes', () => {
        let ocean = 0, land = 0;
        for (let lat = -80; lat <= 80; lat += 10) {
            for (let lon = -180; lon < 180; lon += 15) {
                const p = PlanetSurface.probe(bake, lat, lon);
                if (p.ocean) {
                    ocean++;
                    expect(p.altitude).toBeLessThanOrEqual(0);
                    expect(['deep ocean', 'shallow sea', 'sea ice']).toContain(p.biome);
                } else {
                    land++;
                    expect(p.altitude).toBeGreaterThanOrEqual(0);
                }
            }
        }
        expect(ocean).toBeGreaterThan(land / 3);
        expect(PlanetSurface.probe(bake, 0, 190).lon).toBeCloseTo(-170, 6);
        expect(PlanetSurface.probe(bake, 89, 0).celsius).toBeLessThan(PlanetSurface.probe(bake, 0, 0).celsius + 1);
    });

    it('bakes gas giants as bands without life or cities', () => {
        const gas = PlanetSurface.bake({seed: 3, kind: 'gas', bands: 5}, 64);
        expect(gas.cities).toHaveLength(0);
        expect(gas.lifeAt.every((v) => v === 2)).toBe(true);
        const tex = PlanetSurface.compose(gas);
        expect(tex.water.every((v) => v === 0)).toBe(true);
        expect(PlanetSurface.probe(gas, 10, 10).biome).toMatch(/band|storm/);
    });
});
