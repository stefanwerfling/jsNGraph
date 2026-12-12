// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ImageHistory, LayerIndex } from '../src/chart/LayerIndex';
import { LayerHistory } from '../src/chart/LayerHistory';
import { LayerTreemap } from '../src/chart/LayerTreemap';
import { FakeCanvas } from './support/FakeCanvas';

beforeAll(() => FakeCanvas.install());

const charts: Array<{destroy(): void}> = [];
afterEach(() => charts.splice(0).forEach((c) => c.destroy()));
const host = (): HTMLElement => document.body.appendChild(document.createElement('div'));

const history: ImageHistory = {
    layers: [
        {digest: 'base', command: 'FROM base', files: [{path: '/usr/lib/libc.so.6', size: 500, hash: 'c'}, {path: '/etc/passwd', size: 10, hash: 'p1'}]},
        {digest: 'a1', command: 'COPY . /app', files: [{path: '/app/src/main.py', size: 40, hash: 'm1'}, {path: '/app/old.py', size: 9, hash: 'o'}]},
        {digest: 'a2', command: 'COPY . /app', files: [{path: '/app/src/main.py', size: 44, hash: 'm2'}, {path: '/etc/passwd', size: 12, hash: 'p2'}]}
    ],
    versions: [
        {tag: '1', created: 1, layers: ['base', 'a1']},
        {tag: '2', created: 2, layers: ['base', 'a2']}
    ]
};

describe('LayerTreemap', () => {
    it('opens folders, follows versions and reports against the compared one', () => {
        const map = new LayerTreemap(host(), {data: history, compare: '1'});
        charts.push(map);
        const paths: string[] = [];
        map.on('pathChange', (p) => paths.push(p));
        expect(map.getVersion()).toBe('2');
        expect(map.getCompare()).toBe('1');

        map.focusPath('/app/src/main.py', false);
        expect(map.getPath()).toBe('/app/src');
        expect(paths).toEqual(['/app/src']);
        const info = map.info('/app/src/main.py');
        expect(info).toMatchObject({size: 44, before: 40, status: 'changed', layer: 1, command: 'COPY . /app'});
        expect(map.info('/app/old.py')).toBeNull();

        // removed files only exist as ghosts while colouring by change
        map.setColorBy('diff');
        expect(map.info('/app/old.py')).toMatchObject({status: 'removed', size: 0, before: 9});

        // a version without the open folder falls back to the nearest one that exists (in 'diff' mode the folder
        // would stay as a ghost of removed files)
        map.setData({...history, versions: [history.versions[0]!, {tag: '2', created: 2, layers: ['base']}]}, '2');
        expect(map.getPath()).toBe('/app/src');
        map.setColorBy('layer');
        map.setData({...history, versions: [history.versions[0]!, {tag: '2', created: 2, layers: ['base']}]}, '2');
        expect(map.getPath()).toBe('/');
        map.up();
        map.resetView();
        expect(map.layerColor(0)).toBe(LayerTreemap.PALETTE[0]);
        expect(map.layerColor(LayerTreemap.PALETTE.length)).toBe(LayerTreemap.PALETTE[0]);
        expect(map.on('hover', () => undefined)).toBe(map);
    });

    it('runs without its own breadcrumb and tooltip (host renders them)', () => {
        const map = new LayerTreemap(host(), {data: history, crumb: false, tooltip: false});
        charts.push(map);
        const paths: string[] = [];
        map.on('pathChange', (p) => paths.push(p));
        map.focusPath('/app/src', false);
        expect(map.getPath()).toBe('/app/src');
        map.up();
        expect(paths).toEqual(['/app/src', '/app']);
        expect(map.info('/app/src/main.py')).toMatchObject({size: 44});
    });

    it('LayerHistory shares an index and keeps the selection', () => {
        const index = new LayerIndex(history);
        const hist = new LayerHistory(host(), {data: index, version: '1', compare: '2'});
        charts.push(hist);
        expect(hist.getIndex()).toBe(index);
        expect(hist.getVersion()).toBe('1');
        hist.setSelection('2', '2');
        expect(hist.getVersion()).toBe('2');
        hist.highlightLayer('base');
        hist.setWaste(false);
        expect(hist.off('versionClick', () => undefined)).toBe(hist);
    });
});
