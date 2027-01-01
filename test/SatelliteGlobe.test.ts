// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { GlobeProjection } from '../src/atlas/GlobeProjection';
import { SatelliteGlobe } from '../src/atlas/SatelliteGlobe';
import { SatelliteOrbit, SatOrbit } from '../src/atlas/SatelliteOrbit';
import { FakeCanvas } from './support/FakeCanvas';

const T0 = Date.UTC(2026, 5, 21, 10, 0, 0);
const angle = (a: number[], b: number[]): number => {
    const d = (a[0]! * b[0]!) + (a[1]! * b[1]!) + (a[2]! * b[2]!);

    return Math.acos(Math.max(-1, Math.min(1, d / (Math.hypot(a[0]!, a[1]!, a[2]!) * Math.hypot(b[0]!, b[1]!, b[2]!))))) * 180 / Math.PI;
};

describe('SatelliteOrbit', () => {
    it('knows period, speed and nodal drift of low orbits', () => {
        expect(SatelliteOrbit.period({altitude: 400}) / 60).toBeCloseTo(92.4, 0);
        expect(SatelliteOrbit.speed({altitude: 400})).toBeCloseTo(7.67, 1);
        // ISS-like: about −5° per day
        const perDay = SatelliteOrbit.nodalRate({altitude: 420, inclination: 51.6}) * 86400 * 180 / Math.PI;
        expect(perDay).toBeGreaterThan(-5.3);
        expect(perDay).toBeLessThan(-4.8);
        // polar orbits do not drift, retrograde ones drift east (sun-synchronous ≈ +0.986°/day)
        expect(SatelliteOrbit.nodalRate({altitude: 500, inclination: 90})).toBeCloseTo(0, 12);
        const sso = SatelliteOrbit.nodalRate({altitude: 700, inclination: 98.19}) * 86400 * 180 / Math.PI;
        expect(sso).toBeCloseTo(0.986, 1);
    });

    it('turns the Earth by the rotation angle', () => {
        const j2000 = Date.UTC(2000, 0, 1, 12, 0, 0);
        expect(SatelliteOrbit.earthAngle(j2000) * 180 / Math.PI).toBeCloseTo(280.46, 2);
        const v: [number, number, number] = [1000, 2000, 3000];
        const back = SatelliteOrbit.toEci(SatelliteOrbit.toEcef(v, T0), T0);
        back.forEach((x, i) => expect(x).toBeCloseTo(v[i]!, 6));
    });

    it('converts between places and vectors', () => {
        const g = SatelliteOrbit.geo(SatelliteOrbit.vector(58.38, 26.72, 550));
        expect(g.lat).toBeCloseTo(58.38, 6);
        expect(g.lon).toBeCloseTo(26.72, 6);
        expect(g.alt).toBeCloseTo(550, 6);
        expect(SatelliteOrbit.distance({lat: 0, lon: 0}, {lat: 0, lon: 90})).toBeCloseTo(Math.PI * SatelliteOrbit.RADIUS / 2, 3);
    });

    it('puts the sun over the tropic at the June solstice and near lon 0 at noon UTC', () => {
        const june = SatelliteOrbit.subsolar(Date.UTC(2026, 5, 21, 12, 0, 0));
        expect(june.lat).toBeCloseTo(23.44, 0);
        expect(Math.abs(june.lon)).toBeLessThan(1);
        const march = SatelliteOrbit.subsolar(Date.UTC(2026, 2, 20, 14, 46, 0));
        expect(Math.abs(march.lat)).toBeLessThan(0.1);
        // early November the sun runs ~16 min early: at 12:00 UTC it already stands ~4° west of Greenwich
        expect(SatelliteOrbit.subsolar(Date.UTC(2026, 10, 3, 12, 0, 0)).lon).toBeLessThan(-3.5);
    });

    it('looks straight up at a satellite overhead and tells the compass direction', () => {
        const station = {lat: 40, lon: -3};
        const up = SatelliteOrbit.look(station, SatelliteOrbit.vector(40, -3, 500));
        expect(up.elevation).toBeCloseTo(90, 4);
        expect(up.range).toBeCloseTo(500, 4);
        const east = SatelliteOrbit.look({lat: 0, lon: 0}, SatelliteOrbit.vector(0, 5, 500));
        expect(east.azimuth).toBeCloseTo(90, 4);
        expect(SatelliteOrbit.look({lat: 0, lon: 0}, SatelliteOrbit.vector(5, 0, 500)).azimuth).toBeCloseTo(0, 4);
        expect(SatelliteOrbit.compass(44)).toBe('NE');
        expect(SatelliteOrbit.compass(-10)).toBe('N');
        expect(SatelliteOrbit.compass(181)).toBe('S');
    });

    it('builds an orbit through a place at a time, northbound or southbound', () => {
        const place = {lat: 48, lon: 11};
        const up = SatelliteOrbit.through(place, T0, 70, 550, true)!;
        const down = SatelliteOrbit.through(place, T0, 70, 550, false)!;

        for (const o of [up, down]) {
            const g = SatelliteOrbit.subpoint(o, T0);
            expect(g.lat).toBeCloseTo(48, 6);
            expect(g.lon).toBeCloseTo(11, 6);
            expect(g.alt).toBeCloseTo(550, 6);
        }

        expect(SatelliteOrbit.subpoint(up, T0 + 30000).lat).toBeGreaterThan(48);
        expect(SatelliteOrbit.subpoint(down, T0 + 30000).lat).toBeLessThan(48);
        expect(SatelliteOrbit.through({lat: 60, lon: 0}, T0, 40, 550)).toBeNull();
    });

    it('predicts a pass over a station with AOS, peak and LOS', () => {
        const station = {lat: 58.38, lon: 26.72};
        const orbit = SatelliteOrbit.through(station, T0, 97.6, 550, false)!;
        const passes = SatelliteOrbit.passes(orbit, station, T0 - (30 * 60000), T0 + (30 * 60000), {minElevation: 10});
        const main = passes.find((p) => p.aos < T0 && p.los > T0)!;

        expect(main).toBeDefined();
        expect(main.maxElevation).toBeGreaterThan(85);
        expect(Math.abs(main.peak - T0)).toBeLessThan(20000);
        // a 550 km overhead pass above 10° lasts about 7–9 minutes
        expect((main.los - main.aos) / 60000).toBeGreaterThan(6);
        expect((main.los - main.aos) / 60000).toBeLessThan(10);
        expect(SatelliteOrbit.elevation(orbit, station, main.aos)).toBeCloseTo(10, 0);
        expect(SatelliteOrbit.elevation(orbit, station, main.los)).toBeCloseTo(10, 0);
        // southbound: rises in the north, sets in the south
        expect(Math.abs(SatelliteOrbit.wrap180(main.aosAzimuth))).toBeLessThan(45);
        expect(Math.abs(SatelliteOrbit.wrap180(main.losAzimuth - 180))).toBeLessThan(45);
        expect(main.cut).toBe(false);
    });

    it('marks passes cut by the window', () => {
        const station = {lat: 0, lon: 0};
        const orbit = SatelliteOrbit.through(station, T0, 30, 550)!;
        const passes = SatelliteOrbit.passes(orbit, station, T0, T0 + 60000, {minElevation: 0});

        expect(passes).toHaveLength(1);
        expect(passes[0]!.cut).toBe(true);
        expect(passes[0]!.aos).toBe(T0);
        expect(passes[0]!.los).toBe(T0 + 60000);
    });

    it('finds the closest approach of two crossing orbits', () => {
        const place = {lat: 20, lon: -40};
        const tca = T0 + (25 * 60000);
        const a = SatelliteOrbit.through(place, tca, 53, 550)!;
        const b = SatelliteOrbit.through(place, tca, 97, 552, false)!;
        const c = SatelliteOrbit.closestApproach(a, b, T0, T0 + (50 * 60000));

        expect(Math.abs(c.time - tca)).toBeLessThan(2000);
        expect(c.distance).toBeLessThan(5);
        expect(c.speed).toBeGreaterThan(5);
        expect(c.where.lat).toBeCloseTo(20, 0);
        expect(c.where.lon).toBeCloseTo(-40, 0);
    });

    it('sizes the footprint and walks the ground track', () => {
        expect(SatelliteOrbit.footprint(550, 0)).toBeCloseTo(Math.acos(6371 / 6921) * 180 / Math.PI, 6);
        expect(SatelliteOrbit.footprint(550, 10)).toBeLessThan(SatelliteOrbit.footprint(550, 0));
        const orbit: SatOrbit = {altitude: 550, inclination: 53, raan: 0, phase: 0, epoch: T0};
        const track = SatelliteOrbit.groundTrack(orbit, T0, T0 + (SatelliteOrbit.period(orbit) * 1000), 40);
        expect(track).toHaveLength(41);
        expect(Math.max(...track.map((p) => p.lat))).toBeCloseTo(53, 0);
        const ring = SatelliteOrbit.ring(orbit, T0, 36);
        expect(ring).toHaveLength(37);
        ring.forEach((v) => expect(Math.hypot(...v)).toBeCloseTo(6921, 6));
        expect(angle(ring[0]!, SatelliteOrbit.ecef(orbit, T0))).toBeLessThan(1e-6);
    });

    it('knows when a satellite is in the Earth shadow', () => {
        const sun = SatelliteOrbit.sun(T0);
        const r = 6921;
        expect(SatelliteOrbit.inShadow([-sun[0] * r, -sun[1] * r, -sun[2] * r], T0)).toBe(true);
        expect(SatelliteOrbit.inShadow([sun[0] * r, sun[1] * r, sun[2] * r], T0)).toBe(false);
    });
});

