/** One entry of a layer's file list. Whiteouts follow the OCI naming: `dir/.wh.name` deletes `dir/name` (and
 * everything below it) from the layers underneath, `dir/.wh..wh..opq` empties `dir` of everything underneath. */
export interface ImageFile {
    /** Absolute path ("/usr/bin/bash"). */
    path: string;
    /** Bytes (default 0). */
    size?: number;
    /** Content hash; when both sides of a diff have one, it decides "same" vs. "changed". */
    hash?: string;
    /** Symlink target. */
    link?: string;
}

/** One layer (a filesystem changeset), shared between versions by its digest. */
export interface ImageLayer {
    digest: string;
    /** The build step that made it ("RUN apt-get install …"). */
    command: string;
    created?: number;
    files: ImageFile[];
}

/** One tagged image: a stack of layer digests, bottom first. */
export interface ImageVersion {
    tag: string;
    created: number;
    layers: string[];
    note?: string;
}

export interface ImageHistory {
    layers: ImageLayer[];
    /** Oldest first. */
    versions: ImageVersion[];
}

/** One layer that wrote a path. */
export interface FsWrite {
    /** Position in the stack (0 = bottom). */
    layer: number;
    size: number;
}

/** A node of the merged filesystem. */
export interface FsNode {
    name: string;
    path: string;
    dir: boolean;
    /** Visible bytes (a directory: everything below). */
    size: number;
    /** Visible files (a file: 1). */
    files: number;
    /** Stack position of the layer that wrote it last (a directory: the one that wrote most of its bytes). */
    layer: number;
    digest: string;
    hash?: string;
    link?: string;
    /** Every layer that wrote this file, bottom first (empty for directories). */
    writes: FsWrite[];
    /** Directories: bytes per stack position. */
    layerBytes: number[];
    /** Biggest first. */
    children: FsNode[];
}

/** Bytes that are in the image but not visible: overwritten or deleted by a later layer. */
export interface WasteEntry {
    path: string;
    bytes: number;
    /** Layers that wrote it. */
    layers: number[];
    /** Deleted (true) or only overwritten. */
    removed: boolean;
    /** The layer that deleted / last overwrote it. */
    by: number;
}

export interface LayerSummary {
    index: number;
    digest: string;
    command: string;
    created?: number;
    /** Bytes in the layer (whiteouts count 0). */
    bytes: number;
    files: number;
    /** New paths. */
    added: number;
    /** Paths that existed underneath. */
    modified: number;
    /** Files deleted by whiteouts. */
    removed: number;
    /** Bytes of this layer that are not visible in the final image. */
    wasted: number;
}

export interface ImageSummary {
    tag: string;
    layers: LayerSummary[];
    /** Sum of all layer bytes (what is pulled and stored). */
    bytes: number;
    /** Visible bytes. */
    visible: number;
    files: number;
    wasted: number;
    /** visible / bytes (1 = nothing wasted). */
    efficiency: number;
    /** Biggest first. */
    waste: WasteEntry[];
}

export type DiffStatus = 'added' | 'removed' | 'changed' | 'same';

/** A node of the union of two trees. */
export interface DiffNode {
    name: string;
    path: string;
    dir: boolean;
    status: DiffStatus;
    before: number;
    after: number;
    /** Size to draw: after, or before for removed parts. */
    weight: number;
    beforeNode?: FsNode;
    afterNode?: FsNode;
    /** Bytes (weight) per status below a directory. */
    bytes: Record<DiffStatus, number>;
    /** Files per status below (a file: 1 for its own). */
    counts: Record<DiffStatus, number>;
    children: DiffNode[];
}

/** One row of a path's history over all versions. */
export interface PathVersion {
    tag: string;
    node: FsNode | null;
    /** Against the previous version (null for the first). */
    status: DiffStatus | null;
}

interface Entry {
    size: number;
    hash?: string;
    link?: string;
    layer: number;
    writes: FsWrite[];
}

/**
 * The pure part of the container image views: merges a stack of layers into
 * the filesystem a container sees (whiteouts and opaque directories applied),
 * keeps who wrote what, finds wasted bytes (written, then overwritten or
 * deleted by a later layer), summarises layers, and diffs two versions.
 * Results are cached per tag.
 */
