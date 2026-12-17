QuickFlow - After Effects extension (CEP panel)
================================================

INSTALL
  Windows : double-click  install-windows.bat
  Mac     : right-click install-mac.command > Open   (or run it in Terminal)
  Then restart After Effects and open  Window > Extensions > QuickFlow
  (older AE versions: Window > Extensions (legacy) > QuickFlow)

  The installer copies the folder to the CEP extensions folder and turns on
  PlayerDebugMode so AE accepts the unsigned extension.

REQUIRED AE SETTING
  Preferences > Scripting & Expressions >
  "Allow Scripts to Write Files and Access Network"
  (work-timer JSON, Paste Image, Export CSV)

NEW IN THIS VERSION
  - Settings (gear icon, top right): 9 themes (incl. "Follow AE") and animation options
    (master switch, page transitions, click ripple, hover/press, timer glow, speed).
  - Extra tab:
      - Workflow & Safety:
          * One-Click Purge: flushes RAM and disk cache immediately without dialogs.
          * Clean Project: removes all unused footage, solids, and comps in 1 click.
          * Instant Snapshot: saves a timestamped backup copy of your .aep to a _Backups folder.
          * Un-Precomp: extracts layers from a selected pre-composition back into the parent comp.
      - Discord Rich Presence (project, comp, session timer, total time):
          1. Open the Discord desktop app.
          2. In the Extra tab, click the Discord RPC button to turn it ON (uses App ID 1515050360706830519).
          3. Your Discord status updates automatically with your current project and comp.
  - Timer reworked: smooth local clock, Session / Today / Total, click the clock to switch
    between total and session time, goal ring, live countdown labels.

  - Auto-save with versions: Extra > Save Version writes name_v001.aep, _v002 ... into a
    _Versions folder next to your project. Settings > Auto Version Save does it on a schedule
    and can keep only the newest 10 / 25 / 50 (or all) versions. Separate from Instant Snapshot.
  - Rename Layers (Extra tab): new name, find/replace, prefix, suffix, numbering (with live preview).
  - Footage Finder (Extra tab): lists missing and unused footage; Relink from folder searches the
    folder and its sub-folders by file name; Select in Project; Save report (.txt).
  - Timer fixes: correct session/total per project, Auto Timer no longer restarts a timer that
    was stopped by a countdown / Save & Quit, fewer refresh calls to AE.

WHAT CHANGED vs QuickFlow.jsx
  - The ScriptUI panel is now an HTML panel (index.html, css/, js/main.js).
  - Your original logic is unchanged and lives in host/QuickFlow.jsx.
  - Shift+click works the same (Shift is read from the mouse click).
  - Timer data stays in Documents/QuickFlow/quickflow_data.json - existing data is kept.
  - The panel refreshes every second by itself (no more "move the mouse over the panel").
  - Popups (Projects, Settings, Countdown, Save & Quit) are still AE dialogs.

FILES
  CSXS/manifest.xml   extension definition
  index.html, css/, js/   the panel
  host/QuickFlow.jsx  all After Effects logic
  .debug              optional: lets you debug at http://localhost:8099
