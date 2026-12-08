// In-memory backend with the same API as firebase-backend.js.
// Open the app with ?demo to use it: handy for UI work without touching real data.
// To see unsynced entries, go offline in the browser's dev tools. They sync when you're back online.
const me = { uid: 'demo-me', name: 'Alex', email: 'alex@example.com' };
const partner = { uid: 'demo-partner', name: 'Sam' };

const demoTab = () => ({ id: 'DEMO-CODE', members: [me.uid, partner.uid], names: { [me.uid]: me.name, [partner.uid]: partner.name } });
let household = demoTab();
const today = new Date();
const iso = (daysAgo) => new Date(today.getTime() - daysAgo * 864e5).toISOString().slice(0, 10);
const stamp = (daysAgo = 0) => { const ms = Date.now() - daysAgo * 864e5; return { seconds: Math.floor(ms / 1000), nanoseconds: (ms % 1000) * 1e6 }; };
let entries = [
  { id: 'e1', kind: 'expense', description: 'Weekly shop', amount: 8640, paidBy: me.uid, shares: { [me.uid]: 4320, [partner.uid]: 4320 }, split: { type: 'equal' }, date: iso(1), createdAt: stamp(1) },
  { id: 'e2', kind: 'expense', description: 'Pizza night', amount: 3150, paidBy: partner.uid, shares: { [me.uid]: 1575, [partner.uid]: 1575 }, split: { type: 'equal' }, date: iso(3), createdAt: stamp(3) },
  { id: 'e3', kind: 'expense', description: 'Electricity', amount: 12000, paidBy: me.uid, shares: { [me.uid]: 7200, [partner.uid]: 4800 }, split: { type: 'percent', percent: 60, uid: me.uid }, date: iso(12), createdAt: stamp(12) },
  { id: 'e4', kind: 'settlement', description: 'Settle up', amount: 2000, paidBy: partner.uid, shares: { [me.uid]: 2000 }, date: iso(40), createdAt: stamp(40) },
];

const authSubs = new Set();
const hhSubs = new Set();
const entrySubs = new Set();
let user = me;
let nextId = 100;

// Stands in for the server: resolves straight away, or once the browser is back online.
const synced = () => (navigator.onLine ? Promise.resolve() : new Promise((done) => addEventListener('online', done, { once: true })));

const emitEntries = () => entrySubs.forEach((cb) => cb(entries.map((e) => ({ ...e }))));

export function watchAuth(cb) { authSubs.add(cb); setTimeout(() => cb(user), 0); return () => authSubs.delete(cb); }
export async function signUp(name) { user = { ...me, name }; authSubs.forEach((cb) => cb(user)); return user; }
export async function signIn() { user = me; authSubs.forEach((cb) => cb(user)); return user; }
export async function signOut() { user = null; authSubs.forEach((cb) => cb(null)); }
export async function resetPassword() {}
// The demo has nowhere to send error reports.
export async function reportError() {}
// The demo has no email to send, so it pretends the link has gone.
export async function changeEmail() {}
export function watchHousehold(uid, cb) { hhSubs.add(cb); setTimeout(() => cb(household), 0); return () => hhSubs.delete(cb); }
// Once the demo's Tab is deleted, starting one gives you a Tab of your own, and joining brings Sam back.
export async function createHousehold() {
  household ??= { id: 'DEMO-CODE', members: [user.uid], names: { [user.uid]: user.name } };
  emitHousehold();
  return household.id;
}
export async function joinHousehold() {
  household ??= demoTab();
  emitHousehold();
  return household.id;
}
export function watchEntries(hid, cb) { entrySubs.add(cb); setTimeout(emitEntries, 0); return () => entrySubs.delete(cb); }

export async function saveEntry(hid, entry, u) {
  const id = entry.id || `e${nextId++}`;
  const saved = { createdBy: u.uid, createdAt: null, addedAt: stamp(), ...entries.find((e) => e.id === id), ...entry, id, unsynced: true };
  entries = [...entries.filter((e) => e.id !== id), saved];
  emitEntries();
  await synced();
  entries = entries.map((e) => (e === saved ? { ...e, createdAt: e.createdAt ?? stamp(), unsynced: false } : e));
  emitEntries();
}

export const deleteEntry = (hid, entry) => deleteEntries(hid, [entry]);

export async function deleteEntries(hid, toDelete) {
  const ids = new Set(toDelete.map((e) => e.id));
  entries = entries.map((e) => (ids.has(e.id) ? { ...e, unsynced: true, deleted: true } : e));
  emitEntries();
  await synced();
  entries = entries.filter((e) => !ids.has(e.id));
  emitEntries();
}

export async function changeName(hh, name) {
  online();
  user = { ...user, name };
  household = { ...household, names: { ...household.names, [user.uid]: name } };
  emitHousehold();
}

// Header photos stay in memory, as object URLs. Like the real thing, changing one needs a connection.
const photos = new Map();
const emitHousehold = () => hhSubs.forEach((cb) => cb(household && { ...household }));
const online = () => { if (!navigator.onLine) throw Object.assign(new Error('You appear to be offline.'), { code: 'storage/retry-limit-exceeded' }); };

function forgetPhoto(path) {
  if (photos.has(path)) URL.revokeObjectURL(photos.get(path));
  photos.delete(path);
}

export async function setHeaderPhoto(hh, blob) {
  online();
  const path = `tabs/${household.id}/header-${Date.now()}.jpg`;
  photos.set(path, URL.createObjectURL(blob));
  forgetPhoto(household.headerPhoto);
  household = { ...household, headerPhoto: path };
  emitHousehold();
}

export async function removeHeaderPhoto() {
  online();
  forgetPhoto(household.headerPhoto);
  const { headerPhoto, ...rest } = household;
  household = rest;
  emitHousehold();
}

export async function headerPhotoUrl(path) {
  if (!photos.has(path)) throw new Error('No such photo');
  return photos.get(path);
}

export async function deleteTab() {
  online();
  forgetPhoto(household.headerPhoto);
  household = null;
  entries = [];
  pushOn = false;
  emitHousehold();
  emitEntries();
}

// Notifications: the demo pretends they're on or off, so Settings can be tried without Firebase.
let pushOn = false;
export const pushEnabled = () => pushOn;
export async function enablePush() { online(); pushOn = true; }
export async function disablePush() { pushOn = false; }
export async function refreshPush() {}
