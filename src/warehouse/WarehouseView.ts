import { ChartSurface } from '../chart/ChartSurface';
import { Camera3D, Camera3DState } from '../view/Camera3D';
import { Camera3DControls } from '../view/Camera3DControls';
import { WarehouseGL } from './WarehouseGL';
import { WarehouseLayout, WarehouseSpec, WhBounds, WhBox, WhCell, WhClip, WhResolved, WhVec } from './WarehouseLayout';

export interface WhPallet {
    id: string;
    cell: WhCell;
    /** Load height above the pallet (m, default 1.0). */
    height?: number;
    /** Load colour (default cardboard). */
    color?: string;
}

export type WhCraneMode = 'auto' | 'manual' | 'fault' | 'off';

export interface WhCrane {
    id: string;
    aisle: number;
    /** Position along the aisle (m from the rack front). */
    y: number;
    /** Lift platform height (m). */
    lift: number;
    /** -1 left rack … 0 centre … 1 right rack. */
    fork?: number;
    carrying?: boolean;
    mode?: WhCraneMode;
}

/** A free pallet anywhere (on a conveyor, a forklift, the floor). */
export interface WhMover {
    id: string;
    at: WhVec;
    height?: number;
    color?: string;
    /** Long side along y. */
    along?: boolean;
}

export interface WarehouseScene {
    spec: WarehouseSpec;
    pallets: WhPallet[];
    cranes: WhCrane[];
    movers?: WhMover[];
}

export type WhHitKind = 'pallet' | 'crane' | 'mover';

export interface WhHit {
    kind: WhHitKind;
    id: string;
}

export interface WarehouseViewOptions {
    scene?: WarehouseScene;
    /** Background / fog colour (default '#15171d'). */
    background?: string;
    /** Selection colour (default '#3b82f6'). */
    selectColor?: string;
    /** Home view (degrees). */
    view?: {yaw?: number; pitch?: number};
    fov?: number;
    /** Distance at which the fog is ~63 % (default: 1.6 × the scene radius). */
    fog?: number;
    /** Click selects (default true). */
    selectOnClick?: boolean;
    /** Hide pallets on the line of sight to the selection (default true). */
    seeThrough?: boolean;
}

export interface WarehouseViewEvents extends Record<string, unknown> {
    hover: (WhHit & {x: number; y: number}) | null;
    click: WhHit & {x: number; y: number};
    select: WhHit | null;
    viewChange: Camera3DState;
}

interface PalletState {
    pallet: WhPallet;
    boxes: [WhBox, WhBox];
}

/**
 * A high-bay warehouse in 3D (WebGL2, instanced boxes): racks with uprights and
 * blue beams per level, pallets with cartons in their cells, stacker cranes in
 * the aisles (mode colours: auto light, manual amber, fault red with a pulsing
 * marker), in-feed and cross conveyors, aisle signs and a floor grid with the
 * plan that stays when racks are sliced away (`setClip` per axis, done in the
 * vertex shader). Orbit / pan / wheel through `Camera3D`; hover and click pick
 * pallets, cranes and movers by ray; selection turns a pallet blue. The host
 * drives cranes and movers (`updateCrane`, `setMovers`) and builds its own
 * cards from `pointOf`. No WebGL2 → a message, `supported` false.
 */
export class WarehouseView extends ChartSurface<WarehouseViewEvents> {

    private readonly glCanvas: HTMLCanvasElement;
    private readonly glr: WarehouseGL;
    private readonly camera: Camera3D;
    private readonly controls: Camera3DControls;
    private readonly opts: Required<Omit<WarehouseViewOptions, 'scene' | 'view' | 'fog'>> & {view: {yaw: number; pitch: number}; fog: number | null};
    private scene: WarehouseScene = {spec: {aisles: 1, bays: 1, levels: 1}, pallets: [], cranes: []};
    private r: WhResolved = WarehouseLayout.resolve({aisles: 1, bays: 1, levels: 1});
    private pallets: PalletState[] = [];
    private palletIndex = new Map<string, number>();
    private craneIndex = new Map<string, number>();
    private clip: WhClip | null = null;
    private hover: WhHit | null = null;
    private selected: WhHit | null = null;
    private highlighted: Set<string> | null = null;
    private dynamicDirty = true;
    private palletsDirty = true;
    private lastSize = '';
    private userMoved = false;
    private homeState: Camera3DState = {yaw: -32, pitch: 30, distance: 100, tx: 0, ty: 0, tz: 0};
    private dynamicBoxes: Array<{box: WhBox; hit: WhHit}> = [];

