# Satdate · ruxit.tech Worker

**Satdate** is a clock for Bitcoin time: `D@B`, where **D** is the number of whole days since the
genesis block (3 January 2009 = day 0) and **B** is Swatch .beats (1000 per day, counted from
midnight Biel Mean Time = UTC+1). Live at **https://ruxit.tech/satdate**.

```sh
t=$(( $(date +%s) + 3600 )); printf '%d@%03d\n' $(( t/86400 - 14247 )) $(( t%86400*10/864 ))
```

## What is in here

- `worker.js` - the Cloudflare Worker behind ruxit.tech. Besides the Satdate page it serves:

  | Route | |
  |---|---|
  | `/` | profile page (profile + notes loaded live from relays, every event signature-checked) |
  | `/.well-known/nostr.json` | NIP-05 names |
  | `/.well-known/lnurlp/<name>` | Lightning address, proxied to an LNbits pay link |
  | `/satdate` | the Satdate page (clock, warp field, Captain's log, tips) |
  | `/satdate/quotes.json` | quote list for the Captain's log bot |
  | `/ledger.json` | public support ledger (date + sats, hashed ids) |
  | `POST /api/ledger`, `/api/ltquotes`, `/api/broadcast` | write endpoints for the home server, Bearer token |

  Secrets are not in the code: the token is the Worker secret `LEDGER_TOKEN`, the ledger and quotes
  live in the KV binding `LEDGER`.

- `satdate-wasm/satdate.c` - the Satdate clock and the warp-field star animation, compiled to
  WebAssembly with [FTLC](https://rysana.com/ftlc), the Faster Than Light Compiler. The module is
  inlined into `worker.js` as `SATDATE_WASM`; the page's JavaScript only draws what it computes.
- `build-wasm.sh` - rebuilds the module with FTLC (wasm32-wasi, `-O3`) and puts it into `worker.js`.
  The build is reproducible: rebuilding `satdate.c` gives the same bytes as the deployed module.

## Deploy

Paste `worker.js` into the Cloudflare dashboard (Workers → `nip05` → Edit code) and deploy.
Bindings the Worker expects: KV namespace `LEDGER`, secret `LEDGER_TOKEN`.

## Copies

- nsite: https://site.ruxit.tech/satdate (rebuilt from the live page)
- FIPS mesh: a mesh-only mirror on the public node NCC1701D, synced every 3 hours

## Maintainer

A Rux on Nostr: `alru@ruxit.tech` (NIP-05) ·
[npub1sdu5mlj362e8vqvf079hxk477zhurhgf290e0f07yqevrervvcmqkwq2gl](https://njump.me/npub1sdu5mlj362e8vqvf079hxk477zhurhgf290e0f07yqevrervvcmqkwq2gl)
