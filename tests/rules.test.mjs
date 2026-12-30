// Database rules tests. Run against the local Firestore emulator, never the live project.
import {test, before, beforeEach, after} from 'node:test';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment, assertSucceeds as ok, assertFails as no} from '@firebase/rules-unit-testing';
import {doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp, Timestamp, collection, query, where, getDocs} from 'firebase/firestore';

let env;
const ADMIN = 'darksky.guild2011@gmail.com';
const as = (uid, email = uid + '@x.com', verified = true) => env.authenticatedContext(uid, {email, email_verified: verified, firebase: {identities: {'github.com': ['gh-' + uid]}}}).firestore();
const data = (uid, repo, extra = {}) => ({repo, uid, approved: true, auto: true, createdAt: serverTimestamp(), githubId: 'gh-' + uid, ...extra});
const id = repo => repo.toLowerCase().replace('/', '~');
function submit(db, uid, repo, extra) {
  const b = writeBatch(db);
  b.set(doc(db, 'repos', id(repo)), data(uid, repo, extra));
  b.set(doc(db, 'limits', uid), {last: id(repo), at: serverTimestamp()});
  return b.commit();
}

before(async () => {
  env = await initializeTestEnvironment({projectId: 'demo-repo-hub', firestore: {rules: readFileSync('firestore.rules', 'utf8')}});
});
beforeEach(() => env.clearFirestore());
after(() => env.cleanup());

test('verified owner submission goes live', () => ok(submit(as('a'), 'a', 'me/tool')));
test('signed-out and unverified users cannot submit', async () => {
  await no(submit(env.unauthenticatedContext().firestore(), 'a', 'me/tool'));
  await no(submit(as('a', 'a@x.com', false), 'a', 'me/tool'));
});
test('needs a connected GitHub account and its real ID', async () => {
  await no(submit(as('a'), 'a', 'me/tool', {githubId: 'gh-b'}));
  const plain = env.authenticatedContext('a', {email: 'a@x.com', email_verified: true}).firestore();
  await no(submit(plain, 'a', 'me/tool'));
});
test('cannot skip the owner check, fake the owner, add fields or send bad names', async () => {
  const db = as('a');
  await no(submit(db, 'a', 'me/tool', {auto: false}));
  await no(submit(db, 'a', 'me/tool', {uid: 'b'}));
  await no(submit(db, 'a', 'me/tool', {extra: 1}));
  await no(submit(db, 'a', 'me/<script>'));
  await no(submit(db, 'a', 'me/' + 'x'.repeat(200)));
});
test('rate limit: no skipping the limit record, one per minute, one per batch', async () => {
  const db = as('a');
  await no(setDoc(doc(db, 'repos', 'me~tool'), data('a', 'me/tool')));
  const b = writeBatch(db);
  b.set(doc(db, 'repos', 'me~one'), data('a', 'me/one'));
  b.set(doc(db, 'repos', 'me~two'), data('a', 'me/two'));
  b.set(doc(db, 'limits', 'a'), {last: 'me~two', at: serverTimestamp()});
  await no(b.commit());
  await ok(submit(db, 'a', 'me/one'));
  await no(submit(db, 'a', 'me/two'));
  await no(deleteDoc(doc(db, 'limits', 'a')));
  await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), 'limits', 'a'), {last: 'me~one', at: Timestamp.fromMillis(Date.now() - 120000)}));
  await ok(submit(db, 'a', 'me/two'));
});
test('pending repos are private; only admin approves and removes', async () => {
  await ok(submit(as('z', ADMIN), 'z', 'me/tool', {approved: false}));
  const anon = env.unauthenticatedContext().firestore(), admin = as('z', ADMIN), ref = db => doc(db, 'repos', 'me~tool');
  await no(getDoc(ref(anon)));
  await no(getDoc(ref(as('b'))));
  await ok(getDoc(ref(as('z', ADMIN))));
  await no(updateDoc(ref(as('a')), {approved: true}));
  await no(deleteDoc(ref(as('a'))));
  await no(updateDoc(ref(as('z', ADMIN, false)), {approved: true}));
  await no(updateDoc(ref(admin), {repo: 'evil/repo'}));
  await no(updateDoc(ref(admin), {approved: 'yes'}));
  await ok(updateDoc(ref(admin), {approved: true}));
  await ok(getDocs(query(collection(anon, 'repos'), where('approved', '==', true))));
  await ok(deleteDoc(ref(admin)));
});
test('admin is not rate limited', async () => {
  const db = as('z', ADMIN);
  await ok(submit(db, 'z', 'me/one'));
  await ok(submit(db, 'z', 'me/two'));
});
test('users cannot touch other data', async () => {
  await no(setDoc(doc(as('a'), 'other/x'), {a: 1}));
  await no(setDoc(doc(as('a'), 'limits', 'b'), {last: 'x', at: serverTimestamp()}));
});
