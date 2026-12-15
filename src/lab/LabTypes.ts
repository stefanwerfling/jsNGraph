/** A network / VLAN: colours links, ports and table rows. */
export interface LabNetwork {
    id: string;
    label: string;
    vlan?: number;
    cidr?: string;
    /** Any CSS colour. */
    color: string;
    note?: string;
}

export type LabPortMedia = 'rj45' | 'sfp' | 'coax' | 'usb';
export type LabState = 'ok' | 'warn' | 'down' | 'idle';

/** A physical port drawn on a card; links attach to it. */
export interface LabPort {
    id: string;
    /** Text above the port (number, speed). */
    label?: string;
    /** Text below the port (what is plugged in). */
    name?: string;
    media?: LabPortMedia;
    /** Rated speed in Mbit/s. */
    speed?: number;
    /** Network the port is in (colours it); several = tagged dots above. */
    network?: string;
    networks?: string[];
    /** Highlight text under the port (e.g. 'exposed host'), drawn in the alert colour. */
    flag?: string;
}

/** A hardware fact: CPU, memory, NIC … */
export interface LabSpec {
    label: string;
    value: string;
    sub?: string;
    icon?: string;
}

/** A service / app tile. */
export interface LabService {
    id?: string;
    name: string;
    sub?: string;
    icon?: string;
    color?: string;
    /** Right-aligned id (e.g. 'CT 152'). */
    tag?: string;
    /** Right-aligned second line (e.g. '.152'). */
    meta?: string;
    /** Monospace address line. */
    url?: string;
    /** Little pills after the name (e.g. 'LAN'). */
    pills?: string[];
    /** Sub-items listed under it (one container, several apps). */
    items?: LabService[];
}

export interface LabPool {
    name: string;
    sub?: string;
    used: number;
    total: number;
    unit?: string;
    /** Number of disk bays drawn. */
    disks?: number;
    note?: string;
    detail?: string;
}

export interface LabRow {
    label: string;
    value?: string;
    color?: string;
}

/** Card content blocks, stacked or side by side. */
export type LabSection =
    | {kind: 'specs'; title?: string; items: LabSpec[]}
    | {kind: 'services'; title?: string; items: LabService[]; columns?: number}
    | {kind: 'apps'; title?: string; sub?: string; groups: Array<{label: string; items: LabService[]}>; columns?: number; width?: number}
    | {kind: 'pools'; title?: string; items: LabPool[]}
    | {kind: 'rows'; title?: string; items: LabRow[]}
    | {kind: 'cards'; title?: string; items: LabCard[]; width?: number}
    | {kind: 'row' | 'stack'; sections: LabSection[]; width?: number};

/** A nested card inside another (a VM, a small device). */
export interface LabCard {
    id?: string;
    title: string;
    sub?: string;
    icon?: string;
    color?: string;
    ip?: string;
    host?: string;
    tag?: string;
    sections?: LabSection[];
}

export interface LabNode {
    id: string;
    /** Name on the tab over the top border. */
    title: string;
    /** Role after the name ('router/firewall'). */
    role?: string;
    /** 'cloud' draws a cloud (the internet); 'device' a card. */
    kind?: 'device' | 'cloud';
    model?: string;
    ip?: string;
    host?: string;
    os?: string;
    note?: string;
    icon?: string;
    /** Accent: tab, icon tile, border tint. */
    color?: string;
    ports?: LabPort[];
    sections?: LabSection[];
    /** Card width in px (default: fits the content). */
    width?: number;
    /** Row (0 = top); default from the links. */
    tier?: number;
    /** Free host data. */
    data?: unknown;
}

export type LabLinkKind = 'cable' | 'wan' | 'vpn' | 'console' | 'wireless';

export interface LabLink {
    id: string;
    from: {node: string; port?: string};
    to: {node: string; port?: string};
    /** Rated / negotiated speed in Mbit/s — sets the line width. */
    speed?: number;
    network?: string;
    kind?: LabLinkKind;
    /** Text beside the drop into the lower end. */
    label?: string;
    /** Links with the same bond id get one ring + `bondLabel`. */
    bond?: string;
    bondLabel?: string;
}

export interface LabPanelRow {
    cells: string[];
    /** Pills on the right (e.g. TCP, UDP). */
    tags?: string[];
    /** Colour bar on the left. */
    color?: string;
    /** Small line under the second cell. */
    sub?: string;
    /** Node / service id this row is about (hover highlights it). */
    ref?: string;
}

export interface LabFlowNode {
    id: string;
    title: string;
    sub?: string;
    icon?: string;
    color?: string;
    tag?: string;
    url?: string;
    col: number;
    row: number;
    /** Drawn as a dashed box (a share, a folder). */
    dashed?: boolean;
    ref?: string;
}

export interface LabFlowEdge {
    from: string;
    to: string;
    label?: string;
    dashed?: boolean;
}

export type LabPanel =
    | {id: string; side: 'left' | 'right'; title: string; sub?: string; kind: 'table'; rows: LabPanelRow[]; width?: number}
    | {id: string; side: 'left' | 'right'; title: string; sub?: string; kind: 'networks'; width?: number}
    | {id: string; side: 'left' | 'right'; title: string; sub?: string; kind: 'legend'; width?: number}
    | {id: string; side: 'left' | 'right'; title: string; sub?: string; kind: 'flow'; nodes: LabFlowNode[]; edges: LabFlowEdge[];
        groups?: Array<{label: string; nodes: string[]}>; width?: number}
    | {id: string; side: 'left' | 'right'; title: string; sub?: string; kind: 'note'; icon?: string; color?: string; width?: number};

export interface LabData {
    title?: string;
    subtitle?: string;
    networks?: LabNetwork[];
    nodes: LabNode[];
    links: LabLink[];
    panels?: LabPanel[];
}

/** Live state for a link (from a check): negotiated speed, state, a note. */
export interface LabLinkState {
    speed?: number;
    state?: LabState;
    note?: string;
    /** Traffic in Mbit/s — travelling dots, more and faster with more. */
    traffic?: number;
}

export interface LabPortState {
    state?: LabState;
    note?: string;
}
