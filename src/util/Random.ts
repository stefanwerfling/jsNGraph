/** Which generator a `Random` runs. */
export type RandomAlgorithm = 'mulberry32' | 'park-miller' | 'lcg';

/**
 * Seeded random numbers, so a generated picture is the same on every visit.
 * Three classic generators (statics return a plain `() => number` in [0, 1)):
 * mulberry32 (default, good quality), Park–Miller minimal standard (16807)
 * and the Numerical Recipes LCG. An instance adds the usual helpers.
 */
export class Random {

    private readonly gen: () => number;
    private spare: number | null = null;

    public constructor(seed = 1, algorithm: RandomAlgorithm = 'mulberry32') {
        this.gen = algorithm === 'park-miller' ? Random.parkMiller(seed) : algorithm === 'lcg' ? Random.lcg(seed) : Random.mulberry32(seed);
    }

    /** Uniform in [0, 1). */
    public next(): number {
        return this.gen();
    }

    /** This generator as a plain function (for options that take `random`). */
    public fn(): () => number {
        return () => this.gen();
    }

    /** Uniform in [min, max). */
    public range(min: number, max: number): number {
        return min + (max - min) * this.gen();
    }

    /** Integer in [min, max] (both inclusive). */
    public int(min: number, max: number): number {
        return Math.floor(min + (max - min + 1) * this.gen());
    }

    /** True with probability p. */
    public chance(p: number): boolean {
        return this.gen() < p;
    }

    /** A random element (undefined for an empty list). */
    public pick<T>(list: readonly T[]): T | undefined {
        return list[Math.floor(this.gen() * list.length)];
    }

    /** Normal distribution (Box–Muller, the second value is kept for the next call). */
    public normal(mean = 0, sd = 1): number {
        if (this.spare !== null) {
            const s = this.spare;

            this.spare = null;

            return mean + sd * s;
        }

        const u = Math.max(1e-12, this.gen()), v = this.gen(), r = Math.sqrt(-2 * Math.log(u));

        this.spare = r * Math.sin(2 * Math.PI * v);

        return mean + sd * r * Math.cos(2 * Math.PI * v);
    }

    /** A shuffled copy (Fisher–Yates). */
    public shuffle<T>(list: readonly T[]): T[] {
        const out = [...list];

        for (let i = out.length - 1; i > 0; i--) {
            const j = Math.floor(this.gen() * (i + 1));

            [out[i], out[j]] = [out[j] as T, out[i] as T];
        }

        return out;
    }

    public static mulberry32(seed: number): () => number {
        let a = (seed | 0) || 1;

        return () => {
            a = (a + 0x6D2B79F5) | 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);

            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    /** Park–Miller minimal standard: s = s · 16807 mod (2³¹ − 1), mapped to [0, 1). */
    public static parkMiller(seed: number): () => number {
        let s = Math.abs(Math.floor(seed)) % 2147483647 || 1;

        return () => {
            s = (s * 16807) % 2147483647;

            return (s - 1) / 2147483646;
        };
    }

    /** Numerical Recipes LCG: s = s · 1664525 + 1013904223 mod 2³². */
    public static lcg(seed: number): () => number {
        let s = seed >>> 0;

        return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
    }

}
