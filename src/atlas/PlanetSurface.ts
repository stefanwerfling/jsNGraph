import { Color } from '../util/Color';
import { Random } from '../util/Random';

/** Seeded 3D gradient noise (Perlin) with fBm / ridged sums — sampled on the unit sphere, so textures have no seam. */
export class PlanetNoise {

    private static readonly GRAD = [1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
        0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1];

    private readonly perm = new Uint8Array(512);

    public constructor(seed: number) {
        const rnd = Random.mulberry32(seed >>> 0);
        const p = Array.from({length: 256}, (_, i) => i);
        for (let i = 255; i > 0; i--) {
            const j = Math.floor(rnd() * (i + 1));
            const t = p[i]!;
            p[i] = p[j]!;
            p[j] = t;
        }
        for (let i = 0; i < 512; i++) {
            this.perm[i] = p[i & 255]!;
        }
    }

    /** Gradient noise, roughly in [-1, 1]. */
    public noise(x: number, y: number, z: number): number {
        const p = this.perm;
        const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
        const xf = x - X, yf = y - Y, zf = z - Z;
        const xi = X & 255, yi = Y & 255, zi = Z & 255;
        const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
        const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
        const w = zf * zf * zf * (zf * (zf * 6 - 15) + 10);
        const a = p[xi]! + yi, aa = p[a]! + zi, ab = p[a + 1]! + zi;
        const b = p[xi + 1]! + yi, ba = p[b]! + zi, bb = p[b + 1]! + zi;
        const g = (h: number, dx: number, dy: number, dz: number): number => {
            const k = (h % 12) * 3;
            const G = PlanetNoise.GRAD;

            return G[k]! * dx + G[k + 1]! * dy + G[k + 2]! * dz;
        };
        const x1 = g(p[aa]!, xf, yf, zf) + u * (g(p[ba]!, xf - 1, yf, zf) - g(p[aa]!, xf, yf, zf));
        const x2 = g(p[ab]!, xf, yf - 1, zf) + u * (g(p[bb]!, xf - 1, yf - 1, zf) - g(p[ab]!, xf, yf - 1, zf));
        const x3 = g(p[aa + 1]!, xf, yf, zf - 1) + u * (g(p[ba + 1]!, xf - 1, yf, zf - 1) - g(p[aa + 1]!, xf, yf, zf - 1));
        const x4 = g(p[ab + 1]!, xf, yf - 1, zf - 1) + u * (g(p[bb + 1]!, xf - 1, yf - 1, zf - 1) - g(p[ab + 1]!, xf, yf - 1, zf - 1));
        const y1 = x1 + v * (x2 - x1);
        const y2 = x3 + v * (x4 - x3);

        return y1 + w * (y2 - y1);
    }

    /** Fractal sum, normalised to roughly [-1, 1]. */
    public fbm(x: number, y: number, z: number, octaves: number, lacunarity = 2, gain = 0.5): number {
        let sum = 0, amp = 1, norm = 0, f = 1;
        for (let i = 0; i < octaves; i++) {
            sum += amp * this.noise(x * f, y * f, z * f);
            norm += amp;
            amp *= gain;
            f *= lacunarity;
        }

        return sum / norm * 1.4;
    }

    /** Ridged sum in [0, 1]: sharp crests where the noise crosses zero (mountain chains). */
    public ridged(x: number, y: number, z: number, octaves: number): number {
        let sum = 0, amp = 0.5, norm = 0, f = 1, prev = 1;
        for (let i = 0; i < octaves; i++) {
            let n = 1 - Math.abs(this.noise(x * f, y * f, z * f));
            n *= n;
            sum += n * amp * prev;
            norm += amp;
            prev = n;
            amp *= 0.5;
            f *= 2.1;
        }

        return sum / norm;
    }

}

