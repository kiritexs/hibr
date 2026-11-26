#!/usr/bin/env node
// ===========================================================================
// plugin-server.mjs — ONE cross-platform tool for the novel-plugins repo.
// Serves this folder over HTTP for local device testing AND manages the OS
// firewall rule that lets a phone on the same Wi-Fi reach it.
//
// Runs identically on Windows and Linux/macOS (Node handles the platform
// differences), so it replaces the old serve.sh / serve.bat / firewall.sh /
// firewall.bat quartet with a single file.
//
//   Interactive menu:   node plugin-server.mjs
//   Serve:              node plugin-server.mjs serve [port]
//   Open firewall:      node plugin-server.mjs firewall add [port]      (admin/root)
//   Close firewall:     node plugin-server.mjs firewall remove [port]   (admin/root)
//
// Linux/macOS can also chmod +x and run  ./plugin-server.mjs
// Default port 8080.
// ===========================================================================

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SELF = path.basename(fileURLToPath(import.meta.url));
const DEFAULT_PORT = 8080;
const isWin = process.platform === 'win32';
const rule = (port) => `NovelPluginServer-${port}`; // no space → no quoting pain

// ANSI colours, but only when attached to a real terminal (no escape noise
// when piped to a file/log).
const TTY = process.stdout.isTTY;
const paint = (code) => (TTY ? code : '');
const C = {
  r: paint('\x1b[0m'),
  b: paint('\x1b[1m'),
  dim: paint('\x1b[2m'),
  cyan: paint('\x1b[36m'),
  green: paint('\x1b[32m'),
  yellow: paint('\x1b[33m'),
  red: paint('\x1b[31m'),
};

const MIME = {
  '.json': 'application/json',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.html': 'text/html',
};

// ── helpers ────────────────────────────────────────────────────────────────

/** First non-internal IPv4 address, for the "Network" URL a phone uses. */
function lanIP() {
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family === 'IPv4' && !a.internal) return a.address;
    }
  }
  return '127.0.0.1';
}

function validPort(raw) {
  const n = Number.parseInt(raw ?? '', 10);
  return n >= 1 && n <= 65535 ? n : DEFAULT_PORT;
}

function has(cmd) {
  const probe = isWin
    ? spawnSync('where', [cmd], { stdio: 'ignore' })
    : spawnSync('sh', ['-c', `command -v ${cmd}`], { stdio: 'ignore' });
  return probe.status === 0;
}

function run(cmd, args) {
  const res = spawnSync(cmd, args, { stdio: 'inherit' });
  return res.status === 0;
}

function isAdmin() {
  if (isWin) return spawnSync('net', ['session'], { stdio: 'ignore' }).status === 0;
  return typeof process.getuid === 'function' ? process.getuid() === 0 : true;
}

function firewallHint(port) {
  return isWin
    ? `node ${SELF} firewall add ${port}   (in an Administrator terminal)`
    : `sudo node ${SELF} firewall add ${port}`;
}

// ── serve ───────────────────────────────────────────────────────────────────

function serve(port) {
  const server = http.createServer((req, res) => {
    // Parse the path manually — `new URL()` throws on protocol-relative
    // request targets like `//`, which a client can send.
    let pathname;
    try {
      pathname = decodeURIComponent((req.url || '/').split(/[?#]/)[0]);
    } catch {
      res.writeHead(400);
      res.end('Bad request');
      return;
    }
    // Any root-ish request → the manifest, for convenience.
    if (/^\/+$/.test(pathname)) pathname = '/index.min.json';

    const filePath = path.resolve(ROOT, '.' + pathname);
    // Path-traversal guard: keep the resolved path inside ROOT.
    if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    fs.stat(filePath, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
        'Access-Control-Allow-Origin': '*',
      });
      fs.createReadStream(filePath).pipe(res);
    });
  });

  server.on('error', (e) => {
    const extra =
      e.code === 'EADDRINUSE' ? ` — port ${port} is already in use.` : '';
    console.error(`${C.red}Server error: ${e.message}${extra}${C.r}`);
    process.exit(1);
  });

  server.listen(port, '0.0.0.0', () => {
    const ip = lanIP();
    console.log(`${C.b}Serving${C.r} ${ROOT}`);
    console.log(`  Local:   http://127.0.0.1:${port}/index.min.json`);
    console.log(`  Network: ${C.green}http://${ip}:${port}/index.min.json${C.r}`);
    console.log(
      `  ${C.dim}Paste the Network URL in the app: Browse > Extensions > Add repo${C.r}`,
    );
    console.log(`  ${C.dim}Blocked from a phone? run:  ${firewallHint(port)}${C.r}`);
    console.log(`  Ctrl+C to stop.`);
  });
}

// ── firewall ─────────────────────────────────────────────────────────────────

