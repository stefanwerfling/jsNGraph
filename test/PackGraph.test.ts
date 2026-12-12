// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CirclePack, PackCircle } from '../src/chart/CirclePack';
import { PackGraph, PackGraphData, PackGraphHover } from '../src/chart/PackGraph';
import { FakeCanvas } from './support/FakeCanvas';

const overlap = (a: PackCircle, b: PackCircle): number => a.r + b.r - Math.hypot(a.x - b.x, a.y - b.y);

describe('CirclePack', () => {
    it('packs siblings without overlap inside their enclosing circle', () => {
        const circles = [5, 3, 8, 1, 1, 2, 6, 4, 4, 2.5, 7, 1.5].map((r) => ({x: 0, y: 0, r}));
        const R = CirclePack.siblings(circles);
        for (let i = 0; i < circles.length; i++) {
            const a = circles[i]!;
            expect(Math.hypot(a.x, a.y) + a.r).toBeLessThanOrEqual(R + 1e-6);
            for (let j = i + 1; j < circles.length; j++) {
                expect(overlap(a, circles[j]!)).toBeLessThan(1e-6);
            }
        }
        // reasonably tight: area of the circles over the enclosing area
        const area = circles.reduce((s, c) => s + c.r * c.r, 0);
        expect(area / (R * R)).toBeGreaterThan(0.5);
        expect(CirclePack.siblings([])).toBe(0);
        expect(CirclePack.siblings([{x: 9, y: 9, r: 2}])).toBe(2);
    });

    it('finds the smallest enclosing circle', () => {
        const e = CirclePack.enclose([{x: -5, y: 0, r: 1}, {x: 5, y: 0, r: 1}, {x: 0, y: 1, r: 0.5}]);
        expect(e.x).toBeCloseTo(0, 6);
        expect(e.y).toBeCloseTo(0, 6);
        expect(e.r).toBeCloseTo(6, 6);
        const tri = CirclePack.enclose([{x: 0, y: 10, r: 0}, {x: -8.66, y: -5, r: 0}, {x: 8.66, y: -5, r: 0}]);
        expect(tri.r).toBeCloseTo(10, 2);
    });

    it('nests a hierarchy with padding, parents before children', () => {
        type N = {id: string; kids: N[]};
        const leaf = (id: string): N => ({id, kids: []});
        const root: N = {id: 'r', kids: [{id: 'a', kids: [leaf('a1'), leaf('a2'), leaf('a3')]}, {id: 'b', kids: [leaf('b1')]}, leaf('c')]};
        const out = CirclePack.pack(root, {children: (n) => n.kids, radius: () => 2, padding: () => 1});
        expect(out[0]).toMatchObject({depth: 0, parent: -1, x: 0, y: 0});
        expect(out.map((p) => p.node.id)).toEqual(['r', 'a', 'a1', 'a2', 'a3', 'b', 'b1', 'c']);
        out.forEach((p) => {
            if (p.parent >= 0) {
                const parent = out[p.parent]!;
                expect(Math.hypot(p.x - parent.x, p.y - parent.y) + p.r).toBeLessThanOrEqual(parent.r + 1e-6);
            }
        });
        expect(out.find((p) => p.node.id === 'c')?.leaf).toBe(true);
        expect(out.find((p) => p.node.id === 'b')!.r).toBeCloseTo(3, 6);
    });
});

const data: PackGraphData = {
    hub: 'All',
    items: [
        {id: 'eng', label: 'Engineering'},
        {id: 'api', label: 'API', parent: 'eng'},
        {id: 'n1', label: 'Rate limits', parent: 'api', data: {body: 'per tier'}},
        {id: 'n2', label: 'Webhooks', parent: 'api'},
        {id: 'loose', label: 'Old links', parent: 'eng'},
        {id: 'cs', label: 'Customer service'},
        {id: 'bill', label: 'Billing', parent: 'cs'},
        {id: 'n3', label: 'Refunds', parent: 'bill'}
    ],
    links: [{from: 'n1', to: 'n3'}, {from: 'n2', to: 'missing'}]
};

