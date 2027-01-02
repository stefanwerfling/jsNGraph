/** An angle between a moving body and a fixed point that counts as a hit. */
export interface TransitAspect {
    id: string;
    label: string;
    /** Separation in degrees (0 = conjunction). */
    angle: number;
    glyph: string;
}

/** Longitudes of one body sampled over time. */
export interface TransitSeries {
    body: string;
    times: Float64Array;
    /** Degrees 0…360. */
    lons: Float64Array;
}

/** A fixed point the moving bodies are measured against (a natal planet). */
export interface TransitPoint {
    id: string;
    longitude: number;
}

/** One exact hit: `body` reaches `aspect` to `point` at `time`. */
export interface TransitHit {
    id: string;
    body: string;
    point: string;
    aspect: string;
    time: number;
    /** Longitude of the body at the hit. */
    longitude: number;
    retrograde: boolean;
    /** Passes of the same body / aspect / point inside the range (3 with a retrograde loop), and which one this is. */
    pass: number;
    passes: number;
}

/**
 * Pure part of `TransitCube`: sampling a longitude function, signed angle
 * maths on the circle, aspect hits with the exact time (sign change of the
 * separation between two samples, refined by bisection), the lanes of a path
 * split where it wraps from 360° to 0°.
 */
export class TransitMath {

    public static readonly ASPECTS: readonly TransitAspect[] = [
        {id: 'conjunction', label: 'on', angle: 0, glyph: '☌'},
        {id: 'sextile', label: 'sextile', angle: 60, glyph: '⚹'},
        {id: 'square', label: 'square', angle: 90, glyph: '□'},
        {id: 'trine', label: 'trine', angle: 120, glyph: '△'},
        {id: 'opposition', label: 'opposite', angle: 180, glyph: '☍'}
    ];

    /** Signed difference a − b folded into −180…180. */
    public static diff(a: number, b: number): number {
        let d = (a - b) % 360;

        if (d > 180) {
            d -= 360;
        } else if (d < -180) {
            d += 360;
        }

        return d;
    }

    /** Sample `lonAt` from `from` to `to` every `step` ms (both ends included). */
    public static sample(body: string, lonAt: (ms: number) => number, from: number, to: number, step: number): TransitSeries {
        const n = Math.max(2, Math.floor((to - from) / step) + 2);
        const times = new Float64Array(n);
        const lons = new Float64Array(n);

        for (let i = 0; i < n; i++) {
            const t = Math.min(to, from + i * step);

            times[i] = t;
            lons[i] = lonAt(t);
        }

        return {body: body, times: times, lons: lons};
    }

    /**
     * Every time the series reaches each aspect to each point. The separation
     * diff(lon, point + angle) changes sign between two samples; a jump over
     * ±180 is not a hit. Sextile / square / trine count on both sides
     * (point ± angle). `lonAt` refines the time to about a minute.
     */
    public static hits(series: TransitSeries, points: readonly TransitPoint[], aspects: readonly TransitAspect[], lonAt?: (ms: number) => number): TransitHit[] {
        const out: TransitHit[] = [];
        const {times, lons} = series;

        for (const p of points) {
            for (const a of aspects) {
                const targets = a.angle === 0 || a.angle === 180 ? [a.angle] : [a.angle, -a.angle];

                for (const off of targets) {
                    const aim = p.longitude + off;
                    let prev = TransitMath.diff(lons[0] ?? 0, aim);
                    const found: TransitHit[] = [];

                    for (let i = 1; i < times.length; i++) {
                        const cur = TransitMath.diff(lons[i] ?? 0, aim);

                        if ((prev < 0 && cur >= 0) || (prev > 0 && cur <= 0)) {
                            if (Math.abs(prev - cur) < 90) {
                                const t0 = times[i - 1] ?? 0;
                                const t1 = times[i] ?? 0;
                                const time = lonAt === undefined ? t0 + (t1 - t0) * (prev / (prev - cur)) : TransitMath.refine(lonAt, aim, t0, t1);
                                const lon = lonAt === undefined ? aim : lonAt(time);

                                found.push({
                                    id: `${series.body}:${a.id}${off < 0 ? '-' : ''}:${p.id}:${Math.round(time / 60000)}`, body: series.body, point: p.id, aspect: a.id,
                                    time: time, longitude: ((lon % 360) + 360) % 360, retrograde: cur < prev, pass: 0, passes: 0
                                });
                            }
                        }
                        prev = cur;
                    }
                    found.forEach((h, k) => {
                        h.pass = k + 1;
                        h.passes = found.length;
                    });
                    out.push(...found);
                }
            }
        }
        out.sort((x, y) => x.time - y.time);

        return out;
    }

    /** Time in [t0, t1] where diff(lonAt(t), aim) = 0 (bisection, ~40 steps). */
    public static refine(lonAt: (ms: number) => number, aim: number, t0: number, t1: number): number {
        let a = t0;
        let b = t1;
        let fa = TransitMath.diff(lonAt(a), aim);

        for (let i = 0; i < 40 && b - a > 1000; i++) {
            const m = (a + b) / 2;
            const fm = TransitMath.diff(lonAt(m), aim);

            if ((fa <= 0 && fm <= 0) || (fa >= 0 && fm >= 0)) {
                a = m;
                fa = fm;
            } else {
                b = m;
            }
        }

        return (a + b) / 2;
    }

    /** Index ranges [start, end] (inclusive) of a series without a 360 → 0 jump inside. */
    public static runs(lons: ArrayLike<number>): Array<[number, number]> {
        const out: Array<[number, number]> = [];
        let start = 0;

        for (let i = 1; i < lons.length; i++) {
            if (Math.abs((lons[i] ?? 0) - (lons[i - 1] ?? 0)) > 180) {
                out.push([start, i - 1]);
                start = i;
            }
        }
        if (lons.length > 0) {
            out.push([start, lons.length - 1]);
        }

        return out;
    }

    /** Longitude at `t` by linear interpolation of a series (wrap aware), NaN outside. */
    public static at(series: TransitSeries, t: number): number {
        const {times, lons} = series;
        const n = times.length;

        if (n === 0 || t < (times[0] ?? 0) || t > (times[n - 1] ?? 0)) {
            return NaN;
        }

        let lo = 0;
        let hi = n - 1;

        while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;

            if ((times[mid] ?? 0) <= t) {
                lo = mid;
            } else {
                hi = mid;
            }
        }

        const t0 = times[lo] ?? 0;
        const t1 = times[hi] ?? t0;
        const f = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
        const a = lons[lo] ?? 0;

        return ((a + TransitMath.diff(lons[hi] ?? a, a) * f) % 360 + 360) % 360;
    }

    /** Hits after `t` (first `n`). */
    public static upcoming(hits: readonly TransitHit[], t: number, n = 3): TransitHit[] {
        return hits.filter((h) => h.time >= t).slice(0, n);
    }

    /** Zodiac sign index 0…11 and degree within it. */
    public static sign(lon: number): {index: number; degree: number} {
        const l = ((lon % 360) + 360) % 360;

        return {index: Math.floor(l / 30), degree: l - Math.floor(l / 30) * 30};
    }

}
