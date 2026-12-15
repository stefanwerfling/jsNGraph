export type WhVec = [number, number, number];

/** Rack geometry of a high-bay warehouse (metres). Aisles run along +y, side by side along x, z is up. */
export interface WarehouseSpec {
    aisles: number;
    /** Bays (pallet places) along each rack. */
    bays: number;
    /** Storage levels per rack. */
    levels: number;
    /** Width of one bay along the aisle (default 1.45). */
    bayWidth?: number;
    /** Height of one level (default 1.55). */
    levelHeight?: number;
    /** Depth of one rack across the aisle (default 1.3). */
    rackDepth?: number;
    /** Free width of an aisle between its two racks (default 1.7). */
    aisleWidth?: number;
    /** Height of the first beam (default 0.3). */
    firstLevel?: number;
    /** Length of the in-feed conveyor in front of each aisle (default 9). */
    conveyorLength?: number;
    /** Aisle names (default "1", "2", …). */
    labels?: string[];
}

export type WhSide = 'left' | 'right';

/** One storage place: aisle (0-based), rack side seen from the front, bay along the aisle, level from the floor. */
export interface WhCell {
    aisle: number;
    side: WhSide;
    bay: number;
    level: number;
}

export type WhBoxKind = 'upright' | 'beam' | 'rail' | 'conveyor' | 'leg' | 'sign' | 'floor' | 'pallet' | 'load' | 'crane' | 'mover';

/** An axis-aligned box: centre, full size, colour and an optional line pattern. */
export interface WhBox {
    c: WhVec;
    s: WhVec;
    color: string;
    kind: WhBoxKind;
    /** Aisle it belongs to (-1 = none). */
    aisle: number;
    /** Equal divisions along x, y, z drawn as thin lines on the faces (planks, cartons, rollers). */
    pattern?: WhVec;
}

export interface WhResolved extends Required<Omit<WarehouseSpec, 'labels'>> {
    labels: string[];
    pitch: number;
    length: number;
    height: number;
    width: number;
}

export interface WhCraneState {
    aisle: number;
    /** Position along the aisle (m from the front of the racks). */
    y: number;
    /** Height of the lift platform (m). */
    lift: number;
    /** Fork reach: -1 = into the left rack, 0 = centred, 1 = into the right rack. */
    fork?: number;
    carrying?: boolean;
}

export interface WhBounds {
    min: WhVec;
    max: WhVec;
}

/**
 * Pure geometry for `WarehouseView`: resolves a spec, places aisles, cells and
 * pallets, builds the rack structure (uprights, long beams per level, crane
 * rails), the in-feed conveyors, aisle signs and the floor plan, the boxes of a
 * stacker crane, and the clip / ray tests used for slicing and picking.
 */
export class WarehouseLayout {

    public static readonly COLORS = {
        upright: '#8e9ab0', beam: '#2f5bd3', rail: '#6b7280', conveyor: '#cfd3da', leg: '#4b5563', sign: '#f3f4f6',
        pallet: '#a07547', load: '#c8955b', crane: '#d6dae1', fault: '#ef4444', manual: '#f5a524', off: '#4b5563'
    };

    public static resolve(spec: WarehouseSpec): WhResolved {
        const r = {
            aisles: Math.max(1, Math.floor(spec.aisles)),
            bays: Math.max(1, Math.floor(spec.bays)),
            levels: Math.max(1, Math.floor(spec.levels)),
            bayWidth: spec.bayWidth ?? 1.45,
            levelHeight: spec.levelHeight ?? 1.55,
            rackDepth: spec.rackDepth ?? 1.3,
            aisleWidth: spec.aisleWidth ?? 1.7,
            firstLevel: spec.firstLevel ?? 0.3,
            conveyorLength: spec.conveyorLength ?? 9
        };
        const pitch = r.aisleWidth + 2 * r.rackDepth;

        return {
            ...r,
            labels: Array.from({length: r.aisles}, (_, i) => spec.labels?.[i] ?? String(i + 1)),
            pitch,
            length: r.bays * r.bayWidth,
            height: r.firstLevel + r.levels * r.levelHeight + 0.4,
            width: r.aisles * pitch
        };
    }

