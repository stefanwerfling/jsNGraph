export interface OfficeTeam {
    id: string;
    label: string;
    color: string;
    /** Zone of the floor plan the team sits in. */
    zone?: string;
}

export interface OfficePerson {
    id: string;
    name: string;
    team: string;
    role?: string;
    /** Own desk (sits there when it is free). */
    desk?: string;
    /** Badge number shown on the card. */
    badge?: string;
}

export type OfficeLeaveKind = 'vacation' | 'sick' | 'training' | 'parental' | 'other';
export type OfficeLeaveStatus = 'pending' | 'approved' | 'declined';

export interface OfficeLeave {
    id: string;
    person: string;
    /** First and last day, inclusive ('YYYY-MM-DD'). */
    from: string;
    to: string;
    kind: OfficeLeaveKind;
    status: OfficeLeaveStatus;
    note?: string;
}

/** One badge-in (and maybe out) on a day; minutes after midnight. */
export interface OfficeVisit {
    person: string;
    day: string;
    in: number;
    out?: number;
    desk?: string | null;
}

/** The desks the roster may hand out (from the floor plan). */
export interface OfficeSeat {
    id: string;
    zone?: string;
    kind?: 'fixed' | 'hot';
}

export interface OfficeRosterData {
    teams: OfficeTeam[];
    people: OfficePerson[];
    desks: OfficeSeat[];
    leaves?: OfficeLeave[];
    visits?: OfficeVisit[];
    /** Declared remote days. */
    remote?: Array<{person: string; day: string}>;
}

export type OfficeStatus = 'office' | 'remote' | 'leave' | 'absent';

export interface OfficeTapResult {
    kind: 'in' | 'out' | 'full' | 'unknown';
    person: string;
    /** Desk taken (in) or freed (out). */
    desk: string | null;
    /** The visit was on approved leave (the tap still counts). */
    onLeave?: boolean;
}

export interface OfficeMoveResult {
    person: string;
    from: string;
    to: string;
    /** Desk change when the person was in (from → to), else null. */
    desk: {from: string | null; to: string | null} | null;
}

export interface OfficeDayCount {
    day: string;
    office: number;
    remote: number;
    leave: number;
    absent: number;
}

/**
 * Pure office state behind a badge dashboard: who belongs to which team, who
 * badged in on which day and sits where, declared remote days and leave
 * requests. `tap` toggles a person in / out and hands out a desk (own desk if
 * free, else a free desk in the team's zone, else any free one); `move`
 * changes the team and re-seats someone who is in; `approve` / `decline`
 * settle leave. Status per day: office (badged) › leave (approved) › remote ›
 * absent. No DOM, no clock — days and minutes come in from the host.
 */
export class OfficeRoster {

    private teams: OfficeTeam[];
    private people: OfficePerson[];
    private desks: OfficeSeat[];
    private leaves: OfficeLeave[];
    private visits: OfficeVisit[];
    private remote: Set<string>;

    public constructor(data: OfficeRosterData) {
        this.teams = data.teams.map((t) => ({...t}));
        this.people = data.people.map((p) => ({...p}));
        this.desks = data.desks.map((d) => ({...d}));
        this.leaves = (data.leaves ?? []).map((l) => ({...l}));
        this.visits = (data.visits ?? []).map((v) => ({...v}));
        this.remote = new Set((data.remote ?? []).map((r) => `${r.person}|${r.day}`));
    }

    // ── read ──

    public getTeams(): OfficeTeam[] {
        return this.teams.map((t) => ({...t}));
    }

    public getPeople(): OfficePerson[] {
        return this.people.map((p) => ({...p}));
    }

    public getPerson(id: string): OfficePerson | null {
        const p = this.people.find((x) => x.id === id);

        return p ? {...p} : null;
    }

    public getTeam(id: string): OfficeTeam | null {
        const t = this.teams.find((x) => x.id === id);

        return t ? {...t} : null;
    }

    public getLeaves(): OfficeLeave[] {
        return this.leaves.map((l) => ({...l}));
    }

    public getVisits(day?: string): OfficeVisit[] {
        return this.visits.filter((v) => day === undefined || v.day === day).map((v) => ({...v}));
    }

