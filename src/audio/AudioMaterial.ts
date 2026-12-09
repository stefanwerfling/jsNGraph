/**
 * Generated sound material, so a patch makes sound without audio files:
 * a seeded drum loop, reverb impulses and distortion curves. Pure except
 * `impulse` / `loopBuffer`, which fill AudioBuffers of a context.
 */
export class AudioMaterial {

    /**
     * Eight beats at `bpm` (default 120): kick on every beat, snare on 2 and 4,
     * hats on eighths, a filtered saw bass (A A C G) and a minor stab off the
     * beat; normalised to 0.85. Returns [left, right].
     */
    public static drumLoop(sampleRate = 44100, bpm = 120): [Float32Array, Float32Array] {
        const SR = sampleRate, beat = 60 / bpm, len = Math.round(SR * beat * 8);
        const L = new Float32Array(len), R = new Float32Array(len);
        const add = (i: number, l: number, r = l): void => {
            if (i >= 0 && i < len) {
                L[i] = (L[i] as number) + l;
                R[i] = (R[i] as number) + r;
            }
        };
        let seed = 7;
        const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

        for (let b = 0; b < 8; b++) {
            const t0 = Math.round(b * beat * SR);

            for (let i = 0, ph = 0; i < SR * 0.35; i++) {   // kick
                const t = i / SR;

                ph += 2 * Math.PI * (45 + 90 * Math.exp(-t * 28)) / SR;
                add(t0 + i, Math.sin(ph) * Math.exp(-t * 9) * 0.9);
            }
            if (b % 2 === 1) {   // snare on 2 and 4
                for (let i = 0; i < SR * 0.2; i++) {
                    const t = i / SR;

                    add(t0 + i, (rnd() * 0.5 + Math.sin(2 * Math.PI * 190 * t) * 0.3) * Math.exp(-t * 22));
                }
            }
            for (const off of [0, beat / 2]) {   // hats on eighths
                let prev = 0;

                for (let i = 0; i < SR * 0.05; i++) {
                    const n = rnd(), h = (n - prev) * 0.12 * Math.exp(-i / SR * 80);

                    prev = n;
                    add(t0 + Math.round(off * SR) + i, h * 0.7, h);
                }
            }

            const f = [55, 55, 65.41, 49][b % 4] as number;   // bass

            for (let i = 0, lp = 0; i < SR * beat * 0.9; i++) {
                const t = i / SR, saw = 2 * ((t * f) % 1) - 1;

                lp += (saw - lp) * 0.08;
                add(t0 + i, lp * 0.35 * Math.min(1, t * 200) * Math.exp(-t * 2));
            }
            [220, 261.63, 329.63].forEach((n, k) => {   // stab
                for (let i = 0; i < SR * 0.18; i++) {
                    const t = i / SR, s = Math.sin(2 * Math.PI * n * t) * 0.07 * Math.exp(-t * 14);

                    add(t0 + Math.round(beat / 2 * SR) + i, s * (1 - k * 0.3), s * (0.4 + k * 0.3));
                }
            });
        }

        let peak = 0;

        for (let i = 0; i < len; i++) {
            peak = Math.max(peak, Math.abs(L[i] as number), Math.abs(R[i] as number));
        }
        for (let i = 0; i < len; i++) {
            L[i] = (L[i] as number) * 0.85 / (peak || 1);
            R[i] = (R[i] as number) * 0.85 / (peak || 1);
        }

        return [L, R];
    }

    /** Stereo channels into an AudioBuffer of `ctx`. */
    public static toBuffer(ctx: BaseAudioContext, channels: readonly Float32Array[], sampleRate = ctx.sampleRate): AudioBuffer {
        const n = channels[0]?.length ?? 0, buf = ctx.createBuffer(Math.max(1, channels.length), Math.max(1, n), sampleRate);

        channels.forEach((c, i) => buf.copyToChannel(c as Float32Array<ArrayBuffer>, i));

        return buf;
    }

    /** Exponentially-ish decaying stereo noise: a simple reverb impulse response. */
    public static impulse(ctx: BaseAudioContext, seconds: number, random: () => number = Math.random): AudioBuffer {
        const len = Math.max(1, Math.round(ctx.sampleRate * seconds)), buf = ctx.createBuffer(2, len, ctx.sampleRate);

        for (let c = 0; c < 2; c++) {
            const d = buf.getChannelData(c);

            for (let i = 0; i < len; i++) {
                d[i] = (random() * 2 - 1) * (1 - i / len) ** 3;
            }
        }

        return buf;
    }

    /** Soft-clip wave-shaper curve; amount 0 = straight, 100 = heavy. */
    public static driveCurve(amount: number, n = 1024): Float32Array<ArrayBuffer> {
        const k = amount * 0.6, curve = new Float32Array(n);

        for (let i = 0; i < n; i++) {
            const x = i * 2 / n - 1;

            curve[i] = (1 + k) * x / (1 + k * Math.abs(x));
        }

        return curve;
    }

}
