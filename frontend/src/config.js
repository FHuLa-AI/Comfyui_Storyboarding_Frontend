/**
 * config.js – Application constants and feature tab definitions.
 *
 * Loaded right after storage.js. Only defines constants — no functions
 * that depend on other modules. URL getters live in api.js, key helpers
 * in state.js, and title helpers in panels.js.
 */
window.SB = window.SB || {};

SB.ENTITY_TYPES = ["styles", "characters", "locations", "actions"];

SB.FEATURES = [
    { id: "storyboard", label: "Storyboard", icon: "film" },
    { id: "styles",     label: "Styles",     icon: "palette" },
    { id: "characters", label: "Chars",      icon: "user" },
    { id: "locations",  label: "Locations",  icon: "map-pin" },
    { id: "actions",    label: "Actions",    icon: "zap" },
];
