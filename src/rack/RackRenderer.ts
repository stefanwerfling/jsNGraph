import { HoloFrame, HoloGeometry, HoloPoint } from '../chart/HoloGeometry';
import { RackBox, RackDims, RackFaceSide, RackGeometry, RackPort, RackVec } from './RackGeometry';
import { RackFace, RackLook } from './RackLooks';
import { RackTheme, RackThemeTokens } from './RackTheme';
import { RackCamera, RackData, RackDeviceData, RackLinkData } from './RackTypes';

/** A device as the renderer sees it: resolved box, ports and look. */
export interface RackDrawDevice {
    readonly device: Readonly<RackDeviceData>;
    readonly box: RackBox;
    readonly ports: ReadonlyArray<RackPort>;
    readonly look: RackLook | undefined;
    /** Ports with a link (by number) and the PoE watts on them. */
    readonly used: ReadonlyMap<number, {poe: number; flagged: boolean}>;
}

/** A cable as sampled polyline from its first plug end. */
export interface RackDrawCable {
    readonly id: string;
    readonly link: Readonly<RackLinkData>;
    readonly pts: ReadonlyArray<RackVec>;
    readonly cum: ReadonlyArray<number>;
    readonly length: number;
    /** +1: traffic dots run from pts[0], −1: towards it. */
    readonly dir: number;
    readonly color: string;
    /** Diameter in mm. */
    readonly width: number;
    /** Jacks this cable is plugged into (one or two). */
    readonly plugs: ReadonlyArray<RackPort>;
    readonly speed: number;
}

/** How strongly something is drawn: dimmed, normal or emphasised. */
export type RackRole = 'dim' | 'normal' | 'hot';

/** Everything one frame needs. */
export interface RackFrameInput {
    ctx: CanvasRenderingContext2D;
    width: number;
    height: number;
    dpr: number;
    camera: RackCamera;
    fov: number;
    rack: Readonly<RackData>;
    devices: ReadonlyArray<RackDrawDevice>;
    cables: ReadonlyArray<RackDrawCable>;
    theme: RackThemeTokens;
    xray: boolean;
    time: number;
    /** Emphasis per device / cable / port (the view decides from hover, selection, trace). */
    deviceRole(id: string): RackRole;
    cableRole(id: string): RackRole;
    /** Port drawn with a ring (hovered). */
    ringPort: {device: string; port: number} | null;
}

/** What was drawn where, for picking (screen px). */
export interface RackFrameHits {
    devices: {id: string; faces: HoloPoint[][]; ports: {n: number; pts: HoloPoint[]}[]}[];
    cables: {id: string; runs: HoloPoint[][]; width: number}[];
}

/** The boxes a cabinet is drawn from. */
export interface RackCabinetParts {
    plinth: RackBox;
    floor: RackBox;
    back: RackBox;
    left: RackBox;
    right: RackBox;
    roof: RackBox;
    stileL: RackBox;
    stileR: RackBox;
    beamT: RackBox;
    beamB: RackBox;
    rails: RackBox[];
    rear: RackBox[];
}

interface ProjectedCable {
    c: RackDrawCable;
    scr: (HoloPoint | null)[];
    inside: HoloPoint[][];
    outside: HoloPoint[][];
    depth: number;
    k: number;
}

/**
 * Canvas painter of `RackView`: floor, cabinet, devices (box, look, ports),
 * cables in front of and behind the frame, plugs, X-ray glow and traffic dots.
 * Every stage is a protected method — subclass and pass it as
 * `RackViewOptions.renderer` to change one part.
 */
export class RackRenderer {

    /** Near plane in mm of view depth. */
    public static readonly NEAR = 30;

    /** Shade factors per face side. */
    protected static readonly FACE: Readonly<Record<RackFaceSide, number>> = {
        front: 1, top: 1.16, bottom: 0.55, left: 0.74, right: 0.68, back: 0.6
    };

    protected ctx!: CanvasRenderingContext2D;
    protected frame!: HoloFrame;
    protected input!: RackFrameInput;
    /** Eye in rack space. */
    protected eye: RackVec = [0, 0, 0];
    protected dims!: RackDims;

