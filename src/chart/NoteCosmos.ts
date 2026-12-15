import { Camera3D, Camera3DState } from '../view/Camera3D';
import { Camera3DControls } from '../view/Camera3DControls';
import { ChartSurface } from './ChartSurface';
import {
    CosmosData, CosmosLevel, CosmosNote, CosmosSuggestion, CosmosTopic, CosmosTopicStats, CosmosVec, NoteCosmosLayout
} from './NoteCosmosLayout';

export type CosmosMode = 'planetary' | 'links';

export interface NoteCosmosOptions {
    data?: CosmosData;
    /** 'planetary' (default): rings, clouds, the links of what you point at; 'links': every link at once. */
    mode?: CosmosMode;
    /** Canvas background (default '#05060b'). */
    background?: string;
    /** Topic colours by index when a topic has none. */
    palette?: string[];
    /** Orbit speed in °/s on the innermost ring (default 1.2; 0 = still). */
    speed?: number;
    /** Slow camera turn in °/s while idle (default 1.5). */
    autoRotate?: number;
    /** Camera pitch / yaw at home (default 24 / -20). */
    view?: {yaw?: number; pitch?: number};
    /** Show notes created up to this time (ms); null = all. */
    time?: number | null;
    /** Space kept free for page panels (px); the system is centred and fitted in the rest. */
    padding?: {top?: number; right?: number; bottom?: number; left?: number};
    /** Click a topic to fly along with it (default true). */
    focusOnClick?: boolean;
    seed?: number;
}

export interface NoteCosmosEvents extends Record<string, unknown> {
    topicHover: {id: string; x: number; y: number} | null;
    topicClick: {id: string};
    noteHover: {id: string; x: number; y: number} | null;
    noteClick: {id: string};
    select: {id: string | null};
    focusChange: {id: string | null};
    levelChange: {level: CosmosLevel};
    viewChange: Camera3DState;
}

interface TopicState {
    topic: CosmosTopic;
    home: CosmosVec;
    color: string;
    notes: number[];
    pos: CosmosVec;
    angle: number;
    brush: number;
    visible: number;
    sx: number;
    sy: number;
    sk: number;
    depth: number;
}

interface NoteState {
    note: CosmosNote;
    topic: number;
    offset: CosmosVec;
    color: string;
    degree: number;
    created: number;
    pos: CosmosVec;
    grow: number;
    sx: number;
    sy: number;
    depth: number;
    on: boolean;
}

/**
 * A personal knowledge base as a small universe: topics (people, books,
 * projects) are hubs spread through a slowly turning sphere around a glass
 * core, each with its notes at the ends of a brush of bristles; unsorted notes
 * wait in a field below, flat guide rings and meridians frame it. In
 * 'planetary' mode the bristles glow and the links of whatever you point at
 * light up (suggested links as orange arcs); 'links' mode draws every link at
 * once in gold (the dense ball). Topic labels read "N notes · k to link". The zoom level
 * (far / mid / near) decides how much text shows; `setTime` replays the vault
 * growing. Canvas + `Camera3D`, zero dependencies.
 */
export class NoteCosmos extends ChartSurface<NoteCosmosEvents> {

    private static readonly PALETTE = ['#facc15', '#fb923c', '#f43f5e', '#ec4899', '#a855f7', '#60a5fa', '#22d3ee', '#34d399', '#e5e7eb'];
    private static readonly FOLLOW_MS = 900;

    private readonly camera: Camera3D;
    private readonly controls: Camera3DControls;
    private readonly opts: NoteCosmosOptions;
    private data: CosmosData = {topics: [], notes: [], links: []};
    private topics: TopicState[] = [];
    private notes: NoteState[] = [];
    private noteIndex = new Map<string, number>();
    private topicIndex = new Map<string, number>();
    private links: Array<[number, number]> = [];
    private adjacency: number[][] = [];
    private stats = new Map<string, CosmosTopicStats>();
    private stars: Array<[number, number, number, number]> = [];
    private dust: Array<[number, number, number, number, number]> = [];
    private fieldZ = -80;
    private userMoved = false;
    /** System turn about z (auto rotate), degrees; the sky stays put. */
    private turn = 0;
    private sunDir: CosmosVec = [0, 1, 0];
    private coreBox: [number, number, number, number] | null = null;
    private extent = 300;
    private clock = 0;
    private last = -1;
    private time: number | null = null;
    private modeValue: CosmosMode;
    private isPaused = false;
    private isLocked = false;
    private speed: number;
    private autoRotate: number;
    private homeDistance = 1000;
    private lastSize = '';
    private levelValue: CosmosLevel = 'mid';
    private hoverNote = -1;
    private hoverTopic = -1;
    private selected = -1;
    private suggestions: CosmosSuggestion[] = [];
    private highlighted: Set<string> | null = null;
    private focusIdx = -1;
    private follow = 0;
    private followDir = 0;
    private followFrom = {x: 0, y: 0, z: 0, d: 1000};

    public constructor(container: HTMLElement, options: NoteCosmosOptions = {}) {
        super(container, {background: options.background ?? '#05060b'});
        this.opts = {...options};
        this.modeValue = options.mode ?? 'planetary';
        this.speed = options.speed ?? 1.2;
        this.autoRotate = options.autoRotate ?? 1.5;
        this.time = options.time ?? null;
        this.camera = new Camera3D({yaw: options.view?.yaw ?? -20, pitch: options.view?.pitch ?? 24, distance: 1000},
            {up: 'z', fov: 34, limits: {pitch: [-85, 85], distance: [8, 50000]}});
        this.controls = new Camera3DControls(this.canvas, this.camera, {wheel: true, pan: 'screen', home: null});
        this.controls.on('change', this.onCameraChange);
        this.controls.on('release', this.onRelease);
        this.canvas.addEventListener('pointermove', this.onMove);
        this.canvas.addEventListener('pointerleave', this.onLeave);
        this.canvas.addEventListener('dblclick', this.onDblClick);
        this.canvas.style.cursor = 'grab';
        this.setData(options.data ?? {topics: [], notes: [], links: []});
    }

    // ── data ──

