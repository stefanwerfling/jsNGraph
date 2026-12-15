import { EventEmitter } from '../util/EventEmitter';
import { EnergyIso, IsoPt, IsoVec } from './EnergyIso';
import { EnergyStyles } from './EnergyStyles';

export interface RoofPanel {
    id: string;
    /** Output now in W. */
    output: number;
    /** Rated W (for the tooltip). */
    rated?: number;
    /** Drawn dimmer with a hatch: shaded now. */
    shaded?: boolean;
}

export interface RoofString {
    id: string;
    label: string;
    cols: number;
    rows: number;
    /** Panels row by row; missing slots stay empty. */
    panels: RoofPanel[];
    /** Slots taken by something else (chimney, skylight): drawn as a dark block. */
    blocked?: number[];
}

export interface SolarRoofOptions {
    strings: RoofString[];
    theme?: 'light' | 'dark';
    /** 'iso' (default) or 'plan' (from above, no heights). */
    view?: 'iso' | 'plan';
    /** Output that gives the tallest column (default: the largest rated, else the largest output). */
    max?: number;
    /** Colour from the lowest to the highest output. */
    colors?: [string, string];
    /** Value printed on each panel (default rounded W; '' = none). */
    format?: (panel: RoofPanel) => string;
    /** Morph length in ms (default 600). */
    duration?: number;
}

export interface SolarRoofEvents extends Record<string, unknown> {
    panelHover: {string: string; panel: RoofPanel; x: number; y: number} | null;
    panelClick: {string: string; panel: RoofPanel};
    select: {id: string | null};
}

/**
 * The panels of a roof as a little 3D bar field: every string a tilted plate,
 * every panel a column whose height and colour follow its output — the shaded
 * one sinks and goes grey. `setView('plan')` morphs to a flat top view.
 * Hover / click panels, `select`, live `setOutputs`. SVG, zero dependencies.
 */
export class SolarRoof {

    private static readonly SCALE = 26;
    private static readonly HEIGHT = 1.5;

    public readonly element: HTMLDivElement;

    private readonly events = new EventEmitter<SolarRoofEvents>();
    private readonly svg: SVGSVGElement;
    private strings: RoofString[];
    private readonly opts: SolarRoofOptions;
    private plan = 0;
    private heights = new Map<string, number>();
    private target = new Map<string, number>();
    private raf = 0;
    private selected: string | null = null;
    private hovered: string | null = null;

    public constructor(container: HTMLElement, options: SolarRoofOptions) {
        EnergyStyles.ensure();
        this.opts = {...options};
        this.strings = SolarRoof.copy(options.strings);
        this.plan = options.view === 'plan' ? 1 : 0;
        this.element = document.createElement('div');
        this.element.className = 'en-roof';
        this.element.dataset.enTheme = options.theme ?? 'light';
        this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        this.svg.setAttribute('class', 'en-roof-svg');
        this.element.appendChild(this.svg);
        container.appendChild(this.element);
        this.retarget();
        this.heights = new Map(this.target);
        this.paint();
        this.bind();
    }

    public on<K extends keyof SolarRoofEvents>(event: K, listener: (payload: SolarRoofEvents[K]) => void): this {
        this.events.on(event, listener);

        return this;
    }

    public off<K extends keyof SolarRoofEvents>(event: K, listener: (payload: SolarRoofEvents[K]) => void): this {
        this.events.off(event, listener);

        return this;
    }

    public getStrings(): RoofString[] {
        return SolarRoof.copy(this.strings);
    }

    public setStrings(strings: RoofString[]): this {
        this.strings = SolarRoof.copy(strings);
        this.retarget();
        this.animate();

        return this;
    }

    /** Update outputs by panel id (W); `shaded` may change too. */
    public setOutputs(outputs: Record<string, number | {output: number; shaded?: boolean}>): this {
        for (const s of this.strings) {
            for (const p of s.panels) {
                const v = outputs[p.id];

                if (typeof v === 'number') {
                    p.output = v;
                } else if (v !== undefined) {
                    p.output = v.output;
                    if (v.shaded !== undefined) {
                        p.shaded = v.shaded;
                    }
                }
            }
        }
        this.retarget();
        this.animate();

        return this;
    }

    public get view(): 'iso' | 'plan' {
        return this.plan >= 0.5 ? 'plan' : 'iso';
    }

    public setView(view: 'iso' | 'plan', animate = true): this {
        this.opts.view = view;
        if (!animate) {
            this.plan = view === 'plan' ? 1 : 0;
            this.paint();

            return this;
        }
        this.animate();

        return this;
    }

    public setTheme(theme: 'light' | 'dark'): this {
        this.element.dataset.enTheme = theme;
        this.paint();

        return this;
    }

