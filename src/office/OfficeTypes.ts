/** A point on the floor (metres; x along the width, y along the depth). */
export interface OfficePoint {
    x: number;
    y: number;
}

/** Facing of a desk: the direction the seated person looks (0 = +y, 90 = +x, 180 = −y, 270 = −x). */
export type OfficeFacing = 0 | 90 | 180 | 270;

/** One workplace: a desk with a monitor and a chair. */
export interface OfficeDesk {
    id: string;
    /** Zone the desk belongs to (team neighbourhood). */
    zone?: string;
    /** Centre of the desk top. */
    x: number;
    y: number;
    facing?: OfficeFacing;
    /** Desk top size (default 1.4 × 0.7 m). */
    width?: number;
    depth?: number;
    /** 'fixed' = someone's own desk, 'hot' = bookable (drawn with a dot on the top). */
    kind?: 'fixed' | 'hot';
}

/** A tinted floor area (a team neighbourhood). */
export interface OfficeZone {
    id: string;
    label: string;
    /** Team id this zone hosts. */
    team?: string;
    color: string;
    x: number;
    y: number;
    w: number;
    h: number;
}

export type OfficeSide = 'n' | 's' | 'e' | 'w';

/** A gap in one wall of a room: side (n = +y edge), offset from the side's start (x or y min) and width. */
export interface OfficeDoor {
    side: OfficeSide;
    at: number;
    width?: number;
}

/** A walled room (meeting, kitchen, reception …) drawn with low cut-away walls. */
export interface OfficeRoom {
    id: string;
    label: string;
    kind?: 'meeting' | 'kitchen' | 'focus' | 'reception' | 'storage' | 'generic';
    x: number;
    y: number;
    w: number;
    h: number;
    doors?: OfficeDoor[];
    /** Seats around a table (meeting rooms; default by size). */
    seats?: number;
}

/** Free-standing furniture: a plant, a sofa, a printer, a column. */
export interface OfficeProp {
    id?: string;
    kind: 'plant' | 'sofa' | 'printer' | 'column' | 'locker' | 'table';
    x: number;
    y: number;
    w?: number;
    h?: number;
}

/** The floor plan. */
export interface OfficePlan {
    /** Floor size (metres). */
    width: number;
    depth: number;
    zones?: OfficeZone[];
    desks: OfficeDesk[];
    rooms?: OfficeRoom[];
    props?: OfficeProp[];
    /** Where people come in (walks start here). */
    entrance: OfficePoint;
    /** Badge reader position (default next to the entrance). */
    reader?: OfficePoint;
    /** Height of the cut-away walls (default 1.1 m). */
    wallHeight?: number;
}

/** An axis-aligned box in metres (z up). */
export interface OfficeBox {
    x0: number;
    x1: number;
    y0: number;
    y1: number;
    z0: number;
    z1: number;
}

/** Which part of a desk a box is. */
export type OfficePart = 'top' | 'leg' | 'monitor' | 'stand' | 'seat' | 'back' | 'wall' | 'prop' | 'table' | 'reader';
