import { EventEmitter } from '../util/EventEmitter';
import { Camera, CameraState } from '../view/Camera';
import { LabIcons } from './LabIcons';
import { LabBox, LabLayout, LabLayoutResult, LabPanelBox, LabPoint, LabPortBox } from './LabLayout';
import { LabStyles } from './LabStyles';
import {
    LabCard, LabData, LabFlowEdge, LabFlowNode, LabLink, LabLinkState, LabNetwork, LabNode, LabPanel, LabPool, LabPort, LabPortState,
    LabSection, LabService, LabState
} from './LabTypes';

export interface LabMapOptions {
    data?: LabData;
    /** 'auto' follows prefers-color-scheme (default 'dark'). */
    theme?: 'auto' | 'light' | 'dark';
    /** Drag to pan, wheel to zoom, double-click to fit (default true). */
    panZoom?: boolean;
    /** Inset when fitting (px, default 28). */
    padding?: number;
    /** Tooltips over ports, links and cards (default true); a function returns your own text ('' = none). */
    tooltip?: boolean | ((hit: LabHit) => string);
    /** Card gap / channel / lane spacing passed to `LabLayout`. */
    layout?: {gap?: number; channel?: number; lane?: number; columnGap?: number};
    /** Zoom limits (default 0.15 … 3). */
    minScale?: number;
    maxScale?: number;
}

export type LabHit =
    | {kind: 'node'; node: string}
    | {kind: 'port'; node: string; port: string; links: string[]}
    | {kind: 'link'; link: string}
    | {kind: 'service'; node: string | null; service: string}
    | {kind: 'row'; panel: string; index: number; ref: string | null};

export interface LabMapEvents extends Record<string, unknown> {
    nodeClick: {id: string; node: Readonly<LabNode>};
    nodeHover: {id: string; x: number; y: number} | null;
    portHover: {node: string; port: string; links: string[]; x: number; y: number} | null;
    linkHover: {id: string; x: number; y: number} | null;
    linkClick: {id: string; link: Readonly<LabLink>};
    serviceClick: {node: string | null; service: string};
    rowHover: {panel: string; index: number; ref: string | null} | null;
    select: {id: string | null};
    viewChange: {scale: number; offsetX: number; offsetY: number};
    layout: {width: number; height: number};
}

interface PortRef {
    node: string;
    port: string;
}

/**
 * A homelab / small-network sheet: devices as cards with their ports, links
 * from port to port (line width = link speed, colour = network), servers with
 * hardware, storage pools and their services, and side panels (networks,
 * legend, port forwards, a small flow). DOM cards + one SVG for the links on a
 * pan/zoom stage; positions and routes come from the pure `LabLayout`.
 * Live checks feed `setLinkState` / `setPortState` / `setNodeState` / `setPool`.
 */
export class LabMap {

    private static uid = 0;
    private static readonly PORT_GLYPH: Record<string, string> = {
        rj45: '<svg viewBox="0 0 20 14" width="16" height="11"><path d="M3 2.5h14v7h-3v2.5H6V9.5H3z" fill="currentColor" fill-opacity=".3" stroke="currentColor" stroke-width="1.1"/></svg>',
        sfp: '<svg viewBox="0 0 24 12" width="20" height="10"><rect x="2" y="3" width="20" height="6" rx="1" fill="currentColor" fill-opacity=".3" stroke="currentColor" stroke-width="1.1"/></svg>',
        coax: '<svg viewBox="0 0 16 16" width="13" height="13"><circle cx="8" cy="8" r="5.2" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="8" r="1.7" fill="currentColor"/></svg>',
        usb: '<svg viewBox="0 0 20 12" width="16" height="10"><rect x="3" y="2.5" width="14" height="7" rx="1" fill="none" stroke="currentColor" stroke-width="1.1"/><rect x="6" y="4.5" width="8" height="2" fill="currentColor"/></svg>'
    };

    public readonly element: HTMLElement;

    private readonly events = new EventEmitter<LabMapEvents>();
    private readonly stage: HTMLDivElement;
    private readonly svg: SVGSVGElement;
    private readonly tip: HTMLDivElement;
    private readonly camera: Camera;
    private readonly id = ++LabMap.uid;
    private readonly opts: Required<Pick<LabMapOptions, 'panZoom' | 'padding'>> & LabMapOptions;

    private data: LabData = {nodes: [], links: []};
    private networks = new Map<string, LabNetwork>();
    private cards = new Map<string, HTMLDivElement>();
    private panels = new Map<string, HTMLDivElement>();
    private ports = new Map<string, HTMLDivElement>();
    private linkEls = new Map<string, SVGGElement>();
    private titleEl: HTMLDivElement | null = null;
    private result: LabLayoutResult | null = null;
    private linkState = new Map<string, LabLinkState>();
    private portState = new Map<string, LabPortState>();
    private nodeState = new Map<string, LabState | null>();
    private selected: string | null = null;
    private highlighted: Set<string> | null = null;
    private network: string | null = null;
    private hoverKey: string | null = null;
    private userMoved = false;
    private raf = 0;
    private drag: {x: number; y: number; id: number; moved: boolean} | null = null;
    private resize: ResizeObserver | null = null;
    private destroyed = false;
    private readonly fontsDone = (): void => {
        this.relayout();
    };
    private readonly onKey = (e: KeyboardEvent): void => {
        if (e.key === 'Escape') {
            this.select(null);
        }
    };

    public constructor(container: HTMLElement, options: LabMapOptions = {}) {
        LabStyles.ensure();
        this.opts = {panZoom: true, padding: 28, ...options};
        this.camera = new Camera(options.minScale ?? 0.15, options.maxScale ?? 3);
        this.element = document.createElement('div');
        this.element.className = 'lab-root';
        this.element.tabIndex = 0;
        this.element.dataset.labTheme = options.theme ?? 'dark';
        this.stage = document.createElement('div');
        this.stage.className = 'lab-stage';
        this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        this.svg.setAttribute('class', 'lab-links');
        this.stage.appendChild(this.svg);
        this.tip = document.createElement('div');
        this.tip.className = 'lab-tip';
        this.element.append(this.stage, this.tip);
        container.appendChild(this.element);
        if (this.element.clientHeight === 0 && container.clientHeight === 0) {
            this.element.style.height = '600px';
        } else {
            this.element.style.height = '100%';
        }
        this.bindInput();
        if (typeof ResizeObserver !== 'undefined') {
            this.resize = new ResizeObserver(() => {
                if (!this.userMoved) {
                    this.fit(0);
                }
            });
            this.resize.observe(this.element);
        }
        if (typeof document !== 'undefined' && document.fonts !== undefined) {
            document.fonts.addEventListener?.('loadingdone', this.fontsDone);
        }
        if (options.data !== undefined) {
            this.setData(options.data);
        }
    }

    // ── public API ──

    public on<K extends keyof LabMapEvents>(event: K, listener: (payload: LabMapEvents[K]) => void): this {
        this.events.on(event, listener);

        return this;
    }

    public off<K extends keyof LabMapEvents>(event: K, listener: (payload: LabMapEvents[K]) => void): this {
        this.events.off(event, listener);

        return this;
    }

    public setData(data: LabData): this {
        this.data = LabMap.copy(data);
        this.networks = new Map((this.data.networks ?? []).map((n) => [n.id, n]));
        for (const id of [...this.linkState.keys()]) {
            if (!this.data.links.some((l) => l.id === id)) {
                this.linkState.delete(id);
            }
        }
        this.build();
        this.relayout();
        if (!this.userMoved) {
            this.fit(0);
        }

        return this;
    }

    public getData(): LabData {
        return LabMap.copy(this.data);
    }

