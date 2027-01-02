import { Ephemeris, EphemerisBody } from './Ephemeris';
import { TransitMath } from './TransitMath';

export type HouseSystem = 'placidus' | 'porphyry' | 'equal' | 'whole';

/** Angles and house cusps of a moment at a place (degrees of ecliptic longitude). */
export interface NatalHouses {
    asc: number;
    mc: number;
    /** Cusps 1…12 (index 0 = house 1 = ASC for the quadrant systems). */
    cusps: number[];
    system: HouseSystem;
}

/** A Human Design gate and line of a longitude. */
export interface NatalGate {
    gate: number;
    line: number;
    name: string;
    /** 0…63 around the wheel, starting at gate 41. */
    index: number;
}

/** A natal aspect between two points. */
export interface NatalAspect {
    a: string;
    b: string;
    aspect: string;
    /** Distance from exact, degrees. */
    orb: number;
}

/**
 * Pure astrology helpers for `TransitWheel`: sidereal time, the Ascendant and
 * Midheaven, house cusps (Placidus by the semi-arc iteration, Porphyry above
 * the polar circles; Equal, Whole sign), the 64 Human Design gates (gate 41
 * starts at 2° Aquarius, 5.625° per gate, six lines each), the mean lunar node,
 * degree formatting, daily motion and natal aspects with orbs. Tropical, of
 * date (the longitudes come from `Ephemeris`, precession included). Good for a
 * picture; not an astronomical almanac.
 */
export class NatalChart {

    /** Gates in zodiac order from 2° Aquarius (302°). */
    public static readonly GATES: readonly number[] = [
        41, 19, 13, 49, 30, 55, 37, 63, 22, 36, 25, 17, 21, 51, 42, 3, 27, 24, 2, 23, 8, 20, 16, 35, 45, 12, 15, 52, 39, 53, 62, 56,
        31, 33, 7, 4, 29, 59, 40, 64, 47, 6, 46, 18, 48, 57, 32, 50, 28, 44, 1, 43, 14, 34, 9, 5, 26, 11, 10, 58, 38, 54, 60, 61
    ];

    /** Short keynote per gate number (index = gate). */
    public static readonly GATE_NAMES: readonly string[] = [
        '', 'Self-Expression', 'Direction', 'Ordering', 'Formulization', 'Fixed Rhythms', 'Friction', 'The Role', 'Contribution', 'Focus',
        'Behaviour', 'Ideas', 'Caution', 'The Listener', 'Power Skills', 'Extremes', 'Skills', 'Opinions', 'Correction', 'Wanting', 'The Now',
        'The Hunter', 'Openness', 'Assimilation', 'Rationalization', 'Spirit of the Self', 'The Egoist', 'Caring', 'The Game Player',
        'Perseverance', 'Feelings', 'Influence', 'Continuity', 'Privacy', 'Power', 'Change', 'Crisis', 'Friendship', 'The Fighter',
        'Provocation', 'Aloneness', 'Contraction', 'Growth', 'Insight', 'Alertness', 'Gatherer', 'Determination', 'Realization', 'Depth',
        'Principles', 'Values', 'Shock', 'Stillness', 'Beginnings', 'Ambition', 'Spirit', 'Stimulation', 'Intuitive Clarity', 'Vitality',
        'Sexuality', 'Acceptance', 'Mystery', 'Details', 'Doubt', 'Confusion'
    ];

    public static readonly SIGN_NAMES: readonly string[] = ['Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo', 'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces'];
    public static readonly SIGN_GLYPHS: readonly string[] = ['♈', '♉', '♊', '♋', '♌', '♍', '♎', '♏', '♐', '♑', '♒', '♓'];
    /** Element per sign: fire, earth, air, water. */
    public static readonly ELEMENTS: readonly string[] = ['fire', 'earth', 'air', 'water'];

    /** Default orbs per aspect for natal aspect lines. */
    public static readonly ORBS: Readonly<Record<string, number>> = {conjunction: 8, opposition: 8, trine: 7, square: 6, sextile: 4};

    private static readonly D2R = Math.PI / 180;

    /** Julian day of a UTC time in ms. */
    public static julian(ms: number): number {
        return ms / 86400000 + 2440587.5;
    }

