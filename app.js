import { firebaseConfig, ALLOWED_EMAIL } from './firebase-config.js';
const $ = (id) => document.getElementById(id);
const KEY = 'studydesk_v1',
  CFG = 'studydesk_firebase_config';
let db = null,
  auth = null,
  authMod = null,
  fsMod = null,
  firebaseApp = null,
  firebaseInitPromise = null,
  authStateUnsubscribe = null,
  cloud = false,
  subjects = [],
  tests = [],
  currentSubject = null,
  modalAction = null;
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const localLoad = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{"subjects":[],"tests":[],"attempts":[]}');
  } catch {
    return { subjects: [], tests: [], attempts: [] };
  }
};
const localSave = (data) => localStorage.setItem(KEY, JSON.stringify(data));
let localData = localLoad();
subjects = localData.subjects || [];
tests = localData.tests || [];
function msg(text, type = '') {
  const el = document.createElement('div');
  el.className = 'notice ' + type;
  el.textContent = text;
  return el;
}
function setCloud(label, on) {
  $('cloudStatus').textContent = label;
  $('cloudDot').classList.toggle('online', !!on);
}
function saveLocal() {
  localData.subjects = subjects;
  localData.tests = tests;
  localSave(localData);
}
function allAttempts() {
  return localData.attempts || [];
}
// Newest first; items without a creation time go last.
const newestFirst = (a, b) => (b.createdAt || 0) - (a.createdAt || 0);
function renderHome() {
  const root = $('subjectCards');
  root.innerHTML = '';
  if (!subjects.length) {
    const e = msg('No subjects yet. Select “Add subject” to create your first one.');
    e.className = 'empty';
    root.append(e);
    return;
  }
  [...subjects].sort(newestFirst).forEach((s) => {
    const n = tests.filter((t) => t.subjectId === s.id).length;
    const card = document.createElement('div');
    card.className = 'subject';
    const open = document.createElement('button');
    open.className = 'subject-open';
    open.innerHTML = `<h3>${esc(s.name)}</h3><p>${n} question ${n === 1 ? 'set' : 'sets'}</p>`;
    open.onclick = () => openSubject(s.id);
    const load = document.createElement('button');
    load.className = 'primary';
    load.textContent = 'Load questions';
    load.onclick = () => {
      if (!requireLogin()) return;
      currentSubject = s.id;
      addTest();
    };
    card.append(open, load);
    root.append(card);
  });
}
function openSubject(id) {
  if (!requireLogin()) return;
  currentSubject = id;
  const s = subjects.find((x) => x.id === id);
  if (!s) return;
  $('homeView').classList.add('hidden');
  $('subjectView').classList.remove('hidden');
  $('subjectTitle').textContent = s.name;
  $('subjectSub').textContent = 'Manage tests and review your previous attempts.';
  renderTests();
}
function goHome() {
  $('subjectView').classList.add('hidden');
  $('homeView').classList.remove('hidden');
  currentSubject = null;
  renderHome();
}
function renderTests() {
  const list = tests.filter((t) => t.subjectId === currentSubject).sort(newestFirst);
  $('subjectTestCount').textContent = list.length + ' tests';
  const root = $('testList');
  root.innerHTML = '';
  if (!list.length) {
    root.append(msg('No tests in this subject. Select “Add test” to create the first one.'));
    return;
  }
  list.forEach((t) => {
    const ats = allAttempts().filter((a) => a.testId === t.id);
    const best = ats.length ? Math.max(...ats.map((a) => Number(a.score) || 0)).toFixed(2) : '—';
    const last = ats.length
      ? new Date(
          ats.slice().sort((a, b) => b.completedAt - a.completedAt)[0].completedAt,
        ).toLocaleDateString()
      : 'Never';
    const el = document.createElement('div');
    el.className = 'test';
    const info = document.createElement('div');
    info.innerHTML = `<h3>${esc(t.title)}</h3><p>${t.questions.length} questions · ${t.duration} minutes · +${t.positive} / −${t.negative}</p><div class="meta"><span>Attempts: <b>${ats.length}</b></span><span>Best score: <b>${best}</b></span><span>Last attempt: ${last}</span></div>`;
    const right = document.createElement('div');
    right.className = 'right';
    const start = document.createElement('button');
    start.className = 'primary';
    start.textContent = 'Start test';
    start.onclick = () => startTest(t.id);
    const history = document.createElement('button');
    history.textContent = 'History';
    history.onclick = () => showHistory(t.id);
    const edit = document.createElement('button');
    edit.textContent = 'Edit';
    edit.onclick = () => editTest(t.id);
    const del = document.createElement('button');
    del.className = 'danger';
    del.textContent = 'Delete';
    del.onclick = () => deleteTest(t.id);
    if (t.isHtml) {
      info.innerHTML = `<h3>${esc(t.title)}</h3><p>HTML test</p>`;
      right.append(start, edit, del);
    } else right.append(start, history, edit, del);
    el.append(info, right);
    root.append(el);
  });
}
function showModal(title, body, action, saveText = 'Save') {
  $('modalCancel').classList.remove('hidden');
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = '';
  $('modalBody').append(body);
  $('modalSave').textContent = saveText;
  modalAction = action;
  $('modal').classList.remove('hidden');
}
function closeModal() {
  $('modal').classList.add('hidden');
  modalAction = null;
}
function formField(label, control, hint) {
  const w = document.createElement('div');
  w.className = 'field';
  const l = document.createElement('label');
  l.textContent = label;
  w.append(l, control);
  if (hint) {
    const h = document.createElement('div');
    h.className = 'hint';
    h.textContent = hint;
    w.append(h);
  }
  return w;
}
function input(placeholder, value = '', type = 'text') {
  const x = document.createElement('input');
  x.placeholder = placeholder;
  x.value = value;
  x.type = type;
  return x;
}
function addSubject(existing) {
  const body = document.createElement('div'),
    name = input('e.g. Indian Polity', existing?.name || '');
  body.append(
    formField('Subject name', name, 'Examples: Polity, History, Geography, General Science.'),
  );
  showModal(existing ? 'Edit subject' : 'Add subject', body, async () => {
    if (!name.value.trim()) throw Error('Enter a subject name.');
    if (existing) {
      existing.name = name.value.trim();
      await persistSubject(existing);
    } else {
      const s = { id: uid(), name: name.value.trim(), createdAt: Date.now() };
      subjects.push(s);
      await persistSubject(s);
    }
    closeModal();
    renderHome();
    if (currentSubject) openSubject(currentSubject);
  });
}
function addTest(existing) {
  if (existing) return testForm(existing, existing.title);
  const name = input('e.g. Mock Test 01');
  const body = formField('Name', name, 'This name appears on the saved question set.');
  showModal(
    'Load questions',
    body,
    () => {
      if (!name.value.trim()) throw Error('Enter a name.');
      testForm(null, name.value.trim());
    },
    'Next',
  );
  name.focus();
}
function testForm(existing, testName) {
  const body = document.createElement('div');
  const title = input('Name', testName);
  const duration = input('90', existing?.duration ?? 90, 'number');
  const positive = input('1', existing?.positive ?? 1, 'number');
  const negative = input('0.33', existing?.negative ?? 0.33, 'number');
  const src = document.createElement('textarea');
  src.placeholder =
    'Paste questions in this format:\n1. Question text\nA) Option one\nB) Option two\nC) Option three\nD) Option four\nAnswer: B\nSolution: Explanation\n\nSeparate questions with a blank line.';
  src.value = existing?.rawText || '';
  body.append(
    formField('Name', title),
    formField('Duration (minutes)', duration),
    formField('Marks for correct answer', positive),
    formField('Negative marks for wrong answer', negative),
    formField(
      'Questions for this test (paste text or upload .txt)',
      src,
      'Question format must include an Answer: A/B/C/D line.',
    ),
  );
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = '.html,.htm,.txt,text/html,text/plain';
  file.onchange = async () => {
    if (file.files[0]) src.value = await file.files[0].text();
  };
  body.append(
    formField(
      'Upload your HTML test (or a .txt question file)',
      file,
      'An HTML test keeps its own design, timer and scoring, so the duration and marks fields do not apply to it.',
    ),
  );
  showModal(existing ? 'Edit questions' : 'Add questions — ' + testName, body, async () => {
    if (!title.value.trim()) throw Error('Enter a test name.');
    const own = src.value.match(/const embeddedQuestions\s*=\s*("(?:[^"\\\n]|\\.)*")/);
    if (own) src.value = JSON.parse(own[1]);
    const isHtml = /^\s*<(!doctype|!--|html|head|body|meta|style|script|div)/i.test(src.value);
    if (isHtml && new Blob([src.value]).size > 900000)
      throw Error('This HTML file is too large. Keep it under 900 KB.');
    let parsed = isHtml ? [] : parseQuestions(src.value);
    if (!isHtml && !parsed.length) throw Error('Paste questions or upload a text file.');
    const t = existing || { id: uid(), subjectId: currentSubject, createdAt: Date.now() };
    Object.assign(t, {
      title: title.value.trim(),
      duration: Math.max(1, Number(duration.value) || 90),
      positive: Number(positive.value) || 1,
      negative: Number(negative.value) || 0,
      questions: parsed,
      isHtml,
      rawText: src.value,
      updatedAt: Date.now(),
    });
    if (existing) await persistTest(t);
    else {
      tests.push(t);
      await persistTest(t);
    }
    closeModal();
    renderHome();
    openSubject(t.subjectId);
  });
}
function parseQuestions(text) {
  const blocks = text
    .trim()
    .split(/\n\s*\n/)
    .filter((x) => x.trim());
  return blocks.map((b, i) => {
    const lines = b.split(/\r?\n/);
    let q = { text: [], options: [], answer: -1, explanation: '' };
    for (const raw of lines) {
      const line = raw.trim();
      let m;
      if ((m = line.match(/^answer\s*:\s*([a-d])/i))) q.answer = 'abcd'.indexOf(m[1].toLowerCase());
      else if ((m = line.match(/^solution\s*:\s*(.*)/i))) q.explanation = m[1];
      else if (q.explanation) q.explanation += '\n' + line;
      else if ((m = line.match(/^[a-d][).]\s*(.*)/i))) q.options.push(m[1]);
      else q.text.push(line);
    }
    q.text = q.text.join('\n').replace(/^\d+[.)]\s*/, '');
    if (!q.text || q.options.length < 2 || q.answer < 0 || q.answer >= q.options.length)
      throw Error(`Question ${i + 1}: check question text, options and Answer line.`);
    return q;
  });
}
async function deleteTest(id) {
  if (!confirm('Delete this test? Its attempt history will also be deleted from this app.')) return;
  tests = tests.filter((t) => t.id !== id);
  localData.attempts = allAttempts().filter((a) => a.testId !== id);
  saveLocal();
  if (cloud) {
    try {
      await cloudDeleteTest(id);
    } catch (e) {
      alert('Cloud delete failed: ' + e.message);
    }
  }
  renderTests();
  renderHome();
}
async function deleteSubject() {
  const s = subjects.find((x) => x.id === currentSubject);
  if (!confirm(`Delete subject "${s.name}" and all its tests?`)) return;
  const ids = tests.filter((t) => t.subjectId === currentSubject).map((t) => t.id);
  subjects = subjects.filter((x) => x.id !== currentSubject);
  tests = tests.filter((t) => t.subjectId !== currentSubject);
  localData.attempts = allAttempts().filter((a) => !ids.includes(a.testId));
  saveLocal();
  if (cloud) {
    for (const id of ids) {
      try {
        await cloudDeleteTest(id);
      } catch {}
    }
    try {
      await cloudDeleteSubject(s.id);
    } catch {}
  }
  goHome();
}
function editTest(id) {
  const t = tests.find((x) => x.id === id);
  addTest(t);
}
function showHistory(id) {
  const t = tests.find((x) => x.id === id);
  const rows = allAttempts()
    .filter((a) => a.testId === id)
    .sort((a, b) => b.completedAt - a.completedAt);
  const body = document.createElement('div');
  if (!rows.length) body.append(msg('No completed attempts yet.'));
  rows.forEach((a, i) => {
    const p = document.createElement('div');
    p.className = 'panel';
    p.style.margin = '9px 0';
    p.innerHTML = `<b>Attempt ${rows.length - i}</b> · ${new Date(a.completedAt).toLocaleString()}<div class="meta">Score: <b>${Number(a.score).toFixed(2)}</b> · Correct: ${a.correct} · Incorrect: ${a.incorrect} · Skipped: ${a.skipped} · Time: ${a.timeTaken} min</div>`;
    const view = document.createElement('button');
    view.textContent = 'Analysis';
    view.className = 'primary';
    view.style.cssText = 'float:right;margin:4px 0 0 12px';
    view.onclick = () => {
      if (a.answers?.length !== t.questions.length)
        return alert('The questions were changed after this attempt, so it cannot be analysed.');
      closeModal();
      document.documentElement.requestFullscreen?.().catch(() => {});
      openStyledTest(t, a);
    };
    p.prepend(view);
    body.append(p);
  });
  showModal('Attempt history — ' + t.title, body, () => closeModal(), 'Close');
  $('modalCancel').classList.add('hidden');
}
function startTest(id) {
  const t = tests.find((x) => x.id === id);
  if (!t) return;
  // Must run straight from the click, or the browser blocks full screen.
  document.documentElement.requestFullscreen?.().catch(() => {});
  return t.isHtml ? openHtmlTest(t) : openStyledTest(t);
}
function updateAuthButton() {
  const button = $('authBtn');
  if (!button) return;
  const signedIn = !!auth?.currentUser;
  button.textContent = signedIn ? 'Logout' : 'Login';
  button.classList.toggle('primary', !signedIn);
}

