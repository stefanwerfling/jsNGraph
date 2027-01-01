/**
 * jsngraph/panel — control panels as wiring diagrams: PanelBoard (enclosure with
 * DIN rails, modules with terminals and LEDs, wire ducts, field devices, every
 * conductor routed through the ducts; live LEDs, lamp light, active / broken wires,
 * pulses), the pure PanelLayout (routing) and PanelNet (what is connected), and
 * LightingController (push-button lighting logic: short / long / double press,
 * relays, dimmers, scenes).
 * Importing this subpath alone keeps the other parts out of a bundle;
 * `jsngraph` itself still exports everything.
 */
export { PanelBoard } from './panel/PanelBoard';
export type { PanelBoardOptions, PanelBoardEvents, PanelBoardColors, PanelHit } from './panel/PanelBoard';
export { PanelLayout } from './panel/PanelLayout';
export type {
    PanelPoint, PanelRect, PanelTerminalBox, PanelModuleBox, PanelDeviceBox, PanelDuct, PanelLayoutOptions, PanelLayoutResult
} from './panel/PanelLayout';
export { PanelNet } from './panel/PanelNet';
export { LightingController } from './panel/LightingController';
export type {
    LightPress, LightAction, LightOutput, LightOutputState, LightMatrix, LightingControllerOptions, LightEvent
} from './panel/LightingController';
export type {
    PanelModuleKind, PanelModule, PanelDeviceKind, PanelDevice, PanelWireKind, PanelWire, PanelData, PanelChannelState, PanelDeviceState,
    PanelWireState
} from './panel/PanelTypes';
