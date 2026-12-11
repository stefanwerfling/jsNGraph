import type { SemVer } from './ReleaseIndex';

/**
 * Version notation of a package ecosystem: how versions order, how a dependency range matches and how
 * versions group into series (lanes of a release row).
 */
export interface VersionScheme {
    /** Short id ("npm", "debian", "apk", "rpm"). */
    readonly id: string;
    /**
     * Normalised shape of a version: the first three numbers (major/minor/patch, drawn as lanes and used for
     * "majors behind") and a non-empty `pre` for prereleases; null when the string is no version of this scheme.
     */
    parse(version: string): SemVer | null;
    /** Precedence of two versions: < 0, 0 or > 0. */
    compare(a: string, b: string): number;
    /** Does the version match the range (scheme notation; empty or "*" matches all)? */
    satisfies(version: string, range: string): boolean;
    /** Series key: versions with the same key share a lane and supersede each other. */
    series(version: string): number;
}

type Op = '<' | '<=' | '=' | '>=' | '>' | '~';

interface Relation {
    op: Op;
    version: string;
}

/**
 * Base of the distribution schemes (Debian, Alpine, rpm): ranges are "op version" relations, several in one
 * range must all hold (comma or space separated), alternatives are separated by "|" or "||".
 */
abstract class RelationScheme implements VersionScheme {

    public abstract readonly id: string;

    /** Operator spelling → meaning (Debian spells strict ones "<<" / ">>"). */
    protected readonly ops: Record<string, Op> = {'<': '<', '<=': '<=', '=': '=', '==': '=', '>=': '>=', '>': '>'};

    private readonly cache = new Map<string, SemVer | null>();

    public abstract compare(a: string, b: string): number;

    /** Numbers of the upstream part and whether it is a prerelease. */
    protected abstract shape(version: string): {nums: number[]; pre: string[]; epoch: number} | null;

    public parse(version: string): SemVer | null {
        let v = this.cache.get(version);
        if (v === undefined) {
            const s = this.shape(version);
            v = s === null ? null : {major: s.nums[0] ?? 0, minor: s.nums[1] ?? 0, patch: s.nums[2] ?? 0, pre: s.pre};
            this.cache.set(version, v);
        }

        return v;
    }

    public series(version: string): number {
        const s = this.shape(version);

        return s === null ? 0 : s.epoch * 1_000_000 + (s.nums[0] ?? 0);
    }

    public satisfies(version: string, range: string): boolean {
        if (this.parse(version) === null) {
            return false;
        }
        const alternatives = range.split(/\s*\|\|?\s*/);

        return alternatives.some((alt) => {
            const rel = this.relations(alt);

            return rel !== null && rel.every((r) => this.test(version, r));
        });
    }

    protected test(version: string, r: Relation): boolean {
        if (r.op === '~') {
            return version === r.version || (version.startsWith(r.version) && !/^\d/.test(version.slice(r.version.length)));
        }

        return RelationScheme.holds(r.op, this.compare(version, r.version));
    }

    /** Does a comparison result satisfy the operator? */
    protected static holds(op: Op, d: number): boolean {
        switch (op) {
            case '=':
                return d === 0;
            case '<':
                return d < 0;
            case '<=':
                return d <= 0;
            case '>':
                return d > 0;
            default:
                return d >= 0;
        }
    }

    /** "op version" list; empty / "*" = no constraint; a bare version means "="; null = unreadable. */
    private relations(range: string): Relation[] | null {
        const t = range.trim();
        if (t === '' || t === '*') {
            return [];
        }
        const out: Relation[] = [];
        const re = /(<<|>>|<=|>=|==|=|<|>|~=?)?\s*([^\s,<>=~][^\s,<>=]*)/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(t)) !== null) {
            const spelled = m[1] ?? '=';
            const op = spelled.startsWith('~') ? '~' : this.ops[spelled];
            if (op === undefined) {
                return null;
            }
            out.push({op, version: m[2]!});
        }

        return out.length > 0 ? out : null;
    }

    /** First up to three numbers of a string. */
    protected static numbers(s: string): number[] {
        return (s.match(/\d+/g) ?? []).slice(0, 3).map(Number);
    }

}

/** npm semver (the default scheme of the release graph). */
export class NpmScheme implements VersionScheme {

    public readonly id = 'npm';

    public constructor(private readonly impl: {
        parse(v: string): SemVer | null;
        compareStrings(a: string, b: string): number;
        satisfies(v: string, range: string): boolean;
    }) {
    }

    public parse(version: string): SemVer | null {
        return this.impl.parse(version);
    }

    public compare(a: string, b: string): number {
        return this.impl.compareStrings(a, b);
    }

    public satisfies(version: string, range: string): boolean {
        return this.impl.satisfies(version, range);
    }

    /** 0.x minors are breaking lines of their own. */
    public series(version: string): number {
        const s = this.impl.parse(version);
        if (s === null) {
            return 0;
        }

        return s.major === 0 ? -1 - s.minor : s.major;
    }

}

