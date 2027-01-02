// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Ephemeris } from '../src/chart/Ephemeris';
import { TransitCube } from '../src/chart/TransitCube';
import { TransitMath } from '../src/chart/TransitMath';
import { FakeCanvas } from './support/FakeCanvas';

beforeAll(() => {
    FakeCanvas.install();
    const g = globalThis as unknown as {ResizeObserver?: unknown};
    g.ResizeObserver ??= class { public observe(): void { /* */ } public disconnect(): void { /* */ } };
});

const at = (iso: string): number => Date.parse(iso);
const DAY = 86400000;

describe('Ephemeris', () => {
    it('puts the Sun on the equinox and the solstice', () => {
        expect(Math.abs(TransitMath.diff(Ephemeris.longitude('sun', at('2026-03-20T14:46Z')), 0))).toBeLessThan(0.05);
        expect(Math.abs(TransitMath.diff(Ephemeris.longitude('sun', at('2025-06-21T02:42Z')), 90))).toBeLessThan(0.05);
        expect(Ephemeris.longitude('sun', at('2000-01-01T12:00Z'))).toBeCloseTo(280.4, 0);
    });

    it('knows the Moon and the planets at J2000', () => {
        const j2000 = at('2000-01-01T12:00Z');
        expect(Ephemeris.longitude('moon', j2000)).toBeCloseTo(223.3, 0);
        expect(Ephemeris.longitude('mars', j2000)).toBeCloseTo(327.9, 0);
        expect(Ephemeris.longitude('jupiter', j2000)).toBeCloseTo(25.3, 0);
        expect(Ephemeris.longitude('saturn', j2000)).toBeCloseTo(40.3, 0);
    });

    it('sees Jupiter enter Leo at the end of June 2026 and Mercury turn retrograde', () => {
        expect(Ephemeris.longitude('jupiter', at('2026-06-20T00:00Z'))).toBeLessThan(120);
        expect(Ephemeris.longitude('jupiter', at('2026-07-10T00:00Z'))).toBeGreaterThan(120);
        const days = Array.from({length: 120}, (_, i) => Ephemeris.retrograde('mercury', at('2026-01-01T00:00Z') + i * DAY));
        expect(days.some(Boolean)).toBe(true);
        expect(days.some((d) => !d)).toBe(true);
    });
});

describe('TransitMath', () => {
    it('folds differences onto the circle', () => {
        expect(TransitMath.diff(10, 350)).toBe(20);
        expect(TransitMath.diff(350, 10)).toBe(-20);
        expect(TransitMath.diff(180, 0)).toBe(180);
        expect(TransitMath.sign(95)).toEqual({index: 3, degree: 5});
    });

    it('finds hits with their exact time, across 360 → 0', () => {
        // 1° per day from 350°
        const lon = (ms: number): number => Ephemeris.norm(350 + (ms - 0) / DAY);
        const s = TransitMath.sample('x', lon, 0, 40 * DAY, DAY);
        const hits = TransitMath.hits(s, [{id: 'p', longitude: 5}], TransitMath.ASPECTS.filter((a) => a.id === 'conjunction'), lon);
        expect(hits).toHaveLength(1);
        expect(hits[0]!.time / DAY).toBeCloseTo(15, 3);
        expect(hits[0]!.retrograde).toBe(false);
        // the wrap itself is no hit for a point at 180°
        expect(TransitMath.hits(s, [{id: 'q', longitude: 180}], TransitMath.ASPECTS.slice(0, 1), lon)).toHaveLength(0);
        expect(TransitMath.runs(s.lons)).toEqual([[0, 9], [10, s.lons.length - 1]]);
        expect(TransitMath.at(s, 12.5 * DAY)).toBeCloseTo(2.5, 5);
    });

    it('counts the three passes of a retrograde loop and both sides of a square', () => {
        // forward to 121.3° (t≈22 d), back to 116.4° (t≈41 d), forward again
        const lon = (ms: number): number => 100 + 10 * Math.sin((ms / DAY) / 10) + (ms / DAY) * 0.6;
        const s = TransitMath.sample('x', lon, 0, 60 * DAY, DAY / 4);
        const hits = TransitMath.hits(s, [{id: 'p', longitude: 118}], TransitMath.ASPECTS.slice(0, 1), lon);
        expect(hits.map((h) => h.retrograde)).toEqual([false, true, false]);
        expect(hits.map((h) => h.pass)).toEqual([1, 2, 3]);
        expect(hits.every((h) => h.passes === 3)).toBe(true);
        const sq = TransitMath.hits(TransitMath.sample('y', (ms) => Ephemeris.norm(ms / DAY * 2), 0, 180 * DAY, DAY), [{id: 'p', longitude: 0}],
            TransitMath.ASPECTS.filter((a) => a.id === 'square'));
        expect(sq.map((h) => Math.round(h.longitude))).toEqual([90, 270]);
    });
});

describe('TransitCube', () => {
    const cubes: TransitCube[] = [];
    afterEach(() => cubes.splice(0).forEach((c) => c.destroy()));

    it('computes hits for the natal points and walks the clock', () => {
        const host = document.body.appendChild(document.createElement('div'));
        const sun = Ephemeris.longitude('sun', at('2027-03-01T00:00Z'));
        const cube = new TransitCube(host, {from: at('2027-01-01T00:00Z'), to: at('2027-12-31T00:00Z'), natal: [{id: 'moon', label: 'Moon', longitude: sun}]});
        cubes.push(cube);
        const hits = cube.getHits();
        const sunHit = hits.find((h) => h.body === 'sun');
        expect(sunHit).toBeDefined();
        expect(Math.abs(sunHit!.time - at('2027-03-01T00:00Z'))).toBeLessThan(120000);
        const passed: number[] = [];
        cube.on('time', (e) => passed.push(e.passed.length));
        cube.setTime(at('2027-02-27T00:00Z')).setSpeed(2).advance(1.5);
        expect(passed[1]).toBeGreaterThanOrEqual(1);
        expect(cube.upcoming(2, at('2027-01-01T00:00Z'))).toHaveLength(2);
        cube.setAspects(['conjunction', 'opposition']);
        expect(cube.getHits().length).toBeGreaterThan(hits.length);
        cube.select(sunHit!.id);
        expect(cube.getTime()).toBe(sunHit!.time);
        expect(cube.playing).toBe(false);
        cube.play();
        expect(cube.playing).toBe(true);
    });
});
