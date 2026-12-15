/** Default look of `ArchDiagram`, injected once: zero-specificity `:where()` rules over `--ad-*` variables. */
export class ArchStyles {

    private static injected = false;

    public static ensure(): void {
        if (ArchStyles.injected || typeof document === 'undefined') {
            return;
        }
        ArchStyles.injected = true;

        const style = document.createElement('style');

        style.dataset.jsngraph = 'arch';
        style.textContent = ArchStyles.css();
        document.head.appendChild(style);
    }

    public static css(): string {
        const light = '--ad-bg:#f4effb;--ad-card:#fbf9fe;--ad-ink:#1d1830;--ad-muted:#6c6680;--ad-file:#7a7290;--ad-edge:#9a8fb4;'
            + '--ad-label:#5e5873;--ad-hot:#8b3df0;--ad-halo:#f4effb;--ad-shadow:0 1px 0 rgba(255,255,255,.9) inset,0 2px 6px rgba(70,50,120,.12);'
            + '--ad-ring:#8b3df0;--ad-actor:#e6e2fb;--ad-tint:14%;--ad-frame:38%';
        const dark = '--ad-bg:#16131f;--ad-card:#211d2e;--ad-ink:#ece8f6;--ad-muted:#a39cb8;--ad-file:#9b93b3;--ad-edge:#6f6688;'
            + '--ad-label:#aaa3bf;--ad-hot:#b47cff;--ad-halo:#16131f;--ad-shadow:0 1px 0 rgba(255,255,255,.04) inset,0 2px 8px rgba(0,0,0,.4);'
            + '--ad-ring:#b47cff;--ad-actor:#2a2440;--ad-tint:18%;--ad-frame:45%';
        const mono = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
        const r = (sel: string, body: string): string => `:where(${sel}){${body}}`;

        return [
            r('.ad-root', `${light};position:relative;overflow:hidden;background:var(--ad-bg);color:var(--ad-ink);font-size:12px;line-height:1.25;`
                + 'touch-action:none;user-select:none;cursor:grab;outline:none'),
            r('.ad-root[data-ad-theme="dark"]', dark),
            `@media (prefers-color-scheme:dark){:where(.ad-root[data-ad-theme="auto"]){${dark}}}`,
            r('.ad-root.ad-panning', 'cursor:grabbing'),
            r('.ad-stage', 'position:absolute;left:0;top:0;transform-origin:0 0'),
            r('.ad-layer', 'position:absolute;left:0;top:0;overflow:visible;pointer-events:none'),
            r('.ad-frame rect', 'fill:color-mix(in srgb,var(--c) var(--ad-tint),transparent);stroke:color-mix(in srgb,var(--c) var(--ad-frame),transparent);stroke-width:1'),
            r('.ad-frame text', `font:500 9.5px ${mono};letter-spacing:.09em;fill:color-mix(in srgb,var(--c) 70%,var(--ad-ink))`),
            r('.ad-frame.ad-dim', 'opacity:.35'),
            r('.ad-edge path', 'fill:none;stroke:var(--ad-edge);stroke-width:1.2;transition:stroke .15s'),
            r('.ad-edge.ad-dashed path', 'stroke-dasharray:3 3'),
            r('.ad-edge .ad-head', 'fill:var(--ad-edge);stroke:none'),
            r('.ad-edge .ad-hit', 'stroke:transparent;stroke-width:10;pointer-events:stroke;cursor:pointer;stroke-dasharray:none'),
            r('.ad-edge text', `font:400 9.5px ${mono};fill:var(--ad-label);paint-order:stroke;stroke:var(--ad-halo);stroke-width:4px;stroke-linejoin:round;text-anchor:middle;dominant-baseline:central`),
            r('.ad-edge.ad-hot path:not(.ad-hit)', 'stroke:var(--ad-hot);stroke-width:2'),
            r('.ad-edge.ad-hot .ad-head', 'fill:var(--ad-hot)'),
            r('.ad-edge .ad-plate', 'fill:var(--ad-halo)'),
            r('.ad-edge .ad-plate.ad-tinted', 'fill:color-mix(in srgb,var(--c) var(--ad-tint),var(--ad-halo))'),
            r('.ad-edge.ad-hot text', 'fill:var(--ad-ink);font-weight:700'),
            r('.ad-edge.ad-dim', 'opacity:.18'),
            r('.ad-edge.ad-flow path:not(.ad-hit)', 'stroke-dasharray:6 5;animation:ad-march .7s linear infinite'),
            '@keyframes ad-march{to{stroke-dashoffset:-11}}',
            '@media (prefers-reduced-motion:reduce){.ad-edge.ad-flow path{animation:none}}',
            r('.ad-node', 'position:absolute;box-sizing:border-box;padding:7px 9px 7px;border-radius:7px;cursor:pointer;'
                + 'background:color-mix(in srgb,var(--c,#9a8fb4) var(--ad-tint),var(--ad-card));border:1px solid color-mix(in srgb,var(--c,#9a8fb4) 40%,transparent);'
                + 'box-shadow:var(--ad-shadow);transition:border-color .15s,box-shadow .15s,opacity .15s'),
            r('.ad-node b', 'display:block;font-weight:650;font-size:11.5px;line-height:1.2;color:var(--ad-ink);max-width:124px'),
            r('.ad-node code', `display:block;margin-top:3px;font:400 9.5px ${mono};color:var(--ad-file);max-width:150px;overflow-wrap:normal`),
            r('.ad-node:hover', 'border-color:var(--ad-hot)'),
            r('.ad-node.ad-link:hover code::after', 'content:" ↗"'),
            r('.ad-node.ad-actor', 'border-radius:50%;display:grid;place-items:center;text-align:center;padding:6px;background:var(--ad-actor);'
                + 'border-color:color-mix(in srgb,var(--ad-hot) 30%,transparent)'),
            r('.ad-node.ad-actor b', 'font-size:10.5px;max-width:none'),
            r('.ad-node.ad-selected', 'border-color:var(--ad-ring);box-shadow:0 0 0 3px color-mix(in srgb,var(--ad-ring) 25%,transparent),var(--ad-shadow)'),
            r('.ad-node.ad-lit', 'border-color:var(--ad-hot)'),
            r('.ad-node.ad-dim', 'opacity:.3')
        ].join('\n');
    }
}
