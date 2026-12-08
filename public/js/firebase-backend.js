// Firebase implementation of the backend interface (see demo-backend.js for the same API in memory).
// The Firebase SDK is served from public/vendor, copied there from Google's CDN by `npm run vendor:firebase`,
// so no other site's scripts can run here. To upgrade, change FB_VERSION and run that.
import { appCheck, emulators, firebaseConfig, reportErrorUrl, useEmulators } from './config.js';

const FB_VERSION = '13.4.0';
const SDK = `../vendor/firebasejs/${FB_VERSION}`;

const { initializeApp } = await import(`${SDK}/firebase-app.js`);
const {
  getAuth, connectAuthEmulator, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut: fbSignOut, updateProfile, sendPasswordResetEmail, EmailAuthProvider, reauthenticateWithCredential,
  verifyBeforeUpdateEmail,
} = await import(`${SDK}/firebase-auth.js`);
const {
  initializeFirestore, connectFirestoreEmulator, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, getDoc, getDocsFromServer, setDoc, updateDoc, deleteDoc, onSnapshot, query, where, limit,
  serverTimestamp, arrayUnion, deleteField, waitForPendingWrites, writeBatch, terminate, clearIndexedDbPersistence,
} = await import(`${SDK}/firebase-firestore.js`);

const app = initializeApp(useEmulators ? { ...firebaseConfig, projectId: emulators.projectId } : firebaseConfig);
// App Check proves to Firebase that requests come from this app (#94). Only on the live site: the reCAPTCHA key
// allows no other address, so previews, localhost and the emulators go without, as they can while it's unenforced.
// It has to start before Auth and Firestore make any request.
let appCheckSdk;
if (!useEmulators && location.hostname === appCheck.host) {
  const m = await import(`${SDK}/firebase-app-check.js`);
  appCheckSdk = { ...m, appCheck: m.initializeAppCheck(app, { provider: new m.ReCaptchaEnterpriseProvider(appCheck.siteKey), isTokenAutoRefreshEnabled: true }) };
}
const auth = getAuth(app);
// Persistent cache = works offline; writes queue and sync when back online.
const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});
if (useEmulators) {
  connectAuthEmulator(auth, `http://${emulators.host}:${emulators.ports.auth}`, { disableWarnings: true });
  connectFirestoreEmulator(db, emulators.host, emulators.ports.firestore);
}

const toUser = (u) => (u ? { uid: u.uid, name: u.displayName || u.email.split('@')[0], email: u.email } : null);

export function watchAuth(cb) {
  return onAuthStateChanged(auth, (u) => cb(toUser(u)));
}

export async function signUp(name, email, password) {
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  await updateProfile(cred.user, { displayName: name });
  return toUser(cred.user);
}

export async function signIn(email, password) {
  const cred = await signInWithEmailAndPassword(auth, email, password);
  return toUser(cred.user);
}

/**
 * Signs out and clears what this phone keeps of the Tab, then reloads the page. Changes that haven't
 * synced are thrown away, so ask first (app.js does).
 */
export async function signOut() {
  // This browser shouldn't be notified for someone who's signed out. Don't hold sign-out up for long, though:
  // if the token outlives it, FCM reports it gone once the subscription is, and the function forgets it.
  await Promise.race([forgetPushTokens(), new Promise((done) => setTimeout(done, 2000))]).catch(() => {});
  await fbSignOut(auth);
  await forgetThisPhone();
  // Firestore can't be used again once it's terminated, so start afresh.
  location.reload();
}

// What Halves itself keeps in localStorage about a Tab. Settings that aren't about anyone (hideInstallHint) stay.
const PERSONAL_KEYS = ['unsyncedDelete:', 'headerPhotoUrl:', 'pushToken:'];