    /** Centre line (x) of an aisle. */
    public static aisleX(r: WhResolved, aisle: number): number {
        return (aisle - (r.aisles - 1) / 2) * r.pitch;
    }

    /** Centre x of the rack on one side of an aisle. */
    public static rackX(r: WhResolved, aisle: number, side: WhSide): number {
        const off = r.aisleWidth / 2 + r.rackDepth / 2;

        return WarehouseLayout.aisleX(r, aisle) + (side === 'left' ? -off : off);
    }

    /** Height of the beam a level stands on (level 0 = first beam). */
    public static levelZ(r: WhResolved, level: number): number {
        return r.firstLevel + level * r.levelHeight;
    }

    /** Pallet base centre of a cell (on its beams). */
    public static cellPoint(r: WhResolved, cell: WhCell): WhVec {
        return [WarehouseLayout.rackX(r, cell.aisle, cell.side), (cell.bay + 0.5) * r.bayWidth, WarehouseLayout.levelZ(r, cell.level) + 0.06];
    }

    /** "s3-left L4 · C17" (aisle 1-based). */
    public static cellId(cell: WhCell): string {
        return `s${cell.aisle + 1}-${cell.side} L${cell.level} · C${cell.bay}`;
    }

    public static parseCell(id: string): WhCell | null {
        const m = /^s(\d+)-(left|right) L(\d+) · C(\d+)$/.exec(id.trim());

        return m === null ? null : {aisle: Number(m[1]) - 1, side: m[2] as WhSide, level: Number(m[3]), bay: Number(m[4])};
    }

    public static validCell(r: WhResolved, cell: WhCell): boolean {
        return cell.aisle >= 0 && cell.aisle < r.aisles && cell.bay >= 0 && cell.bay < r.bays && cell.level >= 0 && cell.level < r.levels
            && (cell.side === 'left' || cell.side === 'right');
    }

    /** Pallet + load boxes for a pallet of load height `h` (m, without the pallet) standing at `base`; `along` = long side along y. */
    public static palletBoxes(base: WhVec, h: number, color: string, along = false): [WhBox, WhBox] {
        const w = along ? 0.8 : 1.2, d = along ? 1.2 : 0.8;
        const load = Math.max(0.1, h);

        return [
            {c: [base[0], base[1], base[2] + 0.072], s: [w, d, 0.144], color: WarehouseLayout.COLORS.pallet, kind: 'pallet', aisle: -1, pattern: along ? [1, 3, 1] : [3, 1, 1]},
            {c: [base[0], base[1], base[2] + 0.144 + load / 2], s: [w * 0.96, d * 0.96, load], color, kind: 'load', aisle: -1,
                pattern: [2, 2, Math.max(1, Math.round(load / 0.35))]}
        ];
    }

    /** The static rack structure: uprights per bay line, one long beam per level and face, floor + top rails per aisle. */
    public static structure(r: WhResolved): WhBox[] {
        const out: WhBox[] = [];
        const C = WarehouseLayout.COLORS;
        const L = r.length, H = r.height;

        for (let a = 0; a < r.aisles; a++) {
            for (const side of ['left', 'right'] as const) {
                const xc = WarehouseLayout.rackX(r, a, side);
                const faces = [xc - r.rackDepth / 2 + 0.05, xc + r.rackDepth / 2 - 0.05];

                for (let b = 0; b <= r.bays; b++) {
                    for (const x of faces) {
                        out.push({c: [x, b * r.bayWidth, H / 2], s: [0.09, 0.09, H], color: C.upright, kind: 'upright', aisle: a});
                    }
                }
                for (let l = 0; l <= r.levels; l++) {
                    const z = WarehouseLayout.levelZ(r, l) - 0.05;

                    for (const x of faces) {
                        out.push({c: [x, L / 2, z], s: [0.07, L, 0.11], color: C.beam, kind: 'beam', aisle: a});
                    }
                }
            }

            const x = WarehouseLayout.aisleX(r, a);

            out.push({c: [x, L / 2 - 1, 0.04], s: [0.16, L + 2, 0.08], color: C.rail, kind: 'rail', aisle: a});
            out.push({c: [x, L / 2 - 1, H + 0.05], s: [0.18, L + 2, 0.1], color: C.rail, kind: 'rail', aisle: a});
        }

        return out;
    }

