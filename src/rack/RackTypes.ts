/** Kind of a jack: copper RJ45 or a fiber/SFP cage (drawn lighter, LC plugs). */
export type RackPortKind = 'rj45' | 'sfp';

/**
 * A block of ports on a device front, laid out left → right in `rows`
 * (with two rows, odd numbers on top like most switches), split into
 * groups of `group` ports with a small gap. `from`/`to` are fractions of
 * the front width.
 */
export interface RackPortGroup {
    count: number;
    rows?: 1 | 2;
    group?: number;
    from: number;
    to: number;
    kind?: RackPortKind;
}

/** A cabinet. Sizes in mm; units are standard 44.45 mm rack units. */
export interface RackData {
    id: string;
    name?: string;
    units: number;
    /** Outer width, default 600. */
    width?: number;
    /** Outer depth, default 800. */
    depth?: number;
    /** Plinth height under the cabinet, default 90 (0 for a wall cabinet). */
    base?: number;
    /** Cabinet colour, default the theme's. */
    color?: string;
}

/**
 * A device. Rack-mounted devices sit in units `u` … `u + height − 1` of
 * `rack`; a device with `on` stands on a shelf device (`look: 'shelf'`) at
 * the shelf's height, between `x[0]` and `x[1]` (mm from the rack centre).
 * `rack: null` = not placed (links to it are drawn as cables leaving the rack).
 */
export interface RackDeviceData {
    id: string;
    name?: string;
    rack: string | null;
    /** Lowest unit (1 = bottom). Ignored for shelf devices. */
    u?: number;
    /** Height in units, default 1. */
    height?: number;
    /** Front drawing, a key of the look registry (default 'appliance'). Built-in: see `RackLooks`. */
    look?: string;
    /** Front colour (hex), default '#2b3038'. */
    color?: string;
    /** Depth in mm, default 300. */
    depth?: number;
    ports?: RackPortGroup[];
    /** Big text on the front (brand), and a smaller second line. */
    label?: string;
    sublabel?: string;
    /** Names per port number ('WAN', 'LAN 1'); default 'Port n'. */
    portNames?: Record<number, string>;
    /** Shelf device this one stands on (same rack). */
    on?: string;
    /** Shelf devices: horizontal extent in mm (−241 … 241 is the full 19" width). */
    x?: [number, number];
    /** Shelf devices: height in mm. */
    heightMm?: number;
    /** The internet hand-off: path tracing ends here. */
    uplink?: boolean;
    /** PoE budget in watts (marks the device as a PoE source). */
    poeBudget?: number;
    /** Free host data, copied along. */
    data?: unknown;
}

export interface RackPortRef {
    device: string;
    port: number;
}

/** The far end of a link that is not a device port (building wiring, an access point …). */
export interface RackExternalEnd {
    label: string;
    sublabel?: string;
}

/** A cable from a port to another port or to an external end. */
export interface RackLinkData {
    id?: string;
    a: RackPortRef;
    b: RackPortRef | RackExternalEnd;
    /** Colour key of the theme's `cables` table (default 'data'). */
    kind?: string;
    /** Overrides the kind colour. */
    color?: string;
    /** Drawn red and ignored by path tracing (e.g. a loop). */
    flagged?: boolean;
    /** Watts this port supplies. */
    poe?: number;
    sublabel?: string;
    /** Free host data, copied along. */
    data?: unknown;
}

export interface RackScene {
    racks: RackData[];
    devices: RackDeviceData[];
    links: RackLinkData[];
}

/** What the pointer is over: a device, one of its ports, or a cable. */
export interface RackHit {
    kind: 'device' | 'port' | 'cable';
    device?: string;
    port?: number;
    link?: string;
}

export type RackViewPreset = 'angle' | 'front';

export interface RackCamera {
    yaw: number;
    pitch: number;
    distance: number;
    /** Look-at point (x across, y into the rack, z up), in mm. */
    tx: number;
    ty: number;
    tz: number;
}