    public setData(data: CosmosData): this {
        this.data = NoteCosmos.copy(data);

        const palette = this.opts.palette ?? NoteCosmos.PALETTE;
        const focusedId = this.focusIdx >= 0 ? this.topics[this.focusIdx]?.topic.id ?? null : null;
        const selectedId = this.selected >= 0 ? this.notes[this.selected]?.note.id ?? null : null;
        const counts = NoteCosmosLayout.noteCounts(this.data.notes);
        const most = Math.max(1, ...counts.values());
        const homes = NoteCosmosLayout.topicHomes(this.data.topics.length, NoteCosmosLayout.R0, this.opts.seed ?? 1,
            this.data.topics.map((t) => Math.sqrt((counts.get(t.id) ?? 0) / most)));

        this.topicIndex = new Map(this.data.topics.map((t, i) => [t.id, i]));
        this.topics = this.data.topics.map((t, i) => ({topic: t, home: homes[i]!, color: t.color ?? palette[i % palette.length]!, notes: [],
            pos: homes[i]!, angle: 0, brush: 10, visible: 0, sx: 0, sy: 0, sk: 1, depth: 0}));

        const adjSets = NoteCosmosLayout.adjacency(this.data.notes, this.data.links);

        this.noteIndex = new Map(this.data.notes.map((n, i) => [n.id, i]));
        this.notes = this.data.notes.map((n, i) => {
            const ti = n.topic ? this.topicIndex.get(n.topic) ?? -1 : -1;

            if (ti >= 0) {
                this.topics[ti]!.notes.push(i);
            }

            return {note: n, topic: ti, offset: [0, 0, 0] as CosmosVec, color: n.color ?? (ti >= 0 ? this.topics[ti]!.color : '#9ca3af'),
                degree: adjSets.get(n.id)?.size ?? 0, created: n.created ?? 0, pos: [0, 0, 0] as CosmosVec, grow: 1, sx: 0, sy: 0, depth: 0, on: true};
        });
        for (const t of this.topics) {
            t.brush = NoteCosmosLayout.brushLength(t.notes.length);

            const offs = NoteCosmosLayout.brush(t.notes.length, t.home, t.brush, t.topic.id);

            t.notes.forEach((ni, k) => {
                this.notes[ni]!.offset = offs[k]!;
            });
        }

        const orphans = this.notes.filter((n) => n.topic < 0);

        this.extent = NoteCosmosLayout.extent(homes, Math.max(20, ...this.topics.map((t) => t.brush)));
        this.fieldZ = -this.extent * 0.62;

        const field = NoteCosmosLayout.field(orphans.length, this.extent * 0.45, this.fieldZ);

        orphans.forEach((n, i) => {
            // a little height jitter so the field reads as a layer of beads
            n.offset = [field[i]![0], field[i]![1], field[i]![2] + (NoteCosmosLayout.hash(n.note.id) - 0.5) * 8];
        });

        this.links = [];
        const seen = new Set<string>();

        for (const l of this.data.links) {
            const a = this.noteIndex.get(l.from), b = this.noteIndex.get(l.to);
            const key = l.from < l.to ? `${l.from}|${l.to}` : `${l.to}|${l.from}`;

            if (a === undefined || b === undefined || a === b || seen.has(key)) {
                continue;
            }
            seen.add(key);
            this.links.push([a, b]);
        }
        this.adjacency = this.notes.map(() => []);
        this.links.forEach(([a, b], i) => {
            this.adjacency[a]!.push(i);
            this.adjacency[b]!.push(i);
        });
        this.stats = NoteCosmosLayout.stats(this.data);
        this.buildStars();
        this.focusIdx = focusedId === null ? -1 : this.topicIndex.get(focusedId) ?? -1;
        this.selected = selectedId === null ? -1 : this.noteIndex.get(selectedId) ?? -1;
        this.suggestions = this.selected >= 0 ? NoteCosmosLayout.suggest(selectedId!, this.data) : [];
        this.hoverNote = this.hoverTopic = -1;
        this.lastSize = '';
        this.applyTime();
        this.place();
        this.redraw();

        return this;
    }

    public getData(): CosmosData {
        return NoteCosmos.copy(this.data);
    }

    /** Counts of one topic (notes, unlinked, links, cross-topic links). */
    public getStats(topicId: string): CosmosTopicStats | null {
        const s = this.stats.get(topicId);

        return s === undefined ? null : {...s};
    }

    /** Notes worth linking to a note (shared tags, same topic, shared neighbours). */
    public suggest(noteId: string, k = 3): CosmosSuggestion[] {
        return NoteCosmosLayout.suggest(noteId, this.data, k);
    }

    // ── view state ──

    public get mode(): CosmosMode {
        return this.modeValue;
    }

    /** Changes the free space for page panels and fits again (unless the user moved the view). */
    public setPadding(padding: NonNullable<NoteCosmosOptions['padding']>): this {
        this.opts.padding = {...padding};
        this.lastSize = '';
        this.redraw();

        return this;
    }

    public setMode(mode: CosmosMode): this {
        this.modeValue = mode;
        this.redraw();

        return this;
    }

    public get level(): CosmosLevel {
        return this.levelValue;
    }

    /** Earliest and latest `created` of the notes (ms), null without times. */
    public timeRange(): {min: number; max: number} | null {
        const ts = this.data.notes.map((n) => n.created).filter((t): t is number => t !== undefined);

        return ts.length ? {min: Math.min(...ts), max: Math.max(...ts)} : null;
    }

    public getTime(): number | null {
        return this.time;
    }

    /** Show only notes created up to `ms` (new ones grow in); null = all. */
    public setTime(ms: number | null): this {
        this.time = ms;
        this.applyTime();
        this.redraw();

        return this;
    }

    /** Count of notes shown at the current time. */
    public visibleCount(): number {
        return this.notes.filter((n) => n.on).length;
    }

    public get paused(): boolean {
        return this.isPaused;
    }

    public setPaused(paused: boolean): this {
        this.isPaused = paused;
        this.redraw();

        return this;
    }

    /** Locked = the camera and the orbits hold still (drag, wheel and auto turn off). */
    public get locked(): boolean {
        return this.isLocked;
    }

