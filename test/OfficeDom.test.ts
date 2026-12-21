// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { FakeCanvas } from './support/FakeCanvas';
import { OfficeFloor } from '../src/office/OfficeFloor';
import { OfficeLayout } from '../src/office/OfficeLayout';

const occ = {id: 'ana', name: 'Ana Berg', color: '#4f8cff', sub: 'Engineering'};

const make = (): OfficeFloor => {
    const host = document.createElement('div');

    document.body.appendChild(host);

    return new OfficeFloor(host, {plan: {width: 12, depth: 8, entrance: {x: 1, y: 1}, desks: OfficeLayout.bench('A', 3, 3, 2, {zone: 'z'}),
        zones: [{id: 'z', label: 'Zone', team: 'eng', color: '#4f8cff', x: 2, y: 2, w: 5, h: 3}]}});
};

describe('OfficeFloor', () => {
    beforeAll(() => FakeCanvas.install());

    it('seats, walks and frees desks', async () => {
        const f = make();
        const arrived: string[] = [];

        f.on('arrive', (a) => arrived.push(`${a.id}@${a.desk}`));
        f.setOccupant('A1', occ, {animate: true});
        expect(f.deskOf('ana')).toBe('A1');
        expect(f.getOccupant('nope')).toBeNull();

        const done = f.walk(occ, {from: 'A1', to: 'A4'});

        expect(f.walking).toBe(true);
        expect(f.deskOf('ana')).toBeNull(); // vacated as the walk starts
        f.advance(60);
        await done;
        expect(f.walking).toBe(false);
        expect(f.deskOf('ana')).toBe('A4');
        expect(arrived).toEqual(['ana@A4']);
        f.setOccupant('A4', null);
        expect(f.deskOf('ana')).toBeNull();
        f.destroy();
    });

    it('selects, highlights and keeps getters as copies', () => {
        const f = make();
        const sel: Array<string | null> = [];

        f.on('select', (s) => sel.push(s));
        f.select('A2').select('A2').select('missing').select(null);
        expect(sel).toEqual(['A2', null]);
        f.highlight(['eng']).highlight(null);

        const p = f.getPlan();

        p.desks.pop();
        expect(f.getPlan().desks.length).toBe(4);
        expect(OfficeFloor.initials('ana maria berg')).toBe('AB');
        expect(f.getRoute({x: 1, y: 1}, {x: 10, y: 6}).length).toBeGreaterThanOrEqual(2);
        f.setTheme('light');
        f.destroy();
    });
});
