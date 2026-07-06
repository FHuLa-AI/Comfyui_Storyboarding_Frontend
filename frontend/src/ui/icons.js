/**
 * icons.js — Inline SVG icon library.
 *
 * Two systems coexist:
 *   1. SB.icon(name, size) — legacy 24×24 Lucide-style icons (stroke-width 2)
 *   2. SB.craftIcon(name, size) — new 20×20 craft-style icons (stroke-width 1.4, hand-drawn feel)
 *
 * The craft icon set is authoritative for the redesign. Legacy icons remain for
 * modules not yet ported.
 */
window.SB = window.SB || {};

// ── Craft icons (20×20 viewBox, thin stroke, slightly loose) ──────────

SB._craftPaths = {
    film:     '<rect x="2" y="4" width="16" height="12" rx="1.5"/><line x1="6" y1="4" x2="6" y2="16"/><line x1="14" y1="4" x2="14" y2="16"/><line x1="2" y1="8" x2="6" y2="8"/><line x1="14" y1="8" x2="18" y2="8"/><line x1="2" y1="12" x2="6" y2="12"/><line x1="14" y1="12" x2="18" y2="12"/>',
    person:   '<circle cx="10" cy="6.5" r="3"/><path d="M3.5 17c0-3.59 2.91-6.5 6.5-6.5s6.5 2.91 6.5 6.5"/>',
    palette:  '<path d="M10 3a7 7 0 100 14 3.5 3.5 0 001-6.87V9a1 1 0 011-1h1.37A7 7 0 0010 3z"/><circle cx="7" cy="8" r=".8" fill="currentColor" stroke="none"/><circle cx="10" cy="5.5" r=".8" fill="currentColor" stroke="none"/><circle cx="13" cy="8" r=".8" fill="currentColor" stroke="none"/>',
    pin:      '<path d="M10 2a5 5 0 015 5c0 3.5-5 11-5 11S5 10.5 5 7a5 5 0 015-5z"/><circle cx="10" cy="7" r="1.8"/>',
    bolt:     '<polyline points="12,2 7,10.5 10.5,10.5 8,18 13,9.5 9.5,9.5 12,2"/>',
    gear:     '<circle cx="10" cy="10" r="2.5"/><path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.22 4.22l1.42 1.42M14.36 14.36l1.42 1.42M4.22 15.78l1.42-1.42M14.36 5.64l1.42-1.42"/>',
    sparkle:  '<path d="M10 2v3M10 15v3M2 10h3M15 10h3M4.5 4.5l2 2M13.5 13.5l2 2M4.5 15.5l2-2M13.5 6.5l2-2"/><circle cx="10" cy="10" r="2"/>',
    search:   '<circle cx="8.5" cy="8.5" r="4.5"/><line x1="14" y1="14" x2="17.5" y2="17.5"/>',
    trash:    '<polyline points="3,6 17,6"/><path d="M8 6V4h4v2"/><rect x="5" y="6" width="10" height="11" rx="1.5"/><line x1="8" y1="10" x2="8" y2="14"/><line x1="12" y1="10" x2="12" y2="14"/>',
    bubble:   '<path d="M3 4h14a1 1 0 011 1v8a1 1 0 01-1 1H7l-4 3V5a1 1 0 011-1z"/>',
    pencil:   '<path d="M13.5 3.5l3 3L7 16H4v-3L13.5 3.5z"/><line x1="11" y1="6" x2="14" y2="9"/>',
    wand:     '<line x1="3" y1="17" x2="10.5" y2="9.5"/><path d="M12 3l.8 1.8 1.8.4-1.3 1.3.3 1.9-1.6-.9-1.6.9.3-1.9-1.3-1.3 1.8-.4z"/><path d="M16 8l.5 1 1 .25-.8.8.2 1.1-1-.5-1 .5.2-1.1-.8-.8 1-.25z"/>',
    brush:    '<path d="M15 3l2 2-9 9-3 1 1-3z"/><path d="M5.5 16.5c0 1.1-.9 1.5-1.5 1.5-.6-1.5.4-2.5 1.5-2.5"/>',
    camera:   '<path d="M2 7h2.5L6 5h8l1.5 2H18a1 1 0 011 1v8a1 1 0 01-1 1H2a1 1 0 01-1-1V8a1 1 0 011-1z"/><circle cx="10" cy="11" r="2.5"/>',
    video:    '<rect x="1" y="5" width="12" height="10" rx="1.5"/><polyline points="13,8 19,5.5 19,14.5 13,12"/>',
    link:     '<path d="M8 12a4 4 0 005.66 0l2-2a4 4 0 00-5.66-5.66l-1 1"/><path d="M12 8a4 4 0 00-5.66 0l-2 2a4 4 0 005.66 5.66l1-1"/>',
    export:   '<path d="M10 2v10M6 6l4-4 4 4"/><path d="M3 13v4h14v-4"/>',
    select:   '<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="11" y="3" width="6" height="6" rx="1"/><rect x="3" y="11" width="6" height="6" rx="1"/><rect x="11" y="11" width="6" height="6" rx="1"/>',
    check:    '<polyline points="4,10 8,14 16,6"/>',
    wifi:     '<path d="M2.5 8.5a10 10 0 0115 0"/><path d="M5.5 11.5a6 6 0 019 0"/><path d="M8.5 14.5a3 3 0 013 0"/><circle cx="10" cy="17" r=".8" fill="currentColor" stroke="none"/>',
    noWifi:   '<path d="M2.5 8.5a10 10 0 0115 0"/><path d="M5.5 11.5a6 6 0 019 0"/><line x1="3" y1="3" x2="17" y2="17"/>',
    plus:     '<line x1="10" y1="4" x2="10" y2="16"/><line x1="4" y1="10" x2="16" y2="10"/>',
    close:    '<line x1="5" y1="5" x2="15" y2="15"/><line x1="15" y1="5" x2="5" y2="15"/>',
    back:     '<polyline points="12,5 7,10 12,15"/>',
    prev:     '<polyline points="12,5 7,10 12,15"/>',
    next:     '<polyline points="8,5 13,10 8,15"/>',
    image:    '<rect x="2" y="4" width="16" height="12" rx="2"/><circle cx="7" cy="9" r="1.5"/><polyline points="2,15 6,10 9,13 12,10 18,15"/>',
    rocket:   '<path d="M10 3c0 0 4 2 4 8l-4 6-4-6c0-6 4-8 4-8z"/><path d="M6 11c-2 1-3 3-3 3l3-1"/><path d="M14 11c2 1 3 3 3 3l-3-1"/><circle cx="10" cy="9" r="1.2"/>',
    speaker:  '<rect x="3" y="7" width="4" height="6" rx="1"/><path d="M7 8.5L13 5v10L7 11.5"/><path d="M15.5 7.5a4 4 0 010 5"/>',
    frame:    '<rect x="3" y="3" width="14" height="14" rx="2"/><rect x="6" y="6" width="8" height="8" rx="1" stroke-dasharray="2 1.5"/>',
    layers:   '<polygon points="10,2 18,7 10,12 2,7"/><polyline points="2,12 10,17 18,12"/>',
    book:     '<path d="M4 3h5a3 3 0 013 3v11a3 3 0 00-3-3H4z"/><path d="M16 3h-5a3 3 0 00-3 3v11a3 3 0 013-3h5z"/>',
    pose:     '<circle cx="10" cy="4" r="1.5"/><line x1="10" y1="5.5" x2="10" y2="11"/><line x1="10" y1="11" x2="7" y2="16"/><line x1="10" y1="11" x2="13" y2="16"/><line x1="6" y1="8.5" x2="14" y2="8.5"/>',
    mortar:   '<path d="M4 16h12l-2-8H6z"/><line x1="10" y1="8" x2="10" y2="4"/><line x1="7" y1="4" x2="13" y2="4"/>',
    copy:     '<rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M13 7V5a1.5 1.5 0 00-1.5-1.5H4A1.5 1.5 0 002.5 5v7.5A1.5 1.5 0 004 14h2"/>',
    // Workflow node graph — two nodes wired into one, with ports (custom icon
    // for the per-feature workflow slots)
    workflow: '<rect x="1.5" y="2.5" width="6.5" height="5" rx="1.5"/>' +
              '<rect x="1.5" y="12.5" width="6.5" height="5" rx="1.5"/>' +
              '<rect x="12" y="7.5" width="6.5" height="5" rx="1.5"/>' +
              '<path d="M8.6 5c1.7 0 1.7 5 3.4 5"/>' +
              '<path d="M8.6 15c1.7 0 1.7-5 3.4-5"/>' +
              '<circle cx="8.3" cy="5" r=".85" fill="currentColor" stroke="none"/>' +
              '<circle cx="8.3" cy="15" r=".85" fill="currentColor" stroke="none"/>' +
              '<circle cx="11.8" cy="10" r=".85" fill="currentColor" stroke="none"/>',
};

