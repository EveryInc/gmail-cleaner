#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const RUNTIME_ARTIFACTS = new Set([
  'messages.jsonl',
  'inventory.json',
  'decisions.json',
  'exceptions.json',
  'email-policy.json',
  'rule-review.csv',
  'gmail-filters.xml',
  'email-cleaner.sieve',
]);
const ALLOWED_EMAILS = new Set(['noreply@github.com']);
const ALLOWED_CONNECTORS = new Set(['connector_2128aebfecb84f64a069897515042a44']);
const MAILBOX_RECORD_PATTERNS = [
  new RegExp(`"${['source', 'Address'].join('')}"\\s*:`),
  new RegExp(`"${['decided', 'At'].join('')}"\\s*:\\s*"20\\d{2}-`),
];

const EMAIL_PATTERN = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const LOCAL_PATH_PATTERNS = [
  /(?:^|[\s"'(=])\/Users\/[^/\s"'`]+(?:\/[^\r\n"'`]*)?/m,
  /(?:^|[\s"'(=])\/home\/[^/\s"'`]+(?:\/[^\r\n"'`]*)?/m,
  /(?:^|[\s"'(=])[a-z]:\\Users\\[^\\\s"'`]+(?:\\[^\r\n"'`]*)?/im,
];
const CREDENTIAL_PATTERNS = [
  /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/,
  /(?:AKIA|ASIA)[A-Z0-9]{16}/,
  /(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/,
  /sk-(?:proj-)?[A-Za-z0-9_-]{20,}/,
  /xox[baprs]-[A-Za-z0-9-]{20,}/,
  /AIza[0-9A-Za-z_-]{35}/,
];

function git(root, args, options = {}) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: options.encoding ?? 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function splitNull(value) {
  return value.split('\0').filter(Boolean);
}

function isAllowedEmail(email) {
  const normalized = email.toLowerCase();
  if (ALLOWED_EMAILS.has(normalized)) return true;
  const domain = normalized.slice(normalized.lastIndexOf('@') + 1);
  return domain === 'example.com'
    || domain === 'example.net'
    || domain === 'example.org'
    || domain.endsWith('.example.com')
    || domain.endsWith('.example.net')
    || domain.endsWith('.example.org')
    || domain === 'updates.example.co.uk'
    || domain.endsWith('.test');
}

function decodeUtf16BigEndian(buffer) {
  const content = buffer.subarray(2);
  const swapped = Buffer.alloc(content.length - (content.length % 2));
  for (let index = 0; index < swapped.length; index += 2) {
    swapped[index] = content[index + 1];
    swapped[index + 1] = content[index];
  }
  return swapped.toString('utf16le');
}

function scanText(content, location, addIssue) {
  const emails = content.match(EMAIL_PATTERN) || [];
  if (emails.some(email => !isAllowedEmail(email))) {
    addIssue('email-address', location);
  }

  if (LOCAL_PATH_PATTERNS.some(pattern => pattern.test(content))) {
    addIssue('local-path', location);
  }

  if (CREDENTIAL_PATTERNS.some(pattern => pattern.test(content))) {
    addIssue('credential', location);
  }

  const connectors = content.match(/connector_[a-f0-9]{32,64}/gi) || [];
  if (connectors.some(connector => !ALLOWED_CONNECTORS.has(connector.toLowerCase()))) {
    addIssue('connector-id', location);
  }

  if (MAILBOX_RECORD_PATTERNS.some(pattern => pattern.test(content))) {
    addIssue('mailbox-record', location);
  }
}

function scanBuffer(buffer, location, addIssue) {
  // Latin-1 preserves every ASCII byte even when binary data contains NULs.
  scanText(buffer.toString('latin1'), location, addIssue);
  if (buffer[0] === 0xff && buffer[1] === 0xfe) {
    scanText(buffer.subarray(2).toString('utf16le'), location, addIssue);
  } else if (buffer[0] === 0xfe && buffer[1] === 0xff) {
    scanText(decodeUtf16BigEndian(buffer), location, addIssue);
  }
}

function scanPath(file, location, addIssue) {
  const parts = file.split('/');
  if (parts.includes('.mailroom') || RUNTIME_ARTIFACTS.has(path.posix.basename(file).toLowerCase())) {
    addIssue('runtime-artifact', location);
  }
}

function readWorkingTreeFile(root, file) {
  const absolute = path.join(root, ...file.split('/'));
  const stat = fs.lstatSync(absolute);
  if (stat.isSymbolicLink()) return Buffer.from(fs.readlinkSync(absolute));
  return fs.readFileSync(absolute);
}

function treeEntries(root, commit) {
  const output = git(root, ['ls-tree', '-rz', '--full-tree', commit], { encoding: 'buffer' });
  return splitNull(output.toString('utf8')).map(record => {
    const tab = record.indexOf('\t');
    const metadata = record.slice(0, tab).split(' ');
    return { type: metadata[1], object: metadata[2], file: record.slice(tab + 1) };
  }).filter(entry => entry.type === 'blob');
}

function findPrivacyIssues(rootDirectory) {
  const root = fs.realpathSync(path.resolve(rootDirectory));
  const issues = [];
  const seenIssues = new Set();
  const scannedBlobs = new Set();
  const addIssue = (kind, location) => {
    const key = `${kind}\0${location}`;
    if (!seenIssues.has(key)) {
      seenIssues.add(key);
      issues.push({ kind, location });
    }
  };

  let topLevel;
  try {
    topLevel = fs.realpathSync(path.resolve(git(root, ['rev-parse', '--show-toplevel']).trim()));
  } catch {
    return [{ kind: 'repository', location: 'not a Git repository' }];
  }
  if (topLevel !== root) return [{ kind: 'repository', location: 'root must be the Git top level' }];

  if (git(root, ['rev-parse', '--is-shallow-repository']).trim() === 'true') {
    addIssue('incomplete-history', 'repository is a shallow clone');
  }

  for (const file of splitNull(git(root, ['ls-files', '-z']))) {
    const location = `working tree:${file}`;
    scanPath(file, location, addIssue);
    try {
      scanBuffer(readWorkingTreeFile(root, file), location, addIssue);
    } catch {
      addIssue('tracked-file', location);
    }
  }

  const commits = git(root, ['rev-list', '--all']).trim().split('\n').filter(Boolean);
  for (const commit of commits) {
    const shortCommit = commit.slice(0, 12);
    const metadata = git(root, ['show', '-s', '--format=%an%n%ae%n%cn%n%ce%n%B', commit]);
    scanText(metadata, `commit ${shortCommit}:metadata`, addIssue);

    for (const entry of treeEntries(root, commit)) {
      const location = `commit ${shortCommit}:${entry.file}`;
      scanPath(entry.file, location, addIssue);
      if (scannedBlobs.has(entry.object)) continue;
      scannedBlobs.add(entry.object);
      const buffer = git(root, ['cat-file', 'blob', entry.object], { encoding: 'buffer' });
      scanBuffer(buffer, location, addIssue);
    }
  }

  const tags = git(root, [
    'for-each-ref',
    '--format=%(objectname)%09%(objecttype)%09%(refname)',
    'refs/tags',
  ]).trim().split('\n').filter(Boolean).map(record => record.split('\t'));
  for (const [object, type, ref] of tags) {
    if (type !== 'tag') continue;
    const buffer = git(root, ['cat-file', 'tag', object], { encoding: 'buffer' });
    scanBuffer(buffer, `tag ${ref}:metadata`, addIssue);
  }

  return issues;
}

function validatePluginManifests(root) {
  const failures = [];
  const read = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  const codexMarketplace = read('.agents/plugins/marketplace.json');
  const claudeMarketplace = read('.claude-plugin/marketplace.json');
  read('plugins/email-cleaner/.app.json');
  const codexPlugin = read('plugins/email-cleaner/.codex-plugin/plugin.json');
  const claudePlugin = read('plugins/email-cleaner/.claude-plugin/plugin.json');
  if (codexMarketplace.name !== 'email-cleaner' || codexMarketplace.plugins?.[0]?.source?.path !== './plugins/email-cleaner') {
    failures.push('Codex marketplace does not point to the Email Cleaner plugin.');
  }
  if (claudeMarketplace.name !== 'email-cleaner' || claudeMarketplace.plugins?.[0]?.source !== './plugins/email-cleaner') {
    failures.push('Claude marketplace does not point to the Email Cleaner plugin.');
  }
  if (codexPlugin.name !== 'email-cleaner' || claudePlugin.name !== 'email-cleaner') {
    failures.push('Plugin manifests must use the email-cleaner identifier.');
  }
  const skill = fs.readFileSync(path.join(root, 'plugins/email-cleaner/skills/email-cleanup/SKILL.md'), 'utf8');
  if (!skill.startsWith('---\nname: email-cleanup\n')) failures.push('Shared skill name or frontmatter is invalid.');
  return failures;
}

function formatPrivacyIssue(issue) {
  const labels = {
    'connector-id': 'Unapproved connector ID',
    credential: 'Possible credential',
    'email-address': 'Non-public email address',
    'incomplete-history': 'Incomplete history',
    'local-path': 'Local filesystem path',
    'mailbox-record': 'Private mailbox record',
    repository: 'Repository validation error',
    'runtime-artifact': 'Private runtime artifact',
    'tracked-file': 'Unreadable tracked file',
  };
  return `${labels[issue.kind] || 'Privacy issue'}: ${issue.location}`;
}

function validatePublicTree(root) {
  return [
    ...findPrivacyIssues(root).map(formatPrivacyIssue),
    ...validatePluginManifests(root),
  ];
}

if (require.main === module) {
  const root = path.resolve(__dirname, '..');
  const failures = validatePublicTree(root);
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
  } else {
    console.log('Public tree and reachable history contain no known private artifacts.');
  }
}

module.exports = { findPrivacyIssues };
