/** How a button was pressed. */
export type LightPress = 'short' | 'long' | 'double';

/** What a press does. */
export type LightAction =
    | {do: 'toggle'; outputs: string[]}
    | {do: 'on'; outputs: string[]; level?: number}
    | {do: 'off'; outputs: string[]}
    /** Long press: ramps the level while held (direction flips every hold); short: toggles. */
    | {do: 'dim'; outputs: string[]}
    | {do: 'scene'; levels: Record<string, number>; label?: string}
    | {do: 'allOff'};

export interface LightOutput {
    id: string;
    kind: 'relay' | 'dimmer';
    /** Lowest level a dimmer ramps down to while on (default 0.05). */
    minLevel?: number;
}

export interface LightOutputState {
    id: string;
    kind: 'relay' | 'dimmer';
    on: boolean;
    /** 0…1 (a relay is 0 or 1). */
    level: number;
}

export type LightMatrix = Record<string, Partial<Record<LightPress, LightAction>>>;

export interface LightingControllerOptions {
    outputs: LightOutput[];
    matrix?: LightMatrix;
    /** Hold time that makes a long press (ms, default 450). */
    longMs?: number;
    /** Window for the second click of a double press (ms, default 300). */
    doubleMs?: number;
    /** Time of a full dim ramp 0 → 1 (ms, default 3000). */
    rampMs?: number;
}

export type LightEvent =
    | {type: 'press'; input: string; press: LightPress; action: LightAction | null; time: number}
    | {type: 'output'; id: string; on: boolean; level: number; time: number}
    | {type: 'rampEnd'; input: string; time: number};

interface InputState {
    downAt: number | null;
    held: boolean;
    second: boolean;
    pendingUp: number | null;
    ramp: {outputs: string[]; dir: number; at: number} | null;
}

/**
 * Pure push-button lighting logic, the way a small controller would run it:
 * per input a short / long / double press is told apart by time (`down`,
 * `up`, `step` with a clock in ms — a short press waits `doubleMs` only
 * when the input has a double action), each press runs its action from the
 * matrix on relay or dimmer outputs; a long press on a dim action ramps the
 * level while the button is held, the direction flipping with every hold.
 * Listeners get every press and every output change.
 */
export class LightingController {

    private readonly outputs = new Map<string, LightOutputState & {min: number; last: number}>();
    private matrix: LightMatrix;
    private readonly inputs = new Map<string, InputState>();
    private readonly dimDir = new Map<string, number>();
    private readonly listeners = new Set<(e: LightEvent) => void>();
    private readonly longMs: number;
    private readonly doubleMs: number;
    private readonly rampMs: number;
    private clock = 0;

    public constructor(options: LightingControllerOptions) {
        for (const o of options.outputs) {
            this.outputs.set(o.id, {id: o.id, kind: o.kind, on: false, level: 0, min: o.kind === 'dimmer' ? Math.max(0, Math.min(1, o.minLevel ?? 0.05)) : 1, last: 1});
        }
        this.matrix = LightingController.copyMatrix(options.matrix ?? {});
        this.longMs = Math.max(50, options.longMs ?? 450);
        this.doubleMs = Math.max(0, options.doubleMs ?? 300);
        this.rampMs = Math.max(100, options.rampMs ?? 3000);
    }

    public on(listener: (e: LightEvent) => void): this {
        this.listeners.add(listener);

        return this;
    }

    public off(listener: (e: LightEvent) => void): this {
        this.listeners.delete(listener);

        return this;
    }

    /** Button pressed at time t (ms). */
    public down(input: string, t: number): this {
        this.step(t);
        const st = this.input(input);

        if (st.downAt !== null) {
            return this;
        }
        st.downAt = t;
        st.held = false;
        st.second = st.pendingUp !== null && t - st.pendingUp <= this.doubleMs;
        if (st.second) {
            st.pendingUp = null;
        }

        return this;
    }

