/*
 * Phone-friendly tables, for every list in the dashboard at once.
 *
 * A table with more columns than fit gets cut off on the right. This labels every cell of each
 * `.table-wrap table` with its column title (data-label="Client") and, only when the table is
 * wider than its box, adds class "rt-stack": the CSS in responsive.css then shows each row as a
 * small card ("CLIENT   Aline Uwase" on its own line). Tables that fit stay normal tables, on any
 * screen; turning a phone or resizing the window re-checks. A table can opt out with class "no-cards".
 */
const TABLES = '.table-wrap table:not(.no-cards)';

function labelTable(table) {
  const head = table.tHead?.rows[table.tHead.rows.length - 1];
  if (!head) return;
  // column titles by position, counting colSpan
  const titles = [];
  for (const th of head.cells) {
    const text = th.textContent.trim();
    for (let i = 0; i < (th.colSpan || 1); i++) titles.push(i === 0 ? text : '');
  }
  for (const body of [...table.tBodies, table.tFoot].filter(Boolean)) {
    for (const row of body.rows) {
      let col = 0;
      for (const td of row.cells) {
        const label = td.colSpan > 1 && td.colSpan >= titles.length - 1 ? '' : titles[col] || '';
        if (td.getAttribute('data-label') !== label) td.setAttribute('data-label', label);
        col += td.colSpan || 1;
      }
    }
  }
  if (!table.classList.contains('rt')) table.classList.add('rt');
  fitTable(table);
}

/** Cards only when the table, laid out as a table, is wider than its box. */
function fitTable(table) {
  const wrap = table.closest('.table-wrap');
  if (!wrap || !wrap.clientWidth) return;
  const was = table.classList.contains('rt-stack');
  if (was) table.classList.remove('rt-stack');
  const tooWide = table.scrollWidth > wrap.clientWidth + 2;
  if (tooWide) table.classList.add('rt-stack');
}

let queued = false;
function run() {
  if (!queued) return;
  queued = false;
  document.querySelectorAll(TABLES).forEach(labelTable);
}
function queue() {
  if (queued) return;
  queued = true;
  // next frame; the timer is a backup for tabs in the background, where frames are paused
  requestAnimationFrame(run);
  setTimeout(run, 150);
}

export function setupResponsiveTables() {
  if (typeof window === 'undefined' || !window.MutationObserver) return;
  new MutationObserver(queue).observe(document.body, { childList: true, subtree: true, characterData: true });
  window.addEventListener('resize', queue);
  window.addEventListener('orientationchange', queue);
  queue();
}
