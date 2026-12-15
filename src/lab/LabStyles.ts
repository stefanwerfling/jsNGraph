/** Default look of `LabMap`, injected once: zero-specificity `:where()` rules over `--lab-*` variables. */
export class LabStyles {

    private static injected = false;

    public static ensure(): void {
        if (LabStyles.injected || typeof document === 'undefined') {
            return;
        }
        LabStyles.injected = true;
        const style = document.createElement('style');

        style.dataset.jsngraph = 'lab';
        style.textContent = LabStyles.css();
        document.head.appendChild(style);
    }

    public static css(): string {
        const dark = '--lab-bg:#0d1117;--lab-surface:#141a23;--lab-surface2:#1a212c;--lab-surface3:#202836;--lab-hair:#263040;--lab-hair2:#334055;'
            + '--lab-ink:#e6ebf2;--lab-muted:#8b97a8;--lab-faint:#5d6879;--lab-ip:#f0a05a;--lab-url:#7fb4ff;--lab-edge:#6c7a90;'
            + '--lab-alert:#ef5b4c;--lab-warn:#e8b33c;--lab-ok:#4cc38a;--lab-tab:#0d1117;--lab-shadow:0 1px 0 rgba(255,255,255,.03) inset;--lab-grid:rgba(255,255,255,.025)';
        const light = '--lab-bg:#eef1f5;--lab-surface:#ffffff;--lab-surface2:#f6f8fa;--lab-surface3:#eef1f5;--lab-hair:#dde3ea;--lab-hair2:#c9d2dd;'
            + '--lab-ink:#18202b;--lab-muted:#5f6b7b;--lab-faint:#8d97a5;--lab-ip:#c2621a;--lab-url:#2f6fd0;--lab-edge:#8a96a8;'
            + '--lab-alert:#d9412f;--lab-warn:#b8860b;--lab-ok:#1f9d60;--lab-tab:#eef1f5;--lab-shadow:0 1px 2px rgba(20,30,45,.06);--lab-grid:rgba(0,0,0,.03)';
        const mono = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
        const r = (sel: string, body: string): string => `:where(${sel}){${body}}`;

        return [
            r('.lab-root', `${dark};position:relative;overflow:hidden;background:var(--lab-bg);color:var(--lab-ink);font-size:12px;line-height:1.3;`
                + 'font-family:inherit;touch-action:none;user-select:none;cursor:grab;outline:none;'
                + 'background-image:radial-gradient(var(--lab-grid) 1px,transparent 1px);background-size:22px 22px'),
            r('.lab-root[data-lab-theme="light"]', light),
            `@media (prefers-color-scheme:light){:where(.lab-root[data-lab-theme="auto"]){${light}}}`,
            r('.lab-root.lab-panning', 'cursor:grabbing'),
            r('.lab-stage', 'position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform'),
            r('.lab-links', 'position:absolute;left:0;top:0;overflow:visible;pointer-events:none'),
            r('.lab-links .lab-hit', 'pointer-events:stroke;cursor:pointer'),
            r('.lab-title', 'position:absolute;font-size:20px;font-weight:700;letter-spacing:-.01em;white-space:nowrap'),
            r('.lab-title small', 'display:block;font-size:12px;font-weight:500;color:var(--lab-muted);letter-spacing:0;margin-top:2px'),

            // cards
            r('.lab-card', 'position:absolute;left:0;top:0;box-sizing:border-box;background:var(--lab-surface);border:1px solid var(--lab-hair);border-radius:12px;'
                + 'padding:22px 14px 14px;box-shadow:var(--lab-shadow);transition:opacity .2s,border-color .2s;width:max-content;max-width:1600px'),
            r('.lab-card[data-lab-accent]', 'border-color:color-mix(in srgb,var(--lab-accent) 55%,var(--lab-hair))'),
            r('.lab-card.lab-sel', 'border-color:var(--lab-accent,var(--lab-url));box-shadow:0 0 0 2px color-mix(in srgb,var(--lab-accent,var(--lab-url)) 35%,transparent)'),
            r('.lab-tab', 'position:absolute;left:12px;top:-11px;display:flex;align-items:baseline;gap:7px;padding:3px 9px;border-radius:7px;background:var(--lab-tab);'
                + 'border:1px solid var(--lab-hair2);font-size:12.5px;white-space:nowrap'),
            r('.lab-tab b', 'font-weight:700;color:var(--lab-ink)'),
            r('.lab-tab span', 'font-size:10.5px;color:var(--lab-muted)'),
            r('.lab-state', 'position:absolute;right:10px;top:9px;width:8px;height:8px;border-radius:50%;background:var(--lab-faint);display:none'),
            r('.lab-card[data-lab-state] .lab-state', 'display:block'),
            r('.lab-card[data-lab-state="ok"] .lab-state', 'background:var(--lab-ok);box-shadow:0 0 6px var(--lab-ok)'),
            r('.lab-card[data-lab-state="warn"] .lab-state', 'background:var(--lab-warn);box-shadow:0 0 6px var(--lab-warn)'),
            r('.lab-card[data-lab-state="down"] .lab-state', 'background:var(--lab-alert);box-shadow:0 0 6px var(--lab-alert)'),
            r('.lab-head', 'display:flex;align-items:flex-end;gap:22px;justify-content:space-between'),
            r('.lab-ident', 'display:flex;align-items:center;gap:11px;min-width:0'),
            r('.lab-tile', 'flex:none;display:grid;place-items:center;width:38px;height:38px;border-radius:9px;color:var(--lab-accent,var(--lab-url));'
                + 'background:color-mix(in srgb,var(--lab-accent,var(--lab-url)) 16%,transparent)'),
            r('.lab-model', 'font-weight:600;font-size:12.5px;white-space:nowrap'),
            r('.lab-ip', `font-family:${mono};font-size:11px;color:var(--lab-ip);white-space:nowrap`),
            r('.lab-ip i', 'font-style:normal;color:var(--lab-muted)'),
            r('.lab-os', 'font-size:10.5px;color:var(--lab-muted);white-space:nowrap'),
            r('.lab-body', 'display:flex;flex-direction:column;gap:14px;margin-top:14px'),
            r('.lab-body:empty', 'display:none'),
            r('.lab-row', 'display:flex;gap:16px;align-items:flex-start'),
            r('.lab-stack', 'display:flex;flex-direction:column;gap:14px'),
            r('.lab-sec-title', 'font-size:9.5px;letter-spacing:.13em;text-transform:uppercase;color:var(--lab-muted);font-weight:700;margin:0 0 7px'),
            r('.lab-sec-sub', 'font-size:10.5px;color:var(--lab-faint);margin:-4px 0 8px;letter-spacing:0;text-transform:none;font-weight:400'),

            // ports
            r('.lab-ports', 'display:flex;gap:7px;align-items:flex-end;flex-wrap:nowrap'),
            r('.lab-port', 'display:flex;flex-direction:column;align-items:center;gap:2px;min-width:30px;cursor:default'),
            r('.lab-port-label', `font-family:${mono};font-size:9px;color:var(--lab-muted);white-space:nowrap`),
            r('.lab-port-dots', 'display:flex;gap:2px;height:3px'),
            r('.lab-port-dots i', 'width:3px;height:3px;border-radius:50%'),
            r('.lab-port-box', 'display:grid;place-items:center;width:28px;height:22px;box-sizing:border-box;border-radius:4px;background:var(--lab-surface3);'
                + 'border:1.5px solid var(--lab-net,var(--lab-hair2));color:var(--lab-net,var(--lab-faint));transition:box-shadow .2s,border-color .2s'),
            r('.lab-port-box svg', 'display:block'),
            r('.lab-port[data-lab-media="sfp"] .lab-port-box', 'width:34px'),
            r('.lab-port[data-lab-media="coax"] .lab-port-box', 'border-radius:50%;width:24px;height:24px;border-color:var(--lab-net,var(--lab-ink));color:var(--lab-ink)'),
            r('.lab-port-name', 'font-size:8.5px;color:var(--lab-muted);white-space:nowrap;max-width:64px;overflow:hidden;text-overflow:ellipsis'),
            r('.lab-port-flag', 'font-size:8.5px;color:var(--lab-alert);font-weight:600;white-space:nowrap'),
            r('.lab-port[data-lab-flagged] .lab-port-box', 'border-color:var(--lab-alert);color:var(--lab-alert);background:color-mix(in srgb,var(--lab-alert) 14%,var(--lab-surface3))'),
            r('.lab-port[data-lab-state="ok"] .lab-port-box', 'box-shadow:0 0 0 2px color-mix(in srgb,var(--lab-ok) 45%,transparent)'),
            r('.lab-port[data-lab-state="warn"] .lab-port-box', 'box-shadow:0 0 0 2px var(--lab-warn);border-color:var(--lab-warn)'),
            r('.lab-port[data-lab-state="down"] .lab-port-box', 'box-shadow:0 0 0 2px var(--lab-alert);border-color:var(--lab-alert);opacity:.75'),
            r('.lab-port[data-lab-state="idle"] .lab-port-box', 'opacity:.45'),
            r('.lab-port.lab-on .lab-port-box', 'box-shadow:0 0 0 2px var(--lab-net,var(--lab-url)),0 0 10px var(--lab-net,var(--lab-url))'),

            // specs / services / apps
            r('.lab-specs', 'display:flex;flex-direction:column;gap:6px'),
            r('.lab-spec', 'display:flex;align-items:center;gap:9px;padding:6px 10px 6px 8px;border-radius:7px;background:var(--lab-surface2);'
                + 'border:1px solid var(--lab-hair);border-left:2.5px solid var(--lab-accent,var(--lab-ip));min-width:150px'),
            r('.lab-spec > span:first-child', 'color:var(--lab-accent,var(--lab-ip));display:grid'),
            r('.lab-spec small', 'display:block;font-size:8.5px;letter-spacing:.12em;text-transform:uppercase;color:var(--lab-muted);font-weight:700'),
            r('.lab-spec b', 'display:block;font-size:12.5px;font-weight:700;white-space:nowrap'),
            r('.lab-spec em', 'display:block;font-style:normal;font-size:10px;color:var(--lab-muted);white-space:nowrap'),
            r('.lab-services', 'display:grid;gap:6px'),
            r('.lab-svc', 'display:flex;align-items:center;gap:9px;padding:7px 10px;border-radius:8px;background:var(--lab-surface2);border:1px solid var(--lab-hair);min-width:150px;transition:opacity .2s'),
            r('.lab-svc-tile', 'flex:none;display:grid;place-items:center;width:26px;height:26px;border-radius:7px;color:var(--lab-svc,var(--lab-url));'
                + 'background:color-mix(in srgb,var(--lab-svc,var(--lab-url)) 18%,transparent)'),
            r('.lab-svc b', 'display:block;font-size:12px;font-weight:650;white-space:nowrap'),
            r('.lab-svc em', 'display:block;font-style:normal;font-size:10px;color:var(--lab-muted);white-space:nowrap'),
            r('.lab-apps', 'display:grid;gap:12px 14px;align-items:start'),
            r('.lab-group-label', 'font-size:9.5px;letter-spacing:.13em;text-transform:uppercase;font-weight:700;color:var(--lab-ip);margin:0 0 6px'),
            r('.lab-group', 'display:flex;flex-direction:column;gap:6px;min-width:0'),
            r('.lab-app', 'position:relative;padding:8px 10px;border-radius:8px;background:var(--lab-surface2);border:1px solid var(--lab-hair);transition:opacity .2s,border-color .2s'),
            r('.lab-app-head', 'display:flex;align-items:flex-start;gap:9px'),
            r('.lab-app-head > div:not(.lab-svc-tile)', 'min-width:0;flex:1'),
            r('.lab-app b', 'font-size:12px;font-weight:650;white-space:nowrap'),
            r('.lab-app em', 'display:block;font-style:normal;font-size:10px;color:var(--lab-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis'),
            r('.lab-app-meta', `flex:none;text-align:right;font-family:${mono};font-size:9.5px;color:var(--lab-faint);line-height:1.35`),
            r('.lab-url', `display:block;font-family:${mono};font-size:10px;color:var(--lab-url);white-space:nowrap;margin-top:3px`),
            r('.lab-pill', 'display:inline-block;font-size:8.5px;font-weight:700;letter-spacing:.04em;padding:1px 5px;border-radius:5px;margin-left:5px;'
                + 'color:var(--lab-url);background:color-mix(in srgb,var(--lab-url) 16%,transparent);vertical-align:1px'),
            r('.lab-subs', 'display:flex;flex-direction:column;gap:3px;margin-top:6px'),
            r('.lab-subitem', 'display:grid;grid-template-columns:16px auto 1fr;gap:6px;align-items:center;font-size:10.5px'),
            r('.lab-subitem span', 'display:grid;color:var(--lab-svc,var(--lab-muted))'),
            r('.lab-subitem b', 'font-size:10.5px;font-weight:600'),
            r('.lab-subitem code', `font-family:${mono};font-size:9.5px;color:var(--lab-url);text-align:right;white-space:nowrap`),
            r('.lab-svc.lab-on,.lab-app.lab-on', 'border-color:var(--lab-svc,var(--lab-url));box-shadow:0 0 0 1px var(--lab-svc,var(--lab-url))'),
            r('.lab-root.lab-svc-focus .lab-svc:not(.lab-on),.lab-root.lab-svc-focus .lab-app:not(.lab-on)', 'opacity:.3'),

            // pools / rows / nested cards
            r('.lab-pools', 'display:flex;flex-direction:column;gap:8px'),
            r('.lab-pool', 'padding:8px 10px;border-radius:8px;background:var(--lab-surface2);border:1px solid var(--lab-hair);min-width:260px'),
            r('.lab-pool-head', 'display:flex;justify-content:space-between;gap:10px;align-items:baseline'),
            r('.lab-pool-head b', 'font-size:12px'),
            r('.lab-pool-head em', 'font-style:normal;font-size:10px;color:var(--lab-muted);margin-left:6px'),
            r('.lab-pool-head span', `font-family:${mono};font-size:9.5px;color:var(--lab-muted);white-space:nowrap`),
            r('.lab-bar', 'height:5px;border-radius:3px;background:var(--lab-surface3);margin:6px 0;overflow:hidden'),
            r('.lab-bar i', 'display:block;height:100%;border-radius:3px;background:var(--lab-url);transition:width .6s'),
            r('.lab-pool[data-lab-level="warn"] .lab-bar i', 'background:var(--lab-warn)'),
            r('.lab-pool[data-lab-level="alert"] .lab-bar i', 'background:var(--lab-alert)'),
            r('.lab-bays', 'display:flex;gap:4px;flex-wrap:wrap'),
            r('.lab-bay', 'display:grid;place-items:center;width:20px;height:14px;border-radius:3px;border:1px solid var(--lab-hair2);background:var(--lab-surface3)'),
            r('.lab-bay i', 'width:6px;height:6px;border-radius:50%;border:1px solid var(--lab-muted)'),
            r('.lab-bay.lab-bad', 'border-color:var(--lab-alert)'),
            r('.lab-bay.lab-bad i', 'border-color:var(--lab-alert);background:var(--lab-alert)'),
            r('.lab-pool-note', 'font-size:10px;color:var(--lab-muted);margin-top:5px;display:flex;justify-content:space-between;gap:10px'),
            r('.lab-rows', 'display:flex;flex-direction:column;gap:3px'),
            r('.lab-rowitem', 'display:grid;grid-template-columns:10px 1fr auto;gap:7px;align-items:center;font-size:11px'),
            r('.lab-rowitem i', 'width:6px;height:6px;border-radius:50%'),
            r('.lab-rowitem code', `font-family:${mono};font-size:10px;color:var(--lab-muted)`),
            r('.lab-cards', 'display:flex;flex-direction:column;gap:10px'),
            r('.lab-sub', 'padding:10px 12px;border-radius:10px;background:color-mix(in srgb,var(--lab-surface2) 70%,var(--lab-surface));border:1px solid var(--lab-hair2)'),
            r('.lab-sub-head', 'display:flex;align-items:center;gap:10px;justify-content:space-between'),
            r('.lab-sub-head .lab-tile', 'width:30px;height:30px;border-radius:8px'),
            r('.lab-sub-tag', 'font-size:9px;font-weight:700;padding:2px 6px;border-radius:5px;color:var(--lab-url);border:1px solid color-mix(in srgb,var(--lab-url) 50%,transparent);white-space:nowrap'),
            r('.lab-sub .lab-body', 'margin-top:10px;gap:10px'),

            // panels
            r('.lab-panel', 'position:absolute;left:0;top:0;box-sizing:border-box;background:var(--lab-surface);border:1px solid var(--lab-hair);border-radius:12px;padding:14px 14px 12px;transition:opacity .2s'),
            r('.lab-panel h4', 'margin:0;font-size:13.5px;font-weight:700'),
            r('.lab-panel p', 'margin:3px 0 10px;font-size:10.5px;color:var(--lab-muted)'),
            r('.lab-trows', 'display:flex;flex-direction:column;gap:5px'),
            r('.lab-trow', 'display:grid;grid-template-columns:3px max-content minmax(0,1fr) auto;gap:10px;align-items:center;padding:6px 9px;border-radius:7px;'
                + 'background:var(--lab-surface2);border:1px solid var(--lab-hair);transition:opacity .2s,border-color .2s'),
            r('.lab-trow > i', 'align-self:stretch;border-radius:2px;background:var(--lab-row,transparent)'),
            r('.lab-trow > code', `font-family:${mono};font-size:10.5px;color:var(--lab-row,var(--lab-ink));white-space:nowrap;min-width:46px`),
            r('.lab-trow > div b', 'display:block;font-size:11.5px;font-weight:650;white-space:nowrap'),
            r('.lab-trow > div', 'min-width:0'),
            r('.lab-trow > div em', 'display:block;font-style:normal;font-size:9.5px;color:var(--lab-muted);line-height:1.3'),
            r('.lab-trow > span', `font-family:${mono};font-size:10px;color:var(--lab-muted);white-space:nowrap;text-align:right`),
            r('.lab-tag', 'display:inline-block;font-size:8.5px;font-weight:700;padding:2px 6px;border-radius:6px;margin-left:4px;font-family:inherit;'
                + 'color:var(--lab-url);background:color-mix(in srgb,var(--lab-url) 15%,transparent);border:1px solid color-mix(in srgb,var(--lab-url) 40%,transparent)'),
            r('.lab-trow.lab-on', 'border-color:var(--lab-row,var(--lab-url))'),
            r('.lab-legend', 'display:grid;grid-template-columns:62px 1fr;gap:6px 10px;align-items:center;font-size:10.5px;color:var(--lab-muted)'),
            r('.lab-legend svg', 'display:block'),
            r('.lab-legend code', `font-family:${mono};font-size:10px;color:var(--lab-url)`),
            r('.lab-flow', 'position:relative'),
            r('.lab-flow > svg', 'position:absolute;left:0;top:0;overflow:visible;pointer-events:none'),
            r('.lab-fnode', 'position:absolute;box-sizing:border-box;padding:6px 8px;border-radius:7px;background:var(--lab-surface2);border:1px solid var(--lab-hair);overflow:hidden'),
            r('.lab-fnode.lab-dashed', 'border-style:dashed;background:transparent'),
            r('.lab-fnode .lab-app-head', 'gap:6px'),
            r('.lab-fnode b', 'font-size:11px;white-space:nowrap'),
            r('.lab-fnode em', 'display:block;font-style:normal;font-size:9.5px;color:var(--lab-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis'),
            r('.lab-fnode b', 'display:block;overflow:hidden;text-overflow:ellipsis'),
            r('.lab-fnode .lab-url', 'font-size:9px;margin-top:2px'),
            r('.lab-fgroup', 'position:absolute;box-sizing:border-box;border:1px dashed var(--lab-hair2);border-radius:9px'),
            r('.lab-fgroup span', `position:absolute;left:8px;top:-8px;padding:0 4px;background:var(--lab-surface);font-family:${mono};font-size:9px;color:var(--lab-muted)`),
            r('.lab-note', 'display:flex;align-items:center;gap:10px'),
            r('.lab-note p', 'margin:1px 0 0'),

            // highlight / dim
            r('.lab-root.lab-focus .lab-card:not(.lab-on)', 'opacity:.38'),
            r('.lab-root.lab-focus .lab-link:not(.lab-on)', 'opacity:.12'),
            r('.lab-root.lab-focus .lab-trow[data-lab-ref]:not(.lab-on)', 'opacity:.45'),
            r('.lab-link', 'transition:opacity .2s'),
            r('.lab-link-label', `font-family:${mono};font-size:9.5px;fill:var(--lab-muted)`),
            r('.lab-link[data-lab-state="warn"] .lab-line', 'stroke:var(--lab-warn)'),
            r('.lab-link[data-lab-state="down"] .lab-line', 'stroke:var(--lab-alert);stroke-dasharray:3 4'),
            r('.lab-link[data-lab-state="warn"] .lab-link-label,.lab-link[data-lab-state="down"] .lab-link-label', 'fill:var(--lab-warn);font-weight:700'),
            r('.lab-bond', 'fill:none;stroke:var(--lab-muted);stroke-dasharray:2 3'),
            r('.lab-bond-label', `font-family:${mono};font-size:9.5px;fill:var(--lab-muted)`),
            r('.lab-tip', 'position:absolute;z-index:5;pointer-events:none;max-width:280px;padding:6px 9px;border-radius:8px;font-size:11.5px;line-height:1.4;'
                + 'background:var(--lab-surface);border:1px solid var(--lab-hair2);box-shadow:0 6px 18px rgba(0,0,0,.25);display:none;white-space:pre-line'),
            '@keyframes lab-pulse{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--lab-accent,var(--lab-url)) 70%,transparent)}'
                + '100%{box-shadow:0 0 0 14px transparent}}',
            r('.lab-card.lab-pulse', 'animation:lab-pulse .9s ease-out 2'),
            '@media (prefers-reduced-motion:reduce){:where(.lab-card.lab-pulse){animation:none}}'
        ].join('\n');
    }
}
