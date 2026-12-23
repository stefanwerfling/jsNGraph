// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { GanttLayout } from '../src/gantt/GanttLayout';
import { GanttTimeline, GanttChange } from '../src/gantt/GanttTimeline';
import { GanttData } from '../src/gantt/GanttTypes';

const D = GanttLayout.day;

const data = (): GanttData => ({
    people: [{id: 'ana', name: 'Ana Ruiz', color: '#e08a3c'}, {id: 'ben', name: 'Ben Ott'}],
    groups: [{id: 'web', label: 'Website', color: '#f2b544'}, {id: 'app', label: 'App', collapsed: true}],
    tasks: [
        {id: 'disc', group: 'web', label: 'Discovery', start: '2027-01-04', end: '2027-01-12', people: ['ana']},
        {id: 'wire', group: 'web', label: 'Wireframes', start: '2027-01-11', end: '2027-01-20', people: ['ben']},
        {id: 'go', group: 'web', label: 'Launch', start: '2027-02-05', end: '2027-02-05', milestone: true},
        {id: 'api', group: 'app', label: 'API', start: '2027-01-06', end: '2027-01-22', people: ['ana', 'ben']}
    ]
});

describe('GanttLayout', () => {
    it('converts days without time zone drift and knows weekdays', () => {
        expect(GanttLayout.iso(D('2027-01-11'))).toBe('2027-01-11');
        expect(GanttLayout.weekday(D('2027-01-11'))).toBe(0);
        expect(GanttLayout.weekday(D('2027-01-17'))).toBe(6);
        expect(GanttLayout.iso(GanttLayout.monday(D('2027-01-14')))).toBe('2027-01-11');
        expect(Number.isNaN(D('soon'))).toBe(true);
        expect(GanttLayout.workdays(D('2027-01-08'), D('2027-01-12'))).toBe(3);
    });

    it('ticks Mondays and pads the range to whole weeks', () => {
        expect(GanttLayout.ticks(D('2027-01-06'), D('2027-01-25')).map(GanttLayout.iso)).toEqual(['2027-01-11', '2027-01-18', '2027-01-25']);
        const r = GanttLayout.range(data());
        expect(GanttLayout.iso(r.from)).toBe('2027-01-04');
        expect(GanttLayout.iso(r.to)).toBe('2027-02-07');
    });

    it('lists group rows with their tasks, collapsed groups alone', () => {
        const rows = GanttLayout.rows(data(), 26, 34, new Set(['app']));
        expect(rows.map((r) => `${r.kind}:${r.id}`)).toEqual(['group:web', 'task:disc', 'task:wire', 'task:go', 'group:app']);
        expect(rows[1]?.y).toBe(34);
        expect(rows[4]?.y).toBe(34 + 3 * 26);
        expect(GanttLayout.rows(data(), 26, 34).length).toBe(6);
    });

    it('sums a group and places inclusive boxes', () => {
        expect(GanttLayout.stats('web', data().tasks)).toMatchObject({tasks: 3, days: 33, start: D('2027-01-04'), end: D('2027-02-05')});
        expect(GanttLayout.box(D('2027-01-05'), D('2027-01-07'), D('2027-01-04'), 10)).toEqual({x: 10, w: 30});
        expect(GanttLayout.dayAt(25, 100, 10)).toBe(102);
    });

    it('drags: move shifts both ends, resize keeps the minimum length', () => {
        expect(GanttLayout.drag(10, 14, 'move', 3)).toEqual({start: 13, end: 17});
        expect(GanttLayout.drag(10, 14, 'start', 9)).toEqual({start: 14, end: 14});
        expect(GanttLayout.drag(10, 14, 'end', -9, 3)).toEqual({start: 10, end: 12});
        expect(GanttLayout.drag(10, 14, 'end', 2)).toEqual({start: 10, end: 16});
        expect(GanttLayout.snap(26, 10)).toBe(3);
    });

    it('counts load per person on workdays only, skipping done tasks and milestones', () => {
        const tasks = data().tasks;
        const load = GanttLayout.load([...tasks, {id: 'x', group: 'web', label: 'Old', start: '2027-01-11', end: '2027-01-11', people: ['ben'], done: true}],
            D('2027-01-11'), D('2027-01-17'));
        // Ana: Discovery Mon–Tue + API all week = 2 + 5; weekend 0
        expect(load.get('ana')).toEqual([2, 2, 1, 1, 1, 0, 0]);
        expect(load.get('ben')).toEqual([2, 2, 2, 2, 2, 0, 0]);
        const hours = GanttLayout.load(tasks, D('2027-01-11'), D('2027-01-11'), (t) => (t.id === 'api' ? 4 : 2));
        expect(hours.get('ana')).toEqual([6]);
    });

    it('estimates label widths and initials', () => {
        expect(GanttLayout.textWidth('Wireframes', 10)).toBeGreaterThan(40);
        expect(GanttLayout.textWidth('ii', 10)).toBeLessThan(GanttLayout.textWidth('MM', 10));
        expect(GanttLayout.initials('ana maría ruiz')).toBe('AM');
    });
});

