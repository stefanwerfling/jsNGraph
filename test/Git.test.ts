// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CommitGraph } from '../src/git/CommitGraph';
import { GitLayout } from '../src/git/GitLayout';
import { GitQuery } from '../src/git/GitQuery';
import { GitCommit, GitData } from '../src/git/GitTypes';
import { FakeCanvas } from './support/FakeCanvas';

beforeAll(() => FakeCanvas.install());

const c = (id: string, parents: string[], t: number, author = 'Ana Ruiz'): GitCommit => ({id: id, parents: parents, message: `${id} msg\n\nbody`, author: author, date: t * 60000});

// a ← b ← c ← m (merge of f2) ← d ; feature f1 ← f2 from b ; main tip d, feature tip x from c (unmerged)
const history = (): GitCommit[] => [
    c('a', [], 1), c('b', ['a'], 2), c('f1', ['b'], 3), c('c', ['b'], 4), c('f2', ['f1'], 5), c('m', ['c', 'f2'], 6),
    c('x', ['c'], 7), c('d', ['m'], 8)
];

describe('GitLayout', () => {
    it('orders children before parents, newest first', () => {
        expect(GitLayout.order(history())).toEqual(['d', 'x', 'm', 'f2', 'c', 'f1', 'b', 'a']);
        // a child older than its parent still comes first
        expect(GitLayout.order([c('p', [], 9), c('k', ['p'], 1)])).toEqual(['k', 'p']);
    });

    it('keeps a branch line together in topo order', () => {
        expect(GitLayout.order(history(), 'topo')).toEqual(['d', 'm', 'f2', 'f1', 'x', 'c', 'b', 'a']);
    });

    it('puts a straight history on one lane', () => {
        const l = GitLayout.layout([c('a', [], 1), c('b', ['a'], 2), c('c', ['b'], 3)]);
        expect(l.nodes.map((n) => n.lane)).toEqual([0, 0, 0]);
        expect(l.lanes).toBe(1);
        expect(l.links.map((k) => `${k.from}>${k.to}@${k.lane}`)).toEqual(['c>b@0', 'b>a@0']);
    });

    it('opens a lane for the merged branch and joins it at the fork point', () => {
        const l = GitLayout.layout(history(), {mainline: ['d']});
        const lane = (id: string): number => l.byId.get(id)?.lane ?? -1;
        expect(lane('d')).toBe(0);
        expect(lane('m')).toBe(0);
        expect(lane('c')).toBe(0);
        expect(lane('b')).toBe(0);
        expect(lane('x')).toBe(1);
        expect(lane('f2')).not.toBe(0);
        const merge = l.links.find((k) => k.from === 'm' && k.to === 'f2');
        expect(merge?.index).toBe(1);
        expect(merge?.lane).toBe(lane('f2'));
        // f1's line runs on its own lane and ends on b
        const fork = l.links.find((k) => k.from === 'f1' && k.to === 'b');
        expect(fork?.lane).toBe(lane('f1'));
        expect(fork?.toLane).toBe(0);
        expect(l.byId.get('b')?.children.sort()).toEqual(['c', 'f1']);
        expect(l.byId.get('m')?.merge).toBe(true);
    });

    it('reserves mainline lanes even when feature tips are newer', () => {
        const commits = [c('a', [], 1), c('main', ['a'], 2), c('feat', ['a'], 3)];
        expect(GitLayout.layout(commits).byId.get('feat')?.lane).toBe(0);
        expect(GitLayout.layout(commits, {mainline: ['main']}).byId.get('main')?.lane).toBe(0);
        expect(GitLayout.layout(commits, {mainline: ['main']}).byId.get('feat')?.lane).toBe(1);
    });

    it('draws a stub for a parent outside the data', () => {
        const l = GitLayout.layout([c('b', ['gone'], 2)]);
        expect(l.links).toHaveLength(1);
        expect(l.links[0]?.stub).toBe(true);
        expect(GitLayout.path(l.links[0]!)).toEqual([[0, 0], [0, 0.75]]);
    });

    it('bends into and out of a lane within one row gap', () => {
        const link = {from: 'm', to: 'p', index: 1, fromRow: 2, toRow: 6, fromLane: 0, lane: 2, toLane: 1, track: 0, stub: false};
        expect(GitLayout.path(link)).toEqual([[0, 2], [2, 3], [2, 5], [1, 6]]);
        expect(GitLayout.path({...link, toRow: 3})).toEqual([[0, 2], [1, 3]]);
        expect(GitLayout.path({...link, lane: 0, toLane: 0})).toEqual([[0, 2], [0, 6]]);
        expect(GitLayout.visible([link], 7, 9)).toHaveLength(0);
        expect(GitLayout.visible([link], 4, 4)).toHaveLength(1);
    });

    it('makes initials', () => {
        expect(GitLayout.initials('Ana Ruiz')).toBe('AR');
        expect(GitLayout.initials('jonas')).toBe('JO');
        expect(GitLayout.initials('mara.de-vries')).toBe('MV');
        expect(GitLayout.initials(' ')).toBe('?');
    });
});

