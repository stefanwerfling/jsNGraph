// Builds the data files of examples/thueringen.html from OpenStreetMap extracts (Overpass JSON).
//
//   node scripts/thueringen.mjs fetch <cacheDir> [city …]   download the extracts (skips files already there)
//   node scripts/thueringen.mjs build <cacheDir>            write examples/thueringen-data.js + examples/thueringen/*.js
//
// Data © OpenStreetMap contributors, ODbL. Each line / ring is one string in the polyline encoding (zig-zag deltas in
// 5-bit chunks + 63, lon before lat) of integer coordinates: 1e-4° for the state map, 1e-5° for the town plans.

import {writeFileSync, readFileSync, existsSync, mkdirSync, readdirSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'examples');
const MIRRORS = ['https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter'];
const BBOX = '50.19,9.86,51.66,12.67';
const TILES = ['50.19,9.86,50.93,11.27', '50.93,9.86,51.66,11.27', '50.19,11.27,50.93,12.67', '50.93,11.27,51.66,12.67'];
const AREA = 'area["ISO3166-2"="DE-TH"][admin_level=4]->.th;';

class Geo {
    /** Douglas-Peucker on [lon, lat] points, tolerance in metres. */
    static simplify(pts, metres) {
        if (pts.length < 3) return pts;
        const kx = Math.cos(pts[0][1] * Math.PI / 180) * 111320, ky = 110540, eps2 = metres * metres;
        const keep = new Uint8Array(pts.length);
        keep[0] = keep[pts.length - 1] = 1;
        const stack = [[0, pts.length - 1]];
        while (stack.length) {
            const [a, b] = stack.pop();
            const ax = pts[a][0] * kx, ay = pts[a][1] * ky, bx = pts[b][0] * kx, by = pts[b][1] * ky;
            const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
            let best = -1, at = -1;
            for (let i = a + 1; i < b; i++) {
                const px = pts[i][0] * kx - ax, py = pts[i][1] * ky - ay;
                let t = l2 > 0 ? (px * dx + py * dy) / l2 : 0;
                t = Math.max(0, Math.min(1, t));
                const ex = px - t * dx, ey = py - t * dy, d = ex * ex + ey * ey;
                if (d > best) { best = d; at = i; }
            }
            if (best > eps2) {
                keep[at] = 1;
                stack.push([a, at], [at, b]);
            }
        }
        return pts.filter((_, i) => keep[i]);
    }

    /** Polyline string of delta-encoded integers (lon, lat). */
    static encode(pts, unit) {
        let out = '';
        let px = 0, py = 0, first = true;
        const put = (v) => {
            v = v < 0 ? ~(v << 1) : v << 1;
            while (v >= 0x20) {
                out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
                v >>= 5;
            }
            out += String.fromCharCode(v + 63);
        };
        for (const [lon, lat] of pts) {
            const x = Math.round(lon * unit), y = Math.round(lat * unit);
            if (!first && x === px && y === py) continue;
            put(x - px);
            put(y - py);
            px = x;
            py = y;
            first = false;
        }
        return out;
    }

    static pts(geometry) {
        return (geometry ?? []).filter((g) => g !== null).map((g) => [g.lon, g.lat]);
    }

    /** Join member ways of a multipolygon into closed rings (by shared end points). */
    static rings(members, role) {
        const ways = (members ?? []).filter((m) => m.type === 'way' && (role === null || m.role === role || (role === 'outer' && m.role === '')))
            .map((m) => Geo.pts(m.geometry)).filter((p) => p.length > 1);
        const key = (p) => p[0].toFixed(7) + ',' + p[1].toFixed(7);
        const rings = [];
        while (ways.length) {
            let ring = ways.pop();
            let grown = true;
            while (key(ring[0]) !== key(ring[ring.length - 1]) && grown) {
                grown = false;
                for (let i = 0; i < ways.length; i++) {
                    const w = ways[i];
                    const end = key(ring[ring.length - 1]);
                    if (key(w[0]) === end) ring = ring.concat(w.slice(1));
                    else if (key(w[w.length - 1]) === end) ring = ring.concat(w.slice().reverse().slice(1));
                    else if (key(w[w.length - 1]) === key(ring[0])) ring = w.concat(ring.slice(1));
                    else if (key(w[0]) === key(ring[0])) ring = w.slice().reverse().concat(ring.slice(1));
                    else continue;
                    ways.splice(i, 1);
                    grown = true;
                    break;
                }
            }
            rings.push(ring);
        }
        return rings;
    }

