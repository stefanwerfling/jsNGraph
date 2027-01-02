# jsNGraph

TypeScript library (ESM/CJS + browser IIFE via `tsup`). Owner: Stefan Werfling —
https://github.com/stefanwerfling/jsNGraph

Status: V1 working — interactive network topology graph on Canvas, force-directed layout,
hover/click/drag, dark/light themes, live node/edge updates. Zero runtime dependencies.

## What is jsNGraph?

An embeddable network-monitoring-style graph: nodes are devices (router/server/database/PC/
laptop/tablet/generic) with a status ring and load, edges are colored green→yellow→red by
traffic load with animated traffic dots. Visual reference: yFiles' network monitoring demo
(https://www.yfiles.com/demos/showcase/networkmonitoring/) — not a pixel clone (proprietary,
no visual access during development), but matching in spirit: dark/light theme, device icons,
load-colored/animated edges, click-to-open detail panel with a load bar.

Consumers: meant to be dropped into other projects (e.g. Loki's admin UI) either as an npm
package or, since some consumers are plain-`<script>` pages with no build step, as the built
`dist/jsngraph.global.js` IIFE bundle (`window.JSNGraph.NGraph`).

## Layout (`src/`, all TypeScript)

- `index.ts` — public exports (`NGraph`, types, `Theme`).
- `NGraph.ts` — the public entry class. Owns the canvas, the node/edge maps, the render loop
  (`requestAnimationFrame`), and wires layout + renderer + interaction + tooltip/panel together.
  `setData`/`addNode`/`updateNode`/`removeNode` (+ edge equivalents), `setTheme`, `on`/`off`
  (`nodeHover`/`nodeClick`), `destroy`.
- `model/` — `NGraphTypes.ts` (public input shapes: `NGraphNodeData`, `NGraphEdgeData`,
  `NodeKind`, `NodeStatus`), `GraphNode.ts` / `GraphEdge.ts` (runtime state: position/velocity/
  radius on top of the data, `updateFrom` for live patches).
- `layout/ForceLayout.ts` — custom O(n²) force-directed layout (repulsion + edge springs +
  centering), no d3-force dependency. Has a distance floor and per-tick speed cap on the
  repulsion term (a naive 1/d² force is numerically unstable when two nodes start coincident —
  this bit for real during development, see `test/ForceLayout.test.ts`), plus a hard
  collision-resolution pass so nodes never visually overlap regardless of force tuning.
- `render/` — `CanvasRenderer.ts` (draws grid/edges/traffic-dots/nodes/labels each frame),
  `NodeIcons.ts` (hand-drawn device glyphs, no icon font/image assets), `Theme.ts`
  (`ThemeTokens` + built-in `dark`/`light` palettes).
  Optional WebGL2 layer (J11, `renderer: 'webgl' | 'auto'`, `webglMinNodes` default 50 000):
  `WebGLLayer.ts` is a second canvas *under* the 2d one. `CanvasRenderer.draw(scene, bulk)` then
  leaves the 2d canvas transparent and hands plain straight edges (+ arrowheads) and plain dots
  to the `BulkSink` (`BulkBuffers.ts`, pure, tested) instead of drawing them; the layer draws
  them as three instanced draw calls. Everything with detail (cards, circles with icons, rings,
  hover/selection/highlight, labels, curves, dashes, hulls, overlays, clusters, lasso) stays 2d.
  Accepted differences: the bulk is always under all 2d content (the dot grid and hulls draw
  over GL edges; a curved/dashed edge can lie over a GL dot). No WebGL2 or a lost context →
  back to 2d for good (`activeRenderer` says which drew). Atlas example has a toggle; 100k
  nodes zoomed out: ~70 → ~14 ms/frame, with all edges ~190 → ~38 ms (CPU-side loop remains).
- `interaction/InteractionController.ts` — manual canvas hit-testing (circle-vs-pointer) for
  hover/click/drag-to-reposition, since there are no per-node DOM elements to attach listeners to.
- `ui/` — `Tooltip.ts` (hover), `NodePanel.ts` (click-to-open detail panel: name/IP/status/load
  bar) — both plain DOM+CSS overlays positioned over the canvas, not canvas-drawn (crisper text,
  no charting dependency needed for one bar).
- `util/EventEmitter.ts` — tiny typed pub/sub backing `NGraph.on`/`off`.
- `rect/` — a secondary, standalone export: a DOM+SVG "rect element" diagram kit for
  wiring-diagram visuals. Blocks: `RectBox` (labeled block, optional `glow`), `RectGroup`
  (nested container frame). Mini-charts (`RectCharts.ts`): `Heatmap`, `BarStrip`,
  `FeatureColumn`, `Sparkline`, `Scatter` (opt. axes/target), `Network` (layered node-link),
  `Matrix` (axis-labeled grid), `Timeline` (opt. cursor/ticks). `BarStrip`, `Sparkline` and
  `Timeline` also have a data mode (`values`/`series`, `titles`, `colors`, `max`/`yMin`, `fluid`;
  any CSS colour incl. `var(--x)`), geometry in the pure `RectChartData.ts`. Labels (`RectLabels.ts`):
  `RectHeader`, `RectChip`, `RectLegend`. Reference panels (`RectReference.ts`): `RectSymbols`
  (glyph·name·type·note key) and `RectGlossary` (term·definition). Connectors: `RectArrow`/`RectPipeline` — directional
  (`RectDirection`), labeled, optionally `animated` (flowing dashes) or `dots` (travelling dots);
  plus `RectConnectors.ts` `RectElbow` (right-angle L-route), `RectBranch` (1→n fan-out) and
  `RectLoop` (curved feedback / self-loop — recurrence you can watch dots travel around).
  Charts also take motion: `Heatmap.scan`, `Timeline.sweep`, `RectBox.glow`. Opt-in CSS animations
  inject one keyframe `<style>` once via `RectAnim`; chart motion uses self-contained SMIL.
  `RectBoard` (`RectBoard.ts`) is the composition layer: `add(el, x, y, id)` places any element
  on one pan/zoom camera; `connect(fromId, toId, opts)` auto-routes a connector between two placed
  boxes from their live geometry (curve/orthogonal/straight, arrowed, animated/dots, into a
  behind-the-boxes SVG overlay); and `story([ids], {onStep})` turns wheel/arrow input into smooth
  camera fly-throughs — the scrollytelling the explainer runs on.
  With `editable: true` (J12) it is an editor surface: items drag (grid snap, Alt bypasses) and
  resize, side anchors (`data-rb="anchor"`, default dots injected unless the host renders its own)
  draw connectors, the selected connector's end handles reroute, click/Shift/Ctrl-band select,
  `dragPartners` lets a frame carry its contents, `layer: 'back'` puts frames under the connector
  overlay. The host owns the document: one `commit` event per finished gesture (move / resize /
  connect / reroute with before/after — the undo hook), plus `select`, `edgeSelect`, `band`,
  `*DblClick`; it re-syncs with `update`, `setEdges`, `clear` + `add`. `RectHistory<T>` is a generic
  snapshot undo stack; geometry (anchors, curves, snap, overlap) is pure in `RectBoardGeometry.ts`.
  Default edit styles are injected once with zero-specificity `:where()` rules (`RectAnim`). Deterministic (`RectRandom`),
  inline-styled like the other DOM overlays — no stylesheet for static use, zero deps. Not
  canvas/graph-related; shares the package because consumers compose it alongside NGraph (see
  `examples/explainer.html`). All exported from `index.ts`.
- `modelview/` — a third, standalone export: `ModelView`, an interactive pan/zoom
  model-architecture viewer on its own canvas (hfviewer.com in spirit). A *pure renderer* — it
  never fetches or parses a model; the consumer hands it `{modules, flows}` (`ModelGraphData`)
  built from whatever source it has. `ModelModuleData` = labeled block with a `kind`
  (`ModuleKind`: input/embedding/attention/mlp/norm/head/output/block/op/generic → the chip's accent
  border/label color), optional `sublabel`, `repeat` (stacked card + big "×N"), and
  `detail` key/values (shape/dtype/params → click panel). Styled after the real hfviewer viewer:
  compact OUTLINED pill chips (accent border, dark tinted fill, light-tinted accent label) on a dark
  background (no grid), thin ORTHOGONAL right-angle edges with rounded corners tinted by their source
  block, and labeled group-container frames around expanded parents. `ModelFlowData` edges have a
  `kind` (`FlowKind`: `flow` = orthogonal top-down route; `residual`/`skip` = dashed detour out the
  right) and optional `animated` dots travelling the route. **Granularity**: modules may form a containment forest via
  `parent` + `level` (the level a module is revealed at); `setLevel(n)`/`getMaxLevel()` walk
  between granularities (hfviewer's 4 detail levels). Author flows between the finest *leaf*
  modules only — `Granularity.ts` (pure, `test/Granularity.test.ts`) derives each coarser level by
  collapsing hidden endpoints onto their nearest visible ancestor, dropping now-internal edges and
  merging duplicates, so one `×32` block expands into layer internals → attn/MLP projections →
  SDPA ops. Pieces: `FlowLayout.ts` (deterministic top-down longest-path rank
  layout — a residual edge spanning ranks never pulls its target up; capped relaxation so a
  feedback cycle terminates; see `test/FlowLayout.test.ts`), `Camera.ts` (world↔screen pan/zoom +
  fit-to-content), `ModelInteraction.ts` (drag-pan, wheel-zoom-at-cursor, world-space hit-test —
  its own, since NGraph's `InteractionController` has no camera), `ModelRenderer.ts` (outlined chips +
  orthogonal edges + nested `GroupFrame` container boxes), `ModelPanel.ts` (click detail panel).
  Edges are muted toward `nodeStroke` (dots keep the full accent), chips have a slight vertical gradient. Text
  asks for Inter with a system-ui fallback; the font is not bundled (zero assets) — a page that loads Inter via CSS
  gets it automatically (a `document.fonts` `loadingdone` requests a frame). Drawn through the on-demand `RenderLoop`: it
  only keeps running while animated flows are shown.
  `ModelView.computeGroups` builds a `GroupFrame` (padded bbox + label tab + ×N) per expanded
  parent, padded more for outer groups so nested frames sit cleanly inside. Reuses `render/Theme.ts`
  and `ui/Tooltip.ts` from NGraph; `ModelView.ts` auto-fits on every resize until the user pans/zooms.
  See `examples/modelview.html`.

- `workflow/` — a fourth, standalone export: `WorkflowEditor`, a node-based workflow editor widget
  (DOM nodes + one SVG connection layer on a stage transformed by `view/Camera`). Graphics only — the
  host describes node *types* (`WorkflowNodeType`: label, icon, colour, typed `inputs`/`outputs`
  ports with `kind`/`side`/`max`) and owns what nodes do. The widget owns the document
  (`get/setDocument`, built-in undo via `RectHistory`, one `change` event per finished gesture);
  `readOnly: true` / `setReadOnly` makes the same widget a viewer. `WorkflowModel.ts` (pure: nodes,
  connections, validation incl. host `canConnect`; unknown types/ports are kept, not drawn) and
  `WorkflowGeometry.ts` (pure: node size, port placement, forward curve vs. rounded backward detour)
  are tested in `test/Workflow.test.ts`. Styles are `:where()` rules over `--wf-*` CSS variables
  (`WorkflowStyles.ts`). Editing comfort (W3): "+" on free ports / insert+delete on the hovered connection only
  *request* a node (`addRequest`/`insertRequest` events — the host shows its own picker, then calls
  `addNodeFrom`/`insertNode`); copy/cut/paste use the system clipboard with a JSON `WorkflowFragment`;
  delete bridges chains (`reconnectOnDelete`). W4: host palettes call `beginDrag(type, pointerEvent)` (ghost preview,
  drop onto a fitting connection inserts; `dropAt` is the programmatic form); sticky notes live in `doc.notes`
  (behind nodes, share the node id space). Gotcha: presses set pointer capture on the root, so click/dblclick
  `target` is the root — resolve the element with `elementFromPoint`. W5: run status is display-only state kept
  outside the model (`setNodeStatus`/`setConnectionStatus`/`setRunPath`/`clearStatus`), re-applied on every render.
  W6: `tidyUp()` via pure `WorkflowLayout.ts` (left→right longest-path columns, loops dropped by DFS, barycenter
  order, sub-nodes under their agent; `test/WorkflowLayout.test.ts`), `WorkflowMinimap.ts` (canvas overview,
  scale frozen while dragging on it), backward detours avoid other nodes, `setStyleVars` /
  `WorkflowStyles.varsFromTheme`. Connection labels: `WorkflowConnection.label` (document data, under the line),
  double-click to edit, `setConnectionLabel`. Sub-workflows: `doc.groups` (`WorkflowGroup`), frame + header when
  expanded, one node with proxy ports (member ports with traffic across the border) when collapsed; pure part in
  `WorkflowGroups.ts` (`proxies`, `frameOf`, `hidden`, `substitute` = the model as drawn, used by `tidyUp`); groups nest
  via `WorkflowGroup.parent` (`nodes` = direct members, the outermost collapsed group is drawn, ungroup = up one level);
  Ctrl+G / Ctrl+Shift+G; collapse is an undoable document change, also allowed read-only.
  Status info `icon` ('person' | 'clock' | 'pause', fixed SVGs in `WorkflowRenderer.BADGE_ICONS`) replaces the badge
  glyph, e.g. a person while a node waits for a human task; recorded and replayed with the status.
  Run replay: `startRecording`/`stopRecording` capture the status calls as timed `WorkflowRunEvent`s;
  `WorkflowReplay` (own file) plays them back through the status API with an optional control bar (scrubber, steps,
  speed); pure state-at-time in `WorkflowRun.ts` (`test/WorkflowRun.test.ts`).
  `WorkflowRun.fromSteps(steps)` builds the events from a host's step records (`WorkflowRunStep`: node, start, end,
  status, message, icon; waiting steps keep their badge until the next step).
  Simulated runs: `WorkflowSimulator(editor, options)` drives only the status API (the editor still executes nothing):
  nodes run one after another in arrival order (waiting → running → success / error), the host's `execute(node, {items,
  ports})` returns items, an error + message, or `route(conn, produced)` (false / true / item count per wire — an If
  split, a decision branch); `duration` per node, `isMain` (other wires = sub nodes that light up while their target
  runs), `tone` per wire, `waitForAllInputs` (a merge waits, released when a branch was not taken), loops back into finished
  nodes and disabled targets stop, wires re-read after every node (edits during a run), `record` → `events` for
  `WorkflowReplay`, `setRunPath` at the end, `cancel`, `roots()`, events `nodeStart`/`nodeEnd`/`done`, injectable `wait`
  (`test/WorkflowSimulator.test.ts`). Used by `workflow.html` and `storyboard.html`.
  Plan + milestones W1–W6: `docs/workflow-editor.md`.
  `WorkflowEditor` is the façade (model, history, selection, events) over internal collaborators: `WorkflowRenderer`
  (stage + node/note/group DOM), `WorkflowConnections` (SVG wires, labels, tools), `WorkflowGestures` (pointer),
  `WorkflowKeyboard` (keys + clipboard), `WorkflowPalette`, `WorkflowInlineEdit`, `WorkflowArrange` (tidy tween, make-room),
  `WorkflowViewport` (camera/fit), `WorkflowRunState` (status + recording); DOM behaviour in `test/WorkflowEditorDom.test.ts`.
  Example: `examples/workflow.html`.
  Parameter nodes (W7, for the audio patcher): `render(node, body, ctx)` gets a `WorkflowNodeContext` — `ctx.update(patch,
  {live})` writes back without rebuilding the body (`live` = no undo step/`change`; the release call commits), plus
  `toggleCollapsed`/`toggleDisabled`. In a custom body (`.wf-node-custom`) form fields, buttons, links, labels and
  `[data-wf-interactive]` get the pointer (CSS re-enables them, `isBodyControl` skips press/dblclick/keys).
  `updateNode(id, patch, {render, commit})`. Node `collapsed` (document data, `setCollapsed`, change kind 'collapse')
  shrinks to `type.collapsedHeight` (default ≥ 44) via `WorkflowGeometry.nodeSize(type, node)` — layout, group frames
  and ports follow. Options `colorPorts` (ports in the node colour) and `groupBypass` (header dot toggles members'
  `disabled`). Dropping onto a wire keeps the drop spot only when free, else `insertNode` places it beside the source;
  an inserted node joins the group both wire ends share (`WorkflowModel.addToGroup`).
  Example: `examples/audio.html` — a Web Audio patch editor (11 unit types, live sliders, bypass/collapse, groups,
  generated drum loop + reverb impulse, Save/Load via localStorage, offline WAV bounce), built on `jsngraph/audio`
  (below); the page keeps the look (tag + colour per unit type), the node bodies, the patch and the transport.
  Example: `examples/storyboard.html` — an invented film storyboard in two views (tabs) over two editors that share node
  ids and keep label + meta in sync: glowing cards + a diamond decision node (transparent `.wf-node` via `:has()`, the
  body draws the rotated square), details panel bound to `meta`, simulated run; and an infinite canvas of shot cards with
  frames painted once per art key into data URLs, port-less `scribble` nodes as handwritten notes (double-click =
  contenteditable), own fit around the floating bars (`fitOnLoad: false`). Connection colours by id prefix in page CSS
  (`ok-`/`no-`/`dash-`).
  Example: `examples/vfx.html` — an effect graph for game VFX on the `vfx/` component (below): port kinds `p` (particles)
  and `l` (layer); Burst/Stream → Motion/Turbulence/Floor → Render (sprite, gradient, add/alpha, size, stretch) → Effect,
  plus Lightning/Flash/Shockwave/Shake/Decal sources and Delay. The page keeps node types + bodies, presets, the arena
  art (a `background` painter) and the wire status (`getActivity` → `setConnectionStatus` with particle counts). Presets
  lightning/fog/explosion/blood/fire/spirit (`#name`), `?at=s` freezes the first cast (any cast plays on).

