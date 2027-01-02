/** Default look of `CommitGraph`, injected once: zero-specificity `:where()` rules over `--cg-*` variables. */
export class CommitGraphStyles {

    private static injected = false;

    public static ensure(): void {
        if (CommitGraphStyles.injected || typeof document === 'undefined') {
            return;
        }
        CommitGraphStyles.injected = true;

        const style = document.createElement('style');

        style.dataset.jsngraph = 'git';
        style.textContent = CommitGraphStyles.css();
        document.head.appendChild(style);
    }

    public static css(): string {
        const dark = '--cg-bg:#17191f;--cg-node-bg:#17191f;--cg-ink:#e6e8ee;--cg-muted:#8d93a3;--cg-faint:#5b6070;--cg-line:rgba(255,255,255,.07);'
            + '--cg-hover:rgba(255,255,255,.035);--cg-select:rgba(94,140,255,.2);--cg-select-edge:#5e8cff;--cg-ring:#ffffff;--cg-pill-ink:#0d0f14;'
            + '--cg-head-bg:#1b1e25;--cg-new:rgba(61,220,132,.22);--cg-hit:rgba(255,200,60,.14);--cg-avatar-ink:#0d0f14';
        const light = '--cg-bg:#ffffff;--cg-node-bg:#ffffff;--cg-ink:#1d2230;--cg-muted:#667085;--cg-faint:#a2a9b8;--cg-line:rgba(20,30,60,.08);'
            + '--cg-hover:rgba(20,30,60,.035);--cg-select:rgba(60,110,240,.13);--cg-select-edge:#3c6ef0;--cg-ring:#1d2230;--cg-pill-ink:#ffffff;'
            + '--cg-head-bg:#f6f7f9;--cg-new:rgba(30,170,90,.16);--cg-hit:rgba(240,170,0,.16);--cg-avatar-ink:#ffffff';
        const r = (sel: string, body: string): string => `:where(${sel}){${body}}`;

        return [
            r('.cg-root', `${dark};position:relative;display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;background:var(--cg-bg);color:var(--cg-ink);`
                + 'font-size:12px;line-height:1.2;outline:none;user-select:none;font-variant-numeric:tabular-nums'),
            r('.cg-root[data-cg-theme="light"]', light),
            `@media (prefers-color-scheme:light){:where(.cg-root[data-cg-theme="auto"]){${light}}}`,
            r('.cg-head', 'flex:none;display:grid;grid-template-columns:var(--cg-cols);align-items:center;height:26px;background:var(--cg-head-bg);'
                + 'border-bottom:1px solid var(--cg-line);font-size:10.5px;color:var(--cg-muted);letter-spacing:.03em;text-transform:uppercase'),
            r('.cg-head > span', 'padding:0 10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis'),
            r('.cg-scroll', 'position:relative;flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain'),
            r('.cg-space', 'position:relative;width:100%'),
            r('.cg-canvas', 'position:absolute;left:0;pointer-events:none;z-index:2'),
            r('.cg-row', 'position:absolute;left:0;right:0;display:grid;grid-template-columns:var(--cg-cols);align-items:center;cursor:default;'
                + 'box-sizing:border-box;border-left:2px solid transparent'),
            r('.cg-row:hover', 'background:var(--cg-hover)'),
            r('.cg-row.cg-hit', 'background:var(--cg-hit)'),
            r('.cg-row.cg-new', 'animation:cg-new 1.6s ease-out'),
            r('.cg-row.cg-sel', 'background:var(--cg-select);border-left-color:var(--cg-select-edge)'),
            r('.cg-row > span', 'padding:0 10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0'),
            r('.cg-row.cg-dim > span', 'opacity:.32'),
            r('.cg-msg', 'display:flex;align-items:center;gap:5px'),
            r('.cg-subject', 'overflow:hidden;text-overflow:ellipsis'),
            r('.cg-row.cg-merge .cg-subject', 'color:var(--cg-muted)'),
            r('.cg-row.cg-wip .cg-subject', 'color:var(--cg-muted);font-style:italic'),
            r('.cg-count', 'flex:none;font-size:10px;color:var(--cg-muted);border:1px solid var(--cg-line);border-radius:8px;padding:1px 6px'),
            r('.cg-author, .cg-date', 'color:var(--cg-muted)'),
            r('.cg-sha', 'font:11px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:var(--cg-faint)'),
            r('.cg-ref', 'flex:none;display:inline-flex;align-items:center;gap:3px;height:17px;padding:0 6px;border-radius:4px;font-size:10.5px;'
                + 'font-weight:600;cursor:pointer;background:var(--c);color:var(--cg-pill-ink);max-width:180px;overflow:hidden;white-space:nowrap'),
            r('.cg-ref svg', 'flex:none;width:11px;height:11px'),
            r('.cg-ref span', 'overflow:hidden;text-overflow:ellipsis'),
            r('.cg-ref.cg-ref-remote', 'background:color-mix(in srgb,var(--c) 22%,transparent);color:var(--c);box-shadow:inset 0 0 0 1px var(--c)'),
            r('.cg-ref.cg-ref-tag', 'background:transparent;color:var(--c);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--c) 60%,transparent)'),
            r('.cg-ref.cg-ref-stash', 'background:transparent;color:var(--cg-muted);box-shadow:inset 0 0 0 1px var(--cg-line)'),
            r('.cg-ref.cg-ref-head', 'box-shadow:0 0 0 1.5px var(--cg-ring)'),
            r('.cg-ref.cg-ref-more', 'background:transparent;color:var(--cg-muted);box-shadow:inset 0 0 0 1px var(--cg-line);font-weight:500'),
            '@keyframes cg-new{0%{background:var(--cg-new)}100%{background:transparent}}'
        ].join('\n');
    }

}
