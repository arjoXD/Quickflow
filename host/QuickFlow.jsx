
/*
  QuickFlow.jsx

  - No layer selected          -> full comp size (W/H), on top, full comp duration.
  - Click (layers selected)    -> ONE comp-sized adjustment layer covering the selected layers'
                                  duration (earliest in -> latest out), placed above selection.
  - Shift + click              -> one comp-sized adjustment layer PER selected layer, each matching
                                  that layer's in/out duration, placed above each layer.

  Both "Adjustment" and "Solid" buttons always create full comp-sized layers (comp.width x comp.height).

  Second button "Solid" makes a comp-sized solid layer with a Tint effect
  matching the selected layer(s) timing/span (placed above the selection).

  Third button "Precomp" (Move all attributes, trim comp to layer span, don't open):
    Click        -> pre-compose each selected layer on its own
    Shift+click  -> pre-compose all selected layers together into one comp

  "Null" works like the Solid / Adjustment buttons (click = one null for all selected,
  Shift+click = one null per layer) and automatically parents the selected layers to it.
  Anchor grid (3x3) moves the anchor point of the selected layers to a corner / edge /
  center of the layer without moving the layer visually.

  Ease: Easy Ease (F9) on selected keyframes (or all keyframes of the selected
  properties / layers if no keyframes are selected).
  "Split" runs AE's own Split Layer (Ctrl+Shift+D) at the current time.
  "Sequence" places the selected layers one after another (Shift+click: asks for a gap/overlap in frames).

  "Paste Image" takes an image from the clipboard (copied from a browser, screenshot tool,
  Photoshop, or a file copied in Explorer/Finder) and drops it into the active comp as a layer.
  Click: original size (shrinks to fit if bigger than the comp). Shift+click: scale to fit comp.
  Needs a system call, so enable: Preferences > Scripting & Expressions >
  "Allow Scripts to Write Files and Access Network". (Windows: PowerShell. Mac: best effort.)

  "Fill" scales each selected layer (uniformly) so it covers the whole comp, centered.
  "Motion Tile" applies Motion Tile (Output W/H 400, Mirror Edges on) to selected layers.

  "Fit" fits keyframes (e.g. from an animation preset) to the layer: first keyframe at the
  layer's start, last keyframe at its end, the ones in between re-timed automatically.
  Uses the keyframed properties you selected, or all keyframed properties of the selected layers.

  WORK TIMER (own "Timer" tab): counts how long you work on each project.
    - Simple tab: big clock + Start/Pause. "Projects..." opens the full list.
    - Start / Pause. Runs in the background and survives closing the panel.
    - Time is stored per project file in  Documents/QuickFlow/quickflow_data.json
      (totals, every session, notes, daily goal). Progress is written every 15 s,
      so even if AE crashes at most ~15 s are lost (recovered on next launch).
    - UNSAVED project: time is tracked under "Untitled (unsaved)" and is moved to the
      real file automatically right after you Save / Save As. If that did not happen
      (e.g. AE closed first) use Projects > "Merge here" later.
    - Countdown...: normal timer, beeps (3x) + message when done. "Save this time" keeps favorites.
    - Save & Quit...: type minutes; when time is up it stops the timer, saves the project
      (unsaved ones go to Documents/QuickFlow), asks "Are you sure?" and closes After Effects.
    - +/- Time: fix the total by hand.
    - Projects... > Settings: daily goal, break reminder, hourly rate (earnings), estimate (% done).
    - Projects... > Stats: last 7 days, today by project, averages. Delete a wrong session too.
    - Projects list: every tracked project + its latest sessions, Export CSV.
    - Needs: Preferences > Scripting & Expressions > "Allow Scripts to Write Files and Access Network".

  Label colors: Adjustment = Lavender, Solid = Red, Null = Aqua (change LABEL_* at the top).

  CEP extension host script. The UI lives in ../index.html (js/main.js) and calls QuickFlowAPI below.
*/