export interface PlanetPalette {
    deep: string;
    shallow: string;
    sand: string;
    /** Bare lowland, dry → wet. */
    dry: string;
    wet: string;
    rock: string;
    snow: string;
    /** Sea ice and ice sheets. */
    ice: string;
    /** Vegetation, wet → dry. */
    forest: string;
    grass: string;
    /** Tint of a living sea. */
    bloom: string;
    clouds: string;
    /** Gas giant bands, cycled. */
    bands: string[];
}

export type PlanetKind = 'rocky' | 'gas';

/** Where settlements grow. */
export type PlanetCityTerrain = 'land' | 'coast' | 'sea' | 'any';

export interface PlanetSpec {
    seed: number;
    kind?: PlanetKind;
    /** Share of the surface under water, 0…1 (default 0.6). */
    sea?: number;
    /** −1 frozen … 1 hot (default 0.15); sets ice caps and snow lines. */
    temperature?: number;
    /** −1 arid … 1 humid (default 0). */
    moisture?: number;
    /** Mountain strength, 0…2 (default 1). */
    relief?: number;
    /** Cloud cover, 0…1 (default 0.5). */
    clouds?: number;
    /** Continent size: lower = fewer, bigger land masses (default 1). */
    scale?: number;
    /** Number of settlement sites (default 36). */
    cities?: number;
    cityTerrain?: PlanetCityTerrain;
    /** Gas giant: number of band pairs (default 7) and a big storm. */
    bands?: number;
    storm?: boolean;
    palette?: Partial<PlanetPalette>;
}

export interface PlanetCity {
    lat: number;
    lon: number;
    /** 0…1: the civilisation level at which it lights up. */
    birth: number;
    /** 0.5…1.5 relative size. */
    size: number;
}

/** The expensive part of a planet, computed once per spec: fields per texel of an equirectangular grid. */
export interface PlanetBake {
    spec: PlanetSpec;
    width: number;
    height: number;
    /** Land 0…1 above the sea, sea −1…0 below it. */
    elevation: Float32Array;
    moisture: Float32Array;
    /** −1…1 after latitude and altitude. */
    temperature: Float32Array;
    /** Life level at which a texel turns green (> 1 = never). */
    lifeAt: Float32Array;
    /** Cloud opacity 0…255. */
    clouds: Uint8ClampedArray;
    cities: PlanetCity[];
    /** Light specks around cities: texel index, weight and birth. */
    specks: {index: Uint32Array; weight: Float32Array; birth: Float32Array};
}

/** What `compose` paints for a life / civilisation level. */
export interface PlanetTexture {
    width: number;
    height: number;
    /** RGBA albedo. */
    color: Uint8ClampedArray;
    /** Night light 0…1 per texel. */
    lights: Float32Array;
    /** 1 where water gives a sun glint. */
    water: Uint8Array;
}

export interface PlanetProbe {
    lat: number;
    lon: number;
    /** Metres, negative below the sea. */
    altitude: number;
    /** °C, a rough guess from the temperature field. */
    celsius: number;
    ocean: boolean;
    ice: boolean;
    living: boolean;
    biome: string;
    clouds: number;
}

/**
 * Procedural planet surfaces on an equirectangular grid: `bake` samples the
 * noise fields (elevation with domain warp + ridges, moisture, temperature
 * from latitude and height, when life arrives where, clouds, settlement
 * sites), `compose` paints albedo + night lights for a given life and
 * civilisation level (cheap, so both can be animated), `probe` names the
 * spot under a lat/lon. Pure — no DOM.
 */
export class PlanetSurface {

    public static readonly PALETTE: Readonly<PlanetPalette> = Object.freeze({
        deep: '#0d2a4a', shallow: '#1f6e8a', sand: '#c9b48a', dry: '#9b7b56', wet: '#6f6a4c', rock: '#5c5249',
        snow: '#eef2f6', ice: '#dfe9f0', forest: '#2d5a2c', grass: '#71834a', bloom: '#2a8c7e', clouds: '#ffffff',
        bands: ['#d8c49e', '#b98a5e', '#e8dcc0', '#a7704a', '#cdb28a', '#8f6446']
    });

