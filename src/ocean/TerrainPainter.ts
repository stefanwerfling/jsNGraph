import type { OceanRgb, OceanTerrain } from './OceanTerrain';

/** World (x east, y up, z north) → screen; `depth` sorts far to near (larger = farther), `k` = px per metre. */
export type OceanProjector = (x: number, y: number, z: number) => {x: number; y: number; k: number; depth: number};

export interface TerrainPainterOptions {
    /** Grid spacing in metres (default 1/80 of the larger side of the terrain). */
    step?: number;
    /** Height exaggeration (default 3). */
    exaggeration?: number;
    /** Direction towards the light (x, y, z; default from the north-west, high). */
    light?: readonly [number, number, number];
    /** Draw cliff walls from the coast top down to the water (default true). */
    cliffs?: boolean;
}

/** One face to fill, in screen space. */
export interface TerrainFace {
    depth: number;
    points: {x: number; y: number}[];
    fill: string;
}

/**
 * Paints any `OceanTerrain` as lit, depth-sorted faces: grid cells clipped to
 * the coast (cut exactly where `land` turns 0) plus cliff walls along the
 * coastline. Meant to be drawn once into a cached layer and re-drawn on
 * resize. `faces` gives the faces without drawing, every stage is protected.
 */
export class TerrainPainter {

    protected readonly step: number | undefined;
    protected readonly exag: number;
    protected readonly light: readonly [number, number, number];
    protected readonly cliffs: boolean;

    public constructor(options: TerrainPainterOptions = {}) {
        const l = options.light ?? [-0.5, 0.75, -0.45], n = Math.hypot(...l) || 1;

        this.step = options.step;
        this.exag = options.exaggeration ?? 3;
        this.light = [l[0] / n, l[1] / n, l[2] / n];
        this.cliffs = options.cliffs ?? true;
    }

    public get exaggeration(): number {
        return this.exag;
    }

    public paint(ctx: CanvasRenderingContext2D, terrain: OceanTerrain, project: OceanProjector): void {
        ctx.save();
        ctx.lineJoin = 'round';
        ctx.lineWidth = 0.6;
        for (const f of this.faces(terrain, project)) {
            ctx.beginPath();
            f.points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
            ctx.closePath();
            ctx.fillStyle = f.fill;
            ctx.strokeStyle = f.fill;   // closes the hairline seams between faces
            ctx.fill();
            ctx.stroke();
        }
        ctx.restore();
    }

    /** All faces, far to near. */
    public faces(terrain: OceanTerrain, project: OceanProjector): TerrainFace[] {
        const [x0, z0, x1, z1] = terrain.bounds, s = this.step ?? Math.max(x1 - x0, z1 - z0) / 80;
        const out = this.ground(terrain, project, s);

        if (this.cliffs) {
            out.push(...this.cliffFaces(terrain, project, s / 3));
        }

        return out.sort((a, b) => b.depth - a.depth);
    }

    /** Grid cells, clipped to the land. */
    protected ground(terrain: OceanTerrain, project: OceanProjector, s: number): TerrainFace[] {
        const [x0, z0, x1, z1] = terrain.bounds, nx = Math.ceil((x1 - x0) / s), nz = Math.ceil((z1 - z0) / s);
        const land: number[] = [];
        const out: TerrainFace[] = [];

        for (let j = 0; j <= nz; j++) {
            for (let i = 0; i <= nx; i++) {
                land.push(terrain.land(x0 + i * s, z0 + j * s));
            }
        }
        for (let j = 0; j < nz; j++) {
            for (let i = 0; i < nx; i++) {
                const corners = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([a, b]) => ({
                    x: x0 + (a as number) * s, z: z0 + (b as number) * s, v: land[(b as number) * (nx + 1) + (a as number)] as number
                }));

                if (corners.every((c) => c.v <= 0)) {
                    continue;
                }

                // clip the cell to v > 0; coast points take the height just inland (the cliff top)
                const poly: {x: number; z: number; h: number}[] = [];

                corners.forEach((c, k) => {
                    const n = corners[(k + 1) % 4] as typeof c;

                    if (c.v > 0) {
                        poly.push({x: c.x, z: c.z, h: terrain.height(c.x, c.z)});
                    }
                    if ((c.v > 0) !== (n.v > 0)) {
                        const t = c.v / (c.v - n.v), x = c.x + (n.x - c.x) * t, z = c.z + (n.z - c.z) * t;
                        const inX = c.v > 0 ? c.x : n.x, inZ = c.v > 0 ? c.z : n.z;
                        const e = 0.002;

                        poly.push({x, z, h: terrain.height(x + (inX - x) * e, z + (inZ - z) * e)});
                    }
                });
                if (poly.length < 3) {
                    continue;
                }

                const cx = poly.reduce((a, p) => a + p.x, 0) / poly.length, cz = poly.reduce((a, p) => a + p.z, 0) / poly.length;
                const h = poly.reduce((a, p) => a + p.h, 0) / poly.length;

                out.push({
                    depth: project(cx, h * this.exag, cz).depth,
                    points: poly.map((p) => project(p.x, p.h * this.exag, p.z)),
                    fill: this.shadeGround(terrain, cx, cz, h, s)
                });
            }
        }

        return out;
    }

    protected shadeGround(terrain: OceanTerrain, x: number, z: number, h: number, s: number): string {
        const e = s / 2, ex = this.exag;
        const hx = (terrain.height(x + e, z) - terrain.height(x - e, z)) / (2 * e) * ex;
        const hz = (terrain.height(x, z + e) - terrain.height(x, z - e)) / (2 * e) * ex;
        const n = Math.hypot(hx, 1, hz), L = this.light;
        const lam = Math.max(0.15, (-hx * L[0] + L[1] - hz * L[2]) / n);

        return TerrainPainter.rgb(terrain.color(x, z, h), 0.5 + 0.7 * lam);
    }

    /** Walls from the coast top down to the water. */
    protected cliffFaces(terrain: OceanTerrain, project: OceanProjector, s: number): TerrainFace[] {
        const out: TerrainFace[] = [], L = this.light;

        for (const line of terrain.coast(s)) {
            for (let i = 0; i + 1 < line.length; i++) {
                const a = line[i] as {x: number; z: number}, b = line[i + 1] as {x: number; z: number};
                const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz) || 1;
                let nx = dz / len, nz = -dx / len;   // one of the two normals; make it point out to sea
                const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;

                if (terrain.land(mx + nx * s * 0.2, mz + nz * s * 0.2) > terrain.land(mx - nx * s * 0.2, mz - nz * s * 0.2)) {
                    nx = -nx;
                    nz = -nz;
                }

                const e = s * 0.01;
                const ha = terrain.height(a.x - nx * e, a.z - nz * e), hb = terrain.height(b.x - nx * e, b.z - nz * e);

                if (ha + hb < 2) {
                    continue;
                }

                const lam = Math.max(0.1, nx * L[0] + nz * L[2] + 0.3);

                out.push({
                    depth: project(mx, 0, mz).depth,
                    points: [project(a.x, ha * this.exag, a.z), project(b.x, hb * this.exag, b.z), project(b.x, 0, b.z), project(a.x, 0, a.z)],
                    fill: TerrainPainter.rgb(terrain.cliffColor(mx, mz, (ha + hb) / 2), 0.55 + 0.6 * lam)
                });
            }
        }

        return out;
    }

    public static rgb(c: OceanRgb, shade: number): string {
        return `rgb(${c.map((v) => Math.round(Math.max(0, Math.min(255, v * shade)))).join(',')})`;
    }

}
