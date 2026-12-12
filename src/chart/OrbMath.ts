/** What a voice assistant is doing. */
export type OrbState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'error';

export interface OrbPoint3 {
    x: number;
    y: number;
    z: number;
}

/** How a state moves the orb; every number eases when the state changes. */
export interface OrbMotion {
    /** Surface wobble (share of the radius). */
    wobble: number;
    /** Turns per second of the dot sphere. */
    spin: number;
    /** Breathing depth (share of the radius) and rate (Hz). */
    breath: number;
    breathRate: number;
    /** How much the input level swells the orb. */
    react: number;
    /** Orbiting sparks (0…1). */
    swirl: number;
    /** Speed of the HUD rings (turns per second). */
    rings: number;
}

/**
 * Maths of the voice orb: points on a sphere, rotation, the wobbling
 * outline, a speech-like level when no audio drives it, log-spaced bands
 * from analyser bytes, frame-rate independent easing and the motion of each
 * state. Pure.
 */
export class OrbMath {

    public static readonly MOTION: Readonly<Record<OrbState, Readonly<OrbMotion>>> = {
        idle: {wobble: 0.025, spin: 0.03, breath: 0.035, breathRate: 0.22, react: 0.15, swirl: 0, rings: 0.02},
        listening: {wobble: 0.05, spin: 0.05, breath: 0.02, breathRate: 0.5, react: 0.55, swirl: 0.15, rings: 0.05},
        thinking: {wobble: 0.04, spin: 0.22, breath: 0.03, breathRate: 1.2, react: 0.1, swirl: 1, rings: 0.16},
        speaking: {wobble: 0.09, spin: 0.07, breath: 0.01, breathRate: 0.4, react: 0.7, swirl: 0.25, rings: 0.07},
        error: {wobble: 0.12, spin: 0.01, breath: 0.06, breathRate: 1.6, react: 0.2, swirl: 0, rings: 0.01}
    };

    /** n points evenly spread over the unit sphere (golden-angle spiral). */
    public static sphere(n: number): OrbPoint3[] {
        const out: OrbPoint3[] = [];
        const golden = Math.PI * (3 - Math.sqrt(5));
        for (let i = 0; i < n; i++) {
            const y = n === 1 ? 0 : 1 - (i / (n - 1)) * 2;
            const r = Math.sqrt(Math.max(0, 1 - y * y));
            const a = golden * i;
            out.push({x: Math.cos(a) * r, y, z: Math.sin(a) * r});
        }

        return out;
    }

    /** Rotate about y (yaw) then x (pitch), radians. */
    public static rotate(p: OrbPoint3, yaw: number, pitch: number): OrbPoint3 {
        const cy = Math.cos(yaw), sy = Math.sin(yaw);
        const x = p.x * cy + p.z * sy;
        const z1 = -p.x * sy + p.z * cy;
        const cp = Math.cos(pitch), sp = Math.sin(pitch);

        return {x, y: p.y * cp - z1 * sp, z: p.y * sp + z1 * cp};
    }

    /**
     * Radius factor of the outline at an angle: 1 plus a few travelling
     * harmonics, each layer (`layer` 0, 1, …) with its own phases.
     */
    public static wobble(angle: number, t: number, amount: number, layer = 0): number {
        const s = layer * 1.618;
        const v = Math.sin(angle * 3 + t * 1.3 + s) * 0.5
            + Math.sin(angle * 5 - t * 1.9 + s * 2.1) * 0.3
            + Math.sin(angle * 2 + t * 0.7 - s * 1.3) * 0.45
            + Math.sin(angle * 7 + t * 2.6 + s * 0.6) * 0.15;

        return 1 + v * amount;
    }

