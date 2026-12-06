// Just enough of Firebase's REST API for the seed script and the browser tests.
// It signs in like the app does, so the Firestore rules apply.
import { firebaseConfig } from '../js/config.js';

export const DB = `projects/${firebaseConfig.projectId}/databases/(default)/documents`;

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
  post(`https://identitytoolkit.googleapis.com/v1/accounts:${method}?key=${firebaseConfig.apiKey}`, body);

/** `parent` is the document to query under. Commits always go to the database root. */
export const firestore = (method, body, user, parent = DB) =>
  post(`https://firestore.googleapis.com/v1/${parent}:${method}`, body, user.idToken);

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
export const getDocument = (path, user) => call('GET', `https://firestore.googleapis.com/v1/${path}`, undefined, `Bearer ${user.idToken}`);

/** Deletes one field from a document. */
export const deleteField = (path, field, user) =>
  call('PATCH', `https://firestore.googleapis.com/v1/${path}?updateMask.fieldPaths=${field}`, { fields: {} }, `Bearer ${user.idToken}`);

/** Deletes a file from the app's Storage bucket. storage.rules apply, as they do to the app. */
export const deleteFile = (path, user) =>
  call('DELETE', `https://firebasestorage.googleapis.com/v0/b/${firebaseConfig.storageBucket}/o/${encodeURIComponent(path)}`,
    undefined, `Firebase ${user.idToken}`);
