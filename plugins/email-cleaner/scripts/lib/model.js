'use strict';

const fs = require('node:fs');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read JSON from ${file}: ${error.message}`);
  }
}

function normalizeDomain(value) {
  return String(value || '').trim().toLowerCase().replace(/^@/, '').replace(/\.$/, '');
}

function validateInventory(data) {
  if (!data || data.version !== 1 || !Array.isArray(data.rows)) {
    throw new Error('inventory.json must use version 1 and contain a rows array.');
  }
  const seen = new Set();
  const rows = data.rows.map((row, index) => {
    const address = String(row.address || '').trim().toLowerCase();
    const domain = normalizeDomain(row.domain || address.split('@')[1]);
    const rootDomain = normalizeDomain(row.rootDomain || domain);
    if (!address.includes('@') || !domain || !rootDomain) throw new Error(`Inventory row ${index + 1} has an invalid sender address or domain.`);
    if (seen.has(address)) throw new Error(`Inventory contains duplicate exact sender: ${address}`);
    if (rootDomain !== domain && !domain.endsWith(`.${rootDomain}`)) throw new Error(`Root domain ${rootDomain} is not a suffix of ${domain}.`);
    seen.add(address);
    const allMailUnread = Number(row.allMailUnread || 0);
    const inboxUnread = Number(row.inboxUnread || 0);
    if (!Number.isSafeInteger(allMailUnread) || allMailUnread < 0 || !Number.isSafeInteger(inboxUnread) || inboxUnread < 0 || inboxUnread > allMailUnread) {
      throw new Error(`Inventory row ${index + 1} has invalid counts.`);
    }
    return {
      address,
      displayName: String(row.displayName || ''),
      listId: String(row.listId || ''),
      domain,
      rootDomain,
      allMailUnread,
      inboxUnread,
      subjects: Array.isArray(row.subjects) ? row.subjects.map(String).filter(Boolean).slice(0, 8) : [],
      oldest: row.oldest || null,
      newest: row.newest || null,
    };
  });
  return { ...data, rows };
}

function emptyState() {
  return { version: 1, updatedAt: null, decisions: {}, notes: {} };
}

function normalizeState(data) {
  if (!data || typeof data !== 'object') return emptyState();
  return { version: 1, updatedAt: data.updatedAt || null, decisions: data.decisions || {}, notes: data.notes || {} };
}

function decisionKey(domain) {
  return `root_domain:${normalizeDomain(domain)}`;
}

function domainsFromInventory(inventory) {
  return [...new Set(inventory.rows.map(row => row.rootDomain))].sort();
}

function reviewSummary(inventory, state) {
  const domains = domainsFromInventory(inventory);
  let block = 0;
  let skip = 0;
  for (const domain of domains) {
    const action = state.decisions[decisionKey(domain)]?.action;
    if (action === 'block') block += 1;
    if (action === 'skip') skip += 1;
  }
  return { total: domains.length, block, skip, remaining: domains.length - block - skip };
}

module.exports = { readJson, normalizeDomain, validateInventory, emptyState, normalizeState, decisionKey, domainsFromInventory, reviewSummary };
