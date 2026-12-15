// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { FakeCanvas } from './support/FakeCanvas';
import { EnergyHouse } from '../src/energy/EnergyHouse';
import { SolarRoof } from '../src/energy/SolarRoof';

describe('EnergyHouse', () => {
    beforeAll(() => FakeCanvas.install());

    it('draws parts, labels and cables; values follow setFlows', () => {
        const host = document.createElement('div');
        const h = new EnergyHouse(host, {animate: false, flows: {solar: 4.35, home: 1.2, battery: 1.1, grid: -0.8, ev: 1.25}, soc: 0.78});

        expect(host.querySelectorAll('.en-label').length).toBe(5);
        expect(host.querySelectorAll('.en-flow').length).toBe(5);
        expect(host.querySelector('[data-en-part="solar"] b')!.textContent).toBe('4.35 kW');
        expect(host.querySelector('.en-label[data-en-part="grid"] small')!.textContent).toBe('GRID · EXPORT');
        expect(host.querySelector('.en-label[data-en-part="battery"] small')!.textContent).toContain('78');
        h.setFlows({ev: 0});
        expect(host.querySelector('.en-label[data-en-part="ev"]')!.classList.contains('en-idle')).toBe(true);
        h.setFormat((v) => `${v.toFixed(1)} kWh`);
        expect(host.querySelector('.en-label[data-en-part="solar"] b')!.textContent).toBe('4.3 kWh');
        h.destroy();
        expect(host.children.length).toBe(0);
    });

    it('dots move along the cable in the power direction', () => {
        const host = document.createElement('div');
        const h = new EnergyHouse(host, {animate: false, flows: {solar: 3}});
        const dot = host.querySelector('.en-flow[data-en-part="solar"] .en-dot') as SVGCircleElement;
        const a = [dot.getAttribute('cx'), dot.getAttribute('cy')];

        h.advance(0.5);
        expect([dot.getAttribute('cx'), dot.getAttribute('cy')]).not.toEqual(a);
        expect((host.querySelector('.en-flow[data-en-part="home"] .en-dot') as SVGCircleElement).style.display).toBe('none');
        h.destroy();
    });

    it('hover highlights a part, click emits', () => {
        const host = document.createElement('div');
        const h = new EnergyHouse(host, {animate: false, battery: false});
        const clicks: string[] = [];

        expect(host.querySelector('.en-label[data-en-part="battery"]')).toBeNull();
        h.on('partClick', (e) => clicks.push(e.part));
        const label = host.querySelector('.en-label[data-en-part="grid"]')!;

        label.dispatchEvent(new PointerEvent('pointerover', {bubbles: true}));
        expect(h.element.classList.contains('en-focus')).toBe(true);
        expect(label.classList.contains('en-on')).toBe(true);
        label.dispatchEvent(new MouseEvent('click', {bubbles: true}));
        expect(clicks).toEqual(['grid']);
        h.setTheme('dark').setHour(23);
        expect(h.theme).toBe('dark');
        expect(h.element.classList.contains('en-night')).toBe(true);
        h.destroy();
    });
});

describe('SolarRoof', () => {
    const strings = () => [
        {id: 'A', label: 'A', cols: 3, rows: 1, blocked: [1], panels: [{id: 'A1', output: 300, rated: 400}, {id: '', output: 0}, {id: 'A3', output: 100, rated: 400}]},
        {id: 'B', label: 'B', cols: 2, rows: 1, panels: [{id: 'B1', output: 200, rated: 400}, {id: 'B2', output: 250, rated: 400}]}
    ];

    it('draws a column per panel and a block for the chimney; stats skip blocked slots', () => {
        const host = document.createElement('div');
        const r = new SolarRoof(host, {strings: strings(), duration: 0});

        expect(host.querySelectorAll('[data-en-panel]').length).toBe(4);
        const st = r.stats();

        expect(st.best!.id).toBe('A1');
        expect(st.worst!.id).toBe('A3');
        expect(st.mean).toBeCloseTo(212.5);
        r.setOutputs({A3: {output: 380, shaded: false}});
        expect(r.stats().best!.id).toBe('A3');
        r.destroy();
    });

    it('click selects, view switches, inputs are copied', () => {
        const host = document.createElement('div');
        const input = strings();
        const r = new SolarRoof(host, {strings: input, duration: 0});
        const seen: Array<string | null> = [];

        r.on('select', (e) => seen.push(e.id));
        host.querySelector('[data-en-panel="B2"] path')!.dispatchEvent(new MouseEvent('click', {bubbles: true}));
        expect(r.getSelection()).toBe('B2');
        expect(seen).toEqual(['B2']);
        r.setView('plan', false);
        expect(r.view).toBe('plan');
        input[0]!.panels[0]!.output = 1;
        expect(r.getStrings()[0]!.panels[0]!.output).toBe(300);
        r.destroy();
    });
});
