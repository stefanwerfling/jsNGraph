// Galaxy atlas: shared by galaxy.html (starts on the Veyra Spiral) and universe.html (starts on its galaxy group).
// window.ATLAS_START = 'universe' | 'galaxy' (default) picks the first view; one continuous zoom joins both.
const {NGraph, Theme, Camera3D} = window.JSNGraph;

// ==== small tools ============================================================================
const mulberry = (a) => () => {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
};
const hash = (s) => { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const gauss = (r) => { let u = 0; while (u === 0) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pick = (r, weights) => { let x = r() * weights.reduce((s, w) => s + w[1], 0); for (const [v, w] of weights) { x -= w; if (x <= 0) return v; } return weights[0][0]; };
const num = (n) => Math.round(n).toLocaleString('en-US').replace(/,/g, ' ');
const kilo = (n) => n >= 1000 ? `${(n / 1000).toFixed(1)}K` : `${Math.round(n)}`;
const pop = (m) => m <= 0 ? '—' : m >= 1000 ? `${(m / 1000).toFixed(1)} bn` : `${Math.round(m)} M`;
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
const fill = (parent, ...kids) => parent.replaceChildren(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
const h = (tag, props = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (k === 'style') Object.assign(e.style, v);
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else if (k === 'cls') e.className = v;
        else if (v !== null && v !== undefined) e.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) e.append(kid);
    return e;
};
const rnd = mulberry(20261207);

// ==== the galaxy: a barred spiral with two major and two minor arms ==========================
const R = 50000;            // disc radius, light years
const E = 60000;            // half extent of the painted plane
const R0 = 3600;            // where the arms leave the bar
const WIND = 3.1;           // log spiral: angle = t0 + WIND·ln(r / R0)
const BAR = 0.42;           // bar angle
const ZX = 3;               // the disc is thin; heights are drawn three times taller
const ARMS = [{t0: BAR, w: 1}, {t0: BAR + Math.PI, w: 1}, {t0: BAR + Math.PI / 2, w: 0.5}, {t0: BAR + Math.PI * 1.5, w: 0.5}];
const armAngle = (r, arm) => arm.t0 + WIND * Math.log(Math.max(r, R0) / R0);
const armPoint = (r, arm, spread, rand = rnd) => {
    const a = armAngle(r, arm) + gauss(rand) * spread;
    const rr = r + gauss(rand) * (500 + r * 0.045);
    return [Math.cos(a) * rr, Math.sin(a) * rr];
};
const QUADRANTS = [
    {n: 'I', name: 'Aurel'}, {n: 'II', name: 'Brannoch'}, {n: 'III', name: 'Cyrene'}, {n: 'IV', name: 'Dovra'}
];
const quadrantOf = (x, y) => y < 0 ? (x >= 0 ? 0 : 1) : (x < 0 ? 2 : 3);
const sectorOf = (x, y) => `${String(Math.floor((x + E) / 10000) + 1).padStart(2, '0')}-${String(Math.floor((y + E) / 10000) + 1).padStart(2, '0')}`;

// ==== powers (invented) ======================================================================
const FACTIONS = [
    {id: 'accord', name: 'Lantern Accord', color: '#6fa8ff', capital: 'Hearth', r: 27000, arm: 0, d: 0.04, reach: 18000,
        note: 'Old charter worlds around Hearth; keeps the lanes lit and the charts public.'},
    {id: 'kessari', name: 'Kessari Hegemony', color: '#ff6b6b', capital: 'Kessar', r: 21000, arm: 1, d: -0.05, reach: 18500,
        note: 'Dense core-ward realm, tolls on every lane it holds.'},
    {id: 'orun', name: 'Orun Free Traders', color: '#ffb454', capital: 'Orun Hold', r: 35000, arm: 2, d: 0.02, reach: 14000,
        note: 'Merchant houses on the minor arm; run most of the long trade.'},
    {id: 'veyl', name: 'Veyl Collective', color: '#4fd1a5', capital: 'Veyl Prime', r: 41000, arm: 1, d: 0.05, reach: 16500,
        note: 'Rim settlements bound by one shared mind-net.'},
    {id: 'thane', name: 'Thane Dominion', color: '#b48cff', capital: 'Dravenhold', r: 30000, arm: 3, d: 0, reach: 16000,
        note: 'Fortress worlds; claims more than it holds.'},
    {id: 'mirrin', name: 'Mirrin Enclaves', color: '#5ad4e6', capital: 'Mirrin Deep', r: 44000, arm: 0, d: -0.03, reach: 12500,
        note: 'Scattered deep-space habitats far out on the main arm.'}
];
const FAC = Object.fromEntries(FACTIONS.map((f) => [f.id, f]));

const CLASSES = {
    O: {color: '#9db4ff', size: 1.9, lum: 9, w: 3, text: 'O · blue giant'},
    B: {color: '#aec3ff', size: 1.6, lum: 5, w: 5, text: 'B · blue-white'},
    A: {color: '#d2ddff', size: 1.35, lum: 2.6, w: 8, text: 'A · white'},
    F: {color: '#f6f4ff', size: 1.15, lum: 1.6, w: 11, text: 'F · yellow-white'},
    G: {color: '#fff0d0', size: 1.05, lum: 1, w: 15, text: 'G · yellow dwarf'},
    K: {color: '#ffcf96', size: 0.9, lum: 0.55, w: 22, text: 'K · orange dwarf'},
    M: {color: '#ff9b66', size: 0.75, lum: 0.25, w: 36, text: 'M · red dwarf'},
    NS: {color: '#d9ccff', size: 0.9, lum: 0.05, text: 'Neutron star'},
    BH: {color: '#2a1a14', size: 1.2, lum: 0, text: 'Black hole'},
    GT: {color: '#e3b8ff', size: 1.3, lum: 0, text: 'Gate'}
};
const STAR_CLASSES = Object.entries(CLASSES).filter(([, c]) => c.w).map(([k, c]) => [k, c.w]);

// ==== star systems ===========================================================================
const SYL = ['ka', 've', 'lor', 'tan', 'is', 'ra', 'mir', 'dor', 'eth', 'ul', 'zen', 'ar', 'os', 'qui', 'bel', 'tor', 'na',
    'sha', 'vy', 'cor', 'dra', 'el', 'fen', 'gal', 'hal', 'ix', 'jor', 'kel', 'lum', 'mor', 'nym', 'or', 'pra', 'rin', 'sol',
    'thy', 'ur', 'vex', 'wyn', 'yra', 'ost', 'ith', 'ae', 'bri', 'cae', 'dun', 'ise', 'oth', 'ane'];
// syllables can land on well-known fictional places; keep those out
const names = new Set(['Mordor', 'Gondor', 'Vulcan', 'Romulus', 'Kronos', 'Bajor', 'Arrakis', 'Endor', 'Naboo', 'Solaris', 'Kobol', 'Thra']);
function makeName() {
    for (;;) {
        let s = '';
        const n = rnd() < 0.3 ? 3 : 2;
        let prev = '';
        for (let i = 0; i < n; i++) {
            let syl = SYL[Math.floor(rnd() * SYL.length)];
            if (syl === prev) syl = SYL[(SYL.indexOf(syl) + 7) % SYL.length];   // no "Vexvex"
            s += syl;
            prev = syl;
        }
        s = s[0].toUpperCase() + s.slice(1);
        const k = rnd();
        if (k < 0.07) s += ' Prime'; else if (k < 0.12) s += ' Reach'; else if (k < 0.16) s += ' Major';
        else if (k < 0.2) s += ` ${'BCDE'[Math.floor(rnd() * 4)]}`;
        if (s.length <= 13 && !names.has(s)) { names.add(s); return s; }
    }
}

const systems = [];
const addSystem = (x, y, extra = {}) => {
    const r = Math.hypot(x, y);
    const s = {id: `S-${systems.length + 1}`, x, y, z: gauss(rnd) * 330 * (1 - r / R * 0.55), r,
        cls: pick(rnd, STAR_CLASSES), owner: null, contested: false, capital: false, kind: 'star', ...extra};
    if (!s.name) s.name = makeName();
    names.add(s.name);
    systems.push(s);
    return s;
};
for (const f of FACTIONS) {
    const a = armAngle(f.r, ARMS[f.arm]) + f.d;
    f.x = Math.cos(a) * f.r; f.y = Math.sin(a) * f.r;
    const s = addSystem(f.x, f.y, {name: f.capital, owner: f.id, capital: true, cls: f.id === 'accord' ? 'G' : pick(rnd, [['G', 2], ['K', 2], ['F', 2], ['A', 1]])});
    f.sid = s.id;
}
const tooClose = (x, y, d) => systems.some((s) => (s.x - x) ** 2 + (s.y - y) ** 2 < d * d);
let guard = 0;
while (systems.length < 236 && guard++ < 20000) {
    let x, y;
    if (rnd() < 0.82) {
        const arm = pick(rnd, ARMS.map((a) => [a, a.w]));
        [x, y] = armPoint(6800 + 42000 * Math.pow(rnd(), 0.95), arm, 0.17);
    } else {
        const a = rnd() * Math.PI * 2, r = 7000 + rnd() * 40000;
        x = Math.cos(a) * r; y = Math.sin(a) * r;
    }
    const r = Math.hypot(x, y);
    if (r < 6500 || r > 49500 || tooClose(x, y, 1550)) continue;
    addSystem(x, y);
}
// Ownership: the power whose capital is nearest relative to its reach, ragged at the edges.
for (const s of systems) {
    if (s.capital) continue;
    const ranked = FACTIONS.map((f) => ({f, q: Math.hypot(s.x - f.x, s.y - f.y) / f.reach})).sort((a, b) => a.q - b.q);
    if (ranked[0].q < 1 && !(ranked[0].q > 0.78 && rnd() < 0.38)) {
        s.owner = ranked[0].f.id;
        s.contested = ranked[1].q < 1.08;
    }
}
// A few remnants and one gate pair among the unclaimed systems.
const free = systems.filter((s) => s.owner === null && !s.capital);
const remnantNames = ['Cinder Eye', 'Hollow Star', 'Pale Ember', 'Silent Well', 'The Shard'];
free.filter((_, i) => i % 9 === 4).slice(0, 5).forEach((s, i) => { s.cls = i % 2 ? 'NS' : 'BH'; s.kind = 'remnant'; s.name = remnantNames[i]; });
const outer = free.filter((s) => s.kind === 'star' && s.r > 30000);
const gateA = outer[0];
const gateB = outer.reduce((best, s) => {
    const d = Math.hypot(s.x - gateA.x, s.y - gateA.y);
    return d > best.d ? {s, d} : best;
}, {s: outer[1], d: 0}).s;
Object.assign(gateA, {kind: 'gate', cls: 'GT', name: 'Ashen Gate'});
Object.assign(gateB, {kind: 'gate', cls: 'GT', name: 'Lumen Gate'});
const sysById = new Map(systems.map((s) => [s.id, s]));
const HOME = FAC.accord.sid;

// ==== planets (generated per system, same seed every time) ===================================
const PTYPES = {
    lava: {name: 'Lava world', c: ['#ff8a4c', '#9c3518'], km: [2000, 6000], y: [70, 10, 20]},
    rocky: {name: 'Barren', c: ['#b2a593', '#6a6157'], km: [1800, 7000], y: [80, 25, 5]},
    desert: {name: 'Desert', c: ['#e6b874', '#9e6c37'], km: [3000, 8000], y: [45, 60, 10]},
    garden: {name: 'Garden', c: ['#6cc489', '#2c6f9c'], km: [5000, 9000], y: [30, 20, 30]},
    ocean: {name: 'Ocean', c: ['#56a2e6', '#1c4c8c'], km: [5000, 9500], y: [10, 15, 70]},
    ice: {name: 'Ice', c: ['#dcefff', '#8db0cf'], km: [1500, 6000], y: [15, 75, 35]},
    gas: {name: 'Gas giant', c: ['#ecc99c', '#a9784a'], km: [40000, 80000], y: [5, 10, 95]},
    icegiant: {name: 'Ice giant', c: ['#93e3ea', '#3b8cb0'], km: [20000, 32000], y: [5, 40, 80]}
};
const PCOUNT = {O: [0, 3], B: [1, 4], A: [1, 5], F: [2, 7], G: [3, 9], K: [2, 7], M: [1, 5], NS: [0, 2], BH: [0, 1], GT: [0, 0]};
function makePlanets(s) {
    const r = mulberry(hash(s.id + s.name));
    const [lo, hi] = PCOUNT[s.cls];
    const n = s.capital ? Math.max(5, hi - 1) : lo + Math.floor(r() * (hi - lo + 1));
    const hz = 3.2 * Math.sqrt(Math.max(CLASSES[s.cls].lum, 0.04));
    const out = [];
    let orbit = 1.3 + r() * 0.5;
    let capitalDone = false;
    for (let i = 0; i < n; i++) {
        const q = orbit / hz;
        let type;
        if (CLASSES[s.cls].lum < 0.1) type = pick(r, [['rocky', 3], ['ice', 2], ['lava', 1]]);
        else if (q < 0.6) type = pick(r, [['lava', 1], ['rocky', 1]]);
        else if (q < 1.45) type = pick(r, [['garden', 3], ['ocean', 2.5], ['desert', 3], ['rocky', 1.5]]);
        else if (q < 2.2) type = pick(r, [['ice', 5], ['rocky', 3], ['gas', 2]]);
        else type = pick(r, [['gas', 4.5], ['icegiant', 2.5], ['ice', 3]]);
        if (s.capital && !capitalDone && q >= 0.75 && q < 1.4) type = 'garden';
        const T = PTYPES[type];
        const km = T.km[0] + r() * (T.km[1] - T.km[0]);
        const habitable = type === 'garden' || type === 'ocean' || type === 'desert';
        let status = 'Uncharted', people = 0;
        if (s.owner !== null && habitable) {
            status = 'Colony';
            people = type === 'garden' ? 400 + r() * 8000 : type === 'ocean' ? 150 + r() * 3500 : 40 + r() * 1300;
            if (s.capital && !capitalDone && type === 'garden') { status = 'Capital world'; people = 12000 + r() * 6000; capitalDone = true; }
        } else if (s.owner !== null && r() < 0.45) { status = 'Outpost'; people = 0.2 + r() * 6; }
        else if (s.owner === null && r() < 0.15) status = 'Surveyed';
        const yields = T.y.map((v) => v * (0.6 + r() * 0.9) * (km > 15000 ? 1.4 : 1) * 1000);
        out.push({
            id: `${s.id}/p${i}`, i, name: `${s.name} ${ROMAN[i]}`, type, km, orbit, angle: r() * Math.PI * 2,
            temp: Math.round(288 / Math.sqrt(q) * (0.9 + r() * 0.2)), status, people,
            moons: type === 'gas' ? 2 + Math.floor(r() * 5) : type === 'icegiant' ? 1 + Math.floor(r() * 3)
                : habitable || type === 'rocky' ? Math.floor(r() * 2.4) : Math.floor(r() * 1.3),
            rings: (type === 'gas' && r() < 0.4) || (type === 'icegiant' && r() < 0.3),
            metal: yields[0], crystal: yields[1], volatiles: yields[2]
        });
        orbit += 1.0 + r() * 0.9 + (type === 'gas' ? 0.6 : 0);
    }
    // An asteroid belt in the widest gap, if there is a gap worth one.
    let belt = null;
    for (let i = 0; i + 1 < out.length; i++) {
        const gap = out[i + 1].orbit - out[i].orbit;
        if (gap > 1.55 && (belt === null || gap > belt.gap)) belt = {gap, r: (out[i].orbit + out[i + 1].orbit) / 2};
    }
    if (belt === null && out.length > 0 && r() < 0.5) belt = {gap: 1, r: out[out.length - 1].orbit + 0.9};
    return {planets: out, belt, hz};
}
for (const s of systems) Object.assign(s, makePlanets(s));
for (const s of systems) s.people = s.planets.reduce((a, p) => a + p.people, 0);

// ==== hyperlanes: shortest-first, no crossings, at most four per star, then join the pieces ===
const lanes = [];
const deg = new Map(systems.map((s) => [s.id, 0]));
const cross = (p1, p2, p3, p4) => {
    const d = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    return d(p1, p2, p3) * d(p1, p2, p4) < 0 && d(p3, p4, p1) * d(p3, p4, p2) < 0;
};
const addLane = (a, b, extra = {}) => {
    const lane = {id: `L${lanes.length}`, a: a.id, b: b.id, len: Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z), trade: 0, ...extra};
    lanes.push(lane);
    deg.set(a.id, deg.get(a.id) + 1);
    deg.set(b.id, deg.get(b.id) + 1);
    return lane;
};
const cand = [];
for (let i = 0; i < systems.length; i++) {
    for (let j = i + 1; j < systems.length; j++) {
        const d = Math.hypot(systems[i].x - systems[j].x, systems[i].y - systems[j].y);
        if (d < 5600) cand.push([d, systems[i], systems[j]]);
    }
}
cand.sort((p, q) => p[0] - q[0]);
for (const [, a, b] of cand) {
    if (a.kind === 'gate' || b.kind === 'gate' ? deg.get(a.id) >= 2 || deg.get(b.id) >= 2 : deg.get(a.id) >= 4 || deg.get(b.id) >= 4) continue;
    if (lanes.some((l) => l.a !== a.id && l.a !== b.id && l.b !== a.id && l.b !== b.id
        && cross(a, b, sysById.get(l.a), sysById.get(l.b)))) continue;
    addLane(a, b);
}
const parent = new Map(systems.map((s) => [s.id, s.id]));
const root = (id) => { while (parent.get(id) !== id) { parent.set(id, parent.get(parent.get(id))); id = parent.get(id); } return id; };
for (const l of lanes) parent.set(root(l.a), root(l.b));
for (;;) {
    const main = root(systems[0].id);
    let best = null;
    for (const a of systems) {
        if (root(a.id) !== main) continue;
        for (const b of systems) {
            if (root(b.id) === main) continue;
            const d = Math.hypot(a.x - b.x, a.y - b.y);
            if (best === null || d < best.d) best = {a, b, d};
        }
    }
    if (best === null) break;
    addLane(best.a, best.b, {long: true});
    parent.set(root(best.b.id), main);
}
addLane(gateA, gateB, {gate: true, len: 900});
for (const l of lanes) {
    const fa = sysById.get(l.a).owner, fb = sysById.get(l.b).owner;
    l.faction = fa !== null && fa === fb ? fa : null;
    l.border = fa !== null && fb !== null && fa !== fb;
}
const laneById = new Map(lanes.map((l) => [l.id, l]));
const adj = new Map(systems.map((s) => [s.id, []]));
for (const l of lanes) { adj.get(l.a).push([l.b, l]); adj.get(l.b).push([l.a, l]); }

function shortest(from, to) {
    const dist = new Map([[from, 0]]), prev = new Map(), done = new Set();
    for (;;) {
        let u = null, du = Infinity;
        for (const [id, d] of dist) if (!done.has(id) && d < du) { u = id; du = d; }
        if (u === null || u === to) break;
        done.add(u);
        for (const [v, l] of adj.get(u)) {
            const nd = du + l.len;
            if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, [u, l]); }
        }
    }
    if (!dist.has(to)) return null;
    const ids = [to], legs = [];
    for (let at = to; at !== from;) { const [p, l] = prev.get(at); legs.unshift(l); ids.unshift(p); at = p; }
    return {ids, legs, dist: dist.get(to)};
}
// Trade: every capital to every other — the lanes they share carry the most.
for (let i = 0; i < FACTIONS.length; i++) {
    for (let j = i + 1; j < FACTIONS.length; j++) {
        const path = shortest(FACTIONS[i].sid, FACTIONS[j].sid);
        if (path) for (const l of path.legs) l.trade++;
    }
}
const maxTrade = Math.max(...lanes.map((l) => l.trade));

