import { FamilyData, FamilyPerson, FamilyRect, FamilyUnion } from './FamilyTypes';

/** Lookups over a family: who is whose partner, parent and child. */
export interface FamilyIndex {
    people: Map<string, FamilyPerson>;
    unions: Map<string, FamilyUnion>;
    /** Unions a person is a partner in, in data order. */
    partnerIn: Map<string, FamilyUnion[]>;
    /** The union a person is a child of (first one). */
    childOf: Map<string, FamilyUnion>;
}

export interface FamilyViewOptions {
    /** Generations of ancestors above the focus (default 2). */
    up?: number;
    /** Generations of descendants below the focus (default 2). */
    down?: number;
    /** Show the focus's siblings beside it (default true). */
    siblings?: boolean;
    /** Show the partners of the focus and of descendants (default true). */
    spouses?: boolean;
    cardWidth?: number;
    cardHeight?: number;
    /** Gap between neighbouring cards that are no couple. */
    gap?: number;
    /** Gap between the two cards of a couple. */
    coupleGap?: number;
    /** Vertical gap between generations. */
    rowGap?: number;
}

/** One placed card. */
export interface FamilyBox extends FamilyRect {
    id: string;
    /** Generation relative to the focus (−1 = parents, 1 = children). */
    gen: number;
    role: 'focus' | 'ancestor' | 'sibling' | 'spouse' | 'descendant';
    /** Has parents that are not shown. */
    moreUp: boolean;
    /** Children not shown. */
    moreDown: number;
}

/** A union drawn in the view: which of its partners and children are on screen. */
export interface FamilyDrawnUnion {
    union: string;
    partners: string[];
    children: string[];
}

export interface FamilyView {
    focus: string;
    boxes: Map<string, FamilyBox>;
    unions: FamilyDrawnUnion[];
    bounds: FamilyRect;
}

/** Connector geometry of one union: the couple line and the child bus, as polylines. */
export interface FamilyLines {
    union: string;
    /** From one partner's inner edge to the other's (empty for a single parent). */
    couple: Array<[number, number]>;
    /** Midpoint of the couple line (or the single parent's bottom centre). */
    knot: [number, number] | null;
    /** Stem, bus and drops to the children. */
    branches: Array<Array<[number, number]>>;
}

/** Result of `relation`: a name, and the way through the tree. */
export interface FamilyRelation {
    label: string;
    /** Generations up to the common ancestor from `from`, then down to `to`. */
    up: number;
    down: number;
    /** 'blood' | 'marriage' (through a partner) | 'self' | 'none'. */
    kind: 'blood' | 'marriage' | 'self' | 'none';
}

interface Sub {
    w: number;
    /** x of the anchor (the person's card centre, or the couple midpoint) from the left edge. */
    anchor: number;
    cards: Array<{id: string; x: number; gen: number; role: FamilyBox['role']; moreUp: boolean; moreDown: number}>;
    unions: FamilyDrawnUnion[];
}

/**
 * Pure part of `FamilyTree`: lookups, the hourglass view around a focus
 * person — ancestors as a pedigree above (father left, mother right, every
 * couple centred over its child), the focus row (siblings by birth, the
 * focus, its partners), descendants below as tidy blocks (a person with
 * partners, their children underneath) — connector geometry from whatever
 * boxes are current (so a tween can redraw it every frame), relationship
 * names and the path between two people.
 */
export class FamilyLayout {

    public static index(data: FamilyData): FamilyIndex {
        const partnerIn = new Map<string, FamilyUnion[]>();
        const childOf = new Map<string, FamilyUnion>();

        for (const u of data.unions) {
            for (const p of u.partners) {
                const list = partnerIn.get(p) ?? [];

                list.push(u);
                partnerIn.set(p, list);
            }
            for (const c of u.children) {
                if (!childOf.has(c)) {
                    childOf.set(c, u);
                }
            }
        }

        return {people: new Map(data.people.map((p) => [p.id, p])), unions: new Map(data.unions.map((u) => [u.id, u])), partnerIn: partnerIn, childOf: childOf};
    }

    /** First four-digit year in a date text (NaN when none). */
    public static year(date: string | undefined): number {
        const m = /(\d{4})/.exec(date ?? '');

        return m === null ? NaN : Number(m[1]);
    }

