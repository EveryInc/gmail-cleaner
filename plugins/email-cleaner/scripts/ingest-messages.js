#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { getDomain } = require('tldts');

function parseArgs(argv) {
  const out = { dataDir: path.resolve(process.cwd(), '.mailroom'), days: 60, provider: 'canonical-jsonl', account: process.env.EMAIL_ACCOUNT || '' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--data-dir') out.dataDir = path.resolve(argv[++i]);
    else if (argv[i] === '--days') out.days = Number(argv[++i]);
    else if (argv[i] === '--provider') out.provider = String(argv[++i]);
    else if (argv[i] === '--account') out.account = String(argv[++i]);
    else if (argv[i] === '--help') out.help = true;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!Number.isInteger(out.days) || out.days < 1 || out.days > 3650) throw new Error('Days must be an integer between 1 and 3650.');
  return out;
}

function normalizeFolder(value) {
  return String(value || '').replace(/^\\/, '').trim().toLowerCase();
}

function isInbox(folders) {
  return folders.some(folder => normalizeFolder(folder) === 'inbox');
}

function isExcluded(folders) {
  const excluded = new Set(['spam', 'junk', 'junk e-mail', 'trash', 'deleted', 'deleted items', 'draft', 'drafts', 'sent', 'sent mail', 'sent items']);
  return folders.some(folder => {
    const normalized = normalizeFolder(folder);
    const segments = [normalized, ...normalized.split(/[/.\\]/).map(value => value.replace(/^\[|\]$/g, '').trim())];
    return segments.some(segment => excluded.has(segment));
  });
}

function normalizeMessage(input, index) {
  const address = String(input.address || '').trim().toLowerCase();
  const domain = String(input.domain || address.split('@')[1] || '').trim().toLowerCase();
  const rootDomain = String(input.rootDomain || getDomain(domain, { allowPrivateDomains: true }) || domain).trim().toLowerCase();
  const folders = Array.isArray(input.folders) ? [...new Set(input.folders.map(String).filter(Boolean))] : [];
  const date = new Date(input.date);
  if (!input.id || !address.includes('@') || !domain || Number.isNaN(date.getTime())) throw new Error(`Invalid canonical message on line ${index + 1}.`);
  if (rootDomain !== domain && !domain.endsWith(`.${rootDomain}`)) throw new Error(`Invalid root domain for ${address}.`);
  return {
    id: String(input.id), address, domain, rootDomain, folders,
    displayName: String(input.displayName || ''),
    subject: String(input.subject || ''),
    listId: String(input.listId || ''),
    date,
    unread: input.unread !== false,
  };
}

function buildInventory(messages, options, now = new Date()) {
  const cutoff = new Date(now.getTime() - options.days * 24 * 60 * 60 * 1000);
  const byId = new Map();
  messages.map(normalizeMessage).forEach(message => {
    const existing = byId.get(message.id);
    if (existing) {
      existing.folders = [...new Set([...existing.folders, ...message.folders])];
      return;
    }
    byId.set(message.id, message);
  });
  const eligible = [...byId.values()].filter(message => message.unread && message.date >= cutoff && !isExcluded(message.folders));
  const groups = new Map();
  for (const message of eligible.sort((a, b) => b.date - a.date)) {
    if (!groups.has(message.address)) groups.set(message.address, { address: message.address, domain: message.domain, rootDomain: message.rootDomain, allMailUnread: 0, inboxUnread: 0, names: [], listIds: [], subjects: [], dates: [] });
    const group = groups.get(message.address);
    group.allMailUnread += 1;
    if (isInbox(message.folders)) group.inboxUnread += 1;
    if (message.displayName) group.names.push(message.displayName);
    if (message.listId) group.listIds.push(message.listId);
    if (message.subject && !group.subjects.includes(message.subject) && group.subjects.length < 8) group.subjects.push(message.subject);
    group.dates.push(message.date);
  }
  const rows = [...groups.values()].map(group => ({
    address: group.address,
    displayName: [...new Set(group.names)].join(' / '),
    listId: [...new Set(group.listIds)].join(' / '),
    domain: group.domain,
    rootDomain: group.rootDomain,
    allMailUnread: group.allMailUnread,
    inboxUnread: group.inboxUnread,
    subjects: group.subjects,
    oldest: new Date(Math.min(...group.dates)).toISOString(),
    newest: new Date(Math.max(...group.dates)).toISOString(),
  })).sort((a, b) => b.allMailUnread - a.allMailUnread || a.address.localeCompare(b.address));
  return {
    version: 1,
    account: options.account || '',
    provider: options.provider,
    windowDays: options.days,
    generatedAt: now.toISOString(),
    query: `unread metadata from the last ${options.days} days, excluding junk/system folders`,
    messageCount: eligible.length,
    rows,
  };
}

function readJsonl(file) {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(line => line.trim()).map((line, index) => {
    try { return JSON.parse(line); } catch (error) { throw new Error(`Invalid JSON on line ${index + 1}: ${error.message}`); }
  });
}

function writeInventory(dataDir, inventory) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dataDir, 0o700);
  const file = path.join(dataDir, 'inventory.json');
  fs.writeFileSync(file, `${JSON.stringify(inventory, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return file;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) return console.log('Usage: node ingest-messages.js [--data-dir PATH] [--days NUMBER] [--provider NAME] [--account ADDRESS]');
  const messagesFile = path.join(options.dataDir, 'messages.jsonl');
  const messages = readJsonl(messagesFile);
  fs.chmodSync(messagesFile, 0o600);
  const inventory = buildInventory(messages, options);
  const file = writeInventory(options.dataDir, inventory);
  console.log(JSON.stringify({ provider: inventory.provider, messages: inventory.messageCount, exactSenders: inventory.rows.length, inventory: file }, null, 2));
}

if (require.main === module) main();
module.exports = { parseArgs, normalizeFolder, isInbox, isExcluded, normalizeMessage, buildInventory, readJsonl, writeInventory };
