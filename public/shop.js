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
    draw();
  };
  // Vorschau der Karte
  const f = design.elements, pv = $('pv'), root = document.documentElement.style;
  const FONT = { modern: 'Figtree', retro: 'Shrikhand', elegant: 'Playfair', hand: 'Pacifico' };
  const on = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2] > .3 ? '#171717' : '#ffffff'; };
  const el = (tag, props) => Object.assign(document.createElement(tag), props);
  const picture = kind => { const p = design.querySelector(`[data-preview=${kind}]`); return p.hidden ? null : el('img', { src: p.src, alt: '' }); };
  function draw() {
    for (const k of ['name', 'prize', 'goal']) pv.querySelector(`[data-pv=${k}]`).textContent = f[k].value;
    root.setProperty('--b', f.color.value); root.setProperty('--on', on(f.color.value)); root.setProperty('--f', FONT[f.font.value]);
    design.querySelectorAll('[data-color]').forEach(b => b.setAttribute('aria-pressed', b.dataset.color === f.color.value));
    pv.querySelector('.dots').replaceChildren(...Array.from({ length: +f.goal.value }, (_, i) => el('i', { className: i < 3 ? 'on' : '' })));
    pv.querySelector('.photo').replaceChildren(picture('photo') ?? document.querySelector(`[data-pic=${f.kind.value}]`).content.cloneNode(true));
    const words = f.name.value.trim().split(/\s+/).slice(0, 3), mark = pv.querySelector('.mark'), logo = picture('logo');
    mark.style.fontSize = Math.min(44 / 3.4, 44 * 1.35 / Math.max(1, ...words.map(w => w.length))) + 'px';
    mark.replaceChildren(...(logo ? [logo] : words.map(w => el('span', { textContent: w }))));
  }
  draw(); // nach „Zurück“ füllt der Browser die Felder mit den letzten Eingaben
  design.addEventListener('input', () => { dirty = true; draw(); });
  design.addEventListener('submit', () => { dirty = false; });
  addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });
  design.addEventListener('change', e => {
    const kind = e.target.dataset.img, file = e.target.files?.[0];
    if (!kind || !file) return;
    const u = URL.createObjectURL(file), i = new Image();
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
    if (b.dataset.color) { f.color.value = b.dataset.color; dirty = true; draw(); }
    else if (b.dataset.del) { design.querySelector(`[data-img=${b.dataset.del}]`).value = ''; set(b.dataset.del, ''); }
    else if ('rm' in b.dataset) { b.closest('.mrow').remove(); dirty = true; }
    else if (b.id === 'add') {
      const last = $('rows').lastElementChild?.querySelector('[name=m0]').value ?? '';
      $('rows').append($('row').content.cloneNode(true));
      const row = $('rows').lastElementChild; row.querySelector('[name=m0]').value = last; row.querySelector('[name=m1]').focus(); dirty = true;
    }
  });
}
