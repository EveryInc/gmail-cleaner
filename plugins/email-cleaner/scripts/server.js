#!/usr/bin/env node
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { readJson, validateInventory, emptyState, normalizeState, decisionKey, reviewSummary } = require('./lib/model');

function parseArgs(argv) {
  const out = { port: Number(process.env.EMAIL_CLEANER_PORT || 4179), dataDir: path.resolve(process.cwd(), '.mailroom') };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--port') out.port = Number(argv[++i]);
    else if (argv[i] === '--data-dir') out.dataDir = path.resolve(argv[++i]);
    else if (argv[i] === '--help') out.help = true;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!Number.isInteger(out.port) || out.port < 1 || out.port > 65535) throw new Error('Port must be between 1 and 65535.');
  return out;
}

function saveJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temporary, file);
}

function createServer(options) {
  const publicDir = path.join(__dirname, 'public');
  const inventoryFile = path.join(options.dataDir, 'inventory.json');
  const decisionsFile = path.join(options.dataDir, 'decisions.json');
  fs.mkdirSync(options.dataDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(options.dataDir, 0o700);
  fs.chmodSync(inventoryFile, 0o600);
  const inventory = validateInventory(readJson(inventoryFile));
  const validDomains = new Set(inventory.rows.map(row => row.rootDomain));

  function loadState() {
    return fs.existsSync(decisionsFile) ? normalizeState(readJson(decisionsFile)) : emptyState();
  }
  function saveState(state) {
    state.updatedAt = new Date().toISOString();
    saveJsonAtomic(decisionsFile, state);
  }
  function json(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }
  function body(req) {
    return new Promise((resolve, reject) => {
      let text = '';
      req.on('data', chunk => {
        text += chunk;
        if (text.length > 1_000_000) req.destroy(new Error('Request body is too large.'));
      });
      req.on('end', () => {
        try { resolve(text ? JSON.parse(text) : {}); } catch (error) { reject(error); }
      });
      req.on('error', reject);
    });
  }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
    try {
      if (url.pathname === '/api/inventory' && req.method === 'GET') return json(res, 200, { inventory, state: loadState() });
      if (url.pathname === '/api/decision' && req.method === 'POST') {
        const input = await body(req);
        const domain = String(input.domain || '').toLowerCase();
        if (!validDomains.has(domain) || !['block', 'skip'].includes(input.action)) return json(res, 400, { error: 'Invalid domain decision.' });
        const state = loadState();
        const key = decisionKey(domain);
        state.decisions[key] = { action: input.action, domain, decidedAt: new Date().toISOString() };
        saveState(state);
        return json(res, 200, { ok: true, key, decision: state.decisions[key], summary: reviewSummary(inventory, state) });
      }
      if (url.pathname === '/api/decision' && req.method === 'DELETE') {
        const input = await body(req);
        const domain = String(input.domain || '').toLowerCase();
        const state = loadState();
        delete state.decisions[decisionKey(domain)];
        saveState(state);
        return json(res, 200, { ok: true, summary: reviewSummary(inventory, state) });
      }
      if (url.pathname === '/api/note' && req.method === 'POST') {
        const input = await body(req);
        const domain = String(input.domain || '').toLowerCase();
        const text = String(input.text || '').trim().slice(0, 4000);
        if (!validDomains.has(domain)) return json(res, 400, { error: 'Invalid domain note.' });
        const state = loadState();
        const key = decisionKey(domain);
        if (text) state.notes[key] = { domain, text, updatedAt: new Date().toISOString() };
        else delete state.notes[key];
        saveState(state);
        return json(res, 200, { ok: true, note: state.notes[key] || null });
      }
      if (url.pathname === '/api/status' && req.method === 'GET') return json(res, 200, reviewSummary(inventory, loadState()));

      const requested = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.replace(/^\//, ''));
      const file = path.resolve(publicDir, requested);
      if (file !== path.join(publicDir, 'index.html') && !file.startsWith(`${publicDir}${path.sep}`)) {
        res.writeHead(403); return res.end('Forbidden');
      }
      const extension = path.extname(file);
      const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, {
        'Content-Type': types[extension] || 'application/octet-stream',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
      });
      return fs.createReadStream(file).pipe(res);
    } catch (error) {
      return json(res, 400, { error: error.message });
    }
  });
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('Usage: node server.js [--data-dir PATH] [--port NUMBER]');
    return;
  }
  const server = createServer(options);
  server.listen(options.port, '127.0.0.1', () => console.log(`Email Cleaner running at http://127.0.0.1:${options.port}`));
}

if (require.main === module) main();
module.exports = { parseArgs, createServer, saveJsonAtomic };
