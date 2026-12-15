/** Power at one moment, all in kW. */
export interface EnergyFlows {
    /** PV output (≥ 0). */
    solar: number;
    /** House load without the car (≥ 0). */
    home: number;
    /** Car charger (≥ 0). */
    ev: number;
    /** > 0 charging the battery, < 0 discharging. */
    battery: number;
    /** > 0 importing from the grid, < 0 exporting. */
    grid: number;
}

export interface BatterySpec {
    /** Usable capacity in kWh. */
    capacity: number;
    /** Kept for outages, share 0…1 (default 0.2). */
    reserve?: number;
    /** Max charge / discharge power in kW (default 5). */
    maxCharge?: number;
    maxDischarge?: number;
    /** Round-trip efficiency, applied on charging (default 0.95). */
    efficiency?: number;
}

/** A tariff period: from hour (inclusive) to hour (exclusive), price per kWh. */
export interface TariffPeriod {
    from: number;
    to: number;
    price: number;
    label?: string;
}

export interface SolarOptions {
    /** Peak kW on a clear day. */
    peak: number;
    sunrise?: number;
    sunset?: number;
    /** 0 = clear, 1 = overcast. */
    clouds?: number;
    /** Varies the passing clouds. */
    seed?: number;
}

export interface LoadOptions {
    /** Base load kW (default 0.35). */
    base?: number;
    /** Morning peak kW at 7:30 (default 1.2). */
    morning?: number;
    /** Evening peak kW at 19:00 (default 2.2). */
    evening?: number;
    /** Daytime load kW, someone at home (default 0.6). */
    day?: number;
    seed?: number;
}

export interface EvOptions {
    /** Charging window in hours. */
    from: number;
    to: number;
    /** Charger power kW. */
    power: number;
    /** Only charge from surplus solar (default false = charge at full power in the window). */
    solarOnly?: boolean;
}

export interface SimulationOptions {
    solar: SolarOptions;
    load?: LoadOptions;
    battery: BatterySpec;
    /** State of charge at midnight, 0…1 (default 0.4). */
    startSoc?: number;
    ev?: EvOptions | null;
    tariff?: TariffPeriod[];
    /** Paid per exported kWh (default 0.08). */
    feedIn?: number;
    /** Minutes per step (default 5). */
    step?: number;
    /** Grid-charge the battery in the cheapest period up to this share (default none). */
    gridChargeTo?: number;
}

export interface EnergySample extends EnergyFlows {
    /** Hour of the day (fractional). */
    t: number;
    /** State of charge after this step, 0…1. */
    soc: number;
    /** Import price at t. */
    price: number;
}

export interface EnergyTotals {
    produced: number;
    consumed: number;
    imported: number;
    exported: number;
    charged: number;
    discharged: number;
    /** Share of the consumption not taken from the grid, 0…1. */
    selfSufficiency: number;
    /** Share of the production used on site, 0…1. */
    selfConsumption: number;
    /** Paid for imports minus credit for exports. */
    cost: number;
    /** What the same consumption would have cost from the grid alone. */
    costWithout: number;
    savings: number;
    peakSolar: number;
    peakAt: number;
}

export interface EnergyDay {
    samples: EnergySample[];
    totals: EnergyTotals;
}

/**
 * The energy of one house: a solar curve, a load profile, and the dispatch that
 * decides where the power goes — solar serves the house and the car first, a
 * surplus charges the battery and the rest is exported; a deficit comes from
 * the battery down to its reserve and then from the grid. `simulate` walks a
 * whole day and adds up kWh and money. Pure and deterministic.
 */
export class EnergyModel {

    /** PV output in kW at an hour: a sine arch between sunrise and sunset, dimmed by clouds that pass. */
    public static solarAt(hour: number, o: SolarOptions): number {
        const rise = o.sunrise ?? 6.5, set = o.sunset ?? 19.5;

        if (hour <= rise || hour >= set) {
            return 0;
        }

        const s = Math.sin((Math.PI * (hour - rise)) / (set - rise));
        const clouds = Math.max(0, Math.min(1, o.clouds ?? 0));
        const passing = clouds > 0 ? EnergyModel.noise(hour * 2.3, o.seed ?? 1) : 0;
        const dim = 1 - clouds * (0.45 + 0.45 * passing);

        return o.peak * s ** 1.35 * Math.max(0.05, dim);
    }

