const $ = id => document.getElementById(id), video = document.querySelector('video');
const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
let card = null, busy = false, stream = null, miss = { text: '', at: 0 };

async function api(path, data) {
  let r;
  try { r = await fetch('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); }
  catch { throw new Error('Keine Verbindung. Bitte noch einmal versuchen.'); }
  if (r.status === 401) { location.href = '/login'; throw new Error('Bitte neu anmelden.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? 'Serverfehler. Bitte noch einmal versuchen.');
  return j;
}
function say(text, bad) { $('msg').textContent = text; $('msg').hidden = !text; $('msg').classList.toggle('bad', !!bad); }
function show(c, done) {
  card = c;
  $('find').hidden = true; $('hit').hidden = false;
  $('view').innerHTML = c.html; // vom eigenen Server, dort maskiert
  $('redeem').hidden = !c.full; $('give').hidden = !!done; $('undo').hidden = !(done && c.undo);
}
const lookup = async code => { show(await api('karte', { code })); say(''); };
// Eine Vorgangs-ID bleibt bei Netzfehlern gleich, damit ein zweiter Versuch nicht doppelt bucht
let pending = null;
async function act(path, data, done) {
  if (busy) return;
  busy = true;
  const key = path + JSON.stringify(data);
  if (pending?.key !== key) pending = { key, request: uuid() };
  try { const c = await api(path, { id: card.id, request: pending.request, ...data }); pending = null; show(c, true); say(done); }
  catch (e) { say(e.message, true); }
  finally { busy = false; }
}
function uuid() {
  const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
  return [...b].map(x => x.toString(16).padStart(2, '0')).join('').replace(/(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}
document.querySelector('.nums').onclick = e => { const n = +e.target.dataset.n; if (n) act('stempeln', { amount: n }, n === 1 ? '1 Stempel vergeben.' : n + ' Stempel vergeben.'); };
$('redeem').onclick = () => act('einloesen', {}, 'Eingelöst: ' + $('scan').dataset.prize);
$('undo').onclick = async () => {
  if (busy) return;
  busy = true;
  try { show(await api('rueckgaengig', { id: card.id, event: String(card.undo) })); say('Zurückgenommen.'); }
  catch (e) { say(e.message, true); } finally { busy = false; }
};
$('next').onclick = () => { card = pending = null; miss = { text: '', at: 0 }; $('hit').hidden = true; $('find').hidden = false; hint('Kundenkarte in den Rahmen halten.'); $('code').value = ''; start(); };
$('manual').onsubmit = async e => {
  e.preventDefault();
  if (busy || !$('code').value.trim()) return;
  busy = true;
  try { await lookup($('code').value); } catch (x) { hint(x.message, true); } finally { busy = false; }
};
function hint(t, bad) { $('hint').textContent = t; $('hint').classList.toggle('bad', !!bad); }

async function start() {
  if (stream?.getVideoTracks()[0]?.readyState === 'live') { video.play().catch(() => {}); return; }
  if (!navigator.mediaDevices?.getUserMedia) return hint('Kamera nicht verfügbar. Die Seite braucht https. Sie können den Code eintippen.', true);
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } });
    video.srcObject = stream; await video.play();
    $('start').hidden = true; localStorage.setItem('kamera', '1');
  } catch (e) {
    $('start').hidden = false;
    hint(e.name === 'NotAllowedError' ? 'Kamera nicht erlaubt. Bitte in den Browser-Einstellungen freigeben oder den Code eintippen.' : 'Kamera lässt sich nicht starten. Sie können den Code eintippen.', true);
  }
}
$('start').onclick = start;
if (localStorage.getItem('kamera')) start();
document.addEventListener('visibilitychange', () => { if (!document.hidden && stream && !card) start(); });

setInterval(async () => {
  if (card || busy || document.hidden || video.readyState < 2 || !video.videoWidth) return;
  // Mittleres Quadrat, wie im Bild angezeigt
  const s = Math.min(video.videoWidth, video.videoHeight), out = Math.min(s, 640);
  canvas.width = canvas.height = out;
  ctx.drawImage(video, (video.videoWidth - s) / 2, (video.videoHeight - s) / 2, s, s, 0, 0, out, out);
  const text = jsQR(ctx.getImageData(0, 0, out, out).data, out, out, { inversionAttempts: 'dontInvert' })?.data;
  if (!text || (text === miss.text && Date.now() - miss.at < 3000)) return;
  busy = true;
  try { await lookup(text); navigator.vibrate?.(60); }
  catch (e) { miss = { text, at: Date.now() }; hint(e.message, true); }
  finally { busy = false; }
}, 180);
