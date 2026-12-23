import { EventEmitter } from '../util/EventEmitter';
import { GanttDragMode, GanttLayout, GanttRow } from './GanttLayout';
import { GanttStyles } from './GanttStyles';
import { GanttData, GanttGroup, GanttPerson, GanttTask } from './GanttTypes';

export type GanttTheme = 'light' | 'dark' | 'auto';

export interface GanttTimelineOptions {
    data?: GanttData;
    /** First and last visible day ('YYYY-MM-DD'); default = the data's weeks. */
    from?: string;
    to?: string;
    /** Today line + header pill ('YYYY-MM-DD'); null = none. Default = the real today. */
    today?: string | null;
    theme?: GanttTheme;
    /** Drag bars to move them, drag their ends to resize (default true). */
    editable?: boolean;
    /** Width of the label column in px (default 150). */
    labelWidth?: number;
    rowHeight?: number;
    groupHeight?: number;
    /** Shortest a resized task may become, in days (default 1). */
    minDays?: number;
    /** Light weekend bands (default true). */
    weekends?: boolean;
    /** Date labels (Intl locale, default 'en'). */
    locale?: string;
    /** Text in a group's summary bar; default "n tasks · d days". */
    summary?: (group: GanttGroup, stats: {tasks: number; done: number; days: number}) => string;
    /** Text column header (default 'Project'). */
    corner?: string;
}

export interface GanttChange {
    id: string;
    start: string;
    end: string;
    before: {start: string; end: string};
    mode: GanttDragMode;
}

export interface GanttTimelineEvents extends Record<string, unknown> {
    /** A task got new dates (drag, resize or arrow keys). */
    change: GanttChange;
    taskClick: {id: string; task: GanttTask; x: number; y: number};
    taskHover: {id: string; x: number; y: number} | null;
    groupToggle: {id: string; collapsed: boolean};
    select: string | null;
}

interface DragState {
    id: string;
    mode: GanttDragMode;
    x0: number;
    start: number;
    end: number;
    delta: number;
    moved: boolean;
    el: HTMLElement;
    pointer: number;
}

/**
 * Project timeline (Gantt) for dashboards: one summary row per project
 * (tinted span + milestone diamond at its end) with its tasks below as pills
 * carrying the people's initials chips — solid while running, outlined when
 * still ahead, muted when done. Week ticks, a today line with a date pill,
 * light weekend bands. Drag a bar to reschedule, drag an end to resize
 * (whole days; Escape cancels), arrow keys move the selected task (Shift =
 * its end). `setFilter(person)` dims everyone else's work. DOM only, sized to
 * the container's width; the height follows the rows. The host owns the data:
 * every finished change is one `change` event and already applied inside.
 */
export class GanttTimeline {

    public readonly element: HTMLDivElement;
    private readonly head: HTMLDivElement;
    private readonly body: HTMLDivElement;
    private readonly tip: HTMLDivElement;
    private readonly events = new EventEmitter<GanttTimelineEvents>();
    private readonly opts: Required<Omit<GanttTimelineOptions, 'data' | 'from' | 'to' | 'today' | 'summary'>>
        & {summary: GanttTimelineOptions['summary'] | null};
    private data: GanttData = {groups: [], tasks: []};
    private people = new Map<string, GanttPerson>();
    private fromDay = 0;
    private toDay = 0;
    private fixedRange = false;
    private todayDay: number | null;
    private toggled = new Map<string, boolean>();
    private filterPerson: string | null = null;
    private lit: Set<string> | null = null;
    private selected: string | null = null;
    private hovered: string | null = null;
    private barEls = new Map<string, HTMLElement>();
    private drag: DragState | null = null;
    private width = 0;
    private readonly resizeObserver: ResizeObserver | null = null;
    private readonly onMove = (e: PointerEvent): void => this.dragMove(e);
    private readonly onUp = (e: PointerEvent): void => this.dragEnd(e, false);
    private readonly onKey = (e: KeyboardEvent): void => this.key(e);

