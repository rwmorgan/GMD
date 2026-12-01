/* Teacher views: class overview, marking queue, quiz item
   analysis, student management, settings/export, task editor. */

import { api } from '../api.js';
import { IS_DEMO } from '../config.js';
import { render, esc, spinner, badge, courseBadgeClass, statusChip, toast, openModal, closeModal, fmtDate, fmtDateOnly, localDateStr, downloadCSV, progressBar, avatarHTML } from '../ui.js';
import { getCurriculum, invalidate, taskStatus, criterionLabel, provisionalAward, bestRatingsFor, coverageMatrix, filterCurByProgram, isUnmarkedTask } from '../store.js';
import { formDef, entriesReadOnlyHTML } from '../forms.js';
import { isTestClass, testOnlyStudentIds } from '../classes-util.js';
import { getScope, setScope } from '../scope.js';
import { summarise as attSummarise, pctChip as attPctChip } from '../attendance-lib.js';
import { navigate } from '../router.js';
import { loadSheetJS, loadJSZip, loadWorkbookForSync, detectStudentSheets, guessStudentMapping, runMarkbookSync, downloadWorkbook } from '../markbook-sync.js';

export function teacherHeader(title, sub, scopeHtml = '') {
  return `
<div class="page-header page-header--teach">
  <div class="container container--wide">
    <div class="breadcrumb"><a href="#/">Home</a> › <a href="#/teach">Teacher</a> › ${esc(title)}</div>
    <h1>${esc(title)}</h1>
    ${sub ? `<p class="lead">${sub}</p>` : ''}
    <div class="meta-row teach-nav">
      <a class="btn btn-secondary btn-sm" href="#/teach">🏫 Overview</a>
      <a class="btn btn-secondary btn-sm" href="#/teach/markbook">🗂 Markbook</a>
      <a class="btn btn-secondary btn-sm" href="#/teach/marking">📝 Marking</a>
      <a class="btn btn-secondary btn-sm" href="#/teach/attendance">🗓 Attendance</a>
      <a class="btn btn-secondary btn-sm" href="#/teach/tasks">📋 Tasks</a>
      <a class="btn btn-secondary btn-sm" href="#/matrix">📊 Matrix</a>
      <a class="btn btn-secondary btn-sm" href="#/teach/analysis">📈 Item analysis</a>
      <a class="btn btn-secondary btn-sm" href="#/teach/editor">🛠 Editor</a>
      <a class="btn btn-secondary btn-sm" href="#/teach/students">👥 Students</a>
      <a class="btn btn-secondary btn-sm" href="#/teach/settings">⚙️ Settings</a>
    </div>
    ${scopeHtml}
  </div>
</div>`;
}

/* The class picked in the "Viewing:" filter, or null for all. A stale id
   (class since removed) is ignored rather than showing an empty page. */
export function scopedClassId(classesData) {
  const id = getScope().classId;
  return id && classesData?.classes?.some(c => c.id === id) ? id : null;
}

/* Program + class filter shown in the teacher header. Only appears once
   the Gen2 classes/programs exist; degrades to nothing otherwise. */
export function scopeBar(classesData) {
  if (!classesData || !classesData.classes.length) return '';
  const scope = getScope();
  const programs = classesData.programs.length
    ? classesData.programs
    : [...new Set(classesData.classes.map(c => c.program_id))].map(id => ({ id, title: id }));
  const classesForProg = classesData.classes.filter(c => !scope.programId || c.program_id === scope.programId);
  return `
    <div class="meta-row scope-bar">
      <span class="unit-counts">Viewing:</span>
      <select id="scope-program" class="scope-select" aria-label="Filter by program">
        <option value="">All programs</option>
        ${programs.map(p => `<option value="${esc(p.id)}" ${scope.programId === p.id ? 'selected' : ''}>${esc(p.title || p.id)}</option>`).join('')}
      </select>
      <select id="scope-class" class="scope-select" aria-label="Filter by class">
        <option value="">All classes</option>
        ${classesForProg.map(c => `<option value="${esc(c.id)}" ${scope.classId === c.id ? 'selected' : ''}>${esc(c.name)} (${c.roster.length})</option>`).join('')}
      </select>
    </div>`;
}

export function wireScopeBar() {
  const prog = document.getElementById('scope-program');
  const cls = document.getElementById('scope-class');
  if (prog) prog.addEventListener('change', () => { setScope({ programId: prog.value || null, classId: null }); location.reload(); });
  if (cls) cls.addEventListener('change', () => { setScope({ classId: cls.value || null }); location.reload(); });
}

export function studentState(data, studentId) {
  return {
    attempts: data.attempts.filter(a => a.student_id === studentId),
    submissions: data.submissions.filter(s => s.student_id === studentId),
    marks: data.marks.filter(m => m.student_id === studentId),
    feedback: data.feedback.filter(f => f.student_id === studentId),
    progress: data.progress.filter(p => p.student_id === studentId),
  };
}

/* ---------- class overview ---------- */
export async function teacherHomeView() {
  render(spinner('Loading class data…'));
  const scope = getScope();
  const [curAll, data, classesData] = await Promise.all([
    getCurriculum(), api.getClassData(scope.classId || null), api.getClasses(),
  ]);
  const cur = filterCurByProgram(curAll, scope.programId);
  const { gaps } = coverageMatrix(cur);
  const liveTasks = cur.tasks.filter(t => t.published !== false); // hidden/retired tasks don't count

  const queue = unmarkedQueue(cur, data);

  const rows = data.profiles.map(p => {
    const st = studentState(data, p.id);
    const done = liveTasks.filter(t => ['submitted', 'marked'].includes(taskStatus(t, st))).length;
    const lastActivity = [...st.attempts.map(a => a.created_at), ...st.submissions.map(s => s.created_at)]
      .sort().pop();
    const awards = cur.courses.map(c => {
      const pa = provisionalAward(cur, c.id, st.marks);
      return `<span class="award-chip award-${esc(pa.award)}" title="${esc(c.id)} provisional: ${esc(pa.award)}">${esc(c.id.slice(0, 3))}: ${esc(pa.award)}</span>`;
    }).join(' ');
    return `
    <tr class="${p.active === false ? 'row-inactive' : ''}">
      <td>${avatarHTML(p, 'avatar--sm')} <strong>${esc(p.display_name)}</strong>${p.active === false ? ' <span class="chip chip-idle">inactive</span>' : ''}</td>
      <td>${done} / ${liveTasks.length} ${progressBar((done / Math.max(1, liveTasks.length)) * 100, { label: `${p.display_name} progress` })}</td>
      <td>${st.attempts.length}</td>
      <td>${st.submissions.length}</td>
      <td>${awards}</td>
      <td>${lastActivity ? fmtDate(lastActivity) : '<em>never</em>'}</td>
    </tr>`;
  }).join('');

  render(`
${teacherHeader('Class Overview', `${data.profiles.length} students · ${liveTasks.length} published tasks &amp; quizzes`, scopeBar(classesData))}
<section class="section section--sm">
  <div class="container container--wide">
    <div class="grid grid-4 stat-grid">
      <div class="stat-card"><b data-count="${data.profiles.length}">0</b><span>Students</span></div>
      <div class="stat-card"><b data-count="${queue.length}">0</b><span>To mark</span></div>
      <div class="stat-card"><b data-count="${data.attempts.length}">0</b><span>Quiz attempts</span></div>
      <div class="stat-card"><b data-count="${gaps.length}">0</b><span>Coverage gaps</span></div>
    </div>
    ${gaps.length ? `<div class="warning-box"><p><strong>⚠ ${gaps.length} coverage gap${gaps.length === 1 ? '' : 's'}</strong> — <a href="#/matrix">review the matrix</a>.</p></div>` : ''}
    ${queue.length ? `<div class="cta-panel cta-panel--slim">
      <div><h3>📝 ${queue.length} submission${queue.length === 1 ? '' : 's'} waiting</h3><p>Oldest: ${esc(queue[0].studentName)} — ${esc(queue[0].task.code)} ${esc(queue[0].task.title)}</p></div>
      <a class="btn btn-primary" href="#/teach/marking">Open marking queue →</a>
    </div>` : ''}
    <div class="marking-wrap" style="margin-top:1.5rem;">
      <table class="data-table">
        <thead><tr><th>Student</th><th style="min-width:180px;">Tasks complete</th><th>Quiz attempts</th><th>Submissions</th><th>Provisional awards</th><th>Last activity</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="6"><em>No students enrolled yet. Share the join code from Settings.</em></td></tr>'}</tbody>
      </table>
    </div>
    <p class="unit-counts" style="margin-top:0.75rem;">Provisional awards use the best rating per criterion so far. PRJ also requires all six work requirements — check manually before finalising. General Maths (A/B/C) awards are exam-moderated and shown as “—”. Export everything from <a href="#/teach/settings">Settings</a>.</p>
  </div>
</section>`, { title: 'Class Overview' });
  wireScopeBar();
}

/* ---------- marking queue ---------- */
function unmarkedQueue(cur, data) {
  const items = [];
  for (const s of data.submissions) {
    const task = cur.tasks.find(t => t.id === s.task_id);
    const profile = data.profiles.find(p => p.id === s.student_id);
    if (!task || !profile) continue;
    if (isUnmarkedTask(task)) continue;   // formative task: complete on submit, nothing to mark
    const marked = data.feedback.some(f => f.student_id === s.student_id && f.task_id === s.task_id) ||
      data.marks.some(m => m.student_id === s.student_id && m.task_id === s.task_id);
    // Only queue the latest submission per (student, task)
    const newer = data.submissions.some(o => o.student_id === s.student_id && o.task_id === s.task_id && o.created_at > s.created_at);
    if (!marked && !newer) items.push({ sub: s, task, studentName: profile.display_name, studentId: profile.id });
  }
  return items.sort((a, b) => a.sub.created_at.localeCompare(b.sub.created_at));
}

/* ---------- reusable feedback chips (kept in this browser only) ---------- */
const CHIP_KEY = 'lms.feedbackChips';
const DEFAULT_CHIPS = [
  'Clear, well-organised work — nicely done.',
  'Good evidence of the steps you followed.',
  'Add more detail to explain your choices.',
  'Include screenshots to show your process.',
  'Check spelling, punctuation and formatting.',
  'To reach A standard, justify your choices and link them to the task.',
  'Please resubmit with the missing section(s).',
  'See me to talk about next steps.',
];
function loadChips() {
  try { const v = JSON.parse(localStorage.getItem(CHIP_KEY)); if (Array.isArray(v)) return v; } catch { /* use defaults */ }
  return [...DEFAULT_CHIPS];
}
function saveChips(list) {
  try { localStorage.setItem(CHIP_KEY, JSON.stringify(list)); } catch { /* storage blocked: chips just won't persist */ }
}
function chipsHTML(list) {
  return `${list.map((c, i) => `<span class="fb-chip"><button type="button" class="fb-chip-add" data-chip="${i}" title="Add to the feedback">${esc(c)}</button><button type="button" class="fb-chip-x" data-chip-del="${i}" aria-label="Remove this chip">×</button></span>`).join('')}
    <button type="button" class="fb-chip fb-chip--new" data-chip-new title="Save the text you have selected (or the whole box) as a reusable chip">＋ Save as chip</button>`;
}

