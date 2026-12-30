import { html, raw } from 'hono/html';
import QRCode from 'qrcode';
import { IC, PIC, pattern } from './art.js';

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

export const FONTS = {
  modern: { label: 'Modern', css: 'Figtree' }, retro: { label: 'Retro', css: 'Shrikhand' },
  elegant: { label: 'Elegant', css: 'Playfair' }, hand: { label: 'Handschrift', css: 'Pacifico' },
};
export function onColor(h) {
  const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return .2126 * c[0] + .7152 * c[1] + .0722 * c[2] > .3 ? '#171717' : '#ffffff';
}
export const qrSvg = async text => raw(await QRCode.toString(text, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }));
const date = d => d.toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

export const page = (title, body, { shop, head = '', cls = '', user } = {}) => html`<!DOCTYPE html>
<html lang="de"${shop ? raw(` style="--b:${shop.color};--on:${onColor(shop.color)};--f:${FONTS[shop.font]?.css ?? FONTS.modern.css}"`) : ''}><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${title}</title><link rel="stylesheet" href="/app.css"><link rel="icon" href="/icon.png">${head}</head>
<body class="${cls}">${user ? html`<nav><b>${shop?.name ?? 'Verwaltung'}</b>
${user.role === 'super' ? html`<a href="/admin">Läden</a>` : html`<a href="/scan">Scanner</a>`}
${user.role === 'owner' ? html`<a href="/laden">Laden</a><a href="/laden/gestalten">Gestalten</a>` : ''}<a href="/konto">Konto</a>
<form method="post" action="/logout"><button class="link">Abmelden</button></form></nav>` : ''}${body}</body></html>`;

export const legal = html`<p class="legal"><a href="/datenschutz">Datenschutz</a> <a href="/impressum">Impressum</a></p>`;
export const notice = m => m ? html`<p class="msg ${m.bad ? 'bad' : ''}" role="status">${m.text}</p>` : '';

const img = (shop, kind) => `/bild/${shop.slug}/${kind}?v=${shop[kind + '_v']}`;
// Ohne Logo steht der Name in der Ladenschrift, die Größe richtet sich nach dem längsten Wort
function brand(shop, w) {
  if (shop.logo_v) return html`<div class="mark"><img src="${img(shop, 'logo')}" alt=""></div>`;
  const words = shop.name.split(/\s+/).slice(0, 3), size = Math.min(w / 3.4, w * 1.35 / Math.max(...words.map(x => x.length)));
  return html`<div class="mark" aria-hidden="true" style="font-size:${size.toFixed(1)}px">${words.map(x => html`<span>${x}</span>`)}</div>`;
}
const photo = shop => html`<div class="photo">${shop.photo_v ? html`<img src="${img(shop, 'photo')}" alt="">` : raw(PIC[shop.kind] ?? pattern((KINDS[shop.kind] ?? KINDS.andere).icon))}</div>`;
const dots = (shop, n) => html`<div class="dots" aria-hidden="true">${Array.from({ length: shop.goal }, (_, i) => html`<i class="${i < n ? 'on' : ''}"></i>`)}</div>`;
const state = (shop, card) => { const n = Math.min(card.stamps, shop.goal); return { n, full: n === shop.goal, left: shop.goal - n, extra: card.stamps - n }; };

// Karte des Kunden
export function passView(shop, card, qr) {
  const { n, full, left, extra } = state(shop, card);
  return html`<div class="pass ${full ? 'full' : ''}" data-stamps="${card.stamps}"><div class="h">${brand(shop, 44)}<h1>${shop.name}</h1><b><small>Stempel</small>${n}/${shop.goal}</b></div>${photo(shop)}
<div class="b"><p class="prize">${shop.prize}</p><p>${full ? 'Freigeschaltet. Einfach an der Kasse einlösen.' : left === 1 ? 'Noch 1 Stempel' : `Noch ${left} Stempel`}${extra ? ` (+${extra} für die nächste Karte)` : ''}</p>${dots(shop, n)}
<div class="qr" role="img" aria-label="QR-Code zum Vorzeigen an der Kasse">${qr}</div><p class="code">Code ${card.code}</p></div></div>`;
}