async function initializeFirebase(config) {
  if (firebaseInitPromise) return firebaseInitPromise;
  firebaseInitPromise = (async () => {
    const appmod = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js');
    authMod = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js');
    fsMod = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js');
    window.__fs = fsMod;
    firebaseApp = appmod.initializeApp(config, 'studydesk-main');
    auth = authMod.getAuth(firebaseApp);
    db = fsMod.getFirestore(firebaseApp);
    await authMod.setPersistence(auth, authMod.browserLocalPersistence);
    return true;
  })();
  try {
    return await firebaseInitPromise;
  } catch (error) {
    firebaseInitPromise = null;
    throw error;
  }
}

function requireLogin() {
  if (cloud) return true;
  openLogin();
  return false;
}

// Settings come from firebase-config.js (or ones saved earlier in this browser).
function getConfig() {
  if (!firebaseConfig.apiKey.startsWith('PASTE')) return firebaseConfig;
  try {
    return JSON.parse(localStorage.getItem(CFG));
  } catch {
    return null;
  }
}

// Loads the account. The first time, data already in this browser is uploaded so it is not lost.
async function loadAccount() {
  const saved = localStorage.getItem(KEY);
  if (saved && !localStorage.getItem(KEY + '_backup')) localStorage.setItem(KEY + '_backup', saved);
  cloud = true;
  try {
    if (!localStorage.getItem(KEY + '_synced')) {
      const ids = async (name) =>
        new Set((await fsMod.getDocs(userCollection(name))).docs.map((d) => d.id));
      const [s, t, at] = await Promise.all(['subjects', 'tests', 'attempts'].map(ids));
      for (const x of subjects) if (!s.has(x.id)) await persistSubject(x);
      for (const x of tests) if (!t.has(x.id)) await persistTest(x);
      for (const x of allAttempts()) if (!at.has(x.id)) await cloudSaveAttempt(x);
      localStorage.setItem(KEY + '_synced', '1');
    }
    await cloudLoad();
  } catch (e) {
    cloud = false;
    await authMod.signOut(auth);
    throw e;
  }
  setCloud('Signed in · cloud sync active', true);
}