    public get theme(): 'auto' | 'light' | 'dark' {
        return (this.element.dataset.labTheme as 'auto' | 'light' | 'dark') ?? 'dark';
    }

    public setTheme(theme: 'auto' | 'light' | 'dark'): this {
        this.element.dataset.labTheme = theme;

        return this;
    }

    /** Re-measure the cards and lay out again (after the host changed fonts or CSS). */
    public relayout(): this {
        if (this.destroyed) {
            return this;
        }
        this.measureAndPlace();

        return this;
    }

    /** Fit the whole sheet (animated with ms > 0). */
    public fit(ms = 400): this {
        const b = this.result?.bounds;

        if (b === undefined) {
            return this;
        }

        const w = this.element.clientWidth || 800, h = this.element.clientHeight || 600;
        const pad = this.opts.padding;

        this.move(this.camera.fitState({minX: b.minX - 4, minY: b.minY - 20, maxX: b.maxX + 4, maxY: b.maxY + 4}, w, h, pad, pad), ms);
        this.userMoved = false;

        return this;
    }

    public resetView(ms = 400): this {
        return this.fit(ms);
    }

    /** Fly to a card (and zoom so it fills about half the view). */
    public focus(id: string, ms = 500): this {
        const r = this.result?.nodes.get(id) ?? this.result?.panels.get(id);

        if (r === undefined) {
            return this;
        }

        const w = this.element.clientWidth || 800, h = this.element.clientHeight || 600;
        const scale = Math.min(1.6, Math.max(0.5, Math.min((w * 0.6) / r.w, (h * 0.6) / r.h)));

        this.move(this.camera.centerState(r.x + r.w / 2, r.y + r.h / 2, w, h, scale), ms);
        this.userMoved = true;

        return this;
    }

    public getViewport(): CameraState {
        return this.camera.getState();
    }

    public setViewport(state: CameraState): this {
        this.camera.setState(state);
        this.applyCamera();
        this.userMoved = true;

        return this;
    }

    /** Select a card (outline) — null clears. */
    public select(id: string | null): this {
        if (id !== null && !this.cards.has(id)) {
            id = null;
        }
        if (id === this.selected) {
            return this;
        }
        this.selected = id;
        this.cards.forEach((el, k) => el.classList.toggle('lab-sel', k === id));
        this.events.emit('select', {id});

        return this;
    }

    public getSelection(): string | null {
        return this.selected;
    }

    /** Light these node / link / port ('node:port') / service ids and dim the rest; null clears. */
    public highlight(ids: readonly string[] | null): this {
        this.highlighted = ids === null ? null : new Set(ids);
        this.paintFocus(null);

        return this;
    }

    /** Light one network: its ports, links and table row. */
    public highlightNetwork(id: string | null): this {
        this.network = id;
        this.paintFocus(null);

        return this;
    }

    /** Light services whose name / url contains `term` (case-insensitive); returns the matching count. */
    public findService(term: string): number {
        const t = term.trim().toLowerCase();
        let n = 0;

        this.stage.querySelectorAll<HTMLElement>('[data-lab-service]').forEach((el) => {
            const on = t !== '' && (el.dataset.labService ?? '').toLowerCase().includes(t);

            el.classList.toggle('lab-on', on);
            n += on ? 1 : 0;
        });
        this.element.classList.toggle('lab-svc-focus', t !== '');

        return n;
    }

    public setLinkState(id: string, state: LabLinkState | null): this {
        if (state === null) {
            this.linkState.delete(id);
        } else {
            this.linkState.set(id, {...(this.linkState.get(id) ?? {}), ...state});
        }
        this.drawLink(id);

        return this;
    }

    public getLinkState(id: string): LabLinkState | null {
        const s = this.linkState.get(id);

        return s === undefined ? null : {...s};
    }

    public setPortState(node: string, port: string, state: LabPortState | null): this {
        const key = LabMap.portKey(node, port);

        if (state === null) {
            this.portState.delete(key);
        } else {
            this.portState.set(key, {...state});
        }

        const el = this.ports.get(key);

        if (el !== undefined) {
            if (state?.state) {
                el.dataset.labState = state.state;
            } else {
                delete el.dataset.labState;
            }
        }

        return this;
    }

    /** Status dot on a card (null hides it). */
    public setNodeState(id: string, state: LabState | null): this {
        this.nodeState.set(id, state);

        const el = this.cards.get(id);

        if (el !== undefined) {
            if (state === null) {
                delete el.dataset.labState;
            } else {
                el.dataset.labState = state;
            }
        }

        return this;
    }

    /** Update a pool's usage (and failed bays) in place. */
    public setPool(node: string, pool: string, patch: {used?: number; total?: number; failed?: number[]; note?: string}): this {
        const card = this.cards.get(node);
        const el = card?.querySelector<HTMLElement>(`[data-lab-pool="${CSS.escape(pool)}"]`);
        const p = el === null || el === undefined ? undefined : LabMap.findPool(this.data.nodes.find((n) => n.id === node)?.sections ?? [], pool);

        if (el === null || el === undefined || p === undefined) {
            return this;
        }
        Object.assign(p, {used: patch.used ?? p.used, total: patch.total ?? p.total, note: patch.note ?? p.note});
        el.replaceWith(this.poolEl(p, patch.failed));

        return this;
    }

    /** A short ring pulse on a card (a check passing by). */
    public pulse(id: string): this {
        const el = this.cards.get(id);

        if (el !== undefined) {
            el.classList.remove('lab-pulse');
            void el.offsetWidth;
            el.classList.add('lab-pulse');
        }

        return this;
    }

    /** Clear all live states (links, ports, cards). */
    public clearStates(): this {
        for (const key of [...this.portState.keys()]) {
            const [n, p] = key.split('\u0000');

            this.setPortState(n!, p!, null);
        }
        for (const id of [...this.nodeState.keys()]) {
            this.setNodeState(id, null);
        }

        const links = [...this.linkState.keys()];

        this.linkState.clear();
        links.forEach((id) => this.drawLink(id));

        return this;
    }

    /** Links attached to a port, or every link of a node when `port` is left out. */
    public linksOf(node: string, port?: string): string[] {
        return this.data.links.filter((l) => (l.from.node === node && (port === undefined || l.from.port === port))
            || (l.to.node === node && (port === undefined || l.to.port === port))).map((l) => l.id);
    }

    /** Screen rect of a card (for host overlays). */
    public nodeRect(id: string): {x: number; y: number; w: number; h: number} | null {
        const r = this.result?.nodes.get(id) ?? this.result?.panels.get(id);

        if (r === undefined) {
            return null;
        }

        const a = this.camera.toScreen(r.x, r.y);

        return {x: a.x, y: a.y, w: r.w * this.camera.scale, h: r.h * this.camera.scale};
    }

    public destroy(): void {
        this.destroyed = true;
        cancelAnimationFrame(this.raf);
        this.resize?.disconnect();
        document.fonts?.removeEventListener?.('loadingdone', this.fontsDone);
        this.element.removeEventListener('keydown', this.onKey);
        this.events.clear();
        this.element.remove();
    }

    // ── building ──

    private build(): void {
        for (const el of [...this.cards.values(), ...this.panels.values()]) {
            el.remove();
        }
        this.titleEl?.remove();
        this.cards.clear();
        this.panels.clear();
        this.ports.clear();

        if (this.data.title !== undefined) {
            this.titleEl = document.createElement('div');
            this.titleEl.className = 'lab-title';
            this.titleEl.textContent = this.data.title;
            if (this.data.subtitle) {
                const s = document.createElement('small');

                s.textContent = this.data.subtitle;
                this.titleEl.appendChild(s);
            }
            this.stage.appendChild(this.titleEl);
        } else {
            this.titleEl = null;
        }

        for (const n of this.data.nodes) {
            const el = n.kind === 'cloud' ? this.cloudEl(n) : this.cardEl(n);

            this.cards.set(n.id, el);
            this.stage.appendChild(el);
            const st = this.nodeState.get(n.id);

            if (st) {
                el.dataset.labState = st;
            }
        }
        for (const p of this.data.panels ?? []) {
            const el = this.panelEl(p);

            this.panels.set(p.id, el);
            this.stage.appendChild(el);
        }
        if (this.selected !== null) {
            this.cards.get(this.selected)?.classList.add('lab-sel');
        }
    }

