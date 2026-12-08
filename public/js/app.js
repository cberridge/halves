import { parsePence, formatPence, amountProblem, computeBalances, summarise, settlementShares } from './money.js';
import { compareEntries, lentOrBorrowed } from './entries.js';
import { parseExpense, previewShares } from './expense-form.js';
import { entriesCsv } from './csv.js';
import { fitWithin, tabTitle } from './tab.js';
import { isConfigured } from './config.js';
import { browserEnv, pushAvailability } from './push.js';
import { reporter } from './error-report.js';

const DEMO = new URLSearchParams(location.search).has('demo');
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const todayISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);

// ---------- State ----------
const state = {
  user: undefined, // undefined = loading, null = signed out
  household: undefined,
  entries: [],
  showUnsynced: false, // see setEntries
  authMode: 'signin',
  busy: false,
  photoPath: null, // the Tab's header photo, as household.headerPhoto has it
  photoUrl: null, // where to show it from, once known
};
let backend;

// ---------- Error reports ----------
// Errors nobody would otherwise hear about go to the report-error function (#102). The backend sends them only
// on the live site. The version is the service worker's cache name, halves-<commit>.
const appVersion = globalThis.caches?.keys().then((keys) => keys.find((k) => k.startsWith('halves-'))).catch(() => undefined)
  ?? Promise.resolve(undefined);
const report = reporter((r) => appVersion.then((version) => backend?.reportError({ ...r, ...(version && { version }) })).catch(() => {}));
const reportError = (err, where) => report(err, { where, path: location.pathname });
addEventListener('error', (ev) => reportError(ev.error ?? ev.message, 'window.error'));
addEventListener('unhandledrejection', (ev) => reportError(ev.reason, 'unhandledrejection'));
let unsubHousehold = () => {};
let unsubEntries = () => {};

// Remember an invite link (?join=CODE) across the sign-up flow.
const params = new URLSearchParams(location.search);
if (params.get('join')) {
  sessionStorage.setItem('pendingJoin', params.get('join'));
  params.delete('join');
  history.replaceState(null, '', `${location.pathname}${params.toString() ? `?${params}` : ''}`);
}
// Someone with an invite is usually new, so start them on Create account.
if (sessionStorage.getItem('pendingJoin')) state.authMode = 'signup';

// ---------- Helpers ----------
const partnerOf = (hh, uid) => hh.members.find((m) => m !== uid);
const nameOf = (uid) => (uid === state.user?.uid ? 'You' : state.household?.names?.[uid] || 'Partner');

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 3500);
}

function friendlyError(err) {
  const code = err?.code || '';
  const map = {
    'auth/invalid-credential': 'Email or password is incorrect.',
    'auth/invalid-email': 'That email address doesn’t look right.',
    'auth/email-already-in-use': 'There’s already an account with that email. Try signing in.',
    'auth/weak-password': 'Use a password of at least 6 characters.',
    'auth/too-many-requests': 'Too many attempts. Wait a moment and try again.',
    'auth/network-request-failed': 'You appear to be offline.',
    'permission-denied': 'You don’t have permission to do that.',
    'unavailable': 'You appear to be offline.',
    'storage/unauthorized': 'You don’t have permission to do that.',
    'storage/retry-limit-exceeded': 'Couldn’t upload the photo. Check your connection and try again.',
    'storage/canceled': 'The upload was cancelled.',
    'messaging/permission-blocked': 'Notifications are blocked for Halves in your browser’s settings.',
  };
  return map[code] || err?.message || 'Something went wrong.';
}

// Fire-and-forget writes: Firestore updates the UI from its local cache straight away,
// and the promise only settles once the server confirms (never, while offline).
// The message waits a moment for that, so it can say whether the other person can see the change yet.
function write(promise, okMsg) {
  let said = !okMsg;
  const say = (msg) => { if (!said) toast(msg); said = true; };
  promise.then(() => say(okMsg), (err) => { said = true; reportError(err, 'save'); toast(friendlyError(err)); });
  setTimeout(() => say('Saved on this phone. Will sync when you’re back online'), syncGrace());
}

// Online, a write usually reaches the server well within a second. Only call it unsynced after that,
// or "Not synced" would flash up on every save.
const syncGrace = () => (navigator.onLine ? 1000 : 0);
let unsyncedTimer;

function setEntries(entries) {
  state.entries = entries;
  if (!entries.some((e) => e.unsynced)) {
    clearTimeout(unsyncedTimer);
    unsyncedTimer = undefined;
    state.showUnsynced = false;
  } else if (!state.showUnsynced) {
    unsyncedTimer ??= setTimeout(() => { state.showUnsynced = true; render(); }, syncGrace());
  }
  render();
}

const monthFmt = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' });
const dayFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const parseDate = (iso) => new Date(`${iso}T12:00:00`);

// ---------- Rendering ----------
function render() {
  const root = $('#app');
  if (!DEMO && !isConfigured) return (root.innerHTML = notConfiguredView());
  if (state.user === undefined || (state.user && state.household === undefined)) {
    return (root.innerHTML = '<div class="center muted">Loading…</div>');
  }
  if (!state.user) return (root.innerHTML = authView());
  if (!state.household) return (root.innerHTML = setupView());
  root.innerHTML = mainView();
}