    static area(ring) {
        let s = 0;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
        const k = Math.cos(ring[0][1] * Math.PI / 180) * 111320 * 110540;
        return Math.abs(s / 2) * k;
    }

    static inside(pt, rings) {
        let c = false;
        for (const ring of rings) {
            for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                const a = ring[i], b = ring[j];
                if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < (b[0] - a[0]) * (pt[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
            }
        }
        return c;
    }

    static metres(a, b) {
        const k = Math.cos(a[1] * Math.PI / 180) * 111320;
        return Math.hypot((a[0] - b[0]) * k, (a[1] - b[1]) * 110540);
    }
}

class Overpass {
    static async query(file, q) {
        if (existsSync(file)) return;
        for (let attempt = 0; attempt < 6; attempt++) {
            const url = MIRRORS[attempt % MIRRORS.length];
            try {
                const res = await fetch(url, {method: 'POST', body: new URLSearchParams({data: q}),
                    headers: {'User-Agent': 'jsngraph-example/0.3'}});
                const text = await res.text();
                if (res.ok && text.startsWith('{') && !text.includes('"remark": "runtime error')) {
                    writeFileSync(file, text);
                    console.log('ok', file, text.length);
                    return;
                }
                console.log('retry', file, res.status, text.slice(0, 80).replace(/\s+/g, ' '));
            } catch (e) {
                console.log('retry', file, String(e));
            }
            await new Promise((r) => setTimeout(r, 15000 * (attempt + 1)));
        }
        console.log('FAILED', file);
    }

    static cityQuery(lat, lon, r, rb) {
        const A = (rad) => `(around:${rad},${lat},${lon})`;
        return `[out:json][timeout:300];(
way${A(r)}[highway~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|pedestrian|service)$"];
way${A(rb)}[highway~"^(footway|path|steps|cycleway|track)$"];
way${A(rb)}[building];
way${A(r)}[natural=water];rel${A(r)}[natural=water];
way${A(r)}[waterway~"^(river|stream|canal)$"];
way${A(r)}[leisure~"^(park|garden|pitch|playground)$"];
way${A(r)}[landuse~"^(grass|forest|cemetery|allotments|meadow|recreation_ground|village_green)$"];
way${A(r)}[natural~"^(wood|scrub)$"];rel${A(r)}[landuse=forest];rel${A(r)}[natural=wood];
way${A(r)}[barrier=city_wall];way${A(r)}[historic=citywalls];
way${A(r)}[railway~"^(rail|tram)$"];
);out geom;
(nwr${A(r)}[tourism~"^(attraction|museum|gallery|viewpoint|zoo|theme_park|artwork)$"][name];
nwr${A(r)}[historic][name];
nwr${A(r)}[amenity~"^(place_of_worship|theatre|townhall|fountain|library|arts_centre|marketplace|cinema)$"][name];
nwr${A(r)}[leisure~"^(park|garden)$"][name];
nwr${A(r)}[railway=station][name];
);out center tags;`;
    }
}

class Builder {
    constructor(cache) {
        this.cache = cache;
    }

    read(name) {
        const f = join(this.cache, name);
        return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')).elements : [];
    }

