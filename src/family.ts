/**
 * jsngraph/family — family trees: FamilyTree (an hourglass around one person —
 * pedigree above, siblings and partners beside, descendants below — DOM cards
 * with portraits, tweening re-focus, pan/zoom) and the pure FamilyLayout
 * (view, connector lines, relationship names, paths). Importing this subpath
 * alone keeps the other parts out of a bundle; `jsngraph` itself still exports
 * everything.
 */
export { FamilyTree } from './family/FamilyTree';
export type { FamilyTreeOptions, FamilyTreeEvents, FamilyTheme, FamilyAddRelation } from './family/FamilyTree';
export { FamilyLayout } from './family/FamilyLayout';
export type {
    FamilyIndex, FamilyViewOptions, FamilyBox, FamilyDrawnUnion, FamilyView, FamilyLines, FamilyRelation
} from './family/FamilyLayout';
export { FamilyStyles } from './family/FamilyStyles';
export type { FamilyGender, FamilyEvent, FamilyPerson, FamilyUnion, FamilyData, FamilyRect } from './family/FamilyTypes';
