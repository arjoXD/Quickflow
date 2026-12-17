#!/usr/bin/env python3
"""
QuickFlow Discord Rich Presence Bridge for macOS / Linux
Connects to Discord via UNIX domain socket IPC.
"""
import os, sys, json, time, struct, socket

def get_data_dir():
    if len(sys.argv) > 1 and sys.argv[1]:
        return sys.argv[1]
    home = os.path.expanduser("~")
    return os.path.join(home, "Documents", "QuickFlow")

data_dir = get_data_dir()
os.makedirs(data_dir, exist_ok=True)

state_file = os.path.join(data_dir, "discord_state.json")
status_file = os.path.join(data_dir, "discord_status.json")
pid_file = os.path.join(data_dir, "discord_bridge.pid")

# Single instance
my_pid = os.getpid()
if os.path.exists(pid_file):
    try:
        with open(pid_file, "r") as f:
            old_pid = int(f.read().strip())
        if old_pid != my_pid:
            try:
                os.kill(old_pid, 0)
                # Old process is still running
                sys.exit(0)
            except OSError:
                pass
    except Exception:
        pass

try:
    with open(pid_file, "w") as f:
        f.write(str(my_pid))
except Exception:
    pass

def write_status(status, status_text, user=""):
    obj = {
        "status": status,
        "statusText": status_text,
        "user": user,
        "pid": my_pid,
        "time": int(time.time() * 1000)
    }
    try:
        tmp = status_file + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(obj, f)
        os.replace(tmp, status_file)
    except Exception:
        pass

def find_discord_socket():
    candidates = []
    bases = [os.environ.get("XDG_RUNTIME_DIR"), os.environ.get("TMPDIR"), os.environ.get("TMP"), os.environ.get("TEMP"), "/tmp"]
    seen = set()
    for b in bases:
        if not b or b in seen:
            continue
        seen.add(b)
        b = b.rstrip("/")
        for i in range(10):
            candidates.append(f"{b}/discord-ipc-{i}")
            candidates.append(f"{b}/snap.discord/discord-ipc-{i}")
            candidates.append(f"{b}/app/com.discordapp.Discord/discord-ipc-{i}")
    for p in candidates:
        if os.path.exists(p):
            try:
                s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
                s.settimeout(1.0)
                s.connect(p)
                return s
            except Exception:
                try: s.close()
                except Exception: pass
    return None

def send_packet(sock, op, data_obj):
    body = json.dumps(data_obj).encode("utf-8")
    header = struct.pack("<II", op, len(body))
    sock.sendall(header + body)

def read_packet(sock):
    hdr = b""
    while len(hdr) < 8:
        chunk = sock.recv(8 - len(hdr))
        if not chunk:
            raise EOFError("Socket closed")
        hdr += chunk
    op, length = struct.unpack("<II", hdr)
    body = b""
    while len(body) < length:
        chunk = sock.recv(length - len(body))
        if not chunk:
            raise EOFError("Socket closed")
        body += chunk
    return op, json.loads(body.decode("utf-8"))

def read_state():
    if not os.path.exists(state_file):
        return None
    try:
        with open(state_file, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None

write_status("connecting", "Connecting...")
sock = None
current_user = ""
last_sent_key = ""
last_sent_time = 0

try:
    while True:
        now_ms = int(time.time() * 1000)
        state = read_state()
        if state is not None:
            hb = state.get("heartbeat", 0)
            if hb and (now_ms - hb > 20000):
                break
            if state.get("enabled") is False:
                break

        want_id = (state and state.get("clientId")) or "1515050360706830519"
        if not sock:
            sock = find_discord_socket()
            if not sock:
                write_status("error", "Discord not found - open the Discord app")
                time.sleep(2.5)
                continue
            try:
                send_packet(sock, 0, {"v": 1, "client_id": want_id})
                op, resp = read_packet(sock)
                if op == 1:
                    u = resp.get("data", {}).get("user", {})
                    current_user = u.get("global_name") or u.get("username") or "Discord User"
                    last_sent_key = ""
                    last_sent_time = 0
                    write_status("connected", f"Connected as {current_user}", current_user)
                else:
                    raise Exception("Handshake failed")
            except Exception:
                write_status("error", "Failed to connect to Discord")
                try: sock.close()
                except Exception: pass
                sock = None
                time.sleep(3.0)
                continue

        if sock and state and state.get("activity"):
            act_key = json.dumps(state["activity"], sort_keys=True)
            if act_key != last_sent_key and (now_ms - last_sent_time >= 3500):
                try:
                    send_packet(sock, 1, {
                        "cmd": "SET_ACTIVITY",
                        "args": {"pid": my_pid, "activity": state["activity"]},
                        "nonce": str(time.time())
                    })
                    last_sent_key = act_key
                    last_sent_time = now_ms
                    write_status("connected", f"Connected as {current_user}", current_user)
                except Exception:
                    try: sock.close()
                    except Exception: pass
                    sock = None
                    write_status("connecting", "Reconnecting...")
                    continue

        time.sleep(0.6)
finally:
    if sock:
        try:
            send_packet(sock, 1, {"cmd": "SET_ACTIVITY", "args": {"pid": my_pid, "activity": None}, "nonce": "exit"})
            sock.close()
        except Exception:
            pass
    write_status("off", "Not connected")
    if os.path.exists(pid_file):
        try: os.remove(pid_file)
        except Exception: pass
