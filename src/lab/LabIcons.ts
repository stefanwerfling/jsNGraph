/**
 * Line glyphs for homelab sheets, drawn for this library on a 24 × 24 grid
 * (stroke = currentColor, no fills unless noted). Not product logos — a card
 * shows its colour and one of these; hosts add their own with `register`.
 */
export class LabIcons {

    private static readonly SHAPES: Record<string, string> = {
        cloud: '<path d="M7 18h10.5a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.6 9.2 4.4 4.4 0 0 0 7 18z"/>',
        globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.4 3.6 5.3 3.6 8.5s-1 6.1-3.6 8.5c-2.6-2.4-3.6-5.3-3.6-8.5s1-6.1 3.6-8.5z"/>',
        router: '<rect x="3" y="12.5" width="18" height="6" rx="1.6"/><path d="M7 15.5h.01M10 15.5h.01M8 12.5 6 6M16 12.5l2-6.5M14 15.5h4"/>',
        firewall: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="M3.5 9.5h17M3.5 14.5h17M9 4.5v5M15 9.5v5M9 14.5v5"/>',
        shield: '<path d="M12 3.2 19 6v5.4c0 4.4-2.9 7.8-7 9.4-4.1-1.6-7-5-7-9.4V6z"/><path d="m8.8 12 2.2 2.2 4.2-4.4"/>',
        switch: '<rect x="2.5" y="8" width="19" height="8" rx="1.5"/><path d="M5.5 12h1.4M8.5 12h1.4M11.5 12h1.4M14.5 12h1.4M17.5 12h1.2"/>',
        server: '<rect x="4" y="3.5" width="16" height="7" rx="1.4"/><rect x="4" y="13.5" width="16" height="7" rx="1.4"/><path d="M7.5 7h.01M7.5 17h.01M11 7h5.5M11 17h5.5"/>',
        hypervisor: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.2"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.2"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.2"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.2"/>',
        nas: '<rect x="5" y="3" width="14" height="18" rx="1.6"/><path d="M8 7h8M8 10.5h8M8 14h8"/><circle cx="12" cy="17.6" r=".6"/>',
        vm: '<rect x="3" y="4" width="18" height="12.5" rx="1.5"/><path d="M8.5 20h7M12 16.5V20M7 8.5l2.5 2-2.5 2M11.5 12.5h4"/>',
        container: '<path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
        pc: '<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M8 20h8M12 16v4"/>',
        laptop: '<rect x="5" y="5" width="14" height="10" rx="1.2"/><path d="M2.5 18.5h19l-1.5-3.5h-16z"/>',
        phone: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 17.5h2"/>',
        kvm: '<rect x="3" y="5" width="18" height="11" rx="1.5"/><path d="M9 20h6M12 16v4M8.5 10.5h7M12 8v5"/>',
        wifi: '<path d="M3.5 9.5a12 12 0 0 1 17 0M6.5 12.8a7.6 7.6 0 0 1 11 0M9.4 16a3.4 3.4 0 0 1 5.2 0"/><circle cx="12" cy="19" r=".9"/>',
        radio: '<circle cx="12" cy="12" r="2.2"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/>',
        cpu: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.2"/><rect x="9.5" y="9.5" width="5" height="5" rx=".6"/><path d="M9.5 3.5v3M14.5 3.5v3M9.5 17.5v3M14.5 17.5v3M3.5 9.5h3M3.5 14.5h3M17.5 9.5h3M17.5 14.5h3"/>',
        ram: '<rect x="2.5" y="7" width="19" height="8" rx="1"/><path d="M6 10h2v2H6zM11 10h2v2h-2zM16 10h2v2h-2zM5 15v2.5M9 15v2.5M15 15v2.5M19 15v2.5"/>',
        gpu: '<rect x="2.5" y="6.5" width="19" height="10" rx="1.4"/><circle cx="9" cy="11.5" r="2.8"/><path d="M15 9.5h3.5M15 13.5h3.5M5 16.5V19"/>',
        nic: '<path d="M3.5 7h17v8h-3v3h-11v-3h-3z"/><path d="M8 10.5h1M11.5 10.5h1M15 10.5h1"/>',
        disk: '<ellipse cx="12" cy="6.5" rx="7.5" ry="3"/><path d="M4.5 6.5v11c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-11M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3"/>',
        ssd: '<rect x="4" y="3.5" width="16" height="17" rx="1.6"/><path d="M8 7.5h8M8 11h5"/><circle cx="12" cy="16" r="1.4"/>',
        dns: '<circle cx="5.5" cy="12" r="2.2"/><circle cx="18.5" cy="6" r="2.2"/><circle cx="18.5" cy="18" r="2.2"/><path d="M7.6 11 16.4 7M7.6 13l8.8 4"/>',
        key: '<circle cx="8" cy="12" r="4.2"/><path d="M12.2 12H21M17 12v3.5M20 12v2.5"/>',
        lock: '<rect x="5" y="10.5" width="14" height="10" rx="1.6"/><path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7M12 14.5v2.5"/>',
        block: '<circle cx="12" cy="12" r="8.5"/><path d="m6 6 12 12"/>',
        eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
        crowd: '<circle cx="8" cy="9" r="2.6"/><circle cx="16" cy="9" r="2.6"/><path d="M3 19c.6-3 2.6-4.6 5-4.6s4.4 1.6 5 4.6M11 19c.6-3 2.6-4.6 5-4.6s4.4 1.6 5 4.6"/>',
        play: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="m10 9 5 3-5 3z"/>',
        film: '<rect x="4" y="3.5" width="16" height="17" rx="1.4"/><path d="M8 3.5v17M16 3.5v17M4 8h4M4 12h4M4 16h4M16 8h4M16 12h4M16 16h4"/>',
        tv: '<rect x="3" y="5" width="18" height="12" rx="1.5"/><path d="M8.5 20.5h7M9 2.5l3 2.5 3-2.5"/>',
        music: '<path d="M9 18V5.5l11-2V16"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
        photo: '<rect x="3" y="5" width="18" height="14" rx="1.6"/><circle cx="9" cy="10" r="1.8"/><path d="m3.5 17 5-4.5 4 3.5 3-2.5 5 4"/>',
        book: '<path d="M4 5.5c2.7-1.2 5.3-1.2 8 0v14c-2.7-1.2-5.3-1.2-8 0zM12 5.5c2.7-1.2 5.3-1.2 8 0v14c-2.7-1.2-5.3-1.2-8 0z"/>',
        doc: '<path d="M6.5 3.5h7l4 4v13h-11z"/><path d="M13.5 3.5v4h4M9 12h6M9 15.5h6"/>',
        pdf: '<path d="M6.5 3.5h7l4 4v13h-11z"/><path d="M13.5 3.5v4h4M9 13.5h6M9 17h3.5M9 10h2"/>',
        download: '<path d="M12 3.5v11M7.5 10.5 12 15l4.5-4.5M4.5 17v3h15v-3"/>',
        torrent: '<circle cx="12" cy="12" r="8.5"/><path d="M12 6.5v8M8.8 11.5 12 14.7l3.2-3.2M8.5 17.5h7"/>',
        search: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5.5 5.5"/>',
        git: '<circle cx="6.5" cy="6" r="2.2"/><circle cx="6.5" cy="18" r="2.2"/><circle cx="17.5" cy="9" r="2.2"/><path d="M6.5 8.2v7.6M17.5 11.2c0 3.6-4 3.2-9.2 5.4"/>',
        code: '<path d="m8.5 7-5 5 5 5M15.5 7l5 5-5 5M13.5 4.5l-3 15"/>',
        chat: '<path d="M4 5.5h16v10.5H10l-4.5 3.5V16H4z"/><path d="M8 9.5h8M8 12.5h5"/>',
        bridge: '<path d="M3 15.5h18M5.5 15.5V11a6.5 6.5 0 0 1 13 0v4.5M9 15.5v-3M15 15.5v-3M12 15.5v-4"/>',
        game: '<path d="M6.5 8h11a4 4 0 0 1 3.8 5.2l-1.2 3.6a2.2 2.2 0 0 1-3.8.7L14.4 15H9.6l-1.9 2.5a2.2 2.2 0 0 1-3.8-.7l-1.2-3.6A4 4 0 0 1 6.5 8z"/><path d="M8 10.5v3M6.5 12h3M15.5 11h.01M17.5 13h.01"/>',
        chart: '<path d="M4 4v16h16"/><path d="m7.5 15 3.5-4 3 2.5 5-6"/>',
        bars: '<path d="M4 20h16M6.5 20v-6M11 20V8M15.5 20v-9M20 20V5"/>',
        bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 20.5h4"/>',
        home: '<path d="M3.5 11 12 4l8.5 7M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/>',
        sparkle: '<path d="M12 3.5c.7 4.2 2.3 5.8 6.5 6.5-4.2.7-5.8 2.3-6.5 6.5-.7-4.2-2.3-5.8-6.5-6.5 4.2-.7 5.8-2.3 6.5-6.5z"/><path d="M18.5 15.5c.3 1.6.9 2.2 2.5 2.5-1.6.3-2.2.9-2.5 2.5-.3-1.6-.9-2.2-2.5-2.5 1.6-.3 2.2-.9 2.5-2.5z"/>',
        coin: '<ellipse cx="12" cy="7" rx="7" ry="3"/><path d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5"/>',
        cook: '<path d="M5 12.5h14v3.5a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4z"/><path d="M3 12.5h18M9 9.5c0-1.5 1-1.5 1-3M13 9.5c0-1.5 1-1.5 1-3"/>',
        mail: '<rect x="3" y="5.5" width="18" height="13" rx="1.5"/><path d="m3.5 6.5 8.5 6.5 8.5-6.5"/>',
        backup: '<path d="M7 18h10.5a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.6 9.2 4.4 4.4 0 0 0 7 18z"/><path d="M12 16v-5.5M9.8 12.6 12 10.4l2.2 2.2"/>',
        gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.6M12 18.6v2.6M21.2 12h-2.6M5.4 12H2.8M18.5 5.5l-1.8 1.8M7.3 16.7l-1.8 1.8M18.5 18.5l-1.8-1.8M7.3 7.3 5.5 5.5"/>',
        user: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c.9-4 3.8-6 7.5-6s6.6 2 7.5 6"/>',
        link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7L11.5 6.8M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5"/>',
        traffic: '<path d="M4 7.5h12.5M13 4l3.5 3.5L13 11M20 16.5H7.5M11 13l-3.5 3.5L11 20"/>',
        pulse: '<path d="M3 12h4l2.5-6 4 12 2.5-6H21"/>',
        bolt: '<path d="M13 2.5 5 13.5h6.5l-1 8 8-11H12z"/>',
        cube: '<path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z"/><path d="M8 5.3 16 9.7v4.6"/>',
        sun: '<circle cx="12" cy="12" r="3.8"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>',
        moon: '<path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z"/>'
    };

    private static readonly extra = new Map<string, string>();

    /** Register (or replace) a glyph: inner SVG markup on a 24 × 24 grid. */
    public static register(name: string, svg: string): void {
        LabIcons.extra.set(name, svg);
    }

    public static has(name: string): boolean {
        return LabIcons.extra.has(name) || Object.prototype.hasOwnProperty.call(LabIcons.SHAPES, name);
    }

    public static names(): string[] {
        return [...new Set([...Object.keys(LabIcons.SHAPES), ...LabIcons.extra.keys()])];
    }

    /** Full `<svg>` markup (unknown names give an empty square). */
    public static svg(name: string | undefined, size = 18, stroke = 1.6): string {
        const inner = (name !== undefined ? LabIcons.extra.get(name) ?? LabIcons.SHAPES[name] : undefined) ?? '<rect x="5" y="5" width="14" height="14" rx="2"/>';

        return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
    }
}
