import { Camera } from '../view/Camera';
import { ChartSurface } from './ChartSurface';
import { ClusterHubLayout, ClusterHubPlacement, HubCurve, HubGroupPlace, HubPoint } from './ClusterHubLayout';

/** One member dot. */
export interface ClusterHubItem {
    id: string;
    label?: string;
    /** Group id (which cluster the dot sits in). */
    group: string;
    /** Category id (colour from `categories`). */
    category?: string;
    /** Own colour (wins over the category). */
    color?: string;
    /** Colour of a ring around the dot (e.g. a flag such as "excessive grants"); null/undefined = none. */
    outline?: string | null;
    /** Drawn as a dashed hollow circle (e.g. an unregistered / shadow member). */
    hollow?: boolean;
    /** Linked to the hub (default false). */
    link?: boolean;
    /** Line width factor of the link (default 1). */
    linkWeight?: number;
    /** Free host data. */
    data?: unknown;
}

export interface ClusterHubGroup {
    id: string;
    label: string;
}

export interface ClusterHubCategory {
    id: string;
    label: string;
    color: string;
}

export type ClusterHubIcon = 'database' | 'shield' | 'key' | 'cloud' | 'none';

export interface ClusterHubCentre {
    label: string;
    sublabel?: string;
    /** Built-in glyph or a drawer (context at the hub centre, size = hub radius in px). */
    icon?: ClusterHubIcon | ((ctx: CanvasRenderingContext2D, size: number, color: string) => void);
    /** Accent of the hub, its glow and its sublabel (default colors.hub). */
    color?: string;
}

export interface ClusterHubData {
    hub: ClusterHubCentre;
    groups: ClusterHubGroup[];
    items: ClusterHubItem[];
    categories?: ClusterHubCategory[];
}

export interface ClusterHubColors {
    background: string;
    hub: string;
    hubFill: string;
    /** Link colour when an item has neither colour nor category ('' = the item colour). */
    link: string;
    dot: string;
    badge: string;
    badgeStroke: string;
    badgeText: string;
    label: string;
    text: string;
    muted: string;
    select: string;
    pill: string;
    pillBorder: string;
}

export type ClusterHubMotion = 'auto' | 'full' | 'reduced';

export interface ClusterHubPadding {
    top: number;
    right: number;
    bottom: number;
    left: number;
}

export interface ClusterHubOptions {
    data?: ClusterHubData;
    colors?: 'dark' | 'light' | Partial<ClusterHubColors>;
    /** Dot distance in layout units (default 13). */
    spacing?: number;
    /** Dot radius in layout units (default 4.4). */
    dotRadius?: number;
    /** Hub radius in layout units (default 30). */
    hubRadius?: number;
    /** Horizontal stretch of the group ring (default 1.55). */
    aspect?: number;
    /** How strongly groups open towards the hub (0 = round, default 0.6). */
    lean?: number;
    /** Screen padding for the fit (px or per side, default 24). */
    padding?: number | Partial<ClusterHubPadding>;
    /** Group labels (default true). */
    labels?: boolean;
    /** Tooltip text (lines split at \n, the first bold); false = none. */
    tooltip?: ((item: ClusterHubItem) => string) | false;
    /** Wheel zooms 'always' (default) or only with Ctrl/⌘ ('ctrl', for scrolling pages). */
    wheel?: 'always' | 'ctrl';
    motion?: ClusterHubMotion;
    minZoom?: number;
    maxZoom?: number;
}

export interface ClusterHubItemEvent {
    item: ClusterHubItem | null;
    x: number;
    y: number;
}

export interface ClusterHubEvents extends Record<string, unknown> {
    itemHover: ClusterHubItemEvent;
    itemClick: ClusterHubItemEvent;
    groupHover: {group: ClusterHubGroup | null};
    groupClick: {group: ClusterHubGroup};
    hubClick: {x: number; y: number};
    select: {id: string | null};
    backgroundClick: {x: number; y: number};
    viewChange: {scale: number; user: boolean};
}

interface ItemState {
    item: ClusterHubItem;
    x: number;
    y: number;
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    alpha: number;
    fromAlpha: number;
    toAlpha: number;
    t0: number;
    delay: number;
    /** Only kept for its fade-out. */
    leaving: boolean;
}

interface GroupState {
    group: ClusterHubGroup;
    place: HubGroupPlace;
    x: number;
    y: number;
    fromX: number;
    fromY: number;
    alpha: number;
    fromAlpha: number;
    toAlpha: number;
    t0: number;
    leaving: boolean;
}

interface Pulse {
    id: string;
    color: string | null;
    t0: number;
    reverse: boolean;
}

type Hit = {kind: 'item'; id: string} | {kind: 'group'; id: string} | {kind: 'hub'} | null;

/**
 * A hub with clusters around it — who can reach the one sensitive thing.
 * Groups sit on an ellipse round a central hub; each group's members are
 * dots packed in a crescent that opens towards the hub, with the member
 * count in a badge at its centre. Members that reach the hub send a curved
 * link into it, bundled per group. Colours come from categories (risk
 * levels, kinds), rings and hollow dashed dots mark flags. Regrouping
 * (`setData` with new group ids) moves every dot to its new cluster.
 * Hover lights a member's or a group's links, click selects (link in the
 * select colour with flowing dots), `pulse` sends one dot along a link,
 * `highlight` dims the rest; drag pans, wheel zooms, double-click resets.
 */
export class ClusterHub extends ChartSurface<ClusterHubEvents> {

    public static readonly DARK: Readonly<ClusterHubColors> = Object.freeze({
        background: 'transparent',
        hub: '#ff5a5f',
        hubFill: '#1a1216',
        link: '',
        dot: '#3fb59b',
        badge: '#151a26',
        badgeStroke: 'rgba(170,185,220,0.28)',
        badgeText: '#eef2fb',
        label: '#aab4c8',
        text: '#eef2fb',
        muted: '#6f7a90',
        select: '#8b7bff',
        pill: 'rgba(14,18,28,0.92)',
        pillBorder: 'rgba(170,185,220,0.22)'
    });

    public static readonly LIGHT: Readonly<ClusterHubColors> = Object.freeze({
        background: 'transparent',
        hub: '#e23d46',
        hubFill: '#fff4f4',
        link: '',
        dot: '#1f9a80',
        badge: '#ffffff',
        badgeStroke: 'rgba(30,40,70,0.22)',
        badgeText: '#1b2233',
        label: '#4d586c',
        text: '#1b2233',
        muted: '#8590a3',
        select: '#6a55f0',
        pill: 'rgba(255,255,255,0.95)',
        pillBorder: 'rgba(30,40,70,0.18)'
    });