    /** Draws one frame and returns what is where. */
    public render(input: RackFrameInput): RackFrameHits {
        this.input = input;
        this.ctx = input.ctx;
        this.dims = RackGeometry.dims(input.rack);
        this.frame = HoloGeometry.frame(input.camera, input.width, input.height, input.fov);
        this.eye = [this.frame.eye[0], this.frame.eye[1], this.frame.eye[2] + input.camera.tz];

        const hits: RackFrameHits = {devices: [], cables: []};

        this.drawBackground();
        this.drawFloor();
        this.drawCabinetInside();

        const items: {d: RackDrawDevice; part: 'body' | 'plate' | 'lip'; box: RackBox}[] = [];

        for (const d of input.devices) {
            if (d.device.look === 'shelf') {
                items.push({d, part: 'plate', box: d.box}, {d, part: 'lip', box: RackGeometry.shelfLip(d.box)});
            } else {
                items.push({d, part: 'body', box: d.box});
            }
        }
        for (const i of RackGeometry.paintOrder(items.map((it) => it.box), this.eye)) {
            const it = items[i]!;
            hits.devices.push(this.drawDevice(it.d, it.part, it.box));
        }

        const rank = {dim: 0, normal: 1, hot: 2};
        const cables = input.cables.map((c) => this.projectCable(c)).filter((p) => p.scr.some((q) => q !== null))
            .sort((a, b) => rank[input.cableRole(a.c.id)] - rank[input.cableRole(b.c.id)] || b.depth - a.depth);

        for (const p of cables) {
            this.drawCable(p, p.inside, true);
        }
        this.drawPlugs(cables.map((p) => p.c));
        this.drawCabinetFront();
        for (const p of cables) {
            this.drawCable(p, p.outside, false);
            hits.cables.push({id: p.c.id, runs: p.outside, width: p.c.width * p.k});
        }

        return hits;
    }

    // ---- projection helpers ------------------------------------------------------------------------

    /** Rack space → screen. */
    protected P(x: number, y: number, z: number): HoloPoint {
        return HoloGeometry.project(this.frame, x, y, z - this.input.camera.tz);
    }

    /** Projected polygon clipped at the near plane, or null. */
    protected poly(pts: ReadonlyArray<RackVec>): HoloPoint[] | null {
        const clipped = RackGeometry.clip(pts, (p) => this.P(p[0], p[1], p[2]).depth, RackRenderer.NEAR);

        return clipped.length ? clipped.map((p) => this.P(p[0], p[1], p[2])) : null;
    }

    protected path(s: ReadonlyArray<HoloPoint>): void {
        const ctx = this.ctx;

        ctx.beginPath();
        ctx.moveTo(s[0]!.x, s[0]!.y);
        for (let i = 1; i < s.length; i++) {
            ctx.lineTo(s[i]!.x, s[i]!.y);
        }
        ctx.closePath();
    }

    /** A rectangle on the plane y = const. */
    protected quad(x0: number, z0: number, x1: number, z1: number, y: number, fill?: string | null, stroke?: string | null): HoloPoint[] | null {
        const s = this.poly([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]]);

        if (s === null) {
            return null;
        }
        this.path(s);
        if (fill) {
            this.ctx.fillStyle = fill;
            this.ctx.fill();
        }
        if (stroke) {
            this.ctx.strokeStyle = stroke;
            this.ctx.stroke();
        }

