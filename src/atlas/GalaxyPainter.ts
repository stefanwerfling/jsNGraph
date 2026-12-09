import { SpiralArm, SpiralArms } from './SpiralArms';

export type GalaxyKind = 'spiral' | 'elliptical' | 'irregular' | 'lens';

/** Colours as 'r,g,b' strings (they go into rgba()). */
export interface GalaxyPalette {
    warm: string;
    white: string;
    blue: string;
    /** Star-forming regions. */
    hii: readonly string[];
    /** Star tints; the first two are the warm core ones. */
    tints: readonly string[];
    core: string;
}

export interface GalaxySpec {
    /** Texture size in px (square). */
    size: number;
    seed: number;
    kind?: GalaxyKind;
    /** Spiral arms (spiral / lens). */
    arms?: readonly SpiralArm[];
    wind?: number;
    r0?: number;
    /** Bar angle in radians, null / absent = no bar. */
    bar?: number | null;
    /** Palette name (default 'classic'). */
    palette?: string;
    /** Amount of everything (1 = a full 2048 px map). */
    density?: number;
    /** Disc radius in world units (default 50 000); all lengths scale with it. */
    radius?: number;
    /** Half size of the painted square (default 1.2 × radius); the texture covers [−extent, extent]². */
    extent?: number;
}

/** Everything a paint stage needs; helpers take world units. */
export interface GalaxyPaintContext {
    g: CanvasRenderingContext2D;
    canvas: HTMLCanvasElement;
    spec: Readonly<GalaxySpec>;
    palette: Readonly<GalaxyPalette>;
    random: () => number;
    /** Lengths scale: radius / 50 000 (the built-in stages are tuned at 50 000). */
    unit: number;
    radius: number;
    extent: number;
    density: number;
    arms: SpiralArms;
    /** Star size in px. */
    px: number;
    sprites: {warm: HTMLCanvasElement; white: HTMLCanvasElement; blue: HTMLCanvasElement; dark: HTMLCanvasElement; hii: HTMLCanvasElement[]};
    /** World → texture px (both axes). */
    X(v: number): number;
    /** A soft sprite of radius `r` (world) at (x, y). */
    blob(sprite: HTMLCanvasElement, x: number, y: number, r: number, alpha: number): void;
    /** One star pixel (drawn at the current globalAlpha × alpha; stages set the layer alpha first). */
    star(x: number, y: number, rgb: string, alpha: number, sizePx: number): void;
    /** A radial gradient of radius `r` (world) around the centre, optionally squashed / turned. */
    radial(stops: readonly (readonly [number, string])[], r: number, sx?: number, sy?: number, rot?: number): void;
}

export interface GalaxyPainterOptions {
    /** Extra / replaced palettes. */
    palettes?: Readonly<Record<string, GalaxyPalette>>;
}

/**
 * Paints galaxy textures procedurally (seeded, so the same spec gives the same
 * picture): spirals with arms, dust lanes, star-forming knots, an optional
 * bar; lenticulars with a dust ring; smooth ellipticals; lumpy irregulars.
 * Every stage is a protected method, so a subclass can change one part (say
 * `nebulae`) and keep the rest; palettes are a registry.
 */
export class GalaxyPainter {

    public static readonly PALETTES: Readonly<Record<string, GalaxyPalette>> = {
        classic: {warm: '255,212,165', white: '205,218,255', blue: '130,165,255', hii: ['255,90,170', '185,110,255', '90,220,205'],
            tints: ['255,240,220', '255,214,170', '210,225,255', '170,195,255', '255,190,150'], core: '255,220,170'},
        ember: {warm: '255,180,120', white: '255,215,180', blue: '255,170,140', hii: ['255,110,90', '255,150,80', '255,90,140'],
            tints: ['255,225,190', '255,190,140', '255,210,170', '255,160,120', '255,240,210'], core: '255,200,140'},
        ice: {warm: '220,230,255', white: '200,225,255', blue: '110,170,255', hii: ['120,200,255', '90,230,220', '170,140,255'],
            tints: ['220,235,255', '180,210,255', '150,190,255', '235,240,255', '200,220,255'], core: '220,235,255'},
        gold: {warm: '255,214,150', white: '255,236,200', blue: '255,220,170', hii: ['255,200,140'],
            tints: ['255,230,190', '255,214,160', '255,240,215', '255,200,150', '250,225,190'], core: '255,225,170'}
    };

    private readonly palettes = new Map<string, GalaxyPalette>();

    public constructor(options: GalaxyPainterOptions = {}) {
        for (const [k, p] of Object.entries({...GalaxyPainter.PALETTES, ...(options.palettes ?? {})})) {
            this.setPalette(k, p);
        }
    }

