// Generates the two "fans" sister-site plugins from `fans.template.js`.
//
// Run:  node tool/gen-fans.mjs
// Emits: plugins/arabic/<id>.js, then run  node tool/sync-index.mjs

import { readFileSync, writeFileSync } from 'node:fs';

const SITES = [
    { id: 'rewayatfans', name: 'روايات فانز', baseUrl: 'https://rewayatfans.com' },
    { id: 'rewayahfans', name: 'روايه فانز', baseUrl: 'https://rewayahfans.net' },
];

const template = readFileSync(new URL('./fans.template.js', import.meta.url), 'utf8');

for (const site of SITES) {
    const cfg = { version: '1.0.0', ...site };
    const code =
        '// AUTO-GENERATED from tool/fans.template.js — edit the template, not this file.\n' +
        template.replace('__FANS_CONFIG__', () => JSON.stringify(cfg, null, 4));
    writeFileSync(new URL(`../plugins/arabic/${site.id}.js`, import.meta.url), code, 'utf8');
    console.log(`wrote plugins/arabic/${site.id}.js`);
}