describe('PackGraph.arrange', () => {
    it('puts groups in a row under the hub and colours topics per group', () => {
        const l = PackGraph.arrange(data, ['#111111', '#222222'], '#999999');
        const eng = l.nodes.find((n) => n.id === 'eng')!;
        const cs = l.nodes.find((n) => n.id === 'cs')!;
        expect(eng.kind).toBe('group');
        expect(cs.x - cs.r).toBeGreaterThan(eng.x + eng.r);
        expect(eng.y).toBe(cs.y);
        expect(l.hub.y).toBeLessThan(Math.min(eng.y - eng.r, cs.y - cs.r));
        expect(l.nodes.find((n) => n.id === 'api')).toMatchObject({kind: 'topic', depth: 2, color: '#111111', group: 'eng'});
        expect(l.nodes.find((n) => n.id === 'bill')?.color).toBe('#111111');
        expect(l.nodes.find((n) => n.id === 'n1')).toMatchObject({kind: 'note', color: '#111111', loose: false, parent: 'api'});
        expect(l.nodes.find((n) => n.id === 'loose')).toMatchObject({kind: 'note', loose: true, color: '#999999'});
    });
});

describe('PackGraph', () => {
    const rect = HTMLElement.prototype.getBoundingClientRect;
    beforeAll(() => {
        FakeCanvas.install();
        HTMLElement.prototype.getBoundingClientRect = function (): DOMRect {
            return {x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({})} as DOMRect;
        };
    });
    afterAll(() => {
        HTMLElement.prototype.getBoundingClientRect = rect;
    });
    const charts: PackGraph[] = [];
    afterEach(() => charts.splice(0).forEach((c) => c.destroy()));

    it('answers paths, links, search; selects notes and focuses circles', () => {
        const el = document.body.appendChild(document.createElement('div'));
        const g = new PackGraph(el, {data});
        charts.push(g);
        expect(g.pathOf('n1')).toEqual(['Engineering', 'API', 'Rate limits']);
        expect(g.linksOf('n1')).toEqual(['n3']);
        expect(g.linksOf('n2')).toEqual([]);
        expect(g.find('refund')).toEqual(['n3']);
        expect(g.find('tier')).toEqual(['n1']);
        expect(g.find('  ')).toEqual([]);

        const selected: Array<string | null> = [];
        const focused: Array<string | null> = [];
        g.on('select', (id) => selected.push(id)).on('focusChange', (id) => focused.push(id));
        g.select('api');
        g.select('n2');
        expect(selected).toEqual(['n2']);
        g.focus('api', false);
        g.resetView();
        expect(focused).toEqual(['api', null]);
        g.highlight(['n1']);
        g.setShowNotes(false);
        g.setShowLinks(false);
        (g as unknown as {draw(ctx: CanvasRenderingContext2D, t: number): boolean}).draw(
            el.querySelector('canvas')!.getContext('2d')!, 0);

        const copy = g.getNode('n1')!;
        copy.x = 1e6;
        expect(g.getNode('n1')!.x).not.toBe(1e6);
        expect(g.getNode('nope')).toBeNull();

        g.setData({items: data.items.filter((i) => i.id !== 'n2')});
        expect(g.getSelection()).toBeNull();
    });

    it('hovers and clicks notes on the canvas', () => {
        const el = document.body.appendChild(document.createElement('div'));
        const g = new PackGraph(el, {data});
        charts.push(g);
        const ctx = el.querySelector('canvas')!.getContext('2d')!;
        (g as unknown as {draw(ctx: CanvasRenderingContext2D, t: number): boolean}).draw(ctx, 0);
        // screen position of a note through the fitted camera
        const cam = (g as unknown as {camera: {toScreen(x: number, y: number): {x: number; y: number}}}).camera;
        const n = g.getNode('n1')!;
        const p = cam.toScreen(n.x, n.y);
        const hovers: Array<PackGraphHover | null> = [];
        g.on('hover', (h) => hovers.push(h));
        const canvas = el.querySelector('canvas')!;
        canvas.dispatchEvent(new PointerEvent('pointermove', {clientX: p.x, clientY: p.y}));
        expect(hovers[0]).toMatchObject({kind: 'note', id: 'n1', path: ['Engineering', 'API', 'Rate limits'], links: ['n3']});
        canvas.dispatchEvent(new PointerEvent('pointerdown', {clientX: p.x, clientY: p.y}));
        canvas.dispatchEvent(new PointerEvent('pointerup', {clientX: p.x, clientY: p.y}));
        expect(g.getSelection()).toBe('n1');
        canvas.dispatchEvent(new PointerEvent('pointerleave'));
        expect(hovers[hovers.length - 1]).toBeNull();
    });
});