// Karte in der Ansicht des Personals
export function cardView(shop, card) {
  const n = Math.min(card.stamps, shop.goal), full = n === shop.goal, left = shop.goal - n, extra = card.stamps - n;
  const ic = raw(svg((KINDS[shop.kind] ?? KINDS.andere).icon));
  return html`<div class="card g${shop.goal} ${full ? 'full' : ''}" data-stamps="${card.stamps}">
<div class="head"><div class="logo">${shop.logo_v ? html`<img src="${img(shop, 'logo')}" alt="">` : ic}</div><h1>${shop.name}</h1><div class="count">${n}/${shop.goal}</div></div>
<div class="grid" aria-hidden="true">${Array.from({ length: shop.goal }, (_, i) => i < n ? html`<i class="on">${ic}</i>` : html`<i>${i + 1}</i>`)}</div>
<div class="foot"><div><p class="prize">${shop.prize}</p><p>${full ? 'Freigeschaltet. Einfach an der Kasse einlösen.' : left === 1 ? 'Noch 1 Stempel' : `Noch ${left} Stempel`}${extra ? ` (+${extra} für die nächste Karte)` : ''}</p>
${card.first_name ? html`<p class="who">Karte von ${card.first_name}</p>` : ''}${card.birthday ? html`<p class="who"><b>Hat heute Geburtstag</b></p>` : ''}</div></div></div>`;
}

const sheet = (shop, title, content, js) => page(`${title}, ${shop.name}`, html`<main class="sheet"><div class="top"><h1>${title}</h1><a class="x" href="/n/${shop.slug}" aria-label="Zurück zur Ladenseite">${raw(IC.x)}</a></div>${content}</main>${js ? raw(`<script type="module" src="${js}"></script>`) : ''}`, { shop, cls: 'brand' });

export const cardPage = (shop, card, qr, isNew) => page(shop.name, html`<main class="sheet ${isNew ? 'build' : ''}"><div class="top"><h2>${isNew ? `${card.first_name ? card.first_name + ', Ihre' : 'Ihre'} Karte ist fertig` : 'Ihre Karte'}</h2><a class="x" href="/n/${shop.slug}" aria-label="Zur Ladenseite">${raw(IC.x)}</a></div>
<div id="live" data-src="/k/${card.token}/karte">${passView(shop, card, qr)}</div>
<p class="tip">${shop.active ? 'Zeigen Sie den Code an der Kasse vor. Der Stempel erscheint von selbst.' : 'Diese Karte ist derzeit pausiert.'}</p><a class="btn big" href="/n/${shop.slug}">Zur Ladenseite</a>
<details><summary>Karte wiederfinden</summary><p>Legen Sie die Karte auf den Startbildschirm: im Browser-Menü „Teilen“ oder „⋮“ öffnen und „Zum Startbildschirm“ wählen. Wer diesen Link hat, kann die Karte vorzeigen.</p></details>
<details><summary>Karte löschen</summary><p>Alle Stempel und Angaben gehen verloren. Das lässt sich nicht rückgängig machen.</p><form method="post" action="/k/${card.token}/loeschen"><button>Endgültig löschen</button></form></details>
${legal}</main><script type="module" src="/card.js"></script>`, {
  shop, cls: 'brand',
  head: html`<link rel="manifest" href="/k/${card.token}/manifest.json"><link rel="apple-touch-icon" href="/icon/${shop.slug}-180.png"><meta name="apple-mobile-web-app-title" content="${shop.name}"><meta name="theme-color" content="${shop.color}">`,
});

