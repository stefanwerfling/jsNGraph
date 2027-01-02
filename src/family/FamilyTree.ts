import { EventEmitter } from '../util/EventEmitter';
import { Camera, CameraState } from '../view/Camera';
import { FamilyBox, FamilyDrawnUnion, FamilyIndex, FamilyLayout, FamilyView, FamilyViewOptions } from './FamilyLayout';
import { FamilyStyles } from './FamilyStyles';
import { FamilyData, FamilyPerson, FamilyRect } from './FamilyTypes';

export type FamilyTheme = 'light' | 'dark' | 'auto';
export type FamilyAddRelation = 'parent' | 'partner' | 'child' | 'sibling';

export interface FamilyTreeOptions {
    data: FamilyData;
    /** Person at the centre (default: the first person). */
    focus?: string;
    /** "Home person" (the user): a house marker; captions usually relate to them. */
    home?: string;
    /** Generations, siblings, partners and card sizes (see FamilyLayout.view). */
    view?: FamilyViewOptions;
    theme?: FamilyTheme;
    /** Show "+" buttons on hover that emit `addRequest` (default false). */
    editable?: boolean;
    /** Small caption above each card, e.g. the relationship to the home person; '' hides it. */
    caption?: (person: Readonly<FamilyPerson>) => string;
    /** Wheel zooms 'always' (default) or only with Ctrl/⌘ ('ctrl'), or 'none'. */
    wheel?: 'always' | 'ctrl' | 'none';
    /** Tween length when the focus changes, ms (default 600; 0 = jump). */
    duration?: number;
    minScale?: number;
    maxScale?: number;
}

export interface FamilyTreeEvents extends Record<string, unknown> {
    select: {id: string} | null;
    cardClick: {id: string};
    cardDblClick: {id: string};
    focusChange: {id: string; previous: string};
    addRequest: {id: string; relation: FamilyAddRelation};
    hover: {id: string; x: number; y: number} | null;
    viewChange: CameraState;
}

interface Tween {
    from: Map<string, {x: number; y: number; o: number}>;
    start: number;
}

/**
 * A family tree around one person (DOM cards + one SVG for the lines on a
 * stage moved by `view/Camera`): ancestors above as a pedigree, the person
 * with siblings and partners in the middle row, descendants below. Cards
 * carry a portrait or initials tinted by gender, the lifespan and birth place,
 * a hint badge and "more" buttons where the tree goes on; double-click or a
 * "more" button re-centres the tree on that person and every card tweens
 * from where it was (new ones grow out of their relative), lines follow each
 * frame. The host owns the data (`setData`); `addRequest` only asks.
 */
export class FamilyTree {

    public readonly element: HTMLDivElement;
    private readonly stage: HTMLDivElement;
    private readonly svg: SVGSVGElement;
    private readonly cards: HTMLDivElement;
    private readonly camera: Camera;
    private readonly events = new EventEmitter<FamilyTreeEvents>();
    private readonly opts: {wheel: 'always' | 'ctrl' | 'none'; duration: number; view: FamilyViewOptions; home: string | null; editable: boolean};
    private caption: ((p: Readonly<FamilyPerson>) => string) | null;
    private data: FamilyData;
    private ix: FamilyIndex;
    private focusId: string;
    private view: FamilyView | null = null;
    private pos = new Map<string, {x: number; y: number; o: number}>();
    private cardEls = new Map<string, HTMLDivElement>();
    private leaving = new Set<string>();
    private tween: Tween | null = null;
    private selected: string | null = null;
    private lit: Set<string> | null = null;
    private drag: {x: number; y: number; id: number; moved: boolean} | null = null;
    private suppressClick = false;
    private pinch = new Map<number, {x: number; y: number}>();
    private userMoved = false;
    private raf = 0;
    private destroyed = false;
    private readonly resizeObserver: ResizeObserver | null = null;
    private size = {w: 0, h: 0};

