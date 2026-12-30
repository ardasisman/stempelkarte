import { html, raw } from 'hono/html';
import QRCode from 'qrcode';

const svg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
export const KINDS = {
  cafe: { label: 'Café', prize: 'Ein Kaffee gratis', icon: '<path d="M4 9h12v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 10h2a2.5 2.5 0 0 1 0 6h-2M8 3v3M12 3v3"/>' },
  friseur: { label: 'Friseur', prize: '10 € auf den nächsten Schnitt', icon: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.5 7.7 20 17M8.5 16.3 20 7"/>' },
  doener: { label: 'Döner', prize: 'Ein Döner gratis', icon: '<path d="M12 2v3M12 19v3M6 5h12l-3 14H9zM7 10h10M8 14.5h8"/>' },
  eis: { label: 'Eisdiele', prize: 'Zwei Kugeln gratis', icon: '<path d="M7 11a5 5 0 1 1 10 0M5.5 11h13L12 22z"/>' },
  back: { label: 'Bäckerei', prize: 'Ein Brot gratis', icon: '<path d="M3 12c0-4 4-6 9-6s9 2 9 6c0 1.5-1 2-1 2v4H4v-4s-1-.5-1-2zM9 10v3M13 10v3M17 11v2"/>' },
  wasch: { label: 'Waschanlage', prize: 'Eine Wäsche gratis', icon: '<path d="M3 17v-4l2-5h14l2 5v4zM3 13h18M6 17v2M18 17v2M8 3v1M12 3v1M16 3v1"/>' },
  andere: { label: 'Andere', prize: 'Eine Überraschung', icon: '<path d="m12 3 2.700 5.600 6.100.9-4.400 4.300 1 6.100L12 17l-5.400 2.900 1-6.100L3.200 9.500l6.100-.9z"/>' },
};

export function onColor(h) {
  const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return .2126 * c[0] + .7152 * c[1] + .0722 * c[2] > .3 ? '#171717' : '#ffffff';
}
export const qrSvg = async text => raw(await QRCode.toString(text, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }));
const date = d => d.toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

export const page = (title, body, { shop, head = '', cls = '', user } = {}) => html`<!DOCTYPE html>
<html lang="de"${shop ? raw(` style="--b:${shop.color};--on:${onColor(shop.color)}"`) : ''}><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${title}</title><link rel="stylesheet" href="/app.css"><link rel="icon" href="/icon.png">${head}</head>
<body class="${cls}">${user ? html`<nav><b>${shop?.name ?? 'Verwaltung'}</b>
${user.role === 'super' ? html`<a href="/admin">Läden</a>` : html`<a href="/scan">Scanner</a>`}
${user.role === 'owner' ? html`<a href="/laden">Laden</a>` : ''}<a href="/konto">Konto</a>
<form method="post" action="/logout"><button class="link">Abmelden</button></form></nav>` : ''}${body}</body></html>`;

export const legal = html`<p class="legal"><a href="/datenschutz">Datenschutz</a> <a href="/impressum">Impressum</a></p>`;
export const notice = m => m ? html`<p class="msg ${m.bad ? 'bad' : ''}" role="status">${m.text}</p>` : '';

export function cardView(shop, card, qr) {
  const n = Math.min(card.stamps, shop.goal), full = n === shop.goal, left = shop.goal - n, extra = card.stamps - n;
  const ic = raw(svg((KINDS[shop.kind] ?? KINDS.andere).icon));
  return html`<div class="card g${shop.goal} ${full ? 'full' : ''}" data-stamps="${card.stamps}">
<div class="head"><div class="logo">${shop.logo ? html`<img src="${shop.logo}" alt="">` : ic}</div><h1>${shop.name}</h1><div class="count">${n}/${shop.goal}</div></div>
<div class="grid" aria-hidden="true">${Array.from({ length: shop.goal }, (_, i) => i < n ? html`<i class="on">${ic}</i>` : html`<i>${i + 1}</i>`)}</div>
<div class="foot"><div><p class="prize">${shop.prize}</p><p>${full ? 'Freigeschaltet. Einfach an der Kasse einlösen.' : left === 1 ? 'Noch 1 Stempel' : `Noch ${left} Stempel`}${extra ? ` (+${extra} für die nächste Karte)` : ''}</p>
${qr ? html`<p class="code">Code ${card.code}</p>` : ''}</div>${qr ? html`<div class="qr" role="img" aria-label="QR-Code zum Vorzeigen an der Kasse">${qr}</div>` : ''}</div></div>`;
}

