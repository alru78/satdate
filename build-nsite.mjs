// Build the nsite copy of ruxit.tech (profile page + Satdate) from worker.js - the repo is the only source.
// Runs the Worker locally in Node, renders "/" and "/satdate", and turns them into static files in site/:
//   - the Worker's Content-Security-Policy header becomes a <meta> tag (script hashes recomputed, frame-ancestors dropped:
//     not allowed in <meta>), so the static copy keeps the same rules
//   - links that only the Worker can answer (ledger, og.png, quotes) point to https://ruxit.tech
//   - canonical link + a note that this copy lives on Nostr
//   - today's quote comes from the live quote list (https://ruxit.tech/satdate/quotes.json)
//   - the deadhop client bundle is fetched from ruxit.tech and checked against DH_JS_SHA256 in worker.js
// Usage: node build-nsite.mjs            (writes site/ for site.ruxit.tech and site-satdate/ for satdate.ruxit.tech)
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ORIGIN = "https://ruxit.tech";
const src = readFileSync(join(here, "worker.js"), "utf8");
const DH_PATH = /const DH_JS_PATH = "([^"]+)"/.exec(src)[1];
const DH_SHA = /const DH_JS_SHA256 = "([0-9a-f]{64})"/.exec(src)[1];

const get = async (u) => { const r = await fetch(u, { cache: "no-store" }); if (!r.ok) throw new Error(u + " -> HTTP " + r.status); return r; };
const quotes = await (await get(ORIGIN + "/satdate/quotes.json")).text();
const env = { LEDGER: { get: async (k) => (k === "ltquotes" ? quotes : null) } };
const worker = (await import(pathToFileURL(join(here, "worker.js")).href)).default;
const render = async (path) => {
  const r = await worker.fetch(new Request(ORIGIN + path), env, { waitUntil() {} });
  if (r.status !== 200) throw new Error(path + " -> HTTP " + r.status);
  return { html: await r.text(), csp: r.headers.get("Content-Security-Policy") || "" };
};
const sha256b64 = (s) => createHash("sha256").update(s, "utf8").digest("base64");
const inlineScripts = (html) => [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

function staticCsp(csp, html, extra) {
  let dirs = csp.split(";").map((d) => d.trim()).filter((d) => d && !d.startsWith("frame-ancestors"));
  dirs = dirs.map((d) => {
    if (!d.startsWith("script-src")) return d;
    const rest = d.split(/\s+/).slice(1).filter((t) => !t.startsWith("'sha256-"));
    const hashes = inlineScripts(html).map((s) => `'sha256-${sha256b64(s)}'`);
    return ["script-src", ...hashes, ...rest].join(" ");
  });
  for (const [name, add] of Object.entries(extra)) dirs = dirs.map((d) => (d.startsWith(name + " ") ? d + " " + add : d));
  return dirs.join("; ").replaceAll(ORIGIN + DH_PATH, "'self'");
}
function finish(html, csp, canonical, note, extra) {
  html = html.replace(/<head>/, `<head>\n<link rel="canonical" href="${canonical}">`);
  if (note) html = html.replace(/(<body[^>]*>)/, `$1\n<div style="max-width:760px;margin:10px auto 0;padding:8px 12px;border:1px dashed currentColor;border-radius:8px;font:13px/1.4 system-ui,sans-serif;opacity:.8">${note}</div>`);
  const meta = `<meta http-equiv="Content-Security-Policy" content="${staticCsp(csp, html, extra).replaceAll('"', "&quot;")}">`;
  return html.replace(/<head>/, "<head>\n" + meta);
}

// profile page
let p = await render("/");
let profile = p.html.replaceAll('fetch("/ledger.json")', `fetch("${ORIGIN}/ledger.json")`).replaceAll('href="/ledger.json"', `href="${ORIGIN}/ledger.json"`);
if (profile.includes('"/ledger.json"')) throw new Error("profile page still has a relative ledger link");
profile = finish(profile, p.csp, ORIGIN + "/", "", { "connect-src": ORIGIN });

// Satdate
let s = await render("/satdate");
// a static copy must not keep the build day's quote: pick today's quote right on load (the Worker renders it per request),
// and keep the build time out of the link preview so a rebuild only changes the page when something real changed
const QOLD = 'if(day<0)day=D;\n      else if(D!==day){';
if (s.html.split(QOLD).length !== 2) throw new Error("quote switch code not found");
s.html = s.html.replace(QOLD, "if(D!==day){");
s.html = s.html.replace(/content="Satdate \d+@\d{3}"/g, 'content="Satdate"').replace(/og\.png\?lt=\d+-\d{3}&(amp;)?v=/g, "og.png?v=");
if (/Satdate \d+@\d{3}"|og\.png\?lt=/.test(s.html)) throw new Error("build time still in the link preview");
// the emblem tooltip names the current block: keep only the epoch, so the copy does not change with every block
s.html = s.html.replace(/( title="Halving epoch \d+) · block [\d,]+ \(mempool\.ruxit\.tech\)/, "$1");
if (!/class="ep" title="Halving epoch \d+ · /.test(s.html)) throw new Error("halving epoch emblem missing");
const satdate = finish(s.html, s.csp, ORIGIN + "/satdate",
  "This copy of Satdate lives on Nostr (nsite) and Blossom servers and shows a new quote every day.", {});

// deadhop client bundle (pinned)
const dh = Buffer.from(await (await get(ORIGIN + DH_PATH)).arrayBuffer());
const dhSha = createHash("sha256").update(dh).digest("hex");
if (dhSha !== DH_SHA) throw new Error("deadhop bundle hash " + dhSha + " != pinned " + DH_SHA);

// Satdate as its own nsite (satdate.ruxit.tech, own key): the same page at the root; "/" links go back to ruxit.tech
const satdateRoot = satdate.replaceAll('href="/"', `href="${ORIGIN}/"`);
const out2 = join(here, "site-satdate");
mkdirSync(join(out2, dirname(DH_PATH)), { recursive: true });
writeFileSync(join(out2, "index.html"), satdateRoot);
writeFileSync(join(out2, DH_PATH), dh);
for (const f of ["index.html", DH_PATH.slice(1)])
  console.log(("satdate.ruxit.tech /" + f).padEnd(36), createHash("sha256").update(readFileSync(join(out2, f))).digest("hex").slice(0, 16), readFileSync(join(out2, f)).length, "bytes");

const out = join(here, "site");
mkdirSync(join(out, dirname(DH_PATH)), { recursive: true });
writeFileSync(join(out, "index.html"), profile);
writeFileSync(join(out, "satdate", "index.html"), satdate);
writeFileSync(join(out, DH_PATH), dh);
for (const f of ["index.html", "satdate/index.html", DH_PATH.slice(1)])
  console.log(f.padEnd(36), createHash("sha256").update(readFileSync(join(out, f))).digest("hex").slice(0, 16), readFileSync(join(out, f)).length, "bytes");
