import { EventEmitter } from '../util/EventEmitter';
import { CommitGraphStyles } from './CommitGraphStyles';
import { GitLayout, GitLayoutResult, GitLink, GitOrder } from './GitLayout';
import { GitQuery } from './GitQuery';
import { GitCommit, GitData, GitRef } from './GitTypes';

export type CommitGraphTheme = 'dark' | 'light' | 'auto';

export interface CommitGraphColumns {
    author?: boolean;
    date?: boolean;
    sha?: boolean;
}

export interface CommitGraphOptions {
    data?: GitData;
    theme?: CommitGraphTheme;
    rowHeight?: number;
    /** Lane spacing in px (default 16, 22 with avatars). */
    laneWidth?: number;
    /** Widest the graph column may get; more lanes are cut off (default 240). */
    maxGraphWidth?: number;
    /** Author initials in the commit dots (default true). */
    avatars?: boolean;
    columns?: CommitGraphColumns;
    order?: GitOrder;
    /** Branch names kept on the first lanes, left to right (default main, master, develop, dev — those that exist). */
    mainline?: string[];
    /** Lane colours. */
    palette?: string[];
    /** Date column text (default: short locale date + time). */
    dateFormat?: (ms: number) => string;
    locale?: string;
    shaLength?: number;
    /** Column header row (default true). */
    header?: boolean;
    /** Most ref pills per row before "+n" (default 3). */
    maxRefs?: number;
}

export interface CommitGraphHit {
    id: string;
    /** null for the uncommitted-changes row. */
    commit: GitCommit | null;
    x: number;
    y: number;
}

export interface CommitGraphEvents extends Record<string, unknown> {
    select: {id: string; commit: GitCommit | null} | null;
    commitClick: CommitGraphHit;
    commitDblClick: CommitGraphHit;
    hover: {id: string; commit: GitCommit | null} | null;
    contextMenu: CommitGraphHit & {ref: GitRef | null};
    refClick: {ref: GitRef; id: string};
    refDblClick: {ref: GitRef; id: string};
}

/** Pills of one commit: a local branch and its remote on the same commit share one. */
interface RefPill {
    label: string;
    kind: 'branch' | 'remote' | 'tag' | 'stash';
    ref: GitRef;
    local: boolean;
    remote: boolean;
    head: boolean;
    color: string | undefined;
}

interface ColorSet {
    nodeBg: string;
    ink: string;
    muted: string;
    ring: string;
    avatarInk: string;
}

/**
 * A commit history as a graph list, the way desktop git clients show it:
 * one row per commit (ref pills, subject, author, date, short sha), lanes on
 * the left drawn on one canvas (S-curves between lanes, author initials in the
 * dots, merge commits hollow), an optional dashed "uncommitted changes" row on
 * top of HEAD. Only the visible rows exist in the DOM, so thousands of commits
 * scroll smoothly. Click selects, arrow keys walk, double-click / Enter opens,
 * right-click asks the host for a menu; `highlight` (search) and `setFocus`
 * (only what a branch reaches) dim the rest. The host owns the history:
 * `setData` after every change keeps the scroll anchored and flashes new rows.
 */
export class CommitGraph {

    /** Id of the uncommitted-changes row. */
    public static readonly WIP_ID = '__wip__';

    public readonly element: HTMLDivElement;
    private readonly headEl: HTMLDivElement;
    private readonly scroller: HTMLDivElement;
    private readonly space: HTMLDivElement;
    private readonly canvas: HTMLCanvasElement;
    private readonly ctx: CanvasRenderingContext2D | null;
    private readonly events = new EventEmitter<CommitGraphEvents>();
    private readonly opts: {
        theme: CommitGraphTheme; rowHeight: number; laneWidth: number; maxGraphWidth: number; avatars: boolean;
        columns: Required<CommitGraphColumns>; order: GitOrder; mainline: string[]; palette: string[];
        dateFormat: (ms: number) => string; shaLength: number; header: boolean; maxRefs: number;
    };
    private data: GitData = {commits: []};
    private commits = new Map<string, GitCommit>();
    private layout: GitLayoutResult = {order: [], nodes: [], byId: new Map(), links: [], lanes: 0, tracks: []};
    private query = new GitQuery([]);
    private pills = new Map<string, RefPill[]>();
    private trackColors: string[] = [];
    private headCommit: string | null = null;
    private selected: string | null = null;
    private hovered: string | null = null;
    private lit: Set<string> | null = null;
    private focusRef: string | null = null;
    private focusSet: ReadonlySet<string> | null = null;
    private rowEls = new Map<number, HTMLDivElement>();
    private newUntil = new Map<string, number>();
    private graphWidth = 0;
    private colors: ColorSet | null = null;
    private frame = 0;
    private readonly resizeObserver: ResizeObserver | null = null;
    private readonly media: MediaQueryList | null = null;
    private readonly onMedia = (): void => this.restyle();

