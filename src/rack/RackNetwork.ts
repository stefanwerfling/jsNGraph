import { RackDeviceData, RackExternalEnd, RackLinkData, RackPortRef } from './RackTypes';

/** One step of a path to the internet: a device and the link that leads on from it (null at the hand-off). */
export interface RackHop {
    device: string;
    /** Id of the link towards the next hop. */
    link: string | null;
    /** Port of this device the link leaves from. */
    port: number | null;
}

/**
 * Pure cabling model over devices and links: which link sits in a port, the
 * far end of a link, and every device's shortest path to an `uplink` device
 * (breadth-first; flagged links are ignored, so a loop does not count as a path).
 * Link ids default to `a.device:a.port`.
 */
export class RackNetwork {

    private readonly devices = new Map<string, RackDeviceData>();
    private readonly links = new Map<string, RackLinkData>();
    private readonly byPort = new Map<string, string>();
    private readonly dist = new Map<string, number>();
    private readonly parent = new Map<string, {device: string; link: string; port: number}>();

    public constructor(devices: ReadonlyArray<RackDeviceData>, links: ReadonlyArray<RackLinkData>) {
        for (const d of devices) {
            this.devices.set(d.id, d);
        }
        for (const l of links) {
            const id = RackNetwork.linkId(l);

            this.links.set(id, l);
            this.byPort.set(RackNetwork.key(l.a), id);
            if (RackNetwork.isPort(l.b)) {
                this.byPort.set(RackNetwork.key(l.b), id);
            }
        }
        this.trace();
    }

    /** The id a link is known by. */
    public static linkId(l: Readonly<RackLinkData>): string {
        return l.id ?? `${l.a.device}:${l.a.port}`;
    }

    public static isPort(e: RackPortRef | RackExternalEnd): e is RackPortRef {
        return (e as RackPortRef).device !== undefined;
    }

    /** Id of the link in a port, or null. */
    public linkAt(device: string, port: number): string | null {
        return this.byPort.get(`${device}:${port}`) ?? null;
    }

    public link(id: string): Readonly<RackLinkData> | undefined {
        return this.links.get(id);
    }

    /** The end of link `id` that is not (device, port). */
    public otherEnd(id: string, device: string, port: number): RackPortRef | RackExternalEnd | null {
        const l = this.links.get(id);

        if (l === undefined) {
            return null;
        }

        return l.a.device === device && l.a.port === port ? {...l.b} : {...l.a};
    }

    /** Whether link `id` ends at `device`. */
    public touches(id: string, device: string): boolean {
        const l = this.links.get(id);

        return l !== undefined && (l.a.device === device || (RackNetwork.isPort(l.b) && l.b.device === device));
    }

    /** Hops from `device` to the uplink (first = the device itself, last = the uplink), or null when not connected. */
    public path(device: string): RackHop[] | null {
        if (!this.dist.has(device)) {
            return null;
        }

        const hops: RackHop[] = [];
        let cur = device;

        for (;;) {
            const p = this.parent.get(cur);

            hops.push({device: cur, link: p?.link ?? null, port: p?.port ?? null});
            if (p === undefined) {
                return hops;
            }
            cur = p.device;
        }
    }

    /** Hops from `device` to the uplink, or Infinity. */
    public distance(device: string): number {
        return this.dist.get(device) ?? Infinity;
    }

    /** Devices whose path to the uplink runs through `device`. */
    public downstream(device: string): string[] {
        const out: string[] = [];

        for (const id of this.devices.keys()) {
            if (id === device) {
                continue;
            }

            let cur = this.parent.get(id);

            while (cur !== undefined) {
                if (cur.device === device) {
                    out.push(id);
                    break;
                }
                cur = this.parent.get(cur.device);
            }
        }

        return out;
    }

    private trace(): void {
        const adj = new Map<string, {to: string; link: string; port: number; toPort: number}[]>();

        for (const id of this.devices.keys()) {
            adj.set(id, []);
        }
        for (const [id, l] of this.links) {
            if (l.flagged === true || !RackNetwork.isPort(l.b) || !adj.has(l.a.device) || !adj.has(l.b.device)) {
                continue;
            }
            adj.get(l.a.device)!.push({to: l.b.device, link: id, port: l.a.port, toPort: l.b.port});
            adj.get(l.b.device)!.push({to: l.a.device, link: id, port: l.b.port, toPort: l.a.port});
        }

        const queue: string[] = [];

        for (const d of this.devices.values()) {
            if (d.uplink === true) {
                this.dist.set(d.id, 0);
                queue.push(d.id);
            }
        }
        for (let qi = 0; qi < queue.length; qi++) {
            const id = queue[qi]!;

            for (const e of adj.get(id) ?? []) {
                if (this.dist.has(e.to)) {
                    continue;
                }
                this.dist.set(e.to, this.dist.get(id)! + 1);
                // e.to reaches the uplink through id, leaving from its own port e.toPort
                this.parent.set(e.to, {device: id, link: e.link, port: e.toPort});
                queue.push(e.to);
            }
        }
    }

    private static key(p: RackPortRef): string {
        return `${p.device}:${p.port}`;
    }

}