    /** Desk → person of everyone badged in (no out yet) on `day`. */
    public seated(day: string): Map<string, string> {
        const out = new Map<string, string>();

        for (const v of this.visits) {
            if (v.day === day && v.out === undefined && v.desk) {
                out.set(v.desk, v.person);
            }
        }

        return out;
    }

    /** The open visit of a person on `day`, if any. */
    public openVisit(person: string, day: string): OfficeVisit | null {
        const v = this.visits.find((x) => x.person === person && x.day === day && x.out === undefined);

        return v ? {...v} : null;
    }

    public isIn(person: string, day: string): boolean {
        return this.openVisit(person, day) !== null;
    }

    /** Approved leave of a person covering `day`. */
    public leaveOn(person: string, day: string, status: OfficeLeaveStatus = 'approved'): OfficeLeave | null {
        const l = this.leaves.find((x) => x.person === person && x.status === status && x.from <= day && day <= x.to);

        return l ? {...l} : null;
    }

    public status(person: string, day: string): OfficeStatus {
        if (this.visits.some((v) => v.person === person && v.day === day)) {
            return 'office';
        }
        if (this.leaveOn(person, day) !== null) {
            return 'leave';
        }
        if (this.remote.has(`${person}|${day}`)) {
            return 'remote';
        }

        return 'absent';
    }

    /** Head counts per day (optionally one team). */
    public attendance(days: readonly string[], team?: string): OfficeDayCount[] {
        const who = this.people.filter((p) => team === undefined || p.team === team);

        return days.map((day) => {
            const c: OfficeDayCount = {day, office: 0, remote: 0, leave: 0, absent: 0};

            for (const p of who) {
                c[this.status(p.id, day)]++;
            }

            return c;
        });
    }

    /** People inside at each `step` minutes from `from` to `to` on `day` (a visit counts while in ≤ t < out). */
    public hourly(day: string, from = 7 * 60, to = 20 * 60, step = 30, now = Infinity): number[] {
        const out: number[] = [];
        const vs = this.visits.filter((v) => v.day === day);

        for (let t = from; t <= to; t += step) {
            out.push(t > now ? NaN : vs.filter((v) => v.in <= t && (v.out ?? Infinity) > t).length);
        }

        return out;
    }

    /** Taken / total desks on `day`. */
    public utilisation(day: string): {taken: number; total: number; share: number} {
        const taken = this.seated(day).size, total = this.desks.length;

        return {taken, total, share: total > 0 ? taken / total : 0};
    }

    /** The desk `tap` would hand to a person now (null = floor full). */
    public seatFor(person: string, day: string): string | null {
        const p = this.people.find((x) => x.id === person);

        if (!p) {
            return null;
        }

        const taken = this.seated(day);
        const free = (d: OfficeSeat): boolean => !taken.has(d.id);
        const owners = new Set(this.people.filter((x) => x.id !== person && x.desk).map((x) => x.desk!));
        const zone = this.teams.find((t) => t.id === p.team)?.zone;

        if (p.desk && this.desks.some((d) => d.id === p.desk) && !taken.has(p.desk)) {
            return p.desk;
        }

        // in the team's zone: hot desks first, then fixed desks whose owner is not in
        const inZone = this.desks.filter((d) => zone !== undefined && d.zone === zone && free(d));
        const pick = inZone.find((d) => d.kind === 'hot') ?? inZone.find((d) => !owners.has(d.id)) ?? inZone[0]
            ?? this.desks.find((d) => free(d) && d.kind === 'hot') ?? this.desks.find((d) => free(d) && !owners.has(d.id))
            ?? this.desks.find(free);

        return pick?.id ?? null;
    }

    // ── change ──

    /** Badge tap: in when out, out when in. */
    public tap(person: string, day: string, minute: number): OfficeTapResult {
        if (!this.people.some((p) => p.id === person)) {
            return {kind: 'unknown', person, desk: null};
        }

        const open = this.visits.find((v) => v.person === person && v.day === day && v.out === undefined);

        if (open) {
            open.out = Math.max(open.in, minute);

            return {kind: 'out', person, desk: open.desk ?? null};
        }

        const desk = this.seatFor(person, day);

        if (desk === null) {
            return {kind: 'full', person, desk: null};
        }
        this.visits.push({person, day, in: minute, desk});

        const leave = this.leaveOn(person, day) !== null;

        return {kind: 'in', person, desk, ...(leave ? {onLeave: true} : {})};
    }