// ==== territory: influence discs on a grid, fill texture + marching-squares borders ===========
const G = 240, STEP = 2 * E / G, GN = G + 1;
const best1 = new Float32Array(GN * GN).fill(-3000), best2 = new Float32Array(GN * GN).fill(-3000);
const own1 = new Int8Array(GN * GN).fill(-1);
const score = FACTIONS.map(() => new Float32Array(GN * GN).fill(-3000));
systems.forEach((s) => {
    if (s.owner === null) return;
    const fi = FACTIONS.indexOf(FAC[s.owner]);
    const reach = s.capital ? 6200 : 3100 + s.planets.length * 170 + (s.contested ? -500 : 0);
    const i0 = Math.max(0, Math.floor((s.x - reach - 3000 + E) / STEP)), i1 = Math.min(G, Math.ceil((s.x + reach + 3000 + E) / STEP));
    const j0 = Math.max(0, Math.floor((s.y - reach - 3000 + E) / STEP)), j1 = Math.min(G, Math.ceil((s.y + reach + 3000 + E) / STEP));
    const sc = score[fi];
    for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
            const v = reach - Math.hypot(-E + i * STEP - s.x, -E + j * STEP - s.y);
            const k = j * GN + i;
            if (v > sc[k]) sc[k] = v;
        }
    }
});
for (let k = 0; k < GN * GN; k++) {
    for (let f = 0; f < FACTIONS.length; f++) {
        const v = score[f][k];
        if (v > best1[k]) { best2[k] = best1[k]; best1[k] = v; own1[k] = f; } else if (v > best2[k]) best2[k] = v;
    }
    if (best1[k] <= 0) own1[k] = -1;
}
const territory = document.createElement('canvas');
territory.width = territory.height = GN;
{
    const tctx = territory.getContext('2d');
    const img = tctx.createImageData(GN, GN);
    const rgb = FACTIONS.map((f) => [1, 3, 5].map((o) => parseInt(f.color.slice(o, o + 2), 16)));
    for (let k = 0; k < GN * GN; k++) {
        if (own1[k] < 0) continue;
        const [r, g, b] = rgb[own1[k]];
        const edge = Math.min(1, best1[k] / 900);   // fade in from the border
        img.data.set([r, g, b, Math.round(28 + 34 * edge)], k * 4);
    }
    tctx.putImageData(img, 0, 0);
}
const borders = FACTIONS.map((f, fi) => {
    const g = (k) => score[fi][k] - Math.max(0, own1[k] === fi ? best2[k] : best1[k]);
    const seg = [];
    const T = [null, [[3, 2]], [[2, 1]], [[3, 1]], [[0, 1]], [[3, 0], [2, 1]], [[0, 2]], [[3, 0]], [[3, 0]], [[0, 2]], [[0, 1], [3, 2]], [[0, 1]], [[3, 1]], [[2, 1]], [[3, 2]], null];
    for (let j = 0; j < G; j++) {
        for (let i = 0; i < G; i++) {
            const v0 = g(j * GN + i), v1 = g(j * GN + i + 1), v2 = g((j + 1) * GN + i + 1), v3 = g((j + 1) * GN + i);
            const c = (v0 > 0 ? 8 : 0) | (v1 > 0 ? 4 : 0) | (v2 > 0 ? 2 : 0) | (v3 > 0 ? 1 : 0);
            if (T[c] === null) continue;
            const x0 = -E + i * STEP, y0 = -E + j * STEP;
            const pt = (edge) => {
                const lerp = (a, b) => a / (a - b);
                if (edge === 0) return [x0 + lerp(v0, v1) * STEP, y0];
                if (edge === 1) return [x0 + STEP, y0 + lerp(v1, v2) * STEP];
                if (edge === 2) return [x0 + lerp(v3, v2) * STEP, y0 + STEP];
                return [x0, y0 + lerp(v0, v3) * STEP];
            };
            for (const [ea, eb] of T[c]) seg.push(...pt(ea), ...pt(eb));
        }
    }
    return new Float32Array(seg);
});
// Stats and where to print each power's name.
let discCells = 0;
const cells = FACTIONS.map(() => ({n: 0, x: 0, y: 0}));
for (let j = 0; j <= G; j++) {
    for (let i = 0; i <= G; i++) {
        const x = -E + i * STEP, y = -E + j * STEP;
        if (x * x + y * y < R * R) discCells++;
        const o = own1[j * GN + i];
        if (o >= 0) { cells[o].n++; cells[o].x += x; cells[o].y += y; }
    }
}
const ownerAt = (x, y) => {
    const i = Math.round((x + E) / STEP), j = Math.round((y + E) / STEP);
    return i < 0 || j < 0 || i > G || j > G ? -1 : own1[j * GN + i];
};
FACTIONS.forEach((f, fi) => {
    const c = cells[fi];
    f.share = c.n / discCells;
    f.lx = c.n ? c.x / c.n : f.x; f.ly = c.n ? c.y / c.n : f.y;
    // border points of the capital's own piece (flood fill from its cell): the name floats above them
    const piece = new Uint8Array(GN * GN);
    const start = Math.round((f.y + E) / STEP) * GN + Math.round((f.x + E) / STEP);
    const stack = own1[start] === fi ? [start] : [];
    if (stack.length) piece[start] = 1;
    while (stack.length) {
        const k = stack.pop(), i = k % GN, j = (k - i) / GN;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const ni = i + di, nj = j + dj, nk = nj * GN + ni;
            if (ni < 0 || nj < 0 || ni > G || nj > G || piece[nk] || own1[nk] !== fi) continue;
            piece[nk] = 1;
            stack.push(nk);
        }
    }
    const seg = borders[fi], near = [];
    for (let i = 0; i < seg.length; i += 4) {
        const ci = Math.floor(((seg[i] + seg[i + 2]) / 2 + E) / STEP), cj = Math.floor(((seg[i + 1] + seg[i + 3]) / 2 + E) / STEP);
        const k = cj * GN + ci;
        if (piece[k] || piece[k + 1] || piece[k + GN] || piece[k + GN + 1]) near.push(seg[i], seg[i + 1]);
    }
    f.rim = new Float32Array(near);
    const mine = systems.filter((s) => s.owner === f.id);
    f.systems = mine.length;
    f.planets = mine.reduce((a, s) => a + s.planets.length, 0);
    f.people = mine.reduce((a, s) => a + s.people, 0);
});

// ==== painted galaxies (once each, into textures covering [-E, E] at Veyra's scale) ===========
function sprite(rgb, soft = 0.35) {
    const s = document.createElement('canvas');
    s.width = s.height = 64;
    const q = s.getContext('2d');
    const gr = q.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, `rgba(${rgb},1)`); gr.addColorStop(0.4, `rgba(${rgb},${soft})`); gr.addColorStop(1, `rgba(${rgb},0)`);
    q.fillStyle = gr; q.fillRect(0, 0, 64, 64);
    return s;
}
const PALETTES = {
    classic: {warm: '255,212,165', white: '205,218,255', blue: '130,165,255', hii: ['255,90,170', '185,110,255', '90,220,205'],
        tints: ['255,240,220', '255,214,170', '210,225,255', '170,195,255', '255,190,150'], core: '255,220,170'},
    ember: {warm: '255,180,120', white: '255,215,180', blue: '255,170,140', hii: ['255,110,90', '255,150,80', '255,90,140'],
        tints: ['255,225,190', '255,190,140', '255,210,170', '255,160,120', '255,240,210'], core: '255,200,140'},
    ice: {warm: '220,230,255', white: '200,225,255', blue: '110,170,255', hii: ['120,200,255', '90,230,220', '170,140,255'],
        tints: ['220,235,255', '180,210,255', '150,190,255', '235,240,255', '200,220,255'], core: '220,235,255'},
    gold: {warm: '255,214,150', white: '255,236,200', blue: '255,220,170', hii: ['255,200,140'],
        tints: ['255,230,190', '255,214,160', '255,240,215', '255,200,150', '250,225,190'], core: '255,225,170'}
};
/**
 * spec: {size (px), seed, kind: 'spiral' | 'elliptical' | 'irregular' | 'lens', arms, wind, r0, bar (angle or null),
 * palette, density (1 = Veyra), ratio (elliptical squash)}. Lengths are in Veyra light years; the texture maps
 * [-E, E]², so a galaxy drawn at another size is just scaled.
 */
