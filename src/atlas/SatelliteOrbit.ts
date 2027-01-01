/** A circular orbit around the Earth (angles in degrees, altitude in km). */
export interface SatOrbit {
    /** Height above the mean Earth radius, km. */
    altitude: number;
    /** Inclination, degrees (0 = equatorial, > 90 = retrograde). */
    inclination: number;
    /** Right ascension of the ascending node at `epoch`, degrees. */
    raan: number;
    /** Argument of latitude at `epoch` (angle from the ascending node), degrees. */
    phase: number;
    /** Epoch, ms since 1970 (UTC). */
    epoch: number;
}

/** A place on the ground (degrees). */
export interface GeoPoint {
    lat: number;
    lon: number;
}

/** A point over the ground: degrees + km above the mean radius. */
export interface GeoPosition extends GeoPoint {
    alt: number;
}

/** What a ground station sees of a satellite. */
export interface LookAngles {
    /** Degrees above the horizon (negative = below). */
    elevation: number;
    /** Degrees clockwise from north. */
    azimuth: number;
    /** Slant range, km. */
    range: number;
}

/** One pass of a satellite over a station. */
export interface SatPass {
    /** Acquisition of signal (rises above the minimum elevation), ms. */
    aos: number;
    /** Loss of signal, ms. */
    los: number;
    /** Time of the highest elevation, ms. */
    peak: number;
    maxElevation: number;
    aosAzimuth: number;
    losAzimuth: number;
    /** True when the pass was already running at `from` or still runs at `to` (cut at the window). */
    cut: boolean;
}

/** The closest approach of two objects in a window. */
export interface Conjunction {
    /** Time of closest approach, ms. */
    time: number;
    /** Miss distance, km. */
    distance: number;
    /** Relative speed at that time, km/s. */
    speed: number;
    /** Midpoint of the two objects over the ground. */
    where: GeoPosition;
}

export type Vec3 = [number, number, number];

/**
 * Pure orbit maths for the satellite globe: circular orbits with J2 nodal
 * drift, the Earth's rotation (Earth rotation angle), a low-precision sun,
 * look angles from a station, pass prediction (scan + bisection), closest
 * approach of two objects, coverage footprints and an orbit through a given
 * point. The Earth is a sphere of `RADIUS` km; good to a few km for a view,
 * not for real operations. ECI and ECEF vectors are in km, z = north.
 */
export class SatelliteOrbit {

    /** Gravitational parameter of the Earth, km³/s². */
    public static readonly MU = 398600.4418;

    /** Mean Earth radius, km. */
    public static readonly RADIUS = 6371;

    /** Second zonal harmonic (oblateness), for the nodal drift. */
    public static readonly J2 = 1.08263e-3;

    /** Equatorial radius that goes with J2, km. */
    public static readonly EQUATOR = 6378.137;

    private static readonly RAD = Math.PI / 180;

    /** Semi-major axis (= radius of the circle), km. */
    public static radius(orbit: Pick<SatOrbit, 'altitude'>): number {
        return SatelliteOrbit.RADIUS + orbit.altitude;
    }

    /** Mean motion, rad/s. */
    public static meanMotion(orbit: Pick<SatOrbit, 'altitude'>): number {
        const a = SatelliteOrbit.radius(orbit);

        return Math.sqrt(SatelliteOrbit.MU / (a * a * a));
    }

    /** Orbital period, seconds. */
    public static period(orbit: Pick<SatOrbit, 'altitude'>): number {
        return (2 * Math.PI) / SatelliteOrbit.meanMotion(orbit);
    }

    /** Orbital speed, km/s. */
    public static speed(orbit: Pick<SatOrbit, 'altitude'>): number {
        return Math.sqrt(SatelliteOrbit.MU / SatelliteOrbit.radius(orbit));
    }

    /** Speed of the sub-satellite point over the (non-rotating) ground, km/s. */
    public static groundSpeed(orbit: Pick<SatOrbit, 'altitude'>): number {
        return (SatelliteOrbit.speed(orbit) * SatelliteOrbit.RADIUS) / SatelliteOrbit.radius(orbit);
    }