    public static bake(spec: PlanetSpec, width = 512): PlanetBake {
        const w = Math.max(16, Math.round(width / 2) * 2);
        const h = w / 2;
        const n = w * h;
        const noise = new PlanetNoise(spec.seed);
        const elevation = new Float32Array(n);
        const moisture = new Float32Array(n);
        const temperature = new Float32Array(n);
        const lifeAt = new Float32Array(n);
        const clouds = new Uint8ClampedArray(n);
        const gas = spec.kind === 'gas';
        const relief = spec.relief ?? 1;
        const scale = 1.5 * (spec.scale ?? 1);
        const temp0 = spec.temperature ?? 0.15;
        const wet0 = spec.moisture ?? 0;
        const cover = spec.clouds ?? 0.5;
        const raw = new Float32Array(n);

        for (let r = 0; r < h; r++) {
            const lat = Math.PI / 2 - (r + 0.5) / h * Math.PI;
            const cy = Math.sin(lat), cr = Math.cos(lat);
            for (let c = 0; c < w; c++) {
                const lon = (c + 0.5) / w * Math.PI * 2 - Math.PI;
                const x = cr * Math.sin(lon), y = cy, z = cr * Math.cos(lon);
                const i = r * w + c;
                if (gas) {
                    raw[i] = noise.fbm(x * 2.2 + 11, y * 9, z * 2.2, 4);
                    continue;
                }
                const wx = x + 0.38 * noise.fbm(x * 1.3 + 5.1, y * 1.3, z * 1.3, 2);
                const wy = y + 0.38 * noise.fbm(x * 1.3, y * 1.3 + 9.7, z * 1.3, 2);
                const wz = z + 0.38 * noise.fbm(x * 1.3, y * 1.3, z * 1.3 + 3.3, 2);
                const base = noise.fbm(wx * scale, wy * scale, wz * scale, 6);
                const ridge = noise.ridged(wx * 2.6 + 7, wy * 2.6, wz * 2.6, 4);
                raw[i] = base + relief * 0.32 * ridge * Math.max(0, base + 0.25);
                moisture[i] = Math.max(0, Math.min(1, 0.5 + 0.55 * noise.fbm(x * 2.2 + 31, y * 2.2, z * 2.2, 4) + wet0 * 0.4
                    + 0.18 * Math.cos(lat * 2.2)));
                const cl = noise.fbm(wx * 2.4 + 50, wy * 4.2, wz * 2.4, 5);
                const belt = 0.18 * Math.cos(lat * 6) - 0.1;
                clouds[i] = Math.round(255 * PlanetSurface.smooth(0.9 - cover * 0.72, 1.12 - cover * 0.72, cl * 0.5 + 0.5 + belt * 0.5));
                lifeAt[i] = noise.fbm(x * 5 + 70, y * 5, z * 5, 2);
            }
        }

        if (gas) {
            return PlanetSurface.bakeGas(spec, w, h, raw, noise);
        }

        // sea level at the wanted ocean share
        const sorted = Float32Array.from(raw).sort();
        const sea = Math.max(0, Math.min(1, spec.sea ?? 0.6));
        const level = sea <= 0 ? (sorted[0] ?? 0) - 1e-3 : sorted[Math.min(n - 1, Math.floor(sea * (n - 1)))] ?? 0;
        const top = Math.max(1e-6, (sorted[n - 1] ?? 1) - level);
        const bottom = Math.max(1e-6, level - (sorted[0] ?? 0));

        for (let r = 0; r < h; r++) {
            const lat = Math.PI / 2 - (r + 0.5) / h * Math.PI;
            const polar = Math.pow(Math.abs(Math.sin(lat)), 1.6);
            for (let c = 0; c < w; c++) {
                const i = r * w + c;
                const e = raw[i]! >= level ? (raw[i]! - level) / top : -(level - raw[i]!) / bottom;
                elevation[i] = e;
                const t = temp0 + 0.55 - polar * 1.35 - Math.max(0, e) * 0.9 * relief;
                temperature[i] = Math.max(-1, Math.min(1, t));
                // life: shallow seas first, then wet, mild coasts, last dry or cold uplands
                const mild = 1 - Math.min(1, Math.abs(t - 0.35) * 1.4);
                const wetness = moisture[i]!;
                let at: number;
                if (e < 0) {
                    at = e > -0.25 ? 0.05 + lifeAt[i]! * 0.05 : 0.15 - e * 0.2;
                } else {
                    at = 0.22 + (1 - wetness) * 0.45 + (1 - mild) * 0.35 + e * 0.35 + lifeAt[i]! * 0.08;
                    if (t < -0.15 || wetness < 0.12) {
                        at = 2;
                    }
                }
                lifeAt[i] = at;
            }
        }

        const bake: PlanetBake = {spec: {...spec}, width: w, height: h, elevation, moisture, temperature, lifeAt, clouds,
            cities: [], specks: {index: new Uint32Array(0), weight: new Float32Array(0), birth: new Float32Array(0)}};
        PlanetSurface.settle(bake);

        return bake;
    }

