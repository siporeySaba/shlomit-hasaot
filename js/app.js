import * as store from './store.js';
import { DAY_NAMES, DAY_LETTERS, todayIso, addDays, weekday, fmtShort, fmtSlash, parseIso, buildRound, randomSeed } from './scheduler.js';

const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');
const sheet = $('#sheet');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nameOf = (id) => store.volunteerById(id)?.name || '—';
const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
}

// ---------------- ניתוב ----------------
const routes = { '': home, schedule, admin, guide };
async function render() {
  const [, route = '', sub = ''] = location.hash.split('/');
  document.querySelectorAll('.nav a').forEach(a => a.classList.toggle('on', a.dataset.route === (route || 'home')));
  let fn = routes[route] || home;
  if (fn === admin && !store.session.isAdmin) fn = adminLogin;
  else if (fn !== admin && fn !== guide && store.session.needsKey) fn = needKey;
  view.innerHTML = await fn(sub);
  if (fn === adminLogin) bindLogin();
  view.querySelectorAll('[data-act]').forEach(el => el.addEventListener('click', onAct));
  if (fn === admin) bindAdmin(sub);
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', render);

async function onAct(e) {
  const el = e.currentTarget, { act, date } = el.dataset;
  if (act === 'report') openReport(date);
  if (act === 'swap') openSwap(date);
  if (act === 'pick-me') openPickMe();
  if (act === 'forget-me') { setRemembered(''); myId = ''; render(); toast('לא נזכור אותך במכשיר הזה'); }
}

// ---------------- השיבוצים שלי ----------------
const ME_KEY = 'shomrei-me';
function getRemembered() { try { return localStorage.getItem(ME_KEY) || ''; } catch { return ''; } }
function setRemembered(id) { try { id ? localStorage.setItem(ME_KEY, id) : localStorage.removeItem(ME_KEY); } catch { /* גלישה פרטית */ } }
let myId = getRemembered();

function mySection(s) {
  const me = s.volunteers.find(v => v.id === myId && v.active !== false);
  if (!me) return `<button class="btn btn-sun btn-mine" data-act="pick-me">🙋 השיבוצים שלי</button>`;
  const t = todayIso();
  const dates = Object.keys(s.assignments).filter(d => d >= t && s.assignments[d].volunteerId === me.id).sort();
  return `
  <div class="mine">
    <div class="mine-head">
      <h2>השיבוצים של ${esc(me.name)}</h2>
      <div class="mine-acts">
        <button class="btn btn-ghost btn-sm" data-act="pick-me">שם אחר</button>
        ${getRemembered() === me.id ? '<button class="btn btn-ghost btn-sm" data-act="forget-me">לא לזכור אותי</button>' : ''}
      </div>
    </div>
    <div class="days">${dates.map(d => dayCard(s, d)).join('') || '<p class="empty">אין לך שיבוצים קרובים.</p>'}</div>
  </div>`;
}

async function openPickMe() {
  const s = await store.getState();
  const vols = s.volunteers.filter(v => v.active !== false).sort((x, y) => x.name.localeCompare(y.name, 'he'));
  openSheet(`
    <div class="sheet-head">
      <p class="kicker">השיבוצים שלי</p>
      <h2>מה השם שלך?</h2>
    </div>
    <input class="search" type="search" placeholder="חיפוש שם…" aria-label="חיפוש שם" enterkeyhint="done">
    <div class="pick-list">${vols.map(v => `<label class="pick"><input type="radio" name="me" value="${v.id}"><span>${esc(v.name)}</span></label>`).join('')}</div>
    <div class="sheet-acts"><button class="btn btn-ghost btn-wide" value="cancel" formnovalidate>ביטול</button></div>`, () => false);
  const q = $('.search', sheet);
  q.addEventListener('input', () => {
    const term = q.value.trim();
    sheet.querySelectorAll('.pick').forEach(p => { p.hidden = !p.textContent.includes(term); });
  });
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); q.blur(); } });
  // לחיצה על שם מציגה מיד את השיבוצים, ואז שואלים אם לזכור
  sheet.querySelectorAll('.pick input').forEach(i => i.addEventListener('click', async () => {
    myId = i.value;
    sheet.close();
    await render();
    if (getRemembered() !== myId) askRemember(myId);
  }));
}

function askRemember(id) {
  openSheet(`
    <div class="sheet-head">
      <h2>לזכור אותך כ${esc(nameOf(id))}?</h2>
      <p class="hint">בפעם הבאה השיבוצים שלך יופיעו מיד. נשמר רק במכשיר הזה.</p>
    </div>
    <div class="sheet-acts">
      <button class="btn btn-sun btn-wide" value="save">כן, לזכור אותי</button>
      <button class="btn btn-ghost" value="cancel">לא עכשיו</button>
    </div>`, () => { setRemembered(id); });
}

// ---------------- רכיבים ----------------
function upcoming(state, n) {
  const t = todayIso();
  return Object.keys(state.assignments).filter(d => d >= t).sort().slice(0, n);
}

function dayCard(state, date, { big = false } = {}) {
  const a = state.assignments[date];
  const r = state.reports[date];
  const t = todayIso();
  const isToday = date === t, past = date < t;
  const wd = weekday(date);
  const [, m, d] = date.split('-').map(Number);
  let status = '';
  if (r) status = `<span class="tag ${r.ok ? 'tag-ok' : 'tag-bad'}">${r.ok ? 'דווח · תקין' : 'דווח · חריג'}</span>`;
  else if (past) status = `<span class="tag tag-miss">לא דווח</span>`;
  const swapped = a.originalId ? `<span class="swap-note">במקום ${esc(nameOf(a.originalId))}</span>` : '';
  const canReport = date <= t;
  return `
  <article class="day ${isToday ? 'is-today' : ''} ${big ? 'day-big' : ''}">
    <div class="day-stub">
      <span class="day-letter">${DAY_LETTERS[wd]}</span>
      <span class="day-num">${d}</span>
      <span class="day-month">${MONTHS[m - 1]}</span>
    </div>
    <div class="day-body">
      <div class="day-top">
        <span class="day-when">${isToday ? 'היום' : (date === addDays(t, 1) ? 'מחר' : 'יום ' + DAY_NAMES[wd])}</span>
        ${status}
      </div>
      <div class="day-name">${esc(nameOf(a.volunteerId))}</div>
      ${swapped}
    </div>
    <div class="day-acts">
      ${!past ? `<button class="btn btn-ghost" data-act="swap" data-date="${date}">החלפה</button>` : ''}
      ${canReport ? `<button class="btn ${r ? 'btn-ghost' : 'btn-sun'}" data-act="report" data-date="${date}">${r ? 'עריכת דיווח' : 'דיווח'}</button>` : ''}
    </div>
  </article>`;
}

// שלושת האחרונים שדיווחו על המשמרת של עצמם (שונים זה מזה). מתחלף עם כל דיווח, כך שכל הישוב מקבל את הבמה
function recentGivers(state) {
  const seen = new Set(), out = [];
  const rows = Object.entries(state.reports)
    .filter(([d, r]) => state.assignments[d]?.volunteerId === r.reporterId)
    .sort((a, b) => String(b[1].updatedAt || b[0]).localeCompare(String(a[1].updatedAt || a[0])));
  for (const [d, r] of rows) {
    if (seen.has(r.reporterId)) continue;
    seen.add(r.reporterId); out.push({ id: r.reporterId, date: d });
    if (out.length === 3) break;
  }
  return out;
}
// משפטי תודה לפי מגדר. בוחרים לפי מזהה+תאריך, כך שהמשפט יציב בין רענונים ומתחלף עם כל דיווח חדש
const GIVE_M = ['קם מוקדם ועמד בתחנה, והעולם נשאר בטוח', 'הגיע לפני ההסעה ויצא עם חיוך', 'עשה את הדבר הקטן שעושה הכי הרבה', 'שתה קפה אחרי, ובצדק', 'שמר על הילדים עוד לפני שהשמש התעוררה', 'הוכיח שגיבורים לובשים מעיל ועומדים בתחנה', 'הביא את הנוכחות, והילדים הביאו את התיקים', 'עמד בקור, והלב חם', 'סידר לכולם בוקר רגוע', 'לא פספס אף הסעה, ואף ילד לא נשאר לבד', 'נתן עשרים דקות וקיבל המון תודה', 'עמד על המשמר, ממש כמו בסרטים', 'עשה את הטובה הכי כיפית לפני העבודה', 'הפך תחנה ריקה לתחנה בטוחה', 'שלח את כל הילדים לדרך, ובחיוך', 'היה שם כשצריך, וזה כל הסיפור', 'מגיע לו קפה כפול היום', 'חתם נוכחות לפני כולם', 'נתן להורים שקט נפשי עד הצהריים', 'הוכיח שמתנדבים קמים הכי מוקדם', 'הילדים עלו להסעה, והוא סוף סוף נושם', 'קיבל מדליה דמיונית, ואנחנו כאן לתעד', 'עמד בתחנה כאילו זו העבודה האהובה עליו', 'הבטיח שכל הילדים עולים בשלום'];
const GIVE_F = ['קמה מוקדם ועמדה בתחנה, והעולם נשאר בטוח', 'הגיעה לפני ההסעה ויצאה עם חיוך', 'עשתה את הדבר הקטן שעושה הכי הרבה', 'שתתה קפה אחרי, ובצדק', 'שמרה על הילדים עוד לפני שהשמש התעוררה', 'הוכיחה שגיבורות לובשות מעיל ועומדות בתחנה', 'הביאה את הנוכחות, והילדים הביאו את התיקים', 'עמדה בקור, והלב חם', 'סידרה לכולם בוקר רגוע', 'לא פספסה אף הסעה, ואף ילד לא נשאר לבד', 'נתנה עשרים דקות וקיבלה המון תודה', 'עמדה על המשמר, ממש כמו בסרטים', 'עשתה את הטובה הכי כיפית לפני העבודה', 'הפכה תחנה ריקה לתחנה בטוחה', 'שלחה את כל הילדים לדרך, ובחיוך', 'הייתה שם כשצריך, וזה כל הסיפור', 'מגיע לה קפה כפול היום', 'חתמה נוכחות לפני כולם', 'נתנה להורים שקט נפשי עד הצהריים', 'הוכיחה שמתנדבות קמות הכי מוקדם', 'הילדים עלו להסעה, והיא סוף סוף נושמת', 'קיבלה מדליה דמיונית, ואנחנו כאן לתעד', 'עמדה בתחנה כאילו זו העבודה האהובה עליה', 'הבטיחה שכל הילדים עולים בשלום'];
const GIVE_X = ['עמד/ה בתחנה, והעולם נשאר בטוח', 'הגיע/ה לפני ההסעה ויצא/ה עם חיוך', 'עשה/תה את הדבר הקטן שעושה הכי הרבה', 'שמר/ה על הילדים עוד לפני שהשמש התעוררה'];
function giveLine(v, date, i, used = new Set()) {
  const g = v ? genderOf(v) : '';
  const list = g === 'm' ? GIVE_M : g === 'f' ? GIVE_F : GIVE_X;
  let h = 0; for (const c of v?.id + date) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  let k = (h + i * 7) % list.length;
  for (let n = 0; n < list.length && used.has(list[k]); n++) k = (k + 1) % list.length; // בלי משפט כפול בין הכרטיסים
  used.add(list[k]);
  return list[k];
}

