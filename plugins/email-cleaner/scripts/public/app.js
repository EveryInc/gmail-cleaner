'use strict';

const state = { rows: [], visible: [], decisions: {}, notes: {}, index: 0, filter: 'unreviewed', query: '', history: [], noteTimer: null };
const $ = id => document.getElementById(id);
const keyFor = domain => `root_domain:${domain.toLowerCase()}`;
const current = () => state.visible[state.index];
const decisionFor = row => state.decisions[keyFor(row.rootDomain)] || null;
const noteFor = row => state.notes[keyFor(row.rootDomain)] || null;
const format = number => Number(number).toLocaleString();
const escapeHtml = value => { const node = document.createElement('span'); node.textContent = String(value ?? ''); return node.innerHTML; };

function groupDomains(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.rootDomain)) groups.set(row.rootDomain, { rootDomain: row.rootDomain, allMailUnread: 0, inboxUnread: 0, addresses: [], names: [], listIds: [], subjects: [] });
    const group = groups.get(row.rootDomain);
    group.allMailUnread += row.allMailUnread;
    group.inboxUnread += row.inboxUnread;
    group.addresses.push({ address: row.address, domain: row.domain, count: row.allMailUnread });
    if (row.displayName) group.names.push(row.displayName);
    if (row.listId) group.listIds.push(row.listId);
    for (const subject of row.subjects) if (!group.subjects.includes(subject) && group.subjects.length < 8) group.subjects.push(subject);
  }
  return [...groups.values()].map(group => ({
    ...group,
    addresses: group.addresses.sort((a, b) => b.count - a.count || a.address.localeCompare(b.address)),
    names: [...new Set(group.names)].slice(0, 8),
    listIds: [...new Set(group.listIds)].slice(0, 8),
  })).sort((a, b) => b.allMailUnread - a.allMailUnread || a.rootDomain.localeCompare(b.rootDomain));
}

function applyFilters(preserveDomain) {
  const query = state.query.trim().toLowerCase();
  state.visible = state.rows.filter(row => {
    const decided = Boolean(decisionFor(row));
    const viewMatches = state.filter === 'all' || (state.filter === 'unreviewed' ? !decided : decided);
    const searchable = [row.rootDomain, ...row.names, ...row.listIds, ...row.subjects, ...row.addresses.map(item => item.address), noteFor(row)?.text || ''].join(' ').toLowerCase();
    return viewMatches && (!query || searchable.includes(query));
  });
  const preserved = preserveDomain ? state.visible.findIndex(row => row.rootDomain === preserveDomain) : -1;
  state.index = preserved >= 0 ? preserved : Math.min(state.index, Math.max(0, state.visible.length - 1));
  render();
}

function render() {
  const reviewed = state.rows.filter(decisionFor).length;
  const remaining = state.rows.length - reviewed;
  $('reviewedCount').textContent = `${format(reviewed)} reviewed`;
  $('remainingCount').textContent = `${format(remaining)} remaining`;
  $('progressBar').style.width = `${state.rows.length ? reviewed / state.rows.length * 100 : 0}%`;
  $('unreviewedBadge').textContent = format(remaining);
  $('decidedBadge').textContent = format(reviewed);
  $('allBadge').textContent = format(state.rows.length);
  $('position').textContent = String(state.visible.length ? state.index + 1 : 0).padStart(3, '0');
  $('totalPosition').textContent = String(state.visible.length).padStart(3, '0');
  const row = current();
  if (!row) {
    $('senderCard').classList.add('is-empty');
    $('emptyEyebrow').textContent = remaining ? 'NO MATCHES' : 'QUEUE CLEAR';
    $('emptyTitle').textContent = remaining ? 'No domains match this view.' : 'Every domain is reviewed.';
    $('emptyCopy').textContent = remaining ? 'Press F to switch views or Escape to clear search.' : 'Return to your AI and say you finished reviewing.';
    return;
  }
  $('senderCard').classList.remove('is-empty');
  $('allMailCount').textContent = format(row.allMailUnread);
  $('inboxCount').textContent = format(row.inboxUnread);
  $('address').textContent = row.rootDomain;
  const identities = [...row.names, ...row.listIds.map(value => `List: ${value}`)].slice(0, 5);
  $('displayName').textContent = `${row.addresses.length} exact sender${row.addresses.length === 1 ? '' : 's'}${identities.length ? ` · ${identities.join(' / ')}` : ''}`;
  $('addresses').innerHTML = row.addresses.slice(0, 14).map(item => `<span class="address-pill">${escapeHtml(item.address)} <b>${format(item.count)}</b></span>`).join('');
  $('subjects').innerHTML = row.subjects.slice(0, 6).map(subject => `<li>${escapeHtml(subject)}</li>`).join('') || '<li>No subject examples available</li>';
  const note = noteFor(row);
  $('exceptionText').value = note?.text || '';
  $('noteStatus').textContent = note ? 'Saved exception note' : 'Autosaves as you type';
  const decision = decisionFor(row);
  $('decisionStatus').className = `decision-status${decision ? ` ${decision.action}` : ''}`;
  $('decisionStatus').innerHTML = decision ? `<span>${decision.action === 'block' ? 'BLOCK DOMAIN' : 'SKIP DOMAIN'}</span><small>${escapeHtml(row.rootDomain)}</small>` : '<span>NO DECISION</span><small>Press B to block or S to skip</small>';
}

