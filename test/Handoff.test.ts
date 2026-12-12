// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { HandoffFlow, HandoffLayout } from '../src/widget/HandoffLayout';
import { HandoffLanes, HandoffState } from '../src/widget/HandoffLanes';

const flow: HandoffFlow = {
    title: 'Ship it',
    lanes: [
        {id: 'you', label: 'You', kind: 'person'},
        {id: 'plan', label: 'Planner', kind: 'agent'},
        {id: 'code', label: 'Coder', kind: 'agent'},
        {id: 'docs', label: 'Writer', kind: 'agent'},
        {id: 'ci', label: 'CI', kind: 'tool'}
    ],
    steps: [
        {id: 'start', lane: 'you', label: 'Go', kind: 'start'},
        {id: 'split', lane: 'plan', label: 'Split', after: ['start'], duration: 1},
        {id: 'fix', lane: 'code', label: 'Fix', after: ['split'], duration: 2},
        {id: 'notes', lane: 'docs', label: 'Notes', after: ['split'], duration: 1},
        {id: 'ok', lane: 'you', label: 'Approve', kind: 'approval', after: ['fix', 'notes']},
        {id: 'ship', lane: 'ci', label: 'Deploy', after: ['ok'], duration: 1},
        {id: 'end', lane: 'you', label: 'Done', kind: 'end', after: ['ship']}
    ]
};

describe('HandoffLayout', () => {
    it('puts steps in columns by longest path, honouring fixed columns and surviving cycles', () => {
        const cols = HandoffLayout.columns(flow.steps);
        expect([...cols.entries()]).toEqual([['start', 0], ['split', 1], ['fix', 2], ['notes', 2], ['ok', 3], ['ship', 4], ['end', 5]]);
        const fixed = HandoffLayout.columns([{id: 'a', lane: 'x', label: 'a'}, {id: 'b', lane: 'x', label: 'b', after: ['a'], column: 4}]);
        expect(fixed.get('b')).toBe(4);
        const loop = HandoffLayout.columns([{id: 'a', lane: 'x', label: 'a', after: ['b']}, {id: 'b', lane: 'x', label: 'b', after: ['a']}]);
        expect(loop.size).toBe(2);
    });

    it('places boxes in their lanes, narrow marker columns, orthogonal edges that never cross a box', () => {
        const L = HandoffLayout.layout(flow, {laneHeight: 60, columnWidth: 150, cardWidth: 110, cardHeight: 40, markerSize: 20,
            markerColumnWidth: 70, padding: 10});
        const box = (id: string) => L.boxes.find((b) => b.id === id)!;
        expect(box('split').y + box('split').h / 2).toBe(90);
        expect(box('start').x + box('start').w / 2).toBe(10 + 35);
        expect(box('split').x + box('split').w / 2).toBe(10 + 70 + 75);
        expect(L.width).toBe(10 + 70 + 150 * 2 + 70 + 150 + 70 + 10);
        expect(L.height).toBe(300);
        expect(L.edges).toHaveLength(7);
        for (const e of L.edges) {
            const a = box(e.from), b = box(e.to);
            expect(e.points[0]!.x).toBeCloseTo(a.x + a.w);
            expect(e.points[e.points.length - 1]!.x).toBeCloseTo(b.x);
            expect(e.handoff).toBe(a.lane !== b.lane);
            for (let i = 1; i < e.points.length; i++) {
                const p = e.points[i - 1]!, q = e.points[i]!;
                expect(p.x === q.x || p.y === q.y).toBe(true);
                // no segment runs through a box other than its own ends
                for (const o of L.boxes) {
                    if (o.id === e.from || o.id === e.to) {
                        continue;
                    }
                    const minX = Math.min(p.x, q.x), maxX = Math.max(p.x, q.x), minY = Math.min(p.y, q.y), maxY = Math.max(p.y, q.y);
                    const hits = maxX > o.x && minX < o.x + o.w && maxY > o.y && minY < o.y + o.h;
                    expect(hits, `${e.from}→${e.to} through ${o.id}`).toBe(false);
                }
            }
        }
        // the two runs leaving 'split' share a gap but not an x
        const fromSplit = L.edges.filter((e) => e.from === 'split').map((e) => e.points[1]!.x);
        expect(new Set(fromSplit).size).toBe(2);
    });

    it('routes around a blocked lane and draws rounded paths with arrowheads', () => {
        const blocked: HandoffFlow = {
            lanes: [{id: 'a', label: 'A'}, {id: 'b', label: 'B'}],
            steps: [{id: 's', lane: 'a', label: 's'}, {id: 'm', lane: 'a', label: 'm', column: 1}, {id: 'n', lane: 'b', label: 'n', column: 1},
                {id: 't', lane: 'b', label: 't', after: ['s'], column: 2}]
        };
        const L = HandoffLayout.layout(blocked);
        const e = L.edges[0]!;
        expect(e.points.length).toBe(6);
        const d = HandoffLayout.path([{x: 0, y: 0}, {x: 20, y: 0}, {x: 20, y: 20}], 6);
        expect(d).toBe('M0 0 L14 0 Q20 0 20 6 L20 20');
        const {points, head} = HandoffLayout.arrow([{x: 0, y: 0}, {x: 20, y: 0}], 6);
        expect(points[1]).toEqual({x: 14, y: 0});
        expect(head.startsWith('M20 0')).toBe(true);
        expect(HandoffLayout.measure([{x: 0, y: 0}, {x: 3, y: 4}, {x: 3, y: 10}])).toBe(11);
    });
});