function firewall(action, port) {
  if (action !== 'add' && action !== 'remove') {
    console.error(`Usage: node ${SELF} firewall add|remove [port]`);
    process.exit(1);
  }
  if (!isAdmin()) {
    const how = isWin
      ? 'Open a terminal as Administrator (right-click > Run as administrator).'
      : `Re-run with sudo:  sudo node ${SELF} firewall ${action} ${port}`;
    console.error(`${C.yellow}Elevated privileges required.${C.r} ${how}`);
    process.exit(1);
  }

  let ok = false;
  if (isWin) {
    ok =
      action === 'add'
        ? run('netsh', [
            'advfirewall', 'firewall', 'add', 'rule',
            `name=${rule(port)}`, 'dir=in', 'action=allow',
            'protocol=TCP', `localport=${port}`,
          ])
        : run('netsh', ['advfirewall', 'firewall', 'delete', 'rule', `name=${rule(port)}`]);
  } else if (has('ufw')) {
    ok =
      action === 'add'
        ? run('ufw', ['allow', `${port}/tcp`])
        : run('ufw', ['delete', 'allow', `${port}/tcp`]) || true;
  } else if (has('firewall-cmd')) {
    const flag = action === 'add' ? `--add-port=${port}/tcp` : `--remove-port=${port}/tcp`;
    run('firewall-cmd', ['--permanent', flag]);
    ok = run('firewall-cmd', ['--reload']);
  } else if (has('iptables')) {
    if (action === 'add') {
      const exists =
        spawnSync('iptables',
          ['-C', 'INPUT', '-p', 'tcp', '--dport', String(port), '-j', 'ACCEPT'],
          { stdio: 'ignore' }).status === 0;
      ok = exists || run('iptables', ['-I', 'INPUT', '-p', 'tcp', '--dport', String(port), '-j', 'ACCEPT']);
    } else {
      spawnSync('iptables',
        ['-D', 'INPUT', '-p', 'tcp', '--dport', String(port), '-j', 'ACCEPT'],
        { stdio: 'ignore' });
      ok = true;
    }
    console.log(`${C.dim}Note: iptables rules aren't persistent across reboot unless saved.${C.r}`);
  } else {
    console.error(`${C.red}No supported firewall tool found (ufw / firewall-cmd / iptables).${C.r}`);
    process.exit(1);
  }

  console.log(
    ok
      ? `${C.green}Firewall '${action}' for TCP ${port}: done.${C.r}`
      : `${C.yellow}Firewall '${action}' for TCP ${port} may not have applied — check the output above.${C.r}`,
  );
}

// ── menu ─────────────────────────────────────────────────────────────────────

async function menu() {
  // Queue every input line as it arrives, independent of when a prompt is
  // shown. readline's own `question()` only captures a line while a
  // question is active, so piped all-at-once input drops lines between
  // prompts; a line queue fixes that AND works interactively at a TTY.
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: false,
  });
  const queued = [];
  const waiters = [];
  let closed = false;
  rl.on('line', (line) => {
    const w = waiters.shift();
    if (w) w(line);
    else queued.push(line);
  });
  rl.on('close', () => {
    closed = true;
    let w;
    while ((w = waiters.shift())) w('');
  });
  const ask = (q) => {
    process.stdout.write(q);
    if (queued.length) return Promise.resolve(queued.shift());
    if (closed) return Promise.resolve('');
    return new Promise((resolve) => waiters.push(resolve));
  };

  const priv = isWin ? 'Administrator' : 'sudo';
  let choice = '';
  for (;;) {
    console.log(`${C.b}${C.cyan}Novel plugin server${C.r}  ${C.dim}${ROOT}${C.r}`);
    console.log(`  ${C.b}1${C.r}) Serve`);
    console.log(`  ${C.b}2${C.r}) Add firewall rule     ${C.dim}(${priv})${C.r}`);
    console.log(`  ${C.b}3${C.r}) Remove firewall rule  ${C.dim}(${priv})${C.r}`);
    console.log(`  ${C.b}4${C.r}) Quit`);
    choice = (await ask('Select [1-4]: ')).trim();
    if (['1', '2', '3', '4', ''].includes(choice)) break;
    console.log(`${C.yellow}Invalid choice.${C.r}`);
  }

  if (choice === '4' || choice === '') {
    rl.close();
    process.exit(0);
  }

  const port = validPort((await ask(`Port [${DEFAULT_PORT}]: `)).trim() || DEFAULT_PORT);
  rl.close();
  if (choice === '1') return serve(port);
  if (choice === '2') return firewall('add', port);
  return firewall('remove', port);
}

function help() {
  console.log(`Novel plugin server — serve this repo + manage the firewall rule.

  node ${SELF}                         interactive menu
  node ${SELF} serve [port]            serve on 0.0.0.0:[port]      (default ${DEFAULT_PORT})
  node ${SELF} firewall add [port]     allow inbound TCP [port]     (admin/root)
  node ${SELF} firewall remove [port]  remove that rule             (admin/root)

Then in the app: Browse > Extensions > Add repo > the printed Network URL.`);
}

// ── dispatch ─────────────────────────────────────────────────────────────────

const [cmd, a1, a2] = process.argv.slice(2);
switch ((cmd || 'menu').toLowerCase()) {
  case 'menu':
    menu();
    break;
  case 'serve':
    serve(validPort(a1));
    break;
  case 'firewall':
  case 'fw':
    firewall((a1 || '').toLowerCase(), validPort(a2));
    break;
  case 'help':
  case '-h':
  case '--help':
    help();
    break;
  default:
    console.error(`Unknown command: ${cmd}\n`);
    help();
    process.exit(1);
}