    private static bakeGas(spec: PlanetSpec, w: number, h: number, raw: Float32Array, noise: PlanetNoise): PlanetBake {
        const n = w * h;
        const elevation = new Float32Array(n);
        const bands = spec.bands ?? 7;
        for (let r = 0; r < h; r++) {
            const lat = Math.PI / 2 - (r + 0.5) / h * Math.PI;
            for (let c = 0; c < w; c++) {
                const i = r * w + c;
                // band coordinate: latitude bent by turbulence
                elevation[i] = Math.sin(lat) * bands + raw[i]! * 0.9;
            }
        }
        if (spec.storm !== false) {
            const lat0 = -0.38, lon0 = 0.9, a = 0.32, b = 0.13;
            for (let r = 0; r < h; r++) {
                const lat = Math.PI / 2 - (r + 0.5) / h * Math.PI;
                for (let c = 0; c < w; c++) {
                    const lon = (c + 0.5) / w * Math.PI * 2 - Math.PI;
                    const dx = (lon - lon0) / a, dy = (lat - lat0) / b;
                    const d = dx * dx + dy * dy;
                    if (d < 1.6) {
                        const ang = Math.atan2(dy, dx) + (1.6 - d) * 3;
                        const swirl = noise.noise(Math.cos(ang) * 2 + 40, Math.sin(ang) * 2, d * 3);
                        elevation[r * w + c] = d < 1 ? 1000 + d * 2 + swirl * 0.4 : elevation[r * w + c]! * (d - 1) / 0.6
                            + (1000 + d * 2) * (1.6 - d) / 0.6;
                    }
                }
            }
        }

        return {
            spec: {...spec}, width: w, height: h, elevation, moisture: new Float32Array(n), temperature: new Float32Array(n),
            lifeAt: new Float32Array(n).fill(2), clouds: new Uint8ClampedArray(n), cities: [],
            specks: {index: new Uint32Array(0), weight: new Float32Array(0), birth: new Float32Array(0)}
        };
    }