describe('GitQuery', () => {
    const q = new GitQuery(history());

    it('walks ancestors and answers ancestry', () => {
        expect([...q.ancestors('m')].sort()).toEqual(['a', 'b', 'c', 'f1', 'f2', 'm']);
        expect(q.isAncestor('f1', 'd')).toBe(true);
        expect(q.isAncestor('x', 'd')).toBe(false);
    });

    it('finds the merge base and ahead / behind', () => {
        expect(q.mergeBase('x', 'd')).toBe('c');
        expect(q.mergeBase('f2', 'c')).toBe('b');
        expect(q.aheadBehind('x', 'd')).toEqual({ahead: 1, behind: 4});
        expect(q.range('c', 'd')).toEqual(['d', 'm', 'f2', 'f1']);
        expect(q.firstParents('d')).toEqual(['d', 'm', 'c', 'b', 'a']);
    });

    it('lists refs containing a commit', () => {
        const refs = [{name: 'main', kind: 'branch' as const, target: 'd'}, {name: 'x', kind: 'branch' as const, target: 'x'}];
        expect(q.containing('f1', refs).map((r) => r.name)).toEqual(['main']);
        expect(q.containing('c', refs).map((r) => r.name)).toEqual(['main', 'x']);
    });
});

describe('CommitGraph', () => {
    const graphs: CommitGraph[] = [];
    afterEach(() => graphs.splice(0).forEach((g) => g.destroy()));
    const data = (): GitData => ({
        commits: history(),
        refs: [
            {name: 'main', kind: 'branch', target: 'd', upstream: 'origin/main'}, {name: 'origin/main', kind: 'remote', target: 'd'},
            {name: 'origin/x', kind: 'remote', target: 'x'}, {name: 'v1.0', kind: 'tag', target: 'c'}
        ],
        head: 'main'
    });
    const make = (d: GitData = data()): CommitGraph => {
        const host = document.body.appendChild(document.createElement('div'));
        const g = new CommitGraph(host, {data: d});
        graphs.push(g);
        return g;
    };

    it('renders rows with merged local + remote pills and HEAD', () => {
        const g = make();
        const rows = [...g.element.querySelectorAll<HTMLElement>('.cg-row')];
        expect(rows.map((r) => r.dataset.id)).toEqual(['d', 'x', 'm', 'f2', 'c', 'f1', 'b', 'a']);
        const pills = rows[0]!.querySelectorAll('.cg-ref');
        expect(pills).toHaveLength(1);
        expect(pills[0]!.classList.contains('cg-ref-head')).toBe(true);
        expect(pills[0]!.querySelectorAll('svg')).toHaveLength(3);
        expect(rows[1]!.querySelector('.cg-ref-remote')?.textContent).toBe('origin/x');
        expect(rows[4]!.querySelector('.cg-ref-tag')?.textContent).toBe('v1.0');
        expect(g.getHeadCommit()).toBe('d');
        expect(g.getLayout().byId.get('d')?.lane).toBe(0);
    });

    it('selects on click, walks with keys and reports pills', () => {
        const g = make();
        const picked: Array<string | null> = [];
        const refs: string[] = [];
        g.on('select', (s) => picked.push(s?.id ?? null)).on('refClick', (r) => refs.push(r.ref.name));
        const row = g.element.querySelector<HTMLElement>('.cg-row[data-id="m"]')!;
        row.querySelector<HTMLElement>('.cg-subject')!.click();
        expect(g.getSelection()).toBe('m');
        expect(row.classList.contains('cg-sel')).toBe(true);
        g.element.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown'}));
        expect(g.getSelection()).toBe('f2');
        g.element.querySelector<HTMLElement>('.cg-row[data-id="c"] .cg-ref')!.click();
        expect(refs).toEqual(['v1.0']);
        expect(picked).toEqual(['m', 'f2', 'c']);
    });

    it('dims by focus and highlight', () => {
        const g = make();
        g.setFocus('origin/x');
        const dim = (): string[] => [...g.element.querySelectorAll<HTMLElement>('.cg-row.cg-dim')].map((r) => r.dataset.id ?? '');
        expect(dim().sort()).toEqual(['d', 'f1', 'f2', 'm']);
        g.setFocus(null).highlight(['a']);
        expect(dim()).toHaveLength(7);
        g.highlight(null);
        expect(dim()).toHaveLength(0);
    });

    it('adds an uncommitted row on HEAD and keeps the selection over setData', () => {
        const g = make();
        g.select('c', {scroll: false});
        const next = data();
        next.commits.push(c('e', ['d'], 9));
        next.refs![0]!.target = 'e';
        next.wip = {files: 3};
        g.setData(next);
        const ids = [...g.element.querySelectorAll<HTMLElement>('.cg-row')].map((r) => r.dataset.id);
        expect(ids.slice(0, 3)).toEqual([CommitGraph.WIP_ID, 'e', 'd']);
        expect(g.element.querySelector('.cg-wip .cg-count')?.textContent).toBe('3 files');
        expect(g.getLayout().links.some((l) => l.from === CommitGraph.WIP_ID && l.to === 'e')).toBe(true);
        expect(g.getSelection()).toBe('c');
        expect(g.element.querySelector('.cg-row[data-id="e"]')?.classList.contains('cg-new')).toBe(true);
        expect(g.getData().wip).toEqual({files: 3});
    });
});
