/** One commit. `parents` first parent first; parents outside the data end in a short stub. */
export interface GitCommit {
    id: string;
    parents: string[];
    /** Full message; the first line is the subject. */
    message: string;
    author?: string;
    email?: string;
    /** ISO string or ms since 1970. */
    date: string | number;
    /** Free host data, passed through. */
    data?: unknown;
}

export type GitRefKind = 'branch' | 'remote' | 'tag' | 'stash';

/** A name pointing at a commit. Remote branches are named "origin/x". */
export interface GitRef {
    name: string;
    kind: GitRefKind;
    target: string;
    /** Pill / lane colour (default: the lane's colour). */
    color?: string;
    /** Remote branch this local branch tracks ("origin/x"). */
    upstream?: string;
}

/** Uncommitted changes, drawn as a dashed row on top of HEAD. */
export interface GitWip {
    label?: string;
    /** Changed file count, shown after the label. */
    files?: number;
}

export interface GitData {
    commits: GitCommit[];
    refs?: GitRef[];
    /** Checked-out branch name, or a commit id when detached. */
    head?: string;
    wip?: GitWip | null;
}