/** Deletes this phone's copy of the Tab, so whoever uses the phone next can't see it. */
async function forgetThisPhone() {
  Object.keys(localStorage).filter((k) => PERSONAL_KEYS.some((p) => k.startsWith(p))).forEach((k) => localStorage.removeItem(k));
  // The header photo the service worker keeps (PHOTO_CACHE in sw.js).
  await globalThis.caches?.delete('header-photo').catch(() => {});
  await terminate(db);
  // Fails if the app is open in another tab, which still holds the cache open. That tab has signed out
  // too, and the cache is cleared the next time someone signs out with only one tab open.
  await clearIndexedDbPersistence(db).catch(() => {});
}
/**
 * Sends an error report (built by error-report.js) to the report-error function, which only accepts requests with
 * an App Check token. Only the live site has App Check, so elsewhere (previews, localhost, the emulators) it does
 * nothing.
 */
export async function reportError(report) {
  if (!appCheckSdk) return;
  const { token } = await appCheckSdk.getToken(appCheckSdk.appCheck, false);
  // keepalive: the report still goes if the page is closing.
  await fetch(reportErrorUrl, {
    method: 'POST',
    keepalive: true,
    headers: { 'Content-Type': 'application/json', 'X-Firebase-AppCheck': token },
    body: JSON.stringify(report),
  });
}

export const resetPassword = (email) => sendPasswordResetEmail(auth, email);

/**
 * Starts changing the email the signed-in person signs in with (#138). Firebase asks for a recent sign-in, so it
 * checks the password first. It then emails a link to the new address, and the email changes only once that's
 * clicked. Email enumeration protection refuses a straight updateEmail.
 */
export async function changeEmail(currentPassword, newEmail) {
  const user = auth.currentUser;
  await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, currentPassword));
  await verifyBeforeUpdateEmail(user, newEmail);
}

/**
 * Calls cb(household|null) whenever the user's household changes (e.g. partner joins).
 * household.pending is true until the server has accepted this device's own change to it.
 */
export function watchHousehold(uid, cb, onError) {
  const q = query(collection(db, 'households'), where('members', 'array-contains', uid), limit(1));
  let lastPending;
  // Metadata changes are the only sign that a pending write has been accepted.
  return onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
    const d = snap.docs[0];
    const pending = Boolean(d?.metadata.hasPendingWrites);
    // Skip other metadata changes (e.g. going offline): a redraw would clear a half-typed invite code.
    if (lastPending === pending && !snap.docChanges().length) return;
    lastPending = pending;
    if (d && !pending) recordTab(uid, d.id);
    cb(d ? { id: d.id, ...d.data(), pending } : null);
  }, onError);
}

// users/{uid} says which Tab each person is in (#97), written in the same batch as starting or joining one.
// One day the rules will use it to refuse a second Tab.
const userRef = (uid) => doc(db, 'users', uid);

export async function createHousehold(user) {
  const ref = doc(collection(db, 'households'));
  const batch = writeBatch(db);
  batch.set(ref, { members: [user.uid], names: { [user.uid]: user.name }, createdAt: serverTimestamp() });
  batch.set(userRef(user.uid), { household: ref.id });
  await batch.commit();
  return ref.id;
}

/** For people who started or joined their Tab before users/{uid} existed: writes it once, if it's missing. */
const recorded = new Set();
function recordTab(uid, householdId) {
  if (recorded.has(uid)) return;
  recorded.add(uid);
  getDoc(userRef(uid))
    .then((snap) => snap.exists() || setDoc(userRef(uid), { household: householdId }))
    // Offline, or refused: try again next time the app opens.
    .catch(() => recorded.delete(uid));
}

/**
 * Changes the signed-in person's name in the Tab, which their partner sees, and in their sign-in profile.
 * Needs a connection: it resolves once the server has both.
 */
export async function changeName(household, name) {
  await Promise.all([
    updateDoc(doc(db, 'households', household.id), { [`names.${auth.currentUser.uid}`]: name }),
    updateProfile(auth.currentUser, { displayName: name }),
  ]);
}