// ---------------- מסך הבית (הורים) ----------------
async function home() {
  const s = await store.getState();
  const days = upcoming(s, 5);
  const givers = recentGivers(s), usedLines = new Set();
  const podium = givers.map((g, i) => `
      <li class="giver giver-${i + 1}">
        <span class="giver-shape" aria-hidden="true"></span>
        <span class="pod-name">${esc(nameOf(g.id))}</span>
        <small>${giveLine(store.volunteerById(g.id), g.date, i, usedLines)}</small>
      </li>`).join('');
  return `
  <section class="hero">
    <p class="kicker">תחנת ההסעות · שלומית</p>
    <h1>הורה אחד בתחנה.<br><span>כל בוקר.</span></h1>
    <p class="lede">אחרי יותר מדי בקרים שבהם הסעה יצאה מוקדם או לא הגיעה, וילדים נשארו לבד בתחנה, החלטנו שבכל בוקר יעמוד בתחנה הורה מתנדב בין <b>7:20</b> ל-<b>7:40</b>. זה בשביל הבטיחות והמוגנות של כל הילדים שלנו. תודה ענקית לכל מי שלוקח חלק.</p>
  </section>

  <section class="block">
    <header class="block-head">
      <h2>חמשת הימים הקרובים</h2>
      <p class="hint">לא מסתדר לך? מצא/י מחליף ולחצ/י "החלפה".</p>
    </header>
    <div class="days">
      ${days.length ? days.map((d, i) => dayCard(s, d, { big: i === 0 })).join('') : `<p class="empty">עוד לא הוגרל סבב. אפשר להגריל במסך הניהול.</p>`}
    </div>
  </section>

  <section class="block">
    <header class="block-head">
      <h2>כבר תרמו את חלקם</h2>
      <p class="hint">הורים שעמדו בתחנה ודיווחו על המשמרת שלהם. תודה, זה לא מובן מאליו. ☀</p>
    </header>
    ${podium ? `<ol class="givers">${podium}</ol>` : `<p class="empty">מי יהיה הראשון? הכיסא בתחנה מחכה.</p>`}
  </section>`;
}

// ---------------- מה עליי לעשות (מדריך למשגיח) ----------------
function guide() {
  const steps = [
    ['מגיעים לתחנה', 'ב-<b dir="ltr">7:20</b> בתחנה, ומשגיחים עד שההסעה האחרונה יוצאת. אם משהו השתבש, מוצאים מחליף מראש.'],
    ['דואגים לסדר', 'הורה בוגר ואחראי בתחנה. עוזרים לילדים לעלות להסעות, בלי דחיפות ובלי בלגן.'],
    ['מתי ההסעות יוצאות', 'ההסעות אמורות לצאת ב-<b dir="ltr">7:35</b>. הסעה של החטיבה יכולה לצאת ב-<b dir="ltr">7:33</b> כשהיא מלאה. הסעה לבנה של שער הנגב, שמגיעה מהתחנה הראשונה, לא אמורה לעצור בתחנה, ואם עצרה, זו ברכה.'],
    ['נהגים', 'מוודאים שהנהגים לא צועקים על הילדים ולא יוצאים מוקדם. אם נהג מחליט לצאת מוקדם, מסבירים לו בנחת שנעדכן את האחראי. התפקיד שלנו הוא לא להילחם בו.'],
    ['מדווחים', 'הכל עבר תקין? נכנסים לאתר ולוחצים "דיווח": כמה הסעות הגיעו והאם הכל היה תקין. יש בעיה? כותבים אותה בהערות, ואנחנו מעבירים לאחראי ההסעות במועצה.'],
  ];
  return `
  <section class="guide">
    <header class="guide-head">
      <p class="kicker">השגחה הורית · כל בוקר <span dir="ltr">7:20–7:40</span></p>
      <h1>מחר אתם בתחנה.<br><span>זה מה שצריך לעשות</span></h1>
      <p class="lede">חמש דקות קריאה היום, בוקר רגוע מחר.</p>
    </header>
    <ol class="gsteps">
      ${steps.map(([t, d], i) => `
      <li class="gstep gstep-${i + 1}">
        <span class="gnum" aria-hidden="true">${i + 1}</span>
        <div><h2>${t}</h2><p>${d}</p></div>
      </li>`).join('')}
    </ol>
    <p class="guide-foot">הקישור לאתר נמצא בתיאור הקבוצה היישובית של שלומית.<br><b>תודה רבה, זה לא מובן מאליו 🙏</b></p>
    <a class="btn btn-sun" href="#/schedule">לוח ודיווח</a>
  </section>`;
}

// ---------------- לוח ודיווח ----------------
async function schedule() {
  const s = await store.getState();
  const dates = Object.keys(s.assignments).sort();
  const t = todayIso();
  // קיבוץ לפי שבוע (מיום ראשון)
  const weeks = [];
  for (const d of dates) {
    const sun = addDays(d, -weekday(d));
    let w = weeks[weeks.length - 1];
    if (!w || w.sun !== sun) weeks.push(w = { sun, days: [] });
    w.days.push(d);
  }
  const firstOpen = weeks.findIndex(w => w.days.some(d => d >= addDays(t, -6)));
  return `
  <section class="block">
    <header class="block-head">
      <h1 class="h-page">לוח השיבוצים</h1>
      <p class="hint">לוחצים "דיווח" בסוף ההשגחה: כמה הסעות הגיעו והאם הכל עבר תקין. לוקח 10 שניות.</p>
    </header>
    ${mySection(s)}
    ${weeks.map((w, i) => `
      <details class="week" ${i >= firstOpen && i <= firstOpen + 1 ? 'open' : ''}>
        <summary><span>שבוע ${fmtShort(w.sun)}–${fmtShort(addDays(w.sun, 6))}</span><span class="week-count">${w.days.filter(d => s.reports[d]).length}/${w.days.filter(d => d <= t).length} דווחו</span></summary>
        <div class="days">${w.days.map(d => dayCard(s, d)).join('')}</div>
      </details>`).join('') || '<p class="empty">אין שיבוצים עדיין.</p>'}
  </section>`;
}

// ---------------- גיליון (דיווח / החלפה) ----------------
function openSheet(html, onSubmit) {
  sheet.innerHTML = `<form method="dialog" class="sheet-in">${html}</form>`;
  const form = $('form', sheet);
  form.addEventListener('submit', async (e) => {
    if (e.submitter?.value === 'cancel') return;
    e.preventDefault();
    const ok = await onSubmit(form);
    if (ok !== false) { sheet.close(); render(); }
  });
  sheet.showModal();
}
sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });
const SHOW_FIRST = 6;

// בטלפון: החלון יושב תמיד מעל המקלדת, כך שכפתור האישור נשאר גלוי
const mobileMq = matchMedia('(max-width: 820px)');
function fitSheet() {
  const vv = window.visualViewport;
  if (!vv || !sheet.open || !mobileMq.matches) { sheet.style.marginBottom = ''; sheet.style.maxHeight = ''; return; }
  const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
  sheet.style.marginBottom = kb + 'px';
  sheet.style.maxHeight = Math.round(vv.height - 12) + 'px';
}
window.visualViewport?.addEventListener('resize', fitSheet);
window.visualViewport?.addEventListener('scroll', fitSheet);
sheet.addEventListener('close', fitSheet);

