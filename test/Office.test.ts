import { describe, expect, it } from 'vitest';
import { OfficeLayout } from '../src/office/OfficeLayout';
import { OfficeRoster, OfficeRosterData } from '../src/office/OfficeRoster';
import { OfficePlan } from '../src/office/OfficeTypes';

const plan = (): OfficePlan => ({
    width: 16, depth: 10, entrance: {x: 1, y: 1},
    zones: [{id: 'z1', label: 'One', team: 'eng', color: '#4f8cff', x: 3, y: 2, w: 6, h: 4}],
    desks: OfficeLayout.bench('A', 4, 3.5, 3, {zone: 'z1'}),
    rooms: [{id: 'r1', label: 'Room', kind: 'meeting', x: 11, y: 2, w: 4, h: 5, doors: [{side: 'w', at: 1, width: 1}]}]
});

describe('OfficeLayout', () => {
    it('places the seat behind the facing and turns the parts', () => {
        expect(OfficeLayout.seat({id: 'a', x: 0, y: 0})).toMatchObject({y: -OfficeLayout.SEAT_OFFSET});
        expect(OfficeLayout.seat({id: 'a', x: 0, y: 0, facing: 90}).x).toBeCloseTo(-OfficeLayout.SEAT_OFFSET);

        const turned = OfficeLayout.deskBoxes({id: 'a', x: 0, y: 0, facing: 90});
        const top = turned.find((p) => p.part === 'top')!.box;

        expect(top.x1 - top.x0).toBeCloseTo(OfficeLayout.DESK_D);
        expect(top.y1 - top.y0).toBeCloseTo(OfficeLayout.DESK_W);

        const monitor = turned.find((p) => p.part === 'monitor')!.box;

        expect(monitor.x0).toBeGreaterThan(0); // at the far (+x) edge
    });

    it('builds benches of facing desks', () => {
        const b = OfficeLayout.bench('B', 0, 0, 2);

        expect(b.map((d) => d.id)).toEqual(['B1', 'B2', 'B3', 'B4']);
        expect(b[2]!.facing).toBe(180);
        expect(b[2]!.y).toBeCloseTo(OfficeLayout.DESK_D);
    });

    it('splits walls around doors without overlapping corners', () => {
        const w = OfficeLayout.walls({id: 'r', label: '', x: 0, y: 0, w: 4, h: 3, doors: [{side: 's', at: 1, width: 1}]});
        const south = w.filter((p) => p.box.y0 === 0 && p.box.y1 === OfficeLayout.WALL);

        expect(south.map((p) => [p.box.x0, p.box.x1])).toEqual([[0, 1], [2, 4]]);
        expect(w.length).toBe(5);
        for (const p of w.filter((x) => x.box.x1 - x.box.x0 <= OfficeLayout.WALL + 1e-9)) {
            expect(p.box.y0).toBeGreaterThanOrEqual(OfficeLayout.WALL - 1e-9);
        }
    });

    it('routes around desks and through doors', () => {
        const p = plan();
        const g = OfficeLayout.grid(p);
        const seat = OfficeLayout.seat(p.desks[4]!); // back row, seat on the +y side
        const r = OfficeLayout.route(g, p.entrance, seat);

        expect(r[0]).toEqual(p.entrance);
        expect(r[r.length - 1]).toEqual(seat);
        // no straight hop across a desk top
        for (let i = 2; i < r.length - 1; i++) {
            expect(OfficeLayout.clear(g, r[i - 1]!, r[i]!)).toBe(true);
        }
        expect(OfficeLayout.pathLength(r)).toBeGreaterThan(Math.hypot(seat.x - 1, seat.y - 1));

        const inRoom = OfficeLayout.route(g, p.entrance, {x: 13, y: 6.2});
        const crossing = inRoom.findIndex((q) => q.x > 11.2);

        expect(crossing).toBeGreaterThan(0);
        expect(inRoom[crossing - 1]!.y).toBeGreaterThan(2.5); // enters through the west door (y 3…4)
        expect(inRoom[crossing - 1]!.y).toBeLessThan(4.5);
    });

    it('walks along a polyline', () => {
        const pts = [{x: 0, y: 0}, {x: 3, y: 0}, {x: 3, y: 4}];

        expect(OfficeLayout.pathLength(pts)).toBe(7);
        expect(OfficeLayout.along(pts, 5)).toMatchObject({x: 3, y: 2});
        expect(OfficeLayout.along(pts, 50)).toMatchObject({x: 3, y: 4});
        expect(OfficeLayout.along(pts, 1).heading).toBe(0);
    });

    it('finds desks, zones and rooms under floor points', () => {
        const p = plan();

        expect(OfficeLayout.deskAt(p, {x: p.desks[0]!.x, y: p.desks[0]!.y})).toBe('A1');
        expect(OfficeLayout.zoneAt(p, {x: 4, y: 3})).toBe('z1');
        expect(OfficeLayout.roomAt(p, {x: 12, y: 3})).toBe('r1');
        expect(OfficeLayout.zoneAt(p, {x: 0.5, y: 9})).toBeNull();
    });
});

