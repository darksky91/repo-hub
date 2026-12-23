// Sign-in and community submissions (Firebase Auth + Firestore)
import {firebaseConfig, adminEmail} from './firebase-config.js';

const $ = id => document.getElementById(id);
const say = text => $('addMsg').textContent = text;
const CDN = 'https://www.gstatic.com/firebasejs/13.5.1/firebase-';

async function start() {
  $('authBtn').onclick = $('addBtn').onclick = () => location.assign('login.html');
  if (!firebaseConfig.apiKey) return;
  const [{initializeApp}, A, F] = await Promise.all(['app', 'auth', 'firestore'].map(m => import(CDN + m + '.js')));
  const app = initializeApp(firebaseConfig), auth = A.getAuth(app), db = F.getFirestore(app), col = F.collection(db, 'repos');
  let user = null;
  const isAdmin = () => !!user && user.emailVerified && user.email === adminEmail;

  const fail = e => say(e.code === 'permission-denied' ? 'Not allowed. It may already be submitted, or you added one less than a minute ago.' : 'Something went wrong: ' + (e.code || e.message));
  const run = fn => async ev => { ev?.preventDefault(); say(''); try { await fn(); } catch (e) { fail(e); } };

  $('signout').onclick = run(async () => { await A.signOut(auth); $('add').close(); });

  $('authBtn').onclick = $('addBtn').onclick = () => {
    say('');
    if (!user) return location.assign('login.html');
    $('add').showModal();
    run(lists)();
  };

  A.onAuthStateChanged(auth, async u => {
    user = u;
    $('authBtn').textContent = u ? 'My account' : 'Sign in';
    if (!u) return;
    $('who').textContent = u.email;
    // pick up an email that was verified after sign-up
    if (!u.emailVerified) {
      try { await u.reload(); if (u.emailVerified) await u.getIdToken(true); } catch (e) { console.warn(e); }
    }
  });

  $('addForm').onsubmit = run(async () => {
    const name = clean($('newRepo').value);
    if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(name)) return say('Use the format owner/repo.');
    if (!user.emailVerified) return say('Please open the verification link in your email first, then reload this page.');
    let repo;
    try { repo = await gh('repos/' + name); } catch { return say('Public repository not found on GitHub.'); }
    // The limits record lets the database rules allow one submission per minute
    const id = repo.full_name.toLowerCase().replace('/', '~'), batch = F.writeBatch(db);
    batch.set(F.doc(col, id), {repo: repo.full_name, uid: user.uid, approved: false, createdAt: F.serverTimestamp()});
    batch.set(F.doc(db, 'limits', user.uid), {last: id, at: F.serverTimestamp()});
    await batch.commit();
    $('newRepo').value = '';
    say('Submitted. It will appear once approved.');
    await lists();
  });

  // Resolves true only if the admin presses "Yes, remove" (Cancel and Esc keep the repo)
  const confirmRemove = repo => new Promise(done => {
    const box = $('confirm');
    $('confirmName').textContent = repo;
    box.returnValue = '';
    box.onclose = () => done(box.returnValue === 'remove');
    box.showModal();
  });

  function rows(target, docs, admin) {
    $(target).innerHTML = docs.length ? '' : '<p class="muted">Nothing here yet.</p>';
    docs.forEach(d => {
      const {repo, approved} = d.data(), row = document.createElement('div');
      row.className = 'row';
      const link = Object.assign(document.createElement('a'), {textContent: repo, href: 'https://github.com/' + repo, target: '_blank', rel: 'noopener'});
      const button = (text, fn) => Object.assign(document.createElement('button'), {textContent: text, type: 'button', onclick: run(async () => { await fn(); await lists(); })});
      row.append(link, Object.assign(document.createElement('span'), {className: 'muted', textContent: approved ? 'Live' : 'Pending'}));
      if (admin) row.append(button('Approve', () => F.updateDoc(d.ref, {approved: true})));
      if (isAdmin()) row.append(button('Remove', async () => { if (await confirmRemove(repo)) await F.deleteDoc(d.ref); }));
      $(target).append(row);
    });
  }

  async function lists() {
    const find = (...w) => F.getDocs(F.query(col, F.where(...w))).then(s => s.docs);
    rows('mine', await find('uid', '==', user.uid));
    $('adminBox').hidden = !isAdmin();
    if (isAdmin()) {
      rows('pending', await find('approved', '==', false), true);
      rows('live', await find('approved', '==', true));
    }
  }

  // Show approved submissions next to your own repos.json list
  await ready;
  const snap = await F.getDocs(F.query(col, F.where('approved', '==', true)));
  const found = await Promise.allSettled(snap.docs.map(d => gh('repos/' + d.data().repo)));
  const have = new Set(repos.map(r => r.full_name));
  repos.push(...found.filter(r => r.status === 'fulfilled' && !have.has(r.value.full_name)).map(r => r.value));
  refresh();
}

start().catch(e => { console.warn(e); $('status').textContent = 'Community projects could not be loaded.'; });
