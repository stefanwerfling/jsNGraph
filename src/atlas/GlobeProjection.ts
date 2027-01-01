import { WorldMapGeometry } from '../widget/WorldMapGeometry';
import type { GeoPoint, Vec3 } from './SatelliteOrbit';

/** Where the globe looks: the centre of the disc (degrees) and a zoom factor. */
export interface GlobeViewState {
    lat: number;
    lon: number;
    /** 1 = the Earth fills the fitted radius. */
    zoom: number;
}

/** A projected point: x right, y up (Earth radii), depth towards the viewer. */
export interface GlobePoint {
    x: number;
    y: number;
    depth: number;
}

/**
 * Pure part of `SatelliteGlobe`: the orthographic view of an Earth-fixed
 * vector (unit = Earth radius), occlusion by the Earth disc, the way back
 * from the screen onto the surface, view easing the short way round, small
 * circles on the sphere, splitting a 3D path into visible / hidden runs and
 * an equal-area dot sampling of the land (Natural Earth 1:110m).
 */
export class GlobeProjection {

    private static readonly RAD = Math.PI / 180;

    private static landCache = new Map<number, Float32Array>();

    /** Unit vector of a place (z north, x through lon 0). */
    public static unit(lat: number, lon: number): Vec3 {
        const la = lat * GlobeProjection.RAD;
        const lo = lon * GlobeProjection.RAD;

        return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
    }

    /** Project an Earth-fixed vector (any unit) seen from above (lat, lon). */
    public static project(v: Readonly<Vec3>, view: Readonly<GeoPoint>): GlobePoint {
        const lo = view.lon * GlobeProjection.RAD;
        const la = view.lat * GlobeProjection.RAD;
        const cl = Math.cos(lo);
        const sl = Math.sin(lo);
        const forward = (v[0] * cl) + (v[1] * sl);
        const east = (-v[0] * sl) + (v[1] * cl);
        const north = v[2];
        const cp = Math.cos(la);
        const sp = Math.sin(la);

        return {x: east, y: (-forward * sp) + (north * cp), depth: (forward * cp) + (north * sp)};
    }

    /** Is a projected point (in Earth radii) drawn, i.e. not behind the Earth? */
    public static visible(p: Readonly<GlobePoint>): boolean {
        return p.depth >= 0 || ((p.x * p.x) + (p.y * p.y)) > 1;
    }

    /** The place under a screen point given in Earth radii from the disc centre, or null off the disc. */
    public static invert(x: number, y: number, view: Readonly<GeoPoint>): GeoPoint | null {
        const rr = (x * x) + (y * y);

        if (rr > 1) {
            return null;
        }

        const depth = Math.sqrt(1 - rr);
        const la = view.lat * GlobeProjection.RAD;
        const lo = view.lon * GlobeProjection.RAD;
        const cp = Math.cos(la);
        const sp = Math.sin(la);
        const forward = (depth * cp) - (y * sp);
        const north = (depth * sp) + (y * cp);
        const vx = (forward * Math.cos(lo)) - (x * Math.sin(lo));
        const vy = (forward * Math.sin(lo)) + (x * Math.cos(lo));

        return {
            lat: Math.asin(Math.max(-1, Math.min(1, north))) / GlobeProjection.RAD,
            lon: Math.atan2(vy, vx) / GlobeProjection.RAD
        };
    }

    /** Blend two views; the longitude goes the short way, the zoom in log space. */
    public static lerp(a: Readonly<GlobeViewState>, b: Readonly<GlobeViewState>, t: number): GlobeViewState {
        let dl = b.lon - a.lon;

        dl = ((((dl + 180) % 360) + 360) % 360) - 180;

        return {
            lat: a.lat + ((b.lat - a.lat) * t),
            lon: GlobeProjection.wrap(a.lon + (dl * t)),
            zoom: Math.exp(Math.log(a.zoom) + ((Math.log(b.zoom) - Math.log(a.zoom)) * t))
        };
    }

    /** Longitude into [−180, 180). */
    public static wrap(lon: number): number {
        return ((((lon + 180) % 360) + 360) % 360) - 180;
    }

