/** Default look of `FamilyTree`, injected once: zero-specificity `:where()` rules over `--ft-*` variables. */
export class FamilyStyles {

    private static injected = false;

    public static ensure(): void {
        if (FamilyStyles.injected || typeof document === 'undefined') {
            return;
        }
        FamilyStyles.injected = true;

        const style = document.createElement('style');

        style.dataset.jsngraph = 'family';
        style.textContent = FamilyStyles.css();
        document.head.appendChild(style);
    }

    public static css(): string {
        const light = '--ft-bg:#eef1f5;--ft-bg2:#e3e8ef;--ft-card:#ffffff;--ft-ink:#1f2633;--ft-muted:#6b7483;--ft-line:#9aa4b3;--ft-m:#3d7fd6;--ft-f:#d65b8f;'
            + '--ft-u:#8b93a1;--ft-focus:#f08a24;--ft-hint:#f08a24;--ft-shadow:0 1px 2px rgba(20,30,50,.08),0 4px 14px rgba(20,30,50,.08);--ft-tint:9%;'
            + '--ft-add:#1f9d66;--ft-select:#1f2633;--ft-caption:#5d6676';
        const dark = '--ft-bg:#151a22;--ft-bg2:#10141b;--ft-card:#1f2530;--ft-ink:#e8ecf3;--ft-muted:#9aa3b2;--ft-line:#4d5768;--ft-m:#6aa5f0;--ft-f:#ee86b2;'
            + '--ft-u:#9aa3b2;--ft-focus:#f4a04a;--ft-hint:#f4a04a;--ft-shadow:0 1px 2px rgba(0,0,0,.3),0 6px 18px rgba(0,0,0,.35);--ft-tint:14%;'
            + '--ft-add:#35c184;--ft-select:#ffffff;--ft-caption:#aab3c2';
        const r = (sel: string, body: string): string => `:where(${sel}){${body}}`;

        return [
            r('.ft-root', `${light};position:relative;overflow:hidden;background:radial-gradient(120% 90% at 50% 40%,var(--ft-bg),var(--ft-bg2));color:var(--ft-ink);`
                + 'font:13px/1.25 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;touch-action:none;user-select:none;cursor:grab;outline:none'),
            r('.ft-root[data-ft-theme="dark"]', dark),
            `@media (prefers-color-scheme:dark){:where(.ft-root[data-ft-theme="auto"]){${dark}}}`,
            r('.ft-root.ft-panning', 'cursor:grabbing'),
            r('.ft-stage', 'position:absolute;left:0;top:0;transform-origin:0 0'),
            r('.ft-lines', 'position:absolute;left:0;top:0;overflow:visible;pointer-events:none'),
            r('.ft-lines path', 'fill:none;stroke:var(--ft-line);stroke-width:1.6;stroke-linejoin:round;stroke-linecap:round;transition:opacity .2s,stroke .2s'),
            r('.ft-lines path.ft-divorced', 'stroke-dasharray:5 4'),
            r('.ft-lines circle', 'fill:var(--ft-card);stroke:var(--ft-line);stroke-width:1.6'),
            r('.ft-lines .ft-dim', 'opacity:.25'),
            r('.ft-lines .ft-lit', 'stroke:var(--ft-focus);stroke-width:2.4'),
            r('.ft-card', 'position:absolute;left:0;top:0;box-sizing:border-box;display:flex;align-items:center;gap:10px;padding:8px 12px 8px 9px;'
                + 'border-radius:12px;background:linear-gradient(90deg,color-mix(in srgb,var(--ft-c) var(--ft-tint),var(--ft-card)) 0,var(--ft-card) 70%);'
                + 'box-shadow:var(--ft-shadow);border:1px solid color-mix(in srgb,var(--ft-c) 22%,transparent);cursor:pointer;will-change:transform;'
                + 'transition:box-shadow .15s,border-color .15s,opacity .25s'),
            r('.ft-card.ft-m', '--ft-c:var(--ft-m)'),
            r('.ft-card.ft-f', '--ft-c:var(--ft-f)'),
            r('.ft-card.ft-u', '--ft-c:var(--ft-u)'),
            r('.ft-card:hover', 'border-color:color-mix(in srgb,var(--ft-c) 60%,transparent)'),
            r('.ft-card.ft-focus', 'border:2px solid var(--ft-focus);box-shadow:0 0 0 4px color-mix(in srgb,var(--ft-focus) 18%,transparent),var(--ft-shadow)'),
            r('.ft-card.ft-selected', 'outline:2px solid var(--ft-select);outline-offset:3px'),
            r('.ft-card.ft-dim', 'opacity:.35'),
            r('.ft-card.ft-lit', 'border-color:var(--ft-focus)'),
            r('.ft-av', 'flex:none;width:50px;height:50px;border-radius:50%;overflow:hidden;display:grid;place-items:center;font-weight:700;font-size:16px;'
                + 'color:#fff;background:var(--ft-c);box-shadow:0 0 0 2px var(--ft-card),0 0 0 4px color-mix(in srgb,var(--ft-c) 55%,transparent)'),
            r('.ft-av img', 'width:100%;height:100%;object-fit:cover;display:block;pointer-events:none'),
            r('.ft-av svg', 'width:62%;height:62%;opacity:.9'),
            r('.ft-tx', 'min-width:0;display:flex;flex-direction:column;gap:1px'),
            r('.ft-name', 'font-weight:700;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis'),
            r('.ft-life', 'color:var(--ft-muted);font-size:12px;font-variant-numeric:tabular-nums'),
            r('.ft-place', 'color:var(--ft-muted);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis'),
            r('.ft-hint', 'position:absolute;top:-7px;right:-7px;min-width:20px;height:20px;padding:0 5px;border-radius:10px;background:var(--ft-hint);'
                + 'color:#fff;font-size:11px;font-weight:800;display:grid;place-items:center;box-shadow:0 0 0 2px var(--ft-card)'),
            r('.ft-home', 'position:absolute;top:-8px;left:-8px;width:20px;height:20px;border-radius:50%;background:var(--ft-card);color:var(--ft-focus);'
                + 'display:grid;place-items:center;box-shadow:var(--ft-shadow)'),
            r('.ft-home svg', 'width:12px;height:12px'),
            r('.ft-caption', 'position:absolute;left:0;right:0;bottom:calc(100% + 4px);text-align:center;font-size:10.5px;font-weight:600;color:var(--ft-caption);'
                + 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none'),
            r('.ft-more', 'position:absolute;left:50%;transform:translateX(-50%);height:20px;min-width:26px;padding:0 7px;border-radius:10px;border:1px solid '
                + 'color-mix(in srgb,var(--ft-c) 45%,transparent);background:var(--ft-card);color:var(--ft-c);font:700 10.5px system-ui,sans-serif;cursor:pointer;'
                + 'display:flex;align-items:center;gap:3px;box-shadow:var(--ft-shadow)'),
            r('.ft-more.ft-up', 'top:-10px;left:34px'),
            r('.ft-more.ft-down', 'bottom:-12px'),
            r('.ft-more:hover', 'background:var(--ft-c);color:#fff'),
            r('.ft-add', 'position:absolute;width:22px;height:22px;border-radius:50%;border:0;background:var(--ft-add);color:#fff;font:700 15px/22px system-ui,sans-serif;'
                + 'padding:0;cursor:pointer;display:none;box-shadow:0 2px 6px rgba(0,0,0,.2);z-index:2'),
            r('.ft-root.ft-editable .ft-card:hover .ft-add', 'display:block'),
            r('.ft-add-parent', 'top:-11px;left:calc(50% + 24px)'),
            r('.ft-add-partner', 'right:-11px;top:calc(50% - 11px)'),
            r('.ft-add-child', 'bottom:-11px;left:calc(50% + 24px)'),
            r('.ft-add-sibling', 'left:-11px;top:calc(50% - 11px)')
        ].join('\n');
    }

}
