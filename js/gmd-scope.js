/* The Game Design program only, for student-facing pages.

   Units normally carry program_id = 'GMD'. If a unit has lost its tag (null) it
   is still Game Design, so it is kept; only units tagged for another program
   are left out. Read-only helper over store.js. */

import { filterCurByProgram } from './store.js';

export function gmdCur(cur) {
  if (!cur.courses.some(c => c.program_id)) return cur;   // no programs yet (e.g. demo)
  const base = filterCurByProgram(cur, 'GMD');             // GMD courses, criteria, elements
  const units = cur.units.filter(u => !u.program_id || u.program_id === 'GMD');
  const unitIds = new Set(units.map(u => u.id));
  return { ...base, units, tasks: cur.tasks.filter(t => unitIds.has(t.unit_id)) };
}
