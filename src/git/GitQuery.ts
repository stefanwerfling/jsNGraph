import { GitCommit, GitRef } from './GitTypes';

/**
 * Pure questions about a commit history (parents only, commits outside the
 * data ignored): ancestors, merge base, ahead / behind, which refs contain a
 * commit, first-parent chains.
 */
export class GitQuery {

    private readonly commits = new Map<string, GitCommit>();
    private readonly cache = new Map<string, Set<string>>();

    public constructor(commits: readonly GitCommit[]) {
        for (const c of commits) {
            this.commits.set(c.id, c);
        }
    }

    public has(id: string): boolean {
        return this.commits.has(id);
    }

    public get(id: string): GitCommit | undefined {
        return this.commits.get(id);
    }

    /** The commit and everything it descends from (cached per id). */
    public ancestors(id: string): ReadonlySet<string> {
        const hit = this.cache.get(id);

        if (hit !== undefined) {
            return hit;
        }

        const seen = new Set<string>();
        const stack = [id];

        while (stack.length > 0) {
            const cur = stack.pop() ?? '';

            if (seen.has(cur) || !this.commits.has(cur)) {
                continue;
            }
            seen.add(cur);
            for (const p of this.commits.get(cur)?.parents ?? []) {
                if (!seen.has(p)) {
                    stack.push(p);
                }
            }
        }
        this.cache.set(id, seen);

        return seen;
    }

    /** Whether `a` is `b` or one of its ancestors. */
    public isAncestor(a: string, b: string): boolean {
        return this.ancestors(b).has(a);
    }

    /** Best common ancestor: a common one that no other common one descends from (newest first), or null. */
    public mergeBase(a: string, b: string): string | null {
        const left = this.ancestors(a);
        const common = [...this.ancestors(b)].filter((id) => left.has(id));

        if (common.length === 0) {
            return null;
        }

        const set = new Set(common);
        const best = common.filter((id) => !common.some((o) => o !== id && set.has(o) && this.ancestors(o).has(id)));

        best.sort((x, y) => GitQuery.time(this.commits.get(y)) - GitQuery.time(this.commits.get(x)) || (x < y ? -1 : 1));

        return best[0] ?? null;
    }

    /** Commits only in `a` (ahead) and only in `b` (behind). */
    public aheadBehind(a: string, b: string): {ahead: number; behind: number} {
        const left = this.ancestors(a);
        const right = this.ancestors(b);
        let ahead = 0;
        let behind = 0;

        left.forEach((id) => {
            if (!right.has(id)) {
                ahead++;
            }
        });
        right.forEach((id) => {
            if (!left.has(id)) {
                behind++;
            }
        });

        return {ahead: ahead, behind: behind};
    }

    /** Commits reachable from `a` but not from `b`, newest first (`git log b..a`). */
    public range(b: string, a: string): string[] {
        const right = this.ancestors(b);
        const out = [...this.ancestors(a)].filter((id) => !right.has(id));

        out.sort((x, y) => GitQuery.time(this.commits.get(y)) - GitQuery.time(this.commits.get(x)));

        return out;
    }

    /** Refs whose target reaches `id`. */
    public containing(id: string, refs: readonly GitRef[]): GitRef[] {
        return refs.filter((r) => this.ancestors(r.target).has(id));
    }

    /** First-parent chain from `id` down (at most `limit`). */
    public firstParents(id: string, limit = Infinity): string[] {
        const out: string[] = [];
        let cur: string | undefined = id;

        while (cur !== undefined && this.commits.has(cur) && out.length < limit && !out.includes(cur)) {
            out.push(cur);
            cur = this.commits.get(cur)?.parents[0];
        }

        return out;
    }

    private static time(c: GitCommit | undefined): number {
        if (c === undefined) {
            return 0;
        }

        const t = typeof c.date === 'number' ? c.date : Date.parse(c.date);

        return Number.isFinite(t) ? t : 0;
    }

}