    public constructor(container: HTMLElement, options: GanttTimelineOptions = {}) {
        GanttStyles.ensure();
        this.opts = {
            theme: options.theme ?? 'light',
            editable: options.editable ?? true,
            labelWidth: options.labelWidth ?? 150,
            rowHeight: options.rowHeight ?? 26,
            groupHeight: options.groupHeight ?? 34,
            minDays: Math.max(1, options.minDays ?? 1),
            weekends: options.weekends ?? true,
            locale: options.locale ?? 'en',
            corner: options.corner ?? 'Project',
            summary: options.summary ?? null
        };
        this.todayDay = options.today === null ? null : GanttLayout.day(options.today ?? new Date().toISOString());
        if (this.todayDay !== null && !Number.isFinite(this.todayDay)) {
            this.todayDay = null;
        }
        this.element = document.createElement('div');
        this.element.className = 'gt-root';
        this.element.tabIndex = 0;
        this.element.dataset.gtTheme = this.opts.theme;
        this.element.classList.toggle('gt-readonly', !this.opts.editable);
        this.head = document.createElement('div');
        this.head.className = 'gt-head';
        this.body = document.createElement('div');
        this.body.className = 'gt-body';
        this.tip = document.createElement('div');
        this.tip.className = 'gt-tip';
        this.element.append(this.head, this.body, this.tip);
        container.appendChild(this.element);
        this.element.addEventListener('keydown', this.onKey);
        this.bindPointer();
        if (typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(() => {
                if (this.element.clientWidth !== this.width && this.drag === null) {
                    this.render();
                }
            });
            this.resizeObserver.observe(this.element);
        }
        if (options.from !== undefined && options.to !== undefined) {
            this.applyRange(options.from, options.to);
        }
        this.setData(options.data ?? this.data);
    }

    // ── data ──

    public setData(data: GanttData): this {
        this.cancelDrag();
        this.data = GanttTimeline.copy(data);
        this.people = new Map((this.data.people ?? []).map((p) => [p.id, p]));
        if (!this.fixedRange) {
            const r = GanttLayout.range(this.data);

            this.fromDay = r.from;
            this.toDay = r.to;
        }
        if (this.selected !== null && !this.data.tasks.some((t) => t.id === this.selected)) {
            this.selected = null;
        }
        this.render();

        return this;
    }

    public getData(): GanttData {
        return GanttTimeline.copy(this.data);
    }

    /** Change one task (dates, label, people …) and redraw; returns false for an unknown id. */
    public updateTask(id: string, patch: Partial<Omit<GanttTask, 'id'>>): boolean {
        const t = this.data.tasks.find((x) => x.id === id);

        if (t === undefined) {
            return false;
        }
        Object.assign(t, GanttTimeline.copyTask({...t, ...patch}));
        this.render();

        return true;
    }

    // ── view ──

    /** Visible days ('YYYY-MM-DD', inclusive). */
    public setRange(from: string, to: string): this {
        if (this.applyRange(from, to)) {
            this.render();
        }

        return this;
    }

    /** Back to the data's own weeks. */
    public fitRange(): this {
        this.fixedRange = false;
        const r = GanttLayout.range(this.data);

        this.fromDay = r.from;
        this.toDay = r.to;
        this.render();

        return this;
    }

    public getRange(): {from: string; to: string} {
        return {from: GanttLayout.iso(this.fromDay), to: GanttLayout.iso(this.toDay)};
    }

    public setToday(today: string | null): this {
        const d = today === null ? null : GanttLayout.day(today);

        this.todayDay = d !== null && Number.isFinite(d) ? d : null;
        this.render();

        return this;
    }

    /** Dim every task without this person (null = everyone). */
    public setFilter(person: string | null): this {
        this.filterPerson = person;
        this.applyClasses();

        return this;
    }

    public get filter(): string | null {
        return this.filterPerson;
    }

    /** Light these tasks / groups, dim the rest (null clears). */
    public highlight(ids: Iterable<string> | null): this {
        this.lit = ids === null ? null : new Set(ids);
        this.applyClasses();

        return this;
    }

