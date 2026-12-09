// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { RackGeometry, RackVec } from '../src/rack/RackGeometry';
import { RackNetwork } from '../src/rack/RackNetwork';
import { RackView } from '../src/rack/RackView';
import { RackApplianceLook, RackFace, RackLooks } from '../src/rack/RackLooks';
import { RackRenderer } from '../src/rack/RackRenderer';
import { RackTheme } from '../src/rack/RackTheme';
import { RackDeviceData, RackLinkData, RackScene } from '../src/rack/RackTypes';
import { FakeCanvas } from './support/FakeCanvas';
import { Camera3D } from '../src/view/Camera3D';

const rack = {id: 'r', units: 12};

describe('RackGeometry', () => {
    it('stacks units from the bottom of the unit space', () => {
        const m = RackGeometry.dims(rack);
        const b1 = RackGeometry.deviceBox(rack, {id: 'a', rack: 'r', u: 1});
        const b3 = RackGeometry.deviceBox(rack, {id: 'b', rack: 'r', u: 3, height: 2});
        expect(b1.z0).toBeCloseTo(m.z0 + 0.6);
        expect(b3.z0).toBeCloseTo(m.z0 + 2 * RackGeometry.RU + 0.6);
        expect(b3.z1 - b3.z0).toBeCloseTo(2 * RackGeometry.RU - 1.2);
        expect(m.top).toBeGreaterThan(m.z0 + 12 * RackGeometry.RU);
    });

    it('puts shelf devices on the shelf plate, behind the rails', () => {
        const shelf: RackDeviceData = {id: 's', rack: 'r', u: 4, height: 2, look: 'shelf'};
        const plate = RackGeometry.deviceBox(rack, shelf);
        const box = RackGeometry.deviceBox(rack, {id: 'x', rack: 'r', on: 's', x: [-50, 50], heightMm: 30}, shelf);
        expect(box.z0).toBeCloseTo(plate.z1);
        expect(box.y0).toBe(RackGeometry.SHELF_Y);
        expect(RackGeometry.shelfLip(plate).y1).toBe(plate.y0);
    });

    it('numbers two-row ports odd on top, even below, left to right', () => {
        const d: RackDeviceData = {id: 'sw', rack: 'r', u: 1, ports: [{count: 8, rows: 2, group: 4, from: 0.2, to: 0.8}]};
        const p = RackGeometry.ports(d, RackGeometry.deviceBox(rack, d));
        expect(p.map((q) => q.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
        expect(p[0]!.z).toBeGreaterThan(p[1]!.z);
        expect(p[2]!.x).toBeGreaterThan(p[0]!.x);
        expect(p[0]!.x).toBeCloseTo(p[1]!.x);
        // the group gap: 3 → 5 wider than 1 → 3
        expect(p[4]!.x - p[2]!.x).toBeGreaterThan(p[2]!.x - p[0]!.x);
    });

    it('finds the lowest free unit and skips shelf devices', () => {
        const devices: RackDeviceData[] = [
            {id: 'a', rack: 'r', u: 1, height: 2}, {id: 'b', rack: 'r', u: 4}, {id: 'c', rack: 'r', on: 'a'}, {id: 'd', rack: 'other', u: 3}
        ];
        expect(RackGeometry.freeUnit(rack, devices, 1)).toBe(3);
        expect(RackGeometry.freeUnit(rack, devices, 2)).toBe(5);
        expect(RackGeometry.freeUnit(rack, devices, 2, 'b')).toBe(3);
        expect(RackGeometry.freeUnit({id: 'r', units: 2}, devices, 1)).toBe(0);
    });

    it('splines through the end points without overshooting uneven spacing', () => {
        const ctrl: RackVec[] = [[0, 0, 0], [0, -2, 0], [0, -60, -200], [0, -2, -400], [0, 0, -400]];
        const pts = RackGeometry.spline(ctrl);
        expect(pts[0]).toEqual([0, 0, 0]);
        expect(pts[pts.length - 1]![2]).toBeCloseTo(-400);
        // the centripetal form keeps the curve within the control hull in y
        expect(Math.min(...pts.map((p) => p[1]))).toBeGreaterThan(-62);
        expect(Math.max(...pts.map((p) => p[1]))).toBeLessThan(1);
    });

    it('routes from the first end and keeps side routes in the channel beside the 19" faces', () => {
        const a: RackVec = [-100, 8, 900], b: RackVec = [100, 8, 300];
        const route = RackGeometry.routeBetween(a, b, 0.5, 0.5);
        expect(route[0]).toEqual(a);
        expect(route[route.length - 1]).toEqual(b);
        const reverse = RackGeometry.routeBetween(b, a, 0.5, 0.5);
        expect(reverse[0]).toEqual(b);
        const side = route.filter((p) => Math.abs(p[0]) > 200);
        expect(side.length).toBeGreaterThan(0);
        for (const p of side) {
            expect(Math.abs(p[0])).toBeGreaterThan(RackGeometry.HALF_19);
        }
    });

    it('measures and walks polylines', () => {
        const pts: RackVec[] = [[0, 0, 0], [3, 4, 0], [3, 4, 10]];
        const cum = RackGeometry.cumulative(pts);
        expect(cum).toEqual([0, 5, 15]);
        expect(RackGeometry.at(pts, cum, 10)).toEqual([3, 4, 5]);
    });

    it('orders a shallow box below a deep one correctly (the centre-distance trap)', () => {
        // looking down from the front: the deep switch above must be drawn after the shallow panel below
        const eye: RackVec = [0, -3000, 1500];
        const deepAbove = {x0: -241, x1: 241, y0: 38, y1: 438, z0: 1000, z1: 1043};
        const shallowBelow = {x0: -241, x1: 241, y0: 38, y1: 98, z0: 955, z1: 998};
        expect(RackGeometry.before(shallowBelow, deepAbove, eye)).toBe(true);
        expect(RackGeometry.paintOrder([deepAbove, shallowBelow], eye)).toEqual([1, 0]);
        // from below it flips
        expect(RackGeometry.paintOrder([deepAbove, shallowBelow], [0, -3000, 200])).toEqual([0, 1]);
    });

    it('orders a shelf lip in front of what stands on the shelf', () => {
        const eye: RackVec = [0, -3000, 800];
        const lip = {x0: -241, x1: 241, y0: 34, y1: 38, z0: 500, z1: 518};
        const box = {x0: -100, x1: 0, y0: 50, y1: 150, z0: 506, z1: 536};
        expect(RackGeometry.paintOrder([lip, box], eye)).toEqual([1, 0]);
    });

    it('clips polygons at the near plane instead of dropping them', () => {
        const sq: RackVec[] = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]];
        const depth = (p: RackVec): number => p[0];
        expect(RackGeometry.clip(sq, depth, -1)).toHaveLength(4);
        const half = RackGeometry.clip(sq, depth, 5);
        expect(half).toHaveLength(4);
        expect(Math.min(...half.map((p) => p[0]))).toBeCloseTo(5);
        expect(RackGeometry.clip(sq, depth, 20)).toEqual([]);
    });

    it('returns only faces turned to the eye, bottom included', () => {
        const b = {x0: 0, x1: 1, y0: 0, y1: 1, z0: 0, z1: 1};
        expect(RackGeometry.faces(b, [0.5, -5, -5]).map((f) => f.side).sort()).toEqual(['bottom', 'front']);
        expect(RackGeometry.faces(b, [5, 0.5, 0.5]).map((f) => f.side)).toEqual(['right']);
    });
});