    /** "1921 – 1988", "b. 1990", "1921 – ?" or '' for living people without a date. */
    public static lifespan(p: FamilyPerson): string {
        const b = FamilyLayout.year(p.birth?.date), d = FamilyLayout.year(p.death?.date);

        if (p.death === undefined && p.living !== false) {
            return Number.isNaN(b) ? '' : `b. ${b}`;
        }

        return `${Number.isNaN(b) ? '?' : b} – ${Number.isNaN(d) ? '?' : d}`;
    }

    /** Father first, then mother, then unknown (partners of the union the person is a child of). */
    public static parents(ix: FamilyIndex, id: string): string[] {
        const u = ix.childOf.get(id);

        if (u === undefined) {
            return [];
        }

        const rank = (p: string): number => ({m: 0, f: 1, u: 2})[ix.people.get(p)?.gender ?? 'u'];

        return u.partners.filter((p) => ix.people.has(p)).slice().sort((a, b) => rank(a) - rank(b));
    }

    public static partners(ix: FamilyIndex, id: string): string[] {
        return (ix.partnerIn.get(id) ?? []).flatMap((u) => u.partners.filter((p) => p !== id && ix.people.has(p)));
    }

    public static children(ix: FamilyIndex, id: string): string[] {
        return FamilyLayout.byBirth(ix, (ix.partnerIn.get(id) ?? []).flatMap((u) => u.children.filter((c) => ix.people.has(c))));
    }

    /** Full and half siblings (children of any union of either parent), by birth. */
    public static siblings(ix: FamilyIndex, id: string): string[] {
        const out = new Set<string>();

        for (const p of FamilyLayout.parents(ix, id)) {
            for (const c of FamilyLayout.children(ix, p)) {
                if (c !== id) {
                    out.add(c);
                }
            }
        }

        return FamilyLayout.byBirth(ix, [...out]);
    }

    private static byBirth(ix: FamilyIndex, ids: string[]): string[] {
        const y = (id: string): number => {
            const v = FamilyLayout.year(ix.people.get(id)?.birth?.date);

            return Number.isNaN(v) ? 9999 : v;
        };

        return [...new Set(ids)].sort((a, b) => y(a) - y(b));
    }

