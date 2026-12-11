import { describe, expect, it } from 'vitest';
import { ReleaseIndex as R, ReleasePackage } from '../src/chart/ReleaseIndex';

const D = 86_400_000;

const pkgs: ReleasePackage[] = [
    {name: 'app', releases: [
        {version: '1.0.0', date: 10 * D, deps: {lib: '^1.0.0', util: '~0.2.0'}},
        {version: '2.0.0', date: 40 * D, deps: {lib: '^2.0.0', util: '^0.3.0'}},
        {version: '2.1.0', date: 60 * D, deps: {lib: '^1.0.0', ghost: '^1.0.0'}}
    ]},
    {name: 'lib', releases: [
        {version: '1.0.0', date: 0, deps: {util: '>=0.2.0 <0.3.0'}},
        {version: '1.1.0', date: 20 * D},
        {version: '2.0.0', date: 30 * D},
        {version: '1.2.0', date: 35 * D},
        {version: '2.1.0-beta.1', date: 45 * D}
    ]},
    {name: 'util', releases: [
        {version: '0.2.0', date: 0},
        {version: '0.2.5', date: 5 * D},
        {version: '0.3.0', date: 15 * D}
    ]}
];

describe('ReleaseIndex semver', () => {
    it('parses and orders versions incl. prereleases', () => {
        expect(R.parse('v1.2.3-beta.2+b')).toEqual({major: 1, minor: 2, patch: 3, pre: ['beta', '2']});
        expect(R.parse('1.2')).toBeNull();
        const sorted = ['1.0.0', '1.0.0-rc.1', '1.0.0-alpha', '1.0.0-alpha.1', '0.9.9', '1.0.0-beta.11', '1.0.0-beta.2']
            .sort(R.compareStrings);
        expect(sorted).toEqual(['0.9.9', '1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0']);
    });

    it('matches npm ranges', () => {
        const yes: [string, string][] = [
            ['1.9.9', '^1.2.3'], ['0.2.9', '^0.2.3'], ['0.0.3', '^0.0.3'], ['1.2.9', '~1.2.3'], ['1.9.0', '~1'],
            ['1.4.0', '1.x'], ['2.0.0', '*'], ['1.2.7', '1.2'], ['1.5.0', '>=1.2 <2'], ['3.0.0', '1 || >=3'],
            ['1.5.0', '1.2.3 - 1.6'], ['2.0.0', '>1.9'], ['1.2.3', '= 1.2.3'], ['1.3.0-beta.2', '^1.3.0-beta.1'], ['1.0.0', '']
        ];
        const no: [string, string][] = [
            ['2.0.0', '^1.2.3'], ['0.3.0', '^0.2.3'], ['0.0.4', '^0.0.3'], ['1.3.0', '~1.2.3'], ['1.7.0', '1.2.3 - 1.6'],
            ['1.9.5', '>1.9'], ['1.4.0-beta.1', '^1.3.0'], ['1.4.0-beta.1', '^1.3.0-beta.1'], ['1.0.0', 'nonsense'], ['1.3.0', '<=1.2']
        ];
        for (const [v, r] of yes) {
            expect(R.satisfies(v, r), `${v} in ${r}`).toBe(true);
        }
        for (const [v, r] of no) {
            expect(R.satisfies(v, r), `${v} not in ${r}`).toBe(false);
        }
    });
});