async function openReport(date) {
  const s = await store.getState();
  const a = s.assignments[date];
  const r = s.reports[date] || {};
  const wd = weekday(date);
  const vols = s.volunteers.filter(v => v.active !== false);
  const reporter = r.reporterId || a.volunteerId;
  openSheet(`
    <div class="sheet-head">
      <p class="kicker">דיווח בוקר</p>
      <h2>יום ${DAY_NAMES[wd]}, ${fmtSlash(date)}</h2>
    </div>
    <label class="field">
      <span class="field-label">מי מדווח/ת?</span>
      <select name="reporter">${vols.map(v => `<option value="${v.id}" ${v.id === reporter ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select>
    </label>
    <fieldset class="field">
      <legend class="field-label">כמה הסעות הגיעו?</legend>
      <div class="chips chips-6">${[1, 2, 3, 4, 5, 6].map(n => `<label class="chip"><input type="radio" name="buses" value="${n}" ${r.buses === n ? 'checked' : ''} required><span>${n}</span></label>`).join('')}</div>
    </fieldset>
    <fieldset class="field">
      <legend class="field-label">הכל עבר תקין?</legend>
      <div class="chips chips-2">
        <label class="chip chip-yes"><input type="radio" name="ok" value="1" ${r.ok === true ? 'checked' : ''} required><span>כן, הכל תקין</span></label>
        <label class="chip chip-no"><input type="radio" name="ok" value="0" ${r.ok === false ? 'checked' : ''}><span>לא</span></label>
      </div>
    </fieldset>
    <label class="field field-details" ${r.ok === false ? '' : 'hidden'}>
      <span class="field-label">מה קרה?</span>
      <textarea name="details" rows="3" placeholder="למשל: ההסעה לחטיבה יצאה ב-7:28 ושני ילדים פספסו">${esc(r.details || '')}</textarea>
    </label>
    <div class="sheet-acts">
      <button class="btn btn-sun btn-wide" value="save">שליחת דיווח</button>
      <button class="btn btn-ghost" value="cancel" formnovalidate>ביטול</button>
    </div>`, async (form) => {
    const fd = new FormData(form);
    const ok = fd.get('ok') === '1';
    if (!ok && !String(fd.get('details') || '').trim()) { $('textarea', form).focus(); toast('ספר/י בקצרה מה קרה'); return false; }
    await store.saveReport(date, { reporterId: fd.get('reporter'), buses: fd.get('buses'), ok, details: fd.get('details') });
    toast('הדיווח נשמר. תודה! ☀');
  });
  const det = $('.field-details', sheet);
  sheet.querySelectorAll('input[name=ok]').forEach(i => i.addEventListener('change', () => {
    det.hidden = i.value === '1';
    if (!det.hidden) $('textarea', det).focus();
  }));
}

async function openSwap(date) {
  const s = await store.getState();
  const a = s.assignments[date];
  const wd = weekday(date);
  const vols = s.volunteers.filter(v => v.active !== false && v.id !== a.volunteerId).sort((x, y) => x.name.localeCompare(y.name, 'he'));
  openSheet(`
    <div class="sheet-head">
      <p class="kicker">החלפה · יום ${DAY_NAMES[wd]}, ${fmtSlash(date)}</p>
      <h2>מי מחליף/ה את ${esc(nameOf(a.volunteerId))}?</h2>
      <p class="hint">קודם מתאמים עם המחליף/ה, ואז בוחרים כאן. המחליף/ה יקבל/תקבל תזכורת בוואטסאפ בערב שלפני.</p>
    </div>
    <input class="search" type="search" placeholder="חיפוש שם…" aria-label="חיפוש שם" enterkeyhint="done">
    <div class="pick-list">${vols.map((v, i) => `<label class="pick" ${i >= SHOW_FIRST ? 'data-more hidden' : ''}><input type="radio" name="to" value="${v.id}" required><span>${esc(v.name)}</span></label>`).join('')}
      ${vols.length > SHOW_FIRST ? `<button type="button" class="pick-more">הצגת כל השמות (${vols.length})</button>` : ''}</div>
    <label class="field field-by">
      <span class="field-label">מי מבצע/ת את ההחלפה?</span>
      <select name="by">
        <option value="${a.volunteerId}">${esc(nameOf(a.volunteerId))} (המשובץ/ת)</option>
        <option value="__to">המחליף/ה שבחרתי</option>
        ${vols.map(v => `<option value="${v.id}">${esc(v.name)}</option>`).join('')}
      </select>
    </label>
    <div class="sheet-acts">
      <button class="btn btn-sun btn-wide" value="save">אישור החלפה</button>
      <button class="btn btn-ghost" value="cancel" formnovalidate>ביטול</button>
    </div>`, async (form) => {
    const fd = new FormData(form), to = fd.get('to');
    const by = fd.get('by') === '__to' ? to : fd.get('by');
    await store.swapAssignment(date, to, by);
    toast(`${nameOf(to)} משובץ/ת ל-${fmtSlash(date)}. תודה!`);
  });
  const q = $('.search', sheet);
  const more = $('.pick-more', sheet);
  let showAll = false;
  const filter = () => {
    const term = q.value.trim();
    sheet.querySelectorAll('.pick').forEach(p => {
      p.hidden = term ? !p.textContent.includes(term) : (!showAll && p.hasAttribute('data-more'));
    });
    if (more) more.hidden = !!term || showAll;
  };
  q.addEventListener('input', filter);
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); q.blur(); } });
  more?.addEventListener('click', () => { showAll = true; filter(); });
  // בחירת שם סוגרת את המקלדת, כדי שכפתור האישור ייראה
  sheet.querySelectorAll('.pick input').forEach(r => r.addEventListener('change', () => q.blur()));
}

// ---------------- כניסה ----------------
async function needKey() {
  return `
  <section class="block gate">
    <p class="kicker">שומרי התחנה · שלומית</p>
    <h1 class="h-page">צריך את הקישור מהקבוצה</h1>
    <p class="lede">האתר פתוח רק להורי היישוב. כדי להיכנס, פתחו את הקישור ששותף בקבוצת ההורים או בתזכורת בוואטסאפ. אחרי פעם אחת הוא נשמר בטלפון.</p>
  </section>`;
}

async function adminLogin() {
  const rej = store.session.rejected;
  return `
  <section class="block gate">
    <p class="kicker">ניהול</p>
    <h1 class="h-page">כניסת מנהלים</h1>
    <p class="lede">המסך הזה מיועד למנהלי הפרויקט בלבד. ההתחברות עם חשבון Google.</p>
    ${rej ? `<p class="warn">החשבון ${typeof rej === 'string' ? `<span dir="ltr">${esc(rej)}</span> ` : ''}אינו מורשה לניהול, ולכן נותק.</p>
    <p class="hint">הורים לא צריכים להתחבר: את התאריך, ההחלפה והדיווח עושים ישירות מהמסכים "השבוע" ו"לוח ודיווח".</p>` : ''}
    <div class="sheet-acts"><button class="btn btn-sun" id="login">התחברות עם Google</button>${rej ? '<a class="btn btn-ghost" href="#/">חזרה לדף הבית</a>' : ''}</div>
  </section>`;
}
function bindLogin() {
  $('#login')?.addEventListener('click', async () => {
    try { await store.signIn(); } catch (e) { toast(e.message === 'not-admin' ? 'החשבון הזה אינו מורשה לניהול' : 'ההתחברות לא הצליחה'); render(); }
  });
  $('#logout')?.addEventListener('click', async () => { await store.signOut(); render(); });
}

// ---------------- ניהול ----------------
async function admin(tab) {
  tab = tab || 'reminders';
  const tabs = [['reminders', 'תזכורות'], ['find', 'חיפוש והחלפה'], ['reports', 'דיווחים'], ['volunteers', 'מתנדבים'], ['manual', 'שיבוץ ידני'], ['holidays', 'ימי חופש'], ['round', 'שיבוץ סבב'], ['log', 'יומן שינויים']];
  const body = tab === 'log' ? adminLog() : tab === 'volunteers' ? await adminVolunteers() : tab === 'round' ? await adminRound() : tab === 'holidays' ? await adminHolidays()
    : tab === 'manual' ? await adminManual() : tab === 'find' ? await adminFind() : tab === 'reports' ? await adminReports() : await adminReminders();
  const fbMode = store.mode === 'firebase';
  return `
  <section class="block">
    <header class="block-head admin-head">
      <h1 class="h-page">ניהול</h1>
      <div class="admin-meta">
        ${fbMode ? `<button class="btn btn-ghost" id="copy-link">העתקת קישור להורים</button><button class="btn btn-ghost" id="logout">התנתקות</button>`
                 : `<span class="tag tag-miss">מצב דוגמה · הנתונים רק בדפדפן הזה</span><button class="btn btn-ghost" id="reset-demo">איפוס נתוני דוגמה</button>`}
      </div>
    </header>
    <div class="tabs" role="tablist">${tabs.map(([k, l]) => `<a role="tab" href="#/admin/${k}" class="${k === tab ? 'on' : ''}">${l}</a>`).join('')}</div>
    ${body}
  </section>`;
}

// ---------- תזכורות (שליחה ידנית בלחיצה, עד שיהיה API) ----------
let remDay = null; // היום שבו שולחים (ברירת מחדל: היום)
const intlPhone = (p) => { let d = String(p || '').replace(/\D/g, ''); if (d.startsWith('0')) d = '972' + d.slice(1); return d; };
// מין: מה שהוגדר ידנית (v.g = 'm' / 'f'), אחרת ניחוש לפי השם הפרטי, אחרת לא ידוע
const MALE = new Set('אבי אביאור אודי אורי אליסף אלון אריאל בני ברק דוד דור הלל זיו חיים חי יהודה יואב יוסי יונתן יעקב יצחק כפיר מאיר משה נתן עומר עמית עקיבא פנחס צבי ציון רועי רון רז שלומי שמואל שניר תום איתי אבישי אהרון אליהו אלחנן אסף בועז גיל דניאל הראל ידידיה יהונתן ינון מנחם נדב נועם עידו ערן שגיא שחר שלמה'.split(' '));
const FEMALE = new Set('אושרית אחינועם אפרת בתאל בתיה דבורה דבורלה דיקלה דנה הדס הילה חנה יעל לאה ליאורה מוריה מירי מירית מיכל מעיין נועה נעה נעמה נחמה צופיה רחלי רעות רותי רחל שירה שירז שירן שלומית שרה שרית תהילה תמר מרחביה אביטל אורית אסתר הודיה טליה מורן מלכה ענבל רבקה שקד שושנה'.split(' '));
function genderOf(v) {
  if (v.g === 'm' || v.g === 'f') return v.g;
  const first = v.name.trim().split(/\s+/)[0];
  return MALE.has(first) ? 'm' : FEMALE.has(first) ? 'f' : '';
}
// הנוסחים: ערב לפני, שבוע לפני, ולמי שלא דיווח
function reminderText(v, date, type = 'eve', reported = false) {
  const first = v.name.trim().split(/\s+/)[0];
  const g = genderOf(v);
  const G = (m, f, x) => g === 'm' ? m : g === 'f' ? f : x;
  if (type === 'thanks') return `היי ${first},\n` +
    `תודה שעמדת הבוקר בתחנה ☀\n` +
    `בזכותך הילדים עלו להסעות בשלום ויצאו ליום טוב.\n` +
    (reported ? '' : `אם עוד לא דיווחת, 5 שניות באתר ומתפנים לקפה ☕\n`) +
    `תודה רבה, זה לא מובן מאליו 🙏`;
  if (type === 'norep') return `היי ${first}, נראה לי שמיהרת לקפה ושכחת לדווח :)\nנכנסים לאתר, מדווחים וכולם מרוצים...\nיום טוב`;
  if (type === 'week') return `היי ${first},\n` +
    `רק רצינו לעדכן ש${G('אתה משובץ', 'את משובצת', 'את/ה משובץ/ת')} להשגחה בתחנת ההסעה *ביום ${DAY_NAMES[weekday(date)]}, ${fmtSlash(date)}* (בעוד שבוע), בין 7:20 ל-7:40.\n` +
    `לא מסתדר? יש מספיק זמן – מוצאים מחליף ומשבצים. (קישור בתיאור הקבוצה של שלומית)\n` +
    `ערב לפני ${G('תקבל', 'תקבלי', 'תגיע')} תזכורת עם כל הדגשים.\n` +
    `תודה רבה, זה לא מובן מאליו 🙏`;
  return `היי ${first},\n` +
    `תזכורת: ${G('אתה משובץ', 'את משובצת', 'את/ה משובץ/ת')} להשגחה בתחנת ההסעה *מחר* בין 7:20 ל-7:40.\n` +
    `לא מסתדר? מוצאים מחליף ומשבצים. (קישור בתיאור הקבוצה של שלומית)\n\n` +
    `*מספר דגשים חשובים:*\n` +
    `- המשימה – לדאוג לעלייה בטוחה ויציאה בזמן של ההסעות.\n` +
    `- נגמרה המשימה? נכנסים *ומדווחים.* (5 שניות ומתפנים לקפה ☕)\n` +
    `- אין צורך לשלוח סיכומי בוקר בשלומית.\n` +
    `- יש לכם עוד שאלות? נסו את הקישור הבא:\nhttps://siporeysaba.github.io/shlomit-hasaot/#/guide\n\n` +
    `תודה רבה ויום מקסים!`;
}

async function adminReminders() {
  const s = await store.getState();
  const t = todayIso();
  const day = remDay || t;
  const items = [];
  const eve = addDays(day, 1), week = addDays(day, 7);
  // ערב לפני: מי שמשובץ מחר (כולל מחליף). לשיבוץ של יום ראשון – מופיע בשבת, לשליחה במוצאי שבת.
  if (s.assignments[eve]) items.push({ type: 'eve', date: eve, a: s.assignments[eve] });
  // שבוע לפני: רק המשובץ המקורי (מי שהוחלף לא מקבל; המחליף מקבל רק את תזכורת הערב)
  if (s.assignments[week] && !s.assignments[week].originalId) items.push({ type: 'week', date: week, a: s.assignments[week] });
  // מי שהיה משובץ ביום הזה (עד היום) ולא דיווח
  if (day <= t && s.assignments[day] && !s.reports[day] && !s.assignments[day].rep) items.unshift({ type: 'norep', date: day, a: s.assignments[day] });
  // תודה: מ-10:00 ביום ההשגחה (וגם בימים שעברו), למי שהיה משובץ
  if (s.assignments[day] && (day < t || (day === t && new Date().getHours() >= 10))) items.push({ type: 'thanks', date: day, a: s.assignments[day] });
  const dayLabel = day === t ? 'היום' : day === addDays(t, 1) ? 'מחר' : day === addDays(t, -1) ? 'אתמול' : `יום ${DAY_NAMES[weekday(day)]}`;
  const cards = items.map(({ type, date, a }) => {
    const v = store.volunteerById(a.volunteerId) || { name: '—' };
    const id = `${date}_${type}_${a.volunteerId}`;
    const sent = store.sentAt(id);
    const text = reminderText(v, date, type, !!(s.reports[date] || a.rep));
    const g = genderOf(v);
    const href = v.kosher ? `sms:${v.phone}?&body=${encodeURIComponent(text)}` : `https://wa.me/${intlPhone(v.phone)}?text=${encodeURIComponent(text)}`;
    return `
    <article class="rem ${sent ? 'is-sent' : ''}" data-id="${id}">
      <div class="rem-top">
        <span class="tag ${type === 'eve' ? 'tag-eve' : type === 'norep' ? 'tag-bad' : type === 'thanks' ? 'tag-ok' : 'tag-week'}">${type === 'eve' ? 'ערב לפני' : type === 'norep' ? 'לא דיווח/ה' : type === 'thanks' ? 'תודה' : 'שבוע לפני'}</span>
        <span class="rem-when">${type === 'norep' || type === 'thanks' ? 'היה/הייתה' : 'משובץ/ת'} ביום ${DAY_NAMES[weekday(date)]} ${fmtSlash(date)}</span>
      </div>
      <div class="rem-name">${esc(v.name)} ${v.kosher ? '<span class="tag tag-miss">קו כשר</span>' : ''} ${g ? '' : '<span class="tag tag-bad">לא הוגדר זכר/נקבה</span>'}</div>
      ${a.originalId && type === 'eve' ? `<div class="swap-note">מחליף/ה את ${esc(nameOf(a.originalId))}</div>` : ''}
      <details class="rem-text"><summary>נוסח ההודעה</summary><p>${esc(text).replace(/\n/g, '<br>')}</p></details>
      <div class="rem-acts">
        ${v.phone ? `<a class="btn ${sent ? 'btn-ghost' : 'btn-sun'}" href="${href}" target="_blank" rel="noopener" data-send>${v.kosher ? 'שליחה ב-SMS' : 'שליחה בוואטסאפ'}</a>`
                  : '<span class="warn">אין טלפון ברשימה</span>'}
        ${sent ? `<span class="sent-mark">✓ נשלח ${new Date(sent).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                  <button type="button" class="btn btn-ghost btn-sm" data-unsent>ביטול סימון</button>`
               : `<button type="button" class="btn btn-ghost btn-sm" data-mark>סימון כנשלח</button>`}
      </div>
    </article>`;
  }).join('');
  return `
  <div class="rem-nav">
    <button type="button" class="btn btn-ghost btn-sm" data-day="-1" aria-label="יום קודם">→</button>
    <div class="rem-day"><b>${dayLabel}</b><small>${DAY_LETTERS[weekday(day)]} ${fmtSlash(day)}</small></div>
    <button type="button" class="btn btn-ghost btn-sm" data-day="1" aria-label="יום הבא">←</button>
    ${day !== t ? '<button type="button" class="btn btn-ghost btn-sm" data-day="0">חזרה להיום</button>' : ''}
  </div>
  <p class="hint">לוחצים "שליחה". הוואטסאפ נפתח עם ההודעה מוכנה, ונשאר רק ללחוץ שלח. הכפתור גם מסמן שנשלח.</p>
  ${cards || `<p class="empty">אין תזכורות לשלוח ${day === t ? 'היום' : 'ביום הזה'}.</p>`}`;
}

function bindReminders() {
  view.querySelectorAll('[data-day]').forEach(b => b.addEventListener('click', () => {
    const n = Number(b.dataset.day);
    remDay = n === 0 ? null : addDays(remDay || todayIso(), n);
    render();
  }));
  view.querySelectorAll('.rem').forEach(card => {
    const id = card.dataset.id;
    card.querySelector('[data-send]')?.addEventListener('click', () => { store.markSent(id).then(() => setTimeout(render, 400)); });
    card.querySelector('[data-mark]')?.addEventListener('click', async () => { await store.markSent(id); render(); });
    card.querySelector('[data-unsent]')?.addEventListener('click', async () => { await store.markSent(id, false); render(); });
  });
}

function reportRows(s) {
  return Object.keys(s.assignments).filter(d => d <= todayIso()).sort().reverse().map(d => {
    const a = s.assignments[d], r = s.reports[d];
    return { date: d, wd: DAY_NAMES[weekday(d)], assigned: nameOf(a.volunteerId), reporter: r ? nameOf(r.reporterId) : '', buses: r?.buses ?? '', ok: r ? (r.ok ? 'כן' : 'לא') : '', details: r?.details || '', at: r?.updatedAt || '', r };
  });
}

// יומן שינויים: מי ביצע, מה השתנה, מתי
const CHANGE_LABEL = { swap: 'החלפה', report: 'דיווח', set: 'שיבוץ ידני', delete: 'מחיקת שיבוץ', unreport: 'מחיקת דיווח', move: 'הזזת שיבוצים (חופש)' };
function byName(by) {
  if (!by) return '—';
  if (by.startsWith('admin:')) return `מנהל <small dir="ltr">${esc(by.slice(6))}</small>`;
  return esc(nameOf(by));
}
function fmtWhen(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  return `${d.getDate()}/${d.getMonth() + 1} <span dir="ltr">${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}</span>`;
}
function adminLog() {
  const list = store.changes();
  const what = (c) => c.type === 'swap' ? `${esc(nameOf(c.from))} ← <b>${esc(nameOf(c.to))}</b>`
    : c.type === 'set' ? (c.from ? `${esc(nameOf(c.from))} ← ` : '') + `<b>${esc(nameOf(c.to))}</b>`
    : c.type === 'move' ? `מ-${fmtSlash(c.date)} והלאה` : esc(nameOf(c.from));
  return `
  <p class="hint">כל החלפה, דיווח ושינוי של מנהל נרשמים כאן אוטומטית. אי אפשר לערוך או למחוק רשומות, והשעה נקבעת בשרת.</p>
  ${list.length ? `<div class="table-wrap"><table class="tbl tbl-log">
    <thead><tr><th>מתי</th><th>פעולה</th><th>ליום</th><th>מה השתנה</th><th>מי ביצע</th></tr></thead>
    <tbody>${list.map(c => `<tr class="${c.type === 'swap' ? '' : 'row-dim'}">
      <td data-l="מתי">${fmtWhen(c.at)}</td>
      <td data-l="פעולה"><span class="tag ${c.type === 'swap' ? 'tag-ok' : c.type.startsWith('del') || c.type === 'unreport' ? 'tag-bad' : ''}">${CHANGE_LABEL[c.type] || esc(c.type)}</span></td>
      <td data-l="ליום">${c.date ? `${DAY_LETTERS[weekday(c.date)]} ${fmtSlash(c.date)}` : ''}</td>
      <td data-l="מה השתנה">${what(c)}</td>
      <td data-l="מי ביצע">${byName(c.by)}</td>
    </tr>`).join('')}</tbody></table></div>` : '<p class="empty">עדיין אין שינויים ביומן.</p>'}`;
}

async function adminReports() {
  const s = await store.getState();
  const rows = reportRows(s);
  const done = rows.filter(x => x.r), bad = done.filter(x => !x.r.ok);
  return `
  <div class="stats">
    <div class="stat"><b>${done.length}</b><span>דיווחים</span></div>
    <div class="stat stat-bad"><b>${bad.length}</b><span>חריגים</span></div>
    <div class="stat stat-miss"><b>${rows.length - done.length}</b><span>לא דווחו</span></div>
  </div>
  <div class="toolbar">
    <label class="check"><input type="checkbox" id="only-bad"> רק חריגים</label>
    <button class="btn btn-ink" id="export">ייצוא לאקסל (CSV)</button>
  </div>
  <div class="table-wrap">
    <table class="tbl">
      <thead><tr><th>תאריך</th><th>משובץ/ת</th><th>מדווח/ת</th><th>הסעות</th><th>תקין</th><th>פירוט</th><th><span class="sr">פעולות</span></th></tr></thead>
      <tbody>${rows.map(x => `
        <tr class="${!x.r ? 'row-miss' : x.r.ok ? '' : 'row-bad'}" data-date="${x.date}">
          <td data-l="תאריך"><b>${fmtSlash(x.date)}</b> <small>${x.wd}</small></td>
          <td data-l="משובץ/ת">${esc(x.assigned)}</td>
          <td data-l="מדווח/ת">${x.r ? esc(x.reporter) : '<span class="tag tag-miss">לא דווח</span>'}</td>
          <td data-l="הסעות">${x.buses}</td>
          <td data-l="תקין">${x.r ? `<span class="tag ${x.r.ok ? 'tag-ok' : 'tag-bad'}">${x.ok}</span>` : ''}</td>
          <td data-l="פירוט" class="td-details">${esc(x.details)}</td>
          <td class="td-acts">
            ${x.r ? '<button type="button" class="mini" data-del-report>מחיקת דיווח</button>' : ''}
            <button type="button" class="mini mini-red" data-del-assign>מחיקת שיבוץ</button>
          </td>
        </tr>`).join('')}</tbody>
    </table>
  </div>`;
}

let volQ = '';
function bindVolSearch() {
  const q = $('#vol-search');
  if (!q) return;
  const show = () => {
    volQ = q.value;
    const term = volQ.trim(), digits = term.replace(/\D/g, '');
    let n = 0;
    view.querySelectorAll('.vol[data-id]').forEach(li => {
      const phone = $('.vol-phone', li).textContent.replace(/\D/g, '');
      li.hidden = !($('.vol-name', li).textContent.includes(term) || (digits && phone.includes(digits)));
      if (!li.hidden) n++;
    });
    $('#vol-none').hidden = n > 0;
  };
  q.addEventListener('input', show);
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); q.blur(); } });
  show();
}

