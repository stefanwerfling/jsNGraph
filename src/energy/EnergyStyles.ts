/** The energy widgets' one style sheet (`:where()` rules, `--en-*` vars), injected once. */
export class EnergyStyles {

    private static injected = false;

    public static ensure(): void {
        if (EnergyStyles.injected || typeof document === 'undefined') {
            return;
        }
        EnergyStyles.injected = true;

        const style = document.createElement('style');

        style.dataset.jsngraph = 'energy';
        style.textContent = EnergyStyles.css();
        document.head.appendChild(style);
    }

    public static css(): string {
        const r = (sel: string, body: string): string => `:where(${sel}){${body}}`;

        return [
            r('.en-house', 'position:relative;width:100%;--en-ink:#1f2937;--en-muted:#6b7280;--en-chip:rgba(255,255,255,.92);--en-chip-line:rgba(15,23,42,.08);'
                + 'font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;user-select:none'),
            r('.en-house[data-en-theme="dark"]', '--en-ink:#e5e7eb;--en-muted:#9ca3af;--en-chip:rgba(22,28,40,.92);--en-chip-line:rgba(255,255,255,.08)'),
            r('.en-house-svg', 'position:absolute;inset:0;width:100%;height:100%;overflow:visible'),
            r('.en-cable', 'fill:none;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;opacity:.45;stroke-dasharray:3 3;transition:opacity .2s'),
            r('.en-cable.en-idle', 'opacity:.15'),
            r('.en-dot', 'filter:drop-shadow(0 0 2px rgba(255,255,255,.9))'),
            r('.en-house.en-focus .en-flow:not(.en-on)', 'opacity:.25'),
            r('.en-house.en-focus .en-flow.en-on .en-cable', 'opacity:.9'),
            r('.en-house .en-panel, .en-house .en-hit', 'cursor:pointer'),
            r('.en-house .en-panel:hover', 'filter:brightness(1.25)'),
            r('.en-label', 'position:absolute;transform:translate(-50%,-100%);display:flex;align-items:center;gap:6px;padding:4px 9px 4px 5px;border-radius:9px;'
                + 'background:var(--en-chip);border:1px solid var(--en-chip-line);box-shadow:0 4px 14px rgba(15,23,42,.1);color:var(--en-ink);white-space:nowrap;'
                + 'cursor:pointer;transition:opacity .2s, transform .2s;backdrop-filter:blur(4px)'),
            r('.en-label i', 'width:18px;height:18px;border-radius:6px;background:color-mix(in srgb,var(--en-c) 18%,transparent);position:relative;flex:none'),
            r('.en-label i::after', 'content:"";position:absolute;inset:6px;border-radius:50%;background:var(--en-c)'),
            r('.en-label small', 'display:block;font-size:8.5px;letter-spacing:.08em;font-weight:650;color:var(--en-muted)'),
            r('.en-label b', 'display:block;font-size:13px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.1'),
            r('.en-label.en-idle', 'opacity:.6'),
            r('.en-house.en-focus .en-label:not(.en-on)', 'opacity:.35'),
            r('.en-label.en-on', 'transform:translate(-50%,-100%) scale(1.06)'),
            r('.en-roof', 'position:relative;width:100%;height:100%;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;user-select:none'),
            r('.en-roof-svg', 'width:100%;height:100%;display:block;overflow:visible'),
            r('.en-roof-label', 'font-size:8px;text-anchor:start;font-weight:700;letter-spacing:.1em;fill:#6b7280;text-transform:uppercase;paint-order:stroke;stroke:var(--en-halo,#fff);stroke-width:3px'),
            r('.en-roof[data-en-theme="dark"]', '--en-halo:#161b24'),
            r('.en-pv', 'cursor:pointer'),
            r('.en-pv-text', 'font-size:7px;font-weight:700;fill:#5b3a06;text-anchor:middle;pointer-events:none;font-variant-numeric:tabular-nums'),
            r('.en-roof[data-en-theme="dark"] .en-pv-text', 'fill:#2a1a02'),
            '@media (prefers-reduced-motion: reduce){:where(.en-label){transition:none}}'
        ].join('\n');
    }
}