    // ---- fetching ------------------------------------------------------------------------------------------------
    async fetch(cities) {
        mkdirSync(join(this.cache, 'city'), {recursive: true});
        const q = (f, body) => Overpass.query(join(this.cache, f), `[out:json][timeout:300]${body}`);
        await q('border.json', ';rel["ISO3166-2"="DE-TH"][admin_level=4];out geom;');
        await q('pois.json', `;${AREA}(
 nwr["historic"="castle"](area.th);
 nwr["historic"~"^(ruins|monastery|city_gate|monument|memorial|archaeological_site|manor|technical_monument|tower|church|citywalls)$"]["name"](area.th);
 nwr["waterway"="waterfall"](area.th);
 nwr["natural"="cave_entrance"]["name"](area.th);
 nwr["tourism"~"^(museum|viewpoint|zoo|theme_park|attraction|gallery)$"]["name"](area.th);
 nwr["man_made"="tower"]["tower:type"="observation"](area.th);
 nwr["natural"="peak"]["name"](area.th);
 nwr["natural"~"^(rock|stone|spring|gorge)$"]["name"](area.th);
 nwr["leisure"~"^(park|garden)$"]["name"]["wikipedia"](area.th);
 nwr["leisure"~"^(park|garden)$"]["name"]["wikidata"](area.th);
 nwr["place"~"^(city|town)$"](area.th);
 nwr["amenity"="place_of_worship"]["wikipedia"](area.th);
);out center tags;`);
        await q('water.json', `[bbox:${BBOX}];way[waterway=river];out geom;`);
        await q('rail.json', `[bbox:${BBOX}];way[railway=rail][usage~"^(main|branch)$"];out geom;`);
        await q('kreisways.json', `[bbox:${BBOX}];way[boundary=administrative][admin_level~"^(4|6)$"];out geom;`);
        await q('parkgeom.json', ';(rel(id:17409324,18279275,3650072,6924577,15447613);rel[name~"^Naturpark (Kyffhäuser|Eichsfeld)"];);out geom;');
        await q('trailsA.json', `;${AREA}rel(area.th)[route=hiking][network~"^(nwn|iwn|rwn)$"];out geom;`);
        for (let i = 0; i < TILES.length; i++) {
            await q(`roads${i + 1}.json`, `[bbox:${TILES[i]}];way[highway~"^(motorway|trunk|primary|secondary)$"];out geom;`);
            await q(`lakes${i + 1}.json`, `[bbox:${TILES[i]}];(way[natural=water][water~"^(reservoir|lake)$"][name];rel[natural=water][water~"^(reservoir|lake)$"][name];);out geom;`);
        }
        const towns = this.towns().filter((t) => cities.length === 0 || cities.includes(t.id));
        for (const t of towns) {
            await Overpass.query(join(this.cache, 'city', t.id + '.json'), Overpass.cityQuery(t.lat, t.lon, t.r, t.rb));
        }
    }

    static slug(name) {
        return name.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
            .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    }

    towns() {
        const out = [];
        const seen = new Set();
        for (const e of this.read('pois.json')) {
            const t = e.tags ?? {};
            if (!/^(city|town)$/.test(t.place ?? '') || e.type !== 'node' || !t.name) continue;
            let id = Builder.slug(t.name);
            if (seen.has(id)) id += '-' + e.id;
            seen.add(id);
            const pop = Number(String(t.population ?? '0').replace(/\D/g, '')) || 0;
            const big = t.place === 'city' || pop > 40000;
            out.push({id, name: t.name, lat: e.lat, lon: e.lon, pop, r: big ? 2600 : pop > 15000 ? 1700 : 1200, rb: big ? 1400 : pop > 15000 ? 1000 : 750});
        }
        return out;
    }

