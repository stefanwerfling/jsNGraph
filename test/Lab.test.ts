import { describe, expect, it } from 'vitest';
import { LabLayout, LabPoint } from '../src/lab/LabLayout';
import { LabIcons } from '../src/lab/LabIcons';
import { LabMap } from '../src/lab/LabMap';

describe('LabLayout basics', () => {
    it('line width grows with speed', () => {
        expect(LabLayout.width(10000)).toBeGreaterThan(LabLayout.width(2500));
        expect(LabLayout.width(2500)).toBeGreaterThan(LabLayout.width(1000));
        expect(LabLayout.width(1000)).toBeGreaterThan(LabLayout.width(100));
        expect(LabLayout.width(undefined)).toBeGreaterThan(0);
    });

    it('speed labels', () => {
        expect(LabLayout.speedLabel(2500)).toBe('2.5G');
        expect(LabLayout.speedLabel(10000)).toBe('10G');
        expect(LabLayout.speedLabel(600)).toBe('600M');
    });

    it('tiers = longest path, fixed tiers win, cycles terminate', () => {
        const links = [
            {id: 'a', from: {node: 'net'}, to: {node: 'fw'}},
            {id: 'b', from: {node: 'fw'}, to: {node: 'sw'}},
            {id: 'c', from: {node: 'sw'}, to: {node: 'srv'}},
            {id: 'd', from: {node: 'net'}, to: {node: 'srv'}},
            {id: 'e', from: {node: 'srv'}, to: {node: 'fw'}}
        ];
        const t = LabLayout.tiers(['net', 'fw', 'sw', 'srv', 'lone'], links, new Map([['lone', 2]]));

        expect(t.get('net')).toBe(0);
        expect(t.get('lone')).toBe(2);
        expect(t.get('sw')!).toBeGreaterThan(t.get('fw')!);
        expect(t.get('srv')!).toBeGreaterThan(t.get('sw')!);
    });

    it('simplify drops duplicates and collinear points', () => {
        expect(LabLayout.simplify([[0, 0], [0, 0], [0, 5], [0, 10], [5, 10]])).toEqual([[0, 0], [0, 10], [5, 10]]);
    });

    it('path rounds corners and labelAt finds the last vertical leg', () => {
        const pts: LabPoint[] = [[0, 0], [0, 20], [40, 20], [40, 60]];

        expect(LabLayout.path(pts, 8)).toMatch(/^M/);
        expect(LabLayout.path(pts, 8)).toContain('Q');
        expect(LabLayout.labelAt(pts)).toEqual({x: 40, y: 40});
        expect(LabLayout.polylineLength(pts)).toBe(100);
    });

    it('corridor avoids cards', () => {
        const cards = [{x: 0, w: 100}, {x: 140, w: 100}];
        const x = LabLayout.corridor(cards, 50, 60, 10);

        expect(cards.some((c) => x > c.x - 10 && x < c.x + c.w + 10)).toBe(false);
    });
});