export const cardPage = (shop, card, qr) => page(shop.name, html`<main class="stage"><div id="live" data-src="/k/${card.token}/karte">${cardView(shop, card, qr)}</div>
<p class="tip">${shop.active ? 'Zeigen Sie den Code an der Kasse vor. Der Stempel erscheint von selbst.' : 'Diese Karte ist derzeit pausiert.'}</p>
<details><summary>Karte wiederfinden</summary><p>Legen Sie die Karte auf den Startbildschirm: im Browser-Menü „Teilen“ oder „⋮“ öffnen und „Zum Startbildschirm“ wählen. Wer diesen Link hat, kann die Karte vorzeigen.</p></details>
<details><summary>Karte löschen</summary><p>Alle Stempel gehen verloren. Das lässt sich nicht rückgängig machen.</p><form method="post" action="/k/${card.token}/loeschen"><button>Endgültig löschen</button></form></details>
${legal}</main><script type="module" src="/card.js"></script>`, {
  shop, cls: 'brand',
  head: html`<link rel="manifest" href="/k/${card.token}/manifest.json"><link rel="apple-touch-icon" href="/icon/${shop.slug}-180.png"><meta name="apple-mobile-web-app-title" content="${shop.name}"><meta name="theme-color" content="${shop.color}">`,
});

export const joinPage = shop => page(shop.name, html`<main class="stage"><div>${cardView(shop, { stamps: 0 })}</div>
${shop.active ? html`<form method="post" class="wide"><button class="big">Karte holen</button></form><p class="tip">Kostenlos, ohne App und ohne Anmeldung.</p>` : html`<p class="tip">Dieser Laden vergibt gerade keine Karten.</p>`}${legal}</main>`, { shop, cls: 'brand' });

export const loginPage = m => page('Anmelden', html`<main class="narrow"><h1>Anmelden</h1>${notice(m)}<form method="post" action="/login">
<label>Benutzername<input name="login" autocomplete="username" autocapitalize="none" required></label>
<label>Passwort<input name="password" type="password" autocomplete="current-password" required></label>
<button class="big">Anmelden</button></form>${legal}</main>`);

export const scanPage = (shop, user) => page('Scanner', html`<main class="narrow" id="scan" data-prize="${shop.prize}">
<section id="find"><div class="cam"><video playsinline muted></video><button id="start" class="big">Kamera starten</button></div>
<p id="hint" role="status">Kundenkarte in den Rahmen halten.</p>
<form id="manual"><label>Oder Code eintippen<input id="code" maxlength="7" autocomplete="off" autocapitalize="characters" placeholder="z. B. K7P2XA"></label><button>Suchen</button></form></section>
<section id="hit" hidden><div id="view"></div><p id="msg" class="msg" role="status" hidden></p>
<button id="redeem" class="big accent" hidden>Prämie einlösen</button>
<div id="give"><p>Wie viele Stempel?</p><div class="nums">${[1, 2, 3, 4, 5].map(n => html`<button data-n="${n}">${n}</button>`)}</div></div>
<button id="undo" hidden>Rückgängig</button><button id="next" class="big">Nächster Kunde</button></section></main>
<script src="/jsqr.js"></script><script type="module" src="/scan.js"></script>`, { shop, user });

const opt = (v, l, cur) => html`<option value="${v}" ${v == cur ? raw('selected') : ''}>${l}</option>`;
export const shopPage = ({ shop, user, m, stats, staff, log }) => page(shop.name, html`<main class="wide-main">${notice(m)}
<section class="stats">${[[stats.cards, 'Karten'], [stats.stamps, 'Stempel in 30 Tagen'], [stats.redeemed, 'Prämien in 30 Tagen'], [stats.regulars, 'Kunden mit 2 oder mehr Besuchstagen']].map(([n, l]) => html`<div><b>${n}</b>${l}</div>`)}</section>
<div class="cols"><section><h2>Karte gestalten</h2><form method="post" action="/laden" id="design">
<label>Ladenname<input name="name" value="${shop.name}" maxlength="40" required></label>
<label>Prämie<input name="prize" value="${shop.prize}" maxlength="60" required></label>
<div class="two"><label>Symbol<select name="kind">${Object.entries(KINDS).map(([k, v]) => opt(k, v.label, shop.kind))}</select></label>
<label>Farbe<input name="color" type="color" value="${shop.color}"></label>
<label>Stempel bis zur Prämie<select name="goal">${[6, 8, 10, 12].map(n => opt(n, n, shop.goal))}</select></label>
<label>Sperrzeit zwischen Stempeln (Min.)<input name="cooldown" type="number" min="0" max="1440" value="${shop.cooldown_min}" required></label></div>
<p class="note">Eine andere Stempelzahl gilt sofort auch für bestehende Karten.</p>
<label>Logo (PNG oder JPG)<input type="file" id="file" accept="image/png,image/jpeg,image/webp"></label><input type="hidden" name="logo" id="logo" value="${shop.logo}">
<div class="logorow"><img id="preview" alt="Aktuelles Logo" ${shop.logo ? raw(`src="${shop.logo}"`) : raw('hidden')}><button type="button" id="nologo" ${shop.logo ? '' : raw('hidden')}>Logo entfernen</button></div>
<button class="big">Speichern</button></form>
<h2>Aufsteller für die Kasse</h2><p>Neue Kunden scannen ihn und haben sofort ihre Karte.</p><a class="btn" href="/laden/aushang">Aufsteller öffnen und drucken</a></section>
<section><h2>Personal</h2><ul class="list">${staff.map(u => html`<li><span>${u.login}${u.active ? '' : ' (gesperrt)'}</span><form method="post" action="/laden/personal/${u.id}/${u.active ? 'sperren' : 'freigeben'}"><button>${u.active ? 'Sperren' : 'Freigeben'}</button></form></li>`)}</ul>
<form method="post" action="/laden/personal"><label>Benutzername<input name="login" pattern="[a-zA-Z0-9._@\\-]{3,40}" title="3 bis 40 Zeichen: Buchstaben, Ziffern, Punkt, Bindestrich" autocomplete="off" autocapitalize="none" required></label>
<label>Passwort (mindestens 10 Zeichen)<input name="password" type="password" minlength="10" maxlength="200" autocomplete="new-password" required></label><button>Zugang anlegen</button></form>
<p class="note">Ein vorhandener Benutzername bekommt das neue Passwort.</p>
<h2>Letzte Vorgänge</h2><ul class="list">${log.length ? log.map(e => html`<li class="${e.undone_at ? 'undone' : ''}"><span>${e.type === 'stamp' ? (e.delta === 1 ? '1 Stempel' : `${e.delta} Stempel`) : 'Prämie eingelöst'}${e.undone_at ? ', zurückgenommen' : ''}<small>${e.login ?? 'gelöschter Zugang'}, Karte ${e.code ?? 'gelöscht'}</small></span><time>${date(e.created_at)}</time></li>`) : html`<li>Noch keine Vorgänge</li>`}</ul></section></div></main>
<script type="module" src="/shop.js"></script>`, { shop, user });