const roster = (): OfficeRoster => {
    const data: OfficeRosterData = {
        teams: [{id: 'eng', label: 'Engineering', color: '#4f8cff', zone: 'z1'}, {id: 'des', label: 'Design', color: '#e879f9', zone: 'z2'}],
        people: [
            {id: 'ana', name: 'Ana', team: 'eng', desk: 'A1'},
            {id: 'bo', name: 'Bo', team: 'eng', desk: 'A2'},
            {id: 'cy', name: 'Cy', team: 'eng'},
            {id: 'di', name: 'Di', team: 'des'}
        ],
        desks: [{id: 'A1', zone: 'z1'}, {id: 'A2', zone: 'z1'}, {id: 'A3', zone: 'z1', kind: 'hot'}, {id: 'D1', zone: 'z2', kind: 'hot'}],
        leaves: [{id: 'l1', person: 'di', from: '2027-01-12', to: '2027-01-14', kind: 'vacation', status: 'pending'}],
        remote: [{person: 'bo', day: '2027-01-12'}]
    };

    return new OfficeRoster(data);
};

describe('OfficeRoster', () => {
    const day = '2027-01-12';

    it('taps in and out, handing out own desks, then hot desks in the zone', () => {
        const r = roster();

        expect(r.tap('ana', day, 500)).toEqual({kind: 'in', person: 'ana', desk: 'A1'});
        expect(r.tap('cy', day, 510).desk).toBe('A3');
        expect(r.seated(day).get('A3')).toBe('cy');
        expect(r.tap('ana', day, 700)).toEqual({kind: 'out', person: 'ana', desk: 'A1'});
        expect(r.isIn('ana', day)).toBe(false);
        expect(r.status('ana', day)).toBe('office');
        expect(r.tap('nobody', day, 1).kind).toBe('unknown');
    });

    it('falls back to a fixed desk whose owner is not in, and reports a full floor', () => {
        const r = roster();

        r.tap('cy', day, 500);              // A3
        expect(r.tap('di', day, 501).desk).toBe('D1');
        r.tap('ana', day, 502);             // A1
        expect(r.seatFor('bo', day)).toBe('A2');
        r.tap('bo', day, 503);
        expect(r.tap('x', day, 504).kind).toBe('unknown');
        expect(r.utilisation(day)).toEqual({taken: 4, total: 4, share: 1});
    });

    it('moves a person who is in to a desk in the new zone', () => {
        const r = roster();

        r.tap('cy', day, 500);
        const m = r.move('cy', 'des', day)!;

        expect(m).toEqual({person: 'cy', from: 'eng', to: 'des', desk: {from: 'A3', to: 'D1'}});
        expect(r.getPerson('cy')!.team).toBe('des');
        expect(r.move('cy', 'des', day)).toBeNull();

        const own = r.move('ana', 'des', day)!;

        expect(own.desk).toBeNull();
        expect(r.getPerson('ana')!.desk).toBeUndefined(); // own desk was in the old zone
    });

    it('counts attendance and lets approved leave show up', () => {
        const r = roster();
        const days = OfficeRoster.days('2027-01-11', 5);

        expect(days).toEqual(['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15']);
        r.tap('ana', day, 500);
        expect(r.attendance([day])[0]).toEqual({day, office: 1, remote: 1, leave: 0, absent: 2});
        r.approve('l1');
        expect(r.attendance(days).map((c) => c.leave)).toEqual([0, 1, 1, 1, 0]);
        expect(r.attendance([day], 'des')[0]!.leave).toBe(1);
        r.decline('l1');
        expect(r.status('di', day)).toBe('absent');
    });

    it('counts people inside over the day', () => {
        const r = roster();

        r.tap('ana', day, 480);
        r.tap('bo', day, 540);
        r.tap('ana', day, 600);
        expect(r.hourly(day, 450, 630, 60)).toEqual([0, 1, 2, 1]);
        expect(r.hourly(day, 450, 630, 60, 520).slice(2).every(Number.isNaN)).toBe(true);
    });

    it('does day maths in UTC', () => {
        expect(OfficeRoster.monday('2027-01-14')).toBe('2027-01-11');
        expect(OfficeRoster.shift('2027-01-29', 4)).toBe('2027-02-02');
        expect(OfficeRoster.workdays('2027-01-08', '2027-01-12')).toBe(3);
        expect(OfficeRoster.clock(8 * 60 + 5)).toBe('08:05');
    });
});