function paintGalaxy(spec) {
    const N = spec.size, K = N / (2 * E), dens = spec.density ?? 1;
    const pal = PALETTES[spec.palette ?? 'classic'];
    const arms = spec.arms ?? [], wind = spec.wind ?? WIND, r0 = spec.r0 ?? R0, bar = spec.bar ?? null;
    const c = document.createElement('canvas');
    c.width = c.height = N;
    const g = c.getContext('2d');
    const pr = mulberry(spec.seed);
    const X = (x) => (x + E) * K;
    const blob = (spr, x, y, ly, alpha) => { const d = Math.max(1.5, ly * K * 2); g.globalAlpha = alpha; g.drawImage(spr, X(x) - d / 2, X(y) - d / 2, d, d); };
    const aAngle = (r, arm) => arm.t0 + wind * Math.log(Math.max(r, r0) / r0);
    const aPoint = (r, arm, spread) => {
        const a = aAngle(r, arm) + gauss(pr) * spread;
        const rr = r + gauss(pr) * (500 + r * 0.045);
        return [Math.cos(a) * rr, Math.sin(a) * rr];
    };
    const armPick = () => pick(pr, arms.map((a) => [a, a.w]));
    const radial = (stops, radius, sx = 1, sy = 1, rot = 0) => {
        g.save();
        g.translate(N / 2, N / 2); g.rotate(rot); g.scale(sx, sy);
        const gr = g.createRadialGradient(0, 0, 0, 0, 0, radius * K);
        for (const [o, col] of stops) gr.addColorStop(o, col);
        g.fillStyle = gr; g.fillRect(-radius * K, -radius * K, radius * K * 2, radius * K * 2);
        g.restore();
    };
    const warm = sprite(pal.warm), white = sprite(pal.white), blue = sprite(pal.blue), dark = sprite('3,3,8', 0.6);
    const hii = pal.hii.map((rgb) => sprite(rgb, 0.45));
    const star = (x, y, rgb, a, sz) => { g.fillStyle = `rgba(${rgb},${a})`; g.fillRect(X(x), X(y), sz, sz); };
    const px = Math.max(0.8, Math.min(1.1, N / 2048 * 1.1));
    g.globalCompositeOperation = 'lighter';

    if (spec.kind === 'elliptical') {
        // smooth light, no dust, old yellow stars
        radial([[0, `rgba(${pal.core},0.95)`], [0.06, `rgba(${pal.core},0.55)`], [0.25, `rgba(${pal.warm},0.2)`], [0.6, `rgba(${pal.warm},0.05)`], [1, 'rgba(0,0,0,0)']], R);
        for (let i = 0; i < 9000 * dens; i++) {
            const r = Math.abs(gauss(pr)) * 15000 * (pr() < 0.2 ? 2 : 1), a = pr() * Math.PI * 2;
            star(Math.cos(a) * r, Math.sin(a) * r, pal.tints[Math.floor(pr() * 2)], 0.2 + pr() * 0.5, px);
        }
        return c;
    }
    if (spec.kind === 'irregular') {
        // a few lumpy star clouds with bright young regions
        const clumps = Array.from({length: 5 + Math.floor(pr() * 4)}, () => ({x: gauss(pr) * 14000, y: gauss(pr) * 10000, r: 5000 + pr() * 9000}));
        for (const cl of clumps) {
            for (let i = 0; i < 260 * dens; i++) blob(pr() < 0.5 ? white : blue, cl.x + gauss(pr) * cl.r, cl.y + gauss(pr) * cl.r * 0.8, 2000 + pr() * 3000, 0.06);
            for (let i = 0; i < 1400 * dens; i++) star(cl.x + gauss(pr) * cl.r, cl.y + gauss(pr) * cl.r, pal.tints[2 + Math.floor(pr() * 3)], 0.3 + pr() * 0.6, px);
            for (let i = 0; i < 6; i++) blob(hii[Math.floor(pr() * hii.length)], cl.x + gauss(pr) * cl.r * 0.7, cl.y + gauss(pr) * cl.r * 0.7, 1500 + pr() * 2500, 0.25);
        }
        return c;
    }

    radial([[0, `rgba(${pal.warm},0.55)`], [0.08, `rgba(${pal.warm},0.28)`], [0.3, `rgba(${pal.blue},0.10)`], [0.7, `rgba(${pal.blue},0.04)`], [1, 'rgba(0,0,0,0)']], R * 1.12);
    if (arms.length) {
        for (let i = 0; i < 7500 * dens; i++) {
            const arm = armPick();
            const r = r0 + (R - r0) * Math.pow(pr(), 1.1);
            const [x, y] = aPoint(r, arm, 0.2);
            const spr = r < 11000 ? warm : pr() < 0.5 ? white : blue;
            blob(spr, x, y, 700 + pr() * 1700, (0.05 + pr() * 0.05) * arm.w * (r < 9000 ? 1.3 : 1));
        }
    }
    for (let i = 0; i < (spec.kind === 'lens' ? 4000 : 1800) * dens; i++) {
        const a = pr() * Math.PI * 2, r = -Math.log(1 - pr() * 0.97) * (spec.kind === 'lens' ? 11000 : 13000);
        blob(pr() < (spec.kind === 'lens' ? 0.8 : 0.4) ? warm : blue, Math.cos(a) * r, Math.sin(a) * r, 1500 + pr() * 2500, 0.025);
    }
    if (spec.kind === 'lens') {
        // a dusty ring instead of arms
        g.globalCompositeOperation = 'source-over';
        for (let i = 0; i < 900 * dens; i++) { const a = pr() * Math.PI * 2, r = 26000 + gauss(pr) * 1800; blob(dark, Math.cos(a) * r, Math.sin(a) * r, 900 + pr() * 900, 0.18); }
        g.globalCompositeOperation = 'lighter';
    } else {
        g.globalCompositeOperation = 'source-over';
        for (let i = 0; i < 3200 * dens; i++) {
            const arm = arms[pr() < 0.75 ? Math.floor(pr() * Math.min(2, arms.length)) : Math.floor(pr() * arms.length)];
            const r = 5000 + 40000 * Math.pow(pr(), 1.2);
            const a = aAngle(r, arm) - 0.13 + gauss(pr) * 0.05;
            blob(dark, Math.cos(a) * r, Math.sin(a) * r, 500 + pr() * 900, 0.16 * arm.w * clamp((r - 5000) / 7000, 0.3, 1));
        }
        g.globalCompositeOperation = 'lighter';
    }
    for (let i = 0; i < 65000 * dens; i++) {
        let x, y;
        const k = pr();
        if (k < 0.62 && arms.length) {
            [x, y] = aPoint(r0 + (R - r0) * Math.pow(pr(), 1.05), armPick(), 0.12);
        } else if (k < 0.85) {
            const a = pr() * Math.PI * 2, r = -Math.log(1 - pr() * 0.98) * 14000;
            x = Math.cos(a) * r; y = Math.sin(a) * r;
        } else {
            const ba = bar ?? 0, bx = gauss(pr) * (bar === null ? 2600 : 4400), by = gauss(pr) * (bar === null ? 2600 : 1800);
            x = bx * Math.cos(ba) - by * Math.sin(ba); y = bx * Math.sin(ba) + by * Math.cos(ba);
        }
        const rr = Math.hypot(x, y);
        star(x, y, pal.tints[rr < 9000 ? (pr() < 0.6 ? 1 : 0) : Math.floor(pr() * pal.tints.length)], 0.25 + pr() * 0.6, pr() < 0.04 ? px * 1.8 : px);
    }
    if (arms.length) {
        for (let i = 0; i < 190 * dens; i++) {
            const [x, y] = aPoint(9000 + 38000 * pr(), armPick(), 0.09);
            blob(hii[pr() < 0.6 ? 0 : Math.floor(pr() * hii.length)], x, y, 500 + pr() * 1400, 0.16 + pr() * 0.2);
            blob(white, x, y, 160 + pr() * 200, 0.5);
        }
    }
    if (bar !== null) radial([[0, `rgba(${pal.core},0.5)`], [0.5, `rgba(${pal.core},0.16)`], [1, 'rgba(0,0,0,0)']], 9000, 1, 0.4, bar);
    radial([[0, 'rgba(255,248,230,0.85)'], [0.25, `rgba(${pal.core},0.45)`], [1, 'rgba(0,0,0,0)']], spec.kind === 'lens' ? 6500 : 4200);
    return c;
}
const ARMS2 = (t0) => [{t0, w: 1}, {t0: t0 + Math.PI, w: 1}];
const TEXTURES = {
    veyra: paintGalaxy({size: 2048, seed: 77, kind: 'spiral', arms: ARMS, bar: BAR}),
    halden: paintGalaxy({size: 1024, seed: 11, kind: 'spiral', arms: ARMS2(0.3), wind: 2.4, r0: 2600, density: 0.6}),
    ember: paintGalaxy({size: 512, seed: 12, kind: 'spiral', arms: [{t0: 0, w: 1}, {t0: 2.1, w: 1}, {t0: 4.2, w: 0.8}], wind: 3.6, palette: 'ember', density: 0.35}),
    tessel: paintGalaxy({size: 512, seed: 13, kind: 'spiral', arms: ARMS2(1), wind: 2.0, r0: 6000, bar: 1, palette: 'ice', density: 0.35}),
    lens: paintGalaxy({size: 512, seed: 14, kind: 'lens', palette: 'gold', density: 0.35}),
    elliptical: paintGalaxy({size: 512, seed: 15, kind: 'elliptical', palette: 'gold'}),
    dwarfE: paintGalaxy({size: 128, seed: 16, kind: 'elliptical', palette: 'gold', density: 0.2}),
    wispA: paintGalaxy({size: 256, seed: 17, kind: 'irregular', palette: 'ice', density: 0.5}),
    wispB: paintGalaxy({size: 256, seed: 18, kind: 'irregular', density: 0.5})
};

// Crisp stars for close-ups and a fixed far background.
const fieldStars = [];
{
    const fr = mulberry(5);
    for (let i = 0; i < 6000; i++) {
        const arm = pick(fr, ARMS.map((a) => [a, a.w]));
        const [x, y] = fr() < 0.75 ? armPoint(R0 + (R - R0) * fr(), arm, 0.14, fr) : [(fr() - 0.5) * 90000, (fr() - 0.5) * 90000];
        if (x * x + y * y > R * R * 1.05) continue;
        fieldStars.push({x, y, c: Math.floor(fr() * 3), a: 0.35 + fr() * 0.6});
    }
}
const skyStars = Array.from({length: 520}, (_, i) => { const r = mulberry(1000 + i); return {u: r(), v: r(), a: 0.15 + r() * 0.5, s: r() < 0.08 ? 1.6 : 1}; });

// ==== the galaxy group around Veyra (invented); Veyra sits at the origin, so its map IS the group's plane =====
const GROUP = {name: 'Halden Group', x: 310000, y: -250000};
const GTYPES = {
    spiral: {name: 'Spiral', color: '#9fb8ff'}, barred: {name: 'Barred spiral', color: '#b5c4ff'},
    elliptical: {name: 'Giant elliptical', color: '#ffd29a'}, lens: {name: 'Lenticular', color: '#eadcc0'},
    irregular: {name: 'Irregular', color: '#8fe0ff'}, dwarfE: {name: 'Dwarf elliptical', color: '#d8c8a8'},
    dwarfI: {name: 'Dwarf irregular', color: '#9fd8e8'}
};
const GALAXIES = [
    {name: 'Veyra Spiral', type: 'barred', tex: 'veyra', x: 0, y: 0, z: 0, size: R, rot: 0, incl: 0, az: 0, stars: 310, vel: 0, home: true, major: true,
        note: 'Home. The only galaxy of the group with a full survey: six powers, 236 charted systems.'},
    {name: 'Lesser Wisp', type: 'irregular', tex: 'wispA', x: 90000, y: 57000, z: -24000, size: 9000, rot: 0.6, incl: 0.5, az: 1, stars: 1.6, vel: -42,
        note: 'Satellite cloud, stretched by Veyra’s pull. Rich in young blue stars.'},
    {name: 'Greater Wisp', type: 'irregular', tex: 'wispB', x: -75000, y: 111000, z: 18000, size: 14000, rot: 2.1, incl: 0.8, az: -0.4, stars: 7.4, vel: 61,
        note: 'The bigger satellite; one long-range probe passed it in the last century.'},
    {name: 'Corvane', type: 'elliptical', tex: 'elliptical', x: 558000, y: -324000, z: 72000, size: 120000, rot: 0.5, ratio: 0.68, stars: 2900, vel: 214, major: true,
        note: 'The giant at the heart of the group, grown from swallowed neighbours. Old, gold, quiet.'},
    {name: 'Halden Spiral', type: 'spiral', tex: 'halden', x: 288000, y: -600000, z: -90000, size: 85000, rot: 1.2, incl: 0.85, az: 0.5, stars: 640, vel: -118, major: true,
        note: 'Grand-design spiral the group is named after; two clean arms, seen half edge-on.'},
    {name: 'Ember Wheel', type: 'spiral', tex: 'ember', x: 828000, y: -96000, z: 156000, size: 45000, rot: 0.2, incl: 0.4, az: 2.2, stars: 120, vel: 305, major: true,
        note: 'Three-armed, star formation running hot; the reddest light in the group.'},
    {name: 'Oriel Lens', type: 'lens', tex: 'lens', x: 708000, y: -636000, z: -48000, size: 36000, rot: 0, incl: 1.15, az: -0.8, stars: 95, vel: 188, major: true,
        note: 'Lenticular: a disc that used up its gas. A dark dust ring circles the bulge.'},
    {name: 'Tessel Bar', type: 'barred', tex: 'tessel', x: -228000, y: -366000, z: 54000, size: 40000, rot: 2.6, incl: 0.6, az: 1.4, stars: 82, vel: -76, major: true,
        note: 'Blue barred spiral on the near edge of the group, falling towards Veyra.'}
];
{
    const gr = mulberry(2026);
    const around = [[558000, -324000, 170000, 7], [288000, -600000, 120000, 4], [360000, -180000, 560000, 9]];
    for (const [cx, cy, spread, n] of around) {
        for (let i = 0; i < n; i++) {
            const ell = gr() < 0.55;
            const a = gr() * Math.PI * 2, r = spread * (0.35 + gr() * 0.65);
            GALAXIES.push({name: `${makeName().split(' ')[0]} Dwarf`, type: ell ? 'dwarfE' : 'dwarfI', tex: ell ? 'dwarfE' : (gr() < 0.5 ? 'wispA' : 'wispB'),
                x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r * 0.8, z: gauss(gr) * 100000, size: 8000 + gr() * 10000,
                rot: gr() * 6.3, incl: gr() * 1.2, az: gr() * 6.3, ratio: 0.6 + gr() * 0.35, stars: Math.round((0.2 + gr() * 4) * 10) / 10,
                vel: Math.round(gauss(gr) * 160), note: ell ? 'Small, old and gas-poor.' : 'Small and ragged; still forming stars.'});
        }
    }
    GALAXIES.forEach((g, i) => {
        g.id = `G-${i}`;
        g.dist = Math.hypot(g.x, g.y, g.z);
        g.billboard = g.tex === 'elliptical' || g.tex === 'dwarfE';
        // disc basis: turn in its own plane, tilt about x, then turn about the group's up axis
        const cr = Math.cos(g.rot ?? 0), sr = Math.sin(g.rot ?? 0), ci = Math.cos(g.incl ?? 0), si = Math.sin(g.incl ?? 0), ca = Math.cos(g.az ?? 0), sa = Math.sin(g.az ?? 0);
        const tilt = ([x, y]) => [x, y * ci, y * si];
        const turn = ([x, y, z]) => [x * ca - y * sa, x * sa + y * ca, z];
        g.u = turn(tilt([cr, sr]));
        g.v = turn(tilt([-sr, cr]));
    });
}
const galById = new Map(GALAXIES.map((g) => [g.id, g]));
GROUP.r = Math.max(...GALAXIES.map((g) => Math.hypot(g.x - GROUP.x, g.y - GROUP.y))) + 160000;
const farGalaxies = Array.from({length: 180}, (_, i) => {
    const r = mulberry(5000 + i);
    return {u: r(), v: r(), rx: 0.6 + r() * 2.4, ry: 0.4 + r() * 1.2, rot: r() * 3.14, a: 0.12 + r() * 0.35, warm: r() < 0.5};
});
const mly = (ly) => ly >= 1e6 ? `${(ly / 1e6).toFixed(2)} Mly` : `${num(ly / 1000)} kly`;