function toast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $('toast').classList.remove('show'), 1500);
}

async function request(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Request failed.');
  return result;
}

async function saveDecision(action) {
  const row = current();
  if (!row) return;
  try {
    const key = keyFor(row.rootDomain);
    const previous = state.decisions[key] || null;
    const result = await request('/api/decision', { method: 'POST', body: JSON.stringify({ domain: row.rootDomain, action }) });
    state.history.push({ domain: row.rootDomain, previous });
    state.decisions[key] = result.decision;
    toast(action === 'block' ? 'BLOCK DOMAIN' : 'SKIP DOMAIN');
    if (state.filter === 'unreviewed') applyFilters();
    else { state.index = Math.min(state.index + 1, state.visible.length - 1); render(); }
  } catch (error) { toast(error.message); }
}

async function saveNote(domain, text) {
  try {
    const result = await request('/api/note', { method: 'POST', body: JSON.stringify({ domain, text }) });
    const key = keyFor(domain);
    if (result.note) state.notes[key] = result.note; else delete state.notes[key];
    if (current()?.rootDomain === domain) $('noteStatus').textContent = result.note ? 'Saved exception note' : 'Autosaves as you type';
  } catch (error) { if (current()?.rootDomain === domain) $('noteStatus').textContent = error.message; }
}

async function undo() {
  const item = state.history.pop();
  if (!item) return toast('Nothing to undo');
  try {
    const key = keyFor(item.domain);
    if (item.previous) {
      const result = await request('/api/decision', { method: 'POST', body: JSON.stringify({ domain: item.domain, action: item.previous.action }) });
      state.decisions[key] = result.decision;
    } else {
      await request('/api/decision', { method: 'DELETE', body: JSON.stringify({ domain: item.domain }) });
      delete state.decisions[key];
    }
    toast('Decision undone');
    applyFilters(item.domain);
  } catch (error) { toast(error.message); }
}

function move(delta) {
  if (!state.visible.length) return;
  state.index = (state.index + delta + state.visible.length) % state.visible.length;
  render();
}

function cycleFilter() {
  const order = ['unreviewed', 'all', 'decided'];
  state.filter = order[(order.indexOf(state.filter) + 1) % order.length];
  document.querySelectorAll('.filter').forEach(button => button.classList.toggle('active', button.dataset.filter === state.filter));
  applyFilters();
}

document.addEventListener('keydown', event => {
  if ($('helpDialog').open) { if (['Escape', 'Enter', '?'].includes(event.key)) $('helpDialog').close(); return; }
  if (document.activeElement === $('exceptionText')) {
    if (event.key === 'Escape' || ((event.metaKey || event.ctrlKey) && event.key === 'Enter')) { event.preventDefault(); $('exceptionText').blur(); }
    return;
  }
  if (document.activeElement === $('search')) {
    if (event.key === 'Escape') { $('search').blur(); $('search').value = ''; state.query = ''; applyFilters(); }
    return;
  }
  const key = event.key.toLowerCase();
  if (event.key === '/') { event.preventDefault(); $('search').focus(); }
  else if (event.key === '?') $('helpDialog').showModal();
  else if (key === 'b') saveDecision('block');
  else if (key === 's') saveDecision('skip');
  else if (key === 'j' || event.key === 'ArrowDown') move(1);
  else if (key === 'k' || event.key === 'ArrowUp') move(-1);
  else if (key === 'z') undo();
  else if (key === 'f') cycleFilter();
});

document.querySelectorAll('.action').forEach(button => button.addEventListener('click', () => saveDecision(button.dataset.action)));
document.querySelectorAll('.filter').forEach(button => button.addEventListener('click', () => {
  state.filter = button.dataset.filter;
  document.querySelectorAll('.filter').forEach(item => item.classList.toggle('active', item === button));
  applyFilters();
}));
$('search').addEventListener('input', event => { state.query = event.target.value; applyFilters(); });
$('exceptionText').addEventListener('input', event => {
  const domain = current()?.rootDomain;
  if (!domain) return;
  $('noteStatus').textContent = 'Saving…';
  clearTimeout(state.noteTimer);
  state.noteTimer = setTimeout(() => saveNote(domain, event.target.value), 400);
});
$('helpButton').addEventListener('click', () => $('helpDialog').showModal());
$('closeHelp').addEventListener('click', () => $('helpDialog').close());

fetch('/api/inventory').then(response => response.json()).then(data => {
  if (!data.inventory) throw new Error(data.error || 'Inventory unavailable.');
  state.rows = groupDomains(data.inventory.rows);
  state.decisions = data.state.decisions || {};
  state.notes = data.state.notes || {};
  applyFilters();
}).catch(error => {
  $('senderCard').classList.add('is-empty');
  $('emptyEyebrow').textContent = 'LOAD ERROR';
  $('emptyTitle').textContent = 'Could not load inventory.';
  $('emptyCopy').textContent = error.message;
});
