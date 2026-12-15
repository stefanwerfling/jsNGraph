// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { RollingStats } from '../src/chart/RollingStats';
import { RollingWindowChart } from '../src/chart/RollingWindowChart';
import { Random } from '../src/util/Random';
import { FakeCanvas } from './support/FakeCanvas';

const noise = (n: number, seed = 3, sd = 1): number[] => {
    const r = new Random(seed);
    return Array.from({length: n}, () => r.normal(0, sd));
};

describe('RollingStats', () => {
    it('computes centred rolling mean and std that shrink at the ends', () => {
        const {mean, std} = RollingStats.rolling([1, 2, 3, 4, 5], 3);
        expect(Array.from(mean)).toEqual([1.5, 2, 3, 4, 4.5]);
        expect(std[2]).toBeCloseTo(1, 9);
        expect(std[0]).toBeCloseTo(Math.SQRT1_2, 9);
        const gap = RollingStats.rolling([NaN, NaN, 4], 1);
        expect(Number.isNaN(gap.mean[0]!)).toBe(true);
        expect(gap.mean[2]).toBe(4);
        expect(gap.std[2]).toBe(0);
    });

    it('describes one window, clamped into the data', () => {
        const v = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
        const s = RollingStats.window(v, 5, 3);
        expect(s).toMatchObject({from: 4, to: 6, center: 5, mean: 5, min: 4, max: 6});
        expect(s.slope).toBeCloseTo(1, 9);
        expect(RollingStats.window(v, -10, 4)).toMatchObject({from: 0, to: 3});
        expect(RollingStats.window(v, 99, 4)).toMatchObject({from: 6, to: 9});
        expect(RollingStats.window([2], 0, 5).std).toBe(0);
    });

    it('fits and removes a line', () => {
        const v = Array.from({length: 50}, (_, i) => 3 + 0.5 * i);
        expect(RollingStats.slope(v)).toBeCloseTo(0.5, 9);
        expect(RollingStats.slope([1])).toBe(0);
        for (const d of RollingStats.detrend(v)) {
            expect(Math.abs(d)).toBeLessThan(1e-9);
        }
    });

    it('finds a fixed period but not one in a step or noise', () => {
        const r = new Random(5);
        const season = Array.from({length: 240}, (_, t) => 10 * Math.sin((2 * Math.PI * t) / 12) + r.normal(0, 1));
        expect(RollingStats.period(season, 3, 80)?.lag).toBe(12);
        const step = Array.from({length: 240}, (_, t) => (t > 120 ? 5 : 0) + r.normal(0, 0.5));
        expect(RollingStats.period(step, 3, 80)).toBe(null);
        expect(RollingStats.period(noise(240), 3, 80)).toBe(null);
        const acf = RollingStats.acf([1, -1, 1, -1, 1, -1], 2);
        expect(acf[0]).toBe(1);
        expect(acf[1]!).toBeLessThan(-0.5);
        expect(RollingStats.acf([2, 2, 2], 1)).toEqual([1, 0]);
    });

    it('locates a structural break and measures spread growth', () => {
        const v = noise(200, 9).map((x, t) => x + (t >= 130 ? 4 : 0));
        const b = RollingStats.breakPoint(v, 10)!;
        expect(Math.abs(b.index - 130)).toBeLessThanOrEqual(2);
        expect(b.shift).toBeGreaterThan(3);
        expect(b.score).toBeGreaterThan(15);
        expect(RollingStats.breakPoint([1, 2, 3], 8)).toBe(null);
        const fan = noise(240, 4).map((x, t) => x * (0.3 + (2.5 * t) / 240));
        expect(RollingStats.varianceRatio(fan)).toBeGreaterThan(2.5);
        expect(RollingStats.varianceRatio(noise(600, 11))).toBeLessThan(1.4);
    });
});

describe('RollingWindowChart', () => {
    beforeAll(() => FakeCanvas.install());
    const rect = HTMLElement.prototype.getBoundingClientRect;
    beforeAll(() => {
        HTMLElement.prototype.getBoundingClientRect = function (): DOMRect {
            return {x: 0, y: 0, left: 0, top: 0, right: 416, bottom: 120, width: 416, height: 120, toJSON: () => ({})} as DOMRect;
        };
    });
    afterAll(() => {
        HTMLElement.prototype.getBoundingClientRect = rect;
    });
    const made: RollingWindowChart[] = [];
    afterEach(() => made.splice(0).forEach((c) => c.destroy()));
    const create = (values: number[], opts = {}): RollingWindowChart => {
        const c = new RollingWindowChart(document.body.appendChild(document.createElement('div')), {values, label: 'Noise', ...opts});
        made.push(c);
        return c;
    };
    const draw = (c: RollingWindowChart, ms: number): boolean =>
        (c as unknown as {draw(x: CanvasRenderingContext2D, t: number): boolean}).draw(c.element.querySelector('canvas')!.getContext('2d')!, ms);

    it('reveals the series, then walks the probe and loops', () => {
        const c = create(noise(100), {speed: 50});
        const seen: number[] = [];
        c.on('probe', (e) => seen.push(e.index));
        expect(draw(c, 0)).toBe(true);
        c.advance(2);                      // reveal done
        for (let i = 0; i < 40; i++) {
            c.advance(0.1);
        }
        expect(seen.length).toBeGreaterThan(30);
        expect(Math.max(...seen)).toBeLessThanOrEqual(99);
        expect(seen.some((v, i) => i > 0 && v < seen[i - 1]!)).toBe(true);   // looped back
        expect(c.auto).toBe(true);
        c.setAuto(false);
        draw(c, 16);
        expect(draw(c, 32)).toBe(false);
    });

    it('takes probe, window, sigma and colour from the host and reports stats', () => {
        const c = create([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], {auto: false, reveal: 0, window: 3});
        const src: string[] = [];
        c.on('probe', (e) => src.push(e.source));
        c.setProbe(4).setWindow(5).setSigma(2).setColor('#ff0000').setLabel('X').setSpeed(null);
        expect(src).toEqual(['api']);
        expect(c.getWindow()).toBe(5);
        expect(c.getStats()).toMatchObject({from: 2, to: 6, mean: 5});
        expect(c.getValues()).toHaveLength(10);
        expect(RollingWindowChart.num(12345)).toBe('12.3k');
        expect(RollingWindowChart.defaultReadout(c.getStats())).toContain('μ 5.00');
        c.setValues([NaN, 1, 2], {animate: false});
        expect(c.getStats().mean).toBeCloseTo(1.5, 9);
        c.setPaused(true);
        expect(c.paused).toBe(true);
        expect(draw(c, 0)).toBe(false);
    });

    it('follows the pointer and lets go on leave', () => {
        const c = create(noise(50), {reveal: 0});
        const events: string[] = [];
        c.on('probe', (e) => events.push(`${e.source}:${Math.round(e.index)}`)).on('probeRelease', () => events.push('release'));
        const canvas = c.element.querySelector('canvas')!;
        canvas.dispatchEvent(new PointerEvent('pointermove', {clientX: 208, clientY: 60}));
        canvas.dispatchEvent(new PointerEvent('pointerleave'));
        expect(events).toEqual(['pointer:25', 'release']);
    });
});