describe('RackNetwork', () => {
    const devices: RackDeviceData[] = [
        {id: 'ont', rack: null, uplink: true}, {id: 'router', rack: 'r'}, {id: 'core', rack: 'r'},
        {id: 'office', rack: 'r'}, {id: 'lonely', rack: 'r'}
    ];
    const links: RackLinkData[] = [
        {a: {device: 'router', port: 1}, b: {device: 'ont', port: 1}},
        {a: {device: 'core', port: 9}, b: {device: 'router', port: 2}},
        {a: {device: 'office', port: 1}, b: {device: 'core', port: 3}},
        {id: 'loop', a: {device: 'office', port: 2}, b: {device: 'router', port: 3}, flagged: true},
        {a: {device: 'core', port: 1}, b: {label: 'Access points'}}
    ];
    const net = new RackNetwork(devices, links);

    it('finds links by port, both ends', () => {
        expect(net.linkAt('core', 3)).toBe('office:1');
        expect(net.linkAt('office', 1)).toBe('office:1');
        expect(net.linkAt('core', 4)).toBeNull();
        expect(net.otherEnd('office:1', 'core', 3)).toEqual({device: 'office', port: 1});
        expect(net.otherEnd('core:1', 'core', 1)).toEqual({label: 'Access points'});
        expect(net.touches('office:1', 'core')).toBe(true);
    });

    it('traces the shortest path to the uplink and ignores flagged links', () => {
        expect(net.path('office')?.map((h) => h.device)).toEqual(['office', 'core', 'router', 'ont']);
        expect(net.path('office')?.[0]).toEqual({device: 'office', link: 'office:1', port: 1});
        expect(net.path('core')?.[0]?.port).toBe(9);
        expect(net.path('ont')).toEqual([{device: 'ont', link: null, port: null}]);
        expect(net.path('lonely')).toBeNull();
        expect(net.distance('office')).toBe(3);
        expect(net.distance('lonely')).toBe(Infinity);
    });

    it('counts what depends on a device', () => {
        expect(net.downstream('router').sort()).toEqual(['core', 'office']);
        expect(net.downstream('office')).toEqual([]);
    });
});

