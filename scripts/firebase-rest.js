// Just enough of Firebase's REST API for the seed script and the browser tests.
// It signs in like the app does, so the Firestore rules apply.
import { emulators, firebaseConfig } from '../public/js/config.js';

// `firebase emulators:exec` sets these, and then everything here talks to the emulators instead.
const { FIREBASE_AUTH_EMULATOR_HOST: authHost, FIRESTORE_EMULATOR_HOST: firestoreHost, FIREBASE_STORAGE_EMULATOR_HOST: storageHost } = process.env;
export const usingEmulators = Boolean(authHost && firestoreHost && storageHost);
const AUTH = usingEmulators ? `http://${authHost}/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com';
const FIRESTORE = usingEmulators ? `http://${firestoreHost}` : 'https://firestore.googleapis.com';
const STORAGE = usingEmulators ? `http://${storageHost}` : 'https://firebasestorage.googleapis.com';
const projectId = usingEmulators ? emulators.projectId : firebaseConfig.projectId;

export const DB = `projects/${projectId}/databases/(default)/documents`;

async function call(method, url, body, authorization) {
  const res = await fetch(url, {
    method,
    headers: { ...(body && { 'Content-Type': 'application/json' }), ...(authorization && { Authorization: authorization }) },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) throw Object.assign(new Error((json.error ?? json[0]?.error)?.message ?? `HTTP ${res.status}`), { status: res.status });
  return json;
}

const post = (url, body, idToken) => call('POST', url, body, idToken && `Bearer ${idToken}`);

export const auth = (method, body) =>
  post(`${AUTH}/v1/accounts:${method}?key=${firebaseConfig.apiKey}`, body);

/** `parent` is the document to query under. Commits always go to the database root. */
export const firestore = (method, body, user, parent = DB) =>
  post(`${FIRESTORE}/v1/${parent}:${method}`, body, user.idToken);

/** The user's Tab as { path, members }, or undefined if they aren't in one. */
export async function findTab(user) {
  const [{ document: doc }] = await firestore('runQuery', {
    structuredQuery: {
      from: [{ collectionId: 'households' }],
      where: { fieldFilter: { field: { fieldPath: 'members' }, op: 'ARRAY_CONTAINS', value: { stringValue: user.uid } } },
      limit: 1,
    },
  }, user);
  return doc && { path: doc.name, members: doc.fields.members.arrayValue.values.map((v) => v.stringValue) };
}

/** Reads a document by its full path, as findTab gives it. */
export const getDocument = (path, user) => call('GET', `${FIRESTORE}/v1/${path}`, undefined, `Bearer ${user.idToken}`);

/** Deletes one field from a document. */
export const deleteField = (path, field, user) =>
  call('PATCH', `${FIRESTORE}/v1/${path}?updateMask.fieldPaths=${field}`, { fields: {} }, `Bearer ${user.idToken}`);

/** Deletes a file from the app's Storage bucket. storage.rules apply, as they do to the app. */
export const deleteFile = (path, user) =>
  call('DELETE', `${STORAGE}/v0/b/${firebaseConfig.storageBucket}/o/${encodeURIComponent(path)}`,
    undefined, `Firebase ${user.idToken}`);