    private cloudEl(n: LabNode): HTMLDivElement {
        const el = document.createElement('div');

        el.className = 'lab-card lab-cloud';
        el.dataset.labNode = n.id;
        el.style.cssText = `width:${n.width ?? 220}px;height:96px;padding:0;background:none;border:0;box-shadow:none`;
        el.innerHTML = `<svg viewBox="0 0 220 96" width="100%" height="100%" style="position:absolute;inset:0;overflow:visible">
            <path d="M52 86h118a34 34 0 0 0 6-67.4A46 46 0 0 0 90 12a40 40 0 0 0-38 74z" transform="translate(0 -4)" fill="var(--lab-surface2)" stroke="var(--lab-hair2)" stroke-width="1.3"/></svg>
            <div style="position:absolute;inset:18px 0 0;text-align:center"><div style="font-size:16px;font-weight:700">${LabMap.esc(n.title)}</div>
            <div class="lab-os" style="margin-top:3px">${LabMap.esc(n.role ?? n.model ?? '')}</div></div>`;

        return el;
    }

    private cardEl(n: LabNode): HTMLDivElement {
        const el = document.createElement('div');

        el.className = 'lab-card';
        el.dataset.labNode = n.id;
        if (n.color) {
            el.style.setProperty('--lab-accent', n.color);
            el.dataset.labAccent = '';
        }
        if (n.width !== undefined) {
            el.style.width = `${n.width}px`;
        }

        const tab = `<div class="lab-tab"><b>${LabMap.esc(n.title)}</b>${n.role ? `<span>${LabMap.esc(n.role)}</span>` : ''}</div><span class="lab-state"></span>`;
        const ip = [n.ip, n.host].filter(Boolean).map((v, i) => i === 0 ? LabMap.esc(v!) : `<i> · </i>${LabMap.esc(v!)}`).join('');
        const ident = n.model || ip || n.os || n.icon ? `<div class="lab-ident"><div class="lab-tile">${LabIcons.svg(n.icon, 22)}</div><div>
            ${n.model ? `<div class="lab-model">${LabMap.esc(n.model)}</div>` : ''}${ip ? `<div class="lab-ip">${ip}</div>` : ''}
            ${n.os ? `<div class="lab-os">${LabMap.esc(n.os)}</div>` : ''}${n.note ? `<div class="lab-os">${LabMap.esc(n.note)}</div>` : ''}</div></div>` : '<div></div>';

        el.innerHTML = `${tab}<div class="lab-head">${ident}<div class="lab-ports"></div></div><div class="lab-body"></div>`;

        const portsEl = el.querySelector('.lab-ports')!;

        for (const p of n.ports ?? []) {
            const pe = this.portEl(n.id, p);

            portsEl.appendChild(pe);
            this.ports.set(LabMap.portKey(n.id, p.id), pe);
        }

        const body = el.querySelector('.lab-body')!;

        for (const s of n.sections ?? []) {
            body.appendChild(this.sectionEl(s, n.id));
        }

        return el;
    }

    private portEl(node: string, p: LabPort): HTMLDivElement {
        const el = document.createElement('div');
        const net = p.network === undefined ? undefined : this.networks.get(p.network);
        const media = p.media ?? 'rj45';

        el.className = 'lab-port';
        el.dataset.labPort = p.id;
        el.dataset.labPortNode = node;
        el.dataset.labMedia = media;
        if (net) {
            el.style.setProperty('--lab-net', net.color);
        }
        if (p.flag) {
            el.dataset.labFlagged = '';
        }

        const dots = (p.networks ?? []).map((id) => this.networks.get(id)?.color).filter(Boolean).map((c) => `<i style="background:${c}"></i>`).join('');
        const st = this.portState.get(LabMap.portKey(node, p.id));

        if (st?.state) {
            el.dataset.labState = st.state;
        }
        el.innerHTML = `<div class="lab-port-label">${LabMap.esc(p.label ?? '')}&#8203;</div><div class="lab-port-dots">${dots}</div>
            <div class="lab-port-box">${LabMap.PORT_GLYPH[media] ?? LabMap.PORT_GLYPH.rj45}</div>
            ${p.name ? `<div class="lab-port-name">${LabMap.esc(p.name)}</div>` : ''}${p.flag ? `<div class="lab-port-flag">${LabMap.esc(p.flag)}</div>` : ''}`;

        return el;
    }

    private sectionEl(s: LabSection, node: string | null): HTMLElement {
        const wrap = document.createElement('div');

        if (s.kind === 'row' || s.kind === 'stack') {
            wrap.className = s.kind === 'row' ? 'lab-row' : 'lab-stack';
            if (s.width !== undefined) {
                wrap.style.width = `${s.width}px`;
            }
            for (const c of s.sections) {
                wrap.appendChild(this.sectionEl(c, node));
            }

            return wrap;
        }
        if ('width' in s && s.width !== undefined) {
            wrap.style.width = `${s.width}px`;
        }
        if ('title' in s && s.title) {
            wrap.insertAdjacentHTML('beforeend', `<div class="lab-sec-title">${LabMap.esc(s.title)}</div>`);
        }
        if (s.kind === 'apps' && s.sub) {
            wrap.insertAdjacentHTML('beforeend', `<div class="lab-sec-sub">${LabMap.esc(s.sub)}</div>`);
        }

        switch (s.kind) {
            case 'specs': {
                const list = document.createElement('div');

                list.className = 'lab-specs';
                list.innerHTML = s.items.map((it) => `<div class="lab-spec"><span>${LabIcons.svg(it.icon ?? 'cpu', 16)}</span><div><small>${LabMap.esc(it.label)}</small>
                    <b>${LabMap.esc(it.value)}</b>${it.sub ? `<em>${LabMap.esc(it.sub)}</em>` : ''}</div></div>`).join('');
                wrap.appendChild(list);
                break;
            }
            case 'services': {
                const grid = document.createElement('div');

                grid.className = 'lab-services';
                grid.style.gridTemplateColumns = `repeat(${s.columns ?? 3}, minmax(0, max-content))`;
                for (const it of s.items) {
                    grid.appendChild(this.serviceEl(it, node, 'svc'));
                }
                wrap.appendChild(grid);
                break;
            }
            case 'apps': {
                const grid = document.createElement('div');

                grid.className = 'lab-apps';
                grid.style.gridTemplateColumns = `repeat(${s.columns ?? s.groups.length}, minmax(190px, 1fr))`;
                for (const g of s.groups) {
                    const col = document.createElement('div');

                    col.className = 'lab-group';
                    col.innerHTML = `<div class="lab-group-label">${LabMap.esc(g.label)}</div>`;
                    for (const it of g.items) {
                        col.appendChild(this.serviceEl(it, node, 'app'));
                    }
                    grid.appendChild(col);
                }
                wrap.appendChild(grid);
                break;
            }
            case 'pools': {
                const list = document.createElement('div');

                list.className = 'lab-pools';
                for (const p of s.items) {
                    list.appendChild(this.poolEl(p));
                }
                wrap.appendChild(list);
                break;
            }
            case 'rows': {
                const list = document.createElement('div');

                list.className = 'lab-rows';
                list.innerHTML = s.items.map((it) => `<div class="lab-rowitem"><i style="background:${it.color ?? 'var(--lab-muted)'}"></i><span>${LabMap.esc(it.label)}</span>
                    <code>${LabMap.esc(it.value ?? '')}</code></div>`).join('');
                wrap.appendChild(list);
                break;
            }
            case 'cards': {
                const list = document.createElement('div');

                list.className = 'lab-cards';
                for (const c of s.items) {
                    list.appendChild(this.subCardEl(c, node));
                }
                wrap.appendChild(list);
                break;
            }
        }

        return wrap;
    }

