/** A tinted frame around related components ("Inference runtime", "Storage backends"). */
export interface ArchGroup {
    id: string;
    label: string;
    /** Accent colour; frame, tint and label derive from it (default from the built-in pastel palette). */
    color?: string;
    /** Fixed layer (0 = top) instead of the one the edges give. */
    row?: number;
}

export type ArchNodeKind = 'component' | 'actor';

/** One part of the system: a card with a title and the file it lives in, or a round actor (user, client, operator). */
export interface ArchNode {
    id: string;
    label: string;
    /** File / module shown in monospace under the title. */
    file?: string;
    group?: string;
    kind?: ArchNodeKind;
    /** Fixed layer for a node outside any group (0 = top). */
    row?: number;
    /** Free text for the host (description, panels). */
    note?: string;
    /** Link the host may open on click. */
    url?: string;
    data?: Record<string, unknown>;
}

export type ArchEdgeStyle = 'solid' | 'dashed';

export interface ArchEdge {
    /** Default `e<index>`. */
    id?: string;
    from: string;
    to: string;
    label?: string;
    style?: ArchEdgeStyle;
}

export interface ArchData {
    groups?: ArchGroup[];
    nodes: ArchNode[];
    edges: ArchEdge[];
}

export interface ArchRect {
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface ArchPoint {
    x: number;
    y: number;
}
