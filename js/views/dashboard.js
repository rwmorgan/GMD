/* Student dashboard (XP, level, badges, course progress, recent
   activity) and the detailed progress / evidence view. */

import { api } from '../api.js';
import { render, esc, spinner, statusChip, progressBar, badge, courseBadgeClass, fmtDate, fmtDateOnly, localDateStr, avatarHTML } from '../ui.js';
import {
  getCurriculum, getMyState, taskStatus, computeXP, levelFromXP, computeBadges,
  courseProgress, studentCriterionEvidence, criterionLabel, bestAttempt,
} from '../store.js';
import { gmdCur } from '../gmd-scope.js';

/* ---------- Up Next: what to do first ---------- */
const daysUntil = (due, today) => Math.round((new Date(due + 'T00:00:00') - new Date(today + 'T00:00:00')) / 86400000);

function dueInfo(task, today) {
  if (!task.due_date) return null;
  const d = daysUntil(task.due_date, today);
  if (d < 0) return { tone: 'overdue', label: `Overdue · was due ${fmtDateOnly(task.due_date)}` };
  if (d === 0) return { tone: 'soon', label: 'Due today' };
  if (d === 1) return { tone: 'soon', label: 'Due tomorrow' };
  if (d <= 7) return { tone: 'soon', label: `Due in ${d} days` };
  return { tone: 'later', label: `Due ${fmtDateOnly(task.due_date)}` };
}

/* Overdue first, then due within a week, then work already started, then the rest in unit order. */
function upNext(cur, state, today) {
  const rank = (t, st) => {
    const d = t.due_date ? daysUntil(t.due_date, today) : null;
    if (d !== null && d < 0) return 0;
    if (d !== null && d <= 7) return 1;
    if (st === 'in_progress') return 2;
    if (d !== null) return 3;
    return 4;
  };
  return cur.tasks
    .map((t, i) => ({ t, i, st: taskStatus(t, state) }))
    .filter(x => x.t.published !== false && x.t.type !== 'lesson' && ['not_started', 'in_progress'].includes(x.st))
    .sort((a, b) => rank(a.t, a.st) - rank(b.t, b.st)
      || (a.t.due_date || '9999').localeCompare(b.t.due_date || '9999') || a.i - b.i)
    .slice(0, 18);   // the rail shows 6 at a time; the rest appear when a course filter is picked
}

const courseKeys = (task) => [...new Set((task.criteria || []).map(c => c.slice(0, 3)))].join(' ') || 'NONE';   // unmarked activities only show under "All courses"

function upNextCard(cur, { t, st }, today, hidden) {
  const due = dueInfo(t, today);
  const isQuiz = t.type === 'quiz';
  return `
    <a class="upnext-card ${due ? 'upnext-card--' + due.tone : ''}" href="#/task/${encodeURIComponent(t.id)}" data-courses="${esc(courseKeys(t))}" ${hidden ? 'hidden' : ''}>
      <div class="upnext-top">
        <span class="upnext-code">${isQuiz ? '⚡' : ''}${esc(t.code)}</span>
        ${due ? `<span class="chip ${due.tone === 'overdue' ? 'chip-overdue' : due.tone === 'soon' ? 'chip-progress' : 'chip-idle'}">${esc(due.label)}</span>` : (isQuiz ? '<span class="chip chip-quiz">Auto-marked</span>' : '')}
      </div>
      <h3>${esc(t.title)}</h3>
      <div class="task-row-badges">${t.criteria.map(c => badge(criterionLabel(cur, c), courseBadgeClass(c))).join(' ')}</div>
      <div class="upnext-foot">
        ${statusChip(st, { unmarked: !isQuiz && !(t.criteria || []).length })}
        <span class="upnext-meta">⏱ ${esc(t.est_time || '—')}</span>
        <span class="upnext-go">Open →</span>
      </div>
    </a>`;
}