    public constructor(container: HTMLElement, options: CommitGraphOptions = {}) {
        CommitGraphStyles.ensure();

        const avatars = options.avatars ?? true;
        const fmt = new Intl.DateTimeFormat(options.locale ?? 'en', {day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'});

        this.opts = {
            theme: options.theme ?? 'dark',
            rowHeight: options.rowHeight ?? 28,
            laneWidth: options.laneWidth ?? (avatars ? 22 : 16),
            maxGraphWidth: options.maxGraphWidth ?? 240,
            avatars: avatars,
            columns: {author: true, date: true, sha: true, ...options.columns},
            order: options.order ?? 'date',
            mainline: options.mainline ?? ['main', 'master', 'develop', 'dev'],
            palette: options.palette ?? ['#2ec4f0', '#f0508c', '#a970ff', '#ffb020', '#3ddc84', '#ff7043', '#5c8dff', '#e6d84a', '#25c2a0', '#ff8fd0'],
            dateFormat: options.dateFormat ?? ((ms: number): string => fmt.format(ms)),
            shaLength: options.shaLength ?? 7,
            header: options.header ?? true,
            maxRefs: Math.max(1, options.maxRefs ?? 3)
        };

        this.element = document.createElement('div');
        this.element.className = 'cg-root';
        this.element.tabIndex = 0;
        this.element.dataset.cgTheme = this.opts.theme;
        this.headEl = document.createElement('div');
        this.headEl.className = 'cg-head';
        this.scroller = document.createElement('div');
        this.scroller.className = 'cg-scroll';
        this.space = document.createElement('div');
        this.space.className = 'cg-space';
        this.canvas = document.createElement('canvas');
        this.canvas.className = 'cg-canvas';
        this.scroller.appendChild(this.space);
        this.element.append(this.headEl, this.scroller, this.canvas);
        container.appendChild(this.element);
        this.ctx = this.canvas.getContext('2d');

        this.scroller.addEventListener('scroll', () => {
            this.renderRows();
            this.requestDraw();
        }, {passive: true});
        this.bind();
        if (typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(() => {
                this.renderRows();
                this.requestDraw();
            });
            this.resizeObserver.observe(this.element);
        }
        if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
            this.media = window.matchMedia('(prefers-color-scheme: light)');
            this.media.addEventListener?.('change', this.onMedia);
        }
        this.setData(options.data ?? {commits: []});
    }

    // ── public API ──────────────────────────────────────────────────────────

    public on<K extends keyof CommitGraphEvents>(event: K, listener: (payload: CommitGraphEvents[K]) => void): this {
        this.events.on(event, listener);

        return this;
    }

    public off<K extends keyof CommitGraphEvents>(event: K, listener: (payload: CommitGraphEvents[K]) => void): this {
        this.events.off(event, listener);

        return this;
    }

    /** New history. Keeps the selection (while it exists) and the first visible commit in place; new commits flash. */
    public setData(data: GitData): this {
        const before = new Set(this.layout.order);
        const anchor = this.anchor();

        this.data = {
            commits: data.commits.map((c) => ({...c, parents: [...c.parents]})),
            refs: (data.refs ?? []).map((r) => ({...r})),
            head: data.head,
            wip: data.wip === undefined || data.wip === null ? null : {...data.wip}
        };
        this.rebuild();

        const now = Date.now();

        if (before.size > 0) {
            for (const id of this.layout.order) {
                if (!before.has(id)) {
                    this.newUntil.set(id, now + 1600);
                }
            }
        }
        if (this.selected !== null && !this.layout.byId.has(this.selected)) {
            this.selected = null;
        }
        if (anchor !== null && this.scroller.scrollTop > 0) {
            const row = this.layout.byId.get(anchor.id)?.row;

            if (row !== undefined) {
                this.scroller.scrollTop = row * this.opts.rowHeight + anchor.offset;
            }
        }
        this.clearRows();
        this.renderRows();
        this.requestDraw();

        return this;
    }

    public getData(): GitData {
        return {
            commits: this.data.commits.map((c) => ({...c, parents: [...c.parents]})),
            refs: (this.data.refs ?? []).map((r) => ({...r})),
            head: this.data.head,
            wip: this.data.wip === null || this.data.wip === undefined ? null : {...this.data.wip}
        };
    }

    /** Rows, lanes and links as laid out (the uncommitted row included). */
    public getLayout(): Readonly<GitLayoutResult> {
        return this.layout;
    }

    /** Queries over the current history (ancestors, merge base, ahead / behind …). */
    public getQuery(): GitQuery {
        return this.query;
    }

    /** The commit HEAD points at (null without head). */
    public getHeadCommit(): string | null {
        return this.headCommit;
    }

    public select(id: string | null, options: {scroll?: boolean; emit?: boolean} = {}): this {
        const next = id !== null && this.layout.byId.has(id) ? id : null;

        if (next !== this.selected) {
            this.selected = next;
            this.updateRows();
            this.requestDraw();
            if (options.emit === true) {
                this.events.emit('select', next === null ? null : {id: next, commit: this.commits.get(next) ?? null});
            }
        }
        if (next !== null && options.scroll !== false) {
            this.scrollTo(next);
        }

        return this;
    }

    public getSelection(): string | null {
        return this.selected;
    }

    /** Light these commits (e.g. search hits) and dim the rest; null clears. */
    public highlight(ids: Iterable<string> | null): this {
        this.lit = ids === null ? null : new Set(ids);
        this.updateRows();
        this.requestDraw();

        return this;
    }

    /** Dim everything the ref (branch / tag name or commit id) does not reach; null clears. */
    public setFocus(ref: string | null): this {
        this.focusRef = ref;
        this.focusSet = null;
        if (ref !== null) {
            const target = this.resolve(ref);

            this.focusSet = target === null ? new Set() : this.query.ancestors(target);
        }
        this.updateRows();
        this.requestDraw();

        return this;
    }

    public getFocus(): string | null {
        return this.focusRef;
    }

    /** Scroll a commit into view ('nearest' = only when outside, default; 'center'). */
    public scrollTo(id: string, align: 'nearest' | 'center' = 'nearest'): this {
        const row = this.layout.byId.get(id)?.row;

        if (row === undefined) {
            return this;
        }

        const h = this.opts.rowHeight;
        const top = row * h;
        const view = this.scroller.clientHeight;
        const st = this.scroller.scrollTop;

        if (align === 'center') {
            this.scroller.scrollTop = Math.max(0, top - view / 2 + h / 2);
        } else if (top < st) {
            this.scroller.scrollTop = top;
        } else if (top + h > st + view) {
            this.scroller.scrollTop = top + h - view;
        }
        this.renderRows();
        this.requestDraw();

        return this;
    }

    /** Commit dot of `id` in px relative to the element (null when not visible). */
    public pointOf(id: string): {x: number; y: number} | null {
        const n = this.layout.byId.get(id);

        if (n === undefined) {
            return null;
        }

        const y = this.headHeight() + n.row * this.opts.rowHeight + this.opts.rowHeight / 2 - this.scroller.scrollTop;

        if (y < this.headHeight() || y > this.element.clientHeight) {
            return null;
        }

        return {x: this.laneX(n.lane), y: y};
    }

    /** Lane colour of a commit (its track). */
    public colorOf(id: string): string | null {
        const n = this.layout.byId.get(id);

        return n === undefined ? null : this.trackColors[n.track] ?? null;
    }

    public setTheme(theme: CommitGraphTheme): this {
        this.opts.theme = theme;
        this.element.dataset.cgTheme = theme;
        this.restyle();

        return this;
    }

    /** Override `--cg-*` variables (names with or without the prefix). */
    public setStyleVars(vars: Record<string, string>): this {
        for (const [k, v] of Object.entries(vars)) {
            this.element.style.setProperty(k.startsWith('--') ? k : `--cg-${k}`, v);
        }
        this.restyle();

        return this;
    }

    public setColumns(columns: CommitGraphColumns): this {
        this.opts.columns = {...this.opts.columns, ...columns};
        this.rebuildHead();
        this.clearRows();
        this.renderRows();

        return this;
    }

    /** Widest the graph column may get (lanes beyond it are cut off). */
    public setMaxGraphWidth(px: number): this {
        if (Number.isFinite(px) && px > 0) {
            this.opts.maxGraphWidth = px;
            this.graphWidth = this.fitGraphWidth();
            this.rebuildHead();
            this.requestDraw();
        }

        return this;
    }

    public setAvatars(on: boolean): this {
        this.opts.avatars = on;
        this.requestDraw();

        return this;
    }

    public destroy(): void {
        this.resizeObserver?.disconnect();
        this.media?.removeEventListener?.('change', this.onMedia);
        if (this.frame !== 0 && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(this.frame);
        }
        this.events.clear();
        this.element.remove();
    }

    // ── build ───────────────────────────────────────────────────────────────

    private rebuild(): void {
        const refs = this.data.refs ?? [];

        this.commits = new Map(this.data.commits.map((c) => [c.id, c]));
        this.headCommit = this.data.head === undefined ? null : this.resolve(this.data.head);

        const list = [...this.data.commits];

        if (this.data.wip !== null && this.data.wip !== undefined) {
            const newest = list.reduce((m, c) => Math.max(m, GitLayout.time(c.date)), 0);

            list.unshift({
                id: CommitGraph.WIP_ID, parents: this.headCommit === null ? [] : [this.headCommit], message: this.data.wip.label ?? 'Uncommitted changes',
                date: Math.max(Date.now(), newest + 1)
            });
        }
        this.query = new GitQuery(this.data.commits);

        const mainline: string[] = [];

        for (const name of this.opts.mainline) {
            const r = refs.find((x) => x.kind === 'branch' && x.name === name) ?? refs.find((x) => x.kind === 'remote' && CommitGraph.short(x.name) === name);

            if (r !== undefined && this.commits.has(r.target)) {
                mainline.push(r.target);
            }
        }
        this.layout = GitLayout.layout(list, {order: this.opts.order, mainline: mainline});
        this.pills = this.buildPills(refs);
        this.trackColors = this.layout.tracks.map((t) => this.trackColor(t.start, mainline.indexOf(t.start)));
        if (this.focusRef !== null) {
            const target = this.resolve(this.focusRef);

            this.focusSet = target === null ? new Set() : this.query.ancestors(target);
        }

        this.graphWidth = this.fitGraphWidth();
        this.element.style.setProperty('--cg-cols', this.columnsTemplate());
        this.space.style.height = `${this.layout.order.length * this.opts.rowHeight}px`;
        this.rebuildHead();
    }

    private fitGraphWidth(): number {
        const lanes = Math.max(1, this.layout.lanes);

        return Math.min(this.opts.maxGraphWidth, Math.max(this.opts.laneWidth * 2, lanes * this.opts.laneWidth + 10));
    }

    private columnsTemplate(): string {
        const c = this.opts.columns;

        return [`${this.graphWidth}px`, 'minmax(0,1fr)', c.author ? '130px' : '', c.date ? '150px' : '', c.sha ? '72px' : ''].filter((s) => s !== '').join(' ');
    }

    private rebuildHead(): void {
        this.element.style.setProperty('--cg-cols', this.columnsTemplate());
        this.headEl.style.display = this.opts.header ? '' : 'none';

        const c = this.opts.columns;

        this.headEl.innerHTML = ['<span>Graph</span>', '<span>Message</span>', c.author ? '<span>Author</span>' : '', c.date ? '<span>Date</span>' : '',
            c.sha ? '<span>Commit</span>' : ''].join('');
    }

    private buildPills(refs: readonly GitRef[]): Map<string, RefPill[]> {
        const out = new Map<string, RefPill[]>();
        const add = (id: string, p: RefPill): void => {
            const list = out.get(id);

            if (list === undefined) {
                out.set(id, [p]);
            } else {
                list.push(p);
            }
        };
        const headName = this.data.head;

        for (const r of refs) {
            if (!this.commits.has(r.target)) {
                continue;
            }
            if (r.kind === 'remote') {
                const short = CommitGraph.short(r.name);
                const local = (out.get(r.target) ?? []).find((p) => p.kind === 'branch' && p.label === short && !p.remote);

                if (local !== undefined) {
                    local.remote = true;
                    continue;
                }
                if (refs.some((x) => x.kind === 'branch' && x.name === short && x.target === r.target)) {
                    // the local one comes later in the list: it picks this up
                    continue;
                }
            }

            const pill: RefPill = {
                label: r.name, kind: r.kind, ref: r, local: r.kind === 'branch', remote: r.kind === 'remote', head: r.kind === 'branch' && r.name === headName,
                color: r.color
            };

            if (r.kind === 'branch') {
                pill.remote = refs.some((x) => x.kind === 'remote' && CommitGraph.short(x.name) === r.name && x.target === r.target);
            }
            add(r.target, pill);
        }
        if (headName !== undefined && this.commits.has(headName) && !refs.some((r) => r.kind === 'branch' && r.name === headName)) {
            add(headName, {label: 'HEAD', kind: 'branch', ref: {name: 'HEAD', kind: 'branch', target: headName}, local: true, remote: false, head: true, color: undefined});
        }

        const rank = (p: RefPill): number => (p.head ? 0 : {branch: 1, remote: 2, tag: 3, stash: 4}[p.kind]);

        out.forEach((list) => list.sort((a, b) => rank(a) - rank(b)));

        return out;
    }

    private trackColor(start: string, mainIndex: number): string {
        const pal = this.opts.palette;
        const refs = (this.pills.get(start) ?? []).filter((p) => p.kind === 'branch' || p.kind === 'remote');
        const own = refs.find((p) => p.color !== undefined)?.color;

        if (own !== undefined) {
            return own;
        }
        if (mainIndex >= 0) {
            return pal[mainIndex % pal.length] ?? '#888';
        }

        const name = refs[0] === undefined ? start : CommitGraph.short(refs[0].label);

        return pal[GitLayout.hash(name) % pal.length] ?? '#888';
    }

    /** Branch / remote / tag name or commit id → commit id. */
    private resolve(ref: string): string | null {
        if (this.commits.has(ref)) {
            return ref;
        }

        const refs = this.data.refs ?? [];
        const r = refs.find((x) => x.name === ref && x.kind === 'branch') ?? refs.find((x) => x.name === ref);

        return r !== undefined && this.commits.has(r.target) ? r.target : null;
    }

    private static short(name: string): string {
        const i = name.indexOf('/');

        return i < 0 ? name : name.slice(i + 1);
    }

    private static esc(text: string): string {
        return text.replace(/[&<>"']/g, (ch) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;'}[ch] ?? ch));
    }

    // ── rows ────────────────────────────────────────────────────────────────

    private headHeight(): number {
        return this.opts.header ? this.headEl.offsetHeight || 26 : 0;
    }

    private range(): {first: number; last: number} {
        const h = this.opts.rowHeight;
        const view = this.scroller.clientHeight || this.element.clientHeight || 600;
        const st = this.scroller.scrollTop;

        return {first: Math.max(0, Math.floor(st / h) - 6), last: Math.min(this.layout.order.length - 1, Math.ceil((st + view) / h) + 6)};
    }

    private anchor(): {id: string; offset: number} | null {
        const h = this.opts.rowHeight;
        const row = Math.floor(this.scroller.scrollTop / h);
        const id = this.layout.order[row];

        return id === undefined ? null : {id: id, offset: this.scroller.scrollTop - row * h};
    }

    private clearRows(): void {
        this.rowEls.forEach((el) => el.remove());
        this.rowEls.clear();
    }

    private renderRows(): void {
        const {first, last} = this.range();

        this.rowEls.forEach((el, i) => {
            if (i < first || i > last || el.dataset.id !== this.layout.order[i]) {
                el.remove();
                this.rowEls.delete(i);
            }
        });
        for (let i = first; i <= last; i++) {
            if (!this.rowEls.has(i)) {
                const el = this.buildRow(i);

                if (el !== null) {
                    this.space.appendChild(el);
                    this.rowEls.set(i, el);
                }
            }
        }
        this.updateRows();
    }

    private buildRow(i: number): HTMLDivElement | null {
        const id = this.layout.order[i];

        if (id === undefined) {
            return null;
        }

        const el = document.createElement('div');
        const c = this.commits.get(id);
        const wip = id === CommitGraph.WIP_ID;
        const cols = this.opts.columns;

        el.className = 'cg-row';
        el.dataset.id = id;
        el.style.top = `${i * this.opts.rowHeight}px`;
        el.style.height = `${this.opts.rowHeight}px`;
        el.classList.toggle('cg-wip', wip);
        el.classList.toggle('cg-merge', (c?.parents.length ?? 0) > 1);
        if ((this.newUntil.get(id) ?? 0) > Date.now()) {
            el.classList.add('cg-new');
        }

        const subject = wip ? this.data.wip?.label ?? 'Uncommitted changes' : (c?.message ?? '').split('\n')[0] ?? '';
        const parts: string[] = ['<span class="cg-g"></span>'];
        const pills = this.pills.get(id) ?? [];
        const color = this.colorOf(id) ?? '#888';
        const shown = pills.slice(0, this.opts.maxRefs).map((p, k) => this.pillHtml(p, k, color)).join('');
        const more = pills.length > this.opts.maxRefs
            ? `<b class="cg-ref cg-ref-more" title="${CommitGraph.esc(pills.slice(this.opts.maxRefs).map((p) => p.label).join(', '))}">+${pills.length - this.opts.maxRefs}</b>`
            : '';
        const count = wip && this.data.wip?.files !== undefined ? `<span class="cg-count">${this.data.wip.files} file${this.data.wip.files === 1 ? '' : 's'}</span>` : '';

        parts.push(`<span class="cg-msg">${shown}${more}<span class="cg-subject" title="${CommitGraph.esc(c?.message ?? subject)}">${CommitGraph.esc(subject)}</span>${count}</span>`);
        if (cols.author) {
            parts.push(`<span class="cg-author" title="${CommitGraph.esc(c?.email ?? '')}">${CommitGraph.esc(c?.author ?? '')}</span>`);
        }
        if (cols.date) {
            parts.push(`<span class="cg-date">${c === undefined ? '' : CommitGraph.esc(this.opts.dateFormat(GitLayout.time(c.date)))}</span>`);
        }
        if (cols.sha) {
            parts.push(`<span class="cg-sha" title="${wip ? '' : CommitGraph.esc(id)}">${wip ? '' : CommitGraph.esc(id.slice(0, this.opts.shaLength))}</span>`);
        }
        el.innerHTML = parts.join('');

        return el;
    }

    private pillHtml(p: RefPill, k: number, lane: string): string {
        const icon = {
            local: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2.5" y="3" width="11" height="7.5" rx="1"/><path d="M1 13h14"/></svg>',
            remote: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4.5 12.5h7a3 3 0 0 0 .4-6 4 4 0 0 0-7.6-1A3.5 3.5 0 0 0 4.5 12.5z"/></svg>',
            tag: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 2h6l6 6-6 6-6-6z"/><circle cx="5.5" cy="5.5" r="1.2"/></svg>',
            head: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M3 8.5l3 3 7-7"/></svg>',
            stash: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2" y="3" width="12" height="4" rx="1"/><path d="M3 7v6h10V7M6.5 9.5h3"/></svg>'
        };
        const icons: string[] = [];

        if (p.head) {
            icons.push(icon.head);
        }
        if (p.kind === 'tag') {
            icons.push(icon.tag);
        } else if (p.kind === 'stash') {
            icons.push(icon.stash);
        } else {
            if (p.local) {
                icons.push(icon.local);
            }
            if (p.remote) {
                icons.push(icon.remote);
            }
        }

        const cls = `cg-ref cg-ref-${p.kind === 'branch' && !p.local ? 'remote' : p.kind}${p.head ? ' cg-ref-head' : ''}`;

        return `<b class="${cls}" data-k="${k}" style="--c:${CommitGraph.esc(p.color ?? lane)}" title="${CommitGraph.esc(p.ref.name)}">${icons.join('')}<span>${CommitGraph.esc(p.label)}</span></b>`;
    }

    private dimmed(id: string): boolean {
        if (id === CommitGraph.WIP_ID) {
            return this.focusSet !== null || this.lit !== null;
        }

        return (this.lit !== null && !this.lit.has(id)) || (this.focusSet !== null && !this.focusSet.has(id));
    }

    private updateRows(): void {
        this.rowEls.forEach((el) => {
            const id = el.dataset.id ?? '';

            el.classList.toggle('cg-sel', id === this.selected);
            el.classList.toggle('cg-dim', this.dimmed(id));
            el.classList.toggle('cg-hit', this.lit !== null && this.lit.has(id) && id !== this.selected);
        });
    }

    // ── drawing ─────────────────────────────────────────────────────────────

    private restyle(): void {
        this.colors = null;
        this.requestDraw();
    }

    private readColors(): ColorSet {
        if (this.colors !== null) {
            return this.colors;
        }

        const cs = typeof getComputedStyle === 'function' ? getComputedStyle(this.element) : null;
        const v = (name: string, fallback: string): string => cs?.getPropertyValue(name).trim() || fallback;

        this.colors = {
            nodeBg: v('--cg-node-bg', '#17191f'), ink: v('--cg-ink', '#e6e8ee'), muted: v('--cg-muted', '#8d93a3'), ring: v('--cg-ring', '#ffffff'),
            avatarInk: v('--cg-avatar-ink', '#0d0f14')
        };

        return this.colors;
    }

    private requestDraw(): void {
        if (this.frame !== 0) {
            return;
        }
        if (typeof requestAnimationFrame !== 'function') {
            this.draw();

            return;
        }
        this.frame = requestAnimationFrame(() => {
            this.frame = 0;
            this.draw();
        });
    }

    private laneX(lane: number): number {
        return 6 + lane * this.opts.laneWidth + this.opts.laneWidth / 2;
    }

    private draw(): void {
        const ctx = this.ctx;

        if (ctx === null) {
            return;
        }

        const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
        const w = this.graphWidth;
        const h = this.scroller.clientHeight || 0;
        const top = this.headHeight();

        this.canvas.style.top = `${top}px`;
        this.canvas.style.width = `${w}px`;
        this.canvas.style.height = `${h}px`;
        if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
            this.canvas.width = Math.round(w * dpr);
            this.canvas.height = Math.round(h * dpr);
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        if (h === 0) {
            return;
        }

        const rh = this.opts.rowHeight;
        const st = this.scroller.scrollTop;
        const first = Math.max(0, Math.floor(st / rh) - 1);
        const last = Math.ceil((st + h) / rh) + 1;
        const col = this.readColors();
        const y = (row: number): number => row * rh + rh / 2 - st;

        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, w, h);
        ctx.clip();
        ctx.lineCap = 'round';

        for (const l of GitLayout.visible(this.layout.links, first, last)) {
            this.drawLink(ctx, l, y, col);
        }
        for (let row = first; row <= last; row++) {
            const id = this.layout.order[row];
            const n = id === undefined ? undefined : this.layout.byId.get(id);

            if (n !== undefined) {
                this.drawNode(ctx, n.id, n.lane, y(row), n.merge, this.trackColors[n.track] ?? '#888', col);
            }
        }
        ctx.restore();
    }

    private drawLink(ctx: CanvasRenderingContext2D, l: GitLink, y: (row: number) => number, col: ColorSet): void {
        const pts = GitLayout.path(l);
        const wip = l.from === CommitGraph.WIP_ID;
        const dim = this.dimmed(l.from) || this.dimmed(l.to);

        ctx.globalAlpha = dim ? 0.22 : l.stub ? 0.5 : 1;
        ctx.strokeStyle = wip ? col.muted : this.trackColors[l.track] ?? '#888';
        ctx.lineWidth = 2;
        ctx.setLineDash(wip || l.stub ? [3, 3] : []);
        ctx.beginPath();

        const first = pts[0];

        if (first === undefined) {
            return;
        }

        let px = this.laneX(first[0]);
        let py = y(first[1]);

        ctx.moveTo(px, py);
        for (let i = 1; i < pts.length; i++) {
            const p = pts[i];

            if (p === undefined) {
                continue;
            }

            const x = this.laneX(p[0]);
            const yy = y(p[1]);

            if (x === px) {
                ctx.lineTo(x, yy);
            } else {
                const mid = (py + yy) / 2;

                ctx.bezierCurveTo(px, mid, x, mid, x, yy);
            }
            px = x;
            py = yy;
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
    }

    private drawNode(ctx: CanvasRenderingContext2D, id: string, lane: number, cy: number, merge: boolean, color: string, col: ColorSet): void {
        const cx = this.laneX(lane);
        const dim = this.dimmed(id);
        const sel = id === this.selected;
        const hov = id === this.hovered;

        ctx.globalAlpha = dim ? 0.3 : 1;
        if (id === CommitGraph.WIP_ID) {
            ctx.fillStyle = col.nodeBg;
            ctx.strokeStyle = col.muted;
            ctx.lineWidth = 1.6;
            ctx.setLineDash([2.5, 2]);
            ctx.beginPath();
            ctx.arc(cx, cy, 6.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.setLineDash([]);
        } else if (merge) {
            ctx.fillStyle = col.nodeBg;
            ctx.strokeStyle = color;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(cx, cy, 4.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
        } else {
            const avatar = this.opts.avatars;
            const r = avatar ? Math.max(5, Math.min(this.opts.rowHeight / 2 - 4, this.opts.laneWidth / 2 - 1)) : 4.5;

            ctx.fillStyle = col.nodeBg;
            ctx.beginPath();
            ctx.arc(cx, cy, r + 2, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.fill();
            if (avatar) {
                const author = this.commits.get(id)?.author ?? '';

                ctx.fillStyle = col.avatarInk;
                ctx.font = `700 ${Math.round(r * 0.82)}px Inter, system-ui, sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(GitLayout.initials(author), cx, cy + 0.5);
            }
        }
        if (id === this.headCommit && id !== CommitGraph.WIP_ID) {
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.arc(cx, cy, (merge ? 4.2 : this.opts.avatars ? Math.min(this.opts.rowHeight / 2 - 4, this.opts.laneWidth / 2 - 1) : 4.5) + 3.5, 0, Math.PI * 2);
            ctx.stroke();
        }
        if (sel || hov) {
            ctx.strokeStyle = col.ring;
            ctx.globalAlpha = sel ? 1 : 0.45;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(cx, cy, (merge ? 4.2 : this.opts.avatars ? Math.min(this.opts.rowHeight / 2 - 4, this.opts.laneWidth / 2 - 1) : 4.5) + 3.5, 0, Math.PI * 2);
            ctx.stroke();
        }
        ctx.globalAlpha = 1;
    }

    // ── input ───────────────────────────────────────────────────────────────

    private rowOf(target: EventTarget | null): HTMLDivElement | null {
        const el = target instanceof Element ? target.closest('.cg-row') : null;

        return el instanceof HTMLDivElement ? el : null;
    }

    private hit(row: HTMLDivElement, e: MouseEvent): CommitGraphHit {
        const id = row.dataset.id ?? '';
        const box = this.element.getBoundingClientRect();

        return {id: id, commit: this.commits.get(id) ?? null, x: e.clientX - box.left, y: e.clientY - box.top};
    }

    private pillOf(e: Event, row: HTMLDivElement): GitRef | null {
        const el = e.target instanceof Element ? e.target.closest('.cg-ref') : null;
        const k = el instanceof HTMLElement && el.dataset.k !== undefined ? Number(el.dataset.k) : -1;

        return k < 0 ? null : (this.pills.get(row.dataset.id ?? '') ?? [])[k]?.ref ?? null;
    }

    private bind(): void {
        this.space.addEventListener('click', (e) => {
            const row = this.rowOf(e.target);

            if (row === null) {
                return;
            }

            const hit = this.hit(row, e);
            const ref = this.pillOf(e, row);

            this.element.focus({preventScroll: true});
            this.select(hit.id, {scroll: false, emit: true});
            this.events.emit('commitClick', hit);
            if (ref !== null) {
                this.events.emit('refClick', {ref: {...ref}, id: hit.id});
            }
        });
        this.space.addEventListener('dblclick', (e) => {
            const row = this.rowOf(e.target);

            if (row === null) {
                return;
            }

            const ref = this.pillOf(e, row);

            if (ref !== null) {
                this.events.emit('refDblClick', {ref: {...ref}, id: row.dataset.id ?? ''});
            } else {
                this.events.emit('commitDblClick', this.hit(row, e));
            }
        });
        this.space.addEventListener('contextmenu', (e) => {
            const row = this.rowOf(e.target);

            if (row === null || !this.events.has('contextMenu')) {
                return;
            }
            e.preventDefault();

            const hit = this.hit(row, e);

            this.select(hit.id, {scroll: false, emit: true});
            this.events.emit('contextMenu', {...hit, ref: this.pillOf(e, row)});
        });
        this.space.addEventListener('pointermove', (e) => {
            const id = this.rowOf(e.target)?.dataset.id ?? null;

            if (id !== this.hovered) {
                this.hovered = id;
                this.requestDraw();
                this.events.emit('hover', id === null ? null : {id: id, commit: this.commits.get(id) ?? null});
            }
        });
        this.space.addEventListener('pointerleave', () => {
            if (this.hovered !== null) {
                this.hovered = null;
                this.requestDraw();
                this.events.emit('hover', null);
            }
        });
        this.element.addEventListener('keydown', (e) => this.key(e));
    }

    private key(e: KeyboardEvent): void {
        const order = this.layout.order;

        if (order.length === 0) {
            return;
        }

        const cur = this.selected === null ? -1 : this.layout.byId.get(this.selected)?.row ?? -1;
        const page = Math.max(1, Math.floor((this.scroller.clientHeight || 300) / this.opts.rowHeight) - 1);
        let next: number | null = null;

        switch (e.key) {
            case 'ArrowDown': next = cur + 1; break;
            case 'ArrowUp': next = cur < 0 ? 0 : cur - 1; break;
            case 'PageDown': next = cur + page; break;
            case 'PageUp': next = cur - page; break;
            case 'Home': next = 0; break;
            case 'End': next = order.length - 1; break;
            case 'Enter':
                if (this.selected !== null) {
                    const p = this.pointOf(this.selected) ?? {x: 0, y: 0};

                    this.events.emit('commitDblClick', {id: this.selected, commit: this.commits.get(this.selected) ?? null, x: p.x, y: p.y});
                    e.preventDefault();
                }

                return;
            case 'Escape':
                this.select(null, {emit: true});

                return;
            default:
                return;
        }
        e.preventDefault();
        next = Math.max(0, Math.min(order.length - 1, next));

        const id = order[next];

        if (id !== undefined) {
            this.select(id, {emit: true});
        }
    }

}
