import { NpmScheme, VersionScheme } from './VersionScheme';

/** One published release of a package. */
export interface ReleaseData {
    version: string;
    /** Publish time, ms since epoch. */
    date: number;
    /** Dependency name → range in the notation of the version scheme (npm: ^ ~ x * >= < || hyphen). */
    deps?: Record<string, string>;
    deprecated?: boolean;
}

/** A package with its release history. */
export interface ReleasePackage {
    name: string;
    /** Accent colour (default: from the palette by row order). */
    color?: string;
    description?: string;
    releases: ReleaseData[];
}

/**
 * How a dependency range becomes one release: `oldest` = the lowest matching
 * version that existed at install time, `release` = what an install on the
 * release day of the root got (newest matching then), `latest` = what an
 * install today gets, `cursor` = an install at a chosen time.
 */
export type ReleaseStrategy = 'oldest' | 'release' | 'latest' | 'cursor';

export interface SemVer {
    major: number;
    minor: number;
    patch: number;
    pre: string[];
}

/** A release as a bar on its package row: from its date until it was superseded. */
export interface ReleaseSpan {
    id: string;
    name: string;
    version: string;
    sem: SemVer;
    start: number;
    end: number;
    /** Sub-row inside the package row (parallel maintained majors stack). */
    lane: number;
    hasDeps: boolean;
    deprecated: boolean;
    /** First release of its major. */
    majorStart: boolean;
}

/** One dependency edge of a resolved tree. */
export interface ResolvedDep {
    /** Release id of the dependent. */
    from: string;
    name: string;
    range: string;
    /** Release id the range resolved to; null = nothing matched at install time. */
    to: string | null;
    version: string | null;
    /** Depth of the dependent (root = 0). */
    depth: number;
    /** Majors newer than the resolved one that existed at install time (outside the range). */
    behind: number;
    /** Newest version available at install time. */
    newest: string | null;
}

export interface ReleaseTree {
    root: string;
    /** Install time the ranges were resolved at. */
    at: number;
    /** Release id → smallest depth. */
    depth: Map<string, number>;
    edges: ResolvedDep[];
    maxDepth: number;
}

interface Comparator {
    op: '<' | '<=' | '>' | '>=' | '=';
    v: SemVer;
}

interface Partial3 {
    parts: (number | null)[];
    pre: string[];
}

/**
 * Pure release-history maths: npm-style semver (parse, compare, ranges incl.
 * prerelease rules; other notations via a VersionScheme), release spans per package with parallel majors on their
 * own lanes, range resolution at an install time, resolved dependency trees,
 * clients (who resolved to a release), row order by dependency depth and an
 * npm packument converter. No DOM.
 */
export class ReleaseIndex {

    private readonly pkgs = new Map<string, ReleasePackage>();
    /** Releases per package sorted by date. */
    private readonly byDate = new Map<string, ReleaseSpan[]>();
    private readonly spanById = new Map<string, ReleaseSpan>();
    private readonly laneCount = new Map<string, number>();
    private readonly depsById = new Map<string, Record<string, string>>();
    private readonly lastTime: number;
    private readonly scheme: VersionScheme;

    /**
     * `now` = where the newest releases end (default: the latest date + 5 %, at least the newest);
     * `scheme` = version notation (default npm semver, see ReleaseIndex.npm).
     */
    public constructor(packages: ReadonlyArray<ReleasePackage>, now?: number, scheme: VersionScheme = ReleaseIndex.npm) {
        this.scheme = scheme;
        let min = Infinity, max = -Infinity;
        for (const p of packages) {
            this.pkgs.set(p.name, {...p, releases: p.releases.map((r) => ({...r, deps: r.deps ? {...r.deps} : undefined}))});
            for (const r of p.releases) {
                min = Math.min(min, r.date);
                max = Math.max(max, r.date);
            }
        }
        if (!Number.isFinite(min)) {
            min = max = 0;
        }
        this.lastTime = now ?? max + Math.max(ReleaseIndex.DAY, (max - min) * 0.05);
        for (const p of this.pkgs.values()) {
            this.buildSpans(p);
        }
    }

    private static readonly DAY = 86_400_000;

    /** npm semver as a version scheme (the default). */
    public static readonly npm: VersionScheme = new NpmScheme(ReleaseIndex);

    /** Version scheme of this index. */
    public get versionScheme(): VersionScheme {
        return this.scheme;
    }

    // ---- semver ----------------------------------------------------------------------------------------------

    public static id(name: string, version: string): string {
        return `${name}@${version}`;
    }

