/** Colours of `RackView` (hex where the renderer shades them, any CSS colour elsewhere). */
export interface RackThemeTokens {
    /** Background gradient top → bottom. */
    backgroundTop: string;
    backgroundBottom: string;
    /** Floor grid as "r,g,b" and its strongest alpha. */
    grid: string;
    gridAlpha: number;
    shadow: string;
    /** Cabinet outside, inside, rails (hex). */
    cabinet: string;
    inner: string;
    rail: string;
    /** Unit numbers on the rail. */
    unitText: string;
    /** Hover / selection outline and the halo of highlighted cables. */
    accent: string;
    /** Flagged cables (hex). */
    flagged: string;
    /** Cable colours by link kind (hex); unknown kinds use `data`. */
    cables: Record<string, string>;
    /** Plug bodies (hex): copper and fiber. */
    plug: string;
    plugFiber: string;
    /** Link / PoE LEDs. */
    ledLink: string;
    ledPoe: string;
    /** Tooltip. */
    tooltipBackground: string;
    tooltipText: string;
}

/** Built-in rack palettes; `xray` is the transparent mode drawn over either. */
export class RackTheme {

    public static readonly CABLES: Readonly<Record<string, string>> = Object.freeze({
        data: '#2f6fd6', patch: '#3b82f6', uplink: '#8b95a5', wan: '#f2c230', fiber: '#f08a1c', mgmt: '#22b35e'
    });

    public static readonly light: Readonly<RackThemeTokens> = Object.freeze({
        backgroundTop: '#eef2f7', backgroundBottom: '#d3dce8', grid: '90,110,140', gridAlpha: 0.28,
        shadow: 'rgba(10,20,40,0.28)', cabinet: '#1b2433', inner: '#0f141c', rail: '#485160',
        unitText: 'rgba(225,232,242,0.75)', accent: '#1f7ae0', flagged: '#e0464f', cables: {...RackTheme.CABLES},
        plug: '#cfd8e0', plugFiber: '#d9d2bf', ledLink: '#34d36b', ledPoe: '#f59e0b',
        tooltipBackground: 'rgba(15,20,30,0.94)', tooltipText: '#e9eef6'
    });

    public static readonly dark: Readonly<RackThemeTokens> = Object.freeze({
        ...RackTheme.light,
        backgroundTop: '#161d29', backgroundBottom: '#0a0e15', grid: '140,170,210', gridAlpha: 0.14,
        shadow: 'rgba(0,0,0,0.45)', cabinet: '#202a3a', accent: '#5aa2ff', cables: {...RackTheme.CABLES}
    });

    /** X-ray colours (scene background, glass, glow). */
    public static readonly xray = Object.freeze({
        backgroundTop: '#0e2550', backgroundBottom: '#061129', grid: '90,150,255', gridAlpha: 0.22,
        shadow: 'rgba(60,130,255,0.18)', fill: 'rgba(80,150,255,0.07)', stroke: 'rgba(130,190,255,0.55)',
        hot: 'rgba(170,215,255,0.95)', flow: '#3d8bff', flagged: '#ff4d5e', text: 'rgba(170,215,255,0.9)',
        dimText: 'rgba(140,190,255,0.6)', line: 'rgba(130,190,255,0.4)'
    });

    public static resolve(t: 'light' | 'dark' | Partial<RackThemeTokens> | undefined): RackThemeTokens {
        if (t === 'dark') {
            return {...RackTheme.dark, cables: {...RackTheme.dark.cables}};
        }
        if (t === undefined || t === 'light') {
            return {...RackTheme.light, cables: {...RackTheme.light.cables}};
        }

        return {...RackTheme.light, ...t, cables: {...RackTheme.CABLES, ...(t.cables ?? {})}};
    }

}