    /**
     * A level that sounds like speech: syllables of 90…260 ms with short
     * gaps, phrases of a few seconds with pauses between. Deterministic in t (s).
     */
    public static speech(t: number, seed = 1): number {
        if (t < 0) {
            return 0;
        }
        // phrase: 2.4…4 s of talk, then 0.35…0.8 s pause
        let start = 0, i = 0;
        for (;;) {
            const talk = 2.4 + OrbMath.hash(seed, i, 1) * 1.6;
            const pause = 0.35 + OrbMath.hash(seed, i, 2) * 0.45;
            if (t < start + talk + pause) {
                const into = t - start;
                if (into >= talk) {
                    return 0;
                }
                const fade = Math.min(1, into / 0.08, (talk - into) / 0.12);

                return fade * OrbMath.syllables(into, seed * 31 + i);
            }
            start += talk + pause;
            i++;
            if (i > 1e6) {
                return 0;
            }
        }
    }

    /** Group analyser bytes (0…255, linear frequency bins) into `n` log-spaced bands 0…1. */
    public static bands(data: ArrayLike<number>, n: number, minBin = 2): number[] {
        const len = data.length;
        const out: number[] = [];
        if (len === 0 || n <= 0) {
            return Array.from({length: Math.max(0, n)}, () => 0);
        }
        const lo = Math.min(minBin, len - 1), hi = len;
        for (let b = 0; b < n; b++) {
            const a = Math.floor(lo * (hi / lo) ** (b / n));
            const z = Math.max(a + 1, Math.floor(lo * (hi / lo) ** ((b + 1) / n)));
            let sum = 0, count = 0;
            for (let i = a; i < Math.min(z, len); i++) {
                sum += data[i] ?? 0;
                count++;
            }
            out.push(count > 0 ? sum / count / 255 : 0);
        }

        return out;
    }

    /** RMS-like level of analyser bytes, 0…1. */
    public static level(data: ArrayLike<number>): number {
        if (data.length === 0) {
            return 0;
        }
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
            const v = (data[i] ?? 0) / 255;
            sum += v * v;
        }

        return Math.min(1, Math.sqrt(sum / data.length) * 1.6);
    }

    /** Ease `current` towards `target` at `rate` per second, independent of frame rate. */
    public static ease(current: number, target: number, dt: number, rate: number): number {
        return target + (current - target) * Math.exp(-rate * Math.max(0, dt));
    }

    /** Ease every field of a motion. */
    public static easeMotion(current: OrbMotion, target: Readonly<OrbMotion>, dt: number, rate: number): OrbMotion {
        const out = {...current};
        for (const k of Object.keys(target) as (keyof OrbMotion)[]) {
            out[k] = OrbMath.ease(current[k], target[k], dt, rate);
        }

        return out;
    }

    /** Mix two #rrggbb colours. */
    public static mix(a: string, b: string, t: number): string {
        const pa = OrbMath.rgb(a), pb = OrbMath.rgb(b);
        const k = Math.max(0, Math.min(1, t));
        const c = pa.map((v, i) => Math.round(v + ((pb[i] ?? 0) - v) * k));

        return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    }

    /** #rgb / #rrggbb → [r, g, b] (anything else is black). */
    public static rgb(hex: string): [number, number, number] {
        const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
        if (m === null) {
            return [0, 0, 0];
        }
        const h = m[1]!.length === 3 ? m[1]!.split('').map((c) => c + c).join('') : m[1]!;

        return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }

    /** Deterministic 0…1 from three integers. */
    public static hash(a: number, b: number, c: number): number {
        let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        h ^= h >>> 16;

        return (h >>> 0) / 4294967296;
    }

    private static syllables(t: number, seed: number): number {
        let start = 0, i = 0;
        for (;;) {
            const len = 0.09 + OrbMath.hash(seed, i, 3) * 0.17;
            const gap = 0.02 + OrbMath.hash(seed, i, 4) * 0.08;
            if (t < start + len + gap) {
                const into = t - start;
                if (into >= len) {
                    return 0.05;
                }
                const peak = 0.45 + OrbMath.hash(seed, i, 5) * 0.55;

                return 0.05 + peak * Math.sin(Math.PI * into / len) ** 0.7;
            }
            start += len + gap;
            i++;
        }
    }

}
