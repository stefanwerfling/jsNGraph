import { describe, expect, it } from 'vitest';
import { FiberElement, LinkBudget } from '../src/chart/LinkBudget';
import { LinkBudgetLayout } from '../src/chart/LinkBudgetLayout';

const chain: FiberElement[] = [
    {id: 'olt', kind: 'olt', label: 'OLT', tx: 3, connectors: 1},
    {id: 'sp', kind: 'splitter', label: 'SP', ratio: 8, connectors: 2, cable: {kind: 'feeder', length: 2000}},
    {id: 'roset', kind: 'roset', label: 'Outlet', connectors: 1, enabled: false, cable: {kind: 'drop', length: 500}},
    {id: 'ont', kind: 'ont', label: 'ONT', splices: 1, cable: {kind: 'drop', length: 100}}
];

describe('LinkBudget', () => {
    it('walks the chain: connectors, splices, splitter, cables; disabled elements drop out with their cable', () => {
        const r = LinkBudget.compute(chain);
        expect(r.tx).toBe(3);
        expect(r.total).toBeCloseTo(0.25 + 0.7 + 11 + 0.04 + 0.1, 9);
        expect(r.rx).toBeCloseTo(3 - 12.09, 9);
        expect(r.margin).toBeCloseTo(r.rx + 28, 9);
        expect(r.status).toBe('normal');
        expect(r.onts).toBe(8);
        expect(r.distance).toBe(2100);
        expect(r.steps.map((s) => `${s.type}:${s.id}`)).toEqual(
            ['element:olt', 'cable:sp:cable', 'element:sp', 'cable:ont:cable', 'element:ont']);
        const sp = r.steps.find((s) => s.id === 'sp')!;
        expect(sp.parts).toMatchObject({connectors: 0.5, splitter: 10.5});
        expect(sp.from).toBe(2000);
        expect(r.breakdown.cable).toBeCloseTo(0.74, 9);
        // in/out chain without gaps
        r.steps.forEach((s, i) => i > 0 && expect(s.in).toBeCloseTo(r.steps[i - 1]!.out, 9));
    });

    it('applies scenarios and fixed losses', () => {
        const worst = LinkBudget.compute(chain, {}, LinkBudget.SCENARIOS.worst);
        expect(worst.total).toBeCloseTo(0.5 + 0.7 * 1.15 + 12 + 0.04 * 1.15 + 0.15 + 1, 9);
        expect(worst.breakdown.reserve).toBe(1);
        const fixed = LinkBudget.compute([{id: 'a', kind: 'olt', label: 'A', tx: 0}, {id: 'b', kind: 'generic', label: 'B', loss: 30, connectors: 4}]);
        expect(fixed.rx).toBe(-30);
        expect(fixed.status).toBe('los');
        expect(LinkBudget.compute([{id: 'a', kind: 'olt', label: 'A', tx: 3}]).status).toBe('overload');
    });

    it('knows splitters, statuses and formats', () => {
        expect(LinkBudget.splitterLoss(32)).toBe(17.1);
        expect(LinkBudget.splitterLoss(256)).toBe(27.5);
        expect(LinkBudget.splitterLoss(1)).toBe(0);
        const rules = {sensitivity: -28, ideal: -24, overload: -8};
        expect(LinkBudget.status(-25, rules)).toBe('marginal');
        expect(LinkBudget.status(-28.1, rules)).toBe('los');
        expect(LinkBudget.format(-19.387, 'dBm')).toBe('−19.39 dBm');
        expect(LinkBudget.reach(LinkBudget.compute(chain), 0.35)).toBeCloseTo((28 - 9.09) / 0.35 * 1000, 3);
    });
});

describe('LinkBudgetLayout', () => {
    it('steps the path down at splitters and fans out the other outputs', () => {
        const r = LinkBudget.compute(chain);
        const plan = LinkBudgetLayout.place(chain, r, {dx: 100, gap: 40, branches: 3, margin: 50});
        expect(plan.nodes.map((n) => n.id)).toEqual(['olt', 'sp', 'ont']);
        expect(plan.nodes.map((n) => n.x)).toEqual([50, 150, 250]);
        expect(plan.nodes[0]!.y).toBe(plan.nodes[1]!.y);
        expect(plan.nodes[2]!.y).toBe(plan.nodes[1]!.y + 4 * 40);
        expect(plan.wires).toHaveLength(2);
        expect(plan.wires[1]!.points).toHaveLength(4);
        expect(plan.branches).toHaveLength(3);
        expect(plan.branches.map((b) => b.more)).toEqual([1, 1, 5]);
        expect(plan.branches[2]!.ghost).toBeNull();
        expect(plan.branches[0]!.power).toBeCloseTo(r.steps.find((s) => s.id === 'ont')!.in, 9);
        expect(plan.width).toBe(300);
        expect(plan.height).toBe(50 + 160 + 50);
        // the main path runs from the first to the last node centre
        expect(plan.path[0]).toEqual({x: 50, y: 50});
        expect(plan.path[plan.path.length - 1]).toEqual({x: 250, y: 210});
        expect(plan.nodes[2]!.along).toBeCloseTo(LinkBudgetLayout.pathLength(plan.path), 9);
    });

    it('measures polylines', () => {
        const pts = [{x: 0, y: 0}, {x: 10, y: 0}, {x: 10, y: 10}];
        expect(LinkBudgetLayout.pathLength(pts)).toBe(20);
        expect(LinkBudgetLayout.at(pts, 15)).toEqual({x: 10, y: 5});
        expect(LinkBudgetLayout.at(pts, 99)).toEqual({x: 10, y: 10});
        expect(LinkBudgetLayout.distance(pts, 5, 3)).toBe(3);
    });
});
