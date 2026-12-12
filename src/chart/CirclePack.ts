import { Random } from '../util/Random';

export interface PackCircle {
    x: number;
    y: number;
    r: number;
}

export interface PackedNode<T> extends PackCircle {
    node: T;
    depth: number;
    /** Index of the parent in the result (-1 for the root). */
    parent: number;
    leaf: boolean;
}

export interface CirclePackOptions<T> {
    children: (node: T) => ReadonlyArray<T>;
    /** Radius of a leaf (default 1). */
    radius?: (node: T) => number;
    /** Space between a parent's rim and its children, by the parent's depth (default 1). */
    padding?: (node: T, depth: number) => number;
    /** Seed for the enclosing-circle shuffle (results are deterministic). */
    seed?: number;
}

interface ChainNode {
    c: PackCircle;
    next: ChainNode;
    prev: ChainNode;
}

/**
 * Circle packing (Wang et al. front-chain siblings + Welzl's smallest
 * enclosing circle, the algorithm d3-hierarchy uses): `siblings` places
 * circles of given radii tightly around the origin, `enclose` finds the
 * smallest circle around a set, `pack` nests a hierarchy bottom-up so every
 * parent encloses its children plus padding. Pure.
 */
export class CirclePack {

    /** Place circles (radius set, x/y written) tangent to each other, centred on their enclosing circle; returns its radius. */
    public static siblings(circles: PackCircle[], seed = 1): number {
        const n = circles.length;
        if (n === 0) {
            return 0;
        }
        const a0 = circles[0]!;
        a0.x = 0;
        a0.y = 0;
        if (n === 1) {
            return a0.r;
        }
        const b0 = circles[1]!;
        a0.x = -b0.r;
        b0.x = a0.r;
        b0.y = 0;
        if (n === 2) {
            return a0.r + b0.r;
        }
        const c0 = circles[2]!;
        CirclePack.place(b0, a0, c0);
        const node = (c: PackCircle): ChainNode => {
            const x = {c} as ChainNode;
            x.next = x;
            x.prev = x;
            return x;
        };
        let a = node(a0), b = node(b0), c = node(c0);
        a.next = c.prev = b;
        b.next = a.prev = c;
        c.next = b.prev = a;

        pack: for (let i = 3; i < n; ++i) {
            const ci = circles[i]!;
            CirclePack.place(a.c, b.c, ci);
            c = node(ci);
            let j = b.next, k = a.prev, sj = b.c.r, sk = a.c.r;
            do {
                if (sj <= sk) {
                    if (CirclePack.intersects(j.c, c.c)) {
                        b = j;
                        a.next = b;
                        b.prev = a;
                        --i;
                        continue pack;
                    }
                    sj += j.c.r;
                    j = j.next;
                } else {
                    if (CirclePack.intersects(k.c, c.c)) {
                        a = k;
                        a.next = b;
                        b.prev = a;
                        --i;
                        continue pack;
                    }
                    sk += k.c.r;
                    k = k.prev;
                }
            } while (j !== k.next);
            c.prev = a;
            c.next = b;
            a.next = c;
            b.prev = c;
            b = c;
            let best = CirclePack.score(a);
            let cc = c;
            while ((cc = cc.next) !== b) {
                const s = CirclePack.score(cc);
                if (s < best) {
                    a = cc;
                    best = s;
                }
            }
            b = a.next;
        }

        const chain: PackCircle[] = [b.c];
        let cc = b;
        while ((cc = cc.next) !== b) {
            chain.push(cc.c);
        }
        const e = CirclePack.enclose(chain, seed);
        for (const ci of circles) {
            ci.x -= e.x;
            ci.y -= e.y;
        }

        return e.r;
    }

