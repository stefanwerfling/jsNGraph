import { RackBox } from './RackGeometry';
import { RackDeviceData } from './RackTypes';

/**
 * Drawing surface of one device front, handed to a `RackLook`. Coordinates are
 * local millimetres: x from the left edge (0 … width), z from the bottom edge
 * (0 … height); everything lands on the front plane in perspective.
 */
export interface RackFace {
    readonly box: Readonly<RackBox>;
    readonly width: number;
    readonly height: number;
    /** X-ray mode: draw outlines (`rect`'s `xrayStroke`) instead of fills. */
    readonly xray: boolean;
    /** Text colours that read on this face (and in X-ray). */
    readonly ink: string;
    readonly dimInk: string;
    /** Screen px per mm here — skip fine detail when small. */
    readonly scale: number;
    /** Filled rectangle; in X-ray only outlined with `xrayStroke` (null = not drawn). */
    rect(x0: number, z0: number, x1: number, z1: number, fill: string, xrayStroke?: string | null): void;
    /** Text printed on the face, `size` in mm. */
    text(str: string, x: number, z: number, size: number, color: string,
        options?: {align?: CanvasTextAlign; weight?: number; spacing?: number}): void;
    /** Thin line segments [x0, z0, x1, z1] (not drawn in X-ray). */
    lines(segments: ReadonlyArray<readonly [number, number, number, number]>, color: string, widthPx: number): void;
    /** Hex colour darkened (f < 1) or lightened (f > 1). */
    shade(hex: string, f: number): string;
}

/** Draws the details of a device front (ports, ears and the box itself are drawn by the renderer). */
export interface RackLook {
    draw(face: RackFace, device: Readonly<RackDeviceData>): void;
    /** Jack style: dark 'jack' (default) or lighter 'keystone' with port numbers (patch panels). */
    readonly ports?: 'jack' | 'keystone';
    /** Screws on the rack ears (default true for rack-mounted devices). */
    readonly ears?: boolean;
}

/** Status LEDs used by several looks. */
const LED_GLOW = 'rgba(120,255,190,0.7)';

/** Managed switch: brand + model on the left, three status LEDs. */
export class RackSwitchLook implements RackLook {

    public draw(f: RackFace, d: Readonly<RackDeviceData>): void {
        const zc = f.height / 2;

        f.text(d.label ?? '', 18, zc + 5, 7.6, f.ink, {spacing: 0.6, weight: 800});
        f.text(d.sublabel ?? '', 18, zc - 6, 4.4, f.dimInk, {weight: 600, spacing: 0.3});
        this.leds(f, 100, zc);
    }

    protected leds(f: RackFace, x: number, zc: number): void {
        for (let i = 0; i < 3; i++) {
            f.rect(x + i * 7, zc - 1.6, x + 3.5 + i * 7, zc + 1.6, i === 1 ? '#f5b041' : '#34d36b', LED_GLOW);
        }
    }

}

/** Router / gateway / firewall in 1U+: like a switch, plus a vent grille. */
export class RackApplianceLook extends RackSwitchLook {

    public override draw(f: RackFace, d: Readonly<RackDeviceData>): void {
        super.draw(f, d);

        const zc = f.height / 2, x = f.width * 0.27, vent = f.shade(d.color ?? '#2b3038', 0.55);

        for (let i = 0; i < 12; i++) {
            f.rect(x + i * 6.5, zc - 9, x + i * 6.5 + 2.6, zc + 9, vent);
        }
    }

}

/** Patch panel: keystone jacks with numbers, a big label (e.g. 'A') on the left. */
export class RackPatchLook implements RackLook {

    public readonly ports = 'keystone' as const;

    public draw(f: RackFace, d: Readonly<RackDeviceData>): void {
        f.text(d.label ?? '', 22, f.height / 2 - 3, 10, f.ink, {weight: 800, align: 'center'});
    }

}

/** Brush cable manager: a slot with bristles from both sides. */
export class RackBrushLook implements RackLook {

    public draw(f: RackFace): void {
        const zc = f.height / 2;

        f.rect(24, zc - 8, f.width - 24, zc + 8, '#050608');
        if (f.xray || f.scale * 10 < 2.5) {
            return;
        }

        const seg: [number, number, number, number][] = [];

        for (let x = 28; x < f.width - 26; x += 4) {
            seg.push([x, zc + 8, x + 1.2, zc + 0.8], [x, zc - 8, x + 1.2, zc - 0.8]);
        }
        f.lines(seg, 'rgba(70,78,90,0.9)', 0.7);
    }

}

/** Recorder / NAS: label plus `bays` drive bays with handles and LEDs. */
export class RackRecorderLook implements RackLook {

    public constructor(private readonly bays = 4) {
    }