    public constructor(container: HTMLElement, options: FamilyTreeOptions) {
        FamilyStyles.ensure();
        this.data = FamilyTree.copy(options.data);
        this.ix = FamilyLayout.index(this.data);
        this.focusId = options.focus ?? this.data.people[0]?.id ?? '';
        this.caption = options.caption ?? null;
        this.opts = {
            wheel: options.wheel ?? 'always', duration: options.duration ?? 600, view: {...options.view}, home: options.home ?? null,
            editable: options.editable ?? false
        };
        this.element = document.createElement('div');
        this.element.className = `ft-root${this.opts.editable ? ' ft-editable' : ''}`;
        this.element.style.cssText = 'width:100%;height:100%';
        this.element.tabIndex = 0;
        this.element.dataset.ftTheme = options.theme ?? 'light';
        this.stage = document.createElement('div');
        this.stage.className = 'ft-stage';
        this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        this.svg.setAttribute('class', 'ft-lines');
        this.svg.setAttribute('width', '1');
        this.svg.setAttribute('height', '1');
        this.cards = document.createElement('div');
        this.stage.append(this.svg, this.cards);
        this.element.appendChild(this.stage);
        container.appendChild(this.element);
        this.camera = new Camera(options.minScale ?? 0.15, options.maxScale ?? 2.5);
        this.bindInput();
        if (typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(() => this.onResize());
            this.resizeObserver.observe(this.element);
        }
        this.size = {w: this.element.clientWidth, h: this.element.clientHeight};
        this.relayout(false);
        this.fit(0);
    }

    // ── public API ──

    /** New data; the focus stays when it still exists (else the first person), cards move to their new places. */
    public setData(data: FamilyData, options: {animate?: boolean} = {}): this {
        this.data = FamilyTree.copy(data);
        this.ix = FamilyLayout.index(this.data);
        if (!this.ix.people.has(this.focusId)) {
            this.focusId = this.data.people[0]?.id ?? '';
        }
        if (this.selected !== null && !this.ix.people.has(this.selected)) {
            this.selected = null;
            this.events.emit('select', null);
        }
        for (const el of this.cardEls.values()) {
            el.dataset.sig = '';
        }
        this.relayout(options.animate ?? true);

        return this;
    }

    public getData(): FamilyData {
        return FamilyTree.copy(this.data);
    }

    public getPerson(id: string): FamilyPerson | null {
        const p = this.ix.people.get(id);

        return p === undefined ? null : {...p, ...(p.birth ? {birth: {...p.birth}} : {}), ...(p.death ? {death: {...p.death}} : {})};
    }

    /** Re-centre the tree on `id` (tween); the camera follows the focus card. */
    public setFocus(id: string, options: {animate?: boolean} = {}): this {
        if (!this.ix.people.has(id) || id === this.focusId) {
            return this;
        }

        const previous = this.focusId;
        const before = this.pos.get(id);
        const st = this.camera.getState();

        this.focusId = id;
        this.relayout(options.animate ?? true);

        // keep the new focus where its card was on screen, then glide it to the centre
        const box = this.view?.boxes.get(id);

        if (box !== undefined) {
            const centre = this.camera.centerState(box.x + box.w / 2, box.y + box.h / 2, this.size.w, this.size.h, Math.max(st.scale, 0.55));

            if (before !== undefined && (options.animate ?? true) && this.opts.duration > 0) {
                this.camera.setState({scale: st.scale, offsetX: st.offsetX + (before.x - box.x) * st.scale, offsetY: st.offsetY + (before.y - box.y) * st.scale});
                this.camera.flyTo(centre, this.opts.duration);
            } else {
                this.camera.flyTo(centre, 0);
            }
            this.applyCamera();
            this.kick();
        }
        this.events.emit('focusChange', {id: id, previous: previous});

        return this;
    }

    public getFocus(): string {
        return this.focusId;
    }

