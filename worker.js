// ruxit.tech: Nostr profile page + NIP-05 + Lightning address
// /                              -> profile page (loads profile + notes live from relays)
// /.well-known/nostr.json        -> NAMES (relays from RELAYS)
// /.well-known/lnurlp/<name>     -> proxied to the LNbits pay link in LN (Alby Hub on CLN can't, getAlby/hub#2585)
// /ledger.json                   -> public support ledger (date + sats per payment, hashed ids), from KV
// POST /api/ledger               -> n8n on ruxal pushes the ledger daily (Bearer LEDGER_TOKEN secret, KV binding LEDGER)
// /satdate/quotes.json          -> the Captain's log quote list (old /lightning-time/quotes.json still served) (KV key "ltquotes", else the built-in LT_QUOTES)
// POST /api/ltquotes             -> ruxal adds approved #satquote contributions (same token + KV; never shrinks the list)
// POST /api/broadcast            -> forwards events ALREADY SIGNED by our own keys (NAMES) to big relays that block the home IP (same token)
const PUBKEY = "83794dfe51d2b27601897f8b735abef0afc1dd09515f97a5fe2032c1e46c6636";
const NPUB = "npub1sdu5mlj362e8vqvf079hxk477zhurhgf290e0f07yqevrervvcmqkwq2gl";
const NAMES = { alru: PUBKEY, security: "e3a80522a1f95bd453e76d25c4954738af8ece4eaede207da0bed1640b5ea001",
  "ncc-1701-a": "d603067716e13d6c65af933ab7c5a63d2f04179703cd7b37d090211f044c7251",   // Captain's log bot
  satdate: "d137ac153a59e9dcd1dbb4586a3eb75e95e0ef94404fa5437311f20f43374fc7",   // FIPS node NCC1701D, serves the Satdate mirror on the mesh (2026-12-26)
  satis: "3f35560969b54205a84824cd50fb1323fd6152845a0bf4305831909fdb42dc8e" };   // Satis: signs the satis.ruxit.tech nsite + sends receipts (satis_inbox.py on ruxal), one key since 2026-12-29
// NIP-05 relay hints for every name (alru, security, ncc-1701-a): the write relays of their lists (2026-12-20).
const RELAYS = ["wss://nostr.ln.ruxit.tech", "wss://relay.primal.net", "wss://relay.btcforplebs.com", "wss://relay.nos.social"];
// The profile page reads from visitors' browsers, so it may use more relays than the hints (nos.lol holds older notes).
const PAGE_RELAYS = [...RELAYS, "wss://nos.lol", "wss://theforest.nostr1.com", "wss://community.ruxit.tech"];
// Big public relays that refuse connections from the home IP: /api/broadcast sends there from Cloudflare.
// (damus refuses Cloudflare too: HTTP 403 from Workers on 2026-12-20, so it is not in the list.)
const BROADCAST_RELAYS = ["wss://nos.lol", "wss://nostr.mom"];
// Other keys of ours that may use /api/broadcast besides NAMES: the site.ruxit.tech nsite key (manifest kind 15128).
const BROADCAST_EXTRA_KEYS = ["26ee362d14641c3e53e2857f5339083d1e9b79ce54861c5962a1b9344676108a"];
const LN = {
  alru: "https://lnb.ruxit.tech/.well-known/lnurlp/alru",
  security: "https://lnb.ruxit.tech/.well-known/lnurlp/security",
  "ncc-1701-a": "https://lnb.ruxit.tech/.well-known/lnurlp/ncc-1701-a",   // Captain's log bot, LNbits wallet NCC-1701-A (2026-12-28)
  satis: "https://lnb.ruxit.tech/.well-known/lnurlp/satis",   // Satis account, LNbits wallet Satis, pay link CLDLuZ with zaps (2026-12-30)
};
const LN_ADDRESS = "alru@ruxit.tech";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};

const json = (body, status = 200, extra = {}) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", ...extra },
  });

const EMPTY_LEDGER = { schema: 1, unit: "sat", address: LN_ADDRESS, excludeIds: [], entries: [] };

// Only the public shape gets stored: anything else (names, comments, times, fiat) is rejected, not stripped.
function validLedger(l) {
  const hex = (s) => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
  const keys = (o, k) => o && typeof o === "object" && Object.keys(o).sort().join() === k;
  return keys(l, "address,entries,excludeIds,schema,unit") && l.schema === 1 && l.unit === "sat" && l.address === LN_ADDRESS &&
    Array.isArray(l.excludeIds) && l.excludeIds.every(hex) &&
    Array.isArray(l.entries) && l.entries.length <= 5000 &&
    l.entries.every((e) => keys(e, "id,rail,sats,ts") && hex(e.id) && /^\d{4}-\d{2}-\d{2}$/.test(e.ts) &&
      Number.isInteger(e.sats) && e.sats > 0 && e.sats < 2.1e15 && e.rail === "lightning");
}

const QR_JS = "https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js";

// On-chain tips on /satdate via deadhop payments on cranky (own invoice key "satdate", public invoicing + proof of work).
// The client bundle (@deadhop/client 0.3.0, esbuild) lives in KV and is served only if its sha256 matches.
const DH_PUBKEY = "npub1a7a8wpn4up7hkp8zwpn07r09hq6u668dj7u8y7las2l6m7pjl8lqusf22n";   // deadhop invoice key "satdate" (added 2026-12-23)
const DH_RELAYS = ["wss://deadhop.run", "wss://relay.contextvm.org", "wss://relay.primal.net"];
const DH_JS_PATH = "/satdate/deadhop-client-0.3.0.js";
const DH_JS_KEY = "deadhop-client-0.3.0";
const DH_JS_SHA256 = "38dd46aa04fd9e67e1ea6945aae3beae4bdee3c9e5f33ed11a52079a84e41393";
let dhJs;
const QR_SRI = "sha512-ZDSPMa/JM1D+7kdg2x3BsruQ6T/JpJo3jWDWkCZsP+5yVyp1KfESqLI+7RqB5k24F7p2cV7i2YHh/890y6P6Sw==";

// CSP for the page: only the inline script (by hash) and the pinned QR library may run. Computed once per isolate.
let csp;
function pageCsp() {
  csp ??= (async () => {
    const inline = PAGE.slice(PAGE.indexOf("<script>") + 8, PAGE.lastIndexOf("</script>"));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(inline));
    const hash = btoa(String.fromCharCode(...new Uint8Array(digest)));
    return [
      "default-src 'none'",
      `script-src 'sha256-${hash}' ${QR_JS}`,
      "style-src 'unsafe-inline'",
      "img-src https: data:",
      "media-src https:",
      `connect-src 'self' ${PAGE_RELAYS.join(" ")}`,
      "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
    ].join("; ");
  })();
  return csp;
}

// CSP for /satdate: only its own inline script (by hash) and the inline favicon (data:); no external resources at all.
let ltCsp;
function lightningTimeCsp(origin) {
  ltCsp ??= (async () => {
    const inline = LT_PAGE.slice(LT_PAGE.indexOf("<script>") + 8, LT_PAGE.lastIndexOf("</script>"));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(inline));
    const hash = btoa(String.fromCharCode(...new Uint8Array(digest)));
    const dh = DH_RELAYS.flatMap((r) => [r, r.replace("wss://", "https://")]).join(" ");
    return ["default-src 'none'", `script-src 'sha256-${hash}' 'wasm-unsafe-eval' ${origin}${DH_JS_PATH}`, "style-src 'unsafe-inline'", "img-src data:",
      `connect-src ${dh}`, "worker-src blob:", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"].join("; ");
  })();
  return ltCsp;
}

// Shape + id check only. The relays verify the signature themselves; only our own pubkeys are forwarded.
async function badEvent(ev, own) {
  if (!ev || typeof ev !== "object") return "not an event";
  const hex = (v, n) => typeof v === "string" && new RegExp(`^[0-9a-f]{${n}}$`).test(v);
  if (!hex(ev.id, 64) || !hex(ev.pubkey, 64) || !hex(ev.sig, 128)) return "bad id/pubkey/sig";
  if (!own.has(ev.pubkey)) return "not one of our keys";
  if (!Number.isInteger(ev.kind) || ev.kind < 0 || ev.kind > 65535 || !Number.isInteger(ev.created_at)) return "bad kind/created_at";
  if (!Array.isArray(ev.tags) || !ev.tags.every((t) => Array.isArray(t) && t.every((x) => typeof x === "string"))) return "bad tags";
  if (typeof ev.content !== "string" || ev.content.length > 64000) return "bad content";
  const ser = JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]);
  const dig = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ser)));
  const id = [...dig].map((b) => b.toString(16).padStart(2, "0")).join("");
  return id === ev.id ? null : "id does not match content";
}

// One EVENT over an outbound WebSocket; resolves with "ok", "rejected: …", "timeout" or an error text.
async function sendToRelay(relay, ev) {
  let ws;
  try {
    const resp = await fetch(relay.replace(/^wss:/, "https:"), { headers: { Upgrade: "websocket", "User-Agent": "Mozilla/5.0 (compatible; ruxit.tech-broadcast/1.0; +https://ruxit.tech)", Origin: "https://ruxit.tech" } });
    ws = resp.webSocket;
    if (!ws) return `no websocket (HTTP ${resp.status})`;
    ws.accept();
  } catch (e) { return "connect failed: " + String(e?.message || e).slice(0, 80); }
  return await new Promise((resolve) => {
    const done = (v) => { clearTimeout(timer); try { ws.close(1000, "done"); } catch {} resolve(v); };
    const timer = setTimeout(() => done("timeout"), 8000);
    ws.addEventListener("message", (m) => {
      try {
        const d = JSON.parse(typeof m.data === "string" ? m.data : "");
        if (d[0] === "OK" && d[1] === ev.id) done(d[2] ? "ok" : "rejected: " + String(d[3] || "").slice(0, 120));
      } catch {}
    });
    ws.addEventListener("close", () => done("closed by relay"));
    ws.addEventListener("error", () => done("socket error"));
    ws.send(JSON.stringify(["EVENT", ev]));
  });
}