    public draw(f: RackFace, d: Readonly<RackDeviceData>): void {
        const zc = f.height / 2, W = f.width, bh = Math.min(30, f.height / 2 - 8);

        f.text(d.label ?? '', 18, zc + Math.min(14, bh * 0.5), 8, f.ink, {spacing: 0.8, weight: 800});
        f.text(d.sublabel ?? '', 18, zc + Math.min(3, bh * 0.1), 4.8, f.dimInk);
        for (let i = 0; i < this.bays; i++) {
            const x = W * 0.3 + i * W * 0.46 / this.bays, w = W * 0.46 / this.bays - W * 0.015;

            f.rect(x, zc - bh, x + w, zc + bh, '#30353d');
            f.rect(x + 5, zc + bh - 8, x + w - 5, zc + bh - 5, '#596170');
            f.rect(x + w / 2 - 1.5, zc - bh + 4, x + w / 2 + 1.5, zc - bh + 7, '#34d36b', LED_GLOW);
        }
    }

}

/** UPS: label, a status display (lines of `sublabel`, split at '\n'), buttons, vents. */
export class RackUpsLook implements RackLook {

    public draw(f: RackFace, d: Readonly<RackDeviceData>): void {
        const zc = f.height / 2, W = f.width;
        const lcd = f.xray ? 'rgba(140,255,200,0.9)' : '#8ff0a8';
        const lines = this.display(d);

        f.text(d.label ?? '', 18, Math.min(zc + 26, f.height - 8), 6.4, f.ink, {spacing: 0.8, weight: 800});
        f.rect(W * 0.12, zc - 13, W * 0.3, zc + 13, '#24352a', 'rgba(120,255,190,0.6)');
        lines.slice(0, 3).forEach((t, i) => {
            f.text(t, W * 0.21, zc + 4 - i * 9 + (lines.length > 2 ? 4 : 0), 4.6, lcd, {align: 'center', weight: 600});
        });
        for (let i = 0; i < 3; i++) {
            f.rect(W * 0.34 + i * 14, zc - 4, W * 0.34 + i * 14 + 8, zc + 4, '#3a414c');
        }

        const vent = f.shade(d.color ?? '#1a1d22', 0.55), rows = Math.max(2, Math.floor((f.height - 20) / 11));

        for (let r = 0; r < rows; r++) {
            const z = zc - rows * 5.5 + r * 11;
            f.rect(W * 0.5, z, W * 0.8, z + 4, vent);
        }
    }

    /** Lines on the display; override to show live values. */
    protected display(d: Readonly<RackDeviceData>): string[] {
        return (d.sublabel ?? 'ONLINE').split('\n');
    }

}

/** Power distribution: a red switch and `outlets` sockets. */
export class RackPduLook implements RackLook {

    public constructor(private readonly outlets = 8) {
    }

    public draw(f: RackFace): void {
        const zc = f.height / 2, W = f.width, pitch = W * 0.76 / this.outlets;

        f.rect(24, zc - 7, 38, zc + 7, '#c0392b', 'rgba(255,120,120,0.7)');
        for (let i = 0; i < this.outlets; i++) {
            const x = W * 0.16 + i * pitch, w = Math.min(30, pitch * 0.8);

            f.rect(x, zc - 11, x + w, zc + 11, '#2a2f36');
            f.rect(x + w * 0.3, zc - 2, x + w * 0.4, zc + 5, '#050607');
            f.rect(x + w * 0.6, zc - 2, x + w * 0.7, zc + 5, '#050607');
        }
    }

}

/** A desktop device on a shelf: small label top-left, one LED top-right. */
export class RackDesktopLook implements RackLook {

    public readonly ears = false;

    public draw(f: RackFace, d: Readonly<RackDeviceData>): void {
        f.text(d.label ?? '', 5, f.height - 5.5, 4.2, f.dimInk, {weight: 700, spacing: 0.3});
        f.rect(f.width - 9, f.height - 7, f.width - 5.5, f.height - 4, '#34d36b', LED_GLOW);
    }

}

/** Cantilever shelf: drawn on its front lip (vent slots); the plate is drawn by the renderer. */
export class RackShelfLook implements RackLook {

    public readonly ears = false;

    public draw(f: RackFace): void {
        if (f.xray) {
            return;
        }

        const n = 16, start = f.width / 2 - 150;

        for (let i = 0; i < n; i++) {
            f.rect(start + i * 19, 6, start + i * 19 + 6, 12, '#11151a');
        }
    }

}

/** The built-in looks by name. */
export class RackLooks {

    /**
     * Fresh instances of the built-in looks: switch, appliance (also 'light'),
     * patch, brush, recorder, ups, pdu, box (desktop device on a shelf), shelf.
     */
    public static defaults(): Record<string, RackLook> {
        const appliance = new RackApplianceLook();

        return {
            switch: new RackSwitchLook(),
            appliance,
            light: appliance,
            patch: new RackPatchLook(),
            brush: new RackBrushLook(),
            recorder: new RackRecorderLook(),
            ups: new RackUpsLook(),
            pdu: new RackPduLook(),
            box: new RackDesktopLook(),
            shelf: new RackShelfLook()
        };
    }

}