function openLogin() {
  const body = document.createElement('div');
  const email = input('Email address', '', 'email');
  email.autocomplete = 'username';
  const password = input('Password', '', 'password');
  password.autocomplete = 'current-password';
  body.append(formField('Email', email), formField('Password', password));
  showModal(
    'Login to StudyDesk',
    body,
    async () => {
      if (email.value.trim().toLowerCase() !== ALLOWED_EMAIL.toLowerCase())
        throw Error('This email is not allowed.');
      const config = getConfig();
      if (!config) throw Error('Add your Firebase settings to firebase-config.js first.');
      await initializeFirebase(config);
      await authMod.signInWithEmailAndPassword(auth, email.value.trim(), password.value);
      await loadAccount();
      updateAuthButton();
      closeModal();
      goHome();
    },
    'Login',
  );
}

async function logout() {
  if (!auth || !auth.currentUser) return;
  try {
    await authMod.signOut(auth);
    cloud = false;
    setCloud('Logged out', false);
    updateAuthButton();
    goHome();
  } catch (e) {
    alert('Logout failed: ' + e.message);
  }
}

function userCollection(name) {
  const fs = window.__fs;
  return fs.collection(db, 'users', auth.currentUser.uid, name);
}
async function cloudLoad() {
  const fs = window.__fs;
  const ss = await fs.getDocs(userCollection('subjects'));
  const tt = await fs.getDocs(userCollection('tests'));
  const aa = await fs.getDocs(userCollection('attempts'));
  subjects = ss.docs.map((d) => ({ id: d.id, ...d.data() }));
  tests = tt.docs.map((d) => ({ id: d.id, ...d.data() }));
  localData.attempts = aa.docs.map((d) => ({
    id: d.id,
    ...d.data(),
    completedAt: d.data().completedAt?.toMillis?.() || d.data().completedAt || Date.now(),
  }));
  saveLocal();
}
async function persistSubject(s) {
  if (cloud) {
    const fs = window.__fs;
    await fs.setDoc(fs.doc(userCollection('subjects'), s.id), {
      name: s.name,
      createdAt: s.createdAt || Date.now(),
      updatedAt: Date.now(),
    });
  } else {
    localData.subjects = subjects;
    saveLocal();
  }
}
async function persistTest(t) {
  if (cloud) {
    const fs = window.__fs;
    const data = {
      subjectId: t.subjectId,
      title: t.title,
      duration: t.duration,
      positive: t.positive,
      negative: t.negative,
      questions: t.questions,
      isHtml: !!t.isHtml,
      rawText: t.rawText || '',
      questionCount: t.questions.length,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    };
    await fs.setDoc(fs.doc(userCollection('tests'), t.id), data);
  } else {
    localData.subjects = subjects;
    localData.tests = tests;
    saveLocal();
  }
}
async function cloudSaveAttempt(a) {
  const fs = window.__fs;
  await fs.setDoc(fs.doc(userCollection('attempts'), a.id), {
    ...a,
    completedAt: fs.Timestamp.fromMillis(a.completedAt),
  });
}
async function cloudDeleteTest(id) {
  const fs = window.__fs;
  const a = await fs.getDocs(userCollection('attempts'));
  for (const d of a.docs) if (d.data().testId === id) await fs.deleteDoc(d.ref);
  await fs.deleteDoc(fs.doc(userCollection('tests'), id));
}
async function cloudDeleteSubject(id) {
  const fs = window.__fs;
  await fs.deleteDoc(fs.doc(userCollection('subjects'), id));
}
$('deleteSubjectBtn').onclick = deleteSubject;
$('addSubjectBtn').onclick = () => requireLogin() && addSubject();
$('addTestBtn').onclick = () => addTest();
$('backHome').onclick = goHome;
$('renameSubjectBtn').onclick = () => {
  const s = subjects.find((x) => x.id === currentSubject);
  addSubject(s);
};
$('authBtn').onclick = () => (auth?.currentUser ? logout() : openLogin());
$('modalClose').onclick = closeModal;
$('modalCancel').onclick = closeModal;
$('modalSave').onclick = async () => {
  try {
    await modalAction?.();
  } catch (e) {
    alert(e.message);
  }
};

