import { Tween, Widget, WidgetDom, WidgetOptions } from './WidgetBase';

export interface TrendStatOptions extends WidgetOptions {
    value?: number;
    /** Value of the previous period; the delta is shown when set. */
    previous?: number | null;
    /** Values over time for the sparkline (oldest first; the last one is usually `value`). */
    series?: readonly number[];
    /** Caption under the number. */
    label?: string;
    /** Text after the delta (e.g. 'vs. last week'). */
    deltaText?: string;
    /** Delta as absolute difference (default) or in percent of `previous`. */
    deltaMode?: 'abs' | 'percent';
    /** Which direction is good (green): 'up' (default) or 'down' (e.g. failures). */
    good?: 'up' | 'down';
    /** Font size of the value in px (default 32). */
    size?: number;
    /** Decimals of the value (default 0). */
    decimals?: number;
    /** Appended to the value (e.g. ' ms'). */
    suffix?: string;
    /** Line colour of the sparkline (default palette colour 1). */
    color?: string;
    /** Height of the sparkline in px (default 36, 0 = none). */
    sparkHeight?: number;
    format?: (value: number) => string;
}

/** Delta of a TrendStat. */
export interface TrendDelta {
    /** Difference (abs) or percent; null without a previous value (or percent of 0). */
    value: number | null;
    direction: 'up' | 'down' | 'flat';
    /** true = good, false = bad, null = flat / unknown. */
    good: boolean | null;
}

/**
 * KPI tile content: a big number with an animated count, the delta vs. the previous period (green when it moves the
 * good way) and a sparkline of the series. DOM + SVG, zero dependencies; colours from the `--wg-*` variables.
 */
export class TrendStat extends Widget<Record<string, never>> {

    private value: number;
    private previous: number | null;
    private series: number[];
    private readonly mode: 'abs' | 'percent';
    private readonly goodWay: 'up' | 'down';
    private readonly format: (value: number) => string;
    private readonly sparkHeight: number;
    private readonly color: string;
    private readonly valueEl: HTMLSpanElement;
    private readonly deltaEl: HTMLSpanElement;
    private readonly deltaText: string;
    private readonly labelEl: HTMLDivElement;
    private readonly spark: SVGSVGElement;
    private readonly tween: Tween;

    public constructor(container: HTMLElement, options: TrendStatOptions = {}) {
        super(container, 'wg-trend', options);
        this.value = options.value ?? 0;
        this.previous = options.previous ?? null;
        this.series = [...options.series ?? []];
        this.mode = options.deltaMode ?? 'abs';
        this.goodWay = options.good ?? 'up';
        this.sparkHeight = options.sparkHeight ?? 36;
        this.color = options.color ?? Widget.paletteColor(0);
        this.deltaText = options.deltaText ?? '';

        const decimals = options.decimals ?? 0;
        const suffix = options.suffix ?? '';

        this.format = options.format ?? ((v) => `${v.toLocaleString(undefined, {minimumFractionDigits: decimals, maximumFractionDigits: decimals})}${suffix}`);

        const line = document.createElement('div');

        line.className = 'wg-trend-line';
        this.valueEl = document.createElement('span');
        this.valueEl.className = 'wg-trend-value';
        this.valueEl.style.fontSize = `${options.size ?? 32}px`;
        this.deltaEl = document.createElement('span');
        this.deltaEl.className = 'wg-trend-delta';
        line.append(this.valueEl, this.deltaEl);

        this.labelEl = document.createElement('div');
        this.labelEl.className = 'wg-trend-label';
        this.setLabel(options.label ?? '');

        this.spark = WidgetDom.svg('svg', {class: 'wg-trend-spark', viewBox: '0 0 100 30', preserveAspectRatio: 'none'});
        this.spark.style.height = `${this.sparkHeight}px`;
        this.spark.style.display = this.sparkHeight > 0 ? 'block' : 'none';

        this.root.append(line, this.labelEl, this.spark);
        this.tween = new Tween((v) => {
            this.valueEl.textContent = this.format(v[0] ?? 0);
        }, this.duration);
        this.tween.set([this.value], this.animate);
        this.paintDelta();
        this.paintSpark();
    }

