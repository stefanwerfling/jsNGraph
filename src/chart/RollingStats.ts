/** Statistics of one window of a series. */
export interface WindowStats {
    /** First and last index inside the window (inclusive). */
    from: number;
    to: number;
    center: number;
    mean: number;
    /** Sample standard deviation (n − 1); 0 for fewer than two points. */
    std: number;
    /** Least-squares slope per index step. */
    slope: number;
    min: number;
    max: number;
}

/** Most likely structural break: the split where the two means differ most (Welch t). */
export interface BreakPoint {
    /** First index of the new regime. */
    index: number;
    /** Mean after − mean before. */
    shift: number;
    /** |t| of the mean difference. */
    score: number;
}

/**
 * Pure rolling-window statistics for time series: centred rolling mean and
 * standard deviation (prefix sums, O(n)), the stats of one window, a linear
 * trend, autocorrelation and its strongest period, the most likely
 * structural break, and how much the spread grows. Non-finite values count
 * as missing. No DOM.
 */
export class RollingStats {

    /**
     * Centred rolling mean and standard deviation for every index. The window
     * shrinks at the ends (it never reaches past the data).
     */
    public static rolling(values: readonly number[], window: number): {mean: Float64Array; std: Float64Array} {
        const n = values.length;
        const w = Math.max(1, Math.round(window));
        const half = Math.floor(w / 2);
        const s1 = new Float64Array(n + 1), s2 = new Float64Array(n + 1), cnt = new Float64Array(n + 1);

        for (let i = 0; i < n; i++) {
            const v = values[i]!;
            const ok = Number.isFinite(v);

            s1[i + 1] = s1[i]! + (ok ? v : 0);
            s2[i + 1] = s2[i]! + (ok ? v * v : 0);
            cnt[i + 1] = cnt[i]! + (ok ? 1 : 0);
        }

        const mean = new Float64Array(n), std = new Float64Array(n);

        for (let i = 0; i < n; i++) {
            const a = Math.max(0, i - half), b = Math.min(n, i - half + w);
            const k = cnt[b]! - cnt[a]!;

            if (k <= 0) {
                mean[i] = NaN;
                std[i] = NaN;
                continue;
            }

            const m = (s1[b]! - s1[a]!) / k;

            mean[i] = m;
            std[i] = k < 2 ? 0 : Math.sqrt(Math.max(0, (s2[b]! - s2[a]! - k * m * m) / (k - 1)));
        }

        return {mean, std};
    }

    /** Stats of the window of `window` points centred on `center` (clamped into the data). */
    public static window(values: readonly number[], center: number, window: number): WindowStats {
        const n = values.length;
        const w = Math.max(1, Math.min(n, Math.round(window)));
        const c = Math.max(0, Math.min(n - 1, Math.round(center)));
        const from = Math.max(0, Math.min(n - w, c - Math.floor(w / 2)));
        const to = Math.max(from, from + w - 1);
        let sum = 0, count = 0, min = Infinity, max = -Infinity;

        for (let i = from; i <= to && i < n; i++) {
            const v = values[i]!;

            if (Number.isFinite(v)) {
                sum += v;
                count++;
                min = Math.min(min, v);
                max = Math.max(max, v);
            }
        }

        const mean = count > 0 ? sum / count : NaN;
        let ss = 0;

        for (let i = from; i <= to && i < n; i++) {
            const v = values[i]!;

            if (Number.isFinite(v)) {
                ss += (v - mean) ** 2;
            }
        }

        return {
            from, to, center: c, mean, std: count < 2 ? 0 : Math.sqrt(ss / (count - 1)),
            slope: RollingStats.slope(values, from, to), min: count > 0 ? min : NaN, max: count > 0 ? max : NaN
        };
    }

    /** Least-squares slope per index step over [from, to] (0 with fewer than two points). */
    public static slope(values: readonly number[], from = 0, to = values.length - 1): number {
        let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;

        for (let i = Math.max(0, from); i <= Math.min(values.length - 1, to); i++) {
            const v = values[i]!;

            if (Number.isFinite(v)) {
                n++;
                sx += i;
                sy += v;
                sxx += i * i;
                sxy += i * v;
            }
        }

        const d = n * sxx - sx * sx;

        return n < 2 || d === 0 ? 0 : (n * sxy - sx * sy) / d;
    }

