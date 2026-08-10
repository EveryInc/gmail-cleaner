#!/usr/bin/env node
'use strict';

const path = require('node:path');
const { ImapFlow } = require('imapflow');
const { buildInventory, writeInventory } = require('./ingest-messages');

function parseArgs(argv) {
  const out = { dataDir: path.resolve(process.cwd(), '.mailroom'), days: 60, folders: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--data-dir') out.dataDir = path.resolve(argv[++i]);
    else if (argv[i] === '--days') out.days = Number(argv[++i]);
    else if (argv[i] === '--folders') out.folders = String(argv[++i]).split(',').map(value => value.trim()).filter(Boolean);
    else if (argv[i] === '--help') out.help = true;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!Number.isInteger(out.days) || out.days < 1 || out.days > 3650) throw new Error('Days must be an integer between 1 and 3650.');
  return out;
}

function requireConfig(env = process.env) {
  const config = {
    host: env.EMAIL_IMAP_HOST,
    port: Number(env.EMAIL_IMAP_PORT || 993),
    secure: String(env.EMAIL_IMAP_SECURE || 'true').toLowerCase() !== 'false',
    user: env.EMAIL_IMAP_USER,
    pass: env.EMAIL_IMAP_PASSWORD,
  };
  if (!config.host || !config.user || !config.pass) throw new Error('Set EMAIL_IMAP_HOST, EMAIL_IMAP_USER, and EMAIL_IMAP_PASSWORD locally before running IMAP inventory.');
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) throw new Error('EMAIL_IMAP_PORT is invalid.');
  return config;
}

function selectFolders(entries, requested) {
  const selectable = entries.filter(entry => !entry.disabled && !entry.flags?.has('\\Noselect'));
  if (requested?.length) {
    const selected = requested.map(name => selectable.find(entry => entry.path === name));
    const missing = requested.filter((_, index) => !selected[index]);
    if (missing.length) throw new Error(`IMAP folders not found: ${missing.join(', ')}`);
    return selected;
  }
  const excludedUses = new Set(['\\Trash', '\\Junk', '\\Drafts', '\\Sent']);
  const allowed = selectable.filter(entry => !excludedUses.has(entry.specialUse));
  const all = allowed.find(entry => entry.specialUse === '\\All');
  const inbox = allowed.find(entry => entry.specialUse === '\\Inbox' || entry.path.toUpperCase() === 'INBOX');
  if (all) return [all, ...(inbox && inbox.path !== all.path ? [inbox] : [])];
  return allowed;
}

function parseListId(headers) {
  if (!headers) return '';
  const unfolded = headers.toString('utf8').replace(/\r?\n[ \t]+/g, ' ');
  const match = unfolded.match(/^list-id:\s*(?:[^<\r\n]*<)?([^>\s\r\n]+)>?/im);
  return match ? match[1].trim() : '';
}

async function fetchMessages(options, env = process.env) {
  const config = requireConfig(env);
  const client = new ImapFlow({ host: config.host, port: config.port, secure: config.secure, auth: { user: config.user, pass: config.pass }, logger: false });
  const cutoff = new Date(Date.now() - options.days * 24 * 60 * 60 * 1000);
  const collected = new Map();
  await client.connect();
  try {
    const folders = selectFolders(await client.list(), options.folders);
    if (!folders.length) throw new Error('No readable non-system IMAP folders were found.');
    for (const folder of folders) {
      const lock = await client.getMailboxLock(folder.path, { readOnly: true, description: 'Email Cleaner metadata inventory' });
      try {
        for await (const message of client.fetch({ seen: false, since: cutoff }, { uid: true, envelope: true, internalDate: true, labels: true, headers: ['list-id'] })) {
          const from = message.envelope?.from?.[0];
          if (!from?.address) continue;
          const id = message.emailId || message.envelope?.messageId || `${folder.path}:${message.uid}`;
          const labels = message.labels ? [...message.labels] : [];
          const foldersForMessage = [...new Set([folder.path, folder.specialUse || '', ...labels].filter(Boolean))];
          const existing = collected.get(id);
          if (existing) {
            existing.folders = [...new Set([...existing.folders, ...foldersForMessage])];
            continue;
          }
          collected.set(id, {
            id,
            address: from.address,
            displayName: from.name || '',
            subject: message.envelope?.subject || '',
            date: new Date(message.internalDate || message.envelope?.date || Date.now()).toISOString(),
            unread: true,
            folders: foldersForMessage,
            listId: parseListId(message.headers),
          });
        }
      } finally {
        lock.release();
      }
    }
    return { messages: [...collected.values()], account: config.user, host: config.host };
  } finally {
    await client.logout().catch(() => client.close());
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) return console.log('Usage: node ingest-imap.js [--data-dir PATH] [--days NUMBER] [--folders folder1,folder2]');
  const result = await fetchMessages(options);
  const inventory = buildInventory(result.messages, { days: options.days, provider: `imap:${result.host}`, account: result.account });
  const file = writeInventory(options.dataDir, inventory);
  console.log(JSON.stringify({ provider: inventory.provider, messages: inventory.messageCount, exactSenders: inventory.rows.length, inventory: file }, null, 2));
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { parseArgs, requireConfig, selectFolders, parseListId, fetchMessages };