    /** Drift of the ascending node from the Earth's oblateness, rad/s (negative for prograde orbits). */
    public static nodalRate(orbit: Pick<SatOrbit, 'altitude' | 'inclination'>): number {
        const a = SatelliteOrbit.radius(orbit);
        const ratio = SatelliteOrbit.EQUATOR / a;

        return -1.5 * SatelliteOrbit.meanMotion(orbit) * SatelliteOrbit.J2 * ratio * ratio
            * Math.cos(orbit.inclination * SatelliteOrbit.RAD);
    }

    /** Julian date of a time in ms. */
    public static julian(ms: number): number {
        return (ms / 86400000) + 2440587.5;
    }

    /** Earth rotation angle (≈ Greenwich sidereal angle), radians in [0, 2π). */
    public static earthAngle(ms: number): number {
        const d = SatelliteOrbit.julian(ms) - 2451545.0;
        const turns = 0.779057273264 + (1.00273781191135448 * d);

        return (turns - Math.floor(turns)) * 2 * Math.PI;
    }

    /** Position in the inertial frame (ECI, km) at a time. */
    public static eci(orbit: SatOrbit, ms: number): Vec3 {
        const dt = (ms - orbit.epoch) / 1000;
        const u = (orbit.phase * SatelliteOrbit.RAD) + (SatelliteOrbit.meanMotion(orbit) * dt);
        const raan = (orbit.raan * SatelliteOrbit.RAD) + (SatelliteOrbit.nodalRate(orbit) * dt);

        return SatelliteOrbit.inPlane(SatelliteOrbit.radius(orbit), raan, orbit.inclination * SatelliteOrbit.RAD, u);
    }

    /** Velocity in the inertial frame, km/s (derivative of `eci`, node drift ignored). */
    public static eciVelocity(orbit: SatOrbit, ms: number): Vec3 {
        const dt = (ms - orbit.epoch) / 1000;
        const n = SatelliteOrbit.meanMotion(orbit);
        const u = (orbit.phase * SatelliteOrbit.RAD) + (n * dt);
        const raan = (orbit.raan * SatelliteOrbit.RAD) + (SatelliteOrbit.nodalRate(orbit) * dt);
        const v = SatelliteOrbit.inPlane(SatelliteOrbit.radius(orbit) * n, raan, orbit.inclination * SatelliteOrbit.RAD, u + (Math.PI / 2));

        return v;
    }

    /** Inertial → Earth-fixed at a time (rotation about z by the Earth angle). */
    public static toEcef(v: Vec3, ms: number): Vec3 {
        const t = SatelliteOrbit.earthAngle(ms);
        const c = Math.cos(t);
        const s = Math.sin(t);

        return [(v[0] * c) + (v[1] * s), (-v[0] * s) + (v[1] * c), v[2]];
    }

    /** Earth-fixed → inertial at a time. */
    public static toEci(v: Vec3, ms: number): Vec3 {
        const t = SatelliteOrbit.earthAngle(ms);
        const c = Math.cos(t);
        const s = Math.sin(t);

        return [(v[0] * c) - (v[1] * s), (v[0] * s) + (v[1] * c), v[2]];
    }

    /** Earth-fixed position (km) at a time. */
    public static ecef(orbit: SatOrbit, ms: number): Vec3 {
        return SatelliteOrbit.toEcef(SatelliteOrbit.eci(orbit, ms), ms);
    }

    /** Sub-satellite point and altitude at a time. */
    public static subpoint(orbit: SatOrbit, ms: number): GeoPosition {
        return SatelliteOrbit.geo(SatelliteOrbit.ecef(orbit, ms));
    }

    /** Earth-fixed vector (km) → latitude/longitude/altitude. */
    public static geo(v: Vec3): GeoPosition {
        const r = Math.hypot(v[0], v[1], v[2]);

        return {
            lat: Math.asin(Math.max(-1, Math.min(1, v[2] / r))) / SatelliteOrbit.RAD,
            lon: Math.atan2(v[1], v[0]) / SatelliteOrbit.RAD,
            alt: r - SatelliteOrbit.RADIUS
        };
    }

    /** Latitude/longitude (+ km altitude) → Earth-fixed vector, km. */
    public static vector(lat: number, lon: number, alt = 0): Vec3 {
        const r = SatelliteOrbit.RADIUS + alt;
        const la = lat * SatelliteOrbit.RAD;
        const lo = lon * SatelliteOrbit.RAD;

        return [r * Math.cos(la) * Math.cos(lo), r * Math.cos(la) * Math.sin(lo), r * Math.sin(la)];
    }

