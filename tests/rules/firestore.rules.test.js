// Tests firestore.rules against the Firestore emulator. Run with `npm run test:rules`.
import { readFileSync } from 'node:fs';
import { after, afterEach, before, describe, test } from 'node:test';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import {
  Timestamp, arrayUnion, collection, deleteDoc, deleteField, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc,
  updateDoc, where, writeBatch,
} from 'firebase/firestore';

const ALEX = 'alex';
const SAM = 'sam';
const OUTSIDER = 'outsider';
const HID = 'tab1';

let env;
before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-halves',
    firestore: { rules: readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8') },
  });
});
after(() => env.cleanup());
afterEach(() => env.clearFirestore());

const db = (uid) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();
const tabRef = (uid, hid = HID) => doc(db(uid), 'households', hid);
const entryRef = (uid, id = 'e1') => doc(db(uid), 'households', HID, 'entries', id);

/** Puts data in place without the rules. */
async function seed(path, data) {
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), path), data));
}
const seedTab = (members = [ALEX, SAM], extra = {}) =>
  seed(`households/${HID}`, { members, names: Object.fromEntries(members.map((m) => [m, m])), ...extra });

const expense = (overrides = {}) => ({
  kind: 'expense',
  description: 'Weekly shop',
  amount: 1001,
  paidBy: ALEX,
  shares: { [ALEX]: 501, [SAM]: 500 },
  split: { type: 'equal' },
  date: '2026-12-06',
  createdBy: ALEX,
  createdAt: serverTimestamp(),
  ...overrides,
});

describe('starting a Tab', () => {
  test('you can start one with only yourself in it', async () => {
    await assertSucceeds(setDoc(tabRef(ALEX), { members: [ALEX], names: { [ALEX]: 'Alex' }, createdAt: serverTimestamp() }));
  });

  test('you can’t put someone else in it', async () => {
    await assertFails(setDoc(tabRef(ALEX), { members: [ALEX, SAM], names: { [ALEX]: 'Alex' } }));
    await assertFails(setDoc(tabRef(ALEX), { members: [SAM], names: { [SAM]: 'Sam' } }));
  });

  test('you can’t name someone else, or add other fields', async () => {
    await assertFails(setDoc(tabRef(ALEX), { members: [ALEX], names: { [ALEX]: 'Alex', [SAM]: 'Sam' } }));
    await assertFails(setDoc(tabRef(ALEX), { members: [ALEX], names: { [ALEX]: 'Alex' }, headerPhoto: 'x' }));
  });

  test('you must be signed in', async () => {
    await assertFails(setDoc(tabRef(null), { members: [], names: {} }));
  });

  test('your name is text of 1 to 100 characters', async () => {
    const start = (name) => setDoc(tabRef(ALEX), { members: [ALEX], names: { [ALEX]: name }, createdAt: serverTimestamp() });
    await assertFails(start(''));
    await assertFails(start('x'.repeat(101)));
    await assertFails(start(42));
    await assertFails(start({ first: 'Alex' }));
    await assertFails(setDoc(tabRef(ALEX), { members: [ALEX], names: {}, createdAt: serverTimestamp() }));
    await assertSucceeds(start('x'.repeat(100)));
  });
});

describe('reading a Tab', () => {
  test('anyone signed in can read a Tab waiting for its second person, by its ID (the invite code)', async () => {
    await seedTab([ALEX]);
    await assertSucceeds(getDoc(tabRef(OUTSIDER)));
  });

  test('once it has two people, only they can', async () => {
    await seedTab();
    await assertFails(getDoc(tabRef(OUTSIDER)));
    await assertSucceeds(getDoc(tabRef(SAM)));
  });

  test('nobody signed out can', async () => {
    await seedTab();
    await assertFails(getDoc(tabRef(null)));
  });

  test('you can find your own Tab, and only your own', async () => {
    await seedTab();
    const mine = (uid) => query(collection(db(uid), 'households'), where('members', 'array-contains', uid), limit(1));
    await assertSucceeds(getDocs(mine(ALEX)));
    await assertFails(getDocs(query(collection(db(OUTSIDER), 'households'))));
  });

  test('only the person who started it (the administrator) can delete a Tab', async () => {
    await seedTab();
    await assertFails(deleteDoc(tabRef(SAM)));
    await assertFails(deleteDoc(tabRef(OUTSIDER)));
    await assertFails(deleteDoc(tabRef(null)));
    await assertSucceeds(deleteDoc(tabRef(ALEX)));
  });

  test('including one their partner hasn’t joined yet', async () => {
    await seedTab([ALEX]);
    await assertFails(deleteDoc(tabRef(OUTSIDER)));
    await assertSucceeds(deleteDoc(tabRef(ALEX)));
  });
});