    /** Smallest circle enclosing all circles (Welzl, deterministic shuffle). */
    public static enclose(circles: ReadonlyArray<PackCircle>, seed = 1): PackCircle {
        const list = circles.map((c) => ({x: c.x, y: c.y, r: c.r}));
        if (list.length === 0) {
            return {x: 0, y: 0, r: 0};
        }
        const rnd = Random.mulberry32(seed);
        for (let i = list.length - 1; i > 0; i--) {
            const j = Math.floor(rnd() * (i + 1));
            const t = list[i]!;
            list[i] = list[j]!;
            list[j] = t;
        }
        let basis: PackCircle[] = [];
        let e: PackCircle | null = null;
        let i = 0;
        let guard = 0;
        while (i < list.length && guard++ < 100000) {
            const p = list[i]!;
            if (e !== null && CirclePack.enclosesWeak(e, p)) {
                ++i;
            } else {
                basis = CirclePack.extendBasis(basis, p);
                e = CirclePack.encloseBasis(basis);
                i = 0;
            }
        }

        return e ?? {x: 0, y: 0, r: 0};
    }

    /** Pack a hierarchy: the root at the origin, every node with absolute x/y/r; pre-order (parents before children). */
    public static pack<T>(root: T, options: CirclePackOptions<T>): PackedNode<T>[] {
        const radius = options.radius ?? ((): number => 1);
        const padding = options.padding ?? ((): number => 1);
        const seed = options.seed ?? 1;
        interface Tmp {
            node: T;
            depth: number;
            kids: Tmp[];
            c: PackCircle;
        }
        const build = (node: T, depth: number): Tmp => {
            const kids = options.children(node).map((k) => build(k, depth + 1));
            const c: PackCircle = {x: 0, y: 0, r: 0};
            if (kids.length === 0) {
                c.r = Math.max(0, radius(node));
            } else {
                const pad = Math.max(0, padding(node, depth));
                // pack with the padding added, so siblings keep a gap of 2 × their padding too
                const circles = kids.map((k) => ({x: 0, y: 0, r: k.c.r + pad}));
                const r = CirclePack.siblings(circles, seed + depth);
                kids.forEach((k, i) => {
                    k.c.x = circles[i]!.x;
                    k.c.y = circles[i]!.y;
                });
                c.r = r;
            }

            return {node, depth, kids, c};
        };
        const top = build(root, 0);
        const out: PackedNode<T>[] = [];
        const walk = (t: Tmp, x: number, y: number, parent: number): void => {
            const index = out.length;
            out.push({node: t.node, depth: t.depth, parent, leaf: t.kids.length === 0, x, y, r: t.c.r});
            for (const k of t.kids) {
                walk(k, x + k.c.x, y + k.c.y, index);
            }
        };
        walk(top, 0, 0, -1);

        return out;
    }

    // ---- internals --------------------------------------------------------------------------------------------

