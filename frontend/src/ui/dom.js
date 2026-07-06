/**
 * dom.js – DOM query helpers and shared utility functions.
 */
window.SB = window.SB || {};

SB.$ = function (selector) { return document.querySelector(selector); };
SB.$$ = function (selector) { return Array.from(document.querySelectorAll(selector)); };

SB.escapeHtml = function (str) {
    if (str == null) return "";
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
};
