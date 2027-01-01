// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { LightingController } from '../src/panel/LightingController';
import { PanelBoard } from '../src/panel/PanelBoard';
import { PanelLayout } from '../src/panel/PanelLayout';
import { PanelNet } from '../src/panel/PanelNet';
import type { PanelData } from '../src/panel/PanelTypes';
import { FakeCanvas } from './support/FakeCanvas';

const data = (): PanelData => ({
    rails: 2,
    modules: [
        {id: 'QF1', label: 'QF1', kind: 'breaker', rail: 0, width: 1, top: ['L'], bottom: ['Lo'], bridges: [['L', 'Lo']]},
        {id: 'XN', label: 'XN', kind: 'terminal', rail: 0, width: 3, top: ['N1', 'N2'], bottom: ['N3', 'N4'], bridges: [['N1', 'N2'], ['N2', 'N3'], ['N3', 'N4']]},
        {id: 'K', label: 'Relay', kind: 'relay', rail: 1, width: 4, top: ['L'], bottom: ['K1', 'K2'], channels: ['K1', 'K2']}
    ],
    devices: [
        {id: 'FEED', label: 'Supply', kind: 'generic', side: 'left', terminals: ['L', 'N']},
        {id: 'SB1', label: 'Button', kind: 'button', side: 'left', terminals: ['IN', 'C']},
        {id: 'EL1', label: 'Lamp', kind: 'lamp', side: 'right', terminals: ['L', 'N']},
        {id: 'EL2', label: 'Lamp 2', kind: 'lamp', side: 'right', terminals: ['L', 'N']}
    ],
    wires: [
        {id: 'W1', from: 'FEED:L', to: 'QF1:L', kind: 'L'},
        {id: 'W2', from: 'FEED:N', to: 'XN:N1', kind: 'N'},
        {id: 'W3', from: 'QF1:Lo', to: 'K:L', kind: 'L'},
        {id: 'W4', from: 'K:K1', to: 'EL1:L', kind: 'SL'},
        {id: 'W5', from: 'EL1:N', to: 'XN:N3', kind: 'N'},
        {id: 'W6', from: 'K:K2', to: 'EL2:L', kind: 'SL'},
        {id: 'W7', from: 'EL2:N', to: 'XN:N4', kind: 'N'},
        {id: 'W8', from: 'XN:N2', to: 'XN:N9', kind: 'N'}
    ],
    kinds: [{id: 'L', label: 'L', color: '#c98248'}, {id: 'N', label: 'N', color: '#4f8dff'}, {id: 'SL', label: 'SL', color: '#ff9f43'}]
});

describe('PanelLayout', () => {
    const L = PanelLayout.place(data());

    it('places modules per rail, left to right, and reports bad ends', () => {
        const qf = L.modules.get('QF1')!;
        const xn = L.modules.get('XN')!;
        const k = L.modules.get('K')!;
        expect(xn.x).toBeGreaterThan(qf.x + qf.w - 1);
        expect(k.y).toBeGreaterThan(qf.y + qf.h);
        expect(L.unresolved).toEqual(['W8']);
        expect(L.devices.get('FEED')!.x).toBeLessThan(L.enclosure.x);
        expect(L.devices.get('EL1')!.x).toBeGreaterThan(L.enclosure.x + L.enclosure.w);
    });

    it('routes orthogonally from terminal to terminal', () => {
        for (const [id, pts] of L.routes) {
            for (let i = 1; i < pts.length; i++) {
                const a = pts[i - 1]!;
                const b = pts[i]!;
                expect(Math.abs(a.x - b.x) < 0.01 || Math.abs(a.y - b.y) < 0.01, id).toBe(true);
            }
        }
        const w3 = L.routes.get('W3')!;
        const from = L.modules.get('QF1')!.terminals.get('Lo')!;
        const to = L.modules.get('K')!.terminals.get('L')!;
        expect(w3[0]).toEqual({x: from.x, y: from.y});
        expect(w3[w3.length - 1]).toEqual({x: to.x, y: to.y});
        // Bottom terminal of rail 0 and top terminal of rail 1 share the duct between them: one lane, no side duct.
        expect(w3).toHaveLength(4);
    });

    it('gives wires in one duct different lanes', () => {
        // W4 and W6 both leave the relay's bottom terminals for the right side duct.
        const y4 = L.routes.get('W4')![1]!.y;
        const y6 = L.routes.get('W6')![1]!.y;
        expect(y4).not.toBe(y6);
    });

    it('colours intervals greedily', () => {
        const lanes: number[] = [];
        const n = PanelLayout.colour([
            {from: 0, to: 10, set: (l) => lanes.push(l)},
            {from: 5, to: 15, set: (l) => lanes.push(l)},
            {from: 12, to: 20, set: (l) => lanes.push(l)}
        ]);
        expect(n).toBe(2);
        expect(lanes).toEqual([0, 1, 0]);
    });

    it('simplifies and measures polylines', () => {
        const pts = PanelLayout.simplify([{x: 0, y: 0}, {x: 5, y: 0}, {x: 10, y: 0}, {x: 10, y: 0}, {x: 10, y: 10}]);
        expect(pts).toEqual([{x: 0, y: 0}, {x: 10, y: 0}, {x: 10, y: 10}]);
        expect(PanelLayout.pathLength(pts)).toBe(20);
        expect(PanelLayout.along(pts, 0.75)).toEqual({x: 10, y: 5});
        expect(PanelLayout.path(pts)).toMatch(/^M0,0 L/);
    });
});