    // ---- state map -----------------------------------------------------------------------------------------------
    buildState() {
        const U = 1e4;
        const enc = (pts, m) => Geo.encode(Geo.simplify(pts, m), U);
        const border = this.read('border.json')[0];
        const outline = Geo.rings(border.members, 'outer').filter((r) => r.length > 10);
        const inTh = (p) => Geo.inside(p, outline);

        // County borders (level 6) and the neighbours' state borders (level 4) as lines.
        const kreise = [], states = [];
        for (const w of this.read('kreisways.json')) {
            const pts = Geo.pts(w.geometry);
            if (pts.length < 2) continue;
            (w.tags?.admin_level === '4' ? states : kreise).push(enc(pts, 60));
        }

        const rivers = {};
        for (const w of this.read('water.json')) {
            const n = w.tags?.name ?? '';
            const pts = Geo.pts(w.geometry);
            if (pts.length < 2) continue;
            (rivers[n] ??= []).push(enc(pts, 35));
        }

        const roads = {motorway: [], trunk: [], primary: [], secondary: []};
        const ref = new Map();
        for (let i = 1; i <= TILES.length; i++) {
            for (const w of this.read(`roads${i}.json`)) {
                const k = w.tags?.highway;
                if (!(k in roads)) continue;
                if (ref.has(w.id)) continue;
                ref.set(w.id, w.tags.ref ?? '');
                roads[k].push(enc(Geo.pts(w.geometry), k === 'motorway' ? 40 : 70));
            }
        }
        const rail = this.read('rail.json').map((w) => enc(Geo.pts(w.geometry), 50));

        const lakes = [];
        const seenLake = new Set();
        for (let i = 1; i <= TILES.length; i++) {
            for (const e of this.read(`lakes${i}.json`)) {
                if (seenLake.has(e.type + e.id)) continue;
                seenLake.add(e.type + e.id);
                const rings = e.type === 'way' ? [Geo.pts(e.geometry)] : Geo.rings(e.members, 'outer');
                const big = rings.filter((r) => r.length > 3 && Geo.area(r) > 30000);
                if (big.length === 0) continue;
                const a = big.reduce((s, r) => s + Geo.area(r), 0);
                const c = big[0][Math.floor(big[0].length / 2)];
                lakes.push({n: e.tags?.name ?? '', a: Math.round(a / 1e4), lat: +c[1].toFixed(4), lon: +c[0].toFixed(4),
                    rings: big.map((r) => enc(r, 15))});
            }
        }

        const parks = this.read('parkgeom.json').map((e) => ({
            n: e.tags?.name ?? '',
            rings: Geo.rings(e.members, 'outer').filter((r) => r.length > 3 && Geo.area(r) > 1e6).map((r) => enc(r, 120))
        })).filter((p) => p.rings.length > 0);

        const trails = [];
        for (const e of this.read('trailsA.json')) {
            const t = e.tags ?? {};
            if (!t.name || /Alternative|Abkürzung|Zuweg|Zubringer/i.test(t.name)) continue;
            const lines = (e.members ?? []).filter((m) => m.type === 'way').map((m) => Geo.pts(m.geometry)).filter((p) => p.length > 1);
            let len = 0;
            for (const l of lines) for (let i = 1; i < l.length; i++) len += Geo.metres(l[i - 1], l[i]);
            if (len < 4000) continue;
            // a point on the route inside Thuringia for the marker
            let at = null;
            for (const l of lines) { for (const p of l) { if (inTh(p)) { at = p; break; } } if (at) break; }
            if (at === null) continue;
            // merge consecutive member ways into longer polylines to save start points
            const merged = [];
            for (const l of lines) {
                const last = merged[merged.length - 1];
                if (last && Geo.metres(last[last.length - 1], l[0]) < 1) last.push(...l.slice(1));
                else merged.push(l.slice());
            }
            trails.push({id: 'osm-r' + e.id, n: t.name, net: t.network, km: Math.round(len / 1000), lat: +at[1].toFixed(4), lon: +at[0].toFixed(4),
                sym: t['osmc:symbol'] ?? '', from: t.from ?? '', to: t.to ?? '', web: t.website ?? '', wiki: t.wikipedia ?? '',
                lines: merged.map((l) => enc(l, 60)).filter((l) => l.length >= 4)});
        }

        return {outline: outline.map((r) => enc(r, 25)), states, kreise, rivers, roads, rail, lakes, parks, trails, inTh};
    }