function notConfiguredView() {
  return `
    <section class="card onboarding">
      <h1>Almost there</h1>
      <p>Add your Firebase settings to <code>js/config.js</code> to start using Halves. The README walks you through it.</p>
      <p><a class="btn" href="?demo">Try the demo</a></p>
    </section>`;
}

function authView() {
  const signup = state.authMode === 'signup';
  return `
    <section class="onboarding">
      <div class="brand"><img src="icons/icon.svg" alt="" width="64" height="64"><h1>Halves</h1></div>
      <p class="muted">Split bills between two, without the spreadsheet.</p>
      <form id="auth-form" class="card stack" novalidate>
        ${signup ? `<label class="field"><span>Your first name</span><input name="name" maxlength="40" autocomplete="given-name" required></label>` : ''}
        <label class="field"><span>Email</span><input name="email" type="email" autocomplete="email" required></label>
        <label class="field"><span>Password</span><input name="password" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" minlength="6" required></label>
        <p class="error" id="auth-error" role="alert"></p>
        <button class="btn wide" type="submit" ${state.busy ? 'disabled' : ''}>${signup ? 'Create account' : 'Sign in'}</button>
        ${signup ? '' : '<button class="link small" type="button" data-action="reset-password">Forgot password?</button>'}
      </form>
      <p class="center small">${signup ? 'Already have an account?' : 'New here?'}
        <button class="link" data-action="toggle-auth">${signup ? 'Sign in' : 'Create an account'}</button></p>
    </section>`;
}

function setupView() {
  const pending = sessionStorage.getItem('pendingJoin') || '';
  return `
    <section class="onboarding">
      <h1>Hi ${esc(state.user.name)}</h1>
      <p class="muted">Halves keeps one shared tab between two people.</p>
      <form id="join-form" class="card stack" novalidate>
        <h2>Join your partner</h2>
        <label class="field"><span>Invite code</span><input name="code" value="${esc(pending)}" autocomplete="off" autocapitalize="off" spellcheck="false" required></label>
        <p class="error" id="join-error" role="alert"></p>
        <button class="btn wide" type="submit" ${state.busy ? 'disabled' : ''}>Join</button>
      </form>
      <div class="divider"><span>or</span></div>
      <div class="card stack">
        <h2>Start a new shared tab</h2>
        <p class="muted small">You'll get a link to send to your partner.</p>
        <button class="btn secondary wide" data-action="create-household" ${state.busy ? 'disabled' : ''}>Start</button>
      </div>
      <p class="center small"><button class="link" data-action="sign-out">Sign out</button></p>
    </section>`;
}

function mainView() {
  const hh = state.household;
  const me = state.user.uid;
  const partner = partnerOf(hh, me);
  const ready = Boolean(partner);
  const summary = ready ? summarise(computeBalances(state.entries, hh.members)) : null;

  let balanceHtml;
  if (!ready) balanceHtml = `<p class="balance-label">Waiting for your partner to join</p>`;
  else if (!summary) balanceHtml = `<p class="balance-label">You're all settled up</p><p class="balance-amount settled">✓</p>`;
  else if (summary.from === me) balanceHtml = `<p class="balance-label">You owe ${esc(nameOf(partner))}</p><p class="balance-amount owe">${formatPence(summary.amount)}</p>`;
  else balanceHtml = `<p class="balance-label">${esc(nameOf(partner))} owes you</p><p class="balance-amount owed">${formatPence(summary.amount)}</p>`;

  const unsynced = state.showUnsynced ? state.entries.filter((e) => e.unsynced).length : 0;
  if (unsynced) balanceHtml += `<p class="muted small">includes ${unsynced} not yet synced</p>`;

  return `
    <header class="hero${state.photoUrl ? ' has-photo' : ''}">
      ${state.photoUrl ? `<img class="hero-photo" src="${esc(state.photoUrl)}" alt="" crossorigin="anonymous">` : ''}
      <h1>${esc(tabTitle(hh.names, hh.members, me))}</h1>
      <button class="icon-btn hero-btn" data-action="open-menu" aria-label="Settings">
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
      </button>
    </header>
    <section class="balance card">
      ${balanceHtml}
      ${ready && summary ? `<button class="btn secondary" data-action="settle">Settle up</button>` : ''}
    </section>
    ${ready ? '' : inviteCard()}
    ${installHint()}
    ${notifyPrompt(partner)}
    <section class="history">${ready ? historyView() : ''}</section>
    ${ready ? `<button class="fab" data-action="add-expense" aria-label="Add expense"><svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg><span>Add expense</span></button>` : ''}
  `;
}

function inviteLink() {
  return `${location.origin}${location.pathname}?join=${encodeURIComponent(state.household.id)}`;
}

function inviteCard() {
  return `
    <section class="card stack invite">
      <h2>Invite your partner</h2>
      <p class="muted small">Send them this link. Once they've joined, you can start adding expenses.</p>
      <code class="code">${esc(state.household.id)}</code>
      <button class="btn wide" data-action="share-invite">Share invite link</button>
    </section>`;
}