        return s;
    }

    /** Text on the plane y = const (a local affine fit of the perspective), size in mm. */
    protected planeText(str: string, x: number, y: number, z: number, size: number, color: string,
        o: {align?: CanvasTextAlign; weight?: number; spacing?: number} = {}): void {
        if (str === '') {
            return;
        }

        const O = this.P(x, y, z), A = this.P(x + 1, y, z), C = this.P(x, y, z + 1), ctx = this.ctx, dpr = this.input.dpr;

        if (O.depth < RackRenderer.NEAR || Math.hypot(A.x - O.x, A.y - O.y) * size < 3) {
            return;
        }
        ctx.save();
        ctx.setTransform(dpr * (A.x - O.x), dpr * (A.y - O.y), -dpr * (C.x - O.x), -dpr * (C.y - O.y), dpr * O.x, dpr * O.y);
        ctx.font = `${o.weight ?? 700} ${size}px system-ui, sans-serif`;
        ctx.textAlign = o.align ?? 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = color;
        if (o.spacing !== undefined && 'letterSpacing' in ctx) {
            (ctx as unknown as {letterSpacing: string}).letterSpacing = `${o.spacing}px`;
        }
        ctx.fillText(str, 0, 0);
        ctx.restore();
    }

    /** Draws the faces of a box turned to the eye; returns them projected. */
    protected box(b: RackBox, color: string, o: {inner?: boolean; xfill?: string; xstroke?: string; xwidth?: number} = {}): {side: RackFaceSide; pts: HoloPoint[]}[] {
        const ctx = this.ctx, xr = this.input.xray, out: {side: RackFaceSide; pts: HoloPoint[]}[] = [];

        for (const f of RackGeometry.faces(b, this.eye)) {
            const s = this.poly(f.pts);

            if (s === null) {
                continue;
            }
            this.path(s);
            if (xr) {
                ctx.fillStyle = o.xfill ?? 'rgba(80,150,255,0.05)';
                ctx.fill();
                ctx.strokeStyle = o.xstroke ?? 'rgba(120,180,255,0.4)';
                ctx.lineWidth = o.xwidth ?? 1;
                ctx.stroke();
            } else {
                ctx.fillStyle = RackRenderer.shade(color, (o.inner === true ? 0.8 : 1) * RackRenderer.FACE[f.side]);
                ctx.fill();
                ctx.strokeStyle = 'rgba(0,0,0,0.28)';
                ctx.lineWidth = 0.6;
                ctx.stroke();
            }
            out.push({side: f.side, pts: s});
        }

        return out;
    }

    // ---- scene ---------------------------------------------------------------------------------------

    protected drawBackground(): void {
        const {ctx, width, height, theme, xray} = this.input;
        const g = ctx.createLinearGradient(0, 0, 0, height);

        g.addColorStop(0, xray ? RackTheme.xray.backgroundTop : theme.backgroundTop);
        g.addColorStop(1, xray ? RackTheme.xray.backgroundBottom : theme.backgroundBottom);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
    }

    /** Floor grid fading out around the cabinet, and its soft shadow. */
    protected drawFloor(): void {
        const {ctx, theme, xray} = this.input, m = this.dims, step = 250, ext = 2500;
        const grid = xray ? RackTheme.xray.grid : theme.grid, alpha = xray ? RackTheme.xray.gridAlpha : theme.gridAlpha;
        const buckets: HoloPoint[][] = [[], [], [], []];
        const seg = (ax: number, ay: number, bx: number, by: number): void => {
            const fade = 1 - Math.hypot((ax + bx) / 2, (ay + by) / 2 - m.D / 2) / (ext * 1.05);

            if (fade <= 0) {
                return;
            }

            const pa = this.P(ax, ay, 0), pb = this.P(bx, by, 0);

            if (pa.depth >= RackRenderer.NEAR && pb.depth >= RackRenderer.NEAR) {
                buckets[Math.min(3, Math.floor(fade * 4))]!.push(pa, pb);
            }
        };

        for (let v = -ext; v <= ext; v += step) {
            for (let u = -ext; u < ext; u += step) {
                seg(v, u + m.D / 2, v, u + step + m.D / 2);
                seg(u, v + m.D / 2, u + step, v + m.D / 2);
            }
        }
        ctx.lineWidth = 1;
        buckets.forEach((b, i) => {
            if (b.length === 0) {
                return;
            }
            ctx.strokeStyle = `rgba(${grid},${alpha * (i + 1) / 4})`;
            ctx.beginPath();
            for (let k = 0; k < b.length; k += 2) {
                ctx.moveTo(b[k]!.x, b[k]!.y);
                ctx.lineTo(b[k + 1]!.x, b[k + 1]!.y);
            }
            ctx.stroke();
        });

        const s = this.poly([[-m.W / 2 - 40, -40, 0], [m.W / 2 + 40, -40, 0], [m.W / 2 + 40, m.D + 40, 0], [-m.W / 2 - 40, m.D + 40, 0]]);

        if (s !== null) {
            ctx.save();
            ctx.filter = 'blur(14px)';
            this.path(s);
            ctx.fillStyle = xray ? RackTheme.xray.shadow : theme.shadow;
            ctx.fill();
            ctx.restore();
        }
    }

    /** Named boxes of the cabinet. */
    protected cabinetParts(): RackCabinetParts {
        const {W, D, base, z0, top, H} = this.dims, t = 14;
        const rail = (sg: number, y0: number): RackBox => ({x0: sg < 0 ? -262 : 225, x1: sg < 0 ? -225 : 262, y0, y1: y0 + 8, z0: z0 - 6, z1: top + 2});

        return {
            plinth: {x0: -W / 2 + 24, x1: W / 2 - 24, y0: 24, y1: D - 24, z0: 0, z1: base},
            floor: {x0: -W / 2, x1: W / 2, y0: 0, y1: D, z0: base, z1: base + 14},
            back: {x0: -W / 2, x1: W / 2, y0: D - t, y1: D, z0: base, z1: H},
            left: {x0: -W / 2, x1: -W / 2 + t, y0: 0, y1: D, z0: base, z1: H},
            right: {x0: W / 2 - t, x1: W / 2, y0: 0, y1: D, z0: base, z1: H},
            roof: {x0: -W / 2, x1: W / 2, y0: 0, y1: D, z0: H - t, z1: H},
            stileL: {x0: -W / 2, x1: -W / 2 + 34, y0: -4, y1: 28, z0: base, z1: H},
            stileR: {x0: W / 2 - 34, x1: W / 2, y0: -4, y1: 28, z0: base, z1: H},
            beamT: {x0: -W / 2 + 34, x1: W / 2 - 34, y0: -4, y1: 28, z0: top + 4, z1: H},
            beamB: {x0: -W / 2 + 34, x1: W / 2 - 34, y0: -4, y1: 28, z0: base, z1: z0 - 6},
            rails: [rail(-1, 40), rail(1, 40)],
            rear: [rail(-1, D - 130), rail(1, D - 130)]
        };
    }

    /** Everything of the cabinet behind the devices: inner faces, floor, rails with holes and unit numbers. */
    protected drawCabinetInside(): void {
        const c = this.cabinetParts(), e = this.eye, m = this.dims, theme = this.input.theme, xr = this.input.xray;
        const inner = theme.inner, xo = {xfill: 'rgba(60,120,255,0.035)', xstroke: 'rgba(110,170,255,0.28)'};

        this.box(c.plinth, '#0b0e13', xo);
        this.box(c.back, inner, {...xo, inner: true});
        if (e[0] > c.left.x1) {
            this.box(c.left, inner, {...xo, inner: true});
        }
        if (e[0] < c.right.x0) {
            this.box(c.right, inner, {...xo, inner: true});
        }
        if (e[2] < c.roof.z0) {
            this.box(c.roof, inner, {...xo, inner: true});
        }
        this.box(c.floor, inner, xo);
        for (const r of c.rear) {
            this.box(r, '#2a313c', xo);
        }
        for (const r of c.rails) {
            this.box(r, theme.rail, {...xo, xstroke: 'rgba(120,180,255,0.35)'});
        }

        if (this.P(0, 40, m.z0).k * 9 < 1.4) {
            return;
        }

        const used = new Set<number>();

        for (const d of this.input.devices) {
            if (d.device.on === undefined) {
                for (let u = d.device.u ?? 1; u < (d.device.u ?? 1) + (d.device.height ?? 1); u++) {
                    used.add(u);
                }
            }
        }
        for (let u = 1; u <= this.input.rack.units; u++) {
            const zb = m.z0 + (u - 1) * RackGeometry.RU;

            if (!used.has(u)) {
                for (const sg of [-1, 1]) {
                    for (const off of [6.35, 22.2, 38.1]) {
                        this.quad(sg * 232.5 - 4.5, zb + off - 4.5, sg * 232.5 + 4.5, zb + off + 4.5, 39.5,
                            xr ? null : '#0c0f14', xr ? 'rgba(130,190,255,0.35)' : null);
                    }
                }
            }
            this.planeText(String(u), -252, 39.5, zb + RackGeometry.RU / 2, 8, xr ? 'rgba(150,200,255,0.75)' : theme.unitText,
                {align: 'center', weight: 600});
        }
    }

    /** The cabinet in front of the devices: near side panels, roof, front frame. */
    protected drawCabinetFront(): void {
        const c = this.cabinetParts(), e = this.eye, col = this.input.rack.color ?? this.input.theme.cabinet;
        const xo = {xfill: 'rgba(60,120,255,0.03)', xstroke: 'rgba(110,170,255,0.45)'};

        if (e[0] < c.left.x0) {
            this.box(c.left, col, xo);
        }
        if (e[0] > c.right.x1) {
            this.box(c.right, col, xo);
        }
        if (e[2] > c.roof.z1) {
            this.box(c.roof, col, xo);
        }
        for (const b of [c.beamB, c.beamT, c.stileL, c.stileR]) {
            this.box(b, col, xo);
        }
    }

    // ---- devices -------------------------------------------------------------------------------------

    protected drawDevice(d: RackDrawDevice, part: 'body' | 'plate' | 'lip', b: RackBox): RackFrameHits['devices'][number] {
        const xr = this.input.xray, X = RackTheme.xray, role = this.input.deviceRole(d.device.id);
        const sel = role === 'hot';
        const color = d.device.color ?? '#2b3038';
        const faces = this.box(b, color, {
            xfill: sel ? 'rgba(110,180,255,0.16)' : X.fill,
            xstroke: sel ? X.hot : X.stroke,
            xwidth: sel ? 1.6 : 1
        });
        const hit = {id: d.device.id, faces: faces.map((f) => f.pts), ports: [] as {n: number; pts: HoloPoint[]}[]};
        const front = faces.some((f) => f.side === 'front');

        if (front && part !== 'plate') {
            if (!xr && part === 'body' && RackRenderer.luma(color) > 0.5) {
                // a soft top light on pale fronts
                this.quad(b.x0, b.z1 - (b.z1 - b.z0) * 0.25, b.x1, b.z1, b.y0 - 0.1, 'rgba(255,255,255,0.18)');
            }
            if (part === 'body' && d.device.on === undefined && d.look?.ears !== false) {
                this.drawEars(d, b);
            }
            d.look?.draw(this.face(b, color), d.device);
            if (part === 'body') {
                hit.ports = this.drawPorts(d, b);
            }
        }
        if (!xr && sel && faces.length) {
            this.ctx.lineWidth = 2;
            this.ctx.strokeStyle = this.input.theme.accent;
            for (const f of faces) {
                this.path(f.pts);
                this.ctx.stroke();
            }
        }

        const ring = this.input.ringPort;

        if (ring !== null && ring.device === d.device.id) {
            const p = hit.ports.find((q) => q.n === ring.port);

            if (p !== undefined) {
                this.path(p.pts);
                this.ctx.lineWidth = 2;
                this.ctx.strokeStyle = xr ? '#ffffff' : this.input.theme.accent;
                this.ctx.stroke();
            }
        }

        return hit;
    }

    /** Screws on the rack ears, one pair per unit. */
    protected drawEars(d: RackDrawDevice, b: RackBox): void {
        if (this.input.xray) {
            return;
        }
        for (const x of [b.x0 + 7, b.x1 - 7]) {
            for (let u = 0; u < (d.device.height ?? 1); u++) {
                const z = b.z0 + RackGeometry.RU * u + RackGeometry.RU / 2;
                this.quad(x - 2.5, z - 2.5, x + 2.5, z + 2.5, b.y0 - 0.25, '#8a939f');
            }
        }
    }

    /** The drawing surface a look gets (local mm on the front plane of `b`). */
    protected face(b: RackBox, color: string): RackFace {
        const xr = this.input.xray, light = RackRenderer.luma(color) > 0.55, y = b.y0 - 0.25;
        const ink = xr ? RackTheme.xray.text : light ? '#2b333f' : '#d9dee6';
        const dimInk = xr ? RackTheme.xray.dimText : light ? '#6b7584' : '#8f99a8';
        const X = (x: number): number => b.x0 + x, Z = (z: number): number => b.z0 + z;

        return {
            box: b,
            width: b.x1 - b.x0,
            height: b.z1 - b.z0,
            xray: xr,
            ink,
            dimInk,
            scale: this.P((b.x0 + b.x1) / 2, b.y0, (b.z0 + b.z1) / 2).k,
            rect: (x0, z0, x1, z1, fill, xrayStroke) => {
                if (xr) {
                    if (xrayStroke !== null) {
                        this.quad(X(x0), Z(z0), X(x1), Z(z1), y, null, xrayStroke ?? RackTheme.xray.line);
                    }
                } else {
                    this.quad(X(x0), Z(z0), X(x1), Z(z1), y, fill);
                }
            },
            text: (str, x, z, size, c, o) => this.planeText(str, X(x), y, Z(z), size, c, o),
            lines: (segs, c, w) => {
                if (xr) {
                    return;
                }
                this.ctx.strokeStyle = c;
                this.ctx.lineWidth = w;
                this.ctx.beginPath();
                for (const [x0, z0, x1, z1] of segs) {
                    const a = this.P(X(x0), y - 0.2, Z(z0)), q = this.P(X(x1), y - 0.2, Z(z1));
                    this.ctx.moveTo(a.x, a.y);
                    this.ctx.lineTo(q.x, q.y);
                }
                this.ctx.stroke();
            },
            shade: (hex, f) => RackRenderer.shade(hex, f)
        };
    }

    /** Jacks with link / PoE LEDs (keystone style and numbers for patch looks). */
    protected drawPorts(d: RackDrawDevice, b: RackBox): {n: number; pts: HoloPoint[]}[] {
        const xr = this.input.xray, theme = this.input.theme, keystone = d.look?.ports === 'keystone';
        const small = this.P(b.x0, b.y0, b.z0).k * 10 < 2.2, out: {n: number; pts: HoloPoint[]}[] = [];
        const poeSource = (d.device.poeBudget ?? 0) > 0;

        for (const p of d.ports) {
            const use = d.used.get(p.n);
            const x0 = p.x - p.w / 2, x1 = p.x + p.w / 2, z0 = p.z - p.h / 2, z1 = p.z + p.h / 2, y = b.y0 - 0.3;
            let s: HoloPoint[] | null;

            if (xr) {
                s = this.quad(x0, z0, x1, z1, y, use ? 'rgba(90,255,170,0.25)' : 'rgba(120,180,255,0.06)',
                    use ? 'rgba(120,255,190,0.85)' : 'rgba(140,195,255,0.45)');
            } else {
                s = this.quad(x0, z0, x1, z1, y, p.kind === 'sfp' ? '#97a1ac' : keystone ? '#2f343b' : '#14171b');
                if (s !== null && !small) {
                    if (p.kind === 'sfp') {
                        this.quad(x0 + 1.6, z0 + 1.6, x1 - 1.6, z1 - 1.6, y - 0.1, '#1a1d21');
                    } else {
                        this.quad(x0 + 1.2, z0 + 1.2, x1 - 1.2, z1 - 2.6, y - 0.1, '#07080a');
                    }
                    if (use !== undefined && p.kind !== 'sfp') {
                        this.quad(x0 + 0.8, z1 - 2.3, x0 + 3, z1 - 0.6, y - 0.2, keystone ? '#7d8794' : theme.ledLink);
                        if (use.poe > 0 && poeSource) {
                            this.quad(x1 - 3, z1 - 2.3, x1 - 0.8, z1 - 0.6, y - 0.2, theme.ledPoe);
                        }
                    }
                }
            }
            if (s === null) {
                continue;
            }
            if (keystone && !small) {
                this.planeText(String(p.n), p.x, y - 0.2, z1 + 4.2, 4.4, xr ? 'rgba(160,205,255,0.8)' : '#d7dce3', {align: 'center', weight: 600});
            }
            out.push({n: p.n, pts: s});
        }

        return out;
    }

    // ---- cables --------------------------------------------------------------------------------------

    /** Projects a cable per point and splits it exactly at the front frame plane. */
    protected projectCable(c: RackDrawCable): ProjectedCable {
        const FY = RackGeometry.FRAME_Y;
        const scr = c.pts.map((p) => {
            const q = this.P(p[0], p[1], p[2]);
            return q.depth < RackRenderer.NEAR ? null : q;
        });
        const inside: HoloPoint[][] = [], outside: HoloPoint[][] = [];
        let cur: HoloPoint[] | null = null, curIn = false;
        const close = (): void => {
            if (cur !== null && cur.length > 1) {
                (curIn ? inside : outside).push(cur);
            }
            cur = null;
        };

        for (let i = 0; i < scr.length; i++) {
            const s = scr[i];

            if (s === null || s === undefined) {
                close();
                continue;
            }

            const isIn = c.pts[i]![1] > FY;

            if (cur !== null && isIn !== curIn) {
                const a = c.pts[i - 1]!, b = c.pts[i]!, t = (FY - a[1]) / (b[1] - a[1]);
                const q = this.P(a[0] + (b[0] - a[0]) * t, FY, a[2] + (b[2] - a[2]) * t);

                (cur as HoloPoint[]).push(q);
                close();
                cur = [q];
            }
            cur ??= [];
            curIn = isIn;
            cur.push(s);
        }
        close();

        const ok = scr.filter((q): q is HoloPoint => q !== null);

        return {
            c, scr, inside, outside,
            depth: ok.length ? ok.reduce((a, q) => a + q.depth, 0) / ok.length : 0,
            k: ok.length ? ok.reduce((a, q) => a + q.k, 0) / ok.length : 0
        };
    }

    /** Strokes runs in chunks so the width follows the perspective; `off` shifts towards the top-left light. */
    protected strokeRuns(c: RackDrawCable, runs: ReadonlyArray<HoloPoint[]>, width: (w: number) => number, color: string, alpha: number, off = 0): void {
        const ctx = this.ctx;

        ctx.globalAlpha = alpha;
        ctx.strokeStyle = color;
        for (const r of runs) {
            for (let i = 0; i < r.length - 1; i += 4) {
                const j = Math.min(r.length - 1, i + 4);
                let k = 0;

                for (let q = i; q <= j; q++) {
                    k += r[q]!.k;
                }

                const w = Math.max(1, c.width * k / (j - i + 1)), o = -off * w;

                ctx.lineWidth = width(w);
                ctx.beginPath();
                ctx.moveTo(r[i]!.x + o, r[i]!.y + o);
                for (let q = i + 1; q <= j; q++) {
                    ctx.lineTo(r[q]!.x + o, r[q]!.y + o);
                }
                ctx.stroke();
            }
        }
    }

    protected drawCable(p: ProjectedCable, runs: ReadonlyArray<HoloPoint[]>, inside: boolean): void {
        const ctx = this.ctx, c = p.c, role = this.input.cableRole(c.id), X = RackTheme.xray, theme = this.input.theme;
        const flagged = c.link.flagged === true;

        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (runs.length) {
            if (this.input.xray) {
                const col = flagged ? X.flagged : X.flow, a = role === 'dim' ? 0.18 : role === 'hot' ? 1 : 0.8;

                ctx.globalCompositeOperation = 'lighter';
                this.strokeRuns(c, runs, (w) => w * 4.2, col, 0.07 * a);
                this.strokeRuns(c, runs, (w) => w * 2, col, 0.2 * a);
                this.strokeRuns(c, runs, (w) => w * 0.9, col, 0.85 * a);
                this.strokeRuns(c, runs, (w) => Math.max(0.6, w * 0.3), '#e8f3ff', (role === 'hot' ? 0.9 : 0.5) * a);
                ctx.globalCompositeOperation = 'source-over';
            } else {
                const a = role === 'dim' ? 0.28 : 1, col = flagged ? theme.flagged : c.color;

                if (role === 'hot') {
                    this.strokeRuns(c, runs, (w) => w + 6, theme.accent, 0.28);
                }
                this.strokeRuns(c, runs, (w) => w + 1.4, RackRenderer.shade(col, 0.5), a);
                this.strokeRuns(c, runs, (w) => w, col, a);
                this.strokeRuns(c, runs, (w) => Math.max(0.5, w * 0.28), 'rgba(255,255,255,0.6)', 0.5 * a, 0.18);
            }
        }
        ctx.globalAlpha = 1;
        if (!inside && this.input.xray && role !== 'dim') {
            this.drawDots(c, Math.max(1, c.width * p.k));
        }
    }

    /** RJ45 / LC plugs as boxes (clear body, latch, boot in the cable colour), ordered like the devices. */
    protected drawPlugs(cables: ReadonlyArray<RackDrawCable>): void {
        if (this.P(0, 38, this.input.camera.tz).k * 8 < 1.2) {
            return;
        }

        const theme = this.input.theme, PL = RackGeometry.PLUG, PB = RackGeometry.PLUG_BODY;
        const items: {c: RackDrawCable; box: RackBox; col: string}[] = [];

        for (const c of cables) {
            for (const q of c.plugs) {
                const sfp = q.kind === 'sfp', y0 = q.y - 0.4;
                const bw = q.w * (sfp ? 0.78 : 0.84), bh = q.h * (sfp ? 0.78 : 0.72), zc = q.z - (sfp ? 0 : q.h * 0.08);
                const tw = Math.max(c.width * 1.45, bw * 0.66), th = Math.max(c.width * 1.3, bh * 0.8);

                items.push({c, col: sfp ? theme.plugFiber : theme.plug,
                    box: {x0: q.x - bw / 2, x1: q.x + bw / 2, y0: y0 - PB, y1: y0, z0: zc - bh / 2, z1: zc + bh / 2}});
                if (!sfp) {
                    items.push({c, col: theme.plug,
                    box: {x0: q.x - bw * 0.2, x1: q.x + bw * 0.2, y0: y0 - PB + 2, y1: y0 - 3, z0: zc + bh / 2, z1: zc + bh / 2 + 1.4}});
                }
                items.push({c, col: c.link.flagged === true ? theme.flagged : c.color,
                    box: {x0: q.x - tw / 2, x1: q.x + tw / 2, y0: q.y - PL - 0.4, y1: y0 - PB, z0: zc - th / 2, z1: zc + th / 2}});
            }
        }
        for (const i of RackGeometry.paintOrder(items.map((it) => it.box), this.eye)) {
            const it = items[i]!, role = this.input.cableRole(it.c.id), hot = role === 'hot';

            this.ctx.globalAlpha = role === 'dim' ? 0.3 : 1;
            this.box(it.box, it.col, {xfill: hot ? 'rgba(160,210,255,0.35)' : 'rgba(140,190,255,0.16)',
                xstroke: hot ? 'rgba(220,240,255,0.95)' : 'rgba(170,210,255,0.6)', xwidth: 0.8});
        }
        this.ctx.globalAlpha = 1;
    }

    /** X-ray traffic dots running along a cable. */
    protected drawDots(c: RackDrawCable, w: number): void {
        const ctx = this.ctx, n = Math.max(1, Math.round(c.length / 150)), r = Math.max(1.4, w * 0.75);

        ctx.globalCompositeOperation = 'lighter';
        for (let i = 0; i < n; i++) {
            let t = ((this.input.time / 1000) * c.speed / Math.max(1, c.length) + i / n) % 1;

            if (c.dir < 0) {
                t = 1 - t;
            }

            const p = RackGeometry.at(c.pts, c.cum, t * c.length), s = this.P(p[0], p[1], p[2]);

            if (s.depth < RackRenderer.NEAR) {
                continue;
            }
            ctx.fillStyle = c.link.flagged === true ? 'rgba(255,90,100,0.35)' : 'rgba(90,170,255,0.35)';
            ctx.beginPath();
            ctx.arc(s.x, s.y, r * 2.4, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#f2f8ff';
            ctx.beginPath();
            ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalCompositeOperation = 'source-over';
    }

    // ---- colour ----------------------------------------------------------------------------------------

    /** Hex colour darkened (f < 1) or lightened towards white (f > 1), as rgba(). */
    public static shade(hex: string, f: number, a = 1): string {
        let [r, g, b] = RackRenderer.rgb(hex);

        if (f <= 1) {
            r *= f;
            g *= f;
            b *= f;
        } else {
            const t = Math.min(1, f - 1);
            r += (255 - r) * t;
            g += (255 - g) * t;
            b += (255 - b) * t;
        }

        return `rgba(${r | 0},${g | 0},${b | 0},${a})`;
    }

    /** Perceived brightness 0 … 1 of a hex colour. */
    public static luma(hex: string): number {
        const [r, g, b] = RackRenderer.rgb(hex);

        return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    }

    private static rgb(hex: string): [number, number, number] {
        const h = hex.replace('#', ''), full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
        const n = parseInt(full, 16);

        return Number.isFinite(n) ? [n >> 16 & 255, n >> 8 & 255, n & 255] : [128, 128, 128];
    }

}
