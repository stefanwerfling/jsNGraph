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
    /** Own floor colour (else the plan floor shows through with a faint tint). */
    floor?: string;
    /** Pattern on that floor (default 'planks'). */
    floorPattern?: 'planks' | 'tiles' | 'carpet' | 'none';
    /** Which sides have walls (default all; false = an open area that only has a floor). */
    walls?: boolean | OfficeSide[];
    /** Sides drawn as glass partitions. */
    glass?: OfficeSide[];
    /** Wall height of this room (default the plan's `wallHeight`). */
    wallHeight?: number;
    /** A warm pool of light on the floor in this colour (e.g. 'rgba(255,196,120,0.22)'). */
    light?: string;
}

/** Free-standing furniture: a plant, a sofa, a printer, a column. */
export interface OfficeProp {
    id?: string;
    /**
     * plant (pot + leaves), sofa (seat, back, arms, cushions), lamp (floor lamp), shelf (bookcase),
     * pouf / coffee (round), table (on legs), meeting (table with chairs round it), rug (flat),
     * printer / column / locker (plain boxes); armchair, foosball, counter (kitchen row, `accent` = top), cone,
     * ladder, barrier (yellow board on posts), paint (three cans), bench, screen (display on a stand, `accent` =
     * picture glow), board (pin board with notes), hub (round console with a glowing ring, `accent` = glow).
     */
    kind: 'plant' | 'sofa' | 'printer' | 'column' | 'locker' | 'table' | 'lamp' | 'shelf' | 'pouf' | 'coffee' | 'meeting' | 'rug'
        | 'armchair' | 'foosball' | 'counter' | 'cone' | 'ladder' | 'barrier' | 'paint' | 'bench' | 'screen' | 'board' | 'hub';
    x: number;
    y: number;
    /** Footprint along x / y (metres; defaults per kind). */
    w?: number;
    h?: number;
    /** Where a sofa / shelf / meeting chair faces (like a desk; default 0 = +y). */
    facing?: OfficeFacing;
    /** Main colour (sofa, pouf, table top, rug). */
    color?: string;
    /** Second colour: the chairs round a meeting table. */
    accent?: string;
    /** Plant size factor (default 1). */
    size?: number;
}

/** Something hung on an outer wall: a window, a picture or a clock. */
export interface OfficeWallItem {
    /** screen: a dark display with a glowing picture (`colors[0]` glow, `colors[1]` frame); board: cork board with notes. */
    kind: 'window' | 'art' | 'clock' | 'screen' | 'board';
    side: OfficeSide;
    /** Offset of the left end along the wall (from the x / y minimum). */
    at: number;
    width: number;
    /** Bottom and top above the floor (window default 0.8 … 2.3, art 1.3 … 2.0). */
    bottom?: number;
    top?: number;
    /** Picture colours. */
    colors?: string[];
    /** Which outline edge (index from `OfficeLayout.outerEdges`) carries it, when several edges face the same way. */
    edge?: number;
}

/** Full-height walls round the floor; only the ones on the far side of the camera are drawn (a cut-away diorama). */
export interface OfficeOuterWalls {
    height?: number;
    thickness?: number;
    items?: OfficeWallItem[];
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
    /** Outer walls (drawn behind the floor for the current view). */
    outerWalls?: OfficeOuterWalls;
    /**
     * Building outline as a right-angled polygon (corners in order, either direction) inside width × depth;
     * default the full rectangle. Slab, outer walls, the walking grid and the fit follow it.
     */
    outline?: OfficePoint[];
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