    /** In-feed roller conveyor in front of every aisle plus the cross conveyor joining them; legs under each. */
    public static conveyors(r: WhResolved): WhBox[] {
        const out: WhBox[] = [];
        const C = WarehouseLayout.COLORS;
        const len = r.conveyorLength, z = 0.55;

        for (let a = 0; a < r.aisles; a++) {
            const x = WarehouseLayout.aisleX(r, a), y = -1.2 - len / 2;

            out.push({c: [x, y, z], s: [1.0, len, 0.12], color: C.conveyor, kind: 'conveyor', aisle: a,
                pattern: [1, Math.round(len / WarehouseLayout.ROLLER), 1]});
            const legs = Math.max(1, Math.round(len / 2));

            for (let k = 0; k <= legs; k++) {
                const ly = -1.4 - k * ((len - 0.4) / legs);

                for (const dx of [-0.42, 0.42]) {
                    out.push({c: [x + dx, ly, z / 2], s: [0.06, 0.06, z], color: C.leg, kind: 'leg', aisle: a});
                }
            }
        }

        const cy = -1.2 - len - 1.1;
        const x0 = WarehouseLayout.aisleX(r, 0) - 1.5, x1 = WarehouseLayout.aisleX(r, r.aisles - 1) + 1.5;

        out.push({c: [(x0 + x1) / 2, cy, z], s: [x1 - x0, 1.0, 0.12], color: C.conveyor, kind: 'conveyor', aisle: -1,
            pattern: [Math.round((x1 - x0) / WarehouseLayout.ROLLER), 1, 1]});

        return out;
    }

    /** Roller pitch (m) of the conveyor pattern. */
    public static readonly ROLLER = 0.18;

    /** A point on the in-feed of an aisle: t = 0 at the cross conveyor, 1 at the rack front. */
    public static feedPoint(r: WhResolved, aisle: number, t: number): WhVec {
        const len = r.conveyorLength;

        return [WarehouseLayout.aisleX(r, aisle), -1.2 - len + Math.max(0, Math.min(1, t)) * len, 0.61];
    }

    /** A point on the cross conveyor at x. */
    public static crossPoint(r: WhResolved, x: number): WhVec {
        return [x, -1.2 - r.conveyorLength - 1.1, 0.61];
    }

    /** Aisle sign: post + board in front of the aisle; the label is drawn on top by the view. */
    public static sign(r: WhResolved, aisle: number): {post: WhBox; board: WhBox; label: WhVec} {
        const x = WarehouseLayout.aisleX(r, aisle) + r.aisleWidth / 2 + 0.25;

        return {
            post: {c: [x, -0.6, 1.2], s: [0.06, 0.06, 2.4], color: WarehouseLayout.COLORS.leg, kind: 'sign', aisle},
            board: {c: [x, -0.62, 2.3], s: [0.55, 0.04, 0.7], color: WarehouseLayout.COLORS.sign, kind: 'sign', aisle},
            label: [x, -0.66, 2.3]
        };
    }