    /** Mean obliquity of the ecliptic (degrees). */
    public static obliquity(ms: number): number {
        const T = Ephemeris.centuries(ms);

        return 23.439291 - 0.0130042 * T - 1.64e-7 * T * T;
    }

    /** Greenwich mean sidereal time in degrees. */
    public static gmst(ms: number): number {
        const d = NatalChart.julian(ms) - 2451545;
        const T = d / 36525;

        return Ephemeris.norm(280.46061837 + 360.98564736629 * d + 0.000387933 * T * T);
    }

    /** Ascendant, Midheaven and cusps for a UTC time at latitude / east longitude. */
    public static houses(ms: number, lat: number, lon: number, system: HouseSystem = 'placidus'): NatalHouses {
        const r = NatalChart.D2R;
        const eps = NatalChart.obliquity(ms) * r;
        const ramc = Ephemeris.norm(NatalChart.gmst(ms) + lon);
        const R = ramc * r, phi = Math.max(-89.9, Math.min(89.9, lat)) * r;
        const mc = Ephemeris.norm(Math.atan2(Math.sin(R), Math.cos(R) * Math.cos(eps)) / r);
        let asc = Ephemeris.norm(Math.atan2(Math.cos(R), -(Math.sin(R) * Math.cos(eps) + Math.tan(phi) * Math.sin(eps))) / r);

        // the Ascendant is the rising point: east of the meridian, 0…180° ahead of the MC
        if (Ephemeris.norm(asc - mc) > 180) {
            asc = Ephemeris.norm(asc + 180);
        }

        let cusps: number[];
        let used = system;

        if (system === 'whole') {
            const start = Math.floor(asc / 30) * 30;

            cusps = Array.from({length: 12}, (_, i) => Ephemeris.norm(start + i * 30));
        } else if (system === 'equal') {
            cusps = Array.from({length: 12}, (_, i) => Ephemeris.norm(asc + i * 30));
        } else {
            const placidus = system === 'placidus' && Math.abs(lat) < 66 ? NatalChart.placidus(ramc, lat, eps / r) : null;

            if (placidus === null) {
                used = 'porphyry';
                cusps = NatalChart.porphyry(asc, mc);
            } else {
                cusps = [asc, placidus[2]!, placidus[3]!, Ephemeris.norm(mc + 180), 0, 0, Ephemeris.norm(asc + 180), 0, 0, mc, placidus[11]!, placidus[12]!];
                for (const [i, j] of [[4, 10], [5, 11], [7, 1], [8, 2]] as const) {
                    cusps[i] = Ephemeris.norm(cusps[j]! + 180);
                }
            }
        }

        return {asc: asc, mc: mc, cusps: cusps, system: used};
    }

    private static porphyry(asc: number, mc: number): number[] {
        const ic = Ephemeris.norm(mc + 180), dsc = Ephemeris.norm(asc + 180);
        const q1 = Ephemeris.norm(ic - asc), q2 = Ephemeris.norm(dsc - ic);
        const out = [asc, asc + q1 / 3, asc + 2 * q1 / 3, ic, ic + q2 / 3, ic + 2 * q2 / 3];

        return [...out, ...out.map((c) => c + 180)].map((c) => Ephemeris.norm(c));
    }

    /** Placidus cusps 2, 3, 11, 12 (array index = house number; others unset). Null when the iteration fails. */
    private static placidus(ramc: number, lat: number, epsDeg: number): number[] | null {
        const r = NatalChart.D2R;
        const eps = epsDeg * r, tanPhi = Math.tan(lat * r);
        const out: number[] = [];
        const lonOfRa = (ra: number): number => {
            const a = ra * r;

            return Ephemeris.norm(Math.atan2(Math.sin(a), Math.cos(a) * Math.cos(eps)) / r);
        };
        const solve = (f: number, above: boolean): number | null => {
            let lon = lonOfRa(ramc + (above ? f * 90 : 180 - f * 90));

            for (let k = 0; k < 60; k++) {
                const dec = Math.asin(Math.sin(eps) * Math.sin(lon * r));
                const x = tanPhi * Math.tan(dec);

                if (Math.abs(x) >= 1) {
                    return null;
                }

                const ad = Math.asin(x) / r;
                const ra = above ? ramc + f * (90 + ad) : ramc + 180 - f * (90 - ad);
                const next = lonOfRa(ra);

                if (Math.abs(TransitMath.diff(next, lon)) < 1e-7) {
                    return next;
                }
                lon = next;
            }

            return lon;
        };

        for (const [house, f, above] of [[11, 1 / 3, true], [12, 2 / 3, true], [2, 2 / 3, false], [3, 1 / 3, false]] as const) {
            const v = solve(f, above);

            if (v === null) {
                return null;
            }
            out[house] = v;
        }

        return out;
    }

