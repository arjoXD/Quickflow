/* QuickFlow panel (CEP). UI = HTML; After Effects work is done by host/QuickFlow.jsx via QuickFlowAPI. */
(function () {
    "use strict";

    var cep = window.__adobe_cep__;
    var D = window.QFDiscord || { available: false, status: "off", statusText: "", connect: function () {}, disconnect: function () {}, setActivity: function () {} };
    var $ = function (id) { return document.getElementById(id); };

    // =====================================================================
    //  SETTINGS (saved in localStorage)
    // =====================================================================
    var THEMES = [
        { id: "dark",     name: "Dark",     c: ["#6c7dff", "#9b6cff"] },
        { id: "midnight", name: "Midnight", c: ["#3ea6ff", "#5b6cff"] },
        { id: "purple",   name: "Purple",   c: ["#c36cff", "#ff6cc3"] },
        { id: "ocean",    name: "Ocean",    c: ["#2dd4bf", "#3b9eff"] },
        { id: "sunset",   name: "Sunset",   c: ["#ff7a45", "#ff4d8d"] },
        { id: "forest",   name: "Forest",   c: ["#4ade80", "#a3e635"] },
        { id: "mono",     name: "Mono",     c: ["#d8d8d8", "#8f8f8f"] },
        { id: "light",    name: "Light",    c: ["#5865f2", "#8a5cf5"] },
        { id: "ae",       name: "Follow AE", c: ["#555", "#999"] }
    ];

    var DISCORD_APP_ID = "1515050360706830519";   // QuickFlow Discord application

    var DEFAULTS = {
        theme: "dark", size: "normal", sizeVer: 2, animations: true, entrance: true, ripple: true, hover: true, glow: true, speed: "normal",
        autoTimer: false, autoBackup: false, autoBackupMinutes: 15, autoVersion: false, autoVersionMinutes: 30, versionKeep: 25,
        discord: { enabled: false, clientId: DISCORD_APP_ID, showProject: true, showComp: true, showTimer: true, showTotal: false, largeImage: "", largeText: "QuickFlow" }
    };

    function clone(o) { return JSON.parse(JSON.stringify(o)); }
    function merge(base, over) {
        for (var k in over) {
            if (!Object.prototype.hasOwnProperty.call(over, k)) continue;
            if (over[k] && typeof over[k] === "object" && !(over[k] instanceof Array) && base[k] && typeof base[k] === "object") merge(base[k], over[k]);
            else base[k] = over[k];
        }
        return base;
    }
    var KEY = "quickflow.settings.v2";
    var cfg = clone(DEFAULTS);
    try { var raw = localStorage.getItem(KEY); if (raw) merge(cfg, JSON.parse(raw)); } catch (e) {}
    if (cfg.sizeVer !== 2) { cfg.size = "normal"; cfg.sizeVer = 2; }   // new default: normal size + scrolling
    cfg.discord.clientId = DISCORD_APP_ID;
    function saveCfg() { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) {} }

    // ---------- apply settings to the page ----------
    function applyAeTheme() {
        try {
            var env = JSON.parse(cep.getHostEnvironment());
            var c = env.appSkinInfo.panelBackgroundColor.color;
            var lum = (c.red + c.green + c.blue) / 3;
            document.documentElement.setAttribute("data-theme", lum > 140 ? "light" : "dark");
            document.documentElement.style.setProperty("--bg", "rgb(" + Math.round(c.red) + "," + Math.round(c.green) + "," + Math.round(c.blue) + ")");
        } catch (e) { document.documentElement.setAttribute("data-theme", "dark"); }
    }
    function applyTheme() {
        var root = document.documentElement;
        root.style.removeProperty("--bg");
        if (cfg.theme === "ae" && cep) applyAeTheme();
        else root.setAttribute("data-theme", cfg.theme === "ae" ? "dark" : cfg.theme);
        var tiles = document.querySelectorAll(".theme");
        for (var i = 0; i < tiles.length; i++) tiles[i].classList.toggle("sel", tiles[i].getAttribute("data-theme") === cfg.theme);
    }
    function applyAnim() {
        var b = document.body, on = cfg.animations;
        b.classList.toggle("anim-off", !on);
        b.classList.toggle("no-entrance", !cfg.entrance);
        b.classList.toggle("no-ripple", !cfg.ripple);
        b.classList.toggle("no-hover", !cfg.hover);
        b.classList.toggle("no-glow", !cfg.glow);
        var f = cfg.speed === "slow" ? 1.7 : cfg.speed === "fast" ? 0.55 : 1;
        var r = document.documentElement.style;
        r.setProperty("--d1", (0.18 * f).toFixed(3) + "s");
        r.setProperty("--d2", (0.35 * f).toFixed(3) + "s");
        r.setProperty("--d3", (0.45 * f).toFixed(3) + "s");
        var seg = document.querySelectorAll("#speedSeg button");
        for (var i = 0; i < seg.length; i++) seg[i].classList.toggle("sel", seg[i].getAttribute("data-speed") === cfg.speed);
    }
    // ---------- fit the panel to its window ----------
    var scaleNow = 1, fitKey = "";
    var BASE_W = 230;
    function fit(force) {
        var app = $("app"), iw = window.innerWidth, ih = window.innerHeight;
        if (!iw || !ih) return;
        var key = [iw, ih, cfg.size, view, app.offsetHeight].join("|");
        if (!force && key === fitKey) return;
        function layout(z) {
            var w = Math.min(iw / z, 360);
            app.style.width = w + "px";
            app.style.transform = "scale(" + z + ")";
            app.style.marginLeft = Math.max(0, (iw - w * z) / 2) + "px";
            return app.offsetHeight;
        }
        var z, h;
        if (cfg.size === "auto") {
            z = Math.max(0.75, Math.min(1.4, iw / BASE_W));
            h = layout(z);
            for (var i = 0; i < 3; i++) {
                var zh = Math.max(0.75, Math.min(z, ih / h));
                if (Math.abs(zh - z) < 0.005) break;
                z = zh; h = layout(z);
            }
        } else {
            z = (cfg.size === "small" ? 0.8 : cfg.size === "large" ? 1.25 : 1) * Math.min(1, iw / 200);
            z = Math.max(0.4, z);
            h = layout(z);
        }
        scaleNow = z;
        document.body.style.overflowY = (h * z > ih + 1) ? "auto" : "hidden";
        fitKey = [iw, ih, cfg.size, view, app.offsetHeight].join("|");
        placePill();
    }
    function applySize() {
        var seg = document.querySelectorAll("#sizeSeg button");
        for (var i = 0; i < seg.length; i++) seg[i].classList.toggle("sel", seg[i].getAttribute("data-size") === cfg.size);
        fit(true);
    }

    function syncSettingsUi() {
        $("sAutoTimer").checked = !!cfg.autoTimer;
        $("sAutoBackup").checked = !!cfg.autoBackup;
        $("sBackupMins").value = String(cfg.autoBackupMinutes || 15);
        var row = $("rowBackupMins");
        if (row) {
            row.style.opacity = cfg.autoBackup ? "1" : "0.45";
            row.style.pointerEvents = cfg.autoBackup ? "auto" : "none";
        }
        $("sAutoVersion").checked = !!cfg.autoVersion;
        $("sVersionMins").value = String(cfg.autoVersionMinutes || 30);
        $("sVersionKeep").value = String(cfg.versionKeep === 0 ? 0 : (cfg.versionKeep || 25));
        var vrow = $("rowVersionMins");
        if (vrow) { vrow.style.opacity = cfg.autoVersion ? "1" : "0.45"; vrow.style.pointerEvents = cfg.autoVersion ? "auto" : "none"; }
        $("aMaster").checked = cfg.animations;
        $("aEntrance").checked = cfg.entrance;
        $("aRipple").checked = cfg.ripple;
        $("aHover").checked = cfg.hover;
        $("aGlow").checked = cfg.glow;
    }

    // =====================================================================
    //  BRIDGE TO AFTER EFFECTS
    // =====================================================================
    function evalHost(code, cb) {
        if (!cep) { if (cb) cb(null); return; }
        cep.evalScript(code, function (res) { if (cb) cb(res); });
    }
    function extensionPath() {
        var p = decodeURI(cep.getSystemPath("extension"));
        return /Win/i.test(navigator.platform) ? p.replace("file:///", "") : p.replace("file://", "");
    }
    var HOST_VERSION = "1.1";
    var HOST_PROBE = "(typeof QuickFlowAPI === 'object' && QuickFlowAPI.version) ? String(QuickFlowAPI.version) : 'none'";
    function ensureHost(done) {
        evalHost(HOST_PROBE, function (v) {
            if (v === HOST_VERSION) return done(true);
            // not loaded, or an older host script is still in memory -> load the current one
            var path = (extensionPath() + "/host/QuickFlow.jsx").replace(/\\/g, "/").replace(/"/g, '\\"');
            evalHost('$.evalFile("' + path + '")', function () {
                evalHost(HOST_PROBE, function (v2) { done(v2 !== "none"); });
            });
        });
    }

    // =====================================================================
    //  TIMER (state comes from the host once per second, the clock ticks locally in between)
    // =====================================================================
    var last = null, lastAt = 0;

    function pad(n) { return (n < 10 ? "0" : "") + n; }
    function fmtClock(sec) {
        sec = Math.max(0, Math.floor(sec));
        var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
        return h + ":" + pad(m) + ":" + pad(s);
    }
    function fmtMS(sec) {
        sec = Math.max(0, Math.ceil(sec));
        var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
        return (h > 0 ? h + ":" + pad(m) : pad(m)) + ":" + pad(s);
    }
    function fmtShort(sec) {
        sec = Math.max(0, Math.floor(sec));
        var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
        if (h > 0) return h + "h " + pad(m) + "m";
        if (m > 0) return m + "m " + pad(s) + "s";
        return s + "s";
    }

    var CIRC = 326.73, lastBigText = "", lastToday = "";
    function renderLive() {
        try {
            var s = last;
            if (!s) return;
            var dt = Math.max(0, (Date.now() - lastAt) / 1000);
            var isTiming = !!(s.running || s.here);
            var tot = (Number(s.totalSec) || 0) + (isTiming ? dt : 0);
            var tod = (Number(s.todaySec) || 0) + (isTiming ? dt : 0);

            var big = fmtClock(tot);
            var elBig = $("big");
            if (elBig && big !== lastBigText) {
                elBig.textContent = big;
                lastBigText = big;
            }

            var pct = s.goalSec > 0 ? Math.min(100, tod / s.goalSec * 100) : (s.running ? 100 : 0);
            var elRing = $("ringFill");
            if (elRing) elRing.style.strokeDashoffset = String(CIRC * (1 - pct / 100));

            var todayTxt = "Today " + fmtShort(tod) + (s.goalSec > 0 ? "  /  " + (Math.round(s.goalSec / 360) / 10) + "h  (" + Math.round(pct) + "%)" : "");
            var elToday = $("today");
            if (elToday && todayTxt !== lastToday) {
                elToday.textContent = todayTxt;
                lastToday = todayTxt;
            }

            var elCd = $("cdLabel");
            if (elCd) elCd.textContent = s.cdSec >= 0 ? "Countdown   " + fmtMS(Math.max(0, s.cdSec - dt)) : "Countdown...";

            var elQuit = $("quitLabel");
            if (elQuit) elQuit.textContent = s.quitSec >= 0 ? "Save & Quit in " + fmtMS(Math.max(0, s.quitSec - dt)) : "Save & Quit...";
        } catch (e) {}
    }

    function render(s) {
        if (!s) return;
        last = s;
        lastAt = Date.now();
        $("pname").textContent = s.name || "\u00A0";
        $("big").className = "big" + (s.running ? " on" : "");
        $("dot").className = "dot" + (s.running ? " on" : "");
        $("ringWrap").className = "ring-wrap" + (s.running ? " on" : "");
        $("extra").textContent = s.extra || "";
        $("toggle").classList.toggle("running", s.running);
        $("toggleLabel").textContent = s.running ? "Pause" : "Start";
        $("toggleIcon").firstElementChild.setAttribute("href", s.running ? "#i-pause" : "#i-play");
        $("cd").classList.toggle("armed", s.cdOn);
        $("quit").classList.toggle("armed", s.quitOn);
        var st = $("status");
        st.textContent = s.status || "";
        st.className = "status" + (s.statusKind === "orange" || s.statusKind === "red" ? " " + s.statusKind : "");
        lastBigText = "";
        lastToday = "";
        renderLive();
        pushDiscord();
        fit();
    }

    var manualPaused = false;
    var prevRunning = null;
    var lastProjectName = "";
    var lastBackupAt = Date.now();
    var backupBusy = false;
    var lastVersionAt = Date.now();
    var versionBusy = false;

    function handleResult(res) {
        if (!res || res === "null" || res === "undefined" || res.indexOf("EvalScript error") === 0) return;
        try {
            var s = JSON.parse(res);
            if (s && prevRunning === true && !s.running) manualPaused = true;   // stopped (pause / countdown / save&quit): don't auto-restart
            prevRunning = s ? !!s.running : prevRunning;
            render(s);

            // Auto Timer logic: automatically starts the timer when working on a project
            if (s && s.name && s.name !== lastProjectName) {
                lastProjectName = s.name;
                manualPaused = false;
            }
            if (cfg.autoTimer && !manualPaused && s && !s.running && s.name && s.name !== "\u00A0") {
                run("startTimer", false);
            }

            // Auto Backup logic: automatically saves timestamped copies to _Backups at interval
            if (cfg.autoBackup && !backupBusy && s && s.saved) {
                var mins = Number(cfg.autoBackupMinutes) || 15;
                var intervalMs = mins * 60 * 1000;
                if (Date.now() - lastBackupAt >= intervalMs) {
                    lastBackupAt = Date.now();
                    backupBusy = true;
                    evalHost("QuickFlowAPI.autoBackup()", function (bRes) {
                        backupBusy = false;
                        handleResult(bRes);
                    });
                }
            }

            // Auto Version Save: numbered copies (name_v001.aep ...) in _Versions at the chosen interval
            if (cfg.autoVersion && !versionBusy && s && s.saved) {
                var vmins = Number(cfg.autoVersionMinutes) || 30;
                if (Date.now() - lastVersionAt >= vmins * 60 * 1000) {
                    lastVersionAt = Date.now();
                    versionBusy = true;
                    evalHost("QuickFlowAPI.autoVersion(" + (Number(cfg.versionKeep) || 0) + ")", function (vRes) {
                        versionBusy = false;
                        handleResult(vRes);
                    });
                }
            }
        } catch (e) {}
    }

    function run(name, shift, a1, a2, btn) {
        if (name === "toggle") {
            if (last && last.running) manualPaused = true;
            else manualPaused = false;
        } else if (name === "snapshotProject") {
            lastBackupAt = Date.now();
        } else if (name === "saveVersion") {
            lastVersionAt = Date.now();
            if (a1 === undefined) { a1 = Number(cfg.versionKeep) || 0; a2 = 0; }   // how many versions to keep
        }
        if (btn) btn.classList.add("busy");
        var code = "QuickFlowAPI.run(" + JSON.stringify(name) + "," + (shift ? "true" : "false") +
                   (a1 !== undefined ? "," + Number(a1) + "," + Number(a2) : "") + ")";
        evalHost(code, function (res) {
            if (btn) {
                btn.classList.remove("busy");
                btn.classList.remove("done"); void btn.offsetWidth; btn.classList.add("done");
            }
            handleResult(res);
        });
    }

    var busy = false, lastTickAt = 0;
    function tickSoon() { if (Date.now() - lastTickAt >= 800) tick(); }
    function tick() {
        if (busy) return;
        busy = true;
        lastTickAt = Date.now();
        var guard = setTimeout(function () { busy = false; }, 5000);   // a dialog in AE can block the call
        evalHost("QuickFlowAPI.tick()", function (res) { clearTimeout(guard); busy = false; handleResult(res); fit(); });
    }

    // =====================================================================
    //  DISCORD RICH PRESENCE
    // =====================================================================
    var dStart = 0;
    function buildActivity() {
        var s = last, c = cfg.discord;
        if (!s) return null;
        var dt = (Date.now() - lastAt) / 1000;
        var tot = s.totalSec + (s.here ? dt : 0), ses = s.sessSec + (s.here ? dt : 0);
        var parts = [];
        if (c.showComp && s.comp) parts.push("Comp: " + s.comp);
        if (c.showTotal) parts.push("Total " + fmtShort(tot));
        if (!parts.length) parts.push(s.running ? "Timer running" : "Idle");
        var start = 0;
        if (c.showTimer && s.running && s.here) {
            var want = Math.floor(Date.now() / 1000 - ses);
            if (!dStart || Math.abs(dStart - want) > 3) dStart = want;
            start = dStart;
        } else dStart = 0;
        return {
            details: (c.showProject && s.name) ? "Working on " + s.name : "Working in After Effects",
            state: parts.join(" \u2022 "),
            start: start,
            largeImage: c.largeImage, largeText: c.largeText
        };
    }

    function pushDiscord() {
        if (!cfg.discord.enabled) return;
        var a = buildActivity();
        if (a) D.setActivity(a);
    }

    function applyDiscord() {
        if (cfg.discord.enabled) {
            D.connect(DISCORD_APP_ID);
            pushDiscord();
        } else {
            D.disconnect();
        }
        showDiscordStatus();
    }
    function showDiscordStatus() {
        var on = cfg.discord.enabled;
        var st = !D.available ? "error" : (on ? D.status : "off");
        $("dDot").className = "sdot " + (st === "off" ? "" : st);
        $("dStatusTxt").textContent = !D.available ? "Unavailable" : (on ? D.statusText : "Off");
        var btn = $("dToggle");
        btn.classList.toggle("on", on && st === "connected");
        btn.classList.toggle("err", on && (st === "error"));
        $("dState").textContent = on ? (st === "connected" ? "ON" : st === "error" ? "ERROR" : "...") : "OFF";
    }
    D.onStatus = showDiscordStatus;

    // =====================================================================
    //  VIEWS / TABS
    // =====================================================================
    var view = "tools", lastTab = "tools";
    var TABVIEWS = ["tools", "timer", "extra"];

    function placePill() {
        var act = document.querySelector(".tab.active");
        var pill = $("pill");
        if (!act) return;
        pill.style.width = act.offsetWidth + "px";
        pill.style.transform = "translateX(" + act.offsetLeft + "px)";
    }

    function restagger(page) {
        if (page.id === "tab-timer") return;   // no entrance animation on the live clock page
        var kids = page.children;
        for (var i = 0; i < kids.length; i++) {
            kids[i].style.setProperty("--i", i);
            kids[i].style.animation = "none"; void kids[i].offsetWidth; kids[i].style.animation = "";
        }
    }

    function showView(name) {
        view = name;
        var isTab = TABVIEWS.indexOf(name) >= 0;
        if (isTab) lastTab = name;
        document.body.classList.toggle("settings-open", name === "settings" || name === "compressor" || name === "downgrader");
        var tabs = document.querySelectorAll(".tab");
        for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle("active", tabs[i].getAttribute("data-tab") === lastTab);
        window.showQuickFlowView = showView;
        var all = ["tools", "timer", "extra", "settings", "compressor", "downgrader"];
        for (var j = 0; j < all.length; j++) {
            var tabEl = $("tab-" + all[j]);
            if (tabEl) tabEl.classList.toggle("hidden", all[j] !== name);
        }
        fit(true);
        restagger($("tab-" + name));
        if (name === "timer" || name === "extra") renderLive();
        tick();
    }

    // =====================================================================
    //  EVENTS
    // =====================================================================
    function onCheck(id, fn) { var el = $(id); if (el) el.addEventListener("change", function () { fn(this.checked); saveCfg(); }); }
    function debounce(fn, ms) { var t; return function () { clearTimeout(t); t = setTimeout(fn, ms); }; }

    function bind() {
        // action buttons
        var btns = document.querySelectorAll("button[data-act]");
        for (var i = 0; i < btns.length; i++) {
            (function (b) { b.addEventListener("click", function (e) { run(b.getAttribute("data-act"), e.shiftKey, undefined, undefined, b); }); })(btns[i]);
        }

        // anchor grid
        var cells = [
            ["\u250C", 0, 0, "Top left"],    ["\u2191", 0.5, 0, "Top"],      ["\u2510", 1, 0, "Top right"],
            ["\u2190", 0, 0.5, "Left"],      ["\u25CF", 0.5, 0.5, "Center"], ["\u2192", 1, 0.5, "Right"],
            ["\u2514", 0, 1, "Bottom left"], ["\u2193", 0.5, 1, "Bottom"],   ["\u2518", 1, 1, "Bottom right"]
        ];
        var grid = $("anchorGrid");
        if (grid) {
            cells.forEach(function (c) {
                var b = document.createElement("button");
                b.textContent = c[0];
                b.title = "Anchor point: " + c[3];
                if (c[1] === 0.5 && c[2] === 0.5) b.className = "center";
                b.addEventListener("click", function () { run("anchor", false, c[1], c[2], b); });
                grid.appendChild(b);
            });
        }

        // tabs, gear, back
        var tabs = document.querySelectorAll(".tab");
        for (var j = 0; j < tabs.length; j++) {
            (function (t) { t.addEventListener("click", function () { showView(t.getAttribute("data-tab")); }); })(tabs[j]);
        }
        var gear = $("gear");
        if (gear) gear.addEventListener("click", function () { showView(view === "settings" ? lastTab : "settings"); });
        var back = $("back");
        if (back) back.addEventListener("click", function () { showView(lastTab); });
        window.addEventListener("resize", function () { fit(); });

        // theme picker
        var tg = $("themeGrid");
        if (tg) {
            THEMES.forEach(function (t) {
                var b = document.createElement("button");
                b.className = "theme";
                b.setAttribute("data-theme", t.id);
                b.innerHTML = '<div class="sw" style="background:linear-gradient(135deg,' + t.c[0] + ',' + t.c[1] + ')"></div><span>' + t.name + '</span>';
                b.addEventListener("click", function () { cfg.theme = t.id; saveCfg(); applyTheme(); });
                tg.appendChild(b);
            });
        }

        // automation options
        onCheck("sAutoTimer", function (v) {
            cfg.autoTimer = v;
            manualPaused = false;
            if (v && last && !last.running && last.name && last.name !== "\u00A0") {
                run("startTimer", false);
            }
        });
        onCheck("sAutoBackup", function (v) {
            cfg.autoBackup = v;
            var row = $("rowBackupMins");
            if (row) {
                row.style.opacity = v ? "1" : "0.45";
                row.style.pointerEvents = v ? "auto" : "none";
            }
            if (v) lastBackupAt = Date.now();
        });
        var sBackupMins = $("sBackupMins");
        if (sBackupMins) {
            sBackupMins.addEventListener("change", function () {
                cfg.autoBackupMinutes = parseInt(this.value, 10) || 15;
                saveCfg();
                lastBackupAt = Date.now();
            });
        }

        onCheck("sAutoVersion", function (v) {
            cfg.autoVersion = v;
            var vrow = $("rowVersionMins");
            if (vrow) { vrow.style.opacity = v ? "1" : "0.45"; vrow.style.pointerEvents = v ? "auto" : "none"; }
            if (v) lastVersionAt = Date.now();
        });
        var sVersionMins = $("sVersionMins");
        if (sVersionMins) {
            sVersionMins.addEventListener("change", function () {
                cfg.autoVersionMinutes = parseInt(this.value, 10) || 30;
                saveCfg();
                lastVersionAt = Date.now();
            });
        }
        var sVersionKeep = $("sVersionKeep");
        if (sVersionKeep) {
            sVersionKeep.addEventListener("change", function () {
                var v = parseInt(this.value, 10);
                cfg.versionKeep = isNaN(v) ? 25 : v;
                saveCfg();
            });
        }

        // animation options
        onCheck("aMaster",   function (v) { cfg.animations = v; applyAnim(); });
        onCheck("aEntrance", function (v) { cfg.entrance = v; applyAnim(); });
        onCheck("aRipple",   function (v) { cfg.ripple = v; applyAnim(); });
        onCheck("aHover",    function (v) { cfg.hover = v; applyAnim(); });
        onCheck("aGlow",     function (v) { cfg.glow = v; applyAnim(); });
        var sz = document.querySelectorAll("#sizeSeg button");
        for (var q = 0; q < sz.length; q++) {
            (function (b) { b.addEventListener("click", function () { cfg.size = b.getAttribute("data-size"); saveCfg(); applySize(); }); })(sz[q]);
        }
        var seg = document.querySelectorAll("#speedSeg button");
        for (var k = 0; k < seg.length; k++) {
            (function (b) { b.addEventListener("click", function () { cfg.speed = b.getAttribute("data-speed"); saveCfg(); applyAnim(); restagger($("tab-settings")); }); })(seg[k]);
        }
        var resetSettings = $("resetSettings");
        if (resetSettings) {
            resetSettings.addEventListener("click", function () {
                var keepDiscord = cfg.discord;
                cfg = clone(DEFAULTS); cfg.discord = keepDiscord;
                saveCfg(); applyTheme(); applyAnim(); applySize(); syncSettingsUi(); restagger($("tab-settings"));
            });
        }

        // Extra: Discord RPC button
        var dToggle = $("dToggle");
        if (dToggle) {
            dToggle.addEventListener("click", function () {
                cfg.discord.enabled = !cfg.discord.enabled;
                saveCfg();
                applyDiscord();
            });
        }

        // =====================================================================
        //  AEP & FFX DOWNGRADER
        // =====================================================================
        var dgQueue = [];
        var workerScript = [
            "self.onmessage = function (e) {",
            "  try {",
            "    var data = e.data;",
            "    var bytes = new Uint8Array(data.buffer);",
            "    if (bytes.length < 32 || bytes[0] !== 0x52 || bytes[1] !== 0x49 || bytes[2] !== 0x46 || bytes[3] !== 0x58) {",
            "      self.postMessage({ id: data.id, ok: false, error: 'Not a valid big-endian RIFX container' }); return;",
            "    }",
            "    var isAep = (bytes[8] === 0x45 && bytes[9] === 0x67 && bytes[10] === 0x67 && bytes[11] === 0x21);",
            "    var isFfx = (bytes[8] === 0x46 && bytes[9] === 0x61 && bytes[10] === 0x46 && bytes[11] === 0x58);",
            "    if (!isAep && !isFfx) {",
            "      self.postMessage({ id: data.id, ok: false, error: 'Not an After Effects project (Egg!) or preset (FaFX)' }); return;",
            "    }",
            "    var headPos = -1;",
            "    for (var i = 12; i < Math.min(128, bytes.length - 4); i++) {",
            "      if (bytes[i] === 0x68 && bytes[i+1] === 0x65 && bytes[i+2] === 0x61 && bytes[i+3] === 0x64) { headPos = i; break; }",
            "    }",
            "    if (headPos === -1) {",
            "      self.postMessage({ id: data.id, ok: false, error: 'Could not find project head chunk' }); return;",
            "    }",
            "    var aepMap = { '2019': 0x5D, '2020': 0x5D, '2021': 0x5D, '2022': 0x5D, '2023': 0x5E, '2024': 0x5F, '2025': 0x60, '2026': 0x61 };",
            "    var ffxMap = { '2017': 0x55, '2018': 0x56, '2019': 0x57, '2020': 0x58, '2021': 0x59, '2022': 0x5D, '2023': 0x5E, '2024': 0x5F, '2025': 0x60, '2026': 0x61 };",
            "    var targetMarker = isAep ? (aepMap[data.targetYear] || 0x5D) : (ffxMap[data.targetYear] || 0x5D);",
            "    var output = new Uint8Array(bytes.length);",
            "    output.set(bytes);",
            "    var detectedMarker = 0;",
            "    var ldtaPatched = 0;",
            "    if (isAep) {",
            "      detectedMarker = output[headPos + 9];",
            "      output[headPos + 9] = targetMarker;",
            "      if (targetMarker <= 0x5D) {",
            "        for (var p = 0; p < output.length - 200; p++) {",
            "          if (output[p] === 0x6C && output[p+1] === 0x64 && output[p+2] === 0x74 && output[p+3] === 0x61) {",
            "            var sz = (output[p+4] << 24) | (output[p+5] << 16) | (output[p+6] << 8) | output[p+7];",
            "            if (sz === 164) {",
            "              output[p+4] = 0; output[p+5] = 0; output[p+6] = 0; output[p+7] = 0x9C;",
            "              var uPos = p + 172;",
            "              if (output[uPos] === 0x55 && output[uPos+1] === 0x74 && output[uPos+2] === 0x66 && output[uPos+3] === 0x38) {",
            "                var uLen = (output[uPos+4] << 24) | (output[uPos+5] << 16) | (output[uPos+6] << 8) | output[uPos+7];",
            "                var uTotal = 8 + uLen; if (uLen % 2 !== 0) uTotal++;",
            "                var targetPos = p + 164;",
            "                for (var c = 0; c < uTotal; c++) { output[targetPos + c] = output[uPos + c]; }",
            "                var junkPos = targetPos + uTotal;",
            "                output[junkPos] = 0x4A; output[junkPos+1] = 0x55; output[junkPos+2] = 0x4E; output[junkPos+3] = 0x4B;",
            "                output[junkPos+4] = 0; output[junkPos+5] = 0; output[junkPos+6] = 0; output[junkPos+7] = 0;",
            "                ldtaPatched++;",
            "              }",
            "            }",
            "          }",
            "        }",
            "      }",
            "    } else {",
            "      detectedMarker = output[headPos + 15];",
            "      output[headPos + 15] = targetMarker;",
            "    }",
            "    self.postMessage({ id: data.id, ok: true, buffer: output.buffer, isAep: isAep, isFfx: isFfx, detectedMarker: detectedMarker, targetMarker: targetMarker, ldtaPatched: ldtaPatched }, [output.buffer]);",
            "  } catch (err) {",
            "    self.postMessage({ id: (e.data && e.data.id), ok: false, error: err.toString() });",
            "  }",
            "};"
        ].join("\n");

        var dgWorker = null;
        var pendingJobs = {};
        try {
            var blob = new Blob([workerScript], { type: "application/javascript" });
            dgWorker = new Worker(URL.createObjectURL(blob));
            dgWorker.onmessage = function (e) {
                var res = e.data;
                var cb = pendingJobs[res.id];
                if (cb) { delete pendingJobs[res.id]; cb(res); }
            };
        } catch (eW) { dgWorker = null; }

        function executeDowngrade(id, buffer, targetYear, cb) {
            if (dgWorker) {
                pendingJobs[id] = cb;
                dgWorker.postMessage({ id: id, buffer: buffer, targetYear: targetYear }, [buffer]);
            } else {
                // Synchronous fallback
                try {
                    var bytes = new Uint8Array(buffer);
                    if (bytes.length < 32 || bytes[0] !== 0x52 || bytes[1] !== 0x49 || bytes[2] !== 0x46 || bytes[3] !== 0x58) {
                        return cb({ id: id, ok: false, error: "Not a valid big-endian RIFX container" });
                    }
                    var isAep = (bytes[8] === 0x45 && bytes[9] === 0x67 && bytes[10] === 0x67 && bytes[11] === 0x21);
                    var isFfx = (bytes[8] === 0x46 && bytes[9] === 0x61 && bytes[10] === 0x46 && bytes[11] === 0x58);
                    var headPos = -1;
                    for (var i = 12; i < Math.min(128, bytes.length - 4); i++) {
                        if (bytes[i] === 0x68 && bytes[i+1] === 0x65 && bytes[i+2] === 0x61 && bytes[i+3] === 0x64) { headPos = i; break; }
                    }
                    if (headPos === -1) return cb({ id: id, ok: false, error: "Could not find head chunk" });
                    var aepMap = { '2019': 0x5D, '2020': 0x5D, '2021': 0x5D, '2022': 0x5D, '2023': 0x5E, '2024': 0x5F, '2025': 0x60, '2026': 0x61 };
                    var ffxMap = { '2017': 0x55, '2018': 0x56, '2019': 0x57, '2020': 0x58, '2021': 0x59, '2022': 0x5D, '2023': 0x5E, '2024': 0x5F, '2025': 0x60, '2026': 0x61 };
                    var targetMarker = isAep ? (aepMap[targetYear] || 0x5D) : (ffxMap[targetYear] || 0x5D);
                    var output = new Uint8Array(bytes.length); output.set(bytes);
                    var detectedMarker = 0, ldtaPatched = 0;
                    if (isAep) {
                        detectedMarker = output[headPos + 9]; output[headPos + 9] = targetMarker;
                        if (targetMarker <= 0x5D) {
                            for (var p = 0; p < output.length - 200; p++) {
                                if (output[p] === 0x6C && output[p+1] === 0x64 && output[p+2] === 0x74 && output[p+3] === 0x61) {
                                    var sz = (output[p+4] << 24) | (output[p+5] << 16) | (output[p+6] << 8) | output[p+7];
                                    if (sz === 164) {
                                        output[p+4] = 0; output[p+5] = 0; output[p+6] = 0; output[p+7] = 0x9C;
                                        var uPos = p + 172;
                                        if (output[uPos] === 0x55 && output[uPos+1] === 0x74 && output[uPos+2] === 0x66 && output[uPos+3] === 0x38) {
                                            var uLen = (output[uPos+4] << 24) | (output[uPos+5] << 16) | (output[uPos+6] << 8) | output[uPos+7];
                                            var uTotal = 8 + uLen; if (uLen % 2 !== 0) uTotal++;
                                            var targetPos = p + 164;
                                            for (var c = 0; c < uTotal; c++) { output[targetPos + c] = output[uPos + c]; }
                                            var junkPos = targetPos + uTotal;
                                            output[junkPos] = 0x4A; output[junkPos+1] = 0x55; output[junkPos+2] = 0x4E; output[junkPos+3] = 0x4B;
                                            output[junkPos+4] = 0; output[junkPos+5] = 0; output[junkPos+6] = 0; output[junkPos+7] = 0;
                                            ldtaPatched++;
                                        }
                                    }
                                }
                            }
                        }
                    } else {
                        detectedMarker = output[headPos + 15]; output[headPos + 15] = targetMarker;
                    }
                    cb({ id: id, ok: true, buffer: output.buffer, isAep: isAep, isFfx: isFfx, detectedMarker: detectedMarker, targetMarker: targetMarker, ldtaPatched: ldtaPatched });
                } catch (err) { cb({ id: id, ok: false, error: err.toString() }); }
            }
        }

        function markerToYearLabel(marker, isAep) {
            if (isAep) {
                if (marker <= 0x5D) return "2020-2022";
                if (marker === 0x5E) return "2023";
                if (marker === 0x5F) return "2024";
                if (marker === 0x60) return "2025";
                if (marker === 0x61) return "2026";
            } else {
                if (marker === 0x55) return "2017";
                if (marker === 0x56) return "2018";
                if (marker === 0x57) return "2019";
                if (marker === 0x58) return "2020";
                if (marker === 0x59) return "2021";
                if (marker === 0x5D) return "2022";
                if (marker === 0x5E) return "2023";
                if (marker === 0x5F) return "2024";
                if (marker === 0x60) return "2025";
                if (marker === 0x61) return "2026";
            }
            return "0x" + Number(marker).toString(16).toUpperCase();
        }

        function formatBytes(bytes) {
            if (bytes < 1024) return bytes + " B";
            if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " KB";
            return (bytes / 1048576).toFixed(1) + " MB";
        }

        function downloadBlob(buf, filename) {
            var b = new Blob([buf], { type: "application/octet-stream" });
            var url = URL.createObjectURL(b);
            var a = document.createElement("a");
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            setTimeout(function () {
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
            }, 1000);
        }

        function base64ToUint8(b64) {
            var bin = atob(b64);
            var u8 = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
            return u8;
        }

        function uint8ToBase64(u8) {
            var bin = "";
            var len = u8.byteLength;
            for (var i = 0; i < len; i++) bin += String.fromCharCode(u8[i]);
            return btoa(bin);
        }

        function renderDgQueue() {
            var qEl = $("dgQueue");
            var listEl = $("dgFileList");
            if (!qEl || !listEl) return;
            if (!dgQueue.length) { qEl.classList.add("hidden"); return; }
            qEl.classList.remove("hidden");
            var elQCount = $("dgQueueCount");
            if (elQCount) elQCount.textContent = dgQueue.length + (dgQueue.length === 1 ? " file" : " files");
            listEl.innerHTML = "";

            dgQueue.forEach(function (item, idx) {
                var row = document.createElement("div");
                row.className = "dg-item";

                var info = document.createElement("div");
                info.className = "dg-item-info";

                var nameDiv = document.createElement("div");
                nameDiv.className = "dg-item-name";
                nameDiv.textContent = item.name;
                nameDiv.title = item.name;

                var metaDiv = document.createElement("div");
                metaDiv.className = "dg-item-meta";

                var szSpan = document.createElement("span");
                szSpan.textContent = formatBytes(item.size);
                metaDiv.appendChild(szSpan);

                if (item.srcYear) {
                    var srcBadge = document.createElement("span");
                    srcBadge.className = "dg-badge src";
                    srcBadge.textContent = "AE " + item.srcYear;
                    metaDiv.appendChild(srcBadge);

                    var arrSpan = document.createElement("span");
                    arrSpan.textContent = "\u2192";
                    metaDiv.appendChild(arrSpan);

                    var tgtBadge = document.createElement("span");
                    tgtBadge.className = "dg-badge tgt";
                    var elTgYear = $("dgTargetYear");
                    tgtBadge.textContent = "AE " + (elTgYear ? elTgYear.value : "2020");
                    metaDiv.appendChild(tgtBadge);
                }

                if (item.status === "done") {
                    var doneBadge = document.createElement("span");
                    doneBadge.className = "dg-badge done";
                    doneBadge.textContent = "Done";
                    metaDiv.appendChild(doneBadge);
                } else if (item.status === "err") {
                    var errBadge = document.createElement("span");
                    errBadge.className = "dg-badge err";
                    errBadge.textContent = "Error";
                    metaDiv.appendChild(errBadge);
                }

                info.appendChild(nameDiv);
                info.appendChild(metaDiv);

                var act = document.createElement("div");
                act.className = "dg-item-act";

                var dlBtn = document.createElement("button");
                dlBtn.className = "dg-btn-dl" + (item.status === "done" ? " done" : "");
                dlBtn.textContent = item.status === "converting" ? "..." : (item.status === "done" ? "Saved" : "Convert");
                dlBtn.addEventListener("click", function () { convertDgItem(item); });

                act.appendChild(dlBtn);
                row.appendChild(info);
                row.appendChild(act);
                listEl.appendChild(row);
            });
        }

        function inspectFileHeader(item) {
            var slice = item.file.slice(0, 64);
            var reader = new FileReader();
            reader.onload = function (e) {
                var bytes = new Uint8Array(e.target.result);
                if (bytes.length >= 32) {
                    var isAep = (bytes[8] === 0x45 && bytes[9] === 0x67 && bytes[10] === 0x67 && bytes[11] === 0x21);
                    var isFfx = (bytes[8] === 0x46 && bytes[9] === 0x61 && bytes[10] === 0x46 && bytes[11] === 0x58);
                    for (var i = 12; i < Math.min(128, bytes.length - 4); i++) {
                        if (bytes[i] === 0x68 && bytes[i+1] === 0x65 && bytes[i+2] === 0x61 && bytes[i+3] === 0x64) {
                            var marker = isAep ? bytes[i + 9] : bytes[i + 15];
                            item.srcYear = markerToYearLabel(marker, isAep);
                            renderDgQueue();
                            break;
                        }
                    }
                }
            };
            reader.readAsArrayBuffer(slice);
        }

        function addFilesToQueue(files) {
            for (var i = 0; i < files.length; i++) {
                var f = files[i];
                var ext = f.name.toLowerCase().split('.').pop();
                if (ext !== "aep" && ext !== "ffx") continue;
                var item = {
                    id: "file_" + Date.now() + "_" + Math.random().toString(36).substr(2, 6),
                    name: f.name,
                    size: f.size,
                    file: f,
                    status: "ready"
                };
                dgQueue.push(item);
                inspectFileHeader(item);
            }
            renderDgQueue();
        }

        function convertDgItem(item, doneCb) {
            if (item.status === "converting") return;
            item.status = "converting";
            renderDgQueue();
            var elTgYear2 = $("dgTargetYear");
            var targetYear = elTgYear2 ? elTgYear2.value : "2020";

            var reader = new FileReader();
            reader.onload = function (e) {
                executeDowngrade(item.id, e.target.result, targetYear, function (res) {
                    if (res && res.ok) {
                        item.status = "done";
                        var dotIdx = item.name.lastIndexOf('.');
                        var baseName = dotIdx !== -1 ? item.name.substring(0, dotIdx) : item.name;
                        var ext = dotIdx !== -1 ? item.name.substring(dotIdx) : ".aep";
                        var outName = baseName + "_downgraded_" + targetYear + ext;
                        downloadBlob(res.buffer, outName);
                        var st = $("status");
                        if (st) {
                            st.textContent = "Downgraded \"" + outName + "\" (" + (res.ldtaPatched ? res.ldtaPatched + " layers" : "patched") + ")!";
                            st.className = "status";
                        }
                    } else {
                        item.status = "err";
                        alert("Downgrade failed: " + (res ? res.error : "Unknown error"));
                    }
                    renderDgQueue();
                    if (doneCb) doneCb();
                });
            };
            reader.readAsArrayBuffer(item.file);
        }

        // Open native ScriptUI popup dialog
        var btnOpen = $("btnOpenDowngrader");
        if (btnOpen) {
            btnOpen.addEventListener("click", function (e) {
                if (e) { e.preventDefault(); e.stopPropagation(); }
                showView("downgrader"); if (window.QuickFlowDowngrader) { window.QuickFlowDowngrader.refreshProject(); }
            });
        }

        var btnCompressor = $("btnOpenCompressor");
        if (btnCompressor) {
            btnCompressor.addEventListener("click", function (e) {
                if (e) { e.preventDefault(); e.stopPropagation(); }
                showView("compressor");
                if (window.QuickFlowCompressor) {
                    window.QuickFlowCompressor.refreshCompLayer();
                }
            });
        }

        // Drop zone
        var dropZone = $("dgDropZone");
        var fileInput = $("dgFileInput");
        if (dropZone && fileInput) {
            dropZone.addEventListener("click", function () { fileInput.click(); });
            fileInput.addEventListener("change", function () {
                if (this.files && this.files.length) addFilesToQueue(this.files);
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
                    addFilesToQueue(e.dataTransfer.files);
                }
            });
        }

        // Convert All & Clear All
        var convertAllBtn = $("dgConvertAllBtn");
        if (convertAllBtn) {
            convertAllBtn.addEventListener("click", function () {
                var i = 0;
                function next() {
                    while (i < dgQueue.length && dgQueue[i].status === "done") i++;
                    if (i < dgQueue.length) {
                        convertDgItem(dgQueue[i], function () { i++; next(); });
                    }
                }
                next();
            });
        }

        var clearBtn = $("dgClearAllBtn");
        if (clearBtn) {
            clearBtn.addEventListener("click", function () {
                dgQueue = [];
                renderDgQueue();
            });
        }

        // Downgrade Current Active Project (if HTML button present)
        var dgActiveBtn = $("dgActiveBtn");
        if (dgActiveBtn) {
            dgActiveBtn.addEventListener("click", function () {
                var btn = this;
                btn.classList.add("busy");
                var elTarget = $("dgTargetYear");
                var targetYear = elTarget ? elTarget.value : "2020";

                evalHost("QuickFlowAPI.getActiveProjectInfoForDowngrade()", function (res) {
                    btn.classList.remove("busy");
                    try {
                        var data = JSON.parse(res);
                        if (!data || !data.ok) return;

                        var filePath = data.filePath;
                        var fileName = data.fileName;
                        var backupDir = data.backupDir;

                        if (window.cep && window.cep.fs) {
                            var readRes = window.cep.fs.readFile(filePath, window.cep.fs.encoding.Base64);
                            if (readRes.err !== 0) {
                                alert("Could not read project file: error " + readRes.err);
                                return;
                            }
                            var u8 = base64ToUint8(readRes.data);
                            var copyBuf = u8.buffer.slice(0);

                            executeDowngrade("active_proj", copyBuf, targetYear, function (dRes) {
                                if (dRes && dRes.ok) {
                                    var baseName = fileName.replace(/\.aep$/i, "");
                                    var outFileName = baseName + "_downgraded_" + targetYear + ".aep";
                                    var outPath = backupDir + "/" + outFileName;

                                    var b64Out = uint8ToBase64(new Uint8Array(dRes.buffer));
                                    var writeRes = window.cep.fs.writeFile(outPath, b64Out, window.cep.fs.encoding.Base64);

                                    if (writeRes.err === 0) {
                                        alert("Project Downgraded Successfully!\n\nSaved to:\n" + outPath);
                                        var st = $("status");
                                        if (st) {
                                            st.textContent = "Saved " + outFileName + " to _Backups!";
                                            st.className = "status";
                                        }
                                    } else {
                                        downloadBlob(dRes.buffer, outFileName);
                                    }
                                } else {
                                    alert("Downgrade error: " + (dRes ? dRes.error : "Unknown"));
                                }
                            });
                        }
                    } catch (e) {
                        alert("Active project downgrade error: " + e.toString());
                    }
                });
            });
        }

        // ripple
        document.addEventListener("mousedown", function (e) {
            var b = e.target.closest ? e.target.closest("button") : null;
            if (!b || b.classList.contains("tab") || b.classList.contains("linkbtn") || !cfg.animations || !cfg.ripple) return;
            var r = b.getBoundingClientRect(), z = scaleNow || 1, d = Math.max(r.width, r.height) / z * 2;
            var rp = document.createElement("span");
            rp.className = "ripple";
            rp.style.width = rp.style.height = d + "px";
            rp.style.left = ((e.clientX - r.left) / z - d / 2) + "px";
            rp.style.top = ((e.clientY - r.top) / z - d / 2) + "px";
            b.appendChild(rp);
            setTimeout(function () { if (rp.parentNode) rp.parentNode.removeChild(rp); }, 600);
        });
    }

    // =====================================================================
    //  START
    // =====================================================================
    function init() {
        // 1. ALWAYS start live timers and animation loops first so UI updates immediately
        try { setInterval(renderLive, 250); } catch (eI) {}
        try {
            function animLoop() {
                renderLive();
                requestAnimationFrame(animLoop);
            }
            requestAnimationFrame(animLoop);
        } catch (eR) {}
        if (typeof global !== "undefined" && typeof global.setInterval === "function") {
            try { global.setInterval(renderLive, 250); } catch (eG) {}
        }

        // 2. Keep-alive Web Worker (immune to CEF background throttling)
        try {
            var workerBlob = new Blob([
                "var c = 0;\n" +
                "setInterval(function() {\n" +
                "    c++;\n" +
                "    postMessage('live');\n" +
                "    if (c % 4 === 0) postMessage('tick');\n" +
                "}, 250);\n"
            ], { type: "application/javascript" });
            var keepAliveWorker = new Worker(URL.createObjectURL(workerBlob));
            keepAliveWorker.onmessage = function (ev) {
                if (ev.data === "live") renderLive();
                else if (ev.data === "tick") tickSoon();
            };
        } catch (eWorker) {}

        // 3. User interaction wakeups
        try {
            window.addEventListener("focus", function () { renderLive(); tick(); });
            window.addEventListener("mouseenter", renderLive);
            window.addEventListener("mousemove", debounce(renderLive, 100));
        } catch (eEv) {}

        // 4. Safely initialize DOM bindings and UI
        try { bind(); } catch (eBind) { console.error("bind error:", eBind); }
        try { syncSettingsUi(); } catch (eSync) {}
        try { applyTheme(); } catch (eTh) {}
        try { applyAnim(); } catch (eAn) {}
        try { applySize(); } catch (eSz) {}
        try { cep.addEventListener("com.adobe.csxs.events.ThemeColorChanged", function () { if (cfg.theme === "ae") applyTheme(); }); } catch (e) {}
        try { setTimeout(function () { fit(true); }, 60); } catch (eFit) {}
        try { restagger($("tab-tools")); } catch (eRes) {}
        try { showDiscordStatus(); } catch (eD) {}
        try { if (cfg.discord.enabled) applyDiscord(); } catch (eDA) {}

        // 5. Connect to host
        if (!cep) {
            var o = $("offline");
            if (o) {
                o.textContent = "Open this panel inside After Effects (Window > Extensions > QuickFlow).";
                o.classList.remove("hidden");
            }
            return;
        }
        ensureHost(function (ok) {
            if (!ok) {
                var o2 = $("offline");
                if (o2) {
                    o2.textContent = "QuickFlow could not load its host script (host/QuickFlow.jsx).";
                    o2.classList.remove("hidden");
                }
                return;
            }
            tick();
            setInterval(tickSoon, 1000);
            if (typeof global !== "undefined" && typeof global.setInterval === "function") {
                try { global.setInterval(tickSoon, 1000); } catch (eG2) {}
            }
        });
    }

    document.addEventListener("DOMContentLoaded", init);
})();
