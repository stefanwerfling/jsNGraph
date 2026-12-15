import { ChartSurface } from './ChartSurface';
import { ChartTheme, ChartThemeTokens } from './ChartTheme';
import { RollingStats, WindowStats } from './RollingStats';

export interface RollingWindowChartOptions {
    values?: number[];
    /** Points per rolling window (default 13). */
    window?: number;
    /** Accent of the line, band and probe (#rrggbb, default '#36d6e7'). */
    color?: string;
    /** Title in the top-left corner ('' = none). */
    label?: string;
    /** Width of the band in standard deviations (default 1; 0 = no band). */
    sigma?: number;
    /** The probe walks along the series by itself (default true). */
    auto?: boolean;
    /** Speed of the walking probe in points per second (default: the whole series in 7 s). */
    speed?: number;
    /** Text of the chip in the top-right corner for the probe's window (null = none). */
    readout?: ((stats: WindowStats, values: readonly number[]) => string) | null;
    /** Draw the line in from the left on `setValues` (ms, default 1100; 0 = at once). */
    reveal?: number;
    /** Glow under the line (default true on dark backgrounds). */
    glow?: boolean;
    /** Faint grid behind the series (default true). */
    grid?: boolean;
    /** Canvas background (default transparent: the page's card shows through). */
    background?: string;
    theme?: 'dark' | 'light' | Partial<ChartThemeTokens>;
}

export interface RollingWindowChartEvents extends Record<string, unknown> {
    /** The probe moved (`source` pointer = the user is pointing at the series). */
    probe: {index: number; stats: WindowStats; source: 'auto' | 'pointer' | 'api'};
    /** The pointer left the chart (the probe walks on by itself again). */
    probeRelease: {index: number};
}

/**
 * A time series with a rolling-window band (centred mean ± k·σ) and a probe:
 * a translucent window that walks along the series (or follows the pointer)
 * and reports the mean, spread and slope inside it — flat on white noise,
 * climbing on a trend, jumping at a break, fanning out when the variance
 * grows. Several charts can share one probe position (`setProbe` from the
 * other's `probe` event). Draws itself in from the left on new values.
 */
export class RollingWindowChart extends ChartSurface<RollingWindowChartEvents> {

    private values: number[] = [];
    private band: {mean: Float64Array; std: Float64Array} = {mean: new Float64Array(0), std: new Float64Array(0)};
    private win: number;
    private color: string;
    private label: string;
    private sigma: number;
    private isAuto: boolean;
    private speed: number | null;
    private readonly readout: RollingWindowChartOptions['readout'];
    private readonly revealMs: number;
    private readonly glow: boolean;
    private readonly grid: boolean;
    private readonly background: string;
    private probe = 0;
    private pointer = false;
    private revealed = 1;
    private isPaused = false;
    private last = -1;

    public constructor(container: HTMLElement, options: RollingWindowChartOptions = {}) {
        super(container, {...ChartTheme.resolve(options.theme), background: options.background ?? 'transparent'});
        this.background = options.background ?? 'transparent';
        this.win = Math.max(2, Math.round(options.window ?? 13));
        this.color = options.color ?? '#36d6e7';
        this.label = options.label ?? '';
        this.sigma = Math.max(0, options.sigma ?? 1);
        this.isAuto = options.auto ?? true;
        this.speed = options.speed ?? null;
        this.readout = options.readout === undefined ? RollingWindowChart.defaultReadout : options.readout;
        this.revealMs = Math.max(0, options.reveal ?? 1100);
        this.glow = options.glow ?? true;
        this.grid = options.grid ?? true;
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerdown', this.onMove);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.canvas.style.cursor = 'crosshair';
        this.setValues(options.values ?? []);
    }

    /** True while the probe walks by itself. */
    public get auto(): boolean {
        return this.isAuto;
    }

    public get paused(): boolean {
        return this.isPaused;
    }

