import { describe, expect, it } from 'vitest';
import { WorkflowSimulator } from '../src/workflow';
import type {
    WorkflowConnection, WorkflowConnectionStatus, WorkflowDocument, WorkflowNodeStatus, WorkflowRunEvent, WorkflowSimulatorTarget
} from '../src/workflow';

const wire = (id: string, from: string, to: string, fromPort = 'out', toPort = 'in'): WorkflowConnection =>
    ({id, from: {node: from, port: fromPort}, to: {node: to, port: toPort}});

class Fake implements WorkflowSimulatorTarget {
    public nodes = new Map<string, WorkflowNodeStatus>();
    public msgs = new Map<string, string | undefined>();
    public conns = new Map<string, WorkflowConnectionStatus | null>();
    public log: string[] = [];
    public path: [string[], string[]] | null = null;
    public recording = false;

    public constructor(public doc: WorkflowDocument) {}

    public getDocument(): WorkflowDocument { return structuredClone(this.doc); }
    public setNodeStatus(id: string, s: WorkflowNodeStatus, info: {message?: string} = {}): void {
        this.nodes.set(id, s);
        this.msgs.set(id, info.message);
        this.log.push(`${id}:${s}`);
    }
    public setConnectionStatus(id: string, s: WorkflowConnectionStatus | null): void { this.conns.set(id, s); }
    public setRunPath(n: Iterable<string> | null, c?: Iterable<string>): void { this.path = [[...(n ?? [])].sort(), [...(c ?? [])].sort()]; }
    public clearStatus(): void { this.nodes.clear(); this.conns.clear(); }
    public startRecording(): void { this.recording = true; }
    public stopRecording(): WorkflowRunEvent[] { this.recording = false; return [{t: 0, kind: 'clear'} as unknown as WorkflowRunEvent]; }
}

const instant = (): Promise<void> => Promise.resolve();
const doc = (nodes: string[], connections: WorkflowConnection[]): WorkflowDocument =>
    ({nodes: nodes.map((id) => ({id, type: id.replace(/\d+$/, ''), x: 0, y: 0})), connections} as WorkflowDocument);