    private serviceEl(it: LabService, node: string | null, look: 'svc' | 'app'): HTMLDivElement {
        const el = document.createElement('div');
        const pills = (it.pills ?? []).map((p) => `<span class="lab-pill">${LabMap.esc(p)}</span>`).join('');

        el.className = look === 'svc' ? 'lab-svc' : 'lab-app';
        el.dataset.labService = [it.id ?? it.name, it.name, it.url ?? '', ...(it.items ?? []).map((x) => `${x.name} ${x.url ?? ''}`)].join(' ');
        el.dataset.labServiceId = it.id ?? it.name;
        if (node !== null) {
            el.dataset.labServiceNode = node;
        }
        if (it.color) {
            el.style.setProperty('--lab-svc', it.color);
        }

        const tile = `<div class="lab-svc-tile">${LabIcons.svg(it.icon, 15)}</div>`;

        if (look === 'svc') {
            el.innerHTML = `${tile}<div><b>${LabMap.esc(it.name)}</b>${pills}${it.sub ? `<em>${LabMap.esc(it.sub)}</em>` : ''}</div>`;

            return el;
        }

        const subs = (it.items ?? []).map((x) => `<div class="lab-subitem" style="${x.color ? `--lab-svc:${x.color}` : ''}"><span>${LabIcons.svg(x.icon, 12)}</span>
            <b>${LabMap.esc(x.name)}</b><code>${LabMap.esc(x.url ?? x.sub ?? '')}</code></div>`).join('');

        el.innerHTML = `<div class="lab-app-head">${tile}<div><b>${LabMap.esc(it.name)}</b>${pills}${it.sub ? `<em>${LabMap.esc(it.sub)}</em>` : ''}</div>
            ${it.tag || it.meta ? `<div class="lab-app-meta">${LabMap.esc(it.tag ?? '')}<br>${LabMap.esc(it.meta ?? '')}</div>` : ''}</div>
            ${it.url ? `<span class="lab-url">${LabMap.esc(it.url)}</span>` : ''}${subs ? `<div class="lab-subs">${subs}</div>` : ''}`;

        return el;
    }

    private poolEl(p: LabPool, failed: readonly number[] = []): HTMLDivElement {
        const el = document.createElement('div');
        const share = p.total > 0 ? Math.max(0, Math.min(1, p.used / p.total)) : 0;
        const unit = p.unit ?? 'TB';

        el.className = 'lab-pool';
        el.dataset.labPool = p.name;
        el.dataset.labLevel = share >= 0.9 ? 'alert' : share >= 0.8 ? 'warn' : 'ok';

        const bays = Array.from({length: p.disks ?? 0}, (_, i) => `<span class="lab-bay${failed.includes(i) ? ' lab-bad' : ''}"><i></i></span>`).join('');

        el.innerHTML = `<div class="lab-pool-head"><div><b>${LabMap.esc(p.name)}</b>${p.sub ? `<em>${LabMap.esc(p.sub)}</em>` : ''}</div>
            <span>${Math.round(share * 100)} % used · ${LabMap.num(p.used)} / ${LabMap.num(p.total)} ${LabMap.esc(unit)}</span></div>
            <div class="lab-bar"><i style="width:${(share * 100).toFixed(1)}%"></i></div>${bays ? `<div class="lab-bays">${bays}</div>` : ''}
            ${p.note || p.detail ? `<div class="lab-pool-note"><span>${LabMap.esc(p.note ?? '')}</span><span>${LabMap.esc(p.detail ?? '')}</span></div>` : ''}`;

        return el;
    }

    private subCardEl(c: LabCard, node: string | null): HTMLDivElement {
        const el = document.createElement('div');

        el.className = 'lab-sub';
        if (c.color) {
            el.style.setProperty('--lab-accent', c.color);
        }
        el.innerHTML = `<div class="lab-sub-head"><div class="lab-ident"><div class="lab-tile">${LabIcons.svg(c.icon, 18)}</div><div>
            <div class="lab-model">${LabMap.esc(c.title)}</div>${c.ip || c.host ? `<div class="lab-ip">${LabMap.esc(c.ip ?? '')}${c.host ? `<i> · </i>${LabMap.esc(c.host)}` : ''}</div>` : ''}
            ${c.sub ? `<div class="lab-os">${LabMap.esc(c.sub)}</div>` : ''}</div></div>${c.tag ? `<span class="lab-sub-tag">${LabMap.esc(c.tag)}</span>` : ''}</div>`;
        if (c.sections?.length) {
            const body = document.createElement('div');

            body.className = 'lab-body';
            for (const s of c.sections) {
                body.appendChild(this.sectionEl(s, node));
            }
            el.appendChild(body);
        }

        return el;
    }

    private panelEl(p: LabPanel): HTMLDivElement {
        const el = document.createElement('div');

        el.className = 'lab-panel';
        el.dataset.labPanel = p.id;
        el.style.width = `${p.width ?? (p.kind === 'flow' ? 420 : 340)}px`;

        if (p.kind === 'note') {
            el.innerHTML = `<div class="lab-note"><div class="lab-tile" style="--lab-accent:${p.color ?? 'var(--lab-url)'}">${LabIcons.svg(p.icon, 20)}</div>
                <div><h4>${LabMap.esc(p.title)}</h4>${p.sub ? `<p>${LabMap.esc(p.sub)}</p>` : ''}</div></div>`;

            return el;
        }

        el.innerHTML = `<h4>${LabMap.esc(p.title)}</h4>${p.sub ? `<p>${LabMap.esc(p.sub)}</p>` : '<p></p>'}`;

        if (p.kind === 'table' || p.kind === 'networks') {
            const rows = p.kind === 'table' ? p.rows : (this.data.networks ?? []).map((n) => ({
                cells: [n.vlan !== undefined ? `VLAN ${n.vlan}` : n.id, n.label, n.cidr ?? ''], sub: n.note, color: n.color, ref: `net:${n.id}`, tags: undefined
            }));
            const list = document.createElement('div');

            list.className = 'lab-trows';
            rows.forEach((r, i) => {
                const row = document.createElement('div');

                row.className = 'lab-trow';
                row.dataset.labRow = String(i);
                if (r.ref) {
                    row.dataset.labRef = r.ref;
                }
                if (r.color) {
                    row.style.setProperty('--lab-row', r.color);
                }

                const [a, b, ...rest] = r.cells;
                const tags = (r.tags ?? []).map((t) => `<span class="lab-tag">${LabMap.esc(t)}</span>`).join('');

                row.innerHTML = `<i></i><code>${LabMap.esc(a ?? '')}</code><div><b>${LabMap.esc(b ?? '')}</b>${r.sub ? `<em>${LabMap.esc(r.sub)}</em>` : ''}</div>
                    <span>${rest.map((c) => LabMap.esc(c)).join(' ')}${tags}</span>`;
                list.appendChild(row);
            });
            el.appendChild(list);
        } else if (p.kind === 'legend') {
            el.appendChild(this.legendEl());
        } else if (p.kind === 'flow') {
            el.appendChild(this.flowEl(p.nodes, p.edges, p.groups ?? [], (p.width ?? 420) - 30));
        }

        return el;
    }