async function adminVolunteers() {
  const s = await store.getState();
  const vols = s.volunteers.filter(v => v.active !== false);
  const total = vols.reduce((n, v) => n + v.capacity, 0);
  return `
  <p class="hint">${vols.length} מתנדבים · ${total} משמרות בסבב. הטלפונים מוצגים רק כאן (לתזכורות), לא במסך ההורים.</p>
  <form class="add-vol" id="add-vol">
    <input name="name" placeholder="שם מלא" required>
    <input name="phone" placeholder="טלפון" inputmode="tel" required>
    <select name="capacity"><option value="1">פעם בסבב</option><option value="2">פעמיים בסבב</option></select>
    <button class="btn btn-ink">הוספה</button>
  </form>
  <input id="vol-search" class="search find-name" type="search" placeholder="חיפוש לפי שם או טלפון…" aria-label="חיפוש מתנדב/ת" enterkeyhint="done" value="${esc(volQ)}">
  <p class="empty" id="vol-none" hidden>לא נמצא.</p>
  <ul class="vols">${vols.map(v => `
    <li class="vol" data-id="${v.id}">
      <span class="vol-name">${esc(v.name)}</span>
      <a class="vol-phone" href="tel:${esc(v.phone)}" dir="ltr">${esc(v.phone)}</a>
      <button type="button" class="gtog g-${genderOf(v) || 'x'} ${v.g ? '' : 'is-guess'}" data-gender title="זכר/נקבה – לנוסח התזכורת. לחיצה מחליפה">${({ m: 'זכר', f: 'נקבה' })[genderOf(v)] || '?'}</button>
      <button type="button" class="ktog ${v.kosher ? 'on' : ''}" data-kosher aria-pressed="${!!v.kosher}" title="קו כשר: תזכורת ב-SMS במקום וואטסאפ">קו כשר</button>
      <span class="seg" role="group" aria-label="כמה פעמים בסבב">
        <button type="button" data-cap="1" class="${v.capacity === 1 ? 'on' : ''}">×1</button>
        <button type="button" data-cap="2" class="${v.capacity === 2 ? 'on' : ''}">×2</button>
      </span>
      <button type="button" class="x" data-del aria-label="הסרת ${esc(v.name)}">✕</button>
    </li>`).join('')}</ul>
  <details class="import">
    <summary>ייבוא רשימה מלאה (הדבקה מאקסל או מוואטסאפ)</summary>
    <p class="hint">שורה לכל מתנדב/ת: שם, טלפון, ו-2 למי שפנוי פעמיים בסבב (אחרת פעם אחת). למשל: <code>דנה כהן, 0521234567, 2</code></p>
    <textarea id="import-text" rows="6"></textarea>
    <div class="sheet-acts"><button type="button" class="btn btn-ink" id="import-go">ייבוא</button></div>
  </details>`;
}