/** The household ID doubles as the invite code. */
export async function joinHousehold(code, user) {
  const ref = doc(db, 'households', code.trim());
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('No shared tab found with that code.');
  const data = snap.data();
  if (data.members.includes(user.uid)) return ref.id;
  if (data.members.length >= 2) throw new Error('That shared tab already has two people.');
  const batch = writeBatch(db);
  batch.update(ref, { members: arrayUnion(user.uid), [`names.${user.uid}`]: user.name });
  batch.set(userRef(user.uid), { household: ref.id });
  await batch.commit();
  return ref.id;
}

// Firestore drops a deleted entry from its results before the server knows, so unsynced deletes are
// kept here. They're in localStorage because Firestore's own queue also survives closing the app.
const deletesPrefix = (householdId) => `unsyncedDelete:${auth.currentUser.uid}:${householdId}:`;
const deleteKeys = (householdId) => Object.keys(localStorage).filter((k) => k.startsWith(deletesPrefix(householdId)));
let emitEntries = () => {};

function forgetDeletes(keys) {
  keys.forEach((k) => localStorage.removeItem(k));
  emitEntries();
}

/**
 * Calls cb(entries) whenever they change. An entry has `unsynced: true` until the server has this
 * device's latest change to it. An unsynced delete is still listed, with `deleted: true` as well.
 */
export function watchEntries(householdId, cb, onError) {
  let entries;
  // Firestore's hasPendingWrites only clears when the next live update arrives, which can be half a
  // minute after the server accepted the write. So number the changes, and note the last one accepted.
  let changes = 0;
  let accepted = -1;
  const lastChange = new Map(); // entry ID → number
  const noteAccepted = () => {
    const upTo = changes;
    // This fails if the person signs out first, and then this listener has stopped anyway.
    waitForPendingWrites(db).then(() => { accepted = Math.max(accepted, upTo); emit(); }, () => {});
  };

  let stopped = false;
  const emit = () => {
    if (!entries || stopped) return;
    const ids = new Set(entries.map((e) => e.id));
    const deletes = deleteKeys(householdId).map((k) => JSON.parse(localStorage.getItem(k))).filter((e) => !ids.has(e.id));
    const current = entries.map(({ pending, ...e }) => ({ ...e, unsynced: pending && lastChange.get(e.id) > accepted }));
    cb([...current, ...deletes.map((e) => ({ ...e, unsynced: true, deleted: true }))]);
  };
  emitEntries = emit;

  // Deletes left over from the last time the app was open.
  const leftOver = deleteKeys(householdId);
  // This fails if the person signs out first. The deletes are then still waiting next time.
  if (leftOver.length) waitForPendingWrites(db).then(() => forgetDeletes(leftOver), () => {});

  // Metadata changes are the only sign that a write has reached the server.
  const unsubscribe = onSnapshot(collection(db, 'households', householdId, 'entries'), { includeMetadataChanges: true }, (snap) => {
    const changed = snap.docChanges({ includeMetadataChanges: true });
    if (entries && !changed.length) return;
    const mine = changed.filter((c) => c.doc.metadata.hasPendingWrites && c.type !== 'removed');
    if (mine.length) {
      changes += 1;
      mine.forEach((c) => lastChange.set(c.doc.id, changes));
      noteAccepted();
    }
    entries = snap.docs.map((d) => {
      const entry = { id: d.id, ...d.data(), pending: d.metadata.hasPendingWrites };
      // The server hasn't set createdAt yet, so use this phone's time to order new entries.
      if (!entry.createdAt) entry.addedAt = d.data({ serverTimestamps: 'estimate' }).createdAt;
      return entry;
    });
    emit();
  }, onError);
  return () => {
    stopped = true;
    unsubscribe();
    if (emitEntries === emit) emitEntries = () => {};
  };
}

/**
 * Writes resolve only once the server acknowledges them, which never happens offline.
 * So callers should not await these for UI purposes — the snapshot listener updates the UI immediately.
 */
export function saveEntry(householdId, entry, user) {
  const { id, ...data } = entry;
  if (id) {
    return updateDoc(doc(db, 'households', householdId, 'entries', id), { ...data, updatedAt: serverTimestamp() });
  }
  const ref = doc(collection(db, 'households', householdId, 'entries'));
  return setDoc(ref, { ...data, createdBy: user.uid, createdAt: serverTimestamp() });
}