    /** Change generations / siblings / partners shown. */
    public setDepth(view: FamilyViewOptions): this {
        this.opts.view = {...this.opts.view, ...view};
        this.relayout(true);

        return this;
    }

    public getDepth(): FamilyViewOptions {
        return {...this.opts.view};
    }

    public setHome(id: string | null): this {
        this.opts.home = id;
        this.refreshCards(true);

        return this;
    }

    public setCaption(fn: ((p: Readonly<FamilyPerson>) => string) | null): this {
        this.caption = fn;
        this.refreshCards(true);

        return this;
    }

    public setEditable(on: boolean): this {
        this.opts.editable = on;
        this.element.classList.toggle('ft-editable', on);

        return this;
    }

    public get editable(): boolean {
        return this.opts.editable;
    }

    public select(id: string | null): this {
        const next = id !== null && this.ix.people.has(id) ? id : null;

        if (next !== this.selected) {
            this.selected = next;
            this.paintState();
            this.events.emit('select', next === null ? null : {id: next});
        }

        return this;
    }

    public getSelection(): string | null {
        return this.selected;
    }

    /** Light these people (and the lines between them), dim the rest; null clears. */
    public highlight(ids: readonly string[] | null): this {
        this.lit = ids === null ? null : new Set(ids);
        this.paintState();
        this.drawLines();

        return this;
    }

    public setTheme(theme: FamilyTheme): this {
        this.element.dataset.ftTheme = theme;

        return this;
    }

    public get theme(): FamilyTheme {
        return this.element.dataset.ftTheme as FamilyTheme;
    }

    /** Fit the whole view into the element. */
    public fit(ms = 300): this {
        const b = this.view?.bounds;

        if (b === undefined || this.size.w === 0) {
            return this;
        }
        this.userMoved = false;
        this.fly(this.camera.fitState({minX: b.x, minY: b.y, maxX: b.x + b.w, maxY: b.y + b.h}, this.size.w, this.size.h, 40, 50), ms);

        return this;
    }

    public resetView(ms = 300): this {
        return this.fit(ms);
    }

    /** Pan to a card (keeps the zoom unless given). */
    public focusCard(id: string, ms = 450, scale?: number): this {
        const b = this.view?.boxes.get(id);

        if (b !== undefined) {
            this.userMoved = true;
            this.fly(this.camera.centerState(b.x + b.w / 2, b.y + b.h / 2, this.size.w, this.size.h, scale ?? this.camera.scale), ms);
        }

        return this;
    }

    public zoomBy(factor: number, ms = 200): this {
        const st = this.camera.getState();
        const cx = this.size.w / 2, cy = this.size.h / 2;
        const s = st.scale * factor;

        this.userMoved = true;
        this.fly({scale: s, offsetX: cx - (cx - st.offsetX) * (s / st.scale), offsetY: cy - (cy - st.offsetY) * (s / st.scale)}, ms);

        return this;
    }

    public getViewport(): CameraState {
        return this.camera.getState();
    }

    /** Boxes of the current view (world coords, copies). */
    public getView(): {focus: string; boxes: FamilyBox[]; bounds: FamilyRect} {
        const v = this.view;

        return {focus: this.focusId, boxes: v === null ? [] : [...v.boxes.values()].map((b) => ({...b})), bounds: v === null ? {x: 0, y: 0, w: 0, h: 0} : {...v.bounds}};
    }

    /** Screen point (relative to the element) of a card centre, null when not shown. */
    public pointOf(id: string): {x: number; y: number} | null {
        const b = this.view?.boxes.get(id);

        if (b === undefined) {
            return null;
        }

        const st = this.camera.getState();

        return {x: (b.x + b.w / 2) * st.scale + st.offsetX, y: (b.y + b.h / 2) * st.scale + st.offsetY};
    }

