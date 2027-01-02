/** Bodies `Ephemeris.longitude` knows. */
export type EphemerisBody = 'sun' | 'moon' | 'mercury' | 'venus' | 'mars' | 'jupiter' | 'saturn' | 'uranus' | 'neptune' | 'pluto';

/**
 * Low-precision geocentric ecliptic longitudes (degrees 0…360, equinox of
 * date) for the Sun, Moon and planets — enough for a picture, not for
 * navigation. Planets from JPL's Keplerian elements (E. M. Standish,
 * "Approximate Positions of the Planets", valid 1800–2050, errors of
 * arcminutes for the inner planets), the Sun as the opposite of the Earth–Moon
 * barycentre, the Moon from the largest terms of Meeus' series (~0.3°).
 * J2000 longitudes are moved to the equinox of date by general precession.
 */
export class Ephemeris {

    public static readonly BODIES: readonly EphemerisBody[] = ['sun', 'moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto'];

    /** a, e, I, L, long. perihelion, long. node — value and rate per Julian century. */
    private static readonly ELEMENTS: Record<string, readonly number[]> = {
        mercury: [0.38709927, 0.00000037, 0.20563593, 0.00001906, 7.00497902, -0.00594749, 252.25032350, 149472.67411175, 77.45779628, 0.16047689, 48.33076593, -0.12534081],
        venus: [0.72333566, 0.00000390, 0.00677672, -0.00004107, 3.39467605, -0.00078890, 181.97909950, 58517.81538729, 131.60246718, 0.00268329, 76.67984255, -0.27769418],
        earth: [1.00000261, 0.00000562, 0.01671123, -0.00004392, -0.00001531, -0.01294668, 100.46457166, 35999.37244981, 102.93768193, 0.32327364, 0, 0],
        mars: [1.52371034, 0.00001847, 0.09339410, 0.00007882, 1.84969142, -0.00813131, -4.55343205, 19140.30268499, -23.94362959, 0.44441088, 49.55953891, -0.29257343],
        jupiter: [5.20288700, -0.00011607, 0.04838624, -0.00013253, 1.30439695, -0.00183714, 34.39644051, 3034.74612775, 14.72847983, 0.21252668, 100.47390909, 0.20469106],
        saturn: [9.53667594, -0.00125060, 0.05386179, -0.00050991, 2.48599187, 0.00193609, 49.95424423, 1222.49362201, 92.59887831, -0.41897216, 113.66242448, -0.28867794],
        uranus: [19.18916464, -0.00196176, 0.04725744, -0.00004397, 0.77263783, -0.00242939, 313.23810451, 428.48202785, 170.95427630, 0.40805281, 74.01692503, 0.04240589],
        neptune: [30.06992276, 0.00026291, 0.00859048, 0.00005105, 1.77004347, 0.00035372, -55.12002969, 218.45945325, 44.96476227, -0.32241464, 131.78422574, -0.00508664],
        pluto: [39.48211675, -0.00031596, 0.24882730, 0.00005170, 17.14001206, 0.00004818, 238.92903833, 145.20780515, 224.06891629, -0.04062942, 110.30393684, -0.01183482]
    };

    /** Julian centuries since J2000.0 (TT ≈ UTC here). */
    public static centuries(ms: number): number {
        return (ms / 86400000 + 2440587.5 - 2451545.0) / 36525;
    }

    /** Degrees into 0…360. */
    public static norm(deg: number): number {
        const d = deg % 360;

        return d < 0 ? d + 360 : d;
    }

    /** Geocentric ecliptic longitude of `body` at `ms` (degrees, equinox of date). */
    public static longitude(body: EphemerisBody, ms: number): number {
        const T = Ephemeris.centuries(ms);

        if (body === 'moon') {
            return Ephemeris.moon(T);
        }

        const earth = Ephemeris.helio('earth', T);
        let x: number;
        let y: number;

        if (body === 'sun') {
            x = -earth[0];
            y = -earth[1];
        } else {
            const p = Ephemeris.helio(body, T);

            x = p[0] - earth[0];
            y = p[1] - earth[1];
        }

        return Ephemeris.norm(Math.atan2(y, x) * 180 / Math.PI + 1.396971 * T);
    }

    /** Heliocentric J2000 ecliptic position (au) from the Keplerian elements. */
    public static helio(body: string, T: number): [number, number, number] {
        const el = Ephemeris.ELEMENTS[body];

        if (el === undefined) {
            return [0, 0, 0];
        }

        const v = (i: number): number => (el[i * 2] ?? 0) + (el[i * 2 + 1] ?? 0) * T;
        const rad = Math.PI / 180;
        const a = v(0);
        const e = v(1);
        const I = v(2) * rad;
        const L = v(3);
        const peri = v(4);
        const node = v(5);
        const w = (peri - node) * rad;
        const O = node * rad;
        let M = Ephemeris.norm(L - peri);

        if (M > 180) {
            M -= 360;
        }
        M *= rad;

        let E = M + e * Math.sin(M);

        for (let i = 0; i < 12; i++) {
            const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));

            E -= dE;
            if (Math.abs(dE) < 1e-10) {
                break;
            }
        }

        const xp = a * (Math.cos(E) - e);
        const yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
        const cw = Math.cos(w);
        const sw = Math.sin(w);
        const cO = Math.cos(O);
        const sO = Math.sin(O);
        const cI = Math.cos(I);
        const sI = Math.sin(I);

        return [
            (cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp,
            (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp,
            sw * sI * xp + cw * sI * yp
        ];
    }

    /** Whether the body moves backwards along the ecliptic at `ms` (retrograde). */
    public static retrograde(body: EphemerisBody, ms: number): boolean {
        const a = Ephemeris.longitude(body, ms - 3600000);
        const b = Ephemeris.longitude(body, ms + 3600000);
        let d = b - a;

        if (d > 180) {
            d -= 360;
        } else if (d < -180) {
            d += 360;
        }

        return d < 0;
    }

    private static moon(T: number): number {
        const rad = Math.PI / 180;
        const Lp = 218.3164477 + 481267.88123421 * T;
        const D = (297.8501921 + 445267.1114034 * T) * rad;
        const M = (357.5291092 + 35999.0502909 * T) * rad;
        const Mp = (134.9633964 + 477198.8675055 * T) * rad;
        const F = (93.2720950 + 483202.0175233 * T) * rad;
        const s = Math.sin;
        const lon = Lp
            + 6.288774 * s(Mp) + 1.274027 * s(2 * D - Mp) + 0.658314 * s(2 * D) + 0.213618 * s(2 * Mp) - 0.185116 * s(M)
            - 0.114332 * s(2 * F) + 0.058793 * s(2 * D - 2 * Mp) + 0.057066 * s(2 * D - M - Mp) + 0.053322 * s(2 * D + Mp)
            + 0.045758 * s(2 * D - M) - 0.040923 * s(M - Mp) - 0.034720 * s(D) - 0.030383 * s(M + Mp) + 0.015327 * s(2 * D - 2 * F)
            - 0.012528 * s(Mp + 2 * F) + 0.010980 * s(Mp - 2 * F) + 0.010675 * s(4 * D - Mp) + 0.010034 * s(3 * Mp);

        return Ephemeris.norm(lon);
    }

}