describe('GlobeProjection', () => {
    it('projects the view centre to the middle and inverts screen points', () => {
        const view = {lat: 35, lon: -20};
        const c = GlobeProjection.project(GlobeProjection.unit(35, -20), view);
        expect(c.x).toBeCloseTo(0, 9);
        expect(c.y).toBeCloseTo(0, 9);
        expect(c.depth).toBeCloseTo(1, 9);

        const p = GlobeProjection.project(GlobeProjection.unit(50, 10), view);
        const back = GlobeProjection.invert(p.x, p.y, view)!;
        expect(back.lat).toBeCloseTo(50, 6);
        expect(back.lon).toBeCloseTo(10, 6);
        expect(GlobeProjection.invert(0.9, 0.9, view)).toBeNull();
        // north is up: a point north of the centre has y > 0
        expect(GlobeProjection.project(GlobeProjection.unit(45, -20), view).y).toBeGreaterThan(0);
        // east is right
        expect(GlobeProjection.project(GlobeProjection.unit(35, -10), view).x).toBeGreaterThan(0);
    });

    it('hides what is behind the Earth, but not what sticks out beside it', () => {
        const view = {lat: 0, lon: 0};
        const back = GlobeProjection.project(GlobeProjection.unit(0, 180), view);
        expect(GlobeProjection.visible(back)).toBe(false);
        const high = GlobeProjection.project([0, -1.5, 0.2], view);
        expect(high.depth).toBeLessThan(0.5);
        expect(GlobeProjection.visible(GlobeProjection.project([-0.1, 1.5, 0], view))).toBe(true);
        expect(GlobeProjection.visible(GlobeProjection.project([-1.1, 0.2, 0], view))).toBe(false);
    });

    it('eases the short way round and the zoom in log space', () => {
        const mid = GlobeProjection.lerp({lat: 0, lon: 170, zoom: 1}, {lat: 10, lon: -170, zoom: 4}, 0.5);
        expect(Math.abs(mid.lon)).toBeCloseTo(180, 6);
        expect(mid.lat).toBeCloseTo(5, 6);
        expect(mid.zoom).toBeCloseTo(2, 6);
    });

    it('draws small circles and great-circle arcs on the sphere', () => {
        const centre = {lat: 30, lon: 60};
        const u = GlobeProjection.unit(30, 60);
        for (const v of GlobeProjection.circle(centre, 12, 24)) {
            expect(angle(v, u)).toBeCloseTo(12, 6);
        }
        const arc = GlobeProjection.arc({lat: 0, lon: 0}, {lat: 0, lon: 90}, 4);
        expect(arc).toHaveLength(5);
        expect(angle(arc[2]!, GlobeProjection.unit(0, 45))).toBeLessThan(1e-6);
    });

    it('splits a path into visible and hidden runs that join', () => {
        const view = {lat: 0, lon: 0};
        const pts = [-60, -30, 0, 30, 60, 100, 130, 160].map((lon) => GlobeProjection.project(GlobeProjection.unit(0, lon), view));
        const runs = GlobeProjection.runs(pts);
        expect(runs.map((r) => r.visible)).toEqual([true, false]);
        expect(runs[0]!.points).toHaveLength(5);
        expect(runs[1]!.points[0]).toBe(runs[0]!.points[4]);
    });

    it('samples the land evenly over the sphere', () => {
        const dots = GlobeProjection.landDots(2);
        const n = dots.length / 3;
        const total = 41253 / 4;
        // about 29 % of the sphere is land (the data leaves Antarctica out)
        expect(n / total).toBeGreaterThan(0.2);
        expect(n / total).toBeLessThan(0.32);
        for (let i = 0; i < dots.length; i += 300) {
            expect(Math.hypot(dots[i]!, dots[i + 1]!, dots[i + 2]!)).toBeCloseTo(1, 5);
        }
        expect(GlobeProjection.landDots(2)).toBe(dots);
    });
});