- `widget/` — small standalone dashboard widgets (SVG, no canvas), subpath `jsngraph/widget`. `DayClock`
  (taken over from kavula's dashboard, without d3/jQuery): a day on one 24 h dial (00:00 top, clockwise), elapsed
  part shaded, hand = now, items as arcs on rings (overlaps get their own, max `maxRings`), states past/running/
  upcoming; `itemClick`/`itemHover`, `live`, fixed `now`, `locale`, `--dc-*` vars via `:where()` (`DayClockStyles`).
  Drawn in a fixed 290 view box (+16 px per side for the 06:00/18:00 labels). Pure part `DayClockGeometry.ts`
  (`place` = ring layout, arcs, wedge; `test/DayClock.test.ts`). Example: `examples/dayclock.html`.
  Dashboard widgets (same subpath) share `WidgetBase.ts`: `Widget` (root + `data-wg-theme` auto/light/dark, events,
  `setStyleVars` over `--wg-*`: ink/muted/track/grid/knob/surface + palette c1…c6, `Widget.paletteColor(i)`; a `prefix` ctor arg gives a widget its own vars — `DayClock` extends `Widget` with `dc`; SVG helpers in `WidgetDom`), `Tween` (rAF
  ease-out over a number list; new entries grow from 0; off for reduced motion), `WidgetStyles` (one `:where()` sheet).
  Widgets keep their elements and only repaint values (`build` on structure change, `paint` per tween frame):
  `RingGauge` (concentric arcs, values stacked in the centre, `sweep`/`startAngle`), `SegmentGauge` (radial ticks lit
  by stacked parts), `SegmentBar` (LED rows of slanted cells), `ProgressBars` (bars with a knob on a shared axis —
  month labels or nice ticks; `editable` drag → `change`/`commit`), `MonthCalendar` (range pill per week row, round caps
  only at the real ends, marks, today ring, Sunday/weekend accent, ‹ › nav, built-in range/day selection),
  `StatList` (DOM: big figures, optional dimmed `secondary`, underline; counts up), `WorldMap` (embedded land outlines
  `WorldLand.ts` — Natural Earth 1:110m, public domain, no Antarctica, ~7 KB polyline-encoded, regenerate with
  `node scripts/worldmap.mjs ne_110m_land.geojson`; equirectangular, `mode` fill | dots (scanline sampling, one path),
  markers with optional pulse, HTML legend). `SegmentBar`/`ProgressBars` lay out at the container's real px width
  (`watchWidth`) so text keeps its size; the round ones scale like images. Pure parts: `WidgetGeometry` (polar, arcs,
  stacked segment owners, nice ticks), `CalendarGeometry` (grid, runs), `WorldMapGeometry` (decode, path, dots,
  isLand); `test/Widgets.test.ts`.
  `TrendStat` (KPI tile content: big number with count tween, delta vs. `previous` abs / percent, green / red by
  `good: 'up' | 'down'`, sparkline of `series`; pure `delta()` / `sparkPoints()`; `test/TrendStat.test.ts`).
  `CalendarSkyline` (plan + milestones S1–S4 in `docs/calendar-skyline.md`, done): a year of daily counts as an
  isometric skyline on a contribution-calendar grid (weeks × weekdays), height by linear/sqrt/log against a quantile cap,
  colour by season (hemisphere) / level / category / function, faces shaded, floor tiles for empty days, month names lying on
  the floor, four views (`setView`), grow-in/morph via `Tween`. Pure `SkylineGeometry` (UTC day maths, `grid`, `place`,
  `order`, `box`, `heightScale`, `levels`, `seasonColor`; `test/Skyline.test.ts`). Hover tooltip (`format`), drag across
  days = range brush (`rangeChange` live/final with total), click = `daySelect`, `highlight(dates)`; state lives in
  classes on the day groups. `DonutChart` (same subpath): stroked slices with gaps (`WidgetGeometry.donut`), total /
  hovered share in the middle, HTML legend with value + %, `segmentHover`/`segmentClick`, `highlight(label)`, morphing
  `setValues`. RadarChart got `scale: 'log'` (one ring per decade, `RadarGeometry.logMax`/`logTicks`/`compact`) and
  `ringFormat`. Example: `examples/skyline.html` (brush drives totals, language donut and kinds radar; donut hover
  highlights days). Example: `examples/dashboard.html` (made-up roastery, all widgets + LineChart +
  RadarChart, live data, theme + map mode toggles).
  `HandoffLanes` (same subpath, DOM + one SVG): swimlanes of an agent run — `HandoffFlow {title, lanes (label, role, kind
  person/agent/tool, color, icon), steps (lane, label, kind task/approval/start/end, after, column, duration, fails, detail)}`.
  Pure `HandoffLayout`: columns = longest path (`column` overrides, cycles broken), marker-only columns narrower, edges
  orthogonal through the column gaps along the source lane, else the target lane, else a lane border (back edges too), runs
  sharing a gap spread apart; `path` (rounded corners), `arrow`, `measure`. Built-in run on its own clock (`play`/`pause`/
  `reset`/`advance(s)`, `setSpeed`): a step starts when all inputs are done, approvals wait (`approve`/`reject` or the
  in-place buttons; `autoApprove`), `fails` / a rejection skips everything behind it; hosts can drive a real run with
  `setStepState`. Header "n of m" + status pill; edges idle dashed / done / active (marching dashes + SMIL dot) / dead;
  hover step or lane lights neighbours, `highlight`, `select`, `reveal` (scroll); lane labels sticky while the board
  scrolls sideways. `--hl-*` vars, `:where()` sheet (`HandoffStyles`). `test/Handoff.test.ts`. Example:
  `examples/handoff.html` (invented release / onboarding / incident runs, step panel, busy time per lane, run log;
  `?flow=&t=&auto=1&theme=dark`).
  Example: `examples/salesdesk.html` (after a reel of an "AI sales department", own design + invented data: agency-style
  outbound desk for "Ashgrove" — lead finder / search / ads / email / calling agents + a team review step as an NGraph layered
  graph (edge colour = source, traffic kicked per event, badge = queue, click = agent panel with pause; on phones `direction:
  'down'`), approval queue with the personalised draft (approve / edit / skip, ≥ 80 bulk, auto ≥ 90), a lead's handoffs as
  HandoffLanes driven by `setStepState` (its Approve button approves the lead), TrendStat KPIs, funnel, LineChart, DonutChart,
  BarChart, activity feed, leads table, meetings; flow lines from the department card into every card (`ArchRouter` on the
  cards' page rects, grid 5 / clearance 4 — grid 6 / clearance 6 found no way through the 30 px gaps and fell back to
  straight Z routes across cards), a dot per event in the agent's colour, the card glows on arrival; seeded per-minute simulation; `?t=HH:MM&live=0&lead=&agent=&auto=1&theme=light`,
  `window.desk`).
  `StepDiagram` (same subpath, DOM + one SVG): a step-through architecture diagram on a fixed-size board scaled to the width —
  `{width, height, nodes (x/y/w/h, kicker, label, sub, group, color, cells + cellLabel, plain), groups (frame around members
  or fixed rect, dashed, label), edges (from/to, sides + `fromAt`/`toAt`, `via` corners, label, arrow end|both|none), steps
  (title, text, lit `nodes`/`edges` — a SMIL dot travels lit edges —, `cells` fill per node, kept until a later step changes it,
  callout `at` node id or point, `hold` ms), variants ({key} placeholders in every text swapped by pills)}`. Pause/Back/Next +
  "Step n of m", plays while visible (IntersectionObserver), ←/→ keys, events `step`/`variantChange`/`nodeClick`/`playChange`.
  Pure `StepDiagramGeometry` (anchor, facing `sides`, orthogonal `route` straight/L/Z/via, `simplify`, `frame`, `along`, `fill`);
  `--sd-*` vars, `:where()` sheet (`StepDiagramStyles`); `test/StepDiagram.test.ts`. Example: `examples/harnessrl.html` (an
  invented research article on RL across agent harnesses: hero canvas harnesses → capture proxy → tokens, two StepDiagrams,
  dialect matrix, release timeline, rollout graph, BarChart/LineChart figures with smoothing and toggles, diverging heatmap,
  SFT-vs-RL scatter; `?theme=dark&step=&harness=`). `LineChart` got `xFormat`.
  Example: `examples/achievements.html` (invented game "Ashfall Ascent": achievement list in plain DOM with SVG stencil
  badges — one shared worn-print `feTurbulence` filter for all —, hidden/bugged entries, filters/sort; RingGauge,
  StatList, DonutChart, ProgressBars, LineChart, TileCalendar fed from the same list; "Play a session" simulates progress;
  phone layout switches list/stats with a bottom tab bar).
  Example: `examples/matches.html` (invented arena game "Ironvale Arena": seeded match history, own rank emblems / hero
  portraits / item icons as SVG strings; RingGauge + MajorityBar header, LineChart rating; a match unfolds into a LineChart
  (net-worth lead, minute `xLabels`) and a grouped BarChart created on open and destroyed on close; filters hero / team-mate /
  day — a day and a hero/team-mate filter replace each other; unfolded matches survive list rebuilds; damage bars are one
  stacked bar per player so the chart's own tooltip names them).

- `netview/` — `NetView` (subpath `jsngraph/netview`): a transformer compressed to fit the browser — one
  column per block, residual stream folded into `bins` (signed max per bin, scaled median→0 / p95→1 so
  standing-out dims glow), heads (focus = 1 − H/ln ctx) and MoE experts (picks + prompt load) below, lens
  top-1 under each column, measurement strip (p(answer) line, Δ residual bars, appears/settles marks).
  A trace lays the active path (strongest bins block→block, `pathWidth`²curves per gap) over it; sweep +
  flow dots. Pure parts: `NetCompress` (bins, normalize, strongest, focus, `measure`), `NetLayout`
  (geometry, `hit`), `NetHugin` (Hugin's `trace` tool JSON — or the single forward tools combined — → model +
  trace); `test/NetView.test.ts`.
  Cells/curves are batched per colour×alpha bucket (34 → 9 ms/frame for 40 blocks × 256 experts).
  Example: `examples/netview.html` (simulated traces, drop a Hugin JSON for a real one).

- `chart/` — `WaterfallChart` + `LineChart` (subpath `jsngraph/chart`): scientific x/y charts on one canvas each
  (shared base `ChartSurface`: DPR-sharp resize, on-demand `RenderLoop`, axis/tick drawing; `ChartTheme` dark/light).
  `RunTimeline` (process run as a Gantt: one lane per token, bars per step, waiting hatched, error red, cut idle gaps
  marked with their real length, cursor `setTime` for a `WorkflowReplay`, events `stepHover` / `stepClick` / `seek`);
  pure geometry + `squeeze(steps, maxGap)` / `realTime` in `RunTimelineLayout` (`test/RunTimeline.test.ts`). Use
  the same squeezed steps for `WorkflowRun.fromSteps` so replay time and timeline match.
  Waterfall: traces stacked front (index 0) to back, each shifted right/up (`depthX`/`depthY`); hover/click
  (`hover`/`select`), a draggable slice marker (`marker` event, `getMarker`, `slice()` = every trace at that x),
  x-only wheel zoom/drag pan/double-click reset (`rangeChange`), `occlude` (hidden lines: each trace filled to its
  baseline; highlighted traces then keep their stack place, on top their fill would blank the front). `setSeries`
  keeps the zoom when the x extent is unchanged (streaming). LineChart: series with dash/fill/gradient, title,
  legend, grid bands; `markers` (dots), `highlight` (ringed dot at indices), `xLabels` (category axis), `yFormat`.
  `ChartSurface` clears and fills whole device pixels each frame (a fractional width left a stale last column). Pure parts: `ChartScale` (nice ticks, mapping, zoom/pan/clamp), `WaterfallGeometry`
  (stack layout, nearest index, segment-distance hit test — vertical distance misses steep peak flanks);
  `test/Chart.test.ts`. Example: `examples/waterfall.html` (in-page radix-2 FFT of a drifting test signal).
  `RadarChart` (spider/web/Kiviat): `categories` clockwise from the top, `series` (`fill`, `markers`, `dash`,
  `visible`), `grid` polygon|circle, ring values along the first axis, canvas legend whose boxes toggle series
  (`toggle` event), vertex tooltip (`hover`, `format`), grow-in animation (`setSeries(…, {animate})`, `replay`),
  wheel zoom about the pointer / drag pan / double-click reset. Radius leaves room for the measured side labels.
  `setSeries` keeps the hover while the series exists (live updates). Pure part `RadarGeometry` (angle, point,
  label alignment, vertex hit). Example: `examples/radar.html` (static comparison + live host-health radar).
  `StorylineChart` ("who was where, when"): `{events (time, period, series), entities (color, icon), appearances
  (weight)}`; entities are bands through the events they take part in, bundled inside an event bar, passing freely
  in between, width = weight. Pure `StorylineLayout`: columns = distinct times (events with the same time stack),
  idle entities are singleton groups, barycentre sweeps keep the ordering with the fewest crossings, then every
  column's groups move towards their members' y in the neighbour columns under order + gap constraints — an exact
  weighted isotonic regression (PAVA) per column, repeated (`test/Storyline.test.ts`). View scales x and y
  separately (time fills the width, the stack the height; y ≤ 4·x); band hit test in screen px. Hover = white
  outline + dim others, click band / legend chip = `focusEntity` (its events + everyone in them), click event =
  `focusSeries`, double-click background = `reset`; DOM legend chips. Example: `examples/storyline.html`
  (made-up open-source project, 22 people × 30 events).
  `StreamChart` (streamgraph, small multiples): `{x, layers (color, group), panels (label, values[layer][i])}`. Pure
  `StreamLayout`: every layer resampled (`resolution` per x step) and smoothed by a Gaussian convolution Σ vᵢ·K·Δᵢ
  (`bandwidth` in x units, default 1.2 × median step; outside the data it falls to 0, so streams taper over a domain
  padded by 3 × bandwidth), one order for all panels (`given`/`reverse`/`insideOut` from the totals), offsets
  `silhouette`/`wiggle` (d3's minimum-wiggle, re-centred)/`zero`/`expand`; hidden layers become 0 so toggles morph;
  `layerAt` hit test (`test/Stream.test.ts`). Chart: `sharedScale` (panel height ∝ its range, a small floor) or equal
  panels, dotted `marks` with labels over the top, `annotations` (DOM note boxes pinned to panel/x/y, `**bold**`, kept
  below the mark labels), outline in the background colour (stronger on the silhouette), hover = dim others + tooltip
  with the raw value at the nearest x, DOM legend grouped by `layer.group` (hover highlights, click hides), x zoom/pan,
  morph on offset/order/visibility. Example: `examples/stream.html` (made-up podcast, 5 voices × studio/remote, 4 panels).

  Newsroom set (canvas, `jsngraph/chart`): `ChartNotes` is the shared note layer (DOM text over the canvas, plain or
  boxed, `**bold**`, curved/straight pointer with an arrowhead from the facing box edge — `ChartNotes.pointer` is pure;
  the chart resolves anchors to px every frame; `setDimmed` while a canvas tooltip shows). `BarChart`: categories ×
  series, grouped/stacked, small multiples side by side on one nice range (`BarLayout.range`/`bars`/`hit`, pure),
  labels rotate when crowded, zero line over the bars, bars grow/morph (`setData`), value labels. `UnitHistogram`: every
  item one block in its bin (`UnitLayout.place`: bin, then stack by category order, then value), panels share x and the
  count scale, per-panel colours per category, legend swatches split per panel, dashed marks labelled under the axis,
  units drop in, O(1) hit test via a bin/stack map. `AreaChart`: `AreaLayout.stack` none/zero/expand, `projectFrom`
  (lighter overlay + divider + label), marks, hover guide with every series, reveal left → right.
  Widgets (SVG/DOM, `jsngraph/widget`): `ParliamentChart` (`ParliamentGeometry.seats`: fewest rows with equal spacing,
  seats ∝ radius per row, ordered by angle so parties form wedges; colours sweep in by seat order; hover/legend focus),
  `TileCalendar` (months of day tiles coloured by category from a function or 'YYYY-MM-DD' map, `from`/`to`, labels
  beside tiles, legend with counts), `MajorityBar` (first part from the left, last from the right, threshold mark,
  count-up), `ChoroplethMap` (GeoJSON or plane polygons, mercator/equirectangular/none, `ColorScale.threshold`/
  `sequential`/`diverging`, outlines, step legend below or overlaid, viewBox pan/zoom; drag captures the pointer only
  after 3 px so clicks still reach regions). Pure parts tested in `test/Newsroom.test.ts`. Example: `examples/newsroom.html`
  (made-up country Nordhavn; the map is 201 Voronoi cells clipped to a generated island, the majority bar counts them).

  Market set (canvas, `jsngraph/chart`): `TimeSeriesChart` — lines over ms timestamps on a calendar axis (`TimeScale`,
  pure: `step` picks minute…100-year steps for a tick budget, `ticks` on round local positions — multi-day steps restart
  on the 1st, weeks on Mondays —, `label` detail follows the step, `decimate` = min/max per pixel column, binary-search
  `nearest`); zoom presets (DOM buttons, eased `go`), wheel/drag/double-click, y axis eases to the visible data, crosshair
  tooltip, optional volume pane and overview strip (`setNavigator`; drag window, its edges, or click to jump). `setSeries`
  keeps following the end when the view ended at the newest point (live). `DepthChart` — `DepthLayout.book` merges orders
  into levels and sums outwards from the spread (bids ≥ p, asks ≤ p), drawn as filled staircases (or lines), spread
  marker, linear/log, `window` (range or ± share of mid), price zoom/pan, the quantity axis eases on live updates; hover
  names the level that sets the depth ("n buy orders at p or higher"). Tests: `test/Market.test.ts`. Example:
  `examples/market.html` (made-up trading card, two years of prices, live book).

  `RadarScope` (canvas, `jsngraph/chart`): radar PPI — compass bezel (2° ticks, labels every `bearingStep`), dashed range
  rings (+ `rangeFormat`), shaded `sectors`, a beam turning at `sweepSpeed` °/s with an afterglow trail; an echo lights when
  the beam passes its bearing and fades over `persistence` (default one turn; glow kept by target id across
  `setTargets`), irregular blob per id, kind colours, sea clutter re-rolled each turn; echoes within `cluster` range units
  are joined (single link) and outlined by an orange rounded loop. Hover/click echoes and clusters (`clusterHover` also
  fires while an echo inside it is hovered), `highlight(ids)`, `setKindVisible`, `setPaused`, `getSweep`, `getClusters`.
  A transparent `theme.background` lets it sit over a page. Pure part `ScopeGeometry` (bearing ↔ plane, `sweepAge`,
  `cluster`, `hull`, `loop` = offset hull with round corners, `blob`, `hash`; `test/Scope.test.ts`). Example:
  `examples/seabird-radar.html` — an illustrated ocean cut-away drawn in the page (own projection, painter-sorted
  sprites: gannets circling and plunging, bait ball + tuna seen through the cut, a humpback that swims up, blows and
  shows its fluke, leaping common dolphins, gulls, the ship with a turning antenna), the scope's clusters drawn back
  into the scene as loops on the water and at flight height, hover linked both ways (`window.scope` for poking).
  `shapes` / `setShapes` (`ScopeShape`): fixed filled outlines such as a coastline, relative to the centre (move them when
  the centre moves), drawn under the echoes. Both ocean pages are built on `jsngraph/ocean` (below): `OceanBox` for
  sea, swell, cut and rays, `OceanSprites` for the animals and the boat. `examples/gomera.html`: a whale-watching trip off
  La Gomera — the land is exchangeable: a `Gomera extends IslandTerrain` (example data: radius, coast harmonics, 15
  barrancos, Garajonay; `color` override greens Valle Gran Rey) or, with `?land=coast`, a `CoastTerrain` mainland with the
  harbour at the same spot; painted by `TerrainPainter` once per resize into a cached layer (×3 heights), houses / mole /
  clouds on top; Teide over a sea of clouds, the boat follows an `OceanRoute` out of the harbour (`slowNear` animals and the
  dock, route done/planned on the water, wake), radar centred on the boat with `terrain.coast()` as shapes, sightings log +
  pins, trip clock; `?t=seconds` fast-forwards.

  `PhaseRing` (canvas, `jsngraph/chart`): a cyclic measurement drawn like an exoplanet phase curve — phase glyphs (moon
  phases with the lit part, dots or a drawer) circle a centre body on an orbit coloured by value, below it one tilted ring
  per series (`layout` single = `active` series, stack = all, flatter tilt) whose height above/below its disk (`baseline`
  mean/min/value) and colour (`colors`, default spectral blue → red, `scale` shared/each) follow the value; drop lines from
  the glyphs, guide rings at min/max, curve parts under the disk drawn before it, `notes` with leader lines, `cursor`
  (e.g. today), direction arrows, colour-bar legend. Drag turns (yaw) / tilts, double-click resets, `hover`/`click`,
  `highlightBin` for outside links, values morph on `setSeries`. Pure `PhaseRingGeometry` (`point`, cyclic Catmull-Rom
  `smooth`, `binAt`, `terminator` = moon lit fraction/side, `moonName`, `colorAt`, `nearest`, `stats`;
  `test/PhaseRing.test.ts`). Example: `examples/moonphase.html` (invented four years of La Gomera trips by lunar day,
  ±1 day window, species/metric/layout switches, table by the eight phases linked to the ring).

  `HoloTable` (canvas, `jsngraph/chart`): a dark table in perspective with glowing dashboard content, all plain data in
  `HoloScene` (scene coords: x right, y towards the viewer, z up): `panels` (framed tiles, corner glow, title printed on the
  table), `lines` (roads/routes, `glow` = three added strokes, `flow` dots travelling along), `areas` (districts), `bars`
  (boxes, only faces turned to the eye, grow on `setScene`), `ridges` (one wall per row over x, hovered row/column),
  `markers` (pin/ring/dot/turbine, `pulse`), `cards` (KPI boxes), `texts` (printed via a local affine fit of the perspective,
  or `standing`). Camera orbits a point on the table: drag orbit, right/Shift-drag pan (unproject), wheel zoom, double-click
  reset, `focus(panelId | 'all')` / `setCamera` fly (eased, yaw the short way, distance in log space); auto-fits until the
  user moves it. Hover/click pick the best of per-item tests (screen polygons for 3D items, the table point under the
  pointer for flat ones); `highlight(ids)`, `setPaused`. Pure `HoloGeometry` (`frame`, `project`, `unproject`,
  `fitDistance`, `lerp`, `boxFaces`, `inPolygon`, `polylineDistance`, `along`; `test/Holo.test.ts`). Example:
  `examples/smartcity.html` (made-up city Veldmark: energy ridges, traffic arteries by congestion + junction counters, a
  motorway, district incidents with pins, turbines/solar/storage, an hour slider driving every panel, fly-to buttons).

  `EncounterRose` (canvas, `jsngraph/chart`): many movement tracks (`EncounterData.fixes` = t/x/y metres, `dive` legs)
  moved to one common start in the centre and turned to a shared up (`align` north | `reference` bearing per encounter |
  `first` heading), drawn up to one shared replay clock (`play`/`pause`/`setTime`, `speed` × real time, null = whole
  tracks with faint ghosts while replaying); dives dashed, head dot ∝ √count with `young` dots trailing; outside a
  direction rose of where everybody is *now*, stacked by category; inside one circular-mean arrow per category (length =
  agreement). `scale` linear | sqrt, wheel zooms the radius (auto = 90th percentile of the farthest point), hover track
  (tooltip) / sector (`sectorHover`, lights its tracks), click pins, `highlight`, `setFilter`, `getVisible` (stats). Pure
  `EncounterGeometry` (`bearing`, `align`, `firstHeading`, `at`, `stats` incl. straightness/mean turn, `binOf`, `rose`,
  `circularMean`, `ringStep`, `distanceToPath`; `test/Encounter.test.ts`). Example: `examples/encounters.html` (invented
  season of 7 species with correlated random-walk models — bow-riders pulled back, sperm whales on long dives — filters
  for species/reaction/behaviour/Beaufort, species table, detail with a speed line).

  `AssociationSky` (canvas, `jsngraph/chart`): photo-ID association network as a night sky. `individuals` (category,
  optional `mother`), `encounters` (`t`, `ids` seen together). Stars = individuals seen up to `time` (radius ∝ log
  sightings, spikes from 8, fade when not seen for `fadeAfter`), lines = pairs with half-weight index ≥ `minHwi`
  (width/alpha by HWI), mother → calf gold dashes, units = connected groups with HWI ≥ `unitHwi` and ≥ 2 co-sightings,
  drawn as dotted padded hulls with `unitName(members)`; encounters within `flare` ring; milky-way dust twinkles. Layout
  is one deterministic force layout over *all* encounters (attraction ∝ HWI², mother pairs count as 1), so stars keep
  their place while time moves. Hover star (tooltip, focus on its associates) / unit hull (`unitHover`), click selects,
  wheel zoom at pointer (names from zoom 1.8), drag pan, `highlight`, `setCategoryVisible`, `getInfo` (tally,
  associates, unit), `getUnits`, `getEncounters`. Pure `AssociationIndex` (`hwi`, `tally` until t, `pairs`, `units`
  union-find, `layout`, `hull`; `test/Association.test.ts`). Example: `examples/socialsky.html` (invented catalogue of
  three species, 11 units arriving/leaving, alliances, transients, calves; time slider + play, HWI sliders, an
  individual card with a dorsal fin drawn from its seed, sighting lifeline and associates, unit list).

  `VolumeView` (WebGL2 + canvas, `jsngraph/chart`): a 4-channel density volume (RGBA8 3D texture, x fastest, `dims`,
  world proportions `size`) ray-marched in one fragment shader over a full-screen triangle — `mode` glow
  (emission/absorption above `threshold`, `density`), mip (brightest sample) or iso (first sample ≥ threshold, shaded by
  the central-difference gradient). Channels have colour/visible/gain (weights in the shader). Three stacked layers in
  the ChartSurface root: floor canvas (background, grid, the `floor(ctx, at(u, v))` callback), the WebGL canvas, the base
  canvas on top (box + clip-box edges, axis ticks on the edges facing the viewer / leftmost vertical, tooltip with a drop
  line). `setClip(min, max)` in texture coords (the ray is intersected with the clip box), orbit drag / wheel distance /
  double-click reset, `autoRotate` (°/s, keeps the loop running). Hover picks on the CPU: the strongest weighted sample
  along the pointer ray (`VolumeMath.strongest`, trilinear like GL LINEAR). No WebGL2 / lost context → a message,
  `supported` false. Pure `VolumeMath` (perspective/lookAt/multiply/invert/transform, `orbit`, `rayBox`, `sample`,
  `strongest`, `splat` = Gaussian splatting of points into the RGBA volume, per-channel peak → 255, optional `wrapZ` for
  cyclic axes; `test/Volume.test.ts`). Example: `examples/sightingcloud.html` (invented island + canyon on the floor, four
  species with their own season/place patterns over ten years, mode/threshold/density, season and west-edge cuts, presets).

  `OutcomeBurst` (canvas, `jsngraph/chart`): binary-outcome burst (churn yes/no) — one tapered, gently bent strand per
  `BurstItem` (`group` = attribute, `label`, `count`, `probability` of the positive outcome, optional `lift`, default =
  majority probability ÷ its base rate via `defaultLift`) out of one hub. Length = `length` count (log, round start, ends at
  the largest) | probability (majority confidence 50…100 %) | lift; colour = gradient positive → negative split at the
  probability along the strand, dot in the majority colour. Positive majority fills the top half, negative the bottom, both
  strongest at the right (`order` probability | count | lift | group), so the positive probability falls counter-clockwise
  all the way round; `mode` 'group' = one sector per attribute with arcs + labels; outcome names at top/bottom with arrows,
  percent side labels. Strands ease (angle/length/split/alpha) on `setItems`/`setLength`/`setOrder`/`setMode`/`setFilter`
  (filtered ones shrink, the rest close up; staggered grow-in), optional `sway`. Hover (tooltip with a probability bar,
  same attribute half-dimmed), click selects, `highlight`, `getVisible`. Width follows the slot so neighbours keep a gap.
  Pure `OutcomeBurstLayout` (`slots`, `scale`, `frac`, `strand`, `ribbon`, `stops`, `distanceToPath`;
  `test/OutcomeBurst.test.ts`). Example: `examples/churn.html` (invented telecom, 190 single/paired descriptions, two-thumb
  frequency/probability/lift filters, strongest-drivers table, `?mode=group&theme=light&length=…&order=…`).

  `RootsChart` (canvas, `jsngraph/chart`): "where does it come from" — `actors` (name, `year`, `caption`, `categories`
  = ids, first = main, optional `contribution` {year, label} = second marker on a line) on a time axis band (one faint
  tick per actor year), each tied by a coloured cubic strand (straight down at both ends) to the bar of every category it
  is rooted in; bars side by side along the bottom (header strip + one line per actor, height ∝ count), dotted gradient
  arcs below between categories sharing ≥ `minLink` actors (count at the middle). World-space picture (`width`, default
  1600) through `view/Camera`: auto-fit until the user pans/zooms, wheel/drag/double-click. Hover/click actor, strand, bar
  or arc lights its part (`RootsFocus`; `focus` from outside, `select` pins); `setTime(year)` hides later actors — strands
  grow/shrink, bars count up. Labels drop out below a readable size. `RootsFans`: small multiples, one dial per category
  (or joined ids): rays at `RootsLayout.fanAngle` (from just left of the top counter-clockwise to `split` at the bottom, up
  the right to `to`), hover/focus/`setTime`. Pure `RootsLayout` (`place` = rows without label overlap, nearest free row to
  an id-hashed one; `bars`, `counts`, `links`, `strand`, `arc`, `fanAngle`, `wrap`; `test/Roots.test.ts`). Example:
  `examples/roots.html` (75 people of data-visualization history, Priestley → Lupi, 22 disciplines, year slider + play,
  fans and legend linked; layout idea after Fabrice Sabatier's poster, own data/drawing; `?year=`).

  `LineageChart` (canvas, `jsngraph/chart`): a family tree on a time axis (`LineageNode` id/label/year/parent/end/
  trunk/side/band/mark/labelPosition). Pure `LineageLayout`: `timeScale` linear | compressed (every distinct year a knot,
  gaps weighted gap^0.5), `trunks` (explicit `trunk`, else the child with the largest family continues the parent's row;
  `trunk: false` opts out), `rows` = nested blocks (branches above/below the parent's block, the earlier nearer, side by
  fewer rows so far; risers at the parent's x so blocks never cross), bands stacked below with a gap, each node's
  `incoming` (riser + row) and `tail` (to `end` with a bar, else to the axis end), `lineage` (ancestors + descendants),
  `tags` (orange year pills, staggered on two levels), `colorAt`, `distanceToPath`; `test/Lineage.test.ts`. Chart:
  rounded risers, year tags + grid, band with a year ruler, colour early → modern, `mark` = ring in the dot, label halo,
  Camera pan/zoom/fit, hover/click a dot or line = light its lineage + tooltip, `highlight(ids)`, `select`, `focusNode`,
  `setTime(year)` (lines grow, dashed cursor; a pinned node not yet born lights nothing), `setScale`, canvas legend.
  Example: `examples/lineage.html` (the Unix family, ~45 systems, families, search, replay, detail + year stats).

  `ReleaseGraph` (canvas, `jsngraph/chart`): a timely dependency graph (after mindrones/timely-dependency-graph) — one row
  per package (order = BFS dependency depth from `root`), every release a bar from its date until superseded, parallel
  maintained majors on their own lanes, dot filled when it has deps, ticks for new majors, dashed = prerelease/deprecated.
  Hover/pin a release → its resolved tree as curves (width by depth, flow dots, orange dashed + "−n" = majors behind the
  newest version at install time, red stub = nothing matched), grey dashes to `clients`, label column shows resolved
  versions. `strategy` oldest | release (install on its day) | latest (today) | cursor (install at the pointer/`setTime`).
  Wheel zooms time, drag pans (x + rows), double-click `resetView`; `info(id)`, `getIndex()`, `focusPackage`,
  `focusRelease`. Pure `ReleaseIndex`: npm semver (`parse`, `compare`, `satisfies` incl. ^ ~ x hyphen || and prerelease
  rules), spans + lanes, `resolve(name, range, at)`, `tree`, `clients`, `order`, `rows`, `fromNpm(packuments, since)` (keeps
  the newest pre-cut-off release per major); `test/Release.test.ts`. Other notations via `VersionScheme`
  (`src/chart/VersionScheme.ts`: `parse` → normalised major/minor/patch/pre, `compare`, `satisfies`, `series` = lane
  key): `NpmScheme` (default, `ReleaseIndex.npm`, 0.x minors are own series), `DebianScheme` (dpkg verrevcmp, epoch,
  revision; `<< <= = >= >>`, old `<`/`>` mean `<=`/`>=`), `ApkScheme` (`_alpha.._rc` before, `_cvs.._p` after, `-rN`;
  `~` fuzzy prefix), `RpmScheme` (rpmvercmp with `~`/`^`, epoch, a range without release ignores it). Distribution
  ranges: "op version", several = AND, `|`/`||` = OR. Orders checked against real `dpkg --compare-versions`.
  `ReleaseIndex(packages, now, scheme)`, `ReleaseGraph({scheme, labels, locale})`, `setPackages(p, now, scheme)`;
  canvas texts via `ReleaseGraphLabels` (`LABELS_EN`, `LABELS_DE`, picked by `locale` "de…", own `labels` merge over).
  Example: `examples/releases.html` (invented "Lumen"
  family generated with adoption lags, plus live npm crawl ≤ 40 packages, `?pkg=d3`, `?select=`, `?strategy=`).

  Container images (canvas, `jsngraph/chart`): pure `LayerIndex` over `ImageHistory {layers (digest, command, files
  path/size/hash/link), versions (tag, layers = digests bottom first)}` — `merge` applies OCI whiteouts (`.wh.name`,
  `.wh..wh..opq`, acting on lower layers only), keeps every write per path (`FsNode.writes`, dir `layerBytes`, dominant
  `layer`); waste = each superseded write counted once (overwritten or deleted), per path + per layer, `efficiency` =
  visible / layer bytes; `diff(before, after)` = union tree (`DiffNode` status added/removed/changed/same by hash, else
  size + layer digest; `weight` = after, before for removed); `pathHistory`, `usedBy`/`firstUse`, results cached per tag.
  `TreemapLayout` (pure, generic): `squarify` (Bruls et al.), `nest` (header strip + padding, too-small groups become
  leaves), `hit`. `LayerTreemap`: the merged filesystem, colour by `layer` | `diff` (removed = hatched ghosts, only in this
  mode) | `type` (`LayerIndex.category`), single-folder chains merged into one header, click folder = open (zoom tween),
  breadcrumb / double-click = up, click file = `select`, `highlightLayer(digest)` dims the rest (overwritten writes half),
  `info(path)` (comparison always from the real diff). `LayerHistory`: versions as stacked layer bars (hatched = hidden
  later), ribbons for shared digests between neighbours, white edge = first built there, `versionClick`/`layerHover`/
  `layerClick`. Tests `test/Layers.test.ts`, `test/LayersDom.test.ts`. Example: `examples/container.html` (invented
  `quillstack/api`, six tags: pip cache deleted a layer too late, numpy/pandas, cleaned Dockerfile on a patched base,
  .git + dump in the context, multi-stage on python:3.12-slim; `?v=&compare=&color=&path=&file=&theme=`).

  Fibre link budget (canvas, `jsngraph/chart`): pure `LinkBudget` — a chain of `FiberElement`s (kind olt/odf/adapter/closure/
  splitter/roset/ont/generic, `connectors`, `splices`, `ratio`, `extra`, fixed `loss`, `tx`, the `cable` leading *into* it,
  `enabled: false` = skipped with its cable) walked from the transmitter: loss = connectors × connector + splices × splice +
  splitter table (`SPLITTERS`, else 3.4 dB per doubling + 0.3) + cable km × dB/km; `rules` (tx, sensitivity = LOS, ideal =
  planning target, overload, cable kinds with colour) and `SCENARIOS` normal/best/worst/aged (connector/splice override,
  splitter tolerance, cable factor, reserve); result = steps with in/out/distance/parts, rx, margin, status
  normal/marginal/los/overload, onts (product of ratios), breakdown by cause, `reach`. `LinkBudgetLayout` (pure): columns
  left → right, a splitter steps the main path down and fans out its other outputs as a comb (ghosts of the next element,
  the last one a "+n" pill), one main polyline for the light. `LinkBudgetView`: glyph per kind, cables by kind with
  length labels, light dots dimming with the power (`speed`, 0 = still), power under every node (status colours; overload
  only at the receiver), power profile below aligned to the columns with target/LOS lines, hover tooltip (`hover`), click
  = `select`, `highlight(id | '<id>:cable')` from outside, `change` with every new result. Tests `test/LinkBudget.test.ts`,
  `test/LinkBudgetDom.test.ts`. Example: `examples/fiber.html` (invented FTTH/FTTB/rural plants; editable element list,
  cables, rules; KPIs, breakdown; `?template=&scenario=&select=&theme=dark`).

  Nested circles (canvas, `jsngraph/chart`): pure `CirclePack` — `siblings` (front-chain packing as in d3-hierarchy),
  `enclose` (Welzl, seeded shuffle, falls back instead of throwing), `pack(root, {children, radius, padding})` = absolute
  circles in pre-order. `PackGraph`: `{hub, items (id, label, parent, color, size, data), links}`; top-level items are groups
  in a row under the hub (curved edges to their tops), topics packed inside (palette per group, sub-topics inherit), notes
  as dots (a note directly in a group = "no topic", grey), links as red curves; `arrange` is the pure placement. Camera
  pan/zoom (fit until moved), click circle = `focus` (fly), click note = `select`, hub / double-click = `resetView`; hover
  lights a note's links or a circle's contents, `highlight(ids)` for search, `find`, `pathOf`, `linksOf`, `setShowNotes`
  (topic map), labels by screen size. Tests `test/PackGraph.test.ts`. Example: `examples/teammemory.html` (invented company
  "Fernhall": 4 groups, ~90 notes by people and agents, sidebar with groups + open questions, search, note drawer;
  `?focus=&note=`).

  `VoiceOrb` (canvas, `jsngraph/chart`): a voice-assistant orb — glowing core, wobbling plasma outline (layered travelling
  harmonics), a turning sphere of dots, ambient glow, and HUD rings (tick ring, counter-rotating arc segments, dashed ring,
  mirrored spectrum bars, progress arc via `setProgress`), orbiting sparks while thinking, `pulse()` ripples, state label.
  States idle/listening/thinking/speaking/error (`setState`, `stateChange`) ease their `OrbMotion` (wobble, spin, breath,
  react, swirl, ring speed) and colour (`colors`). Level/spectrum from an analyser (`attachAnalyser`, any
  `getByteFrequencyData`), the host (`setLevel`/`setBands`), or made up (`simulate`: speech-like syllables while speaking).
  Transparent background by default; `orbClick`/`orbHover`, `setPaused`, `advance(s)`. Pure `OrbMath` (`sphere`, `rotate`,
  `wobble`, `speech`, `bands` log-spaced, `level`, frame-rate independent `ease`, `mix`; `test/VoiceOrb.test.ts`). Example:
  `examples/assistant.html` (invented assistant "VEGA": HUD panels with simulated system/network/weather/agenda/log,
  scripted intents — status, time, weather, agenda, network scan, test run ending in the error state —, typing makes it
  listen, real microphone via the Mic button, optional speech synthesis; `?state=&progress=`, `?say=`, `?quiet=1`).

  `ModelAtlas` (canvas, `jsngraph/chart`): a language model as a row of glowing sheets in 3D (`Camera3D` up 'z', fov 18,
  overview yaw −24 / pitch 8, sheets in the y-z plane along x) — `AtlasModel.stages` (`AtlasStage` id/label/kind
  embedding|memory|attention|head|generic, `group` = closer together, `sublabel`, `experts` = bank size). `setPass(AtlasPass
  {input, output, activations per stage, experts (id/weight) per stage, attention over `context`})` sends a pulse input →
  sheets → output (`passMs`, `setSpeed`, `play`/`pause`, `setProgress`, `progressOf(id)`; events `progress` per reached stage,
  `passEnd`); unreached sheets dim, a reached one flashes, ambient dots keep drifting (`ambient`). Each sheet = the vector
  folded into cols × rows cells (signed max, normalised at p95), painted once per pass into an ImageData texture and drawn in
  3×3 tiles through `Camera3DFrame.affine` (30k fillRects were 110 ms/frame in headless Chrome; now ~35, mostly compositing);
  threads join the k strongest cells of neighbours by rank. Colours `colorBy` depth (gradient) | kind. Hover/click a sheet
  (`stageHover`/`stageClick` with screen x/y); click opens it (`focusStage`: fly face-on, others keep only an outline, expert
  bank grid with the routed experts lit by weight + shared expert, attention bars over the context; `focusChange`),
  double-click / `resetView` back to the fit (auto-fit with `padding` until the user moves). `callouts` (id or {id, below}),
  `highlight(ids)`, `stagePoint(id)`, `setPaused`, `advance(s)`. Pure `ModelAtlasLayout` (`place`, `fold`, `normalize`,
  `strongest`, `threads`, `cell`, `front`/`progressAt`, `bankGrid`, `inPolygon`, `hash`; `test/ModelAtlas.test.ts`). Example:
  `examples/tokenatlas.html` (invented "Larkspur-34B-A3B": 40 layers in blocks of three linear-memory + one attention, 256
  experts, made-up activations with a few massive dims; token inspector with vector peaks + next-token scores, layer panel,
  token chips + scrubber + step by token/layer, parameters tab docked under the scene whose rows highlight sheets;
  `?example=fox|harbour|code|sky&step=&p=&open=L23&color=kind&tab=params`). Idea after a "Neural Atlas" Qwen infographic,
  own design and data.

  `RollingWindowChart` (canvas, `jsngraph/chart`): a time series with a rolling band (centred mean ± `sigma`·σ, dashed rolling
  mean) and a probe — a translucent window of `window` points that walks along by itself (`auto`, `speed` pts/s, loops) or
  follows the pointer, re-strokes its part of the line white and shows mean ± σ; chip top-right from `readout(stats, values)`
  (default μ · σ), `label` top-left, line drawn in on `setValues` (`reveal` ms), glow. Events `probe {index, stats, source
  auto|pointer|api}` (also from `setProbe`, so linked charts update their readouts) and `probeRelease`; `setWindow`,
  `setSigma`, `setColor`, `setLabel`, `setAuto`, `setPaused`, `getStats`, `advance`. Transparent background by default (the
  page's card shows through; kept across `setTheme`). Pure `RollingStats`: `rolling` (prefix sums, window shrinks at the ends),
  `window`, `slope`, `detrend`, `acf`, `period` (highest ACF peak of the detrended series that rises `prominence` above the dip
  before it — a step's slowly decaying ACF has none), `breakPoint` (max Welch |t| split), `varianceRatio` (last ÷ first part of
  the detrended σ); `test/RollingWindow.test.ts`. Example: `examples/timeseries.html` (after a statsmania reel: six made-up
  patterns — trend, seasonality, cyclicality, white noise, structural break, non-stationary variance —; hero card with three
  linked probes + live KPIs, legend, grid with per-pattern readouts and a fingerprint (slope / period / break only when a step
  beats a line / spread), "watch out" note, shuffled quiz; window / noise / band controls; `?seed=&w=&sigma=2`).

  `OrbitPortal` (canvas, `jsngraph/chart`): an orbit scene as a landing-page hero — glowing centre (`OrbitCentre` label/size/
  colours, halo + slow granulation), `OrbitBody` on tilted circular orbits (`radius`, `period`, `phase`, `inclination`, `node`;
  `look` rock/gas/ice/ocean/lava/plain painted once into a 96 px sprite per body, lit per frame by a gradient towards the
  centre; `ring` split into back/front quads by depth; `moons`; `status` dot before the label, `sublabel` when lit), a far
  star shell (twinkle), a clumpy dust belt (1.35 × outermost orbit, still unless `beltSpin`) and a thin turning ring of far
  stars (`flyers`: 1.7 × outermost orbit, 520 in 26 clumps, tilted 14°, `spin` 4 °/s, each dot ±25 % `drift`, own colour —
  mostly white, some blue/cyan/amber/rose —, bright ones with a cached soft glow sprite; optional short `trails`;
  `setFlyerSpin`/`setBeltSpin`); the brightest shell stars are soft coloured blurs too. `Camera3D` up 'z' + `Camera3DControls` (drag turns,
  wheel zooms about the centre, no smoothing — the portal writes the pose each frame), slow `autoRotate`, fit from the
  outermost orbit into the free area (`padding`, e.g. a text column). Click = `focus(id)` (eased follow: target onto the
  moving body, distance to 22 × its size; `focusChange`), double-click / `resetView`, `highlight(ids)`, `bodyHover`/`bodyClick`/
  `centreClick`, `setSpeed`, `setPaused`, `motion` auto (prefers-reduced-motion) | full | reduced (no orbits/turn/twinkle,
  instant focus), `lowPower` (a third of the stars, half the belt, no halo), `setLabels`/`setOrbits`, `advance(s)`, `bodyPoint`.
  Pure `OrbitGeometry` (`position`, `onOrbit`, `tilt`, `path`, Kepler `period`, seeded `stars`/`belt` (colour per dot), `beltAt` (spin + drift), `weighted`, `order`, `hit`, `hash`;
  `test/OrbitPortal.test.ts`). Example: `examples/portal.html` (invented tools hub "Nightjar": hero copy over the sky, tool
  cards ↔ planets, simulated status with sparklines turning a planet's dot red, log, NGraph layered topology hub → tools →
  backends, FAQ, demo contact form whose topic lights a planet; `?focus=&t=&speed=&motion=reduced&low=1&live=0`).

  `NoteCosmos` (canvas, `jsngraph/chart`): a personal knowledge base as a small universe (after a "second brain" reel, own
  design + invented data) — `CosmosData {core, topics (label, kind, color), notes (title, topic | null = inbox, tags, color,
  created), links}`. Topic hubs spread through a sphere around a turning pink glass cube (Fibonacci sphere, big topics further
  out, differential spin ω ∝ r^-1.5), each topic's notes at the ends of a brush of bristles from its hub (a cone leaning
  outwards) with a small ring round the hub; unsorted notes in a flat field below; flat equator rings (outermost blue) +
  meridians, stars, a sun with a streak and a pink/amber dust band placed up-left of the home view. `autoRotate` turns the
  system, not the camera, so the sky stays. `Camera3D` up 'z' + `Camera3DControls` (drag, wheel at pointer, Shift pan), fit
  inside `padding` (`setPadding`; no refit once the user moved). Mode `planetary` (bristles glow, links only of what is
  hovered / selected / focused, in white) | `links` (every link in additive gold — the dense ball). Dark label boxes
  "N notes · k to link" under the hubs, greedy declutter (core label first), far zoom = top 5, note titles near the centre at
  `near` (`levelChange`). `select` lights a note's links + orange dashed arcs to the suggestions, `focus(topic)` follows it,
  `highlight`, `setTime` (notes grow in / shrink, `visibleCount`, `timeRange`), `setLocked`, `setPaused`, `advance`, `pointOf`.
  Pure `NoteCosmosLayout` (`topicHomes`, `spinAngle`, `rotateZ`, `brush`, `brushLength`, `field`, `adjacency`, `stats`
  notes/unlinked/links/cross, `suggest` = tag Jaccard + same topic + shared neighbours, `level`, `extent`, `hash`;
  `test/NoteCosmos.test.ts`). Example: `examples/notecosmos.html` (invented vault "Lantern": 28 topics, ~1100 notes coloured
  by type, inbox; HUD bar zoom / due / goals of the day / clock / Planetary · All links · Lock; the year shows when zoomed out
  and replays the growth; a gem opens the assistant bar "Wren" — Analyze / Missing links (Link buttons edit the data) /
  Suggest notes / Analyze cluster (Move for inbox notes) + a keyword-routed question box, no model behind it;
  `?note=&act=&topic=&focus=&mode=links&t=&lock=1&still=1`).

  `ClusterHub` (canvas, `jsngraph/chart`): who can reach one sensitive thing — `ClusterHubData {hub (label, sublabel, icon
  database|shield|key|cloud|none or a drawer, color), groups, categories (id/label/color), items (group, category | color,
  `outline` ring colour, `hollow` = dashed empty dot, `link` to the hub, `linkWeight`, data)}`. Groups on an ellipse round the
  hub (`aspect`, clockwise from the top), members packed as dots on a hex lattice around a count badge — nearest first, the
  side facing the hub taken last (`lean`), so a group reads as a crescent opening towards the hub with its label in the gap;
  links are quadratic curves through a point between group and hub, spread by the member's offset (one loose bundle per
  group). Regrouping = `setData` with other group ids: dots move by id (staggered), new ones grow in, removed ones fade;
  `updateItem`, `setShape({aspect, lean})` (rounder ring on phones). Hover lights a member's / group's links + DOM tooltip
  (`tooltip`), hub hover lights all; click selects (link in the select colour with flowing dots, pulsing ring, pill on the side
  away from the hub), `pulse(id)` sends one dot along a link (the hub glow flashes on arrival), `highlight(ids)` dims the rest;
  drag pans (capture past 3 px), wheel zooms (`wheel: 'ctrl'` for scrolling pages), double-click `resetView`, `focusGroup`,
  `focusItem`, `zoomBy`, `setPadding` (fit leaves room for overlay cards), `itemPoint`/`groupPoint`, `setPaused`/`advance`,
  DARK/LIGHT colours, `motion`. Pure `ClusterHubLayout` (`pack`, `place`, `curve`, `along`, `distance`, `bounds`, `ease`;
  `test/ClusterHub.test.ts`). Example: `examples/agentsec.html` (after an AI-agent security dashboard shot, own design +
  invented data: "Tallowmere" for Brackwood Freight Group, 199 agents in 8 units with restricted grants (level, last use),
  integrations (approved / unapproved, blocked by policy) and a made-up score; Business unit / Risk / Access level regroup the
  hub; KPI cards, legend, search and the filter button highlight; agent card with grants, "Revoke unused" / "Block
  integrations" re-score and move the dot; risk propagation SVG initial risk → data → integrations → impact (dashed =
  modelled, i.e. never used); permission matrix of the riskiest agents; live access pulses; `?select=&mode=risk|access&env=prod|
  staging&q=&still=1&seed=`, `window.agentsec`).

  `TransitCube` (canvas 3D, `jsngraph/chart`): astrological transits as a glowing box (after an @ivanopol Threads video, own
  design): x = ecliptic longitude (0° Aries left, sign glyphs along the front), y = time into the depth (months along the right
  floor edge), z = one lane per moving `TransitBody` (default Pluto → Sun bottom to top, optional Moon sampled every 3 h). Paths =
  longitude over time split at 360 → 0 (`TransitMath.runs`), retrograde loops turn back; `TransitNatal` points = dashed floor
  lines + a tick through all lanes on the date plane; hits (aspect ids conjunction/sextile/square/trine/opposition) glow, pills
  for hits within `labels` days of the cursor (greedy declutter, selected/hovered first), translucent date plane with a label
  (`dateFormat`), current body positions on it. `setTime`/`play`/`pause`/`setSpeed` (days/s)/`advance`, events `time` {passed}
  / `playChange` / `hover` / `hitClick` / `viewChange`; `select` (ring + drop line, moves the cursor), `highlight` (hit, body or
  natal ids), `focus(hitId)` flies there, `resetView`, `upcoming`, `getHits`, `setNatal`/`setBodies`/`setAspects`/`setRange`,
  `setLabels`, `setAutoRotate`, `centreY` (room for a caption), `hitScreen`. `Camera3D` up 'z' + `Camera3DControls`; the home
  distance grows on portrait viewports until the user moves. Dark = additive glow, light = ink labels with colour dots. Pure
  `Ephemeris` (geocentric ecliptic longitude of date for Sun/Moon/planets/Pluto: JPL Keplerian elements 1800–2050 + Meeus' main
  Moon terms + precession; `retrograde`, `helio`; checked against equinox/solstice and J2000 values) and `TransitMath` (`diff`,
  `sample`, `hits` = sign change of the separation between samples, jumps over ±180 ignored, both sides for sextile/square/
  trine, bisection `refine` to ~1 s, `pass`/`passes` for retrograde triple hits; `runs`, `at`, `upcoming`, `sign`);
  `test/Transit.test.ts`. Example: `examples/transits.html` (invented person born 14 Mar 1991 07:20 UTC, year 2027; caption "X
  meets your Y on …" with exact time and the next two hits, birth form re-computes the natal chart, natal table, body + aspect
  chips, coming-up list (hover highlights, click flies), scrubber with a tick per hit, ←/→ hit to hit, space plays; honest
  note that astrology is not a science; `?t=&birth=1991-03-14T07:20&tz=&name=&aspects=&moon=1&select=next|n&play=1&year=&theme=
  light`, `window.cube`).

  `TransitWheel` (canvas 3D, `jsngraph/chart`): a birth chart as a glowing wheel with time as depth (after a "ChartFlow 3D"
  video, own design). `Camera3D` up 'z': the wheel stands in the x-z plane at y = 0 = the cursor time (ASC on the left,
  longitude counter-clockwise), the future runs to +y (`span` days over 760 units, the past a short faded tail). Wheel: disc,
  sign band tinted by element, the 64 Human Design gates (lit by natal and current transit positions), house ring + cusps
  (AC/MC/DC/IC long), degree ticks, natal planets (spread when crowded) with natal aspect lines (blue harmonious, red tense).
  Each `WheelBody` (default Moon … Pluto + mean node) has its own radius 106 + 3.8·i; its path = longitude over time at that
  radius into the depth (fast bodies only about one turn ahead — `reach` —, else ten years of Sun make a coil), glow in dark;
  month / quarter / year rings with labels; transit hits to the natal points (bodies + asc/mc, all five aspects, Moon and node
  excluded) computed per calendar-year chunk (samples + hits cached, 48 chunks LRU) and drawn as diamonds, date pills for the
  next `labels` hits. Text on the wheel through `Camera3DFrame.affine` at ×10 with a 0.1 scale (browsers clamp tiny font
  sizes; note `ChartSurface.FONT` carries a size — use `FONT_FAMILY` in font strings). Views `setView('angle'|'tunnel'|'side'|
  'front')` (portrait screens get a flatter angle and more distance; auto-fit until the user moves), `play`/`pause`/`setSpeed`
  (days per second)/`advance`/`setTime`/`step(±1, body)` (hit to hit), `setSpan`, `setRange`, `select(body)` (line from the
  centre + dashed lines to natal points within 3°), `info(id)` (position, gate.line + name, house, motion, retrograde, next
  contacts), `hitsBetween`, `upcoming`, `hitLabel`, `highlight`, `setBodyVisible`, `setAspects`, `setHouseSystem`, `setBirth`,
  `setPadding`, `bodyPoint`; events `hover` (body/natal/hit, canvas tooltip), `select`, `hitClick`, `natalClick`, `time {passed}`,
  `playChange`, `viewChange`. Pure `NatalChart`: `julian`, `obliquity`, `gmst`, `houses` (ASC/MC, Placidus by semi-arc
  iteration, Porphyry above ±66°, Equal, Whole sign), `houseOf`, `gate`/`gateStart` (gate 41 at 2° Aquarius, 5.625° each, six
  lines), `meanNode`, `format` ("20°59' Gemini", rounds to whole minutes first), `motion`, `longitudeFn`, `aspects` (orbs),
  `age`; `test/TransitWheel.test.ts`. Example: `examples/chartflow.html` (invented "HALO" and person Mara Lind, b. 11 Feb 1984
  06:42 Lisbon; date card with age, "now / next" contact pill, planet panel with next contacts / show all, views, settings with
  body + aspect chips, house system, birth form (9 cities), natal table and an honest note; timeline strip with contact dots
  (slow movers, or all of the selected body), drag / click to scrub, speed and span steppers, Today / Birth / Reset; Venus on
  25 Jun 2027 comes out at 20°44' Gemini, gate 45 like the video; `?t=&select=&view=&speed=&span=&theme=light&play=1&birth=
  1984-02-11T06:42&tz=&city=&name=&settings=1`, `window.wheel`).
  `RecordAtlas` (canvas, `jsngraph/chart`): a catalogue as one zoom map (after the document atlas of
  kravtsovd/agentic-genealogy) — `RecordAtlasData {clusters (label, color, groups), records (group, label, from/to years,
  holders, status, text, image), holderGroups, holders (group, label, text), statuses (colour of the corner dot), events,
  range}`. Three bands: records as cards in clusters → groups (drawn sheets — ledger / photo card / form / letter by id hash —
  or `image` via `ImageCache`; title + years + text inside once a card is wide), holders as cards with the count of lit
  records they keep and a stripe of cluster shares, a time band with one bar per record per cluster lane, dashed events.
  World = the view at zoom 1 (nothing rewraps), own clamped camera (wheel at the pointer, drag, pinch, double-click
  `resetView`, geometric `flyTo` like the original), headings grow with zoom up to a cap and stay in view, the year row sticks
  to the top while the band is scrolled, bar labels sit inside the visible part of a bar. Click a record / holder = `select`
  (curves to its holders and its bar / from everything it keeps), a year = `setYear` (toggle), a heading = fly there.
  `setFilter(pred)` + `setYear` dim the rest; holders count only lit records. `highlight`, `focus(id)` (record, holder, group,
  cluster), `zoomBy`, `pointOf`, `getVisible`, `setColors` LIGHT (cream) / DARK; events `hover` {kind record|holder|year|group|
  cluster|holderGroup, year}, `select`, `yearChange`, `viewChange`. Pure `RecordAtlasLayout`: `pack` (ordered treemap: every
  split into runs, both directions, best aspect; √n runs above 11 items), `grid`, `axis` (cumulative year weights: base +
  alive + start bump), `yearFraction`/`yearAt`, `ticks` (round years greedy coarse → fine), `place`; `test/RecordAtlas.test.ts`.
  Example: `examples/docatlas.html` + `examples/docatlas-data.js` (the repo's MIT data with its licence header, sample images
  left out): country / access / search filters, legend with counts = access filter, detail card (what, tip, holders / what a
  place keeps + its search links), RU/EN content, light/dark; `?select=&fly=1&year=&country=&access=&q=&lang=ru&theme=dark`,
  `window.atlas`.

- `family/` — `FamilyTree` (subpath `jsngraph/family`): a family tree around one person (after the MyHeritage tree view, own
  design + invented data). `FamilyData {people (given, surname, birthName, gender m/f/u, birth/death {date free text, place},
  living, photo, hints), unions (partners, children, kind married/partners/divorced, date, place)}`. Pure `FamilyLayout`:
  `index`, `parents` (father first) / `children` / `partners` / `siblings` (incl. half, by birth), `year`, `lifespan`; `view(data,
  focus, {up, down, siblings, spouses, card sizes})` = hourglass: ancestors as a pedigree (father's side left, every couple
  centred over its child, `moreUp` where cut off), focus row (older siblings left, partners right, younger siblings after them;
  parents centred over the span of their children), descendants as tidy blocks (person + partners centred over their
  children, `moreDown` = hidden children), plus the drawn unions; `lines(unions, boxes)` = couple line + knot, stem, bus and
  drops from any boxes (the tween redraws them per frame); `relation(from, to)` = English name via the nearest common
  ancestor (great-/2nd great-, half-, aunt/uncle, niece/nephew, nth cousin k times removed; husband/wife/former, in-laws,
  aunt/uncle by marriage, step-parent); `path` (BFS over parent/child/partner). `FamilyTree` (DOM cards + one SVG on
  `view/Camera`): portrait or initials tinted by gender, lifespan, née · place, hint badge, home marker, optional `caption`
  per card (the page shows the relationship to the home person), ▲ / ▼ n buttons and double-click refocus with a tween
  (cards glide, new ones grow out of a relative, leaving ones fade; the camera keeps the new focus where it was, then
  glides it to the centre), `editable` "+" buttons → `addRequest {id, relation}` (host owns the data, `setData`); `select`,
  `highlight`, `setDepth`, `setHome`, `setCaption`, `fit`/`resetView`/`focusCard`/`zoomBy` (explicit moves stop the auto-fit on
  resize), `pointOf`, `getView`, themes via `--ft-*` + `:where()` sheet (`FamilyStyles`). `test/Family.test.ts`. Example:
  `examples/familytree.html` (invented "Kinfold" with the Hartmann family, 52 people, 6 generations, a divorced great-
  grandfather with a half-brother line; drawn SVG portraits, profile panel with facts / family / record hints, path to you,
  add-relative dialog, search; `?focus=&select=&tab=&path=1&mode=pedigree|descendants&captions=0&theme=dark`, `window.tree`).

- `records/` — `RecordGraph` (subpath `jsngraph/records`): cards with a header (icon, title, subtitle) and a table of
  rows (`label`, `value`), links run row → row (`RecordLink {from: {node,row}, to}`), cards may sit in group frames
  (`RecordGroup`, `collapsed` folds a group into one box; merged links keep all `ids`). Pure `RecordLayout`: columns =
  longest path after DFS cycle breaking (`column` overrides), lone cards / frames / collapsed boxes are blocks packed
  per column like a skyline (a frame never covers a foreign card), ordering passes by partner mean keep the pass with
  the shortest vertical link span; a collapsed box sits right of its feeders. Forward links are curves, backward ones
  orthogonal lanes under everything. `RecordQuery`: `lineage` (row up- + downstream, links only, no sibling spill),
  `linkLineage`, `produce` (+1, inputs −1, refuses when one is ≤ 0). Chart: click row/link = highlight flow (again =
  clear), `produce: true` shows "+" on the hovered row, values ≤ 0 are alerts, `RecordIcons` (15 line glyphs or a
  drawer), `RecordTheme` light/dark, Camera pan/zoom/fit. `test/Records.test.ts`. Example: `examples/records.html`
  (made-up bike supply chain with a recycling loop).

- `audio/` — patch documents as Web Audio (subpath `jsngraph/audio`). `AudioPatchEngine(ctx, destination, {units,
  buffers})`: `sync(doc)` keeps a graph in step with a WorkflowEditor document whose node types are audio units (units
  persist across syncs so sources keep playing; new ones start when playing; removed ones are disposed; `disabled` =
  bypass: input straight to output, sources muted), `set(id, key, value)` live, `start`/`stop`/`end(t)`, `setBuffer`
  (restarts that source), `meter(id)` 0…1, static `bounce(doc, {seconds, tail, gain, sampleRate})` via
  OfflineAudioContext. `AudioUnits`: registry (`register`/`get`/`list`/`defaults`) with eleven built-ins (osc, sample,
  gain, filter, eq, comp, dist, delay, reverb, pan, output), each `params` (`AudioParamSpec` range/select/toggle/file/meter
  with `format`) + `build(ctx, host)` → `AudioUnitFx` {in, out, set, start/stop/end, meter}; static formats `pct`/`hz`/
  `db`/`ms`/`pan`. `AudioMaterial`: seeded `drumLoop(sr, bpm)`, `impulse`, `driveCurve`, `toBuffer`. `WavEncoder`:
  `encode`/`blob` (16-bit PCM). `test/Audio.test.ts` (engine against a fake AudioContext).

- `iso/` — `IsoEditor` (subpath `jsngraph/iso`): isometric architecture diagrams, plan + milestones I1–I6 in
  `docs/iso-editor.md` (status I1–I3 = editor with connectors). DOM + SVG on one stage moved by `view/Camera` (CSS transform): the floor is
  one SVG group under the 2:1 matrix from `IsoProjection` (tile {x,y} covers [x,x+1]×[y,y+1]; X = (u−v)·w/2,
  Y = (u+v)·w/4), so grid (visible tiles only, thinned far out), regions (rounded rects, label along the front edge),
  floor texts (drawn ×100 and scaled 0.01 against font minimums; axis y = `rotate(-90)`) and item base tiles are in tile
  units with `non-scaling-stroke`. Items are absolutely placed divs (`z-index` by `IsoProjection.depth`), label callouts
  (dotted leader, `labelHeight` in tile heights) in a layer above. `IsoIcons`: our own procedural kit — 19 icons from
  isometric solids (`box`, `cylinder`, `band`, panels) in a 100×140 box with the tile centre at (50,115), three shades +
  dark outline from one colour; host types via `icons`/`registerIcons` (`render(color)` → inner SVG, `height`). Viewer:
  pan (drag past 3 px, capture only then), wheel zoom, dblclick fit / `itemDblClick`, click/Shift select, `highlight`,
  `focus` (fly), `fit` (auto until the user moves), `setTheme` (`data-iso-theme`), `setGrid`, `setStyleVars` (`--iso-*`,
  `IsoStyles` `:where()` sheet). Connectors (I2): pure `IsoRoute` (A* over tile + entry direction, turn and
  occupied-tile costs, waypoint legs, `corners`, `centres`, `measure`, `atDistance`/`at`, `arrow`;
  `test/IsoRoute.test.ts`) routes around every item tile; drawn as floor paths under the base tiles (solid/dashed/dotted,
  floor arrowheads just outside the end tiles, SMIL dots, transparent hit path) with upright labels; selection, hover,
  highlight; `updateItem`/`updateConnector` re-route, `getRoute`. Editing (I3, default on; `readOnly` = viewer): modes
  select/connect/region/text/pan (V C R T H), drag-move with tile snap (never onto a staying item, routes follow live),
  Shift lasso, region corner / connector end, waypoint and midpoint handles (own SVG above all labels), inline label
  editor (dblclick/F2), arrows/Delete/Ctrl+Z/Y/A/D, system-clipboard fragments, palette `beginDrag`/`dropAt`, `add*`/
  `update*`/`remove`, undo via `RectHistory`, one `change` per gesture. Pure `IsoModel` (move/canMove/remove/fragment/
  paste/freeTileNear/resizeRegion; `test/IsoModel.test.ts`). `IsoEditor` is a façade (document, history, selection, camera, events) over internal parts reached through `IsoHost`: `IsoScene` (drawing + routing statics), `IsoOverlay` (handles/cursor/draft), `IsoLive` (status/actors), `IsoGestures` (pointer), `IsoKeyboard` (keys/clipboard), `IsoLabelEditor`; DOM behaviour in `test/IsoEditor.test.ts`. Live view (part of I5): `setItemStatus` (floor ring + status
  line + progress bar in the label), `setConnectorStatus` (active/colour), `clearStatus`, `setActors` (moving things at any
  floor point, elements kept per id — fine every frame); depth for all upright things = `IsoProjection.zOf(u, v)`; regions
  with `wall` (back edges, per-tile pieces, `doors` gaps, `IsoProjection.walls`); items `scale`/`flip`. Pure parts tested in
  `test/Iso.test.ts`. `LineSimulation` (same subpath, pure): a discrete-time flow line — stations machine (cycle, ideal,
  mtbf) / buffer / source (host fills `out`) / sink, links `flow` (slots, spacing) or `shuttle` (one vehicle there and back),
  lots only move when the target has room (`accepts` incl. lots on the way), random failures by mtbf with `reason` /
  `repairTime`, repair on `repair(id)` (or `autoRepair`), `hold` hook (changeover = down time), run/down/idle time per
  station, `setLoad`, `setTravel` (keeps leg progress), `units()`/`shuttles()` for drawing, events `jobStart`/`jobEnd`/
  `fail`/`repaired`/`deliver`, seeded random (`test/LineSimulation.test.ts`). `examples/factory.html`: made-up juice plant
  on a `LineSimulation` (the page adds trucks, orders + changeovers, the technician; travel times from `getRoute`), conveyors as static actors, the technician walking
  via `IsoRoute`, changeovers, OEE/throughput/order book/automation pyramid); its icons are own drawings from IsoIcons
  primitives in `examples/factory-icons.js` (`window.FactoryIcons`). Example: `examples/iso.html` (made-up web shop, icon-kit gallery linked to highlight).

- `lab/` — `LabMap` (subpath `jsngraph/lab`): a homelab / small-network sheet (after a reel of a Claude-drawn homelab
  diagram, own design + invented data). DOM cards + one SVG for the links on a stage moved by `view/Camera`. `LabData`
  {networks (VLAN, cidr, colour), nodes (`kind` device | cloud, tab title + role, model/ip/host/os, icon, accent, `ports`
  rj45/sfp/coax/usb with label above / name below / VLAN dots / `flag` = exposed, `sections`), links (port → port, `speed`
  = line width via `LabLayout.width`, `network` = colour, `kind` cable/wan/vpn/console/wireless, `label`, `bond` ring +
  `bondLabel`), panels left/right (`table` with tag pills + `ref`, `networks` auto, `legend` auto from the links, `flow` =
  mini pipeline on a col/row grid with groups, `note`)}. Sections nest (`row`/`stack`): `specs` (orange-bar hardware
  facts), `services` (icon tiles), `apps` (grouped columns, CT tag/meta, monospace url, pills, sub-items), `pools` (bar,
  disk bays, warn ≥ 80 %, alert ≥ 90 %), `rows`, `cards` (VMs inside a host). The DOM is built and measured first (card
  sizes, port offsets; happy-dom falls back to defaults), then pure `LabLayout` places it: `tiers` (cycles cut by a DFS
  from the roots, then longest path; `node.tier` wins), rows under their feeders in port order, links as orthogonal
  runs in the channel below a row with greedy lanes, a link over several rows through a free `corridor`, panels in side
  columns; `path` (rounded), `labelAt`, `simplify`. Hover port / card / link / network row = `.lab-focus` dims the rest,
  tooltips, `findService`, `highlight`, `highlightNetwork`. Live checks: `setLinkState` (negotiated speed, state, note,
  `traffic` = SMIL dots), `setPortState`, `setNodeState`, `setPool`, `pulse`, `clearStates`. `--lab-*` vars, `:where()`
  sheet (`LabStyles`, dark default, `data-lab-theme`), `LabIcons` (63 own 24×24 line glyphs, `register`). Tests
  `test/Lab.test.ts`, `test/LabDom.test.ts`. Example: `examples/homelab.html` (invented "Quarry Lane": ISP router → firewall
  → LACP → switch → devices + a Proxmox host with NAS VM pools and 20 containers; networks/legend/port forwards/media
  pipeline panels; simulated read-only checks find a 1G cable and a filling pool; `?check=1&fast=1&traffic=1&theme=light&
  select=&focus=&net=&find=`).

- `panel/` — control panels as wiring diagrams (subpath `jsngraph/panel`, after a post about a smart-home lighting-board
  training simulator, own design + invented modules). `PanelData {rails, modules (id/label/sublabel, kind breaker|rcd|psu|
  controller|input|relay|dimmer|terminal|generic, `rail`, `width` in module units, `top`/`bottom` terminal names left → right,
  `channels` = status LEDs, `bridges` = internally joined terminals), devices (wall button/switch, lamp, strip, … on the `side`
  left | right, `terminals`), wires ("owner:terminal" → "owner:terminal", `kind`), kinds (label, color, dash, stripe)}`. Pure
  `PanelLayout`: modules packed per rail, a horizontal duct above / below every rail plus side ducts; a module terminal drops
  straight into the duct it faces, runs along it, if needed down the side duct nearer to the wire's middle into another duct or
  out to a device; lanes per duct by greedy interval colouring (`colour`), ducts grow with their lanes, devices spread down
  their column; `simplify`, rounded `path`, `pathLength`, `along`. Pure `PanelNet`: union–find over wires + bridges (`net`,
  `connected`, `wiresOf`, `at`, `route` = BFS wire chain, `broken` wires left out). `PanelBoard` (SVG on `view/Camera`,
  display only): enclosure, slotted ducts, DIN rails, modules (screw terminals with names, label plate with kind accent, breaker
  levers, controller screen, LEDs), wires (dark casing + colour, dash/stripe, end ferrules, transparent hit path), devices
  (rocker button, bulb with halo, LED strip); `setChannel` (LED on/level/colour), `setDevice` (level, pressed, fault), `setWire`
  (active = glow + marching dashes, broken = red cross), `clearStates`, `pulse(wires, {sequential, reverse[], duration})` →
  Promise (a broken wire stops the dot halfway), `highlight`, `trace(wire|ref)` (click on a wire does it), `setKindVisible`,
  `focus`, `resetView`, `zoomBy`, `terminalPoint`, `net()` (with broken wires); pressing a button/switch emits `devicePress`
  down / up (pointer captured), plus `wireClick`/`moduleClick`/`deviceClick`/`hover`/`trace`/`backgroundClick`/`viewChange`;
  `:where()` styles injected once. `LightingController` (pure): short / long / double press by time (`down`, `up`, `step(t)`; a
  short press waits `doubleMs` only if the input has a double action), matrix of actions per input (toggle — a group toggles
  together —, on, off, dim = ramp while held with the direction flipping per hold, scene, allOff), relay / dimmer outputs with
  `minLevel` and remembered last level, `set`, `run`, `setAction`, `reset`, events press / output / rampEnd.
  `test/Panel.test.ts`. Example: `examples/lightpanel.html` (invented "Luxbench" trainer, flat 4B: 2 rails, 10 modules, 7 buttons,
  6 lamps + 2 LED strips, 55 conductors; press matrix with the fired cell lit and cells that cycle through actions; signal path in
  5 steps with Back / Path / Next and pulses; health from `PanelNet` — a module that is unpowered or off the bus does not answer,
  a load whose wiring is cut stays dark, the status line says which; 230 V / 24 V toggles; fault drill breaks a hidden wire, mark
  the suspect, reveal, repair; conductor list; keys 1–7; `?trace=W12&input=SB3&step=2&drill=<seed>&demo=0&still=1`,
  `window.panel`).

- `energy/` — home energy widgets (subpath `jsngraph/energy`, after a reel of a solar dashboard, own design + invented
  data). Pure `EnergyModel`: `solarAt` (sine arch sunrise→sunset ^1.35, passing clouds via seeded value `noise`), `loadAt`
  (base + morning/evening/day bumps), `priceAt` (TOU periods, wrap over midnight), `dispatch(solar, home, ev, soc,
  battery, hours)` = solar serves house + car, surplus charges the battery (room / `maxCharge`), rest exported; deficit
  from the battery down to `reserve`, then the grid (battery > 0 charging, grid > 0 importing; balance solar + grid = home +
  ev + battery), `simulate` (a day in `step` minutes, EV window `solarOnly`, `gridChargeTo` in the cheapest period) →
  samples + `totals` (kWh in/out, self-sufficiency/-consumption, cost vs `costWithout`, savings, peak), `at` (blend),
  `until`, `timeToFull`, `runtime`. `EnergyIso` (pure): `project(p, scale, plan)` iso ↔ top view, `box` faces,
  `panels` on a plane, `along`, `shade`/`mix`, `sun(hour)`. `EnergyHouse` (SVG + HTML labels): procedural isometric house
  (roof panels, chimney, garage, battery with SOC strip, inverter, car + charger, grid pole with a hanging wire, trees),
  cables from the inverter to every part with dots (count/speed by |kW|, direction by sign — rAF, `advance`, reduced
  motion = still), label bubbles in % of the view box (element keeps the view box's aspect ratio), sun arc + lit windows
  via `setHour`, `setFlows`/`setSoc`/`setFormat` (kWh for a "today" view), `highlight`, `partHover`/`partClick`, light/dark.
  `SolarRoof` (SVG): strings as plates (`plates`: next one to the right on screen), panels as columns by output (colour
  ramp, `shaded` grey, `blocked` slots = chimney block), morph iso ↔ `plan`, hover/click/`select`, `setOutputs`, `stats`
  (blocked/empty slots skipped). `--en-*` / `:where()` sheet `EnergyStyles`. Tests `test/Energy.test.ts`,
  `test/EnergyDom.test.ts`. Example: `examples/solar.html` (invented "Sunhaven", Birch Lane 12: 21 × 410 W, 13.5 kWh
  LFP, EV on surplus; Overview = house + solar today + battery ring + production vs consumption + savings + activity feed
  generated from the simulated day; Production = SolarRoof with a chimney-shaded A-05 after 13:00, strings, panel
  curve, month bars, record day; Battery = cell, SOC + hourly charge/discharge, mode Self/TOU/Backup and reserve slider
  re-simulate; Billing = KPIs, 12-month savings, grid balance, tariff timeline, invoices; live clock 1 sim-min/s;
  `?view=&t=&theme=dark&live=0&panel=&roof=plan`).

- `vfx/` — 2.5D game effects (subpath `jsngraph/vfx`). `VfxStage` (DOM): one canvas fitted to a design size (960×610,
  floor origin 150 up), cached `background(ctx, view, project)` painter, camera shake, floor click → `castAll` there
  (`floorClick`/`missClick`), `auto` repeat, `speed`, `setPaused`, `advance(s)` (pre-warm / freeze), `getActivity`,
  `getStats`, on-demand loop idling when nothing runs. `VfxSystem` (no DOM): effects of layers keyed by id path, so
  running casts follow `setEffects` edits; particle layers = emitter (burst/stream, shapes sphere/ring/disc/area/column)
  + modules motion/noise (value-noise turbulence)/collide (floor bounce, splat decals); bolt/flash/wave/shake/mark layers
  and custom kinds (`p.duration` ms); decals refresh instead of piling up; caps, seeded `random`, `marks` registry.
  `VfxRenderer`: every stage protected (particles tinted per 16 gradient steps, additive or depth-sorted, velocity
  stretch; midpoint-displaced bolts; flash envelope; shockwave; decals), `drawers[kind]` for custom layers.
  `VfxSprites`: procedural grey masks painted lazily (`register(name, painter)`), tint LRU. `VfxPalette`: gradients +
  lights (unknown light = CSS colour). `VfxGraph.compile(doc, {params, sources})`: WorkflowEditor effect graph → effects
  (disabled modules/delays bypassed, disabled sources dropped; layers carry `nodes`/`conns`). `test/Vfx.test.ts`.

- `atlas/` — building blocks for star maps / plane atlases (subpath `jsngraph/atlas`), all pure except the painter:
  `SpiralArms` (log spiral angle = t0 + wind·ln(r/r0), `point` = Gaussian scatter with a seeded source, `pickArm` by
  weight, `armDistance`, statics `pair`/`four`/`gauss`/`pick`); `PlanarLanes.build(points, {maxLength, maxDegree (number or
  per point), join})` = pairs shortest first, kept when no end is full and nothing is crossed, then pieces joined by the
  shortest lane (`long`); `LaneNetwork` (Dijkstra on a binary heap with an optional cost, `load(pairs)` = trips per lane,
  `components`, `neighbours`); `InfluenceTerritory(sources {x, y, reach, owner}, owners, {bounds, cells, margin})` = strongest
  positive reach − distance per grid point, `ownerAt`/`strengthAt`/`leadAt`, `borders(owner)` = marching squares on the lead
  over the runner-up (neighbours share one line), `piece` (flood fill), `rim` (border points of one piece, for labels),
  `cells` (count + centroid), `pixels`/`toCanvas` + `imageTransform` (fill fading in from the border); `GalaxyPainter`
  (seeded textures: spiral/lens/elliptical/irregular, every stage protected — halo, armHaze, bulgeHaze, dustRing, dustLanes,
  stars, nebulae, bar, core —, palette registry, lengths scale with `radius`). `test/Atlas.test.ts`. Used by
  `examples/galaxy-atlas.js`.
  Planets (same subpath): `PlanetNoise` (seeded 3D Perlin, `fbm`, `ridged`, sampled on the unit sphere = no seam);
  `PlanetSurface` (pure) — `bake(spec, width)` once per spec on an equirectangular grid (elevation with domain warp + ridges,
  sea level = quantile of `sea`, moisture, temperature from latitude + altitude, `lifeAt` = life level at which a texel turns
  green — shallow seas first, wet mild coasts next —, clouds, settlement sites by `cityTerrain` land/coast/sea/any with births
  + light specks; `kind: 'gas'` = turbulent bands + storm), `compose(bake, life, civilization, palette, into)` = albedo, night
  lights, water mask (cheap, so time can be animated), `network(bake, civ)` = lit cities + nearest-neighbour links,
  `probe` = biome/altitude/°C at a lat/lon. `PlanetGlobe` (DOM, canvas): a per-pixel table (row, base longitude, light terms)
  that only changes with size/tilt/light, so spinning is one texture offset per frame; bilinear albedo via packed Uint32
  reads, clouds drifting faster, sun glint on water, soft terminator, city lights + aurora oval on the night side,
  atmosphere rim + halo, rings (back half behind the disc), moons on inclined orbits, great-circle city links; drag turns +
  tilts, hover/click probe (`hitAt`, `project`), `focus(lat, lon)` tween, `setLife`, `setSpec`/`setBake`, `setOptions`,
  `maxFps` / `maxResolution` for many small globes, pauses off-screen (IntersectionObserver) and in hidden tabs. ~70 ns per
  disc pixel in headless Chrome, so gallery cards use 300 px / 20 fps. Tests `test/Planet.test.ts`, `test/PlanetGlobe.test.ts`.
  Example: `examples/worlds.html` (planet forge with dials, star colour, moon/rings/aurora/routes, a 4.5 Gyr clock with a
  chronicle, hover readout; six invented worlds as cards that load into the forge; `?world=<id>`, `?t=<Gyr>`).
  Satellites (same subpath): pure `SatelliteOrbit` — circular orbits (`SatOrbit` altitude/inclination/raan/phase/epoch) with
  J2 nodal drift, Earth rotation angle, `eci`/`ecef`/`subpoint`/`geo`/`vector`, low-precision `sun`/`subsolar`, `inShadow`
  (cylinder), `look` (elevation/azimuth/range from a station), `passes` (scan + bisection to 1 s, golden-section peak, `cut` at
  the window), `closestApproach` (scan + golden section: time, miss, relative speed, midpoint), `through(point, at, incl, alt,
  ascending)` = orbit over a place at a time (how the example places its conjunction), `footprint`, `groundTrack`, `ring`,
  `compass`; spherical Earth, fine for a view, not for operations. Pure `GlobeProjection`: orthographic `project`/`invert`
  (x east, y north-up, depth to the viewer), `visible` (behind the disc only when inside it), `lerp` (short way, zoom in log
  space), `circle`, `arc`, `runs` (visible/hidden pieces that join), `landDots` (equal-area staggered dots from the WorldMap
  land, cached). `SatelliteGlobe` (ChartSurface, transparent by default): ocean shaded per pixel on a small offscreen image
  (day/night from the real sun, limb haze, glint), land dots in day/twilight/night buckets, `lights` glow on the night side,
  graticule, orbits front/back (`orbits` all|selected|none), selected ground track ± half an orbit + footprint + drop line,
  stations (greedy label declutter, `offline` hollow) linked to satellites above `minElevation` (dashed, flowing dot;
  `links`, `getLinks`), satellites (selected = small craft along its motion, pulse; `debris` = cross), markers with pulse +
  callout (also in space via `alt`; callouts/pills flip left at the right edge); `altitudeScale` exaggerates heights. Simulation
  clock `time`/`speed`/`setPaused`/`advance`; drag turns, wheel zooms, double-click `resetView`, `focus`/`focusOn`, `follow`,
  `autoRotate`; `select`/`highlight`, `pointOf`/`project`/`placeAt`/`subpoint`; events `hover`/`click`/`select`/
  `backgroundClick`/`viewChange`/`frame` (after every frame — cards that follow a satellite move here). `test/SatelliteGlobe.test.ts`.
  Example: `examples/satops.html` (after a satellite-operations dashboard shot, own design + invented operator "Halvard": 18
  Kestrel SSO satellites in 3 planes + 4 Wren IoT relays, 3 debris objects, 10 stations at real places (one down); conjunction
  alert with an encounter scope (debris relative to KST-203 along/cross track), TCA/miss/Pc, "Plan avoidance" raises KST-203 by
  2 km and re-runs the search; floating satellite card with a leader line, telemetry (speeds, battery from the eclipse history,
  view pad), passes/fleet table with search + pages, contact-risk LineChart per station (made-up rain fade + antenna load);
  `?select=&t=<ISO>&speed=&still=1&tab=fleet&follow=1&orbits=all`, `window.ops`).

- `ocean/` — kit for illustrated ocean scenes (subpath `jsngraph/ocean`). The land is exchangeable: everything takes an
  `OceanTerrain` (abstract: `bounds`, `height`; `land` > 0 on land and exactly 0 on the coast — override it when the height
  jumps at a cliff; `wetness`, `color`/`cliffColor` + `setPalette`, `coast(step)` = marching squares on `land`, chained into
  closed polylines, the bounds frame counts as sea). `IslandTerrain` (radial plateau + cliff, coast harmonics `shape`,
  radial `valleys` {at°, depth, width}, `bumps`, ripple, wet side; `coastPoint(deg, f)`, `valley(x, z, i)`, `radiusAt`;
  built-in lengths tuned at 10.5 km and scaled by the radius), `CoastTerrain` (mainland: wavy shore through a point with an
  `inland` direction, land rising over `rise`, valleys along the shore; `world`/`local`, `coastPoint(along, off)`,
  `shoreAt`), `GridTerrain` (measured heights, bilinear, 0 m contour = coast; `bake(terrain, step)`). `TerrainPainter`:
  grid cells clipped to the coast (coast vertices take the height just inland = cliff top) + cliff walls along `coast()`,
  lit from `light`, depth-sorted (`faces` without drawing; stages protected), through an `OceanProjector` (x east, y up,
  z north → screen + `depth`). `OceanBox`: the sea as a box cut open on one side (`cut` south/north/west/east,
  `depthScale`): `surface`/`cutFace`, `cutPoint(u, depth)`, `fillSurface`, `drawSwell` (lines parallel to the cut,
  sideways or `vertical`), `drawCut` (+ rim), `clipSurface`/`clipCut`, `drawRays`, `drawDepthScale`, `surfacePath`/`ring`.
  `OceanRoute`: uniform Catmull-Rom through waypoints (closed or open), timed by a `speed` function (`slowNear`), `at(frac)`,
  `distanceAt`, `points`. `OceanSprites`: canvas-path animals + boat in a unit box (gannet fly/dive, gull, tuna, dolphin
  common/bottlenose/spotted, humpback, fluke, pilot, sperm, shearwater, squid, boat; `DOLPHIN` tones, `BLOW_ANGLE`).
  `test/Ocean.test.ts`.

- `git/` — commit history views (subpath `jsngraph/git`). `CommitGraph` (DOM rows + one canvas for the lanes): the graph list
  of desktop git clients — `GitData {commits (id, parents first-parent first, message, author, email, date ISO | ms, data), refs
  (name, kind branch | remote "origin/x" | tag | stash, target, color, upstream), head (branch name or commit id = detached), wip
  {label, files} | null}`. One row per commit (ref pills — a local branch and its remote on the same commit share one pill with
  both icons, HEAD ringed, "+n" past `maxRefs` —, subject, author, date via `dateFormat`, short sha); lanes drawn straight with
  S-curves across one row gap, author initials in the dots (`avatars`), merges hollow, HEAD ringed, stubs for parents outside the
  data; the uncommitted row (`CommitGraph.WIP_ID`) is a synthetic commit on HEAD, dashed. Virtual rows (only the visible ± 6
  exist; the canvas is redrawn on scroll), so thousands of commits scroll. Click selects (`select`, `commitClick`), ↑/↓/PgUp/
  PgDn/Home/End walk, double-click / Enter = `commitDblClick`, right-click = `contextMenu` (only when listened to, with the pill's
  ref), pills emit `refClick` / `refDblClick`; `highlight(ids)` (search hits tinted, rest dimmed), `setFocus(ref)` (dims what the
  ref does not reach), `scrollTo(id, 'nearest' | 'center')`, `pointOf`, `colorOf` (lane colour, e.g. for sidebar dots),
  `getLayout`, `getQuery`, `getHeadCommit`, `setColumns`, `setMaxGraphWidth`, `setAvatars`, `setTheme` dark | light | auto,
  `setStyleVars` (`--cg-*`, `:where()` sheet `CommitGraphStyles`). `setData` keeps the selection and the first visible commit in
  place and flashes new rows. Lane colours: own `ref.color`, else `mainline` branches (default main/master/develop/dev) take
  palette 0, 1, …, others hash the branch name at the track's tip (stable across commits). Gotcha: `.cg-root` is `height: 100%`
  — give the container a height. Pure `GitLayout`: `order` (children before parents, newest first via a heap; 'topo' shows a
  merged side line before its base continues; 'given'), `layout` (lanes like `git log --graph`: leftmost waiting lane or a free
  one, first parent continues, further parents take the waiting lane or a new one, lanes waiting for the same commit join there;
  `mainline` tips reserve lanes 0…k from the top), `path` (lane/row points), `visible`, `initials`, `hash`. Pure `GitQuery`
  (`ancestors` cached, `isAncestor`, `mergeBase`, `aheadBehind`, `range` = `git log b..a`, `containing`, `firstParents`).
  `test/Git.test.ts`. Example: `examples/gitui.html` (invented repo "tidepool", a static site generator: ~260 commits generated
  with git-flow features/releases/hotfixes, tags, a stash, local ahead / behind its remote; sidebar local/remote/tags/stashes with
  ahead/behind + focus eye, details with parents / containing branches / files +/−, generated unified + split diffs with a small
  highlighter, staging area + commit / amend, simulated fetch (teammates' commits, a new remote branch), pull (ff or merge),
  push (publish, rejected when behind), checkout / detached, branch / tag popovers, merge, cherry-pick, revert, delete, stash /
  pop, search with hit stepping; `?select=<sha|ref|wip>&file=&view=split&focus=&q=&fetch=n&wip=0&theme=light&seed=`,
  `window.git`).

- `util.ts` (subpath `jsngraph/util`) — small shared helpers: `Random` (seeded; statics `mulberry32` / `parkMiller` /
  `lcg` return plain `() => number` — the examples use these instead of copying the formulas; an instance adds `range`,
  `int`, `chance`, `pick`, `normal`, `shuffle`, `fn`; `RectRandom` is now a `Random`, `GalaxyPainter.seeded` /
  `LineSimulation.seeded` delegate to it), `FFT` (radix-2 for a power-of-two size, in-place `transform`, Hann-windowed
  `magnitudes`/`db`), `Voronoi` (`cells(sites, outline)` = half-plane clipping nearest first, `clip`, `inside`,
  `centroid`). `PhaseRingGeometry.moonPhase(ms)` + `SYNODIC_MONTH`. `test/Util.test.ts`. Used by waterfall (FFT),
  newsroom (Voronoi), moonphase and ~20 pages (Random).

- `rack/` — `RackView` (subpath `jsngraph/rack`): 3D network cabinets on one canvas through `Camera3D` +
  `Camera3DControls` (z up, mm; the renderer gets a `Camera3DFrame`). Scene = `racks` (units, mm sizes, `base` plinth) + `devices` (`u`/`height`, `look`, `color`,
  `depth`, `ports` groups count/rows/group/from/to/kind, `label`/`sublabel`, `portNames`, shelf devices `on` + `x` +
  `heightMm`, `uplink` = internet hand-off, `poeBudget`, free `data`) + `links` (port → port or `{label}`, `kind` colour
  key, `flagged`, `poe`). Façade only draws + emits (`hover`/`click` with `RackHit` device|port|cable, `selectionChange`,
  `rackChange`, `viewChange`); the host builds panels and links them back with `highlight(hit)`. `updateDevice(id, patch,
  {animate})` places devices (slide-in), `freeUnit`, `getNetwork`/`getPath`, `endLabel`, `setView('angle'|'front')`,
  `setXray`, tooltip text or function. Extension points: looks (`RackLook.draw(face, device)` on a `RackFace` with local
  mm — rect/text/lines; built-ins `RackLooks.defaults()`: switch, appliance, patch (keystone + numbers), brush, recorder,
  ups (display lines = `sublabel` split at \n, `display()` overridable), pdu, box, shelf; option `looks`) and a
  `RackRenderer` subclass (every stage protected: floor, cabinet inside/front, device, ears, ports, cable, plugs, dots).
  Pure, tested in `test/Rack.test.ts`: `RackGeometry` (dims, deviceBox, ports, freeUnit, routeBetween/routeOut, centripetal
  `spline` — uniform Catmull-Rom loops on uneven spacing —, faces incl. bottom, `before`/`paintOrder` = topological by
  separating axis plane, since centre distance misorders boxes of different depth; a shelf is plate + lip; `clip` at the
  near plane) and `RackNetwork` (linkAt, otherEnd, BFS `path` to the uplink ignoring flagged links, `downstream`).
  Painter: cabinet inside → devices → cable parts behind the frame (split exactly at y = −4) → plugs (clear body + latch +
  boot, the cable starts behind the boot) → front frame → cable parts in front. Example: `examples/rack.html` (invented
  hotel, MDF 24U + 6U wall cabinet; page = data + panels; `?rack=desk&select=sw01&xray=1&view=front&theme=dark`).

- `warehouse/` — `WarehouseView` (subpath `jsngraph/warehouse`): a high-bay warehouse digital twin (after a SCADA-3D reel,
  own design + invented data). WebGL2 instanced boxes on a `ChartSurface` (GL canvas under the 2d overlay; no WebGL2 →
  message, `supported` false) through `Camera3D` up 'z' (`WarehouseGL.viewProjection` rebuilds `Camera3DFrame.project`
  as a clip matrix, tested against it). `WarehouseGL`: one unit cube per instance (centre, size, colour, `pattern` =
  divisions per axis for planks/cartons/rollers, flag), face light, screen-space outlines that fade on small faces,
  distance fog, line layers for the floor grid + plan; clip flag per instance in the vertex shader — 0 = hidden when
  the centre is outside, 1 = never, 2 = cut to the clip box (uprights, beams, masts) — so slicing never re-uploads;
  `seeThrough` hides centre-tested boxes on the line eye → selection. Pure `WarehouseLayout`: `resolve(spec)` (aisles
  along +y side by side in x, bays, levels, sizes), `aisleX`/`rackX`/`levelZ`/`cellPoint`, `cellId` "s3-left L4 · C7" +
  `parseCell`, `structure` (uprights, one long beam per level/face, rails), `conveyors` (in-feed per aisle + cross),
  `feedPoint`/`crossPoint`, `sign`, `crane` (carriage, mast, lift, fork, carried pallet), `palletBoxes`, `floorGrid`,
  `floorPlan`, `inClip`, `rayBox`, `onSightLine`. View: scene `{spec, pallets (cell, height, colour), cranes (aisle, y,
  lift, fork, carrying, mode auto/manual/fault/off), movers (free pallets)}`, `setClip({x|y|z: [lo, hi]})`, hover/click by
  ray (`hover`/`click`/`select`), selection blue, `highlight(ids)`, `focus` (pallet = from its aisle, crane = along the
  rails; `focusPose` pure), `addPallet`/`setPallet`/`updateCrane`/`setMovers` (host-driven), `pointOf` for cards, faulted
  cranes red with a pulsing marker. `test/Warehouse.test.ts`. Example: `examples/warehouse.html` (invented "Hollin DC ·
  Hall B": 16 aisles × 2 × 40 bays × 12 levels, ~12k pallets with goods; cranes store from / retrieve to the in-feed
  conveyors (lanes switch direction), faults with codes, alarm list, hold-to-reset + toast; Z/X/Y slice panel snapping to
  levels/aisles/bays; pallet / crane cards with own product drawings; `?select=STK-…|crane10|pallet&fault=1&axis=z&lo=&hi=
  &intro=0&still=1`, `window.warehouse`).

- `arch/` — `ArchDiagram` (subpath `jsngraph/arch`): an architecture map of a code base (after a GitDiagram page, own
  design + invented data). `ArchData {groups (label, color, row), nodes (label, file, group, kind component|actor, row,
  note, url, data), edges (from, to, label, style solid|dashed)}`. DOM cards (title + monospace file, broken only after
  "/" via `<wbr>`; measured at `max-content`, estimated without a layout engine) + two SVG layers (tinted group frames with
  an uppercase mono caption; edges with arrowheads, a transparent hit path and labels on a plate in the colour underneath)
  on a stage moved by `view/Camera`. Pure `ArchLayout`: two-level layered layout top → bottom — each group laid out alone
  (rows = longest path of its inner edges, barycentre sweeps, cards pulled under their parents by `place1d`), then groups
  and loose nodes as units the same way; `ranks` breaks cycles by a DFS in input order, pulls sources down to just above
  their first successor, `row` fixes a unit's layer; `labelAt` = segment midpoints (longest first) clear of cards and
  earlier labels. Pure `ArchRouter`: sides by relative position, ports spread per side in the order of the far ends and
  snapped to the grid, then A* per edge on an 8 px grid (state = cell + heading; costs for turns, running along / crossing
  earlier edges, entering a foreign group frame; cards + clearance blocked; short edges first; fallback Z route),
  `simplify`, rounded `path`. Viewer: drag pans, wheel zooms only with Ctrl/⌘ or pinch (`wheel` 'ctrl' | 'always' |
  'none') so a page keeps scrolling, double-click fits; `autoHeight` sizes the element to the diagram at the fitted width
  (`padTop` for an overlay toolbar, `setAutoHeight(false)` for fullscreen); hover lights a card's edges (violet, bold
  labels), `select`, `highlight(ids)` dims the rest, `trace(edgeIds)` = marching dashes, `focus`, `zoomTo`/`zoomBy`/`fit`,
  `edgesOf`, `getLayout`, static `toMermaid`; themes light (lavender) / dark / auto via `--ad-*` + `:where()` sheet
  (`ArchStyles`). `test/Arch.test.ts`. Example: `examples/repodiagram.html` (invented repo "fernhollow / kestrel", a
  self-hosted file sync server: 5 groups, 25 parts, 31 connections; zoom bar, file panel with uses / used-by, tour of one
  upload, Info / Export (Mermaid, JSON, SVG wiring) / Re-layout, write-up with entry points and component / connection
  lists; `?select=&fly=1&tour=n&theme=dark`, `window.diagram`).

- `office/` — `OfficeFloor` (subpath `jsngraph/office`): an office floor for a badge / attendance dashboard (after a
  reel of a Three.js office template, own design + invented data, no Three.js). Canvas on `ChartSurface` through
  `Camera3D` up 'z' (metres) + `Camera3DControls`; boxes painted in `RackGeometry.paintOrder` (which got an `eps`
  argument — 0.5 = mm for racks, 1e-4 here). Plan `OfficePlan {width, depth, zones (team tint + name/“n / m desks” printed
  on the floor), desks (facing 0/90/180/270, kind fixed/hot), rooms (cut-away walls, `doors` gaps, table + chairs), props,
  entrance, reader}`. Desk = panel legs, top (id printed on it), monitor whose screen takes the sitter's colour, chair;
  people = billboard torso + head with initials. `setOccupant(desk, occ, {animate})` (fill = light column + floor rings +
  pop-in; leave = fade), `setOccupants`, `walk(occ, {from, to, speed, vacate})` → Promise (A* route, dashed route ahead +
  target ring, seats on arrival, `arrive` event), `pulseReader`, `select`/`highlight` (desk / zone / team / occupant ids),
  `focus` (desk / zone / room / 'all'), `resetView`, `deskPoint`, `deskAtScreen`, `setPadding`, `setLabels` (name pills,
  weak ones dropped when they overlap), `setPaused`/`advance`, dark/light `OfficeThemeTokens`. Home pose via static `fitView`
  (projected floor box fills the padded viewport, then the target's screen point is shifted to centre it). Events
  `deskHover`/`deskClick`/`zoneClick`/`roomClick`/`backgroundClick`/`select`/`arrive`/`viewChange`. Pure `OfficeLayout`
  (`seat`, `footprint`, `deskBoxes`, `walls`, `roomFurniture`, `propBox`, `bench` = facing rows, `zoneAt`/`roomAt`/`deskAt`,
  `grid` + `route` = 8-neighbour A* without corner cutting, string-pulled; `along`, `pathLength`, `clear`) and pure
  `OfficeRoster` (teams, people with own desks, visits, leave, remote days; `tap` in/out hands out own desk → free hot /
  ownerless desk in the team zone → anywhere, `full`; `move` re-seats into the new zone; `approve`/`decline`; `status`
  office › leave › remote › absent, `attendance`, `hourly`, `utilisation`; UTC day helpers `days`/`monday`/`shift`/
  `workdays`/`clock`). Tests `test/Office.test.ts`, `test/OfficeDom.test.ts`. Example: `examples/office.html` (invented
  “Tidewell Studio · Level 4”: 41 people in 5 teams, 42 desks, simulated day at 1 min/s with arrivals walking in, badge
  card, activity log, KPIs, roster with team selects, leave requests, stacked attendance BarChart over three weeks with
  booked/remote/leave, hourly LineChart; “Play the story” = Jonas taps in → A3 fills → moved to Data → Priya's leave
  approved and shown in the chart; phone view turns the floor lengthwise; `?story=1&t=HH:MM&live=0&team=&select=&theme=light`,
  `window.floor`/`window.roster`).
  `look: 'diorama'` (for `examples/officemap.html`): orthographic, `WARM` theme, plank floor on a slab, rounded zone rugs,
  furniture from `OfficeLayout.propParts` (sofa/pouf/coffee/lamp/shelf/meeting with `accent` chairs/rug/plant leaves),
  full-height `outerWalls` with windows/art/clock (only the far ones: `wallFacesEye`), portrait `image` markers over
  seated desks and "+" on free ones, chairs in the zone colour; `rotate(±1)` turns 90°, `zoomBy`. `fitView` includes the
  outer wall tops. Example: `examples/officemap.html` (invented "Deskday" for Northbank: diorama map ↔ org chart with
  drag-to-transfer, lanyard access pass dragged down to check in, presence pills, leave requests, January calendar,
  attendance BarChart + who-was-where grid, page-drawn SVG portraits; story `?story=1`, `?select=&tab=&mode=org&pass=`).

  Extensions for `examples/agentoffice.html` (after a Threads screenshot of a Russian AI-agent office dashboard, own brand "Kadr",
  layout/texts kept): `OfficePlan.outline` (right-angled polygon; slab, outer walls, walking grid, fit and `bounds` follow it;
  `OfficeLayout.outline` normalises to counter-clockwise, `outerEdges` = one wall box per edge — n/s walls reach round convex
  corners, w/e walls stop short at concave ones, so boxes never overlap — `edgeFacesEye`, `inOutline`/`inPolygon`; wall items pick
  their edge by side + range or `edge`), rooms with `floor` + `floorPattern` planks/tiles/carpet/none, `walls` (sides or false),
  `glass` sides, `wallHeight`, `light` (additive pool through a local affine), props armchair/foosball/counter/cone/ladder/barrier/
  paint/bench/screen/board/hub (shape 'ring' = additive glow ellipse), wall items 'screen'/'board', theme `partition`/`outerWall`,
  occupant `beacon` (status dot over the head, keeps the loop running) / `ring` (floor ring in figures mode) / `head`, option
  `walkRoutes`, walk `stay` (standing people) / `quiet`, `getPeople`, `updatePerson`, `removePerson`, `pointOf`, `personPoint`,
  event `frame` (overlays follow here). The page: 15 rooms (3 non-agent + renovation), 19 counted agents, simulation
  razv → scen → rask → mont → reels → pack → ctrl/publ (auto) → tele; accept/rework in the drawer or the Tasks tab, couriers walk the
  handoff, humans wander and talk, Pipeline page, bell, quiet toggle; English by default, `translate="no"` (browser translation
  fought the 500 ms card updates and flickered), option `deskLabels`; `?lang=ru&select=<room>&view=tasks|pipe&still=1&seed=`,
  `window.agentOffice`.

- `gantt/` — `GanttTimeline` (subpath `jsngraph/gantt`): a project timeline for dashboards (after a reel of a React project
  dashboard, own design + invented data). DOM only, sized to the container width, height follows the rows. `GanttData {people
  (name, initials, color, image), groups (label, sublabel, color, collapsed), tasks (group, label, start/end 'YYYY-MM-DD' end
  inclusive, people, color, milestone, done)}`. Per group a summary row (tinted span "n tasks · d days", or `summary(group,
  stats)`, + milestone diamond at the end; click the label = collapse, `groupToggle`), tasks as pills with initials chips —
  solid while today is inside, outlined ahead, muted with ✓ when done; label outside when the bar is short (width estimated by
  `GanttLayout.textWidth`, no layout engine). Week ticks on Mondays, today line + date pill, weekend bands. Drag a bar =
  move, drag an end handle = resize (whole days, `minDays`), Escape cancels, click selects (`taskClick`, `select`), ←/→ move the
  selection (Shift = its end); one `change {id, start, end, before, mode}` per finished gesture, already applied inside.
  `setFilter(person)` dims everyone else's tasks, `highlight`, `setRange`/`fitRange`/`getRange`, `setToday`, `updateTask`,
  `setCollapsed`/`getCollapsed`, `setEditable`/`editable`, `setTheme`, `setStyleVars` (`--gt-*`, `GanttStyles` `:where()` sheet).
  Pure `GanttLayout` (UTC day numbers `day`/`iso`/`weekday`/`monday`/`ticks`/`workdays`/`label`, `extent`/`range`, `stats`,
  `rows`, `box`, `dayAt`, `snap`, `drag`, `load` per person and workday with a weight, `initials`); `test/Gantt.test.ts`.
  Example: `examples/projects.html` (invented "Tideline" for Brackwater Studio: 8 people, 4 projects; Timeline page with
  open-tasks hero card, booked hours per day, projects on track, the GanttTimeline with person chips and 2/6-week range, due
  this week, team load; project page with its own plan, task checklist, people, activity; Tasks table with filters; Team
  load heatmap (this + next week, over capacity red) + person cards; Settings: name, day hours, late alerts, accent swatches /
  own colour, theme, reset. Search ⌘K, notifications, new-task dialog, task drawer, undo toast; the visitor's changes are
  kept in localStorage; `?page=&project=&person=&select=&theme=light&accent=%23ff7a59&range=2&today=`, `window.dashboard`).

## Commands

- `npm run dev` — `tsup --watch`. `npm run build` — `dist/index.{js,cjs,d.ts}` (npm) +
  `dist/jsngraph.global.js` (IIFE, `window.JSNGraph`).
- `npm run typecheck` — `tsc --noEmit`. `npm test` — Vitest (`test/**/*.test.ts`).
  Tests of DOM classes opt in per file with `// @vitest-environment happy-dom` (devDependency) and call
  `FakeCanvas.install()` (`test/support/FakeCanvas.ts`: no-op 2d context + `Path2D`, enough to construct and draw,
  no pixels). happy-dom has no pointer capture; stub `hasPointerCapture` where a handler calls it.
- `examples/` — open any page directly in a browser after `npm run build` (each references
  `../dist/jsngraph.global.js`, no bundler needed; shared chrome in `shared.css`).
  Card thumbnails live in `examples/shots/*.webp`; `node scripts/shots.mjs [page …]` regenerates them (`SHOTS_HTTP_PORT` / `SHOTS_CDP_PORT` if 8791 / 9333 are taken; headless
  Chrome over the DevTools protocol with real waits — `--virtual-time-budget` leaves rAF canvases blank; needs a
  build, python3, ImageMagick; new cards in `index.html` are picked up automatically).
  `index.html` is a gallery hub linking to: `monitoring.html` (force layout, the network-
  monitoring demo with theme/label toggles, simulated-failure/recover, a jittered load loop),
  `layered.html` (layered + curved edges with a live barycenter-`sweeps` slider and crossing
  counter), `radial.html` (hub-and-ring, agent/gateway, pulse/sublabel), `modelview.html`
  (the `ModelView` architecture viewer, a multimodal Qwen3.5-style graph: a granularity slider
  walks blocks → vision tower + hybrid 24-linear/8-full decoder schedule → layer internals → SDPA
  ops, with nested labelled group frames, "×N" repeats, residual side-routes, animated flow,
  pan/zoom/fit and a click detail panel), `kinds.html` (every
  node kind × shape × status × pulse as a static grid), `api.html` (exercises every public
  method: add/update/remove node+edge, get/setPositions, setTheme, setShowLabels) and
  `explainer.html` (a pan/zoom board documenting the library — each section a jsNGraph diagram,
  plus a section built from the `rect/` kit; composed with `RectBoard` and a scroll-story) and
  `rect-explainer.html` (a second scrollytelling built *only* from `RectBoard` + rect elements,
  no canvas — the kit standing on its own).

## Conventions

- TypeScript, 4-space indent, single quotes, semicolons, `strict` (+ `noUncheckedIndexedAccess`).
- OOP-only, per house style — see the root of this file's author's other projects (e.g. Loki)
  for the same conventions in full.
- Public API conventions (applied across all components, 2026-11): no module-level functions or logic
  constants — helpers are (private) static methods; `on`/`off` return `this` and every component with `on` has
  `off`; boolean state is a getter (`readOnly`, `playing`, `supported`, `paused`, `clustered`); `getX()` returns
  copies (or deep-`Readonly` types) and stored inputs are copied on the way in (huge typed arrays excepted, e.g.
  `VolumeView.setVolume`); no mutable public fields on components (`Camera.scale/offsetX/offsetY` are getters,
  writes via `setState`/`panBy`/`zoomAt`/`flyTo`, non-finite values ignored); every pan/zoom chart has
  `resetView()`; RadarChart's value scale is `valueRange`/`setValueRange`. Renamed names stay as one-line
  `@deprecated` aliases (`isReadOnly`, `isPlaying`, `isSupported`, `isClustered`, `resetZoom`, Radar `range`/
  `setRange`, `paletteColor`, `pickHit`, `CHART_FONT`, …) — examples use the new names. Chart event names stay
  specific (`targetHover`, `barClick`, …) where a chart has several clickable kinds. Runtime state objects
  (`GraphNode`, `GraphEdge`, `ModelNode`) keep public fields; NGraph event payloads are typed `Readonly<…>`.
- Zero runtime dependencies is a deliberate constraint, not an oversight — keep it that way
  unless there's a strong reason (this lib needs to be safe to drop into any consumer without
  dependency/version conflicts).

## V1.1 additions

- `layout/RadialLayout.ts` — deterministic hub-and-ring layout (`layoutMode: 'radial'`,
  `node.ring`: 0 = center); same `tick()` interface as ForceLayout, eases nodes to fixed
  slots so the picture never drifts (built for consumers like nornen's agent-flow view).
- `layout/LayeredLayout.ts` — Sugiyama-style columns (`layoutMode: 'layered'`, `node.ring` =
  column, 0 = left). Crossing reduction is an iterative barycenter sweep that alternates
  forward/backward across the columns (`sweeps` option, default 4) over an adjacency map;
  nodes with no neighbor in the reference column hold their current slot. `edgeStyle: 'curve'`
  draws the workflow-style beziers. See `test/LayeredLayout.test.ts` for the multi-sweep
  crossing-reduction case.
- Node `sublabel` (second label line), `pulse` (animated status-color glow ring),
  kinds `agent` (robot head) + `gateway` (hub hexagon).
- `getPositions()`/`setPositions()` — dragged positions are now persistable.

## V0.2 additions (knowledge-graph readiness, Synaipse plan P5)

- `view/Camera.ts` (moved from `modelview/`, shared): `toScreen`, `viewBounds`, `get/setState`,
  `fitState`/`centerState`, animated `flyTo` + `step(now)` (log-space zoom; any direct move cancels).
  NGraph draws through it: `panZoom` option (default false — embeds keep the wheel), `fit`,
  `focusNode`, `zoomTo`, `get/setViewport`, `screenToWorld`/`worldToScreen`. Layouts still work in
  world coords = the initial screen coords, so V1 pictures are unchanged.
- `view/Camera3D.ts` (+ `Camera3DFrame`): shared orbit camera for 3D canvas scenes — perspective/orthographic,
  `up` 'z' | 'y', pose {yaw, pitch (> 0 looks down), distance, tx, ty, tz} in degrees, limits; `setState` (jump), `setGoal`
  / `zoomAt` (exponential easing, the ground point under the pointer stays put), `flyTo` (timed, yaw the short way,
  distance in log space), `setEye` (fixed viewpoints), `step(now)` per frame. A frame snapshot does `project` (x, y,
  px-per-unit `k`, `depth`), `unproject` onto a horizontal plane, `affine`/`groundAffine` (canvas transform of a plane —
  exact for orthographic). Viewport `cx`/`cy`/`focal` override the centre / fov. `view/Camera3DControls.ts`: pointer input
  for it (drag orbit, right/Shift pan 'ground'|'screen', wheel about pointer or 'centre', pinch, double-click home,
  capture only past 3 px, `change`/`release {moved}` events). Used by RackView, Graph3D and the gomera,
  seabird-radar and galaxy-atlas pages (`test/Camera3D.test.ts`; HoloTable keeps its own `HoloGeometry`, same maths).
- `view/RenderLoop.ts`: on-demand rAF loop. NGraph's frame returns "keep going" only while the
  layout moves (> 0.05 px/frame), the camera flies, or a visible element animates (traffic dots,
  pulse). Pauses on `visibilitychange` and while the container is 0×0. `ForceLayout` got alpha
  cooling (`alphaDecay` 0.02, `alphaMin`, `reheat()`); without it the loop never idled. Status/load
  `updateNode` patches only redraw, they do not reheat.
- `util/Quadtree.ts` (from Synaipse) for hit-testing + lasso; `util/Geometry.ts`, `util/Color.ts`
  (hex/rgb()/rgba() parsing, canvas fallback for other CSS colors, `lerp`, `withAlpha`, `fromPalette`).
- Style layer `render/StyleResolver.ts`: node `shape: 'dot'`, `color`, `size`, `group`; edge `kind`,
  `directed`, `dashed`, `label`, `color`, `width`; `edgeKinds` table (`EdgeKindPresets.knowledge`);
  `styleNode`/`styleEdge` callbacks win. Theme gained optional `edgeNeutral`, `edgeLabel`,
  `highlightStroke`, `dimOpacity`, `palette`, and `Theme.fromCssVars(el, {base, prefix, map})`.
- Interaction API: `highlight`/`clearHighlight` (dims others), `filter(predicate)`, `neighborhood(id,
  depth, direction)` (`model/GraphQuery.ts`), `select`/`getSelection`/`clearSelection`, ctrl/⌘-click
  toggle, shift+drag lasso, pinch zoom; events `nodeDblClick`, `edgeClick`, `contextMenu`,
  `selectionChange`, `viewportChange`, `nodeDragEnd`, `layoutSettle`. Labels hide below `labelMinZoom`.
- Edge hover: `edgeTooltip` option (default on, "A ↔ B · label/load", → when directed; function or false),
  `edgeHover` event, hovered edge drawn wider on top. Nodes win over edges; the edge hit-test only runs when a
  tooltip or listener wants it (`wantsEdgeHover`), and not when clustered / below `edgeMinZoom`.
- Example: `examples/knowledge.html`.
- `view/Graph3D.ts`: an `NGraph` (static layout, panZoom off) in 3D — 3D points per node id (`setPoints`/`setPoint`, copied),
  optional `setDeform(id, p)` bend per frame, a `Camera3D` (default up 'y', smoothing 6) + `Camera3DControls`, own rAF loop
  (`frame` event with clamped `dt` before projecting, `projected` after; `start`/`stop`/`tick` for host-driven loops), each
  frame `setPositions` on the graph. Style callbacks read `view(id)` {x, y, depth, near (in front of the target), k
  (perspective size)} and `depthFade`. Optional `sway` around the pose (paused while dragging, re-centred on drag release /
  `recentreSway`, off under reduced motion, `setSway`); `recentlyDragged()` to skip the click after a drag.
  `test/Graph3D.test.ts`.
- `examples/livingmap.html`: a growing agent mesh in 3D on `Graph3D` (mesh y down / z to the viewer → world (x, −y, −z),
  the agents' flex field as the deform), depth/growth/focus via style opacities (bucketed for batching), glow via an overlay
  blurred once per frame.
- `examples/galaxy.html`: an invented barred spiral ("Veyra Spiral") as a star atlas. Orthographic tilt (yaw/pitch/zoom/pan
  in the page, the affine from an orthographic `Camera3D`), so the whole plane maps through one affine transform: the disc is painted once into a 2048² texture
  (arm haze, dust lanes, 65k stars, star-forming blobs, bar + core) and drawn with `ctx.transform` in an 'under' overlay;
  six powers' territories = `InfluenceTerritory` (fill = the grid as a tiny smoothed image, borders = marching
  squares, names over the capital's `rim`). 236 systems are `setPositions` nodes, hyperlanes (`PlanarLanes`, routes and trade
  load via `LaneNetwork`) are edges, trade = traffic dots on the capital-to-capital paths; quadrant
  rings/cross, sector numbers printed flat on the floor, drop lines, cursor readout. Course plotting (Dijkstra, a gate
  pair) with a stop timeline and a ship flying it; double-click / "Open system" swaps the same NGraph to the star and
  its planets on tilted orbits (belt, rings, moons, day/night shading in overlays). `?select=`, `?open=`, `?route=`.
  Note for rAF loops: clamp `dt` at 0 — the first rAF timestamp can lie before `performance.now()` at script time, and
  a negative blend made the camera easing diverge.
  The page code lives in `examples/galaxy-atlas.js` + `galaxy-atlas.css`, shared with `examples/universe.html`
  (`window.ATLAS_START = 'universe'`): one level up, the invented "Halden Group" of 28 galaxies (`GalaxyPainter`
  paints spiral/barred/lens/elliptical/irregular textures; each disc is drawn through the affine map of its two 3D basis
  vectors, ellipticals as billboards, depth-sorted) with Veyra at the origin, so group and map share one camera and one
  continuous zoom (eased in log space). `T.u` (0 = map, 1 = group; from zoom, or from panning away from Veyra) fades
  Veyra's detail through a scratch canvas (`faded`) and flips an NGraph `filter` between systems and galaxy nodes
  (transparent discs as hit areas); panel, tools, readout and title follow the zone.

## Team look (NeuraTeam-style people network)

- Node `image` (avatar/logo URL or data: URL, cover-cropped into the circle or the card's icon chip; loaded once
  by `render/ImageCache.ts`, icon shows until loaded/on error, a load requests a frame), `badge` + `badgeColor`
  (count bubble top-right; '' / 0 hides). `labelStyle: 'pill'` option / `setLabelStyle` (rounded backdrop,
  inverted for hovered/selected); per node via `NodeStyle.labelBackground` (+ `image`, `badge`, `badgeColor`).
- `LayeredLayout` `direction: 'down'`: layers as rows top→bottom (`ring` = row).
- Example: `examples/team.html` (generated initial avatars, quiet neutral mesh, conversation lights an edge).

## Ownership look (OSINT / company-network style)

- Node `fill` + `iconColor` (solid disc, light glyph; outline follows the fill unless `color` is set); new kinds
  `person`, `company`, `location`, `web`, `phone`, `group`; `NodeStyle.icon` also takes a `NodeIconDrawer` function.
- `badges: NodeBadge[]` on any corner (`position`), each a text pill, a glyph disc or an image (flag: 4:3 rect,
  or `shape: 'circle'`); images go through the same `ImageCache`. `NodeRing.gap` (white space before a risk ring).
  Label size grows with big nodes (`labelSize`, bold from 12.5 px); label offset accounts for the ring.
- Parallel edges: `model/EdgeLanes.ts` (pure, `test/EdgeLanes.test.ts`) gives each edge of a same-pair bundle a lane
  (both directions count, reversed edges negated) and `bundle` size; `CanvasRenderer.edgeCurve` bows lane ≠ 0 into a
  quadratic-as-cubic (directed ones end at the rim), shared by drawing, labels, dots and edge hit-testing; lane ≠ 0
  edges are never batched/sent to WebGL. ForceLayout divides spring force by `bundle`, so a bundle is one spring.
- Edge labels: `\n` breaks lines.
- Example: `examples/skilltree.html` — an invented game skill tree on `layoutMode: 'static'`: icon-function nodes,
  learned/learnable/locked purely through `styleNode`/`styleEdge` over a page-side set (`repaint` after a change),
  point budget with unlearn only when nothing else is cut off from the root, search via `highlight`, banners as an
  'under' overlay.
- Example: `examples/ownership.html` (fictional; seeds company positions and leaves next to their neighbour —
  random starts left leaves on the wrong side of the hub).

## Flow look (multi-column neon flows)

- `glow` option `{nodes, edges}` / `NodeStyle.glow` / `EdgeStyle.glow` (world px): nodes get a radial halo in their
  accent (stronger when hovered/highlighted), edges two wider translucent strokes under them — also in the batched and
  WebGL paths, so it stays cheap for many edges.
- `labelPosition` option / `NodeStyle.labelPosition`: 'below' | 'right' | 'left' | 'above' (`CanvasRenderer.labelAnchor`,
  shared by drawing and label collision).
- `edgeColor: 'source' | 'target'`: an edge takes its endpoint's accent (color → group colour → fill), so branches keep
  their colour. `setLook({glow, labelPosition, edgeColor})` changes all three later.
- `LayeredLayout`: `grid: {ring: subColumns}` (+ `gridGap`) packs a layer row by row (a bit matrix); grid width of the
  outer layers is kept inside the margins. `columns` = where each layer landed (ring, pos, halfWidth, count).
- `columnHeaders` option / `setColumnHeaders` (layered, direction 'right' only): `ColumnHeaders` overlay — screen-space
  title band ("STREAMS (3)") over everything, separators under the edges, spans split halfway between columns.
- `GraphQuery.lineage` / `NGraph.lineage(id)`: everything up- and downstream (unlike `neighborhood(…, Infinity)` it
  does not spill into sibling branches) — highlight it on hover for the "light the path" effect.
- Tests: `test/FlowLook.test.ts`. Example: `examples/flow.html` (two tabs: streams → channels → frames → groups →
  bit grid, and a 3 → 50 → 5 stages → bits → 1 fan-out; side KPIs/sparklines, live bit flips).

## World look (campaign relationship map)

- `model/GraphInsights.ts` (pure, exported from `jsngraph/graph`): structure from plain ids + edges, all undirected —
  `degree` (distinct neighbours), `betweenness` (Brandes, normalised by default = key connectors), `closeness` (harmonic),
  `pageRank`, `communities` (weighted label propagation, id order + tie rule = deterministic, 0 = largest), `shortestPath`
  (BFS, node + edge ids, `avoid`), `top(scores, k)`; self-loops / unknown ids ignored, duplicate pairs merged (weights add).
  `test/GraphInsights.test.ts`.
- Example: `examples/worldmap.html` + data `examples/saltmarch-world.js` (`window.SALTMARCH`: invented harbour city
  Caldmere — characters/factions/places/documents, typed relations with `since`/`until`, `hidden` + `reveal` dates, events
  with participants and `causes`, eras on an own 8 × 30-day calendar, `expected` relation rules). NGraph force layout with
  `edgeKinds` per relation, `filter` by date/type/player view, edges added/removed to match the date; analysis modes size
  nodes by score or ring them by community, connection path (ring + green edges + step list), profile panel with `[[id]]`
  mentions and GM-only secrets, time bar (eras, event dots, replay), Chronicle tab = `StorylineChart` of the events so far,
  Insights tab = degree/betweenness/PageRank tables + suggestions (short of expected, effect before cause, missing link =
  ≥ 3 shared events without a relation, secret leak in a public note, unconnected). `?at=<day>&player=1&tab=chron|sug&
  select=&mode=degree|between|rank|groups&from=&to=&path=1`; `window.world` for poking.

## Thüringen trip map

- `examples/thueringen.html` (German UI) on OpenStreetMap data (© OSM contributors, ODbL) from `scripts/thueringen.mjs`:
  `fetch <cacheDir> [town …]` downloads Overpass extracts (mirrors in turn; maps.mail.ru was the one that answered, the
  main server was at capacity; `area` queries time out behind the 60 s proxies, so big layers go by bbox tiles), `build
  <cacheDir>` writes `examples/thueringen-data.js` (`window.THUERINGEN_DATA`: state outline, admin 4/6 borders, rivers, lakes,
  motorway/trunk/primary, rail, nature parks, 220 hiking relations, ~6000 places as `[id, name, cat, kind, lat, lon, star,
  tags]`, `plans`) and one `examples/thueringen/<town>.js` per town (`window.THUERINGEN_CITY({layers, streets, pois})`, loaded
  by script tag on demand, so it works from file://). Lines are polyline strings (zig-zag deltas, 1e-4° state / 1e-5° towns).
  Places: tags → 10 categories in `Builder.classify`; long tails thinned (peaks < 550 m without Wikipedia, memorials without
  Wikipedia). ~90 hand-written highlights (texts, duration, rating) stay in the page and absorb their OSM twin (≤ 0.9 km and
  a shared significant name word); towns link to their plan by slug.
- Page: `layoutMode: 'static'` NGraph, world = equirectangular (K = 800 px/°), zoom 0.35 … 160. Markers keep ~constant
  screen size (radius = px ÷ scale) and pass `NodeStyle.detailScale` (added for this: scales the fixed world-px outline /
  hover-ring / label-gap / pill / badge-outline details of dot and circle nodes — without it a 1.5 px outline became a 40 px
  blob at zoom 20; `EdgeStyle.detailScale` does the same for arrowheads, the target gap, edge labels and the hover widening).
  Trails draw over the town plans (forest fills hid them); the Drachenschlucht has no hiking relation, so its line is the
  OSM `Drachenschlucht` path ways + the gorge line, inlined in the page as `HAND_TRAILS`.
  Tiers decide when a place shows as a dot and when as an icon (`TIER_MIN`/`TIER_ICON`, filter re-run per zoom band). One
  'under' overlay draws the state layers (cached `Path2D`, roads/rail clipped to the outline) and, from zoom 5.5, the town
  plans (landuse, water, casings + roads, rail/tram, buildings from 11, city walls, street names on the longest segment from
  24). Opening a town loads its plan and flies to the old town; zooming into any town loads it too (`cityWatch`, crumb
  "Stadtplan X · ← Thüringen"). Plan sights become tier 4/5 nodes. Tour planner, saved list, layer toggles as before;
  `?place=&cat=&tour=&start=&theme=dark`, `window.trip`.

## Gate atlas (fan map on real astronomy)

- `atlas/GalaxyScene` (`jsngraph/atlas`, ChartSurface + `Camera3D` up 'z' + `Camera3DControls`, wheel about the centre, pan
  'screen'): a 3D map of `discs` (galaxies: square texture in a tilted plane — `inclination`/`node`/`spin` or an explicit
  `basis`; drawn as n × n tiles split into two triangles each, mapped exactly with `triangleAffine` and clipped a hair wider
  so neighbours meet, 'lighter' composite; more tiles the closer the camera, `tileCount`; under 14 px a soft dot keeps far
  galaxies findable), `markers` (gate/dot/star/square/diamond/ship with `heading`, fade in by their `disc`'s screen radius
  `minDiscPx`, label only from `labelMinDiscPx`, `priority` for the greedy `declutter`, `lost` = crossed out), `paths`
  (dash + `flow`, label at `labelAt`, same disc LOD) and crisp detail `points` (`pointsDisc`). Click flies to a marker
  (`focusDistance`) or disc (fit), double-click home; `focus`, `resetView`, `setCamera`, `setHome`, `select`, `highlight`,
  `setVisible`, `updateMarker` (moving ships), `setLabels`, `setAutoRotate`, `markerPoint`, `discPx`; events
  `markerHover/Click`, `discHover/Click`, `viewChange`, `backgroundClick`. Pure `GalaxySceneGeometry`: `discBasis`, `tilt`,
  `onDisc`, `direction`/`galactic` (Galactic Centre at 0, Sun at (−R0, 0, z☉), x → l = 0, y → l = 90°, z → NGP),
  `equatorialToGalactic` (J2000 matrix), `skyDisc(ra, dec, pa, incl)` (plane of a galaxy from its sky orientation),
  `closestToLines` (least squares), Reid-style `arm` (ln R/Rk = −(β−βk) tan ψ, kinked pitch) / `azimuth`, `tiles`,
  `triangleAffine`, `declutter`, `hit`, `reveal`; `test/GalaxyScene.test.ts`.
- `examples/gatemap.html` + generated `examples/gatemap-data.js` (`window.GATEMAP`): unofficial fan map, real series names
  (user's choice), own glyph drawings only. Data came from research agents (2026-12-15): 139 Milky Way + 121 other worlds
  from the Stargate fan wiki (names, wiki glyph addresses mapped to constellation names, faction/status/climate are
  summaries), astronomy (R0 8.15 kpc, z☉ 20.8 pc, bar 5 kpc at 27°, Reid 2019 arms, 22 Local Group/nearby galaxies with
  l/b/distance/diameter/PA/inclination, 88 constellation centres + Serpens Caput/Cauda). The generator script lived in the
  session scratchpad (not in the repo); edit the data file directly or regenerate from new research. Planet looks are
  estimates from memory — the wiki's image server blocked downloads, so nothing was modelled from pictures.
  Placement rules on the page: Sun measured; a Milky Way world with a canonical 6-constellation address = point closest to
  the three lines through constellation pairs placed 36 000 ly from the Sun (heights × 0.05, clamped to the disc); others
  seeded in an arm; Pegasus = the real Pegasus Dwarf Irregular (DDO 216, the series' 3 Mly); Ida (4 Mly), Othala galaxy
  (2 Mly) and the Ori galaxy are fiction placements, said so in the UI. Destiny's route copies the SGU bridge display
  (checked on the wiki's flight-path GIF): a zig-zag of straight legs through 40 galaxies (wiki: "at least 38"), seeded, the
  series' three galaxies = stops 38–40, side view via the "Destiny's route" button / `?route=1`. The Milky Way texture is a
  `GalaxyPainter` spiral whose arm phases are solved from the Reid arms (painter angle t0 + wind·ln(r/r0) vs. π − β).
  Levels: space (GalaxyScene) → system (`OrbitPortal`) → planet (`PlanetGlobe`, look from data else from climate tags);
  canonical addresses shown with constellation names + an animated dialling gate. Starts over the Milky Way;
  `?world=&galaxy=&site=&level=system|planet&dial=1&route=1`, `window.atlas`.

## Known gaps (V1)

- No built-in toolbar (pause/labels/etc.) — that's presentation-specific, left to the consuming
  app; `examples/index.html` shows a minimal one.
- Visual match to the yFiles reference demo was done from a textual description (no ability to
  view the live demo during development) — if it's ever compared side by side, expect to tune
  `Theme.ts` / `NodeIcons.ts` rather than the architecture.
