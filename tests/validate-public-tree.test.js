'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { findPrivacyIssues } = require('../scripts/validate-public-tree');

function git(root, ...args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Fixture Author',
      GIT_AUTHOR_EMAIL: 'ci@example.test',
      GIT_COMMITTER_NAME: 'Fixture Author',
      GIT_COMMITTER_EMAIL: 'ci@example.test',
    },
  });
}

function makeRepository(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'email-cleaner-public-tree-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '--quiet');
  fs.writeFileSync(path.join(root, 'README.md'), '# Test repository\n');
  git(root, 'add', 'README.md');
  git(root, 'commit', '--quiet', '-m', 'Initial commit');
  return root;
}

function commitAll(root, message) {
  git(root, 'add', '--all');
  git(root, 'commit', '--quiet', '-m', message);
}

function commitAllAs(root, message, name, email) {
  git(root, 'add', '--all');
  execFileSync('git', ['commit', '--quiet', '-m', message], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: name,
      GIT_AUTHOR_EMAIL: email,
      GIT_COMMITTER_NAME: name,
      GIT_COMMITTER_EMAIL: email,
    },
  });
}

function issueKinds(root) {
  return findPrivacyIssues(root).map(issue => issue.kind);
}

test('ignores private runtime files that are present locally but not tracked', t => {
  const root = makeRepository(t);
  const dataDir = path.join(root, '.mailroom');
  fs.mkdirSync(dataDir);
  fs.writeFileSync(path.join(dataDir, 'messages.jsonl'), '{"private":true}\n');

  assert.deepEqual(findPrivacyIssues(root), []);
});

test('rejects every tracked runtime artifact format', t => {
  const root = makeRepository(t);
  const files = [
    'messages.jsonl',
    'inventory.json',
    'decisions.json',
    'exceptions.json',
    'email-policy.json',
    'rule-review.csv',
    'gmail-filters.xml',
    'email-cleaner.sieve',
  ];
  for (const file of files) fs.writeFileSync(path.join(root, file), 'private runtime output\n');
  commitAll(root, 'Add runtime output');

  const issues = findPrivacyIssues(root).filter(issue => issue.kind === 'runtime-artifact');
  assert.equal(issues.filter(issue => issue.location.startsWith('working tree:')).length, files.length);
  assert.equal(issues.filter(issue => issue.location.startsWith('commit ')).length, files.length);
});

test('checks removed files throughout reachable history', t => {
  const root = makeRepository(t);
  fs.writeFileSync(path.join(root, 'messages.jsonl'), '{"private":true}\n');
  commitAll(root, 'Add runtime data');
  fs.rmSync(path.join(root, 'messages.jsonl'));
  commitAll(root, 'Remove runtime data');

  assert.ok(issueKinds(root).includes('runtime-artifact'));
});

test('checks sensitive text removed from the current tree', t => {
  const root = makeRepository(t);
  const token = ['ghp_', 'R'.repeat(36)].join('');
  fs.writeFileSync(path.join(root, 'notes.txt'), `${token}\n`);
  commitAll(root, 'Add private note');
  fs.writeFileSync(path.join(root, 'notes.txt'), 'Public note\n');
  commitAll(root, 'Remove private note');

  assert.ok(issueKinds(root).includes('credential'));
});

test('checks sensitive content in committed HEAD when the working copy is safe', t => {
  const root = makeRepository(t);
  const privateAddress = ['head-owner', '@', 'mail.example'].join('');
  fs.writeFileSync(path.join(root, 'README.md'), `${privateAddress}\n`);
  commitAll(root, 'Add private owner');
  fs.writeFileSync(path.join(root, 'README.md'), '# Safe working copy\n');

  const issues = findPrivacyIssues(root);
  assert.ok(issues.some(issue => issue.kind === 'email-address' && issue.location.startsWith('commit ')));
});

test('checks uncommitted content in tracked files', t => {
  const root = makeRepository(t);
  const privateAddress = ['working-owner', '@', 'mail.example'].join('');
  fs.writeFileSync(path.join(root, 'README.md'), `${privateAddress}\n`);

  const issues = findPrivacyIssues(root);
  assert.ok(issues.some(issue => issue.kind === 'email-address' && issue.location === 'working tree:README.md'));
});

test('checks private author and committer metadata', t => {
  const root = makeRepository(t);
  const privateAddress = ['private-committer', '@', 'mail.example'].join('');
  fs.writeFileSync(path.join(root, 'metadata.txt'), 'Content is public\n');
  commitAllAs(root, 'Private identity', 'Private Committer', privateAddress);

  const issues = findPrivacyIssues(root);
  assert.ok(issues.some(issue => issue.kind === 'email-address' && issue.location.endsWith(':metadata')));
});