    public select(id: string | null): this {
        const next = id !== null && this.data.tasks.some((t) => t.id === id) ? id : null;

        if (next !== this.selected) {
            this.selected = next;
            this.applyClasses();
            this.events.emit('select', next);
        }

        return this;
    }

    public getSelection(): string | null {
        return this.selected;
    }

    public setCollapsed(group: string, collapsed: boolean): this {
        this.toggled.set(group, collapsed);
        this.render();

        return this;
    }

    /** Ids of the groups currently shown as their summary only. */
    public getCollapsed(): string[] {
        return [...this.collapsedSet()];
    }

    public setEditable(editable: boolean): this {
        this.opts.editable = editable;
        this.element.classList.toggle('gt-readonly', !editable);
        this.cancelDrag();

        return this;
    }

    public get editable(): boolean {
        return this.opts.editable;
    }

    public setTheme(theme: GanttTheme): this {
        this.opts.theme = theme;
        this.element.dataset.gtTheme = theme;

        return this;
    }

    public get theme(): GanttTheme {
        return this.opts.theme;
    }

    /** Set `--gt-*` variables (names with or without the prefix). */
    public setStyleVars(vars: Record<string, string>): this {
        for (const [k, v] of Object.entries(vars)) {
            this.element.style.setProperty(k.startsWith('--') ? k : `--gt-${k}`, v);
        }

        return this;
    }

    public on<K extends keyof GanttTimelineEvents>(event: K, fn: (payload: GanttTimelineEvents[K]) => void): this {
        this.events.on(event, fn);

        return this;
    }

    public off<K extends keyof GanttTimelineEvents>(event: K, fn: (payload: GanttTimelineEvents[K]) => void): this {
        this.events.off(event, fn);

        return this;
    }

    public destroy(): void {
        this.cancelDrag();
        this.resizeObserver?.disconnect();
        this.element.removeEventListener('keydown', this.onKey);
        this.events.clear();
        this.element.remove();
    }

    // ── drawing ──

    private applyRange(from: string, to: string): boolean {
        const a = GanttLayout.day(from);
        const b = GanttLayout.day(to);

        if (!Number.isFinite(a) || !Number.isFinite(b)) {
            return false;
        }
        this.fromDay = Math.min(a, b);
        this.toDay = Math.max(a, b);
        this.fixedRange = true;

        return true;
    }

    private collapsedSet(): Set<string> {
        const out = new Set<string>();

        for (const g of this.data.groups) {
            if (this.toggled.get(g.id) ?? g.collapsed === true) {
                out.add(g.id);
            }
        }

        return out;
    }

    private ppd(): number {
        const track = Math.max(40, this.width - this.opts.labelWidth);

        return track / Math.max(1, this.toDay - this.fromDay + 1);
    }

