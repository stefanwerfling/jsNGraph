import { AudioMaterial } from './AudioMaterial';
import { AudioUnitDef, AudioUnitFx, AudioUnits } from './AudioUnits';

/** A patch: the shape of a `WorkflowEditor` document, as far as sound goes. */
export interface AudioPatch {
    nodes: readonly {id: string; type: string; meta?: Readonly<Record<string, unknown>>; disabled?: boolean}[];
    connections: readonly {from: {node: string}; to: {node: string}}[];
}

export interface AudioPatchEngineOptions {
    /** Unit types (default the built-ins). */
    units?: AudioUnits;
    /** Buffers for sample units by node id (e.g. loaded files); the rest play the generated drum loop. */
    buffers?: ReadonlyMap<string, AudioBuffer>;
}

export interface AudioBounceOptions extends AudioPatchEngineOptions {
    /** Length of the material in seconds (default: 4, or the longest sample buffer). */
    seconds?: number;
    /** Extra seconds for delay / reverb tails after the sources end (default 0). */
    tail?: number;
    sampleRate?: number;
    /** Master gain 0…1 (default 1). */
    gain?: number;
}

/** One placed node as Web Audio: input → (unit | bypass) → output. */
class AudioPatchUnit {

    public readonly input: GainNode | null;
    public readonly output: GainNode;
    public readonly fx: AudioUnitFx;
    private bypassed: boolean | null = null;

    public constructor(ctx: BaseAudioContext, public readonly id: string, public readonly def: AudioUnitDef, buffer: () => AudioBuffer) {
        this.input = def.source === true ? null : ctx.createGain();
        this.output = ctx.createGain();
        this.fx = def.build(ctx, {id, buffer});
        this.fx.out.connect(this.output);
    }

    public apply(meta: Readonly<Record<string, unknown>> | undefined, disabled: boolean): void {
        const values = {...AudioUnits.defaultsOf(this.def), ...(meta ?? {})};

        for (const p of this.def.params) {
            if (p.key !== undefined && values[p.key] !== undefined) {
                this.fx.set(p.key, values[p.key] as number | string);
            }
        }
        this.setBypass(disabled);
    }

    public setBypass(off: boolean): void {
        if (off === this.bypassed) {
            return;
        }
        this.bypassed = off;
        if (this.input !== null) {
            this.input.disconnect();
            this.input.connect(off || this.fx.in === undefined ? this.output : this.fx.in);
        } else {
            this.output.gain.value = off ? 0 : 1;
        }
    }

    public dispose(): void {
        this.fx.stop?.();
        this.output.disconnect();
        this.input?.disconnect();
    }

}

/**
 * Keeps a Web Audio graph in step with a patch document (a WorkflowEditor
 * document whose node types are audio units). `sync` reuses the units that
 * still exist (sources keep playing), builds new ones, drops removed ones,
 * re-applies parameters and bypass (`disabled`) and re-wires every
 * connection; sinks feed `destination`. `set` changes one parameter live
 * (slider drags without a document change). `bounce` renders a patch offline.
 */
export class AudioPatchEngine {

    public readonly units: AudioUnits;
    private readonly placed = new Map<string, AudioPatchUnit>();
    private readonly buffers = new Map<string, AudioBuffer>();
    private loop: AudioBuffer | null = null;
    private isPlaying = false;

    public constructor(public readonly ctx: BaseAudioContext, private readonly destination: AudioNode, options: AudioPatchEngineOptions = {}) {
        this.units = options.units ?? new AudioUnits();
        for (const [id, b] of options.buffers ?? []) {
            this.buffers.set(id, b);
        }
    }

    public get playing(): boolean {
        return this.isPlaying;
    }

    /** Ids of the units built now. */
    public unitIds(): string[] {
        return [...this.placed.keys()];
    }

