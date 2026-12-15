import { describe, expect, it } from 'vitest';
import { EnergyIso, IsoPt } from '../src/energy/EnergyIso';
import { EnergyModel } from '../src/energy/EnergyModel';
import { SolarRoof } from '../src/energy/SolarRoof';

const battery = {capacity: 10, reserve: 0.2, maxCharge: 5, maxDischarge: 5, efficiency: 1};

describe('EnergyModel curves', () => {
    it('solar is 0 at night, peaks at noon, clouds dim it', () => {
        const o = {peak: 6, sunrise: 6, sunset: 18};

        expect(EnergyModel.solarAt(3, o)).toBe(0);
        expect(EnergyModel.solarAt(12, o)).toBeCloseTo(6);
        expect(EnergyModel.solarAt(9, o)).toBeLessThan(EnergyModel.solarAt(12, o));
        expect(EnergyModel.solarAt(12, {...o, clouds: 0.8})).toBeLessThan(6);
    });

    it('load has an evening peak above the night base', () => {
        expect(EnergyModel.loadAt(19.2)).toBeGreaterThan(EnergyModel.loadAt(3) * 2);
    });

    it('prices by period, wrapping over midnight', () => {
        const t = [{from: 0, to: 24, price: 0.3}, {from: 22, to: 6, price: 0.1}];

        expect(EnergyModel.priceAt(12, t)).toBe(0.3);
        expect(EnergyModel.priceAt(23, t)).toBe(0.1);
        expect(EnergyModel.priceAt(2, t)).toBe(0.1);
    });
});

describe('EnergyModel.dispatch', () => {
    it('surplus charges the battery, the rest is exported', () => {
        const f = EnergyModel.dispatch(8, 1, 0, 0.5, battery, 1 / 12);

        expect(f.battery).toBe(5);
        expect(f.grid).toBeCloseTo(-2);
    });

    it('a full battery sends everything to the grid', () => {
        const f = EnergyModel.dispatch(4, 1, 0, 1, battery, 1 / 12);

        expect(f.battery).toBe(0);
        expect(f.grid).toBeCloseTo(-3);
    });

    it('a deficit comes from the battery down to its reserve, then the grid', () => {
        expect(EnergyModel.dispatch(0, 2, 0, 0.8, battery, 1 / 12)).toMatchObject({battery: -2, grid: 0});
        expect(EnergyModel.dispatch(0, 2, 0, 0.2, battery, 1 / 12)).toMatchObject({battery: 0, grid: 2});
    });

    it('balances: solar + grid = home + ev + battery', () => {
        for (const [s, h, e, soc] of [[3, 1, 2, 0.5], [0.5, 2, 0, 0.3], [9, 0.4, 3.7, 0.99]] as Array<[number, number, number, number]>) {
            const f = EnergyModel.dispatch(s, h, e, soc, battery, 1 / 12);

            expect(f.solar + f.grid).toBeCloseTo(f.home + f.ev + f.battery);
        }
    });
});

describe('EnergyModel.simulate', () => {
    const day = EnergyModel.simulate({solar: {peak: 7, sunrise: 7, sunset: 19}, battery, startSoc: 0.3,
        tariff: [{from: 0, to: 24, price: 0.3}], feedIn: 0.08, ev: {from: 11, to: 14, power: 3, solarOnly: true}});

    it('steps through the day and keeps the charge within bounds', () => {
        expect(day.samples.length).toBe(288);
        expect(day.samples.every((s) => s.soc >= 0 && s.soc <= 1)).toBe(true);
        expect(Math.max(...day.samples.map((s) => s.soc))).toBeGreaterThan(0.9);
    });

    it('totals add up and solar saves money', () => {
        const t = day.totals;

        expect(t.produced).toBeGreaterThan(40);
        expect(t.produced + t.imported + t.discharged).toBeCloseTo(t.consumed + t.exported + t.charged, 6);
        expect(t.savings).toBeGreaterThan(0);
        expect(t.selfSufficiency).toBeGreaterThan(0.5);
        expect(t.peakAt).toBeGreaterThan(12);
        expect(t.peakAt).toBeLessThan(14);
    });

    it('at blends samples, until sums so far', () => {
        const a = EnergyModel.at(day.samples, 12.5)!;

        expect(a.t).toBe(12.5);
        expect(a.solar).toBeGreaterThan(5);
        expect(EnergyModel.until(day, 12).produced).toBeLessThan(day.totals.produced);
        expect(EnergyModel.until(day, 24).produced).toBeCloseTo(day.totals.produced);
    });

    it('time to full and runtime', () => {
        expect(EnergyModel.timeToFull(0.5, 5, battery)).toBeCloseTo(1);
        expect(EnergyModel.timeToFull(0.5, 0, battery)).toBe(Infinity);
        expect(EnergyModel.runtime(0.7, 1, battery)).toBeCloseTo(5);
    });
});

describe('EnergyIso', () => {
    it('projects iso and blends to plan', () => {
        const [x, y] = EnergyIso.project([1, 1, 0], 10);

        expect(x).toBeCloseTo(0);
        expect(y).toBeCloseTo(10);
        const plan = EnergyIso.project([2, 3, 5], 10, 1);

        expect(plan[0]).toBeCloseTo(20);
        expect(plan[1]).toBeCloseTo(30);
        expect(EnergyIso.project([0, 0, 1], 10)[1]).toBeCloseTo(-10);
    });

    it('box faces, panels, along', () => {
        expect(EnergyIso.box(0, 0, 0, 1, 1, 1).map((f) => f.side)).toEqual(['left', 'right', 'top']);
        const ps = EnergyIso.panels([0, 0, 0], [10, 0, 0], [0, 4, 0], 5, 2, 0, 0);

        expect(ps.length).toBe(10);
        expect(ps[0]![2]).toEqual([2, 2, 0]);
        const line: IsoPt[] = [[0, 0], [10, 0], [10, 10]];

        expect(EnergyIso.polylineLength(line)).toBe(20);
        expect(EnergyIso.along(line, 0.75)).toEqual([10, 5]);
    });

    it('colours and the sun', () => {
        expect(EnergyIso.shade('#808080', 1)).toBe('#ffffff');
        expect(EnergyIso.shade('#808080', -1)).toBe('#000000');
        expect(EnergyIso.mix('#000000', '#ffffff', 0.5)).toBe('#808080');
        expect(EnergyIso.sun(3)).toBeNull();
        expect(EnergyIso.sun(13)!.height).toBeCloseTo(1);
    });
});

describe('SolarRoof.plates', () => {
    it('plates do not overlap and go to the right', () => {
        const p = SolarRoof.plates([{cols: 7, rows: 2}, {cols: 4, rows: 2}]);

        expect(p[1]!.x).toBeGreaterThan(p[0]!.x + p[0]!.w);
        expect(EnergyIso.project([p[1]!.x, p[1]!.y, 0])[0]).toBeGreaterThan(EnergyIso.project([p[0]!.x + p[0]!.w, p[0]!.y, 0])[0]);
    });
});