    private render(): void {
        this.width = this.element.clientWidth || 720;
        this.barEls.clear();
        this.hideTip();

        const {labelWidth, rowHeight} = this.opts;
        const ppd = this.ppd();
        const collapsed = this.collapsedSet();
        const rows = GanttLayout.rows(this.data, rowHeight, this.opts.groupHeight, collapsed);
        const height = rows.length > 0 ? (rows[rows.length - 1] as GanttRow).y + (rows[rows.length - 1] as GanttRow).h + 6 : 40;
        const groups = new Map(this.data.groups.map((g) => [g.id, g]));
        const tasks = new Map(this.data.tasks.map((t) => [t.id, t]));
        const ticks = GanttLayout.ticks(this.fromDay, this.toDay);

        // head: column title, week ticks, today pill
        this.head.replaceChildren();
        const corner = document.createElement('div');

        corner.className = 'gt-corner';
        corner.textContent = this.opts.corner;
        this.head.appendChild(corner);
        for (const d of ticks) {
            const tick = document.createElement('div');

            tick.className = 'gt-tick';
            tick.style.left = `${labelWidth + (d - this.fromDay) * ppd + ppd / 2}px`;
            tick.textContent = GanttLayout.label(d, this.opts.locale);
            this.head.appendChild(tick);
        }
        const today = this.todayDay;
        const todayIn = today !== null && today >= this.fromDay && today <= this.toDay;

        if (todayIn) {
            const pill = document.createElement('div');

            pill.className = 'gt-now';
            pill.style.left = `${labelWidth + (today - this.fromDay + 0.5) * ppd}px`;
            pill.textContent = GanttLayout.label(today, this.opts.locale, {day: 'numeric'});
            pill.title = GanttLayout.label(today, this.opts.locale, {weekday: 'long', month: 'long', day: 'numeric'});
            this.head.appendChild(pill);
        }

        // body: labels left, track right
        this.body.replaceChildren();
        this.body.style.height = `${height}px`;
        const track = document.createElement('div');

        track.className = 'gt-track';
        track.style.left = `${labelWidth}px`;
        track.style.right = '0';
        if (this.opts.weekends && ppd >= 4) {
            for (let d = GanttLayout.monday(this.fromDay) + 5; d <= this.toDay; d += 7) {
                const box = GanttLayout.box(Math.max(d, this.fromDay), Math.min(d + 1, this.toDay), this.fromDay, ppd);

                if (box.w > 0) {
                    track.appendChild(GanttTimeline.div('gt-weekend', `left:${box.x}px;width:${box.w}px`));
                }
            }
        }
        for (const d of ticks) {
            track.appendChild(GanttTimeline.div('gt-grid', `left:${(d - this.fromDay) * ppd}px`));
        }
        if (todayIn) {
            track.appendChild(GanttTimeline.div('gt-today-line', `left:${(today - this.fromDay + 0.5) * ppd}px`));
        }

        for (const row of rows) {
            if (row.kind === 'group') {
                const g = groups.get(row.id) as GanttGroup;

                this.body.appendChild(this.groupLabel(g, row, collapsed.has(g.id)));
                this.groupBar(track, g, row, ppd);
            } else {
                const t = tasks.get(row.id) as GanttTask;
                const lab = document.createElement('div');

                lab.className = 'gt-lab gt-task';
                lab.dataset.gtTask = t.id;
                lab.style.cssText = `top:${row.y}px;height:${row.h}px;width:${labelWidth}px`;
                const span = document.createElement('span');

                span.textContent = t.label;
                lab.appendChild(span);
                this.body.appendChild(lab);
                this.taskBar(track, t, row, ppd, groups.get(t.group));
            }
        }
        this.body.appendChild(track);
        this.applyClasses();
    }

    private groupLabel(g: GanttGroup, row: GanttRow, closed: boolean): HTMLDivElement {
        const lab = document.createElement('div');

        lab.className = 'gt-lab gt-group' + (closed ? ' gt-closed' : '');
        lab.dataset.gtGroup = g.id;
        lab.style.cssText = `top:${row.y}px;height:${row.h}px;width:${this.opts.labelWidth}px;--c:${g.color ?? '#8a8478'}`;
        lab.title = closed ? 'Show tasks' : 'Hide tasks';
        const dot = document.createElement('i');

        dot.className = 'gt-dot';
        const text = document.createElement('div');

        text.style.minWidth = '0';
        const b = document.createElement('b');

        b.textContent = g.label;
        text.appendChild(b);
        if (g.sublabel !== undefined && g.sublabel !== '') {
            const small = document.createElement('small');

            small.textContent = g.sublabel;
            text.appendChild(small);
        }
        const chev = document.createElement('span');

        chev.className = 'gt-chev';
        chev.textContent = '▾';
        lab.append(dot, text, chev);

        return lab;
    }

