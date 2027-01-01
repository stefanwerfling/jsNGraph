import { EventEmitter } from '../util/EventEmitter';
import { Camera, CameraState } from '../view/Camera';
import { PanelDeviceBox, PanelLayout, PanelLayoutOptions, PanelLayoutResult, PanelModuleBox, PanelPoint } from './PanelLayout';
import { PanelNet } from './PanelNet';
import type {
    PanelChannelState, PanelData, PanelDevice, PanelDeviceState, PanelModule, PanelWire, PanelWireKind, PanelWireState
} from './PanelTypes';

export interface PanelBoardColors {
    background: string;
    enclosure: string;
    enclosureEdge: string;
    duct: string;
    ductEdge: string;
    rail: string;
    module: string;
    moduleEdge: string;
    strip: string;
    screw: string;
    plate: string;
    ink: string;
    muted: string;
    ledOff: string;
    ledOn: string;
    card: string;
    cardEdge: string;
    text: string;
    accent: string;
    light: string;
    fault: string;
}

export interface PanelBoardOptions extends PanelLayoutOptions {
    data?: PanelData;
    colors?: Partial<PanelBoardColors>;
    /** Clicking a wire highlights its whole net (default true). */
    trace?: boolean;
    /** Tooltip on hover (default true). */
    tooltip?: boolean;
    /** Screen padding for the fit (default 20). */
    padding?: number;
    minScale?: number;
    maxScale?: number;
}

export type PanelHit = {kind: 'wire' | 'module' | 'device'; id: string} | null;

export interface PanelBoardEvents extends Record<string, unknown> {
    wireClick: {id: string; wire: PanelWire};
    moduleClick: {id: string};
    deviceClick: {id: string};
    /** A device was pressed (down true) or released (down false) — buttons. */
    devicePress: {id: string; down: boolean};
    hover: {hit: PanelHit};
    /** Wires lit by a click on a wire (its net). */
    trace: {wire: string; wires: string[]};
    backgroundClick: Record<string, never>;
    viewChange: CameraState;
}

interface Pulse {
    wire: string;
    el: SVGCircleElement;
    start: number;
    duration: number;
    reverse: boolean;
    resolve: (() => void) | null;
}

/**
 * A lighting / control panel as a wiring diagram: an enclosure with DIN
 * rails, modules (breakers, power supply, controller, input, relay and
 * dimmer modules, terminal blocks) with their screw terminals and status
 * LEDs, wire ducts, field devices left and right (wall buttons, lamps, LED
 * strips) and every conductor routed through the ducts in its colour
 * (`PanelLayout`). SVG on a pan/zoom camera; drag pans, wheel zooms,
 * double-click fits. Display only — the host runs the logic (e.g.
 * `LightingController`) and shows it with `setChannel` (LEDs), `setDevice`
 * (lamp light, pressed buttons), `setWire` (active / broken) and `pulse`
 * (a dot running along wires one after another). Pressing a device emits
 * `devicePress` down / up; clicking a wire traces its net.
 */
export class PanelBoard {

    public static readonly DARK: Readonly<PanelBoardColors> = Object.freeze({
        background: 'transparent',
        enclosure: '#1a1f29',
        enclosureEdge: '#323a4a',
        duct: '#262c38',
        ductEdge: '#3a4354',
        rail: '#7d8696',
        module: '#dfe3e8',
        moduleEdge: '#aab1bc',
        strip: '#c3c9d1',
        screw: '#8a929d',
        plate: '#f6f7f9',
        ink: '#1f2530',
        muted: '#5c6675',
        ledOff: '#4d545e',
        ledOn: '#58f08a',
        card: '#151a24',
        cardEdge: '#2c3443',
        text: '#e7ecf4',
        accent: '#5fd3ff',
        light: '#ffd27a',
        fault: '#ff4d5e'
    });

    private static readonly NS = 'http://www.w3.org/2000/svg';
    private static styleInjected = false;

    private readonly root: HTMLDivElement;
    private readonly svg: SVGSVGElement;
    private readonly world: SVGGElement;
    private readonly layers: Record<'back' | 'modules' | 'wires' | 'devices' | 'front', SVGGElement>;
    private readonly tip: HTMLDivElement;
    private readonly events = new EventEmitter<PanelBoardEvents>();
    private readonly camera: Camera;
    private readonly observer: ResizeObserver;
    private readonly layoutOptions: PanelLayoutOptions;
    private readonly colors: PanelBoardColors;
    private readonly traceOnClick: boolean;
    private readonly showTip: boolean;
    private readonly padding: number;
    private data: PanelData = {modules: [], devices: [], wires: [], kinds: []};
    private layout: PanelLayoutResult | null = null;
    private panelNet: PanelNet | null = null;
    private readonly wireEls = new Map<string, SVGGElement>();
    private readonly moduleEls = new Map<string, SVGGElement>();
    private readonly deviceEls = new Map<string, SVGGElement>();
    private readonly ledEls = new Map<string, SVGCircleElement>();
    private readonly channelState = new Map<string, PanelChannelState>();
    private readonly deviceState = new Map<string, PanelDeviceState>();
    private readonly wireState = new Map<string, PanelWireState>();
    private readonly hiddenKinds = new Set<string>();
    private lit: Set<string> | null = null;
    private pulses: Pulse[] = [];
    private raf = 0;
    private flying = false;
    private userMoved = false;
    private width = 0;
    private height = 0;
    private press: {x: number; y: number; id: number; moved: boolean; device: string | null} | null = null;
    private hover: PanelHit = null;

