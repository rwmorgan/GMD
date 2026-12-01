/* ============================================================
   Motion layer — small, GPU-cheap micro-interactions.

   Everything animated here uses transform and opacity only (the hero
   text scramble is the one text effect). Every effect checks
   prefers-reduced-motion first; css/lms.css also has a global
   reduced-motion guard as a second line of defence.
   ============================================================ */

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- progress bars: grow from 0 to their value (scaleX, not width) ---------- */
export function initProgressBars(root = document) {
  const bars = [...root.querySelectorAll('.pbar-fill[data-p]:not(.is-in)')];
  if (!bars.length) return;
  const apply = () => bars.forEach((b, i) => {
    b.style.setProperty('--p', b.dataset.p);
    b.style.transitionDelay = `${Math.min(i, 8) * 60}ms`;
    b.classList.add('is-in');
  });
  if (reduced()) { bars.forEach(b => { b.style.transition = 'none'; }); apply(); return; }
  requestAnimationFrame(() => requestAnimationFrame(apply));
}

/* ---------- hero text scramble (decode effect, left to right) ---------- */
const GLYPHS = '!<>-_/[]{}=+*^?#%&';
export function scrambleText(el, { duration = 900 } = {}) {
  if (reduced() || el.dataset.scrambled) return;
  el.dataset.scrambled = '1';
  const nodes = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeValue.trim()) nodes.push({ node: n, text: n.nodeValue });
  }
  const total = nodes.reduce((a, x) => a + x.text.length, 0);
  if (!total) return;
  el.setAttribute('aria-label', el.textContent.trim());   // stable accessible name while it decodes
  el.style.minHeight = `${el.offsetHeight}px`;             // no layout jump
  const t0 = performance.now();
  let lastPaint = 0;
  const frame = (now) => {
    const p = Math.min((now - t0) / duration, 1);
    if (now - lastPaint > 32 || p >= 1) {                  // ~30 fps is plenty for text
      lastPaint = now;
      let seen = 0;
      for (const { node, text } of nodes) {
        let out = '';
        for (let i = 0; i < text.length; i++) {
          const c = text[i];
          out += (c === ' ' || p >= 1 || (seen + i) / total < p) ? c : GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
        }
        node.nodeValue = out;
        seen += text.length;
      }
    }
    if (p < 1) requestAnimationFrame(frame);
    else el.style.minHeight = '';
  };
  requestAnimationFrame(frame);
}

/* ---------- spotlight glow that follows the pointer on cards ---------- */
let glowOn = false;
export function initCardGlow() {
  if (glowOn) return;
  glowOn = true;
  if (reduced() || !window.matchMedia('(hover: hover)').matches) return;
  let raf = 0, last = null;
  document.addEventListener('pointermove', (e) => {
    const card = e.target.closest?.('.card-link, .unit-card, .upnext-card');
    if (!card) return;
    last = { card, x: e.clientX, y: e.clientY };
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const r = last.card.getBoundingClientRect();
      last.card.style.setProperty('--mx', `${last.x - r.left}px`);
      last.card.style.setProperty('--my', `${last.y - r.top}px`);
    });
  }, { passive: true });
}

/* ---------- XP / success burst ---------- */
function fxLayer() {
  let layer = document.getElementById('fx-layer');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'fx-layer';
    layer.className = 'fx-layer';
    layer.setAttribute('aria-hidden', 'true');
    document.body.appendChild(layer);
  }
  return layer;
}

const BURST_COLOURS = ['#22D3EE', '#8B5CF6', '#10B981', '#F59E0B', '#F1F5F9'];

/* Particles fly out from `el` (or the middle of the screen); `gain` shows a floating "+N XP". */
export function xpBurst({ el = null, gain = 0, label = '' } = {}) {
  if (reduced()) return;
  const layer = fxLayer();
  const r = el ? el.getBoundingClientRect() : { left: innerWidth / 2, top: innerHeight / 2, width: 0, height: 0 };
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  for (let i = 0; i < 16; i++) {
    const p = document.createElement('span');
    p.className = 'fx-particle';
    const col = BURST_COLOURS[i % BURST_COLOURS.length];
    p.style.cssText = `left:${cx}px;top:${cy}px;background:${col};box-shadow:0 0 10px ${col}`;
    layer.appendChild(p);
    const ang = (Math.PI * 2 * i) / 16 + Math.random() * 0.4;
    const dist = 60 + Math.random() * 90;
    p.animate(
      [{ transform: 'translate(-50%, -50%) scale(1)', opacity: 1 },
       { transform: `translate(calc(-50% + ${Math.cos(ang) * dist}px), calc(-50% + ${Math.sin(ang) * dist}px)) scale(0.2)`, opacity: 0 }],
      { duration: 650 + Math.random() * 350, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)', fill: 'forwards' },
    ).onfinish = () => p.remove();
  }
  const text = gain > 0 ? `+${gain} XP` : label;
  if (text) {
    const f = document.createElement('div');
    f.className = 'fx-float';
    f.textContent = text;
    f.style.cssText = `left:${cx}px;top:${cy}px`;
    layer.appendChild(f);
    f.animate(
      [{ transform: 'translate(-50%, -50%) scale(0.8)', opacity: 0 },
       { transform: 'translate(-50%, -90%) scale(1.1)', opacity: 1, offset: 0.2 },
       { transform: 'translate(-50%, -190%) scale(1)', opacity: 0 }],
      { duration: 1300, easing: 'ease-out', fill: 'forwards' },
    ).onfinish = () => f.remove();
  }
}

/* "Level up" overlay: a glowing hex that pops in, then fades itself away (click to dismiss). */
export function levelUp(level) {
  const ov = document.createElement('div');
  ov.className = 'fx-levelup';
  ov.setAttribute('role', 'status');
  ov.innerHTML = `<div class="fx-levelup-card">
      <div class="fx-levelup-hex"><span>LV</span><b>${Number(level) || ''}</b></div>
      <h2>Level up!</h2>
      <p>You reached Level ${Number(level) || ''}. Keep going.</p>
    </div>`;
  const close = () => { ov.remove(); };
  ov.addEventListener('click', close);
  document.body.appendChild(ov);
  setTimeout(close, 2600);
}

/* One call from render(): wire up everything on a freshly rendered page. */
export function initMotion(root = document) {
  initProgressBars(root);
  initCardGlow();
  if (!reduced()) {
    root.querySelectorAll('[data-scramble]').forEach(el => scrambleText(el));   // starts at once: no flash of the final text
  }
}