/* ---------- marking queue: split pane (list left, marking pane right) ---------- */
let mqKeyHandler = null;

export async function markingView(params = {}) {
  render(spinner('Loading marking queue…'));
  const classesData = await api.getClasses();
  const [cur, data] = await Promise.all([getCurriculum(), api.getClassData(scopedClassId(classesData))]);
  const queue = unmarkedQueue(cur, data);
  const startAt = queue.length ? Math.max(0, Math.min(Number(params.select) || 0, queue.length - 1)) : 0;
  const nowMs = Date.now();

  const markedList = data.feedback
    .sort((a, b) => b.marked_at.localeCompare(a.marked_at)).slice(0, 12)
    .map(f => {
      const task = cur.tasks.find(t => t.id === f.task_id);
      const p = data.profiles.find(x => x.id === f.student_id);
      const ratings = data.marks.filter(m => m.student_id === f.student_id && m.task_id === f.task_id);
      return `<li>
        <span>✅ <strong>${esc(p?.display_name || '?')}</strong> — ${esc(task?.code || '')} ${esc(task?.title || f.task_id)}</span>
        <span class="rating-chips">${ratings.map(m => `<span class="rating-chip rating-${esc(m.rating)}">${esc(criterionLabel(cur, m.criterion_id))}: <b>${esc(m.rating)}</b></span>`).join('')}</span>
        <button class="btn btn-ghost btn-sm" data-remark="${esc(f.student_id)}|${esc(f.task_id)}">Edit</button>
      </li>`;
    }).join('');

  const itemBadges = (q) => {
    const bits = [];
    if (q.sub.file_path || q.sub.file_name) bits.push('<span class="mq-tag" title="File submitted">📄 file</span>');
    if (q.sub.url) bits.push('<span class="mq-tag" title="Link submitted">🔗 link</span>');
    if (formDef(q.task)) bits.push('<span class="mq-tag" title="Online form">📋 form</span>');
    if (q.sub.file_path || q.sub.file_name) bits.push('<span class="mq-tag mq-tag--ai" title="AI draft available for this submission">✨ AI draft</span>');
    return bits.join('');
  };
  const waiting = (q) => {
    const d = Math.floor((nowMs - new Date(q.sub.created_at).getTime()) / 86400000);
    return d >= 7 ? `<span class="chip chip-overdue">${d}d waiting</span>` : d >= 3 ? `<span class="chip chip-progress">${d}d waiting</span>` : '';
  };

  render(`
${teacherHeader('Marking Queue', queue.length ? `${queue.length} submission${queue.length === 1 ? '' : 's'} waiting for rubric marks.` : 'Queue is clear. 🎉', scopeBar(classesData))}
<section class="section section--sm">
  <div class="container container--wide">
    ${queue.length ? `
    <div class="mq">
      <aside class="mq-list" aria-label="Submissions waiting to be marked">
        <div class="mq-list-head"><span>${queue.length} waiting · oldest first</span><span class="mq-hint">↑ ↓ to move</span></div>
        ${queue.map((q, i) => `
        <button type="button" class="mq-item" data-i="${i}">
          ${avatarHTML({ name: q.studentName }, 'avatar--sm')}
          <span class="mq-main">
            <strong>${esc(q.studentName)}</strong>
            <span>${esc(q.task.code)} ${esc(q.task.title)}</span>
            <small>${esc(fmtDate(q.sub.created_at))}</small>
            <span class="mq-tags">${itemBadges(q)}${waiting(q)}</span>
          </span>
        </button>`).join('')}
      </aside>
      <section class="mq-pane" id="mq-pane" aria-live="polite"></section>
    </div>` : '<div class="info-box info-box--ok"><p>Nothing to mark right now. Auto-marked quizzes never appear here — that\'s the point. 🏖</p></div>'}
    <h2 style="margin-top:2.5rem;">Recently marked</h2>
    ${markedList ? `<ul class="activity-list">${markedList}</ul>` : '<p>No marked work yet.</p>'}
  </div>
</section>`, { title: 'Marking Queue' });

  wireScopeBar();
  document.querySelectorAll('[data-remark]').forEach(b => b.addEventListener('click', () => {
    const [studentId, taskId] = b.dataset.remark.split('|');
    const task = cur.tasks.find(t => t.id === taskId);
    openMarkingModal(cur, data, studentId, task);
  }));
  if (!queue.length) return;

  const pane = document.getElementById('mq-pane');
  const items = [...document.querySelectorAll('.mq-item')];
  let current = startAt;

  const showItem = (i, { scroll = false } = {}) => {
    current = (i + queue.length) % queue.length;
    const q = queue[current];
    items.forEach((el, k) => { el.classList.toggle('is-active', k === current); el.setAttribute('aria-current', String(k === current)); });
    items[current].scrollIntoView({ block: 'nearest' });
    const actions = `<div class="mq-actions">
      <button class="btn btn-primary" data-save-marks>💾 Save &amp; next →</button>
      <button class="btn btn-ghost" type="button" data-skip>Skip</button>
    </div>`;
    const form = markingFormHTML(cur, data, q.studentId, q.task, actions);
    pane.innerHTML = `
      <header class="mq-head">
        <div>
          <h2>${esc(q.studentName)}</h2>
          <p class="unit-counts">${esc(q.task.code)} — ${esc(q.task.title)} · ${q.task.criteria.map(c => badge(criterionLabel(cur, c), courseBadgeClass(c))).join(' ')}</p>
        </div>
        <div class="mq-sub">
          <span class="unit-counts">Submitted ${esc(fmtDate(q.sub.created_at))}</span>
          ${q.sub.url ? `<a class="btn btn-secondary btn-sm" href="${esc(q.sub.url)}" target="_blank" rel="noopener">🔗 Open link</a>` : ''}
          ${q.sub.file_path ? `<button class="btn btn-secondary btn-sm" data-file="${esc(q.sub.file_path)}">📄 ${esc(q.sub.file_name || 'File')}</button>`
            : (q.sub.file_name ? `<span class="chip chip-idle">📄 ${esc(q.sub.file_name)} (demo)</span>` : '')}
        </div>
      </header>
      ${q.sub.comment ? `<blockquote class="feedback-quote">“${esc(q.sub.comment)}”</blockquote>` : ''}
      ${form.html}`;
    pane.querySelectorAll('[data-file]').forEach(b => b.addEventListener('click', async () => {
      try {
        const url = await api.getFileUrl(b.dataset.file);
        if (url) window.open(url, '_blank', 'noopener');
        else toast('Demo mode: uploaded files are not stored.', 'info');
      } catch (err) { toast(err.message, 'error'); }
    }));
    pane.querySelector('[data-skip]').addEventListener('click', () => showItem(current + 1));
    wireMarkingForm(pane, { studentId: q.studentId, task: q.task, profile: { display_name: q.studentName }, onSaved: () => markingView({ select: current }) });
    if (scroll && window.matchMedia('(max-width: 900px)').matches) pane.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  items.forEach((el, i) => el.addEventListener('click', () => showItem(i, { scroll: true })));

  // ↑/↓ move through the queue when you are not typing in a box
  if (mqKeyHandler) document.removeEventListener('keydown', mqKeyHandler);
  mqKeyHandler = (e) => {
    if (!document.getElementById('mq-pane')) { document.removeEventListener('keydown', mqKeyHandler); mqKeyHandler = null; return; }
    if (e.target.closest?.('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); showItem(current + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); showItem(current - 1); }
  };
  document.addEventListener('keydown', mqKeyHandler);

  showItem(startAt);
}

/* A student's saved answers for a form task, read-only. */
export function openAnswersModal(cur, data, studentId, task) {
  const profile = data.profiles.find(p => p.id === studentId);
  const def = formDef(task);
  const entries = (data.entries || []).filter(e => e.student_id === studentId && e.task_id === task.id);
  openModal(`
    <h2>${esc(profile?.display_name || '?')} — ${esc(task.code)} ${esc(task.title)}</h2>
    ${def ? entriesReadOnlyHTML(def, entries) : '<p><em>This task has no online form.</em></p>'}
    <div class="quiz-actions"><button class="btn btn-ghost" data-close="1">Close</button></div>`);
}

/* The marking form (rubric buttons, AI draft, feedback + chips), shared by the
   queue's split pane and the marking modal. `actionsHTML` supplies the buttons. */
function markingFormHTML(cur, data, studentId, task, actionsHTML) {
  const profile = data.profiles.find(p => p.id === studentId);
  const existing = Object.fromEntries(
    data.marks.filter(m => m.student_id === studentId && m.task_id === task.id).map(m => [m.criterion_id, m.rating]));
  const existingFb = data.feedback.find(f => f.student_id === studentId && f.task_id === task.id)?.feedback || '';
  const latestSub = data.submissions
    .filter(s => s.student_id === studentId && s.task_id === task.id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at)).pop();
  const canAiDraft = !!(latestSub && (latestSub.file_path || latestSub.file_name));

  const rubricRows = task.criteria.map(cid => {
    const isICT = cid.startsWith('ICT');
    const guide = (task.body?.marking || []).find(m => m.criterion === cid);
    const options = isICT ? ['A', 'C', 't', 'z'] : ['C', 't', 'z'];
    return `
    <div class="rubric-row" data-crit="${esc(cid)}">
      <div class="rubric-crit">
        <strong><span class="badge ${courseBadgeClass(cid)}">${esc(criterionLabel(cur, cid))}</span></strong>
        ${guide?.c ? `<p class="rubric-desc"><b>C:</b> ${esc(guide.c)}</p>` : ''}
        ${guide?.a ? `<p class="rubric-desc"><b>A:</b> ${esc(guide.a)}</p>` : ''}
      </div>
      <div class="rubric-btns" role="radiogroup" aria-label="Rating for ${esc(cid)}">
        ${options.map(r => `<button type="button" class="rate-btn rate-${r} ${existing[cid] === r ? 'selected' : ''}" data-rating="${r}">${r}</button>`).join('')}
        <button type="button" class="rate-btn rate-clear ${!existing[cid] ? 'selected' : ''}" data-rating="">—</button>
      </div>
    </div>`;
  }).join('');

  const html = `
    <p class="unit-counts">Ratings: <b>A</b> high standard (ICT only) · <b>C</b> satisfactory · <b>t</b> below standard · <b>z</b> no evidence.</p>
    ${formDef(task) ? `<details class="form-answers" open><summary><strong>${esc(profile?.display_name || 'Student')}'s answers</strong></summary>
      ${entriesReadOnlyHTML(formDef(task), (data.entries || []).filter(e => e.student_id === studentId && e.task_id === task.id))}</details>` : ''}
    ${canAiDraft ? `<div class="ai-bar">
      <button type="button" class="btn btn-ai btn-sm" data-ai-btn>✨ AI draft</button>
      <span class="unit-counts">Drafts ratings and feedback from the submitted file — always review before saving.</span>
    </div>` : ''}
    <div class="ai-note" data-ai-note hidden><p>✨ <strong>AI draft</strong> — check every rating and the feedback wording before you save. Nothing has been saved yet.</p></div>
    <div class="rubric">${rubricRows}</div>
    <label class="field"><span>Feedback for the student</span>
      <textarea class="mark-feedback" rows="4" placeholder="What worked, and one specific way to level up…">${esc(existingFb)}</textarea>
    </label>
    <div class="fb-chips" data-chips aria-label="Reusable feedback chips">${chipsHTML(loadChips())}</div>
    ${actionsHTML}`;
  return { html, canAiDraft };
}

/* Wire a marking form inside `root`: rating buttons, AI draft, feedback chips and Save. */
function wireMarkingForm(root, { studentId, task, profile, onSaved }) {
  root.querySelectorAll('.rubric-btns').forEach(group => {
    group.addEventListener('click', (e) => {
      const btn = e.target.closest('.rate-btn');
      if (!btn) return;
      group.querySelectorAll('.rate-btn').forEach(b => b.classList.remove('selected'));
      btn.classList.add('selected');
    });
  });

  const ta = root.querySelector('.mark-feedback');
  const chipBar = root.querySelector('[data-chips]');
  let chips = loadChips();
  chipBar.addEventListener('click', (e) => {
    const add = e.target.closest('[data-chip]');
    const del = e.target.closest('[data-chip-del]');
    const neu = e.target.closest('[data-chip-new]');
    if (add) {
      const text = chips[Number(add.dataset.chip)];
      ta.value = ta.value.trim() ? `${ta.value.trimEnd()} ${text}` : text;
      ta.focus();
    } else if (del) {
      chips.splice(Number(del.dataset.chipDel), 1);
      saveChips(chips);
      chipBar.innerHTML = chipsHTML(chips);
    } else if (neu) {
      const picked = ta.value.substring(ta.selectionStart, ta.selectionEnd).trim() || ta.value.trim();
      if (!picked) { toast('Type or select some feedback first, then save it as a chip.', 'info'); return; }
      if (!chips.includes(picked)) { chips.push(picked); saveChips(chips); chipBar.innerHTML = chipsHTML(chips); toast('Chip saved.', 'success'); }
    }
  });

  const aiBtn = root.querySelector('[data-ai-btn]');
  if (aiBtn) {
    aiBtn.addEventListener('click', async () => {
      aiBtn.disabled = true;
      const origLabel = aiBtn.textContent;
      aiBtn.textContent = '✨ Thinking…';
      try {
        const draft = await api.aiDraftMark(studentId, task.id);
        if (!draft.ok) { toast(draft.message || 'AI draft unavailable — mark manually.', 'error'); return; }
        root.querySelectorAll('.rubric-row').forEach(row => {
          const cid = row.dataset.crit;
          const rating = draft.ratings?.[cid] || '';
          row.querySelectorAll('.rate-btn').forEach(b => b.classList.remove('selected'));
          const match = [...row.querySelectorAll('.rate-btn')].find(b => b.dataset.rating === rating);
          (match || row.querySelector('.rate-clear')).classList.add('selected');
        });
        ta.value = draft.feedback || '';
        root.querySelector('[data-ai-note]').hidden = false;
        toast(draft.demo ? 'Demo mode: showing a placeholder draft.' : 'AI draft ready — review before saving.', 'info');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        aiBtn.disabled = false;
        aiBtn.textContent = origLabel;
      }
    });
  }

  root.querySelector('[data-save-marks]').addEventListener('click', async () => {
    const ratings = {};
    root.querySelectorAll('.rubric-row').forEach(row => {
      const sel = row.querySelector('.rate-btn.selected');
      ratings[row.dataset.crit] = sel?.dataset.rating || '';
    });
    try {
      await api.saveMarks(studentId, task.id, ratings, ta.value.trim());
      invalidate({ state: true });
      toast(`Saved marks for ${profile?.display_name}.`, 'success');
      onSaved();
    } catch (err) { toast(err.message, 'error'); }
  });
}

export function openMarkingModal(cur, data, studentId, task, onSaved = markingView) {
  const profile = data.profiles.find(p => p.id === studentId);
  const form = markingFormHTML(cur, data, studentId, task, `<div class="quiz-actions">
      <button class="btn btn-primary" data-save-marks>💾 Save marks</button>
      <button class="btn btn-ghost" data-close="1">Cancel</button>
    </div>`);
  const modal = openModal(`
    <h2>Mark: ${esc(profile?.display_name || '?')} — ${esc(task.code)}</h2>
    <p class="unit-counts">${esc(task.title)}</p>
    ${form.html}`);
  wireMarkingForm(modal.el, { studentId, task, profile, onSaved: () => { modal.close(); onSaved(); } });
}

/* ---------- tasks: per-task submission roster ---------- */
export async function tasksView() {
  render(spinner());
  const scope = getScope();
  const [curAll, data, classesData] = await Promise.all([
    getCurriculum(), api.getClassData(scope.classId || null), api.getClasses(),
  ]);
  const cur = filterCurByProgram(curAll, scope.programId);
  const nStudents = data.profiles.length || 1;

  const unitBlocks = cur.units.map(u => {
    const tasks = cur.tasks.filter(t => t.unit_id === u.id);
    return `
    <h3 class="editor-unit-head">Unit ${u.number}: ${esc(u.title)}</h3>
    <div class="task-rows">
      ${tasks.map(t => {
        let submitted = 0, marked = 0;
        for (const p of data.profiles) {
          const status = taskStatus(t, studentState(data, p.id));
          if (status === 'submitted' || status === 'marked') submitted++;
          if (status === 'marked') marked++;
        }
        const overdue = t.due_date && t.due_date < localDateStr(new Date().toISOString()) && marked < nStudents;
        return `
        <a class="task-row" href="#/teach/tasks/${encodeURIComponent(t.id)}">
          <div class="task-row-num">${t.type === 'quiz' ? '⚡' : esc(t.code)}</div>
          <div class="task-row-main">
            <h3>${esc(t.title)}</h3>
            <div class="task-row-badges">${t.criteria.map(c => badge(criterionLabel(cur, c), courseBadgeClass(c))).join(' ')}
              ${t.due_date ? `<span class="chip ${overdue ? 'chip-submitted' : 'chip-idle'}">Due ${fmtDateOnly(t.due_date)}</span>` : ''}</div>
          </div>
          <div class="task-row-side">
            <span class="chip chip-idle">${submitted}/${data.profiles.length} submitted</span>
            <span class="chip chip-marked">${marked}/${data.profiles.length} marked</span>
          </div>
        </a>`;
      }).join('')}
    </div>`;
  }).join('');

  render(`
${teacherHeader('Tasks', 'Click any task to see every student\'s submission and mark for it.', scopeBar(classesData))}
<section class="section section--sm">
  <div class="container container--wide">
    ${unitBlocks}
  </div>
</section>`, { title: 'Tasks' });
  wireScopeBar();
}

export async function taskDetailView({ id }) {
  render(spinner());
  const classesData = await api.getClasses();
  const [cur, data] = await Promise.all([getCurriculum(), api.getClassData(scopedClassId(classesData))]);
  const task = cur.tasks.find(t => t.id === id);
  if (!task) { render('<section class="section"><div class="container"><h1>Task not found</h1></div></section>'); return; }
  const today = localDateStr(new Date().toISOString());

  const rows = data.profiles.map(p => {
    const st = studentState(data, p.id);
    const status = taskStatus(task, st);
    const subs = st.submissions.filter(s => s.task_id === task.id).sort((a, b) => a.created_at.localeCompare(b.created_at));
    const latestSub = subs[subs.length - 1];
    const marks = st.marks.filter(m => m.task_id === task.id);
    const attempts = st.attempts.filter(a => a.task_id === task.id);

    let timing = '—';
    if (task.due_date) {
      if (latestSub) {
        timing = localDateStr(latestSub.created_at) > task.due_date
          ? `<span class="chip chip-submitted" title="Due ${esc(fmtDateOnly(task.due_date))}">⚠ Late</span>`
          : `<span class="chip chip-marked">On time</span>`;
      } else if (task.due_date < today && status !== 'marked') {
        timing = `<span class="chip chip-submitted">⚠ Overdue</span>`;
      }
    }

    const resultCell = task.type === 'quiz'
      ? (attempts.length
          ? `${Math.round(Math.max(...attempts.map(a => a.max_score > 0 ? a.score / a.max_score * 100 : 0)))}% (${attempts.length} attempt${attempts.length === 1 ? '' : 's'})`
          : '—')
      : (marks.map(m => `<span class="rating-chip rating-${esc(m.rating)}">${esc(criterionLabel(cur, m.criterion_id))}: <b>${esc(m.rating)}</b></span>`).join(' ') || '—');

    return `
    <tr>
      <td><a href="#/teach/students/${encodeURIComponent(p.id)}" style="color:inherit;">${avatarHTML(p, 'avatar--sm')} <strong>${esc(p.display_name)}</strong></a></td>
      <td>${statusChip(status, { unmarked: isUnmarkedTask(task) })}</td>
      <td>${latestSub ? fmtDate(latestSub.created_at) : '—'}</td>
      <td>${timing}</td>
      <td>${resultCell}</td>
      <td>${task.type !== 'quiz' && latestSub && !isUnmarkedTask(task) ? `<button class="btn btn-primary btn-sm" data-mark="${esc(p.id)}">Mark →</button>` : ''}
        ${formDef(task) ? `<button class="btn btn-secondary btn-sm" data-answers="${esc(p.id)}">Answers</button>` : ''}</td>
    </tr>`;
  }).join('');

  render(`
${teacherHeader(`${task.code} ${task.title}`, `${task.overview || ''}${task.due_date ? ` · Due ${fmtDateOnly(task.due_date)}` : ''}`, scopeBar(classesData))}
<section class="section section--sm">
  <div class="container container--wide">
    <div class="meta-row" style="margin-bottom:1rem;"><a class="btn btn-secondary btn-sm" href="#/teach/tasks">← All tasks</a>
      <a class="btn btn-secondary btn-sm" href="#/task/${encodeURIComponent(task.id)}">👁 Preview as student</a></div>
    ${task.published === false ? '<div class="warning-box" style="margin-bottom:1rem;"><p><strong>Hidden from students.</strong> This task is retired or unpublished, so students cannot see or open it. Any existing submissions and marks are kept.</p></div>' : ''}
    <div class="marking-wrap"><table class="data-table">
      <thead><tr><th>Student</th><th>Status</th><th>Submitted</th><th>Timing</th><th>${task.type === 'quiz' ? 'Best score' : 'Ratings'}</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
  </div>
</section>`, { title: task.code });

  wireScopeBar();
  document.querySelectorAll('[data-mark]').forEach(b => b.addEventListener('click', () => {
    openMarkingModal(cur, data, b.dataset.mark, task, () => taskDetailView({ id }));
  }));
  document.querySelectorAll('[data-answers]').forEach(b => b.addEventListener('click', () => {
    openAnswersModal(cur, data, b.dataset.answers, task);
  }));
}

/* ---------- quiz item analysis ---------- */
export async function analysisView() {
  render(spinner('Crunching quiz data…'));
  const classesData = await api.getClasses();
  const [cur, data] = await Promise.all([getCurriculum(), api.getClassData(scopedClassId(classesData))]);
  const quizzes = cur.tasks.filter(t => t.type === 'quiz');

  const blocks = quizzes.map(quiz => {
    const attempts = data.attempts.filter(a => a.task_id === quiz.id);
    if (!attempts.length) {
      return `<div class="card" style="margin-bottom:1.5rem;">
        <h3>⚡ ${esc(quiz.code)} ${esc(quiz.title)}</h3><p><em>No attempts yet.</em></p></div>`;
    }
    const avg = attempts.reduce((s, a) => s + (a.max_score > 0 ? a.score / a.max_score : 0), 0) / attempts.length;
    const qStats = quiz.questions.map(q => {
      let n = 0, fracSum = 0;
      for (const a of attempts) {
        const d = (a.responses || []).find(r => r.question_id === q.id);
        if (d) { n++; fracSum += d.points > 0 ? d.awarded / d.points : 0; }
      }
      const pct = n ? Math.round((fracSum / n) * 100) : null;
      return { q, n, pct };
    });
    return `
    <div class="card" style="margin-bottom:1.5rem;">
      <div class="analysis-head">
        <h3>⚡ ${esc(quiz.code)} ${esc(quiz.title)}</h3>
        <span>${attempts.length} attempt${attempts.length === 1 ? '' : 's'} · class average <strong>${Math.round(avg * 100)}%</strong></span>
      </div>
      <div class="marking-wrap"><table class="data-table">
        <thead><tr><th>#</th><th>Question</th><th>Type</th><th>Answered</th><th>Avg correct</th><th></th></tr></thead>
        <tbody>
          ${qStats.map(({ q, n, pct }, i) => `
            <tr>
              <td>Q${i + 1}</td>
              <td>${esc(q.prompt.length > 90 ? q.prompt.slice(0, 90) + '…' : q.prompt)}</td>
              <td><span class="chip chip-idle">${esc(q.qtype)}</span></td>
              <td>${n}</td>
              <td>${pct === null ? '—' : pct + '%'}</td>
              <td>${pct !== null && pct < 50 ? '<span class="chip chip-submitted">⚠ reteach</span>' : ''}</td>
            </tr>`).join('')}
        </tbody>
      </table></div>
    </div>`;
  }).join('');

  render(`
${teacherHeader('Quiz Item Analysis', 'Which questions the class gets wrong — your reteaching radar.', scopeBar(classesData))}
<section class="section section--sm">
  <div class="container container--wide">
    ${blocks || '<p>No quizzes defined.</p>'}
  </div>
</section>`, { title: 'Item Analysis' });

  wireScopeBar();
}

/* ---------- students ---------- */
export async function studentsView() {
  render(spinner());
  const [allStudents, classesData] = await Promise.all([api.listStudents(), api.getClasses()]);
  const classId = scopedClassId(classesData);
  const classes = classesData.classes;
  const classOf = id => classes.find(c => c.roster.includes(id));
  const enrolments = classes.flatMap(c => c.roster.map(student_id => ({ student_id, class_id: c.id })));
  const hidden = classId ? new Set() : testOnlyStudentIds(classes, enrolments);
  const students = classId ? allStudents.filter(s => classes.find(c => c.id === classId).roster.includes(s.id))
    : allStudents.filter(s => !hidden.has(s.id));
  const unassigned = classes.length ? allStudents.filter(s => !classOf(s.id)).length : 0;
  render(`
${teacherHeader('Students', `${students.length} shown${classId ? '' : ' (all classes)'}${hidden.size ? ` · ${hidden.size} test account${hidden.size === 1 ? '' : 's'} hidden — pick the test class in “Viewing” to see ${hidden.size === 1 ? 'it' : 'them'}` : ''}. Deactivating blocks sign-in and hides the student from the class overview.${unassigned ? ` <strong>${unassigned} student${unassigned === 1 ? ' isn\'t' : 's aren\'t'} in a class yet</strong> — pick one below.` : ''}`, scopeBar(classesData))}
<section class="section section--sm">
  <div class="container">
    <div class="marking-wrap"><table class="data-table">
      <thead><tr><th>Name</th><th>Email</th>${classes.length ? '<th>Class</th>' : ''}<th>Status</th><th></th></tr></thead>
      <tbody>
        ${students.map(s => `
          <tr class="${s.active === false ? 'row-inactive' : ''}">
            <td><a href="#/teach/students/${encodeURIComponent(s.id)}" style="color:inherit; text-decoration:none;">${avatarHTML(s, 'avatar--sm')} <strong>${esc(s.display_name)}</strong></a></td>
            <td>${esc(s.email || '—')}</td>
            ${classes.length ? `<td><select class="scope-select" data-move="${esc(s.id)}" aria-label="Class for ${esc(s.display_name)}">
              <option value="">— none —</option>
              ${classes.map(c => `<option value="${esc(c.id)}" ${classOf(s.id)?.id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
            </select></td>` : ''}
            <td>${s.active === false ? '<span class="chip chip-idle">Inactive</span>' : '<span class="chip chip-marked">Active</span>'}</td>
            <td><button class="btn btn-secondary btn-sm" data-toggle="${esc(s.id)}" data-active="${s.active !== false}">
              ${s.active === false ? 'Reactivate' : 'Deactivate'}</button></td>
          </tr>`).join('') || `<tr><td colspan="5"><em>No students here yet — share a class join code (Settings → Classes).</em></td></tr>`}
      </tbody>
    </table></div>
    <div class="card" id="pairs-card" style="margin-top:1.5rem;"></div>
    <p class="unit-counts" style="margin-top:0.75rem;">Moving a student to another class keeps all their marks and submissions. Password resets: in live mode use Supabase Dashboard → Authentication → Users → “Send password recovery”. Student emails are only visible to you.</p>
  </div>
</section>`, { title: 'Students' });

  wireScopeBar();
  wirePairs(document.getElementById('pairs-card'), classId, students.filter(x => x.active !== false));
  document.querySelectorAll('[data-move]').forEach(sel => sel.addEventListener('change', async () => {
    try {
      await api.moveStudent(sel.dataset.move, sel.value);
      toast('Class updated.', 'success');
      studentsView();
    } catch (err) { toast(err.message, 'error'); }
  }));
  document.querySelectorAll('[data-toggle]').forEach(b => b.addEventListener('click', async () => {
    try {
      await api.setStudentActive(b.dataset.toggle, b.dataset.active !== 'true');
      toast('Updated.', 'success');
      studentsView();
    } catch (err) { toast(err.message, 'error'); }
  }));
}

/* ---------- developer–tester pairs (Unit 5 forms) ----------
   Every student builds their own game and tests one partner's game. A pair is
   two assignments (A tests B, B tests A); an odd class gets one 3-way cycle. */
function autoPair(ids) {
  const a = [...ids];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  const out = new Map();   // developer -> tester
  if (a.length < 2) return out;
  const cycle = a.length % 2 === 1 ? a.splice(a.length - 3, 3) : [];
  for (let i = 0; i < a.length; i += 2) { out.set(a[i], a[i + 1]); out.set(a[i + 1], a[i]); }
  cycle.forEach((id, i) => out.set(id, cycle[(i + 1) % 3]));
  return out;
}

async function wirePairs(card, classId, roster) {
  if (!card) return;
  if (!classId) {
    card.innerHTML = `<h3>🤝 Developer–tester pairs</h3><p class="unit-counts">Choose a class in the “Viewing” box above to set up its pairs.</p>`;
    return;
  }
  let saved;
  try { saved = await api.getTesterAssignments(classId); } catch { saved = null; }
  if (saved === null) {
    card.innerHTML = `<h3>🤝 Developer–tester pairs</h3><div class="warning-box"><p>Pairs aren't set up in the database yet. Run <code>supabase/2027-task-restructure.sql</code> in the Supabase SQL Editor, then reload.</p></div>`;
    return;
  }
  const pairs = new Map(saved.map(a => [a.developer_id, a.tester_id]));
  const nameOf = id => roster.find(r => r.id === id)?.display_name || '?';

  const paint = () => {
    const testers = [...pairs.values()];
    const dupes = testers.filter((t, i) => testers.indexOf(t) !== i);
    const testing = new Map([...pairs].map(([dev, tester]) => [tester, dev]));
    const missing = roster.filter(r => !pairs.has(r.id)).length;
    card.innerHTML = `
      <h3>🤝 Developer–tester pairs</h3>
      <p class="unit-counts">Each student builds their own game and tests one partner's game: reciprocal pairs, with one 3-way rotation if the class is odd. Students need this set before they can use the Unit 5 forms.</p>
      <div class="meta-row">
        <button class="btn btn-secondary btn-sm" id="pairs-auto">🎲 Auto-pair randomly</button>
        <button class="btn btn-ghost btn-sm" id="pairs-clear">Clear</button>
        <button class="btn btn-primary btn-sm" id="pairs-save">💾 Save pairs</button>
        <span class="unit-counts">${roster.length - missing} of ${roster.length} students have a tester${dupes.length ? ' · <strong>two students share a tester</strong>' : ''}</span>
      </div>
      <div class="marking-wrap"><table class="data-table">
        <thead><tr><th>Student</th><th>Their tester (tests their game)</th><th>Tests the game of</th></tr></thead>
        <tbody>${roster.map(r => `
          <tr><td><strong>${esc(r.display_name)}</strong></td>
            <td><select class="scope-select" data-pair="${esc(r.id)}" aria-label="Tester for ${esc(r.display_name)}">
              <option value="">— none —</option>
              ${roster.filter(o => o.id !== r.id).map(o => `<option value="${esc(o.id)}" ${pairs.get(r.id) === o.id ? 'selected' : ''}>${esc(o.display_name)}</option>`).join('')}
            </select></td>
            <td>${testing.has(r.id) ? esc(nameOf(testing.get(r.id))) : '—'}</td></tr>`).join('') || '<tr><td colspan="3"><em>No students in this class yet.</em></td></tr>'}
        </tbody>
      </table></div>`;
    card.querySelectorAll('[data-pair]').forEach(sel => sel.addEventListener('change', () => {
      if (sel.value) pairs.set(sel.dataset.pair, sel.value); else pairs.delete(sel.dataset.pair);
      paint();
    }));
    card.querySelector('#pairs-auto').addEventListener('click', () => {
      pairs.clear(); autoPair(roster.map(r => r.id)).forEach((t, d) => pairs.set(d, t)); paint();
    });
    card.querySelector('#pairs-clear').addEventListener('click', () => { pairs.clear(); paint(); });
    card.querySelector('#pairs-save').addEventListener('click', async () => {
      try {
        await api.saveTesterAssignments(classId, [...pairs].map(([developer_id, tester_id]) => ({ developer_id, tester_id })));
        toast('Pairs saved.', 'success');
      } catch (err) { toast(err.message, 'error'); }
    });
  };
  paint();
}

export async function studentDetailView({ id }) {
  render(spinner());
  const [cur, data, att] = await Promise.all([
    getCurriculum(), api.getClassData(), api.attGetAll().catch(() => ({ ready: false, records: [] })),
  ]);
  const profile = data.profiles.find(p => p.id === id);
  if (!profile) { render('<section class="section"><div class="container"><h1>Student not found</h1></div></section>'); return; }
  const st = studentState(data, id);
  const attYear = String(new Date().getFullYear());
  const attSum = att.ready ? attSummarise(att.records.filter(r => r.student_id === id && r.day.startsWith(attYear))) : null;
  const attLine = attSum && (attSum.P + attSum.A + attSum.E) > 0
    ? `<span class="unit-counts">Attendance ${attYear}: ${attPctChip(attSum.pct)} · ${attSum.P}P · ${attSum.A}A · ${attSum.E}E${attSum.lateCount ? ` · late ${attSum.lateCount}× (${attSum.lateMin} min)` : ''}${attSum.earlyCount ? ` · left early ${attSum.earlyCount}× (${attSum.earlyMin} min)` : ''}${attSum.calledHome ? ` · called home ${attSum.calledHome}×` : ''}</span>`
    : '';
  const today = localDateStr(new Date().toISOString());

  // Retired (hidden) tasks only appear if this student has work or marks on them.
  const shownTasks = cur.tasks.filter(t => t.published !== false
    || st.submissions.some(s => s.task_id === t.id) || st.marks.some(m => m.task_id === t.id));
  const rows = shownTasks.map(t => {
    const status = taskStatus(t, st);
    const subs = st.submissions.filter(s => s.task_id === t.id).sort((a, b) => a.created_at.localeCompare(b.created_at));
    const latestSub = subs[subs.length - 1];
    const marks = st.marks.filter(m => m.task_id === t.id);
    const attempts = st.attempts.filter(a => a.task_id === t.id);
    const outstanding = status === 'not_started' || status === 'in_progress';

    let timing = '—';
    if (t.due_date) {
      if (latestSub) {
        timing = localDateStr(latestSub.created_at) > t.due_date
          ? `<span class="chip chip-submitted" title="Due ${esc(fmtDateOnly(t.due_date))}">⚠ Late</span>`
          : `<span class="chip chip-marked">On time</span>`;
      } else if (t.due_date < today && status !== 'marked') {
        timing = `<span class="chip chip-submitted">⚠ Overdue (due ${esc(fmtDateOnly(t.due_date))})</span>`;
      }
    }

    const resultCell = t.type === 'quiz'
      ? (attempts.length
          ? `${Math.round(Math.max(...attempts.map(a => a.max_score > 0 ? a.score / a.max_score * 100 : 0)))}% (${attempts.length} attempt${attempts.length === 1 ? '' : 's'})`
          : '—')
      : (marks.map(m => `<span class="rating-chip rating-${esc(m.rating)}">${esc(criterionLabel(cur, m.criterion_id))}: <b>${esc(m.rating)}</b></span>`).join(' ') || '—');

    return `
    <tr data-outstanding="${outstanding}">
      <td><a href="#/teach/tasks/${encodeURIComponent(t.id)}" style="color:inherit;">${t.type === 'quiz' ? '⚡' : esc(t.code)} ${esc(t.title)}</a></td>
      <td>${statusChip(status, { unmarked: isUnmarkedTask(t) })}</td>
      <td>${latestSub ? fmtDate(latestSub.created_at) : '—'}</td>
      <td>${timing}</td>
      <td>${resultCell}</td>
      <td>${t.type !== 'quiz' && latestSub && !isUnmarkedTask(t) ? `<button class="btn btn-secondary btn-sm" data-mark="${esc(t.id)}">Mark →</button>` : ''}
        ${formDef(t) ? `<button class="btn btn-secondary btn-sm" data-answers="${esc(t.id)}">Answers</button>` : ''}</td>
    </tr>`;
  }).join('');

  /* By criterion: criteria down the side, the tasks that assess them across
     (like the per-student sheet in the Excel markbook), plus the best rating so far. */
  const best = bestRatingsFor(cur, st.marks);
  const ratingChip = r => `<span class="rating-chip rating-${esc(r)}"><b>${esc(r)}</b></span>`;
  const critHtml = cur.courses.map(course => {
    const crits = cur.criteria.filter(c => c.course_id === course.id).sort((a, b) => a.number - b.number);
    const critIds = crits.map(c => c.id);
    const tasks = cur.tasks.filter(t => t.type === 'submission' && t.published !== false && t.criteria.some(c => critIds.includes(c)));
    if (!crits.length || !tasks.length) return '';
    const pa = provisionalAward(cur, course.id, st.marks);
    const body = crits.map(c => {
      const cells = tasks.map(t => {
        if (!t.criteria.includes(c.id)) return '<td class="crit-na">·</td>';
        const m = st.marks.find(x => x.task_id === t.id && x.criterion_id === c.id);
        return m ? `<td title="${esc(t.code + ' ' + t.title)}">${ratingChip(m.rating)}</td>`
                 : `<td class="crit-x" title="${esc(t.code + ' ' + t.title)} — assessed, not marked yet">x</td>`;
      }).join('');
      const nMarks = st.marks.filter(x => x.criterion_id === c.id).length;
      return `<tr>
        <td><strong>${esc(criterionLabel(cur, c.id))}</strong><small style="display:block;color:var(--text-dim);">${esc(c.title)}</small></td>
        ${cells}
        <td class="crit-best">${best[c.id] ? ratingChip(best[c.id]) : '—'}<small style="display:block;color:var(--text-dim);">${nMarks} mark${nMarks === 1 ? '' : 's'}</small></td>
      </tr>`;
    }).join('');
    return `
    <h3 style="margin:1.5rem 0 0.5rem;">${esc(course.id)} — ${esc(course.title)}
      <span class="award-chip award-${esc(pa.award)}" title="Provisional award from best ratings so far">${esc(pa.award)}</span></h3>
    <div class="marking-wrap"><table class="data-table crit-table">
      <thead><tr><th>Criterion</th>${tasks.map(t => `<th><a href="#/teach/tasks/${encodeURIComponent(t.id)}" title="${esc(t.title)}" style="color:inherit;">${esc(t.code)}</a></th>`).join('')}<th>Best so far</th></tr></thead>
      <tbody>${body}</tbody>
    </table></div>`;
  }).join('');

  const liveTasks = cur.tasks.filter(t => t.published !== false);
  const done = liveTasks.filter(t => ['submitted', 'marked'].includes(taskStatus(t, st))).length;

  render(`
${teacherHeader(profile.display_name, `${done} / ${liveTasks.length} tasks &amp; quizzes done${profile.active === false ? ' · <span class="chip chip-idle">Inactive</span>' : ''}`)}
<section class="section section--sm">
  <div class="container container--wide">
    <div class="meta-row" style="margin-bottom:1rem;">
      <a class="btn btn-secondary btn-sm" href="#/teach/students">← All students</a>
      <button class="btn btn-primary btn-sm" id="tab-task">By task</button>
      <button class="btn btn-secondary btn-sm" id="tab-crit">By criterion</button>
      <button class="btn btn-secondary btn-sm" id="toggle-outstanding">Show outstanding only</button>
      ${attLine}
    </div>
    <div id="view-task">
      <div class="marking-wrap"><table class="data-table" id="student-task-table">
        <thead><tr><th>Task</th><th>Status</th><th>Submitted</th><th>Timing</th><th>Result</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </div>
    <div id="view-crit" hidden>
      <p class="unit-counts">Every mark this student has for each criterion, task by task. <strong>x</strong> = the task assesses it but there's no mark yet; <strong>·</strong> = the task doesn't assess it. “Best so far” is the highest rating across tasks — a guide, your overall judgement is still yours.</p>
      ${critHtml || '<p><em>No criteria data.</em></p>'}
    </div>
  </div>
</section>`, { title: profile.display_name });

  const showTab = (which) => {
    document.getElementById('view-task').hidden = which !== 'task';
    document.getElementById('view-crit').hidden = which !== 'crit';
    document.getElementById('toggle-outstanding').hidden = which !== 'task';
    for (const [id, key] of [['tab-task', 'task'], ['tab-crit', 'crit']]) {
      const b = document.getElementById(id);
      b.classList.toggle('btn-primary', which === key);
      b.classList.toggle('btn-secondary', which !== key);
    }
  };
  document.getElementById('tab-task').addEventListener('click', () => showTab('task'));
  document.getElementById('tab-crit').addEventListener('click', () => showTab('crit'));

  let outstandingOnly = false;
  const toggleBtn = document.getElementById('toggle-outstanding');
  toggleBtn.addEventListener('click', () => {
    outstandingOnly = !outstandingOnly;
    toggleBtn.textContent = outstandingOnly ? 'Show all tasks' : 'Show outstanding only';
    document.querySelectorAll('#student-task-table tbody tr').forEach(row => {
      row.hidden = outstandingOnly && row.dataset.outstanding !== 'true';
    });
  });

  document.querySelectorAll('[data-mark]').forEach(b => b.addEventListener('click', () => {
    const task = cur.tasks.find(t => t.id === b.dataset.mark);
    openMarkingModal(cur, data, id, task, () => studentDetailView({ id }));
  }));
  document.querySelectorAll('[data-answers]').forEach(b => b.addEventListener('click', () => {
    openAnswersModal(cur, data, id, cur.tasks.find(t => t.id === b.dataset.answers));
  }));
}

/* ---------- settings + export ---------- */
export async function settingsView() {
  render(spinner());
  const scope = getScope();
  const [curAll, data, settings, classesData] = await Promise.all([
    getCurriculum(), api.getClassData(scope.classId || null), api.getSettings(), api.getClasses(),
  ]);
  const cur = filterCurByProgram(curAll, scope.programId);
  const hasClasses = classesData.classes.length > 0;

  render(`
${teacherHeader('Settings & Export', 'CSV exports respect the program/class filter below.', scopeBar(classesData))}
<section class="section section--sm">
  <div class="container">
    <div class="grid grid-2" style="align-items:start;">
      <div class="card">
        <h3>🎟 ${hasClasses ? 'Teacher account' : 'Class enrolment'}</h3>
        <form id="settings-form">
          ${hasClasses ? '<p class="unit-counts">Student join codes now belong to each class — see <strong>Classes &amp; join codes</strong> below.</p>' : `<label class="field"><span>Join code (students need this to sign up)</span>
            <input type="text" name="join_code" value="${esc(settings.join_code || '')}" required>
          </label>`}
          <label class="field"><span>Teacher email (auto-promoted to teacher at signup)</span>
            <input type="email" name="teacher_email" value="${esc(settings.teacher_email || '')}">
          </label>
          <button class="btn btn-primary" type="submit">Save settings</button>
        </form>
      </div>
      <div class="card">
        <h3>📦 Curriculum</h3>
        <p>Push the bundled curriculum (courses, criteria, elements, units, ${cur.tasks.length}+ tasks &amp; quizzes) into the ${IS_DEMO ? 'demo store' : 'database'}. Safe to re-run — existing rows are updated, and your students' work is untouched.</p>
        <button class="btn btn-secondary" id="import-btn">⬆ Import / update curriculum</button>
        <p id="import-status" class="unit-counts" style="margin-top:0.5rem;"></p>
        ${IS_DEMO ? `<hr style="border-color:var(--border); margin:1rem 0;">
        <p>Demo data got messy? Reset everything back to the sample state.</p>
        <button class="btn btn-secondary" id="reset-demo">↻ Reset demo data</button>` : ''}
      </div>
    </div>
    <div class="card" style="margin-top:1.5rem;" id="classes-card">
      <h3>🏫 Classes &amp; join codes</h3>
      ${classesData.ready === false ? `<div class="warning-box"><p><strong>Classes aren't set up in the database yet.</strong> One-off steps in Supabase → SQL Editor: first run <code>supabase/gen2-migration.sql</code>, then <code>supabase/2027-classes-setup.sql</code> (both from the repo), then reload this page.</p></div>` : `
      <p class="unit-counts">One class per teaching line (e.g. Line 1 and Line 3). Give each class its own join code: students who sign up with it are put in that class automatically. Use the "Viewing" filter at the top of any Teach page to see just one class, and the Students page to move someone between classes. Turning a class off stops its code working for new sign-ups; existing students and their work are kept. <strong>Practice accounts:</strong> a class with the word “Test” in its name (e.g. “Test class”) is a test class — its students are left out of “All classes” views, totals and exports. Pick it in “Viewing” to use it.</p>
      <div class="marking-wrap"><table class="data-table">
        <thead><tr><th>Class name</th><th>Join code</th><th>Students</th><th>Open to sign-ups</th><th></th></tr></thead>
        <tbody>
          ${classesData.classes.map(c => `
            <tr data-class="${esc(c.id)}">
              <td><input type="text" data-f="name" value="${esc(c.name)}" aria-label="Class name">${isTestClass(c) ? ' <span class="chip chip-idle">test class</span>' : ''}</td>
              <td><input type="text" data-f="join_code" value="${esc(c.join_code)}" aria-label="Join code" autocapitalize="characters"></td>
              <td>${c.roster.length}</td>
              <td><input type="checkbox" data-f="active" ${c.active !== false ? 'checked' : ''} aria-label="Open to sign-ups"></td>
              <td><button class="btn btn-secondary btn-sm" data-save-class="${esc(c.id)}">Save</button></td>
            </tr>`).join('') || '<tr><td colspan="5"><em>No classes yet — add one below.</em></td></tr>'}
        </tbody>
      </table></div>
      <form id="add-class-form" class="meta-row" style="margin-top:1rem; align-items:flex-end;">
        <label class="field" style="margin:0;"><span>New class name</span><input type="text" name="name" placeholder="e.g. GMD Line 3 2027" required></label>
        <label class="field" style="margin:0;"><span>Join code</span><input type="text" name="join_code" placeholder="e.g. GMD-L3-2027" required autocapitalize="characters"></label>
        <button class="btn btn-primary" type="submit">＋ Add class</button>
      </form>`}
    </div>
    <div class="card" style="margin-top:1.5rem;">
      <h3>📤 CSV export (for your markbook)</h3>
      <div class="meta-row">
        <button class="btn btn-primary" id="csv-results">Results by student &amp; task</button>
        <button class="btn btn-secondary" id="csv-marks">Criterion marks (long format)</button>
        <button class="btn btn-secondary" id="csv-quiz">Quiz attempts</button>
      </div>
    </div>
    <div class="card" style="margin-top:1.5rem;">
      <h3>📥 Excel markbook sync</h3>
      <p class="unit-counts">Fills marks and submission dates into your real Excel markbook — only into cells that are currently empty, "x" or "NS". Anything you've already typed in is left alone; if the site and your markbook disagree on a mark, it's reported below, not overwritten. This edits a copy — you choose whether to save it over the original. <strong>The first time you try this, run it against a copy of your file, not the live one</strong>, and check the result opens cleanly before trusting it.</p>
      <label class="field"><span>Your markbook file (.xlsx)</span><input type="file" id="markbook-file" accept=".xlsx"></label>
      <button class="btn btn-secondary" id="markbook-analyse" disabled>Analyse file</button>
      <div id="markbook-result" style="margin-top:1rem;"></div>
    </div>
  </div>
</section>`, { title: 'Settings' });

  wireScopeBar();

  document.getElementById('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const patch = { teacher_email: f.teacher_email.value.trim() || null };
      if (f.join_code) patch.join_code = f.join_code.value.trim();
      await api.saveSettings(patch);
      toast('Settings saved.', 'success');
    } catch (err) { toast(err.message, 'error'); }
  });

  document.querySelectorAll('[data-save-class]').forEach(b => b.addEventListener('click', async () => {
    const tr = b.closest('tr');
    const old = classesData.classes.find(c => c.id === b.dataset.saveClass);
    try {
      await api.saveClass({
        id: old.id, program_id: old.program_id,
        name: tr.querySelector('[data-f=name]').value,
        join_code: tr.querySelector('[data-f=join_code]').value,
        active: tr.querySelector('[data-f=active]').checked,
      });
      toast('Class saved.', 'success');
      settingsView();
    } catch (err) { toast(err.message, 'error'); }
  }));

  document.getElementById('add-class-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const slug = f.name.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'class';
    let id = `gmd-${slug}`, n = 2;
    while (classesData.classes.some(c => c.id === id)) id = `gmd-${slug}-${n++}`;
    try {
      await api.saveClass({ id, isNew: true, program_id: 'GMD', name: f.name.value, join_code: f.join_code.value, active: true });
      toast('Class added.', 'success');
      settingsView();
    } catch (err) { toast(err.message, 'error'); }
  });

  document.getElementById('import-btn').addEventListener('click', async () => {
    const statusEl = document.getElementById('import-status');
    try {
      await api.importCurriculum((msg) => { statusEl.textContent = msg; });
      invalidate({ curriculum: true });
      statusEl.textContent = '✅ Curriculum imported.';
      toast('Curriculum imported.', 'success');
    } catch (err) {
      statusEl.textContent = '❌ ' + err.message;
      toast(err.message, 'error');
    }
  });

  document.getElementById('reset-demo')?.addEventListener('click', () => {
    if (!confirm('Reset ALL demo data (accounts, submissions, marks) back to the sample state?')) return;
    api.resetDemo();
    invalidate({ curriculum: true, state: true });
    toast('Demo data reset.', 'success');
    navigate('/');
  });

  const studentName = id => data.profiles.find(p => p.id === id)?.display_name || id;

  document.getElementById('csv-results').addEventListener('click', () => {
    const rows = [['Student', 'Task code', 'Task title', 'Type', 'Status', 'Best quiz %', 'Ratings', 'Feedback']];
    for (const p of data.profiles) {
      const st = studentState(data, p.id);
      for (const t of cur.tasks) {
        const status = taskStatus(t, st);
        let bestPct = '';
        if (t.type === 'quiz') {
          const atts = st.attempts.filter(a => a.task_id === t.id);
          if (atts.length) bestPct = Math.round(Math.max(...atts.map(a => a.max_score > 0 ? a.score / a.max_score * 100 : 0)));
        }
        const ratings = st.marks.filter(m => m.task_id === t.id)
          .map(m => `${criterionLabel(cur, m.criterion_id)}=${m.rating}`).join('; ');
        const fb = st.feedback.find(f => f.task_id === t.id)?.feedback || '';
        rows.push([p.display_name, t.code, t.title, t.type, status, bestPct, ratings, fb]);
      }
    }
    downloadCSV('levelup-results.csv', rows);
  });

  document.getElementById('csv-marks').addEventListener('click', () => {
    const rows = [['Student', 'Course', 'Criterion', 'Task', 'Rating']];
    for (const m of data.marks) {
      const course = cur.criteria.find(c => c.id === m.criterion_id)?.course_id || '';
      rows.push([studentName(m.student_id), course, m.criterion_id, m.task_id, m.rating]);
    }
    downloadCSV('levelup-criterion-marks.csv', rows);
  });

  document.getElementById('csv-quiz').addEventListener('click', () => {
    const rows = [['Student', 'Quiz', 'Score', 'Max', 'Percent', 'When']];
    for (const a of data.attempts) {
      const t = cur.tasks.find(x => x.id === a.task_id);
      rows.push([studentName(a.student_id), t?.title || a.task_id, a.score, a.max_score,
        a.max_score > 0 ? Math.round(a.score / a.max_score * 100) : 0, a.created_at]);
    }
    downloadCSV('levelup-quiz-attempts.csv', rows);
  });

  wireMarkbookSync(cur, data);
}