    public constructor(container: HTMLElement, options: PanelBoardOptions = {}) {
        PanelBoard.injectStyle();
        this.colors = {...PanelBoard.DARK, ...(options.colors ?? {})};
        this.layoutOptions = {unit: options.unit, moduleHeight: options.moduleHeight, lane: options.lane, minDuct: options.minDuct,
            deviceWidth: options.deviceWidth, deviceGap: options.deviceGap};
        this.traceOnClick = options.trace ?? true;
        this.showTip = options.tooltip ?? true;
        this.padding = options.padding ?? 20;
        this.camera = new Camera(options.minScale ?? 0.2, options.maxScale ?? 5);

        this.root = document.createElement('div');
        this.root.className = 'pb-root';
        this.root.style.cssText = `position:relative;width:100%;height:100%;overflow:hidden;touch-action:none;user-select:none;background:${this.colors.background}`;
        this.svg = document.createElementNS(PanelBoard.NS, 'svg');
        this.svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
        this.world = this.el('g', {}, this.svg);
        this.layers = {
            back: this.el('g', {}, this.world),
            modules: this.el('g', {}, this.world),
            wires: this.el('g', {}, this.world),
            devices: this.el('g', {}, this.world),
            front: this.el('g', {'pointer-events': 'none'}, this.world)
        };
        this.root.appendChild(this.svg);
        this.tip = document.createElement('div');
        this.tip.className = 'pb-tip';
        this.root.appendChild(this.tip);
        container.appendChild(this.root);

        this.svg.addEventListener('pointerdown', this.onDown);
        this.svg.addEventListener('pointermove', this.onMove);
        this.svg.addEventListener('pointerup', this.onUp);
        this.svg.addEventListener('pointercancel', this.onUp);
        this.svg.addEventListener('pointerleave', this.onLeave);
        this.svg.addEventListener('wheel', this.onWheel, {passive: false});
        this.svg.addEventListener('dblclick', this.onDbl);
        this.observer = new ResizeObserver(() => this.resize());
        this.observer.observe(this.root);

        if (options.data !== undefined) {
            this.setData(options.data);
        }
        this.resize();
    }

    public get element(): HTMLDivElement {
        return this.root;
    }

    public on<K extends keyof PanelBoardEvents>(event: K, listener: (payload: PanelBoardEvents[K]) => void): this {
        this.events.on(event, listener);

        return this;
    }

    public off<K extends keyof PanelBoardEvents>(event: K, listener: (payload: PanelBoardEvents[K]) => void): this {
        this.events.off(event, listener);

        return this;
    }

    /** New panel (copied); states of ids that still exist are kept. */
    public setData(data: Readonly<PanelData>): this {
        this.data = PanelBoard.copy(data);
        this.layout = PanelLayout.place(this.data, this.layoutOptions);
        this.panelNet = new PanelNet(this.data);
        this.build();
        if (!this.userMoved) {
            this.fitNow();
        }

        return this;
    }

    public getData(): PanelData {
        return PanelBoard.copy(this.data);
    }

    /** The computed geometry (read-only). */
    public getLayout(): Readonly<PanelLayoutResult> | null {
        return this.layout;
    }

    /** Connectivity of the current panel (without broken wires). */
    public net(): PanelNet {
        const broken = [...this.wireState.entries()].filter(([, s]) => s.broken === true).map(([id]) => id);

        return new PanelNet(this.data, {broken});
    }

    public getKinds(): PanelWireKind[] {
        return this.data.kinds.map((k) => ({...k}));
    }

    /** Status LED `channel` of a module. */
    public setChannel(moduleId: string, channel: string, state: PanelChannelState): this {
        const key = `${moduleId}:${channel}`;
        this.channelState.set(key, {...state});
        this.paintLed(key);

        return this;
    }

    /** Lamp light, pressed button, fault mark of a field device (merged into its state). */
    public setDevice(id: string, state: PanelDeviceState): this {
        this.deviceState.set(id, {...(this.deviceState.get(id) ?? {}), ...state});
        this.paintDevice(id);

        return this;
    }

    /** Active / broken wire (merged into its state). */
    public setWire(id: string, state: PanelWireState): this {
        this.wireState.set(id, {...(this.wireState.get(id) ?? {}), ...state});
        this.paintWire(id);

        return this;
    }

    public getWireState(id: string): PanelWireState {
        return {...(this.wireState.get(id) ?? {})};
    }

    /** Clears every LED, device and wire state. */
    public clearStates(): this {
        this.channelState.clear();
        this.deviceState.clear();
        this.wireState.clear();
        for (const key of this.ledEls.keys()) {
            this.paintLed(key);
        }
        for (const id of this.deviceEls.keys()) {
            this.paintDevice(id);
        }
        for (const id of this.wireEls.keys()) {
            this.paintWire(id);
        }

        return this;
    }

    /**
     * Run a dot along wires — one after another (`sequential`, default) or
     * all at once. `reverse` runs them from `to` back to `from`. Resolves when
     * the last dot arrives. Broken wires stop a sequence there.
     */
    public pulse(wires: readonly string[], options: {color?: string; duration?: number; sequential?: boolean; reverse?: boolean[] | boolean} = {}):
        Promise<void> {
        const duration = Math.max(60, options.duration ?? 520);
        const sequential = options.sequential ?? true;
        const color = options.color ?? this.colors.accent;
        const list = wires.filter((id) => this.layout?.routes.has(id) === true);

        if (list.length === 0 || PanelBoard.reduced()) {
            return Promise.resolve();
        }

        const start = performance.now();
        const made: Pulse[] = [];
        let delay = 0;
        for (let i = 0; i < list.length; i++) {
            const wire = list[i]!;
            const el = this.el('circle', {r: 3.6, fill: color, class: 'pb-pulse', opacity: 0}, this.layers.front);
            const rev = Array.isArray(options.reverse) ? options.reverse[i] === true : options.reverse === true;
            made.push({wire, el, start: start + delay, duration, reverse: rev, resolve: null});
            if (this.wireState.get(wire)?.broken === true && sequential) {
                break;
            }
            if (sequential) {
                delay += duration;
            }
        }
        this.pulses.push(...made);
        this.kick();

        return new Promise((resolve) => {
            made[made.length - 1]!.resolve = resolve;
        });
    }

