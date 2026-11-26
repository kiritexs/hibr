// Generates standalone ReadNovelFull-engine plugins from
// `readnovelfull.template.js`. Each output is a self-contained
// `module.exports` plugin — the app loads them as ordinary sources.
//
// Run:  node tool/gen-readnovelfull.mjs
// Emits: plugins/english/<id>.js, then run  node tool/sync-index.mjs
//
// userAgent: set for sites whose Cloudflare challenges the app's Chrome UA
// over Dart's TLS stack but serves a plainly non-browser one (measured
// 2026-10-25). Needs an app build that lets a plugin set its UA.

import { readFileSync, writeFileSync } from 'node:fs';

const PLAIN_UA = 'Mozilla/5.0 (compatible; NovelReader/1.0)';

const SITES = [
    {
        id: 'readnovelfull',
        name: 'ReadNovelFull',
        baseUrl: 'https://readnovelfull.com',
        popularPath: '/novel-list/most-popular-novel',
        latestPath: '/novel-list/latest-release-novel',
        searchPath: '/novel-list/search',
        chapterList: '/ajax/chapter-archive',
        contentSelector: '#chr-content',
        userAgent: null,
    },
    {
        id: 'novelfull',
        name: 'NovelFull',
        baseUrl: 'https://novelfull.com',
        popularPath: '/most-popular',
        latestPath: '/latest-release-novel',
        searchPath: '/search',
        chapterList: '/ajax-chapter-option',
        contentSelector: '#chapter-content',
        userAgent: PLAIN_UA,
    },
];

const template = readFileSync(new URL('./readnovelfull.template.js', import.meta.url), 'utf8');

for (const site of SITES) {
    const cfg = { version: '1.0.0', ...site };
    const code =
        '// AUTO-GENERATED from tool/readnovelfull.template.js — edit the template, not this file.\n' +
        template.replace('__RNF_CONFIG__', () => JSON.stringify(cfg, null, 4));
    writeFileSync(new URL(`../plugins/english/${site.id}.js`, import.meta.url), code, 'utf8');
    console.log(`wrote plugins/english/${site.id}.js`);
}