    /** The buffer a sample unit plays; null = the generated loop. Restarts it when playing. */
    public setBuffer(id: string, buffer: AudioBuffer | null): this {
        if (buffer === null) {
            this.buffers.delete(id);
        } else {
            this.buffers.set(id, buffer);
        }

        return this.restart(id);
    }

    public sync(doc: Readonly<AudioPatch>): this {
        const ids = new Set(doc.nodes.map((n) => n.id));

        for (const [id, u] of this.placed) {
            if (!ids.has(id)) {
                u.dispose();
                this.placed.delete(id);
            }
        }
        for (const n of doc.nodes) {
            const def = this.units.get(n.type);

            if (def === undefined) {
                continue;
            }

            let u = this.placed.get(n.id);

            if (u === undefined || u.def.type !== n.type) {
                u?.dispose();
                u = new AudioPatchUnit(this.ctx, n.id, def, () => this.bufferFor(n.id));
                this.placed.set(n.id, u);
                u.apply(n.meta, n.disabled === true);
                if (this.isPlaying) {
                    u.fx.start?.();
                }
            } else {
                u.apply(n.meta, n.disabled === true);
            }
        }
        for (const u of this.placed.values()) {
            u.output.disconnect();
        }
        for (const c of doc.connections) {
            const a = this.placed.get(c.from.node), b = this.placed.get(c.to.node);

            if (a !== undefined && b?.input) {
                a.output.connect(b.input);
            }
        }
        for (const u of this.placed.values()) {
            if (u.def.sink === true) {
                u.output.connect(this.destination);
            }
        }

        return this;
    }

    /** One parameter, live. */
    public set(id: string, key: string, value: number | string): this {
        this.placed.get(id)?.fx.set(key, value);

        return this;
    }

    /** Starts every source at context time `at` (default now). */
    public start(at?: number): this {
        this.isPlaying = true;
        for (const u of this.placed.values()) {
            u.fx.start?.(at);
        }

        return this;
    }

    public stop(): this {
        this.isPlaying = false;
        for (const u of this.placed.values()) {
            u.fx.stop?.();
        }

        return this;
    }

    /** Restarts one source (e.g. after its buffer changed) when playing. */
    public restart(id: string): this {
        if (this.isPlaying) {
            this.placed.get(id)?.fx.start?.();
        }

        return this;
    }

    /** Schedules every source to end at context time `t` (offline renders: tails ring out after it). */
    public end(t: number): this {
        for (const u of this.placed.values()) {
            u.fx.end?.(t);
        }

        return this;
    }

    /** A unit's meter value 0…1 (output level, gain reduction); null when it has none. */
    public meter(id: string): number | null {
        const m = this.placed.get(id)?.fx.meter;

        return m === undefined ? null : m();
    }

    public dispose(): void {
        for (const u of this.placed.values()) {
            u.dispose();
        }
        this.placed.clear();
        this.isPlaying = false;
    }

    /** Renders a patch offline into an AudioBuffer (stereo). */
    public static async bounce(doc: Readonly<AudioPatch>, options: AudioBounceOptions = {}): Promise<AudioBuffer> {
        const sr = options.sampleRate ?? 44100;
        const base = options.seconds ?? Math.max(4, ...[...(options.buffers?.values() ?? [])].map((b) => b.duration));
        const seconds = base + (options.tail ?? 0);
        const off = new OfflineAudioContext(2, Math.max(1, Math.ceil(sr * seconds)), sr);
        const out = off.createGain();

        out.gain.value = options.gain ?? 1;
        out.connect(off.destination);

        const engine = new AudioPatchEngine(off, out, options);

        engine.sync(doc).start(0).end(base);

        return off.startRendering();
    }

    private bufferFor(id: string): AudioBuffer {
        const b = this.buffers.get(id);

        if (b !== undefined) {
            return b;
        }
        if (this.loop === null) {
            this.loop = AudioMaterial.toBuffer(this.ctx, AudioMaterial.drumLoop(44100), 44100);
        }

        return this.loop;
    }

}
