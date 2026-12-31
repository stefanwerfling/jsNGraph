import { WorkflowBadgeIcon, WorkflowConnectionStatus, WorkflowNodeStatus, WorkflowRunEvent, WorkflowRunStep } from './WorkflowTypes';

/** The status picture of a run at one moment (see {@link WorkflowRun.stateAt}). */
export interface WorkflowRunState {
    nodes: Map<string, {status: WorkflowNodeStatus; message?: string; icon?: WorkflowBadgeIcon}>;
    connections: Map<string, WorkflowConnectionStatus>;
    /** null = nothing dimmed. */
    runPath: {nodes: string[]; connections?: string[]} | null;
}

/**
 * Pure helpers over a recorded run (a list of {@link WorkflowRunEvent}s):
 * ordering, duration, the state at a moment, step times, and squeezing long
 * idle gaps. No DOM — `WorkflowReplay` applies the result to an editor.
 */
export class WorkflowRun {

    /** Events by time; events at the same time keep their recorded order. */
    public static sorted(events: readonly WorkflowRunEvent[]): WorkflowRunEvent[] {
        return events
            .map((e, i) => ({e, i}))
            .sort((a, b) => a.e.at - b.e.at || a.i - b.i)
            .map((x) => x.e);
    }

    /** Time of the last event (0 for an empty run). */
    public static duration(events: readonly WorkflowRunEvent[]): number {
        let end = 0;

        for (const e of events) {
            end = Math.max(end, e.at);
        }

        return end;
    }

    /** Distinct event times, ascending — the stops of step forward/back. */
    public static steps(events: readonly WorkflowRunEvent[]): number[] {
        return [...new Set(events.map((e) => e.at))].sort((a, b) => a - b);
    }

    /** The state after every event with `at <= time` (events must be sorted). */
    public static stateAt(sorted: readonly WorkflowRunEvent[], time: number): WorkflowRunState {
        const state: WorkflowRunState = {nodes: new Map(), connections: new Map(), runPath: null};

        for (const e of sorted) {
            if (e.at > time) {
                break;
            }
            WorkflowRun.apply(state, e);
        }

        return state;
    }

    /** Apply one event to a state in place. */
    public static apply(state: WorkflowRunState, e: WorkflowRunEvent): void {
        if ('clear' in e) {
            state.nodes.clear();
            state.connections.clear();
            state.runPath = null;
        } else if ('node' in e) {
            if (e.status === 'idle') {
                state.nodes.delete(e.node);
            } else {
                state.nodes.set(e.node, {
                    status: e.status,
                    ...e.message === undefined ? {} : {message: e.message},
                    ...e.icon === undefined ? {} : {icon: e.icon}
                });
            }
        } else if ('connection' in e) {
            if (e.state === null) {
                state.connections.delete(e.connection);
            } else {
                state.connections.set(e.connection, {...e.state});
            }
        } else {
            state.runPath = e.runPath === null ? null : {...e.runPath};
        }
    }

    /**
     * Shorten every pause between two event times to at most `maxGap` ms and
     * start the run at 0 — a run that waited minutes for an API replays in
     * seconds, while the order and the short gaps stay as recorded.
     */
    public static compress(events: readonly WorkflowRunEvent[], maxGap: number): WorkflowRunEvent[] {
        const sorted = WorkflowRun.sorted(events);
        const out: WorkflowRunEvent[] = [];
        let prev: number | null = null;
        let t = 0;

        for (const e of sorted) {
            if (prev !== null) {
                t += Math.min(e.at - prev, maxGap);
            }
            prev = e.at;
            out.push({...e, at: t});
        }

        return out;
    }

    /**
     * Events of a run from step records (e.g. a host's execution trace): the run path over all nodes at 0, each
     * step `running` at its start and its status at its end; a waiting step is `waiting` (with its icon) from its
     * start (repeated at its end, so the replay lasts as long as the steps). Times become relative to the earliest start (`origin`, default that start).
     */
    public static fromSteps(steps: readonly WorkflowRunStep[], origin?: number): WorkflowRunEvent[] {
        if (steps.length === 0) {
            return [];
        }

        const t0 = origin ?? Math.min(...steps.map((s) => s.start));
        const nodes = [...new Set(steps.map((s) => s.node))];
        const events: WorkflowRunEvent[] = [{at: 0, runPath: {nodes}}];
        const info = (s: WorkflowRunStep): {message?: string; icon?: WorkflowBadgeIcon} => ({
            ...s.message === undefined ? {} : {message: s.message},
            ...s.icon === undefined ? {} : {icon: s.icon}
        });

        for (const s of [...steps].sort((a, b) => a.start - b.start)) {
            const start = Math.max(0, s.start - t0);
            const end = Math.max(start, s.end - t0);

            if (s.status === 'waiting') {
                events.push({at: start, node: s.node, status: 'waiting', ...info(s)});
                if (end > start) {
                    events.push({at: end, node: s.node, status: 'waiting', ...info(s)});
                }
                continue;
            }

            events.push({at: start, node: s.node, status: 'running'});

            if (s.status !== 'running') {
                events.push({at: end, node: s.node, status: s.status, ...info(s)});
            }
        }

        return WorkflowRun.sorted(events);
    }

    /** Whether anything went wrong in this run: the times of error events. */
    public static errorTimes(events: readonly WorkflowRunEvent[]): number[] {
        return WorkflowRun.steps(events.filter((e) =>
            ('node' in e && e.status === 'error') || ('connection' in e && e.state?.status === 'error')));
    }

}