// Ladenseite: Ziel des Aufstellers
export function hubPage(shop, card, m) {
  const st = card && state(shop, card), base = '/n/' + shop.slug;
  const item = (path, ic, c, label) => html`<a class="item" href="${base}/${path}"><span class="ic" style="--c:${c}">${raw(IC[ic])}</span>${label}</a>`;
  const heart = html`<span class="ic" style="--c:#e0244f">${raw(IC.heart)}</span>`;
  const join = shop.ask_name || shop.ask_bday ? item('karte', 'heart', '#e0244f', 'Stempel sammeln') : html`<form method="post" action="${base}"><button class="item">${heart}Stempel sammeln</button></form>`;
  return page(shop.name, html`<main class="hub">${photo(shop)}<div class="id">${brand(shop, 96)}<div><h1>${shop.name}</h1><p>${shop.tagline}</p></div></div><div class="items">${notice(m)}
${card ? html`<div class="prog"><div>${heart}<span>${st.full ? 'Karte voll' : `${st.n} von ${shop.goal} Stempeln`}<small>${shop.prize}</small></span></div>${dots(shop, st.n)}<a class="btn big" href="/k/${card.token}">Karte zeigen</a></div>` : shop.active ? join : html`<p class="msg">Dieser Laden vergibt gerade keine Karten.</p>`}
${shop.menu.length ? item('angebot', 'menu', '#d96a00', shop.menu_label) : ''}${shop.wifi_name ? item('wlan', 'wifi', '#1d8a4a', 'WLAN') : ''}${shop.show_game ? item('sudoku', 'game', '#6a3fd0', 'Sudoku spielen') : ''}${shop.show_box ? item('meinung', 'box', '#1d6fd1', 'Ihre Meinung') : ''}
${shop.instagram ? html`<a class="ig" href="https://www.instagram.com/${shop.instagram}/" rel="noopener">${raw(IC.ig)}@${shop.instagram}</a>` : ''}</div>${legal}</main>`, { shop, cls: 'brand' });
}

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export const joinPage = (shop, m) => sheet(shop, 'Stempel sammeln', html`${notice(m)}<p>${shop.goal} Stempel sammeln: ${shop.prize}</p><form method="post" action="/n/${shop.slug}">
${shop.ask_name ? html`<label>Vorname (freiwillig)<input name="name" maxlength="40" autocomplete="given-name"></label>` : ''}
${shop.ask_bday ? html`<fieldset><legend>Geburtstag (freiwillig)</legend><div class="two"><select name="month" aria-label="Monat"><option value="">Monat</option>${MONTHS.map((x, i) => html`<option value="${i + 1}">${x}</option>`)}</select><select name="day" aria-label="Tag"><option value="">Tag</option>${Array.from({ length: 31 }, (_, i) => html`<option>${i + 1}</option>`)}</select></div><p class="note">Das Personal sieht an Ihrem Geburtstag einen Hinweis.</p></fieldset>` : ''}
<button class="big">Karte holen</button><p class="note">Hinweise zu Ihren Daten stehen im <a href="/datenschutz">Datenschutz</a>.</p></form>`);
export const offerPage = shop => {
  const cats = [...new Set(shop.menu.map(x => x[0]))];
  return sheet(shop, shop.menu_label, html`${cats.length > 1 ? html`<nav class="chips" aria-label="Bereiche">${cats.map((c, i) => html`<a href="#b${i}">${c || 'Weiteres'}</a>`)}</nav>` : ''}${cats.map((c, i) => html`${c || cats.length > 1 ? html`<h2 id="b${i}">${c || 'Weiteres'}</h2>` : ''}${shop.menu.filter(x => x[0] === c).map(x => html`<div class="dish"><b>${x[1]}</b><b>${x[2]}</b>${x[3] ? html`<span>${x[3]}</span>` : ''}</div>`)}`)}`);
};
export const wifiPage = shop => sheet(shop, 'WLAN', html`<div class="net"><div><small>Netzwerk</small><b>${shop.wifi_name}</b></div></div>
${shop.wifi_pass ? html`<div class="net"><div><small>Passwort</small><b id="pass">${shop.wifi_pass}</b></div><button id="copy" class="dark">Kopieren</button></div><p id="copied" role="status">Öffnen Sie die WLAN-Einstellungen, wählen Sie das Netzwerk und fügen Sie das Passwort ein.</p>` : html`<p>Das Netzwerk braucht kein Passwort.</p>`}`, '/shop.js');
export const gamePage = shop => sheet(shop, 'Sudoku', html`<div class="seg">${[['leicht', 'Leicht'], ['mittel', 'Mittel'], ['schwer', 'Schwer']].map(([k, l]) => html`<button data-lvl="${k}">${l}</button>`)}</div><div id="su"></div><div id="keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => html`<button data-k="${n}">${n}</button>`)}<button data-k="0" aria-label="Feld leeren">⌫</button></div><h2 id="won" role="status"></h2>`, '/sudoku.js');
export const boxPage = shop => sheet(shop, 'Ihre Meinung', html`<form method="post"><label>Was können wir besser machen?<textarea name="body" rows="6" maxlength="1000" required></textarea></label><button class="big">Abschicken</button><p class="note">Ohne Namen. Der Laden sieht nur Ihren Text und den Zeitpunkt.</p></form>`);