    /** The hourglass around `focus`. */
    public static view(data: FamilyData | FamilyIndex, focus: string, options: FamilyViewOptions = {}): FamilyView {
        const ix = 'partnerIn' in data ? data : FamilyLayout.index(data);
        const o = {
            up: options.up ?? 2, down: options.down ?? 2, siblings: options.siblings ?? true, spouses: options.spouses ?? true,
            cw: options.cardWidth ?? 216, ch: options.cardHeight ?? 72, gap: options.gap ?? 22, couple: options.coupleGap ?? 30, row: options.rowGap ?? 64
        };
        const boxes = new Map<string, FamilyBox>();
        const unions: FamilyDrawnUnion[] = [];

        if (!ix.people.has(focus)) {
            return {focus: focus, boxes: boxes, unions: unions, bounds: {x: 0, y: 0, w: 0, h: 0}};
        }

        const put = (c: Sub['cards'][number], left: number): void => {
            if (!boxes.has(c.id)) {
                boxes.set(c.id, {id: c.id, x: left + c.x, y: c.gen * (o.ch + o.row), w: o.cw, h: o.ch, gen: c.gen, role: c.role, moreUp: c.moreUp, moreDown: c.moreDown});
            }
        };

        // ── descendants of the focus (with its partners) ──
        const down = FamilyLayout.descend(ix, focus, 0, o);

        down.sub.cards[0]!.role = 'focus';

        // ── focus row: siblings to the left ──
        const sibs = o.siblings ? FamilyLayout.siblings(ix, focus).filter((s) => s !== focus) : [];
        const focusYear = FamilyLayout.year(ix.people.get(focus)?.birth?.date);
        const older = sibs.filter((s) => !(FamilyLayout.year(ix.people.get(s)?.birth?.date) > focusYear));
        const younger = sibs.filter((s) => !older.includes(s));
        const focusUnitLeft = down.anchorLeft;
        const sibLeft = (i: number): number => focusUnitLeft - (older.length - i) * (o.cw + o.gap);

        for (const c of down.sub.cards) {
            put(c, 0);
        }
        older.forEach((s, i) => put({id: s, x: sibLeft(i), gen: 0, role: 'sibling', moreUp: false, moreDown: FamilyLayout.children(ix, s).length}, 0));

        // younger siblings go right of the focus's partners
        const focusRowRight = focusUnitLeft + down.unitW;

        younger.forEach((s, i) => put({id: s, x: focusRowRight + o.gap + i * (o.cw + o.gap), gen: 0, role: 'sibling', moreUp: false,
            moreDown: FamilyLayout.children(ix, s).length}, 0));
        unions.push(...down.sub.unions);

        // ── ancestors ──
        const parentUnion = ix.childOf.get(focus);
        const focusBox = boxes.get(focus)!;

        if (parentUnion !== undefined) {
            const kids = [focus, ...sibs].filter((k) => boxes.has(k) && parentUnion.children.includes(k));
            const centres = kids.map((k) => boxes.get(k)!.x + o.cw / 2);
            const cx = (Math.min(...centres) + Math.max(...centres)) / 2;

            if (o.up >= 1) {
                const ped = FamilyLayout.pedigree(ix, focus, 0, o);

                if (ped !== null) {
                    for (const c of ped.cards) {
                        put(c, cx - ped.anchor);
                    }
                    unions.push(...ped.unions);

                    const own = unions.find((u) => u.union === parentUnion.id);

                    if (own !== undefined) {
                        own.children = kids;
                    }
                    // half siblings hang from their own union with the shared parent
                    for (const s of sibs) {
                        const su = ix.childOf.get(s);

                        if (su !== undefined && su.id !== parentUnion.id && boxes.has(s)) {
                            const shared = su.partners.filter((p) => boxes.has(p));

                            if (shared.length > 0) {
                                const du = unions.find((u) => u.union === su.id);

                                if (du !== undefined) {
                                    du.children.push(s);
                                } else {
                                    unions.push({union: su.id, partners: shared, children: [s]});
                                }
                            }
                        }
                    }
                }
            } else {
                focusBox.moreUp = true;
            }
        }

        // keep boxes from overlapping in a row (siblings beside a wide descendant block are fine, ancestors never collide)
        const minX = Math.min(...[...boxes.values()].map((b) => b.x)), minY = Math.min(...[...boxes.values()].map((b) => b.y));
        const maxX = Math.max(...[...boxes.values()].map((b) => b.x + b.w)), maxY = Math.max(...[...boxes.values()].map((b) => b.y + b.h));

        return {focus: focus, boxes: boxes, unions: unions, bounds: {x: minX, y: minY, w: maxX - minX, h: maxY - minY}};
    }

    /** Pedigree above `id` (not including `id`): parents centred over the anchor 0. */
    private static pedigree(ix: FamilyIndex, id: string, gen: number, o: {up: number; cw: number; gap: number; couple: number}): Sub | null {
        const u = ix.childOf.get(id);

        if (u === undefined || -gen >= o.up) {
            return null;
        }

        const ps = FamilyLayout.parents(ix, id);

        if (ps.length === 0) {
            return null;
        }

        // every parent: its own pedigree above it, its card at its anchor
        const subs = ps.map((p): Sub => {
            const above = FamilyLayout.pedigree(ix, p, gen - 1, o);
            const card = {id: p, gen: gen - 1, role: 'ancestor' as const, moreUp: ix.childOf.has(p) && -(gen - 1) >= o.up, moreDown: 0};

            if (above === null) {
                return {w: o.cw, anchor: o.cw / 2, cards: [{...card, x: 0}], unions: []};
            }

            const left = Math.min(0, above.anchor - o.cw / 2);
            const shift = -left;

            return {
                w: Math.max(above.w + shift, above.anchor + shift + o.cw / 2), anchor: above.anchor + shift,
                cards: [{...card, x: above.anchor + shift - o.cw / 2}, ...above.cards.map((c) => ({...c, x: c.x + shift}))], unions: above.unions
            };
        });

        const cards: Sub['cards'] = [];
        const unions: FamilyDrawnUnion[] = [{union: u.id, partners: ps, children: [id]}];
        let x = 0;
        const anchors: number[] = [];

        subs.forEach((s, i) => {
            const gap = i === 0 ? 0 : (s.cards.length === 1 && subs[i - 1]!.cards.length === 1 ? o.couple : o.gap);

            x += gap;
            cards.push(...s.cards.map((c) => ({...c, x: c.x + x})));
            unions.push(...s.unions);
            anchors.push(x + s.anchor);
            x += s.w;
        });

        const anchor = anchors.length === 1 ? anchors[0]! : (anchors[0]! + anchors[anchors.length - 1]!) / 2;

        return {w: x, anchor: anchor, cards: cards, unions: unions};
    }

