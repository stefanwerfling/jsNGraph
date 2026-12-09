import type { OceanPoint } from './OceanRoute';
import type { OceanProjector } from './TerrainPainter';

/** Which side of the box is cut open to show the water column. */
export type OceanCutSide = 'south' | 'north' | 'west' | 'east';

export interface OceanBoxOptions {
    /** Sea area: [x0, z0, x1, z1] (x east, z north, metres). */
    bounds: readonly [number, number, number, number];
    /** Water depth shown on the cut in real metres. */
    depth: number;
    /** Side facing the viewer (default 'south'). */
    cut?: OceanCutSide;
    /** Depth exaggeration on the cut (default 1). */
    depthScale?: number;
    project: OceanProjector;
}

export interface OceanSwellOptions {
    /** Distance between swell lines (parallel to the cut). */
    spacing: number;
    /** Where the first line sits, from the far side (default 0.4 × spacing). */
    offset?: number;
    /** Sample spacing along a line. */
    sample: number;
    /** Displacement in metres (sideways, or up with `vertical`). */
    amplitude: number;
    /** Wavelength along a line (metres per radian). */
    along: number;
    /** Phase change between lines (metres per radian). */
    across: number;
    /** Phase speed (radians per second). */
    speed: number;
    vertical?: boolean;
    color?: string;
    width?: number;
}

export interface OceanRaysOptions {
    count?: number;
    /** Sideways wobble of each ray in metres. */
    wobble?: number;
    /** Offsets of the ray's two bottom corners along the cut (metres). */
    spread?: readonly [number, number];
    /** How deep the rays reach (real metres, default the box depth). */
    depth?: number;
    color?: string;
}

/**
 * The sea as a cut-open box: the surface (top face) and one side cut away so
 * the water column shows (`cutPoint(u, depth)` maps a position along the cut
 * and a depth onto it). Draws the surface fill, swell lines, the cut with its
 * gradient and rim, light rays and a depth scale, and gives clip paths for
 * drawing on the surface or "through" the cut. Pure drawing, no DOM; the
 * projector is the scene's camera.
 */
export class OceanBox {

    public readonly bounds: readonly [number, number, number, number];
    public readonly depth: number;
    public readonly cut: OceanCutSide;
    public readonly depthScale: number;
    private project: OceanProjector;

    public constructor(options: OceanBoxOptions) {
        this.bounds = [...options.bounds] as unknown as readonly [number, number, number, number];
        this.depth = options.depth;
        this.cut = options.cut ?? 'south';
        this.depthScale = options.depthScale ?? 1;
        this.project = options.project;
    }

    public setProjector(project: OceanProjector): this {
        this.project = project;

        return this;
    }

    /** Range of the along-the-cut coordinate (x for south/north cuts, z for west/east). */
    public get span(): [number, number] {
        const [x0, z0, x1, z1] = this.bounds;

        return this.cut === 'south' || this.cut === 'north' ? [x0, x1] : [z0, z1];
    }

    /** World point on the cut plane: `u` along it, `depth` real metres down (negative = above water). */
    public cutWorld(u: number, depth: number): [number, number, number] {
        const [x0, z0, x1, z1] = this.bounds, y = -depth * this.depthScale;

        switch (this.cut) {
            case 'south': return [u, y, z0];
            case 'north': return [u, y, z1];
            case 'west': return [x0, y, u];
            default: return [x1, y, u];
        }
    }

    /** Screen point on the cut. */
    public cutPoint(u: number, depth: number): {x: number; y: number; k: number; depth: number} {
        return this.project(...this.cutWorld(u, depth));
    }

    /** Surface corners on screen: the far edge first, then the cut edge (from the far end of `span`'s start). */
    public surface(): {x: number; y: number}[] {
        const [x0, z0, x1, z1] = this.bounds, P = this.project;

        switch (this.cut) {
            case 'south': return [P(x0, 0, z1), P(x1, 0, z1), P(x1, 0, z0), P(x0, 0, z0)];
            case 'north': return [P(x1, 0, z0), P(x0, 0, z0), P(x0, 0, z1), P(x1, 0, z1)];
            case 'west': return [P(x1, 0, z1), P(x1, 0, z0), P(x0, 0, z0), P(x0, 0, z1)];
            default: return [P(x0, 0, z0), P(x0, 0, z1), P(x1, 0, z1), P(x1, 0, z0)];
        }
    }

    /** The cut face on screen: the two surface corners on the cut edge, then the two bottom corners. */
    public cutFace(): {x: number; y: number}[] {
        const s = this.surface(), [u0, u1] = this.span;
        const c = s[2] as {x: number; y: number}, d = s[3] as {x: number; y: number};
        const cu = this.cut === 'south' || this.cut === 'east' ? u1 : u0, du = cu === u1 ? u0 : u1;

        return [d, c, this.cutPoint(cu, this.depth), this.cutPoint(du, this.depth)];
    }

    /** Fills the surface with a gradient from the far edge (stop 0) to the cut edge (stop 1). */
    public fillSurface(ctx: CanvasRenderingContext2D, stops: readonly (readonly [number, string])[]): void {
        const s = this.surface(), g = ctx.createLinearGradient(0, (s[0] as {y: number}).y, 0, (s[3] as {y: number}).y);

        for (const [o, c] of stops) {
            g.addColorStop(o, c);
        }
        ctx.fillStyle = g;
        OceanBox.polygon(ctx, s);
        ctx.fill();
    }

    /** Sets the surface as the clip path (inside save/restore). */
    public clipSurface(ctx: CanvasRenderingContext2D): void {
        OceanBox.polygon(ctx, this.surface());
        ctx.clip();
    }

