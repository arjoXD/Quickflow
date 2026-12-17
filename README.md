# QuickFlow — After Effects Workflow Extension

**QuickFlow** is a lightweight, fast Adobe After Effects CEP extension built for editors and motion designers. It combines everyday layer/keyframe tools, a built-in project work timer, an offline GPU video compressor, an `.aep`/`.ffx` downgrader, and Discord Rich Presence in one compact panel.

<p align="center">
  <img src="assets/preview.png" alt="QuickFlow Panel Preview" width="300">
</p>

---

## Features

### Tools Tab
- **Create**: Adjustment Layer, Solid, Auto-Parent Null, Precomp (frame-snapped, zero black first frame), Un-Precomp, Paste Image from Clipboard
- **Layer**: Fill to Comp, Split, Sequence Layers, Motion Tile (`400x400`, Mirror Edges)
- **Keyframes**:
  - **Fit Keyframes**: Frame-snapped retiming of selected keyframes or all layer keyframes to the layer's in/out span while preserving Bezier ease, spatial tangents, Linear, Hold, and Roving keys
  - **Easy Ease (`F9`)**: One-click easing on selected keyframes
- **Anchor Point Grid**: 9-point anchor alignment (`Top Left` to `Bottom Right` + `Center`)

### Timer Tab
- **Project Work Timer**: Automatic per-project time tracking with circular progress ring, today's total, manual time adjustment, and project history
- **Countdown & Save & Quit**: Built-in countdown alert and timed auto-save + close After Effects

### Extra Tab
- **Video Compressor** *(In-Panel)*:
  - **For After Effects**: Ultra-fast GPU proxy encode (`h264_nvenc` with automatic CPU fallback) and auto-import/replace in comp
  - **For Discord (`<20MB`)**: Dynamically calculates bitrate + enforces `-fs 19.5M` so files stay strictly under 20 MB, and automatically opens the output folder
  - Supports active comp layer, Project Panel footage selector, or drag-and-drop from PC
- **AEP & FFX Downgrader** *(In-Panel)*:
  - Downgrade active `.aep` projects or external `.aep`/`.ffx` files to AE 2019–2024 without modal popups
- **Project Safety & Cleanup**:
  - One-Click Purge (RAM & disk cache), Clean Project (remove unused footage), Instant Snapshot (`_Backups`), Save Version (`_Versions`), and Footage Finder
- **Discord Rich Presence**:
  - Connects to **Discord Desktop** or **Legcord** (with arRPC enabled) via local IPC pipe (`discord-ipc-0`..`9`)
  - *Note: Discord Web in a browser does not support local IPC pipes.*

---

## Installation

### Windows
1. Download or clone this repository.
2. *(Optional for Video Compressor)* Place `ffmpeg.exe` inside `bin/ffmpeg.exe` (or ensure `ffmpeg` is available on your system `PATH`).
3. Run `install-windows.bat` (or copy the folder to `C:\Users\<YourUser>\AppData\Roaming\Adobe\CEP\extensions\com.quickflow.ae` and enable `PlayerDebugMode` in the registry).
4. Restart After Effects and open **Window → Extensions → QuickFlow**.

### macOS
1. Download or clone this repository.
2. Run `install-mac.command`.
3. Restart After Effects and open **Window → Extensions → QuickFlow**.

---

## Tech Stack
- **UI**: HTML5, CSS3 (`Inter` + `JetBrains Mono`), Vanilla JS
- **Host Scripting**: Adobe ExtendScript (`host/QuickFlow.jsx`)
- **Video Engine**: FFmpeg (`bin/ffmpeg.exe`) via Node.js `child_process`
- **Discord Bridge**: PowerShell / Python local named-pipe IPC bridge
