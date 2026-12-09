import { EventEmitter } from '../util/EventEmitter';

/** machine = works one lot per `cycle`; buffer = stores up to `capacity`; source = only gives (host fills `out`); sink = only takes. */
export type LineStationKind = 'machine' | 'buffer' | 'source' | 'sink';

export interface LineStationSpec {
    id: string;
    kind?: LineStationKind;
    /** Seconds per lot (machines). */
    cycle?: number;
    /** Ideal seconds per lot, for performance figures (default `cycle`). */
    ideal?: number;
    /** Mean time between failures in seconds; 0 = never fails. */
    mtbf?: number;
    /** Lots waiting + in transit to it (machines default 2, others 2 unless set). */
    capacity?: number;
    /** Lots ready at the start (`out`). */
    stock?: number;
}

/**
 * flow = conveyor / pipe: up to `slots` lots travel at once, `spacing` s apart;
 * shuttle = one vehicle (forklift): loads, drives `travel`, unloads, drives back.
 */
export interface LineLinkSpec {
    id: string;
    from: string;
    to: string;
    /** Travel time in seconds. */
    travel: number;
    mode?: 'flow' | 'shuttle';
    slots?: number;
    spacing?: number;
}

export interface LineFault {
    reason: string;
    /** Simulation time the station stopped. */
    since: number;
    /** Seconds of repair work left. */
    repairLeft: number;
    /** Repair under way (counts down `repairLeft`). */
    fixing: boolean;
}

export interface LineStation {
    id: string;
    kind: LineStationKind;
    cycle: number;
    ideal: number;
    mtbf: number;
    capacity: number;
    /** Lots arrived, not yet worked (buffers move them to `out` each step). */
    in: number;
    /** Lots finished / ready to leave. */
    out: number;
    /** Lot in work: seconds into the cycle. */
    job: {t: number} | null;
    down: LineFault | null;
    /** Lots finished (machines). */
    done: number;
    runTime: number;
    downTime: number;
    idleTime: number;
}

export interface LineUnit {
    link: string;
    /** Seconds travelled. */
    t: number;
    duration: number;
    /** From `unitData` (e.g. a colour). */
    data?: unknown;
}

export interface LineShuttle {
    link: string;
    phase: 'wait' | 'go' | 'back';
    /** Seconds into the current leg. */
    t: number;
    duration: number;
}

export interface LineSimulationOptions {
    /** Simulation clock at the start in seconds (default 0). */
    time?: number;
    /** Random source in [0, 1) (default a seeded one, seed 7). */
    random?: () => number;
    /** Why a station stopped (default 'fault'). */
    reason?: (station: Readonly<LineStation>, random: () => number) => string;
    /** Seconds of repair work (default 25…70). */
    repairTime?: (station: Readonly<LineStation>, random: () => number) => number;
    /** Repair starts at once (default false: the host calls `repair(id)`, e.g. when a technician arrived). */
    autoRepair?: boolean;
    /** Holds a machine this step (changeover, break); counts as down time. */
    hold?: (station: Readonly<LineStation>) => boolean;
    /** Extra condition for taking lots (e.g. a truck away from its dock). */
    accepts?: (station: Readonly<LineStation>) => boolean;
    /** Data attached to a lot leaving on a flow link (e.g. the product colour). */
    unitData?: (link: Readonly<LineLinkSpec>) => unknown;
    /** Shortest travel time in seconds (default 2). */
    minTravel?: number;
}

export interface LineSimulationEvents extends Record<string, unknown> {
    jobStart: {station: LineStation};
    jobEnd: {station: LineStation};
    fail: {station: LineStation; reason: string};
    repaired: {station: LineStation; stopped: number};
    deliver: {link: LineLinkSpec; to: LineStation};
}

/**
 * A discrete-time flow line (pure, no DOM): stations take lots from their
 * inputs, work them for `cycle` seconds and hand them on; buffers store,
 * sources give what the host puts there, sinks collect. Lots move over flow
 * links (several at once, spaced) or shuttle links (one vehicle there and
 * back), and only when the target has room — so a stopped machine starves the
 * line downstream and blocks it upstream. Machines fail at random by `mtbf`
 * and run again after their repair; run / down / idle time is kept per
 * station. Everything domain-specific (orders, changeovers, trucks, people)
 * stays with the host through the hooks and events. Built for the IsoEditor
 * live view (`examples/factory.html`), but independent of it.
 */
export class LineSimulation {

    private readonly events = new EventEmitter<LineSimulationEvents>();
    private readonly o: LineSimulationOptions;
    private readonly st = new Map<string, LineStation>();
    private readonly links: LineLinkSpec[];
    private readonly flowUnits: LineUnit[] = [];
    private readonly shuttleMap = new Map<string, LineShuttle>();
    private readonly random: () => number;
    private clock: number;