    /** Button released at time t (ms). */
    public up(input: string, t: number): this {
        this.step(t);
        const st = this.input(input);

        if (st.downAt === null) {
            return this;
        }
        st.downAt = null;
        if (st.held) {
            st.held = false;
            if (st.ramp !== null) {
                st.ramp = null;
                this.emit({type: 'rampEnd', input, time: t});
            }

            return this;
        }
        if (st.second) {
            st.second = false;
            this.fire(input, 'double', t);
        } else if (this.matrix[input]?.double !== undefined && this.doubleMs > 0) {
            st.pendingUp = t;
        } else {
            this.fire(input, 'short', t);
        }

        return this;
    }

    /** Advance the clock to t (ms): long presses, dim ramps, pending short presses. */
    public step(t: number): this {
        this.clock = Math.max(this.clock, t);

        for (const [id, st] of this.inputs) {
            if (st.downAt !== null && !st.held && t - st.downAt >= this.longMs) {
                st.held = true;
                st.second = false;
                const action = this.matrix[id]?.long ?? null;
                if (action?.do === 'dim') {
                    const dir = this.rampDirection(action.outputs);
                    st.ramp = {outputs: action.outputs, dir, at: st.downAt + this.longMs};
                    this.emit({type: 'press', input: id, press: 'long', action, time: t});
                } else {
                    this.fire(id, 'long', t);
                }
            }
            if (st.ramp !== null && t > st.ramp.at) {
                const span = t - st.ramp.at;
                st.ramp.at = t;
                for (const out of st.ramp.outputs) {
                    const o = this.outputs.get(out);
                    if (o === undefined || o.kind !== 'dimmer') {
                        continue;
                    }
                    const level = Math.max(o.min, Math.min(1, (o.on ? o.level : 0) + ((st.ramp.dir * span) / this.rampMs)));
                    this.apply(o, true, level, t);
                }
            }
            if (st.pendingUp !== null && st.downAt === null && t - st.pendingUp > this.doubleMs) {
                st.pendingUp = null;
                this.fire(id, 'short', t);
            }
        }

        return this;
    }

    /** Run an action directly (e.g. from a UI). */
    public run(action: LightAction, t = this.clock): this {
        this.execute(action, t);

        return this;
    }

    /** Set an output (level 0 = off). */
    public set(id: string, level: number, t = this.clock): this {
        const o = this.outputs.get(id);

        if (o !== undefined && Number.isFinite(level)) {
            const l = o.kind === 'relay' ? (level > 0 ? 1 : 0) : Math.max(0, Math.min(1, level));
            this.apply(o, l > 0, l, t);
        }

        return this;
    }

    public getOutput(id: string): LightOutputState | null {
        const o = this.outputs.get(id);

        return o === undefined ? null : {id: o.id, kind: o.kind, on: o.on, level: o.level};
    }

    public getOutputs(): LightOutputState[] {
        return [...this.outputs.values()].map((o) => ({id: o.id, kind: o.kind, on: o.on, level: o.level}));
    }

    /** Is a button held down right now? */
    public isDown(input: string): boolean {
        return this.inputs.get(input)?.downAt != null;
    }

    public getMatrix(): LightMatrix {
        return LightingController.copyMatrix(this.matrix);
    }

    /** Set (or clear with null) one cell of the matrix. */
    public setAction(input: string, press: LightPress, action: LightAction | null): this {
        const row = {...(this.matrix[input] ?? {})};

        if (action === null) {
            delete row[press];
        } else {
            row[press] = LightingController.copyAction(action);
        }
        this.matrix[input] = row;

        return this;
    }

    public setMatrix(matrix: LightMatrix): this {
        this.matrix = LightingController.copyMatrix(matrix);

        return this;
    }

    /** Releases every button and cancels pending presses (e.g. after a power cut). */
    public reset(): this {
        for (const st of this.inputs.values()) {
            st.downAt = null;
            st.held = false;
            st.second = false;
            st.pendingUp = null;
            st.ramp = null;
        }

        return this;
    }

