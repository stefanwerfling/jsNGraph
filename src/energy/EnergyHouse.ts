import { EventEmitter } from '../util/EventEmitter';
import { EnergyIso, IsoPt, IsoVec } from './EnergyIso';
import { EnergyFlows } from './EnergyModel';
import { EnergyStyles } from './EnergyStyles';

export type EnergyPart = 'solar' | 'home' | 'battery' | 'grid' | 'ev';

export interface EnergyHouseOptions {
    theme?: 'light' | 'dark';
    /** Hour of the day: sun position, sky light, lit windows (default 12). */
    hour?: number;
    sunrise?: number;
    sunset?: number;
    /** Initial flows. */
    flows?: Partial<EnergyFlows>;
    /** Battery state of charge 0…1. */
    soc?: number;
    /** Leave parts out: no car, no battery. */
    ev?: boolean;
    battery?: boolean;
    /** Label text per part (default SOLAR, HOME, GRID, BATTERY, EV CHARGING). */
    labels?: Partial<Record<EnergyPart, string>>;
    /** Value text (default "4.35 kW"). */
    format?: (kw: number, part: EnergyPart) => string;
    /** Panels on the roof: columns × rows (default 5 × 2). */
    panels?: [number, number];
    /** Travelling dots (default true; off under prefers-reduced-motion). */
    animate?: boolean;
}

export interface EnergyHouseEvents extends Record<string, unknown> {
    partHover: {part: EnergyPart; x: number; y: number} | null;
    partClick: {part: EnergyPart};
}

interface FlowLine {
    part: EnergyPart;
    pts: IsoPt[];
    len: number;
    path: SVGPathElement;
    dots: SVGCircleElement[];
    phase: number;
}

interface Palette {
    ground: string;
    lawn: string;
    drive: string;
    wall: string;
    roof: string;
    trim: string;
    panel: string;
    window: string;
    windowLit: string;
    garage: string;
    car: string;
    battery: string;
    pole: string;
    tree: string;
    trunk: string;
    wire: string;
}

/**
 * An isometric house with its energy: solar panels on the roof, a battery on
 * the garage wall, a car at its charger and the grid pole, joined by cables
 * whose dots travel with the power (more and faster with more kW, the
 * direction follows the sign). Label bubbles with live values sit over the
 * parts. The sun walks over the scene with `setHour`, windows light up in the
 * evening. SVG + a few HTML labels, zero dependencies.
 */
export class EnergyHouse {

    private static readonly SCALE = 20;
    private static readonly COLORS: Record<EnergyPart, string> = {solar: '#f5a524', home: '#3b82f6', battery: '#8b5cf6', grid: '#64748b', ev: '#10b981'};
    private static readonly LIGHT: Palette = {ground: '#eef1ea', lawn: '#cfe6c4', drive: '#dfe3e8', wall: '#f7f3ec', roof: '#5b6170', trim: '#e9e2d6',
        panel: '#1f3a8a', window: '#b9d3ea', windowLit: '#ffd27a', garage: '#ebe5da', car: '#3b82f6', battery: '#f4f4f6', pole: '#8a8f98',
        tree: '#8fcf86', trunk: '#9c7a5b', wire: '#6b7280'};
    private static readonly DARK: Palette = {ground: '#1d2431', lawn: '#21402d', drive: '#2a3240', wall: '#cfd3da', roof: '#3a4150', trim: '#b8bcc5',
        panel: '#1e3a8a', window: '#5e7690', windowLit: '#ffc861', garage: '#aeb3bd', car: '#3b82f6', battery: '#d9dbe2', pole: '#6b7280',
        tree: '#3d7a4b', trunk: '#6b5440', wire: '#9aa3b2'};

    public readonly element: HTMLDivElement;