// ---------- ימי חופש ----------
let holMonth = null; // 'YYYY-MM'
async function adminHolidays() {
  const s = await store.getState();
  const hol = store.holidays();
  const t = todayIso();
  holMonth = holMonth || t.slice(0, 7);
  const [y, m] = holMonth.split('-').map(Number);
  const first = `${holMonth}-01`;
  const daysIn = new Date(y, m, 0).getDate();
  const lead = weekday(first); // ראשון = 0, בעמודה הימנית
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push('<span class="cal-cell cal-empty"></span>');
  for (let d = 1; d <= daysIn; d++) {
    const iso = `${holMonth}-${String(d).padStart(2, '0')}`;
    const a = s.assignments[iso];
    const cls = ['cal-cell', hol[iso] ? 'is-hol' : '', a ? 'has-assign' : '', iso < t ? 'is-past' : '', iso === t ? 'is-today' : '', weekday(iso) === 6 ? 'is-sat' : ''].filter(Boolean).join(' ');
    cells.push(`<button type="button" class="${cls}" data-day="${iso}" ${weekday(iso) === 6 ? 'disabled' : ''} title="${esc(hol[iso] || (a ? nameOf(a.volunteerId) : ''))}">
      <b>${d}</b>${hol[iso] ? `<small>${esc(hol[iso])}</small>` : a ? `<small>${esc(nameOf(a.volunteerId).split(' ')[0])}</small>` : ''}</button>`);
  }
  // רשימת החופשים הקרובים, מקובצים לרצפים
  const list = Object.keys(hol).filter(d => d >= t).sort();
  const groups = [];
  for (const d of list) {
    const g = groups[groups.length - 1];
    if (g && g.name === hol[d] && d <= addDays(g.to, 2)) g.to = d, g.days.push(d); else groups.push({ name: hol[d], from: d, to: d, days: [d] });
  }
  return `
  <p class="hint">כותבים שם (למשל "חנוכה") ולוחצים על הימים בלוח. לחיצה נוספת מבטלת. אם יש שיבוץ ביום שהופך לחופש, האתר ישאל מה לעשות איתו.</p>
  <div class="hol-tools">
    <input id="hol-name" placeholder="שם החופש (לא חובה)" value="חופש">
  </div>
  <div class="cal">
    <div class="cal-head">
      <button type="button" class="btn btn-ghost btn-sm" data-month="-1" aria-label="חודש קודם">→</button>
      <b>${MONTHS[m - 1]} ${y}</b>
      <button type="button" class="btn btn-ghost btn-sm" data-month="1" aria-label="חודש הבא">←</button>
    </div>
    <div class="cal-grid">${DAY_LETTERS.map(l => `<span class="cal-dow">${l}</span>`).join('')}${cells.join('')}</div>
    <div class="cal-legend"><span><i class="lg lg-hol"></i>חופש</span><span><i class="lg lg-as"></i>יש שיבוץ</span></div>
  </div>
  <details class="import">
    <summary>הוספת טווח תאריכים (חופשה ארוכה)</summary>
    <form id="hol-range" class="one-form" style="margin-top:12px">
      <input type="date" name="from" required aria-label="מתאריך">
      <input type="date" name="to" required aria-label="עד תאריך">
      <button class="btn btn-ink">הוספה</button>
    </form>
  </details>
  <h3 class="sub-h">ימי חופש מהיום והלאה</h3>
  ${groups.length ? `<ul class="vols">${groups.map(g => `
    <li class="vol" data-days="${g.days.join(',')}">
      <span class="vol-name">${esc(g.name)}</span>
      <span class="vol-phone">${g.from === g.to ? `${DAY_LETTERS[weekday(g.from)]} ${fmtSlash(g.from)}` : `${fmtSlash(g.from)} עד ${fmtSlash(g.to)} (${g.days.length} ימים)`}</span>
      <span></span>
      <button type="button" class="x" data-unhol aria-label="ביטול">✕</button>
    </li>`).join('')}</ul>` : '<p class="empty">לא הוגדרו ימי חופש.</p>'}`;
}