    /** Pick settlement sites and the light specks around them. */
    private static settle(bake: PlanetBake): void {
        const {width: w, height: h, spec} = bake;
        const rnd = Random.mulberry32((spec.seed * 7919 + 13) >>> 0);
        const count = Math.max(0, Math.round(spec.cities ?? 36));
        const terrain = spec.cityTerrain ?? 'coast';
        const cities: PlanetCity[] = [];
        const minDist = 0.42 / Math.sqrt(Math.max(1, count) / 30);
        const vec = (lat: number, lon: number): [number, number, number] =>
            [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
        const score = (i: number, r: number, c: number): number => {
            const e = bake.elevation[i]!;
            const t = bake.temperature[i]!;
            if (t < -0.2 || (terrain !== 'sea' && terrain !== 'any' && e < 0)) {
                return 0;
            }
            if (terrain === 'sea') {
                return e < 0 && e > -0.5 ? 1 - Math.abs(t - 0.4) : 0;
            }
            const coast = PlanetSurface.nearWater(bake, r, c, 3) ? 1 : 0.35;
            const mild = 1 - Math.min(1, Math.abs(t - 0.35) * 1.5);
            const flat = e < 0 ? 0.3 : 1 - Math.min(1, e * 2.5);

            return (terrain === 'coast' ? coast : 0.7) * mild * flat * (0.4 + bake.moisture[i]! * 0.6);
        };
        for (let tries = 0; tries < count * 400 && cities.length < count; tries++) {
            const lat = Math.asin(rnd() * 2 - 1);
            const lon = rnd() * Math.PI * 2 - Math.PI;
            const r = Math.min(h - 1, Math.floor((Math.PI / 2 - lat) / Math.PI * h));
            const c = Math.min(w - 1, Math.floor((lon + Math.PI) / (Math.PI * 2) * w));
            const s = score(r * w + c, r, c);
            if (s <= 0 || rnd() > s) {
                continue;
            }
            const v = vec(lat, lon);
            if (cities.some((o) => {
                const u = vec(o.lat, o.lon);
                return Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]))) < minDist;
            })) {
                continue;
            }
            cities.push({lat, lon, birth: 0, size: 0.5 + rnd()});
        }
        // the first ones are founded first; the best placed (highest score) start
        cities.forEach((city, k) => {
            city.birth = Math.min(1, (k / Math.max(1, cities.length)) * 0.85 + rnd() * 0.1);
        });
        const index: number[] = [];
        const weight: number[] = [];
        const birth: number[] = [];
        for (const city of cities) {
            const specks = Math.round(10 + city.size * 26);
            for (let s = 0; s < specks; s++) {
                const d = Math.pow(rnd(), 1.6) * 0.07 * city.size;
                const a = rnd() * Math.PI * 2;
                const lat = city.lat + Math.sin(a) * d;
                const lon = city.lon + Math.cos(a) * d / Math.max(0.2, Math.cos(city.lat));
                const r = Math.max(0, Math.min(h - 1, Math.floor((Math.PI / 2 - lat) / Math.PI * h)));
                const c = ((Math.floor((lon + Math.PI) / (Math.PI * 2) * w) % w) + w) % w;
                const i = r * w + c;
                if (terrain !== 'sea' && terrain !== 'any' && bake.elevation[i]! < 0) {
                    continue;
                }
                index.push(i);
                weight.push((1 - d / (0.075 * city.size)) * (0.5 + rnd() * 0.5));
                birth.push(Math.min(1, city.birth + d * 3 + rnd() * 0.05));
            }
        }
        bake.cities = cities;
        bake.specks = {index: Uint32Array.from(index), weight: Float32Array.from(weight), birth: Float32Array.from(birth)};
    }

    private static nearWater(bake: PlanetBake, r: number, c: number, d: number): boolean {
        const {width: w, height: h} = bake;
        for (let dr = -d; dr <= d; dr += d) {
            for (let dc = -d; dc <= d; dc += d) {
                const rr = Math.max(0, Math.min(h - 1, r + dr));
                const cc = ((c + dc) % w + w) % w;
                if (bake.elevation[rr * w + cc]! < 0) {
                    return true;
                }
            }
        }

        return false;
    }

    /** Albedo + night lights for life 0…1 and civilisation 0…1. */
    public static compose(bake: PlanetBake, life = 1, civilization = 1, palette?: Partial<PlanetPalette>,
        into?: PlanetTexture): PlanetTexture {
        const {width: w, height: h} = bake;
        const n = w * h;
        const out = into !== undefined && into.width === w && into.height === h ? into
            : {width: w, height: h, color: new Uint8ClampedArray(n * 4), lights: new Float32Array(n), water: new Uint8Array(n)};
        const pal = {...PlanetSurface.PALETTE, ...bake.spec.palette, ...palette};
        const rgb = (s: string): [number, number, number] => {
            const c = Color.parse(s);
            return c === null ? [128, 128, 128] : [c.r, c.g, c.b];
        };
        const P = {
            deep: rgb(pal.deep), shallow: rgb(pal.shallow), sand: rgb(pal.sand), dry: rgb(pal.dry), wet: rgb(pal.wet),
            rock: rgb(pal.rock), snow: rgb(pal.snow), ice: rgb(pal.ice), forest: rgb(pal.forest), grass: rgb(pal.grass),
            bloom: rgb(pal.bloom)
        };
        const col = out.color;
        out.lights.fill(0);
        out.water.fill(0);
        const mix = (a: [number, number, number], b: [number, number, number], t: number, k: number): void => {
            const u = Math.max(0, Math.min(1, t));
            col[k] = a[0] + (b[0] - a[0]) * u;
            col[k + 1] = a[1] + (b[1] - a[1]) * u;
            col[k + 2] = a[2] + (b[2] - a[2]) * u;
        };
        const blend = (b: [number, number, number], t: number, k: number): void => {
            const u = Math.max(0, Math.min(1, t));
            col[k] = col[k]! + (b[0] - col[k]!) * u;
            col[k + 1] = col[k + 1]! + (b[1] - col[k + 1]!) * u;
            col[k + 2] = col[k + 2]! + (b[2] - col[k + 2]!) * u;
        };

        if (bake.spec.kind === 'gas') {
            const bands = pal.bands.length > 0 ? pal.bands.map(rgb) : [[200, 180, 150] as [number, number, number]];
            const storm = rgb(pal.bands[1] ?? '#b0603a');
            for (let i = 0; i < n; i++) {
                const k = i * 4;
                const e = bake.elevation[i]!;
                if (e >= 999) {
                    mix(storm, P.snow, (e - 1000) * 0.35, k);
                } else {
                    const t = ((e % bands.length) + bands.length) % bands.length;
                    const a = Math.floor(t);
                    const f = t - a;
                    const s = f * f * (3 - 2 * f);
                    mix(bands[a % bands.length]!, bands[(a + 1) % bands.length]!, s, k);
                }
                col[k + 3] = 255;
            }

            return out;
        }

        for (let i = 0; i < n; i++) {
            const k = i * 4;
            const e = bake.elevation[i]!;
            const t = bake.temperature[i]!;
            const m = bake.moisture[i]!;
            const alive = PlanetSurface.smooth(bake.lifeAt[i]!, bake.lifeAt[i]! + 0.1, life);
            if (e < 0) {
                mix(P.shallow, P.deep, Math.pow(-e, 0.55), k);
                if (alive > 0 && e > -0.3) {
                    blend(P.bloom, alive * 0.35 * (1 + e * 3), k);
                }
                if (t < -0.45) {
                    mix(P.ice, P.snow, 0.3, k);
                } else {
                    out.water[i] = 1;
                }
            } else {
                if (e < 0.025) {
                    mix(P.sand, P.dry, e / 0.025, k);
                } else {
                    mix(P.dry, P.wet, m, k);
                    blend(P.rock, (e - 0.35) * 2.2, k);
                }
                if (alive > 0) {
                    const veg: [number, number, number] = [
                        P.grass[0] + (P.forest[0] - P.grass[0]) * Math.max(0, Math.min(1, m * 1.3 - 0.2)),
                        P.grass[1] + (P.forest[1] - P.grass[1]) * Math.max(0, Math.min(1, m * 1.3 - 0.2)),
                        P.grass[2] + (P.forest[2] - P.grass[2]) * Math.max(0, Math.min(1, m * 1.3 - 0.2))
                    ];
                    blend(veg, alive * (0.55 + m * 0.4) * (1 - Math.max(0, e - 0.4) * 2), k);
                }
                if (t < -0.25) {
                    blend(P.snow, (-0.25 - t) * 5, k);
                }
            }
            col[k + 3] = 255;
        }

        const sp = bake.specks;
        for (let s = 0; s < sp.index.length; s++) {
            if (sp.birth[s]! <= civilization) {
                const grow = Math.min(1, (civilization - sp.birth[s]!) * 8);
                const i = sp.index[s]!;
                out.lights[i] = Math.min(1, out.lights[i]! + sp.weight[s]! * grow);
                const c = i % w;
                const nb = [i - w, i + w, i - c + ((c + 1) % w), i - c + ((c - 1 + w) % w)];
                for (const j of nb) {
                    if (j >= 0 && j < n) {
                        out.lights[j] = Math.min(1, out.lights[j]! + sp.weight[s]! * grow * 0.25);
                    }
                }
            }
        }

        return out;
    }

    /** Cities lit at a civilisation level, each with its two nearest lit neighbours as links (index pairs, no duplicates). */
    public static network(bake: PlanetBake, civilization = 1, links = 2): {cities: PlanetCity[]; links: [number, number][]} {
        const lit = bake.cities.filter((c) => c.birth <= civilization).map((c) => ({...c}));
        const v = lit.map((c) => [Math.cos(c.lat) * Math.sin(c.lon), Math.sin(c.lat), Math.cos(c.lat) * Math.cos(c.lon)]);
        const seen = new Set<string>();
        const out: [number, number][] = [];
        lit.forEach((_, i) => {
            const near = lit.map((__, j) => ({j, d: j === i ? -2 : v[i]![0]! * v[j]![0]! + v[i]![1]! * v[j]![1]! + v[i]![2]! * v[j]![2]!}))
                .sort((a, b) => b.d - a.d).slice(0, links);
            for (const {j, d} of near) {
                const key = i < j ? `${i}-${j}` : `${j}-${i}`;
                if (d > 0.3 && !seen.has(key)) {
                    seen.add(key);
                    out.push(i < j ? [i, j] : [j, i]);
                }
            }
        });

        return {cities: lit, links: out};
    }

    /** What lies at a latitude/longitude (degrees) for a life and civilisation level. */
    public static probe(bake: PlanetBake, latDeg: number, lonDeg: number, life = 1): PlanetProbe {
        const {width: w, height: h} = bake;
        const lat = Math.max(-89.999, Math.min(89.999, latDeg));
        const lon = ((lonDeg + 180) % 360 + 360) % 360 - 180;
        const r = Math.min(h - 1, Math.floor((90 - lat) / 180 * h));
        const c = Math.min(w - 1, Math.floor((lon + 180) / 360 * w));
        const i = r * w + c;
        const e = bake.elevation[i]!;
        const t = bake.temperature[i]!;
        const m = bake.moisture[i]!;
        const living = bake.lifeAt[i]! <= life;
        const clouds = bake.clouds[i]! / 255;
        if (bake.spec.kind === 'gas') {
            return {lat, lon, altitude: 0, celsius: -140 + Math.abs(Math.sin(lat * Math.PI / 180)) * -20, ocean: false, ice: false,
                living: false, biome: e >= 999 ? 'storm' : 'cloud band', clouds: 1};
        }
        const ocean = e < 0;
        const ice = ocean ? t < -0.45 : t < -0.25;
        let biome: string;
        if (ocean) {
            biome = ice ? 'sea ice' : e > -0.2 ? 'shallow sea' : 'deep ocean';
        } else if (ice) {
            biome = 'ice sheet';
        } else if (e > 0.45) {
            biome = 'mountains';
        } else if (!living) {
            biome = m < 0.25 ? 'desert' : 'bare rock';
        } else if (t < 0.05) {
            biome = 'tundra';
        } else if (m < 0.35) {
            biome = 'steppe';
        } else if (m > 0.72 && t > 0.45) {
            biome = 'rainforest';
        } else {
            biome = 'forest';
        }

        return {lat, lon, altitude: Math.round(ocean ? e * 6000 : e * 7000), celsius: Math.round(t * 38 + 2), ocean, ice, living,
            biome, clouds};
    }

    private static smooth(a: number, b: number, x: number): number {
        const t = Math.max(0, Math.min(1, (x - a) / (b - a)));

        return t * t * (3 - 2 * t);
    }

}