    // ---- places --------------------------------------------------------------------------------------------------
    static classify(t) {
        const ruin = t.ruins === 'yes' || /ruin/i.test(t.castle_type ?? '') || t.historic === 'ruins';
        if (t.place === 'city' || t.place === 'town') return ['altstadt', t.place === 'city' ? 'Großstadt' : 'Stadt'];
        if (t.historic === 'castle' || t.historic === 'manor') {
            if (ruin) return ['ruine', 'Burgruine'];
            const ct = t.castle_type ?? '';
            return ['burg', /palace|schloss|stately/i.test(ct) ? 'Schloss' : /manor/.test(ct) || t.historic === 'manor' ? 'Herrenhaus / Gut'
                : /fortress|citadel/.test(ct) ? 'Festung' : 'Burg'];
        }
        if (t.historic === 'ruins') return ['ruine', /church|kirche/i.test(t.ruins ?? t.name ?? '') ? 'Kirchenruine' : 'Ruine'];
        if (t.historic === 'monastery') return ['ruine', 'Kloster'];
        if (t.historic === 'archaeological_site') return ['ruine', 'Bodendenkmal'];
        if (t.waterway === 'waterfall') return ['wasser', 'Wasserfall'];
        if (t.natural === 'cave_entrance') return ['wasser', 'Höhle'];
        if (t.natural === 'spring') return ['wasser', 'Quelle'];
        if (t.natural === 'gorge') return ['wasser', 'Schlucht'];
        if (t.amenity === 'place_of_worship' || t.historic === 'church') return ['kirche', /cathedral|dom/i.test((t.building ?? '') + (t.name ?? '')) ? 'Dom' : 'Kirche'];
        if (t.tourism === 'museum' || t.tourism === 'gallery') return ['museum', t.tourism === 'gallery' ? 'Galerie' : 'Museum'];
        if (t.historic === 'memorial' || t.historic === 'monument') return ['museum', 'Denkmal'];
        if (t.historic === 'technical_monument') return ['museum', 'Technisches Denkmal'];
        if (t.historic === 'city_gate' || t.historic === 'citywalls' || t.historic === 'tower') return ['museum', t.historic === 'city_gate' ? 'Stadttor' : 'Historischer Turm'];
        if (t.leisure === 'park' || t.leisure === 'garden') return ['park', t.leisure === 'garden' ? 'Garten' : 'Park'];
        if (t.tourism === 'zoo') return ['freizeit', /wild/i.test(t.name ?? '') ? 'Wildpark' : 'Zoo / Tierpark'];
        if (t.tourism === 'theme_park') return ['freizeit', 'Freizeitpark'];
        if (t.man_made === 'tower') return ['natur', 'Aussichtsturm'];
        if (t.tourism === 'viewpoint') return ['natur', 'Aussichtspunkt'];
        if (t.natural === 'peak') return ['natur', 'Gipfel'];
        if (t.natural === 'rock' || t.natural === 'stone') return ['natur', 'Felsen'];
        if (t.tourism === 'attraction') {
            if (/höhle/i.test(t.name ?? '')) return ['wasser', 'Höhle'];
            if (/burg|schloss/i.test(t.name ?? '')) return ['burg', 'Burg / Schloss'];
            if (/rodel|kletter|bad|spaß|erlebnis/i.test(t.name ?? '')) return ['freizeit', 'Freizeit'];
            return ['freizeit', 'Sehenswürdigkeit'];
        }
        return null;
    }

