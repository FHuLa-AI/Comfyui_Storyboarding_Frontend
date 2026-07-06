/**
 * comfy-ws.js – Multi-job WebSocket client for ComfyUI.
 *
 * Supports multiple concurrent generations sharing one WebSocket connection.
 * Each job is tracked by its prompt_id and has its own callbacks.
 *
 * Features:
 *   - Multiple concurrent jobs (track by prompt_id)
 *   - Single shared WebSocket per comfyUrl (reused across jobs)
 *   - Auto-reconnect on unexpected close (exponential backoff)
 *   - Per-job polling fallback (catches completion even if WS dies)
 *   - Binary preview frames routed to the most recent job
 *   - VHS animated preview support (GIF/WebP via binary + executed events)
 *
 * Usage:
 *   SB.comfyWs.track(comfyUrl, clientId, promptId, callbacks)
 *   SB.comfyWs.untrack(promptId)   // cancel tracking for one job
 *   SB.comfyWs.stop()              // stop everything (all jobs + WS)
 */
window.SB = window.SB || {};

// Global active-job status registry — survives DOM re-renders.
// Key: context string (e.g. "shot:3:video"), Value: { percent, previewUrl, status, promptId, shotIdx, type }
SB.activeJobs = SB.activeJobs || {};

// Session-scoped client ID — shared across all ComfyUI prompts so they all
// route events to the same WebSocket connection.  Persisted to sessionStorage
// so it survives soft reloads within the same tab.
SB.comfyClientId = (function () {
    var key = "bw_comfy_client_id";
    var existing = sessionStorage.getItem(key);
    if (existing) return existing;
    var id = "sb-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
    sessionStorage.setItem(key, id);
    return id;
})();