describe('deleting a Tab', () => {
  const TOKENS = { 'alex-token': ALEX, 'sam-token': SAM };
  async function seedWhole() {
    await seedTab();
    await seed(`households/${HID}/entries/e1`, expense({ createdAt: Timestamp.now() }));
    for (const [id, uid] of Object.entries(TOKENS)) await seed(`households/${HID}/pushTokens/${id}`, { uid, token: id });
    for (const uid of [ALEX, SAM]) await seed(`users/${uid}`, { household: HID });
  }

  test('the administrator can delete everything in it, finishing with one batch', async () => {
    await seedWhole();
    const fs = db(ALEX);
    await assertSucceeds(getDocs(collection(fs, 'households', HID, 'pushTokens')));
    await assertSucceeds(deleteDoc(doc(fs, 'households', HID, 'entries', 'e1')));
    const batch = writeBatch(fs);
    for (const id of Object.keys(TOKENS)) batch.delete(doc(fs, 'households', HID, 'pushTokens', id));
    for (const uid of [ALEX, SAM]) batch.delete(doc(fs, 'users', uid));
    batch.delete(doc(fs, 'households', HID));
    await assertSucceeds(batch.commit());
  });

  test('the administrator can delete their partner’s devices and record of which Tab they’re in', async () => {
    await seedWhole();
    await assertSucceeds(deleteDoc(doc(db(ALEX), 'households', HID, 'pushTokens', 'sam-token')));
    await assertSucceeds(deleteDoc(doc(db(ALEX), 'users', SAM)));
  });

  test('even if the partner has no record of which Tab they’re in', async () => {
    await seedTab();
    await assertSucceeds(deleteDoc(doc(db(ALEX), 'users', SAM)));
  });

  test('the partner can’t delete the administrator’s devices, record or the Tab', async () => {
    await seedWhole();
    await assertFails(getDocs(collection(db(SAM), 'households', HID, 'pushTokens')));
    await assertFails(deleteDoc(doc(db(SAM), 'households', HID, 'pushTokens', 'alex-token')));
    await assertFails(deleteDoc(doc(db(SAM), 'users', ALEX)));
    await assertFails(deleteDoc(tabRef(SAM)));
  });

  test('outsiders can delete none of it', async () => {
    await seedWhole();
    await assertFails(getDocs(collection(db(OUTSIDER), 'households', HID, 'pushTokens')));
    await assertFails(deleteDoc(doc(db(OUTSIDER), 'households', HID, 'pushTokens', 'alex-token')));
    await assertFails(deleteDoc(doc(db(OUTSIDER), 'users', ALEX)));
    await assertFails(deleteDoc(doc(db(OUTSIDER), 'households', HID, 'entries', 'e1')));
    await assertFails(deleteDoc(tabRef(OUTSIDER)));
  });

  test('everyone can delete their own record of which Tab they’re in', async () => {
    await seedWhole();
    await assertSucceeds(deleteDoc(doc(db(SAM), 'users', SAM)));
  });

  test('the administrator of another Tab can’t delete your record', async () => {
    await seedWhole();
    await seed('households/other', { members: [OUTSIDER], names: { [OUTSIDER]: 'O' } });
    await assertFails(deleteDoc(doc(db(OUTSIDER), 'users', SAM)));
  });
});

