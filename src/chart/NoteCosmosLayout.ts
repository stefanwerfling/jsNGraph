/** A topic: a planet the notes gather around (a person, a book, a project). */
export interface CosmosTopic {
    id: string;
    label: string;
    /** Free grouping (person, book, project …), shown in the tooltip. */
    kind?: string;
    /** Any CSS hex colour (default from the palette). */
    color?: string;
}

export interface CosmosNote {
    id: string;
    title: string;
    /** Topic id; missing / null = an unsorted note in the inbox field. */
    topic?: string | null;
    tags?: string[];
    /** Dot colour (e.g. by note type); default the topic's, grey for the inbox. */
    color?: string;
    /** Creation time in ms (for `setTime`). */
    created?: number;
}

export interface CosmosLink {
    from: string;
    to: string;
}

export interface CosmosData {
    core?: {label: string; sub?: string};
    topics: CosmosTopic[];
    notes: CosmosNote[];
    links: CosmosLink[];
}

export type CosmosVec = [number, number, number];

export interface CosmosTopicStats {
    notes: number;
    /** Notes without any link: still "to link". */
    unlinked: number;
    /** Links with at least one end in the topic. */
    links: number;
    /** Links that leave the topic. */
    cross: number;
}

export interface CosmosSuggestion {
    id: string;
    score: number;
    shared: string[];
}

export type CosmosLevel = 'near' | 'mid' | 'far';

/**
 * Pure placement for `NoteCosmos`: topics spread through a sphere around a core
 * (slowly turning, faster inside), every topic's notes at the ends of a brush of
 * bristles from its hub, unsorted notes in a flat field below; per-topic counts,
 * link suggestions by shared tags, the zoom level from the camera distance. Deterministic (seeded by ids).
 */
export class NoteCosmosLayout {

    /** Radius of the sphere the topics sit in (world units). */
    public static readonly R0 = 200;

    /**
     * Home positions of n topics inside a sphere of `radius`: a Fibonacci sphere (poles
     * trimmed to ±0.82), each pushed in to 0.5…1 × radius by a seeded hash — big topics
     * (by `weights`, 0…1) stay further out.
     */
    public static topicHomes(n: number, radius = NoteCosmosLayout.R0, seed = 1, weights: readonly number[] = []): CosmosVec[] {
        const out: CosmosVec[] = [];
        const golden = Math.PI * (3 - Math.sqrt(5));

        for (let i = 0; i < n; i++) {
            const z = n === 1 ? 0 : 0.82 * (1 - (2 * (i + 0.5)) / n);
            const r = Math.sqrt(1 - z * z);
            const th = golden * i + NoteCosmosLayout.hash(`th${seed}:${i}`) * 0.9;
            const w = Math.max(0, Math.min(1, weights[i] ?? 0.5));
            const d = radius * (0.5 + 0.3 * NoteCosmosLayout.hash(`d${seed}:${i}`) + 0.2 * w);

            out.push([Math.cos(th) * r * d, Math.sin(th) * r * d, z * d]);
        }

        return out;
    }

    /**
     * Turn angle (degrees) of a point about the z axis after `t` seconds: `speed` °/s at
     * R0 from the axis, faster inside (ω ∝ (R0 / r)^1.5, r floored at 0.25 × R0).
     */
    public static spinAngle(p: Readonly<CosmosVec>, t: number, speed = 1): number {
        const r = Math.max(NoteCosmosLayout.R0 * 0.25, Math.hypot(p[0], p[1]));

        return speed * t * (NoteCosmosLayout.R0 / r) ** 1.5;
    }

    /** Rotates a point about the z axis (degrees). */
    public static rotateZ(p: Readonly<CosmosVec>, deg: number): CosmosVec {
        const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);