    /** House load in kW: base, a morning and an evening bump, a little daytime use, some jitter. */
    public static loadAt(hour: number, o: LoadOptions = {}): number {
        const bump = (c: number, w: number): number => Math.exp(-(((hour - c) / w) ** 2));
        const base = o.base ?? 0.35;
        const v = base + (o.morning ?? 1.2) * bump(7.5, 0.9) + (o.evening ?? 2.2) * bump(19.2, 1.6) + (o.day ?? 0.6) * bump(13, 3);

        return v * (0.88 + 0.24 * EnergyModel.noise(hour * 5.1, o.seed ?? 7));
    }

    /** Price per kWh at an hour (the last matching period; 0 when none matches). */
    public static priceAt(hour: number, tariff: readonly TariffPeriod[]): number {
        const h = ((hour % 24) + 24) % 24;
        let price = 0;

        for (const p of tariff) {
            const inside = p.from <= p.to ? h >= p.from && h < p.to : h >= p.from || h < p.to;

            if (inside) {
                price = p.price;
            }
        }

        return price;
    }

    /**
     * Where the power goes now. `soc` 0…1, `hours` = length of the step (limits
     * what the battery can take or give before it is full / at its reserve).
     */
    public static dispatch(solar: number, home: number, ev: number, soc: number, battery: BatterySpec, hours = 1 / 12, gridCharge = 0): EnergyFlows {
        const cap = Math.max(0, battery.capacity);
        const reserve = battery.reserve ?? 0.2;
        const eff = battery.efficiency ?? 0.95;
        const room = Math.max(0, (1 - soc) * cap) / Math.max(1e-9, hours * eff);
        const avail = Math.max(0, (soc - reserve) * cap) / Math.max(1e-9, hours);
        const maxC = Math.min(battery.maxCharge ?? 5, room);
        const maxD = Math.min(battery.maxDischarge ?? 5, avail);
        const need = home + ev;
        const surplus = solar - need;
        let bat = 0;

        if (surplus > 0) {
            bat = Math.min(surplus, maxC);
        } else {
            bat = -Math.min(-surplus, maxD);
        }
        if (gridCharge > 0 && bat < gridCharge) {
            bat = Math.min(maxC, gridCharge);
        }

        const grid = need + bat - solar;

        return {solar, home, ev, battery: Math.abs(bat) < 1e-12 ? 0 : bat, grid: Math.abs(grid) < 1e-9 ? 0 : grid};
    }

    /** One day in steps of `step` minutes. */
    public static simulate(o: SimulationOptions): EnergyDay {
        const step = o.step ?? 5;
        const hours = step / 60;
        const tariff = o.tariff ?? [{from: 0, to: 24, price: 0.3}];
        const feedIn = o.feedIn ?? 0.08;
        const cheapest = Math.min(...tariff.map((p) => p.price));
        const eff = o.battery.efficiency ?? 0.95;
        const samples: EnergySample[] = [];
        let soc = Math.max(0, Math.min(1, o.startSoc ?? 0.4));

        for (let m = 0; m < 24 * 60; m += step) {
            const t = (m + step / 2) / 60;
            const solar = EnergyModel.solarAt(t, o.solar);
            const home = EnergyModel.loadAt(t, o.load);
            const price = EnergyModel.priceAt(t, tariff);
            let ev = 0;

            if (o.ev) {
                const inside = o.ev.from <= o.ev.to ? t >= o.ev.from && t < o.ev.to : t >= o.ev.from || t < o.ev.to;

                if (inside) {
                    ev = o.ev.solarOnly ? Math.max(0, Math.min(o.ev.power, solar - home)) : o.ev.power;
                }
            }

            const gridCharge = o.gridChargeTo !== undefined && price <= cheapest && soc < o.gridChargeTo ? (o.battery.maxCharge ?? 5) : 0;
            const f = EnergyModel.dispatch(solar, home, ev, soc, o.battery, hours, gridCharge);

            soc += (f.battery > 0 ? f.battery * eff : f.battery) * hours / Math.max(1e-9, o.battery.capacity);
            soc = Math.max(0, Math.min(1, soc));
            samples.push({...f, t, soc, price});
        }

        return {samples, totals: EnergyModel.totals(samples, hours, feedIn)};
    }