    /** Direction to the sun in the Earth-fixed frame (unit vector), low precision (~0.01°). */
    public static sun(ms: number): Vec3 {
        const n = SatelliteOrbit.julian(ms) - 2451545.0;
        const L = (280.46 + (0.9856474 * n)) * SatelliteOrbit.RAD;
        const g = (357.528 + (0.9856003 * n)) * SatelliteOrbit.RAD;
        const lambda = L + (((1.915 * Math.sin(g)) + (0.02 * Math.sin(2 * g))) * SatelliteOrbit.RAD);
        const eps = (23.439 - (0.0000004 * n)) * SatelliteOrbit.RAD;
        const eci: Vec3 = [Math.cos(lambda), Math.cos(eps) * Math.sin(lambda), Math.sin(eps) * Math.sin(lambda)];

        return SatelliteOrbit.toEcef(eci, ms);
    }

    /** The point where the sun stands overhead. */
    public static subsolar(ms: number): GeoPoint {
        const s = SatelliteOrbit.sun(ms);
        const g = SatelliteOrbit.geo([s[0] * SatelliteOrbit.RADIUS, s[1] * SatelliteOrbit.RADIUS, s[2] * SatelliteOrbit.RADIUS]);

        return {lat: g.lat, lon: g.lon};
    }

    /** Is an Earth-fixed position (km) in the Earth's shadow (cylinder model)? */
    public static inShadow(v: Vec3, ms: number): boolean {
        const s = SatelliteOrbit.sun(ms);
        const along = (v[0] * s[0]) + (v[1] * s[1]) + (v[2] * s[2]);

        if (along >= 0) {
            return false;
        }

        const px = v[0] - (along * s[0]);
        const py = v[1] - (along * s[1]);
        const pz = v[2] - (along * s[2]);

        return Math.hypot(px, py, pz) < SatelliteOrbit.RADIUS;
    }

    /** Elevation, azimuth and range of an Earth-fixed position (km) from a station. */
    public static look(station: GeoPoint, target: Vec3): LookAngles {
        const la = station.lat * SatelliteOrbit.RAD;
        const lo = station.lon * SatelliteOrbit.RAD;
        const s = SatelliteOrbit.vector(station.lat, station.lon);
        const d: Vec3 = [target[0] - s[0], target[1] - s[1], target[2] - s[2]];
        const range = Math.hypot(d[0], d[1], d[2]);
        const up = ((d[0] * Math.cos(la) * Math.cos(lo)) + (d[1] * Math.cos(la) * Math.sin(lo)) + (d[2] * Math.sin(la))) / range;
        const east = (-d[0] * Math.sin(lo)) + (d[1] * Math.cos(lo));
        const north = (-d[0] * Math.sin(la) * Math.cos(lo)) - (d[1] * Math.sin(la) * Math.sin(lo)) + (d[2] * Math.cos(la));
        const az = Math.atan2(east, north) / SatelliteOrbit.RAD;

        return {
            elevation: Math.asin(Math.max(-1, Math.min(1, up))) / SatelliteOrbit.RAD,
            azimuth: (az + 360) % 360,
            range
        };
    }

    /** Elevation of a satellite over a station at a time, degrees. */
    public static elevation(orbit: SatOrbit, station: GeoPoint, ms: number): number {
        return SatelliteOrbit.look(station, SatelliteOrbit.ecef(orbit, ms)).elevation;
    }

