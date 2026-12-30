// Holt den Stand alle 3 Sekunden, solange die Karte sichtbar ist
const live = document.getElementById('live');
let busy = false, last = live.innerHTML;
async function refresh() {
  if (busy || document.hidden) return;
  busy = true;
  try {
    const r = await fetch(live.dataset.src);
    if (r.status === 404) return location.reload();
    if (!r.ok) return;
    const before = +live.firstElementChild.dataset.stamps, t = document.createElement('template');
    t.innerHTML = await r.text();
    const next = t.content.firstElementChild, on = next.querySelectorAll('.on');
    if (next.outerHTML === last) return;
    last = next.outerHTML;
    if (+next.dataset.stamps > before) on.forEach((e, i) => i >= before && e.classList.add('new'));
    document.querySelector('.build')?.classList.remove('build'); // sonst baut sich die Karte bei jedem Stempel neu auf
    live.replaceChildren(next);
  } catch { /* offline: nächster Versuch folgt */ } finally { busy = false; }
}
last = live.firstElementChild.outerHTML;
setInterval(refresh, 3000);
document.addEventListener('visibilitychange', refresh);
// Aufbau-Animation nur beim ersten Öffnen
if (location.search) history.replaceState(null, '', location.pathname);
