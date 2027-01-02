export type FamilyGender = 'm' | 'f' | 'u';

/** A dated, placed life event (dates as free text: '1921', '12 Mar 1921', 'abt. 1870'). */
export interface FamilyEvent {
    date?: string;
    place?: string;
}

export interface FamilyPerson {
    id: string;
    given: string;
    surname?: string;
    /** Surname at birth when it differs ("née"). */
    birthName?: string;
    gender?: FamilyGender;
    birth?: FamilyEvent;
    death?: FamilyEvent;
    /** Living people can be shown without dates. */
    living?: boolean;
    /** Portrait URL (data: URLs work); initials otherwise. */
    photo?: string;
    /** Count badge (e.g. record hints waiting to be reviewed); 0 hides it. */
    hints?: number;
    data?: unknown;
}

/** Two partners (or one) and their children. */
export interface FamilyUnion {
    id: string;
    partners: readonly string[];
    children: readonly string[];
    kind?: 'married' | 'partners' | 'divorced';
    date?: string;
    place?: string;
}

export interface FamilyData {
    people: readonly FamilyPerson[];
    unions: readonly FamilyUnion[];
}

export interface FamilyRect {
    x: number;
    y: number;
    w: number;
    h: number;
}
