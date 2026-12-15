// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { FakeCanvas } from './support/FakeCanvas';
import { NoteCosmos } from '../src/chart/NoteCosmos';
import { CosmosData, NoteCosmosLayout } from '../src/chart/NoteCosmosLayout';

const data = (): CosmosData => ({
    core: {label: 'Vault'},
    topics: [{id: 'a', label: 'A'}, {id: 'b', label: 'B'}, {id: 'c', label: 'C'}],
    notes: [
        {id: 'a1', title: 'a1', topic: 'a', tags: ['x', 'y'], created: 10},
        {id: 'a2', title: 'a2', topic: 'a', tags: ['x'], created: 20},
        {id: 'a3', title: 'a3', topic: 'a', tags: ['z'], created: 30},
        {id: 'b1', title: 'b1', topic: 'b', tags: ['x', 'y'], created: 40},
        {id: 'c1', title: 'c1', topic: 'c', tags: [], created: 50},
        {id: 'i1', title: 'i1', topic: null, tags: ['y'], created: 60}
    ],
    links: [{from: 'a1', to: 'a2'}, {from: 'a2', to: 'a1'}, {from: 'a2', to: 'b1'}, {from: 'a1', to: 'a1'}, {from: 'a1', to: 'nope'}]
});

describe('NoteCosmosLayout', () => {
    it('topic homes sit inside the sphere, poles trimmed, deterministic', () => {
        const h = NoteCosmosLayout.topicHomes(30, 200, 3);

        expect(h).toHaveLength(30);
        for (const p of h) {
            const r = Math.hypot(...p);

            expect(r).toBeGreaterThanOrEqual(99.9);
            expect(r).toBeLessThanOrEqual(200.1);
            expect(Math.abs(p[2]) / r).toBeLessThanOrEqual(0.83);
        }
        expect(NoteCosmosLayout.topicHomes(30, 200, 3)).toEqual(h);
        // a heavy topic sits further out than the same slot light
        expect(Math.hypot(...NoteCosmosLayout.topicHomes(5, 200, 1, [1, 1, 1, 1, 1])[2]!))
            .toBeGreaterThan(Math.hypot(...NoteCosmosLayout.topicHomes(5, 200, 1, [0, 0, 0, 0, 0])[2]!));
    });

    it('spin: inner points turn faster, rotation keeps the radius', () => {
        expect(NoteCosmosLayout.spinAngle([200, 0, 0], 10)).toBeCloseTo(10);
        expect(NoteCosmosLayout.spinAngle([100, 0, 0], 10)).toBeGreaterThan(10);
        expect(NoteCosmosLayout.spinAngle([0, 0, 50], 10)).toBeCloseTo(80);
        const q = NoteCosmosLayout.rotateZ([3, 4, 5], 90);

        expect(q[0]).toBeCloseTo(-4);
        expect(q[1]).toBeCloseTo(3);
        expect(q[2]).toBe(5);
    });

    it('brush: bristles within length and cone, deterministic', () => {
        const hub: [number, number, number] = [100, 0, 0];
        const b = NoteCosmosLayout.brush(60, hub, 50, 'x', 28);

        expect(b).toHaveLength(60);
        expect(NoteCosmosLayout.brush(60, hub, 50, 'x', 28)).toEqual(b);
        const lens = b.map((p) => Math.hypot(...p));

        expect(Math.min(...lens)).toBeGreaterThanOrEqual(50 * 0.35 - 1e-9);
        expect(Math.max(...lens)).toBeLessThanOrEqual(50 + 1e-9);
        // all bristles within 2 × 28° of each other (one cone)
        const u = b.map((p) => NoteCosmosLayout.norm(p));
        const minDot = Math.min(...u.flatMap((a) => u.map((c) => a[0] * c[0] + a[1] * c[1] + a[2] * c[2])));

        expect(minDot).toBeGreaterThan(Math.cos((56 * Math.PI) / 180) - 1e-9);
        expect(NoteCosmosLayout.brushLength(100)).toBeGreaterThan(NoteCosmosLayout.brushLength(4));
    });

    it('the inbox field is a flat disc', () => {
        expect(NoteCosmosLayout.field(9, 50, -20).every((p) => p[2] === -20 && Math.hypot(p[0], p[1]) <= 50)).toBe(true);
    });

    it('adjacency drops self-links, unknown ids and duplicates', () => {
        const d = data();
        const adj = NoteCosmosLayout.adjacency(d.notes, d.links);

        expect([...adj.get('a1')!]).toEqual(['a2']);
        expect([...adj.get('a2')!].sort()).toEqual(['a1', 'b1']);
        expect(adj.get('i1')!.size).toBe(0);
    });

    it('stats per topic', () => {
        const s = NoteCosmosLayout.stats(data());

        expect(s.get('a')).toEqual({notes: 3, unlinked: 1, links: 2, cross: 1});
        expect(s.get('b')).toEqual({notes: 1, unlinked: 0, links: 1, cross: 1});
        expect(s.get('c')).toEqual({notes: 1, unlinked: 1, links: 0, cross: 0});
    });

    it('suggests by shared tags, same topic first, skips linked notes', () => {
        const sg = NoteCosmosLayout.suggest('a1', data());

        // b1: same tags + a shared neighbour (a2); i1: one tag of two
        expect(sg.map((x) => x.id)).toEqual(['b1', 'i1']);
        expect(sg[0]!.score).toBeCloseTo(1.1);
        expect(sg[1]!.shared).toEqual(['y']);
        const s3 = NoteCosmosLayout.suggest('a3', data());

        expect(s3).toEqual([]);
        const sb = NoteCosmosLayout.suggest('b1', data(), 5);

        expect(sb[0]!.id).toBe('a1');
        expect(sb[0]!.shared).toEqual(['x', 'y']);
    });

    it('zoom level and hash', () => {
        expect(NoteCosmosLayout.level(100, 1000)).toBe('near');
        expect(NoteCosmosLayout.level(1000, 1000)).toBe('mid');
        expect(NoteCosmosLayout.level(2000, 1000)).toBe('far');
        expect(NoteCosmosLayout.hash('abc')).toBe(NoteCosmosLayout.hash('abc'));
        expect(NoteCosmosLayout.hash('abc')).toBeGreaterThanOrEqual(0);
        expect(NoteCosmosLayout.hash('abc')).toBeLessThan(1);
    });
});