    /**
     * Delta of a value against the previous one.
     * @param value
     * @param previous
     * @param mode
     * @param good which direction is good
     */
    public static delta(value: number, previous: number | null, mode: 'abs' | 'percent' = 'abs', good: 'up' | 'down' = 'up'): TrendDelta {
        if (previous === null || !Number.isFinite(previous)) {
            return {value: null, direction: 'flat', good: null};
        }

        const diff = value - previous;
        const direction = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
        let shown: number | null = diff;

        if (mode === 'percent') {
            shown = previous === 0 ? null : (diff / Math.abs(previous)) * 100;
        }

        return {value: shown, direction: direction, good: direction === 'flat' ? null : direction === good};
    }

    /**
     * Sparkline points in a 100 × 30 box (pure): x spread evenly, y scaled between min and max (flat series in the
     * middle), 1.5 units padding.
     * @param series
     */
    public static sparkPoints(series: readonly number[]): [number, number][] {
        if (series.length === 0) {
            return [];
        }

        const min = Math.min(...series);
        const max = Math.max(...series);
        const pad = 1.5;
        const h = 30 - (2 * pad);
        const step = series.length === 1 ? 0 : 100 / (series.length - 1);

        return series.map((v, i): [number, number] => {
            const y = max === min ? 15 : pad + (h - (((v - min) / (max - min)) * h));

            return [series.length === 1 ? 100 : Math.round(i * step * 100) / 100, Math.round(y * 100) / 100];
        });
    }

    /** New value (and optionally the previous one and the series). */
    public setValue(value: number, previous?: number | null, series?: readonly number[], animate = this.animate): void {
        this.value = value;

        if (previous !== undefined) {
            this.previous = previous;
        }

        if (series !== undefined) {
            this.series = [...series];
        }

        this.tween.set([value], animate);
        this.paintDelta();
        this.paintSpark();
    }

    public setLabel(label: string): void {
        this.labelEl.textContent = label;
        this.labelEl.style.display = label === '' ? 'none' : '';
    }

    public getValue(): number {
        return this.value;
    }

    public override destroy(): void {
        this.tween.stop();
        super.destroy();
    }

    private paintDelta(): void {
        const d = TrendStat.delta(this.value, this.previous, this.mode, this.goodWay);

        this.deltaEl.replaceChildren();
        this.deltaEl.style.display = d.value === null && this.previous === null ? 'none' : '';
        this.deltaEl.dataset.good = d.good === null ? 'flat' : d.good ? 'good' : 'bad';

        const arrow = d.direction === 'up' ? '▲' : d.direction === 'down' ? '▼' : '■';
        let text = '–';

        if (d.value !== null) {
            const sign = d.value > 0 ? '+' : '';
            const n = this.mode === 'percent' ? `${(Math.round(d.value * 10) / 10).toLocaleString()} %` : this.format(d.value);

            text = `${sign}${n}`;
        }

        const strong = document.createElement('span');

        strong.className = 'wg-trend-delta-value';
        strong.textContent = `${arrow} ${text}`;
        this.deltaEl.appendChild(strong);

        if (this.deltaText !== '') {
            const small = document.createElement('span');

            small.className = 'wg-trend-delta-text';
            small.textContent = ` ${this.deltaText}`;
            this.deltaEl.appendChild(small);
        }
    }

    private paintSpark(): void {
        this.spark.replaceChildren();

        const points = TrendStat.sparkPoints(this.series);

        if (points.length === 0) {
            return;
        }

        const line = points.map(([x, y]) => `${x},${y}`).join(' ');
        const first = points[0];
        const last = points[points.length - 1];

        if (points.length > 1 && first !== undefined && last !== undefined) {
            this.spark.appendChild(WidgetDom.svg('polygon', {
                points: `${first[0]},30 ${line} ${last[0]},30`,
                fill: this.color,
                'fill-opacity': 0.12,
                stroke: 'none'
            }));
            this.spark.appendChild(WidgetDom.svg('polyline', {
                points: line,
                fill: 'none',
                stroke: this.color,
                'stroke-width': 1.6,
                'vector-effect': 'non-scaling-stroke',
                'stroke-linejoin': 'round'
            }));
        }

        const title = WidgetDom.svg('title');

        title.textContent = this.series.map((v) => this.format(v)).join(' · ');
        this.spark.appendChild(title);
    }

}