/* ---------- Excel markbook sync ---------- */
function wireMarkbookSync(cur, data) {
  const fileInput = document.getElementById('markbook-file');
  const analyseBtn = document.getElementById('markbook-analyse');
  const resultEl = document.getElementById('markbook-result');
  let ctxRef = null, XLSXRef = null;

  fileInput.addEventListener('change', () => { analyseBtn.disabled = !fileInput.files.length; resultEl.innerHTML = ''; });

  analyseBtn.addEventListener('click', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    analyseBtn.disabled = true;
    resultEl.innerHTML = '<p class="unit-counts">Loading…</p>';
    try {
      const [XLSX, JSZip] = await Promise.all([loadSheetJS(), loadJSZip()]);
      const buf = await file.arrayBuffer();
      ctxRef = await loadWorkbookForSync(JSZip, buf);
      XLSXRef = XLSX;
      const sheetNames = detectStudentSheets(ctxRef);
      const guess = guessStudentMapping(data.profiles, sheetNames);
      const unmatched = data.profiles.filter(p => !guess[p.id]).length;

      resultEl.innerHTML = `
        <p class="unit-counts">Confirm which sheet tab is each student before anything is written${unmatched ? ` — ${unmatched} couldn't be auto-matched, pick them manually` : ' — all auto-matched by name'}.</p>
        <div class="marking-wrap"><table class="data-table">
          <thead><tr><th>Site student</th><th>Markbook sheet</th></tr></thead>
          <tbody>${data.profiles.map(p => `
            <tr>
              <td>${esc(p.display_name)}</td>
              <td><select data-student-map="${esc(p.id)}">
                <option value="">— none / skip —</option>
                ${sheetNames.map(s => `<option value="${esc(s)}" ${guess[p.id] === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
              </select></td>
            </tr>`).join('')}</tbody>
        </table></div>
        <button class="btn btn-primary" id="markbook-run" style="margin-top:1rem;">Fill in the markbook</button>`;

      document.getElementById('markbook-run').addEventListener('click', () => runSync(file.name));
    } catch (err) {
      resultEl.innerHTML = `<p class="form-error">${esc(err.message)}</p>`;
    } finally {
      analyseBtn.disabled = false;
    }
  });

  async function runSync(originalName) {
    const runBtn = document.getElementById('markbook-run');
    runBtn.disabled = true;
    runBtn.textContent = 'Working…';
    const studentMap = {};
    resultEl.querySelectorAll('[data-student-map]').forEach(sel => { studentMap[sel.dataset.studentMap] = sel.value || null; });

    try {
      const result = await runMarkbookSync({ XLSX: XLSXRef, ctx: ctxRef, cur, data, studentMap });
      const outName = originalName.replace(/\.xlsx$/i, '') + ' - updated.xlsx';

      resultEl.innerHTML = `
        <div class="info-box info-box--ok">
          <p>✅ Filled ${result.marksFilled} mark${result.marksFilled === 1 ? '' : 's'}, ${result.datesFilled} submission date${result.datesFilled === 1 ? '' : 's'}, and ${result.quizFilled} quiz score${result.quizFilled === 1 ? '' : 's'} (new "Quizzes" sheet). Every other cell, style and formatting rule in the file is untouched.</p>
          ${result.skippedStudents.length ? `<p>Skipped (no sheet matched): ${result.skippedStudents.map(esc).join(', ')}</p>` : ''}
        </div>
        ${result.disagreements.length ? `
        <div class="warning-box">
          <p><strong>⚠ ${result.disagreements.length} disagreement${result.disagreements.length === 1 ? '' : 's'}</strong> — left untouched, review these yourself:</p>
          <div class="marking-wrap"><table class="data-table">
            <thead><tr><th>Student</th><th>Task</th><th>Criterion</th><th>Markbook has</th><th>Site has</th></tr></thead>
            <tbody>${result.disagreements.map(d => `<tr><td>${esc(d.student)}</td><td>${esc(d.task)}</td><td>${esc(d.criterion)}</td><td>${esc(d.markbook)}</td><td>${esc(d.site)}</td></tr>`).join('')}</tbody>
          </table></div>
        </div>` : ''}
        <button class="btn btn-primary" id="markbook-download" style="margin-top:1rem;">⬇ Download "${esc(outName)}"</button>
        <p class="unit-counts" style="margin-top:0.5rem;">Check it opens cleanly before saving it over your original.</p>`;

      document.getElementById('markbook-download').addEventListener('click', () => downloadWorkbook(ctxRef, outName));
      toast('Markbook processed.', 'success');
    } catch (err) {
      resultEl.innerHTML = `<p class="form-error">${esc(err.message)}</p>`;
      toast(err.message, 'error');
    }
  }
}

/* ---------- task & quiz editor ---------- */
export async function editorListView() {
  render(spinner());
  const cur = await getCurriculum(true);
  const { gaps } = coverageMatrix(cur);

  const rows = cur.units.map(u => {
    const tasks = cur.tasks.filter(t => t.unit_id === u.id);
    return `
    <h3 class="editor-unit-head">Unit ${u.number}: ${esc(u.title)}</h3>
    <div class="task-rows">
      ${tasks.map(t => `
      <div class="task-row task-row--editor">
        <div class="task-row-num">${t.type === 'quiz' ? '⚡' : esc(t.code)}</div>
        <div class="task-row-main">
          <h3>${esc(t.title)}</h3>
          <div class="task-row-badges">${t.criteria.map(c => badge(criterionLabel(cur, c), courseBadgeClass(c))).join(' ')}</div>
        </div>
        <div class="task-row-side">
          ${t.published === false ? '<span class="chip chip-idle">Hidden</span>' : '<span class="chip chip-marked">Published</span>'}
          <a class="btn btn-secondary btn-sm" href="#/teach/editor/${encodeURIComponent(t.id)}">✏️ Edit</a>
        </div>
      </div>`).join('')}
    </div>`;
  }).join('');

  render(`
${teacherHeader('Task & Quiz Editor', 'Create, edit, hide or delete tasks. The coverage matrix updates automatically.')}
<section class="section section--sm">
  <div class="container container--wide">
    ${gaps.length ? `<div class="warning-box"><p><strong>⚠ ${gaps.length} coverage gap${gaps.length === 1 ? '' : 's'}:</strong> ${gaps.map(g => esc(g.id)).join(', ')} — <a href="#/matrix">details</a>.</p></div>` : ''}
    <div class="meta-row" style="margin-bottom:1.5rem;">
      <a class="btn btn-primary" href="#/teach/editor/new-task">＋ New submission task</a>
      <a class="btn btn-primary" href="#/teach/editor/new-quiz">＋ New quiz</a>
    </div>
    ${rows}
  </div>
</section>`, { title: 'Editor' });
}

/* --- question text-format helpers (teacher-friendly editing) --- */
function questionToText(q, answer) {
  switch (q.qtype) {
    case 'mc':
    case 'multi': {
      const correct = q.qtype === 'mc' ? [answer?.correct] : (answer?.correct || []);
      return q.options.choices.map((c, i) => (correct.includes(i) ? '*' : '') + c).join('\n');
    }
    case 'match':
      return q.options.left.map((l, i) => `${l} = ${q.options.right[answer?.correct?.[i] ?? i] ?? ''}`).join('\n');
    case 'order':
      return (answer?.correct || q.options.items.map((_, i) => i)).map(i => q.options.items[i]).join('\n');
    case 'numeric':
      return `${answer?.value ?? ''}${answer?.tolerance ? ' ± ' + answer.tolerance : ''}${q.options.unit ? ' [' + q.options.unit + ']' : ''}`;
    case 'short':
      return (answer?.accept || []).join('\n');
    default: return '';
  }
}

function textToQuestion(qtype, text) {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  switch (qtype) {
    case 'mc': {
      const choices = lines.map(l => l.replace(/^\*/, ''));
      const correct = lines.findIndex(l => l.startsWith('*'));
      if (correct < 0) throw new Error('Multiple choice: mark the correct line with a leading *');
      return { options: { choices }, answer: { correct } };
    }
    case 'multi': {
      const choices = lines.map(l => l.replace(/^\*/, ''));
      const correct = lines.map((l, i) => l.startsWith('*') ? i : -1).filter(i => i >= 0);
      if (!correct.length) throw new Error('Multi-select: mark correct lines with a leading *');
      return { options: { choices }, answer: { correct } };
    }
    case 'match': {
      const pairs = lines.map(l => l.split('=').map(s => s.trim()));
      if (pairs.some(p => p.length !== 2 || !p[0] || !p[1])) throw new Error('Matching: one "left = right" pair per line');
      return {
        options: { left: pairs.map(p => p[0]), right: pairs.map(p => p[1]) },
        answer: { correct: pairs.map((_, i) => i) },
      };
    }
    case 'order': {
      if (lines.length < 2) throw new Error('Ordering: at least two lines, in the CORRECT order');
      return { options: { items: lines }, answer: { correct: lines.map((_, i) => i) } };
    }
    case 'numeric': {
      const m = text.match(/^\s*(-?[\d.]+)\s*(?:±\s*([\d.]+))?\s*(?:\[(.+)\])?\s*$/);
      if (!m) throw new Error('Numeric: format is "42" or "42 ± 0.5" or "42 ± 0.5 [unit]"');
      return {
        options: m[3] ? { unit: m[3] } : {},
        answer: { value: parseFloat(m[1]), tolerance: m[2] ? parseFloat(m[2]) : 0 },
      };
    }
    case 'short': {
      if (!lines.length) throw new Error('Short answer: one accepted answer per line');
      return { options: {}, answer: { accept: lines } };
    }
    default: throw new Error('Unknown question type');
  }
}

const Q_HELP = {
  mc: 'One choice per line. Put * in front of the ONE correct choice.',
  multi: 'One choice per line. Put * in front of EVERY correct choice.',
  match: 'One pair per line: left item = right item. (Right side is shuffled for students.)',
  order: 'One item per line, in the CORRECT order. (Shuffled for students.)',
  numeric: 'The answer, e.g. "42" or "44.1 ± 0.1 [kHz]".',
  short: 'One accepted answer per line (case-insensitive).',
};

export async function editorView({ id }) {
  render(spinner());
  const cur = await getCurriculum(true);
  const isNew = id === 'new-task' || id === 'new-quiz';
  const type = id === 'new-quiz' ? 'quiz' : id === 'new-task' ? 'submission' : null;
  let task = isNew
    ? { id: '', unit_id: 'u1', code: '', title: '', type, overview: '', body: { sections: [], checklist: [], marking: [] }, tools: '', est_time: '', weeks: '', due_date: '', published: true, sort: 99, pass_pct: 80, max_attempts: null, criteria: [], elements: [], questions: [] }
    : cur.tasks.find(t => t.id === id);
  if (!task) { render('<section class="section"><div class="container"><h1>Task not found</h1></div></section>'); return; }
  const isQuiz = task.type === 'quiz';

  let answers = {};
  if (isQuiz && !isNew) {
    try { answers = await api.getTaskAnswers(task.id); } catch { answers = {}; }
  }

  const critChecks = cur.courses.map(course => `
    <div class="crit-group">
      <strong>${esc(course.id)}</strong>
      ${cur.criteria.filter(c => c.course_id === course.id).map(c => `
        <label class="crit-check"><input type="checkbox" data-crit="${esc(c.id)}" ${task.criteria.includes(c.id) ? 'checked' : ''}>
          <span>C${c.number} — ${esc(c.title)}</span></label>`).join('')}
    </div>`).join('');

  const elChecks = cur.criteria.map(c => {
    const els = cur.elements.filter(e => e.criterion_id === c.id);
    return `
    <div class="el-group" data-elgroup="${esc(c.id)}" ${task.criteria.includes(c.id) ? '' : 'hidden'}>
      <strong>${esc(c.id)}</strong>
      ${els.map(e => `
        <label class="crit-check"><input type="checkbox" data-el="${esc(e.id)}" ${task.elements.includes(e.id) ? 'checked' : ''}>
          <span>${esc(e.id.split('-').pop())} (${e.standard}) — ${esc(e.text)}</span></label>`).join('')}
    </div>`;
  }).join('');

  const sectionsHtml = (task.body?.sections || []).map((s, i) => sectionEditor(s, i)).join('');
  const questionsHtml = isQuiz ? task.questions.map((q, i) => questionEditor(q, i, answers[q.id])).join('') : '';

  render(`
${teacherHeader(isNew ? (isQuiz ? 'New Quiz' : 'New Task') : `Edit ${task.code}`)}
<section class="section section--sm">
  <div class="container">
    <form id="editor-form" class="editor-form">
      <div class="grid grid-2">
        <label class="field"><span>ID (unique, e.g. T1.4 or Q3.3) ${isNew ? '' : '— locked'}</span>
          <input name="id" value="${esc(task.id)}" ${isNew ? 'required' : 'readonly'}></label>
        <label class="field"><span>Code shown to students (e.g. 1.4)</span>
          <input name="code" value="${esc(task.code)}" required></label>
        <label class="field"><span>Title</span>
          <input name="title" value="${esc(task.title)}" required></label>
        <label class="field"><span>Unit</span>
          <select name="unit_id">${cur.units.map(u => `<option value="${esc(u.id)}" ${task.unit_id === u.id ? 'selected' : ''}>Unit ${u.number}: ${esc(u.title)}</option>`).join('')}</select></label>
        <label class="field"><span>Estimated time</span><input name="est_time" value="${esc(task.est_time || '')}"></label>
        <label class="field"><span>Tools</span><input name="tools" value="${esc(task.tools || '')}"></label>
        <label class="field"><span>Weeks</span><input name="weeks" value="${esc(task.weeks || '')}"></label>
        <label class="field"><span>Due date</span><input type="date" name="due_date" value="${esc(task.due_date || '')}"></label>
        <label class="field"><span>Sort order (lower = earlier)</span><input type="number" name="sort" value="${task.sort ?? 99}"></label>
        ${isQuiz ? `
        <label class="field"><span>Pass mark %</span><input type="number" name="pass_pct" min="0" max="100" value="${task.pass_pct ?? 80}"></label>
        <label class="field"><span>Max attempts (blank = unlimited)</span><input type="number" name="max_attempts" min="1" value="${task.max_attempts ?? ''}"></label>` : ''}
      </div>
      <label class="field"><span>Overview</span><textarea name="overview" rows="3">${esc(task.overview || '')}</textarea></label>
      <label class="crit-check" style="margin:0.5rem 0 1.5rem;"><input type="checkbox" name="published" ${task.published !== false ? 'checked' : ''}><span><strong>Published</strong> (visible to students)</span></label>

      <h3>Assessment mapping</h3>
      <p class="unit-counts">Tick every criterion this task assesses, then the specific standard elements. The coverage matrix recalculates automatically.</p>
      <div class="crit-checks">${critChecks}</div>
      <div class="el-checks">${elChecks}</div>

      ${!isQuiz ? `
      <h3 style="margin-top:2rem;">Instructions</h3>
      <div id="sections">${sectionsHtml}</div>
      <button type="button" class="btn btn-secondary btn-sm" id="add-section">＋ Add section</button>
      <label class="field" style="margin-top:1.5rem;"><span>Submission checklist (one item per line)</span>
        <textarea name="checklist" rows="5">${esc((task.body?.checklist || []).join('\n'))}</textarea></label>
      <h3 style="margin-top:1.5rem;">Marking guide</h3>
      <p class="unit-counts">For each ticked criterion, describe the C (and A, for ICT) standard.</p>
      <div id="marking-rows"></div>` : `
      <h3 style="margin-top:2rem;">Questions</h3>
      <div id="questions">${questionsHtml}</div>
      <div class="meta-row">
        <select id="new-q-type">
          <option value="mc">Multiple choice</option><option value="multi">Multi-select</option>
          <option value="match">Matching</option><option value="order">Ordering</option>
          <option value="numeric">Numeric</option><option value="short">Short answer</option>
        </select>
        <button type="button" class="btn btn-secondary btn-sm" id="add-question">＋ Add question</button>
      </div>`}

      <p class="form-error" id="editor-error" role="alert" hidden></p>
      <div class="quiz-actions" style="margin-top:2rem;">
        <button class="btn btn-primary btn-lg" type="submit">💾 Save ${isQuiz ? 'quiz' : 'task'}</button>
        <a class="btn btn-ghost" href="#/teach/editor">Cancel</a>
        ${!isNew ? `<button type="button" class="btn btn-danger" id="delete-task">🗑 Delete</button>` : ''}
      </div>
    </form>
  </div>
</section>`, { title: 'Editor' });

  const form = document.getElementById('editor-form');
  const errEl = document.getElementById('editor-error');

  // criteria ↔ element group visibility + marking rows
  const refreshDependent = () => {
    const selected = [...form.querySelectorAll('[data-crit]:checked')].map(x => x.dataset.crit);
    form.querySelectorAll('[data-elgroup]').forEach(g => { g.hidden = !selected.includes(g.dataset.elgroup); });
    const markingWrap = document.getElementById('marking-rows');
    if (markingWrap) {
      const existing = {};
      markingWrap.querySelectorAll('[data-markrow]').forEach(r => {
        existing[r.dataset.markrow] = {
          c: r.querySelector('[data-mc]').value,
          a: r.querySelector('[data-ma]')?.value ?? '',
        };
      });
      const base = Object.fromEntries((task.body?.marking || []).map(m => [m.criterion, m]));
      markingWrap.innerHTML = selected.map(cid => {
        const prev = existing[cid] || base[cid] || {};
        return `
        <div class="mark-editor" data-markrow="${esc(cid)}">
          <strong>${esc(criterionLabel(cur, cid))}</strong>
          <label class="field"><span>C — Satisfactory descriptor</span><textarea data-mc rows="2">${esc(prev.c || '')}</textarea></label>
          ${cid.startsWith('ICT') ? `<label class="field"><span>A — High Standard descriptor</span><textarea data-ma rows="2">${esc(prev.a || '')}</textarea></label>` : ''}
        </div>`;
      }).join('');
    }
  };
  form.querySelectorAll('[data-crit]').forEach(cb => cb.addEventListener('change', refreshDependent));
  refreshDependent();

  document.getElementById('add-section')?.addEventListener('click', () => {
    document.getElementById('sections').insertAdjacentHTML('beforeend', sectionEditor({ title: '', html: '' }, Date.now()));
  });
  document.getElementById('add-question')?.addEventListener('click', () => {
    const qtype = document.getElementById('new-q-type').value;
    const q = { id: `${form.id.value || task.id || 'Q'}-${Date.now() % 100000}`, ord: 99, qtype, prompt: '', points: qtype === 'mc' || qtype === 'numeric' || qtype === 'short' ? 1 : 2, explain: '', options: { choices: [], left: [], right: [], items: [] } };
    document.getElementById('questions').insertAdjacentHTML('beforeend', questionEditor(q, Date.now(), null));
  });
  form.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-remove]');
    if (rm) { e.preventDefault(); rm.closest('.section-editor, .q-editor').remove(); }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errEl.hidden = true;
    try {
      const def = {
        id: form.id.value.trim(),
        code: form.code.value.trim(),
        title: form.title.value.trim(),
        unit_id: form.unit_id.value,
        type: task.type,
        overview: form.overview.value.trim(),
        tools: form.tools.value.trim(),
        est_time: form.est_time.value.trim(),
        weeks: form.weeks.value.trim(),
        due_date: form.due_date.value || null,
        sort: parseInt(form.sort.value, 10) || 99,
        published: form.published.checked,
        pass_pct: isQuiz ? (parseInt(form.pass_pct.value, 10) || 80) : 80,
        max_attempts: isQuiz ? (form.max_attempts.value ? parseInt(form.max_attempts.value, 10) : null) : null,
        submit_kinds: task.submit_kinds || ['file', 'url'],
        criteria: [...form.querySelectorAll('[data-crit]:checked')].map(x => x.dataset.crit),
        elements: [...form.querySelectorAll('[data-el]:checked')]
          .filter(x => !x.closest('[data-elgroup]').hidden)
          .map(x => x.dataset.el),
        body: { sections: [], checklist: [], marking: [] },
        questions: [],
      };
      if (!def.id) throw new Error('ID is required.');
      if (!def.criteria.length) throw new Error('Tick at least one criterion — every task must declare what it assesses.');

      if (!isQuiz) {
        document.querySelectorAll('.section-editor').forEach(sec => {
          const title = sec.querySelector('[data-sec-title]').value.trim();
          const html = sec.querySelector('[data-sec-html]').value.trim();
          if (title || html) def.body.sections.push({ title, html });
        });
        def.body.checklist = form.checklist.value.split('\n').map(l => l.trim()).filter(Boolean);
        document.querySelectorAll('[data-markrow]').forEach(r => {
          const c = r.querySelector('[data-mc]').value.trim();
          const a = r.querySelector('[data-ma]')?.value.trim() || null;
          if (c || a) def.body.marking.push({ criterion: r.dataset.markrow, c, a: a || null });
        });
      } else {
        let ord = 1;
        for (const qe of document.querySelectorAll('.q-editor')) {
          const qtype = qe.dataset.qtype;
          const prompt = qe.querySelector('[data-q-prompt]').value.trim();
          if (!prompt) throw new Error('Every question needs a prompt (or remove the empty one).');
          const parsed = textToQuestion(qtype, qe.querySelector('[data-q-body]').value);
          def.questions.push({
            id: qe.dataset.qid,
            ord: ord++,
            qtype,
            prompt,
            points: parseFloat(qe.querySelector('[data-q-points]').value) || 1,
            explain: qe.querySelector('[data-q-explain]').value.trim() || null,
            options: parsed.options,
            answer: parsed.answer,
          });
        }
        if (!def.questions.length) throw new Error('A quiz needs at least one question.');
      }

      await api.saveTask(def);
      invalidate({ curriculum: true, state: true });
      toast('Saved. Coverage matrix updated.', 'success');
      navigate('/teach/editor');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
      errEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });

  document.getElementById('delete-task')?.addEventListener('click', async () => {
    if (!confirm(`Delete ${task.code} "${task.title}" and all related student work? This cannot be undone.`)) return;
    try {
      await api.deleteTask(task.id);
      invalidate({ curriculum: true, state: true });
      toast('Deleted.', 'success');
      navigate('/teach/editor');
    } catch (err) { toast(err.message, 'error'); }
  });
}