export const posterPage = (shop, qr) => page('Aufsteller', html`<main class="poster"><h1>${shop.name}</h1><p class="lead">${shop.goal} Stempel sammeln: ${shop.prize}</p><div class="qr">${qr}</div><p class="lead">Scannen und Karte holen</p><p>Kostenlos, ohne App und ohne Anmeldung</p></main>
<p class="noprint"><button id="print" class="big">Drucken</button><a href="/laden">Zurück</a></p><script type="module" src="/shop.js"></script>`, { shop, cls: 'posterbody' });

export const accountPage = (user, shop, m) => page('Konto', html`<main class="narrow"><h1>${user.login}</h1>${notice(m)}<form method="post" action="/konto"><h2>Passwort ändern</h2>
<label>Bisheriges Passwort<input name="old" type="password" autocomplete="current-password" required></label>
<label>Neues Passwort (mindestens 10 Zeichen)<input name="password" type="password" minlength="10" maxlength="200" autocomplete="new-password" required></label><button class="big">Ändern</button></form></main>`, { user, shop });

export const adminPage = ({ user, shops, m }) => page('Läden', html`<main class="wide-main">${notice(m)}<div class="cols"><section><h2>Läden</h2><ul class="list">${shops.length ? shops.map(s => html`<li><span><a href="/n/${s.slug}">${s.name}</a>${s.active ? '' : ' (gesperrt)'}<small>${s.cards} Karten, ${s.stamps} Stempel in 30 Tagen, Inhaber: ${s.owner}</small></span><form method="post" action="/admin/${s.id}/${s.active ? 'sperren' : 'freigeben'}"><button>${s.active ? 'Sperren' : 'Freigeben'}</button></form></li>`) : html`<li>Noch keine Läden</li>`}</ul></section>
<section><h2>Laden anlegen</h2><form method="post" action="/admin"><label>Ladenname<input name="name" maxlength="40" required></label>
<label>Branche<select name="kind">${Object.entries(KINDS).map(([k, v]) => opt(k, v.label))}</select></label>
<label>Benutzername des Inhabers<input name="login" pattern="[a-zA-Z0-9._@\\-]{3,40}" autocomplete="off" autocapitalize="none" required></label><button class="big">Anlegen</button></form>
<h2>Passwort zurücksetzen</h2><form method="post" action="/admin/passwort"><label>Benutzername des Inhabers<input name="login" autocomplete="off" autocapitalize="none" required></label><button>Neues Passwort erzeugen</button></form></section></div></main>`, { user });

export const textPage = (title, text) => page(title, html`<main class="narrow text"><h1>${title}</h1>${text.trim().split(/\n\s*\n/).map(p => p.startsWith('## ') ? html`<h2>${p.slice(3)}</h2>` : html`<p>${p}</p>`)}</main>`);
export const plain = (title, text) => page(title, html`<main class="narrow"><h1>${title}</h1><p>${text}</p></main>`);