    /** Light these wire / module / device ids, dim the rest; null clears. */
    public highlight(ids: Iterable<string> | null): this {
        this.lit = ids === null ? null : new Set(ids);
        this.root.classList.toggle('pb-dim', this.lit !== null);
        for (const [id, el] of this.wireEls) {
            el.classList.toggle('pb-lit', this.lit?.has(id) === true);
        }
        for (const [id, el] of this.moduleEls) {
            el.classList.toggle('pb-lit', this.lit?.has(id) === true);
        }
        for (const [id, el] of this.deviceEls) {
            el.classList.toggle('pb-lit', this.lit?.has(id) === true);
        }

        return this;
    }

    public getHighlight(): string[] | null {
        return this.lit === null ? null : [...this.lit];
    }

    /** Light the net of a wire or terminal reference (plus the modules / devices on it); returns the wire ids. */
    public trace(wireOrRef: string): string[] {
        const wires = this.net().wiresOf(wireOrRef);
        const owners = new Set<string>();

        for (const id of wires) {
            const w = this.data.wires.find((x) => x.id === id);
            if (w !== undefined) {
                owners.add(PanelNet.owner(w.from));
                owners.add(PanelNet.owner(w.to));
            }
        }
        this.highlight([...wires, ...owners]);

        return wires;
    }

    /** Show / hide every wire of a kind. */
    public setKindVisible(kind: string, visible: boolean): this {
        if (visible) {
            this.hiddenKinds.delete(kind);
        } else {
            this.hiddenKinds.add(kind);
        }
        for (const w of this.data.wires) {
            this.wireEls.get(w.id)?.classList.toggle('pb-hidden', this.hiddenKinds.has(w.kind));
        }

        return this;
    }

    public isKindVisible(kind: string): boolean {
        return !this.hiddenKinds.has(kind);
    }

    /** Fly to a module, device or wire. */
    public focus(id: string, scale = 1.6): this {
        const b = this.boundsOf(id);

        if (b !== null) {
            this.userMoved = true;
            const s = Math.min(scale, (this.width - 40) / Math.max(1, b.w), (this.height - 40) / Math.max(1, b.h));
            this.flyTo(this.camera.centerState(b.x + (b.w / 2), b.y + (b.h / 2), this.width, this.height, Math.max(s, this.camera.scale)), 500);
        }

        return this;
    }

    /** Back to the fitted view (auto-fit resumes). */
    public resetView(): this {
        this.userMoved = false;
        if (this.layout !== null) {
            this.flyTo(this.fitState(), 400);
        }

        return this;
    }

    public zoomBy(factor: number): this {
        if (Number.isFinite(factor) && factor > 0) {
            this.camera.zoomAt(this.width / 2, this.height / 2, factor);
            this.userMoved = true;
            this.applyCamera();
        }

        return this;
    }

    public getViewport(): CameraState {
        return this.camera.getState();
    }

    /** Screen position of a terminal reference (e.g. for a callout). */
    public terminalPoint(ref: string): PanelPoint | null {
        const p = this.terminalOf(ref);

        return p === null ? null : this.camera.toScreen(p.x, p.y);
    }

    public destroy(): void {
        cancelAnimationFrame(this.raf);
        this.observer.disconnect();
        this.events.clear();
        this.root.remove();
    }

    // ---------------------------------------------------------------- build

    private build(): void {
        const L = this.layout!;
        const c = this.colors;
        for (const g of Object.values(this.layers)) {
            g.textContent = '';
        }
        this.wireEls.clear();
        this.moduleEls.clear();
        this.deviceEls.clear();
        this.ledEls.clear();
        this.pulses = [];

        // Enclosure, ducts, rails.
        const e = L.enclosure;
        this.el('rect', {x: e.x, y: e.y, width: e.w, height: e.h, rx: 10, fill: c.enclosure, stroke: c.enclosureEdge, 'stroke-width': 2}, this.layers.back);
        this.el('rect', {x: e.x + 5, y: e.y + 5, width: e.w - 10, height: e.h - 10, rx: 7, fill: 'none', stroke: 'rgba(255,255,255,0.04)'}, this.layers.back);
        for (const d of L.ducts) {
            const g = this.el('g', {class: 'pb-duct'}, this.layers.back);
            this.el('rect', {x: d.x, y: d.y, width: d.w, height: d.h, rx: 2, fill: c.duct, stroke: c.ductEdge}, g);
            // Comb teeth along the long edges.
            const teeth = this.el('path', {fill: 'none', stroke: c.ductEdge, 'stroke-width': 1}, g);
            let p = '';
            if (d.orientation === 'h') {
                for (let x = d.x + 6; x < d.x + d.w - 3; x += 9) {
                    p += `M${x},${d.y}v4M${x},${d.y + d.h}v-4`;
                }
            } else {
                for (let y = d.y + 6; y < d.y + d.h - 3; y += 9) {
                    p += `M${d.x},${y}h4M${d.x + d.w},${y}h-4`;
                }
            }
            teeth.setAttribute('d', p);
        }
        for (const r of L.rails) {
            this.el('rect', {x: r.x, y: r.y, width: r.w, height: r.h, rx: 2, fill: c.rail, opacity: 0.55}, this.layers.back);
            this.el('path', {d: `M${r.x},${r.y + 4}h${r.w}M${r.x},${r.y + r.h - 4}h${r.w}`, stroke: 'rgba(0,0,0,0.35)', 'stroke-width': 1}, this.layers.back);
        }

        for (const m of this.data.modules) {
            const box = L.modules.get(m.id);
            if (box !== undefined) {
                this.buildModule(m, box);
            }
        }
        for (const w of this.data.wires) {
            const pts = L.routes.get(w.id);
            if (pts !== undefined) {
                this.buildWire(w, pts);
            }
        }
        for (const d of this.data.devices) {
            const box = L.devices.get(d.id);
            if (box !== undefined) {
                this.buildDevice(d, box);
            }
        }
        for (const key of this.ledEls.keys()) {
            this.paintLed(key);
        }
        for (const id of this.deviceEls.keys()) {
            this.paintDevice(id);
        }
        for (const id of this.wireEls.keys()) {
            this.paintWire(id);
        }
        this.highlight(this.lit);
    }