    private legendEl(): HTMLDivElement {
        const el = document.createElement('div');
        const line = (w: number, color: string, dash = ''): string => `<svg width="56" height="10"><line x1="2" y1="5" x2="54" y2="5" stroke="${color}" stroke-width="${w}"
            ${dash ? `stroke-dasharray="${dash}"` : ''} stroke-linecap="round"/></svg>`;
        const kinds = new Set(this.data.links.map((l) => l.kind ?? 'cable'));
        const speeds = [...new Set(this.data.links.map((l) => l.speed).filter((s): s is number => s !== undefined))].sort((a, b) => b - a);
        const rows: string[] = [];

        el.className = 'lab-legend';
        if (speeds.length) {
            rows.push(`<svg width="56" height="16">${speeds.slice(0, 4).map((s, i) => `<line x1="${4 + i * 14}" y1="2" x2="${4 + i * 14}" y2="14" stroke="var(--lab-edge)"
                stroke-width="${LabLayout.width(s)}"/>`).join('')}</svg><span>line width = link speed · ${speeds.slice(0, 4).map((s) => LabLayout.speedLabel(s)).join(' · ')}</span>`);
        }
        rows.push(`${line(2.2, 'var(--lab-edge)')}<span>cable (colour = network)</span>`);
        if (kinds.has('wan')) {
            rows.push(`${line(2.2, 'var(--lab-alert)')}<span>WAN / provider network</span>`);
        }
        if (kinds.has('vpn')) {
            rows.push(`${line(1.4, 'var(--lab-muted)', '3 4')}<span>over the internet (not a cable)</span>`);
        }
        if (kinds.has('console')) {
            rows.push(`${line(1.2, 'var(--lab-faint)', '1 3')}<span>console / USB</span>`);
        }
        if (kinds.has('wireless')) {
            rows.push(`${line(1.4, 'var(--lab-url)', '6 3')}<span>wireless</span>`);
        }
        rows.push(`<svg width="56" height="16"><rect x="16" y="2" width="22" height="12" rx="2" fill="none" stroke="var(--lab-alert)" stroke-width="1.4"/></svg><span>port reachable from outside</span>`);
        rows.push(`<code style="text-align:right">a.example</code><span>address in the services' domain</span>`);
        el.innerHTML = rows.join('');

        return el;
    }

    private flowEl(nodes: LabFlowNode[], edges: LabFlowEdge[], groups: Array<{label: string; nodes: string[]}>, width: number): HTMLDivElement {
        const el = document.createElement('div');
        const box = LabMap.flowBoxes(nodes, width);
        const height = Math.max(0, ...[...box.values()].map((b) => b.y + b.h)) + 12;
        const marker = `lab-arrow-${this.id}`;

        el.className = 'lab-flow';
        el.style.height = `${height}px`;

        let svg = `<svg width="${width}" height="${height}"><defs><marker id="${marker}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0 8 4 0 8z" fill="var(--lab-muted)"/></marker></defs>`;

        for (const e of edges) {
            const a = box.get(e.from), b = box.get(e.to);

            if (a === undefined || b === undefined) {
                continue;
            }

            const pts = LabMap.flowRoute(a, b);
            const mid = LabMap.flowLabel(pts);

            svg += `<path d="${LabLayout.path(pts, 6)}" fill="none" stroke="var(--lab-muted)" stroke-width="1.2" ${e.dashed ? 'stroke-dasharray="3 3"' : ''} marker-end="url(#${marker})"/>`;
            if (e.label) {
                svg += `<text x="${mid.x}" y="${mid.y}" text-anchor="${mid.anchor}" class="lab-link-label" style="font-size:9px;paint-order:stroke;stroke:var(--lab-surface);stroke-width:3px">${LabMap.esc(e.label)}</text>`;
            }
        }
        el.innerHTML = `${svg}</svg>`;

        for (const g of groups) {
            const bs = g.nodes.map((id) => box.get(id)).filter((b): b is {x: number; y: number; w: number; h: number} => b !== undefined);

            if (!bs.length) {
                continue;
            }

            const x0 = Math.min(...bs.map((b) => b.x)) - 6, y0 = Math.min(...bs.map((b) => b.y)) - 12;
            const x1 = Math.max(...bs.map((b) => b.x + b.w)) + 6, y1 = Math.max(...bs.map((b) => b.y + b.h)) + 6;
            const f = document.createElement('div');

            f.className = 'lab-fgroup';
            f.style.cssText = `left:${x0}px;top:${y0}px;width:${x1 - x0}px;height:${y1 - y0}px`;
            f.innerHTML = `<span>${LabMap.esc(g.label)}</span>`;
            el.appendChild(f);
        }
        for (const n of nodes) {
            const b = box.get(n.id)!;
            const d = document.createElement('div');

            d.className = `lab-fnode${n.dashed ? ' lab-dashed' : ''}`;
            d.style.cssText = `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px;${n.color ? `--lab-svc:${n.color}` : ''}`;
            d.dataset.labService = `${n.ref ?? n.id} ${n.title} ${n.url ?? ''}`;
            d.dataset.labServiceId = n.ref ?? n.id;
            if (n.tag) {
                d.title = n.tag;
            }
            d.innerHTML = `<div class="lab-app-head"><div class="lab-svc-tile" style="width:18px;height:18px;border-radius:5px">${LabIcons.svg(n.icon, 11)}</div>
                <div><b>${LabMap.esc(n.title)}</b>${n.sub ? `<em>${LabMap.esc(n.sub)}</em>` : ''}</div></div>
                ${n.url ? `<span class="lab-url">${LabMap.esc(n.url)}</span>` : ''}`;
            el.appendChild(d);
        }

        return el;
    }

    /** Box per flow node: columns share the width, rows 58 px high with 40 px gaps. */
    public static flowBoxes(nodes: readonly LabFlowNode[], width: number, gapX = 40, h = 46, gapY = 40): Map<string, {x: number; y: number; w: number; h: number}> {
        const cols = Math.max(1, ...nodes.map((n) => n.col + 1));
        const w = (width - gapX * (cols - 1)) / cols;
        const out = new Map<string, {x: number; y: number; w: number; h: number}>();

        for (const n of nodes) {
            out.set(n.id, {x: n.col * (w + gapX), y: 14 + n.row * (h + gapY), w, h});
        }

        return out;
    }

    /** Orthogonal route between two flow boxes: straight when they share a row / column, else out of the side and down. */
    public static flowRoute(a: {x: number; y: number; w: number; h: number}, b: {x: number; y: number; w: number; h: number}): LabPoint[] {
        const ac: LabPoint = [a.x + a.w / 2, a.y + a.h / 2], bc: LabPoint = [b.x + b.w / 2, b.y + b.h / 2];

        if (Math.abs(ac[1] - bc[1]) < 1) {
            const right = bc[0] > ac[0];

            return [[right ? a.x + a.w : a.x, ac[1]], [right ? b.x - 2 : b.x + b.w + 2, bc[1]]];
        }
        if (Math.abs(ac[0] - bc[0]) < 1) {
            const down = bc[1] > ac[1];

            return [[ac[0], down ? a.y + a.h : a.y], [bc[0], down ? b.y - 2 : b.y + b.h + 2]];
        }

        const down = bc[1] > ac[1];
        const x = b.x + b.w * (bc[0] > ac[0] ? 0.25 : 0.75);

        return [[ac[0] + (x > ac[0] ? 1 : -1) * Math.min(a.w / 2 - 6, 0), down ? a.y + a.h : a.y], [ac[0], (ac[1] + bc[1]) / 2], [x, (ac[1] + bc[1]) / 2], [x, down ? b.y - 2 : b.y + b.h + 2]];
    }