    public setLocked(locked: boolean): this {
        this.isLocked = locked;
        this.controls.setEnabled(!locked);
        this.canvas.style.cursor = locked ? 'default' : 'grab';
        this.redraw();

        return this;
    }

    public setSpeed(speed: number): this {
        this.speed = speed;
        this.redraw();

        return this;
    }

    public setAutoRotate(degPerSecond: number): this {
        this.autoRotate = degPerSecond;
        this.redraw();

        return this;
    }

    /** Move the orbits by `seconds` (paused pages, tests). */
    public advance(seconds: number): this {
        this.clock += seconds * this.speed;
        this.redraw();

        return this;
    }

    /** Fly along with a topic (null = back to the whole system). */
    public focus(id: string | null): this {
        const i = id === null ? -1 : this.topicIndex.get(id) ?? -1;

        if (i === this.focusIdx || (id !== null && i < 0)) {
            return this;
        }

        const s = this.camera.getState();

        this.followFrom = {x: s.tx, y: s.ty, z: s.tz, d: s.distance};
        this.follow = 0;
        this.followDir = 1;
        this.focusIdx = i;
        this.events.emit('focusChange', {id: i < 0 ? null : this.topics[i]!.topic.id});
        this.redraw();

        return this;
    }

    public getFocus(): string | null {
        return this.focusIdx < 0 ? null : this.topics[this.focusIdx]!.topic.id;
    }

    /** Select a note: its links light up, suggested links dashed. null clears. */
    public select(id: string | null): this {
        const i = id === null ? -1 : this.noteIndex.get(id) ?? -1;

        if (i === this.selected) {
            return this;
        }
        this.selected = i;
        this.suggestions = i >= 0 ? NoteCosmosLayout.suggest(this.notes[i]!.note.id, this.data) : [];
        this.events.emit('select', {id: i < 0 ? null : this.notes[i]!.note.id});
        this.redraw();

        return this;
    }

    public getSelection(): string | null {
        return this.selected < 0 ? null : this.notes[this.selected]!.note.id;
    }

    /** Light these note / topic ids and dim the rest; null clears. */
    public highlight(ids: readonly string[] | null): this {
        this.highlighted = ids === null ? null : new Set(ids);
        this.redraw();

        return this;
    }

    public resetView(ms = 700): this {
        this.userMoved = false;
        this.focusIdx = -1;
        this.followDir = 0;
        this.camera.flyTo({yaw: this.opts.view?.yaw ?? -20, pitch: this.opts.view?.pitch ?? 24, distance: this.homeDistance, tx: 0, ty: 0, tz: 0}, ms);
        this.events.emit('focusChange', {id: null});
        this.redraw();

        return this;
    }

    public getView(): Camera3DState {
        return this.camera.getState();
    }

    /** Screen position of a note or topic (CSS px), null when unknown or behind the camera. */
    public pointOf(id: string): {x: number; y: number} | null {
        const ti = this.topicIndex.get(id), ni = this.noteIndex.get(id);
        const p = ti !== undefined ? this.topics[ti]!.pos : ni !== undefined ? this.notes[ni]!.pos : null;

        if (p === null) {
            return null;
        }

        const s = this.camera.frame().project(p[0], p[1], p[2]);

        return s.depth > 0 ? {x: s.x, y: s.y} : null;
    }

    public destroy(): void {
        this.controls.destroy();
        this.canvas.removeEventListener('pointermove', this.onMove);
        this.canvas.removeEventListener('pointerleave', this.onLeave);
        this.canvas.removeEventListener('dblclick', this.onDblClick);
        super.destroy();
    }

    // ── frame ──

    protected draw(ctx: CanvasRenderingContext2D, timeMs: number): boolean {
        const dt = this.last < 0 ? 0 : Math.max(0, Math.min(0.05, (timeMs - this.last) / 1000));
        const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
        const still = this.isPaused || this.isLocked || reduced;

        this.last = timeMs;
        this.syncViewport();
        if (!still) {
            this.clock += dt * this.speed;
            if (!this.controls.dragging) {
                this.turn += this.autoRotate * dt;
            }
        }

        let growing = false;

        for (const n of this.notes) {
            const target = n.on ? 1 : 0;

            if (n.grow !== target) {
                n.grow = reduced ? target : target > n.grow ? Math.min(1, n.grow + dt * 2.5) : Math.max(0, n.grow - dt * 4);
                growing = true;
            }
        }
        this.place();
        this.stepFollow(dt);

        const moving = this.camera.step(timeMs);
        const level = NoteCosmosLayout.level(this.camera.getState().distance, this.homeDistance);

        if (level !== this.levelValue) {
            this.levelValue = level;
            this.events.emit('levelChange', {level});
        }
        this.paint(ctx, timeMs);

        return moving || growing || this.followDir !== 0 || (!still && (this.speed !== 0 || this.autoRotate !== 0)) || (!still && this.selected >= 0);
    }

    private place(): void {
        for (const t of this.topics) {
            t.angle = NoteCosmosLayout.spinAngle(t.home, this.clock, 1) + this.turn;
            t.pos = NoteCosmosLayout.rotateZ(t.home, t.angle);
            t.visible = 0;
        }

        const fieldTurn = this.clock * 0.4 + this.turn;

        for (const n of this.notes) {
            if (n.topic >= 0) {
                const t = this.topics[n.topic]!;
                const g = 0.15 + 0.85 * n.grow;

                n.pos = NoteCosmosLayout.rotateZ([t.home[0] + n.offset[0] * g, t.home[1] + n.offset[1] * g, t.home[2] + n.offset[2] * g], t.angle);
                if (n.on) {
                    t.visible++;
                }
            } else {
                n.pos = NoteCosmosLayout.rotateZ(n.offset, fieldTurn);
            }
        }
    }

    private applyTime(): void {
        for (const n of this.notes) {
            n.on = this.time === null || n.note.created === undefined || n.created <= this.time;
        }
    }

    // ── camera ──

