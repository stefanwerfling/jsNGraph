import { describe, expect, it } from 'vitest';
import { AudioMaterial, AudioPatchEngine, AudioUnits, WavEncoder } from '../src/audio';

/** Just enough of a BaseAudioContext: nodes record their connections and started sources. */
class FakeNode {
    public out = new Set<FakeNode>();
    public started = 0;
    public stopped = 0;
    public gain = {value: 1};
    public frequency = {value: 0};
    public detune = {value: 0};
    public Q = {value: 0};
    public pan = {value: 0};
    public playbackRate = {value: 1};
    public delayTime = {value: 0};
    public threshold = {value: 0};
    public knee = {value: 0};
    public ratio = {value: 0};
    public attack = {value: 0};
    public release = {value: 0};
    public reduction = -4;
    public type = '';
    public loop = false;
    public buffer: unknown = null;
    public curve: unknown = null;
    public oversample = '';
    public fftSize = 0;

    public constructor(public kind: string) {}
    public connect(n: FakeNode): FakeNode { this.out.add(n); return n; }
    public disconnect(): void { this.out.clear(); }
    public start(): void { this.started++; }
    public stop(): void { this.stopped++; }
    public getFloatTimeDomainData(d: Float32Array): void { d.fill(0.1); }
}

class FakeCtx {
    public sampleRate = 8000;
    public made: FakeNode[] = [];
    private make(kind: string): FakeNode { const n = new FakeNode(kind); this.made.push(n); return n; }
    public createGain(): FakeNode { return this.make('gain'); }
    public createOscillator(): FakeNode { return this.make('osc'); }
    public createBufferSource(): FakeNode { return this.make('buffer'); }
    public createBiquadFilter(): FakeNode { return this.make('biquad'); }
    public createDynamicsCompressor(): FakeNode { return this.make('comp'); }
    public createWaveShaper(): FakeNode { return this.make('shaper'); }
    public createDelay(): FakeNode { return this.make('delay'); }
    public createConvolver(): FakeNode { return this.make('conv'); }
    public createStereoPanner(): FakeNode { return this.make('pan'); }
    public createAnalyser(): FakeNode { return this.make('analyser'); }
    public createBuffer(ch: number, len: number, sr: number): unknown {
        const data = Array.from({length: ch}, () => new Float32Array(len));

        return {numberOfChannels: ch, length: len, sampleRate: sr, duration: len / sr, getChannelData: (c: number) => data[c], copyToChannel: (s: Float32Array, c: number) => data[c]!.set(s)};
    }
}

const reach = (from: FakeNode, to: FakeNode, seen = new Set<FakeNode>()): boolean => {
    if (from === to) {
        return true;
    }
    if (seen.has(from)) {
        return false;
    }
    seen.add(from);

    return [...from.out].some((n) => reach(n, to, seen));
};

const patch = (disabled = false) => ({
    nodes: [{id: 'o1', type: 'osc', meta: {freq: 220}}, {id: 'f', type: 'filter', disabled}, {id: 'out', type: 'output'}, {id: 'x', type: 'unknown'}],
    connections: [{from: {node: 'o1'}, to: {node: 'f'}}, {from: {node: 'f'}, to: {node: 'out'}}]
});

describe('AudioUnits', () => {
    it('has eleven built-ins with defaults, and takes host types', () => {
        const u = new AudioUnits();

        expect(u.list().map((d) => d.type)).toEqual(['osc', 'sample', 'gain', 'filter', 'eq', 'comp', 'dist', 'delay', 'reverb', 'pan', 'output']);
        expect(u.defaults('osc')).toEqual({wave: 'sawtooth', freq: 110, detune: 0, level: 25});
        expect(u.defaults('nope')).toEqual({});
        u.register({type: 'mute', label: 'Mute', params: [], build: (ac) => {
            const g = ac.createGain();

            return {in: g, out: g, set: () => undefined};
        }});
        expect(u.has('mute')).toBe(true);
        expect([AudioUnits.hz(1250), AudioUnits.hz(12000), AudioUnits.pan(-40), AudioUnits.pan(0)]).toEqual(['1.3 kHz', '12 kHz', '40L', 'C']);
    });
});