    /** Seeded uniform random source (mulberry32). */
    public static seeded(seed: number): () => number {
        let a = seed | 0;

        return () => {
            a = (a + 0x6D2B79F5) | 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);

            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    /** A 64 px radial sprite: full colour in the middle, `soft` at 40 %, clear at the rim. */
    public static sprite(rgb: string, soft = 0.35): HTMLCanvasElement {
        const s = document.createElement('canvas');

        s.width = s.height = 64;

        const q = s.getContext('2d');

        if (q !== null) {
            const gr = q.createRadialGradient(32, 32, 0, 32, 32, 32);

            gr.addColorStop(0, `rgba(${rgb},1)`);
            gr.addColorStop(0.4, `rgba(${rgb},${soft})`);
            gr.addColorStop(1, `rgba(${rgb},0)`);
            q.fillStyle = gr;
            q.fillRect(0, 0, 64, 64);
        }

        return s;
    }

    public setPalette(name: string, palette: Readonly<GalaxyPalette>): this {
        this.palettes.set(name, {...palette, hii: [...palette.hii], tints: [...palette.tints]});

        return this;
    }

    public getPalette(name: string): GalaxyPalette | undefined {
        const p = this.palettes.get(name);

        return p === undefined ? undefined : {...p, hii: [...p.hii], tints: [...p.tints]};
    }

    public paletteNames(): string[] {
        return [...this.palettes.keys()];
    }

    /** Paints one galaxy into a new canvas of spec.size². */
    public paint(spec: Readonly<GalaxySpec>): HTMLCanvasElement {
        const canvas = document.createElement('canvas');

        canvas.width = canvas.height = Math.max(1, Math.round(spec.size));

        const g = canvas.getContext('2d');

        if (g === null) {
            return canvas;
        }

        const c = this.context(canvas, g, spec);

        g.globalCompositeOperation = 'lighter';

        if (spec.kind === 'elliptical') {
            this.elliptical(c);
        } else if (spec.kind === 'irregular') {
            this.irregular(c);
        } else {
            this.disc(c);
        }
        g.globalCompositeOperation = 'source-over';
        g.globalAlpha = 1;

        return canvas;
    }

    protected context(canvas: HTMLCanvasElement, g: CanvasRenderingContext2D, spec: Readonly<GalaxySpec>): GalaxyPaintContext {
        const N = canvas.width, radius = spec.radius ?? 50000, unit = radius / 50000, extent = spec.extent ?? radius * 1.2;
        const K = N / (2 * extent);
        const palette = this.palettes.get(spec.palette ?? 'classic') ?? GalaxyPainter.PALETTES['classic'] as GalaxyPalette;
        const random = GalaxyPainter.seeded(spec.seed);
        const X = (v: number): number => (v + extent) * K;
        const S = GalaxyPainter.sprite;

        return {
            g, canvas, spec, palette, random, unit, radius, extent, density: spec.density ?? 1,
            arms: new SpiralArms({arms: spec.arms ?? [], wind: spec.wind ?? 3.1, r0: spec.r0 ?? 3600 * unit, radius, scatter: [500 * unit, 0.045]}),
            px: Math.max(0.8, Math.min(1.1, N / 2048 * 1.1)),
            sprites: {warm: S(palette.warm), white: S(palette.white), blue: S(palette.blue), dark: S('3,3,8', 0.6), hii: palette.hii.map((rgb) => S(rgb, 0.45))},
            X,
            blob: (spr, x, y, r, alpha) => {
                const d = Math.max(1.5, r * K * 2);

                g.globalAlpha = alpha;
                g.drawImage(spr, X(x) - d / 2, X(y) - d / 2, d, d);
            },
            star: (x, y, rgb, alpha, size) => {
                g.fillStyle = `rgba(${rgb},${alpha})`;
                g.fillRect(X(x), X(y), size, size);
            },
            radial: (stops, r, sx = 1, sy = 1, rot = 0) => {
                g.save();
                g.globalAlpha = 1;
                g.translate(N / 2, N / 2);
                g.rotate(rot);
                g.scale(sx, sy);

                const gr = g.createRadialGradient(0, 0, 0, 0, 0, r * K);

                for (const [o, col] of stops) {
                    gr.addColorStop(o, col);
                }
                g.fillStyle = gr;
                g.fillRect(-r * K, -r * K, r * K * 2, r * K * 2);
                g.restore();
            }
        };
    }

    /** Smooth light, no dust, old yellow stars. */
    protected elliptical(c: GalaxyPaintContext): void {
        const {palette: pal, random: r, unit: u} = c;

        c.radial([[0, `rgba(${pal.core},0.95)`], [0.06, `rgba(${pal.core},0.55)`], [0.25, `rgba(${pal.warm},0.2)`], [0.6, `rgba(${pal.warm},0.05)`], [1, 'rgba(0,0,0,0)']], c.radius);
        c.g.globalAlpha = 1;

        for (let i = 0; i < 9000 * c.density; i++) {
            const rr = Math.abs(SpiralArms.gauss(r)) * 15000 * u * (r() < 0.2 ? 2 : 1), a = r() * Math.PI * 2;

            c.star(Math.cos(a) * rr, Math.sin(a) * rr, pal.tints[Math.floor(r() * 2)] ?? pal.warm, 0.2 + r() * 0.5, c.px);
        }
    }

    /** A few lumpy star clouds with bright young regions. */
    protected irregular(c: GalaxyPaintContext): void {
        const {palette: pal, random: r, unit: u, sprites: sp} = c, gauss = (): number => SpiralArms.gauss(r);
        const clumps = Array.from({length: 5 + Math.floor(r() * 4)}, () => ({x: gauss() * 14000 * u, y: gauss() * 10000 * u, r: (5000 + r() * 9000) * u}));

        for (const cl of clumps) {
            for (let i = 0; i < 260 * c.density; i++) {
                c.blob(r() < 0.5 ? sp.white : sp.blue, cl.x + gauss() * cl.r, cl.y + gauss() * cl.r * 0.8, (2000 + r() * 3000) * u, 0.06);
            }
            c.g.globalAlpha = 0.06;
            for (let i = 0; i < 1400 * c.density; i++) {
                c.star(cl.x + gauss() * cl.r, cl.y + gauss() * cl.r, pal.tints[2 + Math.floor(r() * 3)] ?? pal.white, 0.3 + r() * 0.6, c.px);
            }
            for (let i = 0; i < 6; i++) {
                c.blob(sp.hii[Math.floor(r() * sp.hii.length)] ?? sp.white, cl.x + gauss() * cl.r * 0.7, cl.y + gauss() * cl.r * 0.7, (1500 + r() * 2500) * u, 0.25);
            }
        }
    }

    /** Spiral / lenticular: the stages in painting order. */
    protected disc(c: GalaxyPaintContext): void {
        this.halo(c);
        if (c.arms.arms.length > 0) {
            this.armHaze(c);
        }
        this.bulgeHaze(c);
        c.g.globalCompositeOperation = 'source-over';
        if (c.spec.kind === 'lens') {
            this.dustRing(c);
        } else if (c.arms.arms.length > 0) {
            this.dustLanes(c);
        }
        c.g.globalCompositeOperation = 'lighter';
        this.stars(c);
        if (c.arms.arms.length > 0) {
            this.nebulae(c);
        }
        if (c.spec.bar !== undefined && c.spec.bar !== null) {
            this.bar(c, c.spec.bar);
        }
        this.core(c);
    }

    protected halo(c: GalaxyPaintContext): void {
        const pal = c.palette;

        c.radial([[0, `rgba(${pal.warm},0.55)`], [0.08, `rgba(${pal.warm},0.28)`], [0.3, `rgba(${pal.blue},0.10)`], [0.7, `rgba(${pal.blue},0.04)`], [1, 'rgba(0,0,0,0)']], c.radius * 1.12);
    }

    /** Soft light along the arms: warm near the centre, white / blue further out. */
    protected armHaze(c: GalaxyPaintContext): void {
        const {random: r, unit: u, sprites: sp, arms} = c;

        for (let i = 0; i < 7500 * c.density; i++) {
            const arm = arms.pickArm(r);
            const rr = arms.r0 + (c.radius - arms.r0) * Math.pow(r(), 1.1);
            const [x, y] = arms.point(rr, arm, 0.2, r);
            const spr = rr < 11000 * u ? sp.warm : r() < 0.5 ? sp.white : sp.blue;

            c.blob(spr, x, y, (700 + r() * 1700) * u, (0.05 + r() * 0.05) * arm.w * (rr < 9000 * u ? 1.3 : 1));
        }
    }

    protected bulgeHaze(c: GalaxyPaintContext): void {
        const {random: r, unit: u, sprites: sp} = c, lens = c.spec.kind === 'lens';

        for (let i = 0; i < (lens ? 4000 : 1800) * c.density; i++) {
            const a = r() * Math.PI * 2, rr = -Math.log(1 - r() * 0.97) * (lens ? 11000 : 13000) * u;

            c.blob(r() < (lens ? 0.8 : 0.4) ? sp.warm : sp.blue, Math.cos(a) * rr, Math.sin(a) * rr, (1500 + r() * 2500) * u, 0.025);
        }
    }

    /** Lenticular: a dark dust ring instead of arms. */
    protected dustRing(c: GalaxyPaintContext): void {
        const {random: r, unit: u} = c;

        for (let i = 0; i < 900 * c.density; i++) {
            const a = r() * Math.PI * 2, rr = (26000 + SpiralArms.gauss(r) * 1800) * u;

            c.blob(c.sprites.dark, Math.cos(a) * rr, Math.sin(a) * rr, (900 + r() * 900) * u, 0.18);
        }
    }

    /** Dark lanes on the inner side of the arms. */
    protected dustLanes(c: GalaxyPaintContext): void {
        const {random: r, unit: u, arms} = c, list = arms.arms;

        for (let i = 0; i < 3200 * c.density; i++) {
            const arm = list[r() < 0.75 ? Math.floor(r() * Math.min(2, list.length)) : Math.floor(r() * list.length)] as SpiralArm;
            const rr = (5000 + 40000 * Math.pow(r(), 1.2)) * u;
            const a = arms.angle(rr, arm) - 0.13 + SpiralArms.gauss(r) * 0.05;

            c.blob(c.sprites.dark, Math.cos(a) * rr, Math.sin(a) * rr, (500 + r() * 900) * u,
                0.16 * arm.w * Math.max(0.3, Math.min(1, (rr - 5000 * u) / (7000 * u))));
        }
    }

    /** Single stars: on the arms, in the disc, in the bulge / bar. */
    protected stars(c: GalaxyPaintContext): void {
        const {random: r, unit: u, palette: pal, arms} = c, bar = c.spec.bar ?? null, gauss = (): number => SpiralArms.gauss(r);

        c.g.globalAlpha = c.spec.kind === 'lens' ? 0.18 : 0.14;   // a faint layer: 65k stars add up

        for (let i = 0; i < 65000 * c.density; i++) {
            let x: number, y: number;
            const k = r();

            if (k < 0.62 && arms.arms.length > 0) {
                [x, y] = arms.point(arms.r0 + (c.radius - arms.r0) * Math.pow(r(), 1.05), arms.pickArm(r), 0.12, r);
            } else if (k < 0.85) {
                const a = r() * Math.PI * 2, rr = -Math.log(1 - r() * 0.98) * 14000 * u;

                x = Math.cos(a) * rr;
                y = Math.sin(a) * rr;
            } else {
                const ba = bar ?? 0, bx = gauss() * (bar === null ? 2600 : 4400) * u, by = gauss() * (bar === null ? 2600 : 1800) * u;

                x = bx * Math.cos(ba) - by * Math.sin(ba);
                y = bx * Math.sin(ba) + by * Math.cos(ba);
            }

            const rr = Math.hypot(x, y);
            const tint = pal.tints[rr < 9000 * u ? (r() < 0.6 ? 1 : 0) : Math.floor(r() * pal.tints.length)] ?? pal.white;

            c.star(x, y, tint, 0.25 + r() * 0.6, r() < 0.04 ? c.px * 1.8 : c.px);
        }
    }

    /** Star-forming knots along the arms, each with a bright centre. */
    protected nebulae(c: GalaxyPaintContext): void {
        const {random: r, unit: u, sprites: sp, arms} = c;

        for (let i = 0; i < 190 * c.density; i++) {
            const [x, y] = arms.point((9000 + 38000 * r()) * u, arms.pickArm(r), 0.09, r);

            c.blob(sp.hii[r() < 0.6 ? 0 : Math.floor(r() * sp.hii.length)] ?? sp.white, x, y, (500 + r() * 1400) * u, 0.16 + r() * 0.2);
            c.blob(sp.white, x, y, (160 + r() * 200) * u, 0.5);
        }
    }

    protected bar(c: GalaxyPaintContext, angle: number): void {
        c.radial([[0, `rgba(${c.palette.core},0.5)`], [0.5, `rgba(${c.palette.core},0.16)`], [1, 'rgba(0,0,0,0)']], 9000 * c.unit, 1, 0.4, angle);
    }

    protected core(c: GalaxyPaintContext): void {
        c.radial([[0, 'rgba(255,248,230,0.85)'], [0.25, `rgba(${c.palette.core},0.45)`], [1, 'rgba(0,0,0,0)']], (c.spec.kind === 'lens' ? 6500 : 4200) * c.unit);
    }

}