    /** House 1…12 of a longitude. */
    public static houseOf(lon: number, cusps: readonly number[]): number {
        for (let i = 0; i < 12; i++) {
            const a = cusps[i]!, b = cusps[(i + 1) % 12]!;
            const span = Ephemeris.norm(b - a), off = Ephemeris.norm(lon - a);

            if (off < span) {
                return i + 1;
            }
        }

        return 1;
    }

    /** Human Design gate + line. */
    public static gate(lon: number): NatalGate {
        const off = Ephemeris.norm(lon - 302);
        const index = Math.min(63, Math.floor(off / 5.625));
        const gate = NatalChart.GATES[index]!;

        return {gate: gate, line: Math.min(6, Math.floor((off - index * 5.625) / 0.9375) + 1), name: NatalChart.GATE_NAMES[gate] ?? '', index: index};
    }

    /** Start longitude of wheel slot `index` (0 = gate 41). */
    public static gateStart(index: number): number {
        return Ephemeris.norm(302 + index * 5.625);
    }

    /** Mean ascending lunar node. */
    public static meanNode(ms: number): number {
        const T = Ephemeris.centuries(ms);

        return Ephemeris.norm(125.04452 - 1934.136261 * T + 0.0020708 * T * T);
    }

    /** "20°59' Gemini". */
    public static format(lon: number, glyph = false): string {
        // round to whole minutes first, so 29°59'59" becomes 0°00' of the next sign
        const s = TransitMath.sign(Math.round(Ephemeris.norm(lon) * 60) / 60);
        const deg = Math.floor(s.degree + 1e-9);
        const min = Math.min(59, Math.round((s.degree - deg) * 60));

        return `${deg}°${String(min).padStart(2, '0')}' ${glyph ? NatalChart.SIGN_GLYPHS[s.index] : NatalChart.SIGN_NAMES[s.index]}`;
    }

    /** Degrees per day at `ms` (negative = retrograde). */
    public static motion(lonAt: (ms: number) => number, ms: number): number {
        const h = 6 * 3600000;

        return TransitMath.diff(lonAt(ms + h), lonAt(ms - h)) / 0.5;
    }

    /** Longitude function of a body id: Ephemeris bodies plus 'node' (mean North Node). */
    public static longitudeFn(id: string): ((ms: number) => number) | null {
        if (id === 'node') {
            return (ms: number): number => NatalChart.meanNode(ms);
        }
        if ((Ephemeris.BODIES as readonly string[]).includes(id)) {
            const b = id as EphemerisBody;

            return (ms: number): number => Ephemeris.longitude(b, ms);
        }

        return null;
    }

    /** Aspects between points within their orbs, closest first. */
    public static aspects(points: ReadonlyArray<{id: string; longitude: number}>, orbs: Readonly<Record<string, number>> = NatalChart.ORBS): NatalAspect[] {
        const out: NatalAspect[] = [];

        for (let i = 0; i < points.length; i++) {
            for (let j = i + 1; j < points.length; j++) {
                const sep = Math.abs(TransitMath.diff(points[i]!.longitude, points[j]!.longitude));

                for (const a of TransitMath.ASPECTS) {
                    const orb = Math.abs(sep - a.angle);

                    if (orbs[a.id] !== undefined && orb <= orbs[a.id]!) {
                        out.push({a: points[i]!.id, b: points[j]!.id, aspect: a.id, orb: orb});
                    }
                }
            }
        }

        return out.sort((x, y) => x.orb - y.orb);
    }

    /** Whole years between two times (age). */
    public static age(birth: number, at: number): number {
        const b = new Date(birth), a = new Date(at);
        let years = a.getUTCFullYear() - b.getUTCFullYear();

        if (a.getUTCMonth() < b.getUTCMonth() || (a.getUTCMonth() === b.getUTCMonth() && a.getUTCDate() < b.getUTCDate())) {
            years -= 1;
        }

        return years;
    }

}
