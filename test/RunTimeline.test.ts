// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { RunTimeline } from '../src/chart/RunTimeline';
import { RunStep, RunTimelineLayout } from '../src/chart/RunTimelineLayout';
import { WorkflowRun } from '../src/workflow/WorkflowRun';
import { FakeCanvas } from './support/FakeCanvas';

const steps: RunStep[] = [
    {lane: 'k2', node: 'b', start: 1050, end: 1100, status: 'success'},
    {lane: 'k1', node: 'a', start: 1000, end: 1040, status: 'success'},
    {lane: 'k1', node: 't', start: 1040, end: 1041, status: 'success'},
    {lane: 'k1', node: 't', start: 1041, end: 100000, status: 'waiting', icon: 'person', message: 'Approve'},
    {lane: 'k1', node: 't', start: 100000, end: 100010, status: 'error', message: 'boom'}
];

describe('RunTimelineLayout', () => {
    it('orders lanes by their first step and finds the extent', () => {
        expect(RunTimelineLayout.lanes(steps)).toEqual(['k1', 'k2']);
        expect(RunTimelineLayout.extent(steps)).toEqual({min: 1000, max: 100010});
        expect(RunTimelineLayout.extent([])).toEqual({min: 0, max: 1});
    });

    it('squeezes idle gaps and maps back to real time', () => {
        const gap: RunStep[] = [
            {lane: 'k', node: 'a', start: 0, end: 10, status: 'success'},
            {lane: 'k', node: 'b', start: 5010, end: 5020, status: 'success'},
            {lane: 'k', node: 'c', start: 5030, end: 5040, status: 'success'}
        ];
        const sq = RunTimelineLayout.squeeze(gap, 100);

        expect(sq.origin).toBe(0);
        expect(sq.steps.map((s) => [s.start, s.end])).toEqual([[0, 10], [110, 120], [130, 140]]);
        expect(sq.breaks).toEqual([{at: 60, cut: 4900}]);
        expect(RunTimelineLayout.realTime(120, sq.breaks)).toBe(5020);
        expect(RunTimelineLayout.realTime(10, sq.breaks)).toBe(10);
        // waiting is idle time: the long task wait is cut, its bar spans the break
        const waits = RunTimelineLayout.squeeze(steps, 100);

        expect(waits.breaks).toEqual([{at: 150, cut: 98800}]);
        expect(waits.steps.map((s) => [s.node, s.start, s.end])).toEqual([
            ['b', 50, 100], ['a', 0, 40], ['t', 40, 41], ['t', 41, 200], ['t', 200, 210]
        ]);
        // after the last step too (a task still open)
        expect(RunTimelineLayout.squeeze([
            {lane: 'k', node: 'a', start: 0, end: 10, status: 'success'},
            {lane: 'k', node: 't', start: 10, end: 90000, status: 'waiting'}
        ], 100).steps[1]).toMatchObject({start: 10, end: 110});
    });

    it('places bars and hits them', () => {
        const lanes = RunTimelineLayout.lanes(steps);
        const placed = RunTimelineLayout.place(steps, lanes, {x: 100, y: 0, w: 1000, h: 52}, {min: 1000, max: 2000}, 26, 18);
        const a = placed.find((p) => p.step.node === 'a')!;

        expect(a).toMatchObject({lane: 0, x: 100, y: 4, w: 40, h: 18});
        expect(placed.find((p) => p.step.node === 'b')).toMatchObject({lane: 1, x: 150, y: 30});
        // instant steps keep a minimum width
        expect(placed.find((p) => p.step.node === 't')!.w).toBe(RunTimelineLayout.MIN_W);
        expect(RunTimelineLayout.hit(placed, 120, 10)?.step.node).toBe('a');
        expect(RunTimelineLayout.hit(placed, 120, 40)).toBeNull();
    });
});

describe('WorkflowRun.fromSteps', () => {
    it('turns steps into replay events', () => {
        const events = WorkflowRun.fromSteps(steps);

        expect(events[0]).toEqual({at: 0, runPath: {nodes: ['b', 'a', 't']}});
        expect(events.filter((e) => 'node' in e && e.node === 't').map((e) => ('node' in e ? [e.at, e.status, e.icon ?? null] : null))).toEqual([
            [40, 'running', null],
            [41, 'success', null],
            [41, 'waiting', 'person'],
            [99000, 'waiting', 'person'],
            [99000, 'running', null],
            [99010, 'error', null]
        ]);
        expect(WorkflowRun.stateAt(events, 50000).nodes.get('t')).toEqual({status: 'waiting', message: 'Approve', icon: 'person'});
        expect(WorkflowRun.fromSteps([])).toEqual([]);
    });
});

describe('RunTimeline', () => {
    beforeAll(() => {
        FakeCanvas.install();
    });

    it('keeps steps, cursor and selection and reports clicks', () => {
        const host = document.body.appendChild(document.createElement('div'));
        const t = new RunTimeline(host, {steps});
        const clicks: string[] = [];

        t.on('stepClick', (e) => clicks.push(e.step.node));
        expect(t.getLanes()).toEqual(['k1', 'k2']);
        expect(t.getSteps()).toHaveLength(5);
        t.setTime(500);
        expect(t.getTime()).toBe(500);
        t.select(2);
        expect(t.getSelected()).toBe(2);
        t.setSteps([]);
        expect(t.getLanes()).toEqual([]);
        expect(t.getSelected()).toBeNull();
        t.destroy();
        expect(host.children.length).toBe(0);
        expect(clicks).toEqual([]);
    });

    it('formats durations and sizes its container', () => {
        expect(RunTimeline.formatMs(850)).toBe('850 ms');
        expect(RunTimeline.formatMs(4200)).toBe('4.2 s');
        expect(RunTimeline.formatMs(190000)).toBe('3 m 10 s');
        expect(RunTimeline.formatMs(7500000)).toBe('2 h 5 m');
        expect(RunTimeline.formatMs(273600000)).toBe('3 d 4 h');
        expect(RunTimeline.heightFor(2)).toBe(92);
    });
});