describe('WorkflowSimulator', () => {
    it('runs a chain in order, counts items and records', async () => {
        const f = new Fake(doc(['start', 'http', 'end'], [wire('c1', 'start', 'http'), wire('c2', 'http', 'end')]));
        const sim = new WorkflowSimulator(f, {wait: instant, execute: (n, {items}) => (n.type === 'http' ? {items: items * 3} : undefined)});
        const res = (await sim.run())!;

        expect(f.log.filter((l) => l.endsWith(':running')).map((l) => l.split(':')[0])).toEqual(['start', 'http', 'end']);
        expect([...f.nodes.values()].every((s) => s === 'success')).toBe(true);
        expect(f.conns.get('c1')).toEqual({status: 'success', items: 1});
        expect(f.conns.get('c2')).toEqual({status: 'success', items: 3});
        expect(f.path).toEqual([['end', 'http', 'start'], ['c1', 'c2']]);
        expect(res.events).toHaveLength(1);
        expect(f.recording).toBe(false);
        expect(sim.running).toBe(false);
    });

    it('routes, splits items and lets a merge wait for both inputs', async () => {
        const f = new Fake(doc(['src', 'if', 'a', 'b', 'merge'], [
            wire('w0', 'src', 'if'), wire('t', 'if', 'a', 'true'), wire('e', 'if', 'b', 'false'),
            wire('ma', 'a', 'merge', 'out', 'A'), wire('mb', 'b', 'merge', 'out', 'B')
        ]));
        const order: string[] = [];
        const sim = new WorkflowSimulator(f, {
            wait: instant, startItems: 9,
            execute: (n, input) => {
                order.push(`${n.id}(${input.items})`);
                return n.id === 'if' ? {route: (c, k) => (c.from.port === 'true' ? 6 : k - 6)} : undefined;
            }
        });

        await sim.run(['src']);
        expect(order).toEqual(['src(9)', 'if(9)', 'a(6)', 'b(3)', 'merge(9)']);
        expect(f.conns.get('t')!.items).toBe(6);
    });

    it('releases a waiting node when a branch was not taken, and skips untaken wires', async () => {
        const f = new Fake(doc(['src', 'if', 'a', 'b', 'merge'], [
            wire('w0', 'src', 'if'), wire('t', 'if', 'a', 'true'), wire('e', 'if', 'b', 'false'),
            wire('ma', 'a', 'merge', 'out', 'A'), wire('mb', 'b', 'merge', 'out', 'B')
        ]));
        const sim = new WorkflowSimulator(f, {wait: instant, execute: (n) => (n.id === 'if' ? {route: (c) => c.from.port === 'true'} : undefined)});
        const res = (await sim.run())!;

        expect(res.executed.has('merge')).toBe(true);
        expect(res.executed.has('b')).toBe(false);
        expect(res.touched.has('e')).toBe(false);
        expect(f.nodes.get('b')).toBeUndefined();
    });

    it('stops a branch on error, ignores loops back and disabled targets', async () => {
        const d = doc(['a', 'b', 'c', 'off'], [wire('ab', 'a', 'b'), wire('ba', 'b', 'a'), wire('bc', 'b', 'c'), wire('ao', 'a', 'off')]);

        d.nodes[3]!.disabled = true;
        const f = new Fake(d);
        const res = (await new WorkflowSimulator(f, {wait: instant, execute: (n) => (n.id === 'c' ? {status: 'error', message: 'boom'} : undefined)}).run(['a']))!;

        expect(f.nodes.get('c')).toBe('error');
        expect(f.msgs.get('c')).toBe('boom');
        expect([...res.failed]).toEqual(['c']);
        expect(res.touched.has('ba')).toBe(false);
        expect(res.touched.has('ao')).toBe(false);
        expect(f.log.filter((l) => l === 'a:running')).toHaveLength(1);
    });

    it('lights sub connections while their target runs; roots skip them', async () => {
        const f = new Fake(doc(['trigger', 'agent', 'model'], [wire('main', 'trigger', 'agent'), wire('sub', 'model', 'agent', 'out', 'model')]));
        const isMain = (c: WorkflowConnection): boolean => c.id !== 'sub';
        const sim = new WorkflowSimulator(f, {wait: instant, isMain, tone: (c) => (c.id === 'sub' ? 'error' : 'success')});

        expect(sim.roots().sort()).toEqual(['model', 'trigger']);
        const res = (await sim.run(['trigger']))!;

        expect(f.log).toContain('model:running');
        expect(res.executed.has('model')).toBe(true);
        expect(f.conns.get('sub')).toEqual({status: 'error'});
    });

    it('re-reads wires after each node and can be cancelled', async () => {
        const f = new Fake(doc(['a', 'b', 'c'], [wire('ab', 'a', 'b')]));
        const sim = new WorkflowSimulator(f, {
            wait: instant,
            execute: (n) => {
                if (n.id === 'a') {
                    f.doc.connections.push(wire('bc', 'b', 'c'));   // edited while a runs
                }
            }
        });
        const res = (await sim.run(['a']))!;

        expect([...res.executed].sort()).toEqual(['a', 'b', 'c']);

        let release!: () => void;
        const slow = new WorkflowSimulator(f, {wait: () => new Promise<void>((r) => { release = r; })});
        const done = slow.run(['a']);

        expect(slow.running).toBe(true);
        expect(await slow.run()).toBeNull();
        slow.cancel();
        release();
        const r2 = (await done)!;

        expect(r2.cancelled).toBe(true);
        expect([...r2.executed]).toEqual(['a']);
        expect(f.nodes.get('b')).toBe('idle');
    });

    it('emits node and done events', async () => {
        const f = new Fake(doc(['a', 'b'], [wire('ab', 'a', 'b')]));
        const seen: string[] = [];
        const sim = new WorkflowSimulator(f, {wait: instant, items: false, record: false});

        sim.on('nodeStart', ({node}) => seen.push(`+${node.id}`)).on('nodeEnd', ({node}) => seen.push(`-${node.id}`))
            .on('done', (r) => seen.push(`done ${r.executed.size}`));
        await sim.run();
        expect(seen).toEqual(['+a', '-a', '+b', '-b', 'done 2']);
        expect(f.conns.get('ab')).toEqual({status: 'success'});
        expect(f.recording).toBe(false);
    });
});