    public constructor(container: HTMLElement, options: WarehouseViewOptions = {}) {
        super(container, {background: 'rgba(0,0,0,0)'});
        this.opts = {
            background: options.background ?? '#15171d',
            selectColor: options.selectColor ?? '#3b82f6',
            fov: options.fov ?? 38,
            selectOnClick: options.selectOnClick ?? true,
            seeThrough: options.seeThrough ?? true,
            view: {yaw: options.view?.yaw ?? -32, pitch: options.view?.pitch ?? 30},
            fog: options.fog ?? null
        };
        this.glCanvas = document.createElement('canvas');
        this.glCanvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block';
        this.root.insertBefore(this.glCanvas, this.canvas);
        this.root.style.background = this.opts.background;
        this.glr = new WarehouseGL(this.glCanvas);
        this.camera = new Camera3D({...this.homeState}, {up: 'z', fov: this.opts.fov, limits: {pitch: [2, 88], distance: [2, 3000]}});
        this.controls = new Camera3DControls(this.canvas, this.camera, {pan: 'ground', home: null});
        this.controls.on('change', this.onCameraChange);
        this.controls.on('release', this.onRelease);
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.canvas.addEventListener('dblclick', this.onDblClick);
        this.canvas.style.cursor = 'grab';
        this.setScene(options.scene ?? this.scene);
    }

    /** False when WebGL2 is missing (the view then shows a message). */
    public get supported(): boolean {
        return this.glr.ok;
    }

    // ── scene ──

    public setScene(scene: WarehouseScene): this {
        this.scene = WarehouseView.copyScene(scene);
        this.r = WarehouseLayout.resolve(this.scene.spec);
        this.buildPallets();
        this.craneIndex = new Map(this.scene.cranes.map((c, i) => [c.id, i]));
        if (this.selected && !this.exists(this.selected)) {
            this.selected = null;
        }
        this.hover = null;
        this.uploadStatic();
        this.dynamicDirty = true;
        this.lastSize = '';
        this.redraw();

        return this;
    }

    public getScene(): WarehouseScene {
        return WarehouseView.copyScene(this.scene);
    }

    /** The resolved geometry (sizes, pitch, length, height). */
    public getGeometry(): WhResolved {
        return {...this.r, labels: [...this.r.labels]};
    }

    /** Extent of the racks and the conveyor zone (for slice sliders). */
    public bounds(): WhBounds {
        return WarehouseLayout.bounds(this.r);
    }

    public getPallet(id: string): WhPallet | null {
        const i = this.palletIndex.get(id);

        return i === undefined ? null : {...this.pallets[i]!.pallet, cell: {...this.pallets[i]!.pallet.cell}};
    }

    /** Changes a pallet (cell, height, colour) or removes it (null). */
    public setPallet(id: string, patch: Partial<Omit<WhPallet, 'id'>> | null): this {
        const i = this.palletIndex.get(id);

        if (i === undefined) {
            return this;
        }
        if (patch === null) {
            this.scene.pallets = this.scene.pallets.filter((p) => p.id !== id);
        } else {
            const p = this.scene.pallets.find((x) => x.id === id)!;

            Object.assign(p, {...patch, ...(patch.cell ? {cell: {...patch.cell}} : {})});
        }
        this.buildPallets();
        if (this.selected?.kind === 'pallet' && !this.palletIndex.has(this.selected.id)) {
            this.selected = null;
        }
        this.redraw();

        return this;
    }

    public addPallet(p: WhPallet): this {
        if (this.palletIndex.has(p.id) || !WarehouseLayout.validCell(this.r, p.cell)) {
            return this;
        }
        this.scene.pallets.push({...p, cell: {...p.cell}});
        this.buildPallets();
        this.redraw();

        return this;
    }