    private fire(input: string, press: LightPress, t: number): void {
        const action = this.matrix[input]?.[press] ?? null;
        this.emit({type: 'press', input, press, action, time: t});
        if (action !== null) {
            this.execute(action, t);
        }
    }

    private execute(action: LightAction, t: number): void {
        if (action.do === 'toggle' || action.do === 'dim') {
            // A group toggles together: any on → all off, else all on.
            const list = action.outputs.map((id) => this.outputs.get(id)).filter((o) => o !== undefined);
            const anyOn = list.some((o) => o.on);
            for (const o of list) {
                this.apply(o, !anyOn, anyOn ? 0 : (o.kind === 'relay' ? 1 : Math.max(o.min, o.last)), t);
            }
        } else if (action.do === 'on') {
            for (const id of action.outputs) {
                const o = this.outputs.get(id);
                if (o !== undefined) {
                    this.apply(o, true, o.kind === 'relay' ? 1 : Math.max(o.min, Math.min(1, action.level ?? o.last)), t);
                }
            }
        } else if (action.do === 'off') {
            for (const id of action.outputs) {
                const o = this.outputs.get(id);
                if (o !== undefined) {
                    this.apply(o, false, 0, t);
                }
            }
        } else if (action.do === 'scene') {
            for (const [id, level] of Object.entries(action.levels)) {
                const o = this.outputs.get(id);
                if (o !== undefined && Number.isFinite(level)) {
                    const l = o.kind === 'relay' ? (level > 0 ? 1 : 0) : Math.max(0, Math.min(1, level));
                    this.apply(o, l > 0, l, t);
                }
            }
        } else {
            for (const o of this.outputs.values()) {
                this.apply(o, false, 0, t);
            }
        }
    }

    private rampDirection(outputs: readonly string[]): number {
        const key = outputs.join('|');
        const list = outputs.map((id) => this.outputs.get(id)).filter((o) => o !== undefined);
        let dir = -(this.dimDir.get(key) ?? -1);

        // Off or at the floor: always up; at full: always down.
        if (list.every((o) => !o.on || o.level <= o.min + 1e-6)) {
            dir = 1;
        } else if (list.every((o) => o.on && o.level >= 0.999)) {
            dir = -1;
        }
        this.dimDir.set(key, dir);

        return dir;
    }

    private apply(o: LightOutputState & {min: number; last: number}, on: boolean, level: number, t: number): void {
        const l = on ? level : 0;

        if (o.on === on && Math.abs(o.level - l) < 1e-9) {
            return;
        }
        o.on = on;
        o.level = l;
        if (on && l > 0) {
            o.last = l;
        }
        this.emit({type: 'output', id: o.id, on, level: l, time: t});
    }

    private input(id: string): InputState {
        let st = this.inputs.get(id);

        if (st === undefined) {
            st = {downAt: null, held: false, second: false, pendingUp: null, ramp: null};
            this.inputs.set(id, st);
        }

        return st;
    }

    private emit(e: LightEvent): void {
        for (const l of this.listeners) {
            l(e);
        }
    }

    private static copyAction(a: LightAction): LightAction {
        if (a.do === 'scene') {
            return {...a, levels: {...a.levels}};
        }
        if (a.do === 'allOff') {
            return {do: 'allOff'};
        }

        return {...a, outputs: [...a.outputs]} as LightAction;
    }

    private static copyMatrix(m: LightMatrix): LightMatrix {
        const out: LightMatrix = {};

        for (const [input, row] of Object.entries(m)) {
            const r: Partial<Record<LightPress, LightAction>> = {};
            for (const [press, action] of Object.entries(row) as Array<[LightPress, LightAction | undefined]>) {
                if (action !== undefined) {
                    r[press] = LightingController.copyAction(action);
                }
            }
            out[input] = r;
        }

        return out;
    }

}