    private buildModule(m: PanelModule, b: PanelModuleBox): void {
        const c = this.colors;
        const g = this.el('g', {class: 'pb-module', 'data-id': m.id}, this.layers.modules);
        this.moduleEls.set(m.id, g);
        const kind = m.kind ?? 'generic';
        const S = 26;

        this.el('rect', {x: b.x, y: b.y, width: b.w, height: b.h, rx: 3, fill: c.module, stroke: c.moduleEdge}, g);
        this.el('rect', {x: b.x + 1, y: b.y + 1, width: b.w - 2, height: S, rx: 2, fill: c.strip}, g);
        this.el('rect', {x: b.x + 1, y: b.y + b.h - S - 1, width: b.w - 2, height: S, rx: 2, fill: c.strip}, g);

        for (const side of ['top', 'bottom'] as const) {
            for (const name of m[side] ?? []) {
                const t = b.terminals.get(name);
                if (t === undefined) {
                    continue;
                }
                this.el('circle', {cx: t.x, cy: t.y, r: 4.3, fill: c.screw, stroke: 'rgba(0,0,0,0.35)'}, g);
                this.el('path', {d: `M${t.x - 2.6},${t.y - 1.2}l5.2,2.4`, stroke: 'rgba(0,0,0,0.55)', 'stroke-width': 1.1}, g);
                const ty = side === 'top' ? t.y + 11.5 : t.y - 7.5;
                this.text(name, t.x, ty, {size: 7, weight: 600, fill: c.muted, anchor: 'middle'}, g);
            }
        }

        const midY = b.y + (b.h / 2);
        const accent = m.color ?? ({breaker: '#5b6b82', rcd: '#5b6b82', psu: '#2f9e6d', controller: '#3a7bd5', input: '#8a6cd8', relay: '#d9822b',
            dimmer: '#c9a227', terminal: '#7d8696', generic: '#7d8696'} as Record<string, string>)[kind]!;

        if (kind === 'breaker' || kind === 'rcd') {
            this.el('rect', {x: b.x + (b.w / 2) - 7, y: midY - 14, width: 14, height: 22, rx: 2, fill: '#2a2f38'}, g);
            this.el('rect', {x: b.x + (b.w / 2) - 5, y: midY - 12, width: 10, height: 9, rx: 1.5, fill: kind === 'rcd' ? '#4b82c4' : '#e2e6eb'}, g);
            this.text(m.label, b.x + (b.w / 2), midY + 22, {size: 8.5, weight: 700, fill: c.ink, anchor: 'middle'}, g);
            if (m.sublabel !== undefined) {
                this.text(m.sublabel, b.x + (b.w / 2), midY - 20, {size: 7.5, weight: 600, fill: c.muted, anchor: 'middle'}, g);
            }
        } else {
            const plateH = 30;
            const py = midY - (m.channels !== undefined && m.channels.length > 0 ? 24 : plateH / 2);
            this.el('rect', {x: b.x + 4, y: py, width: b.w - 8, height: plateH, rx: 2, fill: c.plate}, g);
            this.el('rect', {x: b.x + 4, y: py, width: 3, height: plateH, fill: accent}, g);
            this.text(m.label, b.x + 11, py + 12.5, {size: 9.5, weight: 700, fill: c.ink}, g);
            if (m.sublabel !== undefined) {
                this.text(m.sublabel, b.x + 11, py + 24, {size: 7.5, fill: c.muted}, g);
            }
            if (kind === 'controller') {
                this.el('rect', {x: b.x + b.w - 40, y: py + 5, width: 32, height: 20, rx: 2, fill: '#10141b'}, g);
                this.text('RUN', b.x + b.w - 24, py + 18, {size: 7, weight: 700, fill: '#58f08a', anchor: 'middle'}, g);
            }
            if (kind === 'psu') {
                this.text('24V ⎓', b.x + b.w - 8, py + 12.5, {size: 8, weight: 700, fill: accent, anchor: 'end'}, g);
            }
            const chans = m.channels ?? [];
            if (chans.length > 0) {
                const step = Math.min(18, (b.w - 12) / chans.length);
                const x0 = b.x + (b.w / 2) - ((step * (chans.length - 1)) / 2);
                chans.forEach((ch, i) => {
                    const x = x0 + (i * step);
                    const led = this.el('circle', {cx: x, cy: py + plateH + 11, r: 3.3, fill: c.ledOff, class: 'pb-led'}, g);
                    this.ledEls.set(`${m.id}:${ch}`, led);
                    this.text(ch, x, py + plateH + 24, {size: 6.5, weight: 600, fill: c.muted, anchor: 'middle'}, g);
                });
            }
        }
    }

