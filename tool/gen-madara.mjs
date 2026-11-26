// Generates standalone Madara plugins for the Novel reader from
// `madara.template.js`. Each output is a self-contained `module.exports`
// plugin (no shared runtime, no app coupling) — the app loads them as
// ordinary external sources.
//
// Run:  node tool/gen-madara.mjs
// Emits: plugins/arabic/<id>.js  + prints each file's sha256 for the
//        index.min.json manifest.
//
// Only LIVE Arabic Madara sources are included. novel4up + olaoe are
// flagged `down` upstream; azora 404s on its listing; novelsparadise's
// domain is dead — all omitted.

import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const SITES = [
    { id: 'arnovel', name: 'ArNovel', baseUrl: 'https://ar-no.com', useNewChapterEndpoint: true },
    // hizomanga retired BOTH AJAX chapter endpoints (2026-09-03):
    // <novel>ajax/chapters/ 404s and admin-ajax manga_get_chapters
    // answers `0`. Its novel page carries the full list inline, so
    // skip the new endpoint and let the template fall back.
    { id: 'hizomanga', name: 'HizoManga', baseUrl: 'https://hizomanga.net', useNewChapterEndpoint: false },
    // Both selectors are cenele's anti-copy decoys (upstream strips the
    // same two): an invisible fixed-position span, and presentation nodes.
    { id: 'riwyat', name: 'Riwyat', baseUrl: 'https://cenele.com', useNewChapterEndpoint: true, removeSelectors: 'span[style*="opacity: 0; position: fixed;"], [role="presentation"]' },
    // markazriwayat omitted: non-standard Madara (listing has no
    // .page-item-detail cards → getPopular returns empty). Re-add if its
    // card structure is reverse-engineered.
];

const template = readFileSync(new URL('./madara.template.js', import.meta.url), 'utf8');

for (const site of SITES) {
    const cfg = {
        id: site.id,
        name: site.name,
        baseUrl: site.baseUrl,
        version: '1.3.0',
        nsfw: false,
        useNewChapterEndpoint: site.useNewChapterEndpoint || false,
        orderBy: site.orderBy || '',
        removeSelectors: site.removeSelectors || '',
    };
    const code =
        '// AUTO-GENERATED from tool/madara.template.js — edit the template, not this file.\n' +
        template.replace('__MADARA_CONFIG__', () => JSON.stringify(cfg, null, 4));
    const outPath = new URL(`../plugins/arabic/${site.id}.js`, import.meta.url);
    writeFileSync(outPath, code, 'utf8');
    const sha = createHash('sha256').update(code, 'utf8').digest('hex');
    console.log(`${site.id.padEnd(16)} sha256:${sha}`);
}