describe('LabLayout.layout', () => {
    const boxes = [
        {id: 'top', w: 200, h: 80, tier: 0},
        {id: 'a', w: 150, h: 60, tier: 1},
        {id: 'b', w: 150, h: 60, tier: 1},
        {id: 'c', w: 150, h: 60, tier: 1},
        {id: 'deep', w: 150, h: 60, tier: 2}
    ];
    const ports = [
        {node: 'top', port: 'p1', x: 40, top: 20, bottom: 40},
        {node: 'top', port: 'p2', x: 100, top: 20, bottom: 40},
        {node: 'top', port: 'p3', x: 160, top: 20, bottom: 40}
    ];
    const links = [
        {id: 'l1', from: {node: 'top', port: 'p1'}, to: {node: 'a'}},
        {id: 'l2', from: {node: 'top', port: 'p2'}, to: {node: 'b'}},
        {id: 'l3', from: {node: 'top', port: 'p3'}, to: {node: 'c'}},
        {id: 'l4', from: {node: 'top'}, to: {node: 'deep'}}
    ];
    const r = LabLayout.layout(boxes, ports, links, [{id: 'left', w: 120, h: 90, side: 'left'}, {id: 'right', w: 120, h: 90, side: 'right'}]);

    it('rows go downwards and cards in a row do not overlap', () => {
        const y = (id: string): number => r.nodes.get(id)!.y;

        expect(y('a')).toBeGreaterThan(y('top') + 80);
        expect(y('deep')).toBeGreaterThan(y('a') + 60);
        const row = ['a', 'b', 'c'].map((id) => r.nodes.get(id)!).sort((p, q) => p.x - q.x);

        for (let i = 1; i < row.length; i++) {
            expect(row[i]!.x).toBeGreaterThanOrEqual(row[i - 1]!.x + row[i - 1]!.w);
        }
    });

    it('keeps the order of the feeding ports', () => {
        expect(r.nodes.get('a')!.x).toBeLessThan(r.nodes.get('b')!.x);
        expect(r.nodes.get('b')!.x).toBeLessThan(r.nodes.get('c')!.x);
    });

    it('routes start under their port and end on the target card', () => {
        const l1 = r.routes.get('l1')!;
        const top = r.nodes.get('top')!, a = r.nodes.get('a')!;

        expect(l1[0]![0]).toBeCloseTo(top.x + 40);
        expect(l1[l1.length - 1]![1]).toBeCloseTo(a.y);
        // orthogonal
        for (let i = 1; i < l1.length; i++) {
            expect(l1[i]![0] === l1[i - 1]![0] || l1[i]![1] === l1[i - 1]![1]).toBe(true);
        }
    });

    it('a link over two rows does not cross the middle row cards', () => {
        const pts = r.routes.get('l4')!;
        const mid = ['a', 'b', 'c'].map((id) => r.nodes.get(id)!);

        for (let i = 1; i < pts.length; i++) {
            const [x0, y0] = pts[i - 1]!, [x1, y1] = pts[i]!;

            if (x0 !== x1) {
                continue;
            }
            for (const m of mid) {
                const overlapsY = Math.max(y0, y1) > m.y && Math.min(y0, y1) < m.y + m.h;

                expect(overlapsY && x0 > m.x && x0 < m.x + m.w).toBe(false);
            }
        }
    });

    it('panels sit beside the main column, bounds hold everything', () => {
        const left = r.panels.get('left')!, right = r.panels.get('right')!;

        expect(left.x + left.w).toBeLessThanOrEqual(r.main.x);
        expect(right.x).toBeGreaterThanOrEqual(r.main.x + r.main.w);
        for (const n of r.nodes.values()) {
            expect(n.x).toBeGreaterThanOrEqual(r.bounds.minX);
            expect(n.x + n.w).toBeLessThanOrEqual(r.bounds.maxX);
        }
    });
});

describe('LabIcons + flow helpers', () => {
    it('icons render, unknown ones fall back, register adds', () => {
        expect(LabIcons.svg('router')).toContain('<svg');
        expect(LabIcons.svg('nope')).toContain('<svg');
        LabIcons.register('mine', '<circle cx="12" cy="12" r="4"/>');
        expect(LabIcons.has('mine')).toBe(true);
        expect(LabIcons.svg('mine')).toContain('circle');
    });

    it('flow boxes share the width, routes are orthogonal', () => {
        const b = LabMap.flowBoxes([{id: 'a', title: 'A', col: 0, row: 0}, {id: 'b', title: 'B', col: 1, row: 1}], 300);
        const a = b.get('a')!, c = b.get('b')!;

        expect(c.x + c.w).toBeCloseTo(300);
        const pts = LabMap.flowRoute(a, c);

        for (let i = 1; i < pts.length; i++) {
            expect(pts[i]![0] === pts[i - 1]![0] || pts[i]![1] === pts[i - 1]![1]).toBe(true);
        }
    });
});
