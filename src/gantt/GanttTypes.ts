/** Someone who works on tasks: shown as an initials chip (or picture) on the bars. */
export interface GanttPerson {
    id: string;
    name: string;
    /** Chip text; default = first letters of the first two words of `name`. */
    initials?: string;
    /** Chip colour (any CSS colour). */
    color?: string;
    /** Picture URL for the chip (cover-cropped), else the initials. */
    image?: string;
    role?: string;
}

/** A project: one summary row with its tasks below. */
export interface GanttGroup {
    id: string;
    label: string;
    sublabel?: string;
    /** Accent of the group and the default colour of its tasks. */
    color?: string;
    /** Only the summary row is shown. */
    collapsed?: boolean;
}

/** One bar (or a milestone diamond). Dates are 'YYYY-MM-DD' days, `end` inclusive. */
export interface GanttTask {
    id: string;
    group: string;
    label: string;
    start: string;
    end: string;
    people?: string[];
    color?: string;
    milestone?: boolean;
    /** Marks the task finished (drawn muted with a tick). */
    done?: boolean;
    /** Free data for the host. */
    data?: unknown;
}

export interface GanttData {
    people?: GanttPerson[];
    groups: GanttGroup[];
    tasks: GanttTask[];
}
