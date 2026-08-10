#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { readJson, validateInventory, normalizeState, decisionKey, domainsFromInventory, reviewSummary } = require('./lib/model');

function parseArgs(argv) {
  const out = { dataDir: path.resolve(process.cwd(), '.mailroom') };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--data-dir') out.dataDir = path.resolve(argv[++i]);
    else if (argv[i] === '--help') out.help = true;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return out;
}

function xml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}

function csv(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

function sieveString(value) {
  return `"${String(value).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

function validateExceptions(data) {
  if (!data) return { version: 2, domains: {} };
  if (data.version !== 2 || !data.domains || typeof data.domains !== 'object' || Array.isArray(data.domains)) {
    throw new Error('exceptions.json must use version 2 and contain a domains object.');
  }
  const allowed = new Set(['subject:contains', 'from:equals']);
  for (const [domain, item] of Object.entries(data.domains)) {
    if (!item || !Array.isArray(item.keep) || !item.keep.length) throw new Error(`Exception for ${domain} must contain at least one keep condition.`);
    for (const condition of item.keep) {
      const signature = `${condition.field}:${condition.operator}`;
      const value = String(condition.value || '').trim();
      if (!allowed.has(signature) || !value || value.length > 500 || /[\u0000-\u001f]/.test(value)) throw new Error(`Exception for ${domain} contains an unsupported or invalid condition.`);
      condition.value = value;
    }
  }
  return data;
}

function gmailCondition(condition) {
  const escaped = condition.value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
  if (condition.field === 'subject') return `subject:"${escaped}"`;
  if (condition.field === 'from') return `from:(${escaped})`;
  throw new Error(`Unsupported Gmail condition field: ${condition.field}`);
}

function sieveCondition(condition) {
  if (condition.field === 'subject') return `header :contains "Subject" ${sieveString(condition.value)}`;
  if (condition.field === 'from') return `address :is "from" ${sieveString(condition.value)}`;
  throw new Error(`Unsupported Sieve condition field: ${condition.field}`);
}

function buildArtifacts(inventory, state, rawExceptions, now = new Date()) {
  const exceptions = validateExceptions(rawExceptions);
  const summary = reviewSummary(inventory, state);
  if (summary.remaining) throw new Error(`Review is incomplete: ${summary.remaining} of ${summary.total} domains still need a decision.`);

  const domains = domainsFromInventory(inventory);
  const blocked = domains.filter(domain => state.decisions[decisionKey(domain)]?.action === 'block');
  const skipped = domains.filter(domain => state.decisions[decisionKey(domain)]?.action === 'skip');
  const orphanExceptions = Object.keys(exceptions.domains).filter(domain => !blocked.includes(domain));
  if (orphanExceptions.length) throw new Error(`Exceptions exist for domains that are not blocked: ${orphanExceptions.join(', ')}`);
  const unresolvedNotes = blocked.filter(domain => state.notes[decisionKey(domain)]?.text?.trim() && !exceptions.domains[domain]);
  if (unresolvedNotes.length) throw new Error(`Compile exception notes before export: ${unresolvedNotes.join(', ')}`);

  const updated = now.toISOString();
  const stamp = updated.replace(/\D/g, '').slice(0, 14);
  const gmailEntries = blocked.map((domain, index) => {
    const id = `${stamp}${String(index + 1).padStart(6, '0')}`;
    const keep = exceptions.domains[domain]?.keep || [];
    const gmailKeep = keep.map(gmailCondition).join(' OR ');
    return `  <entry>
    <category term='filter'/>
    <title>Mail Filter</title>
    <id>tag:mail.google.com,2008:filter:${id}</id>
    <updated>${updated}</updated>
    <content/>
    <apps:property name='from' value='${xml(domain)}'/>${gmailKeep ? `\n    <apps:property name='doesNotHaveTheWord' value='${xml(gmailKeep)}'/>` : ''}
    <apps:property name='shouldTrash' value='true'/>
  </entry>`;
  });
  const feedIds = blocked.map((_, index) => `z${stamp}${String(index + 1).padStart(6, '0')}`).join('*') || `z${stamp}000000`;
  const author = inventory.account ? `\n  <author>\n    <email>${xml(inventory.account)}</email>\n  </author>` : '';
  const gmailXml = `<?xml version='1.0' encoding='UTF-8'?>
<feed xmlns='http://www.w3.org/2005/Atom' xmlns:apps='http://schemas.google.com/apps/2006'>
  <title>Mail Filters</title>
  <id>tag:mail.google.com,2008:filters:${feedIds}</id>
  <updated>${updated}</updated>${author}
${gmailEntries.join('\n')}
</feed>
`;

  const sieveRules = blocked.map(domain => {
    const keep = exceptions.domains[domain]?.keep || [];
    const blockTest = `anyof(address :domain :is "from" ${sieveString(domain)}, address :domain :matches "from" ${sieveString(`*.${domain}`)})`;
    const test = keep.length ? `allof(\n    ${blockTest},\n    not anyof(\n      ${keep.map(sieveCondition).join(',\n      ')}\n    )\n  )` : blockTest;
    return `# Block ${domain}${keep.length ? ` with ${keep.length} keep exception${keep.length === 1 ? '' : 's'}` : ''}\nif ${test} {\n  fileinto "Trash";\n  stop;\n}`;
  });
  const sieve = `require ["fileinto"];\n\n# Generated by Email Cleaner on ${updated}.\n# Review the provider's Trash mailbox name before installing.\n\n${sieveRules.join('\n\n')}\n`;

  const policy = {
    version: 1,
    generatedAt: updated,
    source: { account: inventory.account || '', provider: inventory.provider || '', windowDays: inventory.windowDays || null },
    rules: blocked.map(domain => ({ domain, action: 'trash', keep: exceptions.domains[domain]?.keep || [], sourceNote: state.notes[decisionKey(domain)]?.text || '' })),
    skippedDomains: skipped,
  };
  const reviewRows = [
    ['decision', 'root_domain', 'action', 'keep_conditions', 'original_note'].map(csv).join(','),
    ...blocked.map(domain => ['Block', domain, 'Move future matching mail to Trash', JSON.stringify(exceptions.domains[domain]?.keep || []), state.notes[decisionKey(domain)]?.text || ''].map(csv).join(',')),
    ...skipped.map(domain => ['Skip', domain, 'No provider rule created', '[]', state.notes[decisionKey(domain)]?.text || ''].map(csv).join(',')),
  ];
  return { gmailXml, sieve, policy: `${JSON.stringify(policy, null, 2)}\n`, csv: `${reviewRows.join('\n')}\n`, summary: { ...summary, exceptions: Object.keys(exceptions.domains).length } };
}