/** How this device can install Halves: 'installed', 'prompt' (the browser offers it), 'ios' or 'manual'. */
function installMethod() {
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) return 'installed';
  if (/iphone|ipad|ipod/i.test(navigator.userAgent)) return 'ios';
  return deferredInstall ? 'prompt' : 'manual';
}

const IOS_INSTALL_STEPS = 'tap <strong>Share</strong> then <strong>Add to Home Screen</strong>';

function installHint() {
  if (localStorage.getItem('hideInstallHint')) return '';
  const dismiss = '<button class="link small" data-action="hide-hint">Dismiss</button>';
  switch (installMethod()) {
    case 'ios': return `<aside class="hint">Install Halves: ${IOS_INSTALL_STEPS}. ${dismiss}</aside>`;
    case 'prompt': return `<aside class="hint">Install Halves on this device. <button class="link small" data-action="install">Install</button> ${dismiss}</aside>`;
    default: return '';
  }
}

/** The Settings sheet's install option, which stays there after the hint is dismissed. */
function installSetting() {
  switch (installMethod()) {
    case 'prompt': return '<button class="btn secondary wide" data-action="install">Install Halves</button>';
    case 'ios': return `<p class="hint">To install Halves, ${IOS_INSTALL_STEPS}.</p>`;
    case 'manual': return '<p class="hint">To install Halves, open your browser’s menu and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</p>';
    default: return '';
  }
}

function historyView() {
  const me = state.user.uid;
  const sorted = state.entries.filter((e) => !e.deleted || state.showUnsynced).sort((a, b) => compareEntries(b, a)); // newest first
  if (!sorted.length) {
    return `<div class="empty"><p>No expenses yet.</p><p class="muted small">Tap <strong>Add expense</strong> to record your first one.</p></div>`;
  }

  let html = '';
  let month = '';
  for (const e of sorted) {
    const m = monthFmt.format(parseDate(e.date));
    if (m !== month) {
      if (month) html += '</ul>';
      html += `<h3 class="month">${m}</h3><ul class="list">`;
      month = m;
    }
    html += e.kind === 'settlement' ? settlementRow(e, me) : expenseRow(e, me);
  }
  return `${html}</ul>`;
}

// A deleted entry is only listed until the delete syncs, so it can't be opened.
const rowAttrs = (e) => `data-action="edit" data-id="${esc(e.id)}" ${e.deleted ? 'disabled' : ''}`;
const rowTitle = (e, html) => `<strong>${e.deleted ? `<del>${html}</del>` : html}</strong>`;
const unsyncedTag = (e) => (e.unsynced && state.showUnsynced ? '<span class="tag">Not synced</span>' : '');

function expenseRow(e, me) {
  const iPaid = e.paidBy === me;
  const { lent, pence } = lentOrBorrowed(e, me);
  const right = pence === 0
    ? `<span class="muted small">no balance</span>`
    : `<span class="small ${lent ? 'owed' : 'owe'}">${lent ? 'you lent' : 'you borrowed'}</span><strong class="${lent ? 'owed' : 'owe'}">${formatPence(pence)}</strong>`;
  return `
    <li><button class="entry" ${rowAttrs(e)}>
      <span class="date">${dayFmt.format(parseDate(e.date)).replace(' ', '<br>')}</span>
      <span class="what">${rowTitle(e, esc(e.description))}<span class="muted small">${iPaid ? 'You' : esc(nameOf(e.paidBy))} paid ${formatPence(e.amount)}${splitLabel(e)}</span>${unsyncedTag(e)}</span>
      <span class="net">${right}</span>
    </button></li>`;
}

function splitLabel(e) {
  if (!e.split || e.split.type === 'equal') return '';
  const me = state.user.uid;
  return ` · you ${formatPence(e.shares[me] || 0)}`;
}

function settlementRow(e, me) {
  const to = Object.keys(e.shares)[0];
  return `
    <li><button class="entry settlement" ${rowAttrs(e)}>
      <span class="date">${dayFmt.format(parseDate(e.date)).replace(' ', '<br>')}</span>
      <span class="what">${rowTitle(e, `${esc(nameOf(e.paidBy))} paid ${esc(to === me ? 'you' : nameOf(to))}`)}<span class="muted small">Payment</span>${unsyncedTag(e)}</span>
      <span class="net"><strong>${formatPence(e.amount)}</strong></span>
    </button></li>`;
}

// ---------- Expense sheet ----------
const entrySheet = $('#entry-sheet');
const entryForm = $('#entry-form');
let editingId = null;

function segRadios(name, options, checked) {
  return options.map(([value, label]) =>
    `<label><input type="radio" name="${name}" value="${esc(value)}" ${value === checked ? 'checked' : ''}><span>${esc(label)}</span></label>`).join('');
}

