/** Deterministic 2D value noise for sprites and turbulence (no state, no allocation). */
export class VfxNoise {

    /** Integer lattice hash → 0…1. */
    public static hash2(x: number, y: number): number {
        let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);

        h = Math.imul(h ^ (h >>> 13), 1274126177);

        return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
    }

    /** Smooth value noise → 0…1. */
    public static value(x: number, y: number): number {
        const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
        const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
        const a = VfxNoise.hash2(xi, yi), b = VfxNoise.hash2(xi + 1, yi), c = VfxNoise.hash2(xi, yi + 1), d = VfxNoise.hash2(xi + 1, yi + 1);

        return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    }

    /** Four octaves of value noise → 0…1. */
    public static fbm(x: number, y: number): number {
        const n = VfxNoise.value;

        return (n(x, y) + n(x * 2, y * 2) / 2 + n(x * 4, y * 4) / 4 + n(x * 8, y * 8) / 8) / 1.875;
    }

}
