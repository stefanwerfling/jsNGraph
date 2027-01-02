// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { NatalChart } from '../src/chart/NatalChart';
import { TransitWheel } from '../src/chart/TransitWheel';
import { TransitMath } from '../src/chart/TransitMath';
import { FakeCanvas } from './support/FakeCanvas';

describe('NatalChart', () => {
    it('has 64 distinct gates and maps longitudes to gate.line', () => {
        expect(new Set(NatalChart.GATES).size).toBe(64);
        expect(NatalChart.gate(302).gate).toBe(41);
        expect(NatalChart.gate(302).line).toBe(1);
        // 5°25' Aries → 17.2, 20°59' Gemini → 45.5
        expect(NatalChart.gate(5 + 25 / 60)).toMatchObject({gate: 17, line: 2, name: 'Opinions'});
        expect(NatalChart.gate(60 + 20 + 59 / 60)).toMatchObject({gate: 45, line: 5});
        expect(NatalChart.gate(301.99).gate).toBe(61);
    });

    it('finds the Ascendant and Midheaven (London, J2000 noon)', () => {
        const h = NatalChart.houses(Date.UTC(2000, 0, 1, 12), 51.48, 0);

        expect(NatalChart.format(h.asc)).toBe("24°17' Aries");
        expect(h.mc).toBeGreaterThan(279);
        expect(h.mc).toBeLessThan(281);
        expect(h.cusps[0]).toBeCloseTo(h.asc, 6);
        expect(h.cusps[9]).toBeCloseTo(h.mc, 6);
        expect(h.cusps[6]).toBeCloseTo((h.asc + 180) % 360, 6);
    });

    it('keeps Placidus cusps in zodiac order and falls back above the polar circle', () => {
        const h = NatalChart.houses(Date.UTC(1984, 1, 11, 6, 42), 38.72, -9.14, 'placidus');

        expect(h.system).toBe('placidus');
        for (let i = 0; i < 12; i++) {
            const span = ((h.cusps[(i + 1) % 12]! - h.cusps[i]!) % 360 + 360) % 360;

            expect(span).toBeGreaterThan(5);
            expect(span).toBeLessThan(80);
        }
        expect(NatalChart.houses(Date.UTC(2000, 5, 1), 70, 20, 'placidus').system).toBe('porphyry');
        expect(NatalChart.houses(Date.UTC(2000, 5, 1), 40, 0, 'whole').cusps[0]! % 30).toBe(0);
    });

    it('places longitudes in houses', () => {
        const cusps = Array.from({length: 12}, (_, i) => (350 + i * 30) % 360);

        expect(NatalChart.houseOf(355, cusps)).toBe(1);
        expect(NatalChart.houseOf(21, cusps)).toBe(2);
        expect(NatalChart.houseOf(345, cusps)).toBe(12);
    });

    it('formats degrees, finds motion, aspects and ages', () => {
        expect(NatalChart.format(80.99)).toBe("20°59' Gemini");
        expect(NatalChart.format(29.9999)).toBe("0°00' Taurus");
        expect(NatalChart.motion((ms) => ms / 86400000 * 1.2, 0)).toBeCloseTo(1.2, 6);
        const a = NatalChart.aspects([{id: 'a', longitude: 10}, {id: 'b', longitude: 128}, {id: 'c', longitude: 100}]);

        expect(a.map((x) => `${x.a}-${x.b}:${x.aspect}`)).toEqual(['a-c:square', 'a-b:trine']);
        expect(NatalChart.age(Date.UTC(1984, 1, 11), Date.UTC(2027, 5, 25))).toBe(43);
        expect(NatalChart.age(Date.UTC(1984, 6, 11), Date.UTC(2027, 5, 25))).toBe(42);
        expect(NatalChart.meanNode(Date.UTC(2000, 0, 1, 12))).toBeCloseTo(125.04, 1);
    });
});

describe('TransitWheel', () => {
    beforeAll(() => FakeCanvas.install());

    const make = () => {
        const host = document.createElement('div');

        document.body.appendChild(host);

        return new TransitWheel(host, {birth: {time: Date.UTC(1984, 1, 11, 6, 42), lat: 38.72, lon: -9.14}, time: Date.UTC(2027, 5, 25, 12)});
    };

    it('builds the natal chart and reports a body', () => {
        const w = make();
        const natal = w.getNatal();

        expect(natal.map((n) => n.id)).toContain('asc');
        expect(natal.find((n) => n.id === 'sun')!.gate.gate).toBe(NatalChart.gate(natal.find((n) => n.id === 'sun')!.longitude).gate);

        const venus = w.info('venus')!;

        expect(venus.position).toMatch(/Gemini$/);
        expect(venus.gate.gate).toBe(45);
        expect(venus.next.length).toBe(3);
        expect(venus.next.every((h) => h.body === 'venus' && h.time > w.getTime())).toBe(true);
        w.destroy();
    });

    it('finds hits per year, steps between them and moves the clock', () => {
        const w = make();
        const hits = w.hitsBetween(Date.UTC(2027, 0, 1), Date.UTC(2027, 11, 31));

        expect(hits.length).toBeGreaterThan(50);
        expect(hits.every((h, i) => i === 0 || h.time >= hits[i - 1]!.time)).toBe(true);
        expect(hits.some((h) => h.body === 'moon')).toBe(false);

        const times: number[] = [];

        w.on('time', (e) => times.push(e.time));

        const next = w.step(1)!;

        expect(next.time).toBeGreaterThan(Date.UTC(2027, 5, 25, 12));
        expect(w.getTime()).toBe(next.time);
        w.setSpeed(10).advance(0.5);
        expect(w.getTime()).toBeCloseTo(next.time + 5 * 86400000, -3);
        expect(times.length).toBe(2);

        w.setAspects(['conjunction']);
        expect(w.hitsBetween(Date.UTC(2027, 0, 1), Date.UTC(2027, 11, 31)).every((h) => h.aspect === 'conjunction')).toBe(true);
        expect(w.hitLabel(next)).toContain(TransitWheel.DEFAULT_BODIES.find((b) => b.id === next.body)!.label);
        w.destroy();
    });

    it('selects, clamps to a range and copies inputs', () => {
        const w = make();
        const sel: Array<string | null> = [];

        w.on('select', (s) => sel.push(s?.id ?? null));
        w.select('mars').select('nothing');
        expect(sel).toEqual(['mars', null]);
        w.setRange({from: Date.UTC(2027, 0, 1), to: Date.UTC(2028, 0, 1)});
        w.setTime(Date.UTC(2030, 0, 1));
        expect(w.getTime()).toBe(Date.UTC(2028, 0, 1));

        const b = w.getBirth();

        b.lat = 0;
        expect(w.getBirth().lat).toBe(38.72);
        w.setHouseSystem('equal');
        expect(w.getHouses().system).toBe('equal');
        expect(w.getView()).toBe('angle');
        w.setView('tunnel', 0);
        expect(w.getView()).toBe('tunnel');
        expect(TransitMath.ASPECTS.length).toBe(5);
        w.destroy();
    });
});
