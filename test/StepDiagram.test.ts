// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StepDiagram, StepDiagramData } from '../src/widget/StepDiagram';
import { StepDiagramGeometry } from '../src/widget/StepDiagramGeometry';

describe('StepDiagramGeometry', () => {
    const a = {x: 0, y: 0, w: 100, h: 40};

    it('picks facing sides and routes straight, Z and L shapes', () => {
        expect(StepDiagramGeometry.sides(a, {x: 200, y: 0, w: 100, h: 40})).toEqual(['right', 'left']);
        expect(StepDiagramGeometry.sides(a, {x: 0, y: 120, w: 100, h: 40})).toEqual(['bottom', 'top']);
        expect(StepDiagramGeometry.sides(a, {x: -300, y: 10, w: 100, h: 40})).toEqual(['left', 'right']);
        expect(StepDiagramGeometry.route(a, {x: 200, y: 0, w: 100, h: 40})).toEqual([{x: 100, y: 20}, {x: 200, y: 20}]);
        expect(StepDiagramGeometry.route(a, {x: 200, y: 100, w: 100, h: 40}, {fromSide: 'right', toSide: 'left'}))
            .toEqual([{x: 100, y: 20}, {x: 150, y: 20}, {x: 150, y: 120}, {x: 200, y: 120}]);
        expect(StepDiagramGeometry.route(a, {x: 200, y: 100, w: 100, h: 40}, {fromSide: 'right', toSide: 'top'}))
            .toEqual([{x: 100, y: 20}, {x: 250, y: 20}, {x: 250, y: 100}]);
        // offsets along the sides: two parallel vertical edges
        expect(StepDiagramGeometry.route(a, {x: 0, y: 120, w: 100, h: 40}, {fromAt: 0.2, toAt: 0.2}))
            .toEqual([{x: 20, y: 40}, {x: 20, y: 120}]);
        const via = StepDiagramGeometry.route(a, {x: 0, y: 200, w: 100, h: 40}, {fromSide: 'left', toSide: 'left', via: [{x: -30, y: 220}]});
        expect(via).toEqual([{x: 0, y: 20}, {x: -30, y: 20}, {x: -30, y: 220}, {x: 0, y: 220}]);
    });

    it('frames rects, walks along a route and fills placeholders', () => {
        expect(StepDiagramGeometry.frame([a, {x: 150, y: 60, w: 50, h: 20}], 10, 14)).toEqual({x: -10, y: -24, w: 220, h: 114});
        expect(StepDiagramGeometry.frame([])).toBeNull();
        const at = StepDiagramGeometry.along([{x: 0, y: 0}, {x: 100, y: 0}, {x: 100, y: 100}], 0.75);
        expect(at).toEqual({x: 100, y: 50, vertical: true});
        expect(StepDiagramGeometry.simplify([{x: 0, y: 0}, {x: 0, y: 0}, {x: 5, y: 0}, {x: 9, y: 0}])).toEqual([{x: 0, y: 0}, {x: 9, y: 0}]);
        expect(StepDiagramGeometry.fill('POST {path} via {who}', {path: '/v1/chat'})).toBe('POST /v1/chat via {who}');
    });
});

const data: StepDiagramData = {
    width: 600,
    height: 300,
    nodes: [
        {id: 'trainer', x: 20, y: 20, w: 160, h: 50, label: 'Trainer', kicker: 'trainer'},
        {id: 'proxy', x: 240, y: 200, w: 160, h: 60, label: 'Proxy', group: 'server', cells: 3, cellLabel: 'turns'},
        {id: 'agent', x: 420, y: 20, w: 160, h: 50, label: '{harness}', sub: 'speaks {api}'}
    ],
    groups: [{id: 'server', label: 'server'}],
    edges: [
        {id: 'req', from: 'trainer', to: 'proxy', label: 'request'},
        {id: 'call', from: 'agent', to: 'proxy', label: '{api}'}
    ],
    steps: [
        {title: 'Ask', text: 'The trainer asks.', nodes: ['trainer'], edges: ['req'], at: 'trainer'},
        {title: 'Call', text: '{harness} calls.', nodes: ['agent', 'proxy'], edges: ['call'], cells: {proxy: 1}},
        {title: 'Again', text: 'Second turn.', nodes: ['proxy'], cells: {proxy: 2}, at: {x: 10, y: 200}}
    ],
    variants: [
        {id: 'a', label: 'Alpha', vars: {harness: 'Alpha CLI', api: 'messages'}},
        {id: 'b', label: 'Beta', vars: {harness: 'Beta', api: 'responses'}}
    ],
    variantLabel: 'Harness'
};

