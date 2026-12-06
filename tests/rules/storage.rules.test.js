// Tests storage.rules against the Storage emulator, which reads the Tab from the Firestore emulator.
// Run with `npm run test:rules`.
import { readFileSync } from 'node:fs';
import { after, afterEach, before, describe, test } from 'node:test';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';
import { deleteObject, getBytes, ref, uploadBytes } from 'firebase/storage';

const ALEX = 'alex';
const SAM = 'sam';
const OUTSIDER = 'outsider';
const HID = 'tab1';
const PHOTO = `tabs/${HID}/header-1733500000000.jpg`;
const jpeg = (bytes = 1024) => new Uint8Array(bytes);

let env;
before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-halves',
    firestore: { rules: readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8') },
    storage: { rules: readFileSync(new URL('../../storage.rules', import.meta.url), 'utf8') },
  });
  await env.withSecurityRulesDisabled((ctx) =>
    setDoc(doc(ctx.firestore(), 'households', HID), { members: [ALEX, SAM], names: { [ALEX]: 'Alex', [SAM]: 'Sam' } }));
});
after(() => env.cleanup());
afterEach(() => env.clearStorage());

const file = (uid, path = PHOTO) => ref((uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).storage(), path);
const upload = (uid, path, data = jpeg(), contentType = 'image/jpeg') => uploadBytes(file(uid, path), data, { contentType });
const seedPhoto = () => env.withSecurityRulesDisabled((ctx) =>
  uploadBytes(ref(ctx.storage(), PHOTO), jpeg(), { contentType: 'image/jpeg' }));

describe('header photos', () => {
  test('members can upload one', async () => {
    await assertSucceeds(upload(ALEX, PHOTO));
  });

  test('outsiders and signed-out people can’t', async () => {
    await assertFails(upload(OUTSIDER, PHOTO));
    await assertFails(upload(null, PHOTO));
  });

  test('it must be a JPEG named header-<number>.jpg', async () => {
    await assertFails(upload(ALEX, `tabs/${HID}/receipt-1.jpg`));
    await assertFails(upload(ALEX, `tabs/${HID}/header-1.png`));
    await assertFails(upload(ALEX, PHOTO, jpeg(), 'image/png'));
  });

  test('it can be at most 500 KB', async () => {
    await assertSucceeds(upload(ALEX, PHOTO, jpeg(500 * 1024)));
    await assertFails(upload(ALEX, PHOTO, jpeg(500 * 1024 + 1)));
  });

  test('only members can read or delete it', async () => {
    await seedPhoto();
    await assertSucceeds(getBytes(file(SAM)));
    await assertFails(getBytes(file(OUTSIDER)));
    await assertFails(deleteObject(file(OUTSIDER)));
    await assertSucceeds(deleteObject(file(SAM)));
  });

  test('nothing outside a Tab’s folder can be written', async () => {
    await assertFails(upload(ALEX, 'header-1.jpg'));
  });
});