    private readonly events = new EventEmitter<EnergyHouseEvents>();
    private readonly svg: SVGSVGElement;
    private readonly scene: SVGGElement;
    private readonly flowLayer: SVGGElement;
    private readonly sunEl: SVGGElement;
    private readonly labelEls = new Map<EnergyPart, HTMLDivElement>();
    private readonly lines: FlowLine[] = [];
    private readonly opts: EnergyHouseOptions;
    private flows: EnergyFlows = {solar: 0, home: 0, ev: 0, battery: 0, grid: 0};
    private soc = 0.5;
    private hour = 12;
    private view = {x: 0, y: 0, w: 100, h: 100};
    private anchors = new Map<EnergyPart, IsoPt>();
    private socEl: SVGPathElement | null = null;
    private socFace: IsoVec[] = [];
    private windowEls: SVGPathElement[] = [];
    private raf = 0;
    private last = 0;
    private destroyed = false;
    private hovered: EnergyPart | null = null;

    public constructor(container: HTMLElement, options: EnergyHouseOptions = {}) {
        EnergyStyles.ensure();
        this.opts = {...options};
        this.hour = options.hour ?? 12;
        this.soc = options.soc ?? 0.5;
        this.element = document.createElement('div');
        this.element.className = 'en-house';
        this.element.dataset.enTheme = options.theme ?? 'light';
        this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        this.svg.setAttribute('class', 'en-house-svg');
        this.sunEl = this.g('en-sun');
        this.scene = this.g('en-scene');
        this.flowLayer = this.g('en-flows');
        this.svg.append(this.sunEl, this.scene, this.flowLayer);
        this.element.appendChild(this.svg);
        container.appendChild(this.element);
        this.build();
        this.setFlows(options.flows ?? {});
        this.setHour(this.hour);
        this.bind();
        this.start();
    }

    // ── public API ──

    public on<K extends keyof EnergyHouseEvents>(event: K, listener: (payload: EnergyHouseEvents[K]) => void): this {
        this.events.on(event, listener);

        return this;
    }

    public off<K extends keyof EnergyHouseEvents>(event: K, listener: (payload: EnergyHouseEvents[K]) => void): this {
        this.events.off(event, listener);

        return this;
    }

    /** Power in kW: solar ≥ 0, home ≥ 0, ev ≥ 0, battery > 0 charging, grid > 0 importing. */
    public setFlows(flows: Partial<EnergyFlows>): this {
        this.flows = {...this.flows, ...flows};
        for (const part of ['solar', 'home', 'battery', 'grid', 'ev'] as EnergyPart[]) {
            const el = this.labelEls.get(part);

            if (el === undefined) {
                continue;
            }

            const v = this.flows[part];
            const name = this.labelName(part, v);

            el.querySelector('small')!.textContent = name;
            el.querySelector('b')!.textContent = (this.opts.format ?? EnergyHouse.formatKw)(Math.abs(v), part);
            el.classList.toggle('en-idle', Math.abs(v) < 0.02);
        }
        for (const l of this.lines) {
            const p = Math.abs(this.flows[l.part]);

            l.path.classList.toggle('en-idle', p < 0.02);
            l.path.style.strokeWidth = String(1.4 + Math.min(3, p * 0.5));
        }
        this.paintDots(0);

        return this;
    }

    /** Value text of the labels (e.g. kWh for a "today" view); null = default kW. */
    public setFormat(format: ((value: number, part: EnergyPart) => string) | null): this {
        this.opts.format = format ?? undefined;
        this.setFlows({});

        return this;
    }

    public getFlows(): EnergyFlows {
        return {...this.flows};
    }

    public setSoc(soc: number): this {
        this.soc = Math.max(0, Math.min(1, soc));
        this.paintSoc();
        this.setFlows({});

        return this;
    }

    /** Hour of the day: sun position and lit windows. */
    public setHour(hour: number): this {
        this.hour = ((hour % 24) + 24) % 24;

        const sun = EnergyIso.sun(this.hour, this.opts.sunrise ?? 6.5, this.opts.sunset ?? 19.5);
        const lit = this.hour < (this.opts.sunrise ?? 6.5) + 0.8 || this.hour > (this.opts.sunset ?? 19.5) - 1.2;
        const pal = this.palette;

        this.sunEl.style.display = sun ? '' : 'none';
        if (sun) {
            const x = this.view.x + this.view.w * sun.x, y = this.view.y + 34 + (1 - sun.height) * 46;

            this.sunEl.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
            this.sunEl.style.opacity = String(0.55 + 0.45 * sun.height);
        }
        for (const w of this.windowEls) {
            w.setAttribute('fill', lit ? pal.windowLit : pal.window);
        }
        this.element.classList.toggle('en-night', sun === null);

        return this;
    }