/**
 * Render a craft-style icon (20×20 viewport, 1.4 stroke).
 * @param {string} name  Icon key from SB._craftPaths
 * @param {number} [size=18]
 * @returns {string} Inline SVG HTML string
 */
SB.craftIcon = function (name, size) {
    size = size || 18;
    var p = SB._craftPaths[name];
    if (!p) return '<span title="' + name + '">?</span>';
    return '<span style="display:inline-flex;align-items:center;justify-content:center;width:' + size + 'px;height:' + size + 'px;flex-shrink:0">' +
        '<svg width="' + size + '" height="' + size + '" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg>' +
    '</span>';
};

// ── Legacy icon system (24×24 Lucide) — kept for backward compat ──────

SB.icon = function (name, size) {
    size = size || 16;
    var s = 'width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
    var paths = {
        // Navigation
        "film":          '<rect x="2" y="2" width="20" height="20" rx="2.18" ry="2.18"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="2" y1="7" x2="7" y2="7"/><line x1="2" y1="17" x2="7" y2="17"/><line x1="17" y1="17" x2="22" y2="17"/><line x1="17" y1="7" x2="22" y2="7"/>',
        "palette":       '<circle cx="13.5" cy="6.5" r="0.5" fill="currentColor"/><circle cx="17.5" cy="10.5" r="0.5" fill="currentColor"/><circle cx="8.5" cy="7.5" r="0.5" fill="currentColor"/><circle cx="6.5" cy="12" r="0.5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
        "user":          '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
        "map-pin":       '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
        "zap":           '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
        "settings":      '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
        "plus":          '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
        "plus-circle":   '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/>',
        "trash":         '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/>',
        "x":             '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
        "check":         '<polyline points="20 6 9 17 4 12"/>',
        "save":          '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/>',
        "download":      '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
        "database":      '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>',
        "upload":        '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
        "refresh-cw":    '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
        "edit":          '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>',
        "copy":          '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
        "eraser":        '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/>',
        "play":          '<polygon points="5 3 19 12 5 21 5 3"/>',
        "video":         '<polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>',
        "image":         '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
        "camera":        '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
        "sparkles":      '<path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/><path d="M5 3v4"/><path d="M19 17v4"/><path d="M3 5h4"/><path d="M17 19h4"/>',
        "wand":          '<path d="M15 4V2"/><path d="M15 16v-2"/><path d="M8 9h2"/><path d="M20 9h2"/><path d="M17.8 11.8 19 13"/><path d="M15 9h0"/><path d="M17.8 6.2 19 5"/><path d="m3 21 9-9"/><path d="M12.2 6.2 11 5"/>',
        "layers":        '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
        "grid":          '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>',
        "layout":        '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/>',
        "move":          '<polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/>',
        "message-square": '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
        "smile":         '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>',
        "tag":           '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/>',
        "bookmark":      '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
        "type":          '<polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/>',
        "body":          '<circle cx="12" cy="5" r="2"/><path d="M12 7v6"/><path d="M8 21l4-8 4 8"/><path d="M6 13l6-1 6 1"/>',
        "clapperboard":  '<path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z"/><path d="m6.2 5.3 3.1 3.9"/><path d="m12.4 3.4 3.1 4"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
        "git-branch":    '<line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
        "shuffle":       '<polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/>',
        "monitor":       '<rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>',
        "sliders":       '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
        "paintbrush":    '<path d="M18.37 2.63 14 7l-1.59-1.59a2 2 0 0 0-2.82 0L8 7l9 9 1.59-1.59a2 2 0 0 0 0-2.82L17 10l4.37-4.37a2.12 2.12 0 1 0-3-3Z"/><path d="M9 8c-2 3-4 3.5-7 4l8 10c2-1 6-5 6-7"/><path d="M14.5 17.5 4.5 15"/>',
        "file-text":     '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/>',
        "wifi":          '<path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/>',
        "chevron-right": '<polyline points="9 18 15 12 9 6"/>',
        "chevron-left":  '<polyline points="15 18 9 12 15 6"/>',
        "arrow-right":   '<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>',
        "arrow-left":    '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>',
    };
    var p = paths[name];
    if (!p) return '<span title="' + name + '">?</span>';
    return '<svg ' + s + '>' + p + '</svg>';
};

// Shorthand for icon + text combo (compact label)
SB.iconLabel = function (iconName, text, iconSize) {
    return '<span class="icon-label">' + SB.icon(iconName, iconSize || 14) + ' ' + text + '</span>';
};

