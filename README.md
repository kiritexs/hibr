# حبر / Hibr — plugins for Waraq

A decentralized plugin repository for the **Waraq** reader app. Each
plugin is a standalone JavaScript source in the app's plugin contract
(`module.exports = { id, name, lang, version, baseUrl, getPopular,
getLatest, search, getNovelDetails, getChapter }`) that uses the app's host
API (`app.request` / `app.parseHtml` / `app.utils`) to fetch and parse data.
Nothing is bundled into the app — the app loads these scripts at runtime.

Ported from [LNReader-plugins](https://github.com/LNReader/lnreader-plugins)
to this app's host API, and re-verified against the live sites. Every
plugin below was last run end to end — listing, page 2, latest, search,
novel details, first and last chapter — through the app's own engine on
**2026-12-10** (see *Verifying a plugin*); the status column is what
that run found.

## Arabic

| id | source | how it reads | status |
|---|---|---|---|
| `rewayatclub` | rewayat.club | JSON API | ✅ browse + search + filters + read; whole chapter list in one request. **Recommended.** |
| `kolnovel` | kolnovel.com | site JSON API | ✅ browse + search + read, all chapters, **no login needed** (2.0 — the site's redesign broke 1.x). |
| `mtlarabic` | mtlarabic.com | JSON islands | ✅ browse + search + filters + read; whole chapter list in one request. |
| `galaxynovels` | galaxynovels.com | WordPress + JSON packs | ✅ browse + search + read; full chapter list, newest chapters included. |
| `arnovel` | ar-no.com | Madara | ✅ browse + search + read. |
| `riwyat` | cenele.com | Madara (NovelHub) | ✅ browse + search + read; the site's in-chapter "this app steals…" decoys and app promo are stripped. |
| `hizomanga` | hizomanga.net | Madara | ❌ Cloudflare now blocks the app outright ("you have been blocked"), since 2026-12. |
| `sunovels` | sunovels.com | scrape | ✅ browse + search + read. App-only chapters are marked 🔒 and refused with a clear message. |
| `seanovel` | seanovel.org (بحر الروايات) | JSON API + RSC | ❌ the site has been emptied ("قريباً") and its API lists no novels, since 2026-12. The plugin is kept for when it returns. |
| `azorafly` | azorafly.com (Azora Manga) | JSON API | ✅ novels only. Browse + search (Arabic titles too) + filters + read, every chapter; locked chapters marked 🔒. |
| `mknov` | mknov.com (مملكة الروايات) | JSON API + font cipher | ✅ browse + search + filters + read. The site enciphers chapter text behind 19 rotating fonts; the plugin deciphers it, checks the result reads as Arabic, and refetches when it does not. |
| `rewayatfans` | rewayatfans.com | WordPress | ✅ browse + search (Arabic or English title) + read. |
| `rewayahfans` | rewayahfans.net | WordPress | ✅ browse + search + read. Sister site of rewayatfans, same plugin template. |
| `dilartube` | golden.rest (dilar.tube) | JSON API | ⚠️ read works; listing is sparse (manga-first site) and **search is dead on the site**. |
| `novelsparadise` | novelsparadise.site (/np-light) | custom reader | ✅ browse + search + read, rewritten for the site's new /np-light reader (2026-12, tested on Android). If Cloudflare challenges a request it cannot be solved in-app — the site blocks the app's WebView. |

Omitted: `novel4up` (domain now spam), `olaoe` (JS cookie interstitial),
`markazriwayat` ("Coming Soon"), `freekolnovel` (redirects to kolnovel —
the same site). Upstream's Madara `azora` (azoramoon.com) now redirects to
azorafly.com, which `azorafly` covers.

## English

| id | source | how it reads | status |
|---|---|---|---|
| `royalroad` | royalroad.com | HTML + inline JSON | ⚠️ Cloudflare now challenges every request (2026-12). Untested past the check: pass it in the app's browser when asked. When it gets through: browse + search + order-by + read; author notes kept, locked chapters marked, anti-theft text stripped. ⚑ |
| `novelfire` | novelfire.net | HTML + DataTables JSON | ⚠️ the site was down on 2026-12-10 (Cloudflare 522, reported as such); last read end to end 2026-10-25: browse + search + filters + read; whole chapter list in one request. |
| `novelbuddy` | novelbuddy.me | JSON API | ✅ browse + search + sort + read. |
| `chikari` | chikari.moe (ex-LightNovelWorld) | JSON API | ⚠️ Cloudflare now challenges every request (2026-12), so the new `/api/series` listing (upstream's fix) is unverified here. When it gets through: browse + search + sort + read; early-access chapters reported as locked. |
| `freewebnovel` | freewebnovel.com | HTML + chapter API | ✅ browse + search + read; look-alike-letter watermark stripped. ⚑ |
| `readnovelfull` | readnovelfull.com | HTML | ✅ browse + search + read; whole chapter list in one request. |
| `novelfull` | novelfull.com | HTML | ✅ browse + search + read; whole chapter list in one request. ⚑ |

⚑ **Needs an app build from 2026-10-25 or later.** These sites' Cloudflare
challenges a Chrome User-Agent arriving over Dart's TLS stack but serves a
plainly non-browser one, so the plugin sends its own User-Agent — which
older app builds overwrite, getting a 403.

Rejected (live-checked 2026-10-25): ScribbleHub (every chapter page is a
Cloudflare challenge), NovelBin and Ranobes (Cloudflare), WebNovel (almost
every chapter paywalled), Wuxiaworld (gRPC-web + karma locks), WTR-Lab
(encrypted), NovelUpdates (aggregator — no chapter text).

## Tools

All plain Node, no dependencies.

| command | what it does |
|---|---|
| `node tool/sync-index.mjs` | Recomputes every entry's `checksum` from its file and takes `version` from the plugin; rewrites a CRLF file as LF first, since that is what GitHub will serve. **Run after any plugin edit.** `--check` exits 1 if anything is stale. |
| `node tool/gen-madara.mjs` | Emits `plugins/arabic/{arnovel,riwyat,hizomanga}.js` from `tool/madara.template.js`. |
| `node tool/gen-readnovelfull.mjs` | Emits `plugins/english/{readnovelfull,novelfull}.js` from `tool/readnovelfull.template.js`. |
| `node tool/gen-fans.mjs` | Emits `plugins/arabic/{rewayatfans,rewayahfans}.js` from `tool/fans.template.js`. |
| `node plugin-server.mjs` | Serves this folder over HTTP for testing on a phone on the same Wi-Fi (and manages the firewall rule). |

Generated plugins carry an `AUTO-GENERATED` header — edit the template,
re-run its generator, then `sync-index`.

## Verifying a plugin

The app repo has a probe that runs a plugin through the app's REAL stack —
trust check, worker isolate, QuickJS, the host API, Dio — against the live
site, which a Node imitation of the host API cannot (QuickJS has no `URL`,
the app ships its own HTML parser, the SSRF guard and slice timeout apply):

```
flutter build windows --debug -t lib/spike/08_plugin_probe.dart
set PROBE_PLUGINS=D:\path\to\novel-plugins\plugins\english\royalroad.js
set PROBE_QUERY=mother of learning
set PROBE_FORBID=stolen|amazon
build\windows\x64\runner\Debug\waraq.exe
```

`PROBE_PLUGINS` takes several paths separated by `;`. `PROBE_FORBID` is a
regex flagged if it appears in a chapter's text — use it for watermarks.

## How to use it

In Waraq: **Browse → Extensions → Add repo**, and paste

```
https://raw.githubusercontent.com/kiritexs/hibr/main/index.min.json
```

The sources appear under **Available** — tap **Install**.

To try your own changes before sending them, run `node plugin-server.mjs`
and add the address it prints. (A fork of Hibr must follow the fork
rules in Section 2 of the [LICENSE](LICENSE): it stays public, says it's
a fork, and its plugins aren't published or listed anywhere else.)

The manifest's `codeUrl`s and `iconUrl`s are relative, so they resolve
against the repository's address automatically.
On install the app sha256-verifies each `*.js` against the `checksum` in
the manifest — keep `.gitattributes` (LF) so the bytes, and therefore the
hash, stay stable.

## Disclaimer

Hibr hosts no novels. Each plugin only tells the app how to read a public
website; the text comes from that site, and the site answers for it. Hibr
is not affiliated with any of these sites, and a source is listed here only
for as long as it works. If you own a site and want its plugin removed,
open an issue.

## Credits and license

Hibr is part of Waraq and is under Waraq's license, the
[Waraq Source-Available License](LICENSE) ([العربية](LICENSE.ar.md)):
you may use these plugins in Waraq, but not copy them into another
repository or app. Most plugins are ported from
[LNReader-plugins](https://github.com/LNReader/lnreader-plugins); those
parts keep LNReader's MIT notice, and the icons belong to their sites.
See [NOTICE.md](NOTICE.md).

## Updating a plugin

Edit the `.js` (or its template and re-generate), bump its `version`, then
run `node tool/sync-index.mjs`. The app shows an **Update** button when the
manifest version is newer than the installed one.
