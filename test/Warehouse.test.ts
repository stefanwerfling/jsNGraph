// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { WarehouseLayout, WhCell } from '../src/warehouse/WarehouseLayout';
import { WarehouseGL } from '../src/warehouse/WarehouseGL';
import { WarehouseView, WarehouseScene } from '../src/warehouse/WarehouseView';
import { Camera3D } from '../src/view/Camera3D';
import { FakeCanvas } from './support/FakeCanvas';

const spec = {aisles: 4, bays: 10, levels: 5};

describe('WarehouseLayout', () => {
    it('resolves defaults and derived sizes', () => {
        const r = WarehouseLayout.resolve(spec);
        expect(r.pitch).toBeCloseTo(1.7 + 2 * 1.3);
        expect(r.length).toBeCloseTo(14.5);
        expect(r.width).toBeCloseTo(4 * r.pitch);
        expect(r.height).toBeCloseTo(0.3 + 5 * 1.55 + 0.4);
        expect(r.labels).toEqual(['1', '2', '3', '4']);
        expect(WarehouseLayout.resolve({aisles: 0, bays: 2.7, levels: -1, labels: ['A']}).aisles).toBe(1);
    });

    it('places aisles symmetric around x = 0 and racks on both sides', () => {
        const r = WarehouseLayout.resolve(spec);
        expect(WarehouseLayout.aisleX(r, 0)).toBeCloseTo(-WarehouseLayout.aisleX(r, 3));
        const a = WarehouseLayout.aisleX(r, 1);
        expect(WarehouseLayout.rackX(r, 1, 'left')).toBeCloseTo(a - 1.5);
        expect(WarehouseLayout.rackX(r, 1, 'right')).toBeCloseTo(a + 1.5);
        const p = WarehouseLayout.cellPoint(r, {aisle: 1, side: 'right', bay: 2, level: 3});
        expect(p[1]).toBeCloseTo(2.5 * 1.45);
        expect(p[2]).toBeCloseTo(WarehouseLayout.levelZ(r, 3) + 0.06);
    });

    it('round-trips cell ids and validates cells', () => {
        const r = WarehouseLayout.resolve(spec);
        const c: WhCell = {aisle: 2, side: 'left', bay: 7, level: 4};
        expect(WarehouseLayout.cellId(c)).toBe('s3-left L4 · C7');
        expect(WarehouseLayout.parseCell('s3-left L4 · C7')).toEqual(c);
        expect(WarehouseLayout.parseCell('nope')).toBeNull();
        expect(WarehouseLayout.validCell(r, c)).toBe(true);
        expect(WarehouseLayout.validCell(r, {...c, level: 5})).toBe(false);
        expect(WarehouseLayout.validCell(r, {...c, aisle: -1})).toBe(false);
    });

    it('builds the structure: uprights per bay line, beams per level, two rails per aisle', () => {
        const r = WarehouseLayout.resolve(spec);
        const s = WarehouseLayout.structure(r);
        const count = (k: string): number => s.filter((b) => b.kind === k).length;
        expect(count('upright')).toBe(4 * 2 * (10 + 1) * 2);
        expect(count('beam')).toBe(4 * 2 * (5 + 1) * 2);
        expect(count('rail')).toBe(8);
        // uprights reach the top
        const u = s.find((b) => b.kind === 'upright')!;
        expect(u.c[2] + u.s[2] / 2).toBeCloseTo(r.height);
    });

    it('stacks the load on the pallet and patterns the cartons', () => {
        const [pal, load] = WarehouseLayout.palletBoxes([0, 0, 1], 1, '#c8955b');
        expect(pal.c[2] - pal.s[2] / 2).toBeCloseTo(1);
        expect(load.c[2] - load.s[2] / 2).toBeCloseTo(pal.c[2] + pal.s[2] / 2);
        expect(load.pattern?.[2]).toBe(3);
        const [along] = WarehouseLayout.palletBoxes([0, 0, 0], 1, '#fff', true);
        expect(along.s[1]).toBeGreaterThan(along.s[0]);
    });

    it('builds a crane in its aisle with the carried pallet on the lift', () => {
        const r = WarehouseLayout.resolve(spec);
        const empty = WarehouseLayout.crane(r, {aisle: 2, y: 5, lift: 3}, '#fff');
        const full = WarehouseLayout.crane(r, {aisle: 2, y: 5, lift: 3, carrying: true, fork: 1}, '#fff');
        expect(full.length).toBe(empty.length + 2);
        expect(empty.every((b) => b.aisle === 2)).toBe(true);
        expect(full[full.length - 1]!.c[0]).toBeGreaterThan(WarehouseLayout.aisleX(r, 2) + 1);
    });

    it('feeds conveyors from the cross conveyor to the rack front', () => {
        const r = WarehouseLayout.resolve(spec);
        expect(WarehouseLayout.feedPoint(r, 0, 1)[1]).toBeCloseTo(-1.2);
        expect(WarehouseLayout.feedPoint(r, 0, 0)[1]).toBeCloseTo(-1.2 - r.conveyorLength);
        expect(WarehouseLayout.feedPoint(r, 0, 5)[1]).toBeCloseTo(-1.2);
        expect(WarehouseLayout.crossPoint(r, 3)[1]).toBeLessThan(-1.2 - r.conveyorLength);
        expect(WarehouseLayout.conveyors(r).filter((b) => b.kind === 'conveyor').length).toBe(5);
    });

    it('draws grid and plan as segment lists', () => {
        const g = WarehouseLayout.floorGrid([0, 0], [20, 10], 2);
        expect((g.fine.length + g.bold.length) / 6).toBe(11 + 6);
        expect(g.bold.length / 6).toBe(3 + 2);
        expect(WarehouseLayout.floorPlan(WarehouseLayout.resolve(spec)).length % 6).toBe(0);
    });

    it('clips by centre per axis', () => {
        expect(WarehouseLayout.inClip([1, 2, 3], null)).toBe(true);
        expect(WarehouseLayout.inClip([1, 2, 3], {z: [0, 4]})).toBe(true);
        expect(WarehouseLayout.inClip([1, 2, 3], {z: [4, 0]})).toBe(true);
        expect(WarehouseLayout.inClip([1, 2, 5], {z: [0, 4]})).toBe(false);
        expect(WarehouseLayout.inClip([1, 2, 3], {x: [2, 3]})).toBe(false);
    });

    it('hits boxes by ray and finds the line of sight', () => {
        expect(WarehouseLayout.rayBox([0, -10, 0], [0, 1, 0], [0, 0, 0], [2, 2, 2])).toBeCloseTo(9);
        expect(WarehouseLayout.rayBox([0, -10, 0], [0, -1, 0], [0, 0, 0], [2, 2, 2])).toBeNull();
        expect(WarehouseLayout.rayBox([5, -10, 0], [0, 1, 0], [0, 0, 0], [2, 2, 2])).toBeNull();
        expect(WarehouseLayout.rayBox([0, 0, 0], [0, 1, 0], [0, 0, 0], [2, 2, 2])).toBe(0);
        const eye = [0, 0, 0] as [number, number, number], target = [10, 0, 0] as [number, number, number];
        expect(WarehouseLayout.onSightLine([5, 0.5, 0], eye, target, 1)).toBe(true);
        expect(WarehouseLayout.onSightLine([5, 2, 0], eye, target, 1)).toBe(false);
        expect(WarehouseLayout.onSightLine([10, 0, 0], eye, target, 1)).toBe(false);
        expect(WarehouseLayout.onSightLine([12, 0, 0], eye, target, 1)).toBe(false);
    });

    it('parses colours and hashes deterministically', () => {
        expect(WarehouseLayout.rgb('#ff8000')).toEqual([1, 128 / 255, 0]);
        expect(WarehouseLayout.rgb('bogus')).toEqual([0x88 / 255, 0x88 / 255, 0x88 / 255]);
        const h = WarehouseLayout.hash('STK-1');
        expect(h).toBe(WarehouseLayout.hash('STK-1'));
        expect(h).toBeGreaterThanOrEqual(0);
        expect(h).toBeLessThan(1);
    });
});

