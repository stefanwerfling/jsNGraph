import { Color } from '../util/Color';
import { ChartScale } from './ChartScale';
import { ChartSurface } from './ChartSurface';
import { ChartThemeTokens } from './ChartTheme';
import {
    FiberElement, FiberKind, LinkBudget, LinkBudgetResult, LinkBudgetRules, LinkBudgetScenario, LinkBudgetStatus, LinkBudgetStep
} from './LinkBudget';
import { LinkBudgetLayout, LinkBudgetNode, LinkBudgetPlan, LinkBudgetPoint, LinkBudgetWire } from './LinkBudgetLayout';

export interface LinkBudgetViewOptions {
    elements?: FiberElement[];
    rules?: Partial<LinkBudgetRules>;
    scenario?: LinkBudgetScenario;
    /** Speed of the light dots (0 = still, default 1). */
    speed?: number;
    /** Power profile under the schematic (default true). */
    profile?: boolean;
    /** Splitter outputs drawn besides the main one (default 3). */
    branches?: number;
    /** Colours of the status levels. */
    statusColors?: Partial<Record<LinkBudgetStatus, string>>;
    theme?: 'dark' | 'light' | Partial<ChartThemeTokens>;
}

export interface LinkBudgetHover {
    /** 'element' or 'cable' (a cable is named by the element it leads into). */
    type: 'element' | 'cable';
    id: string;
    index: number;
    step: Readonly<LinkBudgetStep>;
}

export interface LinkBudgetViewEvents extends Record<string, unknown> {
    hover: LinkBudgetHover | null;
    /** Element id, or null when cleared. */
    select: string | null;
    /** A new result after any data / rules / scenario change. */
    change: Readonly<LinkBudgetResult>;
}

interface Target {
    type: 'element' | 'cable';
    id: string;
    index: number;
}

/**
 * Optical power budget of one fibre path, drawn as a schematic: the elements
 * left → right with their glyphs, each splitter stepping the path down and
 * fanning out its other outputs, cables coloured by kind with their length,
 * light travelling along them (dimmer as the power drops), the power after
 * every element, and under it the power profile aligned to the same columns
 * with the planning target and the loss-of-signal level. Hover names any
 * element or cable, click selects an element.
 */
export class LinkBudgetView extends ChartSurface<LinkBudgetViewEvents> {

    public static readonly STATUS_COLORS: Readonly<Record<LinkBudgetStatus, string>> = Object.freeze({
        normal: '#22a565', marginal: '#e9a23b', los: '#e5484d', overload: '#8b5cf6'
    });

    private elements: FiberElement[] = [];
    private rules: LinkBudgetRules = {...LinkBudget.RULES};
    private scenario: LinkBudgetScenario = {label: 'Normal'};
    private result: LinkBudgetResult = LinkBudget.compute([]);
    private plan: LinkBudgetPlan = LinkBudgetLayout.place([], LinkBudget.compute([]));
    private speed: number;
    private showProfile: boolean;
    private branches: number;
    private statusColors: Record<LinkBudgetStatus, string>;
    private selected: string | null = null;
    private hover: Target | null = null;
    private outside: string | null = null;
    private pointer: {x: number; y: number} | null = null;
    private view = {s: 1, ox: 0, oy: 0};
    private profileRect = {x: 0, y: 0, w: 0, h: 0};
    private phase = 0;
    private lastTime = -1;

    public constructor(container: HTMLElement, options: LinkBudgetViewOptions = {}) {
        super(container, options.theme ?? 'dark');
        this.speed = Math.max(0, options.speed ?? 1);
        this.showProfile = options.profile ?? true;
        this.branches = options.branches ?? 3;
        this.statusColors = {...LinkBudgetView.STATUS_COLORS, ...options.statusColors};
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.canvas.addEventListener('click', this.onClick);
        this.setData(options.elements ?? [], options.rules, options.scenario);
    }

    // ---- public API ------------------------------------------------------------------------------------------

    public setData(elements: ReadonlyArray<FiberElement>, rules?: Partial<LinkBudgetRules>, scenario?: LinkBudgetScenario): void {
        this.elements = elements.map((e) => ({...e, cable: e.cable !== undefined ? {...e.cable} : undefined}));
        if (rules !== undefined) {
            this.rules = {...LinkBudget.RULES, ...rules};
        }
        if (scenario !== undefined) {
            this.scenario = {...scenario};
        }
        this.recompute();
    }