    private syncViewport(): void {
        const key = `${this.width}x${this.height}`;

        if (key === this.lastSize || this.width <= 0 || this.height <= 0) {
            return;
        }
        this.lastSize = key;

        const p = {top: 0, right: 0, bottom: 0, left: 0, ...this.opts.padding};
        const w = Math.max(80, this.width - p.left - p.right), h = Math.max(80, this.height - p.top - p.bottom);

        this.camera.setViewport(this.width, this.height, {cx: p.left + w / 2, cy: p.top + h / 2});

        const focal = (this.height / 2) / Math.tan((34 * Math.PI) / 360);
        const need = Math.max((this.extent * 2.15) / w, (this.extent * 1.55) / h);

        this.homeDistance = Math.max(60, focal * need);
        if (this.focusIdx < 0 && this.followDir === 0 && !this.userMoved) {
            this.camera.setState({distance: this.homeDistance, tx: 0, ty: 0, tz: 0});
        }
    }

    private stepFollow(dt: number): void {
        if (this.followDir === 0) {
            if (this.focusIdx >= 0) {
                const p = this.topics[this.focusIdx]!.pos;

                this.camera.setState({tx: p[0], ty: p[1], tz: p[2]});
            }

            return;
        }
        this.follow = Math.min(1, this.follow + (dt * 1000) / NoteCosmos.FOLLOW_MS);

        const e = Camera3D.ease(this.follow), f = this.followFrom;
        const t = this.focusIdx >= 0 ? this.topics[this.focusIdx]! : null;
        const target: CosmosVec = t ? t.pos : [0, 0, 0];
        const toD = t ? Math.max(60, t.brush * 6) : this.homeDistance;

        this.camera.setState({tx: f.x + (target[0] - f.x) * e, ty: f.y + (target[1] - f.y) * e, tz: f.z + (target[2] - f.z) * e,
            distance: Math.exp(Math.log(f.d) + (Math.log(toD) - Math.log(f.d)) * e)});
        if (this.follow >= 1) {
            this.followDir = 0;
        }
    }

    // ── painting ──

    private buildStars(): void {
        const seed = this.opts.seed ?? 1;
        const H = (k: string): number => NoteCosmosLayout.hash(`${k}${seed}`);
        // the home view's axes: the sun sits up-left in it, the dust band runs from it down to the right
        const D = Math.PI / 180, yaw = (this.opts.view?.yaw ?? -20) * D, pitch = (this.opts.view?.pitch ?? 24) * D;
        const fwd: CosmosVec = [-Math.cos(pitch) * Math.sin(yaw), Math.cos(pitch) * Math.cos(yaw), -Math.sin(pitch)];
        const right: CosmosVec = [Math.cos(yaw), Math.sin(yaw), 0];
        const up = NoteCosmosLayout.cross(right, fwd);
        const comb = (a: number, b: number, c: number): CosmosVec => NoteCosmosLayout.norm([
            fwd[0] * a + right[0] * b + up[0] * c, fwd[1] * a + right[1] * b + up[1] * c, fwd[2] * a + right[2] * b + up[2] * c]);

        this.sunDir = comb(1, -0.66, 0.36);

        this.stars = [];
        for (let i = 0; i < 1600; i++) {
            const u = H(`s${i}`) * 2 - 1, th = H(`t${i}`) * Math.PI * 2;
            const r = Math.sqrt(1 - u * u), d = this.extent * (7 + 4 * H(`d${i}`));

            this.stars.push([Math.cos(th) * r * d, Math.sin(th) * r * d, u * d, H(`b${i}`)]);
        }
        // a dust band (nebula): clumps along a great circle through the sun, pink → amber → violet
        this.dust = [];
        const axis = comb(0, 0.55, -0.85);
        const side = NoteCosmosLayout.norm(NoteCosmosLayout.cross(this.sunDir, axis));

        for (let i = 0; i < 700; i++) {
            const clump = Math.floor(H(`c${i}`) * 11);
            const th = -0.12 + (clump / 11) * 0.5 + (H(`x${i}`) - 0.5) * 0.12;
            const off = (H(`y${i}`) - 0.5) * 0.22 * (0.3 + H(`w${clump}`));
            const d = this.extent * 8;
            const p = NoteCosmosLayout.norm([
                this.sunDir[0] * Math.cos(th) + axis[0] * Math.sin(th) + side[0] * off,
                this.sunDir[1] * Math.cos(th) + axis[1] * Math.sin(th) + side[1] * off,
                this.sunDir[2] * Math.cos(th) + axis[2] * Math.sin(th) + side[2] * off]);

            this.dust.push([p[0] * d, p[1] * d, p[2] * d, H(`r${i}`), Math.min(0.99, Math.max(0, th / 0.4 + (H(`h${i}`) - 0.5) * 0.4))]);
        }
    }

    private paint(ctx: CanvasRenderingContext2D, timeMs: number): void {
        const f = this.camera.frame();
        const w = this.width, h = this.height;
        const level = this.levelValue;
        const lit = this.litSets();
        const R = NoteCosmosLayout.R0;
        const path3 = (pts: CosmosVec[], close: boolean): void => {
            ctx.beginPath();
            let pen = false;

            for (const q of pts) {
                const p = f.project(q[0], q[1], q[2]);

                if (p.depth <= 0) {
                    pen = false;
                    continue;
                }
                if (pen) {
                    ctx.lineTo(p.x, p.y);
                } else {
                    ctx.moveTo(p.x, p.y);
                    pen = true;
                }
            }
            if (close) {
                ctx.closePath();
            }
        };

        ctx.fillStyle = this.theme.background;
        ctx.fillRect(0, 0, w, h);

        // stars, dust band, a far sun with a flare
        for (const s of this.stars) {
            const p = f.project(s[0], s[1], s[2]);

            if (p.depth <= 0 || p.x < 0 || p.y < 0 || p.x > w || p.y > h) {
                continue;
            }
            ctx.fillStyle = `rgba(225,228,255,${(0.12 + s[3] * 0.5).toFixed(2)})`;
            ctx.fillRect(p.x, p.y, s[3] > 0.93 ? 1.6 : 1, s[3] > 0.93 ? 1.6 : 1);
        }
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const d of this.dust) {
            const p = f.project(d[0], d[1], d[2]);

            if (p.depth <= 0 || p.x < -60 || p.y < -60 || p.x > w + 60 || p.y > h + 60) {
                continue;
            }

            const r = 10 + d[3] * 34;
            const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
            const col = d[4] < 0.3 ? '255,170,110' : d[4] < 0.75 ? '255,90,140' : '170,110,255';

            g.addColorStop(0, `rgba(${col},0.07)`);
            g.addColorStop(1, `rgba(${col},0)`);
            ctx.fillStyle = g;
            ctx.fillRect(p.x - r, p.y - r, r * 2, r * 2);
            if (d[3] > 0.6) {
                ctx.fillStyle = 'rgba(255,230,240,.5)';
                ctx.fillRect(p.x, p.y, 1, 1);
            }
        }