SB.comfyWs = (function () {
    // ---- Shared WebSocket state ----
    var _ws = null;
    var _comfyUrl = null;
    var _clientId = null;
    var _stopped = false;
    var _reconnectAttempts = 0;
    var _reconnectTimer = null;
    var _keepaliveTimer = null;
    var MAX_RECONNECT = 30;

    // ---- Per-job tracking ----
    // Map of promptId -> { callbacks, completed, pollTimer, comfyUrl }
    var _jobs = {};

    // The prompt currently being executed by ComfyUI — binary previews go here.
    // Updated by "executing" JSON messages which include prompt_id.
    // Falls back to the most recently tracked promptId if not set.
    var _activePromptId = null;
    var _executingPromptId = null;

    // Small buffer for preview frames that arrive before track() registers the job.
    // Flushed when the next track() call adds the job.
    var _previewBuffer = [];   // [{data: ArrayBuffer}, ...]
    var _MAX_BUFFER = 4;

    // ---- Public API ----

    /**
     * Track a new job.  Opens/reuses the shared WebSocket and starts
     * a per-job polling fallback.
     */
    function track(comfyUrl, clientId, promptId, callbacks) {
        var baseUrl = comfyUrl.replace(/\/+$/, "");

        // Store job
        _jobs[promptId] = {
            callbacks: callbacks || {},
            completed: false,
            comfyUrl: baseUrl,
            pollTimer: null,
        };
        _activePromptId = promptId;

        // Flush any buffered preview frames that arrived before this job was registered
        if (_previewBuffer.length && _jobs[promptId]) {
            console.log("[comfy-ws] Flushing", _previewBuffer.length, "buffered preview frames to job", promptId);
            var job = _jobs[promptId];
            while (_previewBuffer.length) {
                var buf = _previewBuffer.shift();
                if (job.callbacks && job.callbacks.onPreview) {
                    var mime = detectMime(buf.data) || "image/jpeg";
                    var blob = new Blob([buf.data], { type: mime });
                    job.callbacks.onPreview({ url: URL.createObjectURL(blob), mime: mime });
                }
            }
        }

        console.log("[comfy-ws] track() called — clientId:", clientId, "promptId:", promptId, "wsState:", _ws ? _ws.readyState : "null", "prevClientId:", _clientId);

        // Ensure shared WS is connected.
        // IMPORTANT: Do NOT reconnect just because clientId changed — each queued
        // prompt gets a unique clientId, but we share a single WS connection.
        // Reconnecting kills the WS that earlier jobs are listening on.
        // Only reconnect if there's no WS, it's closed, or the ComfyUI URL changed.
        // readyState: 0=CONNECTING, 1=OPEN, 2=CLOSING, 3=CLOSED
        // Only reconnect if no WS, it's closing/closed, or URL changed.
        // Don't reconnect if it's still CONNECTING (0) or OPEN (1).
        var needNewWs = !_ws || _ws.readyState >= 2 || _comfyUrl !== baseUrl;

        // If we have no clientId yet, use the first one we get
        if (!_clientId) _clientId = clientId;

        if (needNewWs) {
            console.log("[comfy-ws] Opening NEW WebSocket (reason:", !_ws ? "no ws" : _ws.readyState > 1 ? "ws closed" : "url changed", ")");
            _comfyUrl = baseUrl;
            _clientId = clientId;
            _stopped = false;
            _reconnectAttempts = 0;
            _connectWs();
        } else {
            console.log("[comfy-ws] Reusing existing WebSocket connection (ignoring new clientId:", clientId, ")");
        }

        // Start per-job poll fallback
        _startJobPoll(promptId);
    }

    /**
     * Stop tracking a single job (cancel its poll, clear callbacks).
     * Does NOT close the shared WebSocket — other jobs may still need it.
     */
    function untrack(promptId) {
        var job = _jobs[promptId];
        if (job) {
            if (job.pollTimer) { clearInterval(job.pollTimer); job.pollTimer = null; }
            delete _jobs[promptId];
        }
        if (_activePromptId === promptId) {
            // Promote another job to active (for binary preview routing)
            var ids = Object.keys(_jobs);
            _activePromptId = ids.length ? ids[ids.length - 1] : null;
        }
        // Only close WS if no tracked prompts remain AND no active jobs in SB.jobs
        if (Object.keys(_jobs).length === 0) {
            var hasActiveWork = false;
            try { hasActiveWork = SB.jobs && SB.jobs.getActive && SB.jobs.getActive().length > 0; } catch(e) {}
            if (!hasActiveWork) {
                _closeWs();
            }
        }
    }

    /**
     * Stop everything — all jobs + shared WebSocket.
     */
    function stop() {
        _stopped = true;
        for (var pid in _jobs) {
            if (_jobs[pid].pollTimer) clearInterval(_jobs[pid].pollTimer);
        }
        _jobs = {};
        _activePromptId = null;
        _previewBuffer = [];
        _closeWs();
    }

    // Backward-compat: start() acts like track() but stops all previous jobs first
    function start(comfyUrl, clientId, promptId, callbacks) {
        stop();
        _stopped = false;
        track(comfyUrl, clientId, promptId, callbacks);
    }

    // ---- Shared WebSocket management ----

    function _closeWs() {
        if (_reconnectTimer) { clearTimeout(_reconnectTimer); _reconnectTimer = null; }
        if (_keepaliveTimer) { clearInterval(_keepaliveTimer); _keepaliveTimer = null; }
        if (_ws) {
            try { _ws.close(); } catch (e) { /* ignore */ }
            _ws = null;
        }
    }

    function _connectWs() {
        _closeWs();
        // Always use the session-scoped client ID for consistency
        if (typeof SB !== "undefined" && SB.comfyClientId) _clientId = SB.comfyClientId;
        if (_stopped || !_comfyUrl || !_clientId) return;

        // Route through the backend WebSocket proxy to avoid CORS/Origin 403
        // from ComfyUI when the frontend is served from a different port.
        var apiBase = (typeof SB.getApiBaseUrl === "function") ? SB.getApiBaseUrl() : "";
        var url;
        if (apiBase) {
            var wsBase = apiBase.replace(/^http:/, "ws:").replace(/^https:/, "wss:");
            url = wsBase + "/ws/comfyui?clientId=" + encodeURIComponent(_clientId) +
                  "&comfyUrl=" + encodeURIComponent(_comfyUrl);
        } else {
            // Fallback: direct connection (same-origin or file:// usage)
            var wsUrl = _comfyUrl.replace(/^http:/, "ws:").replace(/^https:/, "wss:");
            url = wsUrl + "/ws?clientId=" + encodeURIComponent(_clientId);
        }

        try {
            _ws = new WebSocket(url);
            _ws.binaryType = "arraybuffer";
        } catch (err) {
            console.warn("[comfy-ws] Failed to open WebSocket:", err);
            _scheduleReconnect();
            return;
        }

        _ws.addEventListener("open", function () {
            console.log("[comfy-ws] Connected to", url);
            _reconnectAttempts = 0;
            // Keepalive: send a ping every 30s to prevent idle timeout
            if (_keepaliveTimer) clearInterval(_keepaliveTimer);
            _keepaliveTimer = setInterval(function () {
                if (_ws && _ws.readyState === 1) {
                    try { _ws.send("{}"); } catch(e) { /* ignore */ }
                }
            }, 30000);
        });

        _ws.addEventListener("message", function (event) {
            if (_stopped) return;
            if (event.data instanceof ArrayBuffer) {
                console.log("[comfy-ws] ← BINARY message received,", event.data.byteLength, "bytes. Active jobs:", Object.keys(_jobs));
                handleBinary(event.data);
            } else {
                // Log JSON messages (but truncate for brevity)
                var raw = String(event.data);
                try {
                    var parsed = JSON.parse(raw);
                    if (parsed.type !== "status") { // skip noisy status pings
                        console.log("[comfy-ws] ← JSON:", parsed.type, parsed.data ? "(prompt_id:" + (parsed.data.prompt_id || "none") + ")" : "");
                    }
                } catch(e) {}
                handleJson(event.data);
            }
        });

        _ws.addEventListener("error", function (err) {
            console.warn("[comfy-ws] WebSocket error:", err);
        });

        _ws.addEventListener("close", function (event) {
            console.log("[comfy-ws] Connection closed (code=" + event.code + ")");
            _ws = null;
            // Reconnect if there are still active jobs
            if (!_stopped && Object.keys(_jobs).length > 0) {
                _scheduleReconnect();
            }
        });
    }

    function _scheduleReconnect() {
        if (_stopped || _reconnectAttempts >= MAX_RECONNECT) {
            if (_reconnectAttempts >= MAX_RECONNECT) {
                console.warn("[comfy-ws] Max reconnect attempts — relying on poll fallback");
            }
            return;
        }
        _reconnectAttempts++;
        var delay = Math.min(500 * Math.pow(2, _reconnectAttempts - 1), 10000);
        console.log("[comfy-ws] Reconnecting in " + delay + "ms (attempt " + _reconnectAttempts + "/" + MAX_RECONNECT + ")");
        _reconnectTimer = setTimeout(function () {
            _reconnectTimer = null;
            _connectWs();
        }, delay);
    }

    // ---- Per-job poll fallback ----

    function _startJobPoll(promptId) {
        var job = _jobs[promptId];
        if (!job) return;
        if (job.pollTimer) clearInterval(job.pollTimer);
        job.pollTimer = setInterval(function () {
            if (!_jobs[promptId] || _jobs[promptId].completed) {
                clearInterval(job.pollTimer);
                job.pollTimer = null;
                return;
            }
            _pollJobHistory(promptId);
        }, 2500);
    }

    function _pollJobHistory(promptId) {
        var job = _jobs[promptId];
        if (!job || job.completed) return;
        // Route through backend proxy to avoid CORS issues with direct ComfyUI access
        var apiBase = (typeof SB.getApiBaseUrl === "function") ? SB.getApiBaseUrl() : "";
        var url, headers;
        if (apiBase) {
            url = apiBase + "/api/history/" + promptId;
            headers = { "x-comfyui-url": job.comfyUrl, "x-comfyui-client-id": SB.comfyClientId };
        } else {
            url = job.comfyUrl + "/history/" + promptId;
            headers = {};
        }
        fetch(url, { method: "GET", headers: headers })
            .then(function (r) { return r.json(); })
            .then(function (hist) {
                if (!_jobs[promptId] || _jobs[promptId].completed) return;
                var entry = hist[promptId];
                if (!entry) return;
                var outputs = entry.outputs || {};
                if (Object.keys(outputs).length > 0) {
                    _fireJobComplete(promptId);
                }
            })
            .catch(function () { /* ignore */ });
    }

    function _fireJobComplete(promptId) {
        var job = _jobs[promptId];
        if (!job || job.completed) return;
        job.completed = true;
        if (_executingPromptId === promptId) _executingPromptId = null;
        if (job.pollTimer) { clearInterval(job.pollTimer); job.pollTimer = null; }
        if (job.callbacks.onComplete) {
            job.callbacks.onComplete({ prompt_id: promptId });
        }
        // Auto-cleanup after a short delay (let onComplete finish)
        setTimeout(function () { untrack(promptId); }, 500);
    }

    // ---- JSON message handling ----

    function handleJson(raw) {
        var msg;
        try { msg = JSON.parse(raw); } catch (e) { return; }

        var type = msg.type;
        var data = msg.data || {};
        var promptId = data.prompt_id;

        if (type === "progress") {
            var job = promptId ? _jobs[promptId] : null;
            if (!job) return;
            var pct = data.max > 0 ? Math.round((data.value / data.max) * 100) : 0;
            if (job.callbacks.onProgress) {
                job.callbacks.onProgress({ step: data.value, totalSteps: data.max, percent: pct });
            }

        } else if (type === "executing") {
            var job2 = promptId ? _jobs[promptId] : null;
            // Always track which prompt is executing — even if track() hasn't
            // registered it yet.  This ensures binary previews route correctly
            // once track() runs (fixes race where ComfyUI starts before the
            // frontend finishes the queue POST round-trip).
            if (promptId) {
                _executingPromptId = promptId;
            }
            if (!job2) return;
            if (data.node === null || data.node === undefined) {
                _fireJobComplete(promptId);
            } else if (job2.callbacks.onNode) {
                job2.callbacks.onNode({ node: data.node });
            }

        } else if (type === "execution_error") {
            var errJob = promptId ? _jobs[promptId] : null;
            var errMsg = data.exception_message || data.message || "Unknown ComfyUI error";
            var errNode = data.node_type || data.node_id || "";
            console.error("[comfy-ws] execution_error:", errMsg, errNode ? "(" + errNode + ")" : "", data);
            if (errJob) {
                // Stash error details so _fireJobComplete / jobs.js can see them
                errJob._executionError = { message: errMsg, node: errNode, data: data };
                if (errJob.callbacks.onExecutionError) {
                    errJob.callbacks.onExecutionError({ message: errMsg, node: errNode, data: data });
                }
            }

        } else if (type === "executed") {
            var job3 = promptId ? _jobs[promptId] : null;
            if (!job3) return;

            // VHS animated previews via executed events
            // Fetch the GIF and patch its loop count so it loops infinitely.
            var nodeOutput = data.output || {};
            var previewFiles = nodeOutput.gifs || nodeOutput.images || nodeOutput.videos || [];
            if (previewFiles.length && job3.callbacks.onPreview && job3.comfyUrl) {
                var pf = previewFiles[0];
                if (pf.filename) {
                    // Proxy through backend to avoid CORS
                    var apiBase = (SB.getApiBaseUrl() || 'http://127.0.0.1:9000').replace(/\/+$/, '');
                    var previewSrc = apiBase + "/api/comfyui/view?filename=" +
                        encodeURIComponent(pf.filename) +
                        "&subfolder=" + encodeURIComponent(pf.subfolder || "") +
                        "&type=" + encodeURIComponent(pf.type || "temp") +
                        "&t=" + Date.now();
                    // Fetch, patch loop, and emit as blob so the GIF loops
                    (function (src, job) {
                        fetch(src).then(function (r) { return r.arrayBuffer(); }).then(function (buf) {
                            var bytes = new Uint8Array(buf);
                            var mime = detectMime(bytes.buffer) || "image/gif";
                            if (mime === "image/gif") _patchGifLoop(bytes);
                            var blob = new Blob([bytes], { type: mime });
                            job.callbacks.onPreview({ url: URL.createObjectURL(blob), mime: mime, fromNode: true });
                        }).catch(function () {
                            // Fallback: show without patching
                            job.callbacks.onPreview({ url: src, mime: "image/gif", fromNode: true });
                        });
                    })(previewSrc, job3);
                }
            }
            if (job3.callbacks.onNodeOutput) {
                job3.callbacks.onNodeOutput(data);
            }
        }
    }

    // ---- Binary message handling (preview frames) ----
    //
    // Binary frames don't include prompt_id, so we route them to _activePromptId.

    /**
     * Patch a GIF's NETSCAPE 2.0 extension to set loop count = 0 (infinite).
     * VHS animated previews often have loop=1 (play once); this forces looping.
     * Modifies the Uint8Array in-place and returns true if patched.
     */
    function _patchGifLoop(bytes) {
        // NETSCAPE extension: 21 FF 0B "NETSCAPE2.0" 03 01 [loop_lo] [loop_hi] 00
        var nsExt = [0x4E, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2E, 0x30];
        for (var i = 0; i < bytes.length - 18; i++) {
            if (bytes[i] === 0x21 && bytes[i + 1] === 0xFF && bytes[i + 2] === 0x0B) {
                var match = true;
                for (var j = 0; j < nsExt.length; j++) {
                    if (bytes[i + 3 + j] !== nsExt[j]) { match = false; break; }
                }
                if (match) {
                    // i+14 = sub-block size (03), i+15 = sub-block id (01),
                    // i+16 = loop count low byte, i+17 = loop count high byte
                    bytes[i + 16] = 0;
                    bytes[i + 17] = 0; // 0 = infinite loop
                    return true;
                }
            }
        }
        return false;
    }

    function _emitPreview(imageData) {
        if (!imageData || imageData.byteLength < 4) return;
        // Route binary preview to the currently executing prompt (most accurate),
        // then fall back to the most recently tracked, then any tracked job.
        var job = _executingPromptId ? _jobs[_executingPromptId] : null;
        if (!job || !job.callbacks.onPreview || job.completed) {
            job = _activePromptId ? _jobs[_activePromptId] : null;
        }
        if (!job || !job.callbacks.onPreview || job.completed) {
            for (var pid in _jobs) {
                if (_jobs[pid].callbacks.onPreview && !_jobs[pid].completed) {
                    job = _jobs[pid];
                    break;
                }
            }
        }
        if (!job || !job.callbacks.onPreview) {
            // Buffer the frame — track() will flush it when the job registers
            if (_previewBuffer.length < _MAX_BUFFER) {
                _previewBuffer.push({ data: imageData });
                console.log("[comfy-ws] Buffered preview frame (" + _previewBuffer.length + "/" + _MAX_BUFFER + ") — no job yet (activePromptId:", _activePromptId, "tracked:", Object.keys(_jobs), ")");
            }
            return;
        }
        var mime = detectMime(imageData) || "image/jpeg";
        // Force infinite loop on animated GIF previews from VHS
        if (mime === "image/gif") {
            var bytes = new Uint8Array(imageData);
            _patchGifLoop(bytes);
            imageData = bytes.buffer;
        }
        var blob = new Blob([imageData], { type: mime });
        var objectUrl = URL.createObjectURL(blob);
        console.log("[comfy-ws] Preview frame:", mime, imageData.byteLength, "bytes → job", _activePromptId);
        job.callbacks.onPreview({ url: objectUrl, mime: mime });
    }

    function handleBinary(buffer) {
        if (buffer.byteLength < 4) return;
        var bytes = new Uint8Array(buffer, 0, Math.min(32, buffer.byteLength));
        console.log("[comfy-ws] Binary message:", buffer.byteLength, "bytes, header:",
            Array.from(bytes).map(function(b){return b.toString(16).padStart(2,"0");}).join(" "));

        // ComfyUI sends binary preview frames over WebSocket. The wire format
        // depends on the ComfyUI version and installed extensions:
        //
        // Standard ComfyUI:
        //   [4 bytes: event type uint32 BE (1=PREVIEW_IMAGE)] [image data...]
        //   Image data starts at byte 4 (older versions) or has a small sub-header.
        //
        // VHS (Video Helper Suite) animated previews:
        //   ComfyUI header:  bytes 0-3  = uint32 BE event type (1)
        //   VHS header:      bytes 4-7  = uint32 BE (1)
        //                    bytes 8-11 = uint32 BE (1)
        //                    bytes 12-15 = frame index uint32 BE
        //                    bytes 16-31 = 16-byte pascal string (node ID)
        //   JPEG data:       byte 32+
        //
        // Reliable strategy: scan for image magic bytes (JPEG/PNG/GIF/WebP).
        // This works for all formats regardless of header layout.

        var imgOffset = findImageStart(buffer);
        if (imgOffset >= 0) {
            _emitPreview(buffer.slice(imgOffset));
        } else {
            console.log("[comfy-ws] Binary frame: no image magic found in first 1024 bytes");
        }
    }

    function detectMime(buf) {
        if (buf.byteLength < 4) return null;
        var b = new Uint8Array(buf, 0, 12);
        if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return "image/png";
        if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return "image/jpeg";
        if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
        if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
            buf.byteLength >= 12 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
        if (b[0] === 0x42 && b[1] === 0x4D) return "image/bmp";
        return null;
    }

    function findImageStart(buffer) {
        var arr = new Uint8Array(buffer);
        var limit = Math.min(arr.length, 1024);
        for (var i = 0; i < limit - 3; i++) {
            if (arr[i] === 0xFF && arr[i + 1] === 0xD8 && arr[i + 2] === 0xFF) return i;
            if (arr[i] === 0x89 && arr[i + 1] === 0x50 && arr[i + 2] === 0x4E && arr[i + 3] === 0x47) return i;
            if (arr[i] === 0x47 && arr[i + 1] === 0x49 && arr[i + 2] === 0x46 && arr[i + 3] === 0x38) return i;
            if (arr[i] === 0x52 && arr[i + 1] === 0x49 && arr[i + 2] === 0x46 && arr[i + 3] === 0x46) return i;
        }
        return -1;
    }

    return {
        track: track,
        untrack: untrack,
        start: start,   // backward-compat (stops all, then tracks one)
        stop: stop,
    };
})();