    public get theme(): 'light' | 'dark' {
        return this.element.dataset.enTheme === 'dark' ? 'dark' : 'light';
    }

    public setTheme(theme: 'light' | 'dark'): this {
        this.element.dataset.enTheme = theme;
        this.build();
        this.setFlows({});
        this.setHour(this.hour);

        return this;
    }

    /** Light one part (its cable and label), dim the others; null clears. */
    public highlight(part: EnergyPart | null): this {
        this.element.classList.toggle('en-focus', part !== null);
        for (const l of this.lines) {
            l.path.parentElement?.classList.toggle('en-on', l.part === part);
        }
        this.labelEls.forEach((el, p) => el.classList.toggle('en-on', p === part));

        return this;
    }

    /** Anchor of a part's label in px relative to the element (for host overlays). */
    public partPoint(part: EnergyPart): {x: number; y: number} | null {
        const a = this.anchors.get(part);
        const w = this.element.clientWidth, h = this.element.clientHeight;

        if (a === undefined || w === 0 || h === 0) {
            return null;
        }

        const k = Math.min(w / this.view.w, h / this.view.h);
        const ox = (w - this.view.w * k) / 2, oy = (h - this.view.h * k) / 2;

        return {x: ox + (a[0] - this.view.x) * k, y: oy + (a[1] - this.view.y) * k};
    }

    /** Move the dots by `seconds` (for paused pages and tests). */
    public advance(seconds: number): this {
        this.paintDots(seconds);

        return this;
    }

    public get paused(): boolean {
        return this.raf === 0;
    }

    public setPaused(paused: boolean): this {
        if (paused) {
            cancelAnimationFrame(this.raf);
            this.raf = 0;
        } else {
            this.start();
        }

        return this;
    }

    public destroy(): void {
        this.destroyed = true;
        cancelAnimationFrame(this.raf);
        this.raf = 0;
        this.events.clear();
        this.element.remove();
    }

    // ── scene ──

    private get palette(): Palette {
        return this.theme === 'dark' ? EnergyHouse.DARK : EnergyHouse.LIGHT;
    }