    /** The series minus its least-squares line. */
    public static detrend(values: readonly number[]): number[] {
        const b = RollingStats.slope(values);
        const idx = values.map((_, i) => i).filter((i) => Number.isFinite(values[i]!));
        const mx = idx.reduce((a, i) => a + i, 0) / Math.max(1, idx.length);
        const my = idx.reduce((a, i) => a + values[i]!, 0) / Math.max(1, idx.length);

        return values.map((v, i) => (Number.isFinite(v) ? v - (my + b * (i - mx)) : NaN));
    }

    /** Autocorrelation for lags 0…maxLag (mean removed; lag 0 = 1). */
    public static acf(values: readonly number[], maxLag: number): number[] {
        const xs = values.filter((v) => Number.isFinite(v));
        const n = xs.length;
        const m = xs.reduce((a, v) => a + v, 0) / Math.max(1, n);
        const d = xs.map((v) => v - m);
        const c0 = d.reduce((a, v) => a + v * v, 0);
        const out: number[] = [];

        for (let lag = 0; lag <= Math.min(maxLag, n - 1); lag++) {
            let c = 0;

            for (let i = lag; i < n; i++) {
                c += d[i]! * d[i - lag]!;
            }
            out.push(c0 === 0 ? (lag === 0 ? 1 : 0) : c / c0);
        }

        return out;
    }

    /**
     * Strongest repeating period: the lag of the highest local maximum of the
     * autocorrelation of the detrended series in [minLag, maxLag] that reaches
     * `threshold` (default 0.3) and rises at least `prominence` (default 0.2)
     * above the lowest value before it — a slowly decaying ACF (a step, a
     * random walk) has no such peak. Null when nothing repeats.
     */
    public static period(values: readonly number[], minLag = 2, maxLag = Math.floor(values.length / 3), threshold = 0.3,
        prominence = 0.2): {lag: number; r: number} | null {
        const r = RollingStats.acf(RollingStats.detrend(values), maxLag + 1);
        let best: {lag: number; r: number} | null = null;
        let low = Infinity;

        for (let lag = 1; lag <= maxLag && lag < r.length - 1; lag++) {
            const v = r[lag]!;

            low = Math.min(low, v);
            if (lag >= minLag && v >= r[lag - 1]! && v >= r[lag + 1]! && v >= threshold && v - low >= prominence &&
                (best === null || v > best.r + 0.02)) {
                best = {lag, r: v};
            }
        }

        return best;
    }

    /**
     * The split (each side ≥ `minSize` points) where the means before and
     * after differ most, scored by Welch's |t|.
     */
    public static breakPoint(values: readonly number[], minSize = 8): BreakPoint | null {
        const xs = values.map((v) => (Number.isFinite(v) ? v : 0));
        const n = xs.length;
        const m = Math.max(2, minSize);

        if (n < 2 * m) {
            return null;
        }

        const s1 = [0], s2 = [0];

        xs.forEach((v, i) => {
            s1.push(s1[i]! + v);
            s2.push(s2[i]! + v * v);
        });

        let best: BreakPoint | null = null;

        for (let k = m; k <= n - m; k++) {
            const na = k, nb = n - k;
            const ma = s1[k]! / na, mb = (s1[n]! - s1[k]!) / nb;
            const va = Math.max(0, (s2[k]! - na * ma * ma) / (na - 1));
            const vb = Math.max(0, (s2[n]! - s2[k]! - nb * mb * mb) / (nb - 1));
            const se = Math.sqrt(va / na + vb / nb);
            const t = se > 0 ? Math.abs(mb - ma) / se : 0;

            if (best === null || t > best.score) {
                best = {index: k, shift: mb - ma, score: t};
            }
        }

        return best;
    }

    /** Spread growth: std of the last part ÷ std of the first part of the detrended series (`parts` = 3 → thirds). */
    public static varianceRatio(values: readonly number[], parts = 3): number {
        const d = RollingStats.detrend(values).filter((v) => Number.isFinite(v));
        const k = Math.max(2, Math.floor(d.length / Math.max(2, parts)));
        const sd = (xs: number[]): number => {
            const m = xs.reduce((a, v) => a + v, 0) / Math.max(1, xs.length);

            return Math.sqrt(xs.reduce((a, v) => a + (v - m) ** 2, 0) / Math.max(1, xs.length - 1));
        };
        const a = sd(d.slice(0, k)), b = sd(d.slice(d.length - k));

        return a > 0 ? b / a : b > 0 ? Infinity : 1;
    }

}
