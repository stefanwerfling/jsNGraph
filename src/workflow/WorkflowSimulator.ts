import { EventEmitter } from '../util/EventEmitter';
import type {
    WorkflowConnection, WorkflowConnectionStatus, WorkflowDocument, WorkflowNodeData, WorkflowNodeStatus, WorkflowNodeStatusInfo,
    WorkflowRunEvent
} from './WorkflowTypes';

/** The part of a `WorkflowEditor` the simulator drives (structural, so a fake works in tests). */
export interface WorkflowSimulatorTarget {
    getDocument(): WorkflowDocument;
    setNodeStatus(id: string, status: WorkflowNodeStatus, info?: WorkflowNodeStatusInfo): void;
    setConnectionStatus(id: string, status: WorkflowConnectionStatus | null): void;
    setRunPath(nodeIds: Iterable<string> | null, connectionIds?: Iterable<string>): void;
    clearStatus(): void;
    startRecording(): void;
    stopRecording(): WorkflowRunEvent[];
}

/** What arrived at a node. */
export interface WorkflowSimInput {
    /** Items delivered (the start nodes get `startItems`). */
    items: number;
    /** Input ports that delivered. */
    ports: string[];
}

/** What a node did. */
export interface WorkflowSimOutcome {
    /** 'error' stops this branch (default 'success'). */
    status?: 'success' | 'error';
    /** Badge tooltip (e.g. the error). */
    message?: string;
    /** Items produced (default: the items received). */
    items?: number;
    /**
     * Which outgoing connections fire: false / 0 = not, true = all produced
     * items, a number = that many items on this connection (an If splits).
     * Default: all fire.
     */
    route?: (connection: Readonly<WorkflowConnection>, produced: number) => boolean | number;
}

export interface WorkflowSimulatorOptions {
    /** Simulated work of a node in ms (default 450…800, random). */
    duration?: (node: Readonly<WorkflowNodeData>) => number;
    /** What a node does; may be async. Default: success, pass the items on. */
    execute?: (node: Readonly<WorkflowNodeData>, input: WorkflowSimInput) => WorkflowSimOutcome | void | Promise<WorkflowSimOutcome | void>;
    /**
     * Main (data) connections; the others are sub connections (a model or a
     * tool attached to an agent) that light up while their target runs.
     * Default: all main.
     */
    isMain?: (connection: Readonly<WorkflowConnection>, doc: Readonly<WorkflowDocument>) => boolean;
    /** Final tint of a used connection (default 'success'). */
    tone?: (connection: Readonly<WorkflowConnection>) => 'success' | 'error';
    /** Show item counts on connections (default true). */
    items?: boolean;
    /** Items the start nodes receive (default 1). */
    startItems?: number;
    /** A node with several main inputs waits until each input port delivered (default true; falls back when a branch was not taken). */
    waitForAllInputs?: boolean;
    /** Record the run (`startRecording` / `stopRecording`) for a replay (default true). */
    record?: boolean;
    /** Timer (default setTimeout); tests pass an instant one. */
    wait?: (ms: number) => Promise<void>;
}

export interface WorkflowSimResult {
    /** Nodes that ran (sub nodes included). */
    executed: Set<string>;
    /** Connections data travelled along. */
    touched: Set<string>;
    /** Nodes that ended in an error. */
    failed: Set<string>;
    /** Recorded status events (empty without `record`). */
    events: WorkflowRunEvent[];
    cancelled: boolean;
}

export interface WorkflowSimulatorEvents extends Record<string, unknown> {
    nodeStart: {node: WorkflowNodeData; input: WorkflowSimInput};
    nodeEnd: {node: WorkflowNodeData; outcome: WorkflowSimOutcome};
    done: WorkflowSimResult;
}