// Runs an uploaded HTML test in a sandbox, so it cannot reach the app's saved data or Firebase login.
function openHtmlTest(t) {
  const view = document.createElement('div');
  view.className = 'htmltest';
  const bar = document.createElement('div');
  bar.className = 'htmltest-bar';
  const name = document.createElement('b');
  name.textContent = t.title;
  const close = document.createElement('button');
  close.textContent = 'Close test';
    close.onclick = () => {
    if (!confirm('Close this test? Your progress will be lost.')) return;
    view.remove();
    if (document.fullscreenElement) document.exitFullscreen();
  };
  const frame = document.createElement('iframe');
  frame.setAttribute('allow', 'fullscreen');
  frame.title = t.title;
  frame.setAttribute('sandbox', 'allow-scripts allow-modals allow-forms');
  // Sandboxed pages have no browser storage, so give the test a temporary in-memory one.
  const shim =
    "<script>for(const k of ['localStorage','sessionStorage']){const m=new Map();Object.defineProperty(window,k,{value:{getItem:x=>m.has(x)?m.get(x):null,setItem:(x,v)=>m.set(x,String(v)),removeItem:x=>m.delete(x),clear:()=>m.clear(),key:i=>[...m.keys()][i]??null,get length(){return m.size}}})}</script>";
  const doctype = (t.rawText.match(/^\s*<!doctype[^>]*>/i) || [''])[0];
  frame.srcdoc = doctype + shim + t.rawText.slice(doctype.length);
  bar.append(name, close);
  view.append(bar, frame);
  document.body.append(view);
  return frame;
}

