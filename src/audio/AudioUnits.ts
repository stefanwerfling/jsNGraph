import { AudioMaterial } from './AudioMaterial';

/** One control of a unit. `range` / `select` / `toggle` have a `key` and a default; `file` and `meter` are UI hints. */
export interface AudioParamSpec {
    kind: 'range' | 'select' | 'toggle' | 'file' | 'meter';
    key?: string;
    label?: string;
    def?: number | string;
    min?: number;
    max?: number;
    step?: number;
    /** Slider on a log scale (frequencies). */
    log?: boolean;
    options?: readonly string[];
    /** Value as text for the UI. */
    format?: (v: number) => string;
}

/** What `build` returns: Web Audio nodes plus parameter / transport hooks. */
export interface AudioUnitFx {
    /** Input node (absent for sources). */
    in?: AudioNode;
    out: AudioNode;
    set(key: string, value: number | string): void;
    /** Sources: (re)start at context time `at`. */
    start?(at?: number): void;
    stop?(): void;
    /** Sources: schedule the end at context time `t` (offline bounce). */
    end?(t: number): void;
    /** 0…1 for a meter in the UI (level, gain reduction, …). */
    meter?(): number;
}

/** What a unit's build gets besides the context. */
export interface AudioUnitHost {
    id: string;
    /** The buffer a sample unit plays (a loaded file or the default material). */
    buffer(): AudioBuffer;
}

export interface AudioUnitDef {
    type: string;
    label: string;
    /** No input (oscillator, sample). */
    source?: boolean;
    /** Feeds the engine's destination (output). */
    sink?: boolean;
    params: readonly AudioParamSpec[];
    build(ctx: BaseAudioContext, host: AudioUnitHost): AudioUnitFx;
}

/**
 * The unit types a patch can use: a registry with eleven built-ins —
 * oscillator, sample, gain, filter, 3-band EQ, compressor, distortion, delay,
 * reverb, panner, output. `register` adds or replaces a type; each type lists
 * its parameters (for the UI and the defaults) and builds its Web Audio nodes.
 */
export class AudioUnits {

    private readonly defs = new Map<string, AudioUnitDef>();

    public constructor(defs: readonly AudioUnitDef[] = AudioUnits.builtIns()) {
        for (const d of defs) {
            this.register(d);
        }
    }

    public register(def: AudioUnitDef): this {
        this.defs.set(def.type, {...def, params: def.params.map((p) => ({...p}))});

        return this;
    }

    public get(type: string): AudioUnitDef | undefined {
        return this.defs.get(type);
    }

    public has(type: string): boolean {
        return this.defs.has(type);
    }

    public list(): AudioUnitDef[] {
        return [...this.defs.values()];
    }

    /** Parameter defaults of a type ({} for an unknown one). */
    public defaults(type: string): Record<string, number | string> {
        return AudioUnits.defaultsOf(this.defs.get(type));
    }

    public static defaultsOf(def: AudioUnitDef | undefined): Record<string, number | string> {
        const out: Record<string, number | string> = {};

        for (const p of def?.params ?? []) {
            if (p.key !== undefined && p.def !== undefined) {
                out[p.key] = p.def;
            }
        }

        return out;
    }

    // ---- value formats --------------------------------------------------------------------------

    public static pct(v: number): string {
        return `${Math.round(v)} %`;
    }