    /** Swell lines parallel to the cut, moving with time `t` (seconds). */
    public drawSwell(ctx: CanvasRenderingContext2D, t: number, o: Readonly<OceanSwellOptions>): void {
        const [x0, z0, x1, z1] = this.bounds, ns = this.cut === 'south' || this.cut === 'north';
        const [a0, a1] = ns ? [x0, x1] : [z0, z1], [b0, b1] = ns ? [z0, z1] : [x0, x1];

        ctx.save();
        this.clipSurface(ctx);
        ctx.strokeStyle = o.color ?? 'rgba(255,255,255,0.15)';
        ctx.lineWidth = o.width ?? 1;
        for (let w = b0 + (o.offset ?? o.spacing * 0.4); w < b1; w += o.spacing) {
            ctx.beginPath();
            for (let u = a0; u <= a1 + 1e-6; u += o.sample) {
                const off = Math.sin(u / o.along + t * o.speed + w / o.across) * o.amplitude;
                const y = o.vertical === true ? off : 0, ww = o.vertical === true ? w : w + off;
                const p = ns ? this.project(u, y, ww) : this.project(ww, y, u);

                if (u === a0) {
                    ctx.moveTo(p.x, p.y);
                } else {
                    ctx.lineTo(p.x, p.y);
                }
            }
            ctx.stroke();
        }
        ctx.restore();
    }

    /** The cut: gradient from the waterline (stop 0) to the bottom (stop 1), and a bright rim along the waterline. */
    public drawCut(ctx: CanvasRenderingContext2D, stops: readonly (readonly [number, string])[], rim = 'rgba(255,255,255,0.85)'): void {
        const f = this.cutFace(), top = f[0] as {x: number; y: number}, bottom = f[3] as {x: number; y: number};
        const g = ctx.createLinearGradient(0, top.y, 0, bottom.y);

        for (const [o, c] of stops) {
            g.addColorStop(o, c);
        }
        ctx.fillStyle = g;
        OceanBox.polygon(ctx, f);
        ctx.fill();
        ctx.strokeStyle = rim;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(top.x, top.y);
        ctx.lineTo((f[1] as {x: number}).x, (f[1] as {y: number}).y);
        ctx.stroke();
    }

    /** Sets the cut (just below the rim) as the clip path (inside save/restore). */
    public clipCut(ctx: CanvasRenderingContext2D): void {
        const f = this.cutFace();

        OceanBox.polygon(ctx, [{x: (f[0] as {x: number}).x, y: (f[0] as {y: number}).y + 1}, {x: (f[1] as {x: number}).x, y: (f[1] as {y: number}).y + 1}, f[2] as {x: number; y: number}, f[3] as {x: number; y: number}]);
        ctx.clip();
    }

    /** Faint light rays slanting down through the cut. */
    public drawRays(ctx: CanvasRenderingContext2D, t: number, o: Readonly<OceanRaysOptions> = {}): void {
        const [u0, u1] = this.span, n = o.count ?? 8, wob = o.wobble ?? (u1 - u0) / 60;
        const [s1, s2] = o.spread ?? [(u1 - u0) * 0.055, (u1 - u0) * 0.018], depth = o.depth ?? this.depth;

        ctx.fillStyle = o.color ?? 'rgba(255,255,255,0.05)';
        for (let i = 0; i < n; i++) {
            const u = u0 + (i + 0.5) * (u1 - u0) / n + Math.sin(t * 0.3 + i) * wob;
            const p0 = this.cutPoint(u, 0), p1 = this.cutPoint(u + s1, depth), p2 = this.cutPoint(u + s2, depth);

            ctx.beginPath();
            ctx.moveTo(p0.x - 8, p0.y);
            ctx.lineTo(p1.x, p1.y);
            ctx.lineTo(p2.x, p2.y);
            ctx.lineTo(p0.x + 8, p0.y);
            ctx.fill();
        }
    }

    /** Depth ticks with labels at `u` along the cut. */
    public drawDepthScale(ctx: CanvasRenderingContext2D, u: number, marks: readonly number[], format: (m: number) => string = (m) => `${m} m`): void {
        ctx.save();
        ctx.font = '10px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        for (const m of marks) {
            const p = this.cutPoint(u, m);

            ctx.strokeStyle = 'rgba(255,255,255,0.5)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(p.x + 6, p.y);
            ctx.stroke();
            ctx.fillStyle = 'rgba(255,255,255,0.75)';
            ctx.fillText(format(m), p.x + 9, p.y);
        }
        ctx.restore();
    }

    /** Path through surface points at height y (not closed, not stroked). */
    public surfacePath(ctx: CanvasRenderingContext2D, pts: readonly Readonly<OceanPoint>[], y = 0): void {
        ctx.beginPath();
        pts.forEach((q, i) => {
            const p = this.project(q.x, y, q.z);

            if (i === 0) {
                ctx.moveTo(p.x, p.y);
            } else {
                ctx.lineTo(p.x, p.y);
            }
        });
    }

    /** A circle lying on the water (path only). */
    public ring(ctx: CanvasRenderingContext2D, x: number, z: number, r: number, y = 0, segments = 36): void {
        this.surfacePath(ctx, Array.from({length: segments + 1}, (_, i) => ({
            x: x + Math.cos(i / segments * Math.PI * 2) * r, z: z + Math.sin(i / segments * Math.PI * 2) * r
        })), y);
    }

    public static polygon(ctx: CanvasRenderingContext2D, pts: readonly {x: number; y: number}[]): void {
        ctx.beginPath();
        pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.closePath();
    }

}