describe('StepDiagram', () => {
    const made: StepDiagram[] = [];
    afterEach(() => {
        made.splice(0).forEach((d) => d.destroy());
        vi.useRealTimers();
    });
    const create = (autoplay = false): {d: StepDiagram; el: HTMLElement} => {
        const el = document.body.appendChild(document.createElement('div'));
        const d = new StepDiagram(el, {data, autoplay});
        made.push(d);
        return {d, el};
    };

    it('builds boxes, frames, edges and fills placeholders from the variant', () => {
        const {el} = create();
        expect(el.querySelectorAll('.sd-node')).toHaveLength(3);
        expect(el.querySelectorAll('.sd-group')).toHaveLength(1);
        expect(el.querySelectorAll('.sd-edge')).toHaveLength(2);
        expect(el.querySelector('[data-node="agent"] .sd-name')?.textContent).toBe('Alpha CLI');
        expect(el.querySelector('[data-node="agent"] .sd-sub')?.textContent).toBe('speaks messages');
        expect(el.querySelector('[data-edge="call"] .sd-label')?.textContent).toBe('messages');
        expect(el.querySelector('.sd-count')?.textContent).toBe('Step 1 of 3');
        expect(el.querySelector('.sd-callout-head')?.textContent).toBe('Step 1 · Ask');
        expect(el.querySelector('[data-node="trainer"]')?.classList.contains('is-on')).toBe(true);
        expect(el.querySelector('[data-edge="req"]')?.classList.contains('is-on')).toBe(true);
        expect(el.querySelector('.sd-variant-label')?.textContent).toBe('Harness');
    });

    it('steps with the buttons, keeps cells cumulative, wraps around, switches variants', () => {
        const {d, el} = create();
        const seen: number[] = [];
        const variants: string[] = [];
        d.on('step', (s) => seen.push(s.index)).on('variantChange', (v) => variants.push(v));
        const [, back, next] = Array.from(el.querySelectorAll<HTMLButtonElement>('.sd-bar > .sd-btn'));
        next!.click();
        expect(el.querySelector('.sd-callout-text')?.textContent).toBe('Alpha CLI calls.');
        expect(el.querySelectorAll('[data-node="proxy"] .sd-cell.is-full')).toHaveLength(1);
        d.next();
        expect(el.querySelector('.sd-cell-text')?.textContent).toBe('2 of 3 turns');
        d.next();
        expect(d.getIndex()).toBe(0);
        expect(el.querySelectorAll('[data-node="proxy"] .sd-cell.is-full')).toHaveLength(0);
        back!.click();
        expect(d.getIndex()).toBe(2);
        expect(seen).toEqual([1, 2, 0, 2]);

        (el.querySelector('[data-variant="b"]') as HTMLButtonElement).click();
        expect(variants).toEqual(['b']);
        expect(d.getVariant()).toBe('b');
        expect(el.querySelector('[data-node="agent"] .sd-name')?.textContent).toBe('Beta');
        expect(el.querySelector('[data-variant="b"]')?.classList.contains('is-on')).toBe(true);
        d.setVariant('nope');
        expect(d.getVariant()).toBe('b');
    });

    it('plays on a timer, pauses, steps with the keyboard, reports clicks, returns copies', () => {
        vi.useFakeTimers();
        const {d, el} = create(true);
        expect(d.playing).toBe(true);
        vi.advanceTimersByTime(3700);
        expect(d.getIndex()).toBe(1);
        d.pause();
        vi.advanceTimersByTime(10000);
        expect(d.getIndex()).toBe(1);
        expect(el.querySelector('.sd-btn')?.textContent).toBe('Play');
        d.element.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true}));
        expect(d.getIndex()).toBe(2);

        const clicks: string[] = [];
        d.on('nodeClick', (c) => clicks.push(c.id));
        (el.querySelector('[data-node="proxy"] .sd-name') as HTMLElement).click();
        expect(clicks).toEqual(['proxy']);

        const copy = d.getData();
        copy.nodes[0]!.label = 'x';
        expect(d.getData().nodes[0]!.label).toBe('Trainer');
        d.goTo(99);
        expect(d.getIndex()).toBe(2);
    });
});
