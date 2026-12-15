// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { ArchLayout } from '../src/arch/ArchLayout';
import { ArchRouter } from '../src/arch/ArchRouter';
import { ArchDiagram } from '../src/arch/ArchDiagram';
import { ArchData, ArchPoint, ArchRect } from '../src/arch/ArchTypes';

const overlaps = (a: ArchRect, b: ArchRect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** True when an axis-parallel segment runs through the inside of a rect. */
const segmentHits = (p: ArchPoint, q: ArchPoint, r: ArchRect): boolean => {
    const x0 = Math.min(p.x, q.x), x1 = Math.max(p.x, q.x), y0 = Math.min(p.y, q.y), y1 = Math.max(p.y, q.y);

    return x1 > r.x + 1 && x0 < r.x + r.w - 1 && y1 > r.y + 1 && y0 < r.y + r.h - 1;
};

describe('ArchLayout', () => {
    it('ranks by longest path, breaks cycles and pulls sources down', () => {
        const r = ArchLayout.ranks(['a', 'b', 'c', 'd', 's'], [['a', 'b'], ['b', 'c'], ['a', 'c'], ['c', 'a'], ['s', 'c'], ['d', 'd']]);
        expect(r.get('a')).toBe(0);
        expect(r.get('b')).toBe(1);
        expect(r.get('c')).toBe(2);
        expect(r.get('s')).toBe(1);
        expect(r.get('d')).toBe(0);
    });

    it('honours fixed ranks', () => {
        const r = ArchLayout.ranks(['a', 'b', 'c'], [['a', 'b'], ['b', 'c']], new Map([['b', 3]]));
        expect(r.get('b')).toBe(3);
        expect(r.get('c')).toBe(4);
        expect(r.get('a')).toBe(2);
    });

    it('buckets ids into rows and orders them to untangle', () => {
        const rows = ArchLayout.bucket(['a', 'b', 'x', 'y'], new Map([['a', 0], ['b', 0], ['x', 1], ['y', 1]]));
        expect(rows).toEqual([['a', 'b'], ['x', 'y']]);
        ArchLayout.order(rows, [['a', 'y'], ['b', 'x']], 2);
        expect(rows[1]).toEqual(['y', 'x']);
    });

    it('places boxes near their wishes without overlap', () => {
        const x = ArchLayout.place1d([10, 10, 10], [0, 0, 100], 5);
        expect(x[1]! - x[0]!).toBeGreaterThanOrEqual(15);
        expect(x[2]! - x[1]!).toBeGreaterThanOrEqual(15);
        const free = ArchLayout.place1d([10, 20], [NaN, NaN], 4);
        expect(free[1]! - free[0]!).toBe(14);
        expect(free[0]! + (free[1]! + 20 - free[0]!) / 2).toBeCloseTo(0);
    });

    it('lays out groups as frames around their members, nothing overlapping', () => {
        const nodes = [
            {id: 'u', w: 50, h: 50},
            {id: 'a', w: 100, h: 40, group: 'g1'}, {id: 'b', w: 100, h: 40, group: 'g1'}, {id: 'c', w: 120, h: 40, group: 'g1'},
            {id: 'd', w: 100, h: 40, group: 'g2'}, {id: 'e', w: 100, h: 40, group: 'g2'}
        ];
        const L = ArchLayout.layout({nodes, groups: [{id: 'g1'}, {id: 'g2'}, {id: 'empty'}], edges: [
            {from: 'u', to: 'a'}, {from: 'a', to: 'b'}, {from: 'a', to: 'c'}, {from: 'c', to: 'd'}, {from: 'd', to: 'e'}, {from: 'x', to: 'a'}
        ]});
        expect(Object.keys(L.groups).sort()).toEqual(['g1', 'g2']);
        for (const n of nodes) {
            const r = L.nodes[n.id]!;
            expect(r.w).toBe(n.w);
            if (n.group) {
                const g = L.groups[n.group]!;
                expect(r.x).toBeGreaterThanOrEqual(g.x);
                expect(r.x + r.w).toBeLessThanOrEqual(g.x + g.w);
                expect(r.y).toBeGreaterThan(g.y + 20);
                expect(r.y + r.h).toBeLessThanOrEqual(g.y + g.h);
            }
        }
        const ids = nodes.map((n) => n.id);
        for (let i = 0; i < ids.length; i++) {
            for (let j = i + 1; j < ids.length; j++) {
                expect(overlaps(L.nodes[ids[i]!]!, L.nodes[ids[j]!]!)).toBe(false);
            }
        }
        expect(overlaps(L.groups.g1!, L.groups.g2!)).toBe(false);
        // top → bottom: the actor above g1, g1 above g2; inside g1 a above b and c
        expect(L.nodes.u!.y).toBeLessThan(L.groups.g1!.y);
        expect(L.groups.g1!.y + L.groups.g1!.h).toBeLessThan(L.groups.g2!.y);
        expect(L.nodes.a!.y).toBeLessThan(L.nodes.b!.y);
        expect(L.width).toBeGreaterThan(0);
        expect(Math.min(...Object.values(L.nodes).map((r) => r.x))).toBeGreaterThanOrEqual(24);
    });

    it('finds label spots off the cards', () => {
        const pts = [{x: 0, y: 0}, {x: 0, y: 100}, {x: 50, y: 100}];
        expect(ArchLayout.labelAt(pts, 20, 10, [])).toEqual({x: 0, y: 50});
        const p = ArchLayout.labelAt(pts, 20, 10, [{x: -20, y: 30, w: 40, h: 40}]);
        expect(overlaps({x: p.x - 10, y: p.y - 5, w: 20, h: 10}, {x: -20, y: 30, w: 40, h: 40})).toBe(false);
        expect(ArchLayout.labelAt([{x: 3, y: 4}], 10, 10, [])).toEqual({x: 3, y: 4});
    });
});

describe('ArchRouter', () => {
    it('picks sides by relative position', () => {
        const a = {x: 0, y: 0, w: 100, h: 40};
        expect(ArchRouter.sides(a, {x: 0, y: 100, w: 100, h: 40})).toEqual({from: 'bottom', to: 'top'});
        expect(ArchRouter.sides(a, {x: 0, y: -100, w: 100, h: 40})).toEqual({from: 'top', to: 'bottom'});
        expect(ArchRouter.sides(a, {x: 200, y: 10, w: 100, h: 40})).toEqual({from: 'right', to: 'left'});
        expect(ArchRouter.sides(a, {x: -200, y: 10, w: 100, h: 40})).toEqual({from: 'left', to: 'right'});
    });

    it('spreads ports on one side in the order of the far ends', () => {
        const nodes = {a: {x: 100, y: 0, w: 120, h: 40}, l: {x: 0, y: 200, w: 60, h: 40}, r: {x: 300, y: 200, w: 60, h: 40}};
        const edges = [{id: 'r', from: 'a', to: 'r'}, {id: 'l', from: 'a', to: 'l'}];
        const sides = new Map(edges.map((e) => [e.id, ArchRouter.sides(nodes.a, nodes[e.to as 'l' | 'r'])]));
        const p = ArchRouter.ports(edges, nodes, sides, 8);
        expect(p.get('l:from')!.x).toBeLessThan(p.get('r:from')!.x);
        expect(p.get('l:from')!.y).toBe(40);
        expect(p.get('l:to')!.y).toBe(200);
        expect(p.get('l:from')!.x % 8).toBe(0);
    });

    it('routes orthogonally around cards and keeps parallel edges apart', () => {
        const nodes = {
            a: {x: 0, y: 0, w: 100, h: 40},
            wall: {x: -40, y: 100, w: 260, h: 40},
            b: {x: 0, y: 220, w: 100, h: 40},
            c: {x: 160, y: 220, w: 100, h: 40}
        };
        const routes = ArchRouter.route({nodes, edges: [{id: 'ab', from: 'a', to: 'b'}, {id: 'ac', from: 'a', to: 'c'}, {id: 'self', from: 'a', to: 'a'}]});
        expect(routes.map((r) => r.id)).toEqual(['ab', 'ac']);
        for (const r of routes) {
            const pts = r.points;
            expect(pts[0]!.y).toBe(40);
            expect(pts[pts.length - 1]!.y).toBe(220);
            for (let i = 1; i < pts.length; i++) {
                const p = pts[i - 1]!, q = pts[i]!;
                expect(p.x === q.x || p.y === q.y).toBe(true);
                expect(segmentHits(p, q, nodes.wall)).toBe(false);
            }
        }
        // no two edges share a vertical run
        const vertical = (pts: ArchPoint[]): string[] => pts.slice(1).flatMap((q, i) => (pts[i]!.x === q.x ? [`${q.x}`] : []));
        const shared = vertical(routes[0]!.points).filter((x) => vertical(routes[1]!.points).includes(x));
        for (const x of shared) {
            const spans = routes.map((r) => r.points.slice(1).map((q, i) => [r.points[i]!, q] as const)
                .filter(([p, q]) => p.x === q.x && `${q.x}` === x).map(([p, q]) => [Math.min(p.y, q.y), Math.max(p.y, q.y)]));
            for (const s0 of spans[0]!) {
                for (const s1 of spans[1]!) {
                    expect(Math.min(s0[1]!, s1[1]!) - Math.max(s0[0]!, s1[0]!)).toBeLessThanOrEqual(8);
                }
            }
        }
    });

    it('simplifies and rounds paths', () => {
        expect(ArchRouter.simplify([{x: 0, y: 0}, {x: 0, y: 0}, {x: 0, y: 5}, {x: 0, y: 10}, {x: 5, y: 10}])).toEqual([{x: 0, y: 0}, {x: 0, y: 10}, {x: 5, y: 10}]);
        expect(ArchRouter.path([{x: 0, y: 0}, {x: 0, y: 20}, {x: 20, y: 20}], 6)).toBe('M0 0 L0 14 Q0 20 6 20 L20 20');
        expect(ArchRouter.path([])).toBe('');
        expect(ArchRouter.normal('left')).toEqual([-1, 0]);
    });
});

describe('ArchDiagram', () => {
    const data = (): ArchData => ({
        groups: [{id: 'g', label: 'Core', color: '#ff0000'}],
        nodes: [
            {id: 'user', label: 'User', kind: 'actor'},
            {id: 'api', label: 'API Server', file: 'src/api.ts', group: 'g', url: '#api'},
            {id: 'db', label: 'Database', file: 'src/db.ts', group: 'g', data: {n: 1}}
        ],
        edges: [
            {from: 'user', to: 'api', label: 'calls "v1"', style: 'dashed'},
            {id: 'q', from: 'api', to: 'db', label: 'queries'}
        ]
    });

    it('builds cards, frames and edges and copies its data', () => {
        const host = document.createElement('div');
        const d = data();
        const view = new ArchDiagram(host, {data: d});
        d.nodes[1]!.label = 'changed';
        expect(view.getNode('api')!.label).toBe('API Server');
        expect(host.querySelectorAll('.ad-node').length).toBe(3);
        expect(host.querySelector('.ad-node.ad-actor')).not.toBeNull();
        expect(host.querySelector('.ad-node[data-id="api"] code')!.textContent).toBe('src/api.ts');
        expect(host.querySelectorAll('.ad-frame').length).toBe(1);
        expect(host.querySelectorAll('.ad-edge').length).toBe(2);
        expect(host.querySelector('.ad-edge.ad-dashed')!.getAttribute('data-id')).toBe('e0');
        const L = view.getLayout();
        expect(Object.keys(L.edges).sort()).toEqual(['e0', 'q']);
        expect(view.edgesOf('api')).toEqual({incoming: ['e0'], outgoing: ['q']});
        expect(view.getEdge('q')).toMatchObject({from: 'api', to: 'db'});
        expect(view.getEdge('nope')).toBeNull();
        view.destroy();
        expect(host.children.length).toBe(0);
    });

    it('selects, highlights and traces through classes and events', () => {
        const host = document.createElement('div');
        const view = new ArchDiagram(host, {data: data(), theme: 'dark'});
        const seen: Array<string | null> = [];
        view.on('select', (id) => seen.push(id));
        view.select('db').select('db').select('nope');
        expect(view.getSelection()).toBe('db');
        expect(host.querySelector('.ad-node[data-id="db"]')!.classList.contains('ad-selected')).toBe(true);
        expect(host.querySelector('.ad-edge[data-id="q"]')!.classList.contains('ad-hot')).toBe(true);
        view.highlight(['user', 'e0']);
        expect(host.querySelector('.ad-node[data-id="api"]')!.classList.contains('ad-dim')).toBe(true);
        expect(host.querySelector('.ad-node[data-id="db"]')!.classList.contains('ad-dim')).toBe(false);
        expect(host.querySelector('.ad-edge[data-id="e0"]')!.classList.contains('ad-dim')).toBe(false);
        view.trace(['e0']);
        expect(host.querySelector('.ad-edge[data-id="e0"]')!.classList.contains('ad-flow')).toBe(true);
        view.select(null).highlight(null).trace([]);
        expect(seen).toEqual(['db', null]);
        expect(host.querySelector('.ad-dim')).toBeNull();
        expect(view.theme).toBe('dark');
        view.setTheme('light');
        expect((host.firstElementChild as HTMLElement).dataset.adTheme).toBe('light');
        view.destroy();
    });

    it('exports Mermaid', () => {
        const m = ArchDiagram.toMermaid(data());
        expect(m.split('\n')[0]).toBe('flowchart TD');
        expect(m).toContain('subgraph g["Core"]');
        expect(m).toContain('api["API Server<br/><code>src/api.ts</code>"]');
        expect(m).toContain('user(("User"))');
        expect(m).toContain('user -.->|"calls #quot;v1#quot;"| api');
        expect(m).toContain('api -->|"queries"| db');
    });

    it('draws arrowheads at the tip', () => {
        expect(ArchDiagram.arrow({x: 0, y: 0}, {x: 0, y: 10}, 4, 2)).toBe('M0 10 L-2 6 L2 6Z');
    });
});