describe('ReleaseIndex history', () => {
    const idx = new R(pkgs, 100 * D);

    it('lets a release last until the next of its major, parallel majors on lanes', () => {
        const lib = idx.spans('lib');
        expect(lib.map((s) => s.version)).toEqual(['1.0.0', '1.1.0', '2.0.0', '1.2.0', '2.1.0-beta.1']);
        const s = (v: string) => lib.find((x) => x.version === v)!;
        expect(s('1.0.0').end).toBe(20 * D);
        // 1.1.0 → 1.2.0 (patched after 2.0.0, so major 1 is still maintained) …
        expect(s('1.1.0').end).toBe(35 * D);
        // … 1.2.0 is the last of 1.x and nothing newer came after it: runs to now
        expect(s('1.2.0').end).toBe(100 * D);
        expect(idx.lanes('lib')).toBe(2);
        expect(s('2.0.0').lane).not.toBe(s('1.0.0').lane);
        expect(s('2.0.0').majorStart).toBe(true);
        // util: 0.2.x superseded by 0.3.0 → one lane
        expect(idx.spans('util')[1]!.end).toBe(15 * D);
        expect(idx.lanes('util')).toBe(1);
        expect(idx.inEffect('lib', 36 * D).map((x) => x.version).sort()).toEqual(['1.2.0', '2.0.0']);
    });

    it('resolves ranges at an install time', () => {
        expect(idx.resolve('lib', '^1.0.0', 25 * D)?.version).toBe('1.1.0');
        expect(idx.resolve('lib', '^1.0.0', 99 * D)?.version).toBe('1.2.0');
        expect(idx.resolve('lib', '^1.0.0', 99 * D, 'oldest')?.version).toBe('1.0.0');
        expect(idx.resolve('lib', '^3', 99 * D)).toBeNull();
        expect(idx.resolve('lib', '^2.0.0', 99 * D)?.version).toBe('2.0.0');
        expect(idx.newestAt('lib', 99 * D)?.version).toBe('2.0.0');
    });

    it('builds trees per strategy with behind and missing edges', () => {
        const t = idx.tree('app@1.0.0', 'release');
        expect(t.at).toBe(10 * D);
        expect([...t.depth.keys()].sort()).toEqual(['app@1.0.0', 'lib@1.0.0', 'util@0.2.5']);
        expect(t.depth.get('util@0.2.5')).toBe(1);
        expect(t.maxDepth).toBe(1);
        const today = idx.tree('app@1.0.0', 'latest');
        expect(today.depth.has('lib@1.2.0')).toBe(true);
        expect(today.edges.find((e) => e.name === 'lib')!.behind).toBe(1);
        const old = idx.tree('app@1.0.0', 'oldest');
        expect(old.depth.has('util@0.2.0')).toBe(true);
        const at = idx.tree('app@1.0.0', 'cursor', 25 * D);
        expect(at.depth.has('lib@1.1.0')).toBe(true);
        expect(idx.tree('app@1.0.0', 'cursor', 0).at).toBe(10 * D);
        const late = idx.tree('app@2.1.0', 'release');
        expect(late.edges.find((e) => e.name === 'ghost')).toMatchObject({to: null, version: null});
        expect(late.edges.find((e) => e.name === 'lib')).toMatchObject({version: '1.2.0', behind: 1, newest: '2.0.0'});
        // lib@1.2.0 has no deps; the depth-2 util comes only through lib@1.0.0
        expect(idx.tree('app@1.0.0', 'release').edges.some((e) => e.from === 'lib@1.0.0' && e.depth === 1)).toBe(true);
    });

    it('finds clients and orders rows by dependency depth', () => {
        expect(idx.clients('util@0.2.5', 'release').sort()).toEqual(['app@1.0.0']);
        expect(idx.clients('lib@1.2.0', 'release')).toEqual(['app@2.1.0']);
        expect(idx.clients('lib@1.2.0', 'latest').sort()).toEqual(['app@1.0.0', 'app@2.1.0']);
        expect(idx.order('app')).toEqual(['app', 'lib', 'util']);
        expect(idx.order('lib')).toEqual(['lib', 'util', 'app']);
        const rows = R.rows(['a', 'b'], (n) => (n === 'a' ? 2 : 1), 10, 20, 4);
        expect(rows).toEqual([{name: 'a', y: 10, h: 40, lanes: 2}, {name: 'b', y: 54, h: 20, lanes: 1}]);
    });

    it('converts npm packuments', () => {
        const out = R.fromNpm([{
            name: 'x', description: 'd',
            time: {'created': '2020-01-01T00:00:00Z', '1.0.0': '2020-01-02T00:00:00Z', '1.1.0': '2021-01-02T00:00:00Z'},
            versions: {'1.0.0': {dependencies: {y: '^1'}}, '1.1.0': {deprecated: 'no'}, 'bad': {}}
        }, {nope: 1}], Date.parse('2020-06-01'));
        expect(out).toHaveLength(1);
        expect(out[0]!.releases).toEqual([
            {version: '1.0.0', date: Date.parse('2020-01-02T00:00:00Z'), deps: {y: '^1'}},
            {version: '1.1.0', date: Date.parse('2021-01-02T00:00:00Z'), deprecated: true}
        ]);
        const cut = R.fromNpm([{name: 'z', time: {'1.0.0': '2019-01-01', '1.0.1': '2019-02-01', '2.0.0': '2019-03-01'},
            versions: {'1.0.0': {}, '1.0.1': {}, '2.0.0': {}}}], Date.parse('2020-01-01'));
        expect(cut[0]!.releases.map((r) => r.version)).toEqual(['1.0.1', '2.0.0']);
    });
});