    /** Parse "1.2.3", "v1.2.3-beta.2+build"; null when not a full version. */
    public static parse(v: string): SemVer | null {
        const m = /^\s*[v=]?\s*(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?\s*$/.exec(v);
        if (m === null) {
            return null;
        }

        return {major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] !== undefined ? m[4].split('.') : []};
    }

    /** Semver precedence: < 0, 0 or > 0. */
    public static compare(a: SemVer, b: SemVer): number {
        const d = a.major - b.major || a.minor - b.minor || a.patch - b.patch;
        if (d !== 0) {
            return d;
        }
        if (a.pre.length === 0 || b.pre.length === 0) {
            return (a.pre.length === 0 ? 1 : 0) - (b.pre.length === 0 ? 1 : 0) || 0;
        }
        for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
            const x = a.pre[i], y = b.pre[i];
            if (x === undefined || y === undefined) {
                return x === undefined ? -1 : 1;
            }
            const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
            if (nx && ny) {
                const c = Number(x) - Number(y);
                if (c !== 0) {
                    return c;
                }
            } else if (nx !== ny) {
                return nx ? -1 : 1;
            } else if (x !== y) {
                return x < y ? -1 : 1;
            }
        }

        return 0;
    }

    public static compareStrings(a: string, b: string): number {
        const x = ReleaseIndex.parse(a), y = ReleaseIndex.parse(b);
        if (x === null || y === null) {
            return x === null ? (y === null ? 0 : -1) : 1;
        }

        return ReleaseIndex.compare(x, y);
    }

    /** Does `version` satisfy the npm range? Prereleases only match a comparator on the same x.y.z with a prerelease. */
    public static satisfies(version: string | SemVer, range: string): boolean {
        const v = typeof version === 'string' ? ReleaseIndex.parse(version) : version;
        if (v === null) {
            return false;
        }

        return ReleaseIndex.parseRange(range).some((set) => {
            if (!set.every((c) => ReleaseIndex.test(v, c))) {
                return false;
            }
            if (v.pre.length === 0) {
                return true;
            }

            return set.some((c) => c.v.pre.length > 0 && c.v.major === v.major && c.v.minor === v.minor && c.v.patch === v.patch);
        });
    }

    /** Range → OR-list of AND-sets of comparators (an empty set matches everything); unknown input matches nothing. */
    private static parseRange(range: string): Comparator[][] {
        const out: Comparator[][] = [];
        for (const raw of range.split('||')) {
            const part = raw.trim();
            const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(part);
            if (hyphen !== null) {
                const a = ReleaseIndex.partial(hyphen[1]!), b = ReleaseIndex.partial(hyphen[2]!);
                if (a === null || b === null) {
                    continue;
                }
                out.push([...ReleaseIndex.desugar('>=', a), ...ReleaseIndex.desugar('<=', b)]);
                continue;
            }
            const tokens = part.replace(/(>=|<=|>|<|=|\^|~)\s+/g, '$1').split(/\s+/).filter((t) => t !== '');
            const set: Comparator[] = [];
            let ok = true;
            for (const t of tokens) {
                const m = /^(>=|<=|>|<|=|\^|~>?|)(.*)$/.exec(t)!;
                const p = ReleaseIndex.partial(m[2]!);
                if (p === null) {
                    ok = false;
                    break;
                }
                set.push(...ReleaseIndex.desugar(m[1] === '~>' ? '~' : m[1]!, p));
            }
            if (ok) {
                out.push(set);
            }
        }

        return out;
    }

    /** "1", "1.2", "1.x", "*", "", "latest" → parts with null for wildcards. */
    private static partial(s: string): Partial3 | null {
        const t = s.trim().replace(/^[v=]/, '');
        if (t === '' || t === '*' || t === 'x' || t === 'X' || t === 'latest') {
            return {parts: [null, null, null], pre: []};
        }
        const m = /^(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(t);
        if (m === null) {
            return null;
        }
        const num = (x: string | undefined): number | null => x === undefined || /^[xX*]$/.test(x) ? null : Number(x);
        const parts = [num(m[1]), num(m[2]), num(m[3])];
        // a wildcard makes everything after it a wildcard
        for (let i = 1; i < 3; i++) {
            if (parts[i - 1] === null) {
                parts[i] = null;
            }
        }

        return {parts, pre: m[4] !== undefined && parts[2] !== null ? m[4].split('.') : []};
    }

    private static v(major: number, minor = 0, patch = 0, pre: string[] = []): SemVer {
        return {major, minor, patch, pre};
    }

    /** Operator + partial version → plain comparators. */
    private static desugar(op: string, p: Partial3): Comparator[] {
        const [M, m, pt] = p.parts as [number | null, number | null, number | null];
        const V = ReleaseIndex.v;
        if (M === null) {
            return op === '<' || op === '>' ? [{op: '<', v: V(0, 0, 0, ['0'])}] : [];
        }
        const lower = V(M, m ?? 0, pt ?? 0, p.pre);
        // exclusive upper bound of the partial itself: 1 → 2.0.0, 1.2 → 1.3.0
        const partialUpper = m === null ? V(M + 1) : pt === null ? V(M, m + 1) : null;
        switch (op) {
            case '^': {
                const upper = M > 0 || m === null ? V(M + 1)
                    : m > 0 || pt === null ? V(0, m + 1)
                        : V(0, 0, pt + 1);

                return [{op: '>=', v: lower}, {op: '<', v: upper}];
            }
            case '~':
                return [{op: '>=', v: lower}, {op: '<', v: m === null ? V(M + 1) : V(M, m + 1)}];
            case '>=':
                return [{op: '>=', v: lower}];
            case '>':
                return [partialUpper !== null ? {op: '>=', v: partialUpper} : {op: '>', v: lower}];
            case '<':
                return [{op: '<', v: lower}];
            case '<=':
                return [partialUpper !== null ? {op: '<', v: partialUpper} : {op: '<=', v: lower}];
            default:
                return partialUpper !== null ? [{op: '>=', v: lower}, {op: '<', v: partialUpper}] : [{op: '=', v: lower}];
        }
    }

    private static test(v: SemVer, c: Comparator): boolean {
        const d = ReleaseIndex.compare(v, c.v);
        switch (c.op) {
            case '<':
                return d < 0;
            case '<=':
                return d <= 0;
            case '>':
                return d > 0;
            case '>=':
                return d >= 0;
            default:
                return d === 0;
        }
    }

    // ---- spans and lanes ---------------------------------------------------------------------------------------

    private buildSpans(p: ReleasePackage): void {
        const list: ReleaseSpan[] = [];
        for (const r of p.releases) {
            const sem = this.scheme.parse(r.version);
            if (sem === null || !Number.isFinite(r.date)) {
                continue;
            }
            const id = ReleaseIndex.id(p.name, r.version);
            list.push({
                id, name: p.name, version: r.version, sem, start: r.date, end: r.date, lane: 0,
                hasDeps: r.deps !== undefined && Object.keys(r.deps).length > 0, deprecated: r.deprecated === true, majorStart: false
            });
            this.depsById.set(id, r.deps ?? {});
        }
        list.sort((a, b) => a.start - b.start || this.scheme.compare(a.version, b.version));

        // a release lasts until the next one of its major; the last of a major until a newer major appears
        const majors = new Map<number, ReleaseSpan[]>();
        for (const s of list) {
            const key = this.scheme.series(s.version);
            (majors.get(key) ?? majors.set(key, []).get(key)!).push(s);
        }
        const firsts = [...majors.values()].map((l) => ({version: l[0]!.version, start: l[0]!.start}));
        const intervals: {key: number; start: number; end: number}[] = [];
        for (const [key, l] of majors) {
            l[0]!.majorStart = true;
            for (let i = 0; i < l.length; i++) {
                const s = l[i]!;
                const next = l[i + 1];
                if (next !== undefined) {
                    s.end = next.start;
                    continue;
                }
                const newer = firsts.filter((f) => this.scheme.compare(f.version, s.version) > 0 && f.start >= s.start).map((f) => f.start);
                s.end = newer.length > 0 ? Math.min(...newer) : this.lastTime;
                if (s.end <= s.start) {
                    s.end = s.start + 1;
                }
            }
            intervals.push({key, start: l[0]!.start, end: l[l.length - 1]!.end});
        }
        // greedy lanes: a major goes on the first lane that is free when it starts
        intervals.sort((a, b) => a.start - b.start);
        const laneEnd: number[] = [];
        const laneOf = new Map<number, number>();
        for (const iv of intervals) {
            let lane = laneEnd.findIndex((e) => e <= iv.start);
            if (lane < 0) {
                lane = laneEnd.length;
                laneEnd.push(iv.end);
            } else {
                laneEnd[lane] = iv.end;
            }
            laneOf.set(iv.key, lane);
        }
        for (const [key, l] of majors) {
            for (const s of l) {
                s.lane = laneOf.get(key) ?? 0;
            }
        }
        this.byDate.set(p.name, list);
        this.laneCount.set(p.name, Math.max(1, laneEnd.length));
        for (const s of list) {
            this.spanById.set(s.id, s);
        }
    }

    // ---- queries -------------------------------------------------------------------------------------------

    /** End of the time axis (the newest releases run up to here). */
    public get now(): number {
        return this.lastTime;
    }

    public names(): string[] {
        return [...this.pkgs.keys()];
    }

    public pkg(name: string): ReleasePackage | undefined {
        return this.pkgs.get(name);
    }

    /** Releases of a package sorted by date. */
    public spans(name: string): ReadonlyArray<Readonly<ReleaseSpan>> {
        return this.byDate.get(name) ?? [];
    }

    public span(id: string): Readonly<ReleaseSpan> | undefined {
        return this.spanById.get(id);
    }

    public lanes(name: string): number {
        return this.laneCount.get(name) ?? 1;
    }

    public deps(id: string): Readonly<Record<string, string>> {
        return this.depsById.get(id) ?? {};
    }

    /** First and last release date over all packages. */
    public extent(): {min: number; max: number} {
        let min = Infinity, max = -Infinity;
        for (const l of this.byDate.values()) {
            for (const s of l) {
                min = Math.min(min, s.start);
                max = Math.max(max, s.start);
            }
        }

        return Number.isFinite(min) ? {min, max} : {min: 0, max: 0};
    }

    /** Releases current at time t (one per lane at most). */
    public inEffect(name: string, t: number): Readonly<ReleaseSpan>[] {
        return this.spans(name).filter((s) => s.start <= t && t < s.end);
    }

    /** Newest non-prerelease version published up to `at`. */
    public newestAt(name: string, at: number): Readonly<ReleaseSpan> | null {
        let best: ReleaseSpan | null = null;
        for (const s of this.byDate.get(name) ?? []) {
            if (s.start <= at && s.sem.pre.length === 0 && (best === null || this.scheme.compare(s.version, best.version) > 0)) {
                best = s;
            }
        }

        return best;
    }

    /** The release a range resolves to for an install at `at` (`oldest` = lowest match, otherwise the newest). */
    public resolve(name: string, range: string, at: number, pick: 'oldest' | 'newest' = 'newest'): Readonly<ReleaseSpan> | null {
        let best: ReleaseSpan | null = null;
        for (const s of this.byDate.get(name) ?? []) {
            if (s.start > at || !this.scheme.satisfies(s.version, range)) {
                continue;
            }
            const d = best === null ? 0 : this.scheme.compare(s.version, best.version);
            if (best === null || (pick === 'oldest' ? d < 0 : d > 0)) {
                best = s;
            }
        }

        return best;
    }

    /** Install time of a strategy for a root release (`cursor` uses `cursor`, never before the root). */
    public installTime(rootId: string, strategy: ReleaseStrategy, cursor?: number | null): number {
        const root = this.spanById.get(rootId);
        const start = root?.start ?? 0;
        if (strategy === 'latest') {
            return Math.max(start, this.lastTime);
        }
        if (strategy === 'cursor' && cursor !== undefined && cursor !== null) {
            return Math.max(start, cursor);
        }

        return start;
    }

    /** Breadth-first resolved dependency tree of a release (each release once, at its smallest depth). */
    public tree(rootId: string, strategy: ReleaseStrategy, cursor?: number | null, maxNodes = 2000): ReleaseTree {
        const at = this.installTime(rootId, strategy, cursor);
        const depth = new Map<string, number>([[rootId, 0]]);
        const edges: ResolvedDep[] = [];
        const seen = new Set<string>();
        const queue = [rootId];
        let maxDepth = 0;
        const pick = strategy === 'oldest' ? 'oldest' : 'newest';
        while (queue.length > 0) {
            const id = queue.shift()!;
            const d = depth.get(id)!;
            for (const [name, range] of Object.entries(this.deps(id))) {
                const to = this.resolve(name, range, at, pick);
                const newest = this.newestAt(name, at);
                const key = `${id}>${name}`;
                if (seen.has(key)) {
                    continue;
                }
                seen.add(key);
                edges.push({
                    from: id, name, range, to: to?.id ?? null, version: to?.version ?? null, depth: d,
                    behind: to !== null && newest !== null ? Math.max(0, newest.sem.major - to.sem.major) : 0,
                    newest: newest?.version ?? null
                });
                if (to !== null && !depth.has(to.id) && depth.size < maxNodes) {
                    depth.set(to.id, d + 1);
                    maxDepth = Math.max(maxDepth, d + 1);
                    queue.push(to.id);
                }
            }
        }

        return {root: rootId, at, depth, edges, maxDepth};
    }

    /**
     * Releases that resolve to `id`: every release with a range on its package
     * that (installed at its own release time, or today for `latest`) picks it.
     */
    public clients(id: string, strategy: ReleaseStrategy): string[] {
        const target = this.spanById.get(id);
        if (target === undefined) {
            return [];
        }
        const out: string[] = [];
        for (const [cid, deps] of this.depsById) {
            const range = deps[target.name];
            if (range === undefined || !this.scheme.satisfies(target.version, range)) {
                continue;
            }
            const c = this.spanById.get(cid)!;
            const at = strategy === 'latest' ? this.lastTime : c.start;
            if (this.resolve(target.name, range, at, strategy === 'oldest' ? 'oldest' : 'newest')?.id === id) {
                out.push(cid);
            }
        }

        return out;
    }

    /**
     * Package order for rows: breadth-first by dependency depth from `root`
     * (over every version's ranges), unreachable packages after; ties by first release.
     */
    public order(root?: string): string[] {
        const first = (n: string): number => this.byDate.get(n)?.[0]?.start ?? Infinity;
        const edges = new Map<string, Set<string>>();
        for (const name of this.pkgs.keys()) {
            const s = new Set<string>();
            for (const span of this.spans(name)) {
                for (const dep of Object.keys(this.deps(span.id))) {
                    if (this.pkgs.has(dep)) {
                        s.add(dep);
                    }
                }
            }
            edges.set(name, s);
        }
        const level = new Map<string, number>();
        if (root !== undefined && this.pkgs.has(root)) {
            level.set(root, 0);
            const q = [root];
            while (q.length > 0) {
                const n = q.shift()!;
                for (const d of edges.get(n) ?? []) {
                    if (!level.has(d)) {
                        level.set(d, level.get(n)! + 1);
                        q.push(d);
                    }
                }
            }
        }

        return [...this.pkgs.keys()].sort((a, b) =>
            (level.get(a) ?? Infinity) - (level.get(b) ?? Infinity) || first(a) - first(b) || (a < b ? -1 : a > b ? 1 : 0));
    }

    /** Row layout: y of each package's top and its lane height. */
    public static rows(order: ReadonlyArray<string>, lanes: (name: string) => number, top: number, laneHeight: number,
        gap: number): {name: string; y: number; h: number; lanes: number}[] {
        let y = top;

        return order.map((name) => {
            const n = Math.max(1, lanes(name));
            const row = {name, y, h: n * laneHeight, lanes: n};
            y += row.h + gap;

            return row;
        });
    }

    /**
     * npm registry packuments (`GET registry.npmjs.org/<name>`) → packages. Releases before `since` are dropped
     * except the newest of each major (so older ranges still resolve).
     */
    public static fromNpm(packuments: ReadonlyArray<unknown>, since = -Infinity): ReleasePackage[] {
        const out: ReleasePackage[] = [];
        for (const raw of packuments) {
            const p = raw as {name?: string; description?: string; time?: Record<string, string>;
                versions?: Record<string, {dependencies?: Record<string, string>; deprecated?: string}>};
            if (typeof p.name !== 'string' || p.versions === undefined) {
                continue;
            }
            const releases: ReleaseData[] = [];
            // before the cut-off keep only the newest release of each major, so ranges still resolve
            const before = new Map<number, {version: string; date: number}>();
            for (const version of Object.keys(p.versions)) {
                const date = Date.parse(p.time?.[version] ?? '');
                const sem = ReleaseIndex.parse(version);
                if (sem !== null && sem.pre.length === 0 && date < since) {
                    const b = before.get(sem.major);
                    if (b === undefined || ReleaseIndex.compareStrings(version, b.version) > 0) {
                        before.set(sem.major, {version, date});
                    }
                }
            }
            const keep = new Set([...before.values()].map((b) => b.version));
            for (const [version, meta] of Object.entries(p.versions)) {
                const date = Date.parse(p.time?.[version] ?? '');
                if (!Number.isFinite(date) || (date < since && !keep.has(version)) || ReleaseIndex.parse(version) === null) {
                    continue;
                }
                releases.push({
                    version, date,
                    ...(meta.dependencies !== undefined ? {deps: {...meta.dependencies}} : {}),
                    ...(meta.deprecated !== undefined ? {deprecated: true} : {})
                });
            }
            out.push({name: p.name, ...(p.description !== undefined ? {description: p.description} : {}), releases});
        }

        return out;
    }

}
