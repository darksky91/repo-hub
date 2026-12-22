// Sign-in and community submissions (Firebase Auth + Firestore)
import {firebaseConfig, adminEmail} from './firebase-config.js';

const $ = id => document.getElementById(id);
const say = text => $('authMsg').textContent = $('addMsg').textContent = text;
const CDN = 'https://www.gstatic.com/firebasejs/13.5.1/firebase-';

async function start() {
  if (!firebaseConfig.apiKey) {
    $('authBtn').onclick = $('addBtn').onclick = () => { $('auth').showModal(); say('Sign-in is not set up yet. Add your Firebase details to firebase-config.js.'); };
    return;
  }
  const [{initializeApp}, A, F] = await Promise.all(['app', 'auth', 'firestore'].map(m => import(CDN + m + '.js')));
  const app = initializeApp(firebaseConfig), auth = A.getAuth(app), db = F.getFirestore(app), col = F.collection(db, 'repos');
  let user = null;

  const fail = e => say({
    'auth/invalid-credential': 'Wrong email or password.',
    'auth/email-already-in-use': 'An account with this email already exists. Sign in instead.',
    'auth/weak-password': 'Password must be at least 6 characters.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/popup-closed-by-user': 'Sign-in was cancelled.',
    'permission-denied': 'Not allowed. The repository may already be submitted.'
  }[e.code] || 'Something went wrong: ' + (e.code || e.message));
  const run = fn => async ev => { ev?.preventDefault(); say(''); try { await fn(); } catch (e) { fail(e); } };
  const creds = () => [$('email').value.trim(), $('password').value];

  $('google').onclick = run(() => A.signInWithPopup(auth, new A.GoogleAuthProvider()));
  $('emailForm').onsubmit = run(() => A.signInWithEmailAndPassword(auth, ...creds()));
  $('signup').onclick = run(async () => {
    const {user} = await A.createUserWithEmailAndPassword(auth, ...creds());
    await A.sendEmailVerification(user);
    say('Verification email sent. Verify it, then reload this page.');
  });
  $('reset').onclick = run(async () => { await A.sendPasswordResetEmail(auth, creds()[0]); say('If that account exists, a reset link has been sent.'); });
  $('signout').onclick = run(async () => { await A.signOut(auth); $('add').close(); });

  $('authBtn').onclick = $('addBtn').onclick = () => {
    say('');
    if (!user) return $('auth').showModal();
    $('add').showModal();
    run(lists)();
  };

  A.onAuthStateChanged(auth, u => {
    user = u;
    $('authBtn').textContent = u ? 'Account' : 'Sign in';
    if (!u) return;
    $('who').textContent = u.email;
    if (u.emailVerified) $('auth').close();
    else say('Please verify your email before submitting. Check your inbox.');
  });

  $('addForm').onsubmit = run(async () => {
    const name = clean($('newRepo').value);
    if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(name)) return say('Use the format owner/repo.');
    if (!user.emailVerified) return say('Verify your email first, then reload this page.');
    let repo;
    try { repo = await gh('repos/' + name); } catch { return say('Public repository not found on GitHub.'); }
    await F.setDoc(F.doc(col, repo.full_name.toLowerCase().replace('/', '~')),
      {repo: repo.full_name, uid: user.uid, approved: false, createdAt: F.serverTimestamp()});
    $('newRepo').value = '';
    say('Submitted. It will appear once approved.');
    await lists();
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
      row.append(button('Remove', () => F.deleteDoc(d.ref)));
      $(target).append(row);
    });
  }

  async function lists() {
    const find = (...w) => F.getDocs(F.query(col, F.where(...w))).then(s => s.docs);
    rows('mine', await find('uid', '==', user.uid));
    const isAdmin = user.emailVerified && user.email === adminEmail;
    $('adminBox').hidden = !isAdmin;
    if (isAdmin) {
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
