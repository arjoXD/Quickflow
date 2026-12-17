/* Minimal Discord Rich Presence client (IPC).
 * Works natively on every PC without downloading Node.js or Python!
 * - Uses in-panel Node.js IPC if available
 * - Automatically falls back to native OS bridge (PowerShell on Windows, python3/sh on macOS)
 */
(function () {
    "use strict";

    var cep = window.__adobe_cep__;

    function req(name) {
        try { if (typeof require === "function") return require(name); } catch (e) {}
        try { if (window.cep_node && window.cep_node.require) return window.cep_node.require(name); } catch (e2) {}
        return null;
    }

    var net = req("net");
    var proc = (typeof process !== "undefined") ? process : (window.cep_node && window.cep_node.process) || null;
    var nodeAvailable = !!(net && proc && typeof Buffer !== "undefined");

    var isWin = /^win/i.test((proc && proc.platform) || navigator.platform || "");
    if (typeof navigator !== "undefined" && navigator.userAgent) {
        if (/windows/i.test(navigator.userAgent)) isWin = true;
        else if (/macintosh|mac os x/i.test(navigator.userAgent)) isWin = false;
    }

    var D = {
        available: true,        // Native bridge works on every PC without installing anything!
        status: "off",          // off | connecting | connected | error
        statusText: "Not connected",
        user: "",
        onStatus: null
    };

    var wanted = false;
    var clientId = "";
    var currentActivity = null;

    function setStatus(st, text) {
        D.status = st;
        D.statusText = text;
        if (D.onStatus) {
            try { D.onStatus(D); } catch (e) {}
        }
    }

    function clip(s) {
        s = String(s || "").trim();
        if (s.length < 2) s = s + "\u200B\u200B";
        return s.length > 120 ? s.substring(0, 119) + "\u2026" : s;
    }

    function formatActivity(a) {
        if (!a) return null;
        var act = { details: clip(a.details), state: clip(a.state), instance: false };
        if (a.start) act.timestamps = { start: a.start };
        if (a.largeImage) act.assets = { large_image: a.largeImage, large_text: clip(a.largeText || "QuickFlow") };
        return act;
    }

    // =========================================================================
    //  ENGINE 1: DIRECT NODE.JS IPC (when Node.js is available inside CEP)
    // =========================================================================
    var NodeEngine = (function () {
        if (!nodeAvailable) return null;

        var sock = null, ready = false, buf = null;
        var lastKey = "", lastSent = 0, flushTimer = null, retryTimer = null, attempt = 0, candIdx = 0, cands = [];

        function candidates() {
            var out = [], i;
            if (isWin) {
                for (i = 0; i < 10; i++) out.push("\\\\?\\pipe\\discord-ipc-" + i);
            } else {
                var env = proc.env || {}, bases = [env.XDG_RUNTIME_DIR, env.TMPDIR, env.TMP, env.TEMP, "/tmp"], seen = {}, b, j;
                for (j = 0; j < bases.length; j++) {
                    b = bases[j];
                    if (!b || seen[b]) continue;
                    seen[b] = 1;
                    b = b.replace(/\/$/, "");
                    for (i = 0; i < 10; i++) {
                        out.push(b + "/discord-ipc-" + i);
                        out.push(b + "/snap.discord/discord-ipc-" + i);
                        out.push(b + "/app/com.discordapp.Discord/discord-ipc-" + i);
                    }
                }
            }
            return out;
        }

        function encode(op, obj) {
            var json = Buffer.from(JSON.stringify(obj), "utf8");
            var b = Buffer.alloc(8 + json.length);
            b.writeInt32LE(op, 0);
            b.writeInt32LE(json.length, 4);
            json.copy(b, 8);
            return b;
        }

        function send(op, obj) {
            if (sock && !sock.destroyed) { try { sock.write(encode(op, obj)); } catch (e) {} }
        }

        function onData(chunk) {
            buf = buf ? Buffer.concat([buf, chunk]) : chunk;
            while (buf.length >= 8) {
                var op = buf.readInt32LE(0), len = buf.readInt32LE(4);
                if (buf.length < 8 + len) break;
                var body = buf.slice(8, 8 + len).toString("utf8");
                buf = buf.slice(8 + len);
                var msg = null;
                try { msg = JSON.parse(body); } catch (e) {}
                if (op === 1 && msg && msg.evt === "READY") {
                    ready = true; attempt = 0;
                    D.user = (msg.data && msg.data.user && (msg.data.user.global_name || msg.data.user.username)) || "";
                    setStatus("connected", D.user ? "Connected as " + D.user : "Connected");
                    lastKey = "";
                    scheduleFlush(0);
                } else if (op === 1 && msg && msg.evt === "ERROR") {
                    setStatus("error", (msg.data && msg.data.message) || "Discord error");
                } else if (op === 3) {
                    send(4, msg || {});
                } else if (op === 2) {
                    dropSocket();
                    if (wanted) retryLater();
                }
            }
        }

        function dropSocket() {
            ready = false; buf = null;
            if (sock) { try { sock.removeAllListeners(); sock.on("error", function () {}); sock.destroy(); } catch (e) {} }
            sock = null;
        }

        function tryNext() {
            if (!wanted) return;
            if (candIdx >= cands.length) {
                candIdx = 0;
                setStatus("error", "Discord not found - open the Discord app");
                retryLater();
                return;
            }
            var path = cands[candIdx++];
            var s;
            try { s = net.createConnection(path); } catch (e) { return tryNext(); }
            var opened = false;
            sock = s;
            s.on("connect", function () {
                opened = true;
                send(0, { v: 1, client_id: clientId });
            });
            s.on("data", onData);
            s.on("error", function () {
                if (!opened) { if (sock === s) { sock = null; } tryNext(); }
            });
            s.on("close", function () {
                if (opened && sock === s) { dropSocket(); if (wanted) { setStatus("connecting", "Reconnecting..."); retryLater(); } }
            });
        }

        function retryLater() {
            if (retryTimer || !wanted) return;
            attempt++;
            retryTimer = setTimeout(function () { retryTimer = null; if (wanted && !ready) { cands = candidates(); candIdx = 0; tryNext(); } }, Math.min(30000, 3000 * attempt));
        }

        function scheduleFlush(ms) {
            if (flushTimer) return;
            flushTimer = setTimeout(function () { flushTimer = null; flush(); }, ms);
        }

        function flush() {
            if (!ready || !currentActivity) return;
            var wait = 5000 - (Date.now() - lastSent);
            if (wait > 0) { scheduleFlush(wait); return; }
            var act = formatActivity(currentActivity);
            var key = JSON.stringify(act);
            if (key === lastKey) return;
            lastKey = key; lastSent = Date.now();
            send(1, { cmd: "SET_ACTIVITY", args: { pid: proc.pid, activity: act }, nonce: String(Date.now()) + Math.random() });
        }

        return {
            connect: function (id) {
                wanted = true; clientId = id; attempt = 0;
                setStatus("connecting", "Connecting...");
                cands = candidates(); candIdx = 0;
                tryNext();
            },
            disconnect: function (silent) {
                wanted = false;
                if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
                if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
                if (sock && ready) { try { send(1, { cmd: "SET_ACTIVITY", args: { pid: proc.pid, activity: null }, nonce: "x" + Date.now() }); } catch (e) {} }
                dropSocket();
                lastKey = "";
                if (!silent) setStatus("off", "Not connected");
            },
            setActivity: function () {
                flush();
            }
        };
    })();

    // =========================================================================
    //  ENGINE 2: NATIVE OS BRIDGE (PowerShell on Windows, python3/sh on macOS)
    //  Works on 100% of Windows PCs without downloading Python or Node.js!
    // =========================================================================
    var BridgeEngine = (function () {
        var pollTimer = null;
        var cachedDataDir = "";
        var cachedExtPath = "";
        var bridgeSpawned = false;

        function cleanPath(p) {
            if (!p) return "";
            try { p = decodeURI(p); } catch (e) {}
            p = p.replace(/^file:\/{1,3}/i, "");
            return p;
        }

        function getPaths(cb) {
            if (cachedDataDir && cachedExtPath) {
                if (cb) cb(cachedDataDir, cachedExtPath);
                return;
            }

            if (cep && cep.getSystemPath) {
                try {
                    var d = cleanPath(cep.getSystemPath("myDocuments"));
                    var ext = cleanPath(cep.getSystemPath("extension"));
                    if (d && ext) {
                        var sep = isWin ? "\\" : "/";
                        cachedDataDir = d.replace(/[\\\/]$/, "") + sep + "QuickFlow";
                        cachedExtPath = ext.replace(/[\\\/]$/, "");
                        if (cb) cb(cachedDataDir, cachedExtPath);
                        return;
                    }
                } catch (e) {}
            }

            // Fallback via ExtendScript
            if (cep && cep.evalScript) {
                cep.evalScript("typeof QuickFlowAPI !== 'undefined' && QuickFlowAPI.getPaths ? QuickFlowAPI.getPaths() : '{}'", function (res) {
                    try {
                        var obj = JSON.parse(res);
                        if (obj.dataDir && obj.extPath) {
                            cachedDataDir = obj.dataDir;
                            cachedExtPath = obj.extPath;
                            if (typeof obj.isWin === "boolean") isWin = obj.isWin;
                        }
                    } catch (e) {}
                    if (cb) cb(cachedDataDir, cachedExtPath);
                });
                return;
            }

            if (cb) cb(cachedDataDir, cachedExtPath);
        }

        function writeState(dataDir, stateObj) {
            if (!dataDir) return;
            var sep = isWin ? "\\" : "/";
            var filePath = dataDir + sep + "discord_state.json";
            var text = JSON.stringify(stateObj);
            var ok = false;

            if (window.cep && window.cep.fs && window.cep.fs.writeFile) {
                try {
                    var r = window.cep.fs.writeFile(filePath, text);
                    if (r && r.err === 0) ok = true;
                } catch (e1) {}
            }

            if (!ok && cep && cep.evalScript) {
                try {
                    cep.evalScript("typeof QuickFlowAPI !== 'undefined' && QuickFlowAPI.writeDiscordState ? QuickFlowAPI.writeDiscordState(" + JSON.stringify(text) + ") : 'no'");
                } catch (e2) {}
            }
        }

        function readStatus(dataDir, cb) {
            if (!dataDir) { if (cb) cb(null); return; }
            var sep = isWin ? "\\" : "/";
            var filePath = dataDir + sep + "discord_status.json";
            var content = null;

            if (window.cep && window.cep.fs && window.cep.fs.readFile) {
                try {
                    var r = window.cep.fs.readFile(filePath);
                    if (r && r.err === 0 && r.data) content = r.data;
                } catch (e1) {}
            }

            if (content) {
                try {
                    var parsed = JSON.parse(content);
                    if (cb) cb(parsed);
                    return;
                } catch (eP) {}
            }

            if (cep && cep.evalScript) {
                cep.evalScript("typeof QuickFlowAPI !== 'undefined' && QuickFlowAPI.readDiscordStatus ? QuickFlowAPI.readDiscordStatus() : '{}'", function (res) {
                    try {
                        var obj = JSON.parse(res);
                        if (cb) cb(obj);
                    } catch (e) {
                        if (cb) cb(null);
                    }
                });
                return;
            }

            if (cb) cb(null);
        }

        function spawnBridge(dataDir, extPath) {
            var sep = isWin ? "\\" : "/";
            var scriptName = isWin ? "discord_bridge.ps1" : "discord_bridge.py";
            var scriptPath = (extPath ? (extPath + sep + "js" + sep + scriptName) : "");

            var launched = false;
            // 1. Try CEP native process creation
            if (window.cep && window.cep.process && window.cep.process.createProcess && scriptPath) {
                try {
                    if (isWin) {
                        var psExe = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
                        var res = window.cep.process.createProcess(
                            psExe,
                            "-NoProfile",
                            "-ExecutionPolicy", "Bypass",
                            "-WindowStyle", "Hidden",
                            "-File", scriptPath,
                            dataDir
                        );
                        if (res && res.err === 0) launched = true;
                    } else {
                        var resMac = window.cep.process.createProcess("/usr/bin/python3", scriptPath, dataDir);
                        if (resMac && resMac.err === 0) launched = true;
                    }
                } catch (eProc) {}
            }

            // 2. Fallback to ExtendScript system.callSystem via QuickFlowAPI
            if (!launched && cep && cep.evalScript) {
                try {
                    cep.evalScript("typeof QuickFlowAPI !== 'undefined' && QuickFlowAPI.startDiscordBridge ? QuickFlowAPI.startDiscordBridge(" + JSON.stringify(dataDir) + ") : 'no'");
                    launched = true;
                } catch (eES) {}
            }

            bridgeSpawned = launched;
        }

        function pollTick() {
            if (!wanted) return;
            getPaths(function (dataDir, extPath) {
                if (!dataDir) return;

                // Send heartbeat + current activity
                var act = formatActivity(currentActivity);
                var stateObj = {
                    clientId: clientId,
                    enabled: true,
                    heartbeat: Date.now(),
                    activity: act
                };
                writeState(dataDir, stateObj);

                // Make sure bridge is running
                if (!bridgeSpawned) {
                    spawnBridge(dataDir, extPath);
                }

                // Read bridge status
                readStatus(dataDir, function (st) {
                    if (!st || !st.status || !wanted) return;
                    if (st.status === "connected") {
                        D.user = st.user || "";
                        setStatus("connected", st.statusText || ("Connected as " + D.user));
                    } else if (st.status === "connecting") {
                        setStatus("connecting", st.statusText || "Connecting...");
                    } else if (st.status === "error") {
                        setStatus("error", st.statusText || "Discord not found - open the Discord app");
                    }
                });
            });
        }

        return {
            connect: function (id) {
                wanted = true; clientId = id;
                setStatus("connecting", "Connecting...");
                bridgeSpawned = false;

                getPaths(function (dataDir, extPath) {
                    if (dataDir) {
                        var act = formatActivity(currentActivity);
                        writeState(dataDir, {
                            clientId: clientId,
                            enabled: true,
                            heartbeat: Date.now(),
                            activity: act
                        });
                        spawnBridge(dataDir, extPath);
                    }
                });

                if (pollTimer) clearInterval(pollTimer);
                pollTimer = setInterval(pollTick, 1000);
            },
            disconnect: function (silent) {
                wanted = false;
                if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
                bridgeSpawned = false;

                getPaths(function (dataDir) {
                    if (dataDir) {
                        writeState(dataDir, {
                            clientId: clientId,
                            enabled: false,
                            heartbeat: Date.now(),
                            activity: null
                        });
                    }
                });

                if (!silent) setStatus("off", "Not connected");
            },
            setActivity: function () {
                if (!wanted) return;
                getPaths(function (dataDir) {
                    if (dataDir) {
                        var act = formatActivity(currentActivity);
                        writeState(dataDir, {
                            clientId: clientId,
                            enabled: true,
                            heartbeat: Date.now(),
                            activity: act
                        });
                    }
                });
            }
        };
    })();

    // Prefer NodeEngine if Node.js is genuinely present; otherwise use BridgeEngine
    var activeEngine = NodeEngine || BridgeEngine;

    D.connect = function (id) {
        id = String(id || "").replace(/\s/g, "");
        if (!/^\d{15,25}$/.test(id)) {
            wanted = false;
            if (activeEngine) activeEngine.disconnect();
            setStatus("error", "Enter a valid Application ID");
            return;
        }
        wanted = true;
        clientId = id;
        activeEngine.connect(id);
    };

    D.disconnect = function (silent) {
        wanted = false;
        if (activeEngine) activeEngine.disconnect(silent);
    };

    D.setActivity = function (a) {
        currentActivity = a;
        if (activeEngine) activeEngine.setActivity(a);
    };

    window.QFDiscord = D;
})();
