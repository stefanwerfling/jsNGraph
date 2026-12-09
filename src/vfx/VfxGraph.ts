import type { WorkflowDocument, WorkflowNodeData } from '../workflow/WorkflowTypes';
import { VfxCustomLayer, VfxEffect, VfxLayer, VfxModules } from './VfxTypes';

export interface VfxGraphOptions {
    /** Parameters of a node (default: `VfxGraph.DEFAULTS[type]` merged with `node.meta`). */
    params?: (node: Readonly<WorkflowNodeData>) => Record<string, unknown>;
    /** Extra node types that are layer sources of their own (their params become `p`, the type the layer kind). */
    sources?: readonly string[];
}

/**
 * Turns an effect graph (a `WorkflowEditor` document) into `VfxEffect`s.
 * Node types: emitters `burst` / `stream` → modules `motion` / `noise` /
 * `collide` (any order) → `sprite` (Render) = a particle layer; `bolt`,
 * `flash`, `wave`, `shake`, `mark` (+ `sources`) are layers by themselves;
 * `delay` shifts everything upstream; an `effect` node collects its inputs.
 * Disabled nodes are bypassed (modules, delays) or dropped (sources).
 * Each layer's `key` is its node path, so running casts follow edits;
 * `nodes` / `conns` name the nodes and wires it came from.
 */
export class VfxGraph {

    /** Parameter defaults per node type (the example page's sliders start here). */
    public static readonly DEFAULTS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
        burst: {count: 60, life: 1, shape: 'sphere', radius: 10, height: 40},
        stream: {rate: 40, life: 1.5, duration: 3, shape: 'disc', radius: 20, height: 0},
        motion: {dir: 'out', speed: 200, spread: 30, gravity: 0, drag: 0.5},
        noise: {strength: 80, scale: 10, wind: 0},
        collide: {bounce: 30, splat: 'off', splatSize: 14},
        sprite: {sprite: 'glow', grad: 'fire', blend: 'add', size: 30, end: 10, opacity: 90, stretch: 0},
        bolt: {strikes: 3, branches: 4, jitter: 55, height: 360, color: 'cold'},
        flash: {color: 'warm', radius: 260, intensity: 80, duration: 400, hold: 0, flicker: 0},
        wave: {color: 'warm', radius: 200, duration: 500, thickness: 8},
        shake: {amount: 10, duration: 400},
        mark: {kind: 'scorch', size: 80, fade: 14},
        delay: {delay: 200},
        effect: {repeat: 3}
    };

    public static readonly SOURCES: readonly string[] = ['bolt', 'flash', 'wave', 'shake', 'mark'];
    public static readonly MODULES: readonly string[] = ['motion', 'noise', 'collide'];

    /** Default parameters merged with the node's meta. */
    public static params(node: Readonly<WorkflowNodeData>): Record<string, unknown> {
        return {...(VfxGraph.DEFAULTS[node.type] ?? {}), ...((node.meta as Record<string, unknown> | undefined) ?? {})};
    }

    public static compile(doc: Readonly<WorkflowDocument>, options: VfxGraphOptions = {}): VfxEffect[] {
        const params = options.params ?? VfxGraph.params;
        const sources = new Set([...VfxGraph.SOURCES, ...(options.sources ?? [])]);
        const nodes = new Map(doc.nodes.map((n) => [n.id, n]));
        const into = new Map<string, {id: string; from: string}[]>();

        for (const c of doc.connections) {
            const list = into.get(c.to.node) ?? [];

            list.push({id: c.id, from: c.from.node});
            into.set(c.to.node, list);
        }

        type Chain = {emit: Record<string, unknown>; mods: VfxModules; nodes: string[]; conns: string[]};

        // particle chains upstream of a Render node: an emitter + the modules after it
        const chains = (id: string, conns: string[], seen: ReadonlySet<string>): Chain[] => {
            const n = nodes.get(id);

            if (n === undefined || seen.has(id)) {
                return [];
            }

            const next = new Set(seen).add(id);

            if (n.type === 'burst' || n.type === 'stream') {
                return n.disabled === true ? [] : [{emit: {type: n.type, ...params(n)}, mods: {}, nodes: [id], conns}];
            }
            if (!VfxGraph.MODULES.includes(n.type)) {
                return [];
            }

            return (into.get(id) ?? []).flatMap((c) => chains(c.from, [c.id, ...conns], next).map((ch) => ({
                ...ch, nodes: [...ch.nodes, id], mods: n.disabled === true ? ch.mods : {...ch.mods, [n.type]: params(n)}
            })));
        };
        const layers = (id: string, delay: number, conns: string[], path: string[], seen: ReadonlySet<string>): Array<VfxLayer | VfxCustomLayer> => {
            const n = nodes.get(id);

            if (n === undefined || seen.has(id)) {
                return [];
            }

            const next = new Set(seen).add(id), here = [id, ...path], m = params(n);

            if (n.type === 'delay') {
                const d = delay + (n.disabled === true ? 0 : Number(m['delay'] ?? 0) / 1000);

                return (into.get(id) ?? []).flatMap((c) => layers(c.from, d, [c.id, ...conns], here, next));
            }
            if (n.disabled === true) {
                return [];
            }
            if (sources.has(n.type)) {
                return [{key: here.join('>'), kind: n.type, p: m, delay, conns, nodes: here} as VfxCustomLayer];
            }
            if (n.type !== 'sprite') {
                return [];
            }

            return (into.get(id) ?? []).flatMap((c) => chains(c.from, [c.id], next).map((ch) => ({
                key: [...ch.nodes, ...here].join('>'), kind: 'particles', delay, look: m, emit: ch.emit, mods: ch.mods,
                conns: [...ch.conns, ...conns], nodes: [...ch.nodes, ...here]
            }) as unknown as VfxLayer));
        };

        return doc.nodes.filter((o) => o.type === 'effect' && o.disabled !== true).map((o) => ({
            id: o.id,
            repeat: Number(params(o)['repeat'] ?? 3),
            layers: (into.get(o.id) ?? []).flatMap((c) => layers(c.from, 0, [c.id], [o.id], new Set()))
        }));
    }

}
