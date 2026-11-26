// Brings index.min.json in line with the plugin files it lists.
//
// For every entry: recomputes `checksum` from the file at `codeUrl`, and
// takes `version` from the plugin's own `version: '…'` line. The app
// sha256-verifies every install against the manifest, so a checksum that
// lags behind an edited file is an install that fails — and a version
// that lags is an update nobody is offered. Doing both by hand is how
// they drift.
//
// Line endings: .gitattributes stores every plugin as LF, so GitHub
// serves LF bytes — and a checksum taken over a CRLF working copy (what an
// editor on Windows tends to leave) is one every install from GitHub
// fails. Plugins are therefore rewritten as LF before they are hashed,
// which also keeps plugin-server.mjs (it serves the files as they are on
// disk) in agreement with GitHub.
//
// Run:  node tool/sync-index.mjs          (rewrites index.min.json)
//       node tool/sync-index.mjs --check  (exit 1 if anything is stale)

import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const root = new URL('../', import.meta.url);
const indexUrl = new URL('index.min.json', root);
const index = JSON.parse(readFileSync(indexUrl, 'utf8'));
const check = process.argv.includes('--check');

let stale = 0;
for (const entry of index.plugins) {
    const codeUrl = new URL(entry.codeUrl, root);
    const onDisk = readFileSync(codeUrl, 'utf8');
    const code = onDisk.replace(/\r\n/g, '\n');
    const checksum = 'sha256:' + createHash('sha256').update(code, 'utf8').digest('hex');
    // A hand-written plugin has `version: '…'`; a generated one (see
    // gen-madara.mjs) carries it in its embedded config as `"version": "…"`.
    const m =
        code.match(/^\s*version:\s*['"]([^'"]+)['"]/m) ||
        code.match(/"version":\s*"([^"]+)"/);
    if (!m) throw new Error(`${entry.id}: no version line in ${entry.codeUrl}`);
    const version = m[1];
    const changes = [];
    if (code !== onDisk) {
        changes.push('CRLF → LF');
        if (!check) writeFileSync(codeUrl, code, 'utf8');
    }
    if (entry.checksum !== checksum) changes.push('checksum');
    if (entry.version !== version) changes.push(`version ${entry.version} → ${version}`);
    if (changes.length) {
        stale++;
        console.log(`${entry.id.padEnd(16)} ${changes.join(', ')}`);
        entry.checksum = checksum;
        entry.version = version;
    }
}

if (check) {
    if (stale) {
        console.error(`${stale} entr${stale === 1 ? 'y is' : 'ies are'} stale — run node tool/sync-index.mjs`);
        process.exit(1);
    }
    console.log('index.min.json is up to date');
} else {
    writeFileSync(indexUrl, JSON.stringify(index));
    console.log(stale ? `updated ${stale} entr${stale === 1 ? 'y' : 'ies'}` : 'nothing to update');
}