    /** New series (copied); draws it in from the left unless `animate` is false. */
    public setValues(values: readonly number[], options: {animate?: boolean} = {}): this {
        this.values = Array.from(values, (v) => (Number.isFinite(v) ? v : NaN));
        this.band = RollingStats.rolling(this.values, this.win);
        this.revealed = (options.animate ?? true) && this.revealMs > 0 && this.values.length > 0 ? 0 : 1;
        this.probe = Math.min(this.probe, Math.max(0, this.values.length - 1));
        this.redraw();

        return this;
    }

    public getValues(): number[] {
        return [...this.values];
    }

    /** Points per window. */
    public setWindow(window: number): this {
        if (Number.isFinite(window)) {
            this.win = Math.max(2, Math.round(window));
            this.band = RollingStats.rolling(this.values, this.win);
            this.redraw();
        }

        return this;
    }

    public getWindow(): number {
        return this.win;
    }

    /** Band width in standard deviations (0 = no band). */
    public setSigma(sigma: number): this {
        if (Number.isFinite(sigma)) {
            this.sigma = Math.max(0, sigma);
            this.redraw();
        }

        return this;
    }

    public setColor(color: string): this {
        this.color = color;
        this.redraw();

        return this;
    }

    public setLabel(label: string): this {
        this.label = label;
        this.redraw();

        return this;
    }

    /** Puts the probe at an index (fractional allowed); emits `probe` with source 'api'. */
    public setProbe(index: number): this {
        if (Number.isFinite(index) && this.values.length > 0) {
            this.probe = Math.max(0, Math.min(this.values.length - 1, index));
            this.events.emit('probe', {index: this.probe, stats: this.getStats(), source: 'api'});
            this.redraw();
        }

        return this;
    }

    public getProbe(): number {
        return this.probe;
    }

    /** Stats of the probe's window. */
    public getStats(): WindowStats {
        return RollingStats.window(this.values, this.probe, this.win);
    }

    /** Lets the probe walk (true) or stay where it is put (false). */
    public setAuto(auto: boolean): this {
        this.isAuto = auto;
        this.last = -1;
        this.redraw();

        return this;
    }

    /** Points per second (null = the whole series in 7 s). */
    public setSpeed(speed: number | null): this {
        this.speed = speed === null || !(speed > 0) ? null : speed;

        return this;
    }

    /** Freezes reveal and probe. */
    public setPaused(paused: boolean): this {
        this.isPaused = paused;
        this.last = -1;
        this.redraw();

        return this;
    }

    /** Advance reveal and probe by `seconds` (tests, pre-warm). */
    public advance(seconds: number): this {
        this.step(Math.max(0, seconds));
        this.redraw();

        return this;
    }

    public destroy(): void {
        this.canvas.removeEventListener('pointermove', this.onMove);
        this.canvas.removeEventListener('pointerdown', this.onMove);
        this.canvas.removeEventListener('pointerleave', this.onLeave);
        super.destroy();
    }

    /** Keeps the chart's own background when the theme changes. */
    protected themeChanged(): void {
        this.theme = {...this.theme, background: this.background};
    }

    /** Chip text by default: mean and spread in the window. */
    public static defaultReadout(stats: WindowStats): string {
        return `μ ${RollingWindowChart.num(stats.mean)} · σ ${RollingWindowChart.num(stats.std)}`;
    }

    /** Short number: 3 significant digits, k/M for large ones. */
    public static num(v: number): string {
        if (!Number.isFinite(v)) {
            return '–';
        }

        const a = Math.abs(v);

        if (a >= 1e6) {
            return (v / 1e6).toFixed(1) + 'M';
        }
        if (a >= 1e4) {
            return (v / 1e3).toFixed(1) + 'k';
        }

        return a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
    }

    protected draw(ctx: CanvasRenderingContext2D, timeMs: number): boolean {
        const dt = this.last < 0 ? 0 : Math.max(0, Math.min(0.1, (timeMs - this.last) / 1000));

        this.last = timeMs;
        if (!this.isPaused) {
            this.step(dt);
        }
        this.paint(ctx);

        return !this.isPaused && this.values.length > 1 && (this.revealed < 1 || (this.isAuto && !this.pointer));
    }

