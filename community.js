// Sign-in and community submissions (Firebase Auth + Firestore)
import {firebaseConfig, adminEmail} from './firebase-config.js';

const $ = id => document.getElementById(id);
const say = text => $('addMsg').textContent = $('accMsg').textContent = text;
const CDN = 'https://www.gstatic.com/firebasejs/13.5.1/firebase-';

async function start() {
  $('authBtn').onclick = $('addBtn').onclick = () => location.assign('login.html');
  if (!firebaseConfig.apiKey) return;
  const [{initializeApp}, A, F] = await Promise.all(['app', 'auth', 'firestore'].map(m => import(CDN + m + '.js')));
  const app = initializeApp(firebaseConfig), auth = A.getAuth(app), db = F.getFirestore(app), col = F.collection(db, 'repos');
  let user = null;
  const isAdmin = () => !!user && user.emailVerified && user.email === adminEmail;

  // Numeric ID of the connected GitHub account. The database rules check it against the login token.
  const githubId = () => user?.providerData.find(p => p.providerId === 'github.com')?.uid;
  const showGithub = () => {
    $('github').hidden = !!githubId();
    $('githubState').textContent = githubId() ? 'GitHub connected. You can add repositories you own.' : 'Connect the GitHub account that owns your repository.';
  };
  const linkErrors = {
    'auth/credential-already-in-use': 'This GitHub account is already connected to another Repo Hub account.',
    'auth/popup-closed-by-user': 'GitHub window was closed before it finished.',
    'auth/operation-not-allowed': 'GitHub connection is not switched on yet.'
  };
  const fail = e => say(linkErrors[e.code] || (e.code === 'permission-denied' ? 'Not allowed. It may already be submitted, or you added one less than a minute ago.' : 'Something went wrong: ' + (e.code || e.message)));
  const run = fn => async ev => { ev?.preventDefault(); say(''); try { await fn(); } catch (e) { fail(e); } };

  const connect = run(async () => {
    await A.linkWithPopup(user, new A.GithubAuthProvider());
    await user.getIdToken(true); // the new token carries the GitHub ID
    showGithub();
    showProfile();
    await myRepos();
  });
  $('github').onclick = $('accGithub').onclick = connect;

  // Ask first. Only "Yes, log out" signs out (Cancel and Esc stay signed in)
  $('signout').onclick = () => { $('logout').returnValue = ''; $('logout').showModal(); };
  $('logout').onclose = run(async () => {
    if ($('logout').returnValue !== 'yes') return;
    await A.signOut(auth);
    $('account').close();
  });

  const openAdd = () => {
    say('');
    if (!user) return location.assign('login.html');
    $('add').showModal();
    showGithub();
    run(myRepos)();
  };
  $('addBtn').onclick = openAdd;
  $('accAdd').onclick = () => { $('account').close(); openAdd(); };

  $('authBtn').onclick = () => {
    say('');
    if (!user) return location.assign('login.html');
    showProfile();
    $('account').showModal();
    run(lists)();
  };

  // Photo, name and badges at the top of the account screen
  function showProfile() {
    const name = user.displayName || (user.email || 'user').split('@')[0];
    const photo = user.photoURL || user.providerData.find(p => p.photoURL)?.photoURL;
    const avatar = $('avatar');
    avatar.textContent = photo ? '' : name[0].toUpperCase();
    if (photo) avatar.append(Object.assign(document.createElement('img'), {src: photo, alt: '', width: 96, height: 96, referrerPolicy: 'no-referrer'}));
    $('accName').textContent = name;
    $('who').textContent = user.email;
    const ids = user.providerData.map(p => p.providerId);
    const badges = [user.emailVerified ? '✓ Email verified' : 'Email not verified', ids.includes('google.com') && 'Google', ids.includes('github.com') && 'GitHub connected', isAdmin() && 'Admin'];
    $('badges').replaceChildren(...badges.filter(Boolean).map(t => Object.assign(document.createElement('span'), {textContent: t})));
    $('accGithub').hidden = !!githubId();
  }

  // Your projects as cards, with totals above them
  async function myProjects(docs) {
    const info = await Promise.all(docs.map(d => gh('repos/' + d.data().repo).catch(() => null)));
    const found = info.filter(Boolean);
    $('sProjects').textContent = docs.filter(d => d.data().approved).length;
    $('sStars').textContent = found.reduce((n, r) => n + r.stargazers_count, 0);
    $('sLangs').textContent = new Set(found.map(r => r.language).filter(Boolean)).size;
    const make = (tag, text, props) => Object.assign(document.createElement(tag), {textContent: text, ...props});
    $('mine').replaceChildren(...docs.map((d, i) => {
      const {repo, approved} = d.data(), r = info[i], card = make('article', '', {className: 'project'});
      const foot = make('div', '', {className: 'foot'});
      foot.append(make('span', r?.language || 'Other'), make('span', '★ ' + (r?.stargazers_count ?? 0)), make('a', 'Open ↗', {href: 'https://github.com/' + repo, target: '_blank', rel: 'noopener'}));
      if (isAdmin()) foot.append(make('button', 'Remove', {type: 'button', onclick: run(() => remove(d))}));
      card.append(make('span', approved ? '● Live' : '○ Pending', {className: approved ? 'live' : 'muted'}), make('h4', repo.split('/')[1]), make('p', r?.description || 'No description'), foot);
      return card;
    }));
    $('empty').hidden = docs.length > 0;
  }

  A.onAuthStateChanged(auth, async u => {
    user = u;
    $('authBtn').textContent = u ? 'My account' : 'Sign in';
    if (!u) return;
    // pick up an email that was verified after sign-up
    if (!u.emailVerified) {
      try { await u.reload(); if (u.emailVerified) await u.getIdToken(true); } catch (e) { console.warn(e); }
    }
  });

  // Saves one repo. It goes live at once because the owner matches the connected GitHub account.
  async function submit(name) {
    if (!user.emailVerified) return say('Please open the verification link in your email first, then reload this page.');
    if (!isAdmin() && !githubId()) return say('Connect your GitHub account first.');
    let repo;
    try { repo = await gh('repos/' + name); } catch { return say('Public repository not found on GitHub.'); }
    if (!isAdmin() && String(repo.owner.id) !== githubId()) return say('You can only add repositories owned by your connected GitHub account.');
    if (!await confirmAdd(repo)) return;
    // The limits record lets the database rules allow one submission per minute
    const id = repo.full_name.toLowerCase().replace('/', '~'), batch = F.writeBatch(db);
    batch.set(F.doc(col, id), {repo: repo.full_name, uid: user.uid, approved: true, createdAt: F.serverTimestamp(), ...(!isAdmin() && {auto: true, githubId: githubId()})});
    batch.set(F.doc(db, 'limits', user.uid), {last: id, at: F.serverTimestamp()});
    await batch.commit();
    if (!repos.some(r => r.full_name === repo.full_name)) { repos.push(repo); refresh(); }
    say(repo.full_name + ' is now live on Repo Hub.');
    await myRepos();
  }

  // Preview page. Resolves true only if "Add to Repo Hub" is pressed (Back and Esc cancel)
  const confirmAdd = r => new Promise(done => {
    const box = $('preview');
    $('previewName').textContent = r.full_name;
    $('previewDesc').textContent = r.description || 'No description';
    $('previewMeta').textContent = `${r.language || 'Other'} · ★ ${r.stargazers_count}${r.fork ? ' · Fork' : ''}`;
    $('previewLink').href = 'https://github.com/' + r.full_name;
    box.returnValue = '';
    box.onclose = () => done(box.returnValue === 'add');
    box.showModal();
  });

  // Public repositories of the connected GitHub account, each with an add button
  async function myRepos() {
    const box = $('ghRepos'), id = githubId();
    $('ghBox').hidden = !id;
    if (!id) return;
    box.textContent = 'Loading your repositories…';
    try {
      const {login} = await gh('user/' + id), all = [];
      for (let page = 1; page <= 3; page++) {
        const part = await gh(`users/${login}/repos?type=owner&sort=updated&per_page=100&page=${page}`);
        all.push(...part);
        if (part.length < 100) break;
      }
      const added = new Set(repos.map(r => r.full_name));
      box.innerHTML = all.length ? '' : '<p class="muted">No public repositories found.</p>';
      const make = (tag, text, props) => Object.assign(document.createElement(tag), {textContent: text, ...props});
      all.forEach(r => {
        const done = added.has(r.full_name), card = make('article', '', {className: done ? 'repo-card done' : 'repo-card'});
        const head = make('div', '', {className: 'repo-head'}), title = make('div', ''), meta = make('div', '', {className: 'repo-meta'});
        title.append(make('h4', r.name), make('small', r.fork ? 'Fork' : 'Public repository'));
        head.append(make('span', r.name[0].toUpperCase(), {className: 'repo-icon', ariaHidden: 'true'}), title);
        meta.append(make('span', r.language || 'Other', {className: 'chip'}), make('span', '★ ' + r.stargazers_count, {className: 'chip'}));
        card.append(head, make('p', r.description || 'No description yet'), meta,
          make('button', done ? '✓ Added' : '+ Add to Repo Hub', {type: 'button', className: done ? '' : 'primary', disabled: done, onclick: run(() => submit(r.full_name))}));
        box.append(card);
      });
    } catch {
      box.textContent = 'Could not load your repositories (GitHub limit). Please try again later.';
    }
  }

  // Resolves true only if the admin presses "Yes, remove" (Cancel and Esc keep the repo)
  const confirmRemove = repo => new Promise(done => {
    const box = $('confirm');
    $('confirmName').textContent = repo;
    box.returnValue = '';
    box.onclose = () => done(box.returnValue === 'remove');
    box.showModal();
  });

  // For the admin: does the submitter's GitHub account own the repo?
  async function isOwner({repo, githubId}) {
    try { return String((await gh('repos/' + repo)).owner.id) === githubId; } catch { return false; }
  }

  // Removes a submission and takes it off the home page at once
  async function remove(d) {
    const {repo} = d.data();
    if (!await confirmRemove(repo)) return;
    await F.deleteDoc(d.ref);
    const name = repo.toLowerCase();
    // Projects listed in repos.json stay, they are not community submissions
    if (!config.repos.some(r => clean(r).toLowerCase() === name)) {
      repos = repos.filter(r => r.full_name.toLowerCase() !== name);
      refresh();
    }
    await lists();
    $('adminMsg').textContent = repo + ' was removed from Repo Hub.';
    $('adminMsg').scrollIntoView({block: 'nearest'});
  }

  // Cards for the admin: waiting and live community projects
  async function cards(target, docs) {
    const info = await Promise.all(docs.map(d => gh('repos/' + d.data().repo).catch(() => null)));
    const make = (tag, text, props) => Object.assign(document.createElement(tag), {textContent: text, ...props});
    const list = docs.map((d, i) => {
      const {repo, approved, auto, githubId} = d.data(), r = info[i], [owner, name] = repo.split('/');
      const card = make('article', '', {className: 'repo-card'});
      const head = make('div', '', {className: 'repo-head'}), title = make('div', ''), meta = make('div', '', {className: 'repo-meta'});
      title.append(make('h4', name), make('small', 'by ' + owner));
      head.append(make('span', name[0].toUpperCase(), {className: 'repo-icon', ariaHidden: 'true'}), title);
      // Submissions made by the admin carry no GitHub ID, so there is nothing to compare
      const checked = auto || !approved, ok = !!r && String(r.owner.id) === githubId;
      meta.append(make('span', approved ? '● Live' : '○ Pending', {className: 'chip'}),
        make('span', !r ? 'Not found on GitHub' : !checked ? 'Added by admin' : ok ? '✓ Owner verified' : 'Owner not verified', {className: r && (!checked || ok) ? 'chip good' : 'chip bad'}));
      if (r) meta.append(make('span', r.language || 'Other', {className: 'chip'}), make('span', '★ ' + r.stargazers_count, {className: 'chip'}));
      const foot = make('div', '', {className: 'card-actions'});
      foot.append(make('a', 'Open ↗', {className: 'btn', href: 'https://github.com/' + repo, target: '_blank', rel: 'noopener', ariaLabel: 'Open ' + repo + ' on GitHub'}));
      if (!approved && ok) foot.append(make('button', 'Approve', {type: 'button', className: 'primary', onclick: run(async () => { await F.updateDoc(d.ref, {approved: true}); await lists(); })}));
      foot.append(make('button', 'Remove', {type: 'button', className: 'remove', ariaLabel: 'Remove ' + repo, onclick: run(() => remove(d))}));
      card.append(head, make('p', r?.description || 'No description'), meta, foot);
      return card;
    });
    $(target).replaceChildren(...(list.length ? list : [make('p', 'Nothing here yet.', {className: 'muted'})]));
  }

  async function lists() {
    const find = (...w) => F.getDocs(F.query(col, F.where(...w))).then(s => s.docs);
    await myProjects(await find('uid', '==', user.uid));
    $('adminBox').hidden = !isAdmin();
    if (isAdmin()) {
      $('adminMsg').textContent = '';
      const waiting = await find('approved', '==', false), live = await find('approved', '==', true);
      $('pendingCount').textContent = waiting.length;
      $('liveCount').textContent = live.length;
      await Promise.all([cards('pending', waiting), cards('live', live)]);
    }
  }

  // Show approved submissions next to your own repos.json list
  await ready;
  const snap = await F.getDocs(F.query(col, F.where('approved', '==', true)));
  const found = await Promise.allSettled(snap.docs.map(d => gh('repos/' + d.data().repo)));
  const have = new Set(repos.map(r => r.full_name));
  // Self-published entries are shown only if the submitter's GitHub account owns the repo
  const owned = (r, i) => { const d = snap.docs[i].data(); return !d.auto || String(r.value.owner.id) === d.githubId; };
  repos.push(...found.filter((r, i) => r.status === 'fulfilled' && owned(r, i) && !have.has(r.value.full_name)).map(r => r.value));
  refresh();
}

start().catch(e => { console.warn(e); $('status').textContent = 'Community projects could not be loaded.'; });