    private static place(b: PackCircle, a: PackCircle, c: PackCircle): void {
        const dx = b.x - a.x, dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > 0) {
            let a2 = a.r + c.r;
            a2 *= a2;
            let b2 = b.r + c.r;
            b2 *= b2;
            if (a2 > b2) {
                const x = (d2 + b2 - a2) / (2 * d2);
                const y = Math.sqrt(Math.max(0, b2 / d2 - x * x));
                c.x = b.x - x * dx - y * dy;
                c.y = b.y - x * dy + y * dx;
            } else {
                const x = (d2 + a2 - b2) / (2 * d2);
                const y = Math.sqrt(Math.max(0, a2 / d2 - x * x));
                c.x = a.x + x * dx - y * dy;
                c.y = a.y + x * dy + y * dx;
            }
        } else {
            c.x = a.x + c.r;
            c.y = a.y;
        }
    }

    private static intersects(a: PackCircle, b: PackCircle): boolean {
        const dr = a.r + b.r - 1e-6, dx = b.x - a.x, dy = b.y - a.y;

        return dr > 0 && dr * dr > dx * dx + dy * dy;
    }

    private static score(n: ChainNode): number {
        const a = n.c, b = n.next.c;
        const ab = a.r + b.r;
        const dx = (a.x * b.r + b.x * a.r) / ab;
        const dy = (a.y * b.r + b.y * a.r) / ab;

        return dx * dx + dy * dy;
    }

    private static enclosesNot(a: PackCircle, b: PackCircle): boolean {
        const dr = a.r - b.r, dx = b.x - a.x, dy = b.y - a.y;

        return dr < 0 || dr * dr < dx * dx + dy * dy;
    }

    private static enclosesWeak(a: PackCircle, b: PackCircle): boolean {
        const dr = a.r - b.r + Math.max(a.r, b.r, 1) * 1e-9, dx = b.x - a.x, dy = b.y - a.y;

        return dr > 0 && dr * dr > dx * dx + dy * dy;
    }

    private static enclosesWeakAll(a: PackCircle, list: ReadonlyArray<PackCircle>): boolean {
        return list.every((b) => CirclePack.enclosesWeak(a, b));
    }

    private static extendBasis(basis: PackCircle[], p: PackCircle): PackCircle[] {
        if (CirclePack.enclosesWeakAll(p, basis)) {
            return [p];
        }
        for (const b of basis) {
            if (CirclePack.enclosesNot(p, b) && CirclePack.enclosesWeakAll(CirclePack.basis2(b, p), basis)) {
                return [b, p];
            }
        }
        for (let i = 0; i < basis.length - 1; ++i) {
            for (let j = i + 1; j < basis.length; ++j) {
                const bi = basis[i]!, bj = basis[j]!;
                if (CirclePack.enclosesNot(CirclePack.basis2(bi, bj), p)
                    && CirclePack.enclosesNot(CirclePack.basis2(bi, p), bj)
                    && CirclePack.enclosesNot(CirclePack.basis2(bj, p), bi)
                    && CirclePack.enclosesWeakAll(CirclePack.basis3(bi, bj, p), basis)) {
                    return [bi, bj, p];
                }
            }
        }

        // numerically stuck: fall back to the pair of p and the basis circle farthest away
        let far = basis[0] ?? p;
        for (const b of basis) {
            if (Math.hypot(b.x - p.x, b.y - p.y) + b.r > Math.hypot(far.x - p.x, far.y - p.y) + far.r) {
                far = b;
            }
        }

        return far === p ? [p] : [far, p];
    }

    private static encloseBasis(basis: ReadonlyArray<PackCircle>): PackCircle {
        const [a, b, c] = basis;
        if (a !== undefined && b !== undefined && c !== undefined) {
            return CirclePack.basis3(a, b, c);
        }
        if (a !== undefined && b !== undefined) {
            return CirclePack.basis2(a, b);
        }

        return a !== undefined ? {x: a.x, y: a.y, r: a.r} : {x: 0, y: 0, r: 0};
    }

    private static basis2(a: PackCircle, b: PackCircle): PackCircle {
        const x21 = b.x - a.x, y21 = b.y - a.y, r21 = b.r - a.r;
        const l = Math.sqrt(x21 * x21 + y21 * y21) || 1e-12;

        return {x: (a.x + b.x + x21 / l * r21) / 2, y: (a.y + b.y + y21 / l * r21) / 2, r: (l + a.r + b.r) / 2};
    }

    private static basis3(a: PackCircle, b: PackCircle, c: PackCircle): PackCircle {
        const x1 = a.x, y1 = a.y, r1 = a.r;
        const a2 = x1 - b.x, a3 = x1 - c.x, b2 = y1 - b.y, b3 = y1 - c.y, c2 = b.r - r1, c3 = c.r - r1;
        const d1 = x1 * x1 + y1 * y1 - r1 * r1;
        const d2 = d1 - b.x * b.x - b.y * b.y + b.r * b.r;
        const d3 = d1 - c.x * c.x - c.y * c.y + c.r * c.r;
        const ab = a3 * b2 - a2 * b3;
        const xa = (b2 * d3 - b3 * d2) / (ab * 2) - x1;
        const xb = (b3 * c2 - b2 * c3) / ab;
        const ya = (a3 * d2 - a2 * d3) / (ab * 2) - y1;
        const yb = (a2 * c3 - a3 * c2) / ab;
        const A = xb * xb + yb * yb - 1;
        const B = 2 * (r1 + xa * xb + ya * yb);
        const C = xa * xa + ya * ya - r1 * r1;
        const r = -(Math.abs(A) > 1e-6 ? (B + Math.sqrt(Math.max(0, B * B - 4 * A * C))) / (2 * A) : C / B);

        return {x: x1 + xa + xb * r, y: y1 + ya + yb * r, r};
    }

}
