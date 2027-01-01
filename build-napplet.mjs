// Build the Satdate napplet (NIP-5D): one self-contained index.html from napplet/satdate.html.
// The BOLT12 offer and its QR code come from the rendered /satdate page of worker.js, so the napplet
// can never tip to a different offer than the website.
// Writes napplet/dist/index.html (the artifact; its sha256 goes into the manifest x tag),
//        napplet/dist/manifest.json (unsigned kind 35129 template) and
//        napplet/dist/test-shell.html (local test shell, NOT a conformant NIP-5D shell).
// Usage: node build-napplet.mjs
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = "https://github.com/alru78/satdate";
const SERVER = "https://blos.ln.ruxit.tech";

const worker = (await import(pathToFileURL(join(here, "worker.js")).href)).default;
const env = { LEDGER: { get: async () => null } };
const r = await worker.fetch(new Request("https://ruxit.tech/satdate"), env, { waitUntil() {} });
if (r.status !== 200) throw new Error("/satdate -> HTTP " + r.status);
const page = await r.text();

const tb12 = /<div class="tips" id="tb12"[\s\S]*?<\/svg>/.exec(page);
if (!tb12) throw new Error("BOLT12 tip block not found");
const offer = /<pre>(lno1[0-9a-z]+)<\/pre>/.exec(tb12[0]);
const qr = /<svg[\s\S]*?<\/svg>/.exec(tb12[0].slice(tb12[0].indexOf("</pre>")));
if (!offer || !qr || !qr[0].includes("QR code of the BOLT12 offer")) throw new Error("offer or QR not found");

let html = readFileSync(join(here, "napplet", "satdate.html"), "utf8");
for (const [k, v] of Object.entries({ __OFFER__: offer[1], __QR__: qr[0], __SOURCE__: SOURCE, __SERVER__: SERVER })) {
  if (html.split(k).length !== 2) throw new Error("placeholder " + k + " not exactly once");
  html = html.replace(k, () => v);
}
if (/<(iframe|frame|object|embed|portal|fencedframe)\b|rel="(prerender|preconnect|dns-prefetch)"|(?<![\w-])(src|href)="https?:/i.test(html))
  throw new Error("artifact contains something a shell refuses or a network load");

const out = join(here, "napplet", "dist");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "index.html"), html);
const sha = createHash("sha256").update(html, "utf8").digest("hex");

// Source: the committed repo as a git archive (carries LICENSE), pinned by commit and sha256. Only from a clean tree,
// so the archive is exactly the commit named in the manifest.
const git = (...a) => execFileSync("git", ["-C", here, ...a]);
const dirty = git("status", "--porcelain").toString().trim();
const commit = git("rev-parse", "HEAD").toString().trim();
let sourceTags = [];
if (dirty) console.warn("working tree not clean: no source-commit / source-archive tags\n" + dirty);
else {
  const tgz = git("archive", "--format=tar.gz", "--prefix=satdate/", commit);
  const tsha = createHash("sha256").update(tgz).digest("hex");
  writeFileSync(join(out, "source.tar.gz"), tgz);
  sourceTags = [["source-commit", commit], ["source-archive", `${SERVER}/${tsha}.tar.gz`, tsha, "application/gzip"]];
  console.log("napplet/dist/source.tar.gz " + tgz.length + " bytes  sha256 " + tsha + "  commit " + commit.slice(0, 12));
}

const meta = (name) => [...html.matchAll(new RegExp(`<meta name="${name}" content="([^"]*)">`, "g"))].map((m) => m[1]);
const manifest = {
  kind: 35129,
  content: meta("description")[0],
  tags: [
    ["d", meta("napplet-id")[0]],
    ["x", sha],
    ...meta("napplet-archetype").map((z) => ["z", z]),
    ...meta("napplet-requires")[0].split(/\s+/).map((d) => ["R", d]),
    ...meta("napplet-optional")[0].split(/\s+/).map((d) => ["O", d]),
    ["server", SERVER],
    ["title", "Satdate"],
    ["source", SOURCE],
    ...sourceTags,
  ],
};
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

// Local test shell: loads the artifact the way NIP-5D says (srcdoc, sandbox="allow-scripts", injected CSP + bootstrap,
// napplet.hello with a MessagePort). outbox.query is answered from real relays; publish and link are only logged.
const shell = readFileSync(join(here, "napplet", "test-shell.html"), "utf8")
  .replace("__ARTIFACT__", () => JSON.stringify(html).replace(/</g, "\\u003c"))
  .replace("__SHA__", sha);
writeFileSync(join(out, "test-shell.html"), shell);

console.log("napplet/dist/index.html  " + html.length + " bytes  sha256 " + sha);