export const loginPage = m => page('Anmelden', html`<main class="narrow"><h1>Anmelden</h1>${notice(m)}<form method="post" action="/login">
<label>Benutzername<input name="login" autocomplete="username" autocapitalize="none" required></label>
<label>Passwort<input name="password" type="password" autocomplete="current-password" required></label>
<button class="big">Anmelden</button></form>${legal}</main>`);

export const setupPage = m => page('Passwort festlegen', html`<main class="narrow"><h1>Passwort festlegen</h1><p>Für den Betreiber-Zugang. Dieser Link funktioniert nur einmal.</p>${notice(m)}<form method="post">
<label>Neues Passwort (mindestens 10 Zeichen)<input name="password" type="password" minlength="10" maxlength="200" autocomplete="new-password" required></label>
<label>Passwort wiederholen<input name="again" type="password" minlength="10" maxlength="200" autocomplete="new-password" required></label>
<button class="big">Speichern und anmelden</button></form></main>`);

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
export const shopPage = ({ shop, user, m, stats, staff, log, messages }) => page(shop.name, html`<main class="wide-main">${notice(m)}
<section class="stats">${[[stats.cards, 'Karten'], [stats.stamps, 'Stempel in 30 Tagen'], [stats.redeemed, 'Prämien in 30 Tagen'], [stats.regulars, 'Kunden mit 2 oder mehr Besuchstagen']].map(([n, l]) => html`<div><b>${n}</b>${l}</div>`)}</section>
<div class="cols"><section><h2>Ihre Ladenseite</h2><p>Neue Kunden scannen den Aufsteller und landen auf Ihrer Seite.</p><div class="acts"><a class="btn" href="/laden/gestalten">Seite gestalten</a><a class="btn" href="/n/${shop.slug}">Ansehen</a><a class="btn" href="/laden/aushang">Aufsteller drucken</a></div>
<h2>Meinungen</h2><ul class="list">${messages.length ? messages.map(x => html`<li><span>${x.body}<small>${date(x.created_at)}</small></span><form method="post" action="/laden/meinung/${x.id}/loeschen"><button>Löschen</button></form></li>`) : html`<li>Noch keine Nachrichten</li>`}</ul></section>
<section><h2>Personal</h2><ul class="list">${staff.map(u => html`<li><span>${u.login}${u.active ? '' : ' (gesperrt)'}</span><form method="post" action="/laden/personal/${u.id}/${u.active ? 'sperren' : 'freigeben'}"><button>${u.active ? 'Sperren' : 'Freigeben'}</button></form></li>`)}</ul>
<form method="post" action="/laden/personal"><label>Benutzername<input name="login" pattern="[a-zA-Z0-9._@\\-]{3,40}" title="3 bis 40 Zeichen: Buchstaben, Ziffern, Punkt, Bindestrich" autocomplete="off" autocapitalize="none" required></label>
<label>Passwort (mindestens 10 Zeichen)<input name="password" type="password" minlength="10" maxlength="200" autocomplete="new-password" required></label><button>Zugang anlegen</button></form>
<p class="note">Ein vorhandener Benutzername bekommt das neue Passwort.</p>
<h2>Letzte Vorgänge</h2><ul class="list">${log.length ? log.map(e => html`<li class="${e.undone_at ? 'undone' : ''}"><span>${e.type === 'stamp' ? (e.delta === 1 ? '1 Stempel' : `${e.delta} Stempel`) : 'Prämie eingelöst'}${e.undone_at ? ', zurückgenommen' : ''}<small>${e.login ?? 'gelöschter Zugang'}, Karte ${e.code ?? 'gelöscht'}</small></span><time>${date(e.created_at)}</time></li>`) : html`<li>Noch keine Vorgänge</li>`}</ul></section></div></main>`, { shop, user });

