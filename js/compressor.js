/**
 * QuickFlow Video Compressor
 * 2 Simple Modes:
 *   1. For After Effects: Ultra-fast GPU proxy, auto-adds or replaces in composition.
 *   2. For Discord: Strictly under 20MB, does NOT add to comp, automatically opens folder.
 */
(function () {
    "use strict";

    var fs = null;
    var path = null;
    var child_process = null;
    var https = null;

    try {
        fs = require("fs");
        path = require("path");
        child_process = require("child_process");
        https = require("https");
    } catch (e) {
        console.warn("Node.js modules not accessible in compressor:", e);
    }

    var currentInput = null; // { type: 'comp'|'file', path, name, duration, size, layerIndex, width, height }
    var currentMode = "ae";  // 'ae' or 'discord'
    var activeProcess = null;
    var lastOutputPath = null;
    var isCancelled = false;

    function $(id) {
        return document.getElementById(id);
    }

    function evalHost(script, cb) {
        if (window.__adobe_cep__) {
            window.__adobe_cep__.evalScript(script, cb || function () {});
        } else {
            console.log("[evalHost mock]:", script);
            if (cb) cb(JSON.stringify({ ok: false, error: "CEP environment not detected" }));
        }
    }

    function cleanFileName(str) {
        if (!str) return "video.mp4";
        var s = String(str);
        try { s = decodeURIComponent(s); } catch (e) {}
        try { s = decodeURI(s); } catch (e2) {}
        s = s.replace(/\\/g, "/");
        if (s.indexOf("/") >= 0) {
            s = s.split("/").pop();
        }
        return s || "video.mp4";
    }

    function escapeHtml(str) {
        return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }

    function formatBytes(bytes) {
        if (!bytes || bytes <= 0) return "0 MB";
        var mb = bytes / (1024 * 1024);
        if (mb < 1) return (bytes / 1024).toFixed(1) + " KB";
        return mb.toFixed(1) + " MB";
    }

    function formatTime(sec) {
        var s = Math.floor(sec || 0);
        var m = Math.floor(s / 60);
        s = s % 60;
        return (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s;
    }

    // =====================================================================
    //  FFMPEG RESOLUTION & VERIFICATION
    // =====================================================================

    function getExtensionRoot() {
        try {
            if (window.__adobe_cep__) {
                var p = window.__adobe_cep__.getSystemPath("extension");
                if (p) return p;
            }
        } catch (e) {}
        return (typeof __dirname !== "undefined") ? __dirname : "";
    }

    function findFfmpegPath() {
        if (!fs || !path) return null;
        var candidates = [];

        var extRoot = getExtensionRoot();
        if (extRoot) {
            candidates.push(path.join(extRoot, "bin", "ffmpeg.exe"));
            candidates.push(path.join(extRoot, "bin", "ffmpeg"));
            candidates.push(path.join(path.dirname(extRoot), "bin", "ffmpeg.exe"));
        }

        var userHome = process.env.USERPROFILE || process.env.HOME || "";
        if (userHome) {
            candidates.push(path.join(userHome, "Documents", "QuickFlow", "bin", "ffmpeg.exe"));
            candidates.push(path.join(userHome, "Documents", "QuickFlow", "bin", "ffmpeg"));
            candidates.push(path.join(userHome, "AppData", "Roaming", "Adobe", "CEP", "extensions", "com.quickflow.ae", "bin", "ffmpeg.exe"));
            candidates.push(path.join(userHome, "AppData", "Local", "Programs", "ffmpeg", "bin", "ffmpeg.exe"));
            candidates.push(path.join("C:\\ffmpeg", "bin", "ffmpeg.exe"));
        }

        for (var i = 0; i < candidates.length; i++) {
            try {
                if (fs.existsSync(candidates[i])) {
                    return candidates[i];
                }
            } catch (e) {}
        }

        try {
            var checkCmd = process.platform === "win32" ? "where ffmpeg" : "which ffmpeg";
            var out = child_process.execSync(checkCmd, { encoding: "utf8", timeout: 2000 });
            if (out && out.trim()) {
                var lines = out.trim().split(/\r?\n/);
                if (lines[0] && fs.existsSync(lines[0])) return lines[0];
            }
        } catch (e) {}

        return null;
    }

    function checkFfmpegInstalled(cb) {
        var p = findFfmpegPath();
        if (p) {
            if (cb) cb(true, p);
            return;
        }
        if (cb) cb(false, null);
    }

    function updateInstallCard() {
        checkFfmpegInstalled(function (installed, p) {
            var card = $("cmpInstallCard");
            if (card) card.classList.toggle("hidden", !!installed);
        });
    }

    // =====================================================================
    //  INPUT MANAGEMENT & UI
    // =====================================================================

    function setInput(obj) {
        currentInput = obj;
        var btn = $("cmpBtnStart");
        if (!btn) return;

        if (!currentInput || !currentInput.path) {
            btn.disabled = true;
            btn.textContent = "▶ Select a Video First";
            return;
        }

        btn.disabled = false;
        if (currentMode === "ae") {
            btn.textContent = "▶ Compress for After Effects (GPU Fast)";
        } else {
            btn.textContent = "▶ Compress for Discord (<20MB)";
        }
    }

    function refreshCompLayer() {
        var el = $("cmpLayerInfo");
        if (!el) return;
        el.innerHTML = '<span class="text-dim">Checking timeline or Project Panel...</span>';

        evalHost("QuickFlowAPI.getSelectedLayerFootage()", function (res) {
            try {
                var data = JSON.parse(res);
                if (data && data.ok) {
                    var fSize = 0;
                    if (fs && fs.existsSync(data.filePath)) {
                        try { fSize = fs.statSync(data.filePath).size; } catch (eS) {}
                    }
                    var displayName = cleanFileName(data.fileName || data.layerName);
                    var isComp = (data.sourceType === "compLayer" && data.layerIndex > 0);
                    var badgeText = isComp ? ("Layer " + data.layerIndex) : "PROJECT";
                    var badgeBg = isComp ? "#8b5cf6" : "#3b82f6";

                    var html = '<div class="cmp-layer-row">' +
                               '<span class="cmp-badge-layer" style="background:' + badgeBg + '">' + badgeText + '</span>' +
                               '<span class="cmp-layer-name" title="' + escapeHtml(displayName) + '">' + escapeHtml(displayName) + '</span>' +
                               '</div>' +
                               '<div class="cmp-meta-row">' +
                               '<span class="cmp-meta-item"><span class="cmp-meta-label">Size:</span> ' + formatBytes(fSize) + '</span>' +
                               (data.duration ? '<span class="cmp-meta-dot">•</span><span class="cmp-meta-item"><span class="cmp-meta-label">Len:</span> ' + formatTime(data.duration) + '</span>' : '') +
                               (data.width ? '<span class="cmp-meta-dot">•</span><span class="cmp-meta-item"><span class="cmp-meta-label">Res:</span> ' + data.width + 'x' + data.height + '</span>' : '') +
                               '</div>';

                    el.innerHTML = html;

                    setInput({
                        type: isComp ? "comp" : "project",
                        path: data.filePath,
                        name: displayName,
                        duration: data.duration || 0,
                        size: fSize,
                        layerIndex: data.layerIndex || 0,
                        width: data.width || 0,
                        height: data.height || 0
                    });

                    // Also fetch footage items to populate dropdown if available
                    loadProjectFootageDropdown(data.filePath);
                } else {
                    el.innerHTML = '<span class="text-dim" style="color:var(--orange, #f59e0b)">' + (data ? data.error : "No video selected") + '</span><br>' +
                                   '<span style="font-size:10px;opacity:.8">Select a video layer in timeline or click a video in the Project Panel, then click ↻ Refresh.</span>';
                    if (currentInput && (currentInput.type === "comp" || currentInput.type === "project")) {
                        setInput(null);
                    }
                }
            } catch (e) {
                el.innerHTML = '<span class="text-dim" style="color:var(--red, #ef4444)">' + e.toString() + '</span>';
            }
        });
    }

    var cachedProjectFootage = [];
    function loadProjectFootageDropdown(selectedPath) {
        evalHost("QuickFlowAPI.getProjectFootageList()", function (res) {
            try {
                var data = JSON.parse(res);
                if (data && data.ok && data.items && data.items.length > 1) {
                    cachedProjectFootage = data.items;
                    var container = $("cmpProjectFootageWrap");
                    if (!container) {
                        var card = $("cmpCompCard");
                        if (card) {
                            container = document.createElement("div");
                            container.id = "cmpProjectFootageWrap";
                            container.style.marginTop = "8px";
                            card.appendChild(container);
                        }
                    }
                    if (container) {
                        var selectHtml = '<div style="font-size:9.5px;font-weight:700;color:var(--dim,#888);margin-bottom:3px;text-transform:uppercase">Project Videos (' + data.items.length + '):</div>' +
                                         '<select id="cmpProjectFootageSelect" class="cmp-select" style="width:100%;font-size:11px;padding:5px 8px;background:#181920;border:1px solid rgba(255,255,255,0.1);color:#eee;border-radius:5px;">';
                        for (var i = 0; i < data.items.length; i++) {
                            var item = data.items[i];
                            var isSel = (item.filePath === selectedPath);
                            var itemDisp = cleanFileName(item.fileName || item.name);
                            selectHtml += '<option value="' + i + '"' + (isSel ? ' selected' : '') + '>' + escapeHtml(itemDisp) + ' (' + formatBytes(item.size) + ')</option>';
                        }
                        selectHtml += '</select>';
                        container.innerHTML = selectHtml;

                        var selEl = $("cmpProjectFootageSelect");
                        if (selEl) {
                            selEl.addEventListener("change", function () {
                                var idx = parseInt(this.value, 10);
                                if (!isNaN(idx) && cachedProjectFootage[idx]) {
                                    var chosen = cachedProjectFootage[idx];
                                    var disp = cleanFileName(chosen.fileName || chosen.name);
                                    var el = $("cmpLayerInfo");
                                    if (el) {
                                        el.innerHTML = '<div class="cmp-layer-row">' +
                                                       '<span class="cmp-badge-layer" style="background:#3b82f6">PROJECT</span>' +
                                                       '<span class="cmp-layer-name" title="' + escapeHtml(disp) + '">' + escapeHtml(disp) + '</span>' +
                                                       '</div>' +
                                                       '<div class="cmp-meta-row">' +
                                                       '<span class="cmp-meta-item"><span class="cmp-meta-label">Size:</span> ' + formatBytes(chosen.size) + '</span>' +
                                                       (chosen.duration ? '<span class="cmp-meta-dot">•</span><span class="cmp-meta-item"><span class="cmp-meta-label">Len:</span> ' + formatTime(chosen.duration) + '</span>' : '') +
                                                       (chosen.width ? '<span class="cmp-meta-dot">•</span><span class="cmp-meta-item"><span class="cmp-meta-label">Res:</span> ' + chosen.width + 'x' + chosen.height + '</span>' : '') +
                                                       '</div>';
                                    }
                                    setInput({
                                        type: "project",
                                        path: chosen.filePath,
                                        name: disp,
                                        duration: chosen.duration || 0,
                                        size: chosen.size || 0,
                                        layerIndex: 0,
                                        width: chosen.width || 0,
                                        height: chosen.height || 0
                                    });
                                }
                            });
                        }
                    }
                } else {
                    var oldWrap = $("cmpProjectFootageWrap");
                    if (oldWrap) oldWrap.innerHTML = "";
                }
            } catch (e) {}
        });
    }

    function setFileFromPc(filePath) {
        if (!fs || !fs.existsSync(filePath)) return;
        var st = null;
        try { st = fs.statSync(filePath); } catch (e) {}
        var fSize = st ? st.size : 0;
        var dispName = cleanFileName(filePath);

        var fi = $("cmpFileInfo");
        if (fi) {
            fi.classList.remove("hidden");
            fi.innerHTML = '<div class="cmp-layer-row">' +
                           '<span class="cmp-badge-layer" style="background:rgba(16,185,129,0.25);color:#34d399">FILE</span>' +
                           '<span class="cmp-layer-name" title="' + escapeHtml(dispName) + '">' + escapeHtml(dispName) + '</span>' +
                           '</div>' +
                           '<div class="cmp-meta-row">' +
                           '<span class="cmp-meta-item"><span class="cmp-meta-label">Size:</span> ' + formatBytes(fSize) + '</span>' +
                           '</div>';
        }

        setInput({
            type: "file",
            path: filePath,
            name: dispName,
            duration: 0,
            size: fSize,
            layerIndex: 0,
            width: 0,
            height: 0
        });
    }

    function setMode(mode) {
        currentMode = mode;
        var btnAe = $("cmpModeAe");
        var btnDc = $("cmpModeDiscord");
        if (btnAe) btnAe.classList.toggle("active", mode === "ae");
        if (btnDc) btnDc.classList.toggle("active", mode === "discord");

        var optAe = $("cmpAeOptions");
        var optDc = $("cmpDiscordOptions");
        if (optAe) optAe.classList.toggle("hidden", mode !== "ae");
        if (optDc) optDc.classList.toggle("hidden", mode !== "discord");

        setInput(currentInput);
    }

    // =====================================================================
    //  FFMPEG ARGUMENTS BUILDER
    // =====================================================================

    function buildFfmpegArgs(inputPath, outputPath, mode, duration, fallbackCpu) {
        var args = ["-y", "-i", inputPath];

        if (mode === "ae") {
            // Mode 1: Ultra-fast Proxy for AE playback
            if (!fallbackCpu) {
                args.push("-c:v", "h264_nvenc", "-preset", "p4", "-cq", "22", "-pix_fmt", "yuv420p");
                args.push("-c:a", "aac", "-b:a", "192k");
            } else {
                args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p");
                args.push("-c:a", "aac", "-b:a", "192k");
            }
        } else {
            // Mode 2: Discord Under 20MB
            var dur = Number(duration) || 30;
            if (dur <= 0) dur = 30;

            // Target size: 18.5 MB total (safe margin below 20MB limit)
            var totalBitrateKbps = Math.floor((18.5 * 8192) / dur);
            var audioBitrateKbps = 128;
            var videoBitrateKbps = Math.max(120, totalBitrateKbps - audioBitrateKbps);

            if (videoBitrateKbps > 2400) videoBitrateKbps = 2400;

            if (dur > 90 || videoBitrateKbps < 600) {
                args.push("-vf", "scale='min(854,iw)':-2");
            } else if (dur > 45 || videoBitrateKbps < 1200) {
                args.push("-vf", "scale='min(1280,iw)':-2");
            } else {
                args.push("-vf", "scale='min(1920,iw)':-2");
            }

            // -fs 19.5M enforces a strict physical hard limit at 19.5 MB
            args.push(
                "-c:v", "libx264",
                "-preset", "fast",
                "-b:v", videoBitrateKbps + "k",
                "-maxrate", Math.round(videoBitrateKbps * 1.3) + "k",
                "-bufsize", Math.round(videoBitrateKbps * 2) + "k",
                "-fs", "19.5M",
                "-c:a", "aac",
                "-b:a", audioBitrateKbps + "k",
                "-pix_fmt", "yuv420p",
                "-movflags", "+faststart"
            );
        }

        args.push(outputPath);
        return args;
    }

    function generateOutputPath(inputPath, mode) {
        var dir = path.dirname(inputPath);
        var ext = path.extname(inputPath);
        var base = path.basename(inputPath, ext);

        if (mode === "ae") {
            var proxyDir = path.join(dir, "_Proxies");
            try { if (fs && !fs.existsSync(proxyDir)) fs.mkdirSync(proxyDir, { recursive: true }); } catch (e) {}
            var targetDir = (fs && fs.existsSync(proxyDir)) ? proxyDir : dir;
            return path.join(targetDir, base + "_fast_proxy.mp4");
        } else {
            return path.join(dir, base + "_discord_20mb.mp4");
        }
    }

    function revealInFolder(filePath) {
        if (!fs || !child_process) return;
        try {
            var norm = path.normalize(filePath);
            if (process.platform === "win32") {
                child_process.exec('explorer.exe /select,"' + norm + '"');
            } else if (process.platform === "darwin") {
                child_process.exec('open -R "' + norm + '"');
            } else {
                child_process.exec('xdg-open "' + path.dirname(norm) + '"');
            }
        } catch (e) {
            console.warn("Could not reveal file:", e);
        }
    }

    // =====================================================================
    //  EXECUTION & PROGRESS
    // =====================================================================

    function startCompression(fallbackCpu) {
        if (!currentInput || !currentInput.path) return;

        var ffmpegBin = findFfmpegPath();
        if (!ffmpegBin) {
            alert("FFmpeg engine not found.\nPlease click the '1-Click Auto Setup' banner to install it.");
            updateInstallCard();
            return;
        }

        isCancelled = false;
        var outPath = generateOutputPath(currentInput.path, currentMode);
        var args = buildFfmpegArgs(currentInput.path, outPath, currentMode, currentInput.duration, !!fallbackCpu);

        console.log("Starting FFmpeg:", ffmpegBin, args.join(" "));

        var progCard = $("cmpProgressCard");
        var resCard = $("cmpResultCard");
        if (progCard) progCard.classList.remove("hidden");
        if (resCard) resCard.classList.add("hidden");

        var progStatus = $("cmpProgStatus");
        var progPercent = $("cmpProgPercent");
        var progressBar = $("cmpProgressBar");
        var progSpeed = $("cmpProgSpeed");
        var progEta = $("cmpProgEta");

        if (progStatus) progStatus.textContent = currentMode === "ae" ? "Encoding Fast AE Proxy..." : "Encoding Discord (<20MB)...";
        if (progPercent) progPercent.textContent = "0%";
        if (progressBar) progressBar.style.width = "0%";
        if (progSpeed) progSpeed.textContent = "Speed: --";
        if (progEta) progEta.textContent = "ETA: --";

        var totalDur = currentInput.duration || 0;
        var startTime = Date.now();

        try {
            activeProcess = child_process.spawn(ffmpegBin, args, { windowsHide: true });
        } catch (errSpawn) {
            alert("Failed to spawn FFmpeg:\n" + errSpawn.toString());
            if (progCard) progCard.classList.add("hidden");
            return;
        }

        var stderrBuffer = "";

        activeProcess.stderr.on("data", function (chunk) {
            var str = chunk.toString();
            stderrBuffer += str;

            if (totalDur <= 0) {
                var durMatch = str.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
                if (durMatch) {
                    var hrs = parseFloat(durMatch[1]);
                    var min = parseFloat(durMatch[2]);
                    var sec = parseFloat(durMatch[3]);
                    totalDur = hrs * 3600 + min * 60 + sec;
                }
            }

            var timeMatch = str.match(/time=(\d+):(\d+):([\d.]+)/);
            if (timeMatch && totalDur > 0) {
                var curSec = parseFloat(timeMatch[1]) * 3600 + parseFloat(timeMatch[2]) * 60 + parseFloat(timeMatch[3]);
                var pct = Math.min(99, Math.round((curSec / totalDur) * 100));
                if (progPercent) progPercent.textContent = pct + "%";
                if (progressBar) progressBar.style.width = pct + "%";

                var speedMatch = str.match(/speed=\s*([\d.]+)x/);
                if (speedMatch && progSpeed) {
                    var spd = parseFloat(speedMatch[1]);
                    progSpeed.textContent = "Speed: " + spd + "x";
                    if (spd > 0 && progEta) {
                        var remSec = Math.max(0, (totalDur - curSec) / spd);
                        progEta.textContent = "ETA: " + formatTime(remSec);
                    }
                }
            }
        });

        activeProcess.on("error", function (err) {
            console.error("FFmpeg spawn error:", err);
            if (progCard) progCard.classList.add("hidden");
            alert("FFmpeg error: " + err.message);
        });

        activeProcess.on("close", function (code) {
            activeProcess = null;
            if (progCard) progCard.classList.add("hidden");

            if (isCancelled) {
                console.log("Compression cancelled by user.");
                return;
            }

            if (code === 0) {
                // Success
                onFinishSuccess(currentInput, outPath, currentMode);
            } else {
                // If failed in AE mode using GPU, retry once on CPU automatically!
                if (currentMode === "ae" && !fallbackCpu && (stderrBuffer.indexOf("nvenc") >= 0 || stderrBuffer.indexOf("Error") >= 0)) {
                    console.warn("GPU NVENC unavailable, retrying on CPU...");
                    startCompression(true);
                    return;
                }
                console.error("FFmpeg failed with code:", code, stderrBuffer);
                alert("Compression failed (code " + code + ").\n\nDetails:\n" + stderrBuffer.substring(Math.max(0, stderrBuffer.length - 400)));
            }
        });
    }

    function onFinishSuccess(inputObj, outPath, mode) {
        lastOutputPath = outPath;
        var resCard = $("cmpResultCard");
        var resTitle = $("cmpResultTitle");
        var resStats = $("cmpResultStats");

        var outSize = 0;
        try { if (fs && fs.existsSync(outPath)) outSize = fs.statSync(outPath).size; } catch (e) {}

        if (mode === "ae") {
            var replaceLayer = true;
            var radios = document.getElementsByName("cmpAddType");
            for (var r = 0; r < radios.length; r++) {
                if (radios[r].checked && radios[r].value === "new") replaceLayer = false;
            }

            var lIdx = inputObj.type === "comp" ? (inputObj.layerIndex || 0) : 0;
            var asNew = !replaceLayer;

            evalHost("QuickFlowAPI.importAndAddToComp(" + JSON.stringify(outPath) + ", " + lIdx + ", " + (asNew ? "true" : "false") + ")", function (aeRes) {
                console.log("importAndAddToComp res:", aeRes);
            });

            if (resTitle) resTitle.textContent = "Proxy Added to Composition!";
            if (resStats) {
                resStats.textContent = "Size: " + formatBytes(outSize) + " • Successfully updated in After Effects timeline.";
            }
        } else {
            // Discord Mode: strictly under 20MB, auto reveal in folder
            revealInFolder(outPath);

            if (resTitle) resTitle.textContent = "Exported Under 20MB!";
            if (resStats) {
                resStats.textContent = "Size: " + formatBytes(outSize) + " (Discord Ready) • Folder opened automatically for drag & drop!";
            }
        }

        if (resCard) resCard.classList.remove("hidden");
    }

    // =====================================================================
    //  EVENT BINDINGS
    // =====================================================================

    function init() {
        // Source tabs
        var tabComp = $("cmpTabComp");
        var tabFile = $("cmpTabFile");
        var cardComp = $("cmpCompCard");
        var cardFile = $("cmpFileCard");

        if (tabComp && tabFile) {
            tabComp.addEventListener("click", function () {
                tabComp.classList.add("active");
                tabFile.classList.remove("active");
                if (cardComp) cardComp.classList.remove("hidden");
                if (cardFile) cardFile.classList.add("hidden");
                refreshCompLayer();
            });

            tabFile.addEventListener("click", function () {
                tabFile.classList.add("active");
                tabComp.classList.remove("active");
                if (cardFile) cardFile.classList.remove("hidden");
                if (cardComp) cardComp.classList.add("hidden");
            });
        }

        // Refresh layer
        var btnRef = $("cmpRefreshLayer");
        if (btnRef) btnRef.addEventListener("click", refreshCompLayer);

        // Mode cards
        var btnAe = $("cmpModeAe");
        var btnDc = $("cmpModeDiscord");
        if (btnAe) btnAe.addEventListener("click", function () { setMode("ae"); });
        if (btnDc) btnDc.addEventListener("click", function () { setMode("discord"); });

        // File drop zone
        var dropZone = $("cmpDropZone");
        var fileIn = $("cmpFileInput");
        if (dropZone && fileIn) {
            dropZone.addEventListener("click", function () { fileIn.click(); });
            fileIn.addEventListener("change", function () {
                if (this.files && this.files.length) {
                    setFileFromPc(this.files[0].path || this.files[0].name);
                }
                this.value = "";
            });
            dropZone.addEventListener("dragover", function (e) {
                e.preventDefault(); e.stopPropagation();
                dropZone.classList.add("dragover");
            });
            dropZone.addEventListener("dragleave", function (e) {
                e.preventDefault(); e.stopPropagation();
                dropZone.classList.remove("dragover");
            });
            dropZone.addEventListener("drop", function (e) {
                e.preventDefault(); e.stopPropagation();
                dropZone.classList.remove("dragover");
                if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
                    var f = e.dataTransfer.files[0];
                    setFileFromPc(f.path || f.name);
                }
            });
        }

        // Start button
        var btnStart = $("cmpBtnStart");
        if (btnStart) {
            btnStart.addEventListener("click", function () {
                startCompression(false);
            });
        }

        // Cancel button
        var btnCancel = $("cmpBtnCancel");
        if (btnCancel) {
            btnCancel.addEventListener("click", function () {
                isCancelled = true;
                if (activeProcess) {
                    try { activeProcess.kill("SIGKILL"); } catch (e) {}
                }
                var progCard = $("cmpProgressCard");
                if (progCard) progCard.classList.add("hidden");
            });
        }

        // Result actions
        var btnOpenFolder = $("cmpBtnOpenFolder");
        if (btnOpenFolder) {
            btnOpenFolder.addEventListener("click", function () {
                if (lastOutputPath) revealInFolder(lastOutputPath);
            });
        }

        var btnPlay = $("cmpBtnPlay");
        if (btnPlay) {
            btnPlay.addEventListener("click", function () {
                if (lastOutputPath && child_process) {
                    var cmd = process.platform === "win32" ? 'start "" "' + lastOutputPath + '"' : 'open "' + lastOutputPath + '"';
                    child_process.exec(cmd);
                }
            });
        }

        // Back button
        var backBtn = $("backCompressor");
        if (backBtn) {
            backBtn.addEventListener("click", function () {
                if (window.showQuickFlowView) {
                    window.showQuickFlowView("extra");
                }
            });
        }

        updateInstallCard();
        setMode("ae");
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }

    window.QuickFlowCompressor = {
        refreshCompLayer: refreshCompLayer,
        setMode: setMode
    };

})();
