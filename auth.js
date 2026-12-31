// Sign in and create account pages
import {firebaseConfig} from './firebase-config.js';

// Stop other sites from showing this page inside a frame (clickjacking)
if (window.top !== window.self) {
  document.documentElement.textContent = 'Open Repo Hub in its own tab.';
  throw new Error('framed');
}

const $ = id => document.getElementById(id);
const say = text => {
  $('msg').textContent = text;
  if (text) $('msg').scrollIntoView({block: 'nearest'}); // errors must not stay below the screen
};
const CDN = 'https://www.gstatic.com/firebasejs/13.5.1/firebase-';
const signup = document.body.dataset.page === 'signup';

$('show').onchange = e => document.querySelectorAll('[data-pass]').forEach(i => i.type = e.target.checked ? 'text' : 'password');

async function start() {
  const [{initializeApp}, A] = await Promise.all(['app', 'auth'].map(m => import(CDN + m + '.js')));
  const auth = A.getAuth(initializeApp(firebaseConfig));
  const errors = {
    'auth/invalid-credential': 'That email and password do not match.',
    'auth/email-already-in-use': 'You already have an account with this email. Try signing in.',
    'auth/weak-password': 'Please use at least 8 characters for your password.',
    'auth/invalid-email': 'That email address does not look right.',
    'auth/popup-closed-by-user': 'GitHub sign-in was closed before it finished.',
    'auth/account-exists-with-different-credential': 'You already have an account with this email. Sign in with your email and password (use Forgot password if you never set one), then press Add a repo and Connect GitHub.',
    'auth/unauthorized-domain': 'This website is not yet allowed in Firebase settings.',
    'auth/operation-not-allowed': 'This sign-in method is not switched on yet.'
  };
  const run = fn => async e => {
    e?.preventDefault(); say('');
    try { await fn(); } catch (err) { say(errors[err.code] || 'Something went wrong (' + (err.code || err.message) + ').'); }
  };
  const home = () => location.assign('./');

  $('githubLogin').onclick = run(async () => {
    if (signup && !$('agree').checked) return say('Please tick “I agree” first.');
    const {user} = await A.signInWithPopup(auth, new A.GithubAuthProvider());
    if (user.emailVerified || !user.email) return home();
    // Adding a repo needs a verified email, and GitHub sign-in may not mark it verified
    await A.sendEmailVerification(user);
    say('Signed in with GitHub. We sent a link to ' + user.email + '. Open it once, then go to the home page.');
  });
  if (signup) $('password').oninput = $('confirm').oninput = () => $('confirm').setCustomValidity('');
  $('form').onsubmit = run(async () => {
    const email = $('email').value.trim(), password = $('password').value;
    if (!signup) { await A.signInWithEmailAndPassword(auth, email, password); return home(); }
    if (password !== $('confirm').value) {
      // Shows the message next to the field and focuses it
      $('confirm').setCustomValidity('The two passwords are not the same.');
      return $('confirm').reportValidity();
    }
    const {user} = await A.createUserWithEmailAndPassword(auth, email, password);
    await A.updateProfile(user, {displayName: $('name').value.trim()});
    await A.sendEmailVerification(user);
    $('form').hidden = true;
    say('Almost done. We sent a link to ' + email + '. Open it, then go back to the home page. Check spam if you do not see it.');
  });
  if (!signup) $('reset').onclick = run(async () => {
    const email = $('email').value.trim();
    if (!email) return say('Type your email above first.');
    await A.sendPasswordResetEmail(auth, email);
    say('If that account exists, a reset link is on its way.');
  });
}

$('form').onsubmit = e => e.preventDefault();
start().catch(() => say('Sign-in could not load. Check your connection and reload.'));