describe('joining a Tab', () => {
  const join = (uid, name = uid) => updateDoc(tabRef(uid), { members: arrayUnion(uid), [`names.${uid}`]: name });

  test('a second person can join', async () => {
    await seedTab([ALEX]);
    await assertSucceeds(join(SAM));
  });

  test('a third person can’t', async () => {
    await seedTab();
    await assertFails(join(OUTSIDER));
  });

  test('the joiner can only add themselves and their own name', async () => {
    await seedTab([ALEX]);
    await assertFails(updateDoc(tabRef(SAM), { members: arrayUnion(OUTSIDER), [`names.${OUTSIDER}`]: 'x' }));
    await assertFails(updateDoc(tabRef(SAM), { members: arrayUnion(SAM), [`names.${SAM}`]: 'Sam', [`names.${ALEX}`]: 'x' }));
    await assertFails(updateDoc(tabRef(SAM), { members: arrayUnion(SAM), [`names.${SAM}`]: 'Sam', headerPhoto: 'x' }));
  });

  test('the joiner’s name is text of 1 to 100 characters', async () => {
    await seedTab([ALEX]);
    await assertFails(join(SAM, ''));
    await assertFails(join(SAM, 'x'.repeat(101)));
    await assertFails(join(SAM, ['Sam']));
    await assertFails(updateDoc(tabRef(SAM), { members: arrayUnion(SAM) }));
    await assertSucceeds(join(SAM, 'Sam'));
  });

  test('the person who started it can’t join twice', async () => {
    await seedTab([ALEX]);
    await assertFails(updateDoc(tabRef(ALEX), { members: [ALEX, ALEX] }));
  });
});

describe('changing a Tab', () => {
  test('members can change their own name, and only theirs', async () => {
    await seedTab();
    await assertSucceeds(updateDoc(tabRef(ALEX), { [`names.${ALEX}`]: 'Al' }));
    await assertFails(updateDoc(tabRef(ALEX), { [`names.${SAM}`]: 'Samuel' }));
    await assertFails(updateDoc(tabRef(OUTSIDER), { [`names.${OUTSIDER}`]: 'x' }));
  });

  test('a new name is text of 1 to 100 characters', async () => {
    await seedTab();
    await assertFails(updateDoc(tabRef(ALEX), { [`names.${ALEX}`]: '' }));
    await assertFails(updateDoc(tabRef(ALEX), { [`names.${ALEX}`]: 'x'.repeat(101) }));
    await assertFails(updateDoc(tabRef(ALEX), { [`names.${ALEX}`]: true }));
    await assertFails(updateDoc(tabRef(ALEX), { [`names.${ALEX}`]: deleteField() }));
    await assertSucceeds(updateDoc(tabRef(ALEX), { [`names.${ALEX}`]: 'x'.repeat(100) }));
  });

  test('members can set the header photo to a file in their own Tab', async () => {
    await seedTab();
    await assertSucceeds(updateDoc(tabRef(ALEX), { headerPhoto: `tabs/${HID}/header-1733500000000.jpg` }));
  });

  test('the header photo must be a header file in this Tab', async () => {
    await seedTab();
    await assertFails(updateDoc(tabRef(ALEX), { headerPhoto: 'tabs/other/header-1.jpg' }));
    await assertFails(updateDoc(tabRef(ALEX), { headerPhoto: `tabs/${HID}/receipt-1.jpg` }));
    await assertFails(updateDoc(tabRef(ALEX), { headerPhoto: `tabs/${HID}/header-1.png` }));
    await assertFails(updateDoc(tabRef(ALEX), { headerPhoto: 42 }));
  });

  test('members can remove the header photo', async () => {
    await seedTab([ALEX, SAM], { headerPhoto: `tabs/${HID}/header-1.jpg` });
    await assertSucceeds(updateDoc(tabRef(SAM), { headerPhoto: deleteField() }));
  });

  test('outsiders can’t change the header photo', async () => {
    await seedTab();
    await assertFails(updateDoc(tabRef(OUTSIDER), { headerPhoto: `tabs/${HID}/header-1.jpg` }));
  });

  test('members can’t change who is in the Tab', async () => {
    await seedTab();
    await assertFails(updateDoc(tabRef(ALEX), { members: [ALEX, OUTSIDER] }));
  });
});