// שואל מה לעשות עם שיבוצים שנופלים על ימי חופש חדשים
function askClash(clash) {
  return new Promise((resolve) => {
    sheet.innerHTML = `<form method="dialog" class="sheet-in">
      <div class="sheet-head"><p class="kicker">יש שיבוצים בימים האלה</p><h2>מה לעשות?</h2>
        <p class="hint">${clash.map(d => `${DAY_LETTERS[weekday(d)]} ${fmtSlash(d)}: ${esc(nameOf(sheetState.assignments[d]?.volunteerId))}`).join('<br>')}</p></div>
      <button class="btn btn-sun" value="shift">להזיז את כל השיבוצים קדימה<br><small>כל אחד עובר ליום ההסעות הבא, אף אחד לא מאבד תור</small></button>
      <button class="btn btn-ghost" value="drop">לבטל רק את השיבוצים האלה</button>
      <button class="btn btn-ghost" value="cancel">ביטול, לא להגדיר חופש</button>
    </form>`;
    const form = $('form', sheet);
    form.addEventListener('submit', (e) => { e.preventDefault(); const v = e.submitter?.value || 'cancel'; sheet.close(); resolve(v); });
    sheet.addEventListener('close', () => resolve('cancel'), { once: true });
    sheet.showModal();
  });
}
let sheetState = null;

async function addHolidayDates(dates) {
  const s = await store.getState();
  sheetState = s;
  dates = dates.filter(d => weekday(d) !== 6);
  if (!dates.length) return;
  const name = ($('#hol-name')?.value || '').trim() || 'חופש';
  const clash = dates.filter(d => s.assignments[d]).sort();
  let choice = 'none';
  if (clash.length) {
    choice = await askClash(clash);
    if (choice === 'cancel') return;
  }
  await store.setHolidays(dates, name);
  if (choice === 'shift') {
    const r = await store.reflowFrom(clash[0]);
    toast(`נשמר. ${r.moved} שיבוצים הוזזו קדימה`);
  } else {
    if (choice === 'drop') for (const d of clash) await store.deleteAssignment(d);
    toast(dates.length > 1 ? `נוספו ${dates.length} ימי חופש` : `${fmtSlash(dates[0])} הוגדר כחופש`);
  }
  render();
}

function bindHolidays() {
  if (!$('.cal')) return;
  view.querySelectorAll('[data-month]').forEach(b => b.addEventListener('click', () => {
    const [y, m] = holMonth.split('-').map(Number);
    const d = new Date(y, m - 1 + Number(b.dataset.month), 1);
    holMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    render();
  }));
  view.querySelectorAll('[data-day]').forEach(b => b.addEventListener('click', async () => {
    const d = b.dataset.day;
    if (store.holidays()[d]) {
      if (!confirm(`לבטל את החופש ב-${fmtSlash(d)}?`)) return;
      await store.removeHolidays([d]); toast('בוטל'); render();
    } else await addHolidayDates([d]);
  }));
  $('#hol-range').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    let a = fd.get('from'), b = fd.get('to');
    if (b < a) [a, b] = [b, a];
    const dates = [];
    for (let d = a; d <= b; d = addDays(d, 1)) dates.push(d);
    if (dates.length > 62) return toast('טווח ארוך מדי');
    await addHolidayDates(dates);
  });
  view.querySelectorAll('[data-unhol]').forEach(b => b.addEventListener('click', async () => {
    const days = b.closest('li').dataset.days.split(',');
    if (!confirm(`לבטל ${days.length > 1 ? `${days.length} ימי חופש` : 'את יום החופש'}? (השיבוצים לא יחזרו אוטומטית)`)) return;
    await store.removeHolidays(days); toast('בוטל'); render();
  }));
}

// תחילת הסבב הנוכחי: השיבוץ הראשון אחרי סוף הסבב השמור האחרון (או השיבוץ הראשון בכלל)
function cycleStart(s) {
  const saved = (s.rounds || []).filter(r => r.end).map(r => r.end).sort().pop() || '';
  const ds = Object.keys(s.assignments).filter(d => d > saved).sort();
  return ds[0] || todayIso();
}
async function adminRound() {
  const s = await store.getState();
  const last = store.lastScheduledDate();
  const start = last ? addDays(last, 1) : todayIso();
  const cycle = cycleStart(s);
  const act = s.volunteers.filter(v => v.active !== false).sort((a, b) => a.name.localeCompare(b.name, 'he'));
  const pairs = store.couples().filter(([a, b]) => store.volunteerById(a) && store.volunteerById(b));
  const paired = new Set(pairs.flat());
  // הצעות: שם משפחה שמופיע בדיוק אצל שניים, שעוד לא סומנו כזוג
  const byLast = {};
  for (const v of act) { const l = v.name.trim().split(/\s+/).pop(); (byLast[l] = byLast[l] || []).push(v); }
  const sugg = Object.values(byLast).filter(g => g.length === 2 && !paired.has(g[0].id) && !paired.has(g[1].id));
  const opts = act.map(v => `<option value="${v.id}">${esc(v.name)}</option>`).join('');
  return `
  <div class="rule">
    <h3>איך עובד השיבוץ</h3>
    <p>המערכת משבצת את כל המתנדבים לפי סדר הימים, בסדר מעורבב, ושומרת על שלושה כללים:</p>
    <ul class="rules-list">
      <li>כל אחד משובץ <b>פעם אחת בסבב</b>, ורק מי שביקש – פעמיים.</li>
      <li>מי שמשובץ פעמיים: <b>לפחות 3 שבועות</b> בין פעם לפעם.</li>
      <li>בני זוג: <b>לפחות שבוע</b> בין השיבוץ של אחד לשל השני.</li>
    </ul>
    <p>שיבוצים שכבר קיימים לפני תאריך ההתחלה נלקחים בחשבון. לא אוהבים את התוצאה? לוחצים "סידור אחר".</p>
  </div>
  <div class="couples">
    <h3>בני זוג <small>(${pairs.length})</small></h3>
    ${pairs.length ? `<ul class="couple-list">${pairs.map(([a, b]) => `<li><span>${esc(nameOf(a))} + ${esc(nameOf(b))}</span><button type="button" class="x" data-uncouple="${a}|${b}" aria-label="הסרת הזוג">✕</button></li>`).join('')}</ul>` : '<p class="hint">עדיין לא הוגדרו בני זוג.</p>'}
    ${sugg.length ? `<p class="hint">הצעות לפי שם משפחה – לחיצה מוסיפה:</p><div class="couple-sugg">${sugg.map(g => `<button type="button" class="chip-btn" data-couple="${g[0].id}|${g[1].id}">${esc(g[0].name)} + ${esc(g[1].name.split(' ')[0])}</button>`).join('')}</div>` : ''}
    <form id="couple-form" class="couple-form">
      <select name="a" aria-label="בן/בת זוג ראשון"><option value="">בחירה…</option>${opts}</select>
      <span>+</span>
      <select name="b" aria-label="בן/בת זוג שני"><option value="">בחירה…</option>${opts}</select>
      <button class="btn btn-ink">הוספה</button>
    </form>
  </div>
  <form id="round-form" class="round-form">
    <label class="field"><span class="field-label">משבצים מתאריך</span><input type="date" name="start" value="${start}" required></label>
    <label class="field"><span class="field-label">הסבב הנוכחי התחיל ב-</span><input type="date" name="cycle" value="${cycle}">
      <span class="hint">מי שכבר שובץ מהתאריך הזה ועד תאריך השיבוץ נחשב כמי שכבר עשה את התור שלו בסבב, ולא ישובץ שוב (חוץ ממי שביקש פעמיים).</span></label>
    <fieldset class="field"><legend class="field-label">ימים עם הסעות</legend>
      <div class="chips chips-days">${[0, 1, 2, 3, 4, 5].map(i => `<label class="chip"><input type="checkbox" name="wd" value="${i}" checked><span>${DAY_LETTERS[i]}</span></label>`).join('')}</div>
    </fieldset>
    <p class="hint">ימי החופש שמוגדרים בלשונית <a href="#/admin/holidays">ימי חופש</a> מדולגים אוטומטית (${Object.keys(store.holidays()).length} ימים מוגדרים).</p>
    <div class="sheet-acts"><button class="btn btn-ink" value="preview">שיבוץ (תצוגה מקדימה)</button></div>
  </form>
  <div id="round-out"></div>`;
}