    private groupBar(track: HTMLElement, g: GanttGroup, row: GanttRow, ppd: number): void {
        const stats = GanttLayout.stats(g.id, this.data.tasks);

        if (stats.start === null || stats.end === null) {
            return;
        }
        const box = GanttLayout.box(stats.start, stats.end, this.fromDay, ppd);
        const color = g.color ?? '#8a8478';
        const sum = GanttTimeline.div('gt-sum', `left:${box.x}px;width:${box.w}px;top:${row.y + (row.h - 16) / 2}px;--c:${color}`);

        sum.dataset.gtGroup = g.id;
        const summary = this.opts.summary;

        sum.textContent = typeof summary === 'function'
            ? summary(g, {tasks: stats.tasks, done: stats.done, days: stats.days})
            : `${stats.tasks} ${stats.tasks === 1 ? 'task' : 'tasks'} · ${stats.days} days`;
        track.appendChild(sum);
        const ms = GanttTimeline.div('gt-ms', `left:${box.x + box.w}px;top:${row.y + row.h / 2}px;--c:${color}`);

        ms.dataset.gtGroup = g.id;
        ms.title = `${g.label} · ${GanttLayout.label(stats.end, this.opts.locale, {weekday: 'short', month: 'short', day: 'numeric'})}`;
        track.appendChild(ms);
    }

    private taskBar(track: HTMLElement, t: GanttTask, row: GanttRow, ppd: number, g: GanttGroup | undefined): void {
        const s = GanttLayout.day(t.start);
        const e = GanttLayout.day(t.end);

        if (!Number.isFinite(s) || !Number.isFinite(e)) {
            return;
        }
        const color = t.color ?? g?.color ?? '#8a8478';
        const box = GanttLayout.box(s, e, this.fromDay, ppd);
        const h = Math.min(20, row.h - 6);
        const bar = document.createElement('div');

        bar.dataset.gtTask = t.id;
        bar.style.setProperty('--c', color);
        const ink = GanttTimeline.inkFor(color);

        if (ink !== null) {
            bar.style.setProperty('--ink', ink);
        }

        if (t.milestone === true) {
            bar.className = 'gt-bar gt-milestone';
            bar.style.left = `${box.x + box.w / 2 - 6}px`;
            bar.style.top = `${row.y + row.h / 2 - 6}px`;
            track.appendChild(bar);
            this.barEls.set(t.id, bar);
            track.appendChild(this.outside(t.label, box.x + box.w / 2 + 10, row));

            return;
        }

        const today = this.todayDay;
        const state = t.done === true ? ' gt-done' : today !== null && s <= today && today <= e ? ' gt-now-on' : '';

        bar.className = 'gt-bar' + state;
        bar.style.cssText += `;left:${box.x}px;width:${Math.max(box.w, 8)}px;top:${row.y + (row.h - h) / 2}px;height:${h}px`;
        const people = t.people ?? [];
        const chipW = people.length === 0 ? 6 : 18 + Math.min(2, people.length - 1) * 12 + 6;
        const chipsInside = people.length > 0 && box.w >= chipW + 2;
        const fits = GanttLayout.textWidth(t.label, 10.5) + chipW + 12 <= box.w;
        const chips = chipsInside ? this.chips(people) : null;

        if (chips !== null) {
            bar.appendChild(chips);
        } else {
            bar.style.paddingLeft = '9px';
        }
        if (fits) {
            const text = document.createElement('span');

            text.className = 'gt-text';
            text.textContent = t.label;
            bar.appendChild(text);
        }
        const hs = GanttTimeline.div('gt-handle gt-h-start', '');
        const he = GanttTimeline.div('gt-handle gt-h-end', '');

        hs.dataset.gtHandle = 'start';
        he.dataset.gtHandle = 'end';
        bar.append(hs, he);
        track.appendChild(bar);
        this.barEls.set(t.id, bar);
        if (!fits) {
            track.appendChild(this.outside(t.label, box.x + Math.max(box.w, 8) + 6, row, chipsInside ? null : people));
        }
    }