function sectionEditor(s, key) {
  return `
  <div class="section-editor" data-key="${key}">
    <div class="section-editor-head">
      <input data-sec-title placeholder="Section title (e.g. Part A — …)" value="${esc(s.title || '')}">
      <button class="btn btn-ghost btn-sm" data-remove title="Remove section">✕</button>
    </div>
    <textarea data-sec-html rows="6" placeholder="Section content — HTML allowed (<p>, <ol>, <ul>, <strong>, <code>, <pre>)">${esc(s.html || '')}</textarea>
  </div>`;
}

function questionEditor(q, key, answer) {
  return `
  <div class="q-editor" data-key="${key}" data-qid="${esc(q.id)}" data-qtype="${esc(q.qtype)}">
    <div class="q-editor-head">
      <span class="chip chip-quiz">${esc(q.qtype)}</span>
      <input type="number" data-q-points value="${q.points ?? 1}" min="0.5" step="0.5" title="Points" style="width:70px;"> pts
      <button class="btn btn-ghost btn-sm" data-remove title="Remove question">✕</button>
    </div>
    <label class="field"><span>Prompt</span><input data-q-prompt value="${esc(q.prompt || '')}"></label>
    <label class="field"><span>${esc(Q_HELP[q.qtype])}</span>
      <textarea data-q-body rows="4">${esc(questionToText(q, answer))}</textarea></label>
    <label class="field"><span>Explanation shown after answering (optional)</span>
      <input data-q-explain value="${esc(q.explain || '')}"></label>
  </div>`;
}
