// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { TrendStat } from '../src/widget/TrendStat';

describe('TrendStat', () => {
    it('computes the delta and its direction', () => {
        expect(TrendStat.delta(12, 10)).toEqual({value: 2, direction: 'up', good: true});
        expect(TrendStat.delta(8, 10, 'percent')).toEqual({value: -20, direction: 'down', good: false});
        expect(TrendStat.delta(8, 10, 'abs', 'down')).toEqual({value: -2, direction: 'down', good: true});
        expect(TrendStat.delta(5, 5)).toEqual({value: 0, direction: 'flat', good: null});
        expect(TrendStat.delta(5, null)).toEqual({value: null, direction: 'flat', good: null});
        expect(TrendStat.delta(5, 0, 'percent')).toEqual({value: null, direction: 'up', good: true});
    });

    it('scales the sparkline into the box', () => {
        expect(TrendStat.sparkPoints([])).toEqual([]);
        expect(TrendStat.sparkPoints([3])).toEqual([[100, 15]]);
        expect(TrendStat.sparkPoints([1, 1])).toEqual([[0, 15], [100, 15]]);
        expect(TrendStat.sparkPoints([0, 10, 5])).toEqual([[0, 28.5], [50, 1.5], [100, 15]]);
    });

    it('renders value, delta, label and sparkline', () => {
        const host = document.body.appendChild(document.createElement('div'));
        const stat = new TrendStat(host, {value: 42, previous: 40, series: [30, 35, 40, 42], label: 'Runs', deltaText: 'vs. yesterday', good: 'down', animate: false});
        const root = stat.element;

        expect(root.querySelector('.wg-trend-value')?.textContent).toBe('42');
        expect(root.querySelector('.wg-trend-delta-value')?.textContent).toBe('▲ +2');
        expect(root.querySelector<HTMLElement>('.wg-trend-delta')?.dataset.good).toBe('bad');
        expect(root.querySelector('.wg-trend-delta-text')?.textContent).toBe(' vs. yesterday');
        expect(root.querySelector('.wg-trend-label')?.textContent).toBe('Runs');
        expect(root.querySelectorAll('.wg-trend-spark polyline').length).toBe(1);

        stat.setValue(30, 40, [40, 30], false);
        expect(root.querySelector('.wg-trend-value')?.textContent).toBe('30');
        expect(root.querySelector<HTMLElement>('.wg-trend-delta')?.dataset.good).toBe('good');

        stat.setValue(30, null, []);
        expect(root.querySelector<HTMLElement>('.wg-trend-delta')?.style.display).toBe('none');
        expect(root.querySelectorAll('.wg-trend-spark polyline').length).toBe(0);
        stat.destroy();
        expect(host.children.length).toBe(0);
    });
});
