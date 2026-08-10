'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildInventory } = require('../plugins/email-cleaner/scripts/ingest-messages');

test('builds an exact-sender inventory, merges duplicate IDs, and counts Inbox membership', () => {
  const messages = [
    { id: 'one', address: 'news@updates.example.co.uk', displayName: 'Example News', subject: 'Latest', date: '2026-08-07T12:00:00Z', unread: true, folders: ['Archive'] },
    { id: 'one', address: 'news@updates.example.co.uk', displayName: 'Example News', subject: 'Latest', date: '2026-08-07T12:00:00Z', unread: true, folders: ['INBOX'] },
    { id: 'two', address: 'news@updates.example.co.uk', displayName: 'Example News', subject: 'Earlier', date: '2026-08-06T12:00:00Z', unread: true, folders: ['INBOX'] },
  ];
  const inventory = buildInventory(messages, { days: 60, provider: 'fixture', account: 'alex@example.test' }, new Date('2026-08-08T12:00:00Z'));
  assert.equal(inventory.messageCount, 2);
  assert.equal(inventory.rows.length, 1);
  assert.equal(inventory.rows[0].rootDomain, 'example.co.uk');
  assert.equal(inventory.rows[0].allMailUnread, 2);
  assert.equal(inventory.rows[0].inboxUnread, 2);
});

test('excludes read, old, and junk-folder records', () => {
  const messages = [
    { id: 'read', address: 'a@example.com', subject: '', date: '2026-08-07T12:00:00Z', unread: false, folders: ['INBOX'] },
    { id: 'old', address: 'b@example.com', subject: '', date: '2025-01-01T12:00:00Z', unread: true, folders: ['INBOX'] },
    { id: 'junk', address: 'c@example.com', subject: '', date: '2026-08-07T12:00:00Z', unread: true, folders: ['[Provider]/Spam'] },
  ];
  const inventory = buildInventory(messages, { days: 60, provider: 'fixture', account: '' }, new Date('2026-08-08T12:00:00Z'));
  assert.equal(inventory.messageCount, 0);
  assert.deepEqual(inventory.rows, []);
});