    public constructor(stations: readonly LineStationSpec[], links: readonly LineLinkSpec[], options: LineSimulationOptions = {}) {
        this.o = {...options};
        this.clock = options.time ?? 0;
        this.random = options.random ?? LineSimulation.seeded(7);
        for (const s of stations) {
            const cycle = s.cycle ?? 0;

            this.st.set(s.id, {
                id: s.id, kind: s.kind ?? 'machine', cycle, ideal: s.ideal ?? cycle, mtbf: s.mtbf ?? 0, capacity: s.capacity ?? 2,
                in: 0, out: s.stock ?? 0, job: null, down: null, done: 0, runTime: 0, downTime: 0, idleTime: 0
            });
        }
        this.links = links.map((l) => ({...l}));
        for (const l of this.links) {
            if (l.mode === 'shuttle') {
                this.shuttleMap.set(l.id, {link: l.id, phase: 'wait', t: 0, duration: this.travelOf(l)});
            }
        }
    }

    /** Simulation clock in seconds. */
    public get time(): number {
        return this.clock;
    }

    public on<K extends keyof LineSimulationEvents>(event: K, fn: (p: LineSimulationEvents[K]) => void): this {
        this.events.on(event, fn);

        return this;
    }

    public off<K extends keyof LineSimulationEvents>(event: K, fn: (p: LineSimulationEvents[K]) => void): this {
        this.events.off(event, fn);

        return this;
    }

    public station(id: string): LineStation | undefined {
        const s = this.st.get(id);

        return s === undefined ? undefined : LineSimulation.copy(s);
    }

    public stations(): LineStation[] {
        return [...this.st.values()].map(LineSimulation.copy);
    }

    public getLinks(): LineLinkSpec[] {
        return this.links.map((l) => ({...l}));
    }

    /** Lots on flow links. */
    public units(): LineUnit[] {
        return this.flowUnits.map((u) => ({...u}));
    }

    public shuttles(): LineShuttle[] {
        return [...this.shuttleMap.values()].map((s) => ({...s}));
    }

    /** Ids of stopped stations, longest stopped first. */
    public faults(): string[] {
        return [...this.st.values()].filter((s) => s.down !== null).sort((a, b) => (a.down as LineFault).since - (b.down as LineFault).since).map((s) => s.id);
    }

    /** Sets counts by hand (a truck docks, a truck leaves, initial stock). */
    public setLoad(id: string, load: {in?: number; out?: number; done?: number}): this {
        const s = this.st.get(id);

        if (s !== undefined) {
            s.in = Math.max(0, load.in ?? s.in);
            s.out = Math.max(0, load.out ?? s.out);
            s.done = Math.max(0, load.done ?? s.done);
        }

        return this;
    }

    /** New travel time (routes changed); running legs keep their progress share. */
    public setTravel(linkId: string, seconds: number, spacing?: number): this {
        const l = this.links.find((x) => x.id === linkId);

        if (l === undefined || !Number.isFinite(seconds)) {
            return this;
        }
        l.travel = seconds;
        if (spacing !== undefined) {
            l.spacing = spacing;
        }

        const d = this.travelOf(l);

        for (const u of this.flowUnits) {
            if (u.link === linkId) {
                u.t = u.t / u.duration * d;
                u.duration = d;
            }
        }

        const sh = this.shuttleMap.get(linkId);

        if (sh !== undefined) {
            sh.t = sh.t / sh.duration * d;
            sh.duration = d;
        }

        return this;
    }

    /** Stops a machine; false when it is not a machine or already down. */
    public fail(id: string, reason?: string): boolean {
        const s = this.st.get(id);

        if (s === undefined || s.kind !== 'machine' || s.down !== null) {
            return false;
        }

        const why = reason ?? (this.o.reason?.(s, this.random) ?? 'fault');

        s.down = {reason: why, since: this.clock, repairLeft: this.o.repairTime?.(s, this.random) ?? 25 + this.random() * 45, fixing: this.o.autoRepair === true};
        this.events.emit('fail', {station: LineSimulation.copy(s), reason: why});

        return true;
    }

    /** Starts the repair of a stopped station. */
    public repair(id: string): this {
        const d = this.st.get(id)?.down;

        if (d) {
            d.fixing = true;
        }

        return this;
    }

    /** Lots on their way to a station (flow units + loaded shuttles). */
    public coming(id: string): number {
        let n = 0;

        for (const u of this.flowUnits) {
            if (this.linkOf(u.link)?.to === id) {
                n++;
            }
        }
        for (const sh of this.shuttleMap.values()) {
            if (sh.phase === 'go' && this.linkOf(sh.link)?.to === id) {
                n++;
            }
        }

        return n;
    }

