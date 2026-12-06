#!/bin/bash
# 開発用：短いパスへ同期してシナリオを実行する
SRC="$(cd "$(dirname "$0")/.." && pwd -W)"; T="$(cygpath -u "$LOCALAPPDATA")/Temp/lvs"
robocopy "$SRC" "$(cygpath -w "$T")" //MIR //NFL //NDL //NJH //NJS //NP //XD node_modules shots .git >/dev/null 2>&1
cd "$T" && node scripts/drive.js scripts/shots "scripts/scenarios/$1.js" 2>&1 | grep -v -E "DEP0190|trace-deprecation"
