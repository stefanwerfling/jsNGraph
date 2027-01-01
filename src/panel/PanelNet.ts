import type { PanelData, PanelWire } from './PanelTypes';

/**
 * Pure connectivity of a panel: terminals joined by wires and by the
 * internal bridges of modules / devices form nets (union–find). `net(ref)`
 * is everything on one conductor, `wiresOf(net)` its wires, `route`
 * follows wires breadth-first between two terminals (the wires that lead
 * from one to the other), `broken` wires can be left out to see what a
 * broken conductor cuts off.
 */
export class PanelNet {

    private readonly parent = new Map<string, string>();
    private readonly wires: PanelWire[];
    private readonly bridges: Array<[string, string]> = [];
    private readonly skip: Set<string>;

    public constructor(data: Readonly<PanelData>, options: {broken?: Iterable<string>} = {}) {
        this.wires = data.wires.map((w) => ({...w}));
        this.skip = new Set(options.broken ?? []);

        for (const m of data.modules) {
            for (const [a, b] of m.bridges ?? []) {
                this.bridges.push([`${m.id}:${a}`, `${m.id}:${b}`]);
            }
        }
        for (const d of data.devices) {
            for (const [a, b] of d.bridges ?? []) {
                this.bridges.push([`${d.id}:${a}`, `${d.id}:${b}`]);
            }
        }
        for (const [a, b] of this.bridges) {
            this.union(a, b);
        }
        for (const w of this.wires) {
            if (!this.skip.has(w.id)) {
                this.union(w.from, w.to);
            }
        }
    }

    /** Every terminal on the same conductor as `ref` (incl. itself). */
    public net(ref: string): string[] {
        const root = this.find(ref);
        const out = new Set<string>([ref]);

        for (const key of this.parent.keys()) {
            if (this.find(key) === root) {
                out.add(key);
            }
        }

        return [...out].sort();
    }

    /** Are two terminals on one conductor? */
    public connected(a: string, b: string): boolean {
        return this.find(a) === this.find(b);
    }

    /** Wires of the net a terminal or wire belongs to. */
    public wiresOf(refOrWire: string): string[] {
        const wire = this.wires.find((w) => w.id === refOrWire);
        const root = this.find(wire !== undefined ? wire.from : refOrWire);

        return this.wires.filter((w) => !this.skip.has(w.id) && this.find(w.from) === root).map((w) => w.id);
    }

    /** Wires at a terminal. */
    public at(ref: string): string[] {
        return this.wires.filter((w) => w.from === ref || w.to === ref).map((w) => w.id);
    }

    /**
     * Wire ids along the shortest chain from terminal `from` to terminal
     * `to` (bridges are free steps), or null when they are not connected.
     */
    public route(from: string, to: string): string[] | null {
        if (from === to) {
            return [];
        }

        const adj = new Map<string, Array<{to: string; wire: string | null}>>();
        const add = (a: string, b: string, wire: string | null): void => {
            if (!adj.has(a)) {
                adj.set(a, []);
            }
            adj.get(a)!.push({to: b, wire});
        };
        for (const w of this.wires) {
            if (!this.skip.has(w.id)) {
                add(w.from, w.to, w.id);
                add(w.to, w.from, w.id);
            }
        }
        for (const [a, b] of this.bridges) {
            add(a, b, null);
            add(b, a, null);
        }

        const prev = new Map<string, {from: string; wire: string | null}>();
        const queue = [from];
        const seen = new Set([from]);
        while (queue.length > 0) {
            const cur = queue.shift()!;
            if (cur === to) {
                break;
            }
            for (const e of adj.get(cur) ?? []) {
                if (!seen.has(e.to)) {
                    seen.add(e.to);
                    prev.set(e.to, {from: cur, wire: e.wire});
                    queue.push(e.to);
                }
            }
        }
        if (!seen.has(to)) {
            return null;
        }

        const out: string[] = [];
        let cur = to;
        while (cur !== from) {
            const p = prev.get(cur)!;
            if (p.wire !== null) {
                out.push(p.wire);
            }
            cur = p.from;
        }

        return out.reverse();
    }

    /** Owner id of a reference ("QF1:L" → "QF1"). */
    public static owner(ref: string): string {
        const cut = ref.lastIndexOf(':');

        return cut < 0 ? ref : ref.slice(0, cut);
    }

    /** Terminal name of a reference ("QF1:L" → "L"). */
    public static terminal(ref: string): string {
        const cut = ref.lastIndexOf(':');

        return cut < 0 ? '' : ref.slice(cut + 1);
    }

    private find(x: string): string {
        if (!this.parent.has(x)) {
            this.parent.set(x, x);

            return x;
        }

        let root = x;
        while (this.parent.get(root) !== root) {
            root = this.parent.get(root)!;
        }
        let cur = x;
        while (this.parent.get(cur) !== root) {
            const next = this.parent.get(cur)!;
            this.parent.set(cur, root);
            cur = next;
        }

        return root;
    }

    private union(a: string, b: string): void {
        const ra = this.find(a);
        const rb = this.find(b);

        if (ra !== rb) {
            this.parent.set(ra, rb);
        }
    }

}