    buildPlaces(inTh) {
        const places = [];
        const seen = new Set();
        for (const e of this.read('pois.json')) {
            const t = e.tags ?? {};
            const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
            if (lat === undefined || !t.name) continue;
            const c = Builder.classify(t);
            if (c === null) continue;
            if (e.type !== 'node' && (t.place === 'city' || t.place === 'town')) continue;
            if (!inTh([lon, lat])) continue;
            const wiki = t.wikipedia ?? '';
            const ele = Number(String(t.ele ?? '').replace(',', '.')) || 0;
            // Thin out the long tails: small peaks, unnamed-in-Wikipedia memorials, springs.
            if (c[1] === 'Gipfel' && !wiki && ele < 550) continue;
            if (c[1] === 'Denkmal' && !wiki) continue;
            if (c[1] === 'Quelle' && !wiki && !t.tourism) continue;
            const key = c[0] + '|' + t.name + '|' + lat.toFixed(2) + lon.toFixed(2);
            if (seen.has(key)) continue;
            seen.add(key);
            const pop = Number(String(t.population ?? '0').replace(/\D/g, '')) || 0;
            let star = wiki || t.wikidata ? 2 : 1;
            if (c[0] === 'kirche' || c[1] === 'Gipfel' || c[1] === 'Quelle' || c[1] === 'Denkmal') star = 1;
            if (c[0] === 'altstadt') star = pop > 20000 ? 2 : 1;
            places.push([
                'osm-' + e.type[0] + e.id, t.name, c[0], c[1], +lat.toFixed(5), +lon.toFixed(5), star,
                {ele: ele || undefined, wiki: wiki || undefined, web: t.website ?? t['contact:website'] ?? undefined, desc: t.description ?? undefined,
                    open: t.opening_hours ?? undefined, h: t.height ?? undefined, pop: pop || undefined, town: c[0] === 'altstadt' ? Builder.slug(t.name) : undefined}
            ]);
        }
        return places;
    }

    // ---- town plans ----------------------------------------------------------------------------------------------
    buildCity(town) {
        const file = join(this.cache, 'city', town.id + '.json');
        if (!existsSync(file)) return null;
        const els = JSON.parse(readFileSync(file, 'utf8')).elements;
        const U = 1e5;
        const enc = (pts, m) => Geo.encode(Geo.simplify(pts, m), U);
        const L = {building: [], major: [], minor: [], pedestrian: [], path: [], rail: [], tram: [], water: [], waterway: [], green: [], forest: [],
            cemetery: [], pitch: [], wall: []};
        const pois = [];
        // Street names: one label per named street (its longest piece), so the page can print them.
        const names = {};
        const MAJOR = /^(motorway|trunk|primary|secondary|tertiary)/;
        for (const e of els) {
            const t = e.tags ?? {};
            if (e.geometry === undefined && e.members === undefined) {
                // POI (out center)
                const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
                if (lat === undefined || !t.name) continue;
                const kind = t.railway === 'station' ? 'Bahnhof' : t.amenity === 'place_of_worship' ? 'Kirche' : t.amenity === 'theatre' ? 'Theater'
                    : t.amenity === 'townhall' ? 'Rathaus' : t.amenity === 'fountain' ? 'Brunnen' : t.amenity === 'library' ? 'Bibliothek'
                    : t.amenity === 'marketplace' ? 'Markt' : t.amenity === 'cinema' ? 'Kino' : t.amenity === 'arts_centre' ? 'Kulturzentrum'
                    : t.tourism === 'museum' || t.tourism === 'gallery' ? 'Museum' : t.tourism === 'viewpoint' ? 'Aussicht' : t.tourism === 'artwork' ? 'Kunstwerk'
                    : t.tourism === 'zoo' ? 'Zoo' : t.leisure === 'park' || t.leisure === 'garden' ? 'Park'
                    : t.historic === 'memorial' || t.historic === 'monument' ? 'Denkmal' : t.historic === 'castle' ? 'Burg / Schloss'
                    : t.historic === 'city_gate' ? 'Stadttor' : t.historic === 'building' ? 'Historisches Gebäude'
                    : t.historic ? 'Historisch' : 'Sehenswürdigkeit';
                if (kind === 'Historisch' && !t.wikipedia && /^(memorial|boundary_stone|wayside_cross|wayside_shrine|stolperstein)$/.test(t.historic)) continue;
                if (t['memorial'] === 'stolperstein') continue;
                pois.push([t.name, kind, +lat.toFixed(5), +lon.toFixed(5), t.wikipedia ? 1 : 0, t.wikipedia ?? '', t.website ?? '']);
                continue;
            }
            if (e.type === 'relation') {
                const rings = Geo.rings(e.members, null).filter((r) => r.length > 3).map((r) => enc(r, 1.5));
                if (t.natural === 'water') L.water.push(...rings);
                else L.forest.push(...rings);
                continue;
            }
            const pts = Geo.pts(e.geometry);
            if (pts.length < 2) continue;
            if (t.building) { if (pts.length > 3) L.building.push(enc(pts, 0.7)); continue; }
            if (t.highway) {
                const h = t.highway;
                const cls = MAJOR.test(h) ? 'major' : h === 'pedestrian' || h === 'living_street' ? 'pedestrian'
                    : /^(footway|path|steps|cycleway|track)$/.test(h) ? 'path' : 'minor';
                const line = enc(pts, 1);
                L[cls].push(line);
                if (t.name && cls !== 'path' && (!names[t.name] || names[t.name].line.length < line.length)) names[t.name] = {cls, line};
                continue;
            }
            if (t.railway) { L[t.railway === 'tram' ? 'tram' : 'rail'].push(enc(pts, 1.5)); continue; }
            if (t.waterway) { L.waterway.push({big: t.waterway === 'river' || t.waterway === 'canal' ? 1 : 0, p: enc(pts, 1.5)}); continue; }
            if (t.natural === 'water') { L.water.push(enc(pts, 1.5)); continue; }
            if (t.barrier === 'city_wall' || t.historic === 'citywalls') { L.wall.push(enc(pts, 1)); continue; }
            if (t.landuse === 'cemetery') { L.cemetery.push(enc(pts, 1.5)); continue; }
            if (t.leisure === 'pitch' || t.leisure === 'playground') { L.pitch.push(enc(pts, 1)); continue; }
            if (t.landuse === 'forest' || t.natural === 'wood' || t.natural === 'scrub') { L.forest.push(enc(pts, 2)); continue; }
            L.green.push(enc(pts, 1.5));
        }
        pois.sort((a, b) => b[4] - a[4]);
        return {id: town.id, n: town.name, lat: town.lat, lon: town.lon, r: town.r, layers: L,
            streets: Object.entries(names).map(([n, v]) => [n, v.cls === 'major' ? 1 : 0, v.line]), pois};
    }