export function deleteEntry(householdId, entry) {
  const key = deletesPrefix(householdId) + entry.id;
  localStorage.setItem(key, JSON.stringify(entry));
  return deleteDoc(doc(db, 'households', householdId, 'entries', entry.id)).finally(() => forgetDeletes([key]));
}

const BATCH_LIMIT = 500; // Firestore's most writes in one batch

/** Deletes several entries at once, in as few writes as Firestore allows. */
export function deleteEntries(householdId, entries) {
  const batches = [];
  for (let i = 0; i < entries.length; i += BATCH_LIMIT) {
    const chunk = entries.slice(i, i + BATCH_LIMIT);
    const keys = chunk.map((e) => deletesPrefix(householdId) + e.id);
    chunk.forEach((e, j) => localStorage.setItem(keys[j], JSON.stringify(e)));
    const batch = writeBatch(db);
    chunk.forEach((e) => batch.delete(doc(db, 'households', householdId, 'entries', e.id)));
    batches.push(batch.commit().finally(() => forgetDeletes(keys)));
  }
  return Promise.all(batches);
}

// ---------- Deleting the Tab ----------
/**
 * Deletes the Tab and everything in it, for both people (#140). Only its administrator, who started it, may.
 * Needs a connection: it resolves once the server has deleted the lot. Each step can be repeated, so if it
 * fails part-way, calling it again finishes the job.
 */
