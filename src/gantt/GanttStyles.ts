/** Default look of `GanttTimeline`, injected once: zero-specificity `:where()` rules over `--gt-*` variables. */
export class GanttStyles {

    private static injected = false;

    public static ensure(): void {
        if (GanttStyles.injected || typeof document === 'undefined') {
            return;
        }
        GanttStyles.injected = true;

        const style = document.createElement('style');

        style.dataset.jsngraph = 'gantt';
        style.textContent = GanttStyles.css();
        document.head.appendChild(style);
    }

    public static css(): string {
        const light = '--gt-bg:transparent;--gt-ink:#1d1b16;--gt-muted:#77736a;--gt-faint:#a9a59b;--gt-grid:rgba(30,25,10,.07);'
            + '--gt-line:rgba(30,25,10,.1);--gt-today:#1d1b16;--gt-today-ink:#ffffff;--gt-surface:#ffffff;--gt-tip-ink:#1d1b16;'
            + '--gt-weekend:rgba(30,25,10,.025);--gt-chip-ring:#ffffff;--gt-bar-ink:#17140d;--gt-tint:16%;--gt-edge:55%;--gt-label:42%;--gt-select:#1d1b16;'
            + '--gt-shadow:0 6px 24px rgba(30,25,10,.16)';
        const dark = '--gt-bg:transparent;--gt-ink:#efece6;--gt-muted:#8f8b84;--gt-faint:#5f5c57;--gt-grid:rgba(255,255,255,.05);'
            + '--gt-line:rgba(255,255,255,.08);--gt-today:#efece6;--gt-today-ink:#141311;--gt-surface:#24221f;--gt-tip-ink:#efece6;'
            + '--gt-weekend:rgba(255,255,255,.018);--gt-chip-ring:#161513;--gt-bar-ink:#17140d;--gt-tint:20%;--gt-edge:60%;--gt-label:72%;--gt-select:#ffffff;'
            + '--gt-shadow:0 8px 28px rgba(0,0,0,.5)';
        const r = (sel: string, body: string): string => `:where(${sel}){${body}}`;

        return [
            r('.gt-root', `${light};position:relative;background:var(--gt-bg);color:var(--gt-ink);font-size:11px;line-height:1.2;`
                + 'user-select:none;outline:none;font-variant-numeric:tabular-nums'),
            r('.gt-root[data-gt-theme="dark"]', dark),
            `@media (prefers-color-scheme:dark){:where(.gt-root[data-gt-theme="auto"]){${dark}}}`,
            r('.gt-head', 'position:relative;height:30px;border-bottom:1px solid var(--gt-line)'),
            r('.gt-corner', 'position:absolute;left:0;bottom:8px;font-size:10px;color:var(--gt-faint);letter-spacing:.02em'),
            r('.gt-tick', 'position:absolute;bottom:8px;transform:translateX(-50%);font-size:10px;color:var(--gt-muted);white-space:nowrap'),
            r('.gt-now', 'position:absolute;bottom:3px;transform:translateX(-50%);min-width:18px;height:18px;padding:0 4px;box-sizing:border-box;'
                + 'border-radius:9px;background:var(--gt-today);color:var(--gt-today-ink);font-size:10px;font-weight:700;display:grid;place-items:center;z-index:3'),
            r('.gt-body', 'position:relative'),
            r('.gt-track', 'position:absolute;top:0;bottom:0;overflow:hidden'),
            r('.gt-grid', 'position:absolute;top:0;bottom:0;width:1px;background:var(--gt-grid)'),
            r('.gt-weekend', 'position:absolute;top:0;bottom:0;background:var(--gt-weekend)'),
            r('.gt-today-line', 'position:absolute;top:0;bottom:0;width:1.5px;margin-left:-.75px;background:var(--gt-today);opacity:.55;z-index:2;pointer-events:none'),
            r('.gt-lab', 'position:absolute;left:0;display:flex;align-items:center;gap:7px;box-sizing:border-box;padding-right:10px;overflow:hidden;white-space:nowrap'),
            r('.gt-lab.gt-task', 'padding-left:17px;color:var(--gt-muted)'),
            r('.gt-lab.gt-group', 'cursor:pointer'),
            r('.gt-lab.gt-group .gt-dot', 'flex:none;width:7px;height:7px;border-radius:50%;background:var(--c)'),
            r('.gt-lab.gt-group b', 'display:block;font-weight:650;font-size:11.5px;color:var(--gt-ink);overflow:hidden;text-overflow:ellipsis'),
            r('.gt-lab.gt-group small', 'display:block;font-size:9.5px;color:var(--gt-faint);margin-top:1px;overflow:hidden;text-overflow:ellipsis'),
            r('.gt-lab .gt-chev', 'margin-left:auto;flex:none;color:var(--gt-faint);font-size:9px;transition:transform .15s'),
            r('.gt-lab.gt-closed .gt-chev', 'transform:rotate(-90deg)'),
            r('.gt-lab.gt-task span', 'overflow:hidden;text-overflow:ellipsis'),
            r('.gt-lab.gt-lit', 'color:var(--gt-ink)'),
            r('.gt-sum', 'position:absolute;box-sizing:border-box;border-radius:6px;height:16px;display:flex;align-items:center;padding:0 8px;'
                + 'font-size:9.5px;white-space:nowrap;overflow:hidden;color:color-mix(in srgb,var(--c) var(--gt-label),var(--gt-ink));'
                + 'background:color-mix(in srgb,var(--c) 14%,transparent);border:1px solid color-mix(in srgb,var(--c) 22%,transparent)'),
            r('.gt-ms', 'position:absolute;width:10px;height:10px;margin:-5px 0 0 -5px;transform:rotate(45deg);border-radius:2px;background:var(--c);'
                + 'box-shadow:0 0 0 2px var(--gt-chip-ring);z-index:1'),
            r('.gt-bar', 'position:absolute;box-sizing:border-box;border-radius:999px;display:flex;align-items:center;gap:6px;padding:0 9px 0 2px;'
                + 'white-space:nowrap;font-size:10.5px;font-weight:600;cursor:grab;transition:opacity .15s,box-shadow .15s,filter .15s;'
                + 'background:color-mix(in srgb,var(--c) var(--gt-tint),transparent);border:1px solid color-mix(in srgb,var(--c) var(--gt-edge),transparent);'
                + 'color:color-mix(in srgb,var(--c) var(--gt-label),var(--gt-ink));z-index:1'),
            r('.gt-bar.gt-now-on', 'background:var(--c);border-color:var(--c);color:var(--ink,var(--gt-bar-ink))'),
            r('.gt-bar.gt-done', 'background:color-mix(in srgb,var(--c) 45%,transparent);border-color:transparent;color:var(--gt-ink)'),
            r('.gt-bar.gt-done .gt-text::before', 'content:"✓ ";opacity:.8'),
            r('.gt-root.gt-readonly .gt-bar', 'cursor:pointer'),
            r('.gt-bar:hover,.gt-bar.gt-hot', 'filter:brightness(1.08);z-index:4'),
            r('.gt-bar.gt-selected', 'box-shadow:0 0 0 2px var(--gt-select);z-index:4'),
            r('.gt-bar.gt-dragging', 'cursor:grabbing;box-shadow:var(--gt-shadow);z-index:5'),
            r('.gt-bar.gt-milestone', 'border-radius:3px;padding:0;width:12px;height:12px;transform:rotate(45deg);background:var(--c);border:none'),
            r('.gt-bar .gt-text', 'overflow:hidden;text-overflow:ellipsis;pointer-events:none'),
            r('.gt-out', 'position:absolute;display:flex;align-items:center;font-size:10.5px;font-weight:600;color:var(--gt-ink);white-space:nowrap;pointer-events:none;z-index:1'),
            r('.gt-chips', 'display:flex;flex:none;pointer-events:none'),
            r('.gt-chip', 'width:18px;height:18px;border-radius:50%;box-sizing:border-box;display:grid;place-items:center;font-size:7.5px;font-weight:700;'
                + 'color:#fff;background:var(--p,#888) center/cover no-repeat;box-shadow:0 0 0 1.5px var(--gt-chip-ring);letter-spacing:.02em'),
            r('.gt-chip + .gt-chip', 'margin-left:-6px'),
            r('.gt-handle', 'position:absolute;top:0;bottom:0;width:7px;cursor:ew-resize'),
            r('.gt-handle.gt-h-start', 'left:-2px'),
            r('.gt-handle.gt-h-end', 'right:-2px'),
            r('.gt-root.gt-readonly .gt-handle', 'display:none'),
            r('.gt-dim', 'opacity:.22'),
            r('.gt-tip', 'position:absolute;z-index:10;pointer-events:none;background:var(--gt-surface);color:var(--gt-tip-ink);border:1px solid var(--gt-line);'
                + 'border-radius:8px;padding:7px 9px;box-shadow:var(--gt-shadow);font-size:10.5px;white-space:nowrap;display:none'),
            r('.gt-tip b', 'display:block;font-size:11.5px;margin-bottom:2px'),
            r('.gt-tip span', 'display:block;color:var(--gt-muted)'),
            r('.gt-tip.gt-show', 'display:block'),
            '@media (prefers-reduced-motion:reduce){.gt-bar{transition:none}}'
        ].join('\n');
    }
}
