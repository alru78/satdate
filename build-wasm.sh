#!/bin/sh
# Rebuild the Satdate WebAssembly (clock + warp field) with FTLC and put it into worker.js (SATDATE_WASM).
# FTLC's wasm32-wasi compiler: set FTLC=/path/to/ftlc-wasm32-wasi (default: the copy in ~/Projects/satis/tools).
set -e
cd "$(dirname "$0")"
FTLC=${FTLC:-$HOME/Projects/satis/tools/ftlc-wasm32-wasi}
"$FTLC" -O3 satdate-wasm/satdate.c -o satdate-wasm/satdate.wasm
python3 -I - <<'PY'
import base64, re
w = base64.b64encode(open("satdate-wasm/satdate.wasm", "rb").read()).decode()
s = open("worker.js").read()
new, n = re.subn(r'const SATDATE_WASM = "[A-Za-z0-9+/=]*";', 'const SATDATE_WASM = "%s";' % w, s)
assert n == 1, "SATDATE_WASM constant not found exactly once"
open("worker.js", "w").write(new)
print("SATDATE_WASM updated (%d bytes of wasm)" % (len(w) * 3 // 4))
PY
rm -f satdate-wasm/satdate.wasm
