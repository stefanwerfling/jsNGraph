// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { FamilyLayout } from '../src/family/FamilyLayout';
import { FamilyTree } from '../src/family/FamilyTree';
import { FamilyData, FamilyPerson } from '../src/family/FamilyTypes';

const p = (id: string, gender: 'm' | 'f', born: number, died?: number): FamilyPerson => ({
    id: id, given: id[0]!.toUpperCase() + id.slice(1), surname: 'Test', gender: gender, birth: {date: String(born)},
    ...(died !== undefined ? {death: {date: String(died)}} : {})
});

/** gp1+gp2 → dad (+mum) → me, sis; dad's brother uncle (+aunt) → cousin → cousinKid; me + wife → son; granddad's earlier wife → halfUncle. */
const data: FamilyData = {
    people: [
        p('gp1', 'm', 1930, 2000), p('gp2', 'f', 1932, 2010), p('ex', 'f', 1931), p('halfUncle', 'm', 1952),
        p('dad', 'm', 1958), p('mum', 'f', 1960), p('uncle', 'm', 1955), p('aunt', 'f', 1956),
        p('me', 'm', 1990), p('sis', 'f', 1993), p('bro', 'm', 1985), p('wife', 'f', 1991), p('son', 'm', 2020),
        p('cousin', 'f', 1982), p('cousinKid', 'm', 2010), p('mil', 'f', 1965), p('ggp', 'm', 1900, 1970)
    ],
    unions: [
        {id: 'u0', partners: ['ggp'], children: ['gp1']},
        {id: 'ux', partners: ['gp1', 'ex'], children: ['halfUncle'], kind: 'divorced'},
        {id: 'u1', partners: ['gp1', 'gp2'], children: ['uncle', 'dad']},
        {id: 'u2', partners: ['dad', 'mum'], children: ['bro', 'me', 'sis']},
        {id: 'u3', partners: ['uncle', 'aunt'], children: ['cousin']},
        {id: 'u4', partners: ['cousin'], children: ['cousinKid']},
        {id: 'u5', partners: ['me', 'wife'], children: ['son']},
        {id: 'u6', partners: ['mil'], children: ['wife']}
    ]
};

describe('FamilyLayout helpers', () => {
    it('finds parents (father first), children, partners and siblings by birth', () => {
        const ix = FamilyLayout.index(data);

        expect(FamilyLayout.parents(ix, 'me')).toEqual(['dad', 'mum']);
        expect(FamilyLayout.children(ix, 'gp1')).toEqual(['halfUncle', 'uncle', 'dad']);
        expect(FamilyLayout.partners(ix, 'gp1')).toEqual(['ex', 'gp2']);
        expect(FamilyLayout.siblings(ix, 'me')).toEqual(['bro', 'sis']);
        expect(FamilyLayout.siblings(ix, 'dad')).toEqual(['halfUncle', 'uncle']);
    });

    it('formats lifespans', () => {
        expect(FamilyLayout.lifespan(p('a', 'm', 1921, 1988))).toBe('1921 – 1988');
        expect(FamilyLayout.lifespan(p('a', 'm', 1990))).toBe('b. 1990');
        expect(FamilyLayout.year('abt. 1870')).toBe(1870);
    });
});

describe('FamilyLayout.view', () => {
    const v = FamilyLayout.view(data, 'me', {up: 2, down: 1});
    const b = (id: string) => v.boxes.get(id)!;

    it('puts ancestors above, siblings beside, partners right and children below', () => {
        expect(b('me').gen).toBe(0);
        expect(b('me').role).toBe('focus');
        expect(b('dad').gen).toBe(-1);
        expect(b('gp1').gen).toBe(-2);
        expect(b('son').gen).toBe(1);
        expect(b('bro').x).toBeLessThan(b('me').x);
        expect(b('wife').x).toBeGreaterThan(b('me').x);
        expect(b('sis').x).toBeGreaterThan(b('wife').x);
        expect(b('dad').x).toBeLessThan(b('mum').x);
        expect(v.boxes.has('ggp')).toBe(false);
        expect(b('gp1').moreUp).toBe(true);
    });

    it('never overlaps two cards in a row', () => {
        const rows = new Map<number, Array<{x: number; w: number}>>();

        for (const box of v.boxes.values()) {
            rows.set(box.gen, [...(rows.get(box.gen) ?? []), box]);
        }
        for (const row of rows.values()) {
            row.sort((a, c) => a.x - c.x);
            for (let i = 1; i < row.length; i++) {
                expect(row[i]!.x).toBeGreaterThanOrEqual(row[i - 1]!.x + row[i - 1]!.w);
            }
        }
    });

    it('centres the parents over their children and each couple over its child', () => {
        const mid = (a: string, c: string) => (b(a).x + b(c).x + b(c).w) / 2;
        const kids = ['bro', 'me', 'sis'].map((k) => b(k).x + b(k).w / 2);

        expect(mid('dad', 'mum')).toBeCloseTo((Math.min(...kids) + Math.max(...kids)) / 2, 5);
        expect(b('son').x + b('son').w / 2).toBeCloseTo(mid('me', 'wife'), 5);
    });

    it('counts hidden children and draws connector lines for the unions on screen', () => {
        const v2 = FamilyLayout.view(data, 'me', {up: 1, down: 0});

        expect(v2.boxes.get('me')!.moreDown).toBe(1);
        expect(v2.boxes.has('son')).toBe(false);

        const lines = FamilyLayout.lines(v.unions, v.boxes);
        const parents = lines.find((l) => l.union === 'u2')!;

        expect(parents.couple).toHaveLength(2);
        expect(parents.knot).not.toBeNull();
        // stem + bus + three drops
        expect(parents.branches).toHaveLength(5);
        const drop = parents.branches[parents.branches.length - 1]!;

        expect(drop[1]![1]).toBe(b('sis').y);
    });

    it('returns an empty view for an unknown focus', () => {
        expect(FamilyLayout.view(data, 'nobody').boxes.size).toBe(0);
    });
});

