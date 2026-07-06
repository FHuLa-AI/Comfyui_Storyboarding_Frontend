/**
 * storage.js — IndexedDB-backed key-value store with synchronous in-memory cache.
 *
 * Drop-in replacement for localStorage usage. All reads are synchronous (from
 * the in-memory Map). Writes update the cache immediately and persist to
 * IndexedDB in the background.
 *
 * Usage:
 *   await SB.db.init();          // call once at startup
 *   SB.db.get("bw_settings")     // sync read → string | null
 *   SB.db.set("bw_settings", json) // sync cache update + async IDB write
 *   SB.db.remove("bw_shots_xyz") // sync cache delete + async IDB delete
 *
 * On first run, migrates all bw_* keys from localStorage into IndexedDB,
 * then clears them from localStorage to free space.
 */
window.SB = window.SB || {};

SB.db = (function () {

    var DB_NAME = "StoryBoardDB";
    var DB_VERSION = 1;
    var STORE_NAME = "kv";

    var _db = null;          // IDBDatabase handle
    var _cache = new Map();  // key → value (string)
    var _ready = false;

    /**
     * Open the database and bulk-load all keys into memory.
     * Migrates from localStorage on first run.
     * Returns a Promise that resolves when the cache is warm.
     */
    function init() {
        return new Promise(function (resolve, reject) {
            if (_ready) { resolve(); return; }

            var req = indexedDB.open(DB_NAME, DB_VERSION);

            req.onupgradeneeded = function (e) {
                var db = e.target.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME);
                }
            };

            req.onerror = function () {
                console.error("[storage] IndexedDB open failed, falling back to localStorage");
                _useFallback();
                _ready = true;
                resolve();
            };

            req.onsuccess = function (e) {
                _db = e.target.result;

                // Bulk-load everything into the in-memory cache
                var tx = _db.transaction(STORE_NAME, "readonly");
                var store = tx.objectStore(STORE_NAME);
                var cursorReq = store.openCursor();
                var count = 0;

                cursorReq.onsuccess = function (ev) {
                    var cursor = ev.target.result;
                    if (cursor) {
                        _cache.set(cursor.key, cursor.value);
                        count++;
                        cursor.continue();
                    }
                };

                tx.oncomplete = function () {
                    console.log("[storage] IndexedDB loaded", count, "keys into cache");

                    // Migrate from localStorage if IDB was empty
                    if (count === 0) {
                        _migrateFromLocalStorage();
                    }

                    _ready = true;
                    resolve();
                };

                tx.onerror = function () {
                    console.error("[storage] Failed to read IndexedDB, falling back");
                    _useFallback();
                    _ready = true;
                    resolve();
                };
            };
        });
    }

    /**
     * Synchronous read from cache.
     */
    function get(key) {
        var val = _cache.get(key);
        return val !== undefined ? val : null;
    }

    /**
     * Synchronous list of all cached keys (e.g. to scan for a key prefix).
     */
    function keys() {
        return Array.from(_cache.keys());
    }

    /**
     * Synchronous cache update + async IndexedDB write.
     */
    function set(key, value) {
        _cache.set(key, value);
        if (_db) {
            try {
                var tx = _db.transaction(STORE_NAME, "readwrite");
                tx.objectStore(STORE_NAME).put(value, key);
            } catch (e) {
                console.warn("[storage] IDB write failed for", key, e);
            }
        }
    }

    /**
     * Synchronous cache delete + async IndexedDB delete.
     */
    function remove(key) {
        _cache.delete(key);
        if (_db) {
            try {
                var tx = _db.transaction(STORE_NAME, "readwrite");
                tx.objectStore(STORE_NAME).delete(key);
            } catch (e) {
                console.warn("[storage] IDB delete failed for", key, e);
            }
        }
    }

    /**
     * Migrate all bw_* keys from localStorage into IndexedDB.
     */
    function _migrateFromLocalStorage() {
        var migrated = 0;
        var keysToMigrate = [];

        for (var i = 0; i < localStorage.length; i++) {
            var key = localStorage.key(i);
            if (key && key.startsWith("bw_")) {
                keysToMigrate.push(key);
            }
        }

        if (!keysToMigrate.length) return;

        // Load into cache
        keysToMigrate.forEach(function (key) {
            var val = localStorage.getItem(key);
            if (val !== null) {
                _cache.set(key, val);
                migrated++;
            }
        });

        // Batch write to IDB
        if (_db && migrated > 0) {
            try {
                var tx = _db.transaction(STORE_NAME, "readwrite");
                var store = tx.objectStore(STORE_NAME);
                keysToMigrate.forEach(function (key) {
                    var val = _cache.get(key);
                    if (val !== undefined) store.put(val, key);
                });

                tx.oncomplete = function () {
                    console.log("[storage] Migrated", migrated, "keys from localStorage → IndexedDB");
                    // Clear localStorage to free space
                    keysToMigrate.forEach(function (key) {
                        try { localStorage.removeItem(key); } catch (e) {}
                    });
                    console.log("[storage] Cleared migrated keys from localStorage");
                };
            } catch (e) {
                console.warn("[storage] Migration write failed:", e);
            }
        }
    }

    /**
     * Fallback: populate cache from localStorage if IndexedDB is unavailable.
     */
    function _useFallback() {
        console.warn("[storage] Using localStorage fallback (no IndexedDB)");
        for (var i = 0; i < localStorage.length; i++) {
            var key = localStorage.key(i);
            if (key && key.startsWith("bw_")) {
                _cache.set(key, localStorage.getItem(key));
            }
        }
        // Override set/remove to also write to localStorage
        _db = null;
        var origSet = set;
        set = function (key, value) {
            _cache.set(key, value);
            try { localStorage.setItem(key, value); } catch (e) {}
        };
        remove = function (key) {
            _cache.delete(key);
            try { localStorage.removeItem(key); } catch (e) {}
        };
    }

    return {
        init: init,
        get: get,
        keys: keys,
        set: set,
        remove: remove,
    };

})();
