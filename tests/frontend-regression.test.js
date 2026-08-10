'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('completion state hides the card without destroying interactive controls', () => {
  const source = fs.readFileSync(path.join(__dirname, '../plugins/email-cleaner/scripts/public/app.js'), 'utf8');
  assert.match(source, /classList\.add\('is-empty'\)/);
  assert.match(source, /classList\.remove\('is-empty'\)/);
  assert.doesNotMatch(source, /\$\('senderCard'\)\.innerHTML\s*=/);
});