    private step(dt: number): void {
        const n = this.values.length;

        if (n < 2) {
            return;
        }
        if (this.revealed < 1) {
            this.revealed = Math.min(1, this.revealed + (dt * 1000) / this.revealMs);
            this.probe = Math.min(this.probe, (n - 1) * this.revealed);
            return;
        }
        if (this.isAuto && !this.pointer && dt > 0) {
            const half = this.win / 2;
            const v = this.speed ?? n / 7;
            let p = this.probe + v * dt;

            if (p > n - 1 - half + 1e-9) {
                p = half;
            }
            this.probe = Math.max(half, p);
            this.events.emit('probe', {index: this.probe, stats: this.getStats(), source: 'auto'});
        }
    }

    private paint(ctx: CanvasRenderingContext2D): void {
        const n = this.values.length;
        const W = this.width, H = this.height;
        const top = this.label !== '' || this.readout !== null ? 30 : 8;
        const plot = {x: 8, y: top, w: Math.max(10, W - 16), h: Math.max(10, H - top - 8)};
        const [r, g, b] = RollingWindowChart.rgb(this.color);
        const rgba = (a: number): string => `rgba(${r},${g},${b},${a})`;

        if (this.grid) {
            ctx.strokeStyle = this.theme.grid;
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (let k = 1; k < 8; k++) {
                const x = Math.round(plot.x + (plot.w * k) / 8) + 0.5;
                ctx.moveTo(x, plot.y);
                ctx.lineTo(x, plot.y + plot.h);
            }
            for (let k = 1; k < 4; k++) {
                const y = Math.round(plot.y + (plot.h * k) / 4) + 0.5;
                ctx.moveTo(plot.x, y);
                ctx.lineTo(plot.x + plot.w, y);
            }
            ctx.stroke();
        }

        if (n >= 2) {
            const range = this.range();
            const X = (i: number): number => plot.x + (i / (n - 1)) * plot.w;
            const Y = (v: number): number => plot.y + plot.h - ((v - range.min) / (range.max - range.min)) * plot.h;
            const end = Math.max(1, Math.floor((n - 1) * this.revealed));
            const {mean, std} = this.band;

            // band: rolling mean ± k·σ
            if (this.sigma > 0) {
                ctx.beginPath();
                for (let i = 0; i <= end; i++) {
                    const y = Y(mean[i]! + this.sigma * std[i]!);
                    i === 0 ? ctx.moveTo(X(i), y) : ctx.lineTo(X(i), y);
                }
                for (let i = end; i >= 0; i--) {
                    ctx.lineTo(X(i), Y(mean[i]! - this.sigma * std[i]!));
                }
                ctx.closePath();
                ctx.fillStyle = rgba(0.16);
                ctx.fill();
                ctx.strokeStyle = rgba(0.28);
                ctx.lineWidth = 0.8;
                ctx.stroke();
            }

            // series
            const line = (from: number, to: number): void => {
                ctx.beginPath();
                let pen = false;

                for (let i = from; i <= to; i++) {
                    const v = this.values[i]!;

                    if (!Number.isFinite(v)) {
                        pen = false;
                        continue;
                    }
                    pen ? ctx.lineTo(X(i), Y(v)) : ctx.moveTo(X(i), Y(v));
                    pen = true;
                }
            };

            ctx.save();
            line(0, end);
            if (this.glow) {
                ctx.shadowColor = this.color;
                ctx.shadowBlur = 8;
            }
            ctx.strokeStyle = rgba(0.95);
            ctx.lineWidth = 1.3;
            ctx.lineJoin = 'round';
            ctx.stroke();
            ctx.restore();

            // rolling mean
            ctx.beginPath();
            for (let i = 0; i <= end; i++) {
                i === 0 ? ctx.moveTo(X(i), Y(mean[i]!)) : ctx.lineTo(X(i), Y(mean[i]!));
            }
            ctx.setLineDash([3, 3]);
            ctx.strokeStyle = 'rgba(255,255,255,0.35)';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.setLineDash([]);

            // the probe
            if (this.revealed >= 1 || this.probe > 0) {
                const s = this.getStats();
                const x0 = X(s.from), x1 = X(s.to);

                ctx.fillStyle = rgba(this.pointer ? 0.2 : 0.14);
                ctx.fillRect(x0, plot.y, x1 - x0, plot.h);
                ctx.strokeStyle = rgba(0.6);
                ctx.lineWidth = 1;
                ctx.strokeRect(Math.round(x0) + 0.5, plot.y + 0.5, Math.round(x1 - x0), plot.h - 1);
                ctx.save();
                line(s.from, s.to);
                ctx.strokeStyle = '#ffffff';
                ctx.lineWidth = 1.8;
                ctx.shadowColor = this.color;
                ctx.shadowBlur = 10;
                ctx.stroke();
                ctx.restore();
                // mean ± σ marker
                const cx = (x0 + x1) / 2;

                ctx.strokeStyle = '#ffffff';
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.moveTo(cx, Y(s.mean + s.std));
                ctx.lineTo(cx, Y(s.mean - s.std));
                ctx.moveTo(cx - 4, Y(s.mean + s.std));
                ctx.lineTo(cx + 4, Y(s.mean + s.std));
                ctx.moveTo(cx - 4, Y(s.mean - s.std));
                ctx.lineTo(cx + 4, Y(s.mean - s.std));
                ctx.stroke();
                ctx.fillStyle = '#ffffff';
                ctx.beginPath();
                ctx.arc(cx, Y(s.mean), 2.6, 0, Math.PI * 2);
                ctx.fill();
            }
        }

        // label + readout chip
        ctx.textBaseline = 'middle';
        if (this.label !== '') {
            ctx.font = `600 12px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillStyle = this.color;
            ctx.textAlign = 'left';
            ctx.fillText(this.label, 10, 15);
        }
        if (this.readout !== null && this.readout !== undefined && n >= 2) {
            const text = this.readout(this.getStats(), this.values);

            if (text !== '') {
                ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

                const w = ctx.measureText(text).width + 14;
                const x = W - 8 - w;

                ctx.fillStyle = rgba(0.14);
                RollingWindowChart.roundRect(ctx, x, 6, w, 18, 4);
                ctx.fill();
                ctx.strokeStyle = rgba(0.65);
                ctx.lineWidth = 1;
                ctx.stroke();
                ctx.fillStyle = this.color;
                ctx.textAlign = 'center';
                ctx.fillText(text, x + w / 2, 15.5);
            }
        }
    }

    /** y range over the series and the band, padded. */
    private range(): {min: number; max: number} {
        let min = Infinity, max = -Infinity;
        const {mean, std} = this.band;

        this.values.forEach((v, i) => {
            if (Number.isFinite(v)) {
                min = Math.min(min, v, mean[i]! - this.sigma * std[i]!);
                max = Math.max(max, v, mean[i]! + this.sigma * std[i]!);
            }
        });
        if (!Number.isFinite(min)) {
            return {min: 0, max: 1};
        }
        if (max - min < 1e-9) {
            return {min: min - 1, max: max + 1};
        }

        const pad = (max - min) * 0.08;

        return {min: min - pad, max: max + pad};
    }

    private readonly onMove = (e: PointerEvent): void => {
        const n = this.values.length;

        if (n < 2) {
            return;
        }

        const p = this.local(e);
        const i = Math.max(0, Math.min(n - 1, ((p.x - 8) / Math.max(1, this.width - 16)) * (n - 1)));

        this.pointer = true;
        this.probe = i;
        this.events.emit('probe', {index: i, stats: this.getStats(), source: 'pointer'});
        this.redraw();
    };

    private readonly onLeave = (): void => {
        if (this.pointer) {
            this.pointer = false;
            this.last = -1;
            this.events.emit('probeRelease', {index: this.probe});
            this.redraw();
        }
    };

    private static rgb(hex: string): [number, number, number] {
        const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());

        if (m === null) {
            return [54, 214, 231];
        }

        const h = m[1]!.length === 3 ? m[1]!.split('').map((c) => c + c).join('') : m[1]!;

        return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }

    private static roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
    }

}