    public getElements(): FiberElement[] {
        return this.elements.map((e) => ({...e, cable: e.cable !== undefined ? {...e.cable} : undefined}));
    }

    public setRules(rules: Partial<LinkBudgetRules>): void {
        this.rules = {...LinkBudget.RULES, ...rules};
        this.recompute();
    }

    public getRules(): LinkBudgetRules {
        return {...this.rules, splitters: {...this.rules.splitters}, cables: {...this.rules.cables}};
    }

    public setScenario(scenario: LinkBudgetScenario): void {
        this.scenario = {...scenario};
        this.recompute();
    }

    public getResult(): LinkBudgetResult {
        return LinkBudgetView.copyResult(this.result);
    }

    /** Select an element by id (null clears); fires `select`. */
    public select(id: string | null): void {
        const next = id !== null && this.plan.nodes.some((n) => n.id === id) ? id : null;
        if (next !== this.selected) {
            this.selected = next;
            this.events.emit('select', next);
        }
        this.redraw();
    }

    public getSelection(): string | null {
        return this.selected;
    }

    /** Light one element or cable (`<id>:cable`) from outside, e.g. a hovered list row; null clears. */
    public highlight(id: string | null): void {
        this.outside = id;
        this.redraw();
    }

    public setSpeed(speed: number): void {
        this.speed = Number.isFinite(speed) ? Math.max(0, speed) : this.speed;
        this.lastTime = -1;
        this.redraw();
    }

    public getSpeed(): number {
        return this.speed;
    }

    public setProfile(on: boolean): void {
        this.showProfile = on;
        this.redraw();
    }

    public statusColor(status: LinkBudgetStatus): string {
        return this.statusColors[status];
    }

    /** Colour of a power level along the path (target / LOS only; overload applies at the receiver). */
    public powerColor(dbm: number): string {
        const s = LinkBudget.status(dbm, this.rules);

        return this.statusColors[s === 'overload' ? 'normal' : s];
    }

    public override destroy(): void {
        this.canvas.removeEventListener('pointermove', this.onMove);
        this.canvas.removeEventListener('pointerleave', this.onLeave);
        this.canvas.removeEventListener('click', this.onClick);
        super.destroy();
    }

    // ---- model -----------------------------------------------------------------------------------------------

    private static copyResult(r: LinkBudgetResult): LinkBudgetResult {
        return {...r, ratios: [...r.ratios], breakdown: {...r.breakdown},
            steps: r.steps.map((s) => ({...s, parts: {...s.parts}}))};
    }

    private recompute(): void {
        this.result = LinkBudget.compute(this.elements, this.rules, this.scenario);
        this.plan = LinkBudgetLayout.place(this.elements, this.result, {branches: this.branches});
        if (this.selected !== null && !this.plan.nodes.some((n) => n.id === this.selected)) {
            this.selected = null;
            this.events.emit('select', null);
        }
        this.hover = null;
        this.events.emit('change', LinkBudgetView.copyResult(this.result));
        this.redraw();
    }

    private stepOf(t: Target): LinkBudgetStep | undefined {
        return this.result.steps.find((s) => s.index === t.index && s.type === t.type);
    }

    // ---- drawing ---------------------------------------------------------------------------------------------

    private get dark(): boolean {
        const c = Color.parse(this.theme.background);

        return c === null || c.r + c.g + c.b < 384;
    }

    private fit(): void {
        const profileH = this.showProfile ? Math.max(120, Math.min(220, this.height * 0.3)) : 0;
        const top = 34;
        const h = this.height - profileH - top - (this.showProfile ? 6 : 0);
        const s = Math.min(1.5, (this.width - 16) / Math.max(1, this.plan.width), h / Math.max(1, this.plan.height));
        this.view = {
            s,
            ox: (this.width - this.plan.width * s) / 2,
            oy: top + Math.max(0, (h - this.plan.height * s) / 2)
        };
        this.profileRect = {x: 56, y: this.height - profileH + 20, w: this.width - 72, h: profileH - 44};
    }

    private sx(x: number): number {
        return this.view.ox + x * this.view.s;
    }

    private sy(y: number): number {
        return this.view.oy + y * this.view.s;
    }