// ==== camera: orthographic tilt, so the whole plane maps through one affine transform =========
const el = document.getElementById('graph');
let W = el.clientWidth, H = el.clientHeight;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const HOMES = {
    galaxy: {cx: 0, cy: 2500, yaw: -0.3, pitch: 0.9, zoom: 1},
    universe: {cx: 290000, cy: -260000, yaw: -0.3, pitch: 0.9, zoom: 0.056},
    system: {cx: 0, cy: 0, yaw: 0.25, pitch: 1.0, zoom: 1}
};
const START = window.ATLAS_START === 'universe' ? HOMES.universe : HOMES.galaxy;
const cams = {galaxy: {cur: {...START}, tgt: {...START}}, system: {cur: {...HOMES.system}, tgt: {...HOMES.system}}};
let mode = 'galaxy';
let anchor = null;
let T = null;
const wide = () => W > 760;
const panelOpen = () => !document.getElementById('panel').hidden;
const DEG = Math.PI / 180;
const lens = new Camera3D({}, {projection: 'orthographic'});
function computeT() {
    const c = cams[mode].cur;
    const cY = Math.cos(c.yaw), sY = Math.sin(c.yaw), cP = Math.cos(c.pitch), sP = Math.sin(c.pitch);
    const availW = wide() && panelOpen() ? W - 340 : W;
    const extent = mode === 'galaxy' ? R : sysView.rmax;
    const s = Math.min(availW / (2.15 * extent), (wide() ? H : H * 0.6) / (1.3 * extent)) * c.zoom;
    const ox = availW / 2 + (wide() ? 0 : 0), oy = wide() ? H / 2 + 10 : H * 0.34;
    // An orthographic Camera3D (z up) gives the floor's affine map; the atlas keeps y pointing down the screen, so
    // its y is the camera's −y, and its pitch counts from straight down (camera pitch = 90° − tilt).
    lens.setViewport(Math.max(1, W), Math.max(1, H), {cx: ox, cy: oy, focal: 1000});
    lens.setState({yaw: c.yaw / DEG, pitch: 90 - c.pitch / DEG, distance: 1000 / s, tx: c.cx, ty: -c.cy, tz: 0});
    const [a, b, cc, d, e, f] = lens.frame().affine([0, 0, 0], [1, 0, 0], [0, -1, 0]);
    // 0 = inside Veyra's map, 1 = out in the group: zoomed far out, or panned away from Veyra
    const u = mode !== 'galaxy' ? 0 : Math.max(clamp(Math.log(c.zoom / 0.5) / Math.log(0.15 / 0.5), 0, 1),
        clamp((Math.hypot(c.cx, c.cy) - 90000) / 60000, 0, 1));
    T = {a, b, c: cc, d, e, f, s, cP, sP, cY, sY, ox, oy, zoom: c.zoom, yaw: c.yaw, u};
}
const P = (x, y, z = 0) => ({x: T.a * x + T.c * y + T.e, y: T.b * x + T.d * y + T.f - z * T.sP * T.s});
const unproject = (X, Y) => {
    const det = T.a * T.d - T.b * T.c, dx = X - T.e, dy = Y - T.f;
    return {x: (T.d * dx - T.c * dy) / det, y: (-T.b * dx + T.a * dy) / det};
};
const ZOOM = {galaxy: [0.014, 16], system: [0.45, 6]};
const UNIVERSE = 1700000;   // pan limit
function fly(x, y, zoom) {
    const t = cams[mode].tgt;
    t.cx = x; t.cy = y;
    if (zoom !== undefined) t.zoom = clamp(zoom, ...ZOOM[mode]);
    anchor = null;
}
function resetView() { Object.assign(cams[mode].tgt, mode === 'galaxy' && zone ? HOMES.universe : HOMES[mode]); anchor = null; }

// ==== system view state ======================================================================
let sysView = {rmax: 1};
let simT = 0, orbitSpeed = 1;
function buildSysView(s) {
    const last = s.planets.length ? s.planets[s.planets.length - 1].orbit : 2;
    const br = mulberry(hash(s.id) + 3);
    const belt = s.belt ? Array.from({length: 520}, () => ({r: s.belt.r + gauss(br) * 0.16, a: br() * Math.PI * 2, s: br() < 0.1 ? 1.6 : 1, l: 0.3 + br() * 0.5})) : [];
    return {s, rmax: Math.max(last, s.belt ? s.belt.r : 0) + 1.2, belt};
}
const planetPos = (p) => {
    const w = 0.55 / Math.pow(p.orbit, 1.5);
    const a = p.angle + simT * w;
    return {x: Math.cos(a) * p.orbit, y: Math.sin(a) * p.orbit};
};
const planetRadius = (p) => 2.4 + Math.sqrt(p.km / 1000) * 0.95;

// ==== state ==================================================================================
const layers = {territory: true, lanes: true, trade: true, grid: true, labels: true, drift: false};
let selected = null, hovered = null, focusFaction = null, selPlanet = null, hoverPlanet = null;
let zone = START === HOMES.universe;   // true while the group view is up
let selGalaxy = null;
let route = null;   // {ids, legs, dist, laneSet, nodeSet, progress, flying, pts, cum}
let origin = HOME;
const sysHomeLabel = new Set(FACTIONS.map((f) => f.sid).concat([gateA.id, gateB.id]));

// ==== NGraph =================================================================================
const SPEED = 2600;   // light years per cycle
const STARDATE = 48211.4;
const mix = (hex, t) => {   // towards white
    const n = parseInt(hex.slice(1), 16), c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (255 - v) * t));
    return `rgb(${c.join(',')})`;
};
const graph = new NGraph(el, {
    theme: {...Theme.dark, background: '#03040a'},
    layoutMode: 'static', panZoom: false, draggable: false, grid: false, lasso: false,
    showLabels: true, detailPanel: false, tooltip: false, edgeTooltip: false, labelCollision: true,
    styleNode: (n) => mode !== 'galaxy' ? stylePlanet(n) : n.id.startsWith('G-') ? styleGalaxy(n) : styleSystem(n),
    styleEdge: (e) => styleLane(e)
});

function styleSystem(n) {
    const s = sysById.get(n.id);
    if (!s) return {};
    const zf = clamp(Math.sqrt(T.zoom), 1, 2.8);
    const fac = s.owner ? FAC[s.owner] : null;
    const onRoute = route !== null && route.nodeSet.has(s.id);
    const dim = focusFaction !== null && s.owner !== focusFaction && !onRoute ? 0.22 : 1;
    const special = s.capital || s.kind === 'gate';
    const showLabel = layers.labels && (special || s.id === selected || s.id === hovered || onRoute
        || T.zoom >= 2.4 || (T.zoom >= 1.6 && (s.planets.length >= 6 || s.kind !== 'star')));
    const c = CLASSES[s.cls];
    return {
        color: s.kind === 'remnant' && s.cls === 'BH' ? '#120a06' : c.color,
        radius: (s.capital ? 4.4 : s.kind === 'gate' ? 3.8 : 1.5 + c.size * 1.3) * zf,
        opacity: dim * clamp(1 - T.u * 2, 0, 1),
        ring: s.cls === 'BH' ? {color: '#ff9a52', width: 1.6, gap: 0, opacity: 0.9}
            : s.kind === 'gate' ? {color: '#e3b8ff', width: 1.4, gap: 2, opacity: 0.9}
                : fac ? {color: fac.color, width: s.capital ? 1.8 : 1.1, gap: s.capital ? 2 : 1.2, opacity: 0.95} : null,
        glow: s.capital ? 10 : s.kind === 'gate' ? 12 : s.cls === 'O' || s.cls === 'B' ? 5 : 0,
        label: showLabel ? s.name : '',
        labelColor: onRoute ? '#ffe2a8' : fac ? mix(fac.color, 0.45) : s.kind === 'gate' ? '#e9ccff' : '#9aa6b8',
        labelSize: s.capital ? 12.5 : 10.5,
        labelPosition: 'right',
        labelBackground: null
    };
}
function stylePlanet(n) {
    const s = sysView.s;
    const zf = clamp(Math.sqrt(T.zoom), 0.8, 2.4);
    if (n.id === 'star') {
        const c = CLASSES[s.cls];
        return {color: s.cls === 'BH' ? '#050302' : c.color, radius: (s.cls === 'BH' ? 9 : 11 + c.size * 5) * zf,
            glow: s.cls === 'BH' ? 0 : 26, label: layers.labels ? s.name : '', labelColor: '#e9eef5', labelSize: 13,
            ring: s.cls === 'BH' ? {color: '#ff9a52', width: 2.4, gap: 1} : null};
    }
    const p = s.planets[+n.id.slice(1)];
    const on = n.id === selPlanet || n.id === hoverPlanet;
    return {
        color: PTYPES[p.type].c[0], radius: planetRadius(p) * zf,
        ring: on ? {color: '#e8f1ff', width: 1.4, gap: 3} : p.status === 'Capital world' || p.status === 'Colony'
            ? {color: FAC[s.owner].color, width: 1, gap: 2.5, opacity: 0.8} : null,
        label: layers.labels ? p.name : '', labelColor: on ? '#ffffff' : '#aeb8c8', labelSize: 10.5, labelPosition: 'below'
    };
}
function styleLane(e) {
    const l = laneById.get(e.id);
    if (!l) return {};
    const fade = clamp(1 - T.u * 2, 0, 1);
    if (route !== null && route.laneSet.has(l.id)) return {color: '#ffd27a', width: 2.4, opacity: fade, glow: 6, dash: null};
    if (!layers.lanes) return {opacity: 0};
    const a = sysById.get(l.a), b = sysById.get(l.b);
    const dim = focusFaction !== null && a.owner !== focusFaction && b.owner !== focusFaction ? 0.25 : 1;
    const trade = layers.trade && l.trade > 0;
    const color = l.gate ? '#d59cff' : l.faction ? FAC[l.faction].color : l.border ? '#e0e6f0' : '#7d8aa6';
    return {
        color, dash: l.gate ? [2, 6] : l.border ? [3, 4] : l.long ? [8, 5] : null,
        width: (trade ? 0.9 + 1.3 * l.trade / maxTrade : 0.85) * clamp(Math.sqrt(T.zoom), 1, 1.8),
        opacity: fade * dim * (l.gate ? 0.8 : trade ? 0.8 : l.faction ? 0.55 : 0.45),
        glow: trade ? 2.5 : l.gate ? 5 : 0
    };
}

const galaxyNodes = () => [...systems.map((s) => ({id: s.id, label: s.name, shape: 'dot', x: 0, y: 0})),
    ...GALAXIES.map((g) => ({id: g.id, label: g.name, shape: 'dot', x: 0, y: 0}))];
/** Systems inside Veyra or galaxies out in the group: the other half is filtered out (no hover, no labels). */
function applyZone() {
    graph.filter(mode !== 'galaxy' ? null : zone ? (n) => n.id.startsWith('G-') : (n) => !n.id.startsWith('G-'));
}
function styleGalaxy(n) {
    const g = galById.get(n.id);
    const on = g.id === selGalaxy || g.id === hovered;
    return {
        color: 'rgba(0,0,0,0)', radius: Math.max(7, g.size * T.s * 0.75),   // the disc itself is the hit area
        opacity: clamp((T.u - 0.5) * 2, 0, 1),
        ring: g.id === hovered && g.id !== selGalaxy ? {color: '#e8f1ff', width: 1, gap: 3, opacity: 0.45} : null,   // selected: reticle
        label: layers.labels && (g.major || on || T.zoom > 0.07) ? g.name : '',
        labelColor: g.home ? '#9cc2ff' : on ? '#ffffff' : g.major ? '#d3dae6' : '#8f9aab',
        labelSize: g.major ? 12 : 10, labelPosition: 'below', labelBackground: null
    };
}
const galaxyEdges = () => lanes.map((l) => ({id: l.id, source: l.a, target: l.b,
    load: l.trade > 0 ? 0.15 + 0.85 * l.trade / maxTrade : 0, animated: l.trade > 0 && layers.trade && layers.lanes}));