export class LayerIndex {

    private static readonly WH = '.wh.';
    private static readonly OPAQUE = '.wh..wh..opq';

    private readonly layers = new Map<string, ImageLayer>();
    private readonly versionList: ImageVersion[];
    private readonly trees = new Map<string, FsNode>();
    private readonly summaries = new Map<string, ImageSummary>();
    private readonly diffs = new Map<string, DiffNode>();

    public constructor(history: ImageHistory) {
        for (const l of history.layers) {
            this.layers.set(l.digest, {...l, files: l.files.map((f) => ({...f}))});
        }
        this.versionList = history.versions.map((v) => ({...v, layers: [...v.layers]}));
    }

    // ---- statics ------------------------------------------------------------------------------------------------

    /** "/usr//lib/" → "/usr/lib". */
    public static normalize(path: string): string {
        const parts = path.split('/').filter((p) => p !== '' && p !== '.');

        return '/' + parts.join('/');
    }

    public static parent(path: string): string {
        const i = path.lastIndexOf('/');

        return i <= 0 ? '/' : path.slice(0, i);
    }

    public static basename(path: string): string {
        return path.slice(path.lastIndexOf('/') + 1);
    }

    /** Whether `path` is `dir` or below it. */
    public static within(path: string, dir: string): boolean {
        return dir === '/' || path === dir || path.startsWith(dir + '/');
    }

    /** Bytes with decimal units like `docker images` ("1.2 MB"). */
    public static formatBytes(bytes: number, digits = 1): string {
        const a = Math.abs(bytes);
        const units = ['B', 'kB', 'MB', 'GB', 'TB'];
        let u = 0;
        let v = a;
        while (v >= 1000 && u < units.length - 1) {
            v /= 1000;
            u++;
        }
        const s = u === 0 ? String(Math.round(v)) : v.toFixed(v >= 100 ? 0 : digits);

        return (bytes < 0 ? '−' : '') + s + ' ' + units[u];
    }

    /** A rough kind of a path, for colouring by type. */
    public static category(path: string): string {
        const p = path.toLowerCase();
        const base = LayerIndex.basename(p);
        const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1) : '';
        if (p.includes('/.git/') || p.endsWith('/.git')) {
            return 'vcs';
        }
        if (p.startsWith('/var/lib/apt') || p.startsWith('/var/cache') || p.startsWith('/var/lib/dpkg') || p.includes('/.cache/')
            || p.startsWith('/var/log')) {
            return 'package-db';
        }
        if (p.startsWith('/usr/share/doc') || p.startsWith('/usr/share/man') || p.startsWith('/usr/share/info')
            || p.startsWith('/usr/share/locale') || ['md', 'txt', 'rst', 'html'].includes(ext) || base === 'license' || base === 'copyright') {
            return 'docs';
        }
        if (/\.so(\.|$)/.test(base) || ext === 'a' || ext === 'dll' || ext === 'dylib') {
            return 'library';
        }
        if (/\/(s?bin)\//.test(p)) {
            return 'binary';
        }
        if (['py', 'pyc', 'pyi', 'js', 'mjs', 'ts', 'rb', 'go', 'pl', 'pm', 'sh', 'php', 'java', 'class', 'jar', 'lua'].includes(ext)) {
            return 'code';
        }
        if (p.startsWith('/etc/') || ['conf', 'cfg', 'ini', 'json', 'yaml', 'yml', 'toml', 'xml', 'pem', 'crt'].includes(ext)) {
            return 'config';
        }