    build() {
        const s = this.buildState();
        const places = this.buildPlaces(s.inTh);
        const towns = this.towns();
        const plans = [];
        mkdirSync(join(OUT, 'thueringen'), {recursive: true});
        for (const t of towns) {
            const c = this.buildCity(t);
            if (c === null) continue;
            const body = 'window.THUERINGEN_CITY(' + JSON.stringify(c) + ');\n';
            writeFileSync(join(OUT, 'thueringen', t.id + '.js'), '// Town plan from OpenStreetMap (© OpenStreetMap contributors, ODbL); generated by scripts/thueringen.mjs\n' + body);
            plans.push(t.id);
            console.log('city', t.id, (body.length / 1024).toFixed(0) + ' KB');
        }
        delete s.inTh;
        const data = {...s, places, plans};
        const body = JSON.stringify(data);
        writeFileSync(join(OUT, 'thueringen-data.js'),
            '// State map + places of Thuringia from OpenStreetMap (© OpenStreetMap contributors, ODbL); generated by scripts/thueringen.mjs.\n'
            + '// Lines are delta-encoded integers in 1e-4 degrees: [lon0, lat0, dlon1, dlat1, …].\n'
            + 'window.THUERINGEN_DATA = ' + body + ';\n');
        console.log('state', (body.length / 1024).toFixed(0) + ' KB', 'places', places.length, 'trails', s.trails.length, 'plans', plans.length);
    }
}

const [mode, cache, ...rest] = process.argv.slice(2);
if (!cache) {
    console.log('usage: node scripts/thueringen.mjs fetch|build <cacheDir> [town ids…]');
    process.exit(1);
}
const b = new Builder(cache);
if (mode === 'fetch') await b.fetch(rest);
else b.build();
