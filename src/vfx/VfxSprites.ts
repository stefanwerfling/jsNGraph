import { VfxNoise } from './VfxNoise';

/** Paints a mask into a square context of `size` px (white = opaque shape; grey shading survives tinting). */
export type VfxSpritePainter = (ctx: CanvasRenderingContext2D, size: number) => void;

/** Per-pixel mask: (u, v) in −1…1 → alpha, or [luminance, alpha]. */
export type VfxPixelFn = (u: number, v: number) => number | [number, number];

/**
 * Sprite masks for particles and decals: grey images painted once (lazily, on
 * first use) and tinted per colour into an LRU cache. No image files — the
 * built-ins are procedural. Register more with `register(name, painter)`;
 * `particles()` / `decals()` list the names for pickers.
 */
export class VfxSprites {

    /** Built-in particle sprites, in picker order. */
    public static readonly PARTICLES: readonly string[] = ['glow', 'spark', 'ember', 'puff', 'smoke', 'droplet', 'shard', 'wisp'];

    /** Built-in decal masks. */
    public static readonly DECALS: readonly string[] = ['splat', 'scorch', 'frost', 'rune'];

    private readonly painters = new Map<string, {paint: VfxSpritePainter; decal: boolean}>();
    private readonly masks = new Map<string, HTMLCanvasElement>();
    private readonly tints = new Map<string, HTMLCanvasElement>();

    /**
     * @param size mask edge in px (default 96)
     * @param cap tinted canvases kept (default 400 ≈ 15 MB at 96 px)
     */
    public constructor(public readonly size = 96, private readonly cap = 400) {
        for (const [name, paint] of Object.entries(VfxSprites.builtins())) {
            this.painters.set(name, {paint, decal: VfxSprites.DECALS.includes(name)});
        }
    }

    /** Adds or replaces a mask. A painter runs once, on first use. */
    public register(name: string, source: VfxSpritePainter | HTMLCanvasElement, options: {decal?: boolean} = {}): void {
        const paint: VfxSpritePainter = typeof source === 'function' ? source : (ctx, s) => ctx.drawImage(source, 0, 0, s, s);

        this.painters.set(name, {paint, decal: options.decal === true});
        this.masks.delete(name);
        for (const key of [...this.tints.keys()]) {
            if (key.startsWith(`${name}|`)) {
                this.tints.delete(key);
            }
        }
    }

    public has(name: string): boolean {
        return this.painters.has(name);
    }

    /** Particle sprite names (built-in first). */
    public particles(): string[] {
        return [...this.painters].filter(([, p]) => !p.decal).map(([n]) => n);
    }

    public decals(): string[] {
        return [...this.painters].filter(([, p]) => p.decal).map(([n]) => n);
    }

    /** The grey mask (painted on first use); unknown names give the 'glow' mask. */
    public mask(name: string): HTMLCanvasElement {
        const key = this.painters.has(name) ? name : 'glow';
        let c = this.masks.get(key);

        if (c === undefined) {
            c = VfxSprites.canvas(this.size);

            const ctx = c.getContext('2d');

            if (ctx !== null) {
                this.painters.get(key)?.paint(ctx, this.size);
            }
            this.masks.set(key, c);
        }

        return c;
    }

    /** The mask multiplied by a colour, alpha kept (least recently used ones are dropped past the cap). */
    public tint(name: string, color: string): HTMLCanvasElement {
        const key = `${name}|${color}`;
        let c = this.tints.get(key);

        if (c !== undefined) {
            this.tints.delete(key);
        } else {
            const m = this.mask(name), s = this.size;

            c = VfxSprites.canvas(s);

            const g = c.getContext('2d');

            if (g !== null) {
                g.drawImage(m, 0, 0);
                g.globalCompositeOperation = 'multiply';
                g.fillStyle = color;
                g.fillRect(0, 0, s, s);
                g.globalCompositeOperation = 'destination-in';
                g.drawImage(m, 0, 0);
            }
        }
        this.tints.set(key, c);
        if (this.tints.size > this.cap) {
            const oldest = this.tints.keys().next().value;

            if (oldest !== undefined) {
                this.tints.delete(oldest);
            }
        }

        return c;
    }

