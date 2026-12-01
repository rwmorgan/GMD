/* Home: hero with a player-card preview, live course stats, course cards, how-it-works. */

import { api } from '../api.js';
import { render } from '../ui.js';
import { getCurriculum, filterCurByProgram } from '../store.js';

/* Real numbers from the curriculum (Game Design program only). */
async function courseStats() {
  try {
    const cur = filterCurByProgram(await getCurriculum(), 'GMD');
    const live = cur.tasks.filter(t => t.published !== false);
    return {
      units: cur.units.length,
      tasks: live.filter(t => t.type === 'submission').length,
      quizzes: live.filter(t => t.type === 'quiz').length,
    };
  } catch {
    return null;
  }
}

const stat = (value, label) => `<div class="stat"><b ${typeof value === 'number' ? `data-count="${value}"` : ''}>${typeof value === 'number' ? 0 : value}</b><span>${label}</span></div>`;

export async function homeView() {
  const user = api.currentUser();
  const s = await courseStats();
  render(`
<section class="hero hero--v3 section--lg">
  <div class="hero-bg" aria-hidden="true">
    <div class="hero-glow hero-glow-1"></div>
    <div class="hero-glow hero-glow-2"></div>
  </div>
  <div class="container hero-grid">
    <div class="hero-copy">
      <div class="hero-courses" aria-label="Courses delivered">
        <a class="course-pill course-pill--ict" href="#/courses/ICT205114">ICT205114</a>
        <a class="course-pill course-pill--esc" href="#/courses/ESC205114">ESC205114</a>
        <a class="course-pill course-pill--prj" href="#/courses/PRJ205118">PRJ205118</a>
      </div>
      <h1 id="hero-title" data-scramble>Design it. Build it. <em>Ship it.</em></h1>
      <p class="lead">Game Design &amp; Digital Technology — a full-year course where you go from zero to a finished, playable game using the same engines the industry uses: Unity, Unreal Engine and GameMaker Studio 2.</p>
      <div class="hero-actions">
        ${user
          ? `<a href="#/dashboard" class="btn btn-primary btn-lg">Continue your quest →</a>`
          : `<a href="#/signup" class="btn btn-primary btn-lg">Join the class →</a>
             <a href="#/login" class="btn btn-secondary btn-lg">Sign in</a>`}
        <a href="#/units" class="btn btn-ghost btn-lg">Browse units</a>
      </div>
      <div class="hero-stats">
        ${stat(s ? s.units : '—', 'Units')}
        ${stat(s ? s.tasks : '—', 'Tasks')}
        ${stat(s ? s.quizzes : '—', 'Quizzes')}
        ${stat(3, 'TASC courses')}
        ${stat(15, 'TCE points')}
      </div>
    </div>

    <aside class="hero-card" aria-hidden="true">
      <div class="hero-card-head">
        <span class="hero-card-level">LV 4</span>
        <span class="hero-card-name">Player One</span>
        <span class="hero-card-tag">sample</span>
      </div>
      <div class="pbar pbar-xp"><div class="pbar-fill" style="width:62%"></div></div>
      <div class="hero-card-xp">620 / 1000 XP</div>
      <ul class="hero-card-quests">
        <li><span class="qdot qdot--done"></span><span>Build a Computer</span><em class="chip chip-marked">marked</em></li>
        <li><span class="qdot qdot--now"></span><span>Safe Gaming Space</span><em class="chip chip-progress">due Fri</em></li>
        <li><span class="qdot"></span><span>Steal Like a Designer</span><em class="chip chip-idle">up next</em></li>
        <li><span class="qdot qdot--ai"></span><span>Quiz: Hardware &amp; Software</span><em class="chip chip-quiz">auto-marked</em></li>
      </ul>
    </aside>
  </div>
</section>

<section class="section">
  <div class="container">
    <h2>Three courses. One game. <span class="text-gradient">Fifteen points.</span></h2>
    <div class="grid grid-3" style="margin-top:2rem;">
      <a class="card card-link" href="#/courses/ESC205114">
        <span class="badge badge-esc">ESC205114</span>
        <h3>Essential Skills</h3>
        <p>Using computers and the internet — the everyday digital literacy every adult needs, taught through game development.</p>
        <span class="card-cta">4 criteria · 5 points →</span>
      </a>
      <a class="card card-link" href="#/courses/ICT205114">
        <span class="badge badge-ict">ICT205114</span>
        <h3>Computer Applications</h3>
        <p>Hardware, software, ethics, research, and problem-solving — with A-standard stretch goals for high achievers.</p>
        <span class="card-cta">5 criteria · 5 points →</span>
      </a>
      <a class="card card-link" href="#/courses/PRJ205118">
        <span class="badge badge-prj">PRJ205118</span>
        <h3>Project Implementation</h3>
        <p>A 12-week full game project — planned, built, playtested and presented like a real studio release.</p>
        <span class="card-cta">5 criteria · 5 points →</span>
      </a>
    </div>
  </div>
</section>

<section class="section">
  <div class="container">
    <h2>How your year <span class="text-gradient">levels up</span></h2>
    <div class="grid grid-3" style="margin-top:2rem;">
      <div class="card">
        <div class="how-icon">🗺️</div>
        <h3>Phase 1 · Terms 1–2</h3>
        <p>Units 1–4: computers and digital foundations, three kinds of game review, the Unreal and Unity engines, and your first design brief. Every task builds evidence against your ESC and ICT criteria.</p>
      </div>
      <div class="card">
        <div class="how-icon">🚀</div>
        <h3>Phase 2 · Terms 3–4</h3>
        <p>Unit 5: the major project. Project brief + GDD, Gantt chart, a 12-week build with a development journal and a developer–tester partnership, and a final presentation — the Project Implementation course.</p>
      </div>
      <div class="card">
        <div class="how-icon">🏆</div>
        <h3>Track everything here</h3>
        <p>Quizzes mark themselves instantly. Submissions and feedback live in your dashboard. XP, badges and progress bars show exactly where you stand.</p>
      </div>
    </div>
  </div>
</section>

<section class="section section--sm">
  <div class="container">
    <div class="cta-panel">
      <h2>Ready, Player One?</h2>
      <p>Grab the join code from your teacher and start earning XP today.</p>
      ${user
        ? `<a href="#/units/1" class="btn btn-primary btn-lg">Open Unit 1 →</a>`
        : `<a href="#/signup" class="btn btn-primary btn-lg">Create your account →</a>`}
    </div>
  </div>
</section>`, { title: 'Home' });
}