    private build(): void {
        const S = EnergyHouse.SCALE;
        const P = (p: IsoVec): IsoPt => EnergyIso.project(p, S);
        const pal = this.palette;
        const withEv = this.opts.ev !== false, withBattery = this.opts.battery !== false;
        const parts: string[] = [];
        const poly = (pts: IsoVec[], fill: string, extra = ''): string => `<path d="${EnergyIso.polygon(pts.map(P))}" fill="${fill}" ${extra}/>`;
        const box = (x: number, y: number, z: number, w: number, d: number, h: number, color: string, extra = ''): string =>
            EnergyIso.box(x, y, z, w, d, h).map((f) => poly(f.points, f.side === 'top' ? EnergyIso.shade(color, 0.12) : f.side === 'left'
                ? color : EnergyIso.shade(color, -0.14), `stroke="${EnergyIso.shade(color, -0.3)}" stroke-width=".6" stroke-linejoin="round" ${extra}`)).join('');
        const tree = (x: number, y: number, r: number): string => {
            const base = P([x, y, 0]), top = P([x, y, 1.2 + r]);

            return `<path d="M${base[0]} ${base[1]}L${top[0]} ${top[1]}" stroke="${pal.trunk}" stroke-width="3" stroke-linecap="round"/>
                <ellipse cx="${base[0]}" cy="${base[1] + 1}" rx="${r * S * 0.9}" ry="${r * S * 0.45}" fill="#000" opacity=".08"/>
                <circle cx="${top[0]}" cy="${top[1]}" r="${r * S}" fill="${pal.tree}"/>
                <circle cx="${top[0] - r * S * 0.3}" cy="${top[1] - r * S * 0.3}" r="${r * S * 0.55}" fill="${EnergyIso.shade(pal.tree, 0.25)}" opacity=".8"/>`;
        };

        // ground slab
        parts.push(box(-1, -1, -0.5, 16, 12, 0.5, pal.ground));
        parts.push(poly([[-0.6, 8.2, 0], [7, 8.2, 0], [7, 10.6, 0], [-0.6, 10.6, 0]], pal.lawn));
        parts.push(poly([[-0.6, -0.6, 0], [1.4, -0.6, 0], [1.4, 8.2, 0], [-0.6, 8.2, 0]], pal.lawn));
        parts.push(poly([[8, 7.2, 0], [12, 7.2, 0], [12, 10.6, 0], [8, 10.6, 0]], pal.drive));
        parts.push(poly([[3.6, 7, 0], [4.6, 7, 0], [4.6, 10.6, 0], [3.6, 10.6, 0]], pal.drive));

        // grid pole + wire (behind the house)
        const poleTop: IsoVec = [13.6, 1.1, 6];

        parts.push(box(13.45, 0.95, 0, 0.3, 0.3, 6, pal.pole));
        parts.push(box(12.6, 1.0, 5.4, 2.0, 0.2, 0.18, pal.pole));
        const wire: IsoPt[] = [];

        for (let i = 0; i <= 12; i++) {
            const f = i / 12;
            const p: IsoVec = [13.6 + (8 - 13.6) * f, 1.1 + (2.4 - 1.1) * f, 5.6 + (3.1 - 5.6) * f - Math.sin(Math.PI * f) * 0.7];

            wire.push(P(p));
        }
        parts.push(`<path d="${EnergyIso.polyline(wire)}" fill="none" stroke="${pal.wire}" stroke-width="1"/>`);
        parts.push(tree(13.2, 9.4, 0.9));

        // house: walls, back roof, chimney, front roof with panels, gable
        const roofO: IsoVec = [1.7, 4.5, 5.3];

        parts.push(poly([roofO, [8.3, 4.5, 5.3], [8.3, 1.6, 2.9], [1.7, 1.6, 2.9]], EnergyIso.shade(pal.roof, -0.1)));
        parts.push(box(3, 3.0, 4.2, 0.7, 0.7, 2.0, '#b0563a'));
        parts.push(box(2, 2, 0, 6, 5, 3, pal.wall));
        // gable end (+x)
        parts.push(poly([[8, 2, 3], [8, 7, 3], [8, 4.5, 5.2]], EnergyIso.shade(pal.wall, -0.14), `stroke="${EnergyIso.shade(pal.wall, -0.3)}" stroke-width=".6"`));
        parts.push(poly([roofO, [8.3, 4.5, 5.3], [8.3, 7.4, 2.9], [1.7, 7.4, 2.9]], pal.roof, `stroke="${EnergyIso.shade(pal.roof, -0.35)}" stroke-width=".8"`));

        const [cols, rows] = this.opts.panels ?? [5, 2];
        const panelQuads = EnergyIso.panels([1.9, 4.7, 5.15], [6.2, 0, 0], [0, 2.5, -2.05], cols, rows, 0.035, 0.03);

        for (const q of panelQuads) {
            parts.push(poly(q, pal.panel, `stroke="#93b4ff" stroke-width=".5" class="en-panel" data-en-part="solar"`));
            const a = P(q[0]!), b = P(q[1]!), c = P(q[2]!), d = P(q[3]!);
            const mid = (u: IsoPt, v: IsoPt): IsoPt => [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2];
            const m1 = mid(a, b), m2 = mid(d, c);

            parts.push(`<path d="M${m1[0]} ${m1[1]}L${m2[0]} ${m2[1]}" stroke="#6d8fe6" stroke-width=".4" opacity=".6" pointer-events="none"/>`);
        }

        // windows + door on the front wall (+y), window on the gable
        const win = (x0: number, x1: number, z0: number, z1: number): IsoVec[] => [[x0, 7.01, z0], [x1, 7.01, z0], [x1, 7.01, z1], [x0, 7.01, z1]];
        const windows = [win(2.6, 3.4, 1.3, 2.3), win(5.3, 6.5, 1.3, 2.3), [[8.01, 3.2, 1.3], [8.01, 4.2, 1.3], [8.01, 4.2, 2.3], [8.01, 3.2, 2.3]] as IsoVec[]];

        windows.forEach((w) => parts.push(poly(w, pal.window, `class="en-window" stroke="${pal.trim}" stroke-width="1.2"`)));
        parts.push(poly([[3.8, 7.01, 0], [4.5, 7.01, 0], [4.5, 7.01, 1.9], [3.8, 7.01, 1.9]], '#8a6446', `stroke="${pal.trim}" stroke-width="1"`));

        // garage + door
        parts.push(box(8, 3.4, 0, 3.6, 3.6, 2.5, pal.garage));
        parts.push(poly([[8.5, 7.01, 0], [11.1, 7.01, 0], [11.1, 7.01, 1.9], [8.5, 7.01, 1.9]], EnergyIso.shade(pal.garage, -0.08), `stroke="${EnergyIso.shade(pal.garage, -0.3)}" stroke-width=".6"`));
        for (let i = 1; i < 5; i++) {
            const a = P([8.5, 7.02, i * 0.38]), b = P([11.1, 7.02, i * 0.38]);

            parts.push(`<path d="M${a[0]} ${a[1]}L${b[0]} ${b[1]}" stroke="${EnergyIso.shade(pal.garage, -0.25)}" stroke-width=".5"/>`);
        }

        // battery on the garage's right wall
        if (withBattery) {
            parts.push(box(11.6, 4.3, 0.2, 0.35, 1.1, 1.8, pal.battery, 'data-en-part="battery" class="en-hit"'));
            this.socFace = [[11.96, 4.5, 0.4], [11.96, 4.6, 0.4], [11.96, 4.6, 1.8], [11.96, 4.5, 1.8]];
        }

        // inverter on the front wall
        parts.push(box(6.8, 7.0, 1.1, 0.5, 0.18, 0.7, '#e5e7eb'));

        // EV charger + car
        if (withEv) {
            parts.push(box(12.1, 7.6, 0, 0.22, 0.22, 1.3, '#d1d5db'));
            parts.push(`<ellipse cx="${P([10, 9.2, 0])[0]}" cy="${P([10, 9.2, 0])[1]}" rx="${2.1 * S}" ry="${0.75 * S}" fill="#000" opacity=".1"/>`);
            parts.push(box(8.6, 8.4, 0.25, 2.8, 1.5, 0.7, pal.car, 'data-en-part="ev" class="en-hit"'));
            parts.push(box(9.2, 8.55, 0.95, 1.5, 1.2, 0.55, EnergyIso.shade(pal.car, 0.35), 'data-en-part="ev" class="en-hit"'));
            for (const [x, y] of [[9.1, 9.9], [10.9, 9.9]] as Array<[number, number]>) {
                const c = P([x, y, 0.3]);

                parts.push(`<ellipse cx="${c[0]}" cy="${c[1]}" rx="${0.3 * S}" ry="${0.36 * S}" fill="#1f2937"/>`);
            }
        }
        parts.push(tree(0.2, 9.4, 1.0), tree(-0.2, 2.2, 0.8));

        this.scene.innerHTML = parts.join('');
        this.windowEls = [...this.scene.querySelectorAll<SVGPathElement>('.en-window')];
        this.socEl = null;
        if (withBattery) {
            this.socEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            this.socEl.setAttribute('fill', EnergyHouse.COLORS.battery);
            this.scene.appendChild(this.socEl);
            this.paintSoc();
        }

        // flows (cables on the ground) + label anchors
        const hub: IsoVec = [7.05, 7.2, 1.1];
        const flowDefs: Array<{part: EnergyPart; pts: IsoVec[]; anchor: IsoVec}> = [
            {part: 'solar', pts: [[5, 6.1, 3.9], [7.05, 7.3, 2.8], hub], anchor: [4.6, 5.6, 5.6]},
            {part: 'home', pts: [hub, [7.05, 7.6, 0.05], [4.1, 7.6, 0.05], [4.1, 7.05, 0.9]], anchor: [2.2, 7, 3.2]},
            {part: 'grid', pts: [poleTop, [13.6, 1.1, 0.05], [13.6, 7.6, 0.05], [7.05, 7.6, 0.05], hub], anchor: [13.6, 1.1, 6.4]}
        ];

        if (withBattery) {
            flowDefs.push({part: 'battery', pts: [hub, [7.05, 7.6, 0.05], [11.8, 7.6, 0.05], [11.8, 5.4, 0.05], [11.8, 5.4, 0.6]], anchor: [11.8, 4.9, 2.4]});
        }
        if (withEv) {
            flowDefs.push({part: 'ev', pts: [hub, [7.05, 7.6, 0.05], [12.2, 7.6, 0.05], [12.2, 7.7, 1.0], [11.4, 8.7, 0.7]], anchor: [11.6, 11.2, 0]});
        }

        this.flowLayer.innerHTML = '';
        this.lines.length = 0;
        this.anchors.clear();
        for (const f of flowDefs) {
            const pts = f.pts.map(P);
            const g = this.g('en-flow');
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            const color = EnergyHouse.COLORS[f.part];

            g.dataset.enPart = f.part;
            path.setAttribute('d', EnergyIso.polyline(pts));
            path.setAttribute('stroke', color);
            path.setAttribute('class', 'en-cable');
            g.appendChild(path);

            const dots: SVGCircleElement[] = [];

            for (let i = 0; i < 6; i++) {
                const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');

                c.setAttribute('r', '2.6');
                c.setAttribute('fill', color);
                c.setAttribute('class', 'en-dot');
                g.appendChild(c);
                dots.push(c);
            }
            this.flowLayer.appendChild(g);
            this.lines.push({part: f.part, pts, len: EnergyIso.polylineLength(pts), path, dots, phase: 0});
            this.anchors.set(f.part, P(f.anchor));
        }

        // view box from the slab, the pole and room for the sun
        const corners = [P([-1, -1, -0.5]), P([15, -1, -0.5]), P([15, 11, -0.5]), P([-1, 11, -0.5]), P([-1, 11, 0]), P(poleTop), P([4.6, 5.6, 6])];
        const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1]);
        const minX = Math.min(...xs) - 10, maxX = Math.max(...xs) + 10;
        const minY = Math.min(...ys) - 70, maxY = Math.max(...ys) + 14;

        this.view = {x: minX, y: minY, w: maxX - minX, h: maxY - minY};
        this.svg.setAttribute('viewBox', `${minX.toFixed(1)} ${minY.toFixed(1)} ${this.view.w.toFixed(1)} ${this.view.h.toFixed(1)}`);
        this.sunEl.innerHTML = `<circle r="34" fill="url(#en-sunglow-${this.uid})"/><circle r="15" fill="#fcd34d"/><circle r="15" fill="none" stroke="#fde68a" stroke-width="3" opacity=".7"/>`;
        let defs = this.svg.querySelector('defs');

        if (defs === null) {
            defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
            this.svg.prepend(defs);
        }
        defs.innerHTML = `<radialGradient id="en-sunglow-${this.uid}"><stop offset="0" stop-color="#fde68a" stop-opacity=".8"/><stop offset="1" stop-color="#fde68a" stop-opacity="0"/></radialGradient>`;
        this.buildLabels();
    }

    private readonly uid = Math.random().toString(36).slice(2, 8);

    private buildLabels(): void {
        this.labelEls.forEach((el) => el.remove());
        this.labelEls.clear();
        for (const [part, a] of this.anchors) {
            const el = document.createElement('div');

            el.className = 'en-label';
            el.dataset.enPart = part;
            el.style.setProperty('--en-c', EnergyHouse.COLORS[part]);
            el.style.left = `${(((a[0] - this.view.x) / this.view.w) * 100).toFixed(2)}%`;
            el.style.top = `${(((a[1] - this.view.y) / this.view.h) * 100).toFixed(2)}%`;
            el.innerHTML = `<i></i><span><small></small><b></b></span>`;
            this.element.appendChild(el);
            this.labelEls.set(part, el);
        }
        // the labels are placed in % of the view box, so keep the svg box = element box
        this.svg.setAttribute('preserveAspectRatio', 'none');
        this.element.style.aspectRatio = `${this.view.w.toFixed(0)} / ${this.view.h.toFixed(0)}`;
    }

    private labelName(part: EnergyPart, v: number): string {
        const custom = this.opts.labels?.[part];

        if (custom !== undefined) {
            return custom;
        }
        switch (part) {
            case 'solar':
                return 'SOLAR';
            case 'home':
                return 'HOME';
            case 'ev':
                return 'EV CHARGING';
            case 'grid':
                return v < -0.02 ? 'GRID · EXPORT' : v > 0.02 ? 'GRID · IMPORT' : 'GRID';
            case 'battery':
                return `BATTERY · ${Math.round(this.soc * 100)} %`;
        }
    }

    private paintSoc(): void {
        if (this.socEl === null || this.socFace.length !== 4) {
            return;
        }

        const [a, b, , ] = this.socFace as [IsoVec, IsoVec, IsoVec, IsoVec];
        const top = a[2] + (1.8 - a[2]) * this.soc;
        const pts: IsoVec[] = [a, b, [b[0], b[1], top], [a[0], a[1], top]];

        this.socEl.setAttribute('d', EnergyIso.polygon(pts.map((p) => EnergyIso.project(p, EnergyHouse.SCALE))));
    }

    // ── motion ──

    private paintDots(dt: number): void {
        for (const l of this.lines) {
            const v = this.flows[l.part];
            const mag = Math.abs(v);
            const n = mag < 0.02 ? 0 : Math.max(1, Math.min(6, Math.ceil(mag * 1.4)));
            const speed = 26 + 20 * mag;

            l.phase = (l.phase + (dt * speed) / Math.max(1, l.len)) % 1;
            l.dots.forEach((d, i) => {
                if (i >= n) {
                    d.style.display = 'none';

                    return;
                }

                let f = (l.phase + i / n) % 1;

                if (v < 0) {
                    f = 1 - f;
                }

                const p = EnergyIso.along(l.pts, f);

                d.style.display = '';
                d.setAttribute('cx', p[0].toFixed(1));
                d.setAttribute('cy', p[1].toFixed(1));
                d.style.opacity = String(Math.min(1, Math.min(f, 1 - f) * 8));
            });
        }
    }

    private start(): void {
        const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

        if (this.opts.animate === false || reduced || typeof requestAnimationFrame !== 'function' || this.raf !== 0) {
            return;
        }

        const tick = (now: number): void => {
            if (this.destroyed) {
                return;
            }

            const dt = this.last === 0 ? 0 : Math.max(0, Math.min(0.1, (now - this.last) / 1000));

            this.last = now;
            if (typeof document === 'undefined' || !document.hidden) {
                this.paintDots(dt);
            }
            this.raf = requestAnimationFrame(tick);
        };

        this.last = 0;
        this.raf = requestAnimationFrame(tick);
    }

    private bind(): void {
        const partOf = (t: EventTarget | null): EnergyPart | null => {
            const el = t instanceof Element ? t.closest<HTMLElement | SVGElement>('[data-en-part]') : null;

            return (el?.dataset.enPart as EnergyPart | undefined) ?? null;
        };

        this.element.addEventListener('pointerover', (e) => {
            const part = partOf(e.target);

            if (part === this.hovered) {
                return;
            }
            this.hovered = part;
            this.highlight(part);

            const r = this.element.getBoundingClientRect();

            this.events.emit('partHover', part === null ? null : {part, x: e.clientX - r.left, y: e.clientY - r.top});
        });
        this.element.addEventListener('pointerleave', () => {
            this.hovered = null;
            this.highlight(null);
            this.events.emit('partHover', null);
        });
        this.element.addEventListener('click', (e) => {
            const part = partOf(e.target);

            if (part !== null) {
                this.events.emit('partClick', {part});
            }
        });
    }

    private g(cls: string): SVGGElement {
        const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');

        g.setAttribute('class', cls);

        return g;
    }

    public static formatKw(kw: number): string {
        return `${kw < 10 ? kw.toFixed(2) : kw.toFixed(1)} kW`;
    }
}