    public getCrane(id: string): WhCrane | null {
        const i = this.craneIndex.get(id);

        return i === undefined ? null : {...this.scene.cranes[i]!};
    }

    /** Moves / changes one crane (cheap; call it every frame while it travels). */
    public updateCrane(id: string, patch: Partial<Omit<WhCrane, 'id'>>): this {
        const i = this.craneIndex.get(id);

        if (i !== undefined) {
            Object.assign(this.scene.cranes[i]!, patch);
            this.dynamicDirty = true;
            this.redraw();
        }

        return this;
    }

    /** Replaces the free pallets (conveyors, forklifts). */
    public setMovers(movers: readonly WhMover[]): this {
        this.scene.movers = movers.map((m) => ({...m, at: [...m.at] as WhVec}));
        this.dynamicDirty = true;
        this.redraw();

        return this;
    }

    /** The pallet in a cell, if any. */
    public palletAt(cell: WhCell): string | null {
        const p = this.scene.pallets.find((x) => x.cell.aisle === cell.aisle && x.cell.side === cell.side && x.cell.bay === cell.bay && x.cell.level === cell.level);

        return p?.id ?? null;
    }

    // ── slicing, selection, view ──

    /** Hides everything whose centre lies outside the ranges (metres per axis); null shows all. */
    public setClip(clip: WhClip | null): this {
        this.clip = clip === null ? null : {...(clip.x ? {x: [...clip.x] as [number, number]} : {}),
            ...(clip.y ? {y: [...clip.y] as [number, number]} : {}), ...(clip.z ? {z: [...clip.z] as [number, number]} : {})};
        if (this.hover && !this.visible(this.hover)) {
            this.hover = null;
        }
        this.redraw();

        return this;
    }

    public getClip(): WhClip | null {
        return this.clip === null ? null : JSON.parse(JSON.stringify(this.clip)) as WhClip;
    }

    public select(hit: WhHit | null): this {
        const same = hit === null ? this.selected === null : this.selected !== null && this.selected.kind === hit.kind && this.selected.id === hit.id;

        if (same || (hit !== null && !this.exists(hit))) {
            return this;
        }
        this.selected = hit === null ? null : {...hit};
        this.palletsDirty = true;
        this.dynamicDirty = true;
        this.events.emit('select', this.selected === null ? null : {...this.selected});
        this.redraw();

        return this;
    }

    public getSelection(): WhHit | null {
        return this.selected === null ? null : {...this.selected};
    }

    /** Keeps these pallet / crane ids at full strength and fades the other pallets; null clears. */
    public highlight(ids: readonly string[] | null): this {
        this.highlighted = ids === null ? null : new Set(ids);
        this.palletsDirty = true;
        this.dynamicDirty = true;
        this.redraw();

        return this;
    }

    /** World centre of a pallet, crane (lift platform) or mover. */
    public positionOf(hit: WhHit): WhVec | null {
        if (hit.kind === 'pallet') {
            const i = this.palletIndex.get(hit.id);

            return i === undefined ? null : [...this.pallets[i]!.boxes[1].c] as WhVec;
        }
        if (hit.kind === 'crane') {
            const c = this.getCrane(hit.id);

            return c === null ? null : [WarehouseLayout.aisleX(this.r, c.aisle), c.y, c.lift + 0.6];
        }

        const m = this.scene.movers?.find((x) => x.id === hit.id);

        return m ? [m.at[0], m.at[1], m.at[2] + 0.6] : null;
    }

    /** Screen position (CSS px) of an item, null when unknown or behind the camera. */
    public pointOf(hit: WhHit): {x: number; y: number} | null {
        const p = this.positionOf(hit);

        if (p === null) {
            return null;
        }

        const s = this.camera.frame().project(p[0], p[1], p[2]);

        return s.depth > 0 ? {x: s.x, y: s.y} : null;
    }

    /**
     * Fly to an item. A stored pallet is looked at from its aisle (the eye stays
     * between the racks), a crane from the front of its aisle along the rails,
     * anything else from the current direction. `distance` in m (defaults
     * 6 / 18 / 9).
     */
    public focus(hit: WhHit, distance?: number, ms = 900): this {
        const p = this.positionOf(hit);

        if (p === null) {
            return this;
        }

        const pose = WarehouseView.focusPose(this.r, hit, p, this.getPallet(hit.id)?.cell ?? null, this.camera.getState(), distance);

        this.userMoved = true;
        this.camera.flyTo(pose, ms);
        this.redraw();

        return this;
    }