    public on<K extends keyof FamilyTreeEvents>(event: K, fn: (payload: FamilyTreeEvents[K]) => void): this {
        this.events.on(event, fn);

        return this;
    }

    public off<K extends keyof FamilyTreeEvents>(event: K, fn: (payload: FamilyTreeEvents[K]) => void): this {
        this.events.off(event, fn);

        return this;
    }

    public destroy(): void {
        this.destroyed = true;
        cancelAnimationFrame(this.raf);
        this.resizeObserver?.disconnect();
        this.events.clear();
        this.element.remove();
    }

    // ── layout + tween ──

    private relayout(animate: boolean): void {
        const old = new Map(this.pos);

        this.view = FamilyLayout.view(this.ix, this.focusId, this.opts.view);

        const next = new Map<string, {x: number; y: number; o: number}>();

        for (const b of this.view.boxes.values()) {
            next.set(b.id, {x: b.x, y: b.y, o: 1});
        }

        const from = new Map<string, {x: number; y: number; o: number}>();

        for (const [id, p] of next) {
            const was = old.get(id);

            if (was !== undefined && !this.leaving.has(id)) {
                from.set(id, was);
            } else {
                // grow out of the nearest relative that was on screen already
                const rel = [...FamilyLayout.children(this.ix, id), ...FamilyLayout.parents(this.ix, id), ...FamilyLayout.partners(this.ix, id)]
                    .find((r) => old.has(r) && next.has(r));
                const src = rel === undefined ? undefined : old.get(rel);

                from.set(id, src !== undefined ? {x: src.x, y: src.y, o: 0} : {x: p.x, y: p.y, o: 0});
            }
        }
        this.leaving = new Set([...old.keys()].filter((id) => !next.has(id)));
        for (const id of this.leaving) {
            from.set(id, old.get(id)!);
        }
        this.refreshCards(false);
        if (animate && this.opts.duration > 0 && old.size > 0 && !FamilyTree.reducedMotion()) {
            this.tween = {from: from, start: -1};
            this.pos = new Map(from);
        } else {
            this.tween = null;
            this.pos = next;
            this.finishLeaving();
        }
        this.placeCards();
        this.drawLines();
        this.kick();
    }

