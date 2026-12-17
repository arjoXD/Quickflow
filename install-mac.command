#!/bin/bash
cd "$(dirname "$0")"
DEST="$HOME/Library/Application Support/Adobe/CEP/extensions/com.quickflow.ae"
echo "Installing QuickFlow to $DEST ..."
rm -rf "$DEST"; mkdir -p "$DEST"
cp -R CSXS host css js index.html .debug "$DEST/"
echo "Allowing unsigned extensions (PlayerDebugMode)..."
for v in 9 10 11 12 13; do defaults write com.adobe.CSXS.$v PlayerDebugMode 1; done
killall cfprefsd 2>/dev/null
echo
echo "Done. Restart After Effects, then open  Window > Extensions > QuickFlow"
echo 'Also enable: Preferences > Scripting & Expressions > "Allow Scripts to Write Files and Access Network"'
