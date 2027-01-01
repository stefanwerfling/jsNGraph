/** What a module is; decides its look. */
export type PanelModuleKind = 'breaker' | 'rcd' | 'psu' | 'controller' | 'input' | 'relay' | 'dimmer' | 'terminal' | 'generic';

/** A DIN-rail module. Terminals are named per side, left to right; a reference is "moduleId:terminal". */
export interface PanelModule {
    id: string;
    label: string;
    sublabel?: string;
    kind?: PanelModuleKind;
    /** Rail index, 0 = top. */
    rail: number;
    /** Width in module units (one unit = one narrow breaker). */
    width: number;
    top?: string[];
    bottom?: string[];
    /** Status LEDs on the front (one per channel). */
    channels?: string[];
    /** Internal connections for tracing, e.g. [['L', 'COM']] — terminals that are one conductor inside. */
    bridges?: Array<[string, string]>;
    /** Accent of the label strip. */
    color?: string;
}

export type PanelDeviceKind = 'button' | 'switch' | 'lamp' | 'strip' | 'sensor' | 'generic';

/** A field device outside the enclosure (wall button, lamp, …). */
export interface PanelDevice {
    id: string;
    label: string;
    sublabel?: string;
    kind: PanelDeviceKind;
    /** Which side of the enclosure it stands on. */
    side: 'left' | 'right';
    terminals: string[];
    bridges?: Array<[string, string]>;
}

/** A kind of conductor (colour in the legend, on the wire and in the traces). */
export interface PanelWireKind {
    id: string;
    label: string;
    color: string;
    /** Dash pattern, e.g. '5 4' for PE. */
    dash?: string;
    /** Second colour of a striped conductor (e.g. green/yellow PE). */
    stripe?: string;
}

/** A conductor from one terminal to another ("moduleOrDeviceId:terminal"). */
export interface PanelWire {
    id: string;
    from: string;
    to: string;
    kind: string;
    label?: string;
}

export interface PanelData {
    /** Number of DIN rails (default: highest module rail + 1). */
    rails?: number;
    modules: PanelModule[];
    devices: PanelDevice[];
    wires: PanelWire[];
    kinds: PanelWireKind[];
}

/** Live state of a status LED. */
export interface PanelChannelState {
    on: boolean;
    /** 0…1 for dimmers (LED brightness). */
    level?: number;
    color?: string;
}

/** Live state of a field device. */
export interface PanelDeviceState {
    /** Lamps: 0…1 light output. */
    level?: number;
    /** Buttons: drawn pushed in. */
    pressed?: boolean;
    /** Warm → cool tint of the light (0 = warm). */
    tint?: number;
    /** Something is wrong with it (red outline). */
    fault?: boolean;
}

/** Live state of a wire. */
export interface PanelWireState {
    /** Carries current / signal now (glow + moving dashes). */
    active?: boolean;
    /** Broken (red cross at the middle, dimmed). */
    broken?: boolean;
}