    /** Points of a small circle of `radius` degrees (central angle) around a place, `steps` + 1 unit vectors. */
    public static circle(center: Readonly<GeoPoint>, radius: number, steps = 72): Vec3[] {
        const c = GlobeProjection.unit(center.lat, center.lon);
        const lo = center.lon * GlobeProjection.RAD;
        const la = center.lat * GlobeProjection.RAD;
        const east: Vec3 = [-Math.sin(lo), Math.cos(lo), 0];
        const north: Vec3 = [-Math.sin(la) * Math.cos(lo), -Math.sin(la) * Math.sin(lo), Math.cos(la)];
        const r = radius * GlobeProjection.RAD;
        const cr = Math.cos(r);
        const sr = Math.sin(r);
        const out: Vec3[] = [];

        for (let k = 0; k <= steps; k++) {
            const a = (2 * Math.PI * k) / steps;
            const e = Math.sin(a) * sr;
            const n = Math.cos(a) * sr;
            out.push([(c[0] * cr) + (east[0] * e) + (north[0] * n), (c[1] * cr) + (east[1] * e) + (north[1] * n),
                (c[2] * cr) + (east[2] * e) + (north[2] * n)]);
        }

        return out;
    }

    /** Points along the great circle from a to b (unit vectors, `steps` + 1). */
    public static arc(a: Readonly<GeoPoint>, b: Readonly<GeoPoint>, steps = 48): Vec3[] {
        const p = GlobeProjection.unit(a.lat, a.lon);
        const q = GlobeProjection.unit(b.lat, b.lon);
        const dot = Math.max(-1, Math.min(1, (p[0] * q[0]) + (p[1] * q[1]) + (p[2] * q[2])));
        const omega = Math.acos(dot);
        const out: Vec3[] = [];

        for (let k = 0; k <= steps; k++) {
            const t = k / steps;

            if (omega < 1e-9) {
                out.push([p[0], p[1], p[2]]);
                continue;
            }

            const s = Math.sin(omega);
            const wa = Math.sin((1 - t) * omega) / s;
            const wb = Math.sin(t * omega) / s;
            out.push([(p[0] * wa) + (q[0] * wb), (p[1] * wa) + (q[1] * wb), (p[2] * wa) + (q[2] * wb)]);
        }

        return out;
    }

    /**
     * Split projected points into runs of equal visibility. Each run repeats
     * the point where the visibility changed, so runs join without a gap.
     */
    public static runs(points: readonly GlobePoint[]): Array<{visible: boolean; points: GlobePoint[]}> {
        const out: Array<{visible: boolean; points: GlobePoint[]}> = [];

        for (const p of points) {
            const vis = GlobeProjection.visible(p);
            const last = out[out.length - 1];

            if (last === undefined) {
                out.push({visible: vis, points: [p]});
            } else if (last.visible === vis) {
                last.points.push(p);
            } else {
                const prev = last.points[last.points.length - 1]!;
                out.push({visible: vis, points: [prev, p]});
            }
        }

        return out;
    }

    /**
     * Land as dots on an equal-area grid: rows `spacing`° apart, the
     * longitude step widened by 1 / cos(lat), so the dots are evenly spread on
     * the sphere. Returned as unit vectors, x y z per dot, cached per spacing.
     */
    public static landDots(spacing: number): Float32Array {
        const cached = GlobeProjection.landCache.get(spacing);

        if (cached !== undefined) {
            return cached;
        }

        const step = Math.max(0.3, spacing);
        const rings = WorldMapGeometry.land();
        const out: number[] = [];

        for (let lat = 90 - (step / 2); lat > -90; lat -= step) {
            const xs: number[] = [];

            for (const ring of rings) {
                for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                    const [xi, yi] = ring[i]!;
                    const [xj, yj] = ring[j]!;

                    if ((yi > lat) !== (yj > lat)) {
                        xs.push(xi + (((lat - yi) * (xj - xi)) / (yj - yi)));
                    }
                }
            }
            xs.sort((a, b) => a - b);

            const lonStep = step / Math.max(0.05, Math.cos(lat * GlobeProjection.RAD));
            // Offset every other row by half a step, so the dots sit in a staggered (hex-like) pattern.
            const row = Math.round((90 - lat) / step);
            const shift = (row % 2) * 0.5;

            for (let k = 0; k + 1 < xs.length; k += 2) {
                const a = xs[k]!;
                const b = xs[k + 1]!;

                for (let n = Math.ceil(((a + 180) / lonStep) - shift); ; n++) {
                    const lon = -180 + ((n + shift) * lonStep);
                    if (lon > b) {
                        break;
                    }
                    const u = GlobeProjection.unit(lat, lon);
                    out.push(u[0], u[1], u[2]);
                }
            }
        }

        const arr = new Float32Array(out);
        GlobeProjection.landCache.set(spacing, arr);

        return arr;
    }

}