    /** Moves a person to another team; someone who is in on `day` changes desk into the new zone. */
    public move(person: string, team: string, day: string): OfficeMoveResult | null {
        const p = this.people.find((x) => x.id === person);

        if (!p || !this.teams.some((t) => t.id === team) || p.team === team) {
            return null;
        }

        const from = p.team;
        const zone = this.teams.find((t) => t.id === team)?.zone;
        const own = this.desks.find((d) => d.id === p.desk);

        p.team = team;
        if (own && own.zone !== zone) {
            delete p.desk;
        }

        const open = this.visits.find((v) => v.person === person && v.day === day && v.out === undefined);
        let desk: OfficeMoveResult['desk'] = null;

        if (open) {
            const old = open.desk ?? null;
            const oldZone = this.desks.find((d) => d.id === old)?.zone;

            if (oldZone !== zone) {
                open.desk = null;

                const next = this.seatFor(person, day);

                open.desk = next ?? old;
                desk = {from: old, to: open.desk};
            }
        }

        return {person, from, to: team, desk};
    }

    /** Gives a person an own desk (null = none). */
    public assignDesk(person: string, desk: string | null): void {
        const p = this.people.find((x) => x.id === person);

        if (!p) {
            return;
        }
        if (desk === null) {
            delete p.desk;
        } else {
            p.desk = desk;
        }
    }

    public request(leave: OfficeLeave): void {
        this.leaves = this.leaves.filter((l) => l.id !== leave.id);
        this.leaves.push({...leave});
    }

    public approve(id: string): OfficeLeave | null {
        return this.settle(id, 'approved');
    }

    public decline(id: string): OfficeLeave | null {
        return this.settle(id, 'declined');
    }

    public setRemote(person: string, day: string, on: boolean): void {
        if (on) {
            this.remote.add(`${person}|${day}`);
        } else {
            this.remote.delete(`${person}|${day}`);
        }
    }

    // ── days ──

    /** `count` days from `from` ('YYYY-MM-DD'), skipping Saturdays and Sundays unless `weekends`. */
    public static days(from: string, count: number, weekends = false): string[] {
        const out: string[] = [];
        let t = OfficeRoster.toUtc(from);

        while (out.length < count) {
            const wd = new Date(t).getUTCDay();

            if (weekends || (wd !== 0 && wd !== 6)) {
                out.push(new Date(t).toISOString().slice(0, 10));
            }
            t += 86400000;
        }

        return out;
    }

    /** Monday of the week of `day`. */
    public static monday(day: string): string {
        const t = OfficeRoster.toUtc(day), wd = (new Date(t).getUTCDay() + 6) % 7;

        return new Date(t - wd * 86400000).toISOString().slice(0, 10);
    }

    /** `day` shifted by `n` calendar days. */
    public static shift(day: string, n: number): string {
        return new Date(OfficeRoster.toUtc(day) + n * 86400000).toISOString().slice(0, 10);
    }

    /** Weekdays (Mon–Fri) a leave covers. */
    public static workdays(from: string, to: string): number {
        let n = 0;

        for (let t = OfficeRoster.toUtc(from), end = OfficeRoster.toUtc(to); t <= end; t += 86400000) {
            const wd = new Date(t).getUTCDay();

            n += wd !== 0 && wd !== 6 ? 1 : 0;
        }

        return n;
    }

    /** "08:05" from minutes after midnight. */
    public static clock(minute: number): string {
        const m = Math.max(0, Math.round(minute));

        return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    }

    private settle(id: string, status: OfficeLeaveStatus): OfficeLeave | null {
        const l = this.leaves.find((x) => x.id === id);

        if (!l) {
            return null;
        }
        l.status = status;

        return {...l};
    }

    private static toUtc(day: string): number {
        const [y, m, d] = day.split('-').map(Number);

        return Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1);
    }

}