describe('FamilyLayout.relation', () => {
    const r = (to: string, from = 'me') => FamilyLayout.relation(data, from, to).label;

    it('names blood relatives', () => {
        expect(r('me')).toBe('You');
        expect(r('dad')).toBe('Father');
        expect(r('gp2')).toBe('Grandmother');
        expect(r('ggp')).toBe('Great-grandfather');
        expect(r('sis')).toBe('Sister');
        expect(r('uncle')).toBe('Uncle');
        expect(r('halfUncle')).toBe('Half-uncle');
        expect(r('cousin')).toBe('First cousin');
        expect(r('cousinKid')).toBe('First cousin once removed');
        expect(r('son')).toBe('Son');
        expect(r('son', 'gp1')).toBe('Great-grandson');
        expect(r('me', 'uncle')).toBe('Nephew');
    });

    it('names relatives by marriage', () => {
        expect(r('wife')).toBe('Wife');
        expect(r('mil')).toBe('Mother-in-law');
        expect(r('aunt')).toBe('Aunt');
        expect(r('wife', 'sis')).toBe('Sister-in-law');
        expect(r('ex', 'gp1')).toBe('Former wife');
        expect(r('wife', 'dad')).toBe('Daughter-in-law');
    });

    it('uses ordinals for far ancestors', () => {
        const chain: FamilyData = {
            people: ['a', 'b', 'c', 'd', 'e'].map((id, i) => p(id, 'm', 1800 + i * 30)),
            unions: [{id: '1', partners: ['a'], children: ['b']}, {id: '2', partners: ['b'], children: ['c']}, {id: '3', partners: ['c'], children: ['d']},
                {id: '4', partners: ['d'], children: ['e']}]
        };

        expect(FamilyLayout.relation(chain, 'e', 'a').label).toBe('2nd great-grandfather');
        expect(FamilyLayout.relation(chain, 'e', 'b').label).toBe('Great-grandfather');
    });

    it('finds the shortest path', () => {
        expect(FamilyLayout.path(data, 'me', 'cousin')).toEqual(['me', 'dad', 'gp1', 'uncle', 'cousin']);
        expect(FamilyLayout.path(data, 'me', 'mil')).toEqual(['me', 'wife', 'mil']);
    });
});

describe('FamilyTree (DOM)', () => {
    it('builds cards, selects, refocuses and copies data', () => {
        const host = document.createElement('div');

        document.body.appendChild(host);

        const tree = new FamilyTree(host, {data: data, focus: 'me', home: 'me', view: {up: 1, down: 1}, duration: 0, caption: (x) => x.id});
        const events: string[] = [];

        tree.on('select', (s) => events.push(`select:${s?.id}`)).on('focusChange', (f) => events.push(`focus:${f.id}`));
        expect(host.querySelectorAll('.ft-card').length).toBe(tree.getView().boxes.length);
        expect(host.querySelector('.ft-card.ft-focus')?.getAttribute('data-id')).toBe('me');
        expect(host.querySelector('.ft-home')).not.toBeNull();
        expect(host.querySelectorAll('.ft-lines path').length).toBeGreaterThan(0);

        tree.select('sis');
        expect(tree.getSelection()).toBe('sis');
        tree.setFocus('uncle');
        expect(tree.getFocus()).toBe('uncle');
        expect(host.querySelector('[data-id="cousin"]')).not.toBeNull();
        expect(events).toEqual(['select:sis', 'focus:uncle']);

        const d = tree.getData();

        (d.people as FamilyPerson[]).length = 0;
        expect(tree.getData().people.length).toBe(data.people.length);

        tree.highlight(['uncle', 'cousin']);
        expect(host.querySelectorAll('.ft-card.ft-dim').length).toBeGreaterThan(0);
        tree.destroy();
        expect(host.children.length).toBe(0);
    });
});