function openExpense(entry) {
  const me = state.user.uid;
  const partner = partnerOf(state.household, me);
  editingId = entry?.id || null;
  entryForm.reset();
  $('#entry-title').textContent = entry ? 'Edit expense' : 'Add expense';
  $('#delete-entry').hidden = !entry;
  $('#entry-error').textContent = '';
  $('#paid-by').innerHTML = segRadios('paidBy', [[me, 'You'], [partner, nameOf(partner)]], entry?.paidBy || me);

  const f = entryForm.elements;
  f.description.value = entry?.description || '';
  f.amount.value = entry ? (entry.amount / 100).toFixed(2) : '';
  f.date.value = entry?.date || todayISO();
  const split = entry?.split || { type: 'equal' };
  f.splitType.value = split.type;
  if (split.type === 'percent') {
    f.splitValue.value = split.uid === me ? split.percent : 100 - split.percent;
  } else if (split.type === 'exact') {
    f.splitValue.value = ((entry.shares[me] || 0) / 100).toFixed(2);
  }
  updateSplitUi();
  entrySheet.showModal();
  if (!entry) setTimeout(() => f.description.focus(), 50);
}

/** What's typed in the expense sheet, as parseExpense takes it. */
function expenseValues() {
  const f = entryForm.elements;
  return {
    description: f.description.value, amount: f.amount.value, date: f.date.value,
    paidBy: f.paidBy.value, splitType: f.splitType.value, splitValue: f.splitValue.value,
  };
}

const expenseTab = () => ({ me: state.user.uid, members: state.household.members });

function updateSplitUi() {
  const f = entryForm.elements;
  const type = f.splitType.value;
  const detail = $('#split-detail');
  detail.hidden = type === 'equal';
  $('#split-detail-label').textContent = type === 'percent' ? 'Your share (%)' : 'Your share (£)';
  f.splitValue.placeholder = type === 'percent' ? '50' : '0.00';

  const me = state.user.uid;
  const partner = partnerOf(state.household, me);
  const shares = previewShares(expenseValues(), expenseTab());
  $('#split-preview').textContent = shares ? `You ${formatPence(shares[me])} · ${nameOf(partner)} ${formatPence(shares[partner])}` : '';
}

entryForm.addEventListener('input', updateSplitUi);
entryForm.addEventListener('change', updateSplitUi);
entryForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const { entry, error } = parseExpense(expenseValues(), expenseTab());
  if (error) return ($('#entry-error').textContent = error);
  write(backend.saveEntry(state.household.id, { ...entry, ...(editingId && { id: editingId }) }, state.user), editingId ? 'Expense updated' : 'Expense added');
  entrySheet.close();
});
$('#delete-entry').addEventListener('click', () => {
  if (!editingId || !confirm('Delete this expense?')) return;
  write(backend.deleteEntry(state.household.id, state.entries.find((e) => e.id === editingId)), 'Expense deleted');
  entrySheet.close();
});

// ---------- Settle sheet ----------
const settleSheet = $('#settle-sheet');
const settleForm = $('#settle-form');
let editingSettlementId = null;

function openSettle(existing) {
  const me = state.user.uid;
  const partner = partnerOf(state.household, me);
  const summary = summarise(computeBalances(state.entries, state.household.members));
  editingSettlementId = existing?.id || null;
  settleForm.reset();
  $('#settle-error').textContent = '';
  $('#delete-settlement').hidden = !existing;
  $('#settle-title').textContent = existing ? 'Edit payment' : 'Settle up';

  const payer = existing?.paidBy || summary?.from || me;
  $('#settle-direction').innerHTML = segRadios('from', [[me, `You paid ${nameOf(partner)}`], [partner, `${nameOf(partner)} paid you`]], payer);
  const f = settleForm.elements;
  f.amount.value = existing ? (existing.amount / 100).toFixed(2) : summary ? (summary.amount / 100).toFixed(2) : '';
  f.date.value = existing?.date || todayISO();
  settleSheet.showModal();
}

settleForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const f = settleForm.elements;
  const amount = parsePence(f.amount.value);
  const problem = amountProblem(amount, '20.00');
  if (problem) return ($('#settle-error').textContent = problem);
  if (!f.date.value) return ($('#settle-error').textContent = 'Pick a date.');
  const from = f.from.value;
  const to = partnerOf(state.household, from);
  const entry = { kind: 'settlement', description: 'Payment', amount, ...settlementShares(from, to, amount), date: f.date.value };
  write(backend.saveEntry(state.household.id, { ...entry, ...(editingSettlementId && { id: editingSettlementId }) }, state.user), 'Payment recorded');
  settleSheet.close();
});
$('#delete-settlement').addEventListener('click', () => {
  if (!editingSettlementId || !confirm('Delete this payment?')) return;
  write(backend.deleteEntry(state.household.id, state.entries.find((e) => e.id === editingSettlementId)), 'Payment deleted');
  settleSheet.close();
});

// ---------- Menu ----------
function openMenu() {
  const hh = state.household;
  const partner = partnerOf(hh, state.user.uid);
  $('#menu-body').innerHTML = `
    <div class="stack">
      <p>Signed in as <strong>${esc(myName())}</strong><br><span class="muted small">${esc(state.user.email)}</span></p>
      <button class="btn secondary wide" data-action="change-name">Change name</button>
      <button class="btn secondary wide" data-action="change-email">Change email</button>
      <p>Sharing with <strong>${partner ? esc(nameOf(partner)) : 'nobody yet'}</strong></p>
      ${partner ? '' : `<button class="btn wide" data-action="share-invite">Share invite link</button>`}
      ${notifySetting(partner)}
      ${photoSetting()}
      <button class="btn secondary wide" data-action="export-csv">Export as CSV</button>
      ${installSetting()}
      ${liveEntries().length ? '<button class="btn danger wide" data-action="clear-entries">Delete all entries</button>' : ''}
      <button class="btn danger wide" data-action="sign-out">Sign out</button>
      ${adminSetting()}
      ${DEMO ? '<p class="muted small">Demo mode — nothing is saved.</p>' : ''}
    </div>`;
  $('#menu-sheet').showModal();
}