    private static readonly MORPH_MS = 850;
    private static readonly PULSE_MS = 1300;

    private colors: ClusterHubColors;
    private data: ClusterHubData = {hub: {label: ''}, groups: [], items: []};
    private readonly categoryColor = new Map<string, string>();
    private readonly categoryLabel = new Map<string, string>();
    private readonly items = new Map<string, ItemState>();
    private readonly groups = new Map<string, GroupState>();
    private placement: ClusterHubPlacement = {groups: [], items: new Map(), radius: 0};
    private readonly spacing: number;
    private readonly dotRadius: number;
    private readonly hubRadius: number;
    private aspect: number;
    private lean: number;
    private padding: ClusterHubPadding;
    private showLabels: boolean;
    private readonly tooltipFn: ((item: ClusterHubItem) => string) | false;
    private readonly wheelMode: 'always' | 'ctrl';
    private readonly motion: ClusterHubMotion;
    private readonly reducedQuery: MediaQueryList | null;
    private readonly camera: Camera;
    private readonly tip: HTMLDivElement;
    private userMoved = false;
    private fittedFor = '';
    private selected: string | null = null;
    private highlighted: Set<string> | null = null;
    private hover: Hit = null;
    private pulses: Pulse[] = [];
    private flash = 0;
    private clock = 0;
    private lastFrame = -1;
    private isPaused = false;
    private press: {x: number; y: number; id: number; dragging: boolean} | null = null;

    public constructor(container: HTMLElement, options: ClusterHubOptions = {}) {
        const colors = ClusterHub.resolveColors(options.colors);
        super(container, {background: colors.background === '' ? 'transparent' : colors.background});
        this.colors = colors;
        this.spacing = ClusterHub.positive(options.spacing, 13);
        this.dotRadius = ClusterHub.positive(options.dotRadius, 4.4);
        this.hubRadius = ClusterHub.positive(options.hubRadius, 30);
        this.aspect = ClusterHub.positive(options.aspect, 1.55);
        this.lean = Math.max(0, options.lean ?? 0.6);
        this.padding = ClusterHub.resolvePadding(options.padding);
        this.showLabels = options.labels ?? true;
        this.tooltipFn = options.tooltip === undefined ? ClusterHub.defaultTooltip : options.tooltip;
        this.wheelMode = options.wheel ?? 'always';
        this.motion = options.motion ?? 'auto';
        this.reducedQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
        this.camera = new Camera(ClusterHub.positive(options.minZoom, 0.2), ClusterHub.positive(options.maxZoom, 6));

        this.tip = document.createElement('div');
        this.tip.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;opacity:0;transition:opacity .12s;'
            + 'padding:7px 10px;border-radius:8px;font:12px/1.45 system-ui,-apple-system,sans-serif;white-space:nowrap;'
            + 'box-shadow:0 6px 20px rgba(0,0,0,.35);z-index:2';
        this.root.appendChild(this.tip);
        this.styleTip();

        this.canvas.addEventListener('pointerdown', this.onDown);
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerup', this.onUp);
        this.canvas.addEventListener('pointercancel', this.onCancel);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.canvas.addEventListener('wheel', this.onWheel, {passive: false});
        this.canvas.addEventListener('dblclick', this.onDblClick);

        if (options.data !== undefined) {
            this.setData(options.data, {animate: true});
        }
    }

    public get paused(): boolean {
        return this.isPaused;
    }

    /** True when motion is reduced (option or prefers-reduced-motion). */
    public get reducedMotion(): boolean {
        return this.motion === 'reduced' || (this.motion === 'auto' && this.reducedQuery?.matches === true);
    }

    /**
     * New data (copied). Items keep their identity by id: with `animate`
     * (default true) every dot moves from where it is to its new place, new
     * ones grow in, removed ones fade out.
     */
    public setData(data: Readonly<ClusterHubData>, options: {animate?: boolean} = {}): this {
        const animate = (options.animate ?? true) && !this.reducedMotion;
        this.data = ClusterHub.copyData(data);
        this.categoryColor.clear();
        this.categoryLabel.clear();
        for (const c of this.data.categories ?? []) {
            this.categoryColor.set(c.id, c.color);
            this.categoryLabel.set(c.id, c.label);
        }
        this.relayout(animate);

        if (this.selected !== null && !this.items.has(this.selected)) {
            this.selected = null;
        }

        return this;
    }

    /** A copy of the current data. */
    public getData(): ClusterHubData {
        return ClusterHub.copyData(this.data);
    }

    public getItem(id: string): ClusterHubItem | null {
        const it = this.data.items.find((i) => i.id === id);

        return it === undefined ? null : {...it};
    }

    /** Patch one item; a new `group` moves it (animated unless `animate` is false). */
    public updateItem(id: string, patch: Partial<Omit<ClusterHubItem, 'id'>>, options: {animate?: boolean} = {}): this {
        const index = this.data.items.findIndex((i) => i.id === id);

        if (index < 0) {
            return this;
        }

        const before = this.data.items[index]!;
        const next = {...before, ...patch, id};
        this.data.items[index] = next;

        if (next.group !== before.group) {
            this.relayout((options.animate ?? true) && !this.reducedMotion);
        } else {
            const st = this.items.get(id);
            if (st !== undefined) {
                st.item = next;
            }
            this.redraw();
        }

        return this;
    }

    /** Changes the hub's label, sublabel, icon or colour. */
    public setHub(hub: Readonly<ClusterHubCentre>): this {
        this.data.hub = {...hub};
        this.redraw();

        return this;
    }

    /** Select an item (null clears); with `focus`, the camera flies to it. */
    public select(id: string | null, options: {focus?: boolean; silent?: boolean} = {}): this {
        const next = id !== null && this.items.has(id) && this.items.get(id)!.leaving === false ? id : null;

        if (next !== this.selected) {
            this.selected = next;
            if (options.silent !== true) {
                this.events.emit('select', {id: next});
            }
        }
        if (next !== null && options.focus === true) {
            this.focusItem(next);
        }
        this.redraw();

        return this;
    }