    private buildWire(w: PanelWire, pts: PanelPoint[]): void {
        const kind = this.data.kinds.find((k) => k.id === w.kind);
        const color = kind?.color ?? '#c8cfda';
        const g = this.el('g', {class: 'pb-wire', 'data-id': w.id}, this.layers.wires);
        const d = PanelLayout.path(pts, 5);
        this.wireEls.set(w.id, g);
        g.classList.toggle('pb-hidden', this.hiddenKinds.has(w.kind));

        this.el('path', {d, class: 'pb-glow', fill: 'none', stroke: color, 'stroke-width': 8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'}, g);
        this.el('path', {d, fill: 'none', stroke: 'rgba(5,8,12,0.75)', 'stroke-width': 4.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'}, g);
        this.el('path', {d, class: 'pb-core', fill: 'none', stroke: color, 'stroke-width': 2.3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
            ...(kind?.dash !== undefined ? {'stroke-dasharray': kind.dash} : {})}, g);
        if (kind?.stripe !== undefined) {
            this.el('path', {d, fill: 'none', stroke: kind.stripe, 'stroke-width': 2.3, 'stroke-dasharray': '6 6', 'stroke-linejoin': 'round'}, g);
        }
        this.el('path', {d, class: 'pb-flow', fill: 'none', stroke: '#ffffff', 'stroke-width': 1.4, 'stroke-dasharray': '2 9', 'stroke-linecap': 'round'}, g);
        // End ferrules.
        for (const p of [pts[0]!, pts[pts.length - 1]!]) {
            this.el('circle', {cx: p.x, cy: p.y, r: 2.4, fill: color, stroke: 'rgba(0,0,0,0.5)', 'stroke-width': 0.8}, g);
        }
        const mid = PanelLayout.along(pts, 0.5);
        const x = this.el('g', {class: 'pb-break', transform: `translate(${mid.x},${mid.y})`}, g);
        this.el('circle', {r: 7, fill: this.colors.enclosure, stroke: this.colors.fault, 'stroke-width': 1.6}, x);
        this.el('path', {d: 'M-3.2,-3.2L3.2,3.2M3.2,-3.2L-3.2,3.2', stroke: this.colors.fault, 'stroke-width': 1.8, 'stroke-linecap': 'round'}, x);
        this.el('path', {d, class: 'pb-hit', fill: 'none', stroke: 'transparent', 'stroke-width': 11}, g);
    }

    private buildDevice(d: PanelDevice, b: PanelDeviceBox): void {
        const c = this.colors;
        const g = this.el('g', {class: `pb-device pb-${d.kind}`, 'data-id': d.id}, this.layers.devices);
        this.deviceEls.set(d.id, g);
        const inner = d.side === 'left' ? b.x + b.w : b.x;

        this.el('rect', {class: 'pb-card', x: b.x, y: b.y, width: b.w, height: b.h, rx: 8, fill: c.card, stroke: c.cardEdge}, g);
        const gx = d.side === 'left' ? b.x + 20 : b.x + b.w - 20;
        const gy = b.y + 22;
        if (d.kind === 'button' || d.kind === 'switch') {
            this.el('rect', {x: gx - 13, y: gy - 13, width: 26, height: 26, rx: 5, fill: '#e9edf2', stroke: '#9aa3af'}, g);
            this.el('rect', {class: 'pb-rocker', x: gx - 8, y: gy - 8, width: 16, height: 16, rx: 3, fill: '#ffffff', stroke: '#b9c0ca'}, g);
        } else if (d.kind === 'strip') {
            this.el('rect', {class: 'pb-glowbar', x: gx - 14, y: gy - 9, width: 28, height: 18, rx: 9, fill: c.light, opacity: 0}, g);
            this.el('rect', {x: gx - 13, y: gy - 3, width: 26, height: 6, rx: 3, fill: '#3b4250'}, g);
            for (let i = 0; i < 5; i++) {
                this.el('circle', {class: 'pb-chip', cx: gx - 10 + (i * 5), cy: gy, r: 1.5, fill: '#6b7280'}, g);
            }
        } else if (d.kind === 'lamp') {
            this.el('circle', {class: 'pb-halo', cx: gx, cy: gy, r: 20, fill: `url(#pb-halo)`, opacity: 0}, g);
            this.el('circle', {class: 'pb-bulb', cx: gx, cy: gy - 1, r: 8, fill: '#3b4250', stroke: '#717b8c'}, g);
            this.el('path', {d: `M${gx - 4},${gy + 8}h8M${gx - 3},${gy + 11}h6`, stroke: '#717b8c', 'stroke-width': 1.6, 'stroke-linecap': 'round'}, g);
        } else {
            this.el('circle', {cx: gx, cy: gy, r: 9, fill: '#3b4250', stroke: '#717b8c'}, g);
        }
        const tx = d.side === 'left' ? b.x + 40 : b.x + 10;
        this.text(d.label, tx, b.y + 19, {size: 10.5, weight: 700, fill: c.text}, g);
        if (d.sublabel !== undefined) {
            this.text(d.sublabel, tx, b.y + 31, {size: 8.5, fill: '#8e98ab'}, g);
        }
        for (const name of d.terminals) {
            const t = b.terminals.get(name);
            if (t === undefined) {
                continue;
            }
            this.el('circle', {cx: inner, cy: t.y, r: 3.4, fill: c.screw, stroke: 'rgba(0,0,0,0.4)'}, g);
            this.text(name, d.side === 'left' ? inner - 8 : inner + 8, t.y + 3, {size: 7.5, weight: 600, fill: '#8e98ab', anchor: d.side === 'left' ? 'end' : 'start'}, g);
        }
        if (this.svg.querySelector('#pb-halo') === null) {
            const defs = this.el('defs', {}, this.svg);
            const grad = this.el('radialGradient', {id: 'pb-halo'}, defs);
            this.el('stop', {offset: '0%', 'stop-color': c.light, 'stop-opacity': 0.95}, grad);
            this.el('stop', {offset: '45%', 'stop-color': c.light, 'stop-opacity': 0.35}, grad);
            this.el('stop', {offset: '100%', 'stop-color': c.light, 'stop-opacity': 0}, grad);
        }
    }

    // ---------------------------------------------------------------- paint states

    private paintLed(key: string): void {
        const el = this.ledEls.get(key);
        if (el === undefined) {
            return;
        }
        const s = this.channelState.get(key);
        const on = s?.on === true;
        el.setAttribute('fill', on ? s?.color ?? this.colors.ledOn : this.colors.ledOff);
        el.setAttribute('opacity', on ? String(0.35 + (0.65 * Math.max(0, Math.min(1, s?.level ?? 1)))) : '1');
        el.classList.toggle('pb-on', on);
    }

    private paintDevice(id: string): void {
        const g = this.deviceEls.get(id);
        if (g === undefined) {
            return;
        }
        const s = this.deviceState.get(id) ?? {};
        const level = Math.max(0, Math.min(1, s.level ?? 0));
        g.classList.toggle('pb-pressed', s.pressed === true);
        g.classList.toggle('pb-fault', s.fault === true);
        const halo = g.querySelector('.pb-halo');
        halo?.setAttribute('opacity', String(level));
        halo?.setAttribute('r', String(12 + (level * 14)));
        const bulb = g.querySelector('.pb-bulb');
        bulb?.setAttribute('fill', level > 0.01 ? PanelBoard.mix('#3b4250', this.colors.light, 0.35 + (level * 0.65)) : '#3b4250');
        g.querySelector('.pb-glowbar')?.setAttribute('opacity', String(level * 0.55));
        for (const chip of g.querySelectorAll('.pb-chip')) {
            chip.setAttribute('fill', level > 0.01 ? PanelBoard.mix('#6b7280', this.colors.light, 0.3 + (level * 0.7)) : '#6b7280');
        }
        const card = g.querySelector('.pb-card');
        card?.setAttribute('stroke', s.fault === true ? this.colors.fault : s.pressed === true ? this.colors.accent
            : level > 0.01 ? PanelBoard.mix(this.colors.cardEdge, this.colors.light, 0.5 * level) : this.colors.cardEdge);
    }

    private paintWire(id: string): void {
        const g = this.wireEls.get(id);
        if (g === undefined) {
            return;
        }
        const s = this.wireState.get(id) ?? {};
        g.classList.toggle('pb-active', s.active === true && s.broken !== true);
        g.classList.toggle('pb-broken', s.broken === true);
    }

    // ---------------------------------------------------------------- animation

    private kick(): void {
        if (this.raf === 0) {
            this.raf = requestAnimationFrame(this.tick);
        }
    }

    private readonly tick = (now: number): void => {
        this.raf = 0;
        let more = false;

        if (this.flying) {
            this.flying = this.camera.step(now);
            this.applyCamera();
            more ||= this.flying;
        }

        const L = this.layout;
        this.pulses = this.pulses.filter((p) => {
            const pts = L?.routes.get(p.wire);
            if (pts === undefined) {
                p.el.remove();
                p.resolve?.();

                return false;
            }
            const broken = this.wireState.get(p.wire)?.broken === true;
            const raw = (now - p.start) / p.duration;
            if (raw < 0) {
                return true;
            }
            const t = broken ? Math.min(raw, 0.5) : Math.min(raw, 1);
            const q = PanelLayout.along(pts, p.reverse ? 1 - t : t);
            p.el.setAttribute('cx', q.x.toFixed(1));
            p.el.setAttribute('cy', q.y.toFixed(1));
            p.el.setAttribute('opacity', '1');
            if (raw >= 1) {
                p.el.remove();
                p.resolve?.();

                return false;
            }

            return true;
        });
        more ||= this.pulses.length > 0;

        if (more) {
            this.kick();
        }
    };

    // ---------------------------------------------------------------- camera

    private resize(): void {
        const r = this.root.getBoundingClientRect();
        this.width = r.width;
        this.height = r.height;
        if (!this.userMoved) {
            this.fitNow();
        }
    }

    private fitState(): CameraState {
        const L = this.layout!;

        return this.camera.fitState({minX: 0, minY: 0, maxX: L.width, maxY: L.height}, Math.max(1, this.width), Math.max(1, this.height), this.padding);
    }

    private fitNow(): void {
        if (this.layout === null || this.width <= 0 || this.height <= 0) {
            return;
        }
        this.camera.setState(this.fitState());
        this.applyCamera();
    }

    private flyTo(state: CameraState, ms: number): void {
        this.camera.flyTo(state, ms);
        this.flying = true;
        this.kick();
    }

    private applyCamera(): void {
        const s = this.camera.getState();
        this.world.setAttribute('transform', `translate(${s.offsetX.toFixed(2)},${s.offsetY.toFixed(2)}) scale(${s.scale.toFixed(4)})`);
        this.events.emit('viewChange', s);
    }

    private boundsOf(id: string): {x: number; y: number; w: number; h: number} | null {
        const L = this.layout;
        if (L === null) {
            return null;
        }
        const m = L.modules.get(id) ?? L.devices.get(id);
        if (m !== undefined) {
            return {x: m.x, y: m.y, w: m.w, h: m.h};
        }
        const pts = L.routes.get(id);
        if (pts !== undefined) {
            const xs = pts.map((p) => p.x);
            const ys = pts.map((p) => p.y);

            return {x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys)};
        }

        return null;
    }

    private terminalOf(ref: string): PanelPoint | null {
        const L = this.layout;
        if (L === null) {
            return null;
        }
        const owner = PanelNet.owner(ref);
        const name = PanelNet.terminal(ref);
        const t = (L.modules.get(owner) ?? L.devices.get(owner))?.terminals.get(name);

        return t === undefined ? null : {x: t.x, y: t.y};
    }

    // ---------------------------------------------------------------- input

    private hitOf(target: EventTarget | null): PanelHit {
        let el = target instanceof Element ? target : null;

        while (el !== null && el !== this.svg) {
            const id = el.getAttribute('data-id');
            if (id !== null) {
                if (el.classList.contains('pb-wire')) {
                    return el.classList.contains('pb-hidden') ? null : {kind: 'wire', id};
                }
                if (el.classList.contains('pb-module')) {
                    return {kind: 'module', id};
                }
                if (el.classList.contains('pb-device')) {
                    return {kind: 'device', id};
                }
            }
            el = el.parentElement;
        }

        return null;
    }

    private local(e: MouseEvent): PanelPoint {
        const r = this.root.getBoundingClientRect();

        return {x: e.clientX - r.left, y: e.clientY - r.top};
    }

    private readonly onDown = (e: PointerEvent): void => {
        if (e.button !== 0) {
            return;
        }
        const p = this.local(e);
        const hit = this.hitOf(e.target);
        const dev = hit?.kind === 'device' ? this.data.devices.find((d) => d.id === hit.id) : undefined;
        const pressable = dev !== undefined && (dev.kind === 'button' || dev.kind === 'switch');
        this.press = {x: p.x, y: p.y, id: e.pointerId, moved: false, device: pressable ? dev.id : null};

        if (pressable) {
            try {
                this.svg.setPointerCapture(e.pointerId);
            } catch {
                // synthetic events
            }
            this.events.emit('devicePress', {id: dev.id, down: true});
        }
    };

    private readonly onMove = (e: PointerEvent): void => {
        const p = this.local(e);

        if (this.press !== null && this.press.id === e.pointerId && this.press.device === null) {
            if (!this.press.moved && Math.hypot(p.x - this.press.x, p.y - this.press.y) > 3) {
                this.press.moved = true;
                try {
                    this.svg.setPointerCapture(e.pointerId);
                } catch {
                    // synthetic events
                }
                this.root.classList.add('pb-grabbing');
                this.tip.style.opacity = '0';
            }
            if (this.press.moved) {
                this.camera.panBy(p.x - this.press.x, p.y - this.press.y);
                this.press.x = p.x;
                this.press.y = p.y;
                this.userMoved = true;
                this.applyCamera();

                return;
            }
        }

        const hit = this.hitOf(e.target);
        if (hit?.kind !== this.hover?.kind || hit?.id !== this.hover?.id) {
            this.root.querySelector('.pb-hover')?.classList.remove('pb-hover');
            if (hit !== null) {
                (hit.kind === 'wire' ? this.wireEls : hit.kind === 'module' ? this.moduleEls : this.deviceEls).get(hit.id)?.classList.add('pb-hover');
            }
            this.hover = hit;
            this.events.emit('hover', {hit});
        }
        this.placeTip(hit, p);
    };

    private readonly onUp = (e: PointerEvent): void => {
        const press = this.press;
        this.press = null;
        this.root.classList.remove('pb-grabbing');

        if (press === null || press.id !== e.pointerId) {
            return;
        }
        if (press.device !== null) {
            this.events.emit('devicePress', {id: press.device, down: false});
            if (e.type === 'pointerup') {
                this.events.emit('deviceClick', {id: press.device});
            }

            return;
        }
        if (press.moved || e.type !== 'pointerup') {
            return;
        }

        const hit = this.hitOf(e.target);
        if (hit?.kind === 'wire') {
            const wire = this.data.wires.find((w) => w.id === hit.id)!;
            this.events.emit('wireClick', {id: hit.id, wire: {...wire}});
            if (this.traceOnClick) {
                const wires = this.trace(hit.id);
                this.events.emit('trace', {wire: hit.id, wires});
            }
        } else if (hit?.kind === 'module') {
            this.events.emit('moduleClick', {id: hit.id});
        } else if (hit?.kind === 'device') {
            this.events.emit('deviceClick', {id: hit.id});
        } else {
            if (this.traceOnClick && this.lit !== null) {
                this.highlight(null);
            }
            this.events.emit('backgroundClick', {});
        }
    };

    private readonly onLeave = (): void => {
        if (this.press?.moved !== true) {
            this.root.querySelector('.pb-hover')?.classList.remove('pb-hover');
            this.hover = null;
            this.tip.style.opacity = '0';
        }
    };

    private readonly onWheel = (e: WheelEvent): void => {
        e.preventDefault();
        const p = this.local(e);
        this.camera.zoomAt(p.x, p.y, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018)));
        this.userMoved = true;
        this.applyCamera();
    };

    private readonly onDbl = (e: MouseEvent): void => {
        if (this.hitOf(e.target) === null) {
            this.resetView();
        }
    };

    private placeTip(hit: PanelHit, p: PanelPoint): void {
        if (!this.showTip || hit === null) {
            this.tip.style.opacity = '0';

            return;
        }

        let title = '';
        let lines: string[] = [];
        if (hit.kind === 'wire') {
            const w = this.data.wires.find((x) => x.id === hit.id)!;
            const k = this.data.kinds.find((x) => x.id === w.kind);
            title = `${w.id} · ${k?.label ?? w.kind}`;
            lines = [`${w.from} → ${w.to}`];
            if (w.label !== undefined) {
                lines.push(w.label);
            }
            if (this.wireState.get(w.id)?.broken === true) {
                lines.push('broken');
            }
        } else if (hit.kind === 'module') {
            const m = this.data.modules.find((x) => x.id === hit.id)!;
            title = `${m.id} · ${m.label}`;
            lines = [m.sublabel ?? '', `${(m.top ?? []).length + (m.bottom ?? []).length} terminals`].filter((s) => s !== '');
        } else {
            const d = this.data.devices.find((x) => x.id === hit.id)!;
            title = `${d.id} · ${d.label}`;
            lines = [d.sublabel ?? '', d.kind === 'button' || d.kind === 'switch' ? 'press and hold to try it' : ''].filter((s) => s !== '');
        }
        this.tip.textContent = '';
        const b = document.createElement('b');
        b.textContent = title;
        this.tip.appendChild(b);
        for (const line of lines) {
            const div = document.createElement('div');
            div.textContent = line;
            this.tip.appendChild(div);
        }
        const w = this.tip.offsetWidth || 160;
        const h = this.tip.offsetHeight || 40;
        const left = p.x + 14 + w > this.width ? p.x - 14 - w : p.x + 14;
        const top = Math.max(4, Math.min(this.height - h - 4, p.y + 14));
        this.tip.style.transform = `translate(${Math.round(left)}px,${Math.round(top)}px)`;
        this.tip.style.opacity = '1';
    }

    // ---------------------------------------------------------------- helpers

    private el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent: Element): SVGElementTagNameMap[K] {
        const e = document.createElementNS(PanelBoard.NS, tag);

        for (const [k, v] of Object.entries(attrs)) {
            e.setAttribute(k, String(v));
        }
        parent.appendChild(e);

        return e;
    }