    /** Descendant block of `id`: its card and partners, children blocks underneath. */
    private static descend(ix: FamilyIndex, id: string, depth: number, o: {down: number; spouses: boolean; cw: number; gap: number; couple: number}):
        {sub: Sub; anchorLeft: number; unitW: number} {
        const own = ix.partnerIn.get(id) ?? [];
        const partners = o.spouses ? FamilyLayout.partners(ix, id) : [];
        const unitW = (1 + partners.length) * o.cw + partners.length * o.couple;
        const showKids = depth < o.down;
        const groups = own.map((u) => ({u: u, kids: showKids ? FamilyLayout.byBirth(ix, u.children.filter((c) => ix.people.has(c))) : []}));
        const blocks: Array<{u: FamilyUnion; sub: ReturnType<typeof FamilyLayout.descend>; x: number}> = [];
        let kx = 0;

        for (const g of groups) {
            g.kids.forEach((k, i) => {
                if (blocks.length > 0) {
                    kx += i === 0 ? o.gap * 2 : o.gap;
                }

                const sub = FamilyLayout.descend(ix, k, depth + 1, o);

                blocks.push({u: g.u, sub: sub, x: kx});
                kx += sub.sub.w;
            });
        }

        const kidsW = kx;
        const w = Math.max(unitW, kidsW);
        // centre the unit over the children span (or the children under the unit)
        const unitLeft = kidsW > unitW ? (kidsW - unitW) / 2 : 0;
        const kidsLeft = kidsW > unitW ? 0 : (unitW - kidsW) / 2;
        const allKids = FamilyLayout.children(ix, id).length;
        const cards: Sub['cards'] = [{id: id, x: unitLeft, gen: depth, role: 'descendant', moreUp: false, moreDown: showKids ? 0 : allKids}];

        partners.forEach((p, i) => cards.push({id: p, x: unitLeft + (i + 1) * (o.cw + o.couple), gen: depth, role: 'spouse', moreUp: false, moreDown: 0}));

        const unions: FamilyDrawnUnion[] = own.map((u) => ({
            union: u.id, partners: u.partners.filter((p) => p === id || partners.includes(p)),
            children: blocks.filter((b) => b.u.id === u.id).map((b) => b.sub.sub.cards[0]!.id)
        }));

        for (const b of blocks) {
            cards.push(...b.sub.sub.cards.map((c) => ({...c, x: c.x + kidsLeft + b.x})));
            unions.push(...b.sub.sub.unions);
        }

        return {sub: {w: w, anchor: unitLeft + o.cw / 2, cards: cards, unions: unions}, anchorLeft: unitLeft, unitW: unitW};
    }

    /** Connector polylines for the drawn unions from the current boxes. */
    public static lines(unions: readonly FamilyDrawnUnion[], boxes: ReadonlyMap<string, FamilyRect>): FamilyLines[] {
        const out: FamilyLines[] = [];

        for (const du of unions) {
            const ps = du.partners.map((p) => boxes.get(p)).filter((b): b is FamilyRect => b !== undefined).sort((a, b) => a.x - b.x);
            const kids = du.children.map((c) => boxes.get(c)).filter((b): b is FamilyRect => b !== undefined);
            const line: FamilyLines = {union: du.union, couple: [], knot: null, branches: []};

            if (ps.length === 0) {
                continue;
            }

            let origin: [number, number];
            const bottom = Math.max(...ps.map((p) => p.y + p.h));

            if (ps.length >= 2) {
                const a = ps[0]!, b = ps[ps.length - 1]!;
                const y = (a.y + a.h / 2 + b.y + b.h / 2) / 2;

                line.couple = [[a.x + a.w, y], [b.x, y]];
                origin = [(a.x + a.w + b.x) / 2, y];
                line.knot = origin;
            } else {
                origin = [ps[0]!.x + ps[0]!.w / 2, ps[0]!.y + ps[0]!.h];
            }
            if (kids.length > 0) {
                const top = Math.min(...kids.map((k) => k.y));
                const busY = (bottom + top) / 2;
                const xs = kids.map((k) => k.x + k.w / 2);
                const lo = Math.min(origin[0], ...xs), hi = Math.max(origin[0], ...xs);

                line.branches.push([[origin[0], origin[1]], [origin[0], busY]]);
                if (hi - lo > 0.5) {
                    line.branches.push([[lo, busY], [hi, busY]]);
                }
                for (const k of kids) {
                    line.branches.push([[k.x + k.w / 2, busY], [k.x + k.w / 2, k.y]]);
                }
            }
            if (line.couple.length > 0 || line.branches.length > 0) {
                out.push(line);
            }
        }

        return out;
    }