/**
 * Plays a simulated run on a `WorkflowEditor` through its status API — the
 * editor still never executes anything; the host says what a node "does"
 * (`execute`: items, errors, which outputs fire) and how long it takes.
 * Nodes run one after another in arrival order: waiting → running → success
 * / error, wires show travelling dots and item counts, attached sub nodes
 * light up while their target works, a node with several inputs waits for
 * all of them, loops back into finished nodes stop. The wires are re-read
 * after every node, so edits during a run are respected. The run is recorded
 * for `WorkflowReplay` and ends with `setRunPath`.
 */
export class WorkflowSimulator {

    private readonly events = new EventEmitter<WorkflowSimulatorEvents>();
    private readonly o: WorkflowSimulatorOptions;
    private active = false;
    private stopFlag = false;

    public constructor(private readonly target: WorkflowSimulatorTarget, options: WorkflowSimulatorOptions = {}) {
        this.o = {...options};
    }

    public get running(): boolean {
        return this.active;
    }

    public on<K extends keyof WorkflowSimulatorEvents>(event: K, fn: (p: WorkflowSimulatorEvents[K]) => void): this {
        this.events.on(event, fn);

        return this;
    }

    public off<K extends keyof WorkflowSimulatorEvents>(event: K, fn: (p: WorkflowSimulatorEvents[K]) => void): this {
        this.events.off(event, fn);

        return this;
    }

    /** Stops after the node that is running now. */
    public cancel(): void {
        if (this.active) {
            this.stopFlag = true;
        }
    }

    /** Nodes without incoming main connections (enabled) — the usual start set. */
    public roots(): string[] {
        const doc = this.target.getDocument();

        return doc.nodes.filter((n) => n.disabled !== true && !doc.connections.some((c) => c.to.node === n.id && this.isMain(c, doc))).map((n) => n.id);
    }