    /** Builds a painter from a per-pixel function. */
    public static pixels(fn: VfxPixelFn): VfxSpritePainter {
        return (ctx, S) => {
            const img = ctx.createImageData(S, S), cl = (v: number): number => Math.max(0, Math.min(1, v));

            for (let y = 0; y < S; y++) {
                for (let x = 0; x < S; x++) {
                    const r = fn((x + 0.5) / S * 2 - 1, (y + 0.5) / S * 2 - 1);
                    const [l, a] = Array.isArray(r) ? r : [1, r];
                    const i = (y * S + x) * 4;

                    img.data[i] = img.data[i + 1] = img.data[i + 2] = cl(l) * 255;
                    img.data[i + 3] = cl(a) * 255;
                }
            }
            ctx.putImageData(img, 0, 0);
        };
    }

    private static canvas(size: number): HTMLCanvasElement {
        const c = document.createElement('canvas');

        c.width = c.height = size;

        return c;
    }

    /** The procedural built-ins (painted at any size; detail is tuned for ~96 px). */
    private static builtins(): Record<string, VfxSpritePainter> {
        const {hash2, value: vnoise, fbm} = VfxNoise;
        const clamp = (v: number): number => Math.max(0, Math.min(1, v));
        const px = VfxSprites.pixels;

        return {
            glow: px((u, v) => Math.max(0, 1 - Math.hypot(u, v)) ** 2.4),
            spark: px((u, v) => Math.exp(-(u * u * 3 + v * v * 110)) + 0.25 * Math.exp(-(u * u * 6 + v * v * 20))),
            ember: px((u, v) => {
                const r = Math.hypot(u, v);
                return Math.exp(-r * r * 22) + 0.3 * Math.max(0, 1 - r) ** 4;
            }),
            puff: px((u, v) => {
                const r = Math.hypot(u, v), n = fbm(u * 2.2 + 3, v * 2.2 + 7);
                const rr = r / (0.62 + 0.38 * n);
                return [0.72 + 0.28 * clamp(0.5 - v * 0.5), Math.max(0, 1 - rr) ** 1.2 * (0.55 + 0.45 * fbm(u * 4 + 1, v * 4 + 2))];
            }),
            smoke: px((u, v) => {
                const r = Math.hypot(u, v), n = fbm(u * 2.6 + 11, v * 2.6 + 5);
                return [0.65 + 0.35 * n, clamp((n - 0.28) * 2.4) * Math.max(0, 1 - r) ** 1.1];
            }),
            droplet: (g, S) => {
                g.fillStyle = '#d8d8d8';
                g.beginPath();
                g.arc(S * 0.64, S / 2, S * 0.2, -Math.PI / 2, Math.PI / 2);
                g.quadraticCurveTo(S * 0.36, S * 0.66, S * 0.08, S / 2);
                g.quadraticCurveTo(S * 0.36, S * 0.34, S * 0.64, S * 0.3);
                g.fill();
                g.fillStyle = '#ffffff';
                g.beginPath();
                g.ellipse(S * 0.68, S * 0.42, S * 0.07, S * 0.04, -0.4, 0, Math.PI * 2);
                g.fill();
            },
            shard: (g, S) => {
                const pts = [...Array(7)].map((_, i) => {
                    const a = i / 7 * Math.PI * 2 + hash2(i, 3) * 0.5, r = S * (0.22 + 0.24 * hash2(i, 9));
                    return [S / 2 + Math.cos(a) * r, S / 2 + Math.sin(a) * r] as const;
                });

                pts.forEach((p, i) => {
                    const q = pts[(i + 1) % pts.length]!, l = Math.round(110 + 145 * hash2(i, 21));

                    g.fillStyle = `rgb(${l},${l},${l})`;
                    g.beginPath();
                    g.moveTo(S / 2, S / 2);
                    g.lineTo(p[0], p[1]);
                    g.lineTo(q[0], q[1]);
                    g.closePath();
                    g.fill();
                });
            },
            wisp: px((u, v) => {
                const r = Math.hypot(u, v), a = Math.atan2(v, u);
                const t = (a + Math.PI * 0.85) / (Math.PI * 1.3);
                const taper = t > 0 && t < 1 ? Math.sin(Math.PI * t) ** 1.5 : 0;
                return Math.exp(-(((r - 0.58) / 0.12) ** 2)) * taper + 0.18 * Math.max(0, 1 - r) ** 2;
            }),
            splat: (() => {
                const drops = [...Array(9)].map((_, i) => {
                    const a = hash2(i, 41) * Math.PI * 2, d = 0.62 + 0.3 * hash2(i, 42);
                    return [Math.cos(a) * d, Math.sin(a) * d, 0.035 + 0.06 * hash2(i, 43)] as const;
                });

                return px((u, v) => {
                    const r = Math.hypot(u, v), a = Math.atan2(v, u);
                    const edge = 0.36 + 0.16 * fbm(Math.cos(a) * 1.5 + 5, Math.sin(a) * 1.5 + 5)
                        + 0.3 * Math.max(0, vnoise(a * 2.6 + 10, 1.7) - 0.62) * 2.6;
                    let al = clamp((edge - r) * 30);

                    for (const [x, y, s] of drops) {
                        al = Math.max(al, clamp((s - Math.hypot(u - x, v - y)) * 60));
                    }
                    return [0.75 + 0.25 * fbm(u * 5, v * 5), al * 0.95];
                });
            })(),
            scorch: px((u, v) => {
                const r = Math.hypot(u, v), n = fbm(u * 3 + 20, v * 3 + 20);
                return [0.4 + 0.3 * n, clamp(1 - r / (0.55 + 0.45 * n)) ** 0.8 * 0.95];
            }),
            frost: (g, S) => {
                g.translate(S / 2, S / 2);
                g.strokeStyle = '#fff';
                g.lineCap = 'round';
                g.shadowColor = '#fff';
                g.shadowBlur = 5;
                for (let i = 0; i < 7; i++) {
                    g.save();
                    g.rotate(i / 7 * Math.PI * 2 + hash2(i, 5) * 0.3);

                    const len = S * (0.3 + 0.15 * hash2(i, 6));

                    g.lineWidth = 2.2;
                    g.beginPath();
                    g.moveTo(0, 0);
                    g.lineTo(len, 0);
                    g.stroke();
                    g.lineWidth = 1.3;
                    for (let k = 1; k < 4; k++) {
                        const x = len * k / 4, b = len * 0.22 * (1 - k / 5);

                        g.beginPath();
                        g.moveTo(x, 0);
                        g.lineTo(x + b * 0.6, -b);
                        g.moveTo(x, 0);
                        g.lineTo(x + b * 0.6, b);
                        g.stroke();
                    }
                    g.restore();
                }
            },
            rune: (g, S) => {
                g.translate(S / 2, S / 2);
                g.strokeStyle = '#fff';
                g.shadowColor = '#fff';
                g.shadowBlur = 4;
                g.lineWidth = 1.6;
                for (const r of [0.44, 0.35]) {
                    g.beginPath();
                    g.arc(0, 0, S * r, 0, Math.PI * 2);
                    g.stroke();
                }
                for (const off of [0, Math.PI]) {
                    g.beginPath();
                    for (let i = 0; i <= 3; i++) {
                        const a = off + i / 3 * Math.PI * 2 - Math.PI / 2;

                        if (i === 0) {
                            g.moveTo(Math.cos(a) * S * 0.35, Math.sin(a) * S * 0.35);
                        } else {
                            g.lineTo(Math.cos(a) * S * 0.35, Math.sin(a) * S * 0.35);
                        }
                    }
                    g.stroke();
                }
                g.lineWidth = 1.3;
                for (let i = 0; i < 12; i++) {
                    g.save();
                    g.rotate(i / 12 * Math.PI * 2);
                    g.translate(S * 0.395, 0);
                    g.beginPath();
                    g.moveTo(-3, -3);
                    g.lineTo(3, 0);
                    g.lineTo(-3, 3);
                    if (i % 3 === 0) {
                        g.moveTo(0, -4);
                        g.lineTo(0, 4);
                    }
                    g.stroke();
                    g.restore();
                }
            }
        };
    }

}