// שורה חופשית → {name, phone, capacity}. מבין "שם - 0541234567", "שם, 054-1234567, 2", טאבים מאקסל וכו'.
function normPhone(p) {
  let d = p.replace(/\D/g, '');
  if (d.startsWith('972')) d = '0' + d.slice(3);
  return d.length === 10 ? d.slice(0, 3) + '-' + d.slice(3) : d.length === 9 ? d.slice(0, 2) + '-' + d.slice(2) : p.trim();
}
function parseLine(l) {
  const m = l.match(/(?:\+?972|0)[\d\-\s]{7,12}\d/);
  let rest = m ? l.replace(m[0], ' ') : l;
  let capacity = 1;
  const c = rest.match(/(?:^|[\s,;\t|])([12])\s*$/);
  if (c) { capacity = Number(c[1]); rest = rest.slice(0, c.index); }
  const name = rest.replace(/[-–—,;\t|:]+/g, ' ').replace(/\s+/g, ' ').trim();
  return { name, phone: m ? normPhone(m[0]) : '', capacity };
}
function parseImport(text) {
  return text.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(parseLine).filter(x => x.name);
}
// מוצא מתנדב פעיל לפי שם, או יוצר חדש
async function ensureVolunteer({ name, phone, capacity }) {
  const s = await store.getState();
  return s.volunteers.find(v => v.active !== false && v.name === name) || store.addVolunteer({ name, phone, capacity });
}

async function adminManual() {
  const s = await store.getState();
  const t = todayIso();
  const vols = s.volunteers.filter(v => v.active !== false).sort((x, y) => x.name.localeCompare(y.name, 'he'));
  const last = store.lastScheduledDate();
  let start = last && last >= t ? addDays(last, 1) : addDays(t, 1);
  while (weekday(start) === 6) start = addDays(start, 1);
  const future = Object.keys(s.assignments).filter(d => d >= t).sort();
  return `
  <div class="rule">
    <h3>הדבקת שיבוצים מוכנים</h3>
    <p>מדביקים שורה לכל יום, לפי סדר הימים, למשל <code>ישראל ישראלי - 0501234567</code>. מי שלא קיים ברשימה יתווסף אוטומטית.</p>
  </div>
  <form id="paste-form" class="round-form">
    <label class="field"><span class="field-label">היום הראשון ברשימה</span><input type="date" name="start" value="${start}" required></label>
    <fieldset class="field"><legend class="field-label">ימים עם הסעות</legend>
      <div class="chips chips-days">${[0, 1, 2, 3, 4, 5].map(i => `<label class="chip"><input type="checkbox" name="wd" value="${i}" checked><span>${DAY_LETTERS[i]}</span></label>`).join('')}</div>
    </fieldset>
    <label class="field"><span class="field-label">השיבוצים</span><textarea name="lines" rows="6" required></textarea></label>
    <div class="sheet-acts"><button class="btn btn-ink">תצוגה מקדימה</button></div>
  </form>
  <div id="paste-out"></div>

  <div class="rule rule-gap"><h3>שיבוץ של יום אחד</h3><p>קובע מי משובץ בתאריך מסוים. אם כבר יש שם מישהו, הוא מוחלף.</p></div>
  <form id="one-form" class="one-form">
    <input type="date" name="date" value="${addDays(t, 1)}" required aria-label="תאריך">
    <select name="vol" required aria-label="מתנדב/ת"><option value="">בחירת מתנדב/ת…</option>${vols.map(v => `<option value="${v.id}">${esc(v.name)}</option>`).join('')}</select>
    <button class="btn btn-ink">שיבוץ</button>
  </form>

  <h3 class="sub-h">השיבוצים מהיום והלאה</h3>
  ${future.length ? `<ul class="vols">${future.map(d => `
    <li class="vol" data-date="${d}">
      <span class="vol-name">${esc(nameOf(s.assignments[d].volunteerId))}</span>
      <span class="vol-phone">${DAY_LETTERS[weekday(d)]} ${fmtSlash(d)}</span>
      <span></span>
      <button type="button" class="x" data-unassign aria-label="ביטול השיבוץ ב-${fmtSlash(d)}">✕</button>
    </li>`).join('')}</ul>` : '<p class="empty">אין שיבוצים עתידיים.</p>'}`;
}

function bindManual() {
  const pf = $('#paste-form');
  if (!pf) return;
  pf.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(pf);
    const rows = parseImport(String(fd.get('lines')));
    const wds = fd.getAll('wd').map(Number);
    if (!rows.length || !wds.length) return toast('לא נמצאו שורות');
    const s = await store.getState();
    let d = fd.get('start');
    const plan = rows.map(r => {
      while (!wds.includes(weekday(d)) || store.holidays()[d]) d = addDays(d, 1);
      const p = { ...r, date: d }; d = addDays(d, 1); return p;
    });
    const out = $('#paste-out');
    out.innerHTML = `
      <div class="round-res">
        <h3>${plan.length} שיבוצים · ${fmtSlash(plan[0].date)}–${fmtSlash(plan[plan.length - 1].date)}</h3>
        <ol class="round-list">${plan.map(p => {
          const exists = s.volunteers.some(v => v.active !== false && v.name === p.name);
          const taken = s.assignments[p.date] ? ` <small class="warn">(במקום ${esc(nameOf(s.assignments[p.date].volunteerId))})</small>` : '';
          return `<li><span>${DAY_LETTERS[weekday(p.date)]} ${fmtSlash(p.date)}</span><b>${esc(p.name)}${exists ? '' : ' <small class="new">חדש</small>'}${taken}</b></li>`;
        }).join('')}</ol>
        <div class="sheet-acts"><button class="btn btn-sun" id="paste-save">שמירת השיבוצים</button></div>
      </div>`;
    $('#paste-save').addEventListener('click', async (ev) => {
      ev.currentTarget.disabled = true;
      for (const p of plan) {
        const v = await ensureVolunteer(p);
        await store.setAssignment(p.date, v.id);
      }
      toast(`נשמרו ${plan.length} שיבוצים`); render();
    });
  });

  $('#one-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const date = fd.get('date'), vol = fd.get('vol');
    const s = await store.getState();
    if (s.assignments[date] && !confirm(`ב-${fmtSlash(date)} משובץ/ת ${nameOf(s.assignments[date].volunteerId)}. להחליף?`)) return;
    await store.setAssignment(date, vol);
    toast(`${nameOf(vol)} שובץ/ה ל-${fmtSlash(date)}`); render();
  });

  view.querySelectorAll('[data-unassign]').forEach(b => b.addEventListener('click', async () => {
    const date = b.closest('li').dataset.date;
    if (!confirm(`לבטל את השיבוץ של ${fmtSlash(date)}?`)) return;
    await store.deleteAssignment(date); toast('השיבוץ בוטל'); render();
  }));
}

// ---------- חיפוש לפי שם והחלפה של מנהל (בלי סימון "מחליף") ----------
let findQ = '';
const shiftLabel = (d) => `יום ${DAY_NAMES[weekday(d)]} ${fmtSlash(d)}`;
const futureDates = (s) => Object.keys(s.assignments).filter(d => d >= todayIso()).sort();

async function adminFind() {
  return `
  <p class="hint">כותבים שם ורואים מתי הוא משובץ. "שינוי" מחליף בין שני ימים (או מעביר למתנדב אחר) בלי סימון "מחליף".</p>
  <input id="find-name" class="search find-name" type="search" placeholder="שם המתנדב/ת…" aria-label="שם המתנדב/ת" enterkeyhint="done" value="${esc(findQ)}">
  <div id="find-out"></div>`;
}

async function bindFind() {
  const q = $('#find-name');
  if (!q) return;
  const s = await store.getState();
  const out = $('#find-out');
  const vols = s.volunteers.filter(v => v.active !== false).sort((x, y) => x.name.localeCompare(y.name, 'he'));
  const show = () => {
    findQ = q.value;
    const term = q.value.trim();
    const found = term ? vols.filter(v => v.name.includes(term)) : [];
    out.innerHTML = found.slice(0, 8).map(v => {
      const dates = futureDates(s).filter(d => s.assignments[d].volunteerId === v.id);
      return `<div class="found"><h3>${esc(v.name)}</h3>${dates.length ? `<ul class="found-list">${dates.map(d => `
        <li><span>${shiftLabel(d)}</span><button type="button" class="btn btn-ghost btn-sm" data-move="${d}">שינוי</button></li>`).join('')}</ul>` : '<p class="hint">אין שיבוצים קרובים.</p>'}</div>`;
    }).join('') || (term ? '<p class="empty">לא נמצא שם כזה.</p>' : '');
    if (found.length > 8) out.innerHTML += '<p class="hint">יש עוד תוצאות, כדאי להקליד עוד אותיות.</p>';
    out.querySelectorAll('[data-move]').forEach(b => b.addEventListener('click', () => openMove(s, b.dataset.move)));
  };
  q.addEventListener('input', show);
  show();
}

