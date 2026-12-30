const $ = id => document.getElementById(id);
$('print')?.addEventListener('click', () => print());
$('file')?.addEventListener('change', e => {
  const f = e.target.files[0]; if (!f) return;
  const u = URL.createObjectURL(f), i = new Image();
  i.onload = () => {
    const q = Math.min(1, 180 / Math.max(i.width, i.height)), c = document.createElement('canvas');
    c.width = Math.max(1, i.width * q); c.height = Math.max(1, i.height * q);
    c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
    set(c.toDataURL('image/png')); URL.revokeObjectURL(u);
  };
  i.onerror = () => { e.target.value = ''; e.target.setCustomValidity('Dieses Bild lässt sich nicht öffnen.'); e.target.reportValidity(); e.target.setCustomValidity(''); };
  i.src = u;
});
$('nologo')?.addEventListener('click', () => { $('file').value = ''; set(''); });
function set(v) { $('logo').value = v; if (v) $('preview').src = v; $('preview').hidden = $('nologo').hidden = !v; }
