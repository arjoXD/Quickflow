/**
 * QuickFlow In-Panel Project & Preset Downgrader
 * Downgrades .aep and .ffx files to AE 2017 - 2026 without modal popups.
 */
(function () {
    "use strict";

    var fs = null;
    var path = null;
    var child_process = null;
    var downgradeModule = null;

    try {
        fs = require("fs");
        path = require("path");
        child_process = require("child_process");
    } catch (e) {
        console.warn("Node.js modules not accessible in downgrader:", e);
    }

    try {
        downgradeModule = require("./downgrader_cli.js");
    } catch (e2) {
        try {
            downgradeModule = require("./js/downgrader_cli.js");
        } catch (e3) {
            console.warn("downgrader_cli.js not directly requireable:", e3);
        }
    }

    var selectedSource = "project"; // 'project' or 'file'
    var activeProject = null;
    var externalFile = null;
    var lastDowngradedPath = null;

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
        if (!str) return "";
        var s = String(str);
        try { s = decodeURIComponent(s); } catch (e) {}
        try { s = decodeURI(s); } catch (e2) {}
        s = s.replace(/\\/g, "/");
        if (s.indexOf("/") >= 0) {
            s = s.split("/").pop();
        }
        return s;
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
    //  PROJECT & FILE MANAGEMENT
    // =====================================================================

    function refreshActiveProject() {
        var el = $("dgProjectInfo");
        if (!el) return;
        el.innerHTML = '<span class="text-dim">Checking active After Effects project...</span>';

        evalHost("QuickFlowAPI.getActiveProjectInfoForDowngrade(false)", function (res) {
            try {
                var data = JSON.parse(res);
                if (data && data.ok) {
                    activeProject = data;
                    var dispName = cleanFileName(data.fileName);
                    var fSize = data.fileSize || 0;
                    if (!fSize && fs && fs.existsSync(data.filePath)) {
                        try { fSize = fs.statSync(data.filePath).size; } catch (eS) {}
                    }

                    var html = '<div class="cmp-layer-row">' +
                               '<span class="cmp-badge-layer" style="background:rgba(99,102,241,0.25);color:#818cf8">AEP</span>' +
                               '<span class="cmp-layer-name" title="' + escapeHtml(dispName) + '">' + escapeHtml(dispName) + '</span>' +
                               '</div>' +
                               '<div class="cmp-meta-row">' +
                               '<span class="cmp-meta-item"><span class="cmp-meta-label">Size:</span> ' + formatBytes(fSize) + '</span>' +
                               '<span class="cmp-meta-dot">•</span>' +
                               '<span class="cmp-meta-item" style="color:#34d399">Ready to downgrade</span>' +
                               '</div>';

                    el.innerHTML = html;
                    updateBtnState();
                } else {
                    activeProject = null;
                    el.innerHTML = '<span class="text-dim" style="color:var(--orange, #f59e0b)">' + (data ? data.error : "No project currently open") + '</span><br>' +
                                   '<span style="font-size:10px;opacity:.8">Open and save a project in After Effects, then click ↻ Refresh.</span>';
                    updateBtnState();
                }
            } catch (e) {
                activeProject = null;
                el.innerHTML = '<span class="text-dim" style="color:var(--red, #ef4444)">' + e.toString() + '</span>';
                updateBtnState();
            }
        });
    }

    function setExternalFile(filePath) {
        if (!fs || !fs.existsSync(filePath)) return;
        var st = null;
        try { st = fs.statSync(filePath); } catch (e) {}
        var fSize = st ? st.size : 0;
        var dispName = cleanFileName(filePath);
        var ext = (path.extname(filePath) || "").toLowerCase();

        externalFile = {
            filePath: filePath,
            fileName: dispName,
            fileSize: fSize,
            isFfx: ext === ".ffx"
        };

        var fi = $("dgFileInfo");
        if (fi) {
            fi.classList.remove("hidden");
            var tag = externalFile.isFfx ? "FFX" : "AEP";
            var tagColor = externalFile.isFfx ? "#f59e0b" : "#818cf8";
            var tagBg = externalFile.isFfx ? "rgba(245,158,11,0.2)" : "rgba(99,102,241,0.2)";

            fi.innerHTML = '<div class="cmp-layer-row">' +
                           '<span class="cmp-badge-layer" style="background:' + tagBg + ';color:' + tagColor + '">' + tag + '</span>' +
                           '<span class="cmp-layer-name" title="' + escapeHtml(dispName) + '">' + escapeHtml(dispName) + '</span>' +
                           '</div>' +
                           '<div class="cmp-meta-row">' +
                           '<span class="cmp-meta-item"><span class="cmp-meta-label">Size:</span> ' + formatBytes(fSize) + '</span>' +
                           '<span class="cmp-meta-dot">•</span>' +
                           '<span class="cmp-meta-item" style="color:#34d399">Ready to downgrade</span>' +
                           '</div>';
        }

        updateBtnState();
    }

    function updateBtnState() {
        var btn = $("dgBtnStart");
        if (!btn) return;

        if (selectedSource === "project") {
            if (activeProject && activeProject.filePath) {
                btn.disabled = false;
                btn.textContent = "▶ Downgrade Active Project";
            } else {
                btn.disabled = true;
                btn.textContent = "▶ Open a Project First";
            }
        } else {
            if (externalFile && externalFile.filePath) {
                btn.disabled = false;
                btn.textContent = "▶ Downgrade Selected File";
            } else {
                btn.disabled = true;
                btn.textContent = "▶ Drop a .aep or .ffx File First";
            }
        }
    }

    // =====================================================================
    //  DOWNGRADE EXECUTION
    // =====================================================================

    function executeDowngrade() {
        var targetYearEl = $("dgTargetYear");
        var targetYear = targetYearEl ? targetYearEl.value : "2022";

        if (selectedSource === "project") {
            if (!activeProject || !activeProject.filePath) return;
            evalHost("QuickFlowAPI.getActiveProjectInfoForDowngrade(true)", function (saveRes) {
                try {
                    var sd = JSON.parse(saveRes);
                    if (sd && sd.ok && sd.filePath) {
                        runDowngradeFile(sd.filePath, targetYear);
                    } else {
                        alert("Could not save project before downgrade:\n" + (sd ? sd.error : "Unknown error"));
                        updateBtnState();
                    }
                } catch (e) {
                    runDowngradeFile(activeProject.filePath, targetYear);
                }
            });
            return;
        } else {
            if (!externalFile || !externalFile.filePath) return;
            runDowngradeFile(externalFile.filePath, targetYear);
        }
    }

    function runDowngradeFile(srcPath, targetYear) {

        var dir = path.dirname(srcPath);
        var ext = path.extname(srcPath);
        var base = path.basename(srcPath, ext);
        var dstPath = path.join(dir, base + "_downgraded_" + targetYear + ext);

        var btn = $("dgBtnStart");
        if (btn) {
            btn.disabled = true;
            btn.textContent = "Downgrading...";
        }

        setTimeout(function () {
            try {
                var res = null;
                if (downgradeModule && typeof downgradeModule.downgradeFile === "function") {
                    res = downgradeModule.downgradeFile(srcPath, dstPath, targetYear);
                } else {
                    // Fallback using Node child_process
                    var cliPath = path.join(getExtensionRoot(), "js", "downgrader_cli.js");
                    var out = child_process.execSync('node "' + cliPath + '" "' + srcPath + '" "' + dstPath + '" "' + targetYear + '"', { encoding: "utf8" });
                    res = JSON.parse(out);
                }

                if (res && res.ok) {
                    lastDowngradedPath = dstPath;
                    var resCard = $("dgResultCard");
                    var resTitle = $("dgResultTitle");
                    var resSub = $("dgResultSub");

                    if (resTitle) resTitle.textContent = "Downgraded to AE " + targetYear + "!";
                    if (resSub) {
                        var patches = res.ldtaPatched ? (res.ldtaPatched + " layers patched") : "Project head patched";
                        resSub.textContent = patches + " • Saved to: " + path.basename(dstPath);
                    }
                    if (resCard) resCard.classList.remove("hidden");

                    // Reveal automatically
                    revealInFolder(dstPath);
                } else {
                    alert("Downgrade failed:\n" + (res ? res.error : "Unknown error"));
                }
            } catch (err) {
                console.error("Downgrade error:", err);
                alert("Downgrade error:\n" + err.toString());
            } finally {
                updateBtnState();
            }
        }, 50);
    }

    function getExtensionRoot() {
        try {
            if (window.__adobe_cep__) {
                var p = window.__adobe_cep__.getSystemPath("extension");
                if (p) return p;
            }
        } catch (e) {}
        return (typeof __dirname !== "undefined") ? __dirname : "";
    }

    // =====================================================================
    //  EVENT BINDINGS
    // =====================================================================

    function init() {
        var tabProj = $("dgTabProject");
        var tabFile = $("dgTabFile");
        var cardProj = $("dgProjectCard");
        var cardFile = $("dgFileCard");

        if (tabProj && tabFile) {
            tabProj.addEventListener("click", function () {
                selectedSource = "project";
                tabProj.classList.add("active");
                tabFile.classList.remove("active");
                if (cardProj) cardProj.classList.remove("hidden");
                if (cardFile) cardFile.classList.add("hidden");
                refreshActiveProject();
            });

            tabFile.addEventListener("click", function () {
                selectedSource = "file";
                tabFile.classList.add("active");
                tabProj.classList.remove("active");
                if (cardFile) cardFile.classList.remove("hidden");
                if (cardProj) cardProj.classList.add("hidden");
                updateBtnState();
            });
        }

        var btnRef = $("dgRefreshProject");
        if (btnRef) btnRef.addEventListener("click", refreshActiveProject);

        var dropZone = $("dgDropZone");
        var fileIn = $("dgFileInput");
        if (dropZone && fileIn) {
            dropZone.addEventListener("click", function () { fileIn.click(); });
            fileIn.addEventListener("change", function () {
                if (this.files && this.files.length) {
                    setExternalFile(this.files[0].path || this.files[0].name);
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
                    setExternalFile(f.path || f.name);
                }
            });
        }

        var btnStart = $("dgBtnStart");
        if (btnStart) btnStart.addEventListener("click", executeDowngrade);

        var btnOpenFolder = $("dgBtnOpenFolder");
        if (btnOpenFolder) {
            btnOpenFolder.addEventListener("click", function () {
                if (lastDowngradedPath) revealInFolder(lastDowngradedPath);
            });
        }

        var backBtn = $("backDowngrader");
        if (backBtn) {
            backBtn.addEventListener("click", function () {
                if (window.showQuickFlowView) {
                    window.showQuickFlowView("extra");
                }
            });
        }

        refreshActiveProject();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }

    window.QuickFlowDowngrader = {
        refreshProject: refreshActiveProject
    };

})();