function sameToken(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });

    const url = new URL(request.url);

    if (url.pathname === "/api/ledger" && request.method === "POST") {
      if (!env.LEDGER || !env.LEDGER_TOKEN) return json({ ok: false, error: "ledger not configured" }, 503);
      const auth = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
      if (!sameToken(auth, env.LEDGER_TOKEN)) return json({ ok: false, error: "unauthorized" }, 401);
      let body;
      try { body = await request.json(); } catch { return json({ ok: false, error: "invalid json" }, 400); }
      if (!validLedger(body)) return json({ ok: false, error: "ledger shape rejected" }, 400);
      await env.LEDGER.put("ledger", JSON.stringify(body));
      return json({ ok: true, entries: body.entries.length, sats: body.entries.reduce((s, e) => s + e.sats, 0) });
    }

    if (url.pathname === "/api/ltquotes" && request.method === "POST") {
      if (!env.LEDGER || !env.LEDGER_TOKEN) return json({ ok: false, error: "quotes not configured" }, 503);
      const auth = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
      if (!sameToken(auth, env.LEDGER_TOKEN)) return json({ ok: false, error: "unauthorized" }, 401);
      let body;
      try { body = await request.json(); } catch { return json({ ok: false, error: "invalid json" }, 400); }
      if (!validQuoteDoc(body)) return json({ ok: false, error: "quote list shape rejected" }, 400);
      const cur = (await ltDoc(env)).doc;
      if (body.quotes.length < cur.quotes.length) return json({ ok: false, error: "the list may only grow" }, 409);
      await env.LEDGER.put("ltquotes", JSON.stringify(body));
      ltCache = { at: 0, doc: null };
      return json({ ok: true, quotes: body.quotes.length });
    }

    if (url.pathname === "/api/broadcast" && request.method === "POST") {
      if (!env.LEDGER_TOKEN) return json({ ok: false, error: "broadcast not configured" }, 503);
      const auth = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
      if (!sameToken(auth, env.LEDGER_TOKEN)) return json({ ok: false, error: "unauthorized" }, 401);
      let body;
      try { body = await request.json(); } catch { return json({ ok: false, error: "invalid json" }, 400); }
      const events = Array.isArray(body?.events) ? body.events : [];
      if (!events.length || events.length > 10) return json({ ok: false, error: "send 1 to 10 events" }, 400);
      const relays = Array.isArray(body.relays) ? body.relays.filter((r) => BROADCAST_RELAYS.includes(r)) : BROADCAST_RELAYS;
      if (!relays.length) return json({ ok: false, error: "no allowed relay" }, 400);
      const own = new Set([...Object.values(NAMES), ...BROADCAST_EXTRA_KEYS]);
      const results = [];
      for (const ev of events) {
        const bad = await badEvent(ev, own);
        if (bad) { results.push({ id: ev?.id ?? null, error: bad }); continue; }
        const per = await Promise.all(relays.map((r) => sendToRelay(r, ev)));
        results.push({ id: ev.id, kind: ev.kind, relays: Object.fromEntries(relays.map((r, i) => [r, per[i]])) });
      }
      return json({ ok: results.some((r) => r.relays && Object.values(r.relays).includes("ok")), results });
    }

    if (url.pathname === "/satdate/quotes.json" || url.pathname === "/lightning-time/quotes.json") {
      const { doc, source } = await ltDoc(env);
      return json(doc, 200, { "Cache-Control": "max-age=60", "X-LT-Source": source, "Access-Control-Expose-Headers": "X-LT-Source" });
    }

    if (url.pathname === "/ledger.json") {
      const stored = env.LEDGER ? await env.LEDGER.get("ledger") : null;
      return json(stored || EMPTY_LEDGER, 200, { "Cache-Control": "max-age=300" });
    }

    const ln = url.pathname.match(/^\/\.well-known\/lnurlp\/([^/]+)$/);
    if (ln) {
      const user = ln[1].toLowerCase();
      const target = Object.hasOwn(LN, user) ? LN[user] : null;
      if (!target) return json('{"status":"ERROR","reason":"unknown user"}', 404);
      const r = await fetch(target);
      return new Response(r.body, { status: r.status, headers: { ...CORS, "Content-Type": "application/json" } });
    }

    if (url.pathname === "/.well-known/nostr.json") {
      const name = url.searchParams.get("name")?.toLowerCase();
      const names = name ? (Object.hasOwn(NAMES, name) ? { [name]: NAMES[name] } : {}) : NAMES;
      const relays = Object.fromEntries(Object.values(names).map((pk) => [pk, RELAYS]));
      return json({ names, relays }, 200, { "Cache-Control": "max-age=300" });
    }

    if (url.pathname === "/" || url.pathname === "/index.html") {
      return new Response(PAGE, {
        headers: {
          "Content-Type": "text/html; charset=utf-8", "Cache-Control": "max-age=300",
          "Content-Security-Policy": await pageCsp(),
          "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
        },
      });
    }

    // Satdate (defined 2026-12-19 as "Lightning Time", renamed 2026-12-20): days since the Bitcoin genesis block @ Swatch .beats
    // preview image: ?lt=D-B pins the moment (immutable); without it, now
    if (url.pathname === "/satdate/og.png" || url.pathname === "/lightning-time/og.png") {
      const m = /^(\d{1,6})-(\d{1,3})$/.exec(url.searchParams.get("lt") || "");
      let D, B, stamp;
      const pinned = m && +m[2] < 1000;
      const cache = typeof caches !== "undefined" ? caches.default : null;
      const key = new Request(url.origin + url.pathname + (pinned ? "?lt=" + +m[1] + "-" + +m[2] : "") + "&v=" + OG_VERSION);
      if (pinned && cache) { const hit = await cache.match(key); if (hit) return hit; }
      if (pinned) { D = +m[1]; B = +m[2]; stamp = ltStamp(D, B); } else [D, B, stamp] = ltNow();
      const res = new Response(await ogPng(D, B, stamp), {
        headers: { "Content-Type": "image/png", "Cache-Control": pinned ? "public, max-age=31536000, immutable" : "public, max-age=60",
          "X-Content-Type-Options": "nosniff", "Access-Control-Allow-Origin": "*" },
      });
      if (pinned && cache) { const put = cache.put(key, res.clone()); if (ctx) ctx.waitUntil(put); else await put; }
      return res;
    }
    if (url.pathname === DH_JS_PATH) {
      dhJs ??= (async () => {
        const js = env.LEDGER ? await env.LEDGER.get(DH_JS_KEY) : null;
        if (!js) return null;
        const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(js)));
        return [...d].map((b) => b.toString(16).padStart(2, "0")).join("") === DH_JS_SHA256 ? js : null;
      })();
      const js = await dhJs;
      if (!js) { dhJs = undefined; return new Response("not available", { status: 503 }); }
      return new Response(js, { headers: { "Content-Type": "text/javascript; charset=utf-8",
        "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" } });
    }
    if (url.pathname === "/lightning-time" || url.pathname === "/lightning-time/") return Response.redirect(url.origin + "/satdate", 301);   // old name
    if (url.pathname === "/satdate" || url.pathname === "/satdate/") {
      const [D, B] = ltNow(), now = D + "@" + String(B).padStart(3, "0");
      const img = url.origin + "/satdate/og.png?lt=" + D + "-" + String(B).padStart(3, "0") + "&v=" + OG_VERSION;
      const og = ['<meta property="og:type" content="website">',
        '<meta property="og:url" content="' + url.origin + '/satdate">',
        '<meta property="og:title" content="Satdate ' + now + '">',
        '<meta property="og:description" content="Days since the Bitcoin genesis block @ Swatch .beats. A homage to the past, the present and the future.">',
        '<meta property="og:image" content="' + img + '">', '<meta property="og:image:width" content="1200">',
        '<meta property="og:image:height" content="630">', '<meta property="og:image:alt" content="Satdate ' + now + '">',
        '<meta name="twitter:card" content="summary_large_image">', '<meta name="twitter:image" content="' + img + '">'].join("\n");
      const [{ doc }, ep] = await Promise.all([ltDoc(env), epochLabel()]);
      return new Response(LT_PAGE.replace("<!--OG-->", og).replace("<!--LOG-->", ltLog(doc, D)).replace("<!--EPOCH-->", ep)
        .replace("__DH_PUBKEY__", DH_PUBKEY).replace("__DH_RELAYS__", JSON.stringify(DH_RELAYS)).replace("__DH_JS__", DH_JS_PATH).replace("__WARP_WASM__", SATDATE_WASM), {
        headers: {
          "Content-Type": "text/html; charset=utf-8", "Cache-Control": "max-age=60",
          "Content-Security-Policy": await lightningTimeCsp(url.origin),
          "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
        },
      });
    }

    return Response.redirect(url.origin + "/", 302);
  },
};

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>A Rux · ruxit.tech</title>
<meta name="description" content="Nostr: ${LN_ADDRESS} · node operator on Start9">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Ctext y='.9em' font-size='90'%3E%F0%9F%9A%B4%3C/text%3E%3C/svg%3E">
<style>
:root{--bg:#0e0f12;--card:#17191e;--line:#262932;--text:#e8e9ec;--muted:#9a9eaa;--accent:#f7931a;--accent-ink:#1a1206}
@media (prefers-color-scheme: light){:root{--bg:#f4f4f6;--card:#fff;--line:#e3e4e8;--text:#17181c;--muted:#61656f;--accent:#e07f0b;--accent-ink:#fff}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.wrap{max-width:680px;margin:0 auto;padding:0 16px 48px}
.banner{height:200px;background:var(--card) center/cover no-repeat;border-radius:0 0 16px 16px}
.head{display:flex;gap:16px;align-items:flex-end;margin-top:-56px;padding:0 4px}
.pfp{width:112px;height:112px;border-radius:50%;border:4px solid var(--bg);background:var(--card);object-fit:cover;flex:none}
h1{margin:0 0 2px;font-size:1.6rem;line-height:1.2}
.handle{color:var(--muted);font-size:.95rem;word-break:break-all}
.about{white-space:pre-line;margin:16px 4px 0}
.btns{display:flex;flex-wrap:wrap;gap:8px;margin:18px 4px 0}
.btn{display:inline-flex;align-items:center;gap:6px;padding:9px 14px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--text);font:inherit;font-size:.92rem;cursor:pointer}
.btn:hover{border-color:var(--accent);text-decoration:none}
.btn.zap{background:var(--accent);border-color:var(--accent);color:var(--accent-ink);font-weight:600}
h2{font-size:1rem;color:var(--muted);font-weight:600;margin:36px 4px 12px;text-transform:uppercase;letter-spacing:.06em}
.note{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px;margin-bottom:12px}
.note .txt{white-space:pre-wrap;word-wrap:break-word;overflow-wrap:anywhere}
.note img,.note video{display:block;max-width:100%;max-height:520px;border-radius:10px;margin:10px 0 2px}
.meta{display:flex;justify-content:space-between;color:var(--muted);font-size:.82rem;margin-top:8px}
.tag{color:var(--muted)}
.muted{color:var(--muted)}
dialog{border:1px solid var(--line);border-radius:16px;background:var(--card);color:var(--text);padding:22px;text-align:center;max-width:320px;width:calc(100% - 32px)}
dialog::backdrop{background:#0009}
#qr{background:#fff;padding:10px;border-radius:10px;display:inline-block;line-height:0}
#qr img{width:220px;height:220px}
footer{color:var(--muted);font-size:.82rem;text-align:center;margin-top:32px}
.support{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px}
.support .total{font-size:1.35rem;font-weight:600}.support .total span{color:var(--accent)}
.support ul{list-style:none;margin:10px 0 0;padding:0}.support li{display:flex;justify-content:space-between;border-top:1px solid var(--line);padding:6px 0;font-variant-numeric:tabular-nums}
.support .fine{color:var(--muted);font-size:.8rem;margin-top:10px}
.beats{color:var(--muted);font-size:.85rem;margin-top:2px;font-variant-numeric:tabular-nums}.beats a{color:inherit}
@media (max-width:520px){.banner{height:140px}.pfp{width:88px;height:88px}.head{margin-top:-44px;flex-direction:column;align-items:flex-start;gap:8px}h1{font-size:1.35rem}}
</style>
</head>
<body>
<div class="banner" id="banner"></div>
<div class="wrap">
  <div class="head">
    <img class="pfp" id="pfp" alt="">
    <div>
      <h1 id="name">A Rux</h1>
      <div class="handle">${LN_ADDRESS}</div>
      <div class="beats"><a id="beats" href="/satdate" title="Satdate: days since the Bitcoin genesis block @ Swatch .beats">⚡ 6559@000</a></div>
    </div>
  </div>
  <div class="about" id="about"></div>
  <div class="btns">
    <button class="btn zap" id="zapbtn">⚡ Zap</button>
    <a class="btn" href="https://primal.net/p/${NPUB}" target="_blank" rel="noopener">Follow on Nostr</a>
    <button class="btn" id="copybtn">Copy npub</button>
  </div>
  <div id="supportbox" hidden>
    <h2>Support received</h2>
    <div class="support">
      <div class="total" id="supporttotal"></div>
      <ul id="supportlist"></ul>
      <div class="fine">Dates only, no names. Each id is sha256 of the payment hash, so you can find your own payment. <a href="/ledger.json">ledger.json</a></div>
    </div>
  </div>
  <h2>Latest notes</h2>
  <div id="feed"><p class="muted">Loading from relays…</p></div>
  <footer>Live from Nostr · <span id="relaycount"></span></footer>
</div>
<dialog id="zapdlg">
  <p style="margin-top:0"><strong>⚡ ${LN_ADDRESS}</strong></p>
  <div id="qr"></div>
  <p class="muted" style="font-size:.85rem">Scan with any Lightning wallet</p>
  <a class="btn zap" href="lightning:${LN_ADDRESS}">Open wallet</a>
  <button class="btn" id="closebtn">Close</button>
</dialog>
<script src="${QR_JS}" integrity="${QR_SRI}" crossorigin="anonymous"></script>
<script>
var PK = "${PUBKEY}", NPUB = "${NPUB}", LNADDR = "${LN_ADDRESS}";
var RELAYS = ${JSON.stringify(PAGE_RELAYS)};

function esc(s){return s.replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}

// bech32 encode (for note links)
var CH="qpzry9x8gf2tvdw0s3jn54khce6mua7l";
function polymod(v){var g=[0x3b6a57b2,0x26508e6d,0x1ea119fa,0x3d4233dd,0x2a1462b3],c=1;for(var i=0;i<v.length;i++){var b=c>>25;c=((c&0x1ffffff)<<5)^v[i];for(var j=0;j<5;j++)if((b>>j)&1)c^=g[j]}return c}
function bech32(hrp,hex){var bytes=hex.match(/../g).map(function(h){return parseInt(h,16)}),d=[],acc=0,bits=0;
  bytes.forEach(function(b){acc=(acc<<8)|b;bits+=8;while(bits>=5){bits-=5;d.push((acc>>bits)&31)}});if(bits)d.push((acc<<(5-bits))&31);
  var hx=[];for(var i=0;i<hrp.length;i++)hx.push(hrp.charCodeAt(i)>>5);hx.push(0);for(i=0;i<hrp.length;i++)hx.push(hrp.charCodeAt(i)&31);
  var pm=polymod(hx.concat(d,[0,0,0,0,0,0]))^1,cs=[];for(i=0;i<6;i++)cs.push((pm>>(5*(5-i)))&31);
  return hrp+"1"+d.concat(cs).map(function(x){return CH[x]}).join("")}

function render(text){
  var out=esc(text);
  out=out.replace(/(https?:\\/\\/[^\\s<]+)/g,function(u){
    var clean=u.replace(/&amp;/g,"&");
    if(/\\.(jpe?g|png|gif|webp|avif)(\\?.*)?$/i.test(clean))return '<img loading="lazy" src="'+u+'" alt="">';
    if(/\\.(mp4|webm|mov)(\\?.*)?$/i.test(clean))return '<video controls preload="metadata" src="'+u+'"></video>';
    return '<a href="'+u+'" target="_blank" rel="noopener">'+u.replace(/^https?:\\/\\//,"").slice(0,48)+(u.length>56?"…":"")+'</a>'});
  out=out.replace(/nostr:(npub1|note1|nevent1|nprofile1|naddr1)([a-z0-9]+)/g,function(m,p,r){
    return '<a href="https://njump.me/'+p+r+'" target="_blank" rel="noopener">'+(p==="npub1"||p==="nprofile1"?"@":"")+(p+r).slice(0,14)+'…</a>'});
  out=out.replace(/(^|\\s)#(\\w+)/g,'$1<span class="tag">#$2</span>');
  return out}

// NIP-01 event check: field types, id = sha256 of the serialized event, BIP-340 Schnorr signature by PK.
// Without this any one relay could put a forged profile or notes on this page.
var SP=0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn, SN=0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
var G=[0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n,0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n,1n];
function md(a,m){var r=a%m;return r<0n?r+m:r}
function pw(b,e,m){var r=1n;b=md(b,m);while(e>0n){if(e&1n)r=r*b%m;b=b*b%m;e>>=1n}return r}
function dbl(P){var X=P[0],Y=P[1],Z=P[2];if(Z===0n||Y===0n)return [0n,1n,0n];
  var A=X*X%SP,B=Y*Y%SP,C=B*B%SP,D=md(2n*(md((X+B)*(X+B)-A-C,SP)),SP),E=3n*A%SP,F=E*E%SP,X3=md(F-2n*D,SP);
  return [X3,md(E*md(D-X3,SP)-8n*C,SP),2n*Y*Z%SP]}
function add(P,Q){if(P[2]===0n)return Q;if(Q[2]===0n)return P;
  var Z1Z1=P[2]*P[2]%SP,Z2Z2=Q[2]*Q[2]%SP,U1=P[0]*Z2Z2%SP,U2=Q[0]*Z1Z1%SP,S1=P[1]*Q[2]%SP*Z2Z2%SP,S2=Q[1]*P[2]%SP*Z1Z1%SP;
  var H=md(U2-U1,SP),r=md(2n*(S2-S1),SP);if(H===0n)return r===0n?dbl(P):[0n,1n,0n];
  var I=4n*H*H%SP,J=H*I%SP,V=U1*I%SP,X3=md(r*r-J-2n*V,SP);
  return [X3,md(r*md(V-X3,SP)-2n*S1*J,SP),md((P[2]+Q[2])*(P[2]+Q[2])-Z1Z1-Z2Z2,SP)*H%SP]}
function mul(k,P){var R=[0n,1n,0n];for(var i=255;i>=0;i--){R=dbl(R);if((k>>BigInt(i))&1n)R=add(R,P)}return R}
function liftX(x){if(x>=SP)return null;var c=md(x*x%SP*x+7n,SP),y=pw(c,(SP+1n)/4n,SP);if(y*y%SP!==c)return null;return [x,y%2n===0n?y:SP-y,1n]}
function big(h){return BigInt("0x"+h)}
function bytes(h){var a=new Uint8Array(h.length/2);for(var i=0;i<a.length;i++)a[i]=parseInt(h.substr(2*i,2),16);return a}
function hexOf(buf){return Array.from(new Uint8Array(buf)).map(function(b){return (b<16?"0":"")+b.toString(16)}).join("")}
function sha(b){return crypto.subtle.digest("SHA-256",b)}
var TAG=sha(new TextEncoder().encode("BIP0340/challenge"));
function schnorrOK(sig,msg,pub){
  return TAG.then(function(t){var th=new Uint8Array(t),b=new Uint8Array(160);
    b.set(th,0);b.set(th,32);b.set(bytes(sig.slice(0,64)),64);b.set(bytes(pub),96);b.set(bytes(msg),128);return sha(b)
  }).then(function(h){
    var r=big(sig.slice(0,64)),s=big(sig.slice(64)),P=liftX(big(pub));if(!P||r>=SP||s>=SN)return false;
    var R=add(mul(s,G),mul(md(SN-md(big(hexOf(h)),SN),SN),P));if(R[2]===0n)return false;
    var zi=pw(R[2],SP-2n,SP),x=R[0]*zi%SP*zi%SP,y=R[1]*pw(zi,3n,SP)%SP;return y%2n===0n&&x===r})}
var H64=/^[0-9a-f]{64}$/,H128=/^[0-9a-f]{128}$/,sigOk={};
function verifyEvent(e){
  if(!e||typeof e!=="object"||e.pubkey!==PK||typeof e.id!=="string"||!H64.test(e.id)||typeof e.sig!=="string"||!H128.test(e.sig)||
     typeof e.content!=="string"||!Number.isInteger(e.kind)||!Number.isInteger(e.created_at)||e.created_at>Date.now()/1000+600||
     !Array.isArray(e.tags)||!e.tags.every(function(t){return Array.isArray(t)&&t.every(function(x){return typeof x==="string"})}))return Promise.resolve(false);
  return sha(new TextEncoder().encode(JSON.stringify([0,e.pubkey,e.created_at,e.kind,e.tags,e.content]))).then(function(h){
    if(hexOf(h)!==e.id)return false;          // content is bound to id; the same id+sig only needs one Schnorr check
    var k=e.id+e.sig;if(sigOk[k])return true;
    return schnorrOK(e.sig,e.id,PK).then(function(ok){if(ok)sigOk[k]=1;return ok})}).catch(function(){return false})}

var profile=null, notes={}, deleted={}, relaysOk=0;
function show(){
  if(profile){
    var p=profile;
    if(p.banner)document.getElementById("banner").style.backgroundImage="url('"+p.banner.replace(/'/g,"%27")+"')";
    if(p.picture)document.getElementById("pfp").src=p.picture;
    document.getElementById("name").textContent=p.display_name||p.name||"A Rux";
    document.getElementById("about").textContent=(p.about||"").replace(/\\n{3,}/g,"\\n\\n").trim();
  }
  var list=Object.keys(notes).filter(function(k){return !deleted[k]}).map(function(k){return notes[k]}).sort(function(a,b){return b.created_at-a.created_at}).slice(0,15);
  if(list.length){
    document.getElementById("feed").innerHTML=list.map(function(e){try{
      var d=new Date(e.created_at*1000).toLocaleDateString(undefined,{year:"numeric",month:"short",day:"numeric"});
      return '<div class="note"><div class="txt">'+render(e.content)+'</div><div class="meta"><span>'+d+'</span><a href="https://njump.me/'+bech32("note",e.id)+'" target="_blank" rel="noopener">open ↗</a></div></div>'}catch(x){return ""}}).join("");
  }
  document.getElementById("relaycount").textContent=relaysOk+" relay"+(relaysOk===1?"":"s");
}

var profileAt=0;
RELAYS.forEach(function(u){
  var ws;try{ws=new WebSocket(u)}catch(e){return}
  var t=setTimeout(function(){try{ws.close()}catch(e){}},10000);
  ws.onopen=function(){ws.send(JSON.stringify(["REQ","p",{kinds:[0],authors:[PK],limit:1},{kinds:[1],authors:[PK],limit:30},{kinds:[5],authors:[PK],limit:100}]))};
  var pend=[];
  ws.onmessage=function(m){var d;try{d=JSON.parse(m.data)}catch(x){return}
    if(!Array.isArray(d))return;
    if(d[0]==="EVENT"){var e=d[2];pend.push(verifyEvent(e).then(function(ok){if(!ok)return;
      if(e.kind===0&&e.created_at>profileAt){try{var p=JSON.parse(e.content);
        if(p&&typeof p==="object"&&["banner","picture","name","display_name","about"].every(function(k){return p[k]==null||typeof p[k]==="string"})){profile=p;profileAt=e.created_at}}catch(x){}}
      // NIP-09: hide notes the author deleted (some relays keep them); never show javascript: payloads (Primal worm 2026-12-10)
      if(e.kind===5&&e.pubkey===PK)e.tags.forEach(function(t){if(t[0]==="e"&&typeof t[1]==="string")deleted[t[1]]=1});
      if(e.kind===1&&!e.tags.some(function(t){return t[0]==="e"})&&!/javascript:/i.test(e.content))notes[e.id]=e}))}
    if(d[0]==="EOSE"){clearTimeout(t);ws.close();Promise.all(pend).then(function(){relaysOk++;show()})}};
});
setTimeout(function(){if(!Object.keys(notes).length)document.getElementById("feed").innerHTML='<p class="muted">No notes loaded. <a href="https://njump.me/'+NPUB+'">View on njump ↗</a></p>'},11000);

fetch("/ledger.json").then(function(r){return r.json()}).then(function(l){
  var e=(l&&l.entries)||[];if(!e.length)return;
  var fmt=function(n){return n.toLocaleString("en-US")};
  var day=function(ts){return new Date(ts+"T00:00:00Z").toLocaleDateString(undefined,{year:"numeric",month:"short",day:"numeric",timeZone:"UTC"})};
  var sum=e.reduce(function(s,x){return s+x.sats},0);
  document.getElementById("supporttotal").innerHTML="<span>⚡ "+fmt(sum)+" sats</span> from "+e.length+" payment"+(e.length===1?"":"s")+' <span class="muted" style="font-size:.9rem;font-weight:400">since '+day(e[0].ts)+"</span>";
  document.getElementById("supportlist").innerHTML=e.slice().reverse().slice(0,10).map(function(x){return "<li><span>"+day(x.ts)+"</span><span>"+fmt(x.sats)+" sats</span></li>"}).join("");
  document.getElementById("supportbox").hidden=false;
}).catch(function(){});

// Satdate (ruxit.tech/satdate): days since the genesis block (2009-01-03 = day 0) @ Swatch .beats
// (1000 per day from midnight Biel Mean Time, UTC+1, no DST); both turn over at midnight BMT
function beats(){var t=Date.now()+3600000;return "⚡ "+(Math.floor(t/86400000)-14247)+"@"+String(Math.floor(t%86400000/86400)).padStart(3,"0")}
function tickBeats(){document.getElementById("beats").textContent=beats()}
tickBeats();setInterval(tickBeats,1000);

document.getElementById("closebtn").onclick=function(){document.getElementById("zapdlg").close()};
document.getElementById("copybtn").onclick=function(){var b=this;navigator.clipboard.writeText(NPUB).then(function(){b.textContent="Copied ✓";setTimeout(function(){b.textContent="Copy npub"},1500)})};
document.getElementById("zapbtn").onclick=function(){
  var box=document.getElementById("qr");
  if(!box.firstChild&&window.qrcode){var q=qrcode(0,"M");q.addData("lightning:"+LNADDR.toUpperCase());q.make();box.innerHTML=q.createImgTag(6,0)}
  document.getElementById("zapdlg").showModal()};
</script>
</body>
</html>`;

// Captain's log quote of the day on /satdate. The live list is the KV document "ltquotes" (written by
// ruxal when a #satquote contribution is approved); LT_QUOTES below is the built-in start list (45 short, credited
// excerpts from TOS, TNG, Voyager and SNW, each with the stardate of its episode's first dated log).
// Quote of day D = quotes[fixed[D]] if that day was given to a new quote, else
// quotes[(anchor_index + D - anchor_day) mod N]. Adding a quote re-anchors at that day, so no earlier day changes.
const LT_QUOTES = [
  ["I'm a soldier, not a diplomat.", "Captain James T. Kirk", "TOS · Errand of Mercy", "3198.4"],
  ["Strength is irrelevant. Resistance is futile.", "The Borg", "TNG · The Best of Both Worlds", "43989.1"],
  ["Vigilance, Mister Worf, that is the price we have to continually pay.", "Captain Jean-Luc Picard", "TNG · The Drumhead", "44769.2"],
  ["The first duty of every Starfleet officer is to the truth.", "Captain Jean-Luc Picard", "TNG · The First Duty", "45703.9"],
  ["Insults are effective only where emotion is present.", "Spock", "TOS · Who Mourns for Adonais?", "3468.1"],
  ["There are four lights!", "Captain Jean-Luc Picard", "TNG · Chain of Command, Part II", "46360.8"],
  ["Darmok and Jalad at Tanagra.", "Dathon", "TNG · Darmok", "45047.2"],
  ["Please state the nature of the medical emergency.", "The Doctor", "Voyager · Caretaker", "48315.6"],
  ["Starfleet is not a perfect organisation, but it strives to be.", "Commander Una Chin-Riley", "Strange New Worlds · Ad Astra per Aspera", "2393.8"],
  ["There's coffee in that nebula.", "Captain Kathryn Janeway", "Voyager · The Cloud", "48546.2"],
  ["Look, I'm a doctor, not an escalator!", "Dr. Leonard McCoy", "TOS · Friday's Child", "3497.2"],
  ["Lieutenant Ortegas. Warp factor 2. Hit it.", "Captain Christopher Pike", "Strange New Worlds · Strange New Worlds", "2259.42"],
  ["Shaka, when the walls fell.", "Dathon", "TNG · Darmok", "45047.2"],
  ["Because, till our last moment... the future's what we make it.", "Captain Christopher Pike", "Strange New Worlds · Strange New Worlds", "2259.42"],
  ["They are followers. Without followers, evil cannot spread.", "Spock", "TOS · And the Children Shall Lead", "5029.5"],
  ["So, go to war with each other, or join our Federation of Planets and reach for the stars. The choice is yours.", "Captain Christopher Pike", "Strange New Worlds · Strange New Worlds", "2259.42"],
  ["Tea, Earl Grey, hot.", "Captain Jean-Luc Picard", "TNG · Contagion", "42609.1"],
  ["I know you want me to change tack, but pride is just not something we can afford.", "Captain Christopher Pike", "Strange New Worlds · A Quality of Mercy", "1457.9"],
  ["Your Honour, the courtroom is a crucible. In it we burn away irrelevancies until we are left with a pure product…", "Captain Jean-Luc Picard", "TNG · The Measure of a Man", "42523.7"],
  ["But there's no such thing as the unknown, only things temporarily hidden, temporarily not understood.", "Captain James T. Kirk", "TOS · The Corbomite Maneuver", "1512.2"],
  ["Risk is our business. That's what the starship is all about.", "Captain James T. Kirk", "TOS · Return to Tomorrow", "4768.3"],
  ["If we're going to be damned, let's be damned for what we really are.", "Captain Jean-Luc Picard", "TNG · Encounter at Farpoint", "41153.7"],
  ["Without freedom of choice, there is no creativity.", "Captain James T. Kirk", "TOS · The Return of the Archons", "3156.2"],
  ["You've taken us seventy thousand light years from our home.", "Captain Kathryn Janeway", "Voyager · Caretaker", "48315.6"],
  ["Computers make excellent and efficient servants, but I have no wish to serve under them.", "Spock", "TOS · The Ultimate Computer", "4729.4"],
  ["Sometimes, Mister Spock, things go so badly you just have to laugh.", "Captain Christopher Pike", "Strange New Worlds · Children of the Comet", "2912.4"],
  ["Insufficient facts always invites danger, Captain.", "Spock", "TOS · Space Seed", "3141.9"],
  ["What am I, a doctor or a moon shuttle conductor?", "Dr. Leonard McCoy", "TOS · The Corbomite Maneuver", "1512.2"],
  ["Change is the essential process of all existence.", "Spock", "TOS · Let That Be Your Last Battlefield", "5730.2"],
  ["If you can't take a little bloody nose, maybe you ought to go back home and crawl under your bed.", "Q", "TNG · Q Who", "42761.3"],
  ["After a time, you may find that having is not so pleasing a thing after all as wanting. It is not logical, but it is often true.", "Spock", "TOS · Amok Time", "3372.7"],
  ["I can't change the laws of physics.", "Montgomery Scott", "TOS · The Naked Time", "1704.2"],
  ["Live long and prosper, Spock.", "T'Pau", "TOS · Amok Time", "3372.7"],
  ["Ad astra per aspera.", "Commander Una Chin-Riley", "Strange New Worlds · Ad Astra per Aspera", "2393.8"],
  ["Seize the time, Meribor. Live now. Make now always the most precious time. Now will never come again.", "Captain Jean-Luc Picard", "TNG · The Inner Light", "45944.1"],
  ["We're human beings with the blood of a million savage years on our hands, but we can stop it.", "Captain James T. Kirk", "TOS · A Taste of Armageddon", "3192.1"],
  ["I'm a doctor, not a bricklayer.", "Dr. Leonard McCoy", "TOS · The Devil in the Dark", "3196.1"],
  ["It's not safe out here. It's wondrous, with treasures to satiate desires both subtle and gross…", "Q", "TNG · Q Who", "42761.3"],
  ["Make it so.", "Captain Jean-Luc Picard", "TNG · Encounter at Farpoint", "41153.7"],
  ["Curious how often you humans manage to obtain that which you do not want.", "Spock", "TOS · Errand of Mercy", "3198.4"],
  ["Things are only impossible until they're not.", "Captain Jean-Luc Picard", "TNG · When the Bough Breaks", "41509.1"],
  ["With the first link, the chain is forged. The first speech censured, the first thought forbidden…", "Captain Jean-Luc Picard", "TNG · The Drumhead", "44769.2"],
  ["Your Honour, Starfleet was founded to seek out new life.", "Captain Jean-Luc Picard", "TNG · The Measure of a Man", "42523.7"],
  ["Well, the more things change, the more they stay the same.", "Captain Christopher Pike", "Strange New Worlds · A Quality of Mercy", "1457.9"],
  ["It is possible to commit no mistakes and still lose. That is not a weakness. That is life.", "Captain Jean-Luc Picard", "TNG · Peak Performance", "42923.4"],
];
const LT_DEFAULT = { schema: 1, anchor_day: 6559, anchor_index: 6559 % LT_QUOTES.length,
  quotes: LT_QUOTES.map(([q, who, src, sd]) => ({ q, who, src, sd })), fixed: {} };
let ltCache = { at: 0, doc: null };
function validQuoteDoc(d) {
  if (!d || typeof d !== "object" || d.schema !== 1 || !Array.isArray(d.quotes)) return false;
  const n = d.quotes.length, str = (x, max) => typeof x === "string" && x.length > 0 && x.length <= max;
  if (n < 1 || n > 2000 || !Number.isInteger(d.anchor_day) || d.anchor_day < 6559 || d.anchor_day > 99999) return false;
  if (!Number.isInteger(d.anchor_index) || d.anchor_index < 0 || d.anchor_index >= n) return false;
  const fixed = d.fixed ?? {};
  if (typeof fixed !== "object" || Array.isArray(fixed) || Object.keys(fixed).length > 400) return false;
  for (const [k, v] of Object.entries(fixed)) if (!/^\d{4,5}$/.test(k) || !Number.isInteger(v) || v < 0 || v >= n) return false;
  const keys = new Set(["schema", "anchor_day", "anchor_index", "quotes", "fixed"]);
  if (Object.keys(d).some((k) => !keys.has(k))) return false;
  return d.quotes.every((q) => q && typeof q === "object" &&
    Object.keys(q).every((k) => ["q", "who", "src", "sd", "by"].includes(k)) &&
    str(q.q, 400) && str(q.who, 80) && str(q.src, 160) && /^\d{1,6}(\.\d{1,3})?$/.test(q.sd) &&
    (q.by === undefined || (q.by && typeof q.by === "object" && Object.keys(q.by).every((k) => ["pubkey", "npub", "name"].includes(k)) &&
      /^[0-9a-f]{64}$/.test(q.by.pubkey) && /^npub1[02-9ac-hj-np-z]{58}$/.test(q.by.npub) && str(q.by.name, 64))));
}
// Current halving epoch for the Satdate header (block height from MEMPOOL below, else the fixed EPOCH).
// Epoch n covers blocks (n-1)*210000 .. n*210000-1; shown as Latin ordinal, e.g. "Epocha Quinta" (Roman numeral past the list).
const LATIN_ORD = ["Prima", "Secunda", "Tertia", "Quarta", "Quinta", "Sexta", "Septima", "Octava", "Nona", "Decima",
  "Undecima", "Duodecima", "Tertia decima", "Quarta decima", "Quinta decima", "Sexta decima", "Septima decima",
  "Duodevicesima", "Undevicesima", "Vicesima", "Vicesima prima", "Vicesima secunda", "Vicesima tertia", "Vicesima quarta",
  "Vicesima quinta", "Vicesima sexta", "Vicesima septima", "Duodetricesima", "Undetricesima", "Tricesima",
  "Tricesima prima", "Tricesima secunda", "Tricesima tertia"];
function roman(n) {
  let r = "";
  for (const [v, s] of [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]])
    while (n >= v) { r += s; n -= v; }
  return r;
}
// Optional emblem per epoch, after the Roman legion with the same number. Own line drawing.
const EPOCH_BADGE = {
  5: { name: "Legio V Alaudae", title: "the elephant of Legio V Alaudae, granted for Thapsus, 46 BC",
    svg: '<svg viewBox="0 0 64 44" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M20 12C28 6 44 6 51 12C56 16 57 23 55 30"/><path d="M55.5 20C58.5 22 59.5 27 58.5 31"/><path d="M55 30L55 41L50 41L49.5 34"/>' +
      '<path d="M49.5 34C44 36 37 36 31.5 34"/><path d="M31.5 34L31.5 41L26.5 41L26 32"/><path d="M20 12C13 10 8 14 8 20C8 25 7.5 30 6 34C5 37 6.5 39.5 9 38"/>' +
      '<path d="M26 32C21 31 17 28 14.5 25.5C12.5 27 11.5 31 11 35"/><path d="M21.5 14C27 14 30 20 28 26.5C26 28.5 21.5 27.5 19.5 24"/>' +
      '<path d="M13.5 26C11.5 27.5 9.5 28 8 27.5"/><circle cx="14" cy="17" r="0.8" fill="currentColor" stroke="none"/></svg>' },
};
// Block height from the user's own mempool instance (2026-12-29: never mempool.space), cached 5 min per isolate.
// If it does not answer, EPOCH is used. Epoch 5 began with the 4th halving at block 840,000 (2024-04-20); epoch 6 begins at
// block 1,050,000, expected around spring 2028 -> set EPOCH = 6 then (EPOCH_BADGE can get a 6th legion).
const MEMPOOL = "https://mempool.ruxit.tech";
const EPOCH = 5;
let tip = { at: 0, height: 0 };
async function epochLabel() {
  if (Date.now() - tip.at > 300000) {
    try {
      const r = await fetch(MEMPOOL + "/api/blocks/tip/height", { signal: AbortSignal.timeout(1500), cf: { cacheTtl: 300 } });
      const h = r.ok ? parseInt(await r.text(), 10) : NaN;
      if (h >= 980000 && h < 10000000) tip = { at: Date.now(), height: h };
    } catch (e) { /* keep the last value, else EPOCH */ }
  }
  const n = tip.height ? Math.floor(tip.height / 210000) + 1 : EPOCH, ord = LATIN_ORD[n - 1], badge = EPOCH_BADGE[n];
  return '<span class="ep" title="Halving epoch ' + n + (tip.height ? ' · block ' + tip.height.toLocaleString("en-US") + ' (mempool.ruxit.tech)' : "") +
    (badge ? " · " + badge.title : "") + '">' + (badge ? badge.svg : "") + "<span>Epocha " + (ord || roman(n)) +
    (badge ? "<small>" + badge.name + "</small>" : "") + "</span></span>";
}

async function ltDoc(env) {
  if (ltCache.doc && Date.now() - ltCache.at < 60000) return ltCache.doc;
  let r = { doc: LT_DEFAULT, source: "default" };
  try {
    const raw = env && env.LEDGER ? await env.LEDGER.get("ltquotes") : null;
    if (raw) { const d = JSON.parse(raw); if (validQuoteDoc(d)) r = { doc: d, source: "kv" }; }
  } catch {}
  ltCache = { at: Date.now(), doc: r };
  return r;
}
function ltPick(doc, D) {
  const f = (doc.fixed || {})[String(D)];
  const n = doc.quotes.length;
  return doc.quotes[f !== undefined ? f : (((doc.anchor_index + D - doc.anchor_day) % n) + n) % n];
}
function ltEsc(x) { return String(x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]); }
function ltLog(doc, D) {
  const { q, who, src, sd, by } = ltPick(doc, D);
  const credit = by ? '<a href="https://njump.me/' + ltEsc(by.npub) + '" rel="noopener noreferrer">' + ltEsc(by.name) + "</a>" : "";
  return '<aside class="log" id="log" data-q="' + ltEsc(JSON.stringify(doc)) + '">' +
    '<div class="logh">Captain&#39;s log</div><div class="sdate">Stardate <span id="sdt">' + ltEsc(sd) + "</span></div>" +
    '<blockquote id="lq">' + ltEsc(q) + '</blockquote><cite id="lc"><b>' + ltEsc(who) + "</b>" + ltEsc(src) + "</cite>" +
    '<div class="by" id="lby"' + (by ? "" : " hidden") + ">Contributed by " + credit + "</div></aside>";
}

// Satdate core + warp field: satdate.c compiled to WebAssembly with FTLC 0.5.1 (https://rysana.com/ftlc), wasm32-wasi, -O3.
// Rebuild: cross-wasm32-wasi -O3 satdate.c -o satdate.wasm, then base64 it into this constant.
const SATDATE_WASM = "AGFzbQEAAAABhAImYAJ/fwF/YAN/f38Bf2ABfwBgAAF/YAJ/fgF/YAR/f39/AX9gBX9/f35/AX9gAX8Bf2AEf35/fwF/YAl/f39/f35+f38Bf2AFf39/f38Bf2AGf39/f39/AX9gA39+fwF/YAAAYAN+f38BfmACfn4BfmADfn5+AX5gA35+fgF/YAF+AX5gAn5+AGADfn9+AX5gB35+fn5+fn4BfmAFf35+fn8BfmABfwF+YAJ/fgF+YAN/fn8BfmAFf35/fn8BfmADf35+AX5gA39/fgF+YAF+AGAEfn5+fwF+YAN/fn4AYAR/fn5+AX5gA39/fgBgAn5/AGABfAF/YAJ/fwF+YAN8fX0BfQK0CBwWd2FzaV9zbmFwc2hvdF9wcmV2aWV3MQ5mZF9wcmVzdGF0X2dldAAAFndhc2lfc25hcHNob3RfcHJldmlldzETZmRfcHJlc3RhdF9kaXJfbmFtZQABFndhc2lfc25hcHNob3RfcHJldmlldzEOYXJnc19zaXplc19nZXQAABZ3YXNpX3NuYXBzaG90X3ByZXZpZXcxEWVudmlyb25fc2l6ZXNfZ2V0AAAWd2FzaV9zbmFwc2hvdF9wcmV2aWV3MQlwcm9jX2V4aXQAAhZ3YXNpX3NuYXBzaG90X3ByZXZpZXcxCGFyZ3NfZ2V0AAAWd2FzaV9zbmFwc2hvdF9wcmV2aWV3MQtlbnZpcm9uX2dldAAAFndhc2lfc25hcHNob3RfcHJldmlldzEKcmFuZG9tX2dldAAAFndhc2lfc25hcHNob3RfcHJldmlldzENZmRfZmRzdGF0X2dldAAAFndhc2lfc25hcHNob3RfcHJldmlldzELc2NoZWRfeWllbGQAAxZ3YXNpX3NuYXBzaG90X3ByZXZpZXcxFGZkX2ZpbGVzdGF0X3NldF9zaXplAAQWd2FzaV9zbmFwc2hvdF9wcmV2aWV3MQtmZF9yZW51bWJlcgAAFndhc2lfc25hcHNob3RfcHJldmlldzEIZmRfd3JpdGUABRZ3YXNpX3NuYXBzaG90X3ByZXZpZXcxB2ZkX3JlYWQABRZ3YXNpX3NuYXBzaG90X3ByZXZpZXcxCWZkX3B3cml0ZQAGFndhc2lfc25hcHNob3RfcHJldmlldzEIZmRfcHJlYWQABhZ3YXNpX3NuYXBzaG90X3ByZXZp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QAAAAAAAAPC/AAAAAAAAAAD/////AgBBgISEBAsBLwIAQYDEhAQLKQEAAAAAAAAAAAAAAAAAAAACAIEABwCBABEAgQAaAIEAJgCBAC0AgQAuAgBBwM6EBAsDQCeBAMQLBG5hbWUBvAtQABVfX3dhc2lfZmRfcHJlc3RhdF9nZXQBGl9fd2FzaV9mZF9wcmVzdGF0X2Rpcl9uYW1lAhVfX3dhc2lfYXJnc19zaXplc19nZXQDGF9fd2FzaV9lbnZpcm9uX3NpemVzX2dldAQQX193YXNpX3Byb2NfZXhpdAUPX193YXNpX2FyZ3NfZ2V0BhJfX3dhc2lfZW52aXJvbl9nZXQHEV9fd2FzaV9yYW5kb21fZ2V0CBRfX3dhc2lfZmRfZmRzdGF0X2dldAkSX193YXNpX3NjaGVkX3lpZWxkChtfX3dhc2lfZmRfZmlsZXN0YXRfc2V0X3NpemULEl9fd2FzaV9mZF9yZW51bWJlcgwPX193YXNpX2ZkX3dyaXRlDQ5fX3dhc2lfZmRfcmVhZA4QX193YXNpX2ZkX3B3cml0ZQ8PX193YXNpX2ZkX3ByZWFkEA9fX3dhc2lfZmRfY2xvc2URFl9fd2FzaV9mZF9maWxlc3RhdF9nZXQSDl9fd2FzaV9mZF9zZWVrExBfX3dhc2lfcGF0aF9vcGVuFBdfX3dhc2lfcGF0aF91bmxpbmtfZmlsZRUcX193YXNpX3BhdGhfcmVtb3ZlX2RpcmVjdG9yeRYYX193YXNpX3BhdGhfZmlsZXN0YXRfZ2V0FxJfX3dhc2lfcGF0aF9yZW5hbWUYEV9fd2FzaV9mZF9yZWFkZGlyGRpfX3dhc2lfZmRfZmRzdGF0X3NldF9mbGFncxoVX193YXNpX2Nsb2NrX3RpbWVfZ2V0GxJfX3dhc2lfcG9sbF9vbmVvZmYcBl9zdGFydB0EbWFpbh4KX19mdGxfZXhpdB8PX19mdGxfd2FzaV9pbml0IA9fX2Z0bF93YXNpX21tYXAhEV9fZnRsX3dhc2lfcmFuZG9tIgZtZW1jcHkjB3N0cm5jbXAkE19fZnRsX3dhc2lfYWJzb2x1dGUlB21lbW1vdmUmD19fZnRsX3dhc2lfZ3JvdycTX19mdGxfd2FzaV9mcmVlX3J1bigGbWVtc2V0KQ9fX2Z0bF93YXNpX2hpZ2gqDV9fZnRsX3N5c2NhbGwrDV9fZnRsX3dhc2lfcncsEF9fZnRsX3dhc2lfY2xvc2UtEF9fZnRsX3dhc2lfZnN0YXQuEF9fZnRsX3dhc2lfbHNlZWsvEV9fZnRsX3dhc2lfb3BlbmF0MBNfX2Z0bF93YXNpX3VubGlua2F0MRNfX2Z0bF93YXNpX3JlbmFtZWF0MhNfX2Z0bF93YXNpX2dldGRlbnRzMxBfX2Z0bF93YXNpX2ZjbnRsNBNfX2Z0bF93YXNpX3RydW5jYXRlNQRmcmVlNhFfX2Z0bF93YXNpX21yZW1hcDcQX19mdGxfd2FzaV9jbG9jazgUX19mdGxfd2FzaV9nZXRybGltaXQ5El9fZnRsX3NpZ19kaXNwYXRjaDoXX19mdGxfd2FzaV9zaWduYWxfZGVhdGg7Dl9fZnRsX2Vycl9wdXRzPBBfX2Z0bF93YXNpX3NsZWVwPQ5fX2Z0bF9mcmVlX2hkcj4OX19mdGxfaGVhcF9kaWU/BWFib3J0QBJfX2Z0bF9mbHVzaF9zeW5jZWRBBXJhaXNlQhBfX2Z0bF9wdXJnZV9ub3RlQxFfX2Z0bF9wdXJnZV9saXN0c0QPX19mdGxfd2FzaV9wYXRoRRFfX2Z0bF93YXNpX2xvd2VzdEYTX19mdGxfd2FzaV9ub3RlX2RpckcRX19mdGxfbWFsbG9jX3Nsb3dIFV9fZnRsX3NwYXJlX3Rha2VfbGlzdEkPX19mdGxfcnVuX2NhcnZlSg9fX2Z0bF9uZXdfY2h1bmtLBXNwYXduTBRfX2Z0bF9leHBvcnQuc2RfYmVhdE0TX19mdGxfZXhwb3J0LnNkX2RheU4UX19mdGxfZXhwb3J0LndmX2luaXRPFF9fZnRsX2V4cG9ydC53Zl9zdGVw";

const LT_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Satdate · ruxit.tech</title>
<link rel="icon" type="image/png" sizes="64x64" href="data:image/png;base64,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">
<meta name="description" content="Satdate D@B: days since the Bitcoin genesis block @ Swatch Internet Time .beats. Definition, live readout and how to check it.">
<!--OG-->
<style>
:root{--bg:#000105;--glass:rgba(8,22,38,.5);--edge:rgba(110,210,255,.28);--cyan:#5fd6ff;--ice:#e4f6ff;--text:#b9d3e6;--dim:#6f8ca3;--orange:#ff9b45;--red:#ff5a63;
--sans:"Avenir Next","Helvetica Neue","Segoe UI",Roboto,Arial,sans-serif;--mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace}
*{box-sizing:border-box}
html{background:var(--bg)}
body{margin:0;min-height:100vh;color:var(--text);font:300 16px/1.65 var(--sans);
background:radial-gradient(ellipse at 50% -10%,rgba(30,90,150,.22),transparent 60%),radial-gradient(ellipse at 100% 100%,rgba(255,140,60,.05),transparent 50%),var(--bg)}
#warp{position:fixed;inset:0;width:100vw;height:100vh;z-index:0;pointer-events:none;display:block}
.wrap{position:relative;z-index:1}
.eng{color:var(--orange)}.eng a{color:inherit;text-decoration:none}.eng a:hover{color:var(--ice)}
a{color:var(--cyan);text-decoration-color:rgba(95,214,255,.4);text-underline-offset:3px}a:hover{color:var(--ice)}
.wrap{max-width:1060px;margin:0 auto;padding:26px 18px 48px}
.glass{position:relative;background:var(--glass);-webkit-backdrop-filter:blur(1px);backdrop-filter:blur(1px);border:1px solid var(--edge);border-radius:14px;padding:22px 26px;margin:0 0 18px;box-shadow:0 0 0 1px rgba(0,0,0,.4),0 18px 40px rgba(0,0,0,.45),inset 0 1px 0 rgba(255,255,255,.05)}
.glass::before,.glass::after{content:"";position:absolute;width:22px;height:22px;border:2px solid var(--cyan);opacity:.85}
.glass::before{left:-1px;top:-1px;border-right:0;border-bottom:0;border-top-left-radius:14px}
.glass::after{right:-1px;bottom:-1px;border-left:0;border-top:0;border-bottom-right-radius:14px}
.top{display:flex;justify-content:space-between;align-items:center;gap:12px;margin:0 0 18px;font:500 11px/1 var(--sans);letter-spacing:.32em;text-transform:uppercase;color:var(--dim)}
.top b{color:var(--orange);font-weight:500}
.top i{flex:1;height:1px;background:linear-gradient(90deg,var(--edge),transparent)}
.hero{display:grid;grid-template-columns:1fr 250px;gap:20px 34px;align-items:center}
h1{margin:0 0 6px;font:200 clamp(30px,5vw,52px)/1.05 var(--sans);letter-spacing:.24em;text-transform:uppercase;color:var(--ice)}
.lt{font:200 clamp(58px,11.5vw,122px)/1 var(--sans);color:var(--ice);letter-spacing:.02em;font-variant-numeric:tabular-nums;text-shadow:0 0 24px rgba(95,214,255,.45)}
.lt span{color:var(--orange);text-shadow:0 0 20px rgba(255,155,69,.5)}
h1 .ep{display:inline-flex;align-items:center;margin-left:26px;vertical-align:middle;font:400 20px/1.3 var(--sans);letter-spacing:.28em;color:var(--orange);white-space:nowrap}
h1 .ep svg{width:38px;height:27px;margin-right:14px;vertical-align:middle;flex:none}
h1 .ep>span{display:inline-block}h1 .ep small{display:block;margin-top:5px;font-size:10px;letter-spacing:.34em;color:var(--dim)}
@media (max-width:620px){h1 .ep{display:flex;margin:10px 0 4px}}
.dec{margin-top:8px;font:400 13px/1.4 var(--sans);letter-spacing:.3em;text-transform:uppercase;color:var(--cyan)}
.status{margin-top:16px;font:400 11px/1.4 var(--sans);letter-spacing:.26em;text-transform:uppercase;color:var(--dim)}
.status .on{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--cyan);box-shadow:0 0 10px var(--cyan);margin-right:8px;vertical-align:1px}
.gauge{--p:54;position:relative;width:230px;height:230px;border-radius:50%;justify-self:center;
background:conic-gradient(var(--cyan) calc(var(--p)*1%),rgba(95,214,255,.12) 0);box-shadow:0 0 30px rgba(95,214,255,.25)}
.gauge::before{content:"";position:absolute;inset:9px;border-radius:50%;background:radial-gradient(circle,#0a1c2e 0,#050d17 70%);border:1px solid var(--edge)}
.gauge::after{content:"";position:absolute;inset:26px;border-radius:50%;border:1px dashed rgba(95,214,255,.25)}
.gauge div{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;z-index:1;text-align:center}
.gauge small{font:500 10px/1 var(--sans);letter-spacing:.34em;color:var(--dim);text-transform:uppercase}
.gauge strong{font:200 54px/1.05 var(--sans);color:var(--ice);font-variant-numeric:tabular-nums}
.gauge em{font:400 11px/1 var(--sans);font-style:normal;letter-spacing:.24em;color:var(--orange);text-transform:uppercase;margin-top:4px}
h2{display:flex;align-items:center;gap:14px;margin:0 0 14px;font:500 13px/1 var(--sans);letter-spacing:.34em;text-transform:uppercase;color:var(--ice)}
h2 b{font:500 11px/1 var(--mono);color:var(--bg);background:var(--cyan);padding:5px 8px;border-radius:4px;letter-spacing:.08em;box-shadow:0 0 12px rgba(95,214,255,.5)}
h2.o b{background:var(--orange);box-shadow:0 0 12px rgba(255,155,69,.5)}
h2::after{content:"";flex:1;height:1px;background:linear-gradient(90deg,var(--edge),transparent)}
p{margin:0 0 12px;max-width:68ch}
strong.w{color:var(--ice);font-weight:500}
.def{font:200 clamp(22px,3vw,30px)/1 var(--sans);color:var(--ice);margin:0 0 16px;letter-spacing:.1em}
.def span{color:var(--orange)}
dl{display:grid;grid-template-columns:7em 1fr;gap:12px 20px;margin:0;max-width:76ch}
dt{font:500 11px/1 var(--sans);letter-spacing:.26em;text-transform:uppercase;color:var(--cyan);border:1px solid var(--edge);border-radius:20px;padding:7px 10px;text-align:center;align-self:start;background:rgba(95,214,255,.06)}
dd{margin:0}
.defgrid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:22px 36px;align-items:start}
.logcol{order:-1;align-self:stretch;border-right:1px solid var(--edge);padding:4px 28px 4px 0;position:relative}.log{position:relative}
.logcol::before{content:"";position:absolute;right:-1px;top:0;width:1px;height:46px;background:var(--orange);box-shadow:0 0 10px var(--orange)}
.logh{display:flex;align-items:center;min-height:23px;font:500 13px/1 var(--sans);letter-spacing:.34em;text-transform:uppercase;color:var(--orange)}
.sdate{margin:10px 0 18px;font:300 13px/1 var(--sans);letter-spacing:.26em;text-transform:uppercase;color:var(--dim)}
.sdate span{color:var(--cyan);font-variant-numeric:tabular-nums;letter-spacing:.12em}
.log blockquote{margin:0 0 16px;font:300 18px/1.6 var(--sans);color:var(--ice);font-style:italic}
.log blockquote::before{content:"\\201C";display:block;font:400 56px/.55 Georgia,"Times New Roman",serif;color:var(--cyan);opacity:.75;margin-bottom:6px;font-style:normal}
.log cite{display:block;font:400 10.5px/1.7 var(--sans);font-style:normal;letter-spacing:.2em;text-transform:uppercase;color:var(--dim)}
.log cite b{display:block;font-weight:500;color:var(--cyan);letter-spacing:.24em}
.log .by{margin-top:12px;font:300 11px/1.5 var(--sans);letter-spacing:.14em;color:var(--dim)}
.log .by a{color:var(--orange)}
.logcol .contrib{margin-top:26px;padding-top:20px;border-top:1px solid var(--edge)}.contrib h3{display:flex;align-items:center;min-height:23px;margin:0 0 14px;color:var(--ice);font:500 13px/1 var(--sans);letter-spacing:.34em;text-transform:uppercase}.contrib pre{margin:14px 0;white-space:pre-wrap;font-size:12.5px}
.contrib ul{margin:10px 0 0;padding-left:18px;color:var(--text);font:300 15px/1.7 var(--sans)}
.cal{margin:20px 0 0;padding:14px 18px;border-radius:10px;border:1px solid rgba(255,155,69,.45);background:linear-gradient(90deg,rgba(255,155,69,.12),transparent);color:var(--ice);max-width:76ch}
pre{margin:0 0 12px;background:rgba(2,8,16,.75);border:1px solid var(--edge);border-radius:10px;color:#cfeaff;padding:14px 16px;overflow-x:auto;font:13.5px/1.6 var(--mono)}
.two{display:grid;grid-template-columns:1.25fr 1fr;gap:18px}
.two>.glass{margin:0}
table{border-collapse:collapse;width:100%;font:14px/1.5 var(--sans);font-variant-numeric:tabular-nums}
th{font:500 10px/1 var(--sans);letter-spacing:.3em;text-transform:uppercase;color:var(--dim);text-align:left;padding:0 10px 10px;border-bottom:1px solid var(--edge)}
td{padding:9px 10px;border-bottom:1px solid rgba(110,210,255,.1);vertical-align:top}
td:first-child{color:var(--orange);font-family:var(--mono);font-size:13px;white-space:nowrap}
td:nth-child(2){color:var(--ice);white-space:nowrap}
.hdr{margin-top:22px;padding-top:18px;border-top:1px solid var(--edge)}.hdr h3{margin:0 0 8px;color:var(--ice);font:500 12px/1 var(--sans);letter-spacing:.26em;text-transform:uppercase}.hdr td:nth-child(2){white-space:normal;word-break:break-all;font-family:var(--mono);font-size:12.5px}
.fine{font:300 12px/1.7 var(--sans);color:var(--dim);letter-spacing:.02em;margin:8px 4px 0;max-width:none}
.tips{display:grid;grid-template-columns:minmax(0,1fr) 270px;gap:18px 30px;align-items:center}
.tips svg{width:270px;height:270px;border-radius:8px;justify-self:center}
.tips pre{white-space:pre-wrap;word-break:break-all;font-size:11px;line-height:1.45}
.causa{margin-bottom:6px}.pick{display:flex;flex-wrap:wrap;gap:12px;margin:14px 0 4px}.pick .go{padding:9px 18px;border-radius:20px;border:1px solid var(--orange);color:var(--orange);font:500 11px/1 var(--sans);letter-spacing:.26em;text-transform:uppercase;background:none;cursor:pointer}.pick .go[aria-expanded="true"]{background:var(--orange);color:#050d17}.tips[hidden],.oc[hidden]{display:none}.tips,.oc{margin-top:20px}.oc h3{margin:0 0 8px;color:var(--ice);font:500 12px/1 var(--sans);letter-spacing:.26em;text-transform:uppercase}.oc input{width:9em;padding:8px 10px;border-radius:10px;border:1px solid var(--edge);background:rgba(0,0,0,.35);color:var(--ice);font:inherit;margin-right:6px}.oc .go{display:inline-block;padding:9px 16px;border-radius:20px;border:1px solid var(--orange);color:var(--orange);font:500 11px/1 var(--sans);letter-spacing:.26em;text-transform:uppercase;background:none;cursor:pointer;margin-left:12px}.oc button.go:disabled{opacity:.5;cursor:wait}.oc #ocinv{display:grid;grid-template-columns:minmax(0,1fr) 220px;gap:14px 30px;align-items:center}.oc #ocinv[hidden]{display:none}.oc svg{width:220px;height:220px;background:#e8f6ff;padding:10px;border-radius:8px;box-sizing:border-box;justify-self:center}.oc pre{white-space:pre-wrap;word-break:break-all}
.tips .go{display:inline-block;padding:9px 16px;border-radius:20px;border:1px solid var(--orange);color:var(--orange);font:500 11px/1 var(--sans);letter-spacing:.26em;text-transform:uppercase;text-decoration:none}
@media (max-width:780px){.tips{grid-template-columns:1fr}}
@media (max-width:900px){.defgrid{grid-template-columns:1fr}.logcol{order:0;border-right:0;border-top:1px solid var(--edge);padding:22px 0 0}.logcol::before{top:-1px;left:0;right:auto;width:46px;height:1px}}
@media (max-width:780px){.hero,.two{grid-template-columns:1fr}.gauge{width:200px;height:200px}.gauge strong{font-size:46px}dl{grid-template-columns:1fr}dt{justify-self:start}.glass{padding:18px 16px}td,th{padding-left:6px;padding-right:6px}.top{letter-spacing:.2em;flex-wrap:wrap}.top i{display:none}}
@media (prefers-reduced-motion:no-preference){.status .on{animation:p 2.4s ease-in-out infinite}@keyframes p{50%{opacity:.25}}}
</style>
</head>
<body>
<canvas id="warp" aria-hidden="true"></canvas>
<div id="wfm" hidden data-w="__WARP_WASM__"></div>
<div class="wrap">
  <section class="glass">
    <div class="top"><span>Reference standard</span><i></i><span><b>ruxit.tech</b> · genesis</span></div>
    <div class="hero">
      <div aria-live="polite">
        <h1>Satdate<!--EPOCH--></h1>
        <div class="lt" id="lt">6559<span>@</span>540</div>
        <div class="dec"><span id="dec">6559.540</span> days since genesis</div>
        <div class="status"><span class="on"></span><span id="bmt">Biel Mean Time (UTC+1)</span> · one beat = 86.4 s</div>
      </div>
      <div class="gauge" id="g" aria-hidden="true"><div><small>Beat</small><strong id="sb">540</strong><em>Day <span id="sd">6559</span></em></div></div>
    </div>
  </section>

  <section class="glass">
    <div class="defgrid">
    <div>
    <h2><b>01</b>Definition</h2>
    <div class="def">D<span>@</span>B</div>
    <dl>
      <dt>D</dt><dd>Whole days since the Bitcoin genesis block. Block 0 was mined on 3 January 2009 (18:15:05 UTC), so 3 January 2009 is day 0 and every day adds one.</dd>
      <dt>B</dt><dd>Swatch Internet Time .beats: the day has 1000 beats of 86.4 seconds, counted from midnight Biel Mean Time (BMT, UTC+1, no daylight saving time). Written with three digits, @000 to @999.</dd>
      <dt>Day line</dt><dd>D also turns over at midnight BMT, together with the beats. So D@B reads as one number: 6559@540 is 6559.540 days since the genesis day.</dd>
    </dl>
    <p class="cal">A date outside the calendar: no months, no leap years, no time zones. One running day count from block 0, like the astronomers' Julian Day, plus the beat of the day.</p>
    </div>
    <div class="logcol">
    <!--LOG-->
    <div class="contrib">
      <h3>Contribute a quote</h3>
    <p>This panel shows one quote per day. To suggest one, reply to <span style="white-space:nowrap">NCC-1701-A</span> on Nostr or post a note with <strong class="w">#satquote</strong>: the line in quotation marks, then speaker · series · episode.</p>
<pre>#satquote
"Vigilance, Mister Worf, that is the price we have to continually pay."
Picard · TNG · The Drumhead</pre>
    <ul>
      <li>Word for word, as spoken in the episode. Each suggestion is checked against the episode transcript and its stardate is taken from the episode&#39;s first dated log.</li>
      <li>Series: The Original Series (TOS), The Next Generation (TNG), Voyager and Strange New Worlds (SNW).</li>
      <li>One quote per note, up to three a day. Every quote is read and approved by hand.</li>
      <li>An accepted quote runs on the next free day, with your name and a link to your profile, and <span style="white-space:nowrap">NCC-1701-A</span> posts it that day.</li>
    </ul>
    </div>
    </div>
    </div>
  </section>

  <section class="glass">
    <h2><b>02</b>Check it yourself</h2>
    <p>Nothing here depends on this site. The start is public: any block explorer shows block 0 and its date, e.g. <a href="https://mempool.ruxit.tech/block/000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f" rel="noopener noreferrer">mempool.ruxit.tech · block 0</a>. The beats are Swatch's own definition from 1998: <a href="https://en.wikipedia.org/wiki/Swatch_Internet_Time" rel="noopener noreferrer">Swatch Internet Time</a>.</p>
<pre>// JavaScript
const t = Date.now() + 3600e3;               // BMT = UTC+1
const D = Math.floor(t / 864e5) - 14247;     // 14247 = 2009-01-03
const B = Math.floor((t % 864e5) / 86400);   // beats 0…999
console.log(D + "@" + String(B).padStart(3, "0"));</pre>
<pre># Python
from datetime import datetime, timezone, timedelta, date
bmt = datetime.now(timezone.utc) + timedelta(hours=1)
D = (bmt.date() - date(2009, 1, 3)).days
B = (bmt.hour * 3600 + bmt.minute * 60 + bmt.second) * 10 // 864
print(f"{D}@{B:03d}")</pre>
<pre># Shell (bash, zsh)
t=$(( $(date +%s) + 3600 ))                  # BMT = UTC+1
printf '%d@%03d\\n' $(( t / 86400 - 14247 )) $(( t % 86400 * 10 / 864 ))</pre>
    <div class="hdr">
      <h3>The starting point, from your own node</h3>
      <p>Day 0 comes from the <strong class="w">header of block 0</strong>, the 80 bytes every node keeps for every block. A full node shows it without asking anyone else:</p>
<pre># Bitcoin Core (any full node)
bitcoin-cli getblockheader 000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f
# "time": 1231006505   = 2009-01-03 18:15:05 UTC</pre>
      <table>
        <tr><th>Field</th><th>Block 0</th><th>Meaning</th></tr>
        <tr><td>version</td><td>1</td><td>Rules the block follows</td></tr>
        <tr><td>previous</td><td>none (all zeros)</td><td>Hash of the block before; block 0 has none</td></tr>
        <tr><td>merkle root</td><td>4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b</td><td>Fingerprint of its one transaction</td></tr>
        <tr><td>time</td><td>1231006505</td><td>2009-01-03 18:15:05 UTC: the start of Satdate</td></tr>
        <tr><td>bits</td><td>1d00ffff</td><td>Difficulty target (difficulty 1)</td></tr>
        <tr><td>nonce</td><td>2083236893</td><td>The number the miner changed until the hash was low enough</td></tr>
      </table>
      <p class="fine">18:15:05 UTC is 19:15:05 BMT, beat @802. So block 0 was found at <strong class="w">0@802</strong>, the first row of the reference points below.</p>
    </div>
  </section>

  <div class="two">
    <section class="glass">
      <h2 class="o"><b>03</b>Reference points</h2>
      <table>
        <tr><th>Satdate</th><th>Date</th><th>Event</th></tr>
        <tr><td>0@802</td><td>2009-01-03</td><td>Genesis block mined (18:15:05 UTC) · Epoch I, 50 BTC</td></tr>
        <tr><td>1425@683</td><td>2012-11-28</td><td>Halving, block 210,000 · Epoch II, 25 BTC</td></tr>
        <tr><td>2744@740</td><td>2016-07-09</td><td>Halving, block 420,000 · Epoch III, 12.5 BTC</td></tr>
        <tr><td>4146@849</td><td>2020-05-11</td><td>Halving, block 630,000 · Epoch IV, 6.25 BTC</td></tr>
        <tr><td>5586@048</td><td>2024-04-20</td><td>Halving, block 840,000 · Epoch V, 3.125 BTC</td></tr>
        <tr><td>6559@556</td><td>2026-12-19</td><td>Defined here, first note on Nostr (first called Lightning Time)</td></tr>
        <tr><td>6560@017</td><td>2026-12-20</td><td>Renamed Satdate</td></tr>
        <tr><td>6566@633</td><td>2026-12-26</td><td>First page served over the FIPS mesh (mirror on its own node)</td></tr>
        <tr><td>6567</td><td>2026-12-27</td><td>First regular Captain's log</td></tr>
        <tr><td>6568@821</td><td></td><td>Warp core online: the clock and the star field run as WebAssembly, compiled from C with <a href="https://rysana.com/ftlc" rel="noopener noreferrer">FTLC</a>, the Faster Than Light Compiler</td></tr>
      </table>
    </section>
    <section class="glass">
      <h2 class="o"><b>04</b>In use</h2>
      <p>The weekly <strong class="w">Captain's log</strong> of a Core Lightning routing node, posted on Nostr by the bot account <span style="white-space:nowrap">NCC-1701-A</span>, opens with the Satdate of the moment it was written: <a href="https://njump.me/npub16cpsvackuy7kced0jvat03dx85hsg9uhq0xhkd7sjqs37pzvwfgsnw4pvg" rel="noopener noreferrer"><span style="white-space:nowrap">NCC-1701-A</span> on Nostr</a>.</p>
      <p>Anyone may use Satdate; a link to this page is enough as a reference.</p>
    </section>
  </div>

  <section class="glass">
    <h2 class="o"><b>05</b>Tip in sats</h2>
    <p class="causa">Satdate is free to use. A tip is a gift, what the Romans called <em class="w">causa donandi</em>: given for its own sake, nothing owed in return.</p>
    <p class="pick"><button class="go" type="button" data-tip="tb12" aria-controls="tb12" aria-expanded="false">&#9889; BOLT12</button><button class="go" type="button" data-tip="oc" aria-controls="oc" aria-expanded="false">On-chain</button></p>
    <noscript><style>.pick{display:none}#tb12[hidden]{display:grid}</style></noscript>
    <div class="tips" id="tb12" hidden>
      <div>
        <p>Any amount, as often as you like, straight to the node behind this page.</p>
<pre>lno1pg8hyatcd96zuar9vd5zqarfwpe3plgpmsp7emm8t0jy3ds4uctkgfq8qee7lq5yur73nk97qc4xedd3xzs2p5gzlesxqz0lnrjq0nmp6ltnkhd0aq6gd85p748c52dhjz7m0ajwdugsyq43tuf3myf48zyh73ud0csk3gwvljfwl027eeq29celnreyuac60vqr8jaswyxt4u4kjy9c4f6afwptl377l4hx2fgvzl5qzn6h0xwy5tcjj98qvcjz8l5jtnwk3ha7jk4qxuavm2srlhy3nm3wr03350tj7qepdvckn8at8k4v6c9sgu4e49cyvgh7he5qqvsn2y02m09w4nuhzle8m8z77c40npt5r2q3guaen08qld8pedx2xnd882d94c8gqpw4g6klmwmat2kg2gcryg70wuy6y2k7pc68vnnjytl60yhmhw3g0zn4hprs24zlxunqy8mqydnxupyphr25d0vhemrhrqnca90uzw8vr4l2wnxr0xwv72ghfynuqgpw7hnfgygpcs5lh4e72zwcw3spdqhdfxe0fnazyymw6q9g5aqww3sqx09ccgxddken728pxxepnyjeq2ptg2uvdfxvwe6gwyg7dsd7jnkvewc2x6x5l9vn73jdpfhw7dmyddtw3lkq9rmtkjct56v3fw82fwd4l9gwu39msxegcvdfsd6w6q4yglnkajkgqqerdjgcr8kjk9pdkul7j5ruqq59xmke7s862x5ujsrm3xp06q24v8x7vvtj8e4kquzsfarr0c77kq9mwsd3vggrrddwlpnp5pqqpjtgj2l4kl3ef0g9tq3wrl0gysu7us9y4eq24xvq</pre>
        <p><a class="go" href="lightning:lno1pg8hyatcd96zuar9vd5zqarfwpe3plgpmsp7emm8t0jy3ds4uctkgfq8qee7lq5yur73nk97qc4xedd3xzs2p5gzlesxqz0lnrjq0nmp6ltnkhd0aq6gd85p748c52dhjz7m0ajwdugsyq43tuf3myf48zyh73ud0csk3gwvljfwl027eeq29celnreyuac60vqr8jaswyxt4u4kjy9c4f6afwptl377l4hx2fgvzl5qzn6h0xwy5tcjj98qvcjz8l5jtnwk3ha7jk4qxuavm2srlhy3nm3wr03350tj7qepdvckn8at8k4v6c9sgu4e49cyvgh7he5qqvsn2y02m09w4nuhzle8m8z77c40npt5r2q3guaen08qld8pedx2xnd882d94c8gqpw4g6klmwmat2kg2gcryg70wuy6y2k7pc68vnnjytl60yhmhw3g0zn4hprs24zlxunqy8mqydnxupyphr25d0vhemrhrqnca90uzw8vr4l2wnxr0xwv72ghfynuqgpw7hnfgygpcs5lh4e72zwcw3spdqhdfxe0fnazyymw6q9g5aqww3sqx09ccgxddken728pxxepnyjeq2ptg2uvdfxvwe6gwyg7dsd7jnkvewc2x6x5l9vn73jdpfhw7dmyddtw3lkq9rmtkjct56v3fw82fwd4l9gwu39msxegcvdfsd6w6q4yglnkajkgqqerdjgcr8kjk9pdkul7j5ruqq59xmke7s862x5ujsrm3xp06q24v8x7vvtj8e4kquzsfarr0c77kq9mwsd3vggrrddwlpnp5pqqpjtgj2l4kl3ef0g9tq3wrl0gysu7us9y4eq24xvq">⚡ Open in wallet</a></p>
        <p class="fine">Needs a wallet that pays BOLT12 offers, for example Phoenix, Zeus or Core Lightning.</p>
      </div>
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 105 105" role="img" aria-label="QR code of the BOLT12 offer"><path fill="#e8f6ff" d="M0 0h105v105h-105z"/><path class="qrline" stroke="#050d17" d="M2 2.5h7m2 0h4m1 0h1m1 0h2m2 0h2m3 0h1m8 0h1m1 0h1m2 0h3m3 0h1m2 0h1m3 0h2m1 0h1m4 0h3m3 0h1m5 0h3m6 0h1m2 0h1m2 0h2m1 0h2m2 0h7m-101 1h1m5 0h1m1 0h4m1 0h2m5 0h1m7 0h1m1 0h3m2 0h1m1 0h1m1 0h4m2 0h1m6 0h3m1 0h2m5 0h6m2 0h1m1 0h1m2 0h1m1 0h3m2 0h1m1 0h1m2 0h1m5 0h1m5 0h1m-101 1h1m1 0h3m1 0h1m3 0h1m1 0h4m1 0h4m1 0h6m1 0h1m1 0h1m2 0h3m1 0h1m4 0h2m1 0h5m2 0h1m1 0h1m3 0h4m6 0h2m1 0h1m1 0h1m2 0h1m4 0h1m1 0h1m1 0h2m3 0h1m2 0h1m1 0h3m1 0h1m-101 1h1m1 0h3m1 0h1m1 0h1m2 0h1m1 0h1m1 0h1m1 0h3m1 0h2m1 0h1m2 0h1m2 0h6m1 0h1m3 0h1m2 0h1m1 0h2m9 0h1m1 0h3m1 0h1m1 0h4m3 0h2m1 0h2m1 0h1m4 0h3m1 0h5m2 0h1m1 0h3m1 0h1m-101 1h1m1 0h3m1 0h1m3 0h2m2 0h1m1 0h1m2 0h1m5 0h6m4 0h3m1 0h1m2 0h5m1 0h8m2 0h2m1 0h1m3 0h2m1 0h8m2 0h2m2 0h4m1 0h2m1 0h1m1 0h1m1 0h1m1 0h3m1 0h1m-101 1h1m5 0h1m1 0h5m1 0h2m3 0h2m4 0h2m3 0h1m1 0h1m2 0h1m1 0h1m2 0h5m1 0h1m1 0h1m3 0h1m1 0h2m5 0h1m1 0h4m1 0h1m1 0h1m3 0h5m1 0h1m2 0h1m1 0h1m2 0h2m1 0h1m2 0h1m5 0h1m-101 1h7m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h7m-91 1h2m2 0h3m2 0h2m1 0h3m1 0h1m3 0h2m2 0h1m1 0h4m5 0h1m2 0h1m3 0h2m3 0h6m2 0h1m1 0h1m1 0h2m3 0h1m4 0h1m1 0h2m1 0h4m1 0h1m2 0h1m-93 1h5m1 0h3m3 0h1m1 0h1m1 0h1m1 0h3m3 0h8m5 0h1m2 0h1m1 0h1m1 0h2m1 0h9m1 0h1m5 0h6m1 0h5m3 0h3m3 0h2m2 0h2m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m-100 1h1m1 0h4m1 0h1m1 0h1m1 0h1m3 0h1m1 0h3m2 0h3m1 0h1m1 0h3m4 0h2m2 0h1m2 0h2m3 0h4m2 0h1m3 0h1m6 0h2m4 0h1m1 0h3m2 0h2m4 0h3m4 0h1m1 0h1m1 0h1m5 0h1m-100 1h8m2 0h4m1 0h2m2 0h1m2 0h1m2 0h1m1 0h1m1 0h1m1 0h1m2 0h1m1 0h1m1 0h1m1 0h5m1 0h1m1 0h1m1 0h2m1 0h3m2 0h1m4 0h3m1 0h4m1 0h1m2 0h3m1 0h1m4 0h1m1 0h5m1 0h4m1 0h1m-99 1h1m1 0h1m2 0h1m1 0h1m3 0h1m1 0h1m3 0h1m1 0h1m1 0h6m2 0h3m2 0h1m1 0h1m1 0h1m1 0h1m5 0h5m2 0h1m3 0h2m1 0h1m2 0h1m3 0h1m1 0h2m1 0h3m2 0h1m1 0h1m2 0h5m4 0h2m3 0h2m2 0h1m-100 1h2m2 0h8m2 0h2m3 0h1m4 0h1m2 0h3m1 0h2m3 0h1m1 0h2m1 0h3m2 0h1m3 0h1m1 0h2m1 0h1m1 0h1m2 0h2m1 0h3m5 0h1m3 0h1m1 0h4m1 0h1m1 0h1m1 0h1m2 0h1m2 0h2m1 0h1m1 0h1m-99 1h2m1 0h1m3 0h1m1 0h1m2 0h1m8 0h1m1 0h1m1 0h3m1 0h1m1 0h2m3 0h1m3 0h1m2 0h1m4 0h2m2 0h2m1 0h1m4 0h2m1 0h4m2 0h3m1 0h1m3 0h3m1 0h2m1 0h2m1 0h4m3 0h2m1 0h4m-101 1h2m1 0h5m5 0h1m2 0h6m1 0h11m1 0h1m1 0h1m1 0h6m3 0h1m3 0h6m1 0h1m4 0h5m2 0h1m1 0h1m1 0h2m1 0h4m5 0h4m1 0h5m-97 1h6m1 0h4m1 0h1m1 0h1m1 0h3m3 0h1m1 0h1m1 0h1m2 0h1m5 0h4m2 0h1m1 0h1m2 0h4m8 0h1m1 0h3m4 0h1m4 0h3m2 0h1m4 0h5m2 0h1m1 0h2m2 0h1m1 0h1m-96 1h6m2 0h5m1 0h4m2 0h6m3 0h1m1 0h3m2 0h2m2 0h4m1 0h1m4 0h1m1 0h3m2 0h2m1 0h3m1 0h2m3 0h3m1 0h2m3 0h1m1 0h1m1 0h4m2 0h2m1 0h2m1 0h1m1 0h3m-101 1h3m1 0h2m1 0h1m2 0h1m2 0h1m4 0h1m2 0h2m1 0h1m5 0h2m1 0h1m2 0h1m1 0h1m3 0h2m1 0h1m2 0h2m7 0h1m3 0h1m1 0h5m2 0h1m1 0h2m3 0h2m2 0h3m1 0h1m1 0h2m6 0h1m1 0h4m-100 1h2m3 0h1m3 0h6m1 0h2m1 0h1m1 0h1m3 0h1m1 0h5m3 0h1m3 0h5m2 0h3m1 0h4m1 0h1m4 0h1m1 0h2m1 0h3m4 0h1m2 0h5m2 0h1m1 0h1m1 0h6m1 0h4m-97 1h1m7 0h13m1 0h2m4 0h1m1 0h1m2 0h2m1 0h2m4 0h1m2 0h3m1 0h1m2 0h1m1 0h1m1 0h4m1 0h1m2 0h1m1 0h1m3 0h2m1 0h1m2 0h1m1 0h1m1 0h2m1 0h3m4 0h2m2 0h1m1 0h1m1 0h2m-101 1h1m2 0h1m2 0h4m1 0h3m1 0h1m3 0h3m1 0h1m1 0h1m2 0h4m1 0h2m4 0h1m1 0h5m3 0h2m1 0h1m1 0h1m1 0h2m3 0h1m3 0h1m1 0h3m2 0h1m2 0h1m1 0h1m5 0h1m1 0h1m1 0h1m1 0h2m2 0h8m-98 1h2m2 0h2m3 0h2m1 0h8m1 0h4m2 0h1m1 0h2m1 0h1m1 0h1m3 0h1m3 0h4m8 0h1m1 0h2m3 0h3m1 0h1m1 0h1m1 0h3m2 0h3m3 0h2m3 0h1m1 0h4m1 0h1m4 0h1m-99 1h1m2 0h2m2 0h1m2 0h2m1 0h1m1 0h4m2 0h1m2 0h1m2 0h2m1 0h1m2 0h1m4 0h5m2 0h2m3 0h5m2 0h1m1 0h1m1 0h1m1 0h4m2 0h1m1 0h1m1 0h2m1 0h3m2 0h1m1 0h1m2 0h4m1 0h4m-96 1h1m1 0h1m9 0h3m5 0h7m3 0h1m1 0h5m1 0h1m3 0h1m1 0h6m2 0h1m1 0h1m2 0h1m1 0h4m1 0h1m1 0h1m1 0h1m1 0h2m1 0h1m2 0h1m1 0h1m1 0h4m1 0h2m3 0h2m4 0h1m1 0h2m-101 1h1m1 0h2m1 0h5m5 0h1m1 0h2m1 0h1m4 0h1m3 0h1m1 0h1m3 0h3m1 0h1m3 0h1m1 0h3m3 0h1m1 0h1m4 0h1m1 0h2m3 0h1m2 0h2m1 0h1m1 0h1m5 0h4m1 0h2m1 0h1m5 0h2m1 0h3m-99 1h4m5 0h1m3 0h1m1 0h1m1 0h1m1 0h6m1 0h2m3 0h1m1 0h2m1 0h1m2 0h2m1 0h2m1 0h1m1 0h2m1 0h3m4 0h4m2 0h1m1 0h3m2 0h4m1 0h1m3 0h1m6 0h1m1 0h1m1 0h1m2 0h1m1 0h1m4 0h1m-100 1h1m1 0h6m3 0h2m1 0h2m3 0h2m1 0h1m1 0h6m4 0h1m1 0h1m2 0h3m1 0h1m3 0h6m1 0h2m2 0h1m4 0h18m1 0h1m1 0h1m2 0h3m1 0h7m-95 1h1m3 0h1m2 0h1m1 0h2m1 0h1m1 0h1m1 0h1m1 0h3m1 0h1m3 0h5m1 0h3m2 0h1m1 0h1m1 0h2m1 0h1m3 0h1m1 0h2m1 0h2m1 0h3m2 0h1m1 0h1m2 0h1m3 0h1m4 0h1m2 0h1m1 0h4m1 0h1m1 0h2m3 0h2m2 0h1m-101 1h2m2 0h1m1 0h1m1 0h1m2 0h4m1 0h2m8 0h1m1 0h1m1 0h1m1 0h2m1 0h2m3 0h1m1 0h2m1 0h4m1 0h1m1 0h1m4 0h8m1 0h1m2 0h2m1 0h1m1 0h2m1 0h3m1 0h1m1 0h1m3 0h1m2 0h1m1 0h1m1 0h1m1 0h1m1 0h1m-99 1h1m2 0h2m3 0h1m1 0h2m1 0h1m1 0h1m3 0h1m5 0h2m3 0h4m2 0h3m2 0h3m1 0h4m3 0h2m2 0h1m1 0h1m4 0h1m1 0h1m4 0h1m3 0h2m1 0h3m1 0h4m1 0h3m1 0h3m3 0h5m-101 1h1m2 0h8m1 0h1m3 0h6m4 0h7m7 0h1m1 0h3m2 0h10m3 0h1m2 0h18m2 0h1m1 0h1m2 0h1m1 0h7m1 0h1m-97 1h3m3 0h3m1 0h3m2 0h1m1 0h1m2 0h10m1 0h7m1 0h2m2 0h2m1 0h1m2 0h1m3 0h1m1 0h3m1 0h2m4 0h1m2 0h1m2 0h1m3 0h1m3 0h2m1 0h1m1 0h2m1 0h1m4 0h1m1 0h1m2 0h2m-101 1h1m3 0h1m1 0h2m1 0h4m2 0h3m5 0h2m1 0h1m5 0h1m2 0h1m3 0h3m1 0h3m3 0h2m1 0h5m1 0h1m2 0h1m3 0h2m4 0h2m1 0h5m1 0h3m1 0h1m1 0h1m1 0h3m2 0h1m2 0h3m1 0h1m-100 1h1m2 0h1m3 0h6m2 0h2m4 0h2m1 0h2m1 0h1m5 0h4m2 0h1m2 0h1m1 0h1m2 0h5m2 0h1m1 0h3m1 0h6m1 0h2m1 0h1m1 0h6m2 0h1m8 0h1m3 0h1m1 0h2m1 0h2m-101 1h2m2 0h1m1 0h1m1 0h1m1 0h1m1 0h2m1 0h3m2 0h2m8 0h1m1 0h2m1 0h1m1 0h1m1 0h5m1 0h1m3 0h1m2 0h5m1 0h1m2 0h1m2 0h3m1 0h2m3 0h1m2 0h5m2 0h1m1 0h1m1 0h6m2 0h1m1 0h2m-99 1h2m8 0h1m1 0h2m4 0h1m3 0h4m2 0h4m2 0h1m1 0h3m7 0h2m1 0h1m2 0h1m2 0h1m1 0h1m1 0h2m1 0h2m3 0h1m2 0h2m1 0h1m1 0h1m3 0h1m2 0h1m1 0h3m7 0h1m1 0h1m2 0h2m-101 1h2m1 0h1m1 0h3m1 0h1m1 0h1m1 0h1m1 0h1m1 0h2m2 0h3m2 0h2m4 0h2m1 0h1m2 0h1m2 0h1m1 0h1m1 0h1m2 0h3m3 0h3m3 0h1m2 0h2m2 0h2m1 0h5m2 0h1m3 0h1m1 0h1m4 0h1m1 0h2m1 0h1m1 0h1m1 0h3m-100 1h1m1 0h4m2 0h2m1 0h4m1 0h5m2 0h2m2 0h4m1 0h3m2 0h1m10 0h1m2 0h3m3 0h1m3 0h1m1 0h1m3 0h1m2 0h1m4 0h1m6 0h1m1 0h1m4 0h4m1 0h4m2 0h1m-97 1h1m1 0h4m1 0h2m1 0h1m5 0h1m2 0h1m6 0h3m2 0h1m3 0h7m1 0h1m1 0h1m1 0h4m6 0h1m1 0h7m2 0h1m2 0h4m1 0h2m6 0h7m2 0h1m-94 1h2m4 0h2m4 0h2m1 0h1m1 0h2m1 0h5m1 0h2m1 0h6m2 0h1m1 0h1m3 0h3m1 0h2m2 0h2m1 0h5m2 0h1m4 0h2m1 0h1m3 0h1m1 0h1m2 0h5m2 0h1m3 0h1m1 0h2m2 0h2m-99 1h1m1 0h3m1 0h1m2 0h3m2 0h2m1 0h1m3 0h1m5 0h1m3 0h2m1 0h2m3 0h2m7 0h1m2 0h2m1 0h2m1 0h1m1 0h3m1 0h2m1 0h2m1 0h5m2 0h1m2 0h1m1 0h1m3 0h3m6 0h4m-97 1h3m3 0h2m1 0h3m3 0h1m2 0h1m2 0h4m2 0h2m1 0h5m1 0h1m2 0h2m3 0h1m2 0h1m3 0h3m1 0h3m1 0h6m2 0h1m4 0h5m1 0h1m2 0h2m6 0h6m2 0h1m-96 1h3m2 0h3m1 0h2m1 0h3m1 0h1m5 0h2m1 0h1m1 0h1m2 0h1m5 0h4m4 0h1m3 0h4m2 0h1m1 0h4m1 0h4m2 0h9m2 0h1m1 0h1m2 0h5m1 0h1m-95 1h1m3 0h2m5 0h2m1 0h2m3 0h2m1 0h10m2 0h6m1 0h1m1 0h1m2 0h4m2 0h1m5 0h3m4 0h1m1 0h1m2 0h2m1 0h1m8 0h1m1 0h3m5 0h6m2 0h1m-101 1h1m1 0h3m1 0h1m1 0h1m1 0h1m5 0h1m1 0h2m1 0h1m2 0h1m1 0h1m5 0h1m1 0h4m7 0h1m3 0h2m6 0h1m2 0h1m1 0h4m1 0h2m3 0h3m1 0h1m1 0h1m1 0h3m1 0h1m1 0h1m1 0h1m1 0h2m4 0h1m1 0h1m-99 1h1m1 0h2m1 0h1m2 0h4m4 0h2m1 0h2m1 0h2m3 0h1m1 0h1m1 0h1m1 0h2m1 0h4m1 0h2m1 0h1m2 0h1m3 0h2m1 0h1m1 0h3m4 0h2m1 0h2m6 0h2m1 0h1m2 0h2m1 0h1m5 0h2m1 0h1m1 0h3m1 0h1m1 0h1m-101 1h1m2 0h1m1 0h2m1 0h2m1 0h2m2 0h1m1 0h2m5 0h1m1 0h1m4 0h2m1 0h2m4 0h3m1 0h2m4 0h1m1 0h3m1 0h1m2 0h1m1 0h1m2 0h1m1 0h1m1 0h4m1 0h1m2 0h5m4 0h1m2 0h1m1 0h6m1 0h1m1 0h1m-100 1h1m2 0h1m3 0h2m2 0h1m2 0h2m4 0h1m1 0h2m1 0h1m1 0h3m1 0h1m1 0h1m2 0h3m4 0h1m2 0h2m1 0h1m1 0h2m2 0h1m2 0h1m1 0h3m2 0h1m1 0h1m5 0h1m3 0h1m1 0h1m2 0h3m1 0h2m1 0h1m2 0h1m2 0h3m-98 1h1m1 0h7m1 0h1m1 0h3m4 0h3m3 0h10m1 0h1m1 0h3m1 0h2m4 0h5m2 0h3m2 0h1m1 0h2m2 0h1m3 0h5m2 0h3m1 0h3m5 0h2m1 0h5m1 0h2m-99 1h4m3 0h2m1 0h5m2 0h1m1 0h1m2 0h1m2 0h1m3 0h2m1 0h4m4 0h1m2 0h2m1 0h2m3 0h1m1 0h2m2 0h3m2 0h2m2 0h1m1 0h2m3 0h2m6 0h4m1 0h2m3 0h1m3 0h1m3 0h1m-97 1h1m1 0h1m1 0h1m2 0h1m3 0h3m2 0h2m1 0h1m2 0h1m1 0h1m1 0h3m2 0h3m1 0h4m1 0h1m3 0h1m1 0h1m1 0h1m1 0h4m1 0h1m3 0h2m1 0h1m1 0h3m1 0h1m1 0h7m2 0h1m1 0h1m1 0h4m1 0h1m1 0h1m1 0h1m-97 1h1m2 0h2m3 0h2m1 0h1m2 0h1m1 0h2m1 0h1m3 0h2m1 0h1m3 0h2m2 0h1m1 0h1m1 0h1m2 0h1m1 0h1m1 0h2m1 0h1m3 0h2m4 0h5m2 0h1m1 0h1m2 0h1m3 0h1m4 0h1m1 0h2m1 0h3m5 0h1m3 0h1m2 0h1m-99 1h1m1 0h8m3 0h2m2 0h1m2 0h3m1 0h15m1 0h6m1 0h5m2 0h6m5 0h1m3 0h5m1 0h1m1 0h2m5 0h1m1 0h3m1 0h9m-100 1h3m1 0h1m2 0h3m2 0h1m2 0h2m2 0h6m5 0h2m1 0h2m1 0h1m1 0h1m3 0h2m2 0h2m2 0h1m3 0h2m1 0h1m2 0h2m3 0h1m1 0h1m1 0h1m1 0h4m3 0h1m1 0h4m3 0h2m2 0h1m4 0h2m2 0h1m-101 1h1m2 0h1m2 0h1m2 0h3m2 0h1m3 0h1m6 0h1m5 0h2m2 0h1m1 0h6m1 0h1m3 0h3m1 0h1m1 0h3m4 0h1m2 0h5m1 0h1m1 0h1m3 0h3m1 0h2m1 0h1m1 0h1m1 0h4m1 0h4m-95 1h2m2 0h1m2 0h1m1 0h1m1 0h2m2 0h1m2 0h1m2 0h3m2 0h2m4 0h4m6 0h1m1 0h3m2 0h4m1 0h1m2 0h5m2 0h1m1 0h1m1 0h1m4 0h1m4 0h1m2 0h3m1 0h1m2 0h1m2 0h4m1 0h1m-98 1h2m1 0h1m1 0h2m1 0h3m2 0h1m1 0h2m1 0h2m5 0h1m2 0h3m2 0h1m1 0h1m2 0h2m3 0h1m2 0h1m1 0h3m1 0h1m1 0h2m1 0h4m1 0h3m5 0h2m1 0h1m1 0h2m2 0h2m6 0h6m1 0h3m1 0h2m-99 1h1m1 0h2m4 0h1m1 0h1m2 0h3m2 0h4m1 0h2m1 0h1m6 0h1m5 0h1m1 0h1m2 0h2m6 0h2m3 0h3m4 0h2m1 0h1m2 0h2m1 0h3m3 0h4m1 0h1m1 0h5m3 0h4m1 0h1m-100 1h1m1 0h1m1 0h2m3 0h1m1 0h2m2 0h1m1 0h1m1 0h1m2 0h1m1 0h2m2 0h3m1 0h1m1 0h1m1 0h1m2 0h1m1 0h1m1 0h1m2 0h3m2 0h1m1 0h1m1 0h1m2 0h1m4 0h5m1 0h4m2 0h1m1 0h1m1 0h1m2 0h1m4 0h4m1 0h3m2 0h1m-97 1h4m2 0h1m2 0h4m1 0h1m2 0h1m1 0h4m1 0h1m3 0h1m3 0h3m1 0h1m2 0h1m1 0h1m1 0h3m1 0h1m1 0h1m1 0h3m2 0h5m6 0h1m3 0h3m1 0h1m1 0h1m2 0h1m1 0h4m4 0h1m1 0h2m3 0h2m-101 1h2m1 0h4m1 0h1m1 0h1m1 0h1m1 0h1m1 0h2m1 0h1m3 0h2m1 0h1m1 0h1m1 0h2m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h2m2 0h3m2 0h3m12 0h1m2 0h2m1 0h1m1 0h1m2 0h1m6 0h3m3 0h3m1 0h4m-99 1h2m10 0h1m1 0h3m1 0h3m3 0h2m3 0h1m4 0h1m3 0h2m5 0h1m4 0h1m2 0h1m1 0h2m5 0h1m3 0h1m1 0h1m2 0h4m1 0h1m3 0h2m7 0h3m1 0h1m1 0h3m1 0h2m-101 1h2m2 0h3m2 0h9m2 0h1m4 0h2m2 0h5m1 0h1m3 0h3m1 0h2m2 0h2m2 0h4m1 0h2m1 0h3m2 0h5m1 0h2m2 0h3m1 0h3m6 0h4m3 0h1m1 0h1m-97 1h3m2 0h1m4 0h3m1 0h2m1 0h2m1 0h1m1 0h4m3 0h3m2 0h5m3 0h1m3 0h2m7 0h1m2 0h1m1 0h3m6 0h4m1 0h1m2 0h1m1 0h1m1 0h6m5 0h1m1 0h2m1 0h1m1 0h1m-100 1h1m1 0h2m2 0h7m2 0h4m2 0h1m2 0h1m1 0h2m2 0h2m1 0h1m3 0h1m2 0h1m3 0h1m2 0h2m3 0h2m1 0h3m1 0h3m2 0h3m2 0h3m1 0h1m1 0h1m1 0h2m7 0h2m1 0h4m2 0h2m1 0h2m-99 1h1m3 0h1m8 0h2m1 0h1m1 0h1m2 0h1m2 0h1m2 0h2m4 0h1m4 0h3m3 0h2m1 0h4m2 0h1m5 0h1m5 0h2m4 0h3m3 0h1m1 0h1m1 0h4m1 0h1m5 0h1m2 0h2m1 0h2m-101 1h1m1 0h3m1 0h1m1 0h2m1 0h1m1 0h1m5 0h1m3 0h1m2 0h3m3 0h1m7 0h1m1 0h1m4 0h1m5 0h2m1 0h2m1 0h1m1 0h1m2 0h5m1 0h3m3 0h1m1 0h3m4 0h1m1 0h4m3 0h1m1 0h2m-98 1h1m2 0h1m1 0h1m2 0h1m1 0h1m1 0h2m1 0h1m1 0h6m1 0h1m3 0h1m2 0h1m2 0h5m2 0h1m1 0h2m1 0h1m4 0h1m3 0h1m3 0h4m2 0h1m1 0h1m1 0h1m1 0h3m3 0h1m1 0h1m2 0h3m1 0h1m2 0h1m1 0h1m1 0h1m1 0h1m1 0h1m2 0h1m-101 1h1m3 0h1m1 0h1m3 0h1m2 0h6m1 0h1m1 0h1m1 0h1m3 0h5m1 0h1m2 0h1m4 0h1m1 0h1m1 0h2m5 0h1m1 0h1m1 0h1m1 0h2m2 0h4m1 0h1m4 0h1m6 0h1m3 0h2m1 0h1m2 0h5m1 0h1m1 0h2m-100 1h2m1 0h2m2 0h1m1 0h1m2 0h3m3 0h1m1 0h1m4 0h1m1 0h1m1 0h1m2 0h1m3 0h1m1 0h3m2 0h5m1 0h3m3 0h1m2 0h1m2 0h1m3 0h1m1 0h2m2 0h2m1 0h1m2 0h5m3 0h2m3 0h1m2 0h1m1 0h2m3 0h1m-101 1h1m1 0h8m4 0h1m3 0h1m1 0h1m4 0h6m1 0h1m2 0h1m1 0h1m2 0h5m1 0h10m1 0h1m1 0h1m4 0h1m1 0h1m1 0h1m1 0h12m6 0h11m-98 1h1m2 0h1m3 0h1m1 0h1m1 0h2m1 0h1m1 0h2m3 0h5m3 0h2m2 0h1m1 0h3m6 0h1m2 0h1m3 0h1m5 0h1m1 0h3m2 0h1m1 0h1m1 0h2m3 0h1m4 0h1m2 0h6m3 0h2m3 0h1m3 0h1m-100 1h1m1 0h2m1 0h1m1 0h1m1 0h1m1 0h2m3 0h1m1 0h1m3 0h2m1 0h1m1 0h1m1 0h1m2 0h1m1 0h1m1 0h1m2 0h3m1 0h5m1 0h1m1 0h4m1 0h1m2 0h1m2 0h5m1 0h2m1 0h1m1 0h6m1 0h2m1 0h1m1 0h2m1 0h1m1 0h2m1 0h1m1 0h3m-97 1h1m1 0h1m3 0h2m4 0h1m1 0h4m1 0h1m3 0h2m3 0h1m3 0h1m2 0h2m8 0h2m3 0h2m4 0h4m1 0h1m3 0h1m1 0h2m3 0h1m2 0h3m3 0h2m1 0h1m2 0h1m2 0h1m3 0h2m1 0h2m-101 1h1m3 0h5m4 0h1m1 0h1m2 0h1m6 0h8m2 0h1m3 0h1m1 0h2m1 0h1m3 0h5m1 0h3m2 0h1m3 0h4m1 0h1m1 0h5m1 0h5m4 0h1m1 0h2m1 0h7m-97 1h1m1 0h1m1 0h2m2 0h2m1 0h2m1 0h2m3 0h6m3 0h4m1 0h6m1 0h1m2 0h1m2 0h1m2 0h1m3 0h1m3 0h5m5 0h1m1 0h2m1 0h1m2 0h1m1 0h1m1 0h1m2 0h3m1 0h1m2 0h1m1 0h2m1 0h1m2 0h1m-98 1h1m2 0h6m1 0h2m2 0h1m5 0h1m3 0h3m3 0h1m2 0h1m5 0h4m1 0h2m1 0h5m1 0h5m3 0h1m2 0h3m3 0h1m3 0h1m2 0h2m1 0h2m1 0h1m1 0h2m1 0h3m1 0h2m1 0h1m1 0h4m-100 1h1m1 0h1m3 0h1m3 0h1m4 0h2m1 0h1m1 0h2m1 0h1m3 0h3m1 0h1m2 0h4m1 0h2m1 0h1m1 0h2m1 0h2m1 0h2m5 0h2m5 0h1m1 0h3m1 0h1m1 0h1m1 0h1m1 0h1m2 0h2m3 0h1m1 0h1m4 0h1m1 0h1m1 0h2m2 0h1m-101 1h5m1 0h1m3 0h1m1 0h3m2 0h1m1 0h2m2 0h4m5 0h2m3 0h1m2 0h1m1 0h4m1 0h1m2 0h1m2 0h4m7 0h7m1 0h1m1 0h1m1 0h3m1 0h1m7 0h3m4 0h1m1 0h2m-98 1h3m3 0h2m2 0h2m1 0h1m3 0h5m1 0h1m1 0h6m3 0h2m1 0h1m2 0h1m1 0h1m2 0h2m1 0h1m3 0h1m1 0h1m2 0h6m5 0h1m1 0h1m1 0h1m3 0h1m1 0h1m2 0h5m4 0h2m1 0h1m1 0h2m1 0h2m-100 1h1m2 0h1m1 0h1m1 0h1m1 0h2m2 0h1m1 0h2m1 0h2m1 0h4m3 0h5m2 0h2m1 0h2m1 0h6m1 0h2m2 0h3m1 0h2m2 0h1m1 0h1m1 0h3m2 0h3m2 0h1m1 0h3m1 0h1m1 0h2m1 0h1m2 0h2m1 0h1m2 0h1m2 0h1m-99 1h1m1 0h3m3 0h1m3 0h5m4 0h2m1 0h3m1 0h1m1 0h1m3 0h4m3 0h1m1 0h1m1 0h2m1 0h2m2 0h1m2 0h1m1 0h1m2 0h3m3 0h1m1 0h1m2 0h1m1 0h1m1 0h2m1 0h2m5 0h1m1 0h1m1 0h1m1 0h2m2 0h3m2 0h1m-100 1h1m4 0h1m1 0h2m2 0h1m2 0h2m1 0h2m2 0h2m5 0h1m1 0h3m2 0h1m2 0h2m1 0h1m1 0h2m2 0h4m1 0h4m6 0h4m1 0h2m1 0h2m1 0h1m1 0h1m1 0h3m4 0h1m2 0h3m1 0h1m3 0h1m1 0h2m-99 1h4m2 0h5m1 0h1m2 0h1m3 0h2m1 0h2m1 0h3m1 0h2m2 0h2m1 0h2m2 0h1m1 0h1m2 0h1m1 0h2m1 0h1m1 0h1m3 0h6m2 0h1m1 0h1m1 0h2m1 0h1m4 0h1m3 0h4m1 0h1m2 0h1m1 0h5m1 0h1m2 0h1m-97 1h1m1 0h10m1 0h2m4 0h4m2 0h1m1 0h3m7 0h1m2 0h1m2 0h1m2 0h5m1 0h1m2 0h2m1 0h1m1 0h1m1 0h1m3 0h1m3 0h3m1 0h4m1 0h2m1 0h2m1 0h2m1 0h2m1 0h1m2 0h1m-99 1h2m1 0h1m3 0h1m4 0h1m4 0h1m1 0h1m2 0h2m1 0h1m2 0h1m1 0h1m4 0h1m1 0h1m1 0h4m3 0h1m2 0h1m1 0h5m2 0h3m5 0h1m3 0h1m4 0h5m1 0h1m1 0h9m1 0h1m1 0h4m1 0h1m-100 1h2m1 0h5m7 0h1m1 0h1m2 0h1m1 0h1m1 0h2m2 0h1m1 0h2m6 0h7m4 0h1m2 0h4m2 0h1m1 0h1m2 0h1m1 0h4m1 0h4m1 0h3m1 0h1m4 0h1m2 0h3m1 0h2m2 0h1m-96 1h4m6 0h2m2 0h2m3 0h1m1 0h1m1 0h2m4 0h2m2 0h4m3 0h1m1 0h1m2 0h2m1 0h2m2 0h1m1 0h1m2 0h5m2 0h1m1 0h1m1 0h4m6 0h1m1 0h4m1 0h1m4 0h2m1 0h1m-95 1h1m1 0h1m2 0h2m1 0h2m2 0h4m2 0h1m3 0h1m1 0h1m1 0h5m1 0h3m1 0h2m3 0h4m2 0h3m1 0h3m1 0h2m2 0h1m2 0h2m1 0h2m1 0h1m1 0h5m5 0h3m1 0h2m1 0h3m4 0h1m2 0h3m-100 1h1m2 0h1m4 0h2m1 0h1m2 0h2m4 0h2m3 0h1m2 0h1m1 0h1m4 0h3m3 0h1m1 0h1m1 0h2m4 0h2m2 0h1m1 0h2m1 0h1m2 0h2m2 0h1m1 0h3m1 0h1m3 0h2m1 0h5m7 0h5m2 0h2m-101 1h1m2 0h2m1 0h2m1 0h1m1 0h3m1 0h1m4 0h2m3 0h1m1 0h1m1 0h2m6 0h1m2 0h3m1 0h1m2 0h4m2 0h1m2 0h1m7 0h1m1 0h4m2 0h5m1 0h3m2 0h1m1 0h1m1 0h4m1 0h1m2 0h1m2 0h1m-99 1h1m1 0h2m1 0h1m2 0h1m3 0h1m1 0h7m1 0h3m2 0h1m1 0h1m1 0h2m1 0h3m1 0h2m1 0h1m1 0h1m1 0h2m4 0h2m1 0h2m1 0h7m1 0h1m3 0h1m3 0h1m3 0h1m1 0h1m2 0h5m2 0h1m1 0h1m1 0h5m-94 1h1m1 0h1m1 0h1m1 0h1m1 0h1m2 0h2m1 0h2m6 0h5m1 0h1m3 0h1m3 0h1m1 0h2m1 0h1m1 0h8m1 0h1m3 0h2m1 0h2m1 0h2m2 0h7m1 0h1m2 0h2m1 0h2m2 0h1m1 0h1m1 0h8m-92 1h1m1 0h1m1 0h1m1 0h2m1 0h4m1 0h2m1 0h2m3 0h6m5 0h2m1 0h2m2 0h1m3 0h1m5 0h1m1 0h7m3 0h1m3 0h2m4 0h2m7 0h1m2 0h1m3 0h1m1 0h1m1 0h1m-101 1h7m1 0h2m2 0h1m3 0h1m2 0h1m5 0h2m1 0h1m1 0h1m1 0h2m1 0h1m1 0h1m1 0h2m1 0h3m3 0h1m1 0h1m1 0h5m3 0h2m2 0h1m1 0h1m1 0h3m1 0h1m1 0h5m1 0h1m2 0h1m1 0h1m2 0h3m1 0h1m1 0h1m1 0h1m2 0h1m-100 1h1m5 0h1m2 0h3m3 0h1m1 0h2m2 0h6m3 0h2m2 0h5m2 0h3m1 0h2m1 0h1m3 0h2m4 0h2m2 0h1m2 0h1m1 0h1m1 0h2m3 0h1m2 0h1m1 0h1m1 0h2m1 0h1m1 0h1m5 0h1m3 0h2m-98 1h1m1 0h3m1 0h1m1 0h3m2 0h1m2 0h3m2 0h1m1 0h2m1 0h5m1 0h2m4 0h1m1 0h1m2 0h1m1 0h1m1 0h6m2 0h2m1 0h1m5 0h1m5 0h7m1 0h1m2 0h2m7 0h1m1 0h8m-100 1h1m1 0h3m1 0h1m1 0h1m3 0h4m2 0h3m4 0h1m4 0h2m2 0h1m1 0h1m2 0h1m1 0h3m4 0h2m6 0h4m1 0h2m3 0h4m4 0h2m2 0h1m4 0h1m1 0h1m1 0h1m1 0h1m2 0h3m4 0h1m-100 1h1m1 0h3m1 0h1m1 0h4m5 0h2m2 0h1m6 0h3m1 0h1m2 0h1m1 0h1m2 0h1m1 0h2m1 0h1m1 0h1m4 0h5m1 0h2m1 0h1m2 0h1m1 0h1m1 0h1m2 0h1m1 0h1m1 0h4m1 0h2m1 0h1m1 0h1m2 0h4m1 0h1m1 0h3m1 0h1m-100 1h1m5 0h1m1 0h2m1 0h2m2 0h2m3 0h1m2 0h4m4 0h1m2 0h1m1 0h1m1 0h1m2 0h1m4 0h1m1 0h2m1 0h1m3 0h1m1 0h1m2 0h1m1 0h1m2 0h1m1 0h1m2 0h5m2 0h1m1 0h1m2 0h1m1 0h3m8 0h3m1 0h1m-100 1h7m1 0h4m1 0h1m4 0h1m2 0h1m1 0h1m1 0h1m1 0h1m1 0h2m4 0h2m1 0h1m2 0h3m1 0h1m1 0h3m3 0h1m5 0h3m1 0h1m7 0h1m3 0h2m4 0h1m2 0h2m1 0h2m2 0h1m1 0h2m2 0h2"/></svg>
    </div>
    <div class="oc" id="oc" hidden data-dh='{"pubkey":"__DH_PUBKEY__","relays":__DH_RELAYS__,"js":"__DH_JS__"}'>
      <p>From 10,000 sat. A fresh address for every tip, valid for one hour, in an offline wallet, from <a href="https://deadhop.run" rel="noopener noreferrer">deadhop payments</a> on the same node. Your browser solves a short proof of work first, against spam.</p>
      <p id="ocform"><input id="ocamt" type="number" min="10000" max="10000000" step="1000" value="21000" inputmode="numeric" aria-label="Amount in sat">sat<button class="go" id="ocgo" type="button">Get an address</button></p>
      <p class="fine" id="ocst" aria-live="polite"></p>
      <div id="ocinv" hidden>
        <div><pre id="ocaddr"></pre><p class="fine" id="ocexp"></p></div>
        <a id="ocqr" aria-label="Open in wallet"><svg id="ocsvg" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="QR code of the address"><path id="ocpath" fill="#050d17"/></svg></a>
      </div>
    </div>
  </section>

  <p class="fine">Defined 2026-12-19 (day 6559) at <a href="/">ruxit.tech</a>. The look is a fan homage to the starship displays of Star Trek and is not affiliated with or endorsed by its rights holders; the Captain's log quotes are short, credited excerpts from the series with the stardate of their episode, one per day, some of them suggested by readers. Swatch and .beat are trademarks of Swatch Ltd.; Satdate only borrows the public time scale. The clock and the warp field behind this page run as WebAssembly, written in C and compiled with <a href="https://rysana.com/ftlc" rel="noopener noreferrer">FTLC, the Faster Than Light Compiler</a> by Rysana.</p>
</div>
<script>
(function(){
  var G=14247; // 2009-01-03 as days since 1970-01-01
  function p3(n){return String(n).padStart(3,"0")}
  function $(i){return document.getElementById(i)}
  var day=-1, X=null;
  function tick(){
    var t=Date.now()+3600000, D=X?X.sd_day(Date.now()):Math.floor(t/86400000)-G, B=X?X.sd_beat(Date.now()):Math.floor((t%86400000)/86400);
    $("lt").innerHTML=D+"<span>@</span>"+p3(B);
    $("dec").textContent=D+"."+p3(B);
    $("sd").textContent=D; $("sb").textContent=p3(B);
    $("g").style.setProperty("--p",(B/10).toFixed(1));
    if($("sdt")){
      if(day<0)day=D;
      else if(D!==day){day=D;try{var Q=JSON.parse($("log").dataset.q),n=Q.quotes.length,f=(Q.fixed||{})[String(D)],
        x=Q.quotes[f!==undefined?f:((Q.anchor_index+D-Q.anchor_day)%n+n)%n];
        $("lq").textContent=x.q;$("sdt").textContent=x.sd;$("lc").textContent="";
        var w=document.createElement("b");w.textContent=x.who;$("lc").appendChild(w);$("lc").appendChild(document.createTextNode(x.src));
        var by=$("lby");by.textContent="";by.hidden=!x.by;
        if(x.by&&/^npub1[02-9ac-hj-np-z]{58}$/.test(x.by.npub)){var a=document.createElement("a");a.href="https://njump.me/"+x.by.npub;a.rel="noopener noreferrer";a.textContent=x.by.name;by.appendChild(document.createTextNode("Contributed by "));by.appendChild(a)}}catch(e){}}}
  }
  var tb=document.querySelectorAll(".pick .go");
  for(var k=0;k<tb.length;k++)tb[k].addEventListener("click",function(){
    for(var j=0;j<tb.length;j++){var on=tb[j]===this&&tb[j].getAttribute("aria-expanded")!=="true";tb[j].setAttribute("aria-expanded",on?"true":"false");$(tb[j].dataset.tip).hidden=!on}
  });
  var oc=$("oc");
  if(oc)$("ocgo").addEventListener("click",function(){
    var DH=JSON.parse(oc.dataset.dh),a=Math.floor(Number($("ocamt").value));
    if(!(a>=10000&&a<=10000000)){$("ocst").textContent="Please enter 10,000 to 10,000,000 sat.";return}
    $("ocgo").disabled=true;$("ocst").textContent="Loading…";
    import(DH.js).then(function(m){
      var co=m.createCheckout(m.createDeadhop({serverPubkey:DH.pubkey,relays:DH.relays}),{});
      co.subscribe(function(st){
        if(st.phase==="challenge"){co.work();return}
        if(st.phase==="working"){$("ocst").textContent="Spam check: your device is doing some work first ("+Math.round((st.workProgress||0)*100)+" %).";return}
        if(!st.invoice){$("ocst").textContent=m.progressMessage(st)||(st.error&&st.error.message)||"";if(st.phase==="error")$("ocgo").disabled=false;return}
        var v=m.invoiceView(st.invoice,st.now);
        $("ocform").hidden=true;$("ocinv").hidden=false;
        $("ocst").textContent=v.statusLabel;$("ocaddr").textContent=v.address;$("ocexp").textContent=v.expiry;
        $("ocqr").setAttribute("href",v.bip21);
        if(v.qr){$("ocsvg").setAttribute("viewBox","0 0 "+v.qr.size+" "+v.qr.size);$("ocpath").setAttribute("d",v.qr.path)}
      });
      co.create({amount_sat:a,memo:"Satdate tip"});
    }).catch(function(e){$("ocst").textContent="Could not start: "+e.message;$("ocgo").disabled=false});
  });
  tick();setInterval(tick,1000);
  // Warp field: satdate.wasm (C, compiled with FTLC) computes the clock and every star; this only draws.
  try{
    var bin=atob($("wfm").dataset.w),u8=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);
    var stub=new Proxy({},{get:function(){return function(){return 0}}});
    WebAssembly.instantiate(u8,{wasi_snapshot_preview1:stub}).then(function(r){
      X=r.instance.exports;tick();
      var cv=$("warp"),cx=cv.getContext("2d"),dpr=Math.min(window.devicePixelRatio||1,2),W=0,H=0,
        n=matchMedia("(max-width:780px)").matches?360:640,buf=new Float32Array(X.memory.buffer,Number(X.wf_init(n,(Date.now()&0xffffff)|1)),n*6),
        still=matchMedia("(prefers-reduced-motion:reduce)").matches,last=0;
      function size(){W=innerWidth;H=innerHeight;cv.width=W*dpr;cv.height=H*dpr;cx.setTransform(dpr,0,0,dpr,0,0)}
      size();addEventListener("resize",size);
      function frame(ts){
        var dt=last?(ts-last)/1000:0;last=ts;
        var k=X.wf_step(still?0:dt,W,H);
        if(buf.buffer!==X.memory.buffer)buf=new Float32Array(X.memory.buffer,buf.byteOffset,n*6);
        cx.clearRect(0,0,W,H);
        if(k>0.01){var g=cx.createRadialGradient(W/2,H*.42,0,W/2,H*.42,Math.max(W,H)*.6);
          g.addColorStop(0,"rgba(95,214,255,"+(k*.10).toFixed(3)+")");g.addColorStop(1,"rgba(95,214,255,0)");cx.fillStyle=g;cx.fillRect(0,0,W,H)}
        cx.lineCap="round";
        for(var i=0;i<n;i++){var o=i*6,b=buf[o+4];if(b<.02)continue;
          cx.strokeStyle=buf[o+5]>.88?"rgba(255,170,100,"+b.toFixed(3)+")":"rgba(215,240,255,"+b.toFixed(3)+")";
          cx.lineWidth=.7+b*2.1;cx.beginPath();cx.moveTo(buf[o+2],buf[o+3]);cx.lineTo(buf[o],buf[o+1]);cx.stroke()}
        if(!still)requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame);
    }).catch(function(){});
  }catch(e){}
})();
</script>
</body>
</html>`;

// ---------- Satdate preview image (og:image), drawn without libraries ----------
// Squared stroke font on a 4×6 grid; polylines in grid units.
const LT_GLYPHS = {
  "0": [[[0,0],[4,0],[4,6],[0,6],[0,0]]], "1": [[[1.2,1.2],[2.6,0],[2.6,6]]],
  "2": [[[0,0],[4,0],[4,3],[0,3],[0,6],[4,6]]], "3": [[[0,0],[4,0],[4,6],[0,6]],[[1,3],[4,3]]],
  "4": [[[0,0],[0,3.4],[4,3.4]],[[3.2,0],[3.2,6]]], "5": [[[4,0],[0,0],[0,3],[4,3],[4,6],[0,6]]],
  "6": [[[4,0],[0,0],[0,6],[4,6],[4,3],[0,3]]], "7": [[[0,0],[4,0],[4,6]]],
  "8": [[[0,0],[4,0],[4,6],[0,6],[0,0]],[[0,3],[4,3]]], "9": [[[4,3],[0,3],[0,0],[4,0],[4,6],[0,6]]],
  "@": [[[2.9,4.1],[2.9,1.9],[1.2,1.9],[1.2,4.1],[4,4.1],[4,0],[0,0],[0,6],[4,6]]],
  ".": [[[2,6],[2,6]]], ":": [[[2,1.8],[2,1.8]],[[2,5],[2,5]]], "-": [[[1,3],[3,3]]], "/": [[[4,0],[0,6]]], "'": [[[2,0],[2,1.4]]],
  "A": [[[0,6],[0,0],[4,0],[4,6]],[[0,3],[4,3]]], "B": [[[0,0],[0,6],[4,6],[4,3],[0,3]],[[0,0],[3,0],[3,3]]],
  "C": [[[4,0],[0,0],[0,6],[4,6]]], "D": [[[0,0],[3,0],[4,1],[4,5],[3,6],[0,6],[0,0]]],
  "E": [[[4,0],[0,0],[0,6],[4,6]],[[0,3],[3,3]]], "F": [[[4,0],[0,0],[0,6]],[[0,3],[3,3]]],
  "G": [[[4,0],[0,0],[0,6],[4,6],[4,3],[2,3]]], "H": [[[0,0],[0,6]],[[4,0],[4,6]],[[0,3],[4,3]]],
  "I": [[[2,0],[2,6]],[[1,0],[3,0]],[[1,6],[3,6]]], "K": [[[0,0],[0,6]],[[4,0],[0,3.4]],[[1.6,2.6],[4,6]]],
  "L": [[[0,0],[0,6],[4,6]]], "M": [[[0,6],[0,0],[2,3],[4,0],[4,6]]], "N": [[[0,6],[0,0],[4,6],[4,0]]],
  "O": [[[0,0],[4,0],[4,6],[0,6],[0,0]]], "P": [[[0,6],[0,0],[4,0],[4,3],[0,3]]],
  "R": [[[0,6],[0,0],[4,0],[4,3],[0,3]],[[2,3],[4,6]]], "S": [[[4,0],[0,0],[0,3],[4,3],[4,6],[0,6]]],
  "T": [[[0,0],[4,0]],[[2,0],[2,6]]], "U": [[[0,0],[0,6],[4,6],[4,0]]], "W": [[[0,0],[0,6],[2,3],[4,6],[4,0]]],
  "X": [[[0,0],[4,6]],[[4,0],[0,6]]], "Y": [[[0,0],[2,3],[4,0]],[[2,3],[2,6]]], " ": [],
};
const OG_W = 1200, OG_H = 630;
const OG_VERSION = 3;   // raise when the image layout changes: new image addresses, old cached images unused
// colour classes (16 brightness levels each, blended over the background)
const OG_BG = [2, 6, 12];
const OG_CLS = [OG_BG, [228, 246, 255], [95, 214, 255], [255, 155, 69], [111, 140, 163], [36, 84, 116], [14, 44, 70]];
const ICE = 1, CYAN = 2, ORANGE = 3, DIM = 4, EDGE = 5, GLOW = 6;

function ogCanvas(base) {
  const idx = base ? new Uint8Array(base.idx) : new Uint8Array(OG_W * OG_H);
  const lvl = base ? new Uint8Array(base.lvl) : new Uint8Array(OG_W * OG_H);
  function put(x, y, cls, l) {
    const i = y * OG_W + x;
    if (l > lvl[i]) { lvl[i] = l; idx[i] = cls * 16 + l; }
  }
  // one stroke segment: core radius r (anti-aliased), or a soft glow falling off to 0 at r
  function seg(ax, ay, bx, by, r, cls, max, soft) {
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - r - 1)), x1 = Math.min(OG_W - 1, Math.ceil(Math.max(ax, bx) + r + 1));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - r - 1)), y1 = Math.min(OG_H - 1, Math.ceil(Math.max(ay, by) + r + 1));
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, lim = soft ? r * r : (r + 0.5) * (r + 0.5);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      let t = L ? ((x - ax) * dx + (y - ay) * dy) / L : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = x - ax - t * dx, ey = y - ay - t * dy, d2 = ex * ex + ey * ey;
      if (d2 >= lim) continue;
      const d = Math.sqrt(d2);
      const c = soft ? (d < r ? (1 - d / r) * (1 - d / r) : 0) : r + 0.5 - d;
      if (c > 0) put(x, y, cls, Math.round(max * (c > 1 ? 1 : c)));
    }
  }
  function line(pts, r, cls, max, soft) { for (let i = 0; i + 1 < pts.length; i++) seg(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], r, cls, max, soft); }
  function textWidth(s, h, gap) { return s.length * (4 * h / 6 + gap) - gap; }
  // draw text; colorOf(ch) picks the class per character; glow = radius of a soft halo (0 = none)
  function text(s, x, y, h, gap, stroke, colorOf, glow) {
    const u = h / 6;
    for (const ch of s) {
      const cls = colorOf(ch);
      for (const p of LT_GLYPHS[ch] || []) {
        const pts = p.map(([gx, gy]) => [x + gx * u, y + gy * u]);
        if (glow) line(pts, glow, cls === ICE ? CYAN : cls, 8, true);
        line(pts, stroke, cls, 15, false);
      }
      x += 4 * u + gap;
    }
  }
  return { idx, lvl, put, line, text, textWidth };
}

// everything that never changes is drawn once per Worker instance and copied for each image
let ogBaseLayer;
const OG_CX = OG_W / 2;
function ogBase() {
  const c = ogCanvas();
  // background: blue light falling from the top, faint dot grid
  for (let y = 0; y < 260; y++) { const l = Math.round(7 * (1 - y / 260)); if (l > 0) for (let x = 0; x < OG_W; x++) { const f = 1 - Math.abs(x - OG_CX) / 900; c.put(x, y, GLOW, Math.round(l * f)); } }
  for (let y = 12; y < OG_H; y += 24) for (let x = 12; x < OG_W; x += 24) c.put(x, y, EDGE, 7);
  // glass frame with cyan corner brackets
  const L = 40, T = 40, R = OG_W - 40, Bm = OG_H - 40;
  c.line([[L, T], [R, T], [R, Bm], [L, Bm], [L, T]], 0.7, EDGE, 15, false);
  c.line([[L, T + 46], [L, T], [L + 46, T]], 2, CYAN, 15, false);
  c.line([[R - 46, Bm], [R, Bm], [R, Bm - 46]], 2, CYAN, 15, false);
  const all = (k) => () => k, mid = (s, h, g) => OG_CX - c.textWidth(s, h, g) / 2;
  // side labels (outside the centre square, so square thumbnails crop them away)
  c.text("REFERENCE", 80, 80, 14, 6, 1.1, all(DIM), 0);
  c.text("STANDARD", 80, 104, 14, 6, 1.1, all(DIM), 0);
  c.text("RUXIT", R - 40 - c.textWidth("RUXIT", 14, 6), 80, 14, 6, 1.1, all(ORANGE), 0);
  c.text(".TECH", R - 40 - c.textWidth(".TECH", 14, 6), 104, 14, 6, 1.1, all(ORANGE), 0);
  // centre column
  c.text("SATDATE", mid("SATDATE", 30, 16), 64, 30, 16, 1.4, all(ICE), 0);
  c.text("DAYS SINCE GENESIS", mid("DAYS SINCE GENESIS", 20, 10), 494, 20, 10, 1.3, all(CYAN), 0);
  c.line([[OG_CX - 250, 546], [OG_CX + 250, 546]], 2, EDGE, 15, false);
  for (const [s, y] of [["RUXIT.TECH/", 530], ["SATDATE", 552]]) c.text(s, R - 40 - c.textWidth(s, 13, 6), y, 13, 6, 1.1, all(ORANGE), 0);
  return { idx: c.idx, lvl: c.lvl };
}

function ogDraw(D, B, stamp) {
  const c = ogCanvas(ogBaseLayer ??= ogBase());
  const all = (k) => () => k, mid = (s, h, g) => OG_CX - c.textWidth(s, h, g) / 2;
  const day = String(D), beat = "@" + String(B).padStart(3, "0");
  const h = day.length > 4 ? 124 : 150, gap = Math.round(h * 0.22);
  const col = (ch) => (ch === "@" ? ORANGE : ICE);
  c.text(day, mid(day, h, gap), 124, h, gap, 4.5, col, 18);
  c.text(beat, mid(beat, h, gap), 312, h, gap, 4.5, col, 18);
  // beat of the day on a centred bar
  const x0 = OG_CX - 250, fill = x0 + 500 * B / 1000;
  c.line([[x0, 546], [fill, 546]], 9, CYAN, 4, true);
  c.line([[x0, 546], [fill, 546]], 2.2, CYAN, 15, false);
  c.line([[fill, 534], [fill, 558]], 2, ORANGE, 15, false);
  c.text(stamp.slice(0, 10), 80, 530, 13, 6, 1.1, all(DIM), 0);
  c.text(stamp.slice(11), 80, 552, 13, 6, 1.1, all(DIM), 0);
  return c.idx;
}

let crcTable;
function crc32(buf) {
  if (!crcTable) { crcTable = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; } }
  let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length), dv = new DataView(out.buffer);
  dv.setUint32(0, data.length); out.set(new TextEncoder().encode(type), 4); out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