    public select(id: string | null): this {
        if (id !== null && !this.strings.some((s) => s.panels.some((p) => p.id === id))) {
            id = null;
        }
        if (id !== this.selected) {
            this.selected = id;
            this.paint();
            this.events.emit('select', {id});
        }

        return this;
    }

    public getSelection(): string | null {
        return this.selected;
    }

    /** Best, mean and lowest panel output (W) of all panels. */
    public stats(): {best: RoofPanel | null; worst: RoofPanel | null; mean: number; total: number} {
        const all = this.strings.flatMap((s) => s.panels.filter((p, i) => p && p.id !== '' && !s.blocked?.includes(i)));
        let best: RoofPanel | null = null, worst: RoofPanel | null = null, total = 0;

        for (const p of all) {
            total += p.output;
            if (best === null || p.output > best.output) {
                best = p;
            }
            if (worst === null || p.output < worst.output) {
                worst = p;
            }
        }

        return {best: best && {...best}, worst: worst && {...worst}, mean: all.length ? total / all.length : 0, total};
    }

    public destroy(): void {
        cancelAnimationFrame(this.raf);
        this.events.clear();
        this.element.remove();
    }

    // ── layout (pure) ──

    /**
     * Where each string's plate sits: side by side along x, `gap` metres apart,
     * panels 1 × 1.7 m. Returns origin + size per string.
     */
    public static plates(strings: ReadonlyArray<Pick<RoofString, 'cols' | 'rows'>>, gap = 1.6): Array<{x: number; y: number; w: number; d: number}> {
        const out: Array<{x: number; y: number; w: number; d: number}> = [];
        let x = 0;

        for (const s of strings) {
            const w = s.cols * 1.05 + 0.5, d = s.rows * 1.75 + 0.5;

            // the next plate goes to the right on screen: +x and a little −y
            out.push({x, y: -x * 0.75, w, d});
            x += w + gap;
        }

        return out;
    }

    // ── drawing ──

    private retarget(): void {
        const max = this.max();

        this.target.clear();
        for (const s of this.strings) {
            for (const p of s.panels) {
                this.target.set(p.id, Math.max(0.04, Math.min(1, p.output / max)));
            }
        }
    }

    private max(): number {
        if (this.opts.max !== undefined) {
            return this.opts.max;
        }

        const all = this.strings.flatMap((s) => s.panels);

        return Math.max(1, ...all.map((p) => p.rated ?? 0), ...all.map((p) => p.output));
    }

    private animate(): void {
        cancelAnimationFrame(this.raf);

        const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
        const toPlan = this.opts.view === 'plan' ? 1 : 0;
        const from = new Map(this.heights), fromPlan = this.plan;
        const ms = this.opts.duration ?? 600;

        if (reduced || ms <= 0 || typeof requestAnimationFrame !== 'function') {
            this.heights = new Map(this.target);
            this.plan = toPlan;
            this.paint();

            return;
        }

        let t0 = 0;
        const step = (now: number): void => {
            t0 = t0 || now;

            const t = Math.min(1, (now - t0) / ms), k = 1 - (1 - t) ** 3;

            for (const [id, v] of this.target) {
                const a = from.get(id) ?? 0;

                this.heights.set(id, a + (v - a) * k);
            }
            this.plan = fromPlan + (toPlan - fromPlan) * k;
            this.paint();
            this.raf = t < 1 ? requestAnimationFrame(step) : 0;
        };

        this.raf = requestAnimationFrame(step);
    }

