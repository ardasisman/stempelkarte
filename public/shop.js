const $ = id => document.getElementById(id);
$('print')?.addEventListener('click', () => print());
$('copy')?.addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('pass').textContent); $('copied').textContent = 'Passwort kopiert. Jetzt in den WLAN-Einstellungen einfügen.'; }
  catch { $('copied').textContent = 'Kopieren nicht möglich. Bitte das Passwort abtippen.'; }
});

const design = $('design');
if (design) {
  let dirty = false;
  const set = (kind, v) => {
    dirty = true;
    design.elements[kind].value = v;
    const p = design.querySelector(`[data-preview=${kind}]`), d = design.querySelector(`[data-del=${kind}]`);
    if (v) p.src = v;
    p.hidden = d.hidden = !v;
  };
  design.addEventListener('input', () => { dirty = true; });
  design.addEventListener('submit', () => { dirty = false; });
  addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });
  design.addEventListener('change', e => {
    const kind = e.target.dataset.img, f = e.target.files?.[0];
    if (!kind || !f) return;
    const u = URL.createObjectURL(f), i = new Image();
    i.onload = () => {
      const q = Math.min(1, (kind === 'photo' ? 1000 : 300) / Math.max(i.width, i.height)), c = document.createElement('canvas');
      c.width = Math.max(1, i.width * q); c.height = Math.max(1, i.height * q);
      c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
      set(kind, kind === 'photo' ? c.toDataURL('image/jpeg', .8) : c.toDataURL('image/png'));
      URL.revokeObjectURL(u);
    };
    i.onerror = () => { e.target.value = ''; e.target.setCustomValidity('Dieses Bild lässt sich nicht öffnen.'); e.target.reportValidity(); e.target.setCustomValidity(''); };
    i.src = u;
  });
  design.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.del) { design.querySelector(`[data-img=${b.dataset.del}]`).value = ''; set(b.dataset.del, ''); }
    else if ('rm' in b.dataset) { b.closest('.mrow').remove(); dirty = true; }
    else if (b.id === 'add') {
      const last = $('rows').lastElementChild?.querySelector('[name=m0]').value ?? '';
      $('rows').append($('row').content.cloneNode(true));
      const row = $('rows').lastElementChild; row.querySelector('[name=m0]').value = last; row.querySelector('[name=m1]').focus(); dirty = true;
    }
  });
}