function writeArtifacts(dataDir, artifacts) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const files = {
    policyFile: path.join(dataDir, 'email-policy.json'),
    reviewFile: path.join(dataDir, 'rule-review.csv'),
    gmailFile: path.join(dataDir, 'gmail-filters.xml'),
    sieveFile: path.join(dataDir, 'email-cleaner.sieve'),
  };
  fs.writeFileSync(files.policyFile, artifacts.policy, { mode: 0o600 });
  fs.writeFileSync(files.reviewFile, artifacts.csv, { mode: 0o600 });
  fs.writeFileSync(files.gmailFile, artifacts.gmailXml, { mode: 0o600 });
  fs.writeFileSync(files.sieveFile, artifacts.sieve, { mode: 0o600 });
  Object.values(files).forEach(file => fs.chmodSync(file, 0o600));
  return files;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) return console.log('Usage: node generate-rules.js [--data-dir PATH]');
  fs.mkdirSync(args.dataDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(args.dataDir, 0o700);
  const inventoryFile = path.join(args.dataDir, 'inventory.json');
  const decisionsFile = path.join(args.dataDir, 'decisions.json');
  fs.chmodSync(inventoryFile, 0o600);
  fs.chmodSync(decisionsFile, 0o600);
  const inventory = validateInventory(readJson(inventoryFile));
  const state = normalizeState(readJson(decisionsFile));
  const exceptionsFile = path.join(args.dataDir, 'exceptions.json');
  if (fs.existsSync(exceptionsFile)) fs.chmodSync(exceptionsFile, 0o600);
  const exceptions = fs.existsSync(exceptionsFile) ? readJson(exceptionsFile) : null;
  const artifacts = buildArtifacts(inventory, state, exceptions);
  const files = writeArtifacts(args.dataDir, artifacts);
  console.log(JSON.stringify({ ...artifacts.summary, ...files }, null, 2));
}

if (require.main === module) main();
module.exports = { parseArgs, xml, csv, sieveString, validateExceptions, gmailCondition, sieveCondition, buildArtifacts, writeArtifacts };