        return 'data';
    }

    /** Merge a stack of layers (bottom first) into the visible filesystem. */
    public static merge(layers: ReadonlyArray<ImageLayer>): FsNode {
        return LayerIndex.mergeDetailed(layers).root;
    }

    /** Union of two trees; `before` null marks everything as added. */
    public static diff(before: FsNode | null, after: FsNode | null): DiffNode {
        const empty = (): Record<DiffStatus, number> => ({added: 0, removed: 0, changed: 0, same: 0});
        const walk = (a: FsNode | undefined, b: FsNode | undefined): DiffNode => {
            const ref = (b ?? a) as FsNode;
            const dir = (a?.dir ?? false) || (b?.dir ?? false);
            const node: DiffNode = {
                name: ref.name, path: ref.path, dir, status: 'same', before: a?.size ?? 0, after: b?.size ?? 0, weight: 0,
                beforeNode: a, afterNode: b, bytes: empty(), counts: empty(), children: []
            };
            if (dir) {
                const names = new Map<string, {a?: FsNode; b?: FsNode}>();
                for (const c of a?.dir === true ? a.children : []) {
                    names.set(c.name, {a: c});
                }
                for (const c of b?.dir === true ? b.children : []) {
                    const e = names.get(c.name);
                    if (e !== undefined) {
                        e.b = c;
                    } else {
                        names.set(c.name, {b: c});
                    }
                }
                for (const e of names.values()) {
                    const c = walk(e.a, e.b);
                    node.children.push(c);
                    node.weight += c.weight;
                    for (const k of ['added', 'removed', 'changed', 'same'] as DiffStatus[]) {
                        node.bytes[k] += c.bytes[k];
                        node.counts[k] += c.counts[k];
                    }
                }
                node.children.sort((x, y) => y.weight - x.weight || (x.name < y.name ? -1 : 1));
                node.status = a === undefined ? 'added' : b === undefined ? 'removed'
                    : node.counts.added + node.counts.removed + node.counts.changed > 0 ? 'changed' : 'same';
            } else {
                node.status = a === undefined ? 'added' : b === undefined ? 'removed' : LayerIndex.sameFile(a, b) ? 'same' : 'changed';
                node.weight = b !== undefined ? b.size : a?.size ?? 0;
                node.bytes[node.status] = node.weight;
                node.counts[node.status] = 1;
            }

            return node;
        };
        const root = walk(before ?? undefined, after ?? LayerIndex.emptyRoot());
        if (before === null) {
            LayerIndex.markAdded(root);
        }

        return root;
    }

    /** The node at `path` (null when missing). */
    public static find<T extends {name: string; children: T[]}>(root: T, path: string): T | null {
        const parts = LayerIndex.normalize(path).split('/').filter((p) => p !== '');
        let node: T | undefined = root;
        for (const p of parts) {
            node = node.children.find((c) => c.name === p);
            if (node === undefined) {
                return null;
            }
        }

        return node;
    }

    /** All files below a node (depth first). */
    public static files(root: FsNode): FsNode[] {
        const out: FsNode[] = [];
        const walk = (n: FsNode): void => {
            if (!n.dir) {
                out.push(n);
            }
            n.children.forEach(walk);
        };
        walk(root);

        return out;
    }

    private static sameFile(a: FsNode, b: FsNode): boolean {
        if (a.hash !== undefined && b.hash !== undefined) {
            return a.hash === b.hash;
        }

        return a.size === b.size && a.digest === b.digest && a.link === b.link;
    }

    private static markAdded(n: DiffNode): void {
        n.status = 'added';
        n.bytes = {added: n.weight, removed: 0, changed: 0, same: 0};
        const files = n.counts.added + n.counts.removed + n.counts.changed + n.counts.same;
        n.counts = {added: files, removed: 0, changed: 0, same: 0};
        n.children.forEach((c) => LayerIndex.markAdded(c));
    }

    private static emptyRoot(): FsNode {
        return {name: '', path: '/', dir: true, size: 0, files: 0, layer: -1, digest: '', writes: [], layerBytes: [], children: []};
    }

    private static mergeDetailed(layers: ReadonlyArray<ImageLayer>): {root: FsNode; summaries: LayerSummary[]; waste: WasteEntry[]} {
        const fs = new Map<string, Entry>();
        const wasteBy = new Map<string, WasteEntry>();
        const summaries: LayerSummary[] = [];
        const lost = new Map<number, number>();
        // each write is lost once: when it is overwritten or deleted
        const lose = (e: Entry, path: string, by: number, removed: boolean): void => {
            const w = e.writes[e.writes.length - 1];
            if (w === undefined) {
                return;
            }
            lost.set(w.layer, (lost.get(w.layer) ?? 0) + w.size);
            if (w.size <= 0) {
                return;
            }
            const hit = wasteBy.get(path);
            if (hit !== undefined) {
                hit.bytes += w.size;
                hit.removed = removed;
                hit.by = by;
                hit.layers = e.writes.map((x) => x.layer);
            } else {
                wasteBy.set(path, {path, bytes: w.size, layers: e.writes.map((x) => x.layer), removed, by});
            }
        };
        const removeUnder = (dir: string, alsoSelf: boolean, by: number): number => {
            let n = 0;
            for (const [p, e] of fs) {
                if ((alsoSelf && p === dir) || p.startsWith(dir === '/' ? '/' : dir + '/')) {
                    if (e.layer < by) {
                        lose(e, p, by, true);
                        fs.delete(p);
                        n++;
                    }
                }
            }

            return n;
        };

        layers.forEach((layer, li) => {
            const sum: LayerSummary = {
                index: li, digest: layer.digest, command: layer.command, created: layer.created, bytes: 0, files: 0,
                added: 0, modified: 0, removed: 0, wasted: 0
            };
            // whiteouts first: they act on the layers underneath only
            for (const f of layer.files) {
                const path = LayerIndex.normalize(f.path);
                const base = LayerIndex.basename(path);
                if (base === LayerIndex.OPAQUE) {
                    sum.removed += removeUnder(LayerIndex.parent(path), false, li);
                } else if (base.startsWith(LayerIndex.WH)) {
                    sum.removed += removeUnder(LayerIndex.parent(path).replace(/\/$/, '') + '/' + base.slice(LayerIndex.WH.length)
                        .replace(/^\/+/, ''), true, li);
                }
            }
            for (const f of layer.files) {
                const path = LayerIndex.normalize(f.path);
                if (LayerIndex.basename(path).startsWith(LayerIndex.WH)) {
                    continue;
                }
                const size = Math.max(0, f.size ?? 0);
                sum.bytes += size;
                sum.files++;
                const prev = fs.get(path);
                if (prev !== undefined) {
                    sum.modified++;
                    lose(prev, path, li, false);
                    prev.writes.push({layer: li, size});
                    prev.size = size;
                    prev.hash = f.hash;
                    prev.link = f.link;
                    prev.layer = li;
                } else {
                    sum.added++;
                    fs.set(path, {size, hash: f.hash, link: f.link, layer: li, writes: [{layer: li, size}]});
                }
            }
            summaries.push(sum);
        });
        summaries.forEach((s) => {
            s.wasted = lost.get(s.index) ?? 0;
        });
        const waste = [...wasteBy.values()];
        waste.sort((a, b) => b.bytes - a.bytes || (a.path < b.path ? -1 : 1));

        return {root: LayerIndex.build(fs, layers), summaries, waste};
    }

    private static build(fs: Map<string, Entry>, layers: ReadonlyArray<ImageLayer>): FsNode {
        const root = LayerIndex.emptyRoot();
        const dirs = new Map<string, FsNode>([['/', root]]);
        const dirOf = (path: string): FsNode => {
            const hit = dirs.get(path);
            if (hit !== undefined) {
                return hit;
            }
            const parent = dirOf(LayerIndex.parent(path));
            const node: FsNode = {
                name: LayerIndex.basename(path), path, dir: true, size: 0, files: 0, layer: -1, digest: '', writes: [],
                layerBytes: [], children: []
            };
            parent.children.push(node);
            dirs.set(path, node);

            return node;
        };
        for (const [path, e] of fs) {
            if (dirs.has(path)) {
                continue;
            }
            const parent = dirOf(LayerIndex.parent(path));
            parent.children.push({
                name: LayerIndex.basename(path), path, dir: false, size: e.size, files: 1, layer: e.layer,
                digest: layers[e.layer]?.digest ?? '', hash: e.hash, link: e.link, writes: e.writes.map((w) => ({...w})),
                layerBytes: [], children: []
            });
        }
        const total = (n: FsNode): void => {
            if (!n.dir) {
                return;
            }
            n.size = 0;
            n.files = 0;
            n.layerBytes = new Array<number>(layers.length).fill(0);
            for (const c of n.children) {
                total(c);
                n.size += c.size;
                n.files += c.files;
                if (c.dir) {
                    c.layerBytes.forEach((b, i) => {
                        n.layerBytes[i] = (n.layerBytes[i] ?? 0) + b;
                    });
                } else {
                    n.layerBytes[c.layer] = (n.layerBytes[c.layer] ?? 0) + c.size;
                }
            }
            let best = -1;
            n.layerBytes.forEach((b, i) => {
                if (b > 0 && (best < 0 || b >= (n.layerBytes[best] ?? 0))) {
                    best = i;
                }
            });
            n.layer = best;
            n.digest = best >= 0 ? layers[best]?.digest ?? '' : '';
            n.children.sort((a, b) => b.size - a.size || (a.name < b.name ? -1 : 1));
        };
        total(root);

        return root;
    }

    // ---- instance -----------------------------------------------------------------------------------------------

    /** Tags, oldest first. */
    public tags(): string[] {
        return this.versionList.map((v) => v.tag);
    }

    public version(tag: string): ImageVersion | undefined {
        const v = this.versionList.find((x) => x.tag === tag);

        return v === undefined ? undefined : {...v, layers: [...v.layers]};
    }

    public versions(): ImageVersion[] {
        return this.versionList.map((v) => ({...v, layers: [...v.layers]}));
    }

    public layer(digest: string): Readonly<ImageLayer> | undefined {
        return this.layers.get(digest);
    }

    /** The tag before `tag` (null for the first or an unknown one). */
    public previous(tag: string): string | null {
        const i = this.versionList.findIndex((v) => v.tag === tag);

        return i > 0 ? this.versionList[i - 1]?.tag ?? null : null;
    }

    /** Layers of a version, bottom first (unknown digests are skipped). */
    public stack(tag: string): ImageLayer[] {
        const v = this.versionList.find((x) => x.tag === tag);

        return (v?.layers ?? []).map((d) => this.layers.get(d)).filter((l): l is ImageLayer => l !== undefined);
    }

    /** Merged filesystem of a version (cached; treat as read-only). */
    public tree(tag: string): FsNode {
        this.ensure(tag);

        return this.trees.get(tag) as FsNode;
    }

    public summary(tag: string): ImageSummary {
        this.ensure(tag);

        return this.summaries.get(tag) as ImageSummary;
    }

    /** Union of two versions (cached); `before` null = everything added. */
    public diff(before: string | null, after: string): DiffNode {
        const key = `${before ?? ''}\u0000${after}`;
        let d = this.diffs.get(key);
        if (d === undefined) {
            d = LayerIndex.diff(before === null ? null : this.tree(before), this.tree(after));
            this.diffs.set(key, d);
        }

        return d;
    }

    /** Tags that contain the layer, oldest first. */
    public usedBy(digest: string): string[] {
        return this.versionList.filter((v) => v.layers.includes(digest)).map((v) => v.tag);
    }

    /** First tag that contained the layer. */
    public firstUse(digest: string): string | null {
        return this.usedBy(digest)[0] ?? null;
    }

    /** A path in every version, with its status against the previous one. */
    public pathHistory(path: string): PathVersion[] {
        const out: PathVersion[] = [];
        let prev: FsNode | null | undefined;
        for (const v of this.versionList) {
            const node = LayerIndex.find(this.tree(v.tag), path);
            let status: DiffStatus | null = null;
            if (prev !== undefined) {
                if (prev === null && node === null) {
                    status = null;
                } else if (prev === null) {
                    status = 'added';
                } else if (node === null) {
                    status = 'removed';
                } else if (node.dir || prev.dir) {
                    status = node.size === prev.size ? 'same' : 'changed';
                } else {
                    status = LayerIndex.sameFile(prev, node) ? 'same' : 'changed';
                }
            }
            out.push({tag: v.tag, node, status});
            prev = node;
        }

        return out;
    }

    private ensure(tag: string): void {
        if (this.trees.has(tag)) {
            return;
        }
        const stack = this.stack(tag);
        const r = LayerIndex.mergeDetailed(stack);
        const bytes = r.summaries.reduce((s, l) => s + l.bytes, 0);
        const wasted = r.waste.reduce((s, w) => s + w.bytes, 0);
        this.trees.set(tag, r.root);
        this.summaries.set(tag, {
            tag, layers: r.summaries, bytes, visible: r.root.size, files: r.root.files, wasted,
            efficiency: bytes > 0 ? r.root.size / bytes : 1, waste: r.waste
        });
    }

}