    /** Label (and chips that did not fit) right of a short bar. */
    private outside(label: string, x: number, row: GanttRow, people: string[] | null = null): HTMLDivElement {
        const out = GanttTimeline.div('gt-out', `left:${x}px;top:${row.y}px;height:${row.h}px;gap:5px`);

        if (people !== null && people.length > 0) {
            const chips = this.chips(people);

            if (chips !== null) {
                out.appendChild(chips);
            }
        }
        out.appendChild(document.createTextNode(label));

        return out;
    }

    private chips(ids: ReadonlyArray<string>): HTMLDivElement | null {
        if (ids.length === 0) {
            return null;
        }
        const wrap = document.createElement('div');

        wrap.className = 'gt-chips';
        for (const id of ids.slice(0, ids.length > 3 ? 2 : 3)) {
            const p = this.people.get(id);
            const chip = document.createElement('i');

            chip.className = 'gt-chip';
            chip.style.setProperty('--p', p?.color ?? '#888');
            if (p?.image !== undefined) {
                chip.style.backgroundImage = `url("${p.image.replace(/"/g, '%22')}")`;
            } else {
                chip.textContent = p?.initials ?? GanttLayout.initials(p?.name ?? id);
            }
            wrap.appendChild(chip);
        }
        if (ids.length > 3) {
            const more = document.createElement('i');

            more.className = 'gt-chip';
            more.style.setProperty('--p', '#6b675f');
            more.textContent = `+${ids.length - 2}`;
            wrap.appendChild(more);
        }

        return wrap;
    }

    /** Classes that do not need a rebuild: filter, highlight, selection, hover. */
    private applyClasses(): void {
        const groupHit = new Map<string, boolean>();

        for (const t of this.data.tasks) {
            const on = this.isOn(t);
            const el = this.barEls.get(t.id);

            groupHit.set(t.group, (groupHit.get(t.group) ?? false) || on);
            if (el !== undefined) {
                el.classList.toggle('gt-dim', !on);
                el.classList.toggle('gt-selected', t.id === this.selected);
                el.classList.toggle('gt-hot', t.id === this.hovered);
                const out = el.nextElementSibling;

                if (out instanceof HTMLElement && out.classList.contains('gt-out')) {
                    out.classList.toggle('gt-dim', !on);
                }
            }
        }
        this.body.querySelectorAll<HTMLElement>('.gt-lab.gt-task').forEach((lab) => {
            const t = this.data.tasks.find((x) => x.id === lab.dataset.gtTask);

            lab.classList.toggle('gt-dim', t !== undefined && !this.isOn(t));
            lab.classList.toggle('gt-lit', lab.dataset.gtTask === this.hovered || lab.dataset.gtTask === this.selected);
        });
        this.body.querySelectorAll<HTMLElement>('.gt-sum,.gt-ms,.gt-lab.gt-group').forEach((el) => {
            const id = el.dataset.gtGroup as string;
            const on = (this.lit === null || this.lit.has(id) || (groupHit.get(id) ?? false))
                && (this.filterPerson === null || (groupHit.get(id) ?? false));

            el.classList.toggle('gt-dim', !on);
        });
    }

    private isOn(t: GanttTask): boolean {
        if (this.filterPerson !== null && !(t.people ?? []).includes(this.filterPerson)) {
            return false;
        }

        return this.lit === null || this.lit.has(t.id) || this.lit.has(t.group);
    }

    // ── tooltip ──

    private showTip(t: GanttTask, start: number, end: number, x: number, y: number): void {
        const names = (t.people ?? []).map((id) => this.people.get(id)?.name ?? id);
        const fmt = (d: number): string => GanttLayout.label(d, this.opts.locale, {weekday: 'short', month: 'short', day: 'numeric'});
        const work = GanttLayout.workdays(start, end);

        this.tip.replaceChildren();
        const b = document.createElement('b');

        b.textContent = t.label;
        const when = document.createElement('span');

        when.textContent = t.milestone === true ? fmt(start) : `${fmt(start)} – ${fmt(end)} · ${work} ${work === 1 ? 'workday' : 'workdays'}`;
        this.tip.append(b, when);
        if (names.length > 0) {
            const who = document.createElement('span');

            who.textContent = names.join(', ');
            this.tip.appendChild(who);
        }
        this.tip.classList.add('gt-show');
        const r = this.element.getBoundingClientRect();
        const w = this.tip.offsetWidth || 180;
        const left = Math.max(4, Math.min(x - r.left + 12, (this.element.clientWidth || 720) - w - 4));

        this.tip.style.left = `${left}px`;
        this.tip.style.top = `${y - r.top + 16}px`;
    }