    protected draw(ctx: CanvasRenderingContext2D, timeMs: number): boolean {
        this.fit();
        if (this.lastTime >= 0) {
            this.phase += Math.max(0, Math.min(0.1, (timeMs - this.lastTime) / 1000)) * this.speed;
        }
        this.lastTime = this.speed > 0 ? timeMs : -1;

        this.drawDots(ctx);
        this.drawLegendTitle(ctx);
        const lit = this.litId();
        this.plan.branches.forEach((b) => this.drawBranch(ctx, b.points, this.wireColor(this.elementById(b.ghost?.id)?.cable?.kind
            ?? this.nextKind(b.splitter)), b.ghost, b.more, b.power));
        this.plan.wires.forEach((w) => this.drawWire(ctx, w, lit === w.id));
        if (this.speed > 0 || this.phase > 0) {
            this.drawLight(ctx);
        }
        this.plan.nodes.forEach((n) => this.drawNode(ctx, n, lit === n.id));
        this.plan.wires.forEach((w) => this.drawWireLabel(ctx, w, lit === w.id));
        if (this.showProfile) {
            this.drawProfile(ctx, lit);
        }
        this.drawTooltip(ctx);

        return this.speed > 0 && this.plan.nodes.length > 1;
    }

    private litId(): string | null {
        return this.hover?.id ?? this.outside;
    }

    private elementById(id: string | undefined): FiberElement | undefined {
        return id === undefined ? undefined : this.elements.find((e) => e.id === id);
    }

    private nextKind(splitterId: string): string {
        const i = this.plan.nodes.findIndex((n) => n.id === splitterId);

        return this.plan.nodes[i + 1]?.element.cable?.kind ?? 'patch';
    }

    private wireColor(kind: string): string {
        return this.rules.cables[kind]?.color ?? this.theme.line;
    }

    private drawDots(ctx: CanvasRenderingContext2D): void {
        const step = 22;
        ctx.save();
        ctx.fillStyle = this.theme.grid;
        const bottom = this.showProfile ? this.profileRect.y - 30 : this.height;
        for (let y = 10; y < bottom; y += step) {
            for (let x = 10; x < this.width; x += step) {
                ctx.fillRect(x, y, 1.4, 1.4);
            }
        }
        ctx.restore();
    }