export async function dashboardView() {
  render(spinner('Loading your dashboard…'));
  const cur = gmdCur(await getCurriculum());
  const state = await getMyState(true);
  const user = api.currentUser();
  const today = localDateStr(new Date().toISOString());

  const xp = computeXP(cur, state);
  const lvl = levelFromXP(xp);
  const badges = computeBadges(cur, state);
  const earned = badges.filter(b => b.earned);
  const courses = courseProgress(cur, state);

  const queue = upNext(cur, state, today);

  const recent = [
    ...state.attempts.map(a => ({ at: a.created_at, html: quizActivity(cur, a) })),
    ...state.submissions.map(s => ({ at: s.created_at, html: subActivity(cur, s) })),
    ...state.feedback.map(f => ({ at: f.marked_at, html: markActivity(cur, f) })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);

  const filterPills = ['ALL', ...new Set(courses.map(cp => cp.course.id.slice(0, 3)))];

  render(`
<section class="hud">
  <div class="container">
    <div class="hud-card">
      <div class="hud-id">
        ${avatarHTML(user, 'avatar--lg')}
        <div>
          <div class="hud-name">Hey, <span class="text-gradient">${esc(user.name)}</span></div>
          <div class="hud-sub">Game Design &amp; Digital Technology</div>
        </div>
      </div>
      <div class="hud-level" title="Level ${lvl.level}"><span class="hud-level-label">LV</span><b data-count="${lvl.level}">0</b></div>
      <div class="hud-xp">
        <div class="hud-xp-row"><span><b data-count="${xp}">0</b> XP</span><span class="xp-note">${lvl.into} / ${lvl.next} XP to Level ${lvl.level + 1}</span></div>
        ${progressBar(lvl.pct, { label: 'XP to next level', xp: true })}
      </div>
      <div class="hud-stats">
        <div><b data-count="${state.attempts.length}">0</b><span>Quizzes</span></div>
        <div><b data-count="${state.submissions.length}">0</b><span>Submitted</span></div>
        <div><b data-count="${earned.length}">0</b><span>Badges</span></div>
      </div>
    </div>
    <div class="pill-row" role="group" aria-label="Filter by course">
      ${filterPills.map((c, i) => `<button type="button" class="pill ${i === 0 ? 'pill--on' : ''}" data-filter="${esc(c)}" aria-pressed="${i === 0}">${c === 'ALL' ? 'All courses' : esc(c)}</button>`).join('')}
    </div>
  </div>
</section>
<section class="section section--sm">
  <div class="container">
    <div class="section-head"><h2>Up next</h2><span class="unit-counts">${queue.length ? 'Most urgent first' : ''}</span></div>
    ${queue.length ? `
    <div class="upnext-rail" id="upnext-rail">${queue.map((x, i) => upNextCard(cur, x, today, i >= 6)).join('')}</div>
    <p class="unit-counts upnext-empty" id="upnext-empty" hidden>Nothing waiting in this course — nice work. 🎉</p>` : `
    <div class="cta-panel cta-panel--slim">
      <div><h3>🏆 Everything's submitted!</h3><p>All published tasks are done or awaiting marking. Legend.</p></div>
    </div>`}

    <h2 style="margin-top:2.5rem;">Course progress</h2>
    <div class="grid grid-3" style="margin-top:1rem;">
      ${courses.map(cp => `
        <div class="card" data-courses="${esc(cp.course.id.slice(0, 3))}">
          <span class="badge badge-${esc(cp.course.id.slice(0, 3).toLowerCase())}">${esc(cp.course.id)}</span>
          <h3 style="margin:0.5rem 0;">${esc(cp.course.title)}</h3>
          ${progressBar(cp.pct, { label: `${cp.course.id} progress` })}
          <p class="unit-counts">${cp.done} of ${cp.total} tasks complete</p>
        </div>`).join('')}
    </div>

    <h2 style="margin-top:2.5rem;">Badges</h2>
    <div class="badge-grid">
      ${badges.map(b => `
        <div class="badge-card ${b.earned ? 'badge-card--earned' : ''}" title="${esc(b.desc)}">
          <span class="badge-icon">${b.icon}</span>
          <span class="badge-name">${esc(b.name)}</span>
          <span class="badge-desc">${esc(b.desc)}</span>
        </div>`).join('')}
    </div>

    <div class="grid grid-2" style="margin-top:2.5rem; align-items:start;">
      <div>
        <h2>Recent activity</h2>
        ${recent.length ? `<ul class="activity-list">${recent.map(r => `<li>${r.html}<span class="sub-date">${fmtDate(r.at)}</span></li>`).join('')}</ul>`
          : '<p>No activity yet — open a unit and start your first task!</p>'}
      </div>
      <div>
        <h2>My criterion coverage</h2>
        <p class="unit-counts">Evidence recorded against each TASC criterion. <a href="#/progress">Full detail →</a></p>
        ${coverageMini(cur, state)}
      </div>
    </div>
  </div>
</section>`, { title: 'My Dashboard' });

  /* Course filter pills: show only that course's Up Next cards and progress card. */
  const pills = [...document.querySelectorAll('.pill-row [data-filter]')];
  pills.forEach(pill => pill.addEventListener('click', () => {
    const f = pill.dataset.filter;
    pills.forEach(p => { const on = p === pill; p.classList.toggle('pill--on', on); p.setAttribute('aria-pressed', String(on)); });
    let shown = 0;
    document.querySelectorAll('[data-courses]').forEach(el => {
      const keys = el.dataset.courses.split(' ');
      let show = f === 'ALL' || keys.includes(f);
      if (show && el.classList.contains('upnext-card')) { shown++; if (shown > 6) show = false; }  // 6 at a time
      el.hidden = !show;
    });
    const empty = document.getElementById('upnext-empty');
    if (empty) empty.hidden = shown > 0;
  }));
}

function quizActivity(cur, a) {
  const t = cur.tasks.find(x => x.id === a.task_id);
  const pct = a.max_score > 0 ? Math.round((a.score / a.max_score) * 100) : 0;
  return `⚡ Scored <strong>${pct}%</strong> on <a href="#/task/${encodeURIComponent(a.task_id)}">${esc(t?.title || a.task_id)}</a>`;
}
function subActivity(cur, s) {
  const t = cur.tasks.find(x => x.id === s.task_id);
  return `📤 Submitted <a href="#/task/${encodeURIComponent(s.task_id)}">${esc(t?.code || '')} ${esc(t?.title || s.task_id)}</a>`;
}
function markActivity(cur, f) {
  const t = cur.tasks.find(x => x.id === f.task_id);
  return `📋 Feedback received on <a href="#/task/${encodeURIComponent(f.task_id)}">${esc(t?.code || '')} ${esc(t?.title || f.task_id)}</a>`;
}

function coverageMini(cur, state) {
  const evidence = studentCriterionEvidence(cur, state);
  return `<div class="coverage-mini">
    ${cur.courses.map(course => {
      const crits = cur.criteria.filter(c => c.course_id === course.id).sort((a, b) => a.number - b.number);
      return `<div class="coverage-mini-row">
        <span class="badge badge-${esc(course.id.slice(0, 3).toLowerCase())}">${esc(course.id.slice(0, 3))}</span>
        ${crits.map(c => {
          const n = (evidence[c.id] || []).length;
          return `<span class="cov-dot ${n > 0 ? 'cov-dot--on' : ''}" title="${esc(c.id)}: ${n} piece${n === 1 ? '' : 's'} of evidence">C${c.number}</span>`;
        }).join('')}
      </div>`;
    }).join('')}
  </div>`;
}

export async function progressView() {
  render(spinner('Loading your progress…'));
  const cur = gmdCur(await getCurriculum());
  const state = await getMyState(true);
  const evidence = studentCriterionEvidence(cur, state);

  const courseBlocks = cur.courses.map(course => {
    const crits = cur.criteria.filter(c => c.course_id === course.id).sort((a, b) => a.number - b.number);
    return `
    <div class="card" style="margin-bottom:1.5rem;">
      <span class="badge badge-${esc(course.id.slice(0, 3).toLowerCase())}">${esc(course.id)}</span>
      <h3 style="margin:0.5rem 0 1rem;">${esc(course.title)}</h3>
      ${crits.map(c => {
        const evs = evidence[c.id] || [];
        return `
        <div class="evidence-row">
          <div class="evidence-crit"><strong>C${c.number}</strong> ${esc(c.title)}</div>
          <div class="evidence-chips">
            ${evs.length ? evs.map(ev => {
              const t = cur.tasks.find(x => x.id === ev.taskId);
              return `<a class="rating-chip ${ev.kind === 'mark' ? 'rating-' + esc(ev.label) : 'rating-quiz'}" href="#/task/${encodeURIComponent(ev.taskId)}" title="${esc(t?.title || '')}">${esc(t?.code || ev.taskId)}: <b>${esc(ev.label)}</b></a>`;
            }).join('') : '<span class="chip chip-idle">No evidence yet</span>'}
          </div>
        </div>`;
      }).join('')}
    </div>`;
  }).join('');

  const results = state.attempts
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map(a => {
      const t = cur.tasks.find(x => x.id === a.task_id);
      const pct = a.max_score > 0 ? Math.round((a.score / a.max_score) * 100) : 0;
      const best = bestAttempt(a.task_id, state);
      return `<tr>
        <td><a href="#/task/${encodeURIComponent(a.task_id)}">${esc(t?.title || a.task_id)}</a></td>
        <td>${a.score} / ${a.max_score}</td>
        <td><strong>${pct}%</strong>${best?.id === a.id ? ' <span class="chip chip-marked">best</span>' : ''}</td>
        <td>${fmtDate(a.created_at)}</td>
      </tr>`;
    }).join('');

  render(`
<div class="page-header">
  <div class="container">
    <div class="breadcrumb"><a href="#/">Home</a> › <a href="#/dashboard">Dashboard</a> › Progress</div>
    <h1>My <span class="text-teal">Progress</span></h1>
    <p class="lead">Your evidence against every TASC criterion, plus your full quiz results history.</p>
  </div>
</div>
<section class="section">
  <div class="container">
    <h2>Criterion evidence</h2>
    <p class="unit-counts" style="margin-bottom:1rem;">Evidence = a teacher mark (C/A/t) on a submitted task, or a passed quiz (≥ pass mark) that assesses the criterion.</p>
    ${courseBlocks}
    <h2 style="margin-top:2.5rem;">Quiz results history</h2>
    ${results ? `
    <div class="marking-wrap"><table class="data-table">
      <thead><tr><th>Quiz</th><th>Score</th><th>%</th><th>When</th></tr></thead>
      <tbody>${results}</tbody>
    </table></div>` : '<p>No quiz attempts yet.</p>'}
  </div>
</section>`, { title: 'My Progress' });
}