// Minimal zlib stream: fixed Huffman codes, LZ77 matches only at distance 1 (runs) and one row up.
// Cheap in CPU for this kind of image (flat background, repeated rows).
const LEN_BASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
const LEN_EXTRA = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const DIST_BASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
const DIST_EXTRA = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
let FIXED_CODE, FIXED_LEN;
function zlibFixed(data, rowLen) {
  const out = new Uint8Array(Math.ceil(data.length * 1.2) + 64); let o = 2, acc = 0, n = 0;
  out[0] = 0x78; out[1] = 0x01;
  const bits = (v, k) => { acc |= v << n; n += k; while (n >= 8) { out[o++] = acc & 255; acc >>>= 8; n -= 8; } };
  const rev = (v, k) => { let r = 0; for (let i = 0; i < k; i++) { r = (r << 1) | (v & 1); v >>= 1; } return r; };
  if (!FIXED_CODE) {   // fixed literal/length codes, bit-reversed for LSB-first writing
    FIXED_CODE = new Uint16Array(288); FIXED_LEN = new Uint8Array(288);
    for (let v = 0; v < 288; v++) {
      const [c, k] = v < 144 ? [0x30 + v, 8] : v < 256 ? [0x190 + v - 144, 9] : v < 280 ? [v - 256, 7] : [0xc0 + v - 280, 8];
      FIXED_CODE[v] = rev(c, k); FIXED_LEN[v] = k;
    }
  }
  const sym = (v) => bits(FIXED_CODE[v], FIXED_LEN[v]);
  const lenCode = (len) => { let c = 28; while (LEN_BASE[c] > len) c--; return c; };
  const distCode = (d) => { let c = 29; while (DIST_BASE[c] > d) c--; return c; };
  bits(1, 1); bits(1, 2);   // final block, fixed Huffman
  const N = data.length;
  for (let i = 0; i < N;) {
    const max = Math.min(258, N - i);
    let best = 0, dist = 0, l = 0;
    if (i >= 1) { while (l < max && data[i + l] === data[i + l - 1]) l++; best = l; dist = 1; }
    if (i >= rowLen && best < max) { l = 0; while (l < max && data[i + l] === data[i + l - rowLen]) l++; if (l > best) { best = l; dist = rowLen; } }
    if (best >= 3) {
      const lc = lenCode(best); sym(257 + lc); if (LEN_EXTRA[lc]) bits(best - LEN_BASE[lc], LEN_EXTRA[lc]);
      const dc = distCode(dist); bits(rev(dc, 5), 5); if (DIST_EXTRA[dc]) bits(dist - DIST_BASE[dc], DIST_EXTRA[dc]);
      i += best;
    } else { sym(data[i]); i++; }
  }
  sym(256); if (n) out[o++] = acc & 255;
  let a = 1, b = 0; for (let i = 0; i < N; i++) { a = (a + data[i]) % 65521; b = (b + a) % 65521; }
  out[o++] = b >>> 8; out[o++] = b & 255; out[o++] = a >>> 8; out[o++] = a & 255;
  return out.subarray(0, o);
}
async function ogPng(D, B, stamp) {
  const idx = ogDraw(D, B, stamp);
  const raw = new Uint8Array((OG_W + 1) * OG_H);
  for (let y = 0; y < OG_H; y++) raw.set(idx.subarray(y * OG_W, (y + 1) * OG_W), y * (OG_W + 1) + 1);
  const z = zlibFixed(raw, OG_W + 1);
  const pal = new Uint8Array(OG_CLS.length * 16 * 3);
  OG_CLS.forEach((col, k) => { for (let l = 0; l < 16; l++) for (let j = 0; j < 3; j++) pal[(k * 16 + l) * 3 + j] = Math.round(OG_BG[j] + (col[j] - OG_BG[j]) * l / 15); });
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, OG_W); dv.setUint32(4, OG_H); ihdr[8] = 8; ihdr[9] = 3; // 8-bit, indexed colour
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk("IHDR", ihdr), pngChunk("PLTE", pal), pngChunk("IDAT", z), pngChunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
// current Satdate: [day, beat, "YYYY-MM-DD HH:MM BMT"]
function ltNow() {
  const t = Date.now() + 3600000, iso = new Date(t).toISOString();
  return [Math.floor(t / 86400000) - 14247, Math.floor((t % 86400000) / 86400), iso.slice(0, 10) + " " + iso.slice(11, 16) + " BMT"];
}
// BMT date/time of day D, beat B (for the footer of a pinned image)
function ltStamp(D, B) {
  const iso = new Date((D + 14247) * 86400000 + B * 86400).toISOString();
  return iso.slice(0, 10) + " " + iso.slice(11, 16) + " BMT";
}
