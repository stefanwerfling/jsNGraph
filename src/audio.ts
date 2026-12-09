/**
 * jsngraph/audio — patch documents (WorkflowEditor documents whose node types
 * are audio units) as Web Audio: AudioPatchEngine keeps a graph in step with
 * the document (live parameters, bypass, offline bounce), AudioUnits is the
 * unit registry with eleven built-ins, AudioMaterial generates sound (drum
 * loop, reverb impulses, drive curves) and WavEncoder writes 16-bit WAV.
 * Importing this subpath alone keeps the other parts out of a bundle.
 */
export { AudioPatchEngine } from './audio/AudioPatchEngine';
export type { AudioPatch, AudioPatchEngineOptions, AudioBounceOptions } from './audio/AudioPatchEngine';
export { AudioUnits } from './audio/AudioUnits';
export type { AudioParamSpec, AudioUnitFx, AudioUnitHost, AudioUnitDef } from './audio/AudioUnits';
export { AudioMaterial } from './audio/AudioMaterial';
export { WavEncoder } from './audio/WavEncoder';
export type { WavSource } from './audio/WavEncoder';