// ==== overlays ===============================================================================
const ctxFont = (px, weight = 500) => `${weight} ${px}px system-ui, -apple-system, sans-serif`;
function planeText(ctx, text, x, y, size, color, alpha, spacing = 0, weight = 600) {
    ctx.save();
    ctx.transform(T.a, T.b, T.c, T.d, T.e, T.f);
    ctx.translate(x, y);
    ctx.rotate(-T.yaw);   // the baseline stays horizontal on screen, the letters lie on the floor
    ctx.font = ctxFont(size, weight);
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.globalAlpha = alpha; ctx.fillStyle = color;
    ctx.fillText(text, 0, 0);
    ctx.restore();
}
function drawSky(ctx) {
    ctx.save();
    ctx.fillStyle = '#cfd8ff';
    for (const st of skyStars) { ctx.globalAlpha = st.a * 0.6; ctx.fillRect(st.u * W, st.v * H, st.s, st.s); }
    ctx.restore();
}
// ---- the group: far smudges, distance rings, every galaxy as a texture on its own disc ---------------
const layer = document.createElement('canvas');
const lctx = layer.getContext('2d');
/** Draw `fn` at reduced opacity: through a scratch canvas, since the drawing sets its own alphas. */
function faded(ctx, alpha, fn) {
    if (alpha >= 0.999) return fn(ctx);
    if (alpha <= 0.01) return false;
    if (layer.width !== ctx.canvas.width || layer.height !== ctx.canvas.height) { layer.width = ctx.canvas.width; layer.height = ctx.canvas.height; }
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.clearRect(0, 0, layer.width, layer.height);
    lctx.setTransform(ctx.getTransform());
    const out = fn(lctx);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = alpha;
    ctx.drawImage(layer, 0, 0);
    ctx.restore();
    return out;
}
const nearness = (g) => (g.x * T.sY + g.y * T.cY) * T.cP + g.z * T.sP;   // larger = closer to the viewer
function drawGalaxySprite(ctx, g) {
    const c = P(g.x, g.y, g.z);
    const rpx = g.size * 1.25 * T.s;
    if (c.x + rpx < 0 || c.y + rpx < 0 || c.x - rpx > W || c.y - rpx > H || rpx < 0.4) return;
    const tex = TEXTURES[g.tex], k = g.size / R, tk = tex.width / (2 * E);
    ctx.save();
    if (g.billboard) {
        // ellipticals look like ellipses from everywhere: face the viewer
        ctx.translate(c.x, c.y); ctx.rotate(g.rot); ctx.scale(1, g.ratio ?? 0.8);
        const r = E * k * T.s;
        ctx.drawImage(tex, -r, -r, r * 2, r * 2);
    } else {
        // a disc in 3D through an orthographic camera is one affine map: its two basis vectors on screen
        const lx = (w) => T.a * w[0] + T.c * w[1], ly = (w) => T.b * w[0] + T.d * w[1] - T.sP * T.s * w[2];
        ctx.transform(lx(g.u) * k, ly(g.u) * k, lx(g.v) * k, ly(g.v) * k, c.x, c.y);
        ctx.transform(1 / tk, 0, 0, 1 / tk, -E, -E);
        ctx.drawImage(tex, 0, 0);
    }
    ctx.restore();
}
function drawGroupBack(ctx, u) {
    ctx.save();
    for (const f of farGalaxies) {
        ctx.globalAlpha = f.a * u;
        ctx.fillStyle = f.warm ? '#ffe2b8' : '#c8d6ff';
        ctx.beginPath(); ctx.ellipse(f.u * W, f.v * H, f.rx, f.ry, f.rot, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    if (!layers.grid) return;
    const c0 = P(0, 0);
    ctx.save();
    ctx.lineWidth = 1;
    ctx.font = ctxFont(10, 500);
    for (let r = 250000; r <= 1250000; r += 250000) {
        ctx.globalAlpha = u;
        ctx.strokeStyle = 'rgba(160,140,255,0.26)';
        ctx.beginPath(); ctx.ellipse(c0.x, c0.y, r * T.s, r * T.s * T.cP, 0, 0, Math.PI * 2); ctx.stroke();
        const p = P(-Math.sin(T.yaw) * r, Math.cos(T.yaw) * r);
        ctx.fillStyle = 'rgba(200,190,255,0.6)';
        ctx.fillText(`${mly(r)} from Veyra`, p.x + 5, p.y - 4);
    }
    // the group's outline + name on the floor
    const gc = P(GROUP.x, GROUP.y);
    ctx.globalAlpha = u * 0.7;
    ctx.strokeStyle = 'rgba(255,210,140,0.45)';
    ctx.setLineDash([6, 6]);
    ctx.beginPath(); ctx.ellipse(gc.x, gc.y, GROUP.r * T.s, GROUP.r * T.s * T.cP, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    // drop lines: who sits above or below Veyra's plane
    ctx.strokeStyle = 'rgba(170,190,230,0.3)';
    ctx.beginPath();
    for (const g of GALAXIES) {
        if (g.home) continue;
        const top = P(g.x, g.y, g.z), foot = P(g.x, g.y);
        if (Math.abs(top.y - foot.y) < 3) continue;
        ctx.moveTo(top.x, top.y); ctx.lineTo(foot.x, foot.y);
        ctx.moveTo(foot.x + 3, foot.y); ctx.ellipse(foot.x, foot.y, 3, 3 * T.cP, 0, 0, Math.PI * 2);
    }
    ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.font = ctxFont(12, 700);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '4px';
    ctx.textAlign = 'center'; ctx.fillStyle = '#ffd9a0'; ctx.globalAlpha = 0.75 * u;
    ctx.fillText(GROUP.name.toUpperCase(), gc.x, gc.y - GROUP.r * T.s * T.cP - 10);
    ctx.restore();
}
/** Veyra's own text gives way first while zooming out to the group: it would pile up on a small disc. */
const textAlpha = () => clamp((T.zoom - 0.4) / 0.25, 0, 1);
function drawGalaxyUnder(ctx, info) {
    drawSky(ctx);
    const u = T.u;
    if (u > 0.01) drawGroupBack(ctx, u);
    for (const g of [...GALAXIES].sort((a, b) => nearness(a) - nearness(b))) drawGalaxySprite(ctx, g);
    return faded(ctx, clamp(1 - u * 1.6, 0, 1), (c) => drawVeyraDetail(c, info));
}
function drawVeyraDetail(ctx) {
    const z = T.zoom;
    // territories through the plane transform
    ctx.save();
    ctx.transform(T.a, T.b, T.c, T.d, T.e, T.f);
    if (layers.territory) {
        ctx.save();
        ctx.transform(STEP, 0, 0, STEP, -E, -E);
        ctx.imageSmoothingEnabled = true;
        ctx.globalAlpha = focusFaction === null ? 1 : 0.5;
        ctx.drawImage(territory, 0, 0);
        ctx.restore();
    }
    ctx.restore();

    // crisp field stars when close
    const fa = clamp((z - 1.4) / 1.6, 0, 1);
    if (fa > 0) {
        const cols = ['#fff1dc', '#c9d8ff', '#ffc99a'];
        for (let c = 0; c < 3; c++) {
            ctx.fillStyle = cols[c];
            for (const st of fieldStars) {
                if (st.c !== c) continue;
                const p = P(st.x, st.y);
                if (p.x < -2 || p.y < -2 || p.x > W + 2 || p.y > H + 2) continue;
                ctx.globalAlpha = st.a * fa;
                ctx.fillRect(p.x, p.y, 1.3, 1.3);
            }
        }
        ctx.globalAlpha = 1;
    }

    // grid: rings, quadrant cross, spokes, sector squares
    if (layers.grid) {
        const c0 = P(0, 0);
        ctx.save();
        ctx.lineWidth = 1;
        for (let r = 10000; r <= 50000; r += 10000) {
            ctx.strokeStyle = r === 50000 ? 'rgba(170,150,255,0.55)' : 'rgba(160,140,255,0.28)';
            ctx.beginPath(); ctx.ellipse(c0.x, c0.y, r * T.s, r * T.s * T.cP, 0, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(170,150,255,0.5)';
        ctx.beginPath();
        for (const [x1, y1, x2, y2] of [[-56000, 0, 56000, 0], [0, -56000, 0, 56000]]) {
            const p1 = P(x1, y1), p2 = P(x2, y2); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
        }
        ctx.stroke();
        ctx.strokeStyle = 'rgba(160,140,255,0.12)';
        ctx.beginPath();
        for (let a = 0; a < 12; a++) {
            if (a % 3 === 0) continue;
            const ang = a * Math.PI / 6, p1 = P(Math.cos(ang) * 10000, Math.sin(ang) * 10000), p2 = P(Math.cos(ang) * 50000, Math.sin(ang) * 50000);
            ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
        }
        ctx.stroke();
        const ga = clamp((z - 0.9) / 0.8, 0, 1);
        if (ga > 0) {
            ctx.strokeStyle = `rgba(140,170,255,${0.09 * ga})`;
            ctx.beginPath();
            for (let v = -50000; v <= 50000; v += 10000) {
                const span = Math.sqrt(Math.max(0, 52000 ** 2 - v * v));
                let p1 = P(v, -span), p2 = P(v, span); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
                p1 = P(-span, v); p2 = P(span, v); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
            }
            ctx.stroke();
        }
        ctx.restore();
        // sector numbers on the floor
        const sa = clamp((z - 1.5) / 0.8, 0, 1);
        if (sa > 0) {
            for (let x = -55000; x < 55000; x += 10000) {
                for (let y = -55000; y < 55000; y += 10000) {
                    if (x * x + y * y > 50000 ** 2) continue;
                    const p = P(x, y);
                    if (p.x < -60 || p.y < -60 || p.x > W + 60 || p.y > H + 60) continue;
                    planeText(ctx, sectorOf(x, y), x, y, 820, '#a9b8ff', 0.22 * sa, 60, 500);
                }
            }
        }
        // distance labels along the front of the rings, upright
        ctx.save();
        ctx.globalAlpha = textAlpha();
        ctx.font = ctxFont(10, 500);
        ctx.fillStyle = 'rgba(200,190,255,0.6)';
        ctx.textAlign = 'left';
        for (let r = 10000; r <= 50000; r += 10000) {
            const p = P(-Math.sin(T.yaw) * r, Math.cos(T.yaw) * r);   // the ring point nearest the viewer
            ctx.fillText(`${num(r)} ly`, p.x + 5, p.y - 4);
        }
        // quadrant names outside the rim, upright
        ctx.font = ctxFont(W < 760 ? 9.5 : 12, 600);
        if ('letterSpacing' in ctx) ctx.letterSpacing = W < 760 ? '1.5px' : '2.5px';
        ctx.textAlign = 'center';
        QUADRANTS.forEach((q, i) => {
            const ang = [-Math.PI / 4, -Math.PI * 3 / 4, Math.PI * 3 / 4, Math.PI / 4][i];
            const p = P(Math.cos(ang) * 55500, Math.sin(ang) * 55500);
            const text = `QUADRANT ${q.n} · ${q.name.toUpperCase()}`;
            const half = ctx.measureText(text).width / 2 + 8;
            ctx.fillStyle = 'rgba(205,195,255,0.85)';
            if (T.zoom < 1.2) ctx.fillText(text, clamp(p.x, half, W - half), clamp(p.y, 20, H - 12));
            else ctx.fillText(text, p.x, p.y);
        });
        ctx.restore();
    }

    if (layers.territory && layers.labels) planeText(ctx, 'CORE · THE MAW', 0, 0, 900, '#fff4dc', 0.5 * textAlpha(), 120, 600);

    // territory borders, crisp, in screen space
    if (layers.territory) {
        ctx.save();
        ctx.lineCap = 'round';
        FACTIONS.forEach((f, fi) => {
            const seg = borders[fi];
            const a = focusFaction === null || focusFaction === f.id ? 1 : 0.25;
            ctx.beginPath();
            for (let i = 0; i < seg.length; i += 4) {
                ctx.moveTo(T.a * seg[i] + T.c * seg[i + 1] + T.e, T.b * seg[i] + T.d * seg[i + 1] + T.f);
                ctx.lineTo(T.a * seg[i + 2] + T.c * seg[i + 3] + T.e, T.b * seg[i + 2] + T.d * seg[i + 3] + T.f);
            }
            ctx.strokeStyle = f.color;
            ctx.globalAlpha = 0.16 * a; ctx.lineWidth = 5; ctx.stroke();
            ctx.globalAlpha = 0.85 * a; ctx.lineWidth = 1.1; ctx.stroke();
        });
        ctx.restore();
        if (layers.labels) {
            // power names float upright over the top of their capital's region
            ctx.save();
            ctx.font = ctxFont(11, 700);
            if ('letterSpacing' in ctx) ctx.letterSpacing = '3px';
            ctx.textAlign = 'center';
            const placed = [];
            for (const f of FACTIONS) {
                let x0 = Infinity, x1 = -Infinity, top = Infinity;
                for (let i = 0; i < f.rim.length; i += 2) {
                    const X = T.a * f.rim[i] + T.c * f.rim[i + 1] + T.e, Y = T.b * f.rim[i] + T.d * f.rim[i + 1] + T.f;
                    if (X < x0) x0 = X;
                    if (X > x1) x1 = X;
                    if (Y < top) top = Y;
                }
                if (top === Infinity) continue;
                const text = f.name.toUpperCase();
                const half = ctx.measureText(text).width / 2;
                ctx.globalAlpha = (focusFaction === null || focusFaction === f.id ? 0.95 : 0.3) * textAlpha();
                ctx.fillStyle = mix(f.color, 0.25);
                if (top < 10 || top > H || x1 < 0 || x0 > W) continue;   // its top edge is out of view
                const x = clamp((x0 + x1) / 2, half + 6, W - half - 6);
                let y = top - 7;
                // nudge down past names already placed
                for (let moved = true; moved;) {
                    moved = false;
                    for (const b of placed) {
                        if (Math.abs(b.x - x) < b.half + half + 8 && Math.abs(b.y - y) < 14) { y = b.y + 15; moved = true; }
                    }
                }
                placed.push({x, y, half});
                ctx.fillText(text, x, y);
            }
            ctx.restore();
        }
    }

    // drop lines: how far above or below the plane each system sits
    if (T.sP > 0.25) {
        ctx.save();
        ctx.strokeStyle = 'rgba(170,190,230,0.22)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const s of systems) {
            const top = P(s.x, s.y, s.z * ZX), foot = P(s.x, s.y);
            if (Math.abs(top.y - foot.y) < 3) continue;
            ctx.moveTo(top.x, top.y); ctx.lineTo(foot.x, foot.y);
            ctx.moveTo(foot.x + 2, foot.y); ctx.ellipse(foot.x, foot.y, 2, 2 * T.cP, 0, 0, Math.PI * 2);
        }
        ctx.stroke();
        ctx.restore();
    }
    return false;
}
function reticle(ctx, x, y, r, t, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = color; ctx.lineWidth = 1.4;
    ctx.rotate(t * 0.7);
    for (let i = 0; i < 4; i++) {
        ctx.rotate(Math.PI / 2);
        ctx.beginPath(); ctx.arc(0, 0, r, -0.35, 0.35); ctx.stroke();
    }
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = color; ctx.globalAlpha = 0.5; ctx.lineWidth = 1;
    const b = r + 7, l = 5;
    ctx.beginPath();
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        ctx.moveTo(x + sx * b, y + sy * (b - l)); ctx.lineTo(x + sx * b, y + sy * b); ctx.lineTo(x + sx * (b - l), y + sy * b);
    }
    ctx.stroke();
    ctx.restore();
}
const sysPos = (s) => P(s.x, s.y, s.z * ZX);
function drawGalaxyOver(ctx, info) {
    let anim = faded(ctx, clamp(1 - T.u * 1.6, 0, 1), (c) => drawVeyraOver(c, info));
    if (T.u > 0.5 && selGalaxy !== null) {
        const g = galById.get(selGalaxy), p = P(g.x, g.y, g.z);
        reticle(ctx, p.x, p.y, Math.max(7, g.size * T.s * 0.75) + 8, reduced ? 0 : info.timeMs / 1000, '#e8f1ff');
        anim = !reduced || anim;
    }
    return anim;
}
function drawVeyraOver(ctx, info) {
    const t = info.timeMs / 1000;
    let anim = false;
    if (hovered !== null && hovered !== selected && sysById.has(hovered)) {
        const p = sysPos(sysById.get(hovered));
        ctx.save(); ctx.strokeStyle = 'rgba(232,241,255,0.55)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(p.x, p.y, (info.nodeRadius(hovered) ?? 4) + 6, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
    if (selected !== null) {
        const p = sysPos(sysById.get(selected));
        reticle(ctx, p.x, p.y, (info.nodeRadius(selected) ?? 4) + 9, reduced ? 0 : t, '#e8f1ff');
        anim = !reduced;
    }
    // home marker
    const hp = sysPos(sysById.get(HOME));
    ctx.save();
    ctx.font = ctxFont(9, 700);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '1.5px';
    ctx.fillStyle = '#9cc2ff'; ctx.textAlign = 'center';
    ctx.fillText('HOME', hp.x, hp.y - (info.nodeRadius(HOME) ?? 5) - 9);
    ctx.restore();
    if (route !== null) anim = drawShip(ctx, t) || anim;
    return anim;
}
function routePoint(d) {
    const {pts, cum} = route;
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const k = clamp((d - cum[i - 1]) / Math.max(1, cum[i] - cum[i - 1]), 0, 1);
    const a = pts[i - 1], b = pts[i];
    return {x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k};
}
function drawShip(ctx, t) {
    const total = route.cum[route.cum.length - 1];
    const d = route.progress * total;
    const here = routePoint(d), ahead = routePoint(Math.min(total, d + 400)), behind = routePoint(Math.max(0, d - 400));
    const p = P(here.x, here.y, here.z * ZX);
    const q1 = P(ahead.x, ahead.y, ahead.z * ZX), q0 = P(behind.x, behind.y, behind.z * ZX);
    const ang = Math.atan2(q1.y - q0.y, q1.x - q0.x);
    ctx.save();
    // trail
    ctx.strokeStyle = '#ffd27a'; ctx.lineCap = 'round';
    for (let k = 0; k < 14; k++) {
        const a = routePoint(Math.max(0, d - (k + 1) * 650)), b = routePoint(Math.max(0, d - k * 650));
        const pa = P(a.x, a.y, a.z * ZX), pb = P(b.x, b.y, b.z * ZX);
        ctx.globalAlpha = (1 - k / 14) * 0.7; ctx.lineWidth = 3 - k * 0.18;
        ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const gl = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 16);
    gl.addColorStop(0, 'rgba(255,225,160,0.8)'); gl.addColorStop(1, 'rgba(255,200,120,0)');
    ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(p.x, p.y, 16, 0, Math.PI * 2); ctx.fill();
    ctx.translate(p.x, p.y); ctx.rotate(ang);
    ctx.fillStyle = '#fff6e2'; ctx.strokeStyle = '#3a2a10'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(8, 0); ctx.lineTo(-6, -5); ctx.lineTo(-3, 0); ctx.lineTo(-6, 5); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
    return route.flying;
}

function drawSystemUnder(ctx, info) {
    drawSky(ctx);
    const s = sysView.s;
    const c0 = P(0, 0);
    ctx.save();
    // habitable zone
    if (CLASSES[s.cls].lum > 0.1) {
        ctx.beginPath();
        ctx.ellipse(c0.x, c0.y, s.hz * 1.45 * T.s, s.hz * 1.45 * T.s * T.cP, 0, 0, Math.PI * 2);
        ctx.ellipse(c0.x, c0.y, s.hz * 0.75 * T.s, s.hz * 0.75 * T.s * T.cP, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(80,210,140,0.06)';
        ctx.fill('evenodd');
    }
    // orbits
    ctx.lineWidth = 1;
    for (const p of s.planets) {
        const on = `p${p.i}` === selPlanet || `p${p.i}` === hoverPlanet;
        ctx.strokeStyle = on ? 'rgba(232,241,255,0.55)' : 'rgba(170,185,220,0.22)';
        ctx.beginPath(); ctx.ellipse(c0.x, c0.y, p.orbit * T.s, p.orbit * T.s * T.cP, 0, 0, Math.PI * 2); ctx.stroke();
    }
    // belt
    ctx.fillStyle = '#c9bca8';
    for (const b of sysView.belt) {
        const a = b.a + simT * 0.55 / Math.pow(b.r, 1.5);
        const p = P(Math.cos(a) * b.r, Math.sin(a) * b.r);
        ctx.globalAlpha = b.l;
        ctx.fillRect(p.x, p.y, b.s, b.s);
    }
    ctx.globalAlpha = 1;
    // star glow / accretion disc
    const sr = info.nodeRadius('star') ?? 12;
    if (s.cls === 'BH') {
        for (let k = 0; k < 3; k++) {
            ctx.strokeStyle = ['rgba(255,150,80,0.5)', 'rgba(255,200,120,0.35)', 'rgba(255,120,60,0.25)'][k];
            ctx.lineWidth = 3 - k;
            ctx.beginPath(); ctx.ellipse(c0.x, c0.y, sr * (2 + k * 0.7), sr * (2 + k * 0.7) * T.cP, 0, 0, Math.PI * 2); ctx.stroke();
        }
    } else {
        const col = CLASSES[s.cls].color;
        const g = ctx.createRadialGradient(c0.x, c0.y, sr * 0.5, c0.x, c0.y, sr * 9);
        g.addColorStop(0, col); g.addColorStop(0.12, 'rgba(255,230,190,0.25)'); g.addColorStop(1, 'rgba(255,220,180,0)');
        ctx.globalAlpha = 0.8; ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(c0.x, c0.y, sr * 9, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1;
    }
    // back halves of planet rings
    for (const p of s.planets) if (p.rings) planetRing(ctx, p, info, true);
    ctx.restore();
    return false;
}
function planetRing(ctx, p, info, back) {
    const at = info.nodePosition(`p${p.i}`);
    const r = info.nodeRadius(`p${p.i}`);
    if (!at || !r) return;
    ctx.save();
    ctx.strokeStyle = 'rgba(235,215,180,0.55)';
    for (const [k, w] of [[1.7, 2.4], [2.1, 1.2]]) {
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.ellipse(at.x, at.y, r * k, r * k * Math.max(0.12, T.cP), 0, back ? Math.PI : 0, back ? Math.PI * 2 : Math.PI);
        ctx.stroke();
    }
    ctx.restore();
}
function drawSystemOver(ctx, info) {
    const s = sysView.s;
    const star = info.nodePosition('star');
    if (!star) return false;
    for (const p of s.planets) {
        const id = `p${p.i}`;
        const at = info.nodePosition(id), r = info.nodeRadius(id);
        if (!at || !r) continue;
        // day/night: shade the side facing away from the star
        let dx = at.x - star.x, dy = at.y - star.y;
        const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
        ctx.save();
        ctx.beginPath(); ctx.arc(at.x, at.y, r, 0, Math.PI * 2); ctx.clip();
        if (p.type === 'gas' || p.type === 'icegiant') {
            ctx.fillStyle = PTYPES[p.type].c[1]; ctx.globalAlpha = 0.45;
            for (let b = -2; b <= 2; b++) ctx.fillRect(at.x - r, at.y + b * r * 0.36 - r * 0.07, r * 2, r * 0.14);
            ctx.globalAlpha = 1;
        } else if (p.type === 'garden' || p.type === 'ocean') {
            ctx.fillStyle = PTYPES[p.type].c[1]; ctx.globalAlpha = 0.55;
            const pr = mulberry(hash(p.id));
            for (let b = 0; b < 4; b++) { ctx.beginPath(); ctx.arc(at.x + (pr() - 0.5) * r * 1.4, at.y + (pr() - 0.5) * r * 1.4, r * (0.25 + pr() * 0.3), 0, Math.PI * 2); ctx.fill(); }
            ctx.globalAlpha = 1;
        }
        const g = ctx.createLinearGradient(at.x - dx * r, at.y - dy * r, at.x + dx * r, at.y + dy * r);
        g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.45, 'rgba(0,0,0,0.08)'); g.addColorStop(0.75, 'rgba(2,3,8,0.7)'); g.addColorStop(1, 'rgba(2,3,8,0.88)');
        ctx.fillStyle = g; ctx.fillRect(at.x - r, at.y - r, r * 2, r * 2);
        ctx.restore();
        if (p.rings) planetRing(ctx, p, info, false);
        // moons
        for (let m = 0; m < Math.min(p.moons, 4); m++) {
            const a = simT * (0.9 - m * 0.15) + m * 2.1 + p.i;
            const rm = r * (1.9 + m * 0.6) + 3;
            const mx = at.x + Math.cos(a) * rm, my = at.y + Math.sin(a) * rm * T.cP;
            if (Math.sin(a) < 0 && Math.hypot(mx - at.x, my - at.y) < r + 1.5) continue;
            ctx.fillStyle = Math.sin(a) < 0 ? '#7f8796' : '#c7ccd6';
            ctx.beginPath(); ctx.arc(mx, my, 1.4, 0, Math.PI * 2); ctx.fill();
        }
    }
    if (selPlanet !== null) {
        const at = info.nodePosition(selPlanet), r = info.nodeRadius(selPlanet);
        if (at && r) reticle(ctx, at.x, at.y, r + 9, reduced ? 0 : info.timeMs / 1000, '#e8f1ff');
    }
    return false;
}
graph.addOverlay({layer: 'under', draw: (ctx, info) => mode === 'galaxy' ? drawGalaxyUnder(ctx, info) : drawSystemUnder(ctx, info)});
graph.addOverlay({layer: 'over', draw: (ctx, info) => mode === 'galaxy' ? drawGalaxyOver(ctx, info) : drawSystemOver(ctx, info)});

// ==== frame loop =============================================================================
let lastW = 0, lastH = 0, dirty = true, last = performance.now();
function push() {
    computeT();
    const positions = {};
    if (mode === 'galaxy') {
        for (const s of systems) positions[s.id] = sysPos(s);
        for (const g of GALAXIES) positions[g.id] = P(g.x, g.y, g.z);
    } else {
        positions.star = P(0, 0);
        for (const p of sysView.s.planets) { const q = planetPos(p); positions[`p${p.i}`] = P(q.x, q.y); }
    }
    graph.setPositions(positions);
}
function frame(now) {
    requestAnimationFrame(frame);
    const dt = clamp((now - last) / 1000, 0, 0.1);   // rAF time can lie before the first performance.now()
    last = now;
    if (document.hidden) return;
    W = el.clientWidth; H = el.clientHeight;
    if (W !== lastW || H !== lastH) { lastW = W; lastH = H; dirty = true; }
    const {cur, tgt} = cams[mode];
    if (layers.drift && mode === 'galaxy' && drag === null && !reduced) tgt.yaw += dt * 0.025;
    const blend = 1 - Math.exp(-dt * 7);
    for (const k of ['cx', 'cy', 'yaw', 'pitch']) {
        const d = tgt[k] - cur[k];
        if (Math.abs(d) > (k === 'cx' || k === 'cy' ? 0.5 : 1e-4)) { cur[k] += d * blend; dirty = true; } else cur[k] = tgt[k];
    }
    {
        // zoom eases in log space: from the group (×0.03) into a system (×10) at an even pace
        const d = Math.log(tgt.zoom / cur.zoom);
        if (Math.abs(d) > 1e-4) { cur.zoom *= Math.exp(d * blend); dirty = true; } else cur.zoom = tgt.zoom;
    }
    if (anchor !== null) {
        computeT();
        const p = P(anchor.x, anchor.y);
        const det = T.a * T.d - T.b * T.c, dX = anchor.X - p.x, dY = anchor.Y - p.y;
        const mx = (T.d * dX - T.c * dY) / det, my = (-T.b * dX + T.a * dY) / det;
        cur.cx -= mx; cur.cy -= my; tgt.cx -= mx; tgt.cy -= my;
        if (Math.abs(Math.log(tgt.zoom / cur.zoom)) < 1e-3) anchor = null;
    }
    if (mode === 'system' && orbitSpeed > 0 && !reduced) { simT += dt * orbitSpeed; dirty = true; }
    if (route !== null && route.flying) {
        route.progress = Math.min(1, route.progress + dt / route.duration);
        if (route.progress >= 1) { route.flying = false; renderRoute(); }
        updateRouteProgress();
    }
    if (dirty) {
        push();
        dirty = false;
        const z = mode === 'galaxy' && T.u >= 0.5;
        if (z !== zone) { zone = z; hovered = null; tip.hidden = true; applyZone(); renderAll(); graph.repaint(); }
    }
}

// ==== input ==================================================================================
let drag = null, suppressClick = 0;
const pointers = new Map();
el.addEventListener('contextmenu', (e) => e.preventDefault());
el.addEventListener('pointerdown', (e) => {
    pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
    const c = cams[mode];
    if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        drag = {pinch: Math.hypot(a.x - b.x, a.y - b.y), zoom: c.tgt.zoom, moved: true};
        return;
    }
    drag = {x: e.clientX, y: e.clientY, yaw: c.tgt.yaw, pitch: c.tgt.pitch, pan: e.button === 2 || e.shiftKey, moved: false};
    anchor = null;
    el.classList.add('dragging');
});
addEventListener('pointermove', (e) => {
    const rect = el.getBoundingClientRect();
    const X = e.clientX - rect.left, Y = e.clientY - rect.top;
    mouse = {X, Y, clientX: e.clientX, clientY: e.clientY};
    updateTip();
    updateReadout();
    if (drag === null) return;
    const c = cams[mode];
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
    if (drag.pinch !== undefined) {
        if (pointers.size < 2) return;
        const [a, b] = [...pointers.values()];
        c.tgt.zoom = clamp(drag.zoom * Math.hypot(a.x - b.x, a.y - b.y) / drag.pinch, ...ZOOM[mode]);
        return;
    }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    if (!drag.moved) return;
    if (drag.pan) {
        const det = T.a * T.d - T.b * T.c;
        const mx = e.movementX ?? 0, my = e.movementY ?? 0;
        const px = (T.d * mx - T.c * my) / det, py = (-T.b * mx + T.a * my) / det;
        const lim = mode === 'galaxy' ? UNIVERSE : sysView.rmax * 1.5;
        c.cur.cx = c.tgt.cx = clamp(c.cur.cx - px, -lim, lim);
        c.cur.cy = c.tgt.cy = clamp(c.cur.cy - py, -lim, lim);
        dirty = true;
    } else {
        c.tgt.yaw = drag.yaw + dx * 0.005;
        c.tgt.pitch = clamp(drag.pitch + dy * 0.004, 0, 1.25);
    }
});
const endDrag = (e) => {
    pointers.delete(e.pointerId);
    if (drag !== null && drag.moved) suppressClick = performance.now();
    if (pointers.size === 0) { drag = null; el.classList.remove('dragging'); }
};
addEventListener('pointerup', endDrag);
addEventListener('pointercancel', endDrag);
el.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = el.getBoundingClientRect();
    const X = e.clientX - rect.left, Y = e.clientY - rect.top;
    computeT();
    const t = cams[mode].tgt;
    t.zoom = clamp(t.zoom * Math.exp(-e.deltaY * 0.0016), ...ZOOM[mode]);
    anchor = {X, Y, ...unproject(X, Y)};
}, {passive: false});
el.addEventListener('dblclick', () => { if (hovered === null && hoverPlanet === null) resetView(); });
addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.key === 'Escape') {
        if (mode === 'system') closeSystem();
        else if (zone && selGalaxy !== null) selectGalaxy(null);
        else if (selected !== null) selectSystem(null);
        else if (focusFaction !== null) setFocus(null);
    }
});