(function QuickFlowHost() {

    // Label color indexes (AE default labels: 1 Red, 2 Yellow, 3 Aqua, 4 Pink, 5 Lavender,
    // 6 Peach, 7 Sea Foam, 8 Blue, 9 Green, 10 Purple, 11 Orange, 12 Brown ...)
    var LABEL_ADJ   = 5;  // Adjustment layer: Lavender
    var LABEL_SOLID = 1;  // Solid: Red
    var LABEL_NULL  = 3;  // Null: Aqua

    // Transform a point from a layer's space up into comp space (2D, follows parents)
    function layerToComp(L, pt) {
        var s = L.property("Scale").value;
        var r = L.property("Rotation").value * Math.PI / 180;
        var p = L.property("Position").value;
        var a = L.property("Anchor Point").value;
        var x = (pt[0] - a[0]) * s[0] / 100;
        var y = (pt[1] - a[1]) * s[1] / 100;
        var rx = x * Math.cos(r) - y * Math.sin(r) + p[0];
        var ry = x * Math.sin(r) + y * Math.cos(r) + p[1];
        if (L.parent) return layerToComp(L.parent, [rx, ry]);
        return [rx, ry];
    }

    function getRect(L, t) {
        // sourceRectAtTime can return nothing when the time is outside the layer,
        // so clamp the time into the layer's visible range first
        try {
            var fd = L.containingComp.frameDuration;
            var tt = Math.max(L.inPoint, Math.min(t, L.outPoint - fd));
            var r = L.sourceRectAtTime(tt, false);
            if (r && r.width > 0 && r.height > 0) return r;
        } catch (e) {}
        // Fallback: the layer's full source size (footage, solids, precomps, nulls)
        try {
            if (L.width > 0 && L.height > 0) {
                return { left: 0, top: 0, width: L.width, height: L.height };
            }
        } catch (e2) {}
        return null;
    }

    // mode "adj"  -> adjustment layer
    // mode "tint" -> normal solid layer with a Tint effect
    function makeAdj(comp, w, h, mode) {
        var isAdj = (mode !== "tint");
        var adj = comp.layers.addSolid([1, 1, 1], isAdj ? "Adjustment Layer" : "Solid", Math.max(1, Math.round(w)), Math.max(1, Math.round(h)), comp.pixelAspect, comp.duration);
        if (isAdj) {
            adj.adjustmentLayer = true;
        } else {
            adj.property("Effects").addProperty("ADBE Tint");
        }
        adj.label = isAdj ? LABEL_ADJ : LABEL_SOLID;
        adj.startTime = 0;
        return adj;
    }

    // One adjustment / solid layer matching one layer (always comp-sized W/H)
    function adjForLayer(comp, L, mode) {
        var adj = makeAdj(comp, comp.width, comp.height, mode);
        adj.inPoint = L.inPoint;
        adj.outPoint = L.outPoint;
        adj.property("Anchor Point").setValue([comp.width / 2, comp.height / 2]);
        adj.property("Position").setValue([comp.width / 2, comp.height / 2]);
        adj.property("Scale").setValue([100, 100]);
        adj.property("Rotation").setValue(0);
        adj.moveBefore(L);
        return adj;
    }

    // One adjustment / solid layer covering all given layers (always comp-sized W/H)
    function adjForAll(comp, layers, mode) {
        var inP = 1e9, outP = -1e9, top = null;
        for (var i = 0; i < layers.length; i++) {
            var lyr = layers[i];
            if (lyr.inPoint < inP) inP = lyr.inPoint;
            if (lyr.outPoint > outP) outP = lyr.outPoint;
            if (!top || lyr.index < top.index) top = lyr;
        }
        if (inP >= outP) return null;
        var adj = makeAdj(comp, comp.width, comp.height, mode);
        adj.inPoint = inP;
        adj.outPoint = outP;
        adj.property("Anchor Point").setValue([comp.width / 2, comp.height / 2]);
        adj.property("Position").setValue([comp.width / 2, comp.height / 2]);
        adj.property("Scale").setValue([100, 100]);
        adj.property("Rotation").setValue(0);
        if (top) adj.moveBefore(top);
        return adj;
    }

    function addAdj(mode) {
        var comp = app.project.activeItem;
        if (!(comp instanceof CompItem)) {
            alert("Please select or open a composition first.");
            return;
        }

        var shift = ($.global.__QF_shift === true);

        app.beginUndoGroup(mode === "tint" ? "Add Solid" : "Add Adjustment Layer");

        var sel = [];
        for (var i = 0; i < comp.selectedLayers.length; i++) sel.push(comp.selectedLayers[i]);

        var newLayers = [];

        if (sel.length === 0) {
            var full = makeAdj(comp, comp.width, comp.height, mode);
            full.moveToBeginning();
            newLayers.push(full);
        } else if (shift || sel.length === 1) {
            for (var s = 0; s < sel.length; s++) {
                var a = adjForLayer(comp, sel[s], mode);
                if (a) newLayers.push(a);
            }
        } else {
            var one = adjForAll(comp, sel, mode);
            if (one) newLayers.push(one);
        }

        if (sel.length > 0 && newLayers.length === 0) {
            alert("Selected layer(s) have no visible size (camera, light, empty null...).");
        }

        for (var k = 0; k < comp.layers.length; k++) comp.layer(k + 1).selected = false;
        for (var n = 0; n < newLayers.length; n++) newLayers[n].selected = true;

        app.endUndoGroup();
    }


    // ---------- Precomp ----------

    function uniqueCompName(base) {
        var n = 1;
        while (true) {
            var name = base + " " + n;
            var exists = false;
            for (var i = 1; i <= app.project.numItems; i++) {
                var it = app.project.item(i);
                if (it instanceof CompItem && it.name === name) { exists = true; break; }
            }
            if (!exists) return name;
            n++;
        }
    }

    // Pre-compose the given layer indices (Move all attributes, trim to layer span, don't open)
    function precomposeLayers(comp, layers, base) {
        var fd = comp.frameDuration || (1 / 30);
        var indices = [];
        var inP = 1e9, outP = -1e9;
        for (var i = 0; i < layers.length; i++) {
            indices.push(layers[i].index);
            if (layers[i].inPoint < inP) inP = layers[i].inPoint;
            if (layers[i].outPoint > outP) outP = layers[i].outPoint;
        }
        indices.sort(function (a, b) { return a - b; });

        // Snap span to exact frame boundaries so frame 0 is never fractional/black
        inP = Math.floor(inP / fd + 1e-5) * fd;
        outP = Math.ceil(outP / fd - 1e-5) * fd;
        if (outP <= inP) outP = inP + fd;

        var newComp = comp.layers.precompose(indices, uniqueCompName(base), true);

        // Find the new pre-comp layer in the parent comp
        var pl = null;
        for (var j = 1; j <= comp.numLayers; j++) {
            if (comp.layer(j).source === newComp) { pl = comp.layer(j); break; }
        }

        // Trim the new comp to the exact layer span without shifting frame 0 into black
        var span = outP - inP;
        if (pl && span > 0) {
            if (newComp.duration > span + fd * 0.5 || Math.abs(inP) > fd * 0.25) {
                for (var k = 1; k <= newComp.numLayers; k++) {
                    var innerLyr = newComp.layer(k);
                    var origIn = innerLyr.inPoint;
                    innerLyr.startTime -= inP;
                    // Guard against sub-frame float drift making frame 0 inactive (black)
                    if (origIn <= inP + fd * 0.5 && innerLyr.inPoint > 0 && innerLyr.inPoint < fd * 0.5) {
                        innerLyr.startTime -= innerLyr.inPoint;
                    }
                }
                newComp.duration = Math.max(fd, span);
                pl.startTime = inP;
                pl.inPoint = inP;
                pl.outPoint = outP;
            }
        }
        return pl;
    }

    function addPrecomp() {
        var comp = app.project.activeItem;
        if (!(comp instanceof CompItem)) {
            alert("Please select or open a composition first.");
            return;
        }
        var shift = ($.global.__QF_shift === true);

        var sel = [];
        for (var i = 0; i < comp.selectedLayers.length; i++) {
            var L = comp.selectedLayers[i];
            if (L instanceof CameraLayer || L instanceof LightLayer) continue; // can't be pre-composed
            sel.push(L);
        }
        if (sel.length === 0) {
            alert("Select at least one layer to pre-compose.");
            return;
        }

        app.beginUndoGroup("Precomp");
        var result = [];
        try {
            if (shift && sel.length > 1) {
                // All selected layers -> one precomp
                var p = precomposeLayers(comp, sel, "Pre-comp");
                if (p) result.push(p);
            } else {
                // Each layer on its own (indices stay stable: 1 layer -> 1 precomp layer)
                var idx = [];
                for (var s = 0; s < sel.length; s++) idx.push(sel[s].index);
                idx.sort(function (a, b) { return a - b; });
                for (var n = 0; n < idx.length; n++) {
                    var layer = comp.layer(idx[n]);
                    var q = precomposeLayers(comp, [layer], layer.name + " Comp");
                    if (q) result.push(q);
                }
            }
        } catch (e) {
            alert("Precomp failed: " + e.toString());
        }

        for (var k = 1; k <= comp.numLayers; k++) comp.layer(k).selected = false;
        for (var r = 0; r < result.length; r++) result[r].selected = true;
        app.endUndoGroup();
    }


    // ---------- Fill to comp ----------

    function fillToComp() {
        var comp = app.project.activeItem;
        if (!(comp instanceof CompItem)) {
            alert("Please select or open a composition first.");
            return;
        }
        var sel = comp.selectedLayers;
        if (sel.length === 0) {
            alert("Select at least one layer to fill the comp.");
            return;
        }

        app.beginUndoGroup("Fill to Comp");
        var skipped = 0;
        for (var i = 0; i < sel.length; i++) {
            var L = sel[i];
            var rect = getRect(L, comp.time);
            if (!rect || L.parent) { skipped++; continue; }

            try {
                var rot = L.property("Rotation").value;
                var rad = rot * Math.PI / 180;
                var cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
                // Size of the rotated layer's bounding box at 100% scale
                var bw = rect.width * cos + rect.height * sin;
                var bh = rect.width * sin + rect.height * cos;
                var sc = Math.max(comp.width / bw, comp.height / bh) * 100;

                var anc = L.property("Anchor Point").value;
                var cx = rect.left + rect.width / 2;
                var cy = rect.top + rect.height / 2;
                var dx = (cx - anc[0]) * sc / 100;
                var dy = (cy - anc[1]) * sc / 100;
                var r = rad;
                var rx = dx * Math.cos(r) - dy * Math.sin(r);
                var ry = dx * Math.sin(r) + dy * Math.cos(r);

                var is3D = L.threeDLayer;
                L.property("Scale").setValue(is3D ? [sc, sc, sc] : [sc, sc]);
                var pos = L.property("Position").value;
                var newPos = [comp.width / 2 - rx, comp.height / 2 - ry];
                L.property("Position").setValue(is3D ? [newPos[0], newPos[1], pos[2]] : newPos);
            } catch (e) {
                skipped++; // e.g. animated properties
            }
        }
        app.endUndoGroup();

        if (skipped > 0) {
            alert(skipped + " layer(s) skipped (parented, animated Scale/Position, or no visible size).");
        }
    }

    // ---------- Motion Tile ----------

    function setEffectProp(eff, names, value) {
        for (var i = 0; i < names.length; i++) {
            try {
                var prop = eff.property(names[i]);
                if (prop) { prop.setValue(value); return true; }
            } catch (e) {}
        }
        return false;
    }

    function addMotionTile() {
        var comp = app.project.activeItem;
        if (!(comp instanceof CompItem)) {
            alert("Please select or open a composition first.");
            return;
        }
        var sel = comp.selectedLayers;
        if (sel.length === 0) {
            alert("Select at least one layer to add Motion Tile.");
            return;
        }

        app.beginUndoGroup("Motion Tile");
        for (var i = 0; i < sel.length; i++) {
            var L = sel[i];
            if (L instanceof CameraLayer || L instanceof LightLayer) continue;
            try {
                var eff = L.property("Effects").addProperty("ADBE Tile");
                // Settings like the reference: Tile W/H 100, Output W/H 400, Mirror Edges on, Phase 0
                setEffectProp(eff, ["Tile Width", "ADBE Tile-0002"], 100);
                setEffectProp(eff, ["Tile Height", "ADBE Tile-0003"], 100);
                setEffectProp(eff, ["Output Width", "ADBE Tile-0004"], 400);
                setEffectProp(eff, ["Output Height", "ADBE Tile-0005"], 400);
                setEffectProp(eff, ["Mirror Edges", "ADBE Tile-0006"], 1);
                setEffectProp(eff, ["Phase", "ADBE Tile-0007"], 0);
                setEffectProp(eff, ["Horizontal Phase Shift", "ADBE Tile-0008"], 0);
            } catch (e) {
                alert("Could not add Motion Tile to " + L.name + ": " + e.toString());
            }
        }
        app.endUndoGroup();
    }

    // ---------- Keyframe: fit keyframes to the layer ----------
    // First keyframe -> start of the layer, last keyframe -> end of the layer,
    // everything in between is re-timed proportionally (easing/tangents are kept).

    function collectKeyed(group, out) {
        for (var i = 1; i <= group.numProperties; i++) {
            var p = group.property(i);
            if (p.propertyType === PropertyType.PROPERTY) {
                if (p.numKeys > 0) out.push(p);
            } else {
                collectKeyed(p, out);
            }
        }
    }

    function scaleEase(arr, f) {
        var res = [];
        for (var i = 0; i < arr.length; i++) {
            var spd = (typeof arr[i].speed === "number" && !isNaN(arr[i].speed)) ? arr[i].speed * f : 0;
            var infl = (typeof arr[i].influence === "number" && !isNaN(arr[i].influence)) ? arr[i].influence : 33.3333;
            res.push(new KeyframeEase(spd, Math.max(0.1, Math.min(100, infl))));
        }
        return res;
    }

    function retimeProp(p, t0, oldSpan, newStart, newSpan, fd, onlyKeys) {
        var n = p.numKeys;
        if (n === 0) return;
        var f = oldSpan / newSpan; // speed factor
        var keys = [], k;
        var targetIndices = [];

        if (onlyKeys && onlyKeys.length >= 2) {
            for (k = 0; k < onlyKeys.length; k++) targetIndices.push(onlyKeys[k]);
            targetIndices.sort(function (a, b) { return a - b; });
        } else {
            for (k = 1; k <= n; k++) targetIndices.push(k);
        }

        for (k = 0; k < targetIndices.length; k++) {
            var ki = targetIndices[k];
            var d = { origIdx: ki, t: p.keyTime(ki), v: p.keyValue(ki) };
            d.inI = p.keyInInterpolationType(ki);
            d.outI = p.keyOutInterpolationType(ki);
            try { d.inE = p.keyInTemporalEase(ki); d.outE = p.keyOutTemporalEase(ki); } catch (e) {}
            try { d.tc = p.keyTemporalContinuous(ki); d.ta = p.keyTemporalAutoBezier(ki); } catch (e) {}
            if (p.isSpatial) {
                try {
                    d.inT = p.keyInSpatialTangent(ki); d.outT = p.keyOutSpatialTangent(ki);
                    d.sc = p.keySpatialContinuous(ki); d.sa = p.keySpatialAutoBezier(ki);
                    d.rov = p.keyRoving(ki);
                } catch (e) {}
            }
            keys.push(d);
        }

        for (k = targetIndices.length - 1; k >= 0; k--) {
            p.removeKey(targetIndices[k]);
        }

        var prevNt = -1e9;
        var newTimes = [];
        for (k = 0; k < keys.length; k++) {
            var nt = newStart + (keys[k].t - t0) / oldSpan * newSpan;
            if (fd > 0) {
                nt = Math.round(nt / fd) * fd;
                // Avoid collapsing distinct keyframes onto the exact same frame when space allows
                if (k > 0 && nt <= prevNt && prevNt + fd <= newStart + newSpan + fd * 0.5) {
                    nt = prevNt + fd;
                }
            }
            prevNt = nt;
            newTimes.push(nt);
            p.setValueAtTime(nt, keys[k].v);
        }

        for (k = 0; k < keys.length; k++) {
            var idx = p.nearestKeyIndex(newTimes[k]);
            var kd = keys[k];
            var isTemporalBezier = (kd.inI === KeyframeInterpolationType.BEZIER || kd.outI === KeyframeInterpolationType.BEZIER);

            if (isTemporalBezier && kd.inE && kd.outE) {
                try {
                    p.setTemporalEaseAtKey(idx, scaleEase(kd.inE, f), scaleEase(kd.outE, f));
                } catch (e1) {}
            }

            try {
                p.setInterpolationTypeAtKey(idx, kd.inI, kd.outI);
            } catch (e2) {}

            if (isTemporalBezier) {
                if (kd.tc !== undefined) {
                    try { p.setTemporalContinuousAtKey(idx, kd.tc); } catch (e3) {}
                }
                if (kd.ta !== undefined) {
                    try { p.setTemporalAutoBezierAtKey(idx, kd.ta); } catch (e4) {}
                }
            } else {
                try { p.setTemporalAutoBezierAtKey(idx, false); } catch (e4b) {}
            }

            if (p.isSpatial) {
                if (kd.sa !== undefined) {
                    try { p.setSpatialAutoBezierAtKey(idx, kd.sa); } catch (e5) {}
                }
                if (kd.sc !== undefined) {
                    try { p.setSpatialContinuousAtKey(idx, kd.sc); } catch (e6) {}
                }
                if (kd.inT && kd.outT) {
                    try { p.setSpatialTangentsAtKey(idx, kd.inT, kd.outT); } catch (e7) {}
                }
            }
        }
        for (k = 0; k < keys.length; k++) {
            if (keys[k].rov) {
                try { p.setRovingAtKey(p.nearestKeyIndex(newTimes[k]), true); } catch (e) {}
            }
        }
    }

    function fitKeyframes() {
        var comp = app.project.activeItem;
        if (!(comp instanceof CompItem)) {
            alert("Please select or open a composition first.");
            return;
        }
        var fd = comp.frameDuration || (1 / 30);

        // Group the keyframed properties by layer
        var groups = {}; // layer index -> {layer, items: [{prop, selKeys}]}
        function addTo(layer, prop, selKeys) {
            if (!groups[layer.index]) groups[layer.index] = { layer: layer, items: [] };
            // Avoid duplicate property entries
            for (var x = 0; x < groups[layer.index].items.length; x++) {
                if (groups[layer.index].items[x].prop === prop) return;
            }
            groups[layer.index].items.push({ prop: prop, selKeys: selKeys || null });
        }

        // Selected properties with keyframes take priority (and respect selectedKeys if >= 2)
        var sp = comp.selectedProperties, i;
        for (i = 0; i < sp.length; i++) {
            if (sp[i].propertyType === PropertyType.PROPERTY && sp[i].numKeys > 0) {
                var lyr = sp[i].propertyGroup(sp[i].propertyDepth);
                var sk = (sp[i].selectedKeys && sp[i].selectedKeys.length >= 2) ? sp[i].selectedKeys : null;
                addTo(lyr, sp[i], sk);
            }
        }
        // Otherwise: every keyframed property on the selected layers
        var any = false;
        for (var key in groups) { any = true; break; }
        if (!any) {
            var sl = comp.selectedLayers;
            for (i = 0; i < sl.length; i++) {
                var list = [];
                collectKeyed(sl[i], list);
                for (var j = 0; j < list.length; j++) addTo(sl[i], list[j], null);
            }
        }

        any = false;
        for (var key2 in groups) { any = true; break; }
        if (!any) {
            alert("No keyframes found. Select a layer that has keyframes (e.g. after applying a preset).");
            return;
        }

        app.beginUndoGroup("Fit Keyframes to Layer");
        var fixed = 0, skipped = 0;
        for (var gi in groups) {
            var g = groups[gi], L = g.layer;
            var startT = Math.round(L.inPoint / fd) * fd;
            var endT = Math.round((L.outPoint - fd) / fd) * fd;
            if (endT <= startT) endT = startT + fd;
            var newSpan = endT - startT;

            // First / last keyframe time across all these properties
            var minT = 1e9, maxT = -1e9, pi;
            for (pi = 0; pi < g.items.length; pi++) {
                var it = g.items[pi], pr = it.prop;
                if (it.selKeys && it.selKeys.length >= 2) {
                    for (var s = 0; s < it.selKeys.length; s++) {
                        var kt = pr.keyTime(it.selKeys[s]);
                        if (kt < minT) minT = kt;
                        if (kt > maxT) maxT = kt;
                    }
                } else {
                    var a1 = pr.keyTime(1), a2 = pr.keyTime(pr.numKeys);
                    if (a1 < minT) minT = a1;
                    if (a2 > maxT) maxT = a2;
                }
            }
            var oldSpan = maxT - minT;

            if (oldSpan <= 0 || newSpan <= 0) { skipped++; continue; }

            for (pi = 0; pi < g.items.length; pi++) {
                try {
                    retimeProp(g.items[pi].prop, minT, oldSpan, startT, newSpan, fd, g.items[pi].selKeys);
                } catch (e) {
                    skipped++;
                }
            }
            fixed++;
        }
        app.endUndoGroup();

        if (skipped > 0 && fixed === 0) {
            alert(skipped + " layer/property item(s) skipped (a single keyframe has no length to stretch, or an error occurred).");
        }
    }

    // ---------- Null (auto-parent) ----------

    function addNullLayer() {
        var comp = app.project.activeItem;
        if (!(comp instanceof CompItem)) {
            alert("Please select or open a composition first.");
            return;
        }
        var shift = ($.global.__QF_shift === true);

        var sel = [], i;
        for (i = 0; i < comp.selectedLayers.length; i++) sel.push(comp.selectedLayers[i]);

        app.beginUndoGroup("Add Null");

        function newNull(inP, outP, center, above) {
            var n = comp.layers.addNull(comp.duration);
            n.name = "Null";
            n.label = LABEL_NULL;
            n.startTime = 0;
            n.inPoint = inP;
            n.outPoint = outP;
            n.property("Position").setValue(center);
            if (above) n.moveBefore(above); else n.moveToBeginning();
            return n;
        }

        // Bounds of a layer in comp space: [minX, minY, maxX, maxY]
        function boundsOf(L) {
            try {
                var r = getRect(L, comp.time);
                if (r) {
                    var pts = [[r.left, r.top], [r.left + r.width, r.top], [r.left, r.top + r.height], [r.left + r.width, r.top + r.height]];
                    var b = [1e9, 1e9, -1e9, -1e9];
                    for (var c = 0; c < 4; c++) {
                        var q = layerToComp(L, pts[c]);
                        b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]);
                        b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]);
                    }
                    return b;
                }
            } catch (e) {}
            try {
                var pv = L.property("Position").value;
                return [pv[0], pv[1], pv[0], pv[1]];
            } catch (e2) {}
            return [comp.width / 2, comp.height / 2, comp.width / 2, comp.height / 2];
        }

        var created = [];

        if (sel.length === 0) {
            created.push(newNull(0, comp.duration, [comp.width / 2, comp.height / 2], null));
        } else {
            // Layers whose parent is also selected keep their hierarchy (not re-parented)
            var skip = [];
            for (i = 0; i < sel.length; i++) {
                var hasSelParent = false;
                if (sel[i].parent) {
                    for (var j = 0; j < sel.length; j++) {
                        if (sel[j].index === sel[i].parent.index) { hasSelParent = true; break; }
                    }
                }
                skip.push(hasSelParent);
            }

            if (shift || sel.length === 1) {
                // One null per layer
                for (i = 0; i < sel.length; i++) {
                    var b1 = boundsOf(sel[i]);
                    var n1 = newNull(sel[i].inPoint, sel[i].outPoint, [(b1[0] + b1[2]) / 2, (b1[1] + b1[3]) / 2], sel[i]);
                    if (!skip[i]) { try { sel[i].parent = n1; } catch (e) {} }
                    created.push(n1);
                }
            } else {
                // One null for all selected layers
                var mn = [1e9, 1e9], mx = [-1e9, -1e9];
                var inP = 1e9, outP = -1e9, top = null;
                for (i = 0; i < sel.length; i++) {
                    var b = boundsOf(sel[i]);
                    mn[0] = Math.min(mn[0], b[0]); mn[1] = Math.min(mn[1], b[1]);
                    mx[0] = Math.max(mx[0], b[2]); mx[1] = Math.max(mx[1], b[3]);
                    if (sel[i].inPoint < inP) inP = sel[i].inPoint;
                    if (sel[i].outPoint > outP) outP = sel[i].outPoint;
                    if (!top || sel[i].index < top.index) top = sel[i];
                }
                var n2 = newNull(inP, outP, [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2], top);
                for (i = 0; i < sel.length; i++) {
                    if (!skip[i]) { try { sel[i].parent = n2; } catch (e) {} }
                }
                created.push(n2);
            }
        }

        for (var k = 1; k <= comp.numLayers; k++) comp.layer(k).selected = false;
        for (var r = 0; r < created.length; r++) {
            try { created[r].label = LABEL_NULL; } catch (e3) {}
            created[r].selected = true;
        }
        app.endUndoGroup();
    }

    // ---------- Anchor point setter ----------
    // fx, fy: 0 = left/top, 0.5 = center, 1 = right/bottom (of the layer's bounds)

    function setAnchorPoint(fx, fy) {
        var comp = app.project.activeItem;
        if (!(comp instanceof CompItem)) {
            alert("Please select or open a composition first.");
            return;
        }
        var sel = comp.selectedLayers;
        if (sel.length === 0) {
            alert("Select at least one layer.");
            return;
        }

        app.beginUndoGroup("Set Anchor Point");
        var problems = [];

        for (var i = 0; i < sel.length; i++) {
            var L = sel[i];
            try {
                var rect = getRect(L, comp.time);
                if (!rect) { problems.push(L.name + ": no visible size"); continue; }

                var ancP = L.property("ADBE Transform Group").property("ADBE Anchor Point");
                var sclP = L.property("ADBE Transform Group").property("ADBE Scale");
                var rotP = L.property("ADBE Transform Group").property("ADBE Rotate Z");
                var posP = L.property("ADBE Transform Group").property("ADBE Position");
                var separated = posP.dimensionsSeparated;
                var xP = separated ? L.property("ADBE Transform Group").property("ADBE Position_0") : null;
                var yP = separated ? L.property("ADBE Transform Group").property("ADBE Position_1") : null;

                if (ancP.expressionEnabled || (!separated && posP.expressionEnabled) ||
                    (separated && (xP.expressionEnabled || yP.expressionEnabled))) {
                    problems.push(L.name + ": Anchor/Position has an expression");
                    continue;
                }

                // New anchor point in layer space
                var nx = rect.left + rect.width * fx;
                var ny = rect.top + rect.height * fy;

                // How much the position must move (in parent space) at time t
                var offsetAt = function (t) {
                    var anc = ancP.valueAtTime(t, false);
                    var scl = sclP.valueAtTime(t, false);
                    var rad = rotP.valueAtTime(t, false) * Math.PI / 180;
                    var dx = (nx - anc[0]) * scl[0] / 100;
                    var dy = (ny - anc[1]) * scl[1] / 100;
                    return [dx * Math.cos(rad) - dy * Math.sin(rad),
                            dx * Math.sin(rad) + dy * Math.cos(rad)];
                };

                // Shift a property's value (or all of its keyframes) by the offset
                var shiftProp = function (prop, axis) {
                    if (prop.numKeys > 0) {
                        for (var k = 1; k <= prop.numKeys; k++) {
                            var t = prop.keyTime(k);
                            var v = prop.keyValue(k);
                            var o = offsetAt(t);
                            if (axis === undefined) {
                                var nv = (v.length > 2) ? [v[0] + o[0], v[1] + o[1], v[2]] : [v[0] + o[0], v[1] + o[1]];
                                prop.setValueAtKey(k, nv);
                            } else {
                                prop.setValueAtKey(k, v + o[axis]);
                            }
                        }
                    } else {
                        var o2 = offsetAt(comp.time);
                        var cv = prop.value;
                        if (axis === undefined) {
                            prop.setValue((cv.length > 2) ? [cv[0] + o2[0], cv[1] + o2[1], cv[2]] : [cv[0] + o2[0], cv[1] + o2[1]]);
                        } else {
                            prop.setValue(cv + o2[axis]);
                        }
                    }
                };

                // 1) Move position (uses the OLD anchor)
                if (separated) { shiftProp(xP, 0); shiftProp(yP, 1); }
                else { shiftProp(posP); }

                // 2) Set the new anchor (animated anchor becomes a single fixed value)
                var oldAnc = ancP.value;
                for (var k = ancP.numKeys; k >= 1; k--) ancP.removeKey(k);
                ancP.setValue((oldAnc.length > 2) ? [nx, ny, oldAnc[2]] : [nx, ny]);

            } catch (e) {
                problems.push(L.name + ": " + e.toString());
            }
        }
        app.endUndoGroup();
        if (problems.length > 0) alert("Anchor point could not be set on:\n" + problems.join("\n"));
    }

    // ---------- Easy Ease ----------

    // mode: "both" | "in" | "out"
    function easeKey(p, k, mode) {
        var n = p.keyInTemporalEase(k).length;
        var easy = [], i;
        for (i = 0; i < n; i++) easy.push(new KeyframeEase(0, 33.3333));

        var curIn = p.keyInTemporalEase(k), curOut = p.keyOutTemporalEase(k);
        var inT = p.keyInInterpolationType(k), outT = p.keyOutInterpolationType(k);

        if (mode !== "out") inT = KeyframeInterpolationType.BEZIER;
        if (mode !== "in") outT = KeyframeInterpolationType.BEZIER;
        p.setInterpolationTypeAtKey(k, inT, outT);

        try {
            p.setTemporalEaseAtKey(k, (mode === "out") ? curIn : easy, (mode === "in") ? curOut : easy);
        } catch (e) {}
    }

    function easyEase(mode) {
        var comp = app.project.activeItem;
        if (!(comp instanceof CompItem)) {
            alert("Please select or open a composition first.");
            return;
        }

        var jobs = []; // {prop, keys:[...]}
        var sp = comp.selectedProperties, i, k;
        for (i = 0; i < sp.length; i++) {
            var pr = sp[i];
            if (pr.propertyType !== PropertyType.PROPERTY || pr.numKeys === 0) continue;
            if (pr.selectedKeys.length > 0) jobs.push({ prop: pr, keys: pr.selectedKeys });
        }

        if (jobs.length === 0) {
            // No keyframes selected: every keyframe on the selected properties, else on the selected layers
            var props = [];
            for (i = 0; i < sp.length; i++) {
                if (sp[i].propertyType === PropertyType.PROPERTY && sp[i].numKeys > 0) props.push(sp[i]);
            }
            if (props.length === 0) {
                var sl = comp.selectedLayers;
                for (i = 0; i < sl.length; i++) collectKeyed(sl[i], props);
            }
            for (i = 0; i < props.length; i++) {
                var all = [];
                for (k = 1; k <= props[i].numKeys; k++) all.push(k);
                jobs.push({ prop: props[i], keys: all });
            }
        }

        if (jobs.length === 0) {
            alert("No keyframes found. Select keyframes, properties or layers that have keyframes.");
            return;
        }

        app.beginUndoGroup("Easy Ease");
        for (i = 0; i < jobs.length; i++) {
            for (k = 0; k < jobs[i].keys.length; k++) {
                try { easeKey(jobs[i].prop, jobs[i].keys[k], mode); } catch (e) {}
            }
        }
        app.endUndoGroup();
    }

    // ---------- Split at current time ----------

    function splitAtTime() {
        var comp = app.project.activeItem;
        if (!(comp instanceof CompItem)) {
            alert("Please select or open a composition first.");
            return;
        }

        // Preferred: AE's own Split Layer command (same as Ctrl+Shift+D)
        var cmd = 0;
        try { cmd = app.findMenuCommandId("Split Layer"); } catch (e) {}
        if (cmd) {
            try {
                app.executeCommand(cmd);
                return;
            } catch (e2) {}
        }

        // Fallback: simple manual cut at the current time
        var t = comp.time;
        var sel = [], i;
        for (i = 0; i < comp.selectedLayers.length; i++) sel.push(comp.selectedLayers[i]);
        if (sel.length === 0) {
            alert("Select at least one layer to split.");
            return;
        }
        app.beginUndoGroup("Split Layers");
        for (i = 0; i < sel.length; i++) {
            var L = sel[i];
            if (t <= L.inPoint || t >= L.outPoint) continue;
            try {
                var copy = L.duplicate();
                L.outPoint = t;
                copy.inPoint = t;
            } catch (e3) {}
        }
        app.endUndoGroup();
    }

    // ---------- Sequence layers ----------

    function sequenceLayers() {
        var comp = app.project.activeItem;
        if (!(comp instanceof CompItem)) {
            alert("Please select or open a composition first.");
            return;
        }
        var sel = [], i;
        for (i = 0; i < comp.selectedLayers.length; i++) sel.push(comp.selectedLayers[i]);
        if (sel.length < 2) {
            alert("Select at least two layers to sequence.");
            return;
        }

        // Shift+click: ask for a gap (positive) or overlap (negative) in frames
        var gapFrames = 0;
        if (($.global.__QF_shift === true)) {
            var ans = prompt("Gap between layers in frames (negative = overlap):", "0");
            if (ans === null) return;
            gapFrames = parseFloat(ans);
            if (isNaN(gapFrames)) gapFrames = 0;
        }

        // Keep the current order: earliest start first (ties: top layer first)
        sel.sort(function (a, b) {
            if (a.inPoint !== b.inPoint) return a.inPoint - b.inPoint;
            return a.index - b.index;
        });

        app.beginUndoGroup("Sequence Layers");
        var t = sel[0].inPoint;
        for (i = 0; i < sel.length; i++) {
            var L = sel[i];
            L.startTime += (t - L.inPoint);
            t = L.outPoint + gapFrames * comp.frameDuration;
        }
        app.endUndoGroup();
    }

    // ---------- Paste image from clipboard ----------

    var lastClipDebug = "";

    // Base64 of a string as UTF-16LE (what PowerShell -EncodedCommand expects)
    function toBase64Utf16(str) {
        var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        var bytes = [], i;
        for (i = 0; i < str.length; i++) {
            var c = str.charCodeAt(i);
            bytes.push(c & 255);
            bytes.push((c >> 8) & 255);
        }
        var out = "";
        for (i = 0; i < bytes.length; i += 3) {
            var b0 = bytes[i], b1 = bytes[i + 1], b2 = bytes[i + 2];
            out += chars.charAt(b0 >> 2);
            out += chars.charAt(((b0 & 3) << 4) | ((b1 === undefined ? 0 : b1) >> 4));
            out += (b1 === undefined) ? "=" : chars.charAt(((b1 & 15) << 2) | ((b2 === undefined ? 0 : b2) >> 6));
            out += (b2 === undefined) ? "=" : chars.charAt(b2 & 63);
        }
        return out;
    }

    function trimStr(str) { return String(str).replace(/^\s+|\s+$/g, ""); }

    function getPasteFolderItem() {
        for (var i = 1; i <= app.project.numItems; i++) {
            var it = app.project.item(i);
            if (it instanceof FolderItem && it.name === "QuickFlow Pastes") return it;
        }
        return app.project.items.addFolder("QuickFlow Pastes");
    }

    // Returns a File with the clipboard image (or the copied image file), or null
    function clipboardToFile() {
        var dir = new Folder(Folder.myDocuments.fsName + "/QuickFlow Pastes");
        if (!dir.exists) dir.create();
        var out = new File(dir.fsName + "/paste_" + (new Date()).getTime() + ".png");
        var isMac = ($.os.indexOf("Mac") !== -1);

        if (!isMac) {
            // Windows: silent hidden PowerShell execution via WScript.Shell (no terminal/cmd window popup)
            var path = out.fsName.replace(/'/g, "''");
            var logPath = (out.fsName + ".log").replace(/'/g, "''");
            var ps = (
                "$ErrorActionPreference='Stop'; " +
                "try { " +
                "Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; " +
                "$img = $null; $tries = 0; " +
                "while ($img -eq $null -and $tries -lt 6) { " +
                "$tries++; " +
                "try { $img = [System.Windows.Forms.Clipboard]::GetImage() } catch {} " +
                "if ($img -eq $null) { try { $img = Get-Clipboard -Format Image } catch {} } " +
                "if ($img -eq $null) { try { $d = [System.Windows.Forms.Clipboard]::GetData('PNG'); if ($d -ne $null) { $img = [System.Drawing.Image]::FromStream($d) } } catch {} } " +
                "if ($img -eq $null) { Start-Sleep -Milliseconds 100 } " +
                "} " +
                "if ($img -ne $null) { " +
                "$img.Save('@@OUT@@', [System.Drawing.Imaging.ImageFormat]::Png); " +
                "$img.Dispose(); " +
                "} elseif ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) { " +
                "$files = [System.Windows.Forms.Clipboard]::GetFileDropList(); " +
                "if ($files.Count -gt 0 -and (Test-Path $files[0])) { " +
                "Copy-Item -Path $files[0] -Destination '@@OUT@@' -Force; " +
                "} " +
                "} else { " +
                "$html = ''; try { $html = [System.Windows.Forms.Clipboard]::GetText([System.Windows.Forms.TextDataFormat]::Html) } catch {} " +
                "$m = [regex]::Match($html, '<img[^>]+src=\"([^\"]+)\"'); " +
                "if ($m.Success) { " +
                "$src = [System.Net.WebUtility]::HtmlDecode($m.Groups[1].Value); $tmp = '@@OUT@@.dl'; " +
                "if ($src -like 'data:image*') { [System.IO.File]::WriteAllBytes($tmp, [Convert]::FromBase64String($src.Substring($src.IndexOf(',') + 1))); $ok = $true } " +
                "elseif ($src -like 'http*') { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; (New-Object Net.WebClient).DownloadFile($src, $tmp); $ok = $true } " +
                "else { $ok = $false } " +
                "if ($ok) { $im = [System.Drawing.Image]::FromFile($tmp); $im.Save('@@OUT@@', [System.Drawing.Imaging.ImageFormat]::Png); $im.Dispose(); } " +
                "} " +
                "} " +
                "} catch { " +
                "try { [System.IO.File]::WriteAllText('@@LOG@@', $_.Exception.Message) } catch {} " +
                "}"
            ).replace(/@@OUT@@/g, function () { return path; }).replace(/@@LOG@@/g, function () { return logPath; });

            var b64Cmd = toBase64Utf16(ps);
            var vbsFile = new File(Folder.temp.fsName + "/qf_clip_" + (new Date()).getTime() + ".vbs");
            var psCmd = "powershell -NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -EncodedCommand " + b64Cmd;
            var vbsCode = 'Set sh = CreateObject("WScript.Shell")\r\nsh.Run "' + psCmd.replace(/"/g, '""') + '", 0, True\r\n';

            try {
                vbsFile.open("w");
                vbsFile.write(vbsCode);
                vbsFile.close();
                system.callSystem('wscript.exe "' + vbsFile.fsName + '"');
            } catch (eVbs) {
                system.callSystem("cmd.exe /c " + psCmd + " 2>&1");
            } finally {
                try { if (vbsFile.exists) vbsFile.remove(); } catch (eF) {}
            }
        } else {
            // Mac (best effort): write clipboard PNG data to the file with AppleScript
            var q = "\u00ABclass PNGf\u00BB";
            var cmd = "/usr/bin/osascript" +
                " -e 'set d to (the clipboard as " + q + ")'" +
                " -e 'set f to open for access POSIX file \"" + out.fsName + "\" with write permission'" +
                " -e 'set eof f to 0'" +
                " -e 'write d to f'" +
                " -e 'close access f'";
            system.callSystem(cmd);
        }

        try { var dl = new File(out.fsName + ".dl"); if (dl.exists) dl.remove(); } catch (eDl) {}

        // If the PNG was written, use it
        if (out.exists && out.length > 0) return out;

        var logFile = new File(out.fsName + ".log");
        if (logFile.exists) {
            try {
                logFile.open("r");
                lastClipDebug = logFile.read();
                logFile.close();
                logFile.remove();
            } catch (eLog) {}
        }
        return null;
    }

    function pasteImage() {
        var comp = app.project.activeItem;
        if (!(comp instanceof CompItem)) {
            alert("Please select or open a composition first.");
            return;
        }
        var fit = ($.global.__QF_shift === true);

        var file = null;
        try {
            file = clipboardToFile();
        } catch (e) {
            alert("Could not read the clipboard: " + e.toString() +
                  "\n\nCheck Preferences > Scripting & Expressions > Allow Scripts to Write Files and Access Network.");
            return;
        }
        if (!file) {
            var details = lastClipDebug
                ? lastClipDebug.substring(0, 500)
                : "(no output - PowerShell did not run or AE blocked it)";
            alert("No image found on the clipboard.\nCopy an image first (or copy an image file), then click Paste Image.\n\nDetails: " + details);
            return;
        }

        app.beginUndoGroup("Paste Image");
        try {
            var io = new ImportOptions(file);
            io.importAs = ImportAsType.FOOTAGE;
            var item = app.project.importFile(io);
            item.parentFolder = getPasteFolderItem();

            var layer = comp.layers.add(item);
            layer.name = "Pasted Image";

            // Timing: start at the current time, run to the end of the comp (stills)
            var still = false;
            try { still = item.mainSource.isStill; } catch (e1) {}
            if (still) {
                layer.inPoint = comp.time;
                layer.outPoint = comp.duration;
            } else {
                layer.startTime = comp.time;
            }

            // Size
            var w = item.width, h = item.height;
            var sc = 100;
            if (fit) sc = Math.min(comp.width / w, comp.height / h) * 100;
            else if (w > comp.width || h > comp.height) sc = Math.min(comp.width / w, comp.height / h) * 100;

            layer.property("Scale").setValue([sc, sc]);
            layer.property("Position").setValue([comp.width / 2, comp.height / 2]);

            for (var k = 1; k <= comp.numLayers; k++) comp.layer(k).selected = false;
            layer.selected = true;
        } catch (e2) {
            alert("Could not import the image: " + e2.toString());
        }
        app.endUndoGroup();
    }

    // =====================================================================
    //  WORK TIMER  -  tracks how long you work on each project
    //  Everything is saved in:  Documents/QuickFlow/quickflow_data.json
    // =====================================================================

    var DATA_DIR     = Folder.myDocuments.fsName + "/QuickFlow";
    var DATA_PATH    = DATA_DIR + "/quickflow_data.json";
    var HEARTBEAT_MS = 15000;   // while the timer runs, progress is written to the JSON every 15 s

    // State lives on $.global so it survives closing / re-opening the panel
    if (!$.global.__QF) {
        $.global.__QF = { data: null, ui: null, taskId: 0, unsavedId: null, lastKey: null, tickCount: 0, saveError: false, warned: false };
    }
    var QF = $.global.__QF;

    // ---------- helpers ----------
    function nowMs() { return (new Date()).getTime(); }
    function pad2(n) { return (n < 10 ? "0" : "") + n; }
    function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

    function fmtHMS(sec) {
        sec = Math.max(0, Math.floor(sec));
        var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
        return h + ":" + pad2(m) + ":" + pad2(s);
    }
    function fmtShort(sec) {
        var neg = sec < 0;
        sec = Math.floor(Math.abs(sec));
        var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
        return (neg ? "-" : "") + (h > 0 ? h + "h " + pad2(m) + "m" : m + "m");
    }
    function fmtDate(ms) {
        var d = new Date(ms);
        return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
    }
    function clip(s, n) { s = String(s); return s.length > n ? s.substring(0, n - 1) + "\u2026" : s; }
    function dayStart(back) {
        var d = new Date();
        return (new Date(d.getFullYear(), d.getMonth(), d.getDate() - (back || 0))).getTime();
    }

    // ---------- tiny JSON writer / reader (ExtendScript has no JSON object) ----------
    function jsonStr(s) {
        return '"' + String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')
            .replace(/\r/g, "\\r").replace(/\n/g, "\\n").replace(/\t/g, "\\t") + '"';
    }
    function toJSON(v, ind) {
        ind = ind || "";
        var next = ind + "  ", i, parts = [], k;
        if (v === null || v === undefined) return "null";
        var t = typeof v;
        if (t === "number") return isFinite(v) ? String(v) : "0";
        if (t === "boolean") return v ? "true" : "false";
        if (t === "string") return jsonStr(v);
        if (v instanceof Array) {
            if (!v.length) return "[]";
            for (i = 0; i < v.length; i++) parts.push(next + toJSON(v[i], next));
            return "[\n" + parts.join(",\n") + "\n" + ind + "]";
        }
        for (k in v) { if (hasOwn(v, k)) parts.push(next + jsonStr(k) + ": " + toJSON(v[k], next)); }
        if (!parts.length) return "{}";
        return "{\n" + parts.join(",\n") + "\n" + ind + "}";
    }
    function parseJSON(text) {
        if (text === null || text === undefined) return null;
        var t = String(text).replace(/^\uFEFF/, "");
        if (!/^\s*\{[\s\S]*\}\s*$/.test(t)) return null;
        // Safety: after removing strings only JSON punctuation / numbers / true,false,null may remain
        var stripped = t.replace(/"(?:\\.|[^"\\])*"/g, "0");
        if (/[^\s,:{}\[\]0-9eE+\-.truefalsn]/.test(stripped)) return null;
        try { return eval("(" + t + ")"); } catch (e) { return null; }
    }

    // ---------- load / save ----------
    function readText(f) {
        f.encoding = "UTF-8";
        if (!f.open("r")) return null;
        var s = f.read();
        f.close();
        return s;
    }

    function loadData() {
        var d = null;
        try {
            var f = new File(DATA_PATH);
            if (f.exists) {
                d = parseJSON(readText(f));
                if (!d) {
                    // Unreadable file: keep a copy, then try the backup
                    try { f.copy(DATA_DIR + "/quickflow_data.corrupt-" + nowMs() + ".json"); } catch (e1) {}
                    var b = new File(DATA_PATH + ".bak");
                    if (b.exists) d = parseJSON(readText(b));
                }
            }
        } catch (e) {}
        if (!d || typeof d !== "object") d = {};
        if (!d.settings || typeof d.settings !== "object") d.settings = {};
        if (typeof d.settings.dailyGoalHours !== "number") d.settings.dailyGoalHours = 0;
        if (typeof d.settings.breakMinutes !== "number") d.settings.breakMinutes = 0;
        if (!(d.settings.timers instanceof Array)) d.settings.timers = [];
        if (typeof d.settings.currency !== "string" || !d.settings.currency) d.settings.currency = "$";
        if (!d.projects || typeof d.projects !== "object") d.projects = {};
        for (var k in d.projects) {
            if (!hasOwn(d.projects, k)) continue;
            var p = d.projects[k];
            if (!(p.sessions instanceof Array)) p.sessions = [];
            if (typeof p.totalSeconds !== "number") p.totalSeconds = 0;
            if (typeof p.lastWorked !== "number") p.lastWorked = 0;
            if (typeof p.created !== "number") p.created = nowMs();
            if (!p.name) p.name = "Project";
            if (typeof p.rate !== "number") p.rate = 0;
            if (typeof p.estimateHours !== "number") p.estimateHours = 0;
        }
        d.version = 1;
        if (!d.active || typeof d.active !== "object") d.active = null;
        return d;
    }

    // light = heartbeat save (no backup copy)
    function saveData(light) {
        try {
            var dir = new Folder(DATA_DIR);
            if (!dir.exists) dir.create();
            var f = new File(DATA_PATH);
            if (!light && f.exists) { try { f.copy(DATA_PATH + ".bak"); } catch (e0) {} }
            QF.data.savedAt = nowMs();
            var tmp = new File(DATA_PATH + ".tmp");
            tmp.encoding = "UTF-8";
            if (!tmp.open("w")) throw new Error("Cannot write " + tmp.fsName);
            tmp.write(toJSON(QF.data, ""));
            tmp.close();
            if (f.exists) f.remove();
            if (!tmp.rename("quickflow_data.json")) {
                tmp.copy(DATA_PATH);
                tmp.remove();
            }
            QF.saveError = false;
            return true;
        } catch (e) {
            QF.saveError = true;
            return false;
        }
    }

    // ---------- projects (saved ones by file path, unsaved ones by a session id) ----------
    function normKey(k) {
        if (!k) return "";
        return String(k).replace(/\\/g, "/").toLowerCase();
    }

    function getUnsavedId() {
        if (!QF.unsavedId) QF.unsavedId = nowMs().toString(36);
        return QF.unsavedId;
    }

    function projectInfo() {
        var f = null;
        try { f = app.project.file; } catch (e) {}
        if (f) {
            var nm = f.name;
            try { nm = decodeURIComponent(f.name); } catch (e2) {}
            return { key: "file:" + f.fsName, name: nm, path: f.fsName, saved: true, file: f };
        }
        return { key: "unsaved:" + getUnsavedId(), name: "Untitled (unsaved)", path: "", saved: false, file: null };
    }

    function ensureProject(info) {
        var p = QF.data.projects[info.key];
        if (!p && QF.data.projects) {
            for (var pk in QF.data.projects) {
                if (hasOwn(QF.data.projects, pk) && normKey(pk) === normKey(info.key)) {
                    p = QF.data.projects[pk];
                    break;
                }
            }
        }
        if (!p) {
            p = QF.data.projects[info.key] = {
                name: info.name, path: info.path, saved: info.saved,
                created: nowMs(), lastWorked: 0, totalSeconds: 0, rate: 0, estimateHours: 0, sessions: []
            };
        }
        p.name = info.name;
        p.path = info.path;
        p.saved = info.saved;
        return p;
    }

    // Move all time of project "fromKey" into project "toKey"
    function mergeProject(fromKey, toKey) {
        var a = QF.data.projects[fromKey], b = QF.data.projects[toKey];
        if (!a || !b || fromKey === toKey) return;
        for (var i = 0; i < a.sessions.length; i++) b.sessions.push(a.sessions[i]);
        b.sessions.sort(function (x, y) { return x.start - y.start; });
        b.totalSeconds += a.totalSeconds;
        if (a.created < b.created) b.created = a.created;
        if (a.lastWorked > b.lastWorked) b.lastWorked = a.lastWorked;
        delete QF.data.projects[fromKey];
        if (QF.data.active && QF.data.active.key === fromKey) QF.data.active.key = toKey;
    }

    // When an unsaved project gets saved (Save / Save As), its time moves to the new file entry.
    // Safety: only auto-merge when the file was written just now (so opening some old project
    // while an unsaved one was open never mixes their time). Otherwise use "Merge" in the panel.
    function syncProject() {
        var n = -1, f = null;
        try { n = app.project.numItems; } catch (e0) {}
        try { f = app.project.file; } catch (e1) {}

        // A blank unsaved project replaced one that had content (File > New):
        // it gets its own entry, so it never shows the old project's time.
        if (!f && QF.lastNumItems > 0 && n === 0 && QF.lastKey && QF.lastKey.indexOf("unsaved:") === 0) {
            QF.unsavedId = null;
        }

        var info = projectInfo();
        if (info.saved && QF.unsavedId) {
            var uk = "unsaved:" + QF.unsavedId;
            if (hasOwn(QF.data.projects, uk)) {
                var fresh = false;
                try { fresh = (nowMs() - info.file.modified.getTime()) < 10 * 60 * 1000; } catch (e) {}
                // Merge only when it is clearly the SAME project that was just saved
                // (file written just now, same number of items as before). Otherwise keep separate.
                if (fresh && QF.lastKey === uk && n === QF.lastNumItems) {
                    ensureProject(info);
                    mergeProject(uk, info.key);
                    saveData();
                }
            }
            QF.unsavedId = null;
        }
        QF.lastKey = info.key;
        QF.lastNumItems = n;
        return info;
    }

    // Remove empty "unsaved" entries (no time, no sessions) that are not the project open now
    function pruneEmpty() {
        var cur = projectInfo().key, k, p;
        for (k in QF.data.projects) {
            if (!hasOwn(QF.data.projects, k) || k === cur || k.indexOf("unsaved:") !== 0) continue;
            p = QF.data.projects[k];
            if (p.totalSeconds === 0 && p.sessions.length === 0 && !(QF.data.active && QF.data.active.key === k)) delete QF.data.projects[k];
        }
    }

    // ---------- timer control ----------
    function elapsedActive() {
        var a = QF.data.active;
        return a ? Math.max(0, (nowMs() - a.start) / 1000) : 0;
    }

    // Close the running session and store it. reason "recover" = AE closed/crashed, end at last heartbeat
    function commitActive(reason) {
        var a = QF.data.active;
        if (!a) return;
        var end = (reason === "recover") ? a.lastBeat : nowMs();
        var secs = Math.max(0, Math.round((end - a.start) / 1000));
        var p = QF.data.projects[a.key];
        if (!p) {
            p = QF.data.projects[a.key] = { name: "Project", path: "", saved: a.key.indexOf("file:") === 0, created: a.start, lastWorked: 0, totalSeconds: 0, sessions: [] };
            if (a.key.indexOf("file:") === 0) { p.path = a.key.substring(5); p.name = p.path.replace(/^.*[\\\/]/, ""); }
        }
        if (p && secs > 0) {
            p.sessions.push({ start: a.start, end: end, seconds: secs, type: (reason === "recover" ? "recovered" : "timer"), note: a.note || "" });
            p.totalSeconds += secs;
            p.lastWorked = end;
        }
        QF.data.active = null;
        QF.breakShown = 0;
        QF.breakUntil = 0;
        saveData();
    }

    function startTimer() {
        if (QF.data.active) return;
        var info = syncProject();
        ensureProject(info);
        var t = nowMs();
        QF.data.active = { key: info.key, start: t, lastBeat: t, note: "" };
        saveData(true);
    }

    function pauseTimer() {
        if (!QF.data.active) return;
        commitActive();
    }

    function toggleTimer() {
        checkProjectChange();
        if (QF.data.active) pauseTimer(); else startTimer();
        refreshUI();
        refreshProjects();
    }

    // Detects a saved/new/opened project and moves the running timer to it.
    // Used by the 1-second tick and by every button click, so it also works if the tick is delayed.
    function checkProjectChange() {
        var t = nowMs();
        var info = syncProject();
        ensureProject(info);                       // every open project always has an entry
        var a = QF.data.active;
        if (a && info.saved && a.key.indexOf("file:") === 0 && normKey(a.key) !== normKey(info.key)) {
            // Another saved project was opened: close the session on the old project and keep timing on the new one
            commitActive();
            QF.data.active = { key: info.key, start: t, lastBeat: t, note: "" };
            saveData(true);
        } else if (a && info.saved && a.key.indexOf("unsaved:") === 0) {
            // Unsaved project was saved to file: seamlessly transfer the active session key without resetting elapsed time
            a.key = info.key;
            saveData(true);
        }
        if (!QF.knownKeys) QF.knownKeys = {};
        if (!QF.knownKeys[info.key]) {          // first time this project is seen -> write it to the JSON
            QF.knownKeys[info.key] = true;
            saveData(true);
        }
        return info;
    }

    // Refresh: runs when the mouse moves over the panel, on clicks and on tab change.
    // There is NO background timer on purpose: a scheduled script firing while After Effects shows a
    // dialog (e.g. "Save changes?") gives "Can not run a script while a modal dialog is waiting"
    // errors and can crash AE. Time is measured with timestamps, so it stays exact anyway.
    function pulse() {
        try {
            if (!QF.data) return;
            var t = nowMs();
            if (t - (QF.lastPulse || 0) < 500) return;
            QF.lastPulse = t;
            if (QF.cd && t >= QF.cd.at) runCountdown(QF.cd.token);
            if (QF.quit && t >= QF.quit.at) { runSaveQuit(QF.quit.token); return; }
            checkProjectChange();
            var a = QF.data.active;
            if (a && (t - a.lastBeat) >= HEARTBEAT_MS) {
                a.lastBeat = t;
                saveData(true);
            }
            refreshUI();
        } catch (e) {}
    }

    // ---------- statistics ----------
    function secondsInRange(p, fromMs) {
        var sum = 0, i, s;
        for (i = 0; i < p.sessions.length; i++) {
            s = p.sessions[i];
            if (s.start >= fromMs) sum += s.seconds;
            else if (s.end > fromMs && s.end > s.start) sum += s.seconds * (s.end - fromMs) / (s.end - s.start);
        }
        return sum;
    }

    function rangeAll(fromMs) {
        var sum = 0, k, a = QF.data.active;
        for (k in QF.data.projects) { if (hasOwn(QF.data.projects, k)) sum += secondsInRange(QF.data.projects[k], fromMs); }
        if (a) sum += Math.max(0, (nowMs() - Math.max(a.start, fromMs)) / 1000);
        return Math.max(0, sum);
    }

    // ---------- UI updates ----------
    function setText(ctrl, txt) { if (ctrl.text !== txt) ctrl.text = txt; }

    // ---- look & feel helpers ----
    var COL = {
        green:  [0.30, 0.80, 0.45],
        gray:   [0.62, 0.62, 0.62],
        orange: [1.00, 0.65, 0.20],
        red:    [0.95, 0.35, 0.35]
    };

    // Colors a statictext (only touches it when the color really changes)
    function paint(ui, key, rgb) {
        var ctrl = ui[key];
        if (!ctrl) return;
        var id = rgb.join(",");
        if (!ui._col) ui._col = {};
        if (ui._col[key] === id) return;
        ui._col[key] = id;
        try {
            var g = ctrl.graphics;
            g.foregroundColor = g.newPen(g.PenType.SOLID_COLOR, [rgb[0], rgb[1], rgb[2], 1], 1);
            var t = ctrl.text;          // re-set the text so the new color is drawn
            ctrl.text = " ";
            ctrl.text = t;
        } catch (e) {}
    }

    // 05:09 or 1:05:09
    function fmtClock(sec) {
        sec = Math.max(0, Math.ceil(sec));
        var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
        return (h > 0 ? h + ":" + pad2(m) : pad2(m)) + ":" + pad2(s);
    }

    function refreshUI() {
        if (!QF.data) return null;
        var stKind = "gray", info = null, p = null, a = null, here = false, sess = 0, total = 0, today = 0, goal = 0, st = "", extra = "", cur = "$", rate = 0, est = 0, brk = 0, parts = [], n = 0, pct = 0;
        try {
            info = projectInfo();
        } catch (eInfo) {}
        if (!info) info = { name: "Untitled (unsaved)", key: "unsaved:default", saved: false, path: "" };

        try {
            p = QF.data.projects[info.key];
            if (!p && QF.data.projects) {
                for (var pk in QF.data.projects) {
                    if (hasOwn(QF.data.projects, pk) && normKey(pk) === normKey(info.key)) {
                        p = QF.data.projects[pk];
                        break;
                    }
                }
            }
            a = QF.data.active;
            here = !!a;
            sess = a ? elapsedActive() : 0;
            total = (p ? p.totalSeconds : 0) + sess;
            today = rangeAll(dayStart(0));
            goal = (QF.data.settings && QF.data.settings.dailyGoalHours) || 0;
            cur = (QF.data.settings && QF.data.settings.currency) || "$";
            rate = p ? (p.rate || 0) : 0;
            est = p ? (p.estimateHours || 0) : 0;
            parts = [];
            if (rate > 0) parts.push(cur + (total / 3600 * rate).toFixed(2));
            if (est > 0) parts.push(Math.round(total / (est * 3600) * 100) + "% of " + est + "h");
            extra = parts.join("   |   ");

            // break reminder: beep once per interval and show a message for 1 minute
            brk = (QF.data.settings && QF.data.settings.breakMinutes) || 0;
            if (here && brk > 0 && sess >= brk * 60) {
                n = Math.floor(sess / (brk * 60));
                if (n > (QF.breakShown || 0)) {
                    QF.breakShown = n;
                    QF.breakUntil = nowMs() + 60000;
                    try { beepNow(1); } catch (eB) {}
                }
            }
            if (here && QF.breakUntil && nowMs() < QF.breakUntil) { st = "Time for a break! (" + fmtShort(sess) + " in a row)"; stKind = "orange"; }
            else if (QF.saveError) { st = "Can't save JSON - allow scripts to write files"; stKind = "red"; }
            else if (!info.saved) { st = "Unsaved project - save it to link the time"; stKind = "orange"; }
            if (!st && QF.flash && nowMs() < QF.flash.until) st = QF.flash.text;
            pct = goal > 0 ? Math.min(100, today / (goal * 3600) * 100) : 0;
        } catch (eCalc) {
            a = QF.data ? QF.data.active : null;
            sess = a ? elapsedActive() : 0;
            total = (p ? p.totalSeconds : 0) + sess;
        }

        QF.state = {
            name: clip(info.name, 26),
            saved: !!info.saved,
            big: fmtHMS(total),
            running: !!a,
            today: "Today " + fmtShort(today) + (goal > 0 ? "  /  " + goal + "h  (" + Math.round(pct) + "%)" : ""),
            goal: goal > 0,
            pct: pct,
            extra: extra,
            status: st,
            statusKind: stKind,
            cd: QF.cd ? "Countdown   " + fmtClock((QF.cd.at - nowMs()) / 1000) : "Countdown...",
            cdOn: !!QF.cd,
            quit: QF.quit ? "Save & Quit in " + fmtClock((QF.quit.at - nowMs()) / 1000) : "Save & Quit...",
            quitOn: !!QF.quit,
            here: here,
            at: nowMs(),
            totalSec: total,
            sessSec: sess,
            todaySec: today,
            goalSec: goal > 0 ? goal * 3600 : 0,
            cdSec: QF.cd ? Math.max(0, (QF.cd.at - nowMs()) / 1000) : -1,
            quitSec: QF.quit ? Math.max(0, (QF.quit.at - nowMs()) / 1000) : -1,
            comp: (function () { try { var ci = app.project.activeItem; return (ci instanceof CompItem) ? ci.name : ""; } catch (eC) { return ""; } })()
        };
        return QF.state;
    }

    function refreshSessions() {
        var ui = QF.pui;
        if (!ui) return;
        try {
            ui.list.removeAll();
            ui.listIdx = [];
            if (!ui.dd.selection) return;
            var p = QF.data.projects[ui.dropKeys[ui.dd.selection.index]];
            if (!p) return;
            var from = Math.max(0, p.sessions.length - 40);
            for (var i = p.sessions.length - 1; i >= from; i--) {
                var s = p.sessions[i], line;
                if (s.type === "manual") {
                    line = fmtDate(s.start) + "  adjust " + (s.seconds >= 0 ? "+" : "") + fmtShort(s.seconds);
                } else {
                    line = fmtDate(s.start) + "  " + fmtHMS(s.seconds) + (s.type === "recovered" ? " (recovered)" : "");
                }
                if (s.note) line += "  - " + clip(s.note, 30);
                ui.list.add("item", line);
                ui.listIdx.push(i);
            }
        } catch (e) {}
    }

    function refreshProjects(keepKey) {
        var ui = QF.pui;
        if (!ui || !QF.data) return;
        try {
            var info = projectInfo();
            ensureProject(info);
            pruneEmpty();
            var cur = info.key, keys = [], k, i;
            for (k in QF.data.projects) { if (hasOwn(QF.data.projects, k) && k !== cur) keys.push(k); }
            keys.sort(function (x, y) { return QF.data.projects[y].lastWorked - QF.data.projects[x].lastWorked; });
            keys.unshift(cur);

            var sel = keepKey;
            if (!sel && ui.dd.selection && ui.dropKeys) sel = ui.dropKeys[ui.dd.selection.index];
            if (!sel) sel = cur;

            ui.dd.removeAll();
            ui.dropKeys = keys;
            var selIdx = 0;
            for (i = 0; i < keys.length; i++) {
                var p = QF.data.projects[keys[i]];
                var live = (QF.data.active && QF.data.active.key === keys[i]) ? elapsedActive() : 0;
                ui.dd.add("item", (keys[i] === cur ? "> " : "") + clip(p.name, 24) + (p.saved ? "" : " [unsaved]") + "   " + fmtShort(p.totalSeconds + live));
                if (keys[i] === sel) selIdx = i;
            }
            ui.dd.selection = selIdx;
            refreshSessions();
        } catch (e) {}
    }

    // ---------- timer actions ----------
    function adjustTime() {
        var ans = prompt("Add (+) or subtract (-) minutes for this project:", "15");
        if (ans === null) return;
        var mins = parseFloat(ans);
        if (isNaN(mins) || mins === 0) return;
        var info = syncProject();
        var p = ensureProject(info);
        var secs = Math.round(mins * 60);
        if (p.totalSeconds + secs < 0) secs = -p.totalSeconds; // never go below zero
        var t = nowMs();
        p.sessions.push({ start: t, end: t, seconds: secs, type: "manual", note: "" });
        p.totalSeconds += secs;
        p.lastWorked = t;
        saveData();
        refreshUI();
        refreshProjects();
    }

    function setGoal() {
        var ans = prompt("Daily work goal in hours (0 = no goal):", String(QF.data.settings.dailyGoalHours || 0));
        if (ans === null) return;
        var h = parseFloat(ans);
        if (isNaN(h) || h < 0) h = 0;
        QF.data.settings.dailyGoalHours = h;
        saveData();
        refreshUI();
    }

    function selectedKey() {
        var ui = QF.pui;
        if (!ui || !ui.dd.selection) return null;
        return ui.dropKeys[ui.dd.selection.index];
    }

    function mergeSelectedIntoCurrent() {
        var key = selectedKey();
        var info = syncProject();
        if (!key || key === info.key) {
            alert("Pick ANOTHER project in the list (not the current one, marked with >) to merge it into the current project.");
            return;
        }
        var from = QF.data.projects[key];
        if (!confirm("Merge all time from \"" + from.name + "\" (" + fmtShort(from.totalSeconds) + ") into the current project \"" + info.name + "\"?\n\nThe other entry will be removed.")) return;
        ensureProject(info);
        mergeProject(key, info.key);
        saveData();
        refreshUI();
        refreshProjects(info.key);
    }

    function deleteSelected() {
        var key = selectedKey();
        if (!key) return;
        if (QF.data.active && QF.data.active.key === key) {
            alert("This project is being timed right now. Pause the timer first.");
            return;
        }
        var p = QF.data.projects[key];
        if (!confirm("Delete \"" + p.name + "\" and all of its " + fmtShort(p.totalSeconds) + " of tracked time from the JSON?\n\nThis cannot be undone.")) return;
        delete QF.data.projects[key];
        saveData();
        refreshUI();
        refreshProjects();
    }

    function csvCell(s) { return '"' + String(s).replace(/"/g, '""') + '"'; }

    function exportCSV() {
        var f = File.saveDialog("Export work log as CSV", "CSV:*.csv");
        if (!f) return;
        if (!/\.csv$/i.test(f.name)) f = new File(f.fsName + ".csv");
        f.encoding = "UTF-8";
        if (!f.open("w")) { alert("Could not write " + f.fsName); return; }
        f.write("project,path,start,end,seconds,hours,type,note\r\n");
        for (var k in QF.data.projects) {
            if (!hasOwn(QF.data.projects, k)) continue;
            var p = QF.data.projects[k];
            for (var i = 0; i < p.sessions.length; i++) {
                var s = p.sessions[i];
                f.write([csvCell(p.name), csvCell(p.path), fmtDate(s.start), fmtDate(s.end), s.seconds,
                         (s.seconds / 3600).toFixed(3), s.type || "timer", csvCell(s.note || "")].join(",") + "\r\n");
            }
        }
        f.close();
        alert("Exported to:\n" + f.fsName + "\n\n(A session that is currently running is added once you pause.)");
    }

    function openDataFolder() {
        var dir = new Folder(DATA_DIR);
        if (!dir.exists) dir.create();
        saveData();
        dir.execute();
    }

    function deleteSession() {
        var ui = QF.pui;
        if (!ui || !ui.list || !ui.list.selection || !ui.dd.selection) {
            alert("Click a session in the list first.");
            return;
        }
        var key = ui.dropKeys[ui.dd.selection.index];
        var p = QF.data.projects[key];
        var idx = ui.listIdx[ui.list.selection.index];
        if (!p || p.sessions[idx] === undefined) return;
        var sx = p.sessions[idx];
        if (!confirm("Delete this session (" + fmtDate(sx.start) + ", " + fmtShort(sx.seconds) + ")?")) return;
        p.sessions.splice(idx, 1);
        p.totalSeconds = Math.max(0, p.totalSeconds - sx.seconds);
        saveData();
        refreshUI();
        refreshProjects(key);
    }

    function showStats() {
        var dn = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], lines = [], i, sec, total7 = 0, k;
        lines.push("LAST 7 DAYS (all projects)   each # = 30 min");
        for (i = 0; i < 7; i++) {
            sec = rangeAll(dayStart(i)) - (i > 0 ? rangeAll(dayStart(i - 1)) : 0);
            sec = Math.max(0, sec);
            total7 += sec;
            var d = new Date(dayStart(i));
            var bar = new Array(Math.min(30, Math.round(sec / 1800)) + 1).join("#");
            lines.push(dn[d.getDay()] + " " + pad2(d.getDate()) + "/" + pad2(d.getMonth() + 1) + "   " + fmtShort(sec) + "   " + bar);
        }
        lines.push("Total: " + fmtShort(total7) + "     Average/day: " + fmtShort(total7 / 7));

        lines.push("");
        lines.push("TODAY BY PROJECT");
        var any = false, t0 = dayStart(0);
        for (k in QF.data.projects) {
            if (!hasOwn(QF.data.projects, k)) continue;
            var ps = secondsInRange(QF.data.projects[k], t0);
            if (QF.data.active && QF.data.active.key === k) ps += Math.max(0, (nowMs() - Math.max(QF.data.active.start, t0)) / 1000);
            if (ps >= 60) { lines.push(clip(QF.data.projects[k].name, 30) + "   " + fmtShort(ps)); any = true; }
        }
        if (!any) lines.push("(nothing yet)");

        var info = projectInfo(), p = QF.data.projects[info.key];
        if (p) {
            var live = (QF.data.active && QF.data.active.key === info.key) ? elapsedActive() : 0;
            var tot = p.totalSeconds + live, cnt = 0, j;
            for (j = 0; j < p.sessions.length; j++) { if (p.sessions[j].type !== "manual") cnt++; }
            lines.push("");
            lines.push("THIS PROJECT: " + clip(p.name, 30));
            lines.push("Total: " + fmtHMS(tot) + "     Sessions: " + cnt + (cnt ? "     Average: " + fmtShort(tot / cnt) : ""));
            if (p.rate > 0) lines.push("Earned: " + QF.data.settings.currency + (tot / 3600 * p.rate).toFixed(2) + "  (" + QF.data.settings.currency + p.rate + "/h)");
            if (p.estimateHours > 0) {
                var left = p.estimateHours * 3600 - tot;
                lines.push(left >= 0 ? "Estimate left: " + fmtShort(left) + " of " + p.estimateHours + "h"
                                      : "Over estimate by " + fmtShort(-left));
            }
        }
        alert(lines.join("\n"));
    }

    function openSettings() {
        var info = syncProject();
        var p = ensureProject(info);
        var st = QF.data.settings;
        var dlg = new Window("dialog", "Timer settings");
        dlg.orientation = "column";
        dlg.alignChildren = ["fill", "top"];
        dlg.margins = 14;
        dlg.spacing = 8;

        var fields = {};
        function field(id, label, value, tip) {
            var g = dlg.add("group");
            g.alignChildren = ["left", "center"];
            var l = g.add("statictext", undefined, label);
            l.preferredSize = [190, 20];
            var e = g.add("edittext", undefined, String(value));
            e.preferredSize = [80, 22];
            e.helpTip = tip;
            fields[id] = e;
        }
        dlg.add("statictext", undefined, "All projects");
        field("goal", "Daily goal (hours, 0 = off)", st.dailyGoalHours, "Shows progress next to Today.");
        field("brk", "Break reminder (minutes, 0 = off)", st.breakMinutes, "Beep + message after this many minutes without pausing.");
        field("cur", "Currency symbol", st.currency, "Used for earnings.");
        dlg.add("statictext", undefined, "This project: " + clip(info.name, 28));
        field("rate", "Hourly rate (0 = off)", p.rate, "Shows earnings under the clock.");
        field("est", "Estimate (hours, 0 = off)", p.estimateHours, "Shows % of the estimate under the clock.");

        var bg = dlg.add("group");
        bg.alignment = ["right", "top"];
        var ok = bg.add("button", undefined, "OK", { name: "ok" });
        bg.add("button", undefined, "Cancel", { name: "cancel" });
        if (dlg.show() !== 1) return;

        function num(e, fallback) { var v = parseFloat(e.text); return (isNaN(v) || v < 0) ? fallback : v; }
        st.dailyGoalHours = num(fields.goal, st.dailyGoalHours);
        st.breakMinutes   = num(fields.brk, st.breakMinutes);
        st.currency       = fields.cur.text.length ? fields.cur.text : "$";
        p.rate            = num(fields.rate, p.rate);
        p.estimateHours   = num(fields.est, p.estimateHours);
        QF.breakShown = 0;
        saveData();
        refreshUI();
    }

    // ---------- Countdown timer (normal timer with beep + saved times) ----------
    function beepNow(times) {
        var i, ok;
        for (i = 0; i < times; i++) {
            ok = false;
            try { app.beep(); ok = true; } catch (e) {}
            if (!ok) {
                try {
                    if ($.os.indexOf("Mac") !== -1) system.callSystem("afplay /System/Library/Sounds/Glass.aiff");
                    else system.callSystem("cmd /c powershell -NoProfile -WindowStyle Hidden -Command \"[console]::Beep(880,350)\"");
                } catch (e2) {}
            }
            if (i < times - 1) { try { $.sleep(350); } catch (e3) {} }
        }
    }

    // "5", "7.5" (minutes) or "1:30" (min:sec) -> minutes, or null if invalid
    function parseMinutes(str) {
        var t = String(str).replace(/^\s+|\s+$/g, "").replace(",", "."), m, v;
        if (/^\d+:\d{1,2}$/.test(t)) {
            m = t.split(":");
            v = parseInt(m[0], 10) + parseInt(m[1], 10) / 60;
        } else if (/^\d+(\.\d+)?$/.test(t)) {
            v = parseFloat(t);
        } else {
            return null;
        }
        return (v > 0 && v <= 10080) ? v : null;
    }

    function fmtMin(m) {
        if (m < 1) return Math.round(m * 60) + "s";
        if (m >= 60) return Math.floor(m / 60) + "h " + pad2(Math.round(m % 60)) + "m";
        return (Math.round(m * 100) / 100) + "m";
    }

    function runCountdown(token) {
        var c = QF.cd;
        if (!c || (token && token !== c.token)) return;   // cancelled or old task
        QF.cd = null;
        try { if (c.taskId) app.cancelTask(c.taskId); } catch (e0) {}
        try { refreshUI(); } catch (e1) {}
        beepNow(3);
        alert("Time's up!" + (c.label ? "\n\n" + c.label : ""));
        try { refreshUI(); } catch (e2) {}
    }
    $.global.__QF_cd = function (token) { runCountdown(token); };

    function armCountdown(mins, label) {
        if (QF.cd) {
            try { if (QF.cd.taskId) app.cancelTask(QF.cd.taskId); } catch (e) {}
            QF.cd = null;
        }
        var token = nowMs() + "-" + Math.round(Math.random() * 1000000);
        var delay = Math.max(1000, Math.round(mins * 60000));
        var id = 0;
        try {
            id = app.scheduleTask("$.global.__QF_cd('" + token + "')", delay, false);
        } catch (e2) {
            alert("Could not start the countdown: " + e2.toString());
            return;
        }
        QF.cd = { at: nowMs() + delay, token: token, taskId: id, label: label };
        QF.data.settings.lastCountdown = mins;
        saveData();
        refreshUI();
    }

    function cancelCountdown() {
        var c = QF.cd;
        if (!c) return;
        try { if (c.taskId) app.cancelTask(c.taskId); } catch (e) {}
        QF.cd = null;
        refreshUI();
    }

    function openCountdown() {
        var st = QF.data.settings;
        if (!(st.timers instanceof Array)) st.timers = [];
        var dlg = new Window("dialog", "Countdown timer");
        dlg.orientation = "column";
        dlg.alignChildren = ["fill", "top"];
        dlg.margins = 14;
        dlg.spacing = 10;

        var dd = dlg.add("dropdownlist", undefined, []);
        dd.preferredSize = [300, 24];
        dd.helpTip = "Your saved times. Pick one to fill the boxes below.";

        var g1 = dlg.add("group");
        g1.alignChildren = ["left", "center"];
        g1.add("statictext", undefined, "Time:");
        var eMin = g1.add("edittext", undefined, String(st.lastCountdown || 5));
        eMin.preferredSize = [70, 22];
        eMin.helpTip = "Minutes (5, 7.5) or min:sec (1:30)";
        g1.add("statictext", undefined, "min   Name:");
        var eName = g1.add("edittext", undefined, "");
        eName.preferredSize = [110, 22];

        function fillDD(sel) {
            dd.removeAll();
            dd.add("item", "- saved times -");
            for (var i = 0; i < st.timers.length; i++) dd.add("item", clip(st.timers[i].name, 22) + "   " + fmtMin(st.timers[i].minutes));
            dd.selection = sel || 0;
        }
        fillDD(0);
        dd.onChange = function () {
            var i = dd.selection ? dd.selection.index : 0;
            if (i > 0) {
                eMin.text = String(st.timers[i - 1].minutes);
                eName.text = st.timers[i - 1].name;
            }
        };

        var g2 = dlg.add("group");
        g2.alignChildren = ["fill", "center"];
        var bSave = g2.add("button", undefined, "Save this time");
        var bDel = g2.add("button", undefined, "Delete saved");
        bSave.helpTip = "Add this time to your saved list (same name = update).";
        bSave.onClick = function () {
            var m = parseMinutes(eMin.text);
            if (m === null) { alert("Type minutes like 5, 7.5 or 1:30."); return; }
            var nm = eName.text.length ? eName.text : fmtMin(m);
            var idx = -1, i;
            for (i = 0; i < st.timers.length; i++) { if (st.timers[i].name === nm) idx = i; }
            if (idx < 0) { st.timers.push({ name: nm, minutes: m }); idx = st.timers.length - 1; }
            else st.timers[idx].minutes = m;
            saveData();
            fillDD(idx + 1);
        };
        bDel.onClick = function () {
            var i = dd.selection ? dd.selection.index : 0;
            if (i < 1) { alert("Pick a saved time first."); return; }
            st.timers.splice(i - 1, 1);
            saveData();
            fillDD(0);
        };

        var result = null;
        var g3 = dlg.add("group");
        g3.alignment = ["right", "top"];
        var bStart = g3.add("button", undefined, "Start");
        g3.add("button", undefined, "Cancel", { name: "cancel" });
        bStart.onClick = function () {
            var m = parseMinutes(eMin.text);
            if (m === null) { alert("Type minutes like 5, 7.5 or 1:30."); return; }
            result = { mins: m, label: eName.text };
            dlg.close(1);
        };
        dlg.show();
        if (result) armCountdown(result.mins, result.label);
    }

    function toggleCountdown() {
        if (QF.cd) cancelCountdown(); else openCountdown();
    }

    // ---------- Save & Quit ----------
    // Arms ONE scheduled task (only while armed). When the time is up: stop + save the work timer,
    // optionally ask "Are you sure?", save the project, then quit After Effects.
    function quitAE() {
        try { app.quit(); return; } catch (e) {}
        var names = ["Exit", "Quit After Effects", "Quit"], i, id;
        for (i = 0; i < names.length; i++) {
            try { id = app.findMenuCommandId(names[i]); } catch (e2) { id = 0; }
            if (id) { app.executeCommand(id); return; }
        }
        alert("Could not close After Effects automatically. Please quit it yourself (the project was saved).");
    }

    function saveProjectForQuit() {
        var f = null;
        try { f = app.project.file; } catch (e) {}
        if (f) {
            app.project.save();
            return f.fsName;
        }
        // Unsaved project: a Save dialog would block an unattended quit, so save into Documents/QuickFlow
        var dir = new Folder(DATA_DIR);
        if (!dir.exists) dir.create();
        var d = new Date();
        var name = "QuickFlow_unsaved_" + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + "_" + pad2(d.getHours()) + pad2(d.getMinutes()) + ".aep";
        var target = new File(DATA_DIR + "/" + name);
        app.project.save(target);
        return target.fsName;
    }

    function runSaveQuit(token) {
        var q = QF.quit;
        if (!q || (token && token !== q.token)) return;   // cancelled or old task
        QF.quit = null;
        try { if (q.taskId) app.cancelTask(q.taskId); } catch (e0) {}
        try {
            if (q.ask) {
                var today = rangeAll(dayStart(0));
                var msg = "Time is up.\n\n" + (q.save ? "Save the project and quit" : "Quit") +
                          " After Effects now?\n\nWork time today: " + fmtShort(today);
                if (!confirm(msg)) {
                    alert("Save & Quit cancelled. After Effects stays open.");
                    refreshUI();
                    return;
                }
            }
            if (QF.data.active) commitActive();           // keep the work time
            var savedTo = "";
            if (q.save) {
                var before = projectInfo();
                try {
                    savedTo = saveProjectForQuit();
                } catch (eSave) {
                    alert("Could not save the project, so After Effects was NOT closed.\n\n" + eSave.toString());
                    refreshUI();
                    return;
                }
                // an unsaved project just became a file: move its time to the new entry (certain, no guessing)
                try {
                    var after = projectInfo();
                    if (!before.saved && after.saved) {
                        ensureProject(after);
                        mergeProject(before.key, after.key);
                        QF.unsavedId = null;
                        QF.lastKey = after.key;
                    }
                } catch (eC) {}
            }
            saveData();
            quitAE();
        } catch (e) {
            alert("Save & Quit failed: " + e.toString());
            refreshUI();
        }
    }
    $.global.__QF_quit = function (token) { runSaveQuit(token); };

    function armSaveQuit(mins, save, ask) {
        var token = nowMs() + "-" + Math.round(Math.random() * 1000000);
        var delay = Math.round(mins * 60000);
        var id = 0;
        try {
            id = app.scheduleTask("$.global.__QF_quit('" + token + "')", delay, false);
        } catch (e) {
            alert("Could not schedule Save & Quit: " + e.toString());
            return;
        }
        QF.quit = { at: nowMs() + delay, token: token, taskId: id, save: save, ask: ask };
        QF.data.settings.quitMinutes = mins;
        QF.data.settings.quitSave = save;
        QF.data.settings.quitAsk = ask;
        saveData();
        refreshUI();
    }

    function cancelSaveQuit() {
        var q = QF.quit;
        if (!q) return;
        try { if (q.taskId) app.cancelTask(q.taskId); } catch (e) {}
        QF.quit = null;
        refreshUI();
    }

    function openSaveQuit() {
        var st = QF.data.settings;
        var dlg = new Window("dialog", "Save & Quit");
        dlg.orientation = "column";
        dlg.alignChildren = ["fill", "top"];
        dlg.margins = 14;
        dlg.spacing = 10;

        var g = dlg.add("group");
        g.alignChildren = ["left", "center"];
        g.add("statictext", undefined, "Close After Effects in");
        var eMin = g.add("edittext", undefined, String(st.quitMinutes || 30));
        eMin.preferredSize = [60, 22];
        g.add("statictext", undefined, "minutes");

        var cSave = dlg.add("checkbox", undefined, "Save the project first");
        cSave.value = (st.quitSave !== false);
        var cAsk = dlg.add("checkbox", undefined, "Ask \"Are you sure?\" before closing");
        cAsk.value = (st.quitAsk !== false);

        var note = dlg.add("statictext", undefined,
            "The work timer is stopped and saved first. An unsaved project is saved into Documents/QuickFlow. " +
            "Don't leave another dialog open when the time is up.", { multiline: true });
        note.preferredSize = [300, 56];

        var bg = dlg.add("group");
        bg.alignment = ["right", "top"];
        bg.add("button", undefined, "Start", { name: "ok" });
        bg.add("button", undefined, "Cancel", { name: "cancel" });
        if (dlg.show() !== 1) return;

        var mins = parseFloat(eMin.text);
        if (isNaN(mins) || mins <= 0 || mins > 10080) {
            alert("Please type a number of minutes between 1 and 10080.");
            return;
        }
        armSaveQuit(mins, cSave.value, cAsk.value);
    }

    function toggleSaveQuit() {
        if (QF.quit) cancelSaveQuit(); else openSaveQuit();
    }

    // Popup with all projects, their sessions and the extra actions
    function openProjects() {
        var ui = QF.pui = {};
        var dlg = new Window("dialog", "Projects");
        dlg.orientation = "column";
        dlg.alignChildren = ["fill", "top"];
        dlg.margins = 12;
        dlg.spacing = 8;

        ui.dd = dlg.add("dropdownlist", undefined, []);
        ui.dd.preferredSize = [320, 24];
        ui.dd.helpTip = "> marks the project that is open now.";
        ui.dd.onChange = function () { refreshSessions(); };

        ui.list = dlg.add("listbox", undefined, []);
        ui.list.preferredSize = [320, 140];

        function btnRow(items) {
            var g = dlg.add("group");
            g.alignChildren = ["fill", "center"];
            for (var i = 0; i < items.length; i++) {
                var b = g.add("button", undefined, items[i][0]);
                b.helpTip = items[i][1];
                b.onClick = safeRun(items[i][2]);
            }
        }
        btnRow([
            ["Merge here",     "Merge the selected project's time into the project open now.", mergeSelectedIntoCurrent],
            ["Delete project", "Delete the selected project from the JSON.", deleteSelected],
            ["Delete session", "Delete the session selected in the list.", deleteSession]
        ]);
        btnRow([
            ["Stats",      "Last 7 days, today by project, averages, earnings.", showStats],
            ["Settings",   "Daily goal, break reminder, hourly rate, estimate.", openSettings],
            ["Export CSV", "Export all sessions to CSV.", exportCSV]
        ]);
        btnRow([
            ["JSON folder", "Open the folder with quickflow_data.json.", openDataFolder],
            ["Close",       "Close", function () { dlg.close(); }]
        ]);

        refreshProjects();
        dlg.show();
        ui.dd = null;
        ui.list = null;
        QF.pui = null;
    }

    // ---------- start-up ----------
    if (!QF.data) {
        QF.data = loadData();
        // AE was closed / crashed while the timer was running -> keep the time up to the last heartbeat
        if (QF.data.active) commitActive("recover");
    }
    ensureProject(projectInfo());
    pruneEmpty();
    QF.lastKey = projectInfo().key;
    if (!saveData()) {
        if (!QF.warned) {
            QF.warned = true;
            alert("QuickFlow could not write its JSON file:\n" + DATA_PATH +
                  "\n\nEnable Preferences > Scripting & Expressions > \"Allow Scripts to Write Files and Access Network\" so work time can be saved.");
        }
    }
    if (QF.taskId) { try { app.cancelTask(QF.taskId); } catch (eCancel) {} QF.taskId = 0; }
    try { QF.lastNumItems = app.project.numItems; } catch (eN) { QF.lastNumItems = -1; }
    QF.knownKeys = {};

    // ---------------------------------------------------------------------
    //  Extra Tab: Purge, Clean, Snapshot, Un-Precomp
    // ---------------------------------------------------------------------
    function purgeMemory() {
        var freed = "";
        try {
            // 1. Purge After Effects internal memory & image caches
            if (typeof PurgeTarget !== "undefined") {
                try { app.purge(PurgeTarget.ALL_CACHES); } catch (e1) {}
                try { app.purge(PurgeTarget.IMAGE_CACHES); } catch (e2) {}
                try { app.purge(PurgeTarget.SNAPSHOT_CACHES); } catch (e3) {}
            }

            // 2. Clear physical Disk Cache files from disk (the 15 GB cache shown in Clear Disk Cache dialog)
            var dDir = Folder.temp.fsName;
            var prefKeys = ["Folder 7", "Folder 8", "Folder 6", "Folder 9", "Folder 5"];
            for (var k = 0; k < prefKeys.length; k++) {
                try {
                    if (app.preferences.havePref("Disk Cache Controls", prefKeys[k])) {
                        var p = app.preferences.getPrefAsString("Disk Cache Controls", prefKeys[k]);
                        if (p && p.length > 0) { dDir = p; break; }
                    }
                } catch (ePref) {}
            }

            var extFolder = new File($.fileName).parent.parent;
            var isWin = ($.os.indexOf("Windows") !== -1);

            if (isWin) {
                var script = new File(extFolder.fsName + "/js/purge_cache.ps1");
                if (script.exists) {
                    var cmd = 'cmd.exe /c powershell.exe -NoProfile -ExecutionPolicy Bypass -File "' + script.fsName + '" "' + dDir + '"';
                    freed = system.callSystem(cmd);
                    if (freed) freed = freed.replace(/[\r\n\s]+$/, "").replace(/^[\r\n\s]+/, "");
                }
            } else {
                var macCmd = 'rm -rf "' + dDir + '/Adobe/After Effects"/*/Disk\\ Cache* >/dev/null 2>&1';
                system.callSystem(macCmd);
                freed = "Disk Cache";
            }
        } catch (e) {
            alert("Purge error: " + e.toString());
            return;
        }

        if (freed && freed.length > 0 && freed !== "0 MB") {
            alert("One-Click Purge Complete!\n\nDeleted " + freed + " from your Disk Cache\nand flushed all RAM & image caches.");
        } else {
            alert("One-Click Purge Complete!\n\nDisk cache is clean, and all RAM & image caches have been flushed.");
        }
    }

    function cleanProject() {
        if (!app.project) {
            alert("Please open a project first.");
            return;
        }
        app.beginUndoGroup("QuickFlow: Clean Project");
        try {
            var count = app.project.removeUnusedFootage();
            if (count > 0) {
                alert("Clean Project Complete!\nRemoved " + count + " unused item" + (count === 1 ? "" : "s") + " from the project.");
            } else {
                alert("Clean Project:\nYour project is already clean! No unused footage or comps found.");
            }
        } catch (e) {
            alert("Clean Project error:\n" + e.toString());
        } finally {
            app.endUndoGroup();
        }
    }

    function snapshotProject(isAuto) {
        if (!app.project) {
            if (!isAuto) alert("Please open a project first.");
            return false;
        }
        var f = null;
        try { f = app.project.file; } catch (e) {}
        if (!f || !f.exists) {
            if (!isAuto) alert("Please save your project first before creating a snapshot (File > Save).");
            return false;
        }

        try {
            app.project.save();

            var projDir = f.parent;
            var backupDir = new Folder(projDir.fsName + "/_Backups");
            if (!backupDir.exists) backupDir.create();

            var d = new Date();
            function pad(n) { return (n < 10 ? "0" : "") + n; }
            var ts = d.getFullYear() + "" + pad(d.getMonth() + 1) + "" + pad(d.getDate()) + "_" +
                     pad(d.getHours()) + "" + pad(d.getMinutes()) + "" + pad(d.getSeconds());

            var baseName = f.name.replace(/\.aep$/i, "");
            var backupFile = new File(backupDir.fsName + "/" + baseName + "_backup_" + ts + ".aep");

            if (f.copy(backupFile.fsName)) {
                if (!isAuto) {
                    alert("Snapshot Created!\n\nBackup saved to:\n" + backupFile.fsName);
                } else {
                    flashStatus("Backup saved (" + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ")");
                }
                return true;
            } else {
                if (!isAuto) alert("Could not create backup snapshot file:\n" + backupFile.fsName);
                return false;
            }
        } catch (e) {
            if (!isAuto) alert("Snapshot error:\n" + e.toString());
            return false;
        }
    }

    function unPrecomp() {
        var comp = app.project ? app.project.activeItem : null;
        if (!(comp instanceof CompItem)) {
            alert("Please open or select a composition first.");
            return;
        }
        var sel = comp.selectedLayers;
        if (!sel || sel.length === 0) {
            alert("Please select a pre-composed layer to extract.");
            return;
        }

        var targets = [];
        for (var i = 0; i < sel.length; i++) {
            var lyr = sel[i];
            if (lyr instanceof AVLayer && lyr.source instanceof CompItem) {
                targets.push(lyr);
            }
        }
        if (targets.length === 0) {
            alert("Selected layer is not a pre-composition.\nPlease select a layer that has a composition source.");
            return;
        }

        // Sort descending by index so extracting/removing doesn't affect earlier layers
        targets.sort(function (a, b) { return b.index - a.index; });

        app.beginUndoGroup("QuickFlow: Un-Precomp");
        var allExtracted = [];
        var failed = 0;

        try {
            // Helper to get a transform property safely
            function getProp(layer, propName) {
                try {
                    var g = layer.property("ADBE Transform Group") || layer.property("Transform");
                    if (g) {
                        var p = g.property("ADBE " + propName) || g.property(propName);
                        if (p) return p;
                    }
                    return layer.property(propName);
                } catch (e) {
                    return null;
                }
            }

            function getVal(prop, def) {
                try {
                    if (prop && prop.value !== undefined) return prop.value;
                } catch (e) {}
                return def;
            }

            for (var t = 0; t < targets.length; t++) {
                var precompLayer = targets[t];
                var innerComp = precompLayer.source;
                if (!innerComp || innerComp.numLayers === 0) continue;

                var precompStartTime = precompLayer.startTime;
                var precompInPoint = precompLayer.inPoint;
                var precompOutPoint = precompLayer.outPoint;
                var wasTrimmed = (precompInPoint > precompStartTime || precompOutPoint < precompStartTime + innerComp.duration);

                // Check precomp transform / parenting
                var posProp = getProp(precompLayer, "Position");
                var scProp = getProp(precompLayer, "Scale");
                var rotProp = getProp(precompLayer, "Rotation");
                var apProp = getProp(precompLayer, "Anchor Point");

                var pPos = getVal(posProp, [comp.width / 2, comp.height / 2]);
                var pScale = getVal(scProp, [100, 100]);
                var pRot = getVal(rotProp, 0);
                var pAp = getVal(apProp, [innerComp.width / 2, innerComp.height / 2]);

                var hasParent = (precompLayer.parent !== null);
                var hasKeys = (posProp && posProp.numKeys > 0) || (scProp && scProp.numKeys > 0) || (rotProp && rotProp.numKeys > 0);
                var isPosDef = (Math.abs(pPos[0] - comp.width / 2) < 0.5 && Math.abs(pPos[1] - comp.height / 2) < 0.5);
                var isApDef = (Math.abs(pAp[0] - innerComp.width / 2) < 0.5 && Math.abs(pAp[1] - innerComp.height / 2) < 0.5);
                var isScDef = (Math.abs(pScale[0] - 100) < 0.5 && Math.abs(pScale[1] - 100) < 0.5);
                var isRotDef = (Math.abs(Number(pRot)) < 0.01);
                var hasTransform = hasParent || hasKeys || !isPosDef || !isApDef || !isScDef || !isRotDef;

                // 1. Gather inner comp layer metadata and unlock if needed
                var layerInfos = [];
                for (var u = 1; u <= innerComp.numLayers; u++) {
                    var sLayer = innerComp.layer(u);
                    var wasLocked = false;
                    try {
                        wasLocked = sLayer.locked;
                        if (wasLocked) sLayer.locked = false;
                    } catch (eL) {}

                    var parentIdx = -1;
                    try {
                        if (sLayer.parent) parentIdx = sLayer.parent.index;
                    } catch (eP) {}

                    layerInfos.push({
                        innerIndex: u,
                        sourceLayer: sLayer,
                        parentIndex: parentIdx,
                        startTime: sLayer.startTime,
                        inPoint: sLayer.inPoint,
                        outPoint: sLayer.outPoint,
                        wasLocked: wasLocked
                    });
                }

                // 2. Copy layers into comp using native copyToComp
                var copiedLayers = [];
                var innerIndexToNewLayer = {};
                var insertAfter = null;

                for (var c = 0; c < layerInfos.length; c++) {
                    var info = layerInfos[c];
                    try {
                        info.sourceLayer.copyToComp(comp);
                        var newL = comp.layer(1); // copyToComp always places the new layer at index 1

                        if (c === 0) {
                            newL.moveBefore(precompLayer);
                        } else {
                            newL.moveAfter(insertAfter);
                        }
                        insertAfter = newL;
                        innerIndexToNewLayer[info.innerIndex] = newL;
                        copiedLayers.push({ layer: newL, info: info });
                    } catch (eCopy) {
                        failed++;
                    }
                }

                // Restore locked state on original inner comp layers
                for (var r = 0; r < layerInfos.length; r++) {
                    try {
                        if (layerInfos[r].wasLocked) layerInfos[r].sourceLayer.locked = true;
                    } catch (eRL) {}
                }

                if (copiedLayers.length === 0) continue;

                // 3. Re-link internal parents among copied layers
                for (var k = 0; k < copiedLayers.length; k++) {
                    var cp = copiedLayers[k];
                    if (cp.info.parentIndex > 0 && innerIndexToNewLayer[cp.info.parentIndex]) {
                        try {
                            cp.layer.parent = innerIndexToNewLayer[cp.info.parentIndex];
                        } catch (eRelink) {}
                    }
                }

                // 4. Restore timing and trim if precomp was trimmed
                for (var tm = 0; tm < copiedLayers.length; tm++) {
                    var cl = copiedLayers[tm].layer;
                    var cinf = copiedLayers[tm].info;
                    try {
                        cl.startTime = cinf.startTime + precompStartTime;
                        cl.inPoint = cinf.inPoint + precompStartTime;
                        cl.outPoint = cinf.outPoint + precompStartTime;

                        if (wasTrimmed) {
                            if (cl.inPoint < precompInPoint) cl.inPoint = precompInPoint;
                            if (cl.outPoint > precompOutPoint) cl.outPoint = precompOutPoint;
                        }
                    } catch (eTime) {}
                }

                // 5. If precomp had transforms or parenting, create a master null and parent root layers to it
                if (hasTransform) {
                    try {
                        var masterNull = comp.layers.addNull();
                        masterNull.name = precompLayer.name + " [Master Transform]";
                        masterNull.startTime = precompStartTime;
                        masterNull.inPoint = precompInPoint;
                        masterNull.outPoint = precompOutPoint;

                        var nullAp = getProp(masterNull, "Anchor Point");
                        if (nullAp) { try { nullAp.setValue(pAp); } catch (eAP) {} }

                        var nullPos = getProp(masterNull, "Position");
                        if (nullPos) { try { nullPos.setValue(pPos); } catch (ePP) {} }

                        var nullSc = getProp(masterNull, "Scale");
                        if (nullSc) { try { nullSc.setValue(pScale); } catch (ePS) {} }

                        var nullRot = getProp(masterNull, "Rotation");
                        if (nullRot) { try { nullRot.setValue(pRot); } catch (ePR) {} }

                        if (precompLayer.parent) {
                            try { masterNull.parent = precompLayer.parent; } catch (ePPar) {}
                        }

                        masterNull.moveBefore(copiedLayers[0].layer);

                        // Parent only top-level (unparented) copied layers to masterNull
                        for (var par = 0; par < copiedLayers.length; par++) {
                            var ply = copiedLayers[par].layer;
                            if (!ply.parent) {
                                try { ply.parent = masterNull; } catch (ePNull) {}
                            }
                        }
                    } catch (eNull) {}
                }

                // 6. Restore locked state on newly copied layers
                for (var lk = 0; lk < copiedLayers.length; lk++) {
                    try {
                        if (copiedLayers[lk].info.wasLocked) copiedLayers[lk].layer.locked = true;
                    } catch (eLk) {}
                }

                // 7. Remove the precomp layer
                try {
                    precompLayer.remove();
                } catch (eRem) {}

                // Collect for selection
                for (var al = 0; al < copiedLayers.length; al++) {
                    allExtracted.push(copiedLayers[al].layer);
                }
            }

            // Deselect all and select extracted layers
            for (var d = 1; d <= comp.numLayers; d++) {
                try { comp.layer(d).selected = false; } catch (eD) {}
            }
            for (var selIdx = 0; selIdx < allExtracted.length; selIdx++) {
                try {
                    if (!allExtracted[selIdx].locked) allExtracted[selIdx].selected = true;
                } catch (eSel) {}
            }
        } catch (e) {
            alert("Un-Precomp error: " + e.toString() + (e.line ? " (line " + e.line + ")" : ""));
        } finally {
            app.endUndoGroup();
        }
    }

    // Wraps a button handler: on any error it closes the undo group and shows a message
    function safeRun(fn) {
        return function () {
            try {
                return fn.apply(this, arguments);
            } catch (e) {
                try { app.endUndoGroup(); } catch (e2) {}
                alert("QuickFlow error: " + e.toString() + (e.line ? " (line " + e.line + ")" : ""));
            }
        };
    }

    // =====================================================================
    //  AEP & FFX Downgrader Native ScriptUI Dialog
    // =====================================================================
    var _qfDowngraderWin = null;

    function showDowngraderDialog() {
        if (_qfDowngraderWin !== null) {
            try {
                _qfDowngraderWin.show();
                _qfDowngraderWin.active = true;
                return _qfDowngraderWin;
            } catch (e) {
                _qfDowngraderWin = null;
            }
        }

        var win = new Window("palette", "QuickFlow — AEP & FFX Downgrader", undefined, { resizeable: false });
        _qfDowngraderWin = win;

        win.orientation = "column";
        win.alignChildren = ["fill", "top"];
        win.spacing = 10;
        win.margins = [16, 16, 16, 16];

        // 1. Header Group
        var titleGrp = win.add("group");
        titleGrp.orientation = "column";
        titleGrp.alignChildren = ["center", "center"];
        titleGrp.spacing = 2;

        var titleTxt = titleGrp.add("statictext", undefined, "AEP & FFX Downgrader");
        try { titleTxt.graphics.font = ScriptUI.newFont("Verdana", "BOLD", 13); } catch (eF) {}

        var subTxt = titleGrp.add("statictext", undefined, "Convert project and preset files offline to older AE versions");

        // Divider
        var d1 = win.add("panel");
        d1.alignment = ["fill", "top"];
        d1.maximumSize.height = 1;

        // 2. Target Version Section
        var verSection = win.add("group");
        verSection.orientation = "column";
        verSection.alignChildren = ["fill", "top"];
        verSection.spacing = 4;

        var verLabel = verSection.add("statictext", undefined, "Target Release Version:");
        try { verLabel.graphics.font = ScriptUI.newFont("Verdana", "BOLD", 10); } catch (eVL) {}

        var verList = [
            "AE 2020 – 2022 (v17–v22) [0x5D]",
            "AE 2023 (v23) [0x5E]",
            "AE 2024 (v24) [0x5F]",
            "AE 2025 (v25) [0x60]",
            "AE 2026 (v26) [0x61]",
            "AE 2019 (v16) [0x5D]",
            "AE 2018 (v15 - ffx) [0x56]",
            "AE 2017 (v14 - ffx) [0x55]"
        ];
        var verYears = ["2022", "2023", "2024", "2025", "2026", "2019", "2018", "2017"];

        var verDrop = verSection.add("dropdownlist", [0, 0, 310, 25], verList);
        verDrop.selection = 0;

        // Divider
        var d2 = win.add("panel");
        d2.alignment = ["fill", "top"];
        d2.maximumSize.height = 1;

        // 3. File Selection Section
        var fileSection = win.add("group");
        fileSection.orientation = "column";
        fileSection.alignChildren = ["fill", "top"];
        fileSection.spacing = 6;

        var fileLabel = fileSection.add("statictext", undefined, "Select File to Downgrade:");
        try { fileLabel.graphics.font = ScriptUI.newFont("Verdana", "BOLD", 10); } catch (eFL) {}

        var fileBtnGrp = fileSection.add("group");
        fileBtnGrp.orientation = "row";
        fileBtnGrp.alignChildren = ["fill", "center"];
        fileBtnGrp.spacing = 8;

        var btnBrowse = fileBtnGrp.add("button", undefined, "Browse File (.aep / .ffx)...");
        var btnActive = fileBtnGrp.add("button", undefined, "Use Active Project");

        var fileDisplay = fileSection.add("edittext", [0, 0, 310, 22], "[ No file selected ]", { readonly: true });
        var fileMetaTxt = fileSection.add("statictext", [0, 0, 310, 16], "Choose a file above to begin.");

        var currentSelectedFile = null;

        function updateFileInfo(fileObj) {
            if (!fileObj || !fileObj.exists) return;
            currentSelectedFile = fileObj;
            fileDisplay.text = fileObj.fsName;
            var szMb = (fileObj.length / (1024 * 1024)).toFixed(2);
            fileMetaTxt.text = fileObj.name + " (" + szMb + " MB)";
            btnConvert.enabled = true;
            statusTxt.text = "Ready to downgrade.";
        }

        btnBrowse.onClick = function () {
            var f = File.openDialog("Select After Effects Project or Preset", "Adobe Files:*.aep;*.ffx,All Files:*.*");
            if (f) updateFileInfo(f);
        };

        btnActive.onClick = function () {
            if (!app.project || !app.project.file) {
                alert("Please save your project first so it has a file on disk.");
                return;
            }
            try { app.project.save(); } catch (e) {}
            updateFileInfo(app.project.file);
        };

        // Divider
        var d3 = win.add("panel");
        d3.alignment = ["fill", "top"];
        d3.maximumSize.height = 1;

        // 4. Status Line
        var statusGrp = win.add("group");
        statusGrp.orientation = "row";
        statusGrp.alignChildren = ["center", "center"];
        var statusTxt = statusGrp.add("statictext", [0, 0, 310, 18], "Waiting for file selection...", { justify: "center" });

        // 5. Action Buttons
        var actionGrp = win.add("group");
        actionGrp.orientation = "row";
        actionGrp.alignChildren = ["right", "center"];
        actionGrp.spacing = 10;

        var btnConvert = actionGrp.add("button", undefined, "Downgrade & Save As...");
        btnConvert.enabled = false;
        var btnClose = actionGrp.add("button", undefined, "Close");

        btnConvert.onClick = function () {
            if (!currentSelectedFile || !currentSelectedFile.exists) {
                alert("Please select a file first.");
                return;
            }

            var selIndex = verDrop.selection ? verDrop.selection.index : 0;
            var targetYear = verYears[selIndex];

            var origName = currentSelectedFile.name;
            var ext = origName.substring(origName.lastIndexOf("."));
            var base = origName.substring(0, origName.lastIndexOf("."));

            var saveFile = currentSelectedFile.saveDlg("Save Downgraded File", "After Effects Files:*" + ext);
            if (!saveFile) return;

            statusTxt.text = "Downgrading... please wait";
            win.update();

            // 1. Run conversion via Node CLI if available
            var scriptFolder = new File($.fileName).parent.parent;
            var cliFile = new File(scriptFolder.fsName + "/js/downgrader_cli.js");

            if (cliFile.exists) {
                try {
                    var cmd = 'node "' + cliFile.fsName + '" "' + currentSelectedFile.fsName + '" "' + saveFile.fsName + '" ' + targetYear;
                    app.system(cmd);
                    if (saveFile.exists && saveFile.length > 0) {
                        statusTxt.text = "Success! Saved downgraded file.";
                        alert("Project successfully downgraded to AE " + targetYear + "!\n\nSaved to:\n" + saveFile.fsName);
                        return;
                    }
                } catch (eNode) {}
            }

            // 2. Pure ExtendScript fallback
            try {
                var res = patchFilePureExtendScript(currentSelectedFile, saveFile, targetYear);
                if (res.ok && saveFile.exists && saveFile.length > 0) {
                    statusTxt.text = "Success! Saved downgraded file.";
                    alert("Project successfully downgraded to AE " + targetYear + "!\n\nSaved to:\n" + saveFile.fsName);
                    return;
                } else {
                    alert("Conversion error: " + (res.error || "Unknown error"));
                }
            } catch (ePure) {
                alert("Conversion failed:\n" + ePure.toString());
            }

            statusTxt.text = "Conversion failed.";
        };

        btnClose.onClick = function () {
            win.close();
            _qfDowngraderWin = null;
        };

        win.onClose = function () {
            _qfDowngraderWin = null;
        };

        win.center();
        win.show();
        return win;
    }

    function patchFilePureExtendScript(srcFile, dstFile, targetYear) {
        var aepMarkers = { "2019": 0x5D, "2020": 0x5D, "2021": 0x5D, "2022": 0x5D, "2023": 0x5E, "2024": 0x5F, "2025": 0x60, "2026": 0x61 };
        var ffxMarkers = { "2017": 0x55, "2018": 0x56, "2019": 0x57, "2020": 0x58, "2021": 0x59, "2022": 0x5D, "2023": 0x5E, "2024": 0x5F, "2025": 0x60, "2026": 0x61 };

        var ext = srcFile.name.substring(srcFile.name.lastIndexOf(".")).toLowerCase();
        var isAep = (ext === ".aep");
        var targetMarker = isAep ? aepMarkers[targetYear] : ffxMarkers[targetYear];
        if (targetMarker === undefined) return { ok: false, error: "Invalid target year: " + targetYear };

        if (!srcFile.copy(dstFile)) {
            return { ok: false, error: "Could not create destination file copy" };
        }

        dstFile.encoding = "BINARY";
        if (!dstFile.open("e")) {
            return { ok: false, error: "Could not open destination file in edit mode" };
        }

        dstFile.seek(0, 0);
        var headerBlock = dstFile.read(1024);
        var headIdx = headerBlock.indexOf("head");
        if (headIdx < 0) {
            dstFile.close();
            return { ok: false, error: "Missing head chunk" };
        }

        var verOffset = isAep ? (headIdx + 9) : (headIdx + 15);
        dstFile.seek(verOffset, 0);
        var origVer = dstFile.read(1).charCodeAt(0);

        // Patch header version byte
        dstFile.seek(verOffset, 0);
        dstFile.write(String.fromCharCode(targetMarker));

        var isDowngrading2023 = (isAep && origVer >= 0x5E && targetMarker <= 0x5D);
        var ldtaPatched = 0;

        if (isDowngrading2023) {
            var chunkSize = 65536;
            var offset = 0;
            var totalLen = dstFile.length;

            while (offset < totalLen) {
                dstFile.seek(offset, 0);
                var block = dstFile.read(chunkSize + 16);
                if (!block || block.length < 4) break;

                var pos = 0;
                while ((pos = block.indexOf("ldta", pos)) !== -1) {
                    var ldtaAbs = offset + pos;
                    dstFile.seek(ldtaAbs + 4, 0);
                    var szBytes = dstFile.read(4);
                    if (szBytes.length === 4) {
                        var sz = (szBytes.charCodeAt(0) << 24) | (szBytes.charCodeAt(1) << 16) | (szBytes.charCodeAt(2) << 8) | szBytes.charCodeAt(3);
                        if (sz === 0xA4) {
                            var utf8Pos = ldtaAbs + 8 + 164;
                            dstFile.seek(utf8Pos, 0);
                            var uTag = dstFile.read(4);
                            if (uTag === "Utf8") {
                                var uLenBytes = dstFile.read(4);
                                var uLen = (uLenBytes.charCodeAt(0) << 24) | (uLenBytes.charCodeAt(1) << 16) | (uLenBytes.charCodeAt(2) << 8) | uLenBytes.charCodeAt(3);
                                var totalUtfChunk = 8 + uLen;
                                if (totalUtfChunk % 2 !== 0) totalUtfChunk++;

                                dstFile.seek(utf8Pos, 0);
                                var utfBytes = dstFile.read(totalUtfChunk);

                                // Rewrite ldta chunk length to 156 (0x9C)
                                dstFile.seek(ldtaAbs + 4, 0);
                                dstFile.write(String.fromCharCode(0, 0, 0, 0x9C));

                                // Shift Utf8 chunk 8 bytes left
                                dstFile.seek(ldtaAbs + 8 + 156, 0);
                                dstFile.write(utfBytes);

                                // Write 8-byte JUNK chunk
                                dstFile.write("JUNK" + String.fromCharCode(0, 0, 0, 0));
                                ldtaPatched++;
                            }
                        }
                    }
                    pos += 4;
                }
                offset += chunkSize;
            }
        }

        dstFile.close();
        return { ok: true, origVer: origVer, targetVer: targetMarker, ldtaPatched: ldtaPatched };
    }

    // =====================================================================
    //  Auto-save with versions:  <project>_v001.aep, _v002 ... in a _Versions folder
    // =====================================================================
    function flashStatus(text, ms) { QF.flash = { text: text, until: nowMs() + (ms || 8000) }; }
    function zpad(n, d) { var s = String(n); while (s.length < d) s = "0" + s; return s; }
    function escRe(s) { return String(s).replace(/[.*+?^${}()|\[\]\\\/]/g, "\\$&"); }
    function decName(s) { try { return decodeURI(s); } catch (e) { return String(s); } }

    function saveVersion(isAuto, keep) {
        if (!app.project) { if (!isAuto) alert("Please open a project first."); return false; }
        var f = null;
        try { f = app.project.file; } catch (e0) {}
        if (!f || !f.exists) {
            if (!isAuto) alert("Please save your project first (File > Save).");
            return false;
        }
        try {
            app.project.save();
            var dir = new Folder(f.parent.fsName + "/_Versions");
            if (!dir.exists) dir.create();

            var base = decName(f.name).replace(/\.aep$/i, "");
            var re = new RegExp("^" + escRe(base) + "_v(\\d+)\\.aep$", "i");
            var found = [], maxN = 0, files = dir.getFiles(), i, m, n;
            for (i = 0; i < files.length; i++) {
                if (!(files[i] instanceof File)) continue;
                m = re.exec(decName(files[i].name));
                if (m) {
                    n = parseInt(m[1], 10);
                    found.push({ n: n, file: files[i] });
                    if (n > maxN) maxN = n;
                }
            }
            var num = maxN + 1;
            var tag = "v" + zpad(num, 3);
            var vf = new File(dir.fsName + "/" + base + "_" + tag + ".aep");
            if (!f.copy(vf.fsName)) {
                if (!isAuto) alert("Could not write the version file:\n" + vf.fsName);
                return false;
            }
            found.push({ n: num, file: vf });

            // keep only the newest N versions (0 = keep all)
            keep = Number(keep) || 0;
            if (keep > 0 && found.length > keep) {
                found.sort(function (a, b) { return a.n - b.n; });
                var extra = found.length - keep;
                for (i = 0; i < extra; i++) { try { found[i].file.remove(); } catch (eR) {} }
            }

            var d = new Date();
            if (isAuto) flashStatus("Version " + tag + " saved (" + pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ")");
            else alert("Version " + tag + " saved!\n\n" + vf.fsName + (keep > 0 ? "\n\n(Keeping the newest " + keep + " versions.)" : ""));
            return true;
        } catch (e) {
            if (!isAuto) alert("Save Version error:\n" + e.toString());
            return false;
        }
    }

    // =====================================================================
    //  Layer tools: bulk rename
    // =====================================================================
    function activeCompOrAlert() {
        var comp = null;
        try { comp = app.project ? app.project.activeItem : null; } catch (e) {}
        if (!(comp instanceof CompItem)) { alert("Please open a composition first."); return null; }
        return comp;
    }

    // =====================================================================
    //  ENHANCED LAYER RENAMER
    // =====================================================================
    function renameLayers() {
        var comp = activeCompOrAlert();
        if (!comp) return;
        var sel = [], i;
        for (i = 0; i < comp.selectedLayers.length; i++) sel.push(comp.selectedLayers[i]);
        if (!sel.length) {
            alert("Please select one or more layers in the active composition to rename.");
            return;
        }
        sel.sort(function (a, b) { return a.index - b.index; });

        // 1-Click: If clicked without Shift, instantly rename selected layers to 1, 2, 3, 4, 5...
        if (!$.global.__QF_shift) {
            app.beginUndoGroup("QuickFlow: Number Layers 1, 2, 3...");
            try {
                for (i = 0; i < sel.length; i++) {
                    try { sel[i].name = String(i + 1); } catch (eR) {}
                }
            } finally {
                app.endUndoGroup();
            }
            return;
        }

        var st = QF.renameSt || (QF.renameSt = {
            base: "",
            prefix: "",
            suffix: "",
            find: "",
            repl: "",
            matchCase: false,
            num: false,
            start: 1,
            digits: 2,
            sep: "_",
            numPos: "end",
            caseMode: "none",
            trim: true
        });

        var dlg = new Window("dialog", "QuickFlow - Layer Renamer (" + sel.length + " layer" + (sel.length === 1 ? "" : "s") + ")");
        dlg.orientation = "column";
        dlg.alignChildren = "fill";
        dlg.spacing = 10;
        dlg.margins = 14;

        // 1. Base Name & Prefix / Suffix
        var pName = dlg.add("panel", undefined, "New Name, Prefix & Suffix");
        pName.orientation = "column";
        pName.alignChildren = "fill";
        pName.spacing = 6;
        pName.margins = 10;

        var gBase = pName.add("group");
        gBase.alignChildren = ["left", "center"];
        var lblBase = gBase.add("statictext", undefined, "New Name:");
        lblBase.preferredSize.width = 75;
        var eBase = gBase.add("edittext", undefined, st.base);
        eBase.preferredSize.width = 230;
        var lblHint = gBase.add("statictext", undefined, "(leave empty to keep original name)");

        var gPreSuf = pName.add("group");
        gPreSuf.alignChildren = ["left", "center"];
        var lblPre = gPreSuf.add("statictext", undefined, "Prefix:");
        lblPre.preferredSize.width = 75;
        var ePre = gPreSuf.add("edittext", undefined, st.prefix);
        ePre.preferredSize.width = 135;

        var lblSuf = gPreSuf.add("statictext", undefined, "Suffix:");
        lblSuf.preferredSize.width = 45;
        var eSuf = gPreSuf.add("edittext", undefined, st.suffix);
        eSuf.preferredSize.width = 135;

        // 2. Find & Replace
        var pFind = dlg.add("panel", undefined, "Find & Replace");
        pFind.orientation = "column";
        pFind.alignChildren = "fill";
        pFind.spacing = 6;
        pFind.margins = 10;

        var gFind = pFind.add("group");
        gFind.alignChildren = ["left", "center"];
        var lblFind = gFind.add("statictext", undefined, "Find:");
        lblFind.preferredSize.width = 75;
        var eFind = gFind.add("edittext", undefined, st.find);
        eFind.preferredSize.width = 135;

        var lblRepl = gFind.add("statictext", undefined, "Replace:");
        lblRepl.preferredSize.width = 50;
        var eRepl = gFind.add("edittext", undefined, st.repl);
        eRepl.preferredSize.width = 135;

        var cMatchCase = gFind.add("checkbox", undefined, "Match Case");
        cMatchCase.value = !!st.matchCase;

        // 3. Numbering & Formatting
        var pNum = dlg.add("panel", undefined, "Numbering & Case Formatting");
        pNum.orientation = "column";
        pNum.alignChildren = "fill";
        pNum.spacing = 6;
        pNum.margins = 10;

        var gNum = pNum.add("group");
        gNum.alignChildren = ["left", "center"];
        var cNum = gNum.add("checkbox", undefined, "Numbering:");
        cNum.preferredSize.width = 85;
        cNum.value = !!st.num;

        gNum.add("statictext", undefined, "Start:");
        var eStart = gNum.add("edittext", undefined, String(st.start || 1));
        eStart.preferredSize.width = 35;

        gNum.add("statictext", undefined, "Digits:");
        var dDigits = gNum.add("dropdownlist", undefined, ["1 (1, 2)", "2 (01, 02)", "3 (001)", "4 (0001)"]);
        var digIndex = (st.digits && st.digits >= 1 && st.digits <= 4) ? (st.digits - 1) : 1;
        dDigits.selection = digIndex;
        dDigits.preferredSize.width = 90;

        gNum.add("statictext", undefined, "Sep:");
        var dSep = gNum.add("dropdownlist", undefined, ["_ (Underscore)", "- (Hyphen)", "  (Space)", ". (Dot)", "None"]);
        var sepIdxMap = { "_": 0, "-": 1, " ": 2, ".": 3, "": 4 };
        dSep.selection = (st.sep in sepIdxMap) ? sepIdxMap[st.sep] : 0;
        dSep.preferredSize.width = 105;

        var dPos = gNum.add("dropdownlist", undefined, ["End (Name_01)", "Front (01_Name)"]);
        dPos.selection = (st.numPos === "front") ? 1 : 0;
        dPos.preferredSize.width = 115;

        var gFormat = pNum.add("group");
        gFormat.alignChildren = ["left", "center"];
        var lblCase = gFormat.add("statictext", undefined, "Change Case:");
        lblCase.preferredSize.width = 85;
        var dCase = gFormat.add("dropdownlist", undefined, ["(No Change)", "UPPERCASE", "lowercase", "Title Case"]);
        var caseIdxMap = { "none": 0, "uppercase": 1, "lowercase": 2, "title": 3 };
        dCase.selection = (st.caseMode in caseIdxMap) ? caseIdxMap[st.caseMode] : 0;
        dCase.preferredSize.width = 130;

        var cTrim = gFormat.add("checkbox", undefined, "Trim outer whitespace");
        cTrim.value = (st.trim !== false);

        // 4. Multi-Row Live Preview
        var pPrev = dlg.add("panel", undefined, "Live Preview");
        pPrev.orientation = "column";
        pPrev.alignChildren = "fill";
        pPrev.spacing = 4;
        pPrev.margins = 10;

        var prevList = pPrev.add("listbox", undefined, [], {
            numberOfColumns: 2,
            showHeaders: true,
            columnTitles: ["Original Layer Name", "Renamed To"],
            columnWidths: [240, 275]
        });
        prevList.preferredSize = [525, 115];

        // 5. Action Buttons
        var gBot = dlg.add("group");
        gBot.alignChildren = ["fill", "center"];

        var bQuick123 = gBot.add("button", undefined, "⚡ 1, 2, 3...");
        bQuick123.preferredSize.width = 85;
        bQuick123.helpTip = "Set all layers to 1, 2, 3, 4, 5...";

        var bReset = gBot.add("button", undefined, "Reset Fields");
        bReset.preferredSize.width = 90;

        var gRight = gBot.add("group");
        gRight.alignment = "right";
        var bCancel = gRight.add("button", undefined, "Cancel", { name: "cancel" });
        bCancel.preferredSize.width = 85;
        var bOk = gRight.add("button", undefined, "Rename Layers (" + sel.length + ")", { name: "ok" });
        bOk.preferredSize.width = 150;

        function getDigits() {
            return (dDigits.selection ? dDigits.selection.index + 1 : 2);
        }
        function getSep() {
            var idx = dSep.selection ? dSep.selection.index : 0;
            var arr = ["_", "-", " ", ".", ""];
            return arr[idx] !== undefined ? arr[idx] : "_";
        }
        function getCaseMode() {
            var idx = dCase.selection ? dCase.selection.index : 0;
            var arr = ["none", "uppercase", "lowercase", "title"];
            return arr[idx] || "none";
        }
        function getStartNum() {
            var v = parseInt(eStart.text, 10);
            return isNaN(v) ? 1 : v;
        }

        function buildName(origName, idx) {
            var name = origName;
            if (eBase.text && eBase.text.length) {
                name = eBase.text;
            }

            if (eFind.text && eFind.text.length) {
                var findVal = eFind.text;
                var replVal = eRepl.text || "";
                if (cMatchCase.value) {
                    name = name.split(findVal).join(replVal);
                } else {
                var esc = findVal.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
                    try {
                        name = name.replace(new RegExp(esc, "gi"), replVal);
                    } catch (eRx) {
                        name = name.split(findVal).join(replVal);
                    }
                }
            }

            var cm = getCaseMode();
            if (cm === "uppercase") name = name.toUpperCase();
            else if (cm === "lowercase") name = name.toLowerCase();
            else if (cm === "title") {
                name = name.replace(/\w\S*/g, function (t) {
                    return t.charAt(0).toUpperCase() + t.substr(1).toLowerCase();
                });
            }

            if (cTrim.value) {
                name = name.replace(/^\s+|\s+$/g, "");
            }

            name = (ePre.text || "") + name + (eSuf.text || "");

            if (cNum.value) {
                var sNum = zpad(getStartNum() + idx, getDigits());
                var sep = getSep();
                var isFront = (dPos.selection && dPos.selection.index === 1);
                if (isFront) {
                    name = sNum + sep + name;
                } else {
                    name = name + sep + sNum;
                }
            }

            return name;
        }

        function updatePreview() {
            prevList.removeAll();
            var maxShow = Math.min(sel.length, 12);
            for (var k = 0; k < maxShow; k++) {
                var orig = sel[k].name;
                var ren = buildName(orig, k);
                var itm = prevList.add("item", orig);
                itm.subItems[0].text = ren;
            }
        }

        var textInputs = [eBase, ePre, eSuf, eFind, eRepl, eStart];
        for (i = 0; i < textInputs.length; i++) {
            textInputs[i].onChanging = updatePreview;
            textInputs[i].onChange = updatePreview;
        }

        cNum.onClick = updatePreview;
        cMatchCase.onClick = updatePreview;
        cTrim.onClick = updatePreview;
        dDigits.onChange = updatePreview;
        dSep.onChange = updatePreview;
        dPos.onChange = updatePreview;
        dCase.onChange = updatePreview;

        bQuick123.onClick = function () {
            app.beginUndoGroup("QuickFlow: Number Layers 1, 2, 3...");
            try {
                for (var q = 0; q < sel.length; q++) {
                    try { sel[q].name = String(q + 1); } catch (eQ) {}
                }
            } finally {
                app.endUndoGroup();
            }
            dlg.close();
        };

        bReset.onClick = function () {
            eBase.text = "";
            ePre.text = "";
            eSuf.text = "";
            eFind.text = "";
            eRepl.text = "";
            eStart.text = "1";
            cNum.value = false;
            cMatchCase.value = false;
            dCase.selection = 0;
            dSep.selection = 0;
            dDigits.selection = 1;
            dPos.selection = 0;
            updatePreview();
        };

        updatePreview();

        if (dlg.show() !== 1) return;

        // Save state
        st.base = eBase.text;
        st.prefix = ePre.text;
        st.suffix = eSuf.text;
        st.find = eFind.text;
        st.repl = eRepl.text;
        st.matchCase = !!cMatchCase.value;
        st.num = !!cNum.value;
        st.start = getStartNum();
        st.digits = getDigits();
        st.sep = getSep();
        st.numPos = (dPos.selection && dPos.selection.index === 1) ? "front" : "end";
        st.caseMode = getCaseMode();
        st.trim = !!cTrim.value;

        app.beginUndoGroup("QuickFlow: Rename Layers");
        var renamedCount = 0;
        try {
            for (i = 0; i < sel.length; i++) {
                var nn = buildName(sel[i].name, i);
                if (nn.length && nn !== sel[i].name) {
                    try {
                        sel[i].name = nn;
                        renamedCount++;
                    } catch (eRen) {}
                }
            }
        } finally {
            app.endUndoGroup();
        }
    }

    // =====================================================================
    //  ENHANCED FOOTAGE FINDER: MISSING & UNUSED MANAGEMENT
    // =====================================================================
    function baseFileName(p) { return String(p || "").replace(/^.*[\\\/]/, ""); }
    function decName(n) { return decodeURIComponent(String(n || "")); }
    function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

    function scanFootage() {
        var out = [], n = app.project.numItems, i;
        for (i = 1; i <= n; i++) {
            var it = app.project.item(i);
            if (!(it instanceof FootageItem)) continue;
            var src = null, missing = false, path = "", unused = false, usedCount = 0;
            try { src = it.mainSource; } catch (e0) {}
            try { missing = !!it.footageMissing; } catch (e1) {}
            if (src instanceof SolidSource) continue;
            try {
                if (missing) path = (src && src.missingFootagePath) ? String(src.missingFootagePath) : "";
                else if (src instanceof FileSource && src.file) path = src.file.fsName;
            } catch (e2) {}

            try {
                usedCount = it.usedIn ? it.usedIn.length : 0;
                unused = (usedCount === 0);
            } catch (e3) {
                unused = false;
                usedCount = 0;
            }

            // Keep all missing items, or items that are unused file sources
            if (missing || (unused && src instanceof FileSource)) {
                out.push({
                    item: it,
                    name: it.name,
                    path: path,
                    missing: missing,
                    unused: unused,
                    usedCount: usedCount
                });
            }
        }
        return out;
    }

    function indexFolder(root) {
        var map = {}, stack = [root], count = 0;
        while (stack.length && count < 60000) {
            var fo = stack.pop(), items = null, i;
            try { items = fo.getFiles(); } catch (e) { continue; }
            if (!items) continue;
            for (i = 0; i < items.length; i++) {
                if (items[i] instanceof Folder) {
                    var fn = decName(items[i].name);
                    if (fn !== "_Backups" && fn !== "_Versions") stack.push(items[i]);
                } else {
                    count++;
                    var k = decName(items[i].name).toLowerCase();
                    if (!hasOwn(map, k)) map[k] = items[i];
                }
            }
        }
        return map;
    }

    function findReplacement(row, index) {
        var nm = baseFileName(row.path).toLowerCase();
        if (nm && hasOwn(index, nm)) return index[nm];
        var m = /^(.*)\[(\d+)[-\u2013](\d+)\](.*)$/.exec(row.name);   // image sequence: name_[0001-0100].png
        if (m) {
            var first = (m[1] + m[2] + m[4]).toLowerCase();
            if (hasOwn(index, first)) return index[first];
        }
        var byName = String(row.name).toLowerCase();
        if (hasOwn(index, byName)) return index[byName];
        return null;
    }

    function showFootageFinder() {
        if (!app.project) { alert("Please open a project first."); return; }

        var allRows = [];
        var curFiltered = [];
        var activeFilter = "all"; // "all", "missing", "unused"

        var dlg = new Window("dialog", "QuickFlow - Footage Finder & Manager");
        dlg.orientation = "column";
        dlg.alignChildren = "fill";
        dlg.spacing = 10;
        dlg.margins = 14;

        // Top Summary Header
        var pHeader = dlg.add("panel", undefined, "Project Footage Overview");
        pHeader.orientation = "column";
        pHeader.alignChildren = "fill";
        pHeader.spacing = 6;
        pHeader.margins = 10;

        var gCounters = pHeader.add("group");
        gCounters.alignChildren = ["left", "center"];
        var lblMissing = gCounters.add("statictext", undefined, "● 0 Missing Footage");
        lblMissing.preferredSize.width = 160;
        var lblUnused = gCounters.add("statictext", undefined, "▲ 0 Unused Footage");
        lblUnused.preferredSize.width = 160;
        var lblTotal = gCounters.add("statictext", undefined, "Total Items: 0");
        lblTotal.preferredSize.width = 150;

        // Filter and Search Row
        var gFilterRow = dlg.add("group");
        gFilterRow.alignChildren = ["left", "center"];
        gFilterRow.add("statictext", undefined, "Filter:");

        var rAll = gFilterRow.add("radiobutton", undefined, "All Items");
        var rMissing = gFilterRow.add("radiobutton", undefined, "Missing Only");
        var rUnused = gFilterRow.add("radiobutton", undefined, "Unused Only");
        rAll.value = true;

        var gSearch = gFilterRow.add("group");
        gSearch.alignment = "right";
        gSearch.add("statictext", undefined, "Search:");
        var eSearch = gSearch.add("edittext", undefined, "");
        eSearch.preferredSize.width = 180;

        // Multi-column List
        var list = dlg.add("listbox", undefined, [], {
            multiselect: true,
            numberOfColumns: 4,
            showHeaders: true,
            columnTitles: ["Status", "Footage Name", "Usage", "Original File Path / Info"],
            columnWidths: [120, 200, 80, 280]
        });
        list.preferredSize = [700, 260];

        // Actions Row 1: Relink, Locate, Remove Unused
        var gAct1 = dlg.add("group");
        gAct1.alignChildren = ["fill", "center"];

        var bRelink = gAct1.add("button", undefined, "Relink from Folder...");
        bRelink.preferredSize.width = 165;
        bRelink.helpTip = "Recursively search a folder and all sub-folders to relink missing footage.";

        var bLocate = gAct1.add("button", undefined, "Locate Selected File...");
        bLocate.preferredSize.width = 165;
        bLocate.helpTip = "Manually choose the replacement file for the selected missing item.";

        var bDeleteUnused = gAct1.add("button", undefined, "Remove Unused Footage...");
        bDeleteUnused.preferredSize.width = 180;
        bDeleteUnused.helpTip = "Safely remove unused footage items from the project (Undoable).";

        var bSelectProj = gAct1.add("button", undefined, "Select in Project");
        bSelectProj.preferredSize.width = 140;

        // Actions Row 2: Secondary Tools
        var gAct2 = dlg.add("group");
        gAct2.alignChildren = ["fill", "center"];

        var bReveal = gAct2.add("button", undefined, "Reveal in Folder");
        bReveal.preferredSize.width = 130;
        bReveal.helpTip = "Open file location in Windows Explorer or macOS Finder.";

        var bSaveReport = gAct2.add("button", undefined, "Export Report (.txt)...");
        bSaveReport.preferredSize.width = 150;

        var gRightBtns = gAct2.add("group");
        gRightBtns.alignment = "right";

        var bRefresh = gRightBtns.add("button", undefined, "Refresh");
        bRefresh.preferredSize.width = 85;

        var bClose = gRightBtns.add("button", undefined, "Close", { name: "ok" });
        bClose.preferredSize.width = 90;

        function getStatusText(item) {
            if (item.missing && item.unused) return "Missing & Unused";
            if (item.missing) return "Missing";
            if (item.unused) return "Unused";
            return "OK";
        }

        function refillList() {
            list.removeAll();
            curFiltered = [];
            var q = (eSearch.text || "").toLowerCase();

            for (var i = 0; i < allRows.length; i++) {
                var it = allRows[i];
                if (activeFilter === "missing" && !it.missing) continue;
                if (activeFilter === "unused" && !it.unused) continue;

                if (q.length > 0) {
                    var n = (it.name || "").toLowerCase();
                    var p = (it.path || "").toLowerCase();
                    if (n.indexOf(q) === -1 && p.indexOf(q) === -1) continue;
                }

                curFiltered.push(it);
                var li = list.add("item", getStatusText(it));
                li.subItems[0].text = it.name;
                li.subItems[1].text = it.usedCount === 0 ? "0 Comps" : (it.usedCount + " Comp" + (it.usedCount === 1 ? "" : "s"));
                li.subItems[2].text = it.path || "(No Path / Solid)";
            }
        }

        function scanAndRefresh() {
            allRows = scanFootage();
            var nMissing = 0, nUnused = 0;
            for (var i = 0; i < allRows.length; i++) {
                if (allRows[i].missing) nMissing++;
                if (allRows[i].unused) nUnused++;
            }

            lblMissing.text = "● " + nMissing + " Missing Footage";
            lblUnused.text = "▲ " + nUnused + " Unused Footage";
            lblTotal.text = "Showing " + allRows.length + " items";

            rAll.text = "All Items (" + allRows.length + ")";
            rMissing.text = "Missing (" + nMissing + ")";
            rUnused.text = "Unused (" + nUnused + ")";

            refillList();
        }

        function getSelectedFiltered() {
            var s = list.selection, out = [];
            if (!s) return out;
            if (!(s instanceof Array)) s = [s];
            for (var i = 0; i < s.length; i++) {
                if (s[i].index >= 0 && s[i].index < curFiltered.length) {
                    out.push(curFiltered[s[i].index]);
                }
            }
            return out;
        }

        // Filter event listeners
        rAll.onClick = function () { activeFilter = "all"; refillList(); };
        rMissing.onClick = function () { activeFilter = "missing"; refillList(); };
        rUnused.onClick = function () { activeFilter = "unused"; refillList(); };
        eSearch.onChanging = refillList;
        bRefresh.onClick = scanAndRefresh;

        // 1. Relink Missing from Folder
        bRelink.onClick = function () {
            var sel = getSelectedFiltered();
            var targets = [];
            var i;
            if (sel.length) {
                for (i = 0; i < sel.length; i++) {
                    if (sel[i].missing) targets.push(sel[i]);
                }
            } else {
                for (i = 0; i < allRows.length; i++) {
                    if (allRows[i].missing) targets.push(allRows[i]);
                }
            }

            if (!targets.length) {
                alert("No missing footage found to relink.");
                return;
            }

            var folder = Folder.selectDialog("Select root folder containing footage (searches sub-folders):");
            if (!folder) return;

            dlg.enabled = false;
            var index = indexFolder(folder);
            var ok = 0, fail = 0, lost = [];

            app.beginUndoGroup("QuickFlow: Relink Footage");
            try {
                for (i = 0; i < targets.length; i++) {
                    var t = targets[i], f = findReplacement(t, index);
                    if (!f) {
                        lost.push(t.name);
                        continue;
                    }
                    try {
                        if (/\\[\\d+[-\\u2013]\\d+\\]/.test(t.name)) {
                            t.item.replaceWithSequence(f, false);
                        } else {
                            t.item.replace(f);
                        }
                        ok++;
                    } catch (eRep) {
                        fail++;
                    }
                }
            } finally {
                app.endUndoGroup();
                dlg.enabled = true;
            }

            var msg = "Relink Completed!\\n\\nRelinked: " + ok + " of " + targets.length + " item(s).";
            if (fail > 0) msg += "\\nFailed to replace: " + fail;
            if (lost.length > 0) {
                msg += "\\n\\nFiles not found in folder (" + lost.length + "):\\n" + lost.slice(0, 10).join("\\n");
                if (lost.length > 10) msg += "\\n... and " + (lost.length - 10) + " more";
            }
            alert(msg);
            scanAndRefresh();
        };

        // 2. Locate Selected Single File
        bLocate.onClick = function () {
            var sel = getSelectedFiltered();
            if (sel.length !== 1) {
                alert("Please select exactly 1 missing footage item to locate.");
                return;
            }
            var target = sel[0];
            var ext = "*";
            if (target.path && target.path.lastIndexOf(".") >= 0) {
                ext = target.path.substring(target.path.lastIndexOf("."));
            }
            var chosen = File.openDialog("Locate Replacement File for: " + target.name, "Footage files:*" + ext + ";*.*");
            if (!chosen) return;

            app.beginUndoGroup("QuickFlow: Locate Footage");
            try {
                if (/\\[\\d+[-\\u2013]\\d+\\]/.test(target.name)) {
                    target.item.replaceWithSequence(chosen, false);
                } else {
                    target.item.replace(chosen);
                }
                alert("Successfully relinked:\\n" + target.name + "\\n➔ " + chosen.fsName);
            } catch (eRep) {
                alert("Could not replace footage:\\n" + eRep.toString());
            } finally {
                app.endUndoGroup();
            }
            scanAndRefresh();
        };

        // 3. Remove Unused Footage
        bDeleteUnused.onClick = function () {
            var sel = getSelectedFiltered();
            var targets = [];
            var i;
            if (sel.length) {
                for (i = 0; i < sel.length; i++) {
                    if (sel[i].unused) targets.push(sel[i]);
                }
                if (!targets.length) {
                    alert("None of the selected items are unused footage.");
                    return;
                }
            } else {
                for (i = 0; i < allRows.length; i++) {
                    if (allRows[i].unused) targets.push(allRows[i]);
                }
                if (!targets.length) {
                    alert("No unused footage found in this project.");
                    return;
                }
            }

            if (!confirm("Are you sure you want to remove " + targets.length + " unused item(s) from your project?\\n\\nThis action can be undone with Edit > Undo.")) {
                return;
            }

            app.beginUndoGroup("QuickFlow: Remove Unused Footage");
            var removed = 0;
            try {
                for (i = targets.length - 1; i >= 0; i--) {
                    try {
                        targets[i].item.remove();
                        removed++;
                    } catch (eRem) {}
                }
            } finally {
                app.endUndoGroup();
            }

            alert("Removed " + removed + " unused item(s) from project.");
            scanAndRefresh();
        };

        // 4. Select in Project
        bSelectProj.onClick = function () {
            var sel = getSelectedFiltered();
            if (!sel.length) sel = curFiltered;
            if (!sel.length) return;

            for (var i = 1; i <= app.project.numItems; i++) {
                try { app.project.item(i).selected = false; } catch (eU) {}
            }
            for (var j = 0; j < sel.length; j++) {
                try { sel[j].item.selected = true; } catch (eS) {}
            }
        };

        // 5. Reveal in Folder
        bReveal.onClick = function () {
            var sel = getSelectedFiltered();
            if (sel.length !== 1) {
                alert("Please select 1 item to reveal its folder.");
                return;
            }
            var p = sel[0].path;
            if (!p || p.length === 0) {
                alert("This item does not have a valid file path on disk.");
                return;
            }
            var f = new File(p);
            if (f.exists) {
                f.parent.execute();
            } else {
                var par = new Folder(f.path);
                if (par.exists) par.execute();
                else alert("Folder does not exist on disk:\\n" + f.path);
            }
        };

        // 6. Save Report
        bSaveReport.onClick = function () {
            if (!allRows.length) { alert("Nothing to report."); return; }
            var f = File.saveDialog("Save Footage Report", "Text:*.txt");
            if (!f) return;
            if (!/\.txt$/i.test(f.name)) f = new File(f.fsName + ".txt");

            var lines = [
                "QuickFlow Footage Report",
                "Project: " + (app.project.file ? app.project.file.fsName : "(Unsaved Project)"),
                "Date: " + new Date().toString(),
                "--------------------------------------------------",
                ""
            ];

            for (var i = 0; i < allRows.length; i++) {
                var it = allRows[i];
                var stTxt = getStatusText(it);
                lines.push("[" + stTxt + "] " + it.name + " (" + (it.usedCount === 0 ? "Unused" : it.usedCount + " comp(s)") + ")");
                lines.push("  Path: " + (it.path || "(none)"));
                lines.push("");
            }

            try {
                f.encoding = "UTF-8";
                if (f.open("w")) {
                    f.write(lines.join("\\r\\n"));
                    f.close();
                    alert("Report saved successfully:\\n" + f.fsName);
                } else {
                    alert("Could not write report file.");
                }
            } catch (eW) {
                alert("Error saving report:\\n" + eW.toString());
            }
        };

        scanAndRefresh();
        dlg.center();
        dlg.show();
    }

    // =====================================================================
    //  API called from the HTML panel (js/main.js) through evalScript
    // =====================================================================
    var ACTIONS = {
        adj:        function () { addAdj("adj"); },
        tint:       function () { addAdj("tint"); },
        nullLayer:  addNullLayer,
        precomp:    addPrecomp,
        paste:      pasteImage,
        fill:       fillToComp,
        split:      splitAtTime,
        sequence:   sequenceLayers,
        motionTile: addMotionTile,
        fit:        fitKeyframes,
        ease:       function () { easyEase("both"); },
        toggle:     toggleTimer,
        startTimer: function () { startTimer(); },
        adjustTime: adjustTime,
        projects:   openProjects,
        countdown:  toggleCountdown,
        saveQuit:   toggleSaveQuit,
        purgeMemory:     purgeMemory,
        cleanProject:    cleanProject,
        snapshotProject: function () { snapshotProject(false); },
        autoBackup:      function () { snapshotProject(true); },
        unPrecomp:       unPrecomp,
        saveVersion:     function () { saveVersion(false, Number(QF.arg1) || 0); },
        renameLayers:    renameLayers,
        footageFinder:   showFootageFinder,
        openDowngrader:  showDowngraderDialog
    };

    // Runs one action. shift = was Shift held on the click. Returns the fresh timer state as JSON.
    $.global.QuickFlowAPI = {
        version: "1.1",
        showDowngraderDialog: showDowngraderDialog,
        run: function (name, shift, a1, a2) {
            $.global.__QF_shift = (shift === true || shift === "true");
            QF.arg1 = a1; QF.arg2 = a2;
            try {
                if (name === "anchor") safeRun(function () { setAnchorPoint(Number(a1), Number(a2)); })();
                else if (ACTIONS[name]) safeRun(ACTIONS[name])();
                else alert("QuickFlow: the action \"" + name + "\" is not loaded in this After Effects session.\nPlease restart After Effects once.");
            } finally {
                $.global.__QF_shift = false;
            }
            return QuickFlowAPI.state();
        },
        autoBackup: function () {
            try { snapshotProject(true); } catch (e) {}
            return QuickFlowAPI.state();
        },
        autoVersion: function (keep) {
            try { saveVersion(true, keep); } catch (e) {}
            return QuickFlowAPI.state();
        },
        startTimer: function () {
            try { startTimer(); } catch (e) {}
            return QuickFlowAPI.state();
        },
        getActiveProjectInfoForDowngrade: function (doSave) {
            if (!app.project) {
                return toJSON({ ok: false, error: "No open project" }, "");
            }
            var f = null;
            try { f = app.project.file; } catch (e) {}
            if (!f || !f.exists) {
                return toJSON({ ok: false, error: "Unsaved project — save your .aep first (Ctrl+S)" }, "");
            }
            try {
                if (doSave === true) {
                    app.project.save();
                }
                var projDir = f.parent;
                var backupDir = new Folder(projDir.fsName + "/_Backups");
                if (!backupDir.exists) backupDir.create();
                return toJSON({
                    ok: true,
                    filePath: f.fsName,
                    fileName: File.decode(f.name),
                    backupDir: backupDir.fsName,
                    fileSize: f.length
                }, "");
            } catch (e) {
                return toJSON({ ok: false, error: e.toString() }, "");
            }
        },
        // Called about once per second by the panel: project change, heartbeat, countdowns, break reminder
        tick: function () {
            try { pulse(); } catch (e) {}
            try {
                var s = QF.state;
                if (!s || nowMs() - (s.at || 0) > 450) s = refreshUI();
                return s ? toJSON(s, "") : "null";
            } catch (e2) { return QuickFlowAPI.state(); }
        },
        state: function () {
            try {
                var s = refreshUI();
                return s ? toJSON(s, "") : "null";
            } catch (e) { return "null"; }
        },
        startDiscordBridge: function (dataDir) {
            try {
                var dDir = dataDir || (Folder.myDocuments.fsName + "/QuickFlow");
                var extFolder = new File($.fileName).parent.parent;
                var isWin = ($.os.indexOf("Windows") !== -1);
                if (isWin) {
                    var script = new File(extFolder.fsName + "/js/discord_bridge.ps1");
                    if (script.exists) {
                        var cmd = 'cmd.exe /c start "" /b powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + script.fsName + '" "' + dDir + '"';
                        system.callSystem(cmd);
                        return "started_win";
                    }
                } else {
                    var scriptPy = new File(extFolder.fsName + "/js/discord_bridge.py");
                    if (scriptPy.exists) {
                        var cmdMac = '/usr/bin/python3 "' + scriptPy.fsName + '" "' + dDir + '" >/dev/null 2>&1 &';
                        system.callSystem(cmdMac);
                        return "started_mac";
                    }
                }
            } catch (e) {
                return "error: " + e.toString();
            }
            return "not_found";
        },
        writeDiscordState: function (jsonStr) {
            try {
                var dDir = Folder.myDocuments.fsName + "/QuickFlow";
                var dir = new Folder(dDir);
                if (!dir.exists) dir.create();
                var f = new File(dDir + "/discord_state.json");
                f.encoding = "UTF-8";
                if (f.open("w")) {
                    f.write(jsonStr);
                    f.close();
                    return "ok";
                }
            } catch (e) { return "error: " + e.toString(); }
            return "failed";
        },
        readDiscordStatus: function () {
            try {
                var dDir = Folder.myDocuments.fsName + "/QuickFlow";
                var f = new File(dDir + "/discord_status.json");
                if (f.exists) {
                    f.encoding = "UTF-8";
                    if (f.open("r")) {
                        var txt = f.read();
                        f.close();
                        return txt || "{}";
                    }
                }
            } catch (e) {}
            return "{}";
        },
        getSelectedLayerFootage: function () {
            try {
                if (!app.project) {
                    return toJSON({ ok: false, error: "Please open an After Effects project." }, "");
                }

                // 1. Check if a video layer is selected in the active comp timeline
                if (app.project.activeItem && (app.project.activeItem instanceof CompItem)) {
                    var comp = app.project.activeItem;
                    if (comp.selectedLayers && comp.selectedLayers.length > 0) {
                        var lyr = comp.selectedLayers[0];
                        if (lyr.source && (lyr.source instanceof FootageItem)) {
                            var f = lyr.source.file;
                            if (f && f.exists) {
                                return toJSON({
                                    ok: true,
                                    sourceType: "compLayer",
                                    layerIndex: lyr.index,
                                    layerName: File.decode(lyr.name),
                                    filePath: f.fsName,
                                    fileName: File.decode(f.name),
                                    duration: lyr.source.duration || 0,
                                    width: lyr.source.width || 0,
                                    height: lyr.source.height || 0
                                }, "");
                            }
                        }
                    }
                }

                // 2. Check if a footage item is selected in the Project Panel (Project Window)
                if (app.project.selection && app.project.selection.length > 0) {
                    for (var s = 0; s < app.project.selection.length; s++) {
                        var pItem = app.project.selection[s];
                        if (pItem instanceof FootageItem && pItem.file && pItem.file.exists) {
                            return toJSON({
                                ok: true,
                                sourceType: "projectItem",
                                itemId: pItem.id,
                                layerIndex: 0,
                                layerName: File.decode(pItem.name),
                                filePath: pItem.file.fsName,
                                fileName: File.decode(pItem.file.name),
                                duration: pItem.duration || 0,
                                width: pItem.width || 0,
                                height: pItem.height || 0
                            }, "");
                        }
                    }
                }

                // 3. Fallback: Check all items in the Project Panel and use the first video footage
                for (var i = 1; i <= app.project.items.length; i++) {
                    var it = app.project.items[i];
                    if (it instanceof FootageItem && it.file && it.file.exists) {
                        return toJSON({
                            ok: true,
                            sourceType: "projectItem",
                            itemId: it.id,
                            layerIndex: 0,
                            layerName: File.decode(it.name),
                            filePath: it.file.fsName,
                            fileName: File.decode(it.file.name),
                            duration: it.duration || 0,
                            width: it.width || 0,
                            height: it.height || 0
                        }, "");
                    }
                }

                return toJSON({ ok: false, error: "No video footage found in timeline or Project Panel." }, "");
            } catch (e) {
                return toJSON({ ok: false, error: e.toString() }, "");
            }
        },
        getProjectFootageList: function () {
            try {
                if (!app.project) return toJSON({ ok: true, items: [] }, "");
                var list = [];
                for (var i = 1; i <= app.project.items.length; i++) {
                    var it = app.project.items[i];
                    if (it instanceof FootageItem && it.file && it.file.exists) {
                        list.push({
                            id: it.id,
                            name: File.decode(it.name),
                            fileName: File.decode(it.file.name),
                            filePath: it.file.fsName,
                            duration: it.duration || 0,
                            width: it.width || 0,
                            height: it.height || 0,
                            size: it.file.length || 0
                        });
                    }
                }
                return toJSON({ ok: true, items: list }, "");
            } catch (e) {
                return toJSON({ ok: false, error: e.toString() }, "");
            }
        },
        importAndAddToComp: function (filePath, replaceLayerIndex, asNewLayer) {
            try {
                if (!app.project) {
                    return toJSON({ ok: false, error: "Please open an After Effects project." }, "");
                }
                var f = new File(filePath);
                if (!f.exists) {
                    return toJSON({ ok: false, error: "File not found: " + filePath }, "");
                }
                app.beginUndoGroup("QuickFlow: Add Compressed Video");
                try {
                    var io = new ImportOptions(f);
                    var item = app.project.importFile(io);
                    var rIdx = Number(replaceLayerIndex);
                    var asNew = (asNewLayer === true || asNewLayer === "true");
                    if (!asNew && rIdx > 0 && rIdx <= comp.numLayers) {
                        var target = comp.layer(rIdx);
                        if (target && target.replaceSource) {
                            target.replaceSource(item, false);
                        } else {
                            comp.layers.add(item);
                        }
                    } else {
                        var nl = comp.layers.add(item);
                        if (rIdx > 0 && rIdx <= comp.numLayers) {
                            try { nl.moveBefore(comp.layer(rIdx)); } catch (eM) {}
                        }
                    }
                } finally {
                    app.endUndoGroup();
                }
                return toJSON({ ok: true }, "");
            } catch (e2) {
                return toJSON({ ok: false, error: e2.toString() }, "");
            }
        },
        getPaths: function () {
            try {
                var extFolder = new File($.fileName).parent.parent;
                return toJSON({
                    extPath: extFolder.fsName,
                    dataDir: Folder.myDocuments.fsName + "/QuickFlow",
                    isWin: ($.os.indexOf("Windows") !== -1)
                }, "");
            } catch (e) {
                return "{}";
            }
        }
    };

})();