describe('AudioPatchEngine', () => {
    it('builds, wires and keeps units across syncs; bypass routes around', () => {
        const ctx = new FakeCtx(), dest = new FakeNode('dest');
        const e = new AudioPatchEngine(ctx as unknown as BaseAudioContext, dest as unknown as AudioNode);

        e.sync(patch());
        expect(e.unitIds()).toEqual(['o1', 'f', 'out']);
        e.start();
        expect(e.playing).toBe(true);

        const osc = ctx.made.find((n) => n.kind === 'osc')!, filter = ctx.made.find((n) => n.kind === 'biquad')!;

        expect(osc.frequency.value).toBe(220);
        expect(reach(osc, dest)).toBe(true);
        expect(reach(osc, filter)).toBe(true);

        const before = ctx.made.length;

        e.sync(patch(true));   // bypass the filter: no new units, the signal skips it
        expect(ctx.made.length).toBe(before);
        expect(reach(osc, dest)).toBe(true);
        expect(reach(osc, filter)).toBe(false);
        expect(osc.started).toBe(1);

        e.set('o1', 'freq', 440);
        expect(osc.frequency.value).toBe(440);
        expect(e.meter('out')).toBeCloseTo(Math.sqrt(0.01) * 3);
        expect(e.meter('f')).toBeNull();

        e.sync({nodes: [{id: 'out', type: 'output'}], connections: []});
        expect(e.unitIds()).toEqual(['out']);
        expect(osc.stopped).toBeGreaterThan(0);
        e.stop();
        expect(e.playing).toBe(false);
    });

    it('starts new sources while playing and restarts on a new buffer', () => {
        const ctx = new FakeCtx(), dest = new FakeNode('dest');
        const e = new AudioPatchEngine(ctx as unknown as BaseAudioContext, dest as unknown as AudioNode).start();

        e.sync({nodes: [{id: 's', type: 'sample'}, {id: 'out', type: 'output'}], connections: [{from: {node: 's'}, to: {node: 'out'}}]});
        const first = ctx.made.filter((n) => n.kind === 'buffer');

        expect(first).toHaveLength(1);
        expect(first[0]!.loop).toBe(true);
        expect((first[0]!.buffer as {length: number}).length).toBe(AudioMaterial.drumLoop(44100)[0].length);
        e.setBuffer('s', ctx.createBuffer(2, 10, 8000) as AudioBuffer);
        expect(ctx.made.filter((n) => n.kind === 'buffer')).toHaveLength(2);
        expect((ctx.made.filter((n) => n.kind === 'buffer')[1]!.buffer as {length: number}).length).toBe(10);
    });
});

describe('AudioMaterial + WavEncoder', () => {
    it('generates a normalised, deterministic loop and a soft-clip curve', () => {
        const [l, r] = AudioMaterial.drumLoop(8000, 120);

        expect(l.length).toBe(8000 * 0.5 * 8);
        let peak = 0;

        for (let i = 0; i < l.length; i++) {
            peak = Math.max(peak, Math.abs(l[i]!), Math.abs(r[i]!));
        }
        expect(peak).toBeCloseTo(0.85, 5);
        expect(AudioMaterial.drumLoop(8000)[0][1234]).toBe(l[1234]);

        const c = AudioMaterial.driveCurve(0, 8);

        expect(c[2]).toBeCloseTo(-0.5);
        expect(AudioMaterial.driveCurve(100, 8)[2]!).toBeLessThan(-0.9);
    });

    it('writes a 16-bit PCM WAV header and clips samples', () => {
        const ch = [new Float32Array([0, 1, -2]), new Float32Array([0.5, 0, 0])];
        const v = new DataView(WavEncoder.encode({numberOfChannels: 2, length: 3, sampleRate: 8000, getChannelData: (c) => ch[c]!}));
        const tag = (o: number): string => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

        expect(v.byteLength).toBe(44 + 3 * 2 * 2);
        expect([tag(0), tag(8), tag(12), tag(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
        expect([v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true)]).toEqual([2, 8000, 16]);
        expect([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true), v.getInt16(52, true)]).toEqual([0, 16383, 32767, -32767]);
    });
});