        return [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]];
    }

    /** Brush length for n notes. */
    public static brushLength(n: number): number {
        return 18 + 7 * Math.sqrt(Math.max(0, n));
    }

    /**
     * Note offsets of a topic as a brush: every note at the end of a straight bristle from the
     * hub, the bristles fanning (half-angle `spread`°) around a seeded direction that leans
     * outwards from the centre. Lengths 0.35…1 × `length`. Deterministic per seed.
     */
    public static brush(n: number, hub: Readonly<CosmosVec>, length: number, seed: string, spread = 32): CosmosVec[] {
        const hl = Math.hypot(hub[0], hub[1], hub[2]) || 1;
        const rnd = (k: string): number => NoteCosmosLayout.hash(`${seed}${k}`);
        // axis: outward, tilted by a random vector
        const raw: CosmosVec = [hub[0] / hl + (rnd('ax') - 0.5) * 1.4, hub[1] / hl + (rnd('ay') - 0.5) * 1.4, hub[2] / hl + (rnd('az') - 0.5) * 1.4];
        const axis = NoteCosmosLayout.norm(raw);
        // two perpendiculars
        const helper: CosmosVec = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
        const u = NoteCosmosLayout.norm(NoteCosmosLayout.cross(axis, helper));
        const v = NoteCosmosLayout.cross(axis, u);
        const half = (spread * Math.PI) / 180;
        const out: CosmosVec[] = [];

        for (let i = 0; i < n; i++) {
            const a = half * Math.sqrt(rnd(`a${i}`)), b = rnd(`b${i}`) * Math.PI * 2;
            const len = length * (0.35 + 0.65 * Math.sqrt(rnd(`l${i}`)));
            const ca = Math.cos(a), sa = Math.sin(a);
            const d: CosmosVec = [
                axis[0] * ca + (u[0] * Math.cos(b) + v[0] * Math.sin(b)) * sa,
                axis[1] * ca + (u[1] * Math.cos(b) + v[1] * Math.sin(b)) * sa,
                axis[2] * ca + (u[2] * Math.cos(b) + v[2] * Math.sin(b)) * sa
            ];

            out.push([d[0] * len, d[1] * len, d[2] * len]);
        }

        return out;
    }

    public static norm(p: Readonly<CosmosVec>): CosmosVec {
        const l = Math.hypot(p[0], p[1], p[2]) || 1;

        return [p[0] / l, p[1] / l, p[2] / l];
    }

    public static cross(a: Readonly<CosmosVec>, b: Readonly<CosmosVec>): CosmosVec {
        return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    }

    /** Points of the unsorted field: a flat sunflower disc of radius `radius` at height z. */
    public static field(n: number, radius: number, z: number): CosmosVec[] {
        const out: CosmosVec[] = [];
        const golden = Math.PI * (3 - Math.sqrt(5));

        for (let i = 0; i < n; i++) {
            const r = radius * Math.sqrt((i + 0.5) / Math.max(1, n));

            out.push([Math.cos(golden * i) * r, Math.sin(golden * i) * r, z]);
        }

        return out;
    }

    public static noteCounts(notes: readonly CosmosNote[]): Map<string, number> {
        const m = new Map<string, number>();

        for (const n of notes) {
            if (n.topic) {
                m.set(n.topic, (m.get(n.topic) ?? 0) + 1);
            }
        }

        return m;
    }

    /** Links per note id (both directions, unknown ids and self-links ignored, duplicates once). */
    public static adjacency(notes: readonly CosmosNote[], links: readonly CosmosLink[]): Map<string, Set<string>> {
        const m = new Map<string, Set<string>>(notes.map((n) => [n.id, new Set<string>()]));

        for (const l of links) {
            if (l.from === l.to || !m.has(l.from) || !m.has(l.to)) {
                continue;
            }
            m.get(l.from)!.add(l.to);
            m.get(l.to)!.add(l.from);
        }

        return m;
    }

    /** Per topic: notes, notes without links, links touching it, links leaving it. */
    public static stats(data: Pick<CosmosData, 'notes' | 'links'>): Map<string, CosmosTopicStats> {
        const topicOf = new Map(data.notes.map((n) => [n.id, n.topic ?? null]));
        const adj = NoteCosmosLayout.adjacency(data.notes, data.links);
        const out = new Map<string, CosmosTopicStats>();
        const get = (t: string): CosmosTopicStats => {
            let s = out.get(t);

            if (s === undefined) {
                s = {notes: 0, unlinked: 0, links: 0, cross: 0};
                out.set(t, s);
            }

            return s;
        };

        for (const n of data.notes) {
            if (!n.topic) {
                continue;
            }

            const s = get(n.topic);

            s.notes++;
            if ((adj.get(n.id)?.size ?? 0) === 0) {
                s.unlinked++;
            }
        }

        const seen = new Set<string>();

        for (const l of data.links) {
            const a = topicOf.get(l.from), b = topicOf.get(l.to);
            const key = l.from < l.to ? `${l.from}|${l.to}` : `${l.to}|${l.from}`;

            if (a === undefined || b === undefined || l.from === l.to || seen.has(key)) {
                continue;
            }
            seen.add(key);
            for (const t of new Set([a, b])) {
                if (t) {
                    const s = get(t);

                    s.links++;
                    if (a !== b) {
                        s.cross++;
                    }
                }
            }
        }

        return out;
    }

    /**
     * Notes worth linking to `id`: Jaccard of tags, + 0.15 in the same topic, + 0.1 per shared
     * neighbour (max 0.3); existing links and the note itself left out; best `k` with score > 0.
     */
    public static suggest(id: string, data: Pick<CosmosData, 'notes' | 'links'>, k = 3): CosmosSuggestion[] {
        const me = data.notes.find((n) => n.id === id);

        if (me === undefined) {
            return [];
        }

        const adj = NoteCosmosLayout.adjacency(data.notes, data.links);
        const mine = new Set(me.tags ?? []);
        const linked = adj.get(id) ?? new Set<string>();
        const out: CosmosSuggestion[] = [];

        for (const n of data.notes) {
            if (n.id === id || linked.has(n.id)) {
                continue;
            }

            const tags = new Set(n.tags ?? []);
            const shared = [...mine].filter((t) => tags.has(t));
            const union = new Set([...mine, ...tags]).size;
            let score = union > 0 ? shared.length / union : 0;

            if (score === 0) {
                continue;
            }
            if (me.topic && n.topic === me.topic) {
                score += 0.15;
            }

            const common = [...(adj.get(n.id) ?? [])].filter((x) => linked.has(x)).length;

            score += Math.min(0.3, common * 0.1);
            out.push({id: n.id, score, shared});
        }

        return out.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, k);
    }

    /** Zoom level from the camera distance relative to the fitted home distance. */
    public static level(distance: number, home: number): CosmosLevel {
        const f = distance / Math.max(1e-9, home);

        return f < 0.45 ? 'near' : f < 1.15 ? 'mid' : 'far';
    }

    /** Radius that holds everything: the farthest hub + its brush. */
    public static extent(homes: readonly CosmosVec[], maxBrush: number): number {
        return Math.max(NoteCosmosLayout.R0 * 0.6, ...homes.map((p) => Math.hypot(p[0], p[1], p[2]))) + maxBrush;
    }

    /** Deterministic 0…1 hash of a string. */
    public static hash(s: string): number {
        let h = 2166136261;

        for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        h ^= h >>> 13;
        h = Math.imul(h, 0x5bd1e995);
        h ^= h >>> 15;

        return (h >>> 0) / 4294967296;
    }
}
