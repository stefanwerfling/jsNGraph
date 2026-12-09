/** The parts of an AudioBuffer the encoder reads (an AudioBuffer fits). */
export interface WavSource {
    numberOfChannels: number;
    length: number;
    sampleRate: number;
    getChannelData(channel: number): Float32Array;
}

/** 16-bit PCM WAV files from audio buffers (pure). */
export class WavEncoder {

    /** RIFF/WAVE bytes, samples clipped to ±1. */
    public static encode(buf: WavSource): ArrayBuffer {
        const ch = buf.numberOfChannels, n = buf.length, bytes = 44 + n * ch * 2;
        const v = new DataView(new ArrayBuffer(bytes));
        const str = (o: number, s: string): void => {
            for (let i = 0; i < s.length; i++) {
                v.setUint8(o + i, s.charCodeAt(i));
            }
        };

        str(0, 'RIFF');
        v.setUint32(4, bytes - 8, true);
        str(8, 'WAVE');
        str(12, 'fmt ');
        v.setUint32(16, 16, true);
        v.setUint16(20, 1, true);
        v.setUint16(22, ch, true);
        v.setUint32(24, buf.sampleRate, true);
        v.setUint32(28, buf.sampleRate * ch * 2, true);
        v.setUint16(32, ch * 2, true);
        v.setUint16(34, 16, true);
        str(36, 'data');
        v.setUint32(40, n * ch * 2, true);

        const data = Array.from({length: ch}, (_, c) => buf.getChannelData(c));

        for (let i = 0, o = 44; i < n; i++) {
            for (let c = 0; c < ch; c++, o += 2) {
                v.setInt16(o, Math.max(-1, Math.min(1, (data[c] as Float32Array)[i] ?? 0)) * 0x7fff, true);
            }
        }

        return v.buffer;
    }

    /** As a Blob (type audio/wav), e.g. for a download link. */
    public static blob(buf: WavSource): Blob {
        return new Blob([WavEncoder.encode(buf)], {type: 'audio/wav'});
    }

}