    /** Stacker crane boxes: bottom carriage, mast, top carriage, lift platform, forks and the carried pallet. */
    public static crane(r: WhResolved, s: WhCraneState, color: string): WhBox[] {
        const x = WarehouseLayout.aisleX(r, s.aisle), y = s.y, H = r.height;
        const lift = Math.max(0.2, Math.min(H - 1, s.lift));
        const fork = Math.max(-1, Math.min(1, s.fork ?? 0)) * (r.aisleWidth / 2 + r.rackDepth / 2);
        const out: WhBox[] = [
            {c: [x, y, 0.25], s: [0.6, 2.6, 0.34], color, kind: 'crane', aisle: s.aisle},
            {c: [x, y - 0.75, H / 2 + 0.2], s: [0.32, 0.32, H - 0.2], color, kind: 'crane', aisle: s.aisle, pattern: [1, 1, Math.round(H / 1.5)]},
            {c: [x, y - 0.3, H - 0.05], s: [0.5, 1.3, 0.22], color, kind: 'crane', aisle: s.aisle},
            {c: [x, y, lift], s: [1.0, 1.3, 0.12], color, kind: 'crane', aisle: s.aisle},
            {c: [x + fork, y, lift + 0.08], s: [1.0, 0.9, 0.04], color: '#9ca3af', kind: 'crane', aisle: s.aisle}
        ];

        if (s.carrying) {
            out.push(...WarehouseLayout.palletBoxes([x + fork, y, lift + 0.1], 1.0, WarehouseLayout.COLORS.load).map((b) => ({...b, kind: 'crane' as const, aisle: s.aisle})));
        }

        return out;
    }

    /** Line segments (x, y, z pairs flattened) of the floor: a grid every `step` m and the bold every 5th line. */
    public static floorGrid(min: [number, number], max: [number, number], step = 2): {fine: number[]; bold: number[]} {
        const fine: number[] = [], bold: number[] = [];
        const x0 = Math.floor(min[0] / step) * step, y0 = Math.floor(min[1] / step) * step;

        for (let x = x0, i = Math.round(x0 / step); x <= max[0] + 1e-9; x += step, i++) {
            (i % 5 === 0 ? bold : fine).push(x, min[1], 0.005, x, max[1], 0.005);
        }
        for (let y = y0, i = Math.round(y0 / step); y <= max[1] + 1e-9; y += step, i++) {
            (i % 5 === 0 ? bold : fine).push(min[0], y, 0.005, max[0], y, 0.005);
        }

        return {fine, bold};
    }

    /** Floor plan: rack footprints with a cross per 5 bays, aisle walk lines, conveyor outlines (stays when racks are sliced away). */
    public static floorPlan(r: WhResolved): number[] {
        const out: number[] = [];
        const z = 0.012;
        const rect = (x0: number, y0: number, x1: number, y1: number): void => {
            out.push(x0, y0, z, x1, y0, z, x1, y0, z, x1, y1, z, x1, y1, z, x0, y1, z, x0, y1, z, x0, y0, z);
        };

        for (let a = 0; a < r.aisles; a++) {
            for (const side of ['left', 'right'] as const) {
                const xc = WarehouseLayout.rackX(r, a, side), x0 = xc - r.rackDepth / 2, x1 = xc + r.rackDepth / 2;

                rect(x0, 0, x1, r.length);
                for (let b = 0; b < r.bays; b += 5) {
                    const y0 = b * r.bayWidth, y1 = Math.min(r.bays, b + 5) * r.bayWidth;

                    out.push(x0, y0, z, x1, y1, z, x1, y0, z, x0, y1, z);
                }
            }

            const x = WarehouseLayout.aisleX(r, a);

            out.push(x - r.aisleWidth / 2 + 0.15, -0.3, z, x - r.aisleWidth / 2 + 0.15, r.length, z);
            out.push(x + r.aisleWidth / 2 - 0.15, -0.3, z, x + r.aisleWidth / 2 - 0.15, r.length, z);
            rect(x - 0.6, -1.2 - r.conveyorLength, x + 0.6, -1.2);
        }

        const cy = -1.2 - r.conveyorLength - 1.1;

        rect(WarehouseLayout.aisleX(r, 0) - 1.6, cy - 0.6, WarehouseLayout.aisleX(r, r.aisles - 1) + 1.6, cy + 0.6);
        rect(-r.width / 2 - 2, -r.conveyorLength - 8, r.width / 2 + 2, r.length + 2);

        return out;
    }

