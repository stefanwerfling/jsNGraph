// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { RecordAtlas } from '../src/chart/RecordAtlas';
import { RecordAtlasData, RecordAtlasLayout } from '../src/chart/RecordAtlasLayout';
import { FakeCanvas } from './support/FakeCanvas';

beforeAll(() => {
    FakeCanvas.install();
    const g = globalThis as unknown as {ResizeObserver?: unknown};
    g.ResizeObserver ??= class { public observe(): void { /* */ } public disconnect(): void { /* */ } };
});

const data = (): RecordAtlasData => ({
    clusters: [
        {id: 'life', label: 'Life', color: '#c46a12', groups: [{id: 'church', label: 'Church'}, {id: 'civil', label: 'Civil'}]},
        {id: 'war', label: 'War', color: '#a8352f', groups: [{id: 'draft', label: 'Draft'}]}
    ],
    records: [
        {id: 'metric', group: 'church', label: 'Parish register', from: 1722, to: 1922, holders: ['archive', 'online'], status: 'free'},
        {id: 'confess', group: 'church', label: 'Confession list', from: 1690, to: 1917, holders: ['archive'], status: 'ask'},
        {id: 'zags', group: 'civil', label: 'Civil record', from: 1918, to: 2026, holders: ['registry'], status: 'kin'},
        {id: 'recruit', group: 'draft', label: 'Recruit list', from: 1705, to: 1874, holders: ['archive'], status: 'ask'}
    ],
    holderGroups: [{id: 'state', label: 'State'}, {id: 'web', label: 'Web'}],
    holders: [{id: 'archive', group: 'state', label: 'Regional archive'}, {id: 'registry', group: 'state', label: 'Registry office'},
        {id: 'online', group: 'web', label: 'FamilySearch'}],
    statuses: [{id: 'free', label: 'Free', color: 'green'}, {id: 'ask', label: 'Ask', color: 'blue'}, {id: 'kin', label: 'Kin', color: 'violet'}],
    range: [1500, 2026]
});

describe('RecordAtlasLayout', () => {
    it('packs in order, fills the box and keeps the aspect near the wish', () => {
        const r = {x: 0, y: 0, w: 300, h: 100};
        const boxes = RecordAtlasLayout.pack([5, 3, 2, 2], r, 1.5);
        const area = boxes.reduce((a, b) => a + b.w * b.h, 0);

        expect(area).toBeCloseTo(30000, 3);
        expect(boxes[0]!.w * boxes[0]!.h).toBeCloseTo(30000 * 5 / 12, 3);
        for (const b of boxes) {
            expect(b.x).toBeGreaterThanOrEqual(-1e-9);
            expect(b.x + b.w).toBeLessThanOrEqual(300 + 1e-9);
        }
        // many items fall back to runs of about √n and still tile the box
        const many = RecordAtlasLayout.pack(Array.from({length: 20}, () => 1), r, 1);

        expect(many.reduce((a, b) => a + b.w * b.h, 0)).toBeCloseTo(30000, 3);
    });

    it('grids cards with the aspect inside the limits', () => {
        const cards = RecordAtlasLayout.grid(7, {x: 0, y: 0, w: 200, h: 100}, 1.28, 1.62, 2);

        expect(cards).toHaveLength(7);
        for (const c of cards) {
            expect(c.w / c.h).toBeGreaterThanOrEqual(1.28 - 1e-9);
            expect(c.w / c.h).toBeLessThanOrEqual(1.62 + 1e-9);
            expect(c.x + c.w).toBeLessThanOrEqual(200 + 1e-9);
            expect(c.y + c.h).toBeLessThanOrEqual(100 + 1e-9);
        }
    });

    it('stretches the time axis where records are alive', () => {
        const axis = RecordAtlasLayout.axis(data().records, 1500, 2026);

        expect(axis).toHaveLength(2026 - 1500 + 2);
        expect(axis[0]).toBe(0);
        expect(axis[axis.length - 1]).toBe(1);
        const width = (y: number): number => axis[y - 1500 + 1]! - axis[y - 1500]!;

        expect(width(1800)).toBeGreaterThan(width(1600));
        expect(RecordAtlasLayout.yearAt(axis, 1500, RecordAtlasLayout.yearFraction(axis, 1500, 1897.5))).toBe(1897);
        const ticks = RecordAtlasLayout.ticks(axis, 1500, 2026, 1000, 40);

        expect(ticks[0]).toBe(1500);
        ticks.slice(1).forEach((t, i) => expect((RecordAtlasLayout.yearFraction(axis, 1500, t) - RecordAtlasLayout.yearFraction(axis, 1500, ticks[i]!)) * 1000).toBeGreaterThanOrEqual(40 - 1e-6));
    });

    it('places every record, holder and bar inside its band', () => {
        const p = RecordAtlasLayout.place(data(), 1200, 800);

        for (const r of data().records) {
            const card = p.records.get(r.id)!, bar = p.bars.get(r.id)!;

            expect(RecordAtlasLayout.inside(p.bands.what, card.x + card.w / 2, card.y + card.h / 2)).toBe(true);
            expect(bar.y).toBeGreaterThanOrEqual(p.timeTop - 1e-9);
            expect(bar.y + bar.h).toBeLessThanOrEqual(p.bands.when.y + p.bands.when.h + 1e-6);
        }
        for (const h of data().holders) {
            const c = p.holders.get(h.id)!;

            expect(RecordAtlasLayout.inside(p.bands.where, c.x + c.w / 2, c.y + c.h / 2)).toBe(true);
        }
        // bars of a cluster sorted by start inside its lane
        expect(p.bars.get('confess')!.y).toBeLessThan(p.bars.get('metric')!.y);
    });
});

describe('RecordAtlas', () => {
    const made: RecordAtlas[] = [];
    afterEach(() => made.splice(0).forEach((a) => a.destroy()));

    it('filters, selects and keeps getters as copies', () => {
        const host = document.body.appendChild(document.createElement('div'));
        const atlas = new RecordAtlas(host, {data: data()});
        const years: Array<number | null> = [];
        const selected: string[] = [];

        made.push(atlas);
        atlas.on('yearChange', (e) => years.push(e.year)).on('select', (s) => selected.push(s?.id ?? '-'));
        expect(atlas.getVisible()).toHaveLength(4);
        atlas.setYear(1900);
        expect(atlas.getVisible().sort()).toEqual(['confess', 'metric']);
        atlas.setFilter((r) => r.status === 'free');
        expect(atlas.getVisible()).toEqual(['metric']);
        atlas.setFilter(null).setYear(null);
        expect(years).toEqual([1900, null]);
        atlas.select('archive');
        expect(atlas.getSelection()).toEqual({kind: 'holder', id: 'archive'});
        atlas.select('nope');
        expect(atlas.getSelection()).toBeNull();
        expect(selected).toEqual(['archive', '-']);
        const d = atlas.getData();

        (d.records as unknown[]).length = 0;
        expect(atlas.getData().records).toHaveLength(4);
        atlas.select('metric').setData({...data(), records: data().records.filter((r) => r.id !== 'metric')});
        expect(atlas.getSelection()).toBeNull();
        expect(atlas.zoom).toBe(1);
        atlas.resetView(0).zoomBy(2).highlight(['zags']).setColors('dark');
    });
});
