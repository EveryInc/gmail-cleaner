'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateInventory, decisionKey } = require('../plugins/email-cleaner/scripts/lib/model');
const { buildArtifacts } = require('../plugins/email-cleaner/scripts/generate-rules');

function setup() {
  const inventory = validateInventory({
    version: 1,
    account: 'alex@example.test',
    rows: [
      { address: 'news@updates.example.test', domain: 'updates.example.test', rootDomain: 'example.test', allMailUnread: 7, inboxUnread: 2, subjects: [] },
      { address: 'alerts@service.test', domain: 'service.test', rootDomain: 'service.test', allMailUnread: 3, inboxUnread: 3, subjects: [] },
    ],
  });
  const state = {
    decisions: {
      [decisionKey('example.test')]: { action: 'block' },
      [decisionKey('service.test')]: { action: 'skip' },
    },
    notes: {
      [decisionKey('example.test')]: { text: 'Keep receipts.' },
    },
  };
  return { inventory, state };
}

test('generates portable, Gmail, and Sieve rules with a confirmed exception', () => {
  const { inventory, state } = setup();
  const exceptions = { version: 2, domains: { 'example.test': { keep: [{ field: 'subject', operator: 'contains', value: 'receipt' }], sourceNote: 'Keep receipts.' } } };
  const result = buildArtifacts(inventory, state, exceptions, new Date('2026-08-08T12:00:00.000Z'));
  assert.deepEqual(result.summary, { total: 2, block: 1, skip: 1, remaining: 0, exceptions: 1 });
  assert.match(result.gmailXml, /name='from' value='example\.test'/);
  assert.match(result.gmailXml, /subject:&quot;receipt&quot;/);
  assert.equal((result.gmailXml.match(/name='shouldTrash'/g) || []).length, 1);
  assert.doesNotMatch(result.gmailXml, /from' value='service\.test'/);
  assert.match(result.sieve, /address :domain :is "from" "example\.test"/);
  assert.match(result.sieve, /address :domain :matches "from" "\*\.example\.test"/);
  assert.match(result.sieve, /header :contains "Subject" "receipt"/);
  const policy = JSON.parse(result.policy);
  assert.equal(policy.rules[0].domain, 'example.test');
  assert.deepEqual(policy.skippedDomains, ['service.test']);
});

test('refuses to export an incomplete review', () => {
  const { inventory, state } = setup();
  delete state.decisions[decisionKey('service.test')];
  assert.throws(() => buildArtifacts(inventory, state, { version: 2, domains: {} }), /review is incomplete/i);
});

test('refuses blocked domains with uncompiled notes', () => {
  const { inventory, state } = setup();
  assert.throws(() => buildArtifacts(inventory, state, { version: 2, domains: {} }), /compile exception notes/i);
});
