// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AtlasPass, ModelAtlas } from '../src/chart/ModelAtlas';
import { AtlasStage, ModelAtlasLayout } from '../src/chart/ModelAtlasLayout';
import { FakeCanvas } from './support/FakeCanvas';

const stages = (layers: number): AtlasStage[] => [
    {id: 'emb', label: 'Embedding', kind: 'embedding'},
    ...Array.from({length: layers}, (_, i): AtlasStage => ({
        id: 'L' + i, label: 'Layer ' + i, kind: i % 4 === 3 ? 'attention' : 'memory', group: Math.floor(i / 4), experts: 16
    })),
    {id: 'head', label: 'Head', kind: 'head'}
];

describe('ModelAtlasLayout', () => {
    it('places sheets centred, with wider gaps between groups and around the ends', () => {
        const xs = ModelAtlasLayout.place(stages(8), {spacing: 10, groupGap: 5, edgeGap: 20});
        expect(xs).toHaveLength(10);
        expect(xs[0]! + xs[9]!).toBeCloseTo(0, 9);
        const gaps = xs.slice(1).map((x, i) => x - xs[i]!);
        expect(gaps[0]).toBe(30);            // embedding → first layer
        expect(gaps[1]).toBe(10);            // inside a group
        expect(gaps[4]).toBe(15);            // L3 → L4: next group
        expect(gaps[8]).toBe(30);            // last layer → head
        expect(ModelAtlasLayout.place([])).toEqual([]);
    });

    it('folds a vector keeping the strongest signed value per cell and normalises by a percentile', () => {
        const v = [0.1, -3, 0.2, 0.5, 2, -0.1, 0, 0];
        expect(Array.from(ModelAtlasLayout.fold(v, 2, 2))).toEqual([-3, 0.5, 2, 0]);
        expect(Array.from(ModelAtlasLayout.fold([], 2, 1))).toEqual([0, 0]);
        expect(Array.from(ModelAtlasLayout.fold([NaN, 1], 1, 1))).toEqual([1]);
        const n = ModelAtlasLayout.normalize([1, 2, 3, 100], 0.5);
        expect(n[1]).toBeCloseTo(1, 6);       // the median-ish value lands at 1
        expect(n[3]).toBe(1);                 // outliers saturate
        expect(Array.from(ModelAtlasLayout.normalize([0, 0]))).toEqual([0, 0]);
        expect(ModelAtlasLayout.normalize([-4, 2], 0)[0]).toBe(-1);
    });

    it('finds the strongest cells and matches threads by rank', () => {
        expect(ModelAtlasLayout.strongest([0.1, -0.9, 0.5, 0.9], 3)).toEqual([1, 3, 2]);
        const t = ModelAtlasLayout.threads([0, 1, 0.5], [0.7, 0, -0.2], 2);
        expect(t).toEqual([{a: 1, b: 0, rank: 0}, {a: 2, b: 2, rank: 1}]);
        expect(ModelAtlasLayout.threads([1], [1, 2], 5)).toHaveLength(1);
    });

    it('maps cells to the sheet, the pulse to stages and back', () => {
        const c = ModelAtlasLayout.cell(0, 4, 2, 40, 20);
        expect(c).toEqual({u: -15, v: 5});
        expect(ModelAtlasLayout.cell(7, 4, 2, 40, 20)).toEqual({u: 15, v: -5});
        expect(ModelAtlasLayout.front(0, 4)).toMatchObject({s: -1, gap: -1, reached: -1});
        expect(ModelAtlasLayout.front(1, 4)).toMatchObject({s: 4, gap: 3, reached: 3});
        for (let i = 0; i < 4; i++) {
            expect(ModelAtlasLayout.front(ModelAtlasLayout.progressAt(i, 4), 4).reached).toBe(i);
        }
        expect(ModelAtlasLayout.front(NaN, 4).s).toBe(-1);
        expect(ModelAtlasLayout.bankGrid(256)).toEqual({cols: 16, rows: 16});
        expect(ModelAtlasLayout.bankGrid(10)).toEqual({cols: 4, rows: 3});
    });

    it('tests points in polygons and hashes to [0, 1)', () => {
        const sq = [{x: 0, y: 0}, {x: 10, y: 0}, {x: 10, y: 10}, {x: 0, y: 10}];
        expect(ModelAtlasLayout.inPolygon(5, 5, sq)).toBe(true);
        expect(ModelAtlasLayout.inPolygon(15, 5, sq)).toBe(false);
        const h = Array.from({length: 100}, (_, i) => ModelAtlasLayout.hash(i));
        expect(Math.min(...h)).toBeGreaterThanOrEqual(0);
        expect(Math.max(...h)).toBeLessThan(1);
        expect(ModelAtlasLayout.hash(7)).toBe(ModelAtlasLayout.hash(7));
    });
});