graph.on('nodeHover', (n) => {
    if (mode === 'galaxy') hovered = n === null ? null : n.id;
    else hoverPlanet = n === null || n.id === 'star' ? null : n.id;
    updateTip();
    graph.repaint();
    document.querySelectorAll('.prow').forEach((r) => r.classList.toggle('hl', r.dataset.id === hoverPlanet));
});
graph.on('nodeClick', (n) => {
    if (performance.now() - suppressClick < 250) return;
    if (mode === 'galaxy' && (zone || n?.id.startsWith('G-'))) selectGalaxy(n === null ? null : n.id);
    else if (mode === 'galaxy') selectSystem(n === null ? null : n.id);
    else if (n !== null && n.id !== 'star') { selPlanet = selPlanet === n.id ? null : n.id; renderPanel(); graph.repaint(); }
    else if (n === null && selPlanet !== null) { selPlanet = null; renderPanel(); graph.repaint(); }
});
graph.on('nodeDblClick', (n) => {
    if (mode !== 'galaxy') return;
    if (n.id.startsWith('G-')) flyToGalaxy(n.id); else openSystem(n.id);
});

// ==== tooltip + readout ======================================================================
let mouse = null;
const tip = document.getElementById('tip');
const row = (k, v) => h('div', {cls: 'row'}, h('span', {}, k), h('span', {}, v));
function updateTip() {
    let content = null;
    if (mode === 'galaxy' && hovered !== null && galById.has(hovered)) {
        const g = galById.get(hovered);
        content = [
            h('div', {cls: 'tt'}, g.name),
            h('div', {style: {color: '#8592a6', marginBottom: '4px'}}, `${GTYPES[g.type].name}${g.home ? ' · home' : ''}`),
            g.home ? null : row('Distance', mly(g.dist)), row('Diameter', `${num(g.size * 2 / 1000)} kly`),
            row('Stars', `${g.stars} bn`), g.home ? null : row('Velocity', `${g.vel > 0 ? '+' : ''}${g.vel} km/s`),
            h('div', {style: {color: g.home ? '#9cc2ff' : '#5f6b7e', marginTop: '3px'}}, g.home ? 'charted — double-click to zoom in' : 'uncharted')
        ];
    } else if (mode === 'galaxy' && hovered !== null && sysById.has(hovered)) {
        const s = sysById.get(hovered);
        content = [
            h('div', {cls: 'tt'}, s.name, h('span', {style: {color: '#6f7a8c', fontWeight: 400}}, `  ${s.id}`)),
            h('div', {style: {color: '#8592a6', marginBottom: '4px'}}, CLASSES[s.cls].text),
            row('Power', s.owner ? FAC[s.owner].name : s.kind === 'gate' ? 'gate network' : 'unclaimed'),
            row('Planets', String(s.planets.length)), row('Lanes', String(adj.get(s.id).length)),
            s.people > 0 ? row('Population', pop(s.people)) : null,
            s.contested ? h('div', {style: {color: '#ffb454', marginTop: '3px'}}, 'contested border system') : null
        ];
    } else if (mode === 'system' && hoverPlanet !== null) {
        const p = sysView.s.planets[+hoverPlanet.slice(1)];
        content = [
            h('div', {cls: 'tt'}, p.name),
            h('div', {style: {color: '#8592a6', marginBottom: '4px'}}, `${PTYPES[p.type].name} · ${num(p.km)} km`),
            row('Orbit', `${p.orbit.toFixed(2)} AU`), row('Surface', `${p.temp} K`),
            row('Moons', `${p.moons}${p.rings ? ' · rings' : ''}`), row('Status', p.status),
            p.people > 0 ? row('Population', pop(p.people)) : null,
            h('hr'),
            h('div', {cls: 'row y'}, h('span', {cls: 'mt'}, `◆ ${kilo(p.metal)}`), h('span', {cls: 'cr'}, `✦ ${kilo(p.crystal)}`),
                h('span', {cls: 'vo'}, `● ${kilo(p.volatiles)}`))
        ];
    }
    if (content === null || mouse === null || drag?.moved) { tip.hidden = true; return; }
    tip.replaceChildren(...content.filter(Boolean));
    tip.hidden = false;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let x = mouse.clientX + 16, y = mouse.clientY + 14;
    if (x + tw > innerWidth - 8) x = mouse.clientX - tw - 16;
    if (y + th > innerHeight - 8) y = mouse.clientY - th - 14;
    tip.style.left = `${x}px`; tip.style.top = `${y}px`;
}
const readout = document.getElementById('readout');
function updateReadout() {
    if (mode !== 'galaxy' || mouse === null || T === null) { readout.hidden = true; return; }
    readout.hidden = false;
    const p = unproject(mouse.X, mouse.Y);
    if (zone) {
        const d = Math.hypot(p.x, p.y), dg = Math.hypot(p.x - GROUP.x, p.y - GROUP.y);
        fill(readout, 'x ', h('b', {}, mly(Math.abs(p.x))), '  y ', h('b', {}, mly(Math.abs(p.y))), '  ·  ', h('b', {}, mly(d)), ' from Veyra  ·  ',
            dg < GROUP.r ? h('b', {style: {color: '#ffd9a0'}}, GROUP.name) : 'outside the group');
        return;
    }
    const r = Math.hypot(p.x, p.y);
    const o = ownerAt(p.x, p.y);
    const q = QUADRANTS[quadrantOf(p.x, p.y)];
    readout.replaceChildren(
        'x ', h('b', {}, num(p.x)), '  y ', h('b', {}, num(p.y)), ' ly  ·  ',
        r > 55000 ? 'intergalactic space' : h('span', {}, 'Quadrant ', h('b', {}, `${q.n} ${q.name}`), '  ·  Sector ', h('b', {}, sectorOf(p.x, p.y)),
            '  ·  ', o >= 0 ? h('b', {style: {color: FACTIONS[o].color}}, FACTIONS[o].name) : 'unclaimed space')
    );
}

