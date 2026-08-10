'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateInventory, decisionKey, reviewSummary } = require('../plugins/email-cleaner/scripts/lib/model');

function fixture() {
  return {
    version: 1,
    account: 'alex@example.test',
    rows: [
      { address: 'news@updates.example.test', domain: 'updates.example.test', rootDomain: 'example.test', allMailUnread: 7, inboxUnread: 2, subjects: ['A fictional newsletter'] },
      { address: 'alerts@service.test', domain: 'service.test', rootDomain: 'service.test', allMailUnread: 3, inboxUnread: 3, subjects: ['A fictional alert'] },
    ],
  };
}

test('validates and normalizes exact sender inventory', () => {
  const inventory = validateInventory(fixture());
  assert.equal(inventory.rows[0].address, 'news@updates.example.test');
  assert.equal(inventory.rows[0].rootDomain, 'example.test');
});

test('rejects duplicate exact senders', () => {
  const data = fixture();
  data.rows.push({ ...data.rows[0] });
  assert.throws(() => validateInventory(data), /duplicate exact sender/i);
});

test('rejects a root domain that is not a suffix of the sender domain', () => {
  const data = fixture();
  data.rows[0].rootDomain = 'unrelated.test';
  assert.throws(() => validateInventory(data), /not a suffix/i);
});

test('summarizes block, skip, and remaining decisions', () => {
  const inventory = validateInventory(fixture());
  const state = { decisions: { [decisionKey('example.test')]: { action: 'block' } } };
  assert.deepEqual(reviewSummary(inventory, state), { total: 2, block: 1, skip: 0, remaining: 1 });
});