    /** Everything the racks occupy, plus the conveyor zone in front. */
    public static bounds(r: WhResolved): WhBounds {
        return {min: [-r.width / 2, -1.2 - r.conveyorLength - 1.8, 0], max: [r.width / 2, r.length, r.height]};
    }

    /** True when a box's centre lies inside the clip range (null axis = unclipped). */
    public static inClip(c: Readonly<WhVec>, clip: WhClip | null): boolean {
        if (clip === null) {
            return true;
        }

        const ax = ['x', 'y', 'z'] as const;

        return ax.every((k, i) => {
            const range = clip[k];

            return range === undefined || (c[i]! >= Math.min(range[0], range[1]) && c[i]! <= Math.max(range[0], range[1]));
        });
    }

    /** Distance along the ray to an axis-aligned box (slab test), null when missed or behind. */
    public static rayBox(o: Readonly<WhVec>, d: Readonly<WhVec>, c: Readonly<WhVec>, s: Readonly<WhVec>): number | null {
        let t0 = -Infinity, t1 = Infinity;

        for (let i = 0; i < 3; i++) {
            const lo = c[i]! - s[i]! / 2, hi = c[i]! + s[i]! / 2;

            if (Math.abs(d[i]!) < 1e-12) {
                if (o[i]! < lo || o[i]! > hi) {
                    return null;
                }
                continue;
            }

            let a = (lo - o[i]!) / d[i]!, b = (hi - o[i]!) / d[i]!;

            if (a > b) {
                [a, b] = [b, a];
            }
            t0 = Math.max(t0, a);
            t1 = Math.min(t1, b);
            if (t0 > t1) {
                return null;
            }
        }

        return t1 < 0 ? null : Math.max(0, t0);
    }

    /** True when a centre lies on the line of sight eye → target (within `radius`), but not at the target itself — the see-through test of the shader. */
    public static onSightLine(c: Readonly<WhVec>, eye: Readonly<WhVec>, target: Readonly<WhVec>, radius: number): boolean {
        const ab = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
        const len2 = Math.max(1e-6, ab[0]! ** 2 + ab[1]! ** 2 + ab[2]! ** 2);
        const t = Math.max(0, Math.min(1, ((c[0] - eye[0]) * ab[0]! + (c[1] - eye[1]) * ab[1]! + (c[2] - eye[2]) * ab[2]!) / len2));
        const q = [eye[0] + ab[0]! * t, eye[1] + ab[1]! * t, eye[2] + ab[2]! * t];
        const dTarget = Math.hypot(c[0] - target[0], c[1] - target[1], c[2] - target[2]);

        return Math.hypot(c[0] - q[0]!, c[1] - q[1]!, c[2] - q[2]!) < radius && dTarget >= 0.35 && t <= 0.985;
    }

    /** Hex colour → [r, g, b] in 0…1. */
    public static rgb(hex: string): [number, number, number] {
        const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
        const n = m === null ? 0x888888 : parseInt(m[1]!, 16);

        return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
    }

    /** Deterministic 0…1 hash of a string. */
    public static hash(s: string): number {
        let h = 2166136261;

        for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        h ^= h >>> 13;
        h = Math.imul(h, 0x5bd1e995);
        h ^= h >>> 15;

        return (h >>> 0) / 4294967296;
    }
}

/** Slice ranges per axis (metres); a missing axis is not clipped. */
export interface WhClip {
    x?: [number, number];
    y?: [number, number];
    z?: [number, number];
}