// The name your partner sees. The Tab's copy is the one that counts; the sign-in profile follows it.
const myName = () => state.household?.names?.[state.user.uid] || state.user.name;

// ---------- Change name ----------
const nameSheet = $('#name-sheet');
const NAME_MAX = 40;

function openChangeName() {
  if (!navigator.onLine) return toast('Connect to the internet to change your name');
  const f = $('#name-form');
  f.elements.name.value = myName();
  $('#name-error').textContent = '';
  $('#menu-sheet').close();
  nameSheet.showModal();
  setTimeout(() => f.elements.name.select(), 50);
}

$('#name-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const form = ev.target;
  const name = form.elements.name.value.trim().replace(/\s+/g, ' ');
  const err = $('#name-error');
  if (!name) return (err.textContent = 'Enter your first name.');
  if (name.length > NAME_MAX) return (err.textContent = `Keep it to ${NAME_MAX} characters.`);
  if (name === myName()) return nameSheet.close();
  // Both copies need the server, so wait for it rather than leave them disagreeing.
  const save = form.querySelector('[type=submit]');
  save.disabled = true;
  try {
    await backend.changeName(state.household, name);
    state.user = { ...state.user, name };
    nameSheet.close();
    render();
    toast('Name changed');
  } catch (e) {
    reportError(e, 'change-name');
    err.textContent = friendlyError(e);
  } finally {
    save.disabled = false;
  }
});

// ---------- Change email ----------
const emailSheet = $('#email-sheet');
const emailForm = $('#email-form');
const looksLikeEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

function openChangeEmail() {
  if (!navigator.onLine) return toast('You need to be online to change your email');
  $('#email-fields').innerHTML = `
    <label class="field">
      <span>New email</span>
      <input name="email" type="email" autocomplete="email" inputmode="email" autocapitalize="off" spellcheck="false" required>
    </label>
    <label class="field">
      <span>Current password</span>
      <input name="password" type="password" autocomplete="current-password" required>
    </label>
    <p class="muted small">We’ll email a link to the new address. Your email changes once you click it.</p>`;
  emailForm.classList.remove('sent');
  $('#email-error').textContent = '';
  $('#menu-sheet').close();
  emailSheet.showModal();
  setTimeout(() => emailForm.elements.email.focus(), 50);
}

emailSheet.addEventListener('close', () => { $('#email-fields').innerHTML = ''; });

emailForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = emailForm.elements;
  const email = f.email.value.trim();
  const current = state.user.email;
  const err = $('#email-error');
  if (!looksLikeEmail(email)) return (err.textContent = 'That email address doesn’t look right.');
  if (email.toLowerCase() === current.toLowerCase()) return (err.textContent = 'That’s already your email.');
  if (!f.password.value) return (err.textContent = 'Enter your current password.');
  if (!navigator.onLine) return (err.textContent = 'You need to be online to change your email.');
  const save = emailForm.querySelector('[type=submit]');
  save.disabled = true;
  try {
    await backend.changeEmail(f.password.value, email);
    err.textContent = '';
    $('#email-sent').innerHTML = `Check <strong>${esc(email)}</strong> for a link to confirm the change. Until you click it, sign in with <strong>${esc(current)}</strong>.`;
    emailForm.classList.add('sent');
  } catch (e) {
    reportError(e, 'change-email');
    const wrongPassword = ['auth/invalid-credential', 'auth/wrong-password'].includes(e?.code);
    err.textContent = wrongPassword ? 'That password isn’t right.' : friendlyError(e);
  } finally {
    save.disabled = false;
    f.password.value = '';
  }
});

// Entries that are still there, leaving out deletes that haven't synced yet.
const liveEntries = () => state.entries.filter((e) => !e.deleted);

// ---------- Delete all entries ----------
const clearSheet = $('#clear-sheet');

function openClear() {
  const entries = liveEntries();
  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const expenses = entries.filter((e) => e.kind !== 'settlement').length;
  const payments = entries.length - expenses;
  const partner = partnerOf(state.household, state.user.uid);
  const what = [expenses && count(expenses, 'expense'), payments && count(payments, 'payment')].filter(Boolean).join(' and ');
  $('#clear-detail').innerHTML = `This deletes ${what} for both of you${partner ? `, so ${esc(nameOf(partner))} loses them too` : ''}. You can’t undo it.`;
  $('#menu-sheet').close();
  clearSheet.showModal();
}

$('#confirm-clear').addEventListener('click', () => {
  write(backend.deleteEntries(state.household.id, liveEntries()), 'All entries deleted');
  clearSheet.close();
});