    /** kWh and money over samples of `hours` length each. */
    public static totals(samples: readonly EnergySample[], hours: number, feedIn = 0.08): EnergyTotals {
        const t: EnergyTotals = {produced: 0, consumed: 0, imported: 0, exported: 0, charged: 0, discharged: 0, selfSufficiency: 0, selfConsumption: 0,
            cost: 0, costWithout: 0, savings: 0, peakSolar: 0, peakAt: 0};

        for (const s of samples) {
            const use = s.home + s.ev;

            t.produced += s.solar * hours;
            t.consumed += use * hours;
            t.imported += Math.max(0, s.grid) * hours;
            t.exported += Math.max(0, -s.grid) * hours;
            t.charged += Math.max(0, s.battery) * hours;
            t.discharged += Math.max(0, -s.battery) * hours;
            t.cost += Math.max(0, s.grid) * hours * s.price - Math.max(0, -s.grid) * hours * feedIn;
            t.costWithout += use * hours * s.price;
            if (s.solar > t.peakSolar) {
                t.peakSolar = s.solar;
                t.peakAt = s.t;
            }
        }
        t.selfSufficiency = t.consumed > 0 ? Math.max(0, Math.min(1, 1 - t.imported / t.consumed)) : 0;
        t.selfConsumption = t.produced > 0 ? Math.max(0, Math.min(1, 1 - t.exported / t.produced)) : 0;
        t.savings = t.costWithout - t.cost;

        return t;
    }

    /** The sample at an hour, linearly blended between its neighbours. */
    public static at(samples: readonly EnergySample[], hour: number): EnergySample | null {
        if (samples.length === 0) {
            return null;
        }

        const first = samples[0]!, last = samples[samples.length - 1]!;

        if (hour <= first.t) {
            return {...first};
        }
        if (hour >= last.t) {
            return {...last};
        }

        let lo = 0, hi = samples.length - 1;

        while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;

            if (samples[mid]!.t <= hour) {
                lo = mid;
            } else {
                hi = mid;
            }
        }

        const a = samples[lo]!, b = samples[hi]!;
        const k = (hour - a.t) / (b.t - a.t);
        const mix = (x: number, y: number): number => x + (y - x) * k;

        return {t: hour, solar: mix(a.solar, b.solar), home: mix(a.home, b.home), ev: mix(a.ev, b.ev), battery: mix(a.battery, b.battery),
            grid: mix(a.grid, b.grid), soc: mix(a.soc, b.soc), price: k < 0.5 ? a.price : b.price};
    }

    /** Totals of the samples up to an hour (what happened "so far today"). */
    public static until(day: EnergyDay, hour: number, feedIn = 0.08): EnergyTotals {
        const hours = day.samples.length > 1 ? day.samples[1]!.t - day.samples[0]!.t : 1 / 12;

        return EnergyModel.totals(day.samples.filter((s) => s.t <= hour), hours, feedIn);
    }

    /** Hours until the battery is full at the current charge power (Infinity when not charging). */
    public static timeToFull(soc: number, power: number, battery: BatterySpec): number {
        if (power <= 0) {
            return soc >= 1 ? 0 : Infinity;
        }

        return ((1 - soc) * battery.capacity) / (power * (battery.efficiency ?? 0.95));
    }

    /** Hours the battery above its reserve carries a load. */
    public static runtime(soc: number, load: number, battery: BatterySpec): number {
        if (load <= 0) {
            return Infinity;
        }

        return Math.max(0, soc - (battery.reserve ?? 0.2)) * battery.capacity / load;
    }

    /** Smooth value noise 0…1, deterministic per seed. */
    public static noise(x: number, seed: number): number {
        const i = Math.floor(x), f = x - i;
        const h = (n: number): number => {
            const s = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453;

            return s - Math.floor(s);
        };
        const u = f * f * (3 - 2 * f);

        return h(i) * (1 - u) + h(i + 1) * u;
    }
}