    private static flowLabel(pts: readonly LabPoint[]): {x: number; y: number; anchor: string} {
        let best = 0, bl = -1;

        for (let i = 1; i < pts.length; i++) {
            const l = Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);

            if (l > bl) {
                bl = l;
                best = i;
            }
        }

        const a = pts[best - 1]!, b = pts[best]!;

        return Math.abs(a[1] - b[1]) < 0.5 ? {x: (a[0] + b[0]) / 2, y: a[1] - 5, anchor: 'middle'} : {x: a[0] + 5, y: (a[1] + b[1]) / 2 + 3, anchor: 'start'};
    }

    // ── layout ──

    private measureAndPlace(): void {
        const nodes = this.data.nodes;
        const fixed = new Map<string, number>();

        for (const n of nodes) {
            if (n.tier !== undefined) {
                fixed.set(n.id, n.tier);
            }
        }

        const tiers = LabLayout.tiers(nodes.map((n) => n.id), this.data.links, fixed);
        const boxes: LabBox[] = [];
        const portBoxes: LabPortBox[] = [];

        for (const n of nodes) {
            const el = this.cards.get(n.id)!;
            const w = el.offsetWidth || n.width || (n.kind === 'cloud' ? 220 : 240), h = el.offsetHeight || (n.kind === 'cloud' ? 96 : 120);

            boxes.push({id: n.id, w, h, tier: tiers.get(n.id) ?? 0});
            (n.ports ?? []).forEach((p, i) => {
                const pe = this.ports.get(LabMap.portKey(n.id, p.id));
                const pb = pe?.querySelector<HTMLElement>('.lab-port-box');
                const off = pb ? LabMap.offsetIn(pb, el) : null;

                if (pb && off && pb.offsetWidth > 0) {
                    portBoxes.push({node: n.id, port: p.id, x: off.x + pb.offsetWidth / 2, top: off.y, bottom: off.y + pb.offsetHeight});
                } else {
                    portBoxes.push({node: n.id, port: p.id, x: w - 20 - ((n.ports!.length - 1 - i) * 36), top: 30, bottom: 52});
                }
            });
        }

        const panels: LabPanelBox[] = (this.data.panels ?? []).map((p) => {
            const el = this.panels.get(p.id)!;

            return {id: p.id, side: p.side, w: el.offsetWidth || p.width || 340, h: el.offsetHeight || 160};
        });
        const titleH = this.titleEl ? 56 : 0;

        this.result = LabLayout.layout(boxes, portBoxes, this.data.links, panels, {...this.opts.layout, top: titleH + 14});

        for (const [id, r] of this.result.nodes) {
            const el = this.cards.get(id)!;

            el.style.left = `${r.x}px`;
            el.style.top = `${r.y}px`;
        }
        for (const [id, r] of this.result.panels) {
            const el = this.panels.get(id)!;

            el.style.left = `${r.x}px`;
            el.style.top = `${r.y}px`;
        }
        if (this.titleEl) {
            this.titleEl.style.left = `${this.result.bounds.minX}px`;
            this.titleEl.style.top = '0px';
            this.result.bounds.minY = Math.min(this.result.bounds.minY, 0);
        }

        const b = this.result.bounds;

        this.svg.setAttribute('width', String(Math.max(1, b.maxX)));
        this.svg.setAttribute('height', String(Math.max(1, b.maxY)));
        this.drawLinks();
        if (this.userMoved) {
            this.applyCamera();
        } else {
            this.fit(0);
        }
        this.events.emit('layout', {width: b.maxX - b.minX, height: b.maxY - b.minY});
    }

    private drawLinks(): void {
        this.svg.innerHTML = '';
        this.linkEls.clear();
        for (const l of this.data.links) {
            this.drawLink(l.id);
        }
        this.drawBonds();
    }

    private drawLink(id: string): void {
        const l = this.data.links.find((x) => x.id === id);
        const pts = this.result?.routes.get(id);

        if (l === undefined || pts === undefined) {
            return;
        }

        const ns = 'http://www.w3.org/2000/svg';
        const old = this.linkEls.get(id);
        const g = document.createElementNS(ns, 'g');
        const st = this.linkState.get(id) ?? {};
        const speed = st.speed ?? l.speed;
        const net = l.network === undefined ? undefined : this.networks.get(l.network);
        const kind = l.kind ?? 'cable';
        const color = kind === 'wan' ? (net?.color ?? 'var(--lab-alert)') : kind === 'vpn' ? 'var(--lab-muted)' : kind === 'console' ? 'var(--lab-faint)' : (net?.color ?? 'var(--lab-edge)');
        const w = kind === 'console' ? 1.2 : kind === 'vpn' ? 1.4 : LabLayout.width(speed);
        const dash = kind === 'vpn' ? '3 4' : kind === 'console' ? '1 3' : kind === 'wireless' ? '6 3' : '';
        const d = LabLayout.path(pts, 9);

        g.setAttribute('class', 'lab-link');
        g.dataset.labLink = id;
        if (st.state) {
            g.dataset.labState = st.state;
        }
        g.innerHTML = `<path d="${d}" fill="none" stroke="var(--lab-bg)" stroke-width="${w + 3}" stroke-linejoin="round"/>
            <path class="lab-line" d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round" ${dash ? `stroke-dasharray="${dash}"` : ''}/>
            <path class="lab-hit" d="${d}" fill="none" stroke="transparent" stroke-width="${Math.max(10, w + 8)}"/>`;

        const label = st.note ?? l.label ?? (st.speed !== undefined && st.speed !== l.speed ? LabLayout.speedLabel(st.speed) : undefined);
        const at = LabLayout.labelAt(pts);

        if (label && at) {
            g.insertAdjacentHTML('beforeend', `<text class="lab-link-label" x="${at.x + w / 2 + 5}" y="${at.y + 3}">${LabMap.esc(label)}</text>`);
        }
        if (st.traffic !== undefined && st.traffic > 0 && kind !== 'console') {
            const len = LabLayout.polylineLength(pts);
            const n = Math.max(1, Math.min(5, Math.ceil(st.traffic / 250)));
            const pxs = 50 + 150 * Math.min(1, st.traffic / 1500);
            const dur = Math.max(0.6, len / pxs);
            const back = this.result?.flipped.get(id) === true;

            for (let k = 0; k < n; k++) {
                g.insertAdjacentHTML('beforeend', `<circle r="${Math.max(1.8, w * 0.55)}" fill="${color}" opacity=".95"><animateMotion dur="${dur.toFixed(2)}s" repeatCount="indefinite"
                    begin="${(-(dur * k) / n).toFixed(2)}s" path="${d}" ${back ? 'keyPoints="1;0" keyTimes="0;1" calcMode="linear"' : ''}/></circle>`);
            }
        }
        if (old) {
            old.replaceWith(g);
        } else {
            this.svg.appendChild(g);
        }
        this.linkEls.set(id, g);
        this.paintFocus(null);
    }

    private drawBonds(): void {
        const bonds = new Map<string, LabLink[]>();

        for (const l of this.data.links) {
            if (l.bond !== undefined) {
                bonds.set(l.bond, [...(bonds.get(l.bond) ?? []), l]);
            }
        }
        for (const [id, ls] of bonds) {
            const at = ls.map((l) => this.result?.routes.get(l.id)).filter((p): p is LabPoint[] => p !== undefined).map((p) => LabLayout.labelAt(p, 'longest')).filter((p) => p !== null);

            if (!at.length) {
                continue;
            }

            const x0 = Math.min(...at.map((p) => p!.x)), x1 = Math.max(...at.map((p) => p!.x));
            const cy = at.reduce((s, p) => s + p!.y, 0) / at.length;
            const label = ls.find((l) => l.bondLabel)?.bondLabel ?? '';
            const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');

            g.setAttribute('class', 'lab-link lab-bond-group');
            g.dataset.labBond = id;
            g.innerHTML = `<ellipse class="lab-bond" cx="${(x0 + x1) / 2}" cy="${cy}" rx="${(x1 - x0) / 2 + 16}" ry="8"/>
                ${label ? `<text class="lab-bond-label" x="${x1 + 24}" y="${cy + 3}">${LabMap.esc(label)}</text>` : ''}`;
            this.svg.appendChild(g);
        }
    }

    // ── focus / hover ──

    private paintFocus(hover: LabHit | null): void {
        const on = new Set<string>();
        let active = false;

        const addLink = (id: string): void => {
            const l = this.data.links.find((x) => x.id === id);

            if (l === undefined) {
                return;
            }
            on.add(`link:${id}`);
            on.add(`node:${l.from.node}`);
            on.add(`node:${l.to.node}`);
            if (l.from.port) {
                on.add(`port:${LabMap.portKey(l.from.node, l.from.port)}`);
            }
            if (l.to.port) {
                on.add(`port:${LabMap.portKey(l.to.node, l.to.port)}`);
            }
        };

        if (hover !== null) {
            active = true;
            if (hover.kind === 'node') {
                on.add(`node:${hover.node}`);
                this.linksOf(hover.node).forEach(addLink);
            } else if (hover.kind === 'port') {
                on.add(`node:${hover.node}`);
                on.add(`port:${LabMap.portKey(hover.node, hover.port)}`);
                hover.links.forEach(addLink);
            } else if (hover.kind === 'link') {
                addLink(hover.link);
            } else if (hover.kind === 'row' && hover.ref !== null) {
                this.refTargets(hover.ref, on, addLink);
                on.add(`row:${hover.panel}:${hover.index}`);
            } else {
                active = false;
            }
        } else if (this.network !== null) {
            active = true;
            this.refTargets(`net:${this.network}`, on, addLink);
        } else if (this.highlighted !== null) {
            active = true;
            for (const id of this.highlighted) {
                if (this.cards.has(id)) {
                    on.add(`node:${id}`);
                } else if (this.data.links.some((l) => l.id === id)) {
                    addLink(id);
                } else if (id.includes(':')) {
                    const [n, p] = id.split(':');

                    on.add(`node:${n}`);
                    on.add(`port:${LabMap.portKey(n!, p!)}`);
                    this.linksOf(n!, p).forEach(addLink);
                } else {
                    this.refTargets(id, on, addLink);
                }
            }
        }

        this.element.classList.toggle('lab-focus', active);
        this.cards.forEach((el, id) => el.classList.toggle('lab-on', on.has(`node:${id}`)));
        this.ports.forEach((el, key) => el.classList.toggle('lab-on', on.has(`port:${key}`)));
        this.linkEls.forEach((el, id) => el.classList.toggle('lab-on', on.has(`link:${id}`)));
        this.svg.querySelectorAll<SVGGElement>('.lab-bond-group').forEach((el) => el.classList.toggle('lab-on', !active));
        this.stage.querySelectorAll<HTMLElement>('.lab-trow').forEach((el) => {
            const panel = el.closest<HTMLElement>('[data-lab-panel]')?.dataset.labPanel;

            el.classList.toggle('lab-on', on.has(`row:${panel}:${el.dataset.labRow}`) || (el.dataset.labRef !== undefined && on.has(`ref:${el.dataset.labRef}`)));
        });
    }

    /** What a panel row's `ref` points at: 'net:<id>', a node id, a link id or a service id. */
    private refTargets(ref: string, on: Set<string>, addLink: (id: string) => void): void {
        on.add(`ref:${ref}`);
        if (ref.startsWith('net:')) {
            const net = ref.slice(4);

            for (const l of this.data.links) {
                if (l.network === net) {
                    addLink(l.id);
                }
            }
            for (const n of this.data.nodes) {
                for (const p of n.ports ?? []) {
                    if (p.network === net || p.networks?.includes(net)) {
                        on.add(`port:${LabMap.portKey(n.id, p.id)}`);
                        on.add(`node:${n.id}`);
                    }
                }
            }

            return;
        }
        if (this.cards.has(ref)) {
            on.add(`node:${ref}`);
            this.linksOf(ref).forEach(addLink);

            return;
        }
        if (this.data.links.some((l) => l.id === ref)) {
            addLink(ref);

            return;
        }
        this.stage.querySelectorAll<HTMLElement>('[data-lab-service-id]').forEach((el) => {
            if (el.dataset.labServiceId === ref && el.dataset.labServiceNode) {
                on.add(`node:${el.dataset.labServiceNode}`);
            }
        });
    }

    private hitAt(target: EventTarget | null): LabHit | null {
        const el = target instanceof Element ? target : null;

        if (el === null) {
            return null;
        }

        const port = el.closest<HTMLElement>('[data-lab-port]');

        if (port) {
            const node = port.dataset.labPortNode!, id = port.dataset.labPort!;

            return {kind: 'port', node, port: id, links: this.linksOf(node, id)};
        }

        const link = el.closest<SVGGElement>('[data-lab-link]');

        if (link) {
            return {kind: 'link', link: link.dataset.labLink!};
        }

        const svc = el.closest<HTMLElement>('[data-lab-service-id]');

        if (svc) {
            return {kind: 'service', node: svc.dataset.labServiceNode ?? null, service: svc.dataset.labServiceId!};
        }

        const row = el.closest<HTMLElement>('.lab-trow');

        if (row) {
            return {kind: 'row', panel: row.closest<HTMLElement>('[data-lab-panel]')?.dataset.labPanel ?? '', index: Number(row.dataset.labRow), ref: row.dataset.labRef ?? null};
        }

        const card = el.closest<HTMLElement>('[data-lab-node]');

        return card ? {kind: 'node', node: card.dataset.labNode!} : null;
    }

    private tipText(hit: LabHit): string {
        if (typeof this.opts.tooltip === 'function') {
            return this.opts.tooltip(hit);
        }
        if (this.opts.tooltip === false) {
            return '';
        }

        const nodeName = (id: string): string => this.data.nodes.find((n) => n.id === id)?.title ?? id;
        const linkText = (id: string): string => {
            const l = this.data.links.find((x) => x.id === id)!;
            const st = this.linkState.get(id) ?? {};
            const net = l.network === undefined ? undefined : this.networks.get(l.network);
            const end = (e: {node: string; port?: string}): string => {
                const p = this.data.nodes.find((n) => n.id === e.node)?.ports?.find((x) => x.id === e.port);

                return `${nodeName(e.node)}${p ? ` ${p.label ?? p.id}` : ''}`;
            };
            const speed = st.speed ?? l.speed;
            const bits = [speed !== undefined ? LabLayout.speedLabel(speed) : '', net ? `${net.vlan !== undefined ? `VLAN ${net.vlan} ` : ''}${net.label}` : '',
                l.kind && l.kind !== 'cable' ? l.kind : '', st.traffic ? `${Math.round(st.traffic)} Mbit/s now` : ''].filter(Boolean);

            return `${end(l.from)} ↔ ${end(l.to)}\n${bits.join(' · ')}${st.note ? `\n${st.note}` : ''}${l.speed !== undefined && st.speed !== undefined && st.speed < l.speed
                ? `\nnegotiated ${LabLayout.speedLabel(st.speed)} of ${LabLayout.speedLabel(l.speed)}` : ''}`;
        };

        switch (hit.kind) {
            case 'link':
                return linkText(hit.link);
            case 'port': {
                const p = this.data.nodes.find((n) => n.id === hit.node)?.ports?.find((x) => x.id === hit.port);
                const st = this.portState.get(LabMap.portKey(hit.node, hit.port));
                const head = `${nodeName(hit.node)} · port ${p?.label ?? hit.port}${p?.name ? ` (${p.name})` : ''}${p?.flag ? ` · ${p.flag}` : ''}`;

                return `${head}${hit.links.length ? `\n${hit.links.map(linkText).join('\n')}` : '\nnot connected'}${st?.note ? `\n${st.note}` : ''}`;
            }
            case 'node': {
                const n = this.data.nodes.find((x) => x.id === hit.node);

                return n ? [n.title + (n.role ? ` · ${n.role}` : ''), n.model, [n.ip, n.host].filter(Boolean).join(' · '), n.os].filter(Boolean).join('\n') : '';
            }
            default:
                return '';
        }
    }

    // ── input ──

    private bindInput(): void {
        const root = this.element;

        root.addEventListener('keydown', this.onKey);
        root.addEventListener('pointerover', (e) => this.hover(e));
        root.addEventListener('pointermove', (e) => {
            if (this.drag !== null) {
                const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;

                if (!this.drag.moved && Math.hypot(dx, dy) > 3) {
                    this.drag.moved = true;
                    root.classList.add('lab-panning');
                    try {
                        root.setPointerCapture(this.drag.id);
                    } catch {
                        // ignore (synthetic events)
                    }
                }
                if (this.drag.moved) {
                    this.camera.panBy(dx, dy);
                    this.drag.x = e.clientX;
                    this.drag.y = e.clientY;
                    this.userMoved = true;
                    this.applyCamera();
                }

                return;
            }
            this.moveTip(e);
        });
        root.addEventListener('pointerleave', () => {
            this.setHover(null, 0, 0);
        });
        root.addEventListener('pointerdown', (e) => {
            if (!this.opts.panZoom || e.button !== 0) {
                return;
            }
            this.drag = {x: e.clientX, y: e.clientY, id: e.pointerId, moved: false};
        });
        const end = (e: PointerEvent): void => {
            const d = this.drag;

            this.drag = null;
            root.classList.remove('lab-panning');
            if (d === null || d.moved) {
                return;
            }
            this.click(e);
        };

        root.addEventListener('pointerup', end);
        root.addEventListener('pointercancel', () => {
            this.drag = null;
            root.classList.remove('lab-panning');
        });
        root.addEventListener('wheel', (e) => {
            if (!this.opts.panZoom) {
                return;
            }
            e.preventDefault();
            const r = root.getBoundingClientRect();

            this.camera.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016)));
            this.userMoved = true;
            this.applyCamera();
        }, {passive: false});
        root.addEventListener('dblclick', (e) => {
            if (this.opts.panZoom && this.hitAt(e.target) === null) {
                this.fit(400);
            }
        });
    }

    private hover(e: PointerEvent): void {
        if (this.drag?.moved) {
            return;
        }

        const hit = this.hitAt(e.target);
        const key = hit === null ? null : JSON.stringify(hit);

        if (key === this.hoverKey) {
            return;
        }
        this.hoverKey = key;

        const r = this.element.getBoundingClientRect();

        this.setHover(hit, e.clientX - r.left, e.clientY - r.top);
    }

    private setHover(hit: LabHit | null, x: number, y: number): void {
        if (hit === null) {
            this.hoverKey = null;
        }
        this.paintFocus(hit !== null && (hit.kind === 'service') ? null : hit);
        this.events.emit('nodeHover', hit?.kind === 'node' ? {id: hit.node, x, y} : null);
        this.events.emit('portHover', hit?.kind === 'port' ? {node: hit.node, port: hit.port, links: hit.links, x, y} : null);
        this.events.emit('linkHover', hit?.kind === 'link' ? {id: hit.link, x, y} : null);
        this.events.emit('rowHover', hit?.kind === 'row' ? {panel: hit.panel, index: hit.index, ref: hit.ref} : null);

        const text = hit === null ? '' : this.tipText(hit);

        this.tip.style.display = text ? 'block' : 'none';
        this.tip.textContent = text;
        this.placeTip(x, y);
    }

    private moveTip(e: PointerEvent): void {
        if (this.tip.style.display !== 'block') {
            return;
        }

        const r = this.element.getBoundingClientRect();

        this.placeTip(e.clientX - r.left, e.clientY - r.top);
    }

    private placeTip(x: number, y: number): void {
        const w = this.element.clientWidth || 800;

        this.tip.style.left = `${Math.min(x + 14, w - 290)}px`;
        this.tip.style.top = `${y + 16}px`;
    }

    private click(e: PointerEvent): void {
        const hit = this.hitAt(e.target);

        if (hit === null) {
            this.select(null);

            return;
        }
        if (hit.kind === 'link') {
            this.events.emit('linkClick', {id: hit.link, link: LabMap.copy(this.data.links.find((l) => l.id === hit.link)!)});

            return;
        }
        if (hit.kind === 'service') {
            this.events.emit('serviceClick', {node: hit.node, service: hit.service});
        }

        const node = hit.kind === 'node' || hit.kind === 'port' ? hit.node : hit.kind === 'service' ? hit.node : null;

        if (node !== null) {
            this.select(node);
            this.events.emit('nodeClick', {id: node, node: LabMap.copy(this.data.nodes.find((n) => n.id === node)!)});
        }
    }

    // ── camera ──

    private move(state: CameraState, ms: number): void {
        if (ms <= 0 || typeof requestAnimationFrame === 'undefined') {
            this.camera.setState(state);
            this.applyCamera();

            return;
        }
        this.camera.flyTo(state, ms);
        cancelAnimationFrame(this.raf);

        const tick = (now: number): void => {
            const more = this.camera.step(now);

            this.applyCamera();
            if (more && !this.destroyed) {
                this.raf = requestAnimationFrame(tick);
            }
        };

        this.raf = requestAnimationFrame(tick);
    }

    private applyCamera(): void {
        const {scale, offsetX, offsetY} = this.camera.getState();

        this.stage.style.transform = `translate(${offsetX}px, ${offsetY}px) scale(${scale})`;
        this.events.emit('viewChange', {scale, offsetX, offsetY});
    }

    // ── helpers ──

    private static portKey(node: string, port: string): string {
        return `${node}\u0000${port}`;
    }

    private static offsetIn(el: HTMLElement, ancestor: HTMLElement): {x: number; y: number} | null {
        let x = 0, y = 0;
        let cur: HTMLElement | null = el;

        while (cur !== null && cur !== ancestor) {
            x += cur.offsetLeft;
            y += cur.offsetTop;
            cur = (cur.offsetParent ?? null) as HTMLElement | null;
        }

        return cur === ancestor ? {x, y} : null;
    }

    private static findPool(sections: readonly LabSection[], name: string): LabPool | undefined {
        for (const s of sections) {
            if (s.kind === 'pools') {
                const p = s.items.find((x) => x.name === name);

                if (p) {
                    return p;
                }
            } else if (s.kind === 'row' || s.kind === 'stack') {
                const p = LabMap.findPool(s.sections, name);

                if (p) {
                    return p;
                }
            } else if (s.kind === 'cards') {
                for (const c of s.items) {
                    const p = LabMap.findPool(c.sections ?? [], name);

                    if (p) {
                        return p;
                    }
                }
            }
        }

        return undefined;
    }

    private static num(v: number): string {
        return v >= 100 || Number.isInteger(v) ? String(Math.round(v)) : v.toFixed(1);
    }

    private static esc(s: string): string {
        return s.replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]!));
    }

    private static copy<T>(v: T): T {
        return JSON.parse(JSON.stringify(v)) as T;
    }
}