    private text(s: string, x: number, y: number, o: {size: number; weight?: number; fill: string; anchor?: 'start' | 'middle' | 'end'}, parent: Element): SVGTextElement {
        const t = this.el('text', {x, y, 'font-size': o.size, 'font-weight': o.weight ?? 400, fill: o.fill, 'text-anchor': o.anchor ?? 'start',
            'font-family': 'system-ui, -apple-system, sans-serif'}, parent);
        t.textContent = s;

        return t;
    }

    private static mix(a: string, b: string, t: number): string {
        const pa = parseInt(a.slice(1), 16);
        const pb = parseInt(b.slice(1), 16);
        const k = Math.max(0, Math.min(1, t));
        const ch = (shift: number): number => Math.round((((pa >> shift) & 255) * (1 - k)) + (((pb >> shift) & 255) * k));

        return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
    }

    private static reduced(): boolean {
        return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    private static copy(d: Readonly<PanelData>): PanelData {
        return {
            rails: d.rails,
            modules: d.modules.map((m) => ({...m, top: m.top?.slice(), bottom: m.bottom?.slice(), channels: m.channels?.slice(),
                bridges: m.bridges?.map((b) => [b[0], b[1]] as [string, string])})),
            devices: d.devices.map((x) => ({...x, terminals: x.terminals.slice(), bridges: x.bridges?.map((b) => [b[0], b[1]] as [string, string])})),
            wires: d.wires.map((w) => ({...w})),
            kinds: d.kinds.map((k) => ({...k}))
        };
    }

    private static injectStyle(): void {
        if (PanelBoard.styleInjected || typeof document === 'undefined') {
            return;
        }
        PanelBoard.styleInjected = true;
        const s = document.createElement('style');
        s.textContent = `
:where(.pb-root) { cursor: grab; }
:where(.pb-root.pb-grabbing) { cursor: grabbing; }
:where(.pb-root) .pb-wire { cursor: pointer; transition: opacity .2s; }
:where(.pb-root) .pb-wire .pb-glow { opacity: 0; transition: opacity .2s; }
:where(.pb-root) .pb-wire .pb-flow { opacity: 0; }
:where(.pb-root) .pb-wire .pb-break { display: none; }
:where(.pb-root) .pb-wire.pb-hover .pb-glow { opacity: .35; }
:where(.pb-root) .pb-wire.pb-active .pb-glow { opacity: .45; }
:where(.pb-root) .pb-wire.pb-active .pb-flow { opacity: .9; animation: pb-flow .7s linear infinite; }
:where(.pb-root) .pb-wire.pb-broken { opacity: .55; }
:where(.pb-root) .pb-wire.pb-broken .pb-break { display: inline; }
:where(.pb-root) .pb-wire.pb-hidden { display: none; }
:where(.pb-root.pb-dim) .pb-wire:not(.pb-lit) { opacity: .13; }
:where(.pb-root.pb-dim) .pb-wire.pb-lit .pb-glow { opacity: .5; }
:where(.pb-root.pb-dim) .pb-module:not(.pb-lit), :where(.pb-root.pb-dim) .pb-device:not(.pb-lit) { opacity: .45; }
:where(.pb-root) .pb-module, :where(.pb-root) .pb-device { transition: opacity .2s; }
:where(.pb-root) .pb-module.pb-hover > rect:first-child { stroke: #5fd3ff; stroke-width: 2; }
:where(.pb-root) .pb-button, :where(.pb-root) .pb-switch { cursor: pointer; }
:where(.pb-root) .pb-device.pb-hover .pb-card { stroke-width: 2; }
:where(.pb-root) .pb-device.pb-pressed .pb-rocker { transform: scale(.86); transform-box: fill-box; transform-origin: center; fill: #dfe7f0; }
:where(.pb-root) .pb-led.pb-on { filter: drop-shadow(0 0 3px currentColor); }
:where(.pb-root) .pb-pulse { filter: drop-shadow(0 0 4px #fff); }
:where(.pb-tip) { position: absolute; left: 0; top: 0; pointer-events: none; opacity: 0; transition: opacity .12s; z-index: 3;
  background: rgba(14,18,26,.95); color: #e7ecf4; border: 1px solid rgba(160,175,205,.25); border-radius: 8px; padding: 7px 10px;
  font: 12px/1.45 system-ui, -apple-system, sans-serif; white-space: nowrap; box-shadow: 0 8px 22px rgba(0,0,0,.4); }
:where(.pb-tip) div { color: #9aa6ba; }
@keyframes pb-flow { to { stroke-dashoffset: -11; } }
@media (prefers-reduced-motion: reduce) { :where(.pb-root) .pb-wire.pb-active .pb-flow { animation: none; } }
`;
        document.head.appendChild(s);
    }

}