    /** Ancestors of `id` with their generation distance (id itself at 0). */
    private static ancestors(ix: FamilyIndex, id: string): Map<string, number> {
        const out = new Map<string, number>([[id, 0]]);
        const queue = [id];

        while (queue.length > 0) {
            const p = queue.shift()!;

            for (const q of FamilyLayout.parents(ix, p)) {
                if (!out.has(q)) {
                    out.set(q, out.get(p)! + 1);
                    queue.push(q);
                }
            }
        }

        return out;
    }

    /** Blood relation: generations up from `a` and down to `b` via the nearest common ancestor. */
    private static blood(ix: FamilyIndex, a: string, b: string): {up: number; down: number; half: boolean} | null {
        const A = FamilyLayout.ancestors(ix, a), B = FamilyLayout.ancestors(ix, b);
        let best: {up: number; down: number; common: string} | null = null;

        for (const [id, up] of A) {
            const down = B.get(id);

            if (down !== undefined && (best === null || up + down < best.up + best.down)) {
                best = {up: up, down: down, common: id};
            }
        }
        if (best === null) {
            return null;
        }

        // half when the two lines share only one of a couple
        let half = false;

        if (best.up > 0 && best.down > 0) {
            const partnersOfCommon = FamilyLayout.partners(ix, best.common);

            half = !partnersOfCommon.some((p) => A.get(p) === best!.up && B.get(p) === best!.down);
        }

        return {up: best.up, down: best.down, half: half};
    }

    /** English name of what `to` is to `from` ("Great-grandfather", "First cousin once removed", "Sister-in-law"). */
    public static relation(data: FamilyData | FamilyIndex, from: string, to: string): FamilyRelation {
        const ix = 'partnerIn' in data ? data : FamilyLayout.index(data);
        const g = ix.people.get(to)?.gender ?? 'u';
        const pick = (m: string, f: string, u: string): string => g === 'm' ? m : g === 'f' ? f : u;

        if (from === to) {
            return {label: 'You', up: 0, down: 0, kind: 'self'};
        }

        const blood = FamilyLayout.blood(ix, from, to);

        if (blood !== null) {
            return {label: FamilyLayout.bloodName(blood.up, blood.down, blood.half, pick), up: blood.up, down: blood.down, kind: 'blood'};
        }
        if (FamilyLayout.partners(ix, from).includes(to)) {
            const u = (ix.partnerIn.get(from) ?? []).find((x) => x.partners.includes(to));
            const ex = u?.kind === 'divorced' ? 'Former ' : '';

            return {label: ex + (u?.kind === 'partners' ? 'Partner' : pick('Husband', 'Wife', 'Spouse')).replace(/^\w/, (c) => ex ? c.toLowerCase() : c), up: 0, down: 0, kind: 'marriage'};
        }
        // through a partner of `from`: their blood relatives are in-laws
        for (const sp of FamilyLayout.partners(ix, from)) {
            const b = FamilyLayout.blood(ix, sp, to);

            if (b !== null) {
                const base = b.up === 1 && b.down === 0 ? pick('Father', 'Mother', 'Parent') : b.up === 1 && b.down === 1 ? pick('Brother', 'Sister', 'Sibling') : null;

                if (base !== null) {
                    return {label: `${base}-in-law`, up: b.up, down: b.down, kind: 'marriage'};
                }

                const sg = ix.people.get(sp)?.gender ?? 'u';
                const whose = sg === 'm' ? 'husband' : sg === 'f' ? 'wife' : 'partner';

                return {label: `${FamilyLayout.bloodName(b.up, b.down, b.half, pick)} of your ${whose}`, up: b.up, down: b.down, kind: 'marriage'};
            }
        }
        // partners of `from`'s blood relatives
        for (const sp of FamilyLayout.partners(ix, to)) {
            const b = FamilyLayout.blood(ix, from, sp);

            if (b !== null) {
                if (b.up === 0 && b.down === 1) {
                    return {label: pick('Son-in-law', 'Daughter-in-law', 'Child-in-law'), up: 0, down: 1, kind: 'marriage'};
                }
                if (b.up === 1 && b.down === 1) {
                    return {label: pick('Brother-in-law', 'Sister-in-law', 'Sibling-in-law'), up: 1, down: 1, kind: 'marriage'};
                }
                if (b.up >= 1 && b.down === 0) {
                    return {label: b.up === 1 ? pick('Stepfather', 'Stepmother', 'Step-parent') : `Partner of your ${FamilyLayout.bloodName(b.up, 0, false, (m, f, u) => u).toLowerCase()}`,
                        up: b.up, down: 0, kind: 'marriage'};
                }

                if (b.down === 1 && b.up >= 2) {
                    // the partner of an aunt / uncle is an aunt / uncle (by marriage)
                    return {label: FamilyLayout.bloodName(b.up, 1, false, pick), up: b.up, down: 1, kind: 'marriage'};
                }

                return {label: `Partner of your ${FamilyLayout.bloodName(b.up, b.down, b.half, (m, f, u) => u).toLowerCase()}`, up: b.up, down: b.down, kind: 'marriage'};
            }
        }

        return {label: 'Not related', up: 0, down: 0, kind: 'none'};
    }