    /** Camera pose `focus` flies to (pure). */
    public static focusPose(r: WhResolved, hit: WhHit, p: Readonly<WhVec>, cell: WhCell | null, current: Camera3DState, distance?: number): Camera3DState {
        const target = {tx: p[0], ty: p[1], tz: p[2]};

        if (hit.kind === 'pallet' && cell !== null) {
            // towards the aisle, short of the opposite rack face, and back along the aisle
            const lateral = (cell.side === 'left' ? 1 : -1) * (r.aisleWidth / 2 + r.rackDepth / 2 + r.aisleWidth * 0.3);
            const back = (distance ?? 6) * 0.8;
            const horiz = Math.hypot(lateral, back);

            return {...target, yaw: Math.atan2(lateral, back) * 180 / Math.PI, pitch: 16, distance: horiz / Math.cos(16 * Math.PI / 180)};
        }
        if (hit.kind === 'crane') {
            return {...target, tz: p[2] + 1.5, yaw: 0, pitch: 12, distance: distance ?? 18};
        }

        return {...target, yaw: current.yaw, pitch: Math.min(current.pitch, 22), distance: distance ?? 9};
    }

    public resetView(ms = 800): this {
        this.userMoved = false;
        this.camera.flyTo({...this.homeState}, ms);
        this.redraw();

        return this;
    }

    public getView(): Camera3DState {
        return this.camera.getState();
    }

    public setView(state: Partial<Camera3DState>, ms = 0): this {
        this.userMoved = true;
        if (ms > 0) {
            this.camera.flyTo(state, ms);
        } else {
            this.camera.setState(state);
        }
        this.redraw();

        return this;
    }

    public destroy(): void {
        this.controls.destroy();
        this.canvas.removeEventListener('pointermove', this.onMove);
        this.canvas.removeEventListener('pointerleave', this.onLeave);
        this.canvas.removeEventListener('dblclick', this.onDblClick);
        this.glr.destroy();
        super.destroy();
    }

    // ── frame ──

