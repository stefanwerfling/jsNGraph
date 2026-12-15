import { describe, expect, it } from 'vitest';
import { GraphInsights } from '../src/model/GraphInsights';

// two triangles joined through a bridge node: a-b-c — x — d-e-f
const ids = ['a', 'b', 'c', 'x', 'd', 'e', 'f', 'lone'];
const edges = [
    {id: 'ab', source: 'a', target: 'b'}, {id: 'bc', source: 'b', target: 'c'}, {id: 'ca', source: 'c', target: 'a'},
    {id: 'cx', source: 'c', target: 'x'}, {id: 'xd', source: 'x', target: 'd'},
    {id: 'de', source: 'd', target: 'e'}, {id: 'ef', source: 'e', target: 'f'}, {id: 'fd', source: 'f', target: 'd'},
    {id: 'self', source: 'a', target: 'a'}, {id: 'ghost', source: 'a', target: 'nobody'}
];

describe('GraphInsights', () => {
    it('counts distinct neighbours and ignores self-loops, unknown ids and duplicates', () => {
        const d = GraphInsights.degree(ids, [...edges, {source: 'b', target: 'a'}]);
        expect(d.get('a')).toBe(2);
        expect(d.get('c')).toBe(3);
        expect(d.get('lone')).toBe(0);
    });

    it('finds the bridge as the key connector', () => {
        const b = GraphInsights.betweenness(ids, edges);
        const [first, second] = GraphInsights.top(b, 3);
        expect(first![0]).toBe('x');
        expect(['c', 'd']).toContain(second![0]);
        expect(b.get('a')).toBe(0);
        expect(b.get('lone')).toBe(0);
        // path graph a-b-c: b sits on the one pair a–c
        expect(GraphInsights.betweenness(['a', 'b', 'c'], [{source: 'a', target: 'b'}, {source: 'b', target: 'c'}], {normalized: false}).get('b')).toBe(1);
        expect(GraphInsights.betweenness(['a', 'b', 'c'], [{source: 'a', target: 'b'}, {source: 'b', target: 'c'}]).get('b')).toBe(1);
    });

    it('ranks closeness and PageRank', () => {
        const c = GraphInsights.closeness(ids, edges);
        expect(c.get('x')!).toBeGreaterThan(c.get('a')!);
        expect(c.get('lone')).toBe(0);
        const pr = GraphInsights.pageRank(ids, edges);
        const sum = [...pr.values()].reduce((s, v) => s + v, 0);
        expect(sum).toBeCloseTo(1, 6);
        expect(pr.get('c')!).toBeGreaterThan(pr.get('a')!);
    });

    it('splits the two triangles into communities, deterministically', () => {
        const com = GraphInsights.communities(ids, edges);
        expect(com.get('a')).toBe(com.get('b'));
        expect(com.get('b')).toBe(com.get('c'));
        expect(com.get('d')).toBe(com.get('e'));
        expect(com.get('e')).toBe(com.get('f'));
        expect(com.get('a')).not.toBe(com.get('d'));
        expect(com.get('lone')).not.toBe(com.get('a'));
        expect(GraphInsights.communities(ids, edges)).toEqual(com);
    });

    it('walks the shortest path with edge ids and can avoid nodes', () => {
        expect(GraphInsights.shortestPath('a', 'f', ids, edges)).toEqual({nodes: ['a', 'c', 'x', 'd', 'f'], edges: ['ca', 'cx', 'xd', 'fd']});
        expect(GraphInsights.shortestPath('a', 'f', ids, edges, {avoid: ['x']})).toBe(null);
        expect(GraphInsights.shortestPath('a', 'lone', ids, edges)).toBe(null);
        expect(GraphInsights.shortestPath('a', 'a', ids, edges)).toEqual({nodes: ['a'], edges: []});
        expect(GraphInsights.shortestPath('a', 'nobody', ids, edges)).toBe(null);
    });

    it('takes the top k by score, ties by id', () => {
        expect(GraphInsights.top(new Map([['b', 1], ['a', 1], ['c', 2]]), 2)).toEqual([['c', 2], ['a', 1]]);
        expect(GraphInsights.top(new Map([['a', 1]]), -1)).toEqual([]);
    });
});
