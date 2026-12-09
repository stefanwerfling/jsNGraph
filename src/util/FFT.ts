/**
 * Radix-2 fast Fourier transform for a fixed size (a power of two); the
 * bit-reversal table and twiddles are computed once. `transform` works in
 * place on real/imaginary arrays; `magnitudes` / `db` give the first half of
 * the spectrum of a real signal, Hann-windowed by default.
 */
export class FFT {

    public readonly size: number;
    private readonly rev: Uint32Array;
    private readonly cos: Float64Array;
    private readonly sin: Float64Array;
    private readonly window: Float64Array;

    public constructor(size: number) {
        if (!(size >= 2) || (size & (size - 1)) !== 0) {
            throw new Error(`FFT size must be a power of two, got ${size}`);
        }
        this.size = size;

        const bits = Math.log2(size);

        this.rev = new Uint32Array(size);
        for (let i = 0; i < size; i++) {
            let r = 0;

            for (let b = 0; b < bits; b++) {
                r |= ((i >> b) & 1) << (bits - 1 - b);
            }
            this.rev[i] = r;
        }
        this.cos = new Float64Array(size / 2);
        this.sin = new Float64Array(size / 2);
        for (let i = 0; i < size / 2; i++) {
            this.cos[i] = Math.cos(-2 * Math.PI * i / size);
            this.sin[i] = Math.sin(-2 * Math.PI * i / size);
        }
        this.window = FFT.hann(size);
    }

    /** In-place forward transform; `re` / `im` must have `size` entries. */
    public transform(re: Float64Array, im: Float64Array): void {
        const n = this.size, rev = this.rev;

        for (let i = 0; i < n; i++) {
            const j = rev[i] as number;

            if (j > i) {
                const tr = re[i] as number, ti = im[i] as number;

                re[i] = re[j] as number;
                im[i] = im[j] as number;
                re[j] = tr;
                im[j] = ti;
            }
        }
        for (let size = 2; size <= n; size *= 2) {
            const half = size / 2, step = n / size;

            for (let start = 0; start < n; start += size) {
                for (let k = 0; k < half; k++) {
                    const c = this.cos[k * step] as number, s = this.sin[k * step] as number;
                    const a = start + k, b = a + half;
                    const br = re[b] as number, bi = im[b] as number;
                    const tr = br * c - bi * s, ti = br * s + bi * c;

                    re[b] = (re[a] as number) - tr;
                    im[b] = (im[a] as number) - ti;
                    re[a] = (re[a] as number) + tr;
                    im[a] = (im[a] as number) + ti;
                }
            }
        }
    }

    /** |X[k]| / size for k < size / 2 of a real signal. */
    public magnitudes(signal: ArrayLike<number>, options: {window?: 'hann' | 'none'} = {}): Float64Array {
        const n = this.size, re = new Float64Array(n), im = new Float64Array(n), hann = options.window !== 'none';

        for (let i = 0; i < n; i++) {
            re[i] = (signal[i] ?? 0) * (hann ? this.window[i] as number : 1);
        }
        this.transform(re, im);

        const out = new Float64Array(n / 2);

        for (let i = 0; i < n / 2; i++) {
            out[i] = Math.hypot(re[i] as number, im[i] as number) / n;
        }

        return out;
    }

    /** Magnitudes in dB (20·log10, + 1e-9 so silence stays finite). */
    public db(signal: ArrayLike<number>, options: {window?: 'hann' | 'none'} = {}): Float64Array {
        const m = this.magnitudes(signal, options);

        for (let i = 0; i < m.length; i++) {
            m[i] = 20 * Math.log10((m[i] as number) + 1e-9);
        }

        return m;
    }

    /** Hann window of length n. */
    public static hann(n: number): Float64Array {
        const w = new Float64Array(n);

        for (let i = 0; i < n; i++) {
            w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / Math.max(1, n - 1));
        }

        return w;
    }

}