describe('WarehouseGL', () => {
    it('reproduces Camera3D projection with its clip matrix', () => {
        const cam = new Camera3D({yaw: -30, pitch: 25, distance: 40, tx: 3, ty: 8, tz: 2}, {up: 'z', fov: 38});
        cam.setViewport(800, 500);
        const f = cam.frame();
        const m = WarehouseGL.viewProjection(f, 800, 500, 0.1, 500);
        for (const p of [[0, 0, 0], [10, -4, 6], [-7, 20, 1]] as Array<[number, number, number]>) {
            const s = f.project(p[0], p[1], p[2]);
            const x = m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!;
            const y = m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!;
            const z = m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!;
            const w = m[3]! * p[0] + m[7]! * p[1] + m[11]! * p[2] + m[15]!;
            expect(w).toBeCloseTo(s.depth, 4);
            expect((x / w + 1) * 400).toBeCloseTo(s.x, 3);
            expect((1 - y / w) * 250).toBeCloseTo(s.y, 3);
            expect(Math.abs(z / w)).toBeLessThan(1);
        }
    });

    it('packs instances and builds a closed cube', () => {
        const boxes = WarehouseLayout.palletBoxes([1, 2, 3], 1, '#ff0000');
        const d = WarehouseGL.pack(boxes, {alpha: (_, i) => (i === 0 ? 0.5 : 1), flag: () => 2});
        expect(d.length).toBe(2 * WarehouseGL.STRIDE);
        expect(Array.from(d.slice(0, 3))).toEqual([1, 2, expect.closeTo(3.072, 5)]);
        expect(d[9]).toBe(0.5);
        expect(d[WarehouseGL.STRIDE + 6]).toBe(1);
        expect(d[13]).toBe(2);
        const v = WarehouseGL.cubeVertices();
        expect(v.length).toBe(36 * 6);
        for (let i = 0; i < v.length; i += 6) {
            // every vertex on the unit cube, normal pointing out of its face
            expect(Math.max(Math.abs(v[i]!), Math.abs(v[i + 1]!), Math.abs(v[i + 2]!))).toBeCloseTo(0.5);
            expect(v[i]! * v[i + 3]! + v[i + 1]! * v[i + 4]! + v[i + 2]! * v[i + 5]!).toBeCloseTo(0.5);
        }
    });
});

