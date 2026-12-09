import { describe, expect, it } from 'vitest';
import { FFT, Random, Voronoi } from '../src/util';
import { PhaseRingGeometry } from '../src/chart';
import { RectRandom } from '../src/rect';
import type { VoronoiPoint } from '../src/util';

describe('Random', () => {
    it('matches the classic generators the examples used', () => {
        let a = 7;
        const pm = (): number => {
            a = (a * 16807) % 2147483647;

            return (a - 1) / 2147483646;
        };
        let b = 11;
        const lcg = (): number => ((b = (b * 1664525 + 1013904223) >>> 0) / 4294967296);
        const r1 = Random.parkMiller(7), r2 = Random.lcg(11);

        for (let i = 0; i < 1000; i++) {
            expect(r1()).toBe(pm());
            expect(r2()).toBe(lcg());
        }
    });

    it('is repeatable, in range, and RectRandom keeps its sequence', () => {
        const x = new Random(42), y = new Random(42), r = new RectRandom(42);

        for (let i = 0; i < 200; i++) {
            const v = x.next();

            expect(v).toBeGreaterThanOrEqual(0);
            expect(v).toBeLessThan(1);
            expect(y.next()).toBe(v);
            expect(r.next()).toBe(v);
        }
        expect(new Random(1, 'park-miller').next()).toBe(Random.parkMiller(1)());
    });

    it('has helpers: int, pick, chance, shuffle, normal', () => {
        const r = new Random(3);
        const ints = Array.from({length: 2000}, () => r.int(1, 6));

        expect(Math.min(...ints)).toBe(1);
        expect(Math.max(...ints)).toBe(6);
        expect(r.pick([] as number[])).toBeUndefined();
        expect(['a', 'b']).toContain(r.pick(['a', 'b']));

        const list = [1, 2, 3, 4, 5, 6, 7, 8];
        const sh = r.shuffle(list);

        expect([...sh].sort()).toEqual(list);
        expect(list).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

        const n = Array.from({length: 20000}, () => r.normal(10, 2));
        const mean = n.reduce((s, v) => s + v, 0) / n.length;
        const sd = Math.sqrt(n.reduce((s, v) => s + (v - mean) ** 2, 0) / n.length);

        expect(mean).toBeCloseTo(10, 1);
        expect(sd).toBeCloseTo(2, 1);
        expect(Array.from({length: 4000}, () => r.chance(0.25)).filter(Boolean).length / 4000).toBeCloseTo(0.25, 1);
    });
});

describe('FFT', () => {
    it('finds a sine at its bin and matches a direct DFT', () => {
        const n = 64, f = new FFT(n), sig = Array.from({length: n}, (_, i) => Math.sin(2 * Math.PI * 5 * i / n) + 0.3 * Math.cos(2 * Math.PI * 12 * i / n));
        const m = f.magnitudes(sig, {window: 'none'});

        expect(m.length).toBe(n / 2);
        expect(m[5]).toBeCloseTo(0.5, 6);
        expect(m[12]).toBeCloseTo(0.15, 6);
        expect(m[7]).toBeCloseTo(0, 6);

        const re = Float64Array.from(sig), im = new Float64Array(n);

        f.transform(re, im);
        for (const k of [0, 3, 17]) {
            let dr = 0, di = 0;

            sig.forEach((v, t) => {
                dr += v * Math.cos(-2 * Math.PI * k * t / n);
                di += v * Math.sin(-2 * Math.PI * k * t / n);
            });
            expect(re[k]).toBeCloseTo(dr, 9);
            expect(im[k]).toBeCloseTo(di, 9);
        }
        expect(f.db(new Array(n).fill(0))[0]).toBeCloseTo(-180);
        expect(() => new FFT(48)).toThrow();
    });
});

describe('Voronoi', () => {
    it('cuts a square into cells that tile it', () => {
        const square: VoronoiPoint[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
        const sites: VoronoiPoint[] = [[2, 2], [8, 2], [5, 8]];
        const cells = Voronoi.cells(sites, square);
        const area = (p: VoronoiPoint[]): number => Math.abs(p.reduce((s, a, i) => {
            const b = p[(i + 1) % p.length]!;

            return s + a[0] * b[1] - b[0] * a[1];
        }, 0)) / 2;

        expect(cells.reduce((s, c) => s + area(c), 0)).toBeCloseTo(100);
        cells.forEach((c, i) => expect(Voronoi.inside(sites[i]!, c)).toBe(true));
        expect(Voronoi.clip(square, [0, 5], [10, 5]).every((p) => p[0] <= 5 + 1e-9)).toBe(true);
        expect(Voronoi.centroid(square)).toEqual([5, 5]);
    });
});

describe('PhaseRingGeometry.moonPhase', () => {
    it('is new at the reference new moon and full half a month later', () => {
        const ref = (2451550.26 - 2440587.5) * 86400000;

        expect(PhaseRingGeometry.moonPhase(ref)).toBeCloseTo(0, 9);
        expect(PhaseRingGeometry.moonPhase(ref + PhaseRingGeometry.SYNODIC_MONTH / 2 * 86400000)).toBeCloseTo(0.5, 9);
        expect(PhaseRingGeometry.moonPhase(ref - 86400000)).toBeGreaterThan(0.9);
        expect(PhaseRingGeometry.moonName(PhaseRingGeometry.moonPhase(Date.UTC(2024, 3, 8, 18)))).toBe('New moon');   // eclipse day
    });
});