    public static hz(v: number): string {
        return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} kHz` : `${Math.round(v)} Hz`;
    }

    public static db(v: number): string {
        return `${v.toFixed(1)} dB`;
    }

    public static ms(v: number): string {
        return `${Math.round(v)} ms`;
    }

    public static pan(v: number): string {
        return v === 0 ? 'C' : `${Math.abs(Math.round(v))}${v < 0 ? 'L' : 'R'}`;
    }

    private static range(key: string, label: string, min: number, max: number, def: number, format: (v: number) => string,
        extra: Partial<AudioParamSpec> = {}): AudioParamSpec {
        return {kind: 'range', key, label, min, max, def, format, ...extra};
    }

    /** RMS of an analyser's current block, ×3, clamped to 1. */
    public static rms(a: AnalyserNode): number {
        const data = new Float32Array(a.fftSize);

        a.getFloatTimeDomainData(data);

        let sum = 0;

        for (const s of data) {
            sum += s * s;
        }

        return Math.min(1, Math.sqrt(sum / data.length) * 3);
    }

    /** A source that plays one scheduled node at a time (oscillator, buffer source). */
    private static source<T extends AudioScheduledSourceNode>(out: GainNode, make: () => T): {start(at?: number): void; stop(): void; end(t: number): void; node(): T | null} {
        let n: T | null = null;
        const api = {
            node: () => n,
            start(at = 0): void {
                api.stop();
                n = make();
                n.connect(out);
                n.start(at);
            },
            stop(): void {
                if (n !== null) {
                    try {
                        n.stop();
                    } catch {
                        /* not started */
                    }
                    n.disconnect();
                    n = null;
                }
            },
            end(t: number): void {
                n?.stop(t);
            }
        };

        return api;
    }

    public static builtIns(): AudioUnitDef[] {
        const R = AudioUnits.range, pct = AudioUnits.pct, hz = AudioUnits.hz, db = AudioUnits.db, ms = AudioUnits.ms;
        const fixed = (d: number) => (v: number): string => v.toFixed(d);

        return [
            {type: 'osc', label: 'Oscillator', source: true, params: [
                {kind: 'select', key: 'wave', def: 'sawtooth', options: ['sine', 'square', 'sawtooth', 'triangle']},
                R('freq', 'Frequency', 20, 2000, 110, hz, {log: true}),
                R('detune', 'Detune', -100, 100, 0, (v) => `${Math.round(v)} ct`),
                R('level', 'Level', 0, 100, 25, pct)
            ], build(ac) {
                const out = ac.createGain(), p = {wave: 'sawtooth' as OscillatorType, freq: 110, detune: 0};
                const src = AudioUnits.source(out, () => {
                    const o = ac.createOscillator();

                    o.type = p.wave;
                    o.frequency.value = p.freq;
                    o.detune.value = p.detune;

                    return o;
                });

                return {out, start: src.start, stop: src.stop, end: src.end, set(k, v) {
                    const o = src.node();

                    if (k === 'level') {
                        out.gain.value = Number(v) / 100;
                    } else if (k === 'wave') {
                        p.wave = v as OscillatorType;
                        if (o !== null) {
                            o.type = p.wave;
                        }
                    } else if (k === 'freq') {
                        p.freq = Number(v);
                        if (o !== null) {
                            o.frequency.value = p.freq;
                        }
                    } else if (k === 'detune') {
                        p.detune = Number(v);
                        if (o !== null) {
                            o.detune.value = p.detune;
                        }
                    }
                }};
            }},
            {type: 'sample', label: 'Sample', source: true, params: [
                {kind: 'file'},
                {kind: 'toggle', key: 'mode', def: 'loop', options: ['once', 'loop']},
                R('level', 'Level', 0, 100, 80, pct),
                R('pitch', 'Pitch', -12, 12, 0, (v) => `${v.toFixed(1)} st`, {step: 0.1})
            ], build(ac, host) {
                const out = ac.createGain(), p = {loop: true, pitch: 0};
                const src = AudioUnits.source(out, () => {
                    const s = ac.createBufferSource();

                    s.buffer = host.buffer();
                    s.loop = p.loop;
                    s.playbackRate.value = 2 ** (p.pitch / 12);

                    return s;
                });

                return {out, start: src.start, stop: src.stop, end: src.end, set(k, v) {
                    const s = src.node();

                    if (k === 'level') {
                        out.gain.value = Number(v) / 100;
                    } else if (k === 'pitch') {
                        p.pitch = Number(v);
                        if (s !== null) {
                            s.playbackRate.value = 2 ** (p.pitch / 12);
                        }
                    } else if (k === 'mode') {
                        p.loop = v === 'loop';
                        if (s !== null) {
                            s.loop = p.loop;
                        }
                    }
                }};
            }},
            {type: 'gain', label: 'Gain', params: [R('level', 'Level', 0, 200, 100, pct)], build(ac) {
                const g = ac.createGain();

                return {in: g, out: g, set(_k, v) {
                    g.gain.value = Number(v) / 100;
                }};
            }},
            {type: 'filter', label: 'Filter', params: [
                {kind: 'select', key: 'shape', def: 'lowpass', options: ['lowpass', 'highpass', 'bandpass', 'notch']},
                R('freq', 'Cutoff', 20, 18000, 1200, hz, {log: true}),
                R('q', 'Resonance', 0.1, 20, 1, fixed(1), {step: 0.1})
            ], build(ac) {
                const f = ac.createBiquadFilter();

                return {in: f, out: f, set(k, v) {
                    if (k === 'shape') {
                        f.type = v as BiquadFilterType;
                    } else if (k === 'freq') {
                        f.frequency.value = Number(v);
                    } else if (k === 'q') {
                        f.Q.value = Number(v);
                    }
                }};
            }},
            {type: 'eq', label: '3 Band EQ', params: [
                R('f1', 'Band 1 Freq', 20, 1000, 180, hz, {log: true}),
                R('g1', 'Band 1 Gain', -24, 24, 1, db, {step: 0.5}),
                R('f2', 'Band 2 Freq', 200, 8000, 1250, hz, {log: true}),
                R('q2', 'Band 2 Q', 0.1, 10, 2, fixed(1), {step: 0.1}),
                R('g2', 'Band 2 Gain', -24, 24, -1, db, {step: 0.5}),
                R('f3', 'Band 3 Freq', 1000, 16000, 3500, hz, {log: true}),
                R('g3', 'Band 3 Gain', -24, 24, 1, db, {step: 0.5})
            ], build(ac) {
                const lo = ac.createBiquadFilter(), mid = ac.createBiquadFilter(), hi = ac.createBiquadFilter();

                lo.type = 'lowshelf';
                mid.type = 'peaking';
                hi.type = 'highshelf';
                lo.connect(mid);
                mid.connect(hi);

                const map: Record<string, AudioParam> = {f1: lo.frequency, g1: lo.gain, f2: mid.frequency, q2: mid.Q, g2: mid.gain, f3: hi.frequency, g3: hi.gain};

                return {in: lo, out: hi, set(k, v) {
                    const a = map[k];

                    if (a !== undefined) {
                        a.value = Number(v);
                    }
                }};
            }},
            {type: 'comp', label: 'Compressor', params: [
                R('threshold', 'Threshold', -60, 0, -30, (v) => `${Math.round(v)} dB`),
                R('knee', 'Knee', 0, 40, 30, (v) => `${Math.round(v)} dB`),
                R('ratio', 'Ratio', 1, 20, 4.5, (v) => `${v.toFixed(1)} :1`, {step: 0.5}),
                R('attack', 'Attack', 0, 500, 15, ms),
                R('release', 'Release', 10, 1000, 50, ms),
                {kind: 'meter', label: 'Gain Reduction'}
            ], build(ac) {
                const c = ac.createDynamicsCompressor();
                const map: Record<string, AudioParam> = {threshold: c.threshold, knee: c.knee, ratio: c.ratio, attack: c.attack, release: c.release};

                return {in: c, out: c, meter: () => Math.min(1, -c.reduction / 20), set(k, v) {
                    const a = map[k];

                    if (a !== undefined) {
                        a.value = k === 'attack' || k === 'release' ? Number(v) / 1000 : Number(v);
                    }
                }};
            }},
            {type: 'dist', label: 'Distortion', params: [
                R('drive', 'Drive', 0, 100, 30, pct),
                R('tone', 'Tone', 500, 12000, 4000, hz, {log: true}),
                R('level', 'Level', 0, 100, 60, pct)
            ], build(ac) {
                const shaper = ac.createWaveShaper(), tone = ac.createBiquadFilter(), out = ac.createGain();

                shaper.oversample = '4x';
                shaper.connect(tone);
                tone.connect(out);

                return {in: shaper, out, set(k, v) {
                    if (k === 'drive') {
                        shaper.curve = AudioMaterial.driveCurve(Number(v));
                    } else if (k === 'tone') {
                        tone.frequency.value = Number(v);
                    } else if (k === 'level') {
                        out.gain.value = Number(v) / 100;
                    }
                }};
            }},
            {type: 'delay', label: 'Delay', params: [
                R('time', 'Time', 1, 1000, 250, ms),
                R('feedback', 'Feedback', 0, 95, 30, pct),
                R('wet', 'Wet', 0, 100, 35, pct),
                R('dry', 'Dry', 0, 100, 100, pct)
            ], build(ac) {
                const inp = ac.createGain(), d = ac.createDelay(1), fb = ac.createGain(), wet = ac.createGain(), dry = ac.createGain(), out = ac.createGain();

                inp.connect(dry);
                dry.connect(out);
                inp.connect(d);
                d.connect(fb);
                fb.connect(d);
                d.connect(wet);
                wet.connect(out);

                return {in: inp, out, set(k, v) {
                    if (k === 'time') {
                        d.delayTime.value = Number(v) / 1000;
                    } else if (k === 'feedback') {
                        fb.gain.value = Number(v) / 100;
                    } else if (k === 'wet') {
                        wet.gain.value = Number(v) / 100;
                    } else if (k === 'dry') {
                        dry.gain.value = Number(v) / 100;
                    }
                }};
            }},
            {type: 'reverb', label: 'Reverb', params: [
                R('decay', 'Decay', 0.2, 6, 2, (v) => `${v.toFixed(1)} s`, {step: 0.1}),
                R('wet', 'Wet', 0, 100, 35, pct),
                R('dry', 'Dry', 0, 100, 100, pct)
            ], build(ac) {
                const inp = ac.createGain(), conv = ac.createConvolver(), wet = ac.createGain(), dry = ac.createGain(), out = ac.createGain();
                let decay = 0;

                inp.connect(dry);
                dry.connect(out);
                inp.connect(conv);
                conv.connect(wet);
                wet.connect(out);

                return {in: inp, out, set(k, v) {
                    if (k === 'decay' && Number(v) !== decay) {
                        decay = Number(v);
                        conv.buffer = AudioMaterial.impulse(ac, decay);
                    } else if (k === 'wet') {
                        wet.gain.value = Number(v) / 100;
                    } else if (k === 'dry') {
                        dry.gain.value = Number(v) / 100;
                    }
                }};
            }},
            {type: 'pan', label: 'Panner', params: [R('pan', 'Pan', -100, 100, 0, AudioUnits.pan)], build(ac) {
                const p = ac.createStereoPanner();

                return {in: p, out: p, set(_k, v) {
                    p.pan.value = Number(v) / 100;
                }};
            }},
            {type: 'output', label: 'Output', sink: true, params: [
                R('level', 'Level', 0, 100, 80, pct),
                {kind: 'meter', label: 'Level'}
            ], build(ac) {
                const g = ac.createGain(), meter = ac.createAnalyser();

                meter.fftSize = 512;
                g.connect(meter);

                return {in: g, out: g, meter: () => AudioUnits.rms(meter), set(_k, v) {
                    g.gain.value = Number(v) / 100;
                }};
            }}
        ];
    }

}