    public getSelection(): string | null {
        return this.selected;
    }

    /** Light these item ids (and their links), dim the rest; null clears. */
    public highlight(ids: Iterable<string> | null): this {
        this.highlighted = ids === null ? null : new Set(ids);
        this.redraw();

        return this;
    }

    public getHighlight(): string[] | null {
        return this.highlighted === null ? null : [...this.highlighted];
    }

    /** Send one dot along an item's link (towards the hub, or out of it with `reverse`). */
    public pulse(id: string, options: {color?: string; reverse?: boolean} = {}): this {
        const st = this.items.get(id);

        if (st === undefined || st.item.link !== true || this.reducedMotion) {
            return this;
        }
        this.pulses.push({id, color: options.color ?? null, t0: this.clock, reverse: options.reverse ?? false});
        if (this.pulses.length > 80) {
            this.pulses.shift();
        }
        this.redraw();

        return this;
    }

    /** Fly to a group. */
    public focusGroup(id: string): this {
        const g = this.placement.groups.find((p) => p.id === id);

        if (g !== undefined) {
            const r = g.radius + 40;
            this.flyTo({minX: g.x - r, minY: g.y - r, maxX: g.x + r, maxY: g.y + r});
        }

        return this;
    }

    /** Fly to an item (its group in view). */
    public focusItem(id: string): this {
        const st = this.items.get(id);
        const g = st === undefined ? undefined : this.placement.groups.find((p) => p.id === st.item.group);

        if (st !== undefined && g !== undefined) {
            const r = g.radius + 60;
            const target = this.fitState({minX: g.x - r, minY: g.y - r, maxX: g.x + r, maxY: g.y + r});
            const view = this.viewRect();
            const scale = target.scale;
            this.userMoved = true;
            this.camera.flyTo({
                scale,
                offsetX: (view.x + (view.w / 2)) - (st.toX * scale),
                offsetY: (view.y + (view.h / 2)) - (st.toY * scale)
            }, 600);
            this.redraw();
        }

        return this;
    }

    /** Back to the fitted view (auto-fit resumes). */
    public resetView(): this {
        this.userMoved = false;
        this.camera.flyTo(this.fitState(this.contentBounds()), 450);
        this.events.emit('viewChange', {scale: this.camera.scale, user: false});
        this.redraw();

        return this;
    }

    /** Zoom about the centre of the view. */
    public zoomBy(factor: number): this {
        if (Number.isFinite(factor) && factor > 0) {
            const v = this.viewRect();
            this.camera.zoomAt(v.x + (v.w / 2), v.y + (v.h / 2), factor);
            this.userMoved = true;
            this.events.emit('viewChange', {scale: this.camera.scale, user: true});
            this.redraw();
        }

        return this;
    }

    public getScale(): number {
        return this.camera.scale;
    }

    /** Ring stretch and crescent lean (e.g. a rounder ring on narrow screens); dots move there. */
    public setShape(shape: {aspect?: number; lean?: number}, options: {animate?: boolean} = {}): this {
        this.aspect = ClusterHub.positive(shape.aspect, this.aspect);
        this.lean = shape.lean !== undefined && Number.isFinite(shape.lean) ? Math.max(0, shape.lean) : this.lean;
        this.fittedFor = '';
        this.relayout((options.animate ?? true) && !this.reducedMotion);

        return this;
    }

    /** Screen padding for the fit (e.g. for overlay cards). */
    public setPadding(padding: number | Partial<ClusterHubPadding>): this {
        this.padding = ClusterHub.resolvePadding(padding);
        this.fittedFor = '';
        this.redraw();

        return this;
    }

    public setColors(colors: 'dark' | 'light' | Partial<ClusterHubColors>): this {
        this.colors = ClusterHub.resolveColors(colors);
        this.setTheme({background: this.colors.background === '' ? 'transparent' : this.colors.background});
        this.styleTip();

        return this;
    }

    public setLabels(labels: boolean): this {
        this.showLabels = labels;
        this.redraw();

        return this;
    }

    /** Screen position of an item (where it is heading), or null. */
    public itemPoint(id: string): HubPoint | null {
        const st = this.items.get(id);

        return st === undefined || st.leaving ? null : this.camera.toScreen(st.toX, st.toY);
    }

    /** Screen position of a group's centre, or null. */
    public groupPoint(id: string): HubPoint | null {
        const g = this.placement.groups.find((p) => p.id === id);

        return g === undefined ? null : this.camera.toScreen(g.x, g.y);
    }

    /** Colour an item is drawn in. */
    public colorOf(item: Readonly<ClusterHubItem>): string {
        return item.color ?? (item.category !== undefined ? this.categoryColor.get(item.category) : undefined) ?? this.colors.dot;
    }

    /** Freezes flows, pulses and morphs. */
    public setPaused(paused: boolean): this {
        this.isPaused = paused;
        this.lastFrame = -1;
        this.redraw();

        return this;
    }

    /** Moves the internal clock by `seconds` (ignores pause; for tests and stills). */
    public advance(seconds: number): this {
        if (Number.isFinite(seconds) && seconds > 0) {
            this.step(seconds * 1000);
            this.redraw();
        }

        return this;
    }

    public override destroy(): void {
        this.canvas.removeEventListener('pointerdown', this.onDown);
        this.canvas.removeEventListener('pointermove', this.onMove);
        this.canvas.removeEventListener('pointerup', this.onUp);
        this.canvas.removeEventListener('pointercancel', this.onCancel);
        this.canvas.removeEventListener('pointerleave', this.onLeave);
        this.canvas.removeEventListener('wheel', this.onWheel);
        this.canvas.removeEventListener('dblclick', this.onDblClick);
        super.destroy();
    }

    protected override draw(ctx: CanvasRenderingContext2D, timeMs: number): boolean {
        if (!this.isPaused && this.lastFrame >= 0) {
            this.step(Math.max(0, Math.min(100, timeMs - this.lastFrame)));
        }
        this.lastFrame = timeMs;

        const key = `${Math.round(this.width)}x${Math.round(this.height)}|${this.placement.radius.toFixed(1)}|${this.data.groups.length}|${this.aspect}`;
        if (!this.userMoved && key !== this.fittedFor && !this.camera.animating) {
            this.camera.setState(this.fitState(this.contentBounds()));
            this.fittedFor = key;
        }
        const flying = this.camera.step(timeMs);

        const morphing = this.paint(ctx);
        const flowing = !this.reducedMotion && !this.isPaused && (this.selected !== null || this.pulses.length > 0 || this.flash > 0.01);

        return flying || morphing || flowing;
    }