describe('WarehouseView', () => {
    beforeAll(() => FakeCanvas.install());

    const scene = (): WarehouseScene => ({
        spec,
        pallets: [
            {id: 'p1', cell: {aisle: 0, side: 'left', bay: 1, level: 0}},
            {id: 'p2', cell: {aisle: 1, side: 'right', bay: 3, level: 2}, height: 0.8},
            {id: 'bad', cell: {aisle: 9, side: 'left', bay: 0, level: 0}}
        ],
        cranes: [{id: 'c1', aisle: 0, y: 4, lift: 2}],
        movers: [{id: 'm1', at: [0, -3, 0.6]}]
    });

    it('works without WebGL2 and keeps copies of its inputs', () => {
        const el = document.createElement('div');
        const s = scene();
        const v = new WarehouseView(el, {scene: s});
        expect(v.supported).toBe(false);
        s.pallets[0]!.cell.bay = 9;
        expect(v.getPallet('p1')!.cell.bay).toBe(1);
        expect(v.getPallet('bad')).toBeNull();
        const got = v.getScene();
        got.cranes[0]!.y = 99;
        expect(v.getCrane('c1')!.y).toBe(4);
        expect(v.palletAt({aisle: 1, side: 'right', bay: 3, level: 2})).toBe('p2');
        v.destroy();
    });

    it('adds, moves and removes pallets and cranes', () => {
        const v = new WarehouseView(document.createElement('div'), {scene: scene()});
        v.addPallet({id: 'p3', cell: {aisle: 3, side: 'left', bay: 0, level: 4}});
        v.addPallet({id: 'p4', cell: {aisle: 3, side: 'left', bay: 0, level: 5}});
        expect(v.getPallet('p3')).not.toBeNull();
        expect(v.getPallet('p4')).toBeNull();
        v.setPallet('p3', {cell: {aisle: 2, side: 'right', bay: 1, level: 1}});
        expect(v.getPallet('p3')!.cell.aisle).toBe(2);
        v.setPallet('p3', null);
        expect(v.getPallet('p3')).toBeNull();
        v.updateCrane('c1', {y: 7, mode: 'fault'});
        expect(v.getCrane('c1')).toMatchObject({y: 7, mode: 'fault'});
        expect(v.positionOf({kind: 'mover', id: 'm1'})![2]).toBeCloseTo(1.2);
        v.destroy();
    });

    it('selects, clips and emits', () => {
        const v = new WarehouseView(document.createElement('div'), {scene: scene()});
        const seen: Array<string | null> = [];
        v.on('select', (h) => seen.push(h?.id ?? null));
        v.select({kind: 'pallet', id: 'p2'});
        v.select({kind: 'pallet', id: 'p2'});
        v.select({kind: 'pallet', id: 'nope'});
        expect(v.getSelection()).toEqual({kind: 'pallet', id: 'p2'});
        v.setPallet('p2', null);
        expect(v.getSelection()).toBeNull();
        v.select(null);
        expect(seen).toEqual(['p2']);
        v.setClip({z: [0, 3]});
        const c = v.getClip()!;
        c.z![1] = 99;
        expect(v.getClip()).toEqual({z: [0, 3]});
        v.setClip(null);
        expect(v.getClip()).toBeNull();
        v.destroy();
    });

    it('looks at a stored pallet from its aisle and at a crane along the rails', () => {
        const r = WarehouseLayout.resolve(spec);
        const cell: WhCell = {aisle: 1, side: 'left', bay: 4, level: 2};
        const p = WarehouseLayout.cellPoint(r, cell);
        const cur = {yaw: -30, pitch: 30, distance: 50, tx: 0, ty: 0, tz: 0};
        const pose = WarehouseView.focusPose(r, {kind: 'pallet', id: 'x'}, p, cell, cur);
        const cam = new Camera3D(pose, {up: 'z'});
        const eye = cam.frame().eye;
        const ax = WarehouseLayout.aisleX(r, 1);
        // eye inside the aisle, in front of the pallet along y
        expect(Math.abs(eye[0] - ax)).toBeLessThan(r.aisleWidth / 2);
        expect(eye[1]).toBeLessThan(p[1]);
        const right = WarehouseView.focusPose(r, {kind: 'pallet', id: 'x'}, p, {...cell, side: 'right'}, cur);
        expect(Math.sign(right.yaw)).toBe(-Math.sign(pose.yaw));
        const crane = WarehouseView.focusPose(r, {kind: 'crane', id: 'c'}, [ax, 10, 3], null, cur);
        expect(crane).toMatchObject({yaw: 0, tx: ax, ty: 10});
        expect(WarehouseView.focusPose(r, {kind: 'mover', id: 'm'}, [0, 0, 0], null, cur, 5)).toMatchObject({yaw: -30, pitch: 22, distance: 5});
    });

    it('lightens colours', () => {
        expect(WarehouseView.lighten('#000000', 0.5)).toBe('#808080');
        expect(WarehouseView.lighten('#ff0000', 0)).toBe('#ff0000');
    });
});