    /** Runs from `start` (default `roots()`); resolves when the run is over. A second call while running resolves to null. */
    public async run(start?: readonly string[]): Promise<WorkflowSimResult | null> {
        if (this.active) {
            return null;
        }
        this.active = true;
        this.stopFlag = false;

        const t = this.target, o = this.o, record = o.record !== false, showItems = o.items !== false;
        const wait = o.wait ?? WorkflowSimulator.sleep;
        const duration = o.duration ?? ((): number => 450 + Math.random() * 350);
        const tone = o.tone ?? ((): 'success' => 'success');
        const res: WorkflowSimResult = {executed: new Set(), touched: new Set(), failed: new Set(), events: [], cancelled: false};
        const received = new Map<string, number>(), arrived = new Map<string, Set<string>>(), connItems = new Map<string, number>();
        const pending: string[] = [];
        const conn = (c: WorkflowConnection, active: boolean): WorkflowConnectionStatus => {
            const n = connItems.get(c.id), s: WorkflowConnectionStatus = {status: tone(c)};

            if (active) {
                s.active = true;
            }
            if (showItems && n !== undefined) {
                s.items = n;
            }

            return s;
        };

        if (record) {
            t.startRecording();
        }
        t.clearStatus();

        const queue = [...(start ?? this.roots())];

        for (const id of queue) {
            received.set(id, o.startItems ?? 1);
            t.setNodeStatus(id, 'waiting');
        }

        try {
            while (queue.length > 0 && !this.stopFlag) {
                const id = queue.shift() as string;
                let doc = t.getDocument();
                const node = doc.nodes.find((n) => n.id === id);

                if (node === undefined || res.executed.has(id)) {
                    continue;   // deleted while the run was going, or reached twice
                }

                const input: WorkflowSimInput = {items: received.get(id) ?? 0, ports: [...(arrived.get(id) ?? [])]};

                t.setNodeStatus(id, 'running');
                this.events.emit('nodeStart', {node, input});

                const subs = doc.connections.filter((c) => c.to.node === id && !this.isMain(c, doc));

                for (const c of subs) {
                    t.setNodeStatus(c.from.node, 'running');
                    t.setConnectionStatus(c.id, {active: true});
                    res.touched.add(c.id);
                }

                const [outcome] = await Promise.all([Promise.resolve(o.execute?.(node, input)), wait(duration(node))]);
                const out: WorkflowSimOutcome = outcome ?? {};

                doc = t.getDocument();   // read the wires now: they may have changed while this node ran
                if (!doc.nodes.some((n) => n.id === id)) {
                    continue;
                }
                for (const c of subs) {
                    t.setNodeStatus(c.from.node, 'success');
                    t.setConnectionStatus(c.id, {status: tone(c)});
                    res.executed.add(c.from.node);
                }
                for (const c of doc.connections) {
                    if (c.to.node === id && res.touched.has(c.id) && this.isMain(c, doc)) {
                        t.setConnectionStatus(c.id, conn(c, false));   // data has arrived: stop the dots, keep the count
                    }
                }
                res.executed.add(id);

                if (out.status === 'error') {
                    res.failed.add(id);
                    t.setNodeStatus(id, 'error', out.message === undefined ? {} : {message: out.message});
                    this.events.emit('nodeEnd', {node, outcome: out});
                    continue;
                }
                t.setNodeStatus(id, 'success', out.message === undefined ? {} : {message: out.message});
                this.events.emit('nodeEnd', {node, outcome: out});

                const produced = out.items ?? input.items;

                for (const c of doc.connections) {
                    if (c.from.node !== id || !this.isMain(c, doc)) {
                        continue;
                    }

                    const target = doc.nodes.find((n) => n.id === c.to.node);

                    if (target === undefined || target.disabled === true || res.executed.has(target.id)) {
                        continue;   // disabled, or a loop back into a finished node: stop here
                    }

                    const r = out.route === undefined ? true : out.route(c, produced);
                    const n = r === true ? produced : r === false ? 0 : r;

                    if (r === false || (typeof r === 'number' && r <= 0)) {
                        continue;
                    }
                    res.touched.add(c.id);
                    connItems.set(c.id, n);
                    t.setConnectionStatus(c.id, conn(c, true));
                    received.set(target.id, (received.get(target.id) ?? 0) + n);

                    const ports = arrived.get(target.id) ?? new Set<string>();

                    ports.add(c.to.port);
                    arrived.set(target.id, ports);
                    t.setNodeStatus(target.id, 'waiting');

                    const need = new Set(doc.connections.filter((x) => x.to.node === target.id && this.isMain(x, doc)).map((x) => x.to.port));
                    const ready = o.waitForAllInputs === false || [...need].every((p) => ports.has(p));
                    const at = pending.indexOf(target.id);

                    if (ready) {
                        if (at >= 0) {
                            pending.splice(at, 1);
                        }
                        if (!queue.includes(target.id)) {
                            queue.push(target.id);
                        }
                    } else if (at < 0) {
                        pending.push(target.id);
                    }
                }

                // nothing else can run: let waiting nodes go with what arrived (a branch was not taken)
                if (queue.length === 0 && pending.length > 0) {
                    queue.push(...pending.splice(0));
                }
            }
        } finally {
            res.cancelled = this.stopFlag;

            const doc = t.getDocument();

            for (const c of doc.connections) {
                if (res.touched.has(c.id)) {
                    t.setConnectionStatus(c.id, this.isMain(c, doc) ? conn(c, false) : {status: tone(c)});
                }
            }
            for (const id of [...queue, ...pending]) {
                if (!res.executed.has(id)) {
                    t.setNodeStatus(id, 'idle');
                }
            }
            t.setRunPath(res.executed, res.touched);
            if (record) {
                res.events = t.stopRecording();
            }
            this.active = false;
            this.stopFlag = false;
        }
        this.events.emit('done', res);

        return res;
    }

    private isMain(c: Readonly<WorkflowConnection>, doc: Readonly<WorkflowDocument>): boolean {
        return this.o.isMain === undefined ? true : this.o.isMain(c, doc);
    }

    private static sleep(ms: number): Promise<void> {
        return new Promise((r) => setTimeout(r, Math.max(0, ms)));
    }

}