describe('HandoffLanes', () => {
    const made: HandoffLanes[] = [];
    afterEach(() => made.splice(0).forEach((h) => h.destroy()));
    const create = (): {h: HandoffLanes; el: HTMLElement} => {
        const el = document.body.appendChild(document.createElement('div'));
        const h = new HandoffLanes(el, {flow});
        made.push(h);
        return {h, el};
    };

    it('builds lanes, cards, markers and one arrow per handoff', () => {
        const {el} = create();
        expect(el.querySelectorAll('.hl-lane')).toHaveLength(5);
        expect(el.querySelectorAll('.hl-task')).toHaveLength(4);
        expect(el.querySelectorAll('.hl-approval')).toHaveLength(1);
        expect(el.querySelectorAll('.hl-edge')).toHaveLength(7);
        expect(el.querySelector('.hl-title')?.textContent).toBe('Ship it');
        expect(el.querySelector('.hl-count')?.textContent).toBe('0 of 5');
        expect(el.querySelector('.hl-status')?.textContent).toBe('Ready');
    });

    it('runs: parallel steps, waits for approval, finishes; a rejection skips what follows', () => {
        const {h, el} = create();
        const changes: string[] = [];
        const requests: string[] = [];
        const ends: string[] = [];
        h.on('stateChange', (c) => changes.push(`${c.id}:${c.state}`)).on('approvalRequest', (i) => requests.push(i.step.id))
            .on('runEnd', (r) => ends.push(r.status));
        h.advance(0.5);
        expect(h.getState('start')).toBe('done');
        expect(h.getState('split')).toBe('running');
        expect(h.getStep('split')!.progress).toBeCloseTo(0.5);
        h.advance(1.5);
        expect(h.getState('notes')).toBe('done');
        expect(h.getState('fix')).toBe('running');
        expect(h.getStatus()).toBe('running');
        h.advance(5);
        expect(h.getState('ok')).toBe('waiting');
        expect(requests).toEqual(['ok']);
        expect(h.getStatus()).toBe('waiting');
        expect(el.querySelector('.hl-approval.is-waiting')).not.toBeNull();
        // the button approves
        (el.querySelector('.hl-actions .hl-ok') as HTMLButtonElement).click();
        expect(h.getState('ok')).toBe('done');
        h.advance(2);
        expect(h.getState('end')).toBe('done');
        expect(h.getStatus()).toBe('done');
        expect(ends).toEqual(['done']);
        expect(h.getProgress()).toEqual({done: 5, total: 5});
        expect(changes.indexOf('notes:done')).toBeLessThan(changes.indexOf('fix:done'));
        const ship = h.getStep('ship')!;
        expect(ship.endedAt! - ship.startedAt!).toBeCloseTo(1);

        h.reset();
        expect(h.getState('start')).toBe('idle');
        h.advance(10);
        h.reject('ok');
        expect(h.getState('ship')).toBe('skipped');
        expect(h.getState('end')).toBe('skipped');
        expect(h.getStatus()).toBe('failed');
        expect(ends).toEqual(['done', 'failed']);
        expect(el.querySelectorAll('.hl-edge.is-dead').length).toBeGreaterThan(0);
    });

    it('fails a step marked fails, auto-approves, and shows states set by a host', () => {
        const {h} = create();
        h.setFlow({...flow, steps: flow.steps.map((s) => s.id === 'notes' ? {...s, fails: true} : s)});
        h.setAutoApprove(true);
        h.advance(20);
        expect(h.getState('notes')).toBe('failed');
        expect(h.getState('ok')).toBe('skipped');
        h.setFlow(flow);
        h.setAutoApprove(true);
        h.advance(20);
        expect(h.getStatus()).toBe('done');

        h.reset();
        const seen: HandoffState[] = [];
        h.on('stateChange', (c) => c.id === 'fix' && seen.push(c.state));
        h.setStepState('fix', 'running', 0.4);
        expect(h.getStep('fix')).toMatchObject({state: 'running', progress: 0.4});
        h.setStepState('fix', 'done');
        expect(seen).toEqual(['running', 'done']);
        expect(h.setStepState('nope', 'done')).toBe(h);
    });

    it('selects on click, lights a hovered step and its neighbours, returns copies', () => {
        const {h, el} = create();
        const clicks: string[] = [];
        h.on('stepClick', (i) => clicks.push(i.step.id));
        const card = el.querySelector('[data-step="fix"]') as HTMLElement;
        card.click();
        expect(clicks).toEqual(['fix']);
        expect(h.getSelection()).toBe('fix');
        expect(card.classList.contains('is-selected')).toBe(true);
        card.dispatchEvent(new PointerEvent('pointerover', {bubbles: true}));
        expect(h.element.classList.contains('hl-dim')).toBe(true);
        expect((el.querySelector('[data-step="split"]') as HTMLElement).classList.contains('is-lit')).toBe(true);
        expect((el.querySelector('[data-step="notes"]') as HTMLElement).classList.contains('is-lit')).toBe(false);
        h.element.querySelector('.hl-board')!.dispatchEvent(new PointerEvent('pointerleave'));
        expect(h.element.classList.contains('hl-dim')).toBe(false);
        h.highlight(['ship']);
        expect(h.element.classList.contains('hl-dim')).toBe(true);
        h.highlight(null);

        const copy = h.getFlow();
        copy.steps[0]!.label = 'changed';
        expect(h.getFlow().steps[0]!.label).toBe('Go');
        expect(h.getStep('missing')).toBeNull();
    });
});