async function openStyledTest(t, past) {
  const res = await fetch('test-template.html', { cache: 'no-cache' });
  if (!res.ok) return alert('test-template.html is missing from the website folder.');
  const config = JSON.stringify({
    review: past ? { answers: past.answers, times: past.times || null } : null,
    title: t.title,
    duration: t.duration,
    positive: t.positive,
    negative: t.negative,
    questions: t.questions,
  }).replace(/</g, '\\u003c');
  const frame = openHtmlTest({
    title: t.title,
    rawText: (await res.text()).replace('__STUDYDESK__', () => config),
  });
  // This screen has its own Close test button, so hide the outer bar.
  const bar = frame.previousElementSibling;
  bar.classList.add('hidden');
  window.onmessage = async (e) => {
    if (e.source !== frame.contentWindow) return;
    if (e.data?.studydeskClose) return bar.querySelector('button').click();
    if (!e.data?.studydesk) return;
    const { answers, minutes, times } = e.data;
    let correct = 0,
      incorrect = 0,
      skipped = 0;
    answers.forEach((x, i) => {
      if (x === null) skipped++;
      else if (x === t.questions[i].answer) correct++;
      else incorrect++;
    });
    const attempt = {
      id: uid(),
      testId: t.id,
      subjectId: t.subjectId,
      completedAt: Date.now(),
      score: correct * t.positive - incorrect * t.negative,
      correct,
      incorrect,
      skipped,
      timeTaken: minutes,
      times,
      answers,
    };
    localData.attempts = [...allAttempts(), attempt];
    saveLocal();
    renderTests();
    if (cloud) {
      try {
        await cloudSaveAttempt(attempt);
      } catch (err) {
        alert('Saved on this device, but cloud save failed: ' + err.message);
      }
    }
  };
}

// On page load, restore the remembered login for the allowed email only.
async function init() {
  renderHome();
  const config = getConfig();
  if (!config) return setCloud('Firebase not set up', false);
  try {
    await initializeFirebase(config);
    await auth.authStateReady();
    const user = auth.currentUser;
    if (user && user.email?.toLowerCase() === ALLOWED_EMAIL.toLowerCase()) await loadAccount();
    else {
      if (user) await authMod.signOut(auth);
      setCloud('Logged out', false);
    }
  } catch (e) {
    console.warn(e);
    setCloud('Could not reach Firebase', false);
  }
  updateAuthButton();
  renderHome();
}
init();