    private paint(): void {
        const S = SolarRoof.SCALE;
        const plan = this.plan;
        const P = (p: IsoVec): IsoPt => EnergyIso.project(p, S, plan);
        const dark = this.element.dataset.enTheme === 'dark';
        const [lo, hi] = this.opts.colors ?? ['#fde9b8', '#f59e0b'];
        // in plan view the plates line up side by side
        const plates = SolarRoof.plates(this.strings).map((pl) => ({...pl, y: pl.y * (1 - plan)}));
        const parts: string[] = [];
        const labels: string[] = [];
        const pts: IsoPt[] = [];
        const poly = (p: IsoVec[], fill: string, extra = ''): string => {
            const q = p.map(P);

            pts.push(...q);

            return `<path d="${EnergyIso.polygon(q)}" fill="${fill}" ${extra}/>`;
        };
        const max = this.max();
        const fmt = this.opts.format ?? ((p: RoofPanel): string => String(Math.round(p.output)));

        this.strings.forEach((s, si) => {
            const pl = plates[si]!;
            const plate = dark ? '#252d3b' : '#eef0f3';

            // plate (a thin slab)
            for (const f of EnergyIso.box(pl.x, pl.y, -0.12, pl.w, pl.d, 0.12)) {
                parts.push(poly(f.points, f.side === 'top' ? plate : EnergyIso.shade(plate, f.side === 'left' ? -0.08 : -0.16),
                    `stroke="${dark ? '#3a4456' : '#d5dae1'}" stroke-width=".6"`));
            }

            const lab = P([pl.x, pl.y + pl.d, -0.12]);

            labels.push(`<text class="en-roof-label" x="${(lab[0] - 4).toFixed(1)}" y="${(lab[1] + 14).toFixed(1)}">${SolarRoof.esc(s.label)}</text>`);
            pts.push([lab[0] - 4, lab[1] + 18]);

            // columns, back to front
            const slots: Array<{i: number; c: number; r: number}> = [];

            for (let i = 0; i < s.cols * s.rows; i++) {
                slots.push({i, c: i % s.cols, r: Math.floor(i / s.cols)});
            }
            slots.sort((a, b) => (a.c + a.r) - (b.c + b.r));
            for (const {i, c, r} of slots) {
                const x = pl.x + 0.3 + c * 1.05, y = pl.y + 0.3 + r * 1.75;

                if (s.blocked?.includes(i)) {
                    for (const f of EnergyIso.box(x + 0.15, y + 0.4, 0, 0.7, 0.9, 1.3 * (1 - plan))) {
                        parts.push(poly(f.points, EnergyIso.shade('#334155', f.side === 'top' ? 0.1 : f.side === 'left' ? -0.1 : -0.25)));
                    }
                    continue;
                }

                const p = s.panels[i];

                if (p === undefined) {
                    continue;
                }

                const h = (this.heights.get(p.id) ?? 0) * SolarRoof.HEIGHT * (1 - plan) + 0.02;
                const share = Math.max(0, Math.min(1, p.output / max));
                const base = p.shaded ? (dark ? '#4b5563' : '#cbd5e1') : EnergyIso.mix(lo, hi, share);
                const sel = p.id === this.selected, hov = p.id === this.hovered;
                const stroke = sel ? (dark ? '#fff' : '#111827') : hov ? '#f97316' : EnergyIso.shade(base, -0.25);
                const sw = sel || hov ? 1.6 : 0.6;
                const faces = EnergyIso.box(x, y, 0, 0.95, 1.65, h);

                parts.push(`<g class="en-pv" data-en-panel="${SolarRoof.esc(p.id)}" data-en-string="${SolarRoof.esc(s.id)}">`);
                for (const f of faces) {
                    parts.push(poly(f.points, f.side === 'top' ? EnergyIso.shade(base, 0.08) : EnergyIso.shade(base, f.side === 'left' ? -0.1 : -0.22),
                        `stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"`));
                }

                const top = EnergyIso.centre(faces[2]!.points.map(P));
                const text = fmt(p);

                if (text) {
                    parts.push(`<text class="en-pv-text" x="${top[0].toFixed(1)}" y="${(top[1] + 3).toFixed(1)}">${SolarRoof.esc(text)}</text>`);
                }
                parts.push('</g>');
            }
        });

        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        const minX = Math.min(...xs) - 8, minY = Math.min(...ys) - 22, w = Math.max(...xs) - minX + 8, h = Math.max(...ys) - minY + 8;

        this.svg.setAttribute('viewBox', `${minX.toFixed(1)} ${minY.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}`);
        this.svg.innerHTML = parts.join('') + labels.join('');
    }

    private bind(): void {
        const hit = (t: EventTarget | null): {string: string; panel: RoofPanel} | null => {
            const g = t instanceof Element ? t.closest<SVGGElement>('[data-en-panel]') : null;

            if (g === null) {
                return null;
            }

            const s = this.strings.find((x) => x.id === g.dataset.enString);
            const p = s?.panels.find((x) => x.id === g.dataset.enPanel);

            return s && p ? {string: s.id, panel: {...p}} : null;
        };

        this.element.addEventListener('pointerover', (e) => {
            const h = hit(e.target);
            const id = h?.panel.id ?? null;

            if (id === this.hovered) {
                return;
            }
            this.hovered = id;
            this.paint();

            const r = this.element.getBoundingClientRect();

            this.events.emit('panelHover', h === null ? null : {...h, x: e.clientX - r.left, y: e.clientY - r.top});
        });
        this.element.addEventListener('pointerleave', () => {
            if (this.hovered !== null) {
                this.hovered = null;
                this.paint();
                this.events.emit('panelHover', null);
            }
        });
        this.element.addEventListener('click', (e) => {
            const h = hit(e.target);

            if (h !== null) {
                this.events.emit('panelClick', h);
                this.select(h.panel.id);
            }
        });
    }

    private static esc(s: string): string {
        return s.replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]!));
    }

    private static copy<T>(v: T): T {
        return JSON.parse(JSON.stringify(v)) as T;
    }
}
