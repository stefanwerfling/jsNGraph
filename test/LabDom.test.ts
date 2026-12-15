// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { FakeCanvas } from './support/FakeCanvas';
import { LabMap } from '../src/lab/LabMap';
import { LabData } from '../src/lab/LabTypes';

const data = (): LabData => ({
    title: 'Test lab',
    networks: [{id: 'lan', label: 'LAN', vlan: 10, color: '#4f8cff'}, {id: 'iot', label: 'IoT', vlan: 40, color: '#4cc38a'}],
    nodes: [
        {id: 'net', kind: 'cloud', title: 'Internet'},
        {id: 'sw', title: 'switch', ports: [{id: 'p1', label: '1', network: 'lan'}, {id: 'p2', label: '2', network: 'iot'}]},
        {id: 'pc', title: 'pc', ports: [{id: 'eth', network: 'lan'}]},
        {id: 'nas', title: 'nas', ports: [{id: 'eth', network: 'iot'}],
            sections: [{kind: 'pools', items: [{name: 'tank', used: 5, total: 10, disks: 4}]},
                {kind: 'apps', groups: [{label: 'Media', items: [{name: 'Jellyfin', url: 'watch.example'}]}]}]}
    ],
    links: [
        {id: 'up', from: {node: 'net'}, to: {node: 'sw', port: 'p1'}, kind: 'wan'},
        {id: 'l1', from: {node: 'sw', port: 'p1'}, to: {node: 'pc', port: 'eth'}, speed: 2500, network: 'lan'},
        {id: 'l2', from: {node: 'sw', port: 'p2'}, to: {node: 'nas', port: 'eth'}, speed: 1000, network: 'iot'}
    ],
    panels: [{id: 'nets', side: 'left', kind: 'networks', title: 'Networks'}, {id: 'legend', side: 'left', kind: 'legend', title: 'Legend'}]
});

const make = (): {map: LabMap; host: HTMLElement} => {
    const host = document.createElement('div');

    document.body.appendChild(host);

    return {map: new LabMap(host, {data: data()}), host};
};

describe('LabMap', () => {
    beforeAll(() => FakeCanvas.install());

    it('renders cards, ports, links and panels', () => {
        const {map, host} = make();

        expect(host.querySelectorAll('[data-lab-node]').length).toBe(4);
        expect(host.querySelectorAll('[data-lab-port]').length).toBe(4);
        expect(host.querySelectorAll('g[data-lab-link]').length).toBe(3);
        expect(host.querySelectorAll('.lab-trow').length).toBe(2);
        expect(host.querySelector('.lab-title')?.textContent).toContain('Test lab');
        map.destroy();
        expect(host.children.length).toBe(0);
    });

    it('hover over a port lights its links and node', () => {
        const {map, host} = make();
        let got: unknown = null;

        map.on('portHover', (e) => {
            got = e;
        });
        const port = host.querySelector('[data-lab-port="p2"]')!;

        port.dispatchEvent(new PointerEvent('pointerover', {bubbles: true}));
        expect(got).toMatchObject({node: 'sw', port: 'p2', links: ['l2']});
        expect(map.element.classList.contains('lab-focus')).toBe(true);
        expect(host.querySelector('g[data-lab-link="l2"]')!.classList.contains('lab-on')).toBe(true);
        expect(host.querySelector('g[data-lab-link="l1"]')!.classList.contains('lab-on')).toBe(false);
        expect(host.querySelector('[data-lab-node="nas"]')!.classList.contains('lab-on')).toBe(true);
        map.destroy();
    });

    it('network highlight and service search', () => {
        const {map, host} = make();

        map.highlightNetwork('lan');
        expect(host.querySelector('g[data-lab-link="l1"]')!.classList.contains('lab-on')).toBe(true);
        expect(host.querySelector('g[data-lab-link="l2"]')!.classList.contains('lab-on')).toBe(false);
        map.highlightNetwork(null);
        expect(map.element.classList.contains('lab-focus')).toBe(false);
        expect(map.findService('watch')).toBe(1);
        expect(map.findService('zzz')).toBe(0);
        map.destroy();
    });

    it('live state: link speed, ports, cards, pools', () => {
        const {map, host} = make();

        map.setLinkState('l1', {speed: 1000, state: 'warn', note: 'slow'});
        expect(map.getLinkState('l1')).toEqual({speed: 1000, state: 'warn', note: 'slow'});
        const g = host.querySelector('g[data-lab-link="l1"]') as SVGGElement;

        expect(g.dataset.labState).toBe('warn');
        expect(g.textContent).toContain('slow');
        map.setPortState('sw', 'p1', {state: 'down'});
        expect((host.querySelector('[data-lab-port="p1"]') as HTMLElement).dataset.labState).toBe('down');
        map.setNodeState('pc', 'ok');
        expect((host.querySelector('[data-lab-node="pc"]') as HTMLElement).dataset.labState).toBe('ok');
        map.setPool('nas', 'tank', {used: 9.5, failed: [1]});
        const pool = host.querySelector('[data-lab-pool="tank"]') as HTMLElement;

        expect(pool.dataset.labLevel).toBe('alert');
        expect(pool.querySelectorAll('.lab-bad').length).toBe(1);
        map.clearStates();
        expect(map.getLinkState('l1')).toBeNull();
        expect((host.querySelector('[data-lab-port="p1"]') as HTMLElement).dataset.labState).toBeUndefined();
        map.destroy();
    });

    it('click selects a card, data is copied, viewport resets', () => {
        const {map, host} = make();
        const seen: Array<string | null> = [];

        map.on('select', (e) => seen.push(e.id));
        const card = host.querySelector('[data-lab-node="pc"]')!;

        card.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, button: 0, clientX: 5, clientY: 5}));
        card.dispatchEvent(new PointerEvent('pointerup', {bubbles: true, button: 0, clientX: 5, clientY: 5}));
        expect(map.getSelection()).toBe('pc');
        expect(seen).toEqual(['pc']);
        const d = map.getData();

        d.nodes.length = 0;
        expect(map.getData().nodes.length).toBe(4);
        const before = map.getViewport();

        map.setViewport({scale: 2, offsetX: 10, offsetY: 10});
        map.resetView(0);
        expect(map.getViewport()).toEqual(before);
        expect(map.linksOf('sw')).toEqual(['up', 'l1', 'l2']);
        map.destroy();
    });
});