describe('SatelliteGlobe', () => {
    beforeAll(() => FakeCanvas.install());

    const make = (): SatelliteGlobe => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const station = {lat: 58.38, lon: 26.72};
        const over = SatelliteOrbit.through(station, T0, 97.6, 550, false)!;

        return new SatelliteGlobe(host, {
            time: T0,
            paused: true,
            satellites: [
                {id: 'a', label: 'Alpha', orbit: over},
                {id: 'b', label: 'Beta', orbit: {altitude: 550, inclination: 53, raan: 100, phase: 200, epoch: T0}},
                {id: 'junk', kind: 'debris', orbit: over}
            ],
            stations: [{id: 'tartu', label: 'Tartu', ...station}, {id: 'down', lat: 0, lon: 0, offline: true}],
            markers: [{id: 'm', lat: 10, lon: 10, label: 'Here', pulse: true}],
            lights: [{lat: 52.5, lon: 13.4, weight: 0.8}]
        });
    };

    it('links stations to the satellites they see, never debris or offline stations', () => {
        const g = make();
        g.advance(0.1);
        const links = g.getLinks();
        expect(links.map((l) => `${l.satellite}-${l.station}`)).toEqual(['a-tartu']);
        expect(links[0]!.elevation).toBeGreaterThan(85);
        g.setLinks('none');
        expect(g.getLinks()).toEqual([]);
        g.destroy();
    });

    it('selects, reports points and places, and keeps inputs copied', () => {
        const g = make();
        const seen: Array<string | null> = [];
        g.on('select', (e) => seen.push(e.id));
        g.select('a').select('nope').select(null);
        expect(seen).toEqual(['a', null]);

        const sub = g.subpoint('a')!;
        expect(sub.lat).toBeCloseTo(58.38, 4);
        const list = g.getSatellites();
        list[0]!.orbit.altitude = 9999;
        expect(g.getSatellites()[0]!.orbit.altitude).toBe(550);

        const pt = g.pointOf('tartu');
        expect(pt).not.toBeNull();
        expect(g.pointOf('unknown')).toBeNull();
        g.destroy();
    });

    it('runs the clock only when not paused and follows the speed', () => {
        const g = make();
        g.advance(10);
        expect(g.getTime()).toBe(T0);
        g.setPaused(false).setSpeed(60).advance(2);
        expect(g.getTime()).toBe(T0 + 120000);
        expect(g.paused).toBe(false);
        g.destroy();
    });

    it('moves the view and clamps it', () => {
        const g = make();
        g.setView({lat: 120, lon: 200, zoom: 100});
        const v = g.getView();
        expect(v.lat).toBe(85);
        expect(v.lon).toBeCloseTo(-160, 9);
        expect(v.zoom).toBe(8);
        g.setFollow(true);
        expect(g.following).toBe(true);
        g.resetView();
        expect(g.following).toBe(false);
        g.destroy();
    });
});