    protected override themeChanged(): void {
        this.styleTip();
    }

    // ---------------------------------------------------------------- layout

    private relayout(animate: boolean): void {
        const members = new Map<string, string[]>();
        const groupIds = this.data.groups.map((g) => g.id);

        for (const id of groupIds) {
            members.set(id, []);
        }
        for (const it of this.data.items) {
            members.get(it.group)?.push(it.id);
        }

        this.placement = ClusterHubLayout.place(groupIds, members, {
            spacing: this.spacing, aspect: this.aspect, lean: this.lean, hole: this.spacing * 1.7,
            minRadius: this.hubRadius * 6
        });

        const now = this.clock;
        const seen = new Set<string>();
        const placeOf = new Map(this.placement.groups.map((g) => [g.id, g]));

        // Groups.
        const liveGroups = new Set<string>();
        for (const g of this.data.groups) {
            const place = placeOf.get(g.id)!;
            const prev = this.groups.get(g.id);
            liveGroups.add(g.id);
            if (prev === undefined || !animate) {
                this.groups.set(g.id, {
                    group: g, place, x: place.x, y: place.y, fromX: place.x, fromY: place.y,
                    alpha: animate ? 0 : 1, fromAlpha: 0, toAlpha: 1, t0: now, leaving: false
                });
            } else {
                prev.group = g;
                prev.fromX = prev.x;
                prev.fromY = prev.y;
                prev.place = place;
                prev.fromAlpha = prev.alpha;
                prev.toAlpha = 1;
                prev.t0 = now;
                prev.leaving = false;
            }
        }
        for (const [id, st] of this.groups) {
            if (!liveGroups.has(id)) {
                if (!animate) {
                    this.groups.delete(id);
                } else if (!st.leaving) {
                    st.leaving = true;
                    st.fromAlpha = st.alpha;
                    st.toAlpha = 0;
                    st.fromX = st.x;
                    st.fromY = st.y;
                    st.t0 = now;
                }
            }
        }

        // Items, staggered by their rank inside the group.
        const rank = new Map<string, number>();
        for (const [, ids] of members) {
            ids.forEach((id, k) => rank.set(id, k / Math.max(1, ids.length)));
        }
        for (const it of this.data.items) {
            const to = this.placement.items.get(it.id);
            if (to === undefined) {
                continue;
            }
            seen.add(it.id);
            const prev = this.items.get(it.id);
            const g = placeOf.get(it.group);
            const delay = animate ? (rank.get(it.id) ?? 0) * 260 : 0;

            if (prev === undefined || !animate) {
                const sx = animate && g !== undefined ? g.x : to.x;
                const sy = animate && g !== undefined ? g.y : to.y;
                this.items.set(it.id, {
                    item: it, x: sx, y: sy, fromX: sx, fromY: sy, toX: to.x, toY: to.y,
                    alpha: animate ? 0 : 1, fromAlpha: 0, toAlpha: 1, t0: now, delay, leaving: false
                });
            } else {
                prev.item = it;
                prev.fromX = prev.x;
                prev.fromY = prev.y;
                prev.toX = to.x;
                prev.toY = to.y;
                prev.fromAlpha = prev.alpha;
                prev.toAlpha = 1;
                prev.t0 = now;
                prev.delay = delay;
                prev.leaving = false;
            }
        }
        for (const [id, st] of this.items) {
            if (!seen.has(id)) {
                if (!animate) {
                    this.items.delete(id);
                } else if (!st.leaving) {
                    st.leaving = true;
                    st.fromX = st.toX = st.x;
                    st.fromY = st.toY = st.y;
                    st.fromAlpha = st.alpha;
                    st.toAlpha = 0;
                    st.t0 = now;
                    st.delay = 0;
                }
            }
        }
        this.pulses = this.pulses.filter((p) => seen.has(p.id));
        this.redraw();
    }

    /** Advance the clock and every tween by `ms`. */
    private step(ms: number): void {
        this.clock += ms;
        this.flash *= Math.exp(-ms / 350);
        this.pulses = this.pulses.filter((p) => {
            if (this.clock - p.t0 >= ClusterHub.PULSE_MS) {
                if (!p.reverse) {
                    this.flash = Math.min(1, this.flash + 0.35);
                }

                return false;
            }

            return true;
        });
    }

    /** Update the tweens for the current clock; true while any still runs. */
    private tween(): boolean {
        let running = false;
        const span = ClusterHub.MORPH_MS;

        for (const [id, st] of this.items) {
            const raw = (this.clock - st.t0 - st.delay) / span;
            const e = ClusterHubLayout.ease(raw);
            st.x = st.fromX + ((st.toX - st.fromX) * e);
            st.y = st.fromY + ((st.toY - st.fromY) * e);
            st.alpha = st.fromAlpha + ((st.toAlpha - st.fromAlpha) * e);
            if (raw < 1) {
                running = true;
            } else if (st.leaving) {
                this.items.delete(id);
            }
        }
        for (const [id, st] of this.groups) {
            const raw = (this.clock - st.t0) / span;
            const e = ClusterHubLayout.ease(raw);
            st.x = st.fromX + ((st.place.x - st.fromX) * e);
            st.y = st.fromY + ((st.place.y - st.fromY) * e);
            st.alpha = st.fromAlpha + ((st.toAlpha - st.fromAlpha) * e);
            if (raw < 1) {
                running = true;
            } else if (st.leaving) {
                this.groups.delete(id);
            }
        }

        return running;
    }

    // ---------------------------------------------------------------- painting