    private hideTip(): void {
        this.tip.classList.remove('gt-show');
    }

    // ── input ──

    private bindPointer(): void {
        this.element.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) {
                return;
            }
            const target = e.target as HTMLElement;
            const groupLab = target.closest<HTMLElement>('.gt-lab.gt-group');

            if (groupLab !== null) {
                const id = groupLab.dataset.gtGroup as string;
                const closed = !this.collapsedSet().has(id);

                this.toggled.set(id, closed);
                this.render();
                this.events.emit('groupToggle', {id, collapsed: closed});

                return;
            }
            const bar = target.closest<HTMLElement>('.gt-bar');

            if (bar === null) {
                return;
            }
            const id = bar.dataset.gtTask as string;
            const t = this.data.tasks.find((x) => x.id === id);

            if (t === undefined) {
                return;
            }
            e.preventDefault();
            this.element.focus({preventScroll: true});
            const handle = target.dataset.gtHandle;
            const mode: GanttDragMode = t.milestone === true ? 'move' : handle === 'start' ? 'start' : handle === 'end' ? 'end' : 'move';

            this.drag = {id, mode, x0: e.clientX, start: GanttLayout.day(t.start), end: GanttLayout.day(t.end), delta: 0, moved: false, el: bar, pointer: e.pointerId};
            window.addEventListener('pointermove', this.onMove);
            window.addEventListener('pointerup', this.onUp);
            window.addEventListener('pointercancel', this.onUp);
        });
        this.element.addEventListener('pointermove', (e) => {
            if (this.drag !== null) {
                return;
            }
            const bar = (e.target as HTMLElement).closest<HTMLElement>('.gt-bar');
            const id = bar?.dataset.gtTask ?? null;

            if (id !== this.hovered) {
                this.hovered = id;
                this.applyClasses();
                this.events.emit('taskHover', id === null ? null : {id, x: e.clientX, y: e.clientY});
            }
            if (id !== null) {
                const t = this.data.tasks.find((x) => x.id === id);

                if (t !== undefined) {
                    this.showTip(t, GanttLayout.day(t.start), GanttLayout.day(t.end), e.clientX, e.clientY);
                }
            } else {
                this.hideTip();
            }
        });
        this.element.addEventListener('pointerleave', () => {
            if (this.drag !== null) {
                return;
            }
            this.hideTip();
            if (this.hovered !== null) {
                this.hovered = null;
                this.applyClasses();
                this.events.emit('taskHover', null);
            }
        });
    }

    private dragMove(e: PointerEvent): void {
        const d = this.drag;

        if (d === null || e.pointerId !== d.pointer) {
            return;
        }
        const dx = e.clientX - d.x0;

        if (!d.moved && Math.abs(dx) < 3) {
            return;
        }
        if (!this.opts.editable) {
            d.moved = true;

            return;
        }
        if (!d.moved) {
            d.moved = true;
            d.el.classList.add('gt-dragging');
            const out = d.el.nextElementSibling;

            if (out instanceof HTMLElement && out.classList.contains('gt-out')) {
                out.style.visibility = 'hidden';
            }
        }
        const ppd = this.ppd();

        d.delta = GanttLayout.snap(dx, ppd);
        const next = GanttLayout.drag(d.start, d.end, d.mode, d.delta, this.opts.minDays);
        const t = this.data.tasks.find((x) => x.id === d.id) as GanttTask;
        const box = GanttLayout.box(next.start, next.end, this.fromDay, ppd);

        if (t.milestone === true) {
            d.el.style.left = `${box.x + box.w / 2 - 6}px`;
        } else {
            d.el.style.left = `${box.x}px`;
            d.el.style.width = `${Math.max(8, box.w)}px`;
        }
        this.showTip(t, next.start, next.end, e.clientX, e.clientY);
    }

    private dragEnd(e: PointerEvent | null, cancel: boolean): void {
        const d = this.drag;

        if (d === null || (e !== null && e.pointerId !== d.pointer)) {
            return;
        }
        this.drag = null;
        window.removeEventListener('pointermove', this.onMove);
        window.removeEventListener('pointerup', this.onUp);
        window.removeEventListener('pointercancel', this.onUp);
        const t = this.data.tasks.find((x) => x.id === d.id);

        if (t === undefined) {
            this.render();

            return;
        }
        if (!d.moved) {
            if (!cancel && e !== null) {
                this.select(d.id === this.selected ? null : d.id);
                this.events.emit('taskClick', {id: d.id, task: GanttTimeline.copyTask(t), x: e.clientX, y: e.clientY});
            }

            return;
        }
        if (cancel || d.delta === 0 || !this.opts.editable) {
            this.render();

            return;
        }
        const next = GanttLayout.drag(d.start, d.end, d.mode, d.delta, this.opts.minDays);

        this.commit(t, next.start, next.end, d.mode);
    }

    private cancelDrag(): void {
        if (this.drag !== null) {
            this.dragEnd(null, true);
        }
    }

    private commit(t: GanttTask, start: number, end: number, mode: GanttDragMode): void {
        const before = {start: t.start, end: t.end};

        t.start = GanttLayout.iso(start);
        t.end = GanttLayout.iso(end);
        if (!this.fixedRange) {
            const r = GanttLayout.range(this.data);

            this.fromDay = Math.min(this.fromDay, r.from);
            this.toDay = Math.max(this.toDay, r.to);
        }
        this.render();
        if (before.start !== t.start || before.end !== t.end) {
            this.events.emit('change', {id: t.id, start: t.start, end: t.end, before, mode});
        }
    }

    private key(e: KeyboardEvent): void {
        if (e.key === 'Escape') {
            if (this.drag !== null) {
                this.dragEnd(null, true);
            } else {
                this.select(null);
            }

            return;
        }
        if (this.selected === null || !this.opts.editable || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) {
            return;
        }
        const t = this.data.tasks.find((x) => x.id === this.selected);

        if (t === undefined) {
            return;
        }
        e.preventDefault();
        const mode: GanttDragMode = e.shiftKey && t.milestone !== true ? 'end' : 'move';
        const next = GanttLayout.drag(GanttLayout.day(t.start), GanttLayout.day(t.end), mode, e.key === 'ArrowLeft' ? -1 : 1, this.opts.minDays);

        this.commit(t, next.start, next.end, mode);
    }

    // ── helpers ──

    private static div(className: string, css: string): HTMLDivElement {
        const el = document.createElement('div');

        el.className = className;
        if (css !== '') {
            el.style.cssText = css;
        }

        return el;
    }

    /** Dark or white text on a solid bar of this colour; null when the colour is not a hex value. */
    private static inkFor(color: string): string | null {
        const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());

        if (m === null) {
            return null;
        }
        let hex = m[1] as string;

        if (hex.length === 3) {
            hex = hex.split('').map((c) => c + c).join('');
        }
        const n = parseInt(hex, 16);
        const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;

        return lum > 0.55 ? '#17140d' : '#ffffff';
    }

    private static copyTask(t: GanttTask): GanttTask {
        return {...t, ...(t.people !== undefined ? {people: [...t.people]} : {})};
    }

    private static copy(data: GanttData): GanttData {
        return {
            ...(data.people !== undefined ? {people: data.people.map((p) => ({...p}))} : {}),
            groups: data.groups.map((g) => ({...g})),
            tasks: data.tasks.map((t) => GanttTimeline.copyTask(t))
        };
    }
}