/**
 * Debian / Ubuntu (dpkg): "[epoch:]upstream[-revision]", compared like dpkg (letters before other characters,
 * "~" before everything, even the end); relations "<<", "<=", "=", ">=", ">>" (old "<" / ">" mean "<=" / ">=").
 */
export class DebianScheme extends RelationScheme {

    public readonly id = 'debian';

    protected override readonly ops: Record<string, Op> = {'<<': '<', '<=': '<=', '<': '<=', '=': '=', '>=': '>=', '>': '>=', '>>': '>'};

    public static split(version: string): {epoch: number; upstream: string; revision: string} {
        const v = version.trim();
        const colon = v.indexOf(':');
        const epoch = colon > 0 && /^\d+$/.test(v.slice(0, colon)) ? Number(v.slice(0, colon)) : 0;
        const rest = colon > 0 ? v.slice(colon + 1) : v;
        const dash = rest.lastIndexOf('-');

        return dash > 0 ? {epoch, upstream: rest.slice(0, dash), revision: rest.slice(dash + 1)} : {epoch, upstream: rest, revision: ''};
    }

    public compare(a: string, b: string): number {
        const x = DebianScheme.split(a), y = DebianScheme.split(b);

        return Math.sign(x.epoch - y.epoch || DebianScheme.verrevcmp(x.upstream, y.upstream) || DebianScheme.verrevcmp(x.revision, y.revision));
    }

    /** dpkg's verrevcmp. */
    public static verrevcmp(a: string, b: string): number {
        const order = (c: string | undefined): number => {
            if (c === undefined || c === '' || (c >= '0' && c <= '9')) {
                return 0;
            }
            if (/[A-Za-z]/.test(c)) {
                return c.charCodeAt(0);
            }

            return c === '~' ? -1 : c.charCodeAt(0) + 256;
        };
        const digit = (c: string | undefined): boolean => c !== undefined && c >= '0' && c <= '9';
        let i = 0, j = 0;
        while (i < a.length || j < b.length) {
            while ((i < a.length && !digit(a[i])) || (j < b.length && !digit(b[j]))) {
                const d = order(a[i]) - order(b[j]);
                if (d !== 0) {
                    return d;
                }
                i++;
                j++;
            }
            while (a[i] === '0') {
                i++;
            }
            while (b[j] === '0') {
                j++;
            }
            let first = 0;
            while (digit(a[i]) && digit(b[j])) {
                if (first === 0) {
                    first = a.charCodeAt(i) - b.charCodeAt(j);
                }
                i++;
                j++;
            }
            if (digit(a[i])) {
                return 1;
            }
            if (digit(b[j])) {
                return -1;
            }
            if (first !== 0) {
                return first;
            }
        }

        return 0;
    }

    protected shape(version: string): {nums: number[]; pre: string[]; epoch: number} | null {
        const s = DebianScheme.split(version);
        if (!/^\d/.test(s.upstream)) {
            return null;
        }

        return {nums: RelationScheme.numbers(s.upstream), pre: s.upstream.includes('~') ? ['~'] : [], epoch: s.epoch};
    }

}

/**
 * Alpine (apk): "1.2.3[letter][_suffix[n]]...[-rN]"; _alpha, _beta, _pre, _rc order before the plain version,
 * _cvs, _svn, _git, _hg, _p after it; relations "<", "<=", "=", ">=", ">" and "~" (fuzzy: same version prefix).
 */
export class ApkScheme extends RelationScheme {

    public readonly id = 'apk';

    private static readonly SUFFIX: Record<string, number> = {alpha: -4, beta: -3, pre: -2, rc: -1, cvs: 1, svn: 2, git: 3, hg: 4, p: 5};

    public static tokens(version: string): {nums: number[]; letter: string; suffixes: [number, number][]; rev: number} | null {
        const m = /^(\d+(?:\.\d+)*)([a-z]?)((?:_[a-z]+\d*)*)(?:-r(\d+))?$/.exec(version.trim());
        if (m === null) {
            return null;
        }
        const suffixes: [number, number][] = [];
        for (const s of m[3]!.split('_').filter((x) => x !== '')) {
            const sm = /^([a-z]+)(\d*)$/.exec(s)!;
            const rank = ApkScheme.SUFFIX[sm[1]!];
            if (rank === undefined) {
                return null;
            }
            suffixes.push([rank, sm[2] === '' ? 0 : Number(sm[2])]);
        }

        return {nums: m[1]!.split('.').map(Number), letter: m[2]!, suffixes, rev: m[4] === undefined ? 0 : Number(m[4])};
    }