    private paint(ctx: CanvasRenderingContext2D): boolean {
        const running = this.tween();
        const c = this.colors;
        const k = this.camera.scale;
        const hubColor = this.data.hub.color ?? c.hub;
        const hub = this.camera.toScreen(0, 0);
        const hubPx = Math.max(16, this.hubRadius * k);
        const hoverItem = this.hover?.kind === 'item' ? this.hover.id : null;
        const hoverGroup = this.hover?.kind === 'group' ? this.hover.id : null;
        const hubHover = this.hover?.kind === 'hub';

        // Glow behind the hub.
        const glowR = Math.max(hubPx * 4, this.placement.radius * k * 0.95);
        const g = ctx.createRadialGradient(hub.x, hub.y, hubPx * 0.6, hub.x, hub.y, glowR);
        const glowA = 0.26 + (this.flash * 0.18);
        g.addColorStop(0, ClusterHub.alpha(hubColor, glowA));
        g.addColorStop(0.35, ClusterHub.alpha(hubColor, glowA * 0.35));
        g.addColorStop(1, ClusterHub.alpha(hubColor, 0));
        ctx.fillStyle = g;
        ctx.fillRect(hub.x - glowR, hub.y - glowR, glowR * 2, glowR * 2);

        // Links: quiet ones first, lit ones on top.
        const lit: Array<{st: ItemState; curve: HubCurve; color: string; width: number}> = [];
        ctx.lineCap = 'round';
        for (const st of this.items.values()) {
            if (st.item.link !== true || st.alpha <= 0.01) {
                continue;
            }
            const gs = this.groups.get(st.item.group);
            const curve = this.screenCurve(st, gs);
            const color = c.link !== '' ? c.link : this.colorOf(st.item);
            const weight = Math.max(0.2, st.item.linkWeight ?? 1);
            const isSel = st.item.id === this.selected;
            const isLit = isSel || st.item.id === hoverItem || st.item.group === hoverGroup || hubHover
                || (this.highlighted?.has(st.item.id) ?? false);

            if (isLit) {
                lit.push({st, curve, color: isSel ? c.select : color, width: (isSel ? 2.4 : 1.4) * weight});
                continue;
            }
            const dim = this.dimFactor(st.item);
            ctx.strokeStyle = ClusterHub.alpha(color, 0.3 * st.alpha * dim);
            ctx.lineWidth = 0.9 * weight;
            ClusterHub.strokeCurve(ctx, curve);
        }
        for (const l of lit) {
            ctx.strokeStyle = ClusterHub.alpha(l.color, l.st.item.id === this.selected ? 0.95 : 0.75);
            ctx.lineWidth = l.width;
            if (l.st.item.id === this.selected) {
                ctx.save();
                ctx.shadowColor = l.color;
                ctx.shadowBlur = 10;
                ClusterHub.strokeCurve(ctx, l.curve);
                ctx.restore();
            } else {
                ClusterHub.strokeCurve(ctx, l.curve);
            }
        }

        // Flowing dots on the selected link, pulses on any.
        if (!this.reducedMotion) {
            if (this.selected !== null) {
                const st = this.items.get(this.selected);
                if (st !== undefined && st.item.link === true) {
                    const curve = this.screenCurve(st, this.groups.get(st.item.group));
                    ctx.fillStyle = c.select;
                    for (let n = 0; n < 3; n++) {
                        const t = ((this.clock / 1600) + (n / 3)) % 1;
                        const p = ClusterHubLayout.along(curve, t);
                        ctx.beginPath();
                        ctx.arc(p.x, p.y, 2.4, 0, Math.PI * 2);
                        ctx.fill();
                    }
                }
            }
            for (const p of this.pulses) {
                const st = this.items.get(p.id);
                if (st === undefined) {
                    continue;
                }
                const curve = this.screenCurve(st, this.groups.get(st.item.group));
                const raw = (this.clock - p.t0) / ClusterHub.PULSE_MS;
                const t = p.reverse ? 1 - raw : raw;
                const q = ClusterHubLayout.along(curve, Math.max(0, Math.min(1, t)));
                const color = p.color ?? this.colorOf(st.item);
                ctx.save();
                ctx.shadowColor = color;
                ctx.shadowBlur = 8;
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.arc(q.x, q.y, 2.6, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            }
        }

        // Dots.
        const r = Math.max(1.6, this.dotRadius * k);
        for (const st of this.items.values()) {
            if (st.alpha <= 0.01) {
                continue;
            }
            const p = this.camera.toScreen(st.x, st.y);
            const color = this.colorOf(st.item);
            const a = st.alpha * this.dimFactor(st.item) * (hoverGroup !== null && st.item.group !== hoverGroup ? 0.55 : 1);
            ctx.globalAlpha = a;
            if (st.item.hollow === true) {
                ctx.setLineDash([Math.max(1.2, r * 0.45), Math.max(1.2, r * 0.38)]);
                ctx.strokeStyle = color;
                ctx.lineWidth = Math.max(1, r * 0.28);
                ctx.beginPath();
                ctx.arc(p.x, p.y, r * 0.85, 0, Math.PI * 2);
                ctx.stroke();
                ctx.setLineDash([]);
            } else {
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
                ctx.fill();
            }
            if (st.item.outline !== undefined && st.item.outline !== null && st.item.hollow !== true) {
                ctx.strokeStyle = st.item.outline;
                ctx.lineWidth = Math.max(1.2, r * 0.36);
                ctx.beginPath();
                ctx.arc(p.x, p.y, r + Math.max(1.2, r * 0.3), 0, Math.PI * 2);
                ctx.stroke();
            }
            if (st.item.id === hoverItem) {
                ctx.strokeStyle = c.text;
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.arc(p.x, p.y, r + 3.5, 0, Math.PI * 2);
                ctx.stroke();
            }
        }
        ctx.globalAlpha = 1;

        // Groups: count badge and label.
        const badge = Math.max(9, Math.min(16, 12.5 * Math.sqrt(k)));
        for (const gs of this.groups.values()) {
            if (gs.alpha <= 0.01) {
                continue;
            }
            const p = this.camera.toScreen(gs.x, gs.y);
            const isHover = gs.group.id === hoverGroup;
            ctx.globalAlpha = gs.alpha;
            ctx.fillStyle = c.badge;
            ctx.strokeStyle = isHover ? c.text : c.badgeStroke;
            ctx.lineWidth = isHover ? 1.6 : 1;
            ctx.beginPath();
            ctx.arc(p.x, p.y, badge, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            const count = this.data.items.filter((i) => i.group === gs.group.id).length;
            ctx.fillStyle = c.badgeText;
            ctx.font = `600 ${Math.round(badge * 0.92)}px ${ChartSurface.FONT_FAMILY}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(gs.leaving ? '' : String(count), p.x, p.y + 0.5);

            if (this.showLabels) {
                const hx = gs.place.hx;
                const hy = gs.place.hy;
                const ax = p.x + (hx * (badge + 7));
                const ay = p.y + (hy * (badge + 7));
                ctx.font = `500 12px ${ChartSurface.FONT_FAMILY}`;
                ctx.fillStyle = isHover ? c.text : c.label;
                ctx.textAlign = Math.abs(hx) < 0.45 ? 'center' : (hx > 0 ? 'left' : 'right');
                ctx.textBaseline = Math.abs(hy) < 0.45 ? 'middle' : (hy > 0 ? 'top' : 'bottom');
                ctx.fillText(gs.group.label, ax, ay);
            }
        }
        ctx.globalAlpha = 1;

        this.paintHub(ctx, hub, hubPx, hubColor, hubHover);
        this.paintSelection(ctx, r);

        return running;
    }

    private paintHub(ctx: CanvasRenderingContext2D, hub: HubPoint, hubPx: number, hubColor: string, hover: boolean): void {
        const c = this.colors;

        ctx.save();
        ctx.shadowColor = hubColor;
        ctx.shadowBlur = 18 + (this.flash * 20);
        ctx.fillStyle = c.hubFill;
        ctx.beginPath();
        ctx.arc(hub.x, hub.y, hubPx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        ctx.strokeStyle = hubColor;
        ctx.lineWidth = hover ? 2.6 : 2;
        ctx.beginPath();
        ctx.arc(hub.x, hub.y, hubPx, 0, Math.PI * 2);
        ctx.stroke();

        const icon = this.data.hub.icon ?? 'database';
        ctx.save();
        ctx.translate(hub.x, hub.y);
        if (typeof icon === 'function') {
            icon(ctx, hubPx, c.text);
        } else {
            ClusterHub.drawIcon(ctx, icon, hubPx * 0.5, c.text);
        }
        ctx.restore();

        if (this.data.hub.label === '') {
            return;
        }

        const sub = this.data.hub.sublabel ?? '';
        ctx.font = `600 12.5px ${ChartSurface.FONT_FAMILY}`;
        const w1 = ctx.measureText(this.data.hub.label).width;
        ctx.font = `500 11.5px ${ChartSurface.FONT_FAMILY}`;
        const w2 = sub === '' ? 0 : ctx.measureText(sub).width;
        const w = Math.max(w1, w2) + 20;
        const h = sub === '' ? 24 : 40;
        const x = hub.x - (w / 2);
        const y = hub.y + hubPx + 8;
        ctx.fillStyle = c.pill;
        ctx.strokeStyle = c.pillBorder;
        ctx.lineWidth = 1;
        ClusterHub.roundRect(ctx, x, y, w, h, 6);
        ctx.fill();
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = c.text;
        ctx.font = `600 12.5px ${ChartSurface.FONT_FAMILY}`;
        ctx.fillText(this.data.hub.label, hub.x, y + (sub === '' ? h / 2 : 13));
        if (sub !== '') {
            ctx.fillStyle = hubColor;
            ctx.font = `500 11.5px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillText(sub, hub.x, y + 28);
        }
    }

    private paintSelection(ctx: CanvasRenderingContext2D, r: number): void {
        if (this.selected === null) {
            return;
        }

        const st = this.items.get(this.selected);
        const gs = st === undefined ? undefined : this.groups.get(st.item.group);

        if (st === undefined || gs === undefined) {
            return;
        }

        const c = this.colors;
        const p = this.camera.toScreen(st.x, st.y);
        const pulse = this.reducedMotion ? 0 : (Math.sin(this.clock / 260) + 1) / 2;
        ctx.strokeStyle = c.select;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 5 + (pulse * 1.5), 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = ClusterHub.alpha(c.select, 0.18);
        ctx.fill();

        // Pill on the side away from the hub.
        const label = st.item.label ?? st.item.id;
        const dx = p.x - this.camera.toScreen(gs.x, gs.y).x;
        const right = Math.abs(gs.place.hx) > 0.3 ? gs.place.hx < 0 : dx >= 0;
        ctx.font = `600 11.5px ${ChartSurface.FONT_FAMILY}`;
        const w = ctx.measureText(label).width + 16;
        let x = right ? p.x + r + 12 : p.x - r - 12 - w;
        x = Math.max(4, Math.min(this.width - w - 4, x));
        const y = p.y - 10;
        ctx.fillStyle = c.select;
        ClusterHub.roundRect(ctx, x, y, w, 20, 5);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x + (w / 2), y + 10.5);
    }

    private screenCurve(st: ItemState, gs: GroupState | undefined): HubCurve {
        const gx = gs?.x ?? st.x;
        const gy = gs?.y ?? st.y;
        const w = ClusterHubLayout.curve({x: st.x, y: st.y}, {x: gx, y: gy}, this.hubRadius);
        const a = this.camera.toScreen(w.x0, w.y0);
        const b = this.camera.toScreen(w.cx, w.cy);
        const hubPx = Math.max(16, this.hubRadius * this.camera.scale);
        const hub = this.camera.toScreen(0, 0);
        const d = Math.hypot(b.x - hub.x, b.y - hub.y) || 1;

        return {
            x0: a.x, y0: a.y, cx: b.x, cy: b.y,
            x1: hub.x + (((b.x - hub.x) / d) * hubPx), y1: hub.y + (((b.y - hub.y) / d) * hubPx)
        };
    }

    private dimFactor(item: Readonly<ClusterHubItem>): number {
        if (this.highlighted === null) {
            return 1;
        }

        return this.highlighted.has(item.id) || item.id === this.selected ? 1 : 0.16;
    }

    // ---------------------------------------------------------------- view

    private viewRect(): {x: number; y: number; w: number; h: number} {
        const p = this.padding;

        return {x: p.left, y: p.top, w: Math.max(40, this.width - p.left - p.right), h: Math.max(40, this.height - p.top - p.bottom)};
    }

    private contentBounds(): {minX: number; minY: number; maxX: number; maxY: number} {
        const b = ClusterHubLayout.bounds(this.placement, this.hubRadius, this.spacing * 2);

        // Room for the hub's label box under it.
        return {...b, maxY: Math.max(b.maxY, this.hubRadius + 70)};
    }

    private fitState(bounds: {minX: number; minY: number; maxX: number; maxY: number}): {scale: number; offsetX: number; offsetY: number} {
        const v = this.viewRect();
        const w = Math.max(1, bounds.maxX - bounds.minX);
        const h = Math.max(1, bounds.maxY - bounds.minY);
        const lim = this.camera.limits;
        const scale = Math.max(lim.min, Math.min(lim.max, Math.min(v.w / w, v.h / h)));

        return {
            scale,
            offsetX: v.x + (v.w / 2) - (((bounds.minX + bounds.maxX) / 2) * scale),
            offsetY: v.y + (v.h / 2) - (((bounds.minY + bounds.maxY) / 2) * scale)
        };
    }

    private flyTo(bounds: {minX: number; minY: number; maxX: number; maxY: number}): void {
        this.userMoved = true;
        this.camera.flyTo(this.fitState(bounds), 600);
        this.events.emit('viewChange', {scale: this.camera.scale, user: false});
        this.redraw();
    }

    // ---------------------------------------------------------------- input

    private hitAt(x: number, y: number): Hit {
        const k = this.camera.scale;
        const hub = this.camera.toScreen(0, 0);
        const hubPx = Math.max(16, this.hubRadius * k);

        if (Math.hypot(x - hub.x, y - hub.y) <= hubPx + 2) {
            return {kind: 'hub'};
        }

        const r = Math.max(1.6, this.dotRadius * k);
        let best: string | null = null;
        let bestD = Math.max(7, r + 3);
        for (const st of this.items.values()) {
            if (st.leaving || st.alpha < 0.3) {
                continue;
            }
            const p = this.camera.toScreen(st.x, st.y);
            const d = Math.hypot(p.x - x, p.y - y);
            if (d < bestD) {
                bestD = d;
                best = st.item.id;
            }
        }
        if (best !== null) {
            return {kind: 'item', id: best};
        }

        const badge = Math.max(9, Math.min(16, 12.5 * Math.sqrt(k)));
        for (const gs of this.groups.values()) {
            if (gs.leaving) {
                continue;
            }
            const p = this.camera.toScreen(gs.x, gs.y);
            if (Math.hypot(p.x - x, p.y - y) <= badge + 3) {
                return {kind: 'group', id: gs.group.id};
            }
            if (this.showLabels) {
                const lp = {x: p.x + (gs.place.hx * (badge + 40)), y: p.y + (gs.place.hy * (badge + 12))};
                if (Math.abs(lp.x - x) < 46 && Math.abs(lp.y - y) < 10) {
                    return {kind: 'group', id: gs.group.id};
                }
            }
        }

        return null;
    }

    private setHover(hit: Hit, x: number, y: number): void {
        const same = (hit === null && this.hover === null)
            || (hit !== null && this.hover !== null && hit.kind === this.hover.kind
                && (hit.kind === 'hub' || (hit as {id: string}).id === (this.hover as {id: string}).id));

        if (!same) {
            const prevItem = this.hover?.kind === 'item';
            const prevGroup = this.hover?.kind === 'group';
            this.hover = hit;
            if (hit?.kind === 'item') {
                const item = this.getItem(hit.id);
                this.events.emit('itemHover', {item, x, y});
            } else if (prevItem) {
                this.events.emit('itemHover', {item: null, x, y});
            }
            if (hit?.kind === 'group') {
                const group = this.data.groups.find((g) => g.id === hit.id);
                this.events.emit('groupHover', {group: group === undefined ? null : {...group}});
            } else if (prevGroup) {
                this.events.emit('groupHover', {group: null});
            }
            this.canvas.style.cursor = hit === null ? 'grab' : 'pointer';
            this.redraw();
        }
        this.placeTip(x, y);
    }

    private placeTip(x: number, y: number): void {
        if (this.hover?.kind !== 'item' || this.tooltipFn === false || this.press?.dragging === true) {
            this.tip.style.opacity = '0';

            return;
        }

        const st = this.items.get(this.hover.id);
        if (st === undefined) {
            this.tip.style.opacity = '0';

            return;
        }

        const lines = this.tooltipFn.call(this, st.item).split('\n');
        this.tip.textContent = '';
        lines.forEach((line, i) => {
            const div = document.createElement('div');
            div.textContent = line;
            if (i === 0) {
                div.style.fontWeight = '600';
            } else {
                div.style.color = this.colors.label;
            }
            this.tip.appendChild(div);
        });
        const w = this.tip.offsetWidth || 160;
        const h = this.tip.offsetHeight || 40;
        const left = x + 14 + w > this.width ? x - 14 - w : x + 14;
        const top = Math.max(4, Math.min(this.height - h - 4, y - (h / 2)));
        this.tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
        this.tip.style.opacity = '1';
    }

    private styleTip(): void {
        this.tip.style.background = this.colors.pill;
        this.tip.style.border = `1px solid ${this.colors.pillBorder}`;
        this.tip.style.color = this.colors.text;
    }

    private readonly onDown = (e: PointerEvent): void => {
        const p = this.local(e);
        this.press = {x: p.x, y: p.y, id: e.pointerId, dragging: false};
    };

    private readonly onMove = (e: PointerEvent): void => {
        const p = this.local(e);

        if (this.press !== null && this.press.id === e.pointerId) {
            if (!this.press.dragging && Math.hypot(p.x - this.press.x, p.y - this.press.y) > 3) {
                this.press.dragging = true;
                try {
                    this.canvas.setPointerCapture(e.pointerId);
                } catch {
                    // happy-dom / synthetic events
                }
                this.canvas.style.cursor = 'grabbing';
                this.tip.style.opacity = '0';
            }
            if (this.press.dragging) {
                this.camera.panBy(p.x - this.press.x, p.y - this.press.y);
                this.press.x = p.x;
                this.press.y = p.y;
                this.userMoved = true;
                this.events.emit('viewChange', {scale: this.camera.scale, user: true});
                this.redraw();

                return;
            }
        }
        this.setHover(this.hitAt(p.x, p.y), p.x, p.y);
    };

    private readonly onUp = (e: PointerEvent): void => {
        const press = this.press;
        this.press = null;

        if (press === null || press.id !== e.pointerId) {
            return;
        }
        if (press.dragging) {
            this.canvas.style.cursor = 'grab';

            return;
        }

        const p = this.local(e);
        const hit = this.hitAt(p.x, p.y);

        if (hit?.kind === 'item') {
            const item = this.getItem(hit.id);
            this.events.emit('itemClick', {item, x: p.x, y: p.y});
            this.select(this.selected === hit.id ? null : hit.id);
        } else if (hit?.kind === 'group') {
            const group = this.data.groups.find((g) => g.id === hit.id);
            if (group !== undefined) {
                this.events.emit('groupClick', {group: {...group}});
            }
        } else if (hit?.kind === 'hub') {
            this.events.emit('hubClick', {x: p.x, y: p.y});
        } else {
            this.events.emit('backgroundClick', {x: p.x, y: p.y});
        }
    };

    private readonly onCancel = (): void => {
        this.press = null;
    };

    private readonly onLeave = (): void => {
        if (this.press?.dragging !== true) {
            this.setHover(null, 0, 0);
        }
    };

    private readonly onWheel = (e: WheelEvent): void => {
        if (this.wheelMode === 'ctrl' && !e.ctrlKey && !e.metaKey) {
            return;
        }
        e.preventDefault();
        const p = this.local(e);
        this.camera.zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0015));
        this.userMoved = true;
        this.events.emit('viewChange', {scale: this.camera.scale, user: true});
        this.redraw();
    };

    private readonly onDblClick = (e: MouseEvent): void => {
        e.preventDefault();
        this.resetView();
    };

    // ---------------------------------------------------------------- statics

    private static defaultTooltip(this: ClusterHub, item: ClusterHubItem): string {
        const group = this.data.groups.find((g) => g.id === item.group)?.label ?? item.group;
        const cat = item.category !== undefined ? this.categoryLabel.get(item.category) ?? item.category : '';

        return [item.label ?? item.id, [group, cat].filter((s) => s !== '').join(' · '), item.link === true ? 'Linked to the hub' : '']
            .filter((s) => s !== '').join('\n');
    }

    private static drawIcon(ctx: CanvasRenderingContext2D, icon: ClusterHubIcon, s: number, color: string): void {
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1.4, s * 0.13);
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.beginPath();

        if (icon === 'database') {
            const rx = s * 0.78;
            const ry = s * 0.28;
            const top = -s * 0.72;
            const bottom = s * 0.72;
            ctx.ellipse(0, top, rx, ry, 0, 0, Math.PI * 2);
            ctx.moveTo(-rx, top);
            ctx.lineTo(-rx, bottom);
            ctx.ellipse(0, bottom, rx, ry, 0, Math.PI, 0, true);
            ctx.lineTo(rx, top);
            ctx.moveTo(-rx, 0);
            ctx.ellipse(0, 0, rx, ry, 0, Math.PI, 0, true);
        } else if (icon === 'shield') {
            ctx.moveTo(0, -s);
            ctx.lineTo(s * 0.8, -s * 0.62);
            ctx.quadraticCurveTo(s * 0.78, s * 0.55, 0, s);
            ctx.quadraticCurveTo(-s * 0.78, s * 0.55, -s * 0.8, -s * 0.62);
            ctx.closePath();
        } else if (icon === 'key') {
            ctx.arc(-s * 0.4, -s * 0.1, s * 0.38, 0, Math.PI * 2);
            ctx.moveTo(-s * 0.02, -s * 0.1);
            ctx.lineTo(s * 0.9, -s * 0.1);
            ctx.moveTo(s * 0.55, -s * 0.1);
            ctx.lineTo(s * 0.55, s * 0.28);
            ctx.moveTo(s * 0.82, -s * 0.1);
            ctx.lineTo(s * 0.82, s * 0.2);
        } else if (icon === 'cloud') {
            ctx.moveTo(-s * 0.6, s * 0.45);
            ctx.arc(-s * 0.5, s * 0.05, s * 0.4, Math.PI * 0.5, Math.PI * 1.5);
            ctx.arc(0, -s * 0.2, s * 0.5, Math.PI, 0);
            ctx.arc(s * 0.52, s * 0.08, s * 0.37, Math.PI * 1.5, Math.PI * 0.5);
            ctx.closePath();
        }
        ctx.stroke();
    }

    private static strokeCurve(ctx: CanvasRenderingContext2D, c: HubCurve): void {
        ctx.beginPath();
        ctx.moveTo(c.x0, c.y0);
        ctx.quadraticCurveTo(c.cx, c.cy, c.x1, c.y1);
        ctx.stroke();
    }

    private static roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
        const rr = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + rr, y);
        ctx.arcTo(x + w, y, x + w, y + h, rr);
        ctx.arcTo(x + w, y + h, x, y + h, rr);
        ctx.arcTo(x, y + h, x, y, rr);
        ctx.arcTo(x, y, x + w, y, rr);
        ctx.closePath();
    }

    /** A CSS colour with alpha (hex #rgb/#rrggbb and rgb()/rgba(); others returned as they are). */
    private static alpha(color: string, a: number): string {
        const al = Math.max(0, Math.min(1, a));
        const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color);

        if (hex !== null) {
            let h = hex[1]!;
            if (h.length === 3) {
                h = h.split('').map((ch) => ch + ch).join('');
            }
            const n = parseInt(h, 16);

            return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${al.toFixed(3)})`;
        }

        const rgb = /^rgba?\(([^,]+),([^,]+),([^,)]+)/i.exec(color.replace(/\s+/g, ''));

        return rgb !== null ? `rgba(${rgb[1]},${rgb[2]},${rgb[3]},${al.toFixed(3)})` : color;
    }

    private static copyData(d: Readonly<ClusterHubData>): ClusterHubData {
        return {
            hub: {...d.hub},
            groups: d.groups.map((g) => ({...g})),
            items: d.items.map((i) => ({...i})),
            categories: d.categories?.map((c) => ({...c}))
        };
    }

    private static resolveColors(colors: 'dark' | 'light' | Partial<ClusterHubColors> | undefined): ClusterHubColors {
        if (colors === 'light') {
            return {...ClusterHub.LIGHT};
        }
        if (colors === undefined || colors === 'dark') {
            return {...ClusterHub.DARK};
        }

        return {...ClusterHub.DARK, ...colors};
    }

    private static resolvePadding(p: number | Partial<ClusterHubPadding> | undefined): ClusterHubPadding {
        if (typeof p === 'number' && Number.isFinite(p)) {
            return {top: p, right: p, bottom: p, left: p};
        }
        const d = 24;
        const o = typeof p === 'object' ? p : {};

        return {top: o.top ?? d, right: o.right ?? d, bottom: o.bottom ?? d, left: o.left ?? d};
    }

    private static positive(v: number | undefined, fallback: number): number {
        return v !== undefined && Number.isFinite(v) && v > 0 ? v : fallback;
    }

}
