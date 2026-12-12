/** What a passive / active element of a fibre path is (drives the glyph and the default loss). */
export type FiberKind = 'olt' | 'odf' | 'adapter' | 'closure' | 'splitter' | 'roset' | 'ont' | 'generic';

/** A cable run leading into an element. */
export interface FiberCable {
    /** Key into `LinkBudgetRules.cables` (colour + attenuation). */
    kind: string;
    /** Metres. */
    length: number;
    /** dB/km; default from the cable kind. */
    attenuation?: number;
    label?: string;
}

export interface FiberElement {
    id: string;
    kind: FiberKind;
    label: string;
    /** Mated connector pairs inside the element. */
    connectors?: number;
    /** Fusion splices inside the element. */
    splices?: number;
    /** Splitter ways (1:n). */
    ratio?: number;
    /** Extra loss in dB on top of connectors/splices/splitter. */
    extra?: number;
    /** Fixed insertion loss in dB; replaces the computed one. */
    loss?: number;
    /** Transmit power in dBm (first element; default rules.tx). */
    tx?: number;
    /** The cable from the previous element into this one. */
    cable?: FiberCable;
    /** false = not part of the path (skipped with its incoming cable). */
    enabled?: boolean;
    note?: string;
}

export interface FiberCableKind {
    label: string;
    /** dB/km. */
    attenuation: number;
    color: string;
}

/** Loss figures a calculation uses; a scenario scales / replaces some of them. */
export interface LinkBudgetRules {
    /** dBm when the first element has no `tx`. */
    tx: number;
    /** dB per mated connector pair. */
    connector: number;
    /** dB per fusion splice. */
    splice: number;
    /** Splitter insertion loss by ways (dB). */
    splitters: Record<number, number>;
    cables: Record<string, FiberCableKind>;
    /** Receiver sensitivity in dBm — below this the ONT loses the signal. */
    sensitivity: number;
    /** Planning target in dBm — below this is still working but marginal. */
    ideal: number;
    /** Receiver overload in dBm — above this the signal is too strong. */
    overload: number;
}

export interface LinkBudgetScenario {
    label: string;
    /** Replaces rules.connector. */
    connector?: number;
    /** Replaces rules.splice. */
    splice?: number;
    /** Added to every splitter loss. */
    splitterExtra?: number;
    /** Factor on every cable attenuation (aging, bends, temperature). */
    cableFactor?: number;
    /** Fixed reserve in dB taken off the received power. */
    reserve?: number;
}

export type LinkBudgetStatus = 'normal' | 'marginal' | 'los' | 'overload';

export interface LinkBudgetStep {
    type: 'element' | 'cable';
    /** Index into the input elements (for a cable: the element it leads into). */
    index: number;
    id: string;
    label: string;
    kind: string;
    loss: number;
    /** dBm entering / leaving. */
    in: number;
    out: number;
    /** Metres from the start where the step begins / ends. */
    from: number;
    to: number;
    /** Loss parts of an element (dB). */
    parts: {connectors: number; splices: number; splitter: number; extra: number; cable: number};
}

export interface LinkBudgetResult {
    tx: number;
    rx: number;
    /** Total loss including the scenario reserve. */
    total: number;
    /** rx − sensitivity: what is left before the link fails. */
    margin: number;
    status: LinkBudgetStatus;
    /** Subscribers one OLT port serves (product of splitter ways). */
    onts: number;
    ratios: number[];
    distance: number;
    steps: LinkBudgetStep[];
    /** Loss by cause (dB). */
    breakdown: {connectors: number; splices: number; splitters: number; cable: number; extra: number; reserve: number};
}

/**
 * Optical power budget of one fibre path (FTTH / PON style): a chain of
 * elements with the cable leading into each, walked from the transmitter.
 * Every element loses connectors × connector + splices × splice + its splitter
 * loss (or a fixed `loss`), every cable length × attenuation; the received
 * power is compared with the receiver's sensitivity, a planning target and
 * the overload limit. Pure — no DOM.
 */
export class LinkBudget {

    /** Typical ITU-T G.671 style splitter losses (dB). */
    public static readonly SPLITTERS: Readonly<Record<number, number>> = Object.freeze({
        2: 3.7, 4: 7.3, 8: 10.5, 16: 13.7, 32: 17.1, 64: 20.5, 128: 23.7
    });

    public static readonly CABLES: Readonly<Record<string, FiberCableKind>> = Object.freeze({
        patch: {label: 'Patch cord', attenuation: 0.35, color: '#d4a03a'},
        bundled: {label: 'Bundled cord', attenuation: 0.35, color: '#8b5cf6'},
        feeder: {label: 'Feeder cable', attenuation: 0.35, color: '#3b74e8'},
        distribution: {label: 'Distribution cable', attenuation: 0.35, color: '#2f9e8f'},
        drop: {label: 'Drop cable', attenuation: 0.4, color: '#d9467a'}
    });

    public static readonly RULES: Readonly<LinkBudgetRules> = Object.freeze({
        tx: 3,
        connector: 0.25,
        splice: 0.1,
        splitters: LinkBudget.SPLITTERS,
        cables: LinkBudget.CABLES,
        sensitivity: -28,
        ideal: -24,
        overload: -8
    });

