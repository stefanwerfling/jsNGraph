/**
 * Named colour gradients (particle colour over life) and named lights (bolt,
 * flash, wave). A gradient is sampled in 16 steps so tinted sprites can be
 * cached per step. Hosts add their own with `setGradient` / `setLight`; a
 * light name that is not registered is used as a CSS colour as is.
 */
export class VfxPalette {

    public static readonly STEPS = 16;

    /** Built-in gradients (first stop = young particle). */
    public static readonly GRADIENTS: Readonly<Record<string, readonly string[]>> = {
        fire: ['#fff6d2', '#ffd56a', '#ff8a1e', '#d2380c', '#5a1206'],
        ember: ['#fff4c8', '#ffbe4d', '#ff6a1a', '#8f1a06'],
        smoke: ['#6a5f58', '#45403d', '#2d2b2d', '#1c1c20'],
        'hot smoke': ['#ffb050', '#7a5040', '#403a3a', '#252427'],
        blood: ['#d0182a', '#9c0d1a', '#62060e'],
        mist: ['#e04050', '#a01828', '#5a0c14'],
        electric: ['#ffffff', '#d4ecff', '#6abaff', '#3550ff'],
        fog: ['#a7b6c8', '#8395aa', '#68798f'],
        spirit: ['#f0fffb', '#86ffe4', '#5ec8ff', '#8d5fff', '#3a1a80'],
        toxic: ['#f0ffb8', '#a6ff3e', '#33c24e', '#0d4a22'],
        debris: ['#5a4838', '#3a2e25', '#241d18'],
        white: ['#ffffff', '#ffffff']
    };

    /** Built-in lights (#rrggbb, so `+ '55'` alpha suffixes work). */
    public static readonly LIGHTS: Readonly<Record<string, string>> = {
        cold: '#8fd0ff', warm: '#ffb24a', red: '#ff3b3b', violet: '#b07bff', green: '#8dff6a', white: '#ffffff'
    };

    private readonly steps = new Map<string, string[]>();
    private readonly lights = new Map<string, string>();

    public constructor(options: {gradients?: Record<string, readonly string[]>; lights?: Record<string, string>} = {}) {
        for (const [name, stops] of Object.entries({...VfxPalette.GRADIENTS, ...(options.gradients ?? {})})) {
            this.setGradient(name, stops);
        }
        for (const [name, c] of Object.entries({...VfxPalette.LIGHTS, ...(options.lights ?? {})})) {
            this.setLight(name, c);
        }
    }

    /** Adds or replaces a gradient of #rrggbb stops (at least one). */
    public setGradient(name: string, stops: readonly string[]): void {
        const rgb = stops.map(VfxPalette.rgb).filter((c): c is [number, number, number] => c !== null);

        if (rgb.length === 0) {
            return;
        }
        if (rgb.length === 1) {
            rgb.push(rgb[0]!);
        }

        const out: string[] = [];

        for (let s = 0; s < VfxPalette.STEPS; s++) {
            const f = s / (VfxPalette.STEPS - 1) * (rgb.length - 1), i = Math.min(rgb.length - 2, Math.floor(f)), u = f - i;
            const a = rgb[i]!, b = rgb[i + 1]!;
            const c = a.map((v, k) => Math.round(v + (b[k]! - v) * u));

            out.push(`rgb(${c[0]},${c[1]},${c[2]})`);
        }
        this.steps.set(name, out);
    }

    public setLight(name: string, color: string): void {
        this.lights.set(name, color);
    }

    public gradientNames(): string[] {
        return [...this.steps.keys()];
    }

    public lightNames(): string[] {
        return [...this.lights.keys()];
    }

    /** Colour of a gradient at t (0…1) as one of its 16 steps; unknown names fall back to white. */
    public step(name: string, t: number): string {
        const s = this.steps.get(name) ?? this.steps.get('white') ?? ['#ffffff'];
        const i = Math.min(s.length - 1, Math.floor(Math.max(0, Math.min(1, t)) * s.length));

        return s[i]!;
    }

    /** A light by name, or the string itself as a CSS colour. */
    public light(name: string): string {
        return this.lights.get(name) ?? name;
    }

    private static rgb(hex: string): [number, number, number] | null {
        const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());

        if (m === null) {
            return null;
        }

        const v = parseInt(m[1]!, 16);

        return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
    }

}