    protected draw(ctx: CanvasRenderingContext2D, timeMs: number): boolean {
        this.syncViewport();

        const moving = this.camera.step(timeMs);

        if (!this.glr.ok) {
            ctx.fillStyle = '#cbd5e1';
            ctx.font = `13px ${ChartSurface.FONT_FAMILY}`;
            ctx.textAlign = 'center';
            ctx.fillText(this.glr.failure ?? 'WebGL2 unavailable', this.width / 2, this.height / 2);

            return false;
        }
        if (this.palletsDirty) {
            this.uploadPallets();
        }
        if (this.dynamicDirty) {
            this.uploadDynamic();
        }

        const f = this.camera.frame();
        const dpr = window.devicePixelRatio || 1;
        const W = Math.max(1, Math.round(this.width * dpr)), H = Math.max(1, Math.round(this.height * dpr));

        if (this.glCanvas.width !== W || this.glCanvas.height !== H) {
            this.glCanvas.width = W;
            this.glCanvas.height = H;
        }

        const b = WarehouseLayout.bounds(this.r);
        const radius = Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1]) / 2;
        const c = this.clip;
        const lo = (k: 'x' | 'y' | 'z'): number => (c?.[k] ? Math.min(c[k]![0], c[k]![1]) : -1e9);
        const hi = (k: 'x' | 'y' | 'z'): number => (c?.[k] ? Math.max(c[k]![0], c[k]![1]) : 1e9);

        this.glr.render({
            matrix: WarehouseGL.viewProjection(f, this.width, this.height, 0.1, radius * 12 + 500),
            eye: f.eye, clipMin: [lo('x'), lo('y'), lo('z')], clipMax: [hi('x'), hi('y'), hi('z')],
            background: this.opts.background, fogDistance: this.opts.fog ?? radius * 3, width: W, height: H,
            seeThrough: this.seeTarget()
        });
        this.paintOverlay(ctx, f, timeMs);

        const faulted = this.scene.cranes.some((cr) => cr.mode === 'fault');

        return moving || faulted || this.selected !== null;
    }

    private seeTarget(): {target: WhVec; radius: number} | null {
        if (!this.opts.seeThrough || this.selected === null) {
            return null;
        }

        const p = this.positionOf(this.selected);

        return p === null ? null : {target: p, radius: 0.95};
    }

    /** Line-of-sight hiding on / off. */
    public setSeeThrough(on: boolean): this {
        this.opts.seeThrough = on;
        this.redraw();

        return this;
    }

    private syncViewport(): void {
        const key = `${this.width}x${this.height}`;

        if (key === this.lastSize || this.width <= 0 || this.height <= 0) {
            return;
        }
        this.lastSize = key;
        this.camera.setViewport(this.width, this.height);

        const b = WarehouseLayout.bounds(this.r);
        const centre: WhVec = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, 0];
        const radius = Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2]) / 2;
        const aspect = Math.min(1, this.width / Math.max(1, this.height));

        this.homeState = {yaw: this.opts.view.yaw, pitch: this.opts.view.pitch, distance: this.camera.fitDistance(radius, 0.82) / Math.max(0.6, aspect),
            tx: centre[0], ty: centre[1], tz: centre[2]};
        if (!this.userMoved) {
            this.camera.setState(this.homeState);
        }
    }

    // ── buffers ──

    private uploadStatic(): void {
        const r = this.r;
        const boxes: WhBox[] = [...WarehouseLayout.structure(r), ...WarehouseLayout.conveyors(r)];

        for (let a = 0; a < r.aisles; a++) {
            const s = WarehouseLayout.sign(r, a);

            boxes.push(s.post, s.board);
        }
        this.glr.setBoxes('static', WarehouseGL.pack(boxes, {flag: () => 2}));

        const b = WarehouseLayout.bounds(r);
        const pad = 160;
        const floor: WhBox = {c: [0, (b.min[1] + b.max[1]) / 2, -0.03], s: [b.max[0] - b.min[0] + pad * 2, b.max[1] - b.min[1] + pad * 2, 0.04],
            color: '#1d1f25', kind: 'floor', aisle: -1};

        this.glr.setBoxes('floor', WarehouseGL.pack([floor], {flag: () => 1}));

        const grid = WarehouseLayout.floorGrid([b.min[0] - 40, b.min[1] - 40], [b.max[0] + 40, b.max[1] + 40], 2);

        this.glr.setLines('grid', grid.fine, '#8a93a6', 0.13);
        this.glr.setLines('gridBold', grid.bold, '#8a93a6', 0.22);
        this.glr.setLines('plan', WarehouseLayout.floorPlan(r), '#c3c9d6', 0.32);
        this.palletsDirty = true;
    }

    private buildPallets(): void {
        this.pallets = this.scene.pallets.filter((p) => WarehouseLayout.validCell(this.r, p.cell)).map((p) => ({
            pallet: p,
            boxes: WarehouseLayout.palletBoxes(WarehouseLayout.cellPoint(this.r, p.cell), p.height ?? 1.0, p.color ?? WarehouseLayout.COLORS.load)
        }));
        this.palletIndex = new Map(this.pallets.map((p, i) => [p.pallet.id, i]));
        this.palletsDirty = true;
    }

    private palletColor(p: PalletState, box: 0 | 1): string {
        const id = p.pallet.id;
        const base = p.boxes[box].color;

        if (this.selected?.kind === 'pallet' && this.selected.id === id) {
            return box === 1 ? this.opts.selectColor : '#1d4ed8';
        }
        if (this.hover?.kind === 'pallet' && this.hover.id === id) {
            return WarehouseView.lighten(base, 0.3);
        }

        return base;
    }

    private uploadPallets(): void {
        this.palletsDirty = false;

        const data = new Float32Array(this.pallets.length * 2 * WarehouseGL.STRIDE);

        this.pallets.forEach((p, i) => {
            const a = this.highlighted === null || this.highlighted.has(p.pallet.id) ? 1 : 0.12;

            WarehouseGL.write(data, i * 2, p.boxes[0], this.palletColor(p, 0), a, 0);
            WarehouseGL.write(data, i * 2 + 1, p.boxes[1], this.palletColor(p, 1), a, 0);
        });
        this.glr.setBoxes('pallets', data);
    }

    private uploadDynamic(): void {
        this.dynamicDirty = false;

        const C = WarehouseLayout.COLORS;
        const list: Array<{box: WhBox; hit: WhHit}> = [];

        for (const cr of this.scene.cranes) {
            const hit: WhHit = {kind: 'crane', id: cr.id};
            const sel = this.selected?.kind === 'crane' && this.selected.id === cr.id;
            const hov = this.hover?.kind === 'crane' && this.hover.id === cr.id;
            let color = cr.mode === 'fault' ? C.fault : cr.mode === 'manual' ? C.manual : cr.mode === 'off' ? C.off : C.crane;

            if (sel) {
                color = cr.mode === 'fault' ? '#f87171' : this.opts.selectColor;
            } else if (hov) {
                color = WarehouseView.lighten(color, 0.25);
            }
            for (const box of WarehouseLayout.crane(this.r, cr, color)) {
                list.push({box, hit});
            }
        }
        for (const m of this.scene.movers ?? []) {
            const hit: WhHit = {kind: 'mover', id: m.id};
            const sel = this.selected?.kind === 'mover' && this.selected.id === m.id;
            const hov = this.hover?.kind === 'mover' && this.hover.id === m.id;
            const base = m.color ?? C.load;
            const [pal, load] = WarehouseLayout.palletBoxes(m.at, m.height ?? 1.0, sel ? this.opts.selectColor : hov ? WarehouseView.lighten(base, 0.3) : base, m.along);

            list.push({box: {...pal, kind: 'mover'}, hit}, {box: {...load, kind: 'mover'}, hit});
        }
        this.dynamicBoxes = list;
        this.glr.setBoxes('dynamic', WarehouseGL.pack(list.map((x) => x.box), {
            flag: (b) => (b.kind === 'crane' ? 2 : 0),
            alpha: (_, i) => (this.highlighted === null || this.highlighted.has(list[i]!.hit.id) || list[i]!.hit.kind === 'crane' ? 1 : 0.25)
        }));
    }

    // ── overlay ──

    private paintOverlay(ctx: CanvasRenderingContext2D, f: ReturnType<Camera3D['frame']>, timeMs: number): void {
        const r = this.r;

        // aisle numbers on their boards
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let a = 0; a < r.aisles; a++) {
            const s = WarehouseLayout.sign(r, a);

            if (!WarehouseLayout.inClip(s.board.c, this.clip)) {
                continue;
            }

            const p = f.project(s.label[0], s.label[1], s.label[2]);

            if (p.depth <= 0 || p.k < 6) {
                continue;
            }

            const size = Math.min(30, p.k * 0.42);

            ctx.font = `700 ${size.toFixed(1)}px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillStyle = '#1f2937';
            ctx.fillText(r.labels[a]!, p.x, p.y);
        }

        // faulted cranes: a pulsing red marker over the mast
        for (const cr of this.scene.cranes) {
            if (cr.mode !== 'fault') {
                continue;
            }

            const x = WarehouseLayout.aisleX(r, cr.aisle);
            const top: WhVec = [x, cr.y - 0.75, r.height + 0.8];

            if (!WarehouseLayout.inClip([x, cr.y, cr.lift], this.clip)) {
                continue;
            }

            const p = f.project(top[0], top[1], top[2]);

            if (p.depth <= 0) {
                continue;
            }

            const pulse = (timeMs % 1400) / 1400;

            ctx.strokeStyle = `rgba(239,68,68,${(1 - pulse).toFixed(3)})`;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(p.x, p.y, 9 + pulse * 16, 0, Math.PI * 2);
            ctx.stroke();
            ctx.fillStyle = '#ef4444';
            ctx.beginPath();
            ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#fff';
            ctx.font = `800 12px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillText('!', p.x, p.y + 0.5);
        }
        ctx.textBaseline = 'alphabetic';
    }

    // ── picking ──

    private hitAt(sx: number, sy: number): WhHit | null {
        const f = this.camera.frame();
        const a = sx - f.cx, b = f.cy - sy;
        const o = f.eye;
        const d: WhVec = [0, 1, 2].map((i) => f.forward[i]! + (f.right[i]! * a + f.up[i]! * b) / f.focal) as WhVec;
        let best: WhHit | null = null, bt = Infinity;
        const see = this.seeTarget();

        for (const p of this.pallets) {
            const box = p.boxes[1];

            if (!WarehouseLayout.inClip(box.c, this.clip) || (this.highlighted !== null && !this.highlighted.has(p.pallet.id))
                || (see !== null && WarehouseLayout.onSightLine(box.c, o, see.target, see.radius))) {
                continue;
            }

            const t = WarehouseLayout.rayBox(o, d, box.c, [box.s[0], box.s[1], box.s[2] + 0.3]);

            if (t !== null && t < bt) {
                bt = t;
                best = {kind: 'pallet', id: p.pallet.id};
            }
        }
        for (const x of this.dynamicBoxes) {
            if (!WarehouseLayout.inClip(x.box.c, this.clip) && x.hit.kind !== 'crane') {
                continue;
            }

            // thin masts are hard to hit: widen them a little
            const s: WhVec = [Math.max(x.box.s[0], 0.6), Math.max(x.box.s[1], 0.6), x.box.s[2]];
            const t = WarehouseLayout.rayBox(o, d, x.box.c, s);

            if (t !== null && t < bt) {
                bt = t;
                best = x.hit;
            }
        }

        return best;
    }

    private readonly onMove = (e: PointerEvent): void => {
        if (this.controls.dragging || !this.glr.ok) {
            return;
        }

        const p = this.local(e);
        const hit = this.hitAt(p.x, p.y);
        const changed = (hit?.kind ?? '') !== (this.hover?.kind ?? '') || (hit?.id ?? '') !== (this.hover?.id ?? '');

        if (changed) {
            this.hover = hit;
            this.palletsDirty = true;
            this.dynamicDirty = true;
            this.events.emit('hover', hit === null ? null : {...hit, x: p.x, y: p.y});
            this.canvas.style.cursor = hit ? 'pointer' : 'grab';
            this.redraw();
        }
    };

    private readonly onLeave = (): void => {
        if (this.hover !== null) {
            this.hover = null;
            this.palletsDirty = true;
            this.dynamicDirty = true;
            this.events.emit('hover', null);
            this.redraw();
        }
    };

    private readonly onRelease = (e: {moved: boolean; x: number; y: number}): void => {
        if (e.moved) {
            return;
        }

        const hit = this.hitAt(e.x, e.y);

        if (hit !== null) {
            this.events.emit('click', {...hit, x: e.x, y: e.y});
        }
        if (this.opts.selectOnClick) {
            this.select(hit);
        }
    };

    private readonly onDblClick = (): void => {
        this.resetView();
    };

    private readonly onCameraChange = (s: Camera3DState): void => {
        this.userMoved = true;
        this.events.emit('viewChange', s);
        this.redraw();
    };

    // ── helpers ──

    private exists(hit: WhHit): boolean {
        return hit.kind === 'pallet' ? this.palletIndex.has(hit.id) : hit.kind === 'crane' ? this.craneIndex.has(hit.id)
            : (this.scene.movers ?? []).some((m) => m.id === hit.id);
    }

    private visible(hit: WhHit): boolean {
        const p = this.positionOf(hit);

        return p !== null && WarehouseLayout.inClip(p, this.clip);
    }

    /** Mix a hex colour towards white. */
    public static lighten(hex: string, k: number): string {
        const [r, g, b] = WarehouseLayout.rgb(hex);
        const ch = (v: number): string => Math.round((v + (1 - v) * k) * 255).toString(16).padStart(2, '0');

        return `#${ch(r)}${ch(g)}${ch(b)}`;
    }

    private static copyScene(s: WarehouseScene): WarehouseScene {
        return {
            spec: {...s.spec, ...(s.spec.labels ? {labels: [...s.spec.labels]} : {})},
            pallets: s.pallets.map((p) => ({...p, cell: {...p.cell}})),
            cranes: s.cranes.map((c) => ({...c})),
            ...(s.movers ? {movers: s.movers.map((m) => ({...m, at: [...m.at] as WhVec}))} : {})
        };
    }
}