    /**
     * Passes over a station between `from` and `to` (ms): the elevation is
     * sampled every `step` seconds (default a 40th of the period, ≤ 60 s),
     * rising and setting edges are found by bisection to a second, the peak
     * by a golden-section search.
     */
    public static passes(orbit: SatOrbit, station: GeoPoint, from: number, to: number,
        options: {minElevation?: number; step?: number} = {}): SatPass[] {
        const min = options.minElevation ?? 0;
        const step = 1000 * (options.step ?? Math.min(60, SatelliteOrbit.period(orbit) / 40));
        const above = (t: number): boolean => SatelliteOrbit.elevation(orbit, station, t) >= min;
        const edge = (a: number, b: number, rising: boolean): number => {
            let lo = a;
            let hi = b;

            while (hi - lo > 1000) {
                const mid = (lo + hi) / 2;
                if (above(mid) === rising) {
                    hi = mid;
                } else {
                    lo = mid;
                }
            }

            return rising ? hi : lo;
        };
        const out: SatPass[] = [];
        let start: number | null = above(from) ? from : null;
        let cutStart = start !== null;
        let prev = from;

        for (let t = from + step; ; t += step) {
            const at = Math.min(t, to);
            const up = above(at);

            if (start === null && up) {
                start = edge(prev, at, true);
                cutStart = false;
            } else if (start !== null && !up) {
                out.push(SatelliteOrbit.makePass(orbit, station, start, edge(prev, at, false), cutStart));
                start = null;
            }
            prev = at;

            if (at >= to) {
                break;
            }
        }

        if (start !== null) {
            out.push(SatelliteOrbit.makePass(orbit, station, start, to, true));
        }

        return out;
    }