describe('PanelNet', () => {
    it('joins wires and bridges into nets', () => {
        const net = new PanelNet(data());
        expect(net.connected('FEED:L', 'K:L')).toBe(true);
        expect(net.connected('FEED:N', 'EL2:N')).toBe(true);
        expect(net.connected('FEED:L', 'EL1:L')).toBe(false);
        expect(net.wiresOf('W1').sort()).toEqual(['W1', 'W3']);
        expect(net.at('XN:N1')).toEqual(['W2']);
        expect(PanelNet.owner('XN:N1')).toBe('XN');
        expect(PanelNet.terminal('XN:N1')).toBe('N1');
    });

    it('finds the wire chain and respects broken wires', () => {
        expect(new PanelNet(data()).route('FEED:L', 'K:L')).toEqual(['W1', 'W3']);
        expect(new PanelNet(data()).route('EL1:N', 'FEED:N')).toEqual(['W5', 'W2']);
        const cut = new PanelNet(data(), {broken: ['W1']});
        expect(cut.connected('FEED:L', 'K:L')).toBe(false);
        expect(cut.route('FEED:L', 'K:L')).toBeNull();
    });
});

describe('LightingController', () => {
    const make = (): LightingController => new LightingController({
        outputs: [{id: 'K1', kind: 'relay'}, {id: 'D1', kind: 'dimmer', minLevel: 0.1}],
        matrix: {
            SB1: {short: {do: 'toggle', outputs: ['K1']}},
            SB2: {short: {do: 'toggle', outputs: ['D1']}, long: {do: 'dim', outputs: ['D1']}, double: {do: 'scene', levels: {K1: 1, D1: 0.3}}},
            SB3: {short: {do: 'allOff'}}
        },
        longMs: 400, doubleMs: 250, rampMs: 2000
    });

    it('toggles on a short press at once when there is no double action', () => {
        const c = make();
        const presses: string[] = [];
        c.on((e) => {
            if (e.type === 'press') {
                presses.push(`${e.input}:${e.press}`);
            }
        });
        c.down('SB1', 0).up('SB1', 100);
        expect(c.getOutput('K1')!.on).toBe(true);
        c.down('SB1', 500).up('SB1', 600);
        expect(c.getOutput('K1')!.on).toBe(false);
        expect(presses).toEqual(['SB1:short', 'SB1:short']);
    });

    it('waits for the double-click window, then runs short or double', () => {
        const c = make();
        c.down('SB2', 0).up('SB2', 80);
        expect(c.getOutput('D1')!.on).toBe(false);
        c.step(400);
        expect(c.getOutput('D1')!.level).toBe(1);
        c.down('SB2', 1000).up('SB2', 1060).down('SB2', 1150).up('SB2', 1200);
        expect(c.getOutput('D1')!.level).toBeCloseTo(0.3, 6);
        expect(c.getOutput('K1')!.on).toBe(true);
    });

    it('ramps while held, flipping direction each hold', () => {
        const c = make();
        c.down('SB2', 0);
        c.step(400);
        c.step(1400);
        const up = c.getOutput('D1')!.level;
        expect(up).toBeCloseTo(0.5, 2);
        c.up('SB2', 1400);
        c.down('SB2', 2000);
        c.step(2400);
        c.step(2900);
        expect(c.getOutput('D1')!.level).toBeLessThan(up);
        c.step(9000);
        expect(c.getOutput('D1')!.level).toBeCloseTo(0.1, 6);
        c.up('SB2', 9000);
        expect(c.isDown('SB2')).toBe(false);
    });

    it('turns everything off, edits the matrix and keeps copies', () => {
        const c = make();
        c.set('K1', 1).set('D1', 0.6);
        c.down('SB3', 0).up('SB3', 50);
        expect(c.getOutputs().every((o) => !o.on)).toBe(true);
        c.setAction('SB3', 'short', null);
        expect(c.getMatrix().SB3!.short).toBeUndefined();
        const m = c.getMatrix();
        (m.SB1!.short as {outputs: string[]}).outputs.push('D1');
        expect((c.getMatrix().SB1!.short as {outputs: string[]}).outputs).toEqual(['K1']);
        // Toggle restores the last dimmer level.
        c.set('D1', 0.4).set('D1', 0).run({do: 'toggle', outputs: ['D1']});
        expect(c.getOutput('D1')!.level).toBeCloseTo(0.4, 6);
    });
});

describe('PanelBoard', () => {
    beforeAll(() => {
        FakeCanvas.install();
    });

    it('builds the SVG, traces nets and keeps states', () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const b = new PanelBoard(host, {data: data()});
        expect(host.querySelectorAll('.pb-module')).toHaveLength(3);
        expect(host.querySelectorAll('.pb-wire')).toHaveLength(7);
        expect(host.querySelectorAll('.pb-device')).toHaveLength(4);
        expect(b.trace('W3').sort()).toEqual(['W1', 'W3']);
        expect(b.getHighlight()).toContain('QF1');
        b.setWire('W1', {broken: true});
        expect(b.net().connected('FEED:L', 'K:L')).toBe(false);
        expect(b.getWireState('W1')).toEqual({broken: true});
        b.setDevice('EL1', {level: 0.5}).setChannel('K', 'K1', {on: true});
        expect(host.querySelector('[data-id="EL1"] .pb-halo')!.getAttribute('opacity')).toBe('0.5');
        b.setKindVisible('N', false);
        expect(b.isKindVisible('N')).toBe(false);
        expect(host.querySelector('[data-id="W2"]')!.classList.contains('pb-hidden')).toBe(true);
        const d = b.getData();
        d.wires.length = 0;
        expect(b.getData().wires).toHaveLength(8);
        b.clearStates();
        expect(b.getWireState('W1')).toEqual({});
        b.destroy();
    });
});