// ---------- Deleting the Tab ----------
// Whoever started the Tab is its administrator (#137), and only they can delete it, for both people.
const adminOf = (hh) => hh.members[0];

function adminSetting() {
  const admin = adminOf(state.household);
  if (admin !== state.user.uid) {
    return `<p class="muted small">${esc(nameOf(admin))} started this Tab, so only they can delete it.</p>`;
  }
  return `<div class="stack danger-zone">
      <p class="muted small">You started this Tab, so you’re its administrator.</p>
      <button class="btn danger wide" data-action="delete-tab">Delete this Tab</button>
    </div>`;
}

const deleteTabSheet = $('#delete-tab-sheet');

function openDeleteTab() {
  const partner = partnerOf(state.household, state.user.uid);
  $('#delete-tab-detail').innerHTML = partner
    ? `This deletes the Tab for you and ${esc(nameOf(partner))}: every expense and payment, and the photo. You’ll both keep your accounts. You can’t undo it.`
    : 'This deletes the Tab: every expense and payment, and the photo. You’ll keep your account. You can’t undo it.';
  $('#delete-tab-error').textContent = '';
  $('#menu-sheet').close();
  deleteTabSheet.showModal();
}

$('#confirm-delete-tab').addEventListener('click', async (ev) => {
  const error = $('#delete-tab-error');
  if (!navigator.onLine) return (error.textContent = 'You need to be online to delete the Tab.');
  // Unlike other writes, wait for this one: it needs the server, and it should be seen to finish.
  const button = ev.currentTarget;
  button.disabled = true;
  button.textContent = 'Deleting…';
  try {
    await backend.deleteTab(state.household);
    deleteTabSheet.close();
    toast('Tab deleted');
  } catch (e) {
    reportError(e, 'delete-tab');
    error.textContent = `Couldn’t delete everything: ${friendlyError(e)} Try again.`;
  } finally {
    button.disabled = false;
    button.textContent = 'Delete this Tab';
  }
});

// ---------- Notifications ----------
// Notifications are on by default, but a browser only shows them once the person allows it, from a tap. So the
// Tab asks once (#123), and Settings has the switch.
const HIDE_NOTIFY_PROMPT = 'hideNotifyPrompt';

function notifySetting(partner) {
  if (!partner) return '';
  const them = esc(nameOf(partner));
  switch (DEMO ? 'available' : pushAvailability(browserEnv())) {
    case 'available': return `<label class="toggle"><span>Notify me when ${them} adds something</span>
      <input type="checkbox" role="switch" data-action="toggle-push" ${backend.pushEnabled(state.household) ? 'checked' : ''}></label>`;
    case 'install-first': return `<p class="hint">To be notified when ${them} adds something, add Halves to your Home Screen first.</p>`;
    case 'blocked': return `<p class="hint">Notifications are blocked for Halves. To be told when ${them} adds something, allow them in your browser’s settings.</p>`;
    default: return '';
  }
}

/** The Tab's one-off offer to turn notifications on. Not shown if they're on, turned off, or can't be. */
function notifyPrompt(partner) {
  if (!partner || localStorage.getItem(HIDE_NOTIFY_PROMPT) || backend.pushEnabled(state.household)) return '';
  // Allowed already, but not on here: the person turned them off.
  if (!DEMO && (pushAvailability(browserEnv()) !== 'available' || Notification.permission === 'granted')) return '';
  return `
    <section class="card stack notify-prompt">
      <p>Get a notification when ${esc(nameOf(partner))} adds something?</p>
      <div class="row-2">
        <button class="btn secondary" data-action="hide-notify-prompt">Not now</button>
        <button class="btn" data-action="notify-on">Turn on</button>
      </div>
    </section>`;
}

/** Asks for permission and turns notifications on. Call straight from a tap. Resolves whether they're on. */
async function turnOnPush() {
  const household = state.household;
  if (!navigator.onLine) {
    toast('Connect to the internet to turn on notifications');
    return false;
  }
  try {
    if (!DEMO) {
      // Browsers only ask from a tap, so this must come before anything else is awaited.
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        if (permission === 'denied' && $('#menu-sheet').open) openMenu();
        return false;
      }
    }
    await backend.enablePush(household);
    toast(`You’ll be notified when ${nameOf(partnerOf(household, state.user.uid))} adds something`);
    return true;
  } catch (err) {
    toast(friendlyError(err));
    return false;
  }
}

async function togglePush(input) {
  if (!input.checked) {
    localStorage.setItem(HIDE_NOTIFY_PROMPT, '1');
    backend.disablePush(state.household).catch(() => {});
    render();
    return toast('Notifications off');
  }
  input.disabled = true;
  input.checked = await turnOnPush();
  input.disabled = false;
  render();
}

async function notifyOn(button) {
  button.disabled = true;
  await turnOnPush();
  render();
}

function photoSetting() {
  if (!state.household.headerPhoto) return '<button class="btn secondary wide" data-action="choose-photo">Add header photo</button>';
  return `<div role="group" aria-labelledby="photo-label">
    <p class="setting-label" id="photo-label">Header photo</p>
    <div class="row-2">
      <button class="btn secondary" data-action="choose-photo">Change photo</button>
      <button class="btn secondary" data-action="remove-photo">Remove photo</button>
    </div>
  </div>`;
}

