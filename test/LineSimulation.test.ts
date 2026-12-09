import { describe, expect, it } from 'vitest';
import { LineSimulation } from '../src/iso';
import type { LineLinkSpec, LineStationSpec } from '../src/iso';

const stations: LineStationSpec[] = [
    {id: 'src', kind: 'source', stock: 4},
    {id: 'm', cycle: 5},
    {id: 'buf', kind: 'buffer', capacity: 10},
    {id: 'sink', kind: 'sink', capacity: 10}
];
const links: LineLinkSpec[] = [
    {id: 'a', from: 'src', to: 'm', travel: 2},
    {id: 'b', from: 'm', to: 'buf', travel: 3},
    {id: 'c', from: 'buf', to: 'sink', travel: 4, mode: 'shuttle'}
];

describe('LineSimulation', () => {
    it('moves every lot from source to sink and keeps time accounts', () => {
        const sim = new LineSimulation(stations, links);
        const ends: number[] = [];

        sim.on('jobEnd', ({station}) => ends.push(station.done));
        sim.run(200);

        expect(sim.time).toBeCloseTo(200);
        expect(sim.station('src')!.out).toBe(0);
        expect(sim.station('sink')!.in).toBe(4);
        expect(ends).toEqual([1, 2, 3, 4]);

        const m = sim.station('m')!;

        expect(m.done).toBe(4);
        expect(m.runTime).toBeCloseTo(4 * 5, 0);
        expect(m.runTime + m.downTime + m.idleTime).toBeCloseTo(200);
        expect(sim.shuttles()[0]!.phase).toBe('wait');
    });

    it('never overfills a station: machines hold capacity lots incl. those on the way', () => {
        const sim = new LineSimulation([{id: 'src', kind: 'source', stock: 20}, {id: 'm', cycle: 100}], [{id: 'a', from: 'src', to: 'm', travel: 1}]);

        sim.run(50);
        const m = sim.station('m')!;

        expect(m.in + sim.coming('m') + (m.job ? 1 : 0)).toBe(3);   // capacity 2 waiting + one in work
        expect(sim.accepts('m')).toBe(false);
        expect(sim.station('src')!.out).toBe(17);
    });

    it('spaces lots on a flow link and caps the slots', () => {
        const sim = new LineSimulation([{id: 's', kind: 'source', stock: 20}, {id: 'b', kind: 'buffer', capacity: 99}],
            [{id: 'a', from: 's', to: 'b', travel: 10, slots: 2, spacing: 3}]);

        sim.step(0.5);
        expect(sim.units()).toHaveLength(1);
        sim.run(2);
        expect(sim.units()).toHaveLength(1);   // spacing not reached
        sim.run(1.5);
        expect(sim.units()).toHaveLength(2);
        sim.run(3);
        expect(sim.units()).toHaveLength(2);   // slots full
    });

    it('fails, waits for the repair, emits events and holds', () => {
        const sim = new LineSimulation([{id: 's', kind: 'source', stock: 50}, {id: 'm', cycle: 2}, {id: 'k', kind: 'sink', capacity: 99}],
            [{id: 'a', from: 's', to: 'm', travel: 1}, {id: 'b', from: 'm', to: 'k', travel: 1}],
            {repairTime: () => 10, reason: () => 'jam'});
        const log: string[] = [];

        sim.on('fail', ({station, reason}) => log.push(`fail ${station.id} ${reason}`))
            .on('repaired', ({stopped}) => log.push(`repaired ${Math.round(stopped)}`));
        sim.run(10);
        expect(sim.fail('m')).toBe(true);
        expect(sim.fail('m')).toBe(false);
        expect(sim.fail('s')).toBe(false);
        expect(sim.faults()).toEqual(['m']);

        const done = sim.station('m')!.done;

        sim.run(30);   // no repair started: stays down
        expect(sim.station('m')!.done).toBe(done);
        sim.repair('m').run(10.5);
        expect(sim.faults()).toEqual([]);
        expect(log).toEqual(['fail m jam', 'repaired 40']);
        expect(sim.station('m')!.downTime).toBeCloseTo(40, 0);

        let hold = true;
        const held = new LineSimulation([{id: 's', kind: 'source', stock: 5}, {id: 'm', cycle: 1}], [{id: 'a', from: 's', to: 'm', travel: 1}],
            {hold: () => hold});

        held.run(10);
        expect(held.station('m')!.done).toBe(0);
        hold = false;
        held.run(10);
        expect(held.station('m')!.done).toBeGreaterThan(0);
    });

    it('fails at random by mtbf (seeded, repeatable), auto-repairs', () => {
        const make = () => new LineSimulation([{id: 's', kind: 'source', stock: 1e6}, {id: 'm', cycle: 1, mtbf: 20}, {id: 'k', kind: 'sink', capacity: 1e9}],
            [{id: 'a', from: 's', to: 'm', travel: 1}, {id: 'b', from: 'm', to: 'k', travel: 1}], {autoRepair: true});
        const one = make().run(2000), two = make().run(2000);
        const m = one.station('m')!;

        expect(m.downTime).toBeGreaterThan(200);
        expect(m.done).toBeGreaterThan(300);
        expect(two.station('m')!.done).toBe(m.done);
    });

    it('takes host loads, the accepts hook and new travel times; returns copies', () => {
        let open = false;
        const sim = new LineSimulation(stations, links, {accepts: (s) => s.id !== 'm' || open, unitData: () => '#f00'});

        sim.run(5);
        expect(sim.station('src')!.out).toBe(4);
        open = true;
        sim.step(0.25);
        expect(sim.units()[0]!.data).toBe('#f00');
        sim.setTravel('a', 8);
        expect(sim.units()[0]!.duration).toBe(8);
        sim.setLoad('src', {out: 9});
        expect(sim.station('src')!.out).toBe(9);
        sim.station('src')!.out = 0;
        expect(sim.station('src')!.out).toBe(9);
    });
});
