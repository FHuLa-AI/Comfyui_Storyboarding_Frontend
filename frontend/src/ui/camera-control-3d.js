/**
 * camera-control-3d.js – Interactive 3D camera angle picker using Three.js.
 *
 * Renders a 3D viewport with:
 *   - A subject cube at the origin
 *   - An orbital camera indicator on a sphere
 *   - Three draggable arcs with separated handles:
 *       Green  = Rotation (azimuth)  – horizontal ring at y = -0.3
 *       Pink   = Tilt (elevation)    – vertical arc at fixed radius
 *       Amber  = Distance/Zoom      – radial line between subject and camera
 *   - Snaps to the 8x4x3 trained LoRA presets
 */
window.SB = window.SB || {};

SB.CameraControl3D = (function () {
    "use strict";

    // ---- Preset definitions matching LoRA training poses ----
    var AZIMUTH_PRESETS = [
        { label: "Front",   value: "front view",               angle: 0 },
        { label: "F-Right", value: "front-right quarter view", angle: Math.PI * 0.25 },
        { label: "Right",   value: "right side view",          angle: Math.PI * 0.5 },
        { label: "B-Right", value: "back-right quarter view",  angle: Math.PI * 0.75 },
        { label: "Back",    value: "back view",                angle: Math.PI },
        { label: "B-Left",  value: "back-left quarter view",   angle: Math.PI * 1.25 },
        { label: "Left",    value: "left side view",           angle: Math.PI * 1.5 },
        { label: "F-Left",  value: "front-left quarter view",  angle: Math.PI * 1.75 },
    ];

    var ELEVATION_PRESETS = [
        { label: "Low",       value: "low-angle shot",  angle: -0.35 },
        { label: "Eye Level", value: "eye-level shot",  angle: 0 },
        { label: "High",      value: "high-angle shot", angle: 0.45 },
        { label: "Overhead",  value: "overhead shot",   angle: Math.PI * 0.45 },
    ];

    var DISTANCE_PRESETS = [
        { label: "Close-up", value: "close-up",    dist: 2.2 },
        { label: "Medium",   value: "medium shot",  dist: 3.5 },
        { label: "Wide",     value: "wide shot",    dist: 5.5 },
    ];

    // Display radii — keeps arcs fixed size so handles don't stack
    var AZ_RING_RADIUS = 4.0;   // horizontal ring
    var AZ_RING_Y      = -0.3;  // slightly below center so it separates from el
    var EL_ARC_RADIUS  = 3.8;   // elevation arc (slightly inside az ring)

    // ---- State ----
    var _scene, _camera, _renderer, _container;
    var _animId = null;
    var _callbacks = {};
    var _azIdx = 0, _elIdx = 1, _distIdx = 1;

    // Scene objects
    var _subjectMesh, _cameraIndicator, _connectionLine;
    var _azArc, _elArc, _distArc;
    var _azHandle, _elHandle, _distHandle;
    var _azTicks = [], _elTicks = [], _distTicks = [];

    // Drag + hover
    var _dragging = null;
    var _hovered  = null;
    var _mouse = new THREE.Vector2();
    var _raycaster = new THREE.Raycaster();

    // Colors
    var COL_AZ    = 0x00e5a0;
    var COL_EL    = 0xff69b4;
    var COL_DIST  = 0xffc107;
    var COL_SUBJ  = 0x475569;
    var COL_CAM   = 0xfbbf24;

    // ---- Helpers ----

    function _snapToNearest(value, presets, key) {
        var best = 0, bestDiff = Infinity;
        for (var i = 0; i < presets.length; i++) {
            var diff = Math.abs(presets[i][key] - value);
            // For angles, also check wrapping
            if (key === "angle") {
                var wrapDiff = Math.abs(presets[i][key] - value + Math.PI * 2);
                var wrapDiff2 = Math.abs(presets[i][key] - value - Math.PI * 2);
                diff = Math.min(diff, wrapDiff, wrapDiff2);
            }
            if (diff < bestDiff) { bestDiff = diff; best = i; }
        }
        return best;
    }

    function _getCameraPos() {
        var az = AZIMUTH_PRESETS[_azIdx].angle;
        var el = ELEVATION_PRESETS[_elIdx].angle;
        var d  = DISTANCE_PRESETS[_distIdx].dist;
        return new THREE.Vector3(
            d * Math.sin(az) * Math.cos(el),
            d * Math.sin(el),
            d * Math.cos(az) * Math.cos(el)
        );
    }

    function _getPrompt() {
        return "<sks> " + AZIMUTH_PRESETS[_azIdx].value + " " +
               ELEVATION_PRESETS[_elIdx].value + " " +
               DISTANCE_PRESETS[_distIdx].value;
    }

    function _getStatusLabel() {
        if (_azIdx === 0 && _elIdx === 1 && _distIdx === 1) return "No camera movement";
        return AZIMUTH_PRESETS[_azIdx].label + " \u00b7 " +
               ELEVATION_PRESETS[_elIdx].label + " \u00b7 " +
               DISTANCE_PRESETS[_distIdx].label;
    }

    // ---- Build scene ----

    function _buildScene() {
        _scene = new THREE.Scene();

        // Grid floor
        var grid = new THREE.GridHelper(14, 14, 0x444466, 0x2a2a44);
        grid.position.y = -1.2;
        _scene.add(grid);

        // Subject cube
        var subjGeo = new THREE.BoxGeometry(0.7, 0.7, 0.7);
        var subjMat = new THREE.MeshPhongMaterial({ color: COL_SUBJ, flatShading: true });
        _subjectMesh = new THREE.Mesh(subjGeo, subjMat);
        _scene.add(_subjectMesh);

        // Camera indicator — small box with colored face
        var camGrp = new THREE.Group();
        var camBg = new THREE.Mesh(
            new THREE.PlaneGeometry(0.9, 0.9),
            new THREE.MeshBasicMaterial({ color: 0x334155, side: THREE.DoubleSide })
        );
        camGrp.add(camBg);
        var camFace = new THREE.Mesh(
            new THREE.PlaneGeometry(0.7, 0.7),
            new THREE.MeshBasicMaterial({ color: COL_CAM, side: THREE.DoubleSide })
        );
        camFace.position.z = 0.01;
        camGrp.add(camFace);
        // Lens circle
        var lens = new THREE.Mesh(
            new THREE.RingGeometry(0.08, 0.18, 16),
            new THREE.MeshBasicMaterial({ color: 0x1e293b, side: THREE.DoubleSide })
        );
        lens.position.z = 0.02;
        camGrp.add(lens);
        _cameraIndicator = camGrp;
        _scene.add(_cameraIndicator);

        // Connection line (subject → camera)
        var lineMat = new THREE.LineBasicMaterial({ color: COL_CAM, transparent: true, opacity: 0.5 });
        var lineGeo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(), new THREE.Vector3()
        ]);
        _connectionLine = new THREE.Line(lineGeo, lineMat);
        _scene.add(_connectionLine);

        // ---- Arcs ----
        _azArc  = _createAzimuthArc();
        _elArc  = _createElevationArc();
        _distArc = _createDistanceLine();

        // ---- Draggable handles (big, distinct positions) ----
        _azHandle   = _createHandle(COL_AZ, "az", 0.26);
        _elHandle   = _createHandle(COL_EL, "el", 0.24);
        _distHandle = _createHandle(COL_DIST, "dist", 0.22);
        _scene.add(_azHandle);
        _scene.add(_elHandle);
        _scene.add(_distHandle);

        // ---- Preset tick dots ----
        _azTicks   = _createTicks(AZIMUTH_PRESETS.length, COL_AZ, 0.06);
        _elTicks   = _createTicks(ELEVATION_PRESETS.length, COL_EL, 0.06);
        _distTicks = _createTicks(DISTANCE_PRESETS.length, COL_DIST, 0.06);

        // Lights
        _scene.add(new THREE.AmbientLight(0x8888aa, 0.7));
        var dir = new THREE.DirectionalLight(0xffffff, 0.9);
        dir.position.set(6, 8, 5);
        _scene.add(dir);

        // Perspective camera
        _camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
        _camera.position.set(6, 4.5, 8);
        _camera.lookAt(0, 0.3, 0);
    }

    function _createHandle(color, tag, radius) {
        var geo = new THREE.SphereGeometry(radius, 20, 20);
        var mat = new THREE.MeshPhongMaterial({
            color: color,
            emissive: color,
            emissiveIntensity: 0.35,
            shininess: 80,
        });
        var mesh = new THREE.Mesh(geo, mat);
        mesh.userData.handle = tag;
        mesh.userData.baseEmissive = 0.35;
        return mesh;
    }

    function _createTicks(count, color, radius) {
        var ticks = [];
        for (var i = 0; i < count; i++) {
            var geo = new THREE.SphereGeometry(radius, 8, 8);
            var mat = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.4 });
            var m = new THREE.Mesh(geo, mat);
            _scene.add(m);
            ticks.push(m);
        }
        return ticks;
    }

    // ---- Arc geometry builders ----

    function _createAzimuthArc() {
        var pts = [];
        for (var i = 0; i <= 80; i++) {
            var a = (i / 80) * Math.PI * 2;
            pts.push(new THREE.Vector3(
                AZ_RING_RADIUS * Math.sin(a), AZ_RING_Y, AZ_RING_RADIUS * Math.cos(a)
            ));
        }
        var geo = new THREE.BufferGeometry().setFromPoints(pts);
        var mat = new THREE.LineBasicMaterial({ color: COL_AZ, transparent: true, opacity: 0.65 });
        var line = new THREE.Line(geo, mat);
        _scene.add(line);
        return line;
    }

    function _createElevationArc() {
        var pts = _elevationArcPts();
        var geo = new THREE.BufferGeometry().setFromPoints(pts);
        var mat = new THREE.LineBasicMaterial({ color: COL_EL, transparent: true, opacity: 0.65 });
        var line = new THREE.Line(geo, mat);
        _scene.add(line);
        return line;
    }

    function _elevationArcPts() {
        var az = AZIMUTH_PRESETS[_azIdx].angle;
        var r = EL_ARC_RADIUS;
        var pts = [];
        // Sweep from -0.5 rad below horizon to ~80° overhead
        for (var i = 0; i <= 40; i++) {
            var el = -0.5 + (i / 40) * (Math.PI * 0.5 + 0.5);
            pts.push(new THREE.Vector3(
                r * Math.sin(az) * Math.cos(el),
                r * Math.sin(el),
                r * Math.cos(az) * Math.cos(el)
            ));
        }
        return pts;
    }

    function _createDistanceLine() {
        var pts = _distanceLinePts();
        var geo = new THREE.BufferGeometry().setFromPoints(pts);
        var mat = new THREE.LineBasicMaterial({ color: COL_DIST, transparent: true, opacity: 0.6 });
        var line = new THREE.Line(geo, mat);
        _scene.add(line);
        return line;
    }

    function _distanceLinePts() {
        var az = AZIMUTH_PRESETS[_azIdx].angle;
        var el = ELEVATION_PRESETS[_elIdx].angle;
        var dir = new THREE.Vector3(
            Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)
        ).normalize();
        return [dir.clone().multiplyScalar(1.2), dir.clone().multiplyScalar(6.5)];
    }

    // ---- Update all positions ----

    function _updatePositions() {
        var az = AZIMUTH_PRESETS[_azIdx].angle;
        var el = ELEVATION_PRESETS[_elIdx].angle;
        var d  = DISTANCE_PRESETS[_distIdx].dist;
        var camPos = _getCameraPos();

        // Camera indicator
        _cameraIndicator.position.copy(camPos);
        _cameraIndicator.lookAt(new THREE.Vector3(0, 0, 0));

        // Connection line
        var lp = _connectionLine.geometry.attributes.position;
        lp.setXYZ(0, 0, 0, 0);
        lp.setXYZ(1, camPos.x, camPos.y, camPos.z);
        lp.needsUpdate = true;

        // ---- HANDLE POSITIONS (each on its own arc, clearly separated) ----

        // Azimuth handle: on horizontal ring at y=AZ_RING_Y
        _azHandle.position.set(
            AZ_RING_RADIUS * Math.sin(az),
            AZ_RING_Y,
            AZ_RING_RADIUS * Math.cos(az)
        );

        // Elevation handle: on the vertical arc at fixed radius EL_ARC_RADIUS
        _elHandle.position.set(
            EL_ARC_RADIUS * Math.sin(az) * Math.cos(el),
            EL_ARC_RADIUS * Math.sin(el),
            EL_ARC_RADIUS * Math.cos(az) * Math.cos(el)
        );

        // Distance handle: along the camera direction ray, at the actual distance d
        // (this is distinct from el handle because el is at EL_ARC_RADIUS, dist at d)
        var dirVec = new THREE.Vector3(
            Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)
        ).normalize();
        _distHandle.position.copy(dirVec.clone().multiplyScalar(d));

        // ---- Update arcs ----
        _elArc.geometry.dispose();
        _elArc.geometry = new THREE.BufferGeometry().setFromPoints(_elevationArcPts());

        _distArc.geometry.dispose();
        _distArc.geometry = new THREE.BufferGeometry().setFromPoints(_distanceLinePts());

        // ---- Tick marks ----
        for (var i = 0; i < AZIMUTH_PRESETS.length; i++) {
            var a = AZIMUTH_PRESETS[i].angle;
            _azTicks[i].position.set(
                AZ_RING_RADIUS * Math.sin(a), AZ_RING_Y, AZ_RING_RADIUS * Math.cos(a)
            );
            _azTicks[i].material.opacity = (i === _azIdx) ? 1.0 : 0.3;
            _azTicks[i].scale.setScalar((i === _azIdx) ? 1.6 : 1.0);
        }

        for (var j = 0; j < ELEVATION_PRESETS.length; j++) {
            var e = ELEVATION_PRESETS[j].angle;
            _elTicks[j].position.set(
                EL_ARC_RADIUS * Math.sin(az) * Math.cos(e),
                EL_ARC_RADIUS * Math.sin(e),
                EL_ARC_RADIUS * Math.cos(az) * Math.cos(e)
            );
            _elTicks[j].material.opacity = (j === _elIdx) ? 1.0 : 0.3;
            _elTicks[j].scale.setScalar((j === _elIdx) ? 1.6 : 1.0);
        }

        for (var k = 0; k < DISTANCE_PRESETS.length; k++) {
            var dd = DISTANCE_PRESETS[k].dist;
            _distTicks[k].position.copy(dirVec.clone().multiplyScalar(dd));
            _distTicks[k].material.opacity = (k === _distIdx) ? 1.0 : 0.3;
            _distTicks[k].scale.setScalar((k === _distIdx) ? 1.6 : 1.0);
        }
    }

    // ---- Rendering ----

    function _animate() {
        _animId = requestAnimationFrame(_animate);
        if (_subjectMesh) _subjectMesh.rotation.y += 0.003;
        if (_renderer && _scene && _camera) _renderer.render(_scene, _camera);
    }

    // ---- Mouse / pointer interaction ----

    function _getCanvasMouse(e) {
        var rect = _renderer.domElement.getBoundingClientRect();
        _mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        _mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    }

    function _onPointerDown(e) {
        if (!_renderer) return;
        _getCanvasMouse(e);
        _raycaster.setFromCamera(_mouse, _camera);

        // Test all three handles — pick closest
        var hits = _raycaster.intersectObjects([_azHandle, _elHandle, _distHandle]);
        if (hits.length > 0) {
            _dragging = hits[0].object.userData.handle;
            _renderer.domElement.style.cursor = "grabbing";
            e.preventDefault();
            e.stopPropagation();
        }
    }

    function _onPointerMove(e) {
        if (!_renderer) return;
        _getCanvasMouse(e);
        _raycaster.setFromCamera(_mouse, _camera);

        if (_dragging) {
            e.preventDefault();
            _handleDrag();
            return;
        }

        // Hover detection
        var hits = _raycaster.intersectObjects([_azHandle, _elHandle, _distHandle]);
        var newHover = hits.length > 0 ? hits[0].object.userData.handle : null;
        if (newHover !== _hovered) {
            // Reset previous
            if (_hovered) {
                var prev = { az: _azHandle, el: _elHandle, dist: _distHandle }[_hovered];
                if (prev) prev.material.emissiveIntensity = prev.userData.baseEmissive;
            }
            _hovered = newHover;
            if (_hovered) {
                var curr = { az: _azHandle, el: _elHandle, dist: _distHandle }[_hovered];
                if (curr) curr.material.emissiveIntensity = 0.7;
            }
            _renderer.domElement.style.cursor = _hovered ? "grab" : "default";
        }
    }

    function _handleDrag() {
        if (_dragging === "az") {
            // Intersect with horizontal plane at AZ_RING_Y
            var plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -AZ_RING_Y);
            var pt = new THREE.Vector3();
            if (_raycaster.ray.intersectPlane(plane, pt)) {
                var angle = Math.atan2(pt.x, pt.z);
                if (angle < 0) angle += Math.PI * 2;
                var newIdx = _snapToNearest(angle, AZIMUTH_PRESETS, "angle");
                if (newIdx !== _azIdx) { _azIdx = newIdx; _updatePositions(); _fireChange(); }
            }
        } else if (_dragging === "el") {
            // Intersect with vertical plane containing origin and perpendicular to the
            // azimuth direction (the plane the elevation arc lives in)
            var az = AZIMUTH_PRESETS[_azIdx].angle;
            // Normal perpendicular to the azimuth-elevation plane
            var planeNormal = new THREE.Vector3(-Math.cos(az), 0, Math.sin(az)).normalize();
            var plane2 = new THREE.Plane(planeNormal, 0);
            var pt2 = new THREE.Vector3();
            if (_raycaster.ray.intersectPlane(plane2, pt2)) {
                // Project pt2 onto elevation arc: compute angle from horizontal
                var horizDist = Math.sqrt(pt2.x * pt2.x + pt2.z * pt2.z);
                var elAngle = Math.atan2(pt2.y, horizDist);
                var newIdx = _snapToNearest(elAngle, ELEVATION_PRESETS, "angle");
                if (newIdx !== _elIdx) { _elIdx = newIdx; _updatePositions(); _fireChange(); }
            }
        } else if (_dragging === "dist") {
            // Project mouse ray onto the camera direction line (closest-point method)
            // Line 1: P(s) = s * u         (from origin along camera direction)
            // Line 2: Q(t) = Q0 + t * v    (mouse ray)
            // w = P0 - Q0 = (0,0,0) - ray.origin = -ray.origin
            var az2 = AZIMUTH_PRESETS[_azIdx].angle;
            var el2 = ELEVATION_PRESETS[_elIdx].angle;
            var u = new THREE.Vector3(
                Math.sin(az2) * Math.cos(el2), Math.sin(el2), Math.cos(az2) * Math.cos(el2)
            ).normalize();
            var v = _raycaster.ray.direction.clone().normalize();
            var w = _raycaster.ray.origin.clone().negate(); // w = -ray.origin

            var a = u.dot(u);       // 1
            var b = u.dot(v);
            var c = v.dot(v);       // 1
            var dd = u.dot(w);
            var ee = v.dot(w);
            var denom = a * c - b * b;

            if (Math.abs(denom) > 0.001) {
                var sc = (b * ee - c * dd) / denom;
                sc = Math.max(1.5, Math.min(7.0, sc));
                var newIdx = _snapToNearest(sc, DISTANCE_PRESETS, "dist");
                if (newIdx !== _distIdx) { _distIdx = newIdx; _updatePositions(); _fireChange(); }
            }
        }
    }

    function _onPointerUp() {
        if (_dragging) {
            _dragging = null;
            if (_renderer) _renderer.domElement.style.cursor = _hovered ? "grab" : "default";
        }
    }

    function _fireChange() {
        if (_callbacks.onChange) {
            _callbacks.onChange({
                prompt: _getPrompt(),
                label: _getStatusLabel(),
                azimuth: AZIMUTH_PRESETS[_azIdx],
                elevation: ELEVATION_PRESETS[_elIdx],
                distance: DISTANCE_PRESETS[_distIdx],
            });
        }
    }

    // ---- Public API ----

    var _resizeObserver = null;

    function init(containerEl, callbacks) {
        _container = containerEl;
        _callbacks = callbacks || {};
        _azIdx = 0; _elIdx = 1; _distIdx = 1;

        var w = containerEl.clientWidth || 400;
        var h = Math.max(250, Math.min(350, w * 0.65));

        _renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
        _renderer.setSize(w, h);
        _renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        _renderer.setClearColor(0x0f172a, 1);
        containerEl.appendChild(_renderer.domElement);
        _renderer.domElement.style.borderRadius = "0.5rem";
        _renderer.domElement.style.display = "block";

        _buildScene();
        _camera.aspect = w / h;
        _camera.updateProjectionMatrix();
        _updatePositions();

        _renderer.domElement.addEventListener("pointerdown", _onPointerDown);
        window.addEventListener("pointermove", _onPointerMove);
        window.addEventListener("pointerup", _onPointerUp);

        _resizeObserver = new ResizeObserver(function (entries) {
            var entry = entries[0];
            if (!entry) return;
            var cw = entry.contentRect.width;
            if (cw < 100 || !_renderer) return;
            var ch = Math.max(250, Math.min(350, cw * 0.65));
            _renderer.setSize(cw, ch);
            _camera.aspect = cw / ch;
            _camera.updateProjectionMatrix();
        });
        _resizeObserver.observe(containerEl);

        _animate();
        _fireChange();
    }

    function destroy() {
        if (_animId) { cancelAnimationFrame(_animId); _animId = null; }
        if (_resizeObserver) { _resizeObserver.disconnect(); _resizeObserver = null; }
        if (_renderer) {
            _renderer.domElement.removeEventListener("pointerdown", _onPointerDown);
            window.removeEventListener("pointermove", _onPointerMove);
            window.removeEventListener("pointerup", _onPointerUp);
            _renderer.dispose();
            if (_renderer.domElement.parentNode) {
                _renderer.domElement.parentNode.removeChild(_renderer.domElement);
            }
        }
        if (_scene) {
            _scene.traverse(function (obj) {
                if (obj.geometry) obj.geometry.dispose();
                if (obj.material) {
                    if (Array.isArray(obj.material)) obj.material.forEach(function (m) { m.dispose(); });
                    else obj.material.dispose();
                }
            });
        }
        _scene = null; _camera = null; _renderer = null;
        _dragging = null; _hovered = null;
    }

    function reset() {
        _azIdx = 0; _elIdx = 1; _distIdx = 1;
        _updatePositions();
        _fireChange();
    }

    return {
        init: init,
        destroy: destroy,
        reset: reset,
        getPrompt: function () { return _getPrompt(); },
        getStatus: function () { return _getStatusLabel(); },
        getIndices: function () { return { az: _azIdx, el: _elIdx, dist: _distIdx }; },
        AZIMUTH_PRESETS: AZIMUTH_PRESETS,
        ELEVATION_PRESETS: ELEVATION_PRESETS,
        DISTANCE_PRESETS: DISTANCE_PRESETS,
    };
})();