    private static reducedMotion(): boolean {
        return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    private finishLeaving(): void {
        for (const id of this.leaving) {
            this.cardEls.get(id)?.remove();
            this.cardEls.delete(id);
        }
        this.leaving.clear();
    }

    private stepTween(now: number): boolean {
        const t = this.tween;

        if (t === null || this.view === null) {
            return false;
        }
        if (t.start < 0) {
            t.start = now;
        }

        const k = Math.min(1, (now - t.start) / this.opts.duration);
        const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;

        for (const [id, f] of t.from) {
            const b = this.view.boxes.get(id);
            const to = b === undefined ? {x: f.x, y: f.y, o: 0} : {x: b.x, y: b.y, o: 1};

            this.pos.set(id, {x: f.x + (to.x - f.x) * e, y: f.y + (to.y - f.y) * e, o: f.o + (to.o - f.o) * e});
        }
        if (k >= 1) {
            this.tween = null;
            for (const id of this.leaving) {
                this.pos.delete(id);
            }
            this.finishLeaving();
        }
        this.placeCards();
        this.drawLines();

        return this.tween !== null;
    }

    private kick(): void {
        if (this.destroyed || this.raf !== 0 || typeof requestAnimationFrame === 'undefined') {
            return;
        }

        const tick = (now: number): void => {
            this.raf = 0;

            const a = this.stepTween(now);
            const b = this.camera.step(now);

            if (b || this.camera.animating) {
                this.applyCamera();
            }
            if ((a || b) && !this.destroyed) {
                this.raf = requestAnimationFrame(tick);
            }
        };

        this.raf = requestAnimationFrame(tick);
    }

    private fly(state: CameraState, ms: number): void {
        this.camera.flyTo(state, ms);
        if (ms <= 0) {
            this.applyCamera();
        }
        this.kick();
    }

    private applyCamera(): void {
        const st = this.camera.getState();

        this.stage.style.transform = `translate(${st.offsetX}px, ${st.offsetY}px) scale(${st.scale})`;
        this.events.emit('viewChange', st);
    }

    private onResize(): void {
        const w = this.element.clientWidth, h = this.element.clientHeight;

        if (w === this.size.w && h === this.size.h) {
            return;
        }
        this.size = {w: w, h: h};
        if (!this.userMoved) {
            this.fit(0);
        }
    }

    // ── DOM ──

    private static readonly HOME = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3 2 11.5h3V21h5.5v-6h3v6H19v-9.5h3z"/></svg>';
    private static readonly SILHOUETTE = '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8.2" r="4.4"/><path d="M3.5 21.5c.8-4.6 4.2-7.2 8.5-7.2s7.7 2.6 8.5 7.2z"/></svg>';

    private static esc(s: string): string {
        return s.replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;'}[c]!));
    }

    /** Build or update card elements for the current view. */
    private refreshCards(paintOnly: boolean): void {
        const v = this.view;

        if (v === null) {
            return;
        }
        for (const b of v.boxes.values()) {
            const p = this.ix.people.get(b.id);

            if (p === undefined) {
                continue;
            }

            let el = this.cardEls.get(b.id);

            if (el === undefined) {
                el = document.createElement('div');
                el.dataset.id = b.id;
                this.cards.appendChild(el);
                this.cardEls.set(b.id, el);
            }

            const caption = this.caption?.(p) ?? '';
            const sig = JSON.stringify([p, b.moreUp, b.moreDown, b.w, b.h, caption, this.opts.home === b.id]);

            if (el.dataset.sig !== sig) {
                el.dataset.sig = sig;
                el.innerHTML = this.cardHtml(p, b, caption);
            }
            el.style.width = `${b.w}px`;
            el.style.height = `${b.h}px`;
        }
        this.paintState();
        if (paintOnly) {
            this.drawLines();
        }
    }

    private cardHtml(p: FamilyPerson, b: FamilyBox, caption: string): string {
        const e = FamilyTree.esc;
        const initials = (p.given[0] ?? '') + (p.surname?.[0] ?? '');
        const av = p.photo !== undefined ? `<img src="${e(p.photo)}" alt="">` : initials ? e(initials.toUpperCase()) : FamilyTree.SILHOUETTE;
        const life = FamilyLayout.lifespan(p);
        const nee = p.birthName !== undefined && p.birthName !== p.surname ? `née ${p.birthName}` : '';
        const place = [nee, p.birth?.place ?? ''].filter(Boolean).join(' · ');
        const name = [p.given, p.surname ?? ''].filter(Boolean).join(' ');
        const add = (r: FamilyAddRelation, t: string): string => `<button class="ft-add ft-add-${r}" data-add="${r}" title="${t}">+</button>`;

        return `<div class="ft-av">${av}</div><div class="ft-tx"><span class="ft-name" title="${e(name)}">${e(name)}</span>`
            + `${life ? `<span class="ft-life">${e(life)}</span>` : ''}${place ? `<span class="ft-place">${e(place)}</span>` : ''}</div>`
            + (p.hints ? `<span class="ft-hint" title="Hints">${p.hints}</span>` : '')
            + (this.opts.home === p.id ? `<span class="ft-home" title="Home person">${FamilyTree.HOME}</span>` : '')
            + (caption ? `<span class="ft-caption">${e(caption)}</span>` : '')
            + (b.moreUp ? '<button class="ft-more ft-up" data-more="up" title="Show their parents">▲</button>' : '')
            + (b.moreDown > 0 ? `<button class="ft-more ft-down" data-more="down" title="Show their children">▼ ${b.moreDown}</button>` : '')
            + add('parent', 'Add parent') + add('partner', 'Add partner') + add('child', 'Add child') + add('sibling', 'Add sibling');
    }

    private paintState(): void {
        for (const [id, el] of this.cardEls) {
            const p = this.ix.people.get(id);
            const g = p?.gender ?? 'u';

            el.className = `ft-card ft-${g}${id === this.focusId ? ' ft-focus' : ''}${id === this.selected ? ' ft-selected' : ''}`
                + `${this.lit !== null ? (this.lit.has(id) ? ' ft-lit' : ' ft-dim') : ''}`;
        }
    }

    private placeCards(): void {
        for (const [id, el] of this.cardEls) {
            const p = this.pos.get(id);

            if (p === undefined) {
                continue;
            }
            el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
            el.style.opacity = p.o >= 0.999 ? '' : p.o.toFixed(3);
        }
    }

    private drawLines(): void {
        const v = this.view;

        if (v === null) {
            return;
        }

        const boxes = new Map<string, FamilyRect>();

        for (const b of v.boxes.values()) {
            const p = this.pos.get(b.id) ?? b;

            boxes.set(b.id, {x: p.x, y: p.y, w: b.w, h: b.h});
        }

        const NS = 'http://www.w3.org/2000/svg';
        const parts: string[] = [];
        const lines = FamilyLayout.lines(v.unions, boxes);
        const byId = new Map<string, FamilyDrawnUnion>(v.unions.map((u) => [u.union, u]));

        for (const l of lines) {
            const u = this.ix.unions.get(l.union);
            const du = byId.get(l.union)!;
            const members = [...du.partners, ...du.children];
            const cls = this.lit === null ? '' : members.filter((m) => this.lit!.has(m)).length >= 2 ? 'ft-lit' : 'ft-dim';
            const fade = Math.min(...members.map((m) => this.pos.get(m)?.o ?? 1));
            const op = fade < 0.999 ? ` opacity="${fade.toFixed(3)}"` : '';
            const d = (pts: Array<[number, number]>): string => pts.map((q, i) => `${i ? 'L' : 'M'}${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join('');

            if (l.couple.length === 2) {
                parts.push(`<path class="${u?.kind === 'divorced' ? 'ft-divorced ' : ''}${cls}" d="${d(l.couple)}"${op}/>`);
            }
            if (l.branches.length > 0) {
                parts.push(`<path class="${cls}" d="${l.branches.map(d).join('')}"${op}/>`);
            }
            if (l.knot !== null && u?.kind !== 'divorced' && l.couple.length === 2) {
                parts.push(`<circle class="${cls}" cx="${l.knot[0].toFixed(1)}" cy="${l.knot[1].toFixed(1)}" r="3.2"${op}/>`);
            }
        }
        // cheap swap: build once per frame as markup (dozens of paths)
        const holder = document.createElementNS(NS, 'g');

        holder.innerHTML = parts.join('');
        this.svg.replaceChildren(holder);
    }

    // ── input ──

    private bindInput(): void {
        const root = this.element;

        root.addEventListener('pointerdown', (e) => {
            this.pinch.set(e.pointerId, {x: e.clientX, y: e.clientY});
            if (e.button !== 0 || ((e.target as Element).closest?.('button') ?? null) !== null) {
                return;
            }
            this.drag = {x: e.clientX, y: e.clientY, id: e.pointerId, moved: false};
        });
        root.addEventListener('pointermove', (e) => {
            if (this.pinch.size === 2 && this.pinch.has(e.pointerId)) {
                const [a, b] = [...this.pinch.values()];
                const before = Math.hypot(a!.x - b!.x, a!.y - b!.y);

                this.pinch.set(e.pointerId, {x: e.clientX, y: e.clientY});

                const [c, d] = [...this.pinch.values()];
                const after = Math.hypot(c!.x - d!.x, c!.y - d!.y);
                const r = root.getBoundingClientRect();

                if (before > 0) {
                    this.camera.zoomAt((c!.x + d!.x) / 2 - r.left, (c!.y + d!.y) / 2 - r.top, after / before);
                    this.userMoved = true;
                    this.applyCamera();
                }
                if (this.drag !== null) {
                    this.drag.moved = true;
                }

                return;
            }
            if (this.drag !== null) {
                const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;

                if (!this.drag.moved && Math.hypot(dx, dy) > 3) {
                    this.drag.moved = true;
                    root.classList.add('ft-panning');
                    try {
                        root.setPointerCapture(this.drag.id);
                    } catch {
                        // synthetic events
                    }
                }
                if (this.drag.moved) {
                    this.camera.cancelFlight();
                    this.camera.panBy(dx, dy);
                    this.drag.x = e.clientX;
                    this.drag.y = e.clientY;
                    this.userMoved = true;
                    this.applyCamera();

                    return;
                }
            }

            const card = (e.target as Element).closest?.('.ft-card') as HTMLElement | null;
            const r = root.getBoundingClientRect();

            this.events.emit('hover', card?.dataset.id ? {id: card.dataset.id, x: e.clientX - r.left, y: e.clientY - r.top} : null);
        });

        const end = (e: PointerEvent): void => {
            this.pinch.delete(e.pointerId);
            this.suppressClick = this.drag?.moved === true;
            this.drag = null;
            root.classList.remove('ft-panning');
        };

        root.addEventListener('pointerup', end);
        root.addEventListener('pointercancel', end);
        root.addEventListener('pointerleave', () => this.events.emit('hover', null));
        root.addEventListener('click', (e) => {
            if (this.suppressClick) {
                this.suppressClick = false;

                return;
            }

            const t = e.target as Element;
            const card = t.closest('.ft-card') as HTMLElement | null;
            const id = card?.dataset.id;
            const btn = t.closest('button') as HTMLButtonElement | null;

            if (id !== undefined && btn?.dataset.more !== undefined) {
                this.setFocus(id);

                return;
            }
            if (id !== undefined && btn?.dataset.add !== undefined) {
                this.events.emit('addRequest', {id: id, relation: btn.dataset.add as FamilyAddRelation});

                return;
            }
            if (id !== undefined) {
                this.select(id);
                this.events.emit('cardClick', {id: id});
            } else {
                this.select(null);
            }
        });
        root.addEventListener('dblclick', (e) => {
            const card = (e.target as Element).closest('.ft-card') as HTMLElement | null;

            if (card?.dataset.id) {
                this.events.emit('cardDblClick', {id: card.dataset.id});
                this.setFocus(card.dataset.id);
            } else {
                this.fit(300);
            }
        });
        root.addEventListener('wheel', (e) => {
            const zoom = this.opts.wheel === 'always' || (this.opts.wheel === 'ctrl' && (e.ctrlKey || e.metaKey));

            if (!zoom) {
                return;
            }
            e.preventDefault();

            const r = root.getBoundingClientRect();

            this.camera.cancelFlight();
            this.camera.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018)));
            this.userMoved = true;
            this.applyCamera();
        }, {passive: false});
        root.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                this.select(null);
            } else if (e.key === 'Enter' && this.selected !== null) {
                this.setFocus(this.selected);
            } else if (e.key === '+' || e.key === '=') {
                this.zoomBy(1.25);
            } else if (e.key === '-') {
                this.zoomBy(0.8);
            } else if (e.key === '0') {
                this.fit();
            }
        });
    }

    private static copy(d: FamilyData): FamilyData {
        return {
            people: d.people.map((p) => ({...p, ...(p.birth ? {birth: {...p.birth}} : {}), ...(p.death ? {death: {...p.death}} : {})})),
            unions: d.unions.map((u) => ({...u, partners: u.partners.slice(), children: u.children.slice()}))
        };
    }

}
