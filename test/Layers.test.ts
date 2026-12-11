import { describe, expect, it } from 'vitest';
import { ImageHistory, LayerIndex } from '../src/chart/LayerIndex';
import { TreemapLayout } from '../src/chart/TreemapLayout';

const history: ImageHistory = {
    layers: [
        {digest: 'base', command: 'FROM base', files: [
            {path: '/bin/sh', size: 100, hash: 'sh1'},
            {path: '/etc/passwd', size: 10, hash: 'pw1'},
            {path: '/usr/lib/libc.so.6', size: 500, hash: 'c1'},
            {path: '/usr/share/doc/a/copyright', size: 5, hash: 'd1'}
        ]},
        {digest: 'apt', command: 'RUN apt-get install', files: [
            {path: '/var/lib/apt/lists/main', size: 300},
            {path: '/var/lib/apt/lists/sec', size: 50},
            {path: '/usr/bin/py', size: 200, hash: 'py1'},
            {path: '/etc/passwd', size: 12, hash: 'pw2'}
        ]},
        {digest: 'clean', command: 'RUN rm -rf /var/lib/apt/lists', files: [
            {path: '/var/lib/apt/.wh.lists'},
            {path: '/etc/passwd', size: 14, hash: 'pw3'}
        ]},
        {digest: 'app', command: 'COPY . /app', files: [
            {path: '/app/main.py', size: 40, hash: 'm1'},
            {path: '/usr/share/doc/.wh..wh..opq'}
        ]},
        {digest: 'app2', command: 'COPY . /app', files: [
            {path: '/app/main.py', size: 44, hash: 'm2'},
            {path: '/app/util.py', size: 8, hash: 'u1'}
        ]}
    ],
    versions: [
        {tag: '1', created: 1, layers: ['base', 'apt', 'clean', 'app']},
        {tag: '2', created: 2, layers: ['base', 'apt', 'clean', 'app2']}
    ]
};

describe('LayerIndex', () => {
    it('merges layers with whiteouts and opaque dirs', () => {
        const ix = new LayerIndex(history);
        const t = ix.tree('1');
        expect(LayerIndex.find(t, '/var/lib/apt/lists')).toBeNull();
        expect(LayerIndex.find(t, '/usr/share/doc/a/copyright')).toBeNull();
        const pw = LayerIndex.find(t, '/etc/passwd');
        expect(pw?.size).toBe(14);
        expect(pw?.layer).toBe(2);
        expect(pw?.writes.map((w) => w.layer)).toEqual([0, 1, 2]);
        expect(t.size).toBe(100 + 14 + 500 + 200 + 40);
        expect(t.files).toBe(5);
        expect(LayerIndex.find(t, '/usr')?.layerBytes).toEqual([500, 200, 0, 0]);
        expect(LayerIndex.find(t, '/usr')?.layer).toBe(0);
        // biggest first
        expect(t.children[0]?.name).toBe('usr');
    });

    it('counts wasted bytes once per write', () => {
        const s = new LayerIndex(history).summary('1');
        // lists 350 deleted, passwd 10 + 12 overwritten, doc 5 deleted
        expect(s.wasted).toBe(350 + 22 + 5);
        expect(s.bytes).toBe(615 + 562 + 14 + 40);
        expect(s.waste[0]).toMatchObject({path: '/var/lib/apt/lists/main', bytes: 300, removed: true, by: 2});
        expect(s.waste.find((w) => w.path === '/etc/passwd')).toMatchObject({bytes: 22, removed: false, by: 2});
        expect(s.layers[1]).toMatchObject({added: 3, modified: 1, wasted: 362});
        expect(s.layers[2]?.removed).toBe(2);
        expect(s.layers[3]?.removed).toBe(1);
        expect(s.efficiency).toBeCloseTo(t1Visible() / s.bytes, 6);
    });

    it('diffs two versions by hash', () => {
        const ix = new LayerIndex(history);
        const d = ix.diff('1', '2');
        // v2 has no opaque whiteout over /usr/share/doc, so the copyright file is back
        expect(d.counts).toEqual({added: 2, removed: 0, changed: 1, same: 4});
        const app = LayerIndex.find(d, '/app');
        expect(app?.status).toBe('changed');
        expect(LayerIndex.find(d, '/app/util.py')?.status).toBe('added');
        expect(LayerIndex.find(d, '/app/main.py')).toMatchObject({status: 'changed', before: 40, after: 44});
        expect(LayerIndex.find(d, '/usr/lib')?.status).toBe('same');
        expect(LayerIndex.find(d, '/usr/share')?.status).toBe('added');
        const back = ix.diff('2', '1');
        expect(LayerIndex.find(back, '/app/util.py')).toMatchObject({status: 'removed', weight: 8});
        expect(ix.diff(null, '1').counts.added).toBe(5);
    });

    it('follows a path through the versions and knows layer reuse', () => {
        const ix = new LayerIndex(history);
        expect(ix.pathHistory('/app/main.py').map((p) => p.status)).toEqual([null, 'changed']);
        expect(ix.pathHistory('/app/util.py').map((p) => p.status)).toEqual([null, 'added']);
        expect(ix.usedBy('base')).toEqual(['1', '2']);
        expect(ix.firstUse('app2')).toBe('2');
        expect(ix.previous('2')).toBe('1');
    });

    it('formats and categorises', () => {
        expect(LayerIndex.formatBytes(999)).toBe('999 B');
        expect(LayerIndex.formatBytes(1_234_567)).toBe('1.2 MB');
        expect(LayerIndex.formatBytes(-2500)).toBe('−2.5 kB');
        expect(LayerIndex.category('/usr/lib/x86_64-linux-gnu/libssl.so.3')).toBe('library');
        expect(LayerIndex.category('/usr/bin/bash')).toBe('binary');
        expect(LayerIndex.category('/app/.git/objects/pack/p.pack')).toBe('vcs');
        expect(LayerIndex.category('/var/lib/apt/lists/x')).toBe('package-db');
        expect(LayerIndex.category('/etc/hosts')).toBe('config');
        expect(LayerIndex.category('/app/main.py')).toBe('code');
        expect(LayerIndex.normalize('usr//lib/')).toBe('/usr/lib');
    });
});

