/**
 * jsngraph/office — an office floor for a badge / attendance dashboard:
 * OfficeFloor (desks, rooms and team zones in 3D on one canvas, people walking
 * A* routes to their desk, desks lighting up as they fill), the pure
 * OfficeLayout (desk parts, walls, benches, walking grid + routes) and the pure
 * OfficeRoster (teams, badge taps, desk hand-out, leave, attendance counts).
 */
export { OfficeFloor } from './office/OfficeFloor';
export type { OfficeOccupant, OfficeThemeTokens, OfficeFloorOptions, OfficeDeskHit, OfficeFloorEvents, OfficeWalkOptions } from './office/OfficeFloor';
export { OfficeLayout } from './office/OfficeLayout';
export type { OfficePartBox, OfficeWallPiece, OfficeGrid, OfficePropPart } from './office/OfficeLayout';
export { OfficeRoster } from './office/OfficeRoster';
export type {
    OfficeTeam, OfficePerson, OfficeLeave, OfficeLeaveKind, OfficeLeaveStatus, OfficeVisit, OfficeSeat, OfficeRosterData, OfficeStatus,
    OfficeTapResult, OfficeMoveResult, OfficeDayCount
} from './office/OfficeRoster';
export type {
    OfficePoint, OfficeFacing, OfficeDesk, OfficeZone, OfficeSide, OfficeDoor, OfficeRoom, OfficeProp, OfficePlan, OfficeBox, OfficePart,
    OfficeWallItem, OfficeOuterWalls
} from './office/OfficeTypes';