    private drawLegendTitle(ctx: CanvasRenderingContext2D): void {
        const r = this.result;
        ctx.save();
        ctx.font = `600 12px ${ChartSurface.FONT_FAMILY}`;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.fillStyle = this.theme.title;
        const text = `${this.scenario.label} · Rx ${LinkBudget.format(r.rx, 'dBm')} · ${LinkBudget.format(r.margin, 'dB')} left`;
        ctx.fillStyle = this.statusColors[r.status];
        ctx.beginPath();
        ctx.arc(16, 17, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = this.theme.title;
        ctx.fillText(text, 26, 17);
        ctx.restore();
    }

    private static roundedPath(ctx: CanvasRenderingContext2D, pts: ReadonlyArray<LinkBudgetPoint>, radius: number): void {
        ctx.beginPath();
        const first = pts[0];
        if (first === undefined) {
            return;
        }
        ctx.moveTo(first.x, first.y);
        for (let i = 1; i < pts.length - 1; i++) {
            const a = pts[i - 1]!, b = pts[i]!, c = pts[i + 1]!;
            const r = Math.min(radius, Math.hypot(b.x - a.x, b.y - a.y) / 2, Math.hypot(c.x - b.x, c.y - b.y) / 2);
            ctx.arcTo(b.x, b.y, c.x, c.y, r);
        }
        const last = pts[pts.length - 1]!;
        ctx.lineTo(last.x, last.y);
    }

    private screen(points: ReadonlyArray<LinkBudgetPoint>): LinkBudgetPoint[] {
        return points.map((p) => ({x: this.sx(p.x), y: this.sy(p.y)}));
    }

    private drawWire(ctx: CanvasRenderingContext2D, w: LinkBudgetWire, lit: boolean): void {
        ctx.save();
        ctx.strokeStyle = this.wireColor(w.kind);
        ctx.lineWidth = (lit ? 4.5 : 2.6) * Math.min(1.2, Math.max(0.7, this.view.s));
        ctx.lineCap = 'round';
        LinkBudgetView.roundedPath(ctx, this.screen(w.points), 12 * this.view.s);
        ctx.stroke();
        ctx.fillStyle = ctx.strokeStyle;
        const mid = w.points.length === 4 ? [w.points[2]!] : [];
        for (const p of mid) {
            ctx.beginPath();
            ctx.arc(this.sx(p.x), this.sy(p.y), 2.4, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();
    }

    private drawWireLabel(ctx: CanvasRenderingContext2D, w: LinkBudgetWire, lit: boolean): void {
        if (w.length <= 0) {
            return;
        }
        const kind = this.rules.cables[w.kind];
        const x = this.sx(w.label.x);
        const y = this.sy(w.label.y);
        const size = Math.max(9, Math.min(11.5, 10.5 * this.view.s));
        ctx.save();
        ctx.font = `${lit ? 700 : 600} ${size}px ${ChartSurface.FONT_FAMILY}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.lineWidth = 3;
        ctx.strokeStyle = this.theme.background;
        const color = this.wireColor(w.kind);
        const name = (kind?.label ?? w.kind).replace(/ cable| cord/i, '');
        const len = w.length >= 1000 ? `${(w.length / 1000).toFixed(w.length % 1000 === 0 ? 0 : 2)} km` : `${Math.round(w.length)} m`;
        ctx.strokeText(name, x, y - 5 - size);
        ctx.strokeText(len, x, y - 4);
        ctx.fillStyle = color;
        ctx.fillText(name, x, y - 5 - size);
        ctx.font = `${size}px ${ChartSurface.FONT_FAMILY}`;
        ctx.fillText(len, x, y - 4);
        ctx.restore();
    }

    private drawBranch(ctx: CanvasRenderingContext2D, points: ReadonlyArray<LinkBudgetPoint>, color: string,
        ghost: FiberElement | null, more: number, power: number): void {
        const pts = this.screen(points);
        const end = pts[pts.length - 1]!;
        ctx.save();
        ctx.globalAlpha = 0.55;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.8 * Math.min(1.2, Math.max(0.7, this.view.s));
        LinkBudgetView.roundedPath(ctx, pts, 10 * this.view.s);
        ctx.stroke();
        ctx.globalAlpha = 1;
        const half = 18 * this.view.s;
        if (ghost !== null) {
            ctx.globalAlpha = 0.5;
            this.drawGlyph(ctx, ghost.kind, end.x + half, end.y, this.view.s, ghost.ratio);
            ctx.globalAlpha = 0.85;
            ctx.font = `${Math.max(8.5, 9.5 * this.view.s)}px ${ChartSurface.FONT_FAMILY}`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = this.powerColor(power - (ghost.loss ?? 0));
            ctx.fillText(LinkBudget.format(power, 'dBm'), end.x + half * 2 + 4, end.y);
        } else {
            const label = `+${more}`;
            ctx.font = `600 ${Math.max(9, 10 * this.view.s)}px ${ChartSurface.FONT_FAMILY}`;
            const w = ctx.measureText(label).width + 16;
            const h = 16;
            ctx.fillStyle = this.theme.background;
            ctx.strokeStyle = this.theme.axis;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect(end.x, end.y - h / 2, w, h, h / 2);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = this.theme.text;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, end.x + w / 2, end.y + 0.5);
        }
        ctx.restore();
    }

    private drawLight(ctx: CanvasRenderingContext2D): void {
        const spacing = 46;
        const v = 70;
        const head = (this.phase * v) % spacing;
        const total = LinkBudgetLayout.pathLength(this.plan.path);
        const nodes = this.plan.nodes;
        const range = Math.max(1, this.result.tx - this.rules.sensitivity);
        const powerAt = (d: number): number => {
            let p = this.result.tx;
            for (const n of nodes) {
                if (n.along <= d) {
                    p = n.out;
                }
            }

            return p;
        };
        const base = this.dark ? '#ffffff' : '#ff8a42';
        ctx.save();
        ctx.fillStyle = base;
        const dot = (x: number, y: number, power: number): void => {
            const k = Math.max(0.15, Math.min(1, (power - this.rules.sensitivity) / range));
            ctx.globalAlpha = 0.25 + 0.75 * k;
            ctx.beginPath();
            ctx.arc(this.sx(x), this.sy(y), (1.4 + 1.8 * k) * Math.min(1.3, Math.max(0.7, this.view.s)), 0, Math.PI * 2);
            ctx.fill();
        };
        for (let d = head; d < total; d += spacing) {
            const p = LinkBudgetLayout.at(this.plan.path, d);
            dot(p.x, p.y, powerAt(d));
        }
        for (const b of this.plan.branches) {
            const len = LinkBudgetLayout.pathLength(b.points);
            const first = ((head - b.along) % spacing + spacing) % spacing;
            for (let d = first; d < len; d += spacing) {
                const p = LinkBudgetLayout.at(b.points, d);
                dot(p.x, p.y, b.power);
            }
        }
        ctx.restore();
    }

    private drawNode(ctx: CanvasRenderingContext2D, n: LinkBudgetNode, lit: boolean): void {
        const x = this.sx(n.x);
        const y = this.sy(n.y);
        const s = this.view.s;
        const sel = this.selected === n.id;
        ctx.save();
        this.drawGlyph(ctx, n.element.kind, x, y, s, n.element.ratio);
        if (sel || lit) {
            ctx.strokeStyle = this.theme.marker;
            ctx.lineWidth = sel ? 1.6 : 1.2;
            ctx.setLineDash(sel ? [4, 3] : []);
            ctx.beginPath();
            ctx.roundRect(x - 26 * s, y - 28 * s, 52 * s, 56 * s, 6);
            ctx.stroke();
            ctx.setLineDash([]);
        }
        const size = Math.max(9.5, Math.min(12.5, 11.5 * s));
        ctx.font = `600 ${size}px ${ChartSurface.FONT_FAMILY}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.lineWidth = 3;
        ctx.strokeStyle = this.theme.background;
        const ly = y + 26 * s;
        ctx.strokeText(n.element.label, x, ly);
        ctx.fillStyle = this.theme.title;
        ctx.fillText(n.element.label, x, ly);
        ctx.font = `600 ${size - 1}px ${ChartSurface.FONT_FAMILY}`;
        const power = LinkBudget.format(n.out, 'dBm');
        ctx.strokeText(power, x, ly + size + 2);
        const last = n === this.plan.nodes[this.plan.nodes.length - 1];
        ctx.fillStyle = last ? this.statusColors[this.result.status] : this.powerColor(n.out);
        ctx.fillText(power, x, ly + size + 2);
        if (sel) {
            const lossText = `−${n.in - n.out < 0.005 ? '0.00' : (n.in - n.out).toFixed(2)} dB`;
            const margin = `${LinkBudget.format(n.out - this.rules.sensitivity, 'dB')} to LOS`;
            ctx.font = `600 ${size}px ${ChartSurface.FONT_FAMILY}`;
            const w = Math.max(ctx.measureText(power).width, ctx.measureText(margin).width) + 16;
            const bx = x + 18 * s;
            const by = y - 30 * s - 36;
            ctx.fillStyle = this.theme.background;
            ctx.strokeStyle = this.theme.axis;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect(bx, by, w, 34, 5);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = this.statusColors.normal;
            ctx.fillRect(bx, by + 4, 2.5, 26);
            ctx.textAlign = 'left';
            ctx.fillStyle = this.theme.title;
            ctx.fillText(power, bx + 8, by + 4);
            ctx.font = `${size - 1.5}px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillStyle = this.theme.text;
            ctx.fillText(margin, bx + 8, by + 19);
            ctx.fillStyle = this.statusColors.los;
            ctx.textAlign = 'right';
            ctx.fillText(lossText, bx - 4, by + 4);
        }
        ctx.restore();
    }

    /** One element glyph centred at (x, y), `s` = world scale. */
    private drawGlyph(ctx: CanvasRenderingContext2D, kind: FiberKind, x: number, y: number, s: number, ratio?: number): void {
        const ink = this.theme.title;
        const fill = this.theme.background;
        const accent = this.theme.marker;
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(s, s);
        ctx.lineWidth = 1.3;
        ctx.strokeStyle = ink;
        ctx.fillStyle = fill;
        const box = (w: number, h: number, r = 3): void => {
            ctx.beginPath();
            ctx.roundRect(-w / 2, -h / 2, w, h, r);
            ctx.fill();
            ctx.stroke();
        };
        const ports = (cols: number, rows: number, w: number, h: number): void => {
            ctx.lineWidth = 1;
            for (let r = 0; r < rows; r++) {
                for (let c = 0; c < cols; c++) {
                    ctx.beginPath();
                    ctx.arc(-w / 2 + (c + 0.5) * w / cols, -h / 2 + (r + 0.5) * h / rows, 1.8, 0, Math.PI * 2);
                    ctx.stroke();
                }
            }
        };
        switch (kind) {
            case 'olt': {
                box(30, 46, 3);
                const leds = ['#22a565', '#e9a23b', '#22a565', '#22a565'];
                for (let i = 0; i < 4; i++) {
                    const ry = -17 + i * 11;
                    ctx.strokeStyle = this.theme.axis;
                    ctx.strokeRect(-11, ry - 3, 12, 6);
                    ctx.fillStyle = leds[i]!;
                    ctx.beginPath();
                    ctx.arc(7, ry, 1.8, 0, Math.PI * 2);
                    ctx.fill();
                }
                break;
            }
            case 'odf':
                box(32, 36, 3);
                ports(4, 2, 26, 22);
                break;
            case 'adapter':
                box(32, 24, 3);
                ports(4, 1, 26, 12);
                break;
            case 'closure':
                ctx.beginPath();
                ctx.arc(0, 0, 12, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(-10, 10);
                ctx.lineTo(10, -10);
                ctx.stroke();
                break;
            case 'splitter': {
                box(26, 36, 4);
                ctx.beginPath();
                ctx.moveTo(-7, 0);
                ctx.lineTo(0, 0);
                ctx.moveTo(0, 0);
                ctx.lineTo(7, -8);
                ctx.moveTo(0, 0);
                ctx.lineTo(7, 8);
                ctx.moveTo(0, 0);
                ctx.lineTo(7, 0);
                ctx.stroke();
                if (ratio !== undefined && ratio > 1) {
                    const label = `1:${ratio}`;
                    ctx.font = `700 9.5px ${ChartSurface.FONT_FAMILY}`;
                    const w = ctx.measureText(label).width + 10;
                    ctx.fillStyle = accent;
                    ctx.beginPath();
                    ctx.roundRect(-w / 2, -34, w, 13, 6.5);
                    ctx.fill();
                    ctx.fillStyle = '#fff';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(label, 0, -27.3);
                }
                break;
            }
            case 'roset':
                box(22, 22, 3);
                ctx.beginPath();
                ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
                ctx.stroke();
                ctx.fillStyle = ink;
                ctx.beginPath();
                ctx.arc(0, 0, 1.8, 0, Math.PI * 2);
                ctx.fill();
                break;
            case 'ont':
                ctx.beginPath();
                ctx.moveTo(-9, -5);
                ctx.lineTo(-12, -16);
                ctx.moveTo(9, -5);
                ctx.lineTo(12, -16);
                ctx.stroke();
                box(32, 12, 3);
                ['#22a565', '#22a565', '#e5484d'].forEach((c, i) => {
                    ctx.fillStyle = c;
                    ctx.beginPath();
                    ctx.arc(-7 + i * 5, 0, 1.5, 0, Math.PI * 2);
                    ctx.fill();
                });
                break;
            default:
                box(28, 24, 5);
        }
        ctx.restore();
    }

    private profileX(): Map<string, number> {
        const map = new Map<string, number>();
        this.plan.nodes.forEach((n) => map.set(n.id, this.sx(n.x)));

        return map;
    }

    private profileRange(): {min: number; max: number} {
        const lo = Math.min(this.rules.sensitivity, this.result.rx) - 4;
        const hi = Math.max(this.result.tx, 0) + 2;

        return {min: Math.floor(lo / 5) * 5, max: Math.ceil(hi / 5) * 5};
    }

    private drawProfile(ctx: CanvasRenderingContext2D, lit: string | null): void {
        const rect = this.profileRect;
        if (rect.h < 40 || this.plan.nodes.length === 0) {
            return;
        }
        const range = this.profileRange();
        const xs = this.profileX();
        const toY = (v: number): number => ChartScale.toPx(v, range, rect.y + rect.h, rect.y);
        ctx.save();
        ctx.strokeStyle = this.theme.axis;
        ctx.beginPath();
        ctx.moveTo(0, rect.y - 26.5);
        ctx.lineTo(this.width, rect.y - 26.5);
        ctx.stroke();
        this.drawYAxis(rect, range, {grid: true, maxTicks: Math.max(3, Math.floor(rect.h / 22)), format: (v) => String(v)});
        ctx.font = `600 11px ${ChartSurface.FONT_FAMILY}`;
        ctx.fillStyle = this.theme.title;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText('Power along the path (dBm)', rect.x, rect.y - 5);

        // thresholds
        const line = (v: number, color: string, label: string, below = false): void => {
            const y = Math.round(toY(v)) + 0.5;
            ctx.strokeStyle = color;
            ctx.setLineDash([5, 4]);
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(rect.x, y);
            ctx.lineTo(rect.x + rect.w, y);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = color;
            ctx.textAlign = 'left';
            ctx.textBaseline = below ? 'top' : 'bottom';
            ctx.font = `600 10px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillText(`${label} ${v}`, rect.x + 5, below ? y + 2 : y - 1);
        };
        line(this.rules.ideal, this.statusColors.marginal, 'target');
        line(this.rules.sensitivity, this.statusColors.los, 'LOS', true);

        // curve: each element drops at its column, each cable slopes from the previous column
        const pts: LinkBudgetPoint[] = [];
        let prevX = this.sx(this.plan.nodes[0]!.x);
        pts.push({x: rect.x, y: toY(this.result.tx)});
        for (const st of this.result.steps) {
            if (st.type === 'cable') {
                const x = xs.get(this.elements[st.index]!.id) ?? prevX;
                pts.push({x: prevX + 18 * this.view.s, y: toY(st.in)});
                pts.push({x: x - 18 * this.view.s, y: toY(st.out)});
            } else {
                const x = xs.get(st.id) ?? prevX;
                pts.push({x, y: toY(st.in)});
                pts.push({x, y: toY(st.out)});
                prevX = x;
            }
        }
        pts.push({x: rect.x + rect.w, y: toY(this.result.rx + this.result.breakdown.reserve)});
        const color = this.statusColors[this.result.status];
        const grad = ctx.createLinearGradient(0, rect.y, 0, rect.y + rect.h);
        grad.addColorStop(0, Color.withAlpha(color, 0.22));
        grad.addColorStop(1, Color.withAlpha(color, 0));
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(pts[0]!.x, rect.y + rect.h);
        pts.forEach((p) => ctx.lineTo(p.x, p.y));
        ctx.lineTo(pts[pts.length - 1]!.x, rect.y + rect.h);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.stroke();

        // columns + names on the axis
        ctx.font = `10px ${ChartSurface.FONT_FAMILY}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        let lastRight = -Infinity;
        for (const n of this.plan.nodes) {
            const x = xs.get(n.id)!;
            const on = lit === n.id || this.selected === n.id;
            ctx.strokeStyle = on ? this.theme.marker : this.theme.grid;
            ctx.lineWidth = on ? 1.5 : 1;
            ctx.beginPath();
            ctx.moveTo(x, rect.y);
            ctx.lineTo(x, rect.y + rect.h);
            ctx.stroke();
            if (on) {
                ctx.fillStyle = this.theme.marker;
                ctx.beginPath();
                ctx.arc(x, toY(n.out), 4, 0, Math.PI * 2);
                ctx.fill();
            }
            const w = ctx.measureText(n.element.label).width;
            if (x - w / 2 > lastRight + 4 || on) {
                ctx.fillStyle = on ? this.theme.marker : this.theme.text;
                ctx.fillText(n.element.label, x, rect.y + rect.h + 5);
                lastRight = x + w / 2;
            }
        }
        if (lit !== null && lit.endsWith(':cable')) {
            const w = this.plan.wires.find((p) => p.id === lit);
            const n = this.plan.nodes.findIndex((p) => p.index === w?.index);
            const a = this.plan.nodes[n - 1], b = this.plan.nodes[n];
            if (a !== undefined && b !== undefined) {
                ctx.fillStyle = Color.withAlpha(this.theme.marker, 0.12);
                ctx.fillRect(this.sx(a.x), rect.y, this.sx(b.x) - this.sx(a.x), rect.h);
            }
        }
        ctx.restore();
    }

    private drawTooltip(ctx: CanvasRenderingContext2D): void {
        if (this.hover === null || this.pointer === null) {
            return;
        }
        const st = this.stepOf(this.hover);
        if (st === undefined) {
            return;
        }
        const lines: string[] = [];
        if (st.type === 'cable') {
            const kind = this.rules.cables[st.kind];
            lines.push(`${st.label}  ${Math.round(st.to - st.from).toLocaleString('en')} m`);
            lines.push(`${(st.loss / Math.max(1e-9, (st.to - st.from) / 1000)).toFixed(2)} dB/km${kind !== undefined ? '' : ''}`);
        } else {
            lines.push(`${st.label}  (${st.kind})`);
            const p = st.parts;
            const parts = [p.connectors > 0 ? `conn ${p.connectors.toFixed(2)}` : '', p.splices > 0 ? `splice ${p.splices.toFixed(2)}` : '',
                p.splitter > 0 ? `split ${p.splitter.toFixed(2)}` : '', p.extra > 0 ? `extra ${p.extra.toFixed(2)}` : '']
                .filter((t) => t !== '');
            if (parts.length > 0) {
                lines.push(parts.join(' · '));
            }
            lines.push(`at ${Math.round(st.from).toLocaleString('en')} m`);
        }
        lines.push(`in ${LinkBudget.format(st.in, 'dBm')} → out ${LinkBudget.format(st.out, 'dBm')}`);
        lines.push(`loss ${LinkBudget.format(st.loss, 'dB')}`);
        ctx.save();
        ctx.font = `11.5px ${ChartSurface.FONT_FAMILY}`;
        const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 18;
        const h = lines.length * 16 + 10;
        let x = this.pointer.x + 14;
        let y = this.pointer.y + 14;
        if (x + w > this.width - 4) {
            x = this.pointer.x - w - 10;
        }
        if (y + h > this.height - 4) {
            y = this.pointer.y - h - 10;
        }
        ctx.fillStyle = this.dark ? 'rgba(12,17,30,0.95)' : 'rgba(255,255,255,0.97)';
        ctx.strokeStyle = this.theme.axis;
        ctx.beginPath();
        ctx.roundRect(Math.max(4, x), Math.max(4, y), w, h, 6);
        ctx.fill();
        ctx.stroke();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        lines.forEach((l, i) => {
            ctx.font = `${i === 0 ? 600 : 400} 11.5px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillStyle = i === 0 ? this.theme.title : i === lines.length - 1 ? this.statusColors.los : this.theme.text;
            ctx.fillText(l, Math.max(4, x) + 9, Math.max(4, y) + 6 + i * 16);
        });
        ctx.restore();
    }

    // ---- interaction -----------------------------------------------------------------------------------------

    private hit(px: number, py: number): Target | null {
        const s = this.view.s;
        for (const n of this.plan.nodes) {
            if (Math.abs(px - this.sx(n.x)) <= 24 * s && Math.abs(py - this.sy(n.y)) <= 26 * s + 6) {
                return {type: 'element', id: n.id, index: n.index};
            }
        }
        const wx = (px - this.view.ox) / s;
        const wy = (py - this.view.oy) / s;
        let best: LinkBudgetWire | null = null;
        let bestD = 7 / s;
        for (const w of this.plan.wires) {
            const d = LinkBudgetLayout.distance(w.points, wx, wy);
            if (d < bestD) {
                bestD = d;
                best = w;
            }
        }
        if (best !== null) {
            return {type: 'cable', id: best.id, index: best.index};
        }
        // profile columns
        const r = this.profileRect;
        if (this.showProfile && py >= r.y && py <= r.y + r.h + 16) {
            let near: LinkBudgetNode | null = null;
            let nd = 14;
            for (const n of this.plan.nodes) {
                const d = Math.abs(px - this.sx(n.x));
                if (d < nd) {
                    nd = d;
                    near = n;
                }
            }
            if (near !== null) {
                return {type: 'element', id: near.id, index: near.index};
            }
        }

        return null;
    }

    private readonly onMove = (e: PointerEvent): void => {
        this.pointer = this.local(e);
        const t = this.hit(this.pointer.x, this.pointer.y);
        const changed = (t?.id ?? null) !== (this.hover?.id ?? null);
        this.hover = t;
        this.canvas.style.cursor = t?.type === 'element' ? 'pointer' : 'default';
        if (changed) {
            const step = t !== null ? this.stepOf(t) : undefined;
            this.events.emit('hover', t !== null && step !== undefined ? {...t, step: {...step, parts: {...step.parts}}} : null);
        }
        this.redraw();
    };

    private readonly onLeave = (): void => {
        this.pointer = null;
        if (this.hover !== null) {
            this.hover = null;
            this.events.emit('hover', null);
        }
        this.redraw();
    };

    private readonly onClick = (e: MouseEvent): void => {
        const p = this.local(e);
        const t = this.hit(p.x, p.y);
        if (t?.type === 'element') {
            this.select(this.selected === t.id ? null : t.id);
        } else if (t === null) {
            this.select(null);
        }
    };

}