describe('GanttTimeline', () => {
    const made: GanttTimeline[] = [];
    const host = (): HTMLDivElement => {
        const el = document.createElement('div');
        document.body.appendChild(el);
        return el;
    };
    const make = (opts = {}): GanttTimeline => {
        const g = new GanttTimeline(host(), {data: data(), today: '2027-01-11', ...opts});
        Object.defineProperty(g.element, 'clientWidth', {value: 150 + 35 * 20, configurable: true});
        g.fitRange();
        made.push(g);
        return g;
    };

    afterEach(() => {
        made.splice(0).forEach((g) => g.destroy());
    });

    it('draws summaries, bars, a milestone and the today pill', () => {
        const g = make();
        const el = g.element;
        expect(el.querySelectorAll('.gt-sum').length).toBe(2);
        expect(el.querySelectorAll('.gt-bar').length).toBe(3);
        expect(el.querySelector('.gt-bar.gt-milestone')).not.toBeNull();
        expect(el.querySelector('.gt-now')?.textContent).toBe('11');
        // Discovery runs over today (solid), Wireframes too, API is in the collapsed group
        expect(el.querySelector('.gt-bar[data-gt-task="disc"]')?.classList.contains('gt-now-on')).toBe(true);
        expect(el.querySelector('.gt-bar[data-gt-task="api"]')).toBeNull();
        expect(el.querySelector('.gt-sum')?.textContent).toBe('3 tasks · 33 days');
        expect(el.querySelector<HTMLElement>('.gt-bar[data-gt-task="disc"]')?.style.left).toBe('0px');
        expect(el.querySelector<HTMLElement>('.gt-bar[data-gt-task="disc"]')?.style.width).toBe('180px');
        expect(g.getRange()).toEqual({from: '2027-01-04', to: '2027-02-07'});
    });

    it('drags a bar by whole days and reports one change', () => {
        const g = make();
        const changes: GanttChange[] = [];
        g.on('change', (c) => changes.push(c));
        const bar = g.element.querySelector<HTMLElement>('.gt-bar[data-gt-task="wire"]') as HTMLElement;
        bar.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, button: 0, clientX: 100, pointerId: 1}));
        window.dispatchEvent(new PointerEvent('pointermove', {clientX: 141, pointerId: 1}));
        window.dispatchEvent(new PointerEvent('pointerup', {clientX: 141, pointerId: 1}));
        expect(changes).toEqual([{id: 'wire', start: '2027-01-13', end: '2027-01-22', before: {start: '2027-01-11', end: '2027-01-20'}, mode: 'move'}]);
        expect(g.getData().tasks.find((t) => t.id === 'wire')?.start).toBe('2027-01-13');
    });

    it('resizes from a handle, clicks select, Escape clears, arrows move the selection', () => {
        const g = make();
        const changes: GanttChange[] = [];
        g.on('change', (c) => changes.push(c));
        const handle = g.element.querySelector<HTMLElement>('.gt-bar[data-gt-task="disc"] .gt-h-end') as HTMLElement;
        handle.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, button: 0, clientX: 180, pointerId: 2}));
        window.dispatchEvent(new PointerEvent('pointermove', {clientX: 130, pointerId: 2}));
        window.dispatchEvent(new PointerEvent('pointerup', {clientX: 130, pointerId: 2}));
        expect(changes[0]).toMatchObject({id: 'disc', start: '2027-01-04', end: '2027-01-10', mode: 'end'});

        const clicks: string[] = [];
        g.on('taskClick', (c) => clicks.push(c.id));
        const bar = g.element.querySelector<HTMLElement>('.gt-bar[data-gt-task="disc"]') as HTMLElement;
        bar.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, button: 0, clientX: 50, pointerId: 3}));
        window.dispatchEvent(new PointerEvent('pointerup', {clientX: 51, pointerId: 3}));
        expect(clicks).toEqual(['disc']);
        expect(g.getSelection()).toBe('disc');

        g.element.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight'}));
        expect(changes[1]).toMatchObject({id: 'disc', start: '2027-01-05', end: '2027-01-11'});
        g.element.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
        expect(g.getSelection()).toBeNull();
    });

    it('does not change anything when read-only', () => {
        const g = make({editable: false});
        const changes: GanttChange[] = [];
        g.on('change', (c) => changes.push(c));
        const bar = g.element.querySelector<HTMLElement>('.gt-bar[data-gt-task="wire"]') as HTMLElement;
        bar.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, button: 0, clientX: 100, pointerId: 4}));
        window.dispatchEvent(new PointerEvent('pointermove', {clientX: 160, pointerId: 4}));
        window.dispatchEvent(new PointerEvent('pointerup', {clientX: 160, pointerId: 4}));
        expect(changes).toEqual([]);
        expect(g.editable).toBe(false);
    });

    it('filters by person, toggles groups and keeps its data copied', () => {
        const g = make();
        g.setFilter('ben');
        expect(g.element.querySelector('.gt-bar[data-gt-task="disc"]')?.classList.contains('gt-dim')).toBe(true);
        expect(g.element.querySelector('.gt-bar[data-gt-task="wire"]')?.classList.contains('gt-dim')).toBe(false);
        expect(g.filter).toBe('ben');

        const toggles: Array<{id: string; collapsed: boolean}> = [];
        g.on('groupToggle', (t) => toggles.push(t));
        g.element.querySelector<HTMLElement>('.gt-lab[data-gt-group="app"]')?.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, button: 0}));
        expect(toggles).toEqual([{id: 'app', collapsed: false}]);
        expect(g.element.querySelector('.gt-bar[data-gt-task="api"]')).not.toBeNull();
        expect(g.getCollapsed()).toEqual([]);

        const d = g.getData();
        d.tasks[0]!.label = 'changed outside';
        expect(g.getData().tasks[0]?.label).toBe('Discovery');
        expect(g.updateTask('disc', {label: 'Research'})).toBe(true);
        expect(g.element.querySelector('[data-gt-task="disc"]')?.textContent).toContain('Research');
        expect(g.updateTask('nope', {label: 'x'})).toBe(false);
    });
});