function exportCsv() {
  const me = state.user.uid;
  const partner = partnerOf(state.household, me);
  const csv = entriesCsv(state.entries, { me, partner, names: state.household.names, myLabel: nameOf(me), partnerLabel: nameOf(partner) });
  const blob = new Blob([csv], { type: 'text/csv' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `halves-${todayISO()}.csv` });
  a.click();
  URL.revokeObjectURL(a.href);
}

async function shareInvite() {
  const url = inviteLink();
  const text = `Join me on Halves so we can split bills: ${url}`;
  try {
    if (navigator.share) await navigator.share({ title: 'Halves', text, url });
    else { await navigator.clipboard.writeText(url); toast('Invite link copied'); }
  } catch (err) {
    if (err.name !== 'AbortError') toast('Couldn’t share. Copy the code instead.');
  }
}

// ---------- Header photo ----------
const PHOTO_MAX_SIDE = 1200; // px
const PHOTO_MAX_BYTES = 300 * 1024; // storage.rules allows up to 500 KB

/** Follows household.headerPhoto: finds where to show it from, then redraws. */
function followPhoto(hh) {
  const path = hh?.headerPhoto || null;
  if (path === state.photoPath) return;
  state.photoPath = path;
  state.photoUrl = null;
  if (!path) return;
  // Offline, before this phone has ever shown it, there's no address: keep the no-photo look.
  backend.headerPhotoUrl(path).then((url) => {
    if (state.photoPath !== path) return;
    state.photoUrl = url;
    render();
  }, () => {});
}

// If the photo can't be shown (say it's offline and was never cached), fall back to the no-photo look.
document.addEventListener('error', (ev) => {
  if (!ev.target.classList?.contains('hero-photo')) return;
  state.photoUrl = null;
  render();
}, true);

/** Shrinks a photo to a JPEG small enough to upload quickly on mobile data. */
async function compressPhoto(file) {
  const bitmap = await createImageBitmap(file);
  const { width, height } = fitWithin(bitmap.width, bitmap.height, PHOTO_MAX_SIDE);
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  for (const quality of [0.82, 0.72, 0.6, 0.5]) {
    const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', quality));
    if (blob && blob.size <= PHOTO_MAX_BYTES) return blob;
  }
  throw new Error('That photo is too detailed to upload. Try another.');
}

const needsConnection = () => {
  if (navigator.onLine) return false;
  toast('Connect to the internet to change the header photo');
  return true;
};

$('#photo-input').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  $('#menu-sheet').close();
  const household = state.household;
  let blob;
  try {
    blob = await compressPhoto(file);
  } catch (err) {
    return toast(err.message.startsWith('That photo') ? err.message : 'Couldn’t read that photo. Try another.');
  }
  // The upload carries on in the background: nothing waits for it.
  toast('Uploading photo…');
  backend.setHeaderPhoto(household, blob).then(() => toast('Header photo updated'), (err) => toast(friendlyError(err)));
});

function removePhoto() {
  if (needsConnection() || !confirm('Remove the header photo?')) return;
  $('#menu-sheet').close();
  backend.removeHeaderPhoto(state.household).then(() => toast('Header photo removed'), (err) => toast(friendlyError(err)));
}

// ---------- Events ----------
document.addEventListener('click', async (ev) => {
  const closeBtn = ev.target.closest('[data-close]');
  if (closeBtn) return closeBtn.closest('dialog').close();
  // Tap on the dimmed backdrop closes a sheet.
  if (ev.target.tagName === 'DIALOG') return ev.target.close();

  const el = ev.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  switch (action) {
    case 'toggle-auth': state.authMode = state.authMode === 'signin' ? 'signup' : 'signin'; return render();
    case 'reset-password': {
      const email = $('#auth-form')?.elements.email.value.trim();
      if (!email) return ($('#auth-error').textContent = 'Enter your email above first.');
      try { await backend.resetPassword(email); toast('Password reset email sent'); } catch (err) { $('#auth-error').textContent = friendlyError(err); }
      return;
    }
    // Fire-and-forget: the household snapshot switches to the main view from the local cache.
    case 'create-household': return write(backend.createHousehold(state.user));
    case 'sign-out': {
      // Signing out clears this phone's copy of the Tab, which is where unsynced changes wait.
      const waiting = state.entries.filter((e) => e.unsynced).length;
      if (waiting && !confirm(unsyncedSignOutWarning(waiting))) return;
      $('#menu-sheet').close();
      return backend.signOut();
    }
    case 'open-menu': return openMenu();
    case 'share-invite': return shareInvite();
    case 'export-csv': return exportCsv();
    case 'add-expense': return openExpense();
    case 'settle': return openSettle();
    case 'edit': {
      const entry = state.entries.find((e) => e.id === el.dataset.id);
      if (!entry) return;
      return entry.kind === 'settlement' ? openSettle(entry) : openExpense(entry);
    }
    case 'hide-hint': localStorage.setItem('hideInstallHint', '1'); return render();
    case 'install': return install();
    case 'reload': return location.reload();
    case 'choose-photo': return needsConnection() || $('#photo-input').click();
    case 'remove-photo': return removePhoto();
    case 'clear-entries': return openClear();
    case 'delete-tab': return openDeleteTab();
    case 'change-name': return openChangeName();
    case 'change-email': return openChangeEmail();
    case 'toggle-push': return togglePush(el);
    case 'notify-on': return notifyOn(el);
    case 'hide-notify-prompt': localStorage.setItem(HIDE_NOTIFY_PROMPT, '1'); return render();
  }
});