function openMove(s, date) {
  const id = s.assignments[date].volunteerId;
  const others = futureDates(s).filter(d => d !== date && s.assignments[d].volunteerId !== id);
  const vols = s.volunteers.filter(v => v.active !== false && v.id !== id).sort((x, y) => x.name.localeCompare(y.name, 'he'));
  openSheet(`
    <div class="sheet-head">
      <p class="kicker">שינוי שיבוץ · ${shiftLabel(date)}</p>
      <h2>${esc(nameOf(id))}</h2>
      <p class="hint">בוחרים אחת משתי האפשרויות.</p>
    </div>
    <label class="field"><span class="field-label">להחליף ימים עם</span>
      <select name="swap"><option value="">בחירה…</option>${others.map(d => `<option value="${d}">${shiftLabel(d)} · ${esc(nameOf(s.assignments[d].volunteerId))}</option>`).join('')}</select></label>
    <label class="field"><span class="field-label">או להעביר את היום הזה אל</span>
      <select name="to"><option value="">בחירה…</option>${vols.map(v => `<option value="${v.id}">${esc(v.name)}</option>`).join('')}</select></label>
    <div class="sheet-acts">
      <button class="btn btn-sun btn-wide" value="save">שמירה</button>
      <button class="btn btn-ghost" value="cancel" formnovalidate>ביטול</button>
    </div>`, async (form) => {
    const fd = new FormData(form), other = fd.get('swap'), to = fd.get('to');
    if (!other === !to) { toast('צריך לבחור אפשרות אחת'); return false; }
    if (other) {
      const otherId = s.assignments[other].volunteerId;
      await store.setAssignment(date, otherId);
      await store.setAssignment(other, id);
      toast(`הוחלף: ${nameOf(otherId)} ב-${fmtSlash(date)}, ${nameOf(id)} ב-${fmtSlash(other)}`);
    } else {
      await store.setAssignment(date, to);
      toast(`${nameOf(to)} שובץ/ה ל-${fmtSlash(date)}`);
    }
  });
  // בחירה באפשרות אחת מנקה את השנייה
  const [a, b] = sheet.querySelectorAll('select');
  a.addEventListener('change', () => { b.value = ''; });
  b.addEventListener('change', () => { a.value = ''; });
}

function bindAdmin(tab) {
  bindManual();
  bindFind();
  bindVolSearch();
  bindHolidays();
  bindReminders();
  $('#logout')?.addEventListener('click', async () => { await store.signOut(); location.hash = '#/'; });
  $('#copy-link')?.addEventListener('click', async () => {
    const link = store.shareLink();
    try { await navigator.clipboard.writeText(link); toast('הקישור הועתק. אפשר להדביק בקבוצת ההורים'); }
    catch (e) { prompt('הקישור להורים:', link); }
  });
  $('#reset-demo')?.addEventListener('click', async () => {
    if (!confirm('לאפס את נתוני הדוגמה?')) return;
    await store.resetDemo(); toast('אופס'); render();
  });
  $('#import-go')?.addEventListener('click', async () => {
    const list = parseImport($('#import-text').value);
    if (!list.length) return toast('לא נמצאו שורות לייבוא');
    const existing = new Set((await store.getState()).volunteers.filter(v => v.active !== false).map(v => v.name));
    const fresh = list.filter(x => !existing.has(x.name));
    if (!confirm(`לייבא ${fresh.length} מתנדבים? (${list.length - fresh.length} כבר ברשימה)`)) return;
    for (const v of fresh) await store.addVolunteer(v);
    toast(`נוספו ${fresh.length} מתנדבים`); render();
  });

  const exp = $('#export');
  if (exp) exp.addEventListener('click', exportCsv);
  const ob = $('#only-bad');
  if (ob) ob.addEventListener('change', () => view.querySelectorAll('.tbl tbody tr').forEach(tr => { tr.hidden = ob.checked && !tr.classList.contains('row-bad'); }));
  view.querySelectorAll('.tbl tbody tr').forEach(tr => {
    const date = tr.dataset.date;
    tr.querySelector('[data-del-report]')?.addEventListener('click', async () => {
      if (!confirm(`למחוק את הדיווח של ${fmtSlash(date)}? אי אפשר לשחזר.`)) return;
      await store.deleteReport(date); toast('הדיווח נמחק'); render();
    });
    tr.querySelector('[data-del-assign]')?.addEventListener('click', async () => {
      const s = await store.getState();
      const hasReport = !!s.reports[date];
      if (!confirm(`למחוק את השיבוץ של ${nameOf(s.assignments[date]?.volunteerId)} ב-${fmtSlash(date)}?${hasReport ? ' גם הדיווח של היום הזה יימחק.' : ''} אי אפשר לשחזר.`)) return;
      if (hasReport) await store.deleteReport(date);
      await store.deleteAssignment(date); toast('השיבוץ נמחק'); render();
    });
  });

  const add = $('#add-vol');
  if (add) {
    add.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(add);
      await store.addVolunteer({ name: fd.get('name'), phone: fd.get('phone'), capacity: Number(fd.get('capacity')) });
      toast('נוסף/ה לרשימה'); render();
    });
    view.querySelectorAll('.vol').forEach(li => {
      li.querySelector('[data-gender]').addEventListener('click', async () => {
        const v = store.volunteerById(li.dataset.id);
        await store.updateVolunteer(li.dataset.id, { g: genderOf(v) === 'm' ? 'f' : 'm' }); render();
      });
      li.querySelector('[data-kosher]').addEventListener('click', async () => {
        const v = store.volunteerById(li.dataset.id);
        await store.updateVolunteer(li.dataset.id, { kosher: !v.kosher }); render();
      });
      li.querySelectorAll('[data-cap]').forEach(b => b.addEventListener('click', async () => { await store.updateVolunteer(li.dataset.id, { capacity: Number(b.dataset.cap) }); render(); }));
      li.querySelector('[data-del]').addEventListener('click', async () => {
        if (!confirm('להסיר מהרשימה? דיווחים קודמים יישמרו.')) return;
        await store.removeVolunteer(li.dataset.id); render();
      });
    });
  }

  document.querySelectorAll('[data-couple]').forEach(b => b.addEventListener('click', async () => { const [a, c] = b.dataset.couple.split('|'); await store.addCouple(a, c); render(); }));
  document.querySelectorAll('[data-uncouple]').forEach(b => b.addEventListener('click', async () => { const [a, c] = b.dataset.uncouple.split('|'); await store.removeCouple(a, c); render(); }));
  const cf = $('#couple-form');
  if (cf) cf.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(cf), a = fd.get('a'), b = fd.get('b');
    if (!a || !b || a === b) return toast('צריך לבחור שני אנשים שונים');
    await store.addCouple(a, b); toast('הזוג נוסף'); render();
  });
  const rf = $('#round-form');
  if (rf) rf.addEventListener('submit', async (e) => {
    e.preventDefault();
    const s = await store.getState();
    const fd = new FormData(rf);
    const startD = fd.get('start');
    const excluded = Object.keys(store.holidays());
    const history = {};
    const cycle = fd.get('cycle') || startD;
    const done = {};
    let doneN = 0;
    for (const [d, a] of Object.entries(s.assignments)) if (d < startD) {
      history[d] = a.volunteerId;
      if (d >= cycle) { done[a.volunteerId] = (done[a.volunteerId] || 0) + 1; doneN++; }
    }
    const round = buildRound({ volunteers: s.volunteers, start: startD, weekdays: fd.getAll('wd').map(Number), excluded, seed: randomSeed(), couples: store.couples(), history, done });
    const probs = round.problems.map(p => p.type === 'self'
      ? `${nameOf(p.id)} – פעמיים בפחות מ-3 שבועות (${p.dates.map(fmtSlash).join(', ')})`
      : `${nameOf(p.id)} ו${nameOf(p.other)} – בני זוג בפחות משבוע (${p.dates.map(fmtSlash).join(', ')})`);
    const twice = new Set(round.slots.filter((x, i, arr) => arr.findIndex(y => y.volunteerId === x.volunteerId) !== i).map(x => x.volunteerId));
    const out = $('#round-out');
    const clash = round.slots.filter(x => s.assignments[x.date]).length;
    out.innerHTML = `
      <div class="round-res">
        <h3>סבב ${fmtSlash(round.start)}–${fmtSlash(round.end)} · ${round.slots.length} בקרים</h3>
        ${doneN ? `<p class="hint">${doneN} שיבוצים קיימים מ-${fmtSlash(cycle)} נספרו כחלק מהסבב – מי ששובץ בהם לא משובץ שוב.</p>` : ''}
        ${probs.length ? `<p class="warn">לא הצלחתי לעמוד בכל הכללים:<br>${probs.map(esc).join('<br>')}</p>` : `<p class="ok-note">✓ כל הכללים נשמרו: אף אחד לא פעמיים בלי שביקש, 3 שבועות בין פעמיים, שבוע בין בני זוג.</p>`}
        ${clash ? `<p class="warn">שימו לב: ${clash} תאריכים כבר משובצים ויוחלפו.</p>` : ''}
        <ol class="round-list">${round.slots.map(x => `<li><span>${DAY_LETTERS[weekday(x.date)]} ${fmtSlash(x.date)}</span><b>${esc(nameOf(x.volunteerId))}${twice.has(x.volunteerId) ? ' <small>(×2)</small>' : ''}</b></li>`).join('')}</ol>
        <div class="sheet-acts"><button type="button" class="btn btn-ink" id="redo-round">סידור אחר</button><button type="button" class="btn btn-sun" id="save-round">שמירה ופרסום הסבב</button></div>
      </div>`;
    $('#save-round').addEventListener('click', async () => { await store.saveRound(round); toast('הסבב נשמר'); location.hash = '#/schedule'; });
    $('#redo-round').addEventListener('click', () => rf.requestSubmit());
    out.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

async function exportCsv() {
  const s = await store.getState();
  const rows = reportRows(s);
  const head = ['תאריך', 'יום', 'משובץ/ת', 'מדווח/ת', 'מספר הסעות', 'הכל תקין', 'פירוט', 'זמן דיווח'];
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [head, ...rows.map(x => [fmtSlash(x.date) + '/' + x.date.slice(0, 4), x.wd, x.assigned, x.reporter || 'לא דווח', x.buses, x.ok, x.details, x.at ? x.at.replace('T', ' ').slice(0, 16) : ''])].map(r => r.map(q).join(','));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `דיווחי-תחנה-${todayIso()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

store.onChange(() => { if (!sheet.open) render(); });
store.init().then(render).catch((e) => {
  console.error(e);
  view.innerHTML = `<section class="block gate"><h1 class="h-page">משהו השתבש</h1><p class="lede">לא הצלחנו לטעון את הנתונים. בדקו את החיבור לאינטרנט ונסו לרענן.</p></section>`;
});
