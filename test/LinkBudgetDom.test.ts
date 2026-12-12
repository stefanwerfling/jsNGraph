// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FiberElement, LinkBudget } from '../src/chart/LinkBudget';
import { LinkBudgetHover, LinkBudgetView } from '../src/chart/LinkBudgetView';
import { FakeCanvas } from './support/FakeCanvas';

beforeAll(() => FakeCanvas.install());

const views: LinkBudgetView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));
const host = (): HTMLElement => document.body.appendChild(document.createElement('div'));

const chain: FiberElement[] = [
    {id: 'olt', kind: 'olt', label: 'OLT', tx: 3, connectors: 1},
    {id: 'sp', kind: 'splitter', label: 'SP', ratio: 4, connectors: 2, cable: {kind: 'feeder', length: 1000}},
    {id: 'ont', kind: 'ont', label: 'ONT', connectors: 1, cable: {kind: 'drop', length: 50}}
];

describe('LinkBudgetView', () => {
    it('computes, selects, reacts to scenarios and copies its outputs', () => {
        const view = new LinkBudgetView(host(), {elements: chain, speed: 0});
        views.push(view);
        const selected: Array<string | null> = [];
        const results: number[] = [];
        view.on('select', (id) => selected.push(id)).on('change', (r) => results.push(r.rx));

        expect(view.getResult().onts).toBe(4);
        view.select('sp');
        view.select('nope');
        expect(selected).toEqual(['sp', null]);

        view.setScenario(LinkBudget.SCENARIOS.worst);
        expect(results).toHaveLength(1);
        expect(results[0]).toBeLessThan(LinkBudget.compute(chain).rx);

        const r = view.getResult();
        r.steps[0]!.loss = 99;
        expect(view.getResult().steps[0]!.loss).not.toBe(99);
        const els = view.getElements();
        els[1]!.cable!.length = 1;
        expect(view.getElements()[1]!.cable!.length).toBe(1000);

        view.select('ont');
        view.setData(chain.filter((e) => e.id !== 'ont'));
        expect(view.getSelection()).toBeNull();
        view.setSpeed(2);
        expect(view.getSpeed()).toBe(2);
        view.setTheme('light');
        view.highlight('sp:cable');
    });

    it('hovers and clicks elements on the canvas', () => {
        const el = host();
        const view = new LinkBudgetView(el, {elements: chain, speed: 0, profile: false});
        views.push(view);
        const hovers: Array<LinkBudgetHover | null> = [];
        view.on('hover', (h) => hovers.push(h));
        const canvas = el.querySelector('canvas')!;
        // without a size the view keeps scale 1 at the origin: the first node sits at (60, 60)
        canvas.dispatchEvent(new PointerEvent('pointermove', {clientX: 60, clientY: 60}));
        expect(hovers[0]).toMatchObject({type: 'element', id: 'olt'});
        expect(hovers[0]!.step.out).toBeCloseTo(2.75, 9);
        canvas.dispatchEvent(new MouseEvent('click', {clientX: 60, clientY: 60}));
        expect(view.getSelection()).toBe('olt');
        canvas.dispatchEvent(new PointerEvent('pointerleave'));
        expect(hovers[hovers.length - 1]).toBeNull();
    });
});