test('scans text content regardless of extension', t => {
  const root = makeRepository(t);
  const privateAddress = ['person', '@', 'mail.example'].join('');
  fs.writeFileSync(path.join(root, 'notes.toml'), `owner = "${privateAddress}"\n`);
  commitAll(root, 'Add notes');

  assert.ok(issueKinds(root).includes('email-address'));
});

test('detects local paths, private connector IDs, and high-confidence tokens', t => {
  const root = makeRepository(t);
  const localPath = ['/Users', '/someone', '/mail'].join('');
  const connector = ['connector_', 'a'.repeat(32)].join('');
  const token = ['ghp_', 'A'.repeat(36)].join('');
  fs.writeFileSync(path.join(root, 'config.txt'), `${localPath}\n${connector}\n${token}\n`);
  commitAll(root, 'Add private config');

  const kinds = issueKinds(root);
  assert.ok(kinds.includes('local-path'));
  assert.ok(kinds.includes('connector-id'));
  assert.ok(kinds.includes('credential'));
});

test('rejects personal GitHub noreply addresses', t => {
  const root = makeRepository(t);
  const privateAddress = ['12345+person', '@', ['users', 'noreply', 'github', 'com'].join('.')].join('');
  fs.writeFileSync(path.join(root, 'profile.txt'), `${privateAddress}\n`);
  git(root, 'add', 'profile.txt');

  assert.ok(issueKinds(root).includes('email-address'));
});

test('rejects the retired organization security contact', t => {
  const root = makeRepository(t);
  const retiredAddress = ['security', '@', 'every', '.', 'to'].join('');
  fs.writeFileSync(path.join(root, 'profile.txt'), `${retiredAddress}\n`);
  git(root, 'add', 'profile.txt');

  assert.ok(issueKinds(root).includes('email-address'));
});

test('detects ASCII credentials after NUL bytes', t => {
  const root = makeRepository(t);
  const token = ['ghp_', 'N'.repeat(36)].join('');
  fs.writeFileSync(path.join(root, 'binary.dat'), Buffer.concat([
    Buffer.from([0x00, 0x01, 0x00]),
    Buffer.from(token, 'ascii'),
  ]));
  git(root, 'add', 'binary.dat');

  assert.ok(issueKinds(root).includes('credential'));
});

test('detects credentials in BOM-marked UTF-16 text', t => {
  const root = makeRepository(t);
  const leToken = ['ghp_', 'L'.repeat(36)].join('');
  const beToken = ['ghp_', 'B'.repeat(36)].join('');
  const bigEndianContent = Buffer.from(beToken, 'utf16le');
  for (let index = 0; index < bigEndianContent.length; index += 2) {
    [bigEndianContent[index], bigEndianContent[index + 1]] = [bigEndianContent[index + 1], bigEndianContent[index]];
  }
  fs.writeFileSync(path.join(root, 'little-endian.dat'), Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from(leToken, 'utf16le'),
  ]));
  fs.writeFileSync(path.join(root, 'big-endian.dat'), Buffer.concat([
    Buffer.from([0xfe, 0xff]),
    bigEndianContent,
  ]));
  git(root, 'add', 'little-endian.dat', 'big-endian.dat');

  const issues = findPrivacyIssues(root);
  assert.ok(issues.some(issue => issue.kind === 'credential' && issue.location.endsWith('little-endian.dat')));
  assert.ok(issues.some(issue => issue.kind === 'credential' && issue.location.endsWith('big-endian.dat')));
});

test('checks annotated tagger and message metadata', t => {
  const root = makeRepository(t);
  const privateAddress = ['tag-owner', '@', 'mail.example'].join('');
  git(root, 'tag', '-a', 'private-metadata', '-m', `Contact ${privateAddress}`);

  const issues = findPrivacyIssues(root);
  assert.ok(issues.some(issue => issue.kind === 'email-address' && issue.location === 'tag refs/tags/private-metadata:metadata'));
});

test('allows reserved fixture addresses and the shared Gmail connector', t => {
  const root = makeRepository(t);
  const connector = ['connector_', '2128aebfecb84f64a069897515042a44'].join('');
  fs.writeFileSync(path.join(root, 'fixtures.txt'), `alex@example.test\nnews@example.com\n${connector}\n`);
  commitAll(root, 'Add public fixtures');

  assert.deepEqual(findPrivacyIssues(root), []);
});