const chk = (name, on, label) => html`<label class="ck"><input type="checkbox" name="${name}" value="1" ${on ? raw('checked') : ''}>${label}</label>`;
const imageField = (shop, kind, label) => html`<label>${label} (PNG oder JPG)<input type="file" data-img="${kind}" accept="image/png,image/jpeg,image/webp"></label><input type="hidden" name="${kind}" value="keep">
<div class="logorow"><img data-preview="${kind}" alt="${label}, aktuell" ${shop[kind + '_v'] ? raw(`src="${img(shop, kind)}"`) : raw('hidden')}><button type="button" data-del="${kind}" ${shop[kind + '_v'] ? '' : raw('hidden')}>Entfernen</button></div>`;
const menuRow = (x = ['', '', '', '']) => html`<div class="mrow"><div class="two">${[['Bereich', 40], ['Name', 60], ['Preis', 20], ['Beschreibung, Allergene', 200]].map(([l, max], i) => html`<label>${l}<input name="m${i}" value="${x[i]}" maxlength="${max}" autocomplete="off"></label>`)}</div><button type="button" data-rm>Entfernen</button></div>`;
export const designPage = (shop, user, m) => page('Gestalten', html`<main class="wide-main">${notice(m)}<div class="design"><form method="post" action="/laden/gestalten" id="design">
<h2>Laden</h2><label>Name<input name="name" value="${shop.name}" maxlength="40" required></label><label>Untertitel<input name="tagline" value="${shop.tagline}" maxlength="60" placeholder="z. B. Kaffee, Frühstück, Kuchen"></label>
<div class="two"><label>Farbe<input name="color" type="color" value="${shop.color}"></label><label>Schrift im Logo<select name="font">${Object.entries(FONTS).map(([k, f]) => opt(k, f.label, shop.font))}</select></label></div>
<label>Branche (Symbol und Zeichnung)<select name="kind">${Object.entries(KINDS).map(([k, x]) => opt(k, x.label, shop.kind))}</select></label>
${imageField(shop, 'photo', 'Titelbild')}${imageField(shop, 'logo', 'Logo')}
<h2>Stempelkarte</h2><label>Prämie<input name="prize" value="${shop.prize}" maxlength="60" required></label>
<div class="two"><label>Stempel bis zur Prämie<select name="goal">${[6, 8, 10, 12].map(n => opt(n, n, shop.goal))}</select></label><label>Sperrzeit zwischen Stempeln (Min.)<input name="cooldown" type="number" min="0" max="1440" value="${shop.cooldown_min}" required></label></div><p class="note">Eine andere Stempelzahl gilt sofort auch für bestehende Karten.</p>
<h3>Bei der Anmeldung abfragen</h3>${chk('ask_name', shop.ask_name, 'Vorname')}${chk('ask_bday', shop.ask_bday, 'Geburtstag')}<p class="note">Beides ist für Kunden freiwillig. Ohne Haken bekommen sie ihre Karte sofort.</p>
<h2>Weitere Knöpfe</h2>${chk('show_game', shop.show_game, 'Sudoku')}${chk('show_box', shop.show_box, 'Ihre Meinung')}
<div class="two"><label>WLAN-Name<input name="wifi_name" value="${shop.wifi_name}" maxlength="32" autocomplete="off"></label><label>WLAN-Passwort<input name="wifi_pass" value="${shop.wifi_pass}" maxlength="63" autocomplete="off"></label></div><p class="note">Nur das Gäste-WLAN eintragen: Jeder mit dem Link zur Seite kann das Passwort sehen. Leer blendet den Knopf aus.</p>
<label>Instagram-Name ohne @<input name="instagram" value="${shop.instagram}" maxlength="30" pattern="[A-Za-z0-9._]{1,30}" autocapitalize="none" autocomplete="off"></label>
<h2>Karte oder Preisliste</h2><label>Beschriftung des Knopfs<input name="menu_label" value="${shop.menu_label}" maxlength="30" required></label><div id="rows">${shop.menu.map(x => menuRow(x))}</div><template id="row">${menuRow()}</template><p><button type="button" id="add">Eintrag hinzufügen</button></p><p class="note">Ohne Einträge erscheint der Knopf nicht. Zeilen ohne Namen werden nicht gespeichert.</p>
<div class="savebar"><button class="big">Speichern</button></div></form>
<aside><iframe src="/n/${shop.slug}" title="Vorschau der Ladenseite"></iframe><p class="note">Vorschau, aktualisiert sich nach dem Speichern.</p></aside></div></main><script type="module" src="/shop.js"></script>`, { shop, user });

export const posterPage = (shop, qr) => page('Aufsteller', html`<main class="poster">${brand(shop, 300)}<h1>${shop.name}</h1><p class="lead">${shop.goal} Stempel sammeln: ${shop.prize}</p><div class="qr">${qr}</div><p class="lead">Scannen und Karte holen</p><p>Kostenlos, ohne App und ohne Anmeldung</p></main>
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