    public compare(a: string, b: string): number {
        const x = ApkScheme.tokens(a), y = ApkScheme.tokens(b);
        if (x === null || y === null) {
            return x === null ? (y === null ? Math.sign(a.localeCompare(b)) : -1) : 1;
        }
        for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
            const p = x.nums[i], q = y.nums[i];
            if (p === undefined || q === undefined) {
                return p === undefined ? -1 : 1;
            }
            if (p !== q) {
                return Math.sign(p - q);
            }
        }
        if (x.letter !== y.letter) {
            return x.letter < y.letter ? -1 : 1;
        }
        for (let i = 0; i < Math.max(x.suffixes.length, y.suffixes.length); i++) {
            const [pr, pn] = x.suffixes[i] ?? [0, 0];
            const [qr, qn] = y.suffixes[i] ?? [0, 0];
            if (pr !== qr || pn !== qn) {
                return Math.sign(pr - qr || pn - qn);
            }
        }

        return Math.sign(x.rev - y.rev);
    }

    protected shape(version: string): {nums: number[]; pre: string[]; epoch: number} | null {
        const t = ApkScheme.tokens(version);
        if (t === null) {
            return null;
        }
        const pre = t.suffixes.find(([rank]) => rank < 0);

        return {nums: t.nums.slice(0, 3), pre: pre !== undefined ? [String(pre[0])] : [], epoch: 0};
    }

}

/**
 * RHEL / Fedora / SUSE (rpm): "[epoch:]version[-release]" compared with rpmvercmp ("~" before everything,
 * "^" after the plain version); relations "<", "<=", "=", ">=", ">"; a range without release ignores the release.
 */
export class RpmScheme extends RelationScheme {

    public readonly id = 'rpm';

    public static split(evr: string): {epoch: number; version: string; release: string | null} {
        const v = evr.trim();
        const colon = v.indexOf(':');
        const epoch = colon > 0 && /^\d+$/.test(v.slice(0, colon)) ? Number(v.slice(0, colon)) : 0;
        const rest = colon > 0 ? v.slice(colon + 1) : v;
        const dash = rest.lastIndexOf('-');

        return dash > 0 ? {epoch, version: rest.slice(0, dash), release: rest.slice(dash + 1)} : {epoch, version: rest, release: null};
    }

    public compare(a: string, b: string): number {
        const x = RpmScheme.split(a), y = RpmScheme.split(b);

        return Math.sign(x.epoch - y.epoch || RpmScheme.rpmvercmp(x.version, y.version)
            || RpmScheme.rpmvercmp(x.release ?? '', y.release ?? ''));
    }

    /** A range version without release compares epoch and version only. */
    protected override test(version: string, r: Relation): boolean {
        const want = RpmScheme.split(r.version);
        if (r.op === '~' || want.release !== null) {
            return super.test(version, r);
        }
        const x = RpmScheme.split(version);

        return RelationScheme.holds(r.op, Math.sign(x.epoch - want.epoch || RpmScheme.rpmvercmp(x.version, want.version)));
    }

    /** rpm's rpmvercmp. */
    public static rpmvercmp(a: string, b: string): number {
        if (a === b) {
            return 0;
        }
        const alnum = (c: string | undefined): boolean => c !== undefined && /[A-Za-z0-9]/.test(c);
        let i = 0, j = 0;
        while (i < a.length || j < b.length) {
            while (i < a.length && !alnum(a[i]) && a[i] !== '~' && a[i] !== '^') {
                i++;
            }
            while (j < b.length && !alnum(b[j]) && b[j] !== '~' && b[j] !== '^') {
                j++;
            }
            if (a[i] === '~' || b[j] === '~') {
                if (a[i] !== '~') {
                    return 1;
                }
                if (b[j] !== '~') {
                    return -1;
                }
                i++;
                j++;
                continue;
            }
            if (a[i] === '^' || b[j] === '^') {
                if (i >= a.length) {
                    return -1;
                }
                if (j >= b.length) {
                    return 1;
                }
                if (a[i] !== '^') {
                    return 1;
                }
                if (b[j] !== '^') {
                    return -1;
                }
                i++;
                j++;
                continue;
            }
            if (i >= a.length || j >= b.length) {
                break;
            }
            const numeric = /\d/.test(a[i]!);
            const kind = numeric ? /\d/ : /[A-Za-z]/;
            const si = i, sj = j;
            while (i < a.length && kind.test(a[i]!)) {
                i++;
            }
            while (j < b.length && kind.test(b[j]!)) {
                j++;
            }
            if (sj === j) {
                return numeric ? 1 : -1;
            }
            let x = a.slice(si, i), y = b.slice(sj, j);
            if (numeric) {
                x = x.replace(/^0+/, '');
                y = y.replace(/^0+/, '');
                if (x.length !== y.length) {
                    return x.length > y.length ? 1 : -1;
                }
            }
            if (x !== y) {
                return x < y ? -1 : 1;
            }
        }
        if (i >= a.length && j >= b.length) {
            return 0;
        }

        return i < a.length ? 1 : -1;
    }

    protected shape(version: string): {nums: number[]; pre: string[]; epoch: number} | null {
        const s = RpmScheme.split(version);
        if (!/^\d/.test(s.version)) {
            return null;
        }

        return {nums: RelationScheme.numbers(s.version), pre: s.version.includes('~') ? ['~'] : [], epoch: s.epoch};
    }

}