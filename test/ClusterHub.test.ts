// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { ClusterHub, ClusterHubData } from '../src/chart/ClusterHub';
import { ClusterHubLayout } from '../src/chart/ClusterHubLayout';
import { FakeCanvas } from './support/FakeCanvas';

describe('ClusterHubLayout.pack', () => {
    it('returns the requested count of distinct lattice points outside the hole', () => {
        const pts = ClusterHubLayout.pack(40, 1, 0, 13, 20);
        expect(pts).toHaveLength(40);
        const keys = new Set(pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`));
        expect(keys.size).toBe(40);
        for (const p of pts) {
            expect(Math.hypot(p.x, p.y)).toBeGreaterThanOrEqual(20);
        }
    });

    it('keeps away from the hub side (crescent)', () => {
        // Hub to the right (+x): most members should sit on the left half.
        const pts = ClusterHubLayout.pack(30, 1, 0, 13, 20, 0.6);
        const left = pts.filter((p) => p.x < 0).length;
        expect(left).toBeGreaterThan(pts.length * 0.6);
        // Without lean the cluster is about round.
        const round = ClusterHubLayout.pack(30, 1, 0, 13, 20, 0);
        const roundLeft = round.filter((p) => p.x < 0).length;
        expect(Math.abs(roundLeft - (round.length - roundLeft))).toBeLessThan(8);
    });

    it('handles zero and large counts', () => {
        expect(ClusterHubLayout.pack(0, 0, 1)).toEqual([]);
        expect(ClusterHubLayout.pack(400, 0, 1)).toHaveLength(400);
    });
});

describe('ClusterHubLayout.place', () => {
    const groups = ['a', 'b', 'c', 'd'];
    const members = new Map(groups.map((g, i) => [g, Array.from({length: 5 + (i * 6)}, (_, k) => `${g}${k}`)]));

    it('puts the first group on top and goes clockwise', () => {
        const pl = ClusterHubLayout.place(groups, members, {aspect: 1.5});
        const [a, b, c, d] = pl.groups;
        expect(a!.y).toBeLessThan(0);
        expect(Math.abs(a!.x)).toBeLessThan(1e-6);
        expect(b!.x).toBeGreaterThan(0);
        expect(c!.y).toBeGreaterThan(0);
        expect(d!.x).toBeLessThan(0);
        // Unit vector towards the hub.
        expect(a!.hy).toBeCloseTo(1, 6);
        expect(pl.items.size).toBe(5 + 11 + 17 + 23);
    });

    it('keeps groups apart', () => {
        const pl = ClusterHubLayout.place(groups, members);
        for (let i = 0; i < pl.groups.length; i++) {
            for (let j = i + 1; j < pl.groups.length; j++) {
                const p = pl.groups[i]!;
                const q = pl.groups[j]!;
                expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(p.radius + q.radius);
            }
        }
    });

    it('centres a single group on the hub', () => {
        const pl = ClusterHubLayout.place(['solo'], new Map([['solo', ['x', 'y']]]));
        expect(pl.groups[0]!.x).toBe(0);
        expect(pl.groups[0]!.y).toBe(0);
    });
});

describe('ClusterHubLayout curves', () => {
    it('starts at the item and ends on the hub rim', () => {
        const c = ClusterHubLayout.curve({x: 210, y: 20}, {x: 200, y: 0}, 30);
        expect(ClusterHubLayout.along(c, 0)).toEqual({x: 210, y: 20});
        const end = ClusterHubLayout.along(c, 1);
        expect(Math.hypot(end.x, end.y)).toBeCloseTo(30, 6);
        expect(ClusterHubLayout.distance(c, {x: 210, y: 20})).toBeCloseTo(0, 6);
        expect(ClusterHubLayout.distance(c, {x: 0, y: 300})).toBeGreaterThan(100);
    });

    it('eases from 0 to 1', () => {
        expect(ClusterHubLayout.ease(-1)).toBe(0);
        expect(ClusterHubLayout.ease(0.5)).toBeCloseTo(0.5, 6);
        expect(ClusterHubLayout.ease(2)).toBe(1);
    });
});

describe('ClusterHub', () => {
    beforeAll(() => {
        FakeCanvas.install();
    });

    const data = (): ClusterHubData => ({
        hub: {label: 'Vault', sublabel: '12 assets'},
        groups: [{id: 'a', label: 'Alpha'}, {id: 'b', label: 'Beta'}],
        categories: [{id: 'low', label: 'Low', color: '#2fb38f'}, {id: 'high', label: 'High', color: '#ff7a5c'}],
        items: [
            {id: 'a1', group: 'a', category: 'low', link: true},
            {id: 'a2', group: 'a', category: 'high'},
            {id: 'b1', group: 'b', category: 'high', link: true, outline: '#8b7bff'},
            {id: 'b2', group: 'b', hollow: true, color: '#ff0000'}
        ]
    });

    const make = (): ClusterHub => {
        const host = document.createElement('div');
        document.body.appendChild(host);

        return new ClusterHub(host, {data: data(), motion: 'reduced'});
    };

    it('copies data in and out', () => {
        const d = data();
        const hub = make().setData(d);
        d.items[0]!.group = 'b';
        expect(hub.getItem('a1')!.group).toBe('a');
        const out = hub.getData();
        out.items.length = 0;
        expect(hub.getData().items).toHaveLength(4);
    });

    it('colours by item, then category, then default', () => {
        const hub = make();
        expect(hub.colorOf(hub.getItem('b2')!)).toBe('#ff0000');
        expect(hub.colorOf(hub.getItem('a1')!)).toBe('#2fb38f');
        expect(hub.colorOf({id: 'x', group: 'a'})).toBe(ClusterHub.DARK.dot);
    });

    it('selects, emits and clears when the item goes away', () => {
        const hub = make();
        const seen: Array<string | null> = [];
        hub.on('select', (e) => seen.push(e.id));
        hub.select('b1');
        hub.select('nope');
        expect(seen).toEqual(['b1', null]);
        hub.select('a2');
        const d = data();
        d.items = d.items.filter((i) => i.id !== 'a2');
        hub.setData(d, {animate: false});
        expect(hub.getSelection()).toBeNull();
    });

    it('moves an item to another group on update', () => {
        const hub = make();
        hub.updateItem('a2', {group: 'b'}, {animate: false});
        expect(hub.getItem('a2')!.group).toBe('b');
        expect(hub.itemPoint('a2')).not.toBeNull();
        expect(hub.groupPoint('b')).not.toBeNull();
        expect(hub.groupPoint('zzz')).toBeNull();
    });

    it('keeps highlight copies and off() is chainable', () => {
        const hub = make();
        const ids = ['a1'];
        hub.highlight(ids);
        ids.push('b1');
        expect(hub.getHighlight()).toEqual(['a1']);
        hub.highlight(null);
        expect(hub.getHighlight()).toBeNull();
        const fn = (): void => undefined;
        expect(hub.on('hubClick', fn).off('hubClick', fn)).toBe(hub);
    });

    it('re-lays out on setShape', () => {
        const hub = make();
        const before = hub.itemPoint('a1');
        hub.setShape({aspect: 0.8, lean: 0});
        expect(hub.itemPoint('a1')).not.toEqual(before);
    });

    it('ignores pulses on unlinked items and under reduced motion', () => {
        const hub = make();
        expect(hub.reducedMotion).toBe(true);
        expect(() => hub.pulse('a2').pulse('a1').advance(2)).not.toThrow();
        hub.setPaused(true);
        expect(hub.paused).toBe(true);
        hub.destroy();
    });
});