describe('NoteCosmos', () => {
    beforeAll(() => FakeCanvas.install());

    it('copies data, filters by time, selects and focuses', () => {
        const host = document.createElement('div');
        const input = data();
        const c = new NoteCosmos(host, {data: input, autoRotate: 0});
        const seen: Array<string | null> = [];

        input.notes[0]!.title = 'changed';
        expect(c.getData().notes[0]!.title).toBe('a1');
        expect(c.visibleCount()).toBe(6);
        c.setTime(35);
        expect(c.visibleCount()).toBe(3);
        expect(c.timeRange()).toEqual({min: 10, max: 60});
        c.setTime(null);
        c.on('select', (e) => seen.push(e.id));
        c.select('a1').select('a1').select(null);
        expect(seen).toEqual(['a1', null]);
        expect(c.getStats('a')!.unlinked).toBe(1);
        expect(c.suggest('b1')[0]!.id).toBe('a1');
        c.focus('b');
        expect(c.getFocus()).toBe('b');
        c.focus('zzz');
        expect(c.getFocus()).toBe('b');
        c.resetView(0);
        expect(c.getFocus()).toBeNull();
        c.setMode('links').setLocked(true).setPaused(true);
        expect([c.mode, c.locked, c.paused]).toEqual(['links', true, true]);
        c.advance(5).highlight(['a']).highlight(null);
        c.destroy();
        expect(host.children.length).toBe(0);
    });

    it('setData keeps a still existing selection', () => {
        const host = document.createElement('div');
        const c = new NoteCosmos(host, {data: data()});

        c.select('b1');
        c.setData({...data(), links: []});
        expect(c.getSelection()).toBe('b1');
        expect(c.getStats('a')!.unlinked).toBe(3);
        c.setData({...data(), notes: data().notes.filter((n) => n.id !== 'b1')});
        expect(c.getSelection()).toBeNull();
        c.destroy();
    });
});
