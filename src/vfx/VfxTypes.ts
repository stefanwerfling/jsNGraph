/** Where particles start: 'sphere' (filled ball), 'ring', 'disc', 'area' (box), 'column' (vertical line). */
export type VfxShape = 'sphere' | 'ring' | 'disc' | 'area' | 'column';

/** One shot of `count` particles. Arena units ≈ px at scale 1; y up, z into the floor. */
export interface VfxBurst {
    type: 'burst';
    count: number;
    /** Seconds (each particle ×0.7…1.3). */
    life: number;
    shape: VfxShape;
    radius: number;
    height: number;
}

/** `rate` particles per second for `duration` seconds. */
export interface VfxStream {
    type: 'stream';
    rate: number;
    life: number;
    duration: number;
    shape: VfxShape;
    radius: number;
    height: number;
}

export type VfxEmitter = VfxBurst | VfxStream;

/** Start velocity: 'out' from the shape, 'up', 'random'; spread 0…100 %, gravity (+ = down), drag per second. */
export interface VfxMotion {
    dir: 'out' | 'up' | 'random';
    speed: number;
    spread: number;
    gravity: number;
    drag: number;
}

/** Value-noise turbulence: strength, detail (feature size ≈ 1000 / scale), constant wind along x. */
export interface VfxTurbulence {
    strength: number;
    scale: number;
    wind: number;
}

/** The floor at y = 0: bounce 0…100 %, optional splat decals (`splatSize`) when a particle lands fast. */
export interface VfxFloor {
    bounce: number;
    splat: 'on' | 'off';
    splatSize: number;
}

export interface VfxModules {
    motion?: VfxMotion;
    noise?: VfxTurbulence;
    collide?: VfxFloor;
}

/** How particles look: sprite mask, gradient over life, blend, size start → end, opacity %, stretch ×10 along the velocity. */
export interface VfxLook {
    sprite: string;
    grad: string;
    blend: 'add' | 'alpha';
    size: number;
    end: number;
    opacity: number;
    stretch: number;
}

export interface VfxBoltParams {
    strikes: number;
    branches: number;
    /** 0…100 %. */
    jitter: number;
    height: number;
    /** A light name from the palette or any CSS colour. */
    color: string;
}

export interface VfxFlashParams {
    color: string;
    radius: number;
    /** 0…100 %. */
    intensity: number;
    /** ms. */
    duration: number;
    /** 0…100 %: share of the duration at full brightness (smooth in/out); 0 = sharp one-shot. */
    hold: number;
    /** 0…100 %. */
    flicker: number;
}

export interface VfxWaveParams {
    color: string;
    radius: number;
    duration: number;
    thickness: number;
}

export interface VfxShakeParams {
    amount: number;
    duration: number;
}

export interface VfxMarkParams {
    /** A mark name (scorch, blood, frost, rune or one registered with the system). */
    kind: string;
    size: number;
    /** Seconds until it starts fading. */
    fade: number;
}

/** Fields every layer has. `key` identifies it across recompiles (a running effect follows edits of the same key). */
export interface VfxLayerBase {
    key: string;
    /** Seconds after the cast. */
    delay: number;
    /** Host data, e.g. the graph nodes / wires the layer came from (`VfxGraph` fills these). */
    nodes?: string[];
    conns?: string[];
}

export interface VfxParticleLayer extends VfxLayerBase {
    kind: 'particles';
    emit: VfxEmitter;
    mods: VfxModules;
    look: VfxLook;
}

export interface VfxBoltLayer extends VfxLayerBase { kind: 'bolt'; p: VfxBoltParams }
export interface VfxFlashLayer extends VfxLayerBase { kind: 'flash'; p: VfxFlashParams }
export interface VfxWaveLayer extends VfxLayerBase { kind: 'wave'; p: VfxWaveParams }
export interface VfxShakeLayer extends VfxLayerBase { kind: 'shake'; p: VfxShakeParams }
export interface VfxMarkLayer extends VfxLayerBase { kind: 'mark'; p: VfxMarkParams }

/** A layer of a kind the library does not know: it lasts `p.duration` ms (if given) and is drawn by a host drawer. */
export interface VfxCustomLayer extends VfxLayerBase {
    kind: string;
    p: Record<string, unknown>;
}

export type VfxLayer = VfxParticleLayer | VfxBoltLayer | VfxFlashLayer | VfxWaveLayer | VfxShakeLayer | VfxMarkLayer;

/** One effect: its layers start together (each after its own delay); `repeat` = seconds between automatic casts. */
export interface VfxEffect {
    id: string;
    repeat: number;
    layers: Array<VfxLayer | VfxCustomLayer>;
}

/** A point on the floor. */
export interface VfxPoint {
    x: number;
    z: number;
}