describe('entries', () => {
  test('members can add, read, change and delete them', async () => {
    await seedTab();
    await assertSucceeds(setDoc(entryRef(ALEX), expense()));
    await assertSucceeds(getDoc(entryRef(SAM)));
    await assertSucceeds(updateDoc(entryRef(SAM), { description: 'Big shop', updatedAt: serverTimestamp() }));
    await assertSucceeds(deleteDoc(entryRef(SAM)));
  });

  test('outsiders can’t see or touch them', async () => {
    await seedTab();
    await seed(`households/${HID}/entries/e1`, expense({ createdAt: null }));
    await assertFails(getDoc(entryRef(OUTSIDER)));
    await assertFails(getDocs(collection(db(OUTSIDER), 'households', HID, 'entries')));
    await assertFails(setDoc(entryRef(OUTSIDER, 'e2'), expense()));
    await assertFails(deleteDoc(entryRef(OUTSIDER)));
    await assertFails(getDoc(entryRef(null)));
  });

  test('a Tab with only one person can’t have entries yet', async () => {
    await seedTab([ALEX]);
    await assertFails(setDoc(entryRef(ALEX), expense({ shares: { [ALEX]: 1001 } })));
  });

  test('a payment is stored as the payer paying the other person’s share', async () => {
    await seedTab();
    const { split, ...payment } = expense({
      kind: 'settlement', description: 'Payment', paidBy: SAM, shares: { [ALEX]: 2000 }, amount: 2000, createdBy: SAM,
    });
    await assertSucceeds(setDoc(entryRef(SAM), payment));
  });

  test('shares must add up to the amount exactly', async () => {
    await seedTab();
    await assertFails(setDoc(entryRef(ALEX), expense({ shares: { [ALEX]: 500, [SAM]: 500 } })));
    await assertFails(setDoc(entryRef(ALEX), expense({ shares: { [ALEX]: 502, [SAM]: 500 } })));
    await assertSucceeds(setDoc(entryRef(ALEX), expense({ shares: { [ALEX]: 1001 } })));
  });

  test('a change to an entry is checked the same way', async () => {
    await seedTab();
    await seed(`households/${HID}/entries/e1`, expense({ createdAt: null }));
    await assertFails(updateDoc(entryRef(ALEX), { amount: 2000, updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(entryRef(ALEX), { amount: 2000, shares: { [ALEX]: 1000, [SAM]: 1000 }, updatedAt: serverTimestamp() }));
  });

  test('shares are whole pence, not negative, and only for members', async () => {
    await seedTab();
    await assertFails(setDoc(entryRef(ALEX), expense({ shares: { [ALEX]: 500.5, [SAM]: 500.5 } })));
    await assertFails(setDoc(entryRef(ALEX), expense({ shares: { [ALEX]: 1101, [SAM]: -100 } })));
    await assertFails(setDoc(entryRef(ALEX), expense({ shares: { [ALEX]: 501, [SAM]: 400, [OUTSIDER]: 100 } })));
  });

  test('the amount is whole pence, more than nothing and at most £100,000', async () => {
    await seedTab();
    const of = (amount) => expense({ amount, shares: { [ALEX]: amount } });
    await assertFails(setDoc(entryRef(ALEX), of(0)));
    await assertFails(setDoc(entryRef(ALEX), of(10.5)));
    await assertFails(setDoc(entryRef(ALEX), of(10_000_001)));
    await assertSucceeds(setDoc(entryRef(ALEX), of(10_000_000)));
  });

  test('the description is 1 to 120 characters', async () => {
    await seedTab();
    await assertFails(setDoc(entryRef(ALEX), expense({ description: '' })));
    await assertFails(setDoc(entryRef(ALEX), expense({ description: 'x'.repeat(121) })));
    await assertSucceeds(setDoc(entryRef(ALEX), expense({ description: 'x'.repeat(120) })));
  });

  test('the payer is a member, the kind is known and the date is YYYY-MM-DD', async () => {
    await seedTab();
    await assertFails(setDoc(entryRef(ALEX), expense({ paidBy: OUTSIDER })));
    await assertFails(setDoc(entryRef(ALEX), expense({ kind: 'refund' })));
    await assertFails(setDoc(entryRef(ALEX), expense({ date: '6/12/2026' })));
  });

  test('the date has a real month and day', async () => {
    await seedTab();
    for (const date of ['2026-13-01', '2026-00-10', '2026-12-32', '2026-12-00', '2026-12-6']) {
      await assertFails(setDoc(entryRef(ALEX), expense({ date })), date);
    }
    for (const date of ['2026-01-01', '2026-12-31', '2000-01-01', '2026-02-29']) {
      await assertSucceeds(setDoc(entryRef(ALEX, date), expense({ date })), date);
    }
  });

  test('the split is one the expense sheet makes', async () => {
    await seedTab();
    const ok = [
      { type: 'equal' },
      { type: 'percent', percent: 60, uid: ALEX },
      { type: 'percent', percent: 33.3, uid: SAM },
      { type: 'percent', percent: 0, uid: ALEX },
      { type: 'percent', percent: 100, uid: ALEX },
      { type: 'exact', uid: SAM },
    ];
    for (const [i, split] of ok.entries()) await assertSucceeds(setDoc(entryRef(ALEX, `e${i}`), expense({ split })), JSON.stringify(split));
    const bad = [
      'equal',
      { type: 'thirds' },
      { type: 'equal', note: 'x'.repeat(1000) },
      { type: 'percent', percent: 101, uid: ALEX },
      { type: 'percent', percent: -1, uid: ALEX },
      { type: 'percent', percent: '60', uid: ALEX },
      { type: 'percent', percent: 60 },
      { type: 'percent', percent: 60, uid: OUTSIDER },
      { type: 'exact', uid: OUTSIDER },
      { type: 'exact' },
      { type: 'exact', uid: ALEX, pence: 500 },
    ];
    for (const split of bad) await assertFails(setDoc(entryRef(ALEX), expense({ split })), JSON.stringify(split));
  });

  test('a payment has no split', async () => {
    await seedTab();
    const { split, ...payment } = expense({ kind: 'settlement', paidBy: SAM, shares: { [ALEX]: 1001 } });
    await assertSucceeds(setDoc(entryRef(SAM), { ...payment, createdBy: SAM }));
  });

  test('an entry is added by the person signed in, at the server’s time', async () => {
    await seedTab();
    await assertFails(setDoc(entryRef(ALEX), expense({ createdBy: SAM })));
    await assertFails(setDoc(entryRef(ALEX), expense({ createdAt: Timestamp.fromDate(new Date('2000-01-01')) })));
    const { createdAt, ...undated } = expense();
    await assertFails(setDoc(entryRef(ALEX), undated));
  });

  test('a new entry has no updatedAt: only a change sets that', async () => {
    await seedTab();
    await assertFails(setDoc(entryRef(ALEX), expense({ updatedAt: Timestamp.fromDate(new Date('2000-01-01')) })));
    await assertFails(setDoc(entryRef(ALEX), expense({ updatedAt: serverTimestamp() })));
  });

  test('a change keeps who added it and when, and is stamped with the server’s time', async () => {
    await seedTab();
    await setDoc(entryRef(ALEX), expense());
    await assertFails(updateDoc(entryRef(SAM), { createdBy: SAM, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(entryRef(SAM), { createdAt: Timestamp.fromDate(new Date('2000-01-01')), updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(entryRef(SAM), { description: 'Big shop' }));
    await assertFails(updateDoc(entryRef(SAM), { description: 'Big shop', updatedAt: Timestamp.fromDate(new Date('2000-01-01')) }));
    await assertSucceeds(updateDoc(entryRef(SAM), { description: 'Big shop', updatedAt: serverTimestamp() }));
  });

  test('entries can’t carry other fields', async () => {
    await seedTab();
    await assertFails(setDoc(entryRef(ALEX), expense({ category: 'Groceries' })));
  });
});

describe('devices for notifications', () => {
  const TOKEN = 'fcm-token-abc:123';
  const tokenRef = (uid, id = TOKEN, hid = HID) => doc(db(uid), 'households', hid, 'pushTokens', id);
  const device = (uid, over = {}) => ({ uid, token: TOKEN, updatedAt: serverTimestamp(), ...over });

  test('a member can add their own device, stamped with the server’s time', async () => {
    await seedTab();
    await assertSucceeds(setDoc(tokenRef(ALEX), device(ALEX)));
    await assertSucceeds(getDoc(tokenRef(ALEX)));
  });

  test('not for someone else, under another token’s name, with other fields or another time', async () => {
    await seedTab();
    await assertFails(setDoc(tokenRef(ALEX), device(SAM)));
    await assertFails(setDoc(tokenRef(ALEX, 'other'), device(ALEX)));
    await assertFails(setDoc(tokenRef(ALEX), device(ALEX, { name: 'Alex’s phone' })));
    await assertFails(setDoc(tokenRef(ALEX), device(ALEX, { updatedAt: Timestamp.fromDate(new Date('2000-01-01')) })));
  });

  test('nobody outside the Tab can add one, or one in a Tab of one', async () => {
    await seedTab();
    await assertFails(setDoc(tokenRef(OUTSIDER), device(OUTSIDER)));
  });

  test('you can’t see or delete your partner’s devices, unless you’re the administrator', async () => {
    await seedTab();
    await seed(`households/${HID}/pushTokens/${TOKEN}`, { uid: ALEX, token: TOKEN });
    await assertFails(getDoc(tokenRef(SAM)));
    await assertFails(deleteDoc(tokenRef(SAM)));
    await assertFails(getDocs(collection(db(SAM), 'households', HID, 'pushTokens')));
    await assertSucceeds(deleteDoc(tokenRef(ALEX)));
  });

  test('whoever signs in on a browser last takes its device over', async () => {
    await seedTab();
    await seed(`households/${HID}/pushTokens/${TOKEN}`, { uid: SAM, token: TOKEN });
    await assertSucceeds(setDoc(tokenRef(ALEX), device(ALEX)));
  });

  test('you can list your own devices', async () => {
    await seedTab();
    await setDoc(tokenRef(ALEX), device(ALEX));
    await assertSucceeds(getDocs(query(collection(db(ALEX), 'households', HID, 'pushTokens'), where('uid', '==', ALEX))));
  });
});

describe('which Tab you’re in', () => {
  const userRef = (uid, of = uid) => doc(db(uid), 'users', of);

  test('you can say which Tab you’re in, if you are in it', async () => {
    await seedTab();
    await assertSucceeds(setDoc(userRef(ALEX), { household: HID }));
    await assertSucceeds(getDoc(userRef(ALEX)));
  });

  test('in the same batch as starting a Tab', async () => {
    const fs = db(ALEX);
    const batch = writeBatch(fs);
    batch.set(doc(fs, 'households', 'new'), { members: [ALEX], names: { [ALEX]: 'Alex' }, createdAt: serverTimestamp() });
    batch.set(doc(fs, 'users', ALEX), { household: 'new' });
    await assertSucceeds(batch.commit());
  });

  test('in the same batch as joining one', async () => {
    await seedTab([ALEX]);
    const fs = db(SAM);
    const batch = writeBatch(fs);
    batch.update(doc(fs, 'households', HID), { members: arrayUnion(SAM), [`names.${SAM}`]: 'Sam' });
    batch.set(doc(fs, 'users', SAM), { household: HID });
    await assertSucceeds(batch.commit());
  });

  test('not a Tab you aren’t in, or one that doesn’t exist', async () => {
    await seedTab([ALEX]);
    await assertFails(setDoc(userRef(SAM), { household: HID }));
    await assertFails(setDoc(userRef(ALEX), { household: 'nowhere' }));
  });

  test('not for someone else, and nobody else can read yours', async () => {
    await seedTab();
    await assertFails(setDoc(userRef(ALEX, SAM), { household: HID }));
    await seed(`users/${SAM}`, { household: HID });
    await assertFails(getDoc(userRef(ALEX, SAM)));
    await assertFails(getDoc(userRef(OUTSIDER, SAM)));
  });

  test('only the household field, as text', async () => {
    await seedTab();
    await assertFails(setDoc(userRef(ALEX), { household: HID, admin: true }));
    await assertFails(setDoc(userRef(ALEX), { household: 42 }));
    await assertFails(setDoc(userRef(ALEX), {}));
  });

  test('starting and joining Tabs still work without it', async () => {
    await assertSucceeds(setDoc(tabRef(ALEX), { members: [ALEX], names: { [ALEX]: 'Alex' }, createdAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(tabRef(SAM), { members: arrayUnion(SAM), [`names.${SAM}`]: 'Sam' }));
  });
});
