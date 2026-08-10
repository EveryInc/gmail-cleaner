'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireConfig, selectFolders, parseListId } = require('../plugins/email-cleaner/scripts/ingest-imap');

test('requires IMAP credentials without echoing secret values', () => {
  assert.throws(() => requireConfig({ EMAIL_IMAP_PASSWORD: 'secret-value' }), error => {
    assert.doesNotMatch(error.message, /secret-value/);
    return true;
  });
});

test('prefers All Mail plus Inbox and excludes system folders', () => {
  const entries = [
    { path: 'INBOX', specialUse: '\\Inbox', flags: new Set() },
    { path: 'All Mail', specialUse: '\\All', flags: new Set() },
    { path: 'Sent', specialUse: '\\Sent', flags: new Set() },
  ];
  assert.deepEqual(selectFolders(entries, null).map(item => item.path), ['All Mail', 'INBOX']);
});

test('extracts a List-ID header without reading a message body', () => {
  assert.equal(parseListId(Buffer.from('List-ID: Example Weekly <weekly.example.com>\r\n')), 'weekly.example.com');
});