export async function deleteTab(household) {
  const hid = household.id;
  // Storage's rules check the Tab in Firestore, so the photo goes first.
  await deletePhoto(household.headerPhoto);
  // From the server, so nothing is missed, and so this fails straight away offline.
  const [entries, tokens] = await Promise.all(['entries', 'pushTokens'].map((c) => getDocsFromServer(collection(db, 'households', hid, c))));
  const refs = [...entries.docs, ...tokens.docs].map((d) => d.ref);
  for (let i = 0; i < refs.length; i += BATCH_LIMIT) {
    const batch = writeBatch(db);
    refs.slice(i, i + BATCH_LIMIT).forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
  // Last, and together: which Tab each person is in, and the Tab itself.
  const batch = writeBatch(db);
  household.members.forEach((uid) => batch.delete(userRef(uid)));
  batch.delete(doc(db, 'households', hid));
  await batch.commit();
  const pushKey = pushPrefix() + hid;
  if (localStorage.getItem(pushKey)) {
    localStorage.removeItem(pushKey);
    loadMessaging().then(({ deleteToken, messaging }) => deleteToken(messaging)).catch(() => {});
  }
}

// ---------- Header photo ----------
// Each Tab's photo is a file in Storage (see storage.rules), named afresh each time it changes so its
// address changes too. The household's headerPhoto field holds the current file's path.
// The Storage SDK is only loaded once it's needed, so starting the app doesn't wait for it.
let storageSdk;
const loadStorage = () => (storageSdk ??= import(`${SDK}/firebase-storage.js`).then((m) => {
  const storage = m.getStorage(app);
  if (useEmulators) m.connectStorageEmulator(storage, emulators.host, emulators.ports.storage);
  return { ...m, storage };
}));

/** Uploads a JPEG, makes it the Tab's photo and deletes the old one. Needs a connection. */
export async function setHeaderPhoto(household, blob) {
  const { ref, uploadBytes, storage } = await loadStorage();
  const path = `tabs/${household.id}/header-${Date.now()}.jpg`;
  await uploadBytes(ref(storage, path), blob, { contentType: 'image/jpeg' });
  await updateDoc(doc(db, 'households', household.id), { headerPhoto: path });
  await deletePhoto(household.headerPhoto);
}

export async function removeHeaderPhoto(household) {
  await updateDoc(doc(db, 'households', household.id), { headerPhoto: deleteField() });
  await deletePhoto(household.headerPhoto);
}

async function deletePhoto(path) {
  if (!path) return;
  const { ref, deleteObject, storage } = await loadStorage();
  // Someone may have deleted it already. A file left behind costs next to nothing.
  await deleteObject(ref(storage, path)).catch(() => {});
}

// A photo's address is kept, so it can be shown offline: the service worker keeps the photo itself.
const photoUrlPrefix = 'headerPhotoUrl:';

/** The address to show a photo from. Asks the server the first time, which the rules allow only for members. */
export async function headerPhotoUrl(path) {
  const saved = localStorage.getItem(photoUrlPrefix + path);
  if (saved) return saved;
  const { ref, getDownloadURL, storage } = await loadStorage();
  const url = await getDownloadURL(ref(storage, path));
  Object.keys(localStorage).filter((k) => k.startsWith(photoUrlPrefix)).forEach((k) => localStorage.removeItem(k));
  localStorage.setItem(photoUrlPrefix + path, url);
  return url;
}

// ---------- Notifications ----------
// A browser that wants notifications saves its FCM token under households/{id}/pushTokens. The notify-partner
// Cloud Function (functions/) sends to the other person's tokens, and sw.js shows what arrives.
// Which token this browser saved, per person and Tab, is kept here, so Settings knows the switch is on.
let messagingSdk;
const loadMessaging = () => (messagingSdk ??= import(`${SDK}/firebase-messaging.js`).then((m) => ({ ...m, messaging: m.getMessaging(app) })));
const pushPrefix = () => `pushToken:${auth.currentUser.uid}:`;
const tokenRef = (householdId, token) => doc(db, 'households', householdId, 'pushTokens', token);

/** Whether this browser is set to be notified, for the signed-in person in this Tab. */
export const pushEnabled = (household) => Boolean(localStorage.getItem(pushPrefix() + household.id))
  && typeof Notification !== 'undefined' && Notification.permission === 'granted';

async function currentToken() {
  const { getToken, isSupported, messaging } = await loadMessaging();
  if (!(await isSupported())) throw new Error('This browser can’t show notifications.');
  // The app's own service worker receives the pushes. Without a vapidKey, the SDK uses Firebase's own.
  return getToken(messaging, { serviceWorkerRegistration: await navigator.serviceWorker.ready });
}

async function saveToken(householdId, token) {
  const key = pushPrefix() + householdId;
  const old = localStorage.getItem(key);
  await setDoc(tokenRef(householdId, token), { uid: auth.currentUser.uid, token, updatedAt: serverTimestamp() });
  localStorage.setItem(key, token);
  if (old && old !== token) deleteDoc(tokenRef(householdId, old)).catch(() => {});
}

/** Turns notifications on, once the person has granted permission. Needs a connection. */
export async function enablePush(household) {
  await saveToken(household.id, await currentToken());
}

/** Turns them off. Returns straight away: offline, the token is deleted once back online. */
export async function disablePush(household) {
  const key = pushPrefix() + household.id;
  const token = localStorage.getItem(key);
  localStorage.removeItem(key);
  if (!token) return;
  deleteDoc(tokenRef(household.id, token)).catch(() => {});
  const { deleteToken, messaging } = await loadMessaging();
  await deleteToken(messaging).catch(() => {});
}

/** FCM can change a browser's token now and then. Call when the app opens, so the saved one stays current. */
export async function refreshPush(household) {
  if (!pushEnabled(household) || !navigator.onLine) return;
  const token = await currentToken();
  if (token !== localStorage.getItem(pushPrefix() + household.id)) await saveToken(household.id, token);
}

async function forgetPushTokens() {
  const keys = Object.keys(localStorage).filter((k) => k.startsWith(pushPrefix()));
  if (!keys.length) return;
  await Promise.all(keys.map((k) => {
    const [householdId, token] = [k.slice(pushPrefix().length), localStorage.getItem(k)];
    localStorage.removeItem(k);
    return deleteDoc(tokenRef(householdId, token)).catch(() => {});
  }));
  const { deleteToken, messaging } = await loadMessaging();
  await deleteToken(messaging).catch(() => {});
}