describe('ModelAtlas', () => {
    beforeAll(() => FakeCanvas.install());
    const rect = HTMLElement.prototype.getBoundingClientRect;
    beforeAll(() => {
        HTMLElement.prototype.getBoundingClientRect = function (): DOMRect {
            return {x: 0, y: 0, left: 0, top: 0, right: 900, bottom: 500, width: 900, height: 500, toJSON: () => ({})} as DOMRect;
        };
    });
    afterAll(() => {
        HTMLElement.prototype.getBoundingClientRect = rect;
    });
    const made: ModelAtlas[] = [];
    afterEach(() => made.splice(0).forEach((a) => a.destroy()));
    const create = (): ModelAtlas => {
        const el = document.body.appendChild(document.createElement('div'));
        const a = new ModelAtlas(el, {callouts: ['emb', {id: 'L1', below: true}]});
        made.push(a);
        a.setModel({stages: stages(8)});
        return a;
    };
    const draw = (a: ModelAtlas, ms: number): boolean =>
        (a as unknown as {draw(c: CanvasRenderingContext2D, t: number): boolean}).draw(a.element.querySelector('canvas')!.getContext('2d')!, ms);
    const pass = (): AtlasPass => ({
        input: ' fox', output: ' jumps',
        activations: Array.from({length: 10}, (_, i) => Array.from({length: 64}, (_, d) => Math.sin(d * (i + 1)))),
        experts: Array.from({length: 10}, (_, i) => (i === 0 || i === 9 ? null : [{id: 3, weight: 0.6}, {id: 9, weight: 0.4}])),
        attention: Array.from({length: 10}, (_, i) => (i % 4 === 0 ? [0.5, 0.2, 0.3] : null)),
        context: ['The', ' quick', ' fox']
    });

    it('runs a pass through every stage and reports progress and the end', () => {
        const a = create();
        const reached: number[] = [];
        const ends: (string | null)[] = [];
        a.on('progress', (p) => reached.push(p.stage)).on('passEnd', (e) => ends.push(e.output));
        a.setPass(pass());
        expect(a.playing).toBe(true);
        expect(a.getProgress()).toBe(0);
        a.advance(0);
        for (let i = 0; i < 200 && a.playing; i++) {
            a.advance(0.05);
            expect(draw(a, i * 50)).toBe(true);
        }
        expect(a.getProgress()).toBe(1);
        expect(ends).toEqual([' jumps']);
        expect(reached[0]).toBe(-1);
        expect(reached[reached.length - 1]).toBe(9);
        expect(new Set(reached).size).toBe(11);
        a.setSpeed(-1).setSpeed(2).play();
        expect(a.playing).toBe(true);
        a.pause();
        expect(a.playing).toBe(false);
        a.setProgress(a.progressOf('L3'));
        expect(ModelAtlasLayout.front(a.getProgress(), 10).reached).toBe(4);
    });

    it('opens and closes stages, highlights, copies its inputs and idles when paused', () => {
        const a = create();
        const focus: (string | null)[] = [];
        a.on('focusChange', (f) => focus.push(f.id));
        const p = pass();
        a.setPass(p, {animate: false});
        expect(a.playing).toBe(false);
        (p.activations as unknown[])[3] = null;
        a.focusStage('L3').focusStage('L3').focusStage('nope');
        expect(focus).toEqual(['L3', null]);
        a.focusStage('L4');
        for (let t = 0; t < 1500; t += 16) {
            draw(a, t);
        }
        expect(a.getFocus()).toBe('L4');
        a.resetView();
        expect(a.getFocus()).toBe(null);
        a.highlight(['L1', 'L2']).highlight(null).setColorBy('kind').setCallouts(['head']);
        expect(a.getModel().stages).toHaveLength(10);
        expect(a.stagePoint('nope')).toBe(null);
        expect(a.stagePoint('L2')).not.toBe(null);
        expect(a.getCamera().distance).toBeGreaterThan(0);
        const ambientless = new ModelAtlas(document.body.appendChild(document.createElement('div')), {ambient: false});
        made.push(ambientless);
        ambientless.setModel({stages: stages(4)});
        for (let t = 0; t < 2000; t += 16) {
            draw(ambientless, t);
        }
        expect(draw(ambientless, 2016)).toBe(false);
        a.setPaused(true);
        expect(a.paused).toBe(true);
        for (let t = 2000; t < 4000; t += 16) {
            draw(a, t);
        }
        expect(draw(a, 4016)).toBe(false);
    });

    it('emits hover and click for the sheet under the pointer', () => {
        const a = create();
        a.setPass(pass(), {animate: false});
        draw(a, 0);
        const p = a.stagePoint('L4')!;
        const hovers: (string | null)[] = [];
        a.on('stageHover', (h) => hovers.push(h?.id ?? null));
        const canvas = a.element.querySelector('canvas')!;
        canvas.dispatchEvent(new PointerEvent('pointermove', {clientX: p.x, clientY: p.y + 30}));
        canvas.dispatchEvent(new PointerEvent('pointermove', {clientX: 2, clientY: 2}));
        expect(hovers[0]).toMatch(/^L\d$/);
        expect(hovers[1]).toBe(null);
    });
});