document.addEventListener('submit', async (ev) => {
  if (ev.target.id === 'auth-form') {
    ev.preventDefault();
    const f = ev.target.elements;
    const err = $('#auth-error');
    const email = f.email.value.trim();
    const password = f.password.value;
    if (state.authMode === 'signup' && !f.name.value.trim()) return (err.textContent = 'Tell us your first name.');
    if (!email || !password) return (err.textContent = 'Enter your email and password.');
    state.busy = true;
    ev.target.querySelector('[type=submit]').disabled = true;
    try {
      if (state.authMode === 'signup') {
        const name = f.name.value.trim();
        const user = await backend.signUp(name, email, password);
        // watchAuth fired before the display name was saved, so patch it in.
        if (state.user && state.user.uid === user.uid) state.user.name = name;
      } else {
        await backend.signIn(email, password);
      }
      state.busy = false;
      // watchAuth rendered the next screen while busy was still true; redraw so its buttons are enabled.
      render();
    } catch (e) {
      state.busy = false;
      err.textContent = friendlyError(e);
      ev.target.querySelector('[type=submit]').disabled = false;
    }
  }

  if (ev.target.id === 'join-form') {
    ev.preventDefault();
    const code = ev.target.elements.code.value.trim();
    if (!code) return ($('#join-error').textContent = 'Paste the invite code or open the invite link.');
    state.busy = true;
    ev.target.querySelector('[type=submit]').disabled = true;
    try {
      await backend.joinHousehold(code, state.user);
      sessionStorage.removeItem('pendingJoin');
    } catch (e) {
      $('#join-error').textContent = e.code === 'permission-denied' ? 'That invite code isn’t valid, or that Tab already has two people.' : friendlyError(e);
      ev.target.querySelector('[type=submit]').disabled = false;
    } finally {
      state.busy = false;
    }
  }
});

// ---------- Offline banner ----------
const showOffline = () => { $('#offline-banner').hidden = navigator.onLine; };
window.addEventListener('online', showOffline);
window.addEventListener('offline', showOffline);
showOffline();

// ---------- PWA install ----------
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (ev) => {
  ev.preventDefault();
  deferredInstall = ev;
  rerenderInstall();
});

function rerenderInstall() {
  if (state.household) render();
  if ($('#menu-sheet').open) openMenu();
}

async function install() {
  const prompt = deferredInstall;
  if (!prompt) return;
  // The browser lets each prompt be shown only once.
  deferredInstall = null;
  prompt.prompt();
  await prompt.userChoice?.catch(() => {});
  rerenderInstall();
}

window.addEventListener('appinstalled', () => { deferredInstall = null; rerenderInstall(); });

if ('serviceWorker' in navigator && !DEMO) {
  // A new release's service worker takes over as soon as it's installed (sw.js skips waiting), but
  // this page is still the old version. Offer a reload, unless this is the very first install.
  const hadWorker = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadWorker) $('#update-banner').hidden = false; });
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

const unsyncedSignOutWarning = (n) =>
  `${n === 1 ? '1 change hasn’t' : `${n} changes haven’t`} synced yet. If you sign out now, ${n === 1 ? 'it’s' : 'they’re'} lost. Sign out anyway?`;

// ---------- Boot ----------
async function boot() {
  if (!DEMO && !isConfigured) return render();
  backend = DEMO ? await import('./demo-backend.js') : await import('./firebase-backend.js');

  backend.watchAuth((user) => {
    unsubHousehold(); unsubEntries();
    state.user = user;
    state.household = undefined;
    followPhoto(null);
    setEntries([]);
    if (!user) return;

    let currentHid = null;
    unsubHousehold = backend.watchHousehold(user.uid, (hh) => {
      state.household = hh;
      followPhoto(hh);
      // Starting or joining a tab shows up here before the server has accepted it. Wait until it has:
      // the rules would refuse to list entries, and a refused listener never recovers.
      if (hh?.id !== currentHid && !hh?.pending) {
        unsubEntries();
        currentHid = hh?.id || null;
        if (hh) unsubEntries = backend.watchEntries(hh.id, setEntries, (e) => { reportError(e, 'watch-entries'); toast(friendlyError(e)); });
        if (hh) backend.refreshPush(hh).catch(() => {});
      }
      render();
    }, (e) => { reportError(e, 'watch-household'); toast(friendlyError(e)); });
  });
}

boot().catch((err) => {
  console.error(err);
  reportError(err, 'boot');
  $('#app').innerHTML = `<section class="card onboarding"><h1>Couldn’t start</h1><p>${esc(err.message)}</p><p class="muted small">Check your connection and reload.</p></section>`;
});