describe('OfficeLayout diorama parts', () => {
    const room: OfficePlan = {
        width: 10, depth: 6, entrance: {x: 9.5, y: 0.5}, desks: [],
        outerWalls: {height: 2.7},
        props: [{kind: 'rug', x: 5, y: 3, w: 4, h: 3}, {kind: 'sofa', x: 2, y: 5, facing: 180}]
    };
    const inside = (b: {x0: number; x1: number; y0: number; y1: number; z0: number; z1: number}, o: typeof b): boolean =>
        b.x0 >= o.x0 - 1e-9 && b.x1 <= o.x1 + 1e-9 && b.y0 >= o.y0 - 1e-9 && b.y1 <= o.y1 + 1e-9 && b.z0 >= o.z0 - 1e-9 && b.z1 <= o.z1 + 1e-9;

    it('keeps every prop part inside the prop box', () => {
        for (const kind of ['plant', 'sofa', 'lamp', 'shelf', 'pouf', 'coffee', 'meeting', 'printer', 'table'] as const) {
            const p = {kind, x: 3, y: 3};
            const box = OfficeLayout.propBox(p);
            const parts = OfficeLayout.propParts(p);

            expect(parts.length).toBeGreaterThan(0);
            for (const part of parts) {
                // leaves spread past the pot's footprint on purpose (the footprint is what blocks walking)
                const outer = part.shape === 'leaves' ? {...box, x0: -1e9, x1: 1e9, y0: -1e9, y1: 1e9} : box;

                expect(inside(part.box, outer), `${kind} ${part.role}`).toBe(true);
            }
        }
    });

    it('gives plants leaves, sofas cushions and meeting tables chairs', () => {
        expect(OfficeLayout.propParts({kind: 'plant', x: 1, y: 1}).some((p) => p.shape === 'leaves')).toBe(true);
        expect(OfficeLayout.propParts({kind: 'sofa', x: 1, y: 1}).some((p) => p.role === 'cushion')).toBe(true);
        expect(OfficeLayout.propParts({kind: 'meeting', x: 3, y: 3, w: 2.6, h: 1}).filter((p) => p.role === 'seat').length).toBeGreaterThan(2);
        expect(OfficeLayout.propParts({kind: 'rug', x: 1, y: 1}).every((p) => p.shape === 'rug')).toBe(true);
    });

    it('sizes a meeting table with room for its chairs and turns a facing prop', () => {
        const m = OfficeLayout.propBox({kind: 'meeting', x: 3, y: 3, w: 2.6, h: 1});

        expect(m.x1 - m.x0).toBeGreaterThan(2.6);
        expect(m.y1 - m.y0).toBeGreaterThan(1);
        const a = OfficeLayout.propBox({kind: 'shelf', x: 0, y: 0});
        const b = OfficeLayout.propBox({kind: 'shelf', x: 0, y: 0, facing: 90});

        expect(a.x1 - a.x0).toBeCloseTo(b.y1 - b.y0);
    });

    it('places outer walls outside the floor and draws only the far ones', () => {
        const n = OfficeLayout.outerWall(room, 'n'), w = OfficeLayout.outerWall(room, 'w');

        expect(n.y0).toBeGreaterThanOrEqual(room.depth - 1e-9);
        expect(w.x1).toBeLessThanOrEqual(1e-9);
        expect(n.z1).toBeCloseTo(2.7);
        const eye = {x: -20, y: -20};

        expect(OfficeLayout.wallFacesEye(room, 'n', eye)).toBe(true);
        expect(OfficeLayout.wallFacesEye(room, 'e', eye)).toBe(true);
        expect(OfficeLayout.wallFacesEye(room, 's', eye)).toBe(false);
        expect(OfficeLayout.wallFacesEye(room, 'w', eye)).toBe(false);
    });

    it('lets people walk over rugs but not through sofas', () => {
        const g = OfficeLayout.grid(room);
        const at = (x: number, y: number): number => g.blocked[Math.floor(y / g.cell) * g.cols + Math.floor(x / g.cell)] ?? -1;

        expect(at(5, 3)).toBe(0);
        expect(at(2, 5)).toBe(1);
    });
});