describe('RackView', () => {
    beforeAll(() => {
        FakeCanvas.install();
        HTMLElement.prototype.hasPointerCapture ??= () => false;
    });

    const views: RackView[] = [];
    afterEach(() => views.splice(0).forEach((v) => v.destroy()));

    const scene = (): RackScene => ({
        racks: [{id: 'a', units: 12}, {id: 'b', units: 6, base: 0}],
        devices: [
            {id: 'sw', rack: 'a', u: 10, look: 'switch', ports: [{count: 8, from: 0.3, to: 0.9}], name: 'Switch'},
            {id: 'rt', rack: 'a', u: 9, ports: [{count: 2, from: 0.5, to: 0.7}], name: 'Router'},
            {id: 'ont', rack: null, uplink: true, ports: [{count: 1, from: 0.5, to: 0.6}]},
            {id: 'far', rack: 'b', u: 1, ports: [{count: 4, from: 0.3, to: 0.9}]}
        ],
        links: [
            {a: {device: 'sw', port: 1}, b: {device: 'rt', port: 2}},
            {a: {device: 'rt', port: 1}, b: {device: 'ont', port: 1}},
            {a: {device: 'sw', port: 8}, b: {device: 'far', port: 1}, kind: 'fiber'}
        ]
    });
    const make = (opts = {}): RackView => {
        const el = document.createElement('div');
        document.body.appendChild(el);
        const v = new RackView(el, {scene: scene(), ...opts});
        views.push(v);
        return v;
    };

    it('chains on/off and copies the scene in and out', () => {
        const s = scene();
        const el = document.createElement('div');
        const v = new RackView(el, {scene: s});
        views.push(v);
        const fn = vi.fn();
        expect(v.on('selectionChange', fn)).toBe(v);
        expect(v.off('selectionChange', fn)).toBe(v);
        s.devices[0]!.name = 'changed outside';
        expect(v.getDevice('sw')?.name).toBe('Switch');
        const out = v.getScene();
        out.devices[0]!.name = 'changed copy';
        expect(v.getDevice('sw')?.name).toBe('Switch');
        expect(v.getRack()).toBe('a');
    });

    it('selects only devices of the shown rack and emits once', () => {
        const v = make(), fn = vi.fn();
        v.on('selectionChange', fn);
        v.select('far');
        expect(v.getSelection()).toBeNull();
        v.select('sw');
        v.select('sw');
        expect(fn).toHaveBeenCalledTimes(1);
        expect(fn).toHaveBeenCalledWith({device: 'sw'});
        v.setRack('b');
        expect(v.getSelection()).toBeNull();
        expect(v.getRack()).toBe('b');
    });

    it('places a device into a free unit and traces paths', () => {
        const v = make();
        expect(v.freeUnit('a', 1)).toBe(1);
        v.updateDevice('ont', {rack: 'a', u: v.freeUnit('a', 1)}, {animate: true});
        expect(v.getDevice('ont')?.rack).toBe('a');
        expect(v.getPath('sw')?.map((h) => h.device)).toEqual(['sw', 'rt', 'ont']);
        expect(v.endLabel({device: 'sw', port: 8})).toBe('Switch · Port 8');
    });

    it('takes custom looks, a renderer subclass and keeps the camera finite', () => {
        const drawn: string[] = [];
        class Tagged extends RackApplianceLook {
            public override draw(f: RackFace, d: Readonly<RackDeviceData>): void {
                drawn.push(d.id);
                super.draw(f, d);
            }
        }
        class Counting extends RackRenderer {
            public frames = 0;
            public override render(input: Parameters<RackRenderer['render']>[0]): ReturnType<RackRenderer['render']> {
                this.frames++;
                return super.render(input);
            }
        }
        const renderer = new Counting();
        const v = make({looks: {...RackLooks.defaults(), appliance: new Tagged()}, renderer});
        v.setCamera({yaw: NaN, distance: 1e9});
        expect(Number.isFinite(v.getCamera().yaw)).toBe(true);
        expect(v.getCamera().distance).toBeLessThanOrEqual(15000);
        expect(v.xray).toBe(false);
        v.setXray(true);
        expect(v.xray).toBe(true);
        expect(renderer).toBeInstanceOf(RackRenderer);
        expect(drawn).toEqual([]);   // nothing drawn synchronously; frames run on rAF
    });

    it('renders a frame in both modes and reports hits', () => {
        const ctx = document.createElement('canvas').getContext('2d')!;
        const r = {id: 'a', units: 12};
        const devs = [
            {id: 'sw', rack: 'a', u: 10, look: 'switch', ports: [{count: 8, rows: 2 as const, from: 0.3, to: 0.9}]},
            {id: 'sh', rack: 'a', u: 6, height: 2, look: 'shelf'},
            {id: 'bx', rack: 'a', on: 'sh', x: [-100, 0] as [number, number], heightMm: 30, look: 'box', ports: [{count: 2, from: 0.2, to: 0.8}]}
        ].map((d) => {
            const shelf = d.on === 'sh' ? {id: 'sh', rack: 'a', u: 6, height: 2, look: 'shelf'} : undefined;
            const box = RackGeometry.deviceBox(r, d, shelf);
            return {device: d, box, ports: RackGeometry.ports(d, box), look: RackLooks.defaults()[d.look], used: new Map([[1, {poe: 2, flagged: false}]])};
        });
        const p1 = devs[0]!.ports[0]!, p2 = devs[2]!.ports[0]!;
        const pts = RackGeometry.spline(RackGeometry.routeBetween([p1.x, p1.y - 30, p1.z], [p2.x, p2.y - 30, p2.z], 0.3, 0.7));
        const cum = RackGeometry.cumulative(pts);
        const cable = {id: 'c', link: {a: {device: 'sw', port: 1}, b: {device: 'bx', port: 1}}, pts, cum,
            length: cum[cum.length - 1]!, dir: 1, color: '#3b82f6', width: 5.4, plugs: [p1, p2], speed: 100};
        const lens = new Camera3D({yaw: 28, pitch: 13, distance: 2400, tx: 0, ty: 300, tz: 500});
        lens.setViewport(800, 600);
        for (const xray of [false, true]) {
            const hits = new RackRenderer().render({
                ctx, width: 800, height: 600, dpr: 1, rack: r, devices: devs, cables: [cable],
                camera: lens.frame(),
                theme: RackTheme.resolve('light'), xray, time: 1000,
                deviceRole: (id) => id === 'sw' ? 'hot' : 'normal', cableRole: () => 'normal', ringPort: {device: 'sw', port: 1}
            });
            // shelf = plate + lip, so four drawn parts for three devices
            expect(hits.devices).toHaveLength(4);
            expect(hits.devices.find((h) => h.id === 'sw')?.ports.length).toBe(8);
            expect(hits.cables).toHaveLength(1);
            expect(hits.cables[0]!.runs.length).toBeGreaterThan(0);
        }
    });
});