// ==== selection, focus, route ================================================================
function selectSystem(id) {
    selected = id;
    renderPanel();
    graph.repaint();
}
function setFocus(fid) {
    focusFaction = focusFaction === fid ? null : fid;
    if (focusFaction !== null) { const f = FAC[focusFaction]; fly(f.lx, f.ly, 1.9); }
    renderPanel();
    graph.repaint();
}
function focusSystem(id, zoom = 2.6) {
    const s = sysById.get(id);
    fly(s.x, s.y, Math.max(cams.galaxy.tgt.zoom, zoom));
    selectSystem(id);
}
function plotCourse(to) {
    const path = shortest(origin, to);
    if (path === null || path.ids.length < 2) return;
    const pts = path.ids.map((id) => sysById.get(id));
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + path.legs[i - 1].len);
    route = {...path, pts, cum, laneSet: new Set(path.legs.map((l) => l.id)), nodeSet: new Set(path.ids), progress: 0, flying: false,
        duration: clamp(path.legs.length * 1.1, 3, 14)};
    renderRoute();
    renderPanel();
    graph.repaint();
}
function clearRoute() { route = null; renderRoute(); renderPanel(); graph.repaint(); }

const routeEl = document.getElementById('route');
function renderRoute() {
    if (route === null || mode !== 'galaxy' || zone) { routeEl.hidden = true; return; }
    routeEl.hidden = false;
    const total = route.cum[route.cum.length - 1];
    const cycles = total / SPEED;
    const from = route.pts[0], to = route.pts[route.pts.length - 1];
    const track = h('div', {cls: 'track'}, h('div', {cls: 'line'}), h('div', {cls: 'fill', id: 'rfill'}));
    route.pts.forEach((s, i) => {
        const end = i === route.pts.length - 1;
        const stamp = (STARDATE + route.cum[i] / SPEED).toFixed(1);
        track.append(h('div', {cls: `stop${i === 0 ? ' start' : end ? ' end' : ''}${i % 2 && !end ? ' up' : ''}`,
            style: {left: `${route.cum[i] / total * 100}%`}, title: `${s.name} · ${num(route.cum[i])} ly`,
            onclick: () => focusSystem(s.id, cams.galaxy.tgt.zoom)},
        h('div', {cls: 'tri'}), h('div', {cls: 'lb'}, (i === 0 || end || route.pts.length < 9) ? s.name : '',
            (i === 0 || end || route.pts.length < 9) ? h('small', {}, stamp) : null)));
    });
    routeEl.replaceChildren(
        h('div', {cls: 'rh'},
            h('span', {cls: 't'}, h('b', {}, 'Course '), `${from.name} → ${to.name} · ${route.legs.length} jumps · ${num(total)} ly · ≈ ${cycles.toFixed(1)} cycles`),
            h('button', {onclick: () => {
                if (route.progress >= 1) route.progress = 0;
                route.flying = !route.flying;
                renderRoute();
                graph.repaint();
            }}, route.flying ? '❚❚ Hold' : route.progress >= 1 ? '↺ Again' : '▶ Fly'),
            h('button', {onclick: clearRoute, title: 'clear course'}, '✕')),
        track);
    updateRouteProgress();
}
function updateRouteProgress() {
    const f = document.getElementById('rfill');
    if (f && route) f.style.width = `${route.progress * 100}%`;
}

// ==== the group view: selection, flights, panel ==============================================
function selectGalaxy(id) {
    selGalaxy = id;
    renderPanel();
    graph.repaint();
}
function flyToGalaxy(id) {
    const g = galById.get(id);
    if (g.home) return enterVeyra();
    // close enough to see its shape, never so close that Veyra's map takes over
    fly(g.x, g.y, clamp(150 / (g.size * baseScale()), ZOOM.galaxy[0], 0.14));
    selectGalaxy(id);
}
function enterVeyra() { Object.assign(cams.galaxy.tgt, HOMES.galaxy); anchor = null; }
function leaveVeyra() { Object.assign(cams.galaxy.tgt, HOMES.universe); anchor = null; }
/** px per light year at zoom 1 (what computeT multiplies the zoom with). */
function baseScale() { computeT(); return T.s / T.zoom; }
function renderGroupPanel() {
    panel.style.removeProperty('--c');
    if (selGalaxy === null) {
        const byDist = [...GALAXIES].sort((a, b) => a.dist - b.dist);
        fill(panel,
            h('div', {cls: 'eyebrow'}, `${GROUP.name} · ${GALAXIES.length} galaxies`),
            h('div', {cls: 'tiles', style: {marginTop: '10px'}},
                tile('Members', String(GALAXIES.length)), tile('Charted', '1 of ' + GALAXIES.length),
                tile('Span', mly(GROUP.r * 2)), tile('Stars', `${num(GALAXIES.reduce((a, g) => a + g.stars, 0))} bn`)),
            h('div', {cls: 'actions'}, h('button', {cls: 'primary', onclick: enterVeyra}, 'Zoom into Veyra ▸')),
            h('div', {cls: 'section eyebrow'}, 'By distance from Veyra'),
            ...byDist.map((g) => h('div', {cls: 'frow', style: {'--c': GTYPES[g.type].color}, onclick: () => flyToGalaxy(g.id),
                onmouseenter: () => { hovered = g.id; graph.repaint(); }, onmouseleave: () => { hovered = null; graph.repaint(); }},
            h('span', {cls: 'n'}, h('span', {cls: 'chip', style: {background: GTYPES[g.type].color}}), g.name),
            h('span', {cls: 'm'}, g.home ? 'home' : `${GTYPES[g.type].name} · ${mly(g.dist)}`))));
        return;
    }
    const g = galById.get(selGalaxy);
    panel.style.setProperty('--c', GTYPES[g.type].color);
    fill(panel,
        h('div', {cls: 'head'}, h('span', {cls: 'eyebrow'}, 'Selected galaxy'), h('button', {onclick: () => selectGalaxy(null), title: 'close'}, '✕')),
        h('h2', {}, g.name),
        h('div', {cls: 'sub'}, `${GTYPES[g.type].name} · ${g.home ? 'charted' : 'uncharted'}`),
        h('div', {cls: 'actions'},
            g.home ? h('button', {cls: 'primary', onclick: enterVeyra}, 'Open the atlas ▸') : h('button', {cls: 'primary', onclick: () => flyToGalaxy(g.id)}, 'Fly to')),
        h('div', {cls: 'tiles'},
            tile('Distance', g.home ? '—' : mly(g.dist)), tile('Diameter', `${num(g.size * 2 / 1000)} kly`),
            tile('Stars', `${g.stars} bn`),
            tile('Radial velocity', g.home ? '—' : `${g.vel > 0 ? '+' : ''}${g.vel} km/s ${g.vel < 0 ? '(approaching)' : '(receding)'}`),
            tile('Inclination', g.billboard ? '—' : `${Math.round((g.incl ?? 0) * 180 / Math.PI)}°`),
            tile('Height over Veyra’s plane', `${g.z >= 0 ? '+' : '−'}${mly(Math.abs(g.z))}`, true)),
        h('div', {style: {color: '#aab4c3', lineHeight: '1.5'}}, g.note),
        g.home ? null : h('div', {style: {color: '#5f6b7e', marginTop: '10px'}}, 'No survey of its systems yet — only Veyra can be opened.'));
}

// ==== system view ============================================================================
function swap(fn) {
    el.classList.add('fade');
    setTimeout(() => { fn(); requestAnimationFrame(() => el.classList.remove('fade')); }, reduced ? 0 : 180);
}
function openSystem(id) {
    const s = sysById.get(id);
    swap(() => {
        mode = 'system';
        selected = id;
        sysView = buildSysView(s);
        selPlanet = null; hoverPlanet = null; hovered = null;
        Object.assign(cams.system.cur, HOMES.system, {zoom: 0.6});
        Object.assign(cams.system.tgt, HOMES.system);
        computeT();
        graph.setData([{id: 'star', label: s.name, shape: 'dot', x: 0, y: 0},
            ...s.planets.map((p) => ({id: `p${p.i}`, label: p.name, shape: 'dot', x: 0, y: 0}))], []);
        dirty = true;
        renderAll();
    });
}
function closeSystem() {
    swap(() => {
        mode = 'galaxy';
        hoverPlanet = null; selPlanet = null;
        computeT();
        graph.setData(galaxyNodes(), galaxyEdges());
    applyZone();
        dirty = true;
        renderAll();
    });
}