    private static bloodName(up: number, down: number, half: boolean, pick: (m: string, f: string, u: string) => string): string {
        const greats = (n: number): string => n <= 0 ? '' : n === 1 ? 'Great-' : `${FamilyLayout.ordinal(n)} great-`;
        const h = half ? 'Half-' : '';

        if (down === 0) {
            if (up === 1) {
                return pick('Father', 'Mother', 'Parent');
            }

            return greats(up - 2) + pick('grandfather', 'grandmother', 'grandparent').replace(/^\w/, (c) => up === 2 ? c.toUpperCase() : c);
        }
        if (up === 0) {
            if (down === 1) {
                return pick('Son', 'Daughter', 'Child');
            }

            return greats(down - 2) + pick('grandson', 'granddaughter', 'grandchild').replace(/^\w/, (c) => down === 2 ? c.toUpperCase() : c);
        }
        if (up === 1 && down === 1) {
            return h + (half ? pick('brother', 'sister', 'sibling') : pick('Brother', 'Sister', 'Sibling'));
        }
        if (down === 1) {
            const base = pick('uncle', 'aunt', 'aunt or uncle');

            return up === 2 ? (h + base).replace(/^\w/, (c) => c.toUpperCase()) : greats(up - 2) + base;
        }
        if (up === 1) {
            const base = pick('nephew', 'niece', 'niece or nephew');

            return down === 2 ? (h + base).replace(/^\w/, (c) => c.toUpperCase()) : greats(down - 2) + base;
        }

        const degree = Math.min(up, down) - 1, removed = Math.abs(up - down);
        const names = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'];
        const rem = removed === 0 ? '' : removed === 1 ? ' once removed' : removed === 2 ? ' twice removed' : ` ${removed} times removed`;

        return `${h}${names[degree - 1] ?? `${degree}th`} cousin${rem}`.replace(/^Half-F/, 'Half-f').replace(/^Half-S/, 'Half-s').replace(/^Half-T/, 'Half-t');
    }

    private static ordinal(n: number): string {
        return n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`;
    }

    /** Shortest chain of people from `a` to `b` over parent, child and partner links ([] when none). */
    public static path(data: FamilyData | FamilyIndex, a: string, b: string): string[] {
        const ix = 'partnerIn' in data ? data : FamilyLayout.index(data);
        const prev = new Map<string, string | null>([[a, null]]);
        const queue = [a];

        while (queue.length > 0) {
            const p = queue.shift()!;

            if (p === b) {
                const out: string[] = [];
                let q: string | null = b;

                while (q !== null) {
                    out.unshift(q);
                    q = prev.get(q) ?? null;
                }

                return out;
            }
            for (const n of [...FamilyLayout.parents(ix, p), ...FamilyLayout.children(ix, p), ...FamilyLayout.partners(ix, p)]) {
                if (!prev.has(n)) {
                    prev.set(n, p);
                    queue.push(n);
                }
            }
        }

        return [];
    }

}