    /** Whether a station has room for one more lot. */
    public accepts(id: string): boolean {
        const s = this.st.get(id);

        if (s === undefined || s.kind === 'source' || (this.o.accepts !== undefined && !this.o.accepts(s))) {
            return false;
        }

        const c = this.coming(id);

        return (s.kind === 'buffer' ? s.in + s.out : s.in) + c < s.capacity;
    }

    /** Advances `seconds` in steps of at most `dt`. */
    public run(seconds: number, dt = 0.25): this {
        for (let left = seconds; left > 1e-9; left -= dt) {
            this.step(Math.min(dt, left));
        }

        return this;
    }

    public step(dt: number): this {
        if (!(dt > 0)) {
            return this;
        }
        this.clock += dt;
        for (const s of this.st.values()) {
            if (s.kind === 'buffer') {
                s.out += s.in;
                s.in = 0;
            } else if (s.kind === 'machine') {
                this.work(s, dt);
            }
        }
        this.move(dt);

        return this;
    }

    private work(s: LineStation, dt: number): void {
        if (s.down !== null) {
            s.downTime += dt;
            if (s.down.fixing) {
                s.down.repairLeft -= dt;
                if (s.down.repairLeft <= 0) {
                    const stopped = this.clock - s.down.since;

                    s.down = null;
                    this.events.emit('repaired', {station: LineSimulation.copy(s), stopped});
                }
            }

            return;
        }
        if (this.o.hold?.(s) === true) {
            s.downTime += dt;

            return;
        }
        if (s.mtbf > 0 && this.random() < dt / s.mtbf) {
            this.fail(s.id);

            return;
        }
        if (s.job === null && s.in > 0 && s.out === 0) {
            s.in--;
            s.job = {t: 0};
            this.events.emit('jobStart', {station: LineSimulation.copy(s)});
        }
        if (s.job !== null) {
            s.job.t += dt;
            s.runTime += dt;
            if (s.job.t >= s.cycle) {
                s.job = null;
                s.out++;
                s.done++;
                this.events.emit('jobEnd', {station: LineSimulation.copy(s)});
            }
        } else {
            s.idleTime += dt;
        }
    }

    private move(dt: number): void {
        for (const l of this.links) {
            if (l.mode === 'shuttle') {
                continue;
            }

            const from = this.st.get(l.from);

            if (from === undefined || from.out <= 0 || !this.accepts(l.to)) {
                continue;
            }

            const on = this.flowUnits.filter((u) => u.link === l.id);

            if (on.length >= (l.slots ?? 3) || on.some((u) => u.t < (l.spacing ?? 0))) {
                continue;
            }
            from.out--;

            const u: LineUnit = {link: l.id, t: 0, duration: this.travelOf(l)};
            const data = this.o.unitData?.(l);

            if (data !== undefined) {
                u.data = data;
            }
            this.flowUnits.push(u);
        }
        for (let i = this.flowUnits.length - 1; i >= 0; i--) {
            const u = this.flowUnits[i] as LineUnit;

            u.t += dt;
            if (u.t >= u.duration) {
                this.flowUnits.splice(i, 1);
                this.arrive(u.link);
            }
        }
        for (const sh of this.shuttleMap.values()) {
            const l = this.linkOf(sh.link) as LineLinkSpec;

            if (sh.phase === 'wait') {
                const from = this.st.get(l.from);

                if (from !== undefined && from.out > 0 && this.accepts(l.to)) {
                    from.out--;
                    sh.phase = 'go';
                    sh.t = 0;
                }
                continue;
            }
            sh.t += dt;
            if (sh.t >= sh.duration) {
                if (sh.phase === 'go') {
                    this.arrive(l.id);
                    sh.phase = 'back';
                } else {
                    sh.phase = 'wait';
                }
                sh.t = 0;
            }
        }
    }

    private arrive(linkId: string): void {
        const l = this.linkOf(linkId), to = l === undefined ? undefined : this.st.get(l.to);

        if (l !== undefined && to !== undefined) {
            to.in++;
            this.events.emit('deliver', {link: {...l}, to: LineSimulation.copy(to)});
        }
    }

    private linkOf(id: string): LineLinkSpec | undefined {
        return this.links.find((l) => l.id === id);
    }

    private travelOf(l: LineLinkSpec): number {
        return Math.max(this.o.minTravel ?? 2, l.travel);
    }

    private static copy(s: LineStation): LineStation {
        return {...s, job: s.job === null ? null : {...s.job}, down: s.down === null ? null : {...s.down}};
    }

    /** Park–Miller generator in [0, 1). */
    public static seeded(seed: number): () => number {
        let s = Math.max(1, Math.floor(seed)) % 2147483647;

        return () => (s = (s * 16807) % 2147483647) / 2147483647;
    }

}