function t1Visible(): number {
    return 100 + 14 + 500 + 200 + 40;
}

describe('TreemapLayout', () => {
    it('squarify fills the rect exactly with areas ∝ values', () => {
        const values = [6, 6, 4, 3, 2, 2, 1, 0];
        const rect = {x: 10, y: 20, w: 600, h: 400};
        const rs = TreemapLayout.squarify(values, rect);
        const total = 24;
        values.forEach((v, i) => {
            const r = rs[i]!;
            expect(r.w * r.h).toBeCloseTo(rect.w * rect.h * v / total, 4);
            if (v > 0) {
                expect(r.x).toBeGreaterThanOrEqual(rect.x - 1e-9);
                expect(r.y + r.h).toBeLessThanOrEqual(rect.y + rect.h + 1e-6);
                expect(Math.max(r.w / r.h, r.h / r.w)).toBeLessThan(3);
            }
        });
        // no overlaps
        for (let i = 0; i < rs.length; i++) {
            for (let j = i + 1; j < rs.length; j++) {
                const a = rs[i]!, b = rs[j]!;
                const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
                const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
                expect(ox > 1e-6 && oy > 1e-6).toBe(false);
            }
        }
    });

    it('nest opens groups with headers and stops at small groups', () => {
        type N = {v: number; c: N[]};
        const leaf = (v: number): N => ({v, c: []});
        const root: N = {v: 0, c: [{v: 0, c: [leaf(50), leaf(30)]}, {v: 0, c: [leaf(1), leaf(1)]}, leaf(18)]};
        const value = (n: N): number => n.c.length > 0 ? n.c.reduce((s, c) => s + value(c), 0) : n.v;
        const cells = TreemapLayout.nest(root, {x: 0, y: 0, w: 300, h: 200}, {children: (n) => n.c, value, header: 14, pad: 2});
        expect(cells[0]).toMatchObject({depth: 0, leaf: false, parent: -1});
        const big = cells.find((c) => c.node === root.c[0])!;
        expect(big.leaf).toBe(false);
        const kids = cells.filter((c) => c.parent === cells.indexOf(big));
        expect(kids).toHaveLength(2);
        kids.forEach((k) => expect(k.y).toBeGreaterThanOrEqual(big.y + 14 - 1e-9));
        // the tiny group (2 of 101) cannot open
        expect(cells.find((c) => c.node === root.c[1])?.leaf).toBe(true);
        const i = TreemapLayout.hit(cells, kids[0]!.x + 1, kids[0]!.y + 1);
        expect(cells[i]?.node).toBe(kids[0]!.node);
    });
});