// ==== panel, tools ===========================================================================
const panel = document.getElementById('panel');
const tile = (k, v, wide = false) => h('div', {cls: `tile${wide ? ' wide' : ''}`}, h('div', {cls: 'k'}, k), h('div', {cls: 'v'}, v));
const orb = (p, scale = 1) => {
    const d = Math.round(clamp(planetRadius(p) * 3 * scale, 9, 30));
    const [c1, c2] = PTYPES[p.type].c;
    return h('span', {cls: 'orb', style: {width: `${d}px`, height: `${d}px`, background: `radial-gradient(circle at 35% 35%, ${c1}, ${c2})`}});
};
function renderPanel() {
    panel.hidden = false;
    if (mode === 'system') return renderSystemPanel();
    if (zone) return renderGroupPanel();
    if (selected === null) return renderOverview();
    const s = sysById.get(selected);
    const fac = s.owner ? FAC[s.owner] : null;
    const q = QUADRANTS[quadrantOf(s.x, s.y)];
    const isOrigin = origin === s.id;
    panel.style.setProperty('--c', fac ? fac.color : '#7aa2ff');
    fill(panel, 
        h('div', {cls: 'head'}, h('span', {cls: 'eyebrow'}, 'Selected system'), h('button', {onclick: () => selectSystem(null), title: 'close'}, '✕')),
        h('h2', {}, s.name),
        h('div', {cls: 'sub'}, `${s.id} · ${CLASSES[s.cls].text}`),
        h('div', {cls: 'actions'},
            s.planets.length ? h('button', {cls: 'primary', onclick: () => openSystem(s.id)}, 'Open system ▸') : null,
            !isOrigin ? h('button', {onclick: () => plotCourse(s.id)}, `Course from ${sysById.get(origin).name}`) : null,
            !isOrigin ? h('button', {onclick: () => { origin = s.id; clearRoute(); }}, 'Set as origin') : h('span', {style: {color: '#ffd27a', padding: '4px 0'}}, '◉ course origin')),
        h('div', {cls: 'tiles'},
            tile('Power', fac ? h('span', {}, h('span', {cls: 'chip', style: {background: fac.color}}), fac.name) : s.kind === 'gate' ? 'gate network' : 'unclaimed', true),
            tile('Spectral class', s.kind === 'gate' ? '—' : s.cls),
            tile('Lanes', String(adj.get(s.id).length)),
            tile('Planets', String(s.planets.length)),
            tile('Population', pop(s.people)),
            tile('Quadrant · sector', `${q.n} ${q.name} · ${sectorOf(s.x, s.y)}`, true),
            tile('Position (ly)', `${num(s.x)} · ${num(s.y)} · ${num(s.z)}`, true),
            tile('Distance to core', `${num(s.r)} ly`),
            tile('From Home', `${num(Math.hypot(s.x - FAC.accord.x, s.y - FAC.accord.y))} ly`)),
        s.contested ? h('div', {style: {color: '#ffb454', marginBottom: '10px'}}, '⚠ Contested — claimed near another power’s border.') : null,
        s.planets.length ? h('div', {cls: 'section eyebrow'}, 'Planets') : null,
        s.planets.length ? h('div', {cls: 'strip'}, s.planets.map((p) => orb(p, 0.8))) : null,
        s.kind === 'gate' ? h('div', {style: {color: '#d9c2ff'}}, `Paired with ${(s.id === gateA.id ? gateB : gateA).name} — a jump of ${num(Math.hypot(gateA.x - gateB.x, gateA.y - gateB.y))} ly for the price of 900.`) : null,
        h('div', {cls: 'section eyebrow'}, 'Neighbours'),
        ...adj.get(s.id).map(([nid, l]) => {
            const n = sysById.get(nid);
            return h('div', {cls: 'frow', style: {'--c': n.owner ? FAC[n.owner].color : '#7d8aa6'}, onclick: () => focusSystem(nid, cams.galaxy.tgt.zoom),
                onmouseenter: () => { hovered = nid; graph.repaint(); }, onmouseleave: () => { hovered = null; graph.repaint(); }},
            h('span', {cls: 'n'}, h('span', {cls: 'chip', style: {background: CLASSES[n.cls].color}}), n.name),
            h('span', {cls: 'm'}, `${num(l.len)} ly${l.trade ? ' · trade' : ''}${l.gate ? ' · gate' : ''}`));
        })
    );
}
function renderOverview() {
    panel.style.removeProperty('--c');
    const maxShare = Math.max(...FACTIONS.map((f) => f.share));
    fill(panel, 
        h('div', {cls: 'eyebrow'}, 'Powers of the spiral'),
        h('div', {cls: 'tiles', style: {marginTop: '10px'}},
            tile('Systems', String(systems.length)), tile('Hyperlanes', String(lanes.length)),
            tile('Planets', num(systems.reduce((a, s) => a + s.planets.length, 0))),
            tile('Claimed', `${Math.round(FACTIONS.reduce((a, f) => a + f.share, 0) * 100)} % of the disc`)),
        ...FACTIONS.map((f) => h('div', {cls: `frow${focusFaction === f.id ? ' on' : ''}`, style: {'--c': f.color}, onclick: () => setFocus(f.id), title: f.note},
            h('span', {cls: 'n'}, h('span', {cls: 'chip', style: {background: f.color}}), f.name),
            h('span', {cls: 'm'}, `${f.systems} sys · ${pop(f.people)}`),
            h('div', {cls: 'bar'}, h('i', {style: {width: `${f.share / maxShare * 100}%`}})),
            focusFaction === f.id ? h('div', {style: {gridColumn: 'span 2', color: '#8592a6', marginTop: '3px'}},
                `${f.note} Capital ${f.capital}, ${Math.round(f.share * 100)} % of the disc, ${f.planets} planets.`,
                h('div', {style: {marginTop: '6px'}}, h('button', {onclick: (e) => { e.stopPropagation(); focusSystem(f.sid); }}, `Go to ${f.capital}`))) : null)),
        h('div', {cls: 'section eyebrow'}, 'Legend'),
        h('div', {style: {lineHeight: '1.9', color: '#8592a6'}},
            h('div', {}, h('span', {style: {color: '#7d8aa6'}}, '——'), '  open lane   ', h('span', {style: {color: '#e0e6f0'}}, '- - -'), '  border lane'),
            h('div', {}, h('span', {style: {color: '#ffb454'}}, '━━'), '  trade route (dots = traffic)   ', h('span', {style: {color: '#d59cff'}}, '·· ·'), '  gate'),
            h('div', {}, Object.entries(CLASSES).filter(([k]) => k.length === 1).map(([k, c]) =>
                h('span', {style: {marginRight: '9px', whiteSpace: 'nowrap'}}, h('span', {cls: 'chip', style: {background: c.color}}), k))))
    );
}
function renderSystemPanel() {
    const s = sysView.s;
    const fac = s.owner ? FAC[s.owner] : null;
    panel.style.setProperty('--c', fac ? fac.color : '#7aa2ff');
    fill(panel, 
        h('div', {cls: 'head'}, h('span', {cls: 'eyebrow'}, `${s.id} · ${CLASSES[s.cls].text}`), h('button', {onclick: closeSystem}, '← Galaxy')),
        h('h2', {}, s.name),
        h('div', {cls: 'sub'}, fac ? h('span', {}, h('span', {cls: 'chip', style: {background: fac.color}}), fac.name) : 'unclaimed'),
        h('div', {cls: 'tiles'},
            tile('Planets', String(s.planets.length)), tile('Population', pop(s.people)),
            tile('Metal / cycle', kilo(s.planets.reduce((a, p) => a + p.metal, 0))),
            tile('Volatiles / cycle', kilo(s.planets.reduce((a, p) => a + p.volatiles, 0)))),
        h('div', {cls: 'section eyebrow'}, 'Planets'),
        ...s.planets.map((p) => {
            const id = `p${p.i}`;
            return h('div', {cls: `prow${selPlanet === id ? ' on' : ''}`, 'data-id': id,
                onclick: () => { selPlanet = selPlanet === id ? null : id; renderPanel(); graph.repaint(); },
                onmouseenter: () => { hoverPlanet = id; graph.repaint(); }, onmouseleave: () => { hoverPlanet = null; graph.repaint(); }},
            orb(p, 0.7),
            h('div', {}, h('span', {cls: 'n'}, p.name), '  ', h('span', {style: {color: p.status === 'Uncharted' ? '#5f6b7e' : p.status === 'Surveyed' ? '#8592a6' : fac ? fac.color : '#aab4c3', fontSize: '10.5px'}}, p.status)),
            h('div', {cls: 'd'}, `${PTYPES[p.type].name} · ${p.orbit.toFixed(1)} AU · ${p.temp} K · ${p.moons} moon${p.moons === 1 ? '' : 's'}${p.people > 0 ? ` · ${pop(p.people)}` : ''}`),
            h('div', {cls: 'y'}, h('span', {cls: 'mt'}, `◆ ${kilo(p.metal)}`), h('span', {cls: 'cr'}, `✦ ${kilo(p.crystal)}`), h('span', {cls: 'vo'}, `● ${kilo(p.volatiles)}`)));
        }),
        s.belt ? h('div', {style: {color: '#8592a6', marginTop: '8px'}}, `Asteroid belt at ${s.belt.r.toFixed(1)} AU.`) : null,
        h('div', {style: {color: '#5f6b7e', marginTop: '10px', fontSize: '11px'}}, '◆ metal  ✦ crystal  ● volatiles — yield per cycle')
    );
}

const tools = document.getElementById('tools');
function renderTools() {
    if (mode === 'system') {
        tools.replaceChildren(
            h('button', {onclick: closeSystem}, '← Galaxy'),
            h('button', {cls: orbitSpeed > 0 ? 'on' : '', onclick: () => { orbitSpeed = orbitSpeed === 0 ? 1 : orbitSpeed >= 8 ? 0 : orbitSpeed * 4; renderTools(); }},
                orbitSpeed === 0 ? '▶ Orbits' : `Orbits ${orbitSpeed}×`),
            h('button', {cls: layers.labels ? 'on' : '', onclick: () => toggle('labels')}, 'Labels'),
            h('button', {onclick: resetView}, 'Reset view'));
        return;
    }
    if (zone) {
        const glist = h('datalist', {id: 'gnames'}, GALAXIES.map((g) => h('option', {value: g.name})));
        tools.replaceChildren(
            h('button', {cls: 'on', onclick: enterVeyra}, 'Zoom into Veyra ▸'),
            ...[['grid', 'Grid'], ['labels', 'Labels'], ['drift', 'Drift']].map(([k, text]) => h('button', {cls: layers[k] ? 'on' : '', onclick: () => toggle(k)}, text)),
            h('button', {onclick: resetView}, 'Reset view'),
            h('input', {list: 'gnames', placeholder: 'Find a galaxy…', onchange: (e) => {
                const g = GALAXIES.find((x) => x.name.toLowerCase() === e.target.value.trim().toLowerCase());
                if (g) { flyToGalaxy(g.id); e.target.value = ''; e.target.blur(); }
            }}), glist);
        return;
    }
    const list = h('datalist', {id: 'names'}, systems.map((s) => h('option', {value: s.name})));
    const input = h('input', {list: 'names', placeholder: 'Find a system…', onchange: (e) => {
        const s = systems.find((x) => x.name.toLowerCase() === e.target.value.trim().toLowerCase());
        if (s) { focusSystem(s.id); e.target.value = ''; e.target.blur(); }
    }});
    tools.replaceChildren(
        ...[['territory', 'Territories'], ['lanes', 'Lanes'], ['trade', 'Trade'], ['grid', 'Grid'], ['labels', 'Labels'], ['drift', 'Drift']]
            .map(([k, text]) => h('button', {cls: layers[k] ? 'on' : '', onclick: () => toggle(k)}, text)),
        h('button', {onclick: resetView}, 'Reset view'),
        h('button', {onclick: leaveVeyra, title: 'zoom out to the galaxy group'}, '↥ Group'),
        input, list);
}
function toggle(k) {
    layers[k] = !layers[k];
    if (k === 'trade' || k === 'lanes') {
        for (const l of lanes) if (l.trade > 0) graph.updateEdge(l.id, {animated: layers.trade && layers.lanes});
    }
    renderTools();
    graph.repaint();
}
function renderAll() {
    renderTools();
    renderPanel();
    renderRoute();
    updateReadout();
    if (mode === 'galaxy' && zone) {
        document.getElementById('eyebrow').textContent = `Invented galaxy group · ${GALAXIES.length} members`;
        document.getElementById('heading').textContent = `The ${GROUP.name}`;
        document.getElementById('lede').textContent = 'Veyra and its neighbours over three million light years. Each galaxy is a painted texture on its own tilted disc and an NGraph node; keep zooming into Veyra and the same canvas becomes its star atlas.';
        return;
    }
    document.getElementById('eyebrow').textContent = mode === 'galaxy' ? 'Invented galaxy · Veyra Spiral' : `System view · ${CLASSES[sysView.s.cls].text}`;
    document.getElementById('heading').textContent = mode === 'galaxy' ? 'Atlas of the Veyra Spiral' : sysView.s.name;
    document.getElementById('lede').textContent = mode === 'galaxy'
        ? 'A hundred thousand light years, six powers and the lanes between them. Every system is an NGraph node, every hyperlane an edge — the tilted disc, territories, grid and flight path are a projection and two overlays around it.'
        : 'The star and its planets are NGraph nodes again; orbits, belt, rings, moons and the day/night shading are drawn by the overlays. Hover a planet for its yields.';
}

// ==== start ==================================================================================
computeT();
graph.setData(galaxyNodes(), galaxyEdges());
applyZone();
renderAll();
requestAnimationFrame(frame);

const params = new URLSearchParams(location.search);
const find = (v) => v && (sysById.get(v) ?? systems.find((s) => s.name.toLowerCase() === v.toLowerCase()));
if (find(params.get('route'))) { plotCourse(find(params.get('route')).id); }
if (find(params.get('select'))) focusSystem(find(params.get('select')).id);
if (find(params.get('open'))) openSystem(find(params.get('open')).id);
window.atlas = {graph, systems, lanes, FACTIONS, GALAXIES, plotCourse, openSystem, selectSystem, selectGalaxy, flyToGalaxy, enterVeyra, leaveVeyra, cams};
