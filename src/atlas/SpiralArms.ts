/** One spiral arm: the angle it leaves the centre at (radians) and its weight when picking an arm. */
export interface SpiralArm {
    t0: number;
    w: number;
}

export interface SpiralArmsOptions {
    /** The arms (default two opposite arms at 0 and π). */
    arms?: readonly SpiralArm[];
    /** Winding of the log spiral: angle = t0 + wind · ln(r / r0) (default 3.1). */
    wind?: number;
    /** Radius where the arms leave the centre / bar (default 3600). */
    r0?: number;
    /** Disc radius (default 50 000). */
    radius?: number;
    /** Radial scatter: base + r · factor (defaults 500, 0.045). */
    scatter?: readonly [number, number];
}

/**
 * Log-spiral arm model of a disc galaxy (pure). Lengths are in whatever unit
 * the host uses (the atlas uses light years). `point` scatters around an arm
 * with a Gaussian spread, so seeding the random source gives the same picture
 * every time.
 */
export class SpiralArms {

    public readonly arms: readonly Readonly<SpiralArm>[];
    public readonly wind: number;
    public readonly r0: number;
    public readonly radius: number;
    private readonly scatter: readonly [number, number];

    public constructor(options: SpiralArmsOptions = {}) {
        this.arms = (options.arms ?? SpiralArms.pair(0)).map((a) => ({...a}));
        this.wind = options.wind ?? 3.1;
        this.r0 = options.r0 ?? 3600;
        this.radius = options.radius ?? 50000;
        this.scatter = options.scatter ?? [500, 0.045];
    }

    /** Two opposite arms of equal weight. */
    public static pair(t0: number): SpiralArm[] {
        return [{t0, w: 1}, {t0: t0 + Math.PI, w: 1}];
    }

    /** Two major arms + two minor ones (weight `minor`) in between — a barred spiral's usual set. */
    public static four(t0: number, minor = 0.5): SpiralArm[] {
        return [{t0, w: 1}, {t0: t0 + Math.PI, w: 1}, {t0: t0 + Math.PI / 2, w: minor}, {t0: t0 + Math.PI * 1.5, w: minor}];
    }

    /** Standard normal sample (Box–Muller). */
    public static gauss(random: () => number): number {
        let u = 0;

        while (u === 0) {
            u = random();
        }

        return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
    }

    /** Weighted pick from `[value, weight]` pairs. */
    public static pick<T>(random: () => number, weights: readonly (readonly [T, number])[]): T {
        let x = random() * weights.reduce((s, w) => s + w[1], 0);

        for (const [v, w] of weights) {
            x -= w;

            if (x <= 0) {
                return v;
            }
        }

        const first = weights[0];

        if (first === undefined) {
            throw new Error('SpiralArms.pick: no weights');
        }

        return first[0];
    }

    /** Angle of the arm's centre line at radius r. */
    public angle(r: number, arm: Readonly<SpiralArm>): number {
        return arm.t0 + this.wind * Math.log(Math.max(r, this.r0) / this.r0);
    }

    /** A point on the arm's centre line. */
    public at(r: number, arm: Readonly<SpiralArm>): [number, number] {
        const a = this.angle(r, arm);

        return [Math.cos(a) * r, Math.sin(a) * r];
    }

    /** A random point near the arm at radius r: angle ± spread (Gaussian), radius ± scatter. */
    public point(r: number, arm: Readonly<SpiralArm>, spread: number, random: () => number): [number, number] {
        const a = this.angle(r, arm) + SpiralArms.gauss(random) * spread;
        const rr = r + SpiralArms.gauss(random) * (this.scatter[0] + r * this.scatter[1]);

        return [Math.cos(a) * rr, Math.sin(a) * rr];
    }

    /** An arm picked by weight. */
    public pickArm(random: () => number): Readonly<SpiralArm> {
        return SpiralArms.pick(random, this.arms.map((a) => [a, a.w] as const));
    }

    /** Distance of (x, y) to the nearest arm's centre line, as an angle (radians, 0…π) — 0 = on an arm. */
    public armDistance(x: number, y: number): number {
        const r = Math.hypot(x, y), a = Math.atan2(y, x);
        let best = Math.PI;

        for (const arm of this.arms) {
            const d = Math.abs(((a - this.angle(r, arm)) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);

            best = Math.min(best, d);
        }

        return best;
    }

}