        const sd = this.extent * 9, sun = f.project(this.sunDir[0] * sd, this.sunDir[1] * sd, this.sunDir[2] * sd);

        if (sun.depth > 0) {
            const g = ctx.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, 120);

            g.addColorStop(0, 'rgba(255,250,235,1)');
            g.addColorStop(0.08, 'rgba(255,236,200,.9)');
            g.addColorStop(0.3, 'rgba(255,170,110,.18)');
            g.addColorStop(1, 'rgba(255,140,90,0)');
            ctx.fillStyle = g;
            ctx.fillRect(sun.x - 120, sun.y - 120, 240, 240);

            const streak = ctx.createLinearGradient(sun.x - 220, 0, sun.x + 220, 0);

            streak.addColorStop(0, 'rgba(255,200,160,0)');
            streak.addColorStop(0.5, 'rgba(255,220,190,.35)');
            streak.addColorStop(1, 'rgba(255,200,160,0)');
            ctx.fillStyle = streak;
            ctx.fillRect(sun.x - 220, sun.y - 1.2, 440, 2.4);
        }
        ctx.restore();

        // guide rings in the equator plane (the outermost one blue) and meridians
        const circle = (r: number, z: number, tilt = 0): CosmosVec[] => {
            const pts: CosmosVec[] = [];

            for (let i = 0; i <= 144; i++) {
                const a = (i / 144) * Math.PI * 2;
                const x = Math.cos(a) * r, y = Math.sin(a) * r;

                pts.push(tilt === 0 ? [x, y, z] : [x * Math.cos(tilt), x * Math.sin(tilt), y]);
            }

            return pts;
        };

        ctx.lineWidth = 1;
        [[0.42, 0.16], [0.68, 0.14], [0.95, 0.13], [1.32, 0]].forEach(([k, a]) => {
            ctx.strokeStyle = a === 0 ? 'rgba(150,200,255,.5)' : `rgba(225,230,255,${a})`;
            ctx.lineWidth = a === 0 ? 1.4 : 1;
            path3(circle(R * k!, 0), false);
            ctx.stroke();
        });
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(225,230,255,.07)';
        for (const tilt of [0.3, 1.35, 2.4].map((a) => a + (this.turn * Math.PI) / 180)) {
            path3(circle(R * 1.08, 0, tilt), false);
            ctx.stroke();
        }

        // project everything once
        for (const t of this.topics) {
            const p = f.project(t.pos[0], t.pos[1], t.pos[2]);

            t.sx = p.x;
            t.sy = p.y;
            t.sk = p.k;
            t.depth = p.depth;
        }
        for (const n of this.notes) {
            const p = f.project(n.pos[0], n.pos[1], n.pos[2]);

            n.sx = p.x;
            n.sy = p.y;
            n.depth = p.depth;
        }

        // small rings around every hub (horizontal, half the brush)
        ctx.strokeStyle = 'rgba(225,230,255,.1)';
        for (let ti = 0; ti < this.topics.length; ti++) {
            const t = this.topics[ti]!;

            if (t.depth <= 0 || t.visible === 0) {
                continue;
            }

            const r = t.brush * 0.55, pts: CosmosVec[] = [];

            for (let i = 0; i <= 40; i++) {
                const a = (i / 40) * Math.PI * 2;

                pts.push([t.pos[0] + Math.cos(a) * r, t.pos[1] + Math.sin(a) * r, t.pos[2]]);
            }
            ctx.globalAlpha = lit.any && !lit.topics.has(ti) ? 0.3 : ti === this.hoverTopic || ti === this.focusIdx ? 3 : 1;
            path3(pts, true);
            ctx.stroke();
        }
        ctx.globalAlpha = 1;

        // core
        this.paintCore(ctx, f, timeMs);

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        // bristles: hub → its notes
        const bristles = this.modeValue === 'planetary' ? 1 : 0.2;

        for (let ti = 0; ti < this.topics.length; ti++) {
            const t = this.topics[ti]!;

            if (t.depth <= 0 || t.visible === 0) {
                continue;
            }

            const strong = ti === this.hoverTopic || ti === this.focusIdx;
            const a = (lit.any && !lit.topics.has(ti) ? 0.03 : strong ? 0.5 : 0.17) * bristles;

            ctx.lineWidth = strong ? 0.9 : 0.6;
            ctx.strokeStyle = NoteCosmos.alpha(NoteCosmos.mixHex(t.color, '#ff8fa3', 0.55), a);
            ctx.beginPath();
            for (const ni of t.notes) {
                const n = this.notes[ni]!;

                if (n.grow <= 0.01 || n.depth <= 0) {
                    continue;
                }
                ctx.moveTo(t.sx, t.sy);
                ctx.lineTo(n.sx, n.sy);
            }
            ctx.stroke();
        }

        // every link in gold
        if (this.modeValue === 'links') {
            const a = Math.max(0.1, Math.min(0.45, 14 / Math.sqrt(Math.max(1, this.links.length))));

            ctx.lineWidth = 0.8;
            ctx.strokeStyle = `rgba(255,185,55,${a.toFixed(3)})`;
            ctx.beginPath();
            for (const [ia, ib] of this.links) {
                const A = this.notes[ia]!, B = this.notes[ib]!;

                if (A.grow > 0.5 && B.grow > 0.5 && A.depth > 0 && B.depth > 0) {
                    ctx.moveTo(A.sx, A.sy);
                    ctx.lineTo(B.sx, B.sy);
                }
            }
            ctx.stroke();
        }
        // lit links white
        if (lit.links.size > 0) {
            ctx.lineWidth = 1.2;
            ctx.strokeStyle = 'rgba(240,242,255,.7)';
            ctx.beginPath();
            for (const li of lit.links) {
                const [ia, ib] = this.links[li]!;
                const A = this.notes[ia]!, B = this.notes[ib]!;

                if (A.on && B.on && A.depth > 0 && B.depth > 0) {
                    ctx.moveTo(A.sx, A.sy);
                    ctx.lineTo(B.sx, B.sy);
                }
            }
            ctx.stroke();
        }
        ctx.restore();

        // suggested links of the selected note: orange arcs with marching dashes
        if (this.selected >= 0 && this.suggestions.length) {
            const s = this.notes[this.selected]!;

            ctx.save();
            ctx.setLineDash([5, 4]);
            ctx.lineDashOffset = -timeMs / 50;
            ctx.strokeStyle = 'rgba(255,170,70,.9)';
            ctx.lineWidth = 1.3;
            for (const sg of this.suggestions) {
                const n = this.notes[this.noteIndex.get(sg.id)!]!;

                if (n.on && n.depth > 0 && s.depth > 0) {
                    const mx = (s.sx + n.sx) / 2, my = (s.sy + n.sy) / 2;
                    const dx = n.sx - s.sx, dy = n.sy - s.sy, len = Math.hypot(dx, dy) || 1;

                    ctx.beginPath();
                    ctx.moveTo(s.sx, s.sy);
                    ctx.quadraticCurveTo(mx - (dy / len) * len * 0.25, my + (dx / len) * len * 0.25, n.sx, n.sy);
                    ctx.stroke();
                }
            }
            ctx.restore();
        }

        // notes, far first
        const order = this.notes.map((_, i) => i).filter((i) => this.notes[i]!.grow > 0.01 && this.notes[i]!.depth > 0)
            .sort((a, b) => this.notes[b]!.depth - this.notes[a]!.depth);

        for (const i of order) {
            const n = this.notes[i]!;
            const k = f.project(n.pos[0], n.pos[1], n.pos[2]).k;
            const dim = lit.any && !lit.notes.has(i);
            const r = Math.max(0.8, Math.min(4.5, k * (0.75 + Math.sqrt(n.degree) * 0.28))) * n.grow;

            ctx.globalAlpha = dim ? 0.22 : 1;
            ctx.fillStyle = n.color;
            ctx.beginPath();
            ctx.arc(n.sx, n.sy, r, 0, Math.PI * 2);
            ctx.fill();
            if (r > 2.6 && !dim) {
                ctx.fillStyle = 'rgba(255,255,255,.45)';
                ctx.beginPath();
                ctx.arc(n.sx - r * 0.3, n.sy - r * 0.3, r * 0.4, 0, Math.PI * 2);
                ctx.fill();
            }
            if (i === this.selected || i === this.hoverNote || (this.highlighted?.has(n.note.id) ?? false)) {
                ctx.globalAlpha = 1;
                ctx.strokeStyle = '#fff';
                ctx.lineWidth = 1.3;
                ctx.beginPath();
                ctx.arc(n.sx, n.sy, r + 3, 0, Math.PI * 2);
                ctx.stroke();
            }
        }
        ctx.globalAlpha = 1;

        // hubs: a bright point where the bristles meet
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (let ti = 0; ti < this.topics.length; ti++) {
            const t = this.topics[ti]!;

            if (t.depth <= 0 || t.visible === 0) {
                continue;
            }

            const dim = lit.any && !lit.topics.has(ti);
            const r = Math.max(4, Math.min(22, t.sk * 7));
            const g = ctx.createRadialGradient(t.sx, t.sy, 0, t.sx, t.sy, r);

            g.addColorStop(0, `rgba(255,255,255,${dim ? 0.2 : 0.95})`);
            g.addColorStop(0.25, NoteCosmos.alpha(t.color, dim ? 0.12 : 0.6));
            g.addColorStop(1, NoteCosmos.alpha(t.color, 0));
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(t.sx, t.sy, r, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();
        this.paintLabels(ctx, level, lit);
    }

    /** The core: a slowly turning pink glass cube with a soft glow. */
    private paintCore(ctx: CanvasRenderingContext2D, f: ReturnType<Camera3D['frame']>, timeMs: number): void {
        const c = f.project(0, 0, 0);

        if (c.depth <= 0) {
            return;
        }

        const s = 13, turn = timeMs / 9000;
        const glowR = Math.max(10, c.k * s * 4.5);
        const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, glowR);

        g.addColorStop(0, 'rgba(255,120,150,.5)');
        g.addColorStop(0.45, 'rgba(255,90,130,.12)');
        g.addColorStop(1, 'rgba(255,90,130,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(c.x, c.y, glowR, 0, Math.PI * 2);
        ctx.fill();

        const corner = (i: number): {x: number; y: number; depth: number} => {
            const x = (i & 1 ? 1 : -1) * s, y = (i & 2 ? 1 : -1) * s, z = (i & 4 ? 1 : -1) * s;
            const ca = Math.cos(turn), sa = Math.sin(turn), cb = Math.cos(turn * 0.6), sb = Math.sin(turn * 0.6);
            const x1 = x * ca - y * sa, y1 = x * sa + y * ca;
            const y2 = y1 * cb - z * sb, z2 = y1 * sb + z * cb;

            return f.project(x1, y2, z2);
        };
        const P = Array.from({length: 8}, (_, i) => corner(i));
        const faces = [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]];
        const sorted = faces.map((fc) => ({fc, d: fc.reduce((a, i) => a + P[i]!.depth, 0)})).sort((a, b) => b.d - a.d);

        ctx.save();
        ctx.lineJoin = 'round';
        for (const {fc} of sorted) {
            ctx.beginPath();
            fc.forEach((i, k) => (k === 0 ? ctx.moveTo(P[i]!.x, P[i]!.y) : ctx.lineTo(P[i]!.x, P[i]!.y)));
            ctx.closePath();
            ctx.fillStyle = 'rgba(255,130,160,.2)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(255,205,215,.7)';
            ctx.lineWidth = 1;
            ctx.stroke();
        }
        // inner light
        const ig = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, Math.max(3, c.k * s * 0.9));

        ig.addColorStop(0, 'rgba(255,240,245,.95)');
        ig.addColorStop(1, 'rgba(255,120,150,0)');
        ctx.fillStyle = ig;
        ctx.beginPath();
        ctx.arc(c.x, c.y, Math.max(3, c.k * s * 0.9), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        const core = this.data.core;

        this.coreBox = null;
        if (core && c.k * s > 6 && this.levelValue !== 'far') {
            this.coreBox = this.labelBox(ctx, c.x, c.y + c.k * s * 1.9 + 6, core.label, core.sub ?? '', false, null, 1);
        }
    }

    /** A label box: dark translucent rectangle, bold title, small line under it; returns its rect. */
    private labelBox(ctx: CanvasRenderingContext2D, cx: number, top: number, title: string, sub: string, strong: boolean,
        accent: string | null, alpha: number): [number, number, number, number] {
        ctx.font = `600 11px ${ChartSurface.FONT_FAMILY}`;
        const tw = ctx.measureText(title).width;

        ctx.font = `10px ${ChartSurface.FONT_FAMILY}`;
        const sw = sub ? ctx.measureText(sub).width : 0;
        const w = Math.max(tw, sw) + 18, h = sub ? 31 : 19, x = cx - w / 2;

        ctx.globalAlpha = alpha;
        ctx.fillStyle = strong ? 'rgba(46,48,60,.9)' : 'rgba(38,40,50,.72)';
        ctx.fillRect(x, top, w, h);
        ctx.strokeStyle = strong && accent ? NoteCosmos.alpha(accent, 0.8) : 'rgba(255,255,255,.08)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, top + 0.5, w - 1, h - 1);
        ctx.textAlign = 'center';
        ctx.font = `600 11px ${ChartSurface.FONT_FAMILY}`;
        ctx.fillStyle = '#f1f2f6';
        ctx.fillText(title, cx, top + 13);
        if (sub) {
            ctx.font = `10px ${ChartSurface.FONT_FAMILY}`;
            ctx.fillStyle = 'rgba(220,222,232,.62)';
            ctx.fillText(sub, cx, top + 25);
        }
        ctx.globalAlpha = 1;

        return [x, top, w, h];
    }

    private paintLabels(ctx: CanvasRenderingContext2D, level: CosmosLevel, lit: {any: boolean; topics: Set<number>; notes: Set<number>}): void {
        const boxes: Array<[number, number, number, number]> = this.coreBox ? [this.coreBox] : [];
        const free = (x: number, y: number, w: number, h: number): boolean => !boxes.some((b) => x < b[0] + b[2] && x + w > b[0] && y < b[1] + b[3] && y + h > b[1]);
        const ranked = this.topics.map((_, i) => i).filter((i) => this.topics[i]!.depth > 0 && this.topics[i]!.visible > 0)
            .sort((a, b) => Number(b === this.hoverTopic || b === this.focusIdx) - Number(a === this.hoverTopic || a === this.focusIdx)
                || this.topics[b]!.visible - this.topics[a]!.visible);
        const limit = level === 'far' ? 5 : 999;
        let shown = 0;

        for (const ti of ranked) {
            const t = this.topics[ti]!;
            const must = ti === this.hoverTopic || ti === this.focusIdx;

            if (!must && shown >= limit) {
                continue;
            }

            const visibleNotes = t.notes.filter((ni) => this.notes[ni]!.on);
            const unlinked = visibleNotes.filter((ni) => this.notes[ni]!.degree === 0).length;
            const sub = `${visibleNotes.length} notes${unlinked ? ` · ${unlinked} to link` : ''}`;

            ctx.font = `600 11px ${ChartSurface.FONT_FAMILY}`;
            const w = Math.max(ctx.measureText(t.topic.label).width, sub.length * 5.3) + 18;
            const top = t.sy + 10;

            if (!must && !free(t.sx - w / 2, top, w, 31)) {
                continue;
            }
            boxes.push(this.labelBox(ctx, t.sx, top, t.topic.label, sub, must, t.color, lit.any && !lit.topics.has(ti) ? 0.3 : 1));
            shown++;
        }

        // note titles: hovered / selected / highlighted, plus the ones near the centre when close
        const titles: number[] = [];

        for (const i of [this.hoverNote, this.selected]) {
            if (i >= 0) {
                titles.push(i);
            }
        }
        for (const id of this.highlighted ?? []) {
            const i = this.noteIndex.get(id);

            if (i !== undefined && titles.length < 40) {
                titles.push(i);
            }
        }
        if (level === 'near') {
            const v = this.camera.getViewport(), cx = v.cx ?? this.width / 2, cy = v.cy ?? this.height / 2;

            this.notes.map((n, i) => ({i, d: Math.hypot(n.sx - cx, n.sy - cy), n}))
                .filter((o) => o.n.on && o.n.depth > 0 && o.d < Math.min(this.width, this.height) * 0.4)
                .sort((a, b) => a.d - b.d).slice(0, 24).forEach((o) => titles.push(o.i));
        }
        ctx.font = `10.5px ${ChartSurface.FONT_FAMILY}`;
        ctx.textAlign = 'left';
        for (const i of [...new Set(titles)]) {
            const n = this.notes[i]!;

            if (!n.on || n.depth <= 0) {
                continue;
            }

            const text = n.note.title.length > 40 ? `${n.note.title.slice(0, 39)}…` : n.note.title;
            const w = ctx.measureText(text).width + 10, x = n.sx + 8, y = n.sy - 8;
            const must = i === this.hoverNote || i === this.selected;

            if (!must && !free(x, y, w, 16)) {
                continue;
            }
            boxes.push([x, y, w, 16]);
            ctx.fillStyle = must ? 'rgba(46,48,60,.92)' : 'rgba(38,40,50,.66)';
            ctx.fillRect(x, y, w, 16);
            ctx.fillStyle = must ? '#fff' : 'rgba(229,231,235,.82)';
            ctx.fillText(text, x + 5, y + 11.5);
        }
    }

    /** What is lit now: hovered / selected note with its neighbours, hovered / focused topic, highlight. */
    private litSets(): {any: boolean; topics: Set<number>; notes: Set<number>; links: Set<number>} {
        const topics = new Set<number>(), notes = new Set<number>(), links = new Set<number>();
        let any = false;
        const lightNote = (i: number, withLinks: boolean): void => {
            notes.add(i);
            if (this.notes[i]!.topic >= 0) {
                topics.add(this.notes[i]!.topic);
            }
            if (withLinks) {
                for (const li of this.adjacency[i]!) {
                    links.add(li);

                    const [a, b] = this.links[li]!;
                    const o = a === i ? b : a;

                    notes.add(o);
                    if (this.notes[o]!.topic >= 0) {
                        topics.add(this.notes[o]!.topic);
                    }
                }
            }
        };

        for (const i of [this.hoverNote, this.selected]) {
            if (i >= 0) {
                any = true;
                lightNote(i, true);
            }
        }
        for (const sg of this.selected >= 0 ? this.suggestions : []) {
            notes.add(this.noteIndex.get(sg.id)!);
        }

        const topic = this.hoverTopic >= 0 ? this.hoverTopic : this.focusIdx;

        if (topic >= 0 && this.hoverNote < 0 && this.selected < 0) {
            any = true;
            topics.add(topic);
            for (const ni of this.topics[topic]!.notes) {
                lightNote(ni, true);
            }
        }
        if (this.highlighted) {
            any = true;
            for (const id of this.highlighted) {
                const ni = this.noteIndex.get(id), ti = this.topicIndex.get(id);

                if (ni !== undefined) {
                    lightNote(ni, false);
                }
                if (ti !== undefined) {
                    topics.add(ti);
                    this.topics[ti]!.notes.forEach((n) => notes.add(n));
                }
            }
        }

        return {any, topics, notes, links};
    }

    // ── input ──

    private hitAt(x: number, y: number): {topic: number; note: number} {
        let bestT = -1, bt = 14;

        this.topics.forEach((t, i) => {
            if (t.depth <= 0 || t.visible === 0) {
                return;
            }

            const d = Math.hypot(t.sx - x, t.sy - y);

            if (d < bt) {
                bt = d;
                bestT = i;
            }
        });
        if (bestT >= 0) {
            return {topic: bestT, note: -1};
        }

        let bestN = -1, bn = 8;

        this.notes.forEach((n, i) => {
            if (!n.on || n.depth <= 0) {
                return;
            }

            const d = Math.hypot(n.sx - x, n.sy - y);

            if (d < bn) {
                bn = d;
                bestN = i;
            }
        });

        return {topic: -1, note: bestN};
    }

    private readonly onMove = (e: PointerEvent): void => {
        if (this.controls.dragging) {
            return;
        }

        const p = this.local(e);
        const hit = this.hitAt(p.x, p.y);

        if (hit.topic !== this.hoverTopic) {
            this.hoverTopic = hit.topic;
            this.events.emit('topicHover', hit.topic < 0 ? null : {id: this.topics[hit.topic]!.topic.id, x: p.x, y: p.y});
        }
        if (hit.note !== this.hoverNote) {
            this.hoverNote = hit.note;
            this.events.emit('noteHover', hit.note < 0 ? null : {id: this.notes[hit.note]!.note.id, x: p.x, y: p.y});
        }
        this.canvas.style.cursor = hit.topic >= 0 || hit.note >= 0 ? 'pointer' : this.isLocked ? 'default' : 'grab';
        this.redraw();
    };

    private readonly onLeave = (): void => {
        if (this.hoverTopic >= 0 || this.hoverNote >= 0) {
            this.hoverTopic = this.hoverNote = -1;
            this.events.emit('topicHover', null);
            this.events.emit('noteHover', null);
            this.redraw();
        }
    };

    private readonly onRelease = (e: {moved: boolean; x: number; y: number}): void => {
        if (e.moved) {
            return;
        }
        this.clickAt(e.x, e.y);
    };

    /** A click at canvas px (also used when the controls are locked). */
    private clickAt(x: number, y: number): void {
        const hit = this.hitAt(x, y);

        if (hit.topic >= 0) {
            const id = this.topics[hit.topic]!.topic.id;

            this.events.emit('topicClick', {id});
            if (this.opts.focusOnClick !== false) {
                this.focus(id);
            }

            return;
        }
        if (hit.note >= 0) {
            const id = this.notes[hit.note]!.note.id;

            this.events.emit('noteClick', {id});
            this.select(id);

            return;
        }
        this.select(null);
    }

    private readonly onDblClick = (e: MouseEvent): void => {
        const p = this.local(e);

        if (this.hitAt(p.x, p.y).topic < 0 && !this.isLocked) {
            this.resetView();
        }
    };

    private readonly onCameraChange = (s: Camera3DState): void => {
        this.userMoved = true;
        this.events.emit('viewChange', s);
        this.redraw();
    };

    // ── helpers ──

    private static roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
    }

    /** Hex colour with alpha as rgba(). */
    public static alpha(hex: string, a: number): string {
        const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());

        if (m === null) {
            return hex;
        }

        const n = parseInt(m[1]!, 16);

        return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a.toFixed(3)})`;
    }

    /** Mix two hex colours (k = 0 → a, 1 → b) into a hex colour. */
    public static mixHex(a: string, b: string, k: number): string {
        const pa = /^#?([0-9a-f]{6})$/i.exec(a.trim()), pb = /^#?([0-9a-f]{6})$/i.exec(b.trim());

        if (pa === null || pb === null) {
            return a;
        }

        const x = parseInt(pa[1]!, 16), y = parseInt(pb[1]!, 16);
        const ch = (sh: number): number => Math.round(((x >> sh) & 255) + ((((y >> sh) & 255) - ((x >> sh) & 255)) * k));

        return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`;
    }

    /** Lighten (k > 0) or darken (k < 0) a hex colour. */
    public static vary(hex: string, k: number): string {
        const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());

        if (m === null) {
            return hex;
        }

        const n = parseInt(m[1]!, 16);
        const ch = (v: number): number => Math.round(k >= 0 ? v + (255 - v) * k : v * (1 + k));

        return `rgb(${ch((n >> 16) & 255)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
    }

    private static copy<T>(v: T): T {
        return JSON.parse(JSON.stringify(v)) as T;
    }
}
