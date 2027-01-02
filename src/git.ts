/**
 * jsngraph/git — commit history views: CommitGraph (the graph list of desktop
 * git clients: lanes on a canvas, ref pills, author dots, uncommitted row,
 * virtual rows), the pure GitLayout (row order + lanes like `git log --graph`)
 * and GitQuery (ancestors, merge base, ahead / behind, containing refs).
 * Importing this subpath alone keeps the other parts out of a bundle;
 * `jsngraph` itself still exports everything.
 */
export { CommitGraph } from './git/CommitGraph';
export type { CommitGraphOptions, CommitGraphEvents, CommitGraphHit, CommitGraphColumns, CommitGraphTheme } from './git/CommitGraph';
export { CommitGraphStyles } from './git/CommitGraphStyles';
export { GitLayout } from './git/GitLayout';
export type { GitOrder, GitLayoutOptions, GitNode, GitLink, GitTrack, GitLayoutResult } from './git/GitLayout';
export { GitQuery } from './git/GitQuery';
export type { GitCommit, GitRef, GitRefKind, GitWip, GitData } from './git/GitTypes';