    /**
     * Closest approach of two orbits in a window: the distance is sampled
     * every `step` seconds (default 20) and the best sample refined by a
     * golden-section search over its neighbours.
     */
    public static closestApproach(a: SatOrbit, b: SatOrbit, from: number, to: number, step = 20): Conjunction {
        const dist = (t: number): number => {
            const p = SatelliteOrbit.eci(a, t);
            const q = SatelliteOrbit.eci(b, t);

            return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
        };
        let best = from;
        let bestD = Infinity;

        for (let t = from; t <= to; t += step * 1000) {
            const d = dist(t);
            if (d < bestD) {
                bestD = d;
                best = t;
            }
        }

        const time = SatelliteOrbit.golden(dist, Math.max(from, best - (step * 1000)), Math.min(to, best + (step * 1000)));
        const va = SatelliteOrbit.eciVelocity(a, time);
        const vb = SatelliteOrbit.eciVelocity(b, time);
        const pa = SatelliteOrbit.ecef(a, time);
        const pb = SatelliteOrbit.ecef(b, time);

        return {
            time,
            distance: dist(time),
            speed: Math.hypot(va[0] - vb[0], va[1] - vb[1], va[2] - vb[2]),
            where: SatelliteOrbit.geo([(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2])
        };
    }

    /**
     * A circular orbit of the given inclination and altitude that passes over
     * `point` at time `at` (its epoch). `ascending` picks the northbound or
     * the southbound crossing. Null when the inclination cannot reach the
     * point's latitude.
     */
    public static through(point: GeoPoint, at: number, inclination: number, altitude: number, ascending = true): SatOrbit | null {
        const p = SatelliteOrbit.toEci(SatelliteOrbit.vector(point.lat, point.lon), at);
        const i = inclination * SatelliteOrbit.RAD;
        const rho = Math.hypot(p[0], p[1]);
        const alpha = Math.atan2(p[1], p[0]);
        const sinI = Math.sin(i);

        if (Math.abs(sinI) < 1e-9 || rho < 1e-9) {
            return null;
        }

        const k = (-p[2] * Math.cos(i)) / (rho * sinI);

        if (Math.abs(k) > 1) {
            return null;
        }

        const options = [alpha + Math.asin(k), alpha + Math.PI - Math.asin(k)];
        let found: SatOrbit | null = null;

        for (const raan of options) {
            const nx = Math.cos(raan);
            const ny = Math.sin(raan);
            const mx = -Math.sin(raan) * Math.cos(i);
            const my = Math.cos(raan) * Math.cos(i);
            const mz = sinI;
            const u = Math.atan2((p[0] * mx) + (p[1] * my) + (p[2] * mz), (p[0] * nx) + (p[1] * ny));
            const northbound = Math.cos(u) * sinI > 0;

            if (northbound === ascending) {
                found = {
                    altitude,
                    inclination,
                    raan: SatelliteOrbit.wrap360(raan / SatelliteOrbit.RAD),
                    phase: SatelliteOrbit.wrap360(u / SatelliteOrbit.RAD),
                    epoch: at
                };
            }
        }

        return found;
    }

    /**
     * Half-angle (degrees, at the Earth's centre) of the area that sees a
     * satellite at `altitude` at least `minElevation` above the horizon.
     */
    public static footprint(altitude: number, minElevation = 0): number {
        const e = minElevation * SatelliteOrbit.RAD;
        const ratio = SatelliteOrbit.RADIUS / (SatelliteOrbit.RADIUS + altitude);

        return (Math.acos(ratio * Math.cos(e)) - e) / SatelliteOrbit.RAD;
    }

    /** Sub-satellite points from `from` to `to` in `steps` pieces (steps + 1 points). */
    public static groundTrack(orbit: SatOrbit, from: number, to: number, steps = 90): GeoPoint[] {
        const out: GeoPoint[] = [];

        for (let k = 0; k <= steps; k++) {
            const g = SatelliteOrbit.subpoint(orbit, from + (((to - from) * k) / steps));
            out.push({lat: g.lat, lon: g.lon});
        }

        return out;
    }

    /** One full orbit at time `ms` in the Earth-fixed frame (the ring as it stands now), `steps` + 1 points, km. */
    public static ring(orbit: SatOrbit, ms: number, steps = 120): Vec3[] {
        const dt = (ms - orbit.epoch) / 1000;
        const raan = (orbit.raan * SatelliteOrbit.RAD) + (SatelliteOrbit.nodalRate(orbit) * dt);
        const i = orbit.inclination * SatelliteOrbit.RAD;
        const r = SatelliteOrbit.radius(orbit);
        const out: Vec3[] = [];

        for (let k = 0; k <= steps; k++) {
            out.push(SatelliteOrbit.toEcef(SatelliteOrbit.inPlane(r, raan, i, (2 * Math.PI * k) / steps), ms));
        }

        return out;
    }

    /** Great-circle distance between two places, km. */
    public static distance(a: GeoPoint, b: GeoPoint): number {
        const la1 = a.lat * SatelliteOrbit.RAD;
        const la2 = b.lat * SatelliteOrbit.RAD;
        const h = (Math.sin((la2 - la1) / 2) ** 2)
            + (Math.cos(la1) * Math.cos(la2) * (Math.sin(((b.lon - a.lon) * SatelliteOrbit.RAD) / 2) ** 2));

        return 2 * SatelliteOrbit.RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
    }

    /** Angle into [0, 360). */
    public static wrap360(deg: number): number {
        return ((deg % 360) + 360) % 360;
    }

    /** Angle into [−180, 180). */
    public static wrap180(deg: number): number {
        return SatelliteOrbit.wrap360(deg + 180) - 180;
    }

    /** Compass name of an azimuth (8 points). */
    public static compass(azimuth: number): string {
        const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

        return names[Math.round(SatelliteOrbit.wrap360(azimuth) / 45) % 8]!;
    }

    private static inPlane(r: number, raan: number, i: number, u: number): Vec3 {
        const cO = Math.cos(raan);
        const sO = Math.sin(raan);
        const cu = Math.cos(u);
        const su = Math.sin(u);
        const ci = Math.cos(i);

        return [r * ((cO * cu) - (sO * su * ci)), r * ((sO * cu) + (cO * su * ci)), r * su * Math.sin(i)];
    }

    private static makePass(orbit: SatOrbit, station: GeoPoint, aos: number, los: number, cut: boolean): SatPass {
        const peak = SatelliteOrbit.golden((t) => -SatelliteOrbit.elevation(orbit, station, t), aos, los);

        return {
            aos,
            los,
            peak,
            maxElevation: SatelliteOrbit.elevation(orbit, station, peak),
            aosAzimuth: SatelliteOrbit.look(station, SatelliteOrbit.ecef(orbit, aos)).azimuth,
            losAzimuth: SatelliteOrbit.look(station, SatelliteOrbit.ecef(orbit, los)).azimuth,
            cut
        };
    }

    /** Minimum of a unimodal function on [a, b] (golden section, to 50 ms). */
    private static golden(f: (t: number) => number, a: number, b: number): number {
        const g = (Math.sqrt(5) - 1) / 2;
        let lo = a;
        let hi = b;
        let c = hi - (g * (hi - lo));
        let d = lo + (g * (hi - lo));
        let fc = f(c);
        let fd = f(d);

        while (hi - lo > 50) {
            if (fc < fd) {
                hi = d;
                d = c;
                fd = fc;
                c = hi - (g * (hi - lo));
                fc = f(c);
            } else {
                lo = c;
                c = d;
                fc = fd;
                d = lo + (g * (hi - lo));
                fd = f(d);
            }
        }

        return (lo + hi) / 2;
    }

}
