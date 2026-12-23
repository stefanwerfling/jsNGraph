/**
 * jsngraph/gantt — project timelines: GanttTimeline (project summary rows with a
 * milestone, task pills with people chips, week ticks, today line, drag to
 * reschedule / resize, person filter) and the pure GanttLayout. Importing this
 * subpath alone keeps the other parts out of a bundle; `jsngraph` itself still
 * exports everything.
 */
export { GanttTimeline } from './gantt/GanttTimeline';
export type { GanttTheme, GanttTimelineOptions, GanttChange, GanttTimelineEvents } from './gantt/GanttTimeline';
export { GanttLayout } from './gantt/GanttLayout';
export type { GanttRow, GanttGroupStats, GanttDragMode, GanttBox } from './gantt/GanttLayout';
export { GanttStyles } from './gantt/GanttStyles';
export type { GanttPerson, GanttGroup, GanttTask, GanttData } from './gantt/GanttTypes';