    public static readonly SCENARIOS: Readonly<Record<'normal' | 'best' | 'worst' | 'aged', LinkBudgetScenario>> = Object.freeze({
        normal: {label: 'Normal'},
        best: {label: 'Best case', connector: 0.15, splice: 0.05, splitterExtra: -0.3, cableFactor: 0.9},
        worst: {label: 'Worst case', connector: 0.5, splice: 0.15, splitterExtra: 0.5, cableFactor: 1.15, reserve: 1},
        aged: {label: 'Aged (+20 yrs)', cableFactor: 1.25, splitterExtra: 0.3, reserve: 3}
    });

    /** Splitter loss for n ways: the table, else 3.5 dB per doubling + 0.2 per stage. */
    public static splitterLoss(ways: number, table: Readonly<Record<number, number>> = LinkBudget.SPLITTERS): number {
        if (!(ways > 1)) {
            return 0;
        }
        const known = table[ways];
        if (known !== undefined) {
            return known;
        }
        const stages = Math.log2(ways);

        return Math.round((stages * 3.4 + 0.3) * 100) / 100;
    }

    public static status(rx: number, rules: Pick<LinkBudgetRules, 'sensitivity' | 'ideal' | 'overload'>): LinkBudgetStatus {
        if (rx > rules.overload) {
            return 'overload';
        }
        if (rx < rules.sensitivity) {
            return 'los';
        }

        return rx < rules.ideal ? 'marginal' : 'normal';
    }

    /** "1,23" style numbers are the host's business; this is "-19.39 dBm". */
    public static format(value: number, unit = 'dB', digits = 2): string {
        const v = Math.abs(value) < 0.5 * Math.pow(10, -digits) ? 0 : value;

        return `${v.toFixed(digits).replace('-', '−')} ${unit}`;
    }

    /** Elements that take part (enabled), with their index in the input. */
    public static active(elements: ReadonlyArray<FiberElement>): {element: FiberElement; index: number}[] {
        return elements.map((element, index) => ({element, index})).filter((e) => e.element.enabled !== false);
    }

    public static compute(elements: ReadonlyArray<FiberElement>, rules: Partial<LinkBudgetRules> = {},
        scenario: LinkBudgetScenario = {label: 'Normal'}): LinkBudgetResult {
        const r: LinkBudgetRules = {...LinkBudget.RULES, ...rules};
        const connector = scenario.connector ?? r.connector;
        const splice = scenario.splice ?? r.splice;
        const factor = scenario.cableFactor ?? 1;
        const active = LinkBudget.active(elements);
        const first = active[0]?.element;
        const tx = first?.tx ?? r.tx;
        const steps: LinkBudgetStep[] = [];
        const breakdown = {connectors: 0, splices: 0, splitters: 0, cable: 0, extra: 0, reserve: scenario.reserve ?? 0};
        const ratios: number[] = [];
        let power = tx;
        let at = 0;

        active.forEach(({element: e, index}, k) => {
            if (k > 0 && e.cable !== undefined && e.cable.length > 0) {
                const kind = r.cables[e.cable.kind];
                const att = (e.cable.attenuation ?? kind?.attenuation ?? 0.35) * factor;
                const loss = (e.cable.length / 1000) * att;
                steps.push({
                    type: 'cable', index, id: `${e.id}:cable`, label: e.cable.label ?? kind?.label ?? e.cable.kind,
                    kind: e.cable.kind, loss, in: power, out: power - loss, from: at, to: at + e.cable.length,
                    parts: {connectors: 0, splices: 0, splitter: 0, extra: 0, cable: loss}
                });
                breakdown.cable += loss;
                power -= loss;
                at += e.cable.length;
            }
            const parts = {
                connectors: (e.connectors ?? 0) * connector,
                splices: (e.splices ?? 0) * splice,
                splitter: e.ratio !== undefined && e.ratio > 1
                    ? Math.max(0, LinkBudget.splitterLoss(e.ratio, r.splitters) + (scenario.splitterExtra ?? 0)) : 0,
                extra: e.extra ?? 0,
                cable: 0
            };
            let loss = parts.connectors + parts.splices + parts.splitter + parts.extra;
            if (e.loss !== undefined) {
                loss = e.loss;
                parts.connectors = 0;
                parts.splices = 0;
                parts.splitter = 0;
                parts.extra = e.loss;
            }
            if (e.ratio !== undefined && e.ratio > 1) {
                ratios.push(e.ratio);
            }
            breakdown.connectors += parts.connectors;
            breakdown.splices += parts.splices;
            breakdown.splitters += parts.splitter;
            breakdown.extra += parts.extra;
            steps.push({type: 'element', index, id: e.id, label: e.label, kind: e.kind, loss, in: power, out: power - loss,
                from: at, to: at, parts});
            power -= loss;
        });

        const rx = power - breakdown.reserve;

        return {
            tx, rx, total: tx - rx, margin: rx - r.sensitivity, status: LinkBudget.status(rx, r),
            onts: ratios.reduce((p, n) => p * n, 1), ratios, distance: at, steps, breakdown
        };
    }

    /** Longest cable run total (m) the margin still allows, for a cable kind. */
    public static reach(result: LinkBudgetResult, attenuation: number): number {
        return attenuation > 0 ? Math.max(0, result.margin / attenuation * 1000) : Infinity;
    }

}
