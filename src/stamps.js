import { randomInt } from 'node:crypto';
import { secret } from './auth.js';
import { one, tx } from './db.js';

export class Refused extends Error {
  constructor(message, status = 409) { super(message); this.status = status; }
}

const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // ohne I, L, O, 0, 1
export async function createCard(shopId, { name = '', month = null, day = null } = {}) {
  for (let i = 0; i < 5; i++) {
    const code = Array.from({ length: 6 }, () => ABC[randomInt(ABC.length)]).join('');
    const c = await one(`insert into cards (shop_id, token, code, first_name, bday_month, bday_day) values ($1, $2, $3, $4, $5, $6)
      on conflict do nothing returning *`, [shopId, secret(), code, name, month, day]);
    if (c) return c;
  }
  throw new Error('Kein freier Kartencode');
}

// Findet eine Karte nur im eigenen Laden, per QR-Inhalt oder sechsstelligem Code
export function findCard(shopId, input) {
  const s = String(input ?? '').trim();
  const token = s.match(/\/k\/([\w-]{22})(?:[/?#]|$)/)?.[1];
  if (token) return one('select * from cards where shop_id = $1 and token = $2', [shopId, token]);
  return one('select * from cards where shop_id = $1 and code = $2', [shopId, s.toUpperCase().replace(/[\s-]/g, '')]);
}

const lastEvent = (c, cardId) => c.query(
  `select *, created_at > now() - interval '10 minutes' as fresh from events
   where card_id = $1 and undone_at is null order by id desc limit 1`, [cardId]).then(r => r.rows[0]);

// Sperrt die Karte, damit zwei Geräte nicht gleichzeitig buchen können
const withCard = (shopId, cardId, fn) => tx(async c => {
  const shop = (await c.query('select * from shops where id = $1', [shopId])).rows[0];
  if (!shop?.active) throw new Refused('Dieser Laden ist derzeit gesperrt.', 403);
  const card = (await c.query('select * from cards where id = $1 and shop_id = $2 for update', [cardId, shopId])).rows[0];
  if (!card) throw new Refused('Karte nicht gefunden.', 404);
  await fn(c, card, shop);
  return (await c.query('select * from cards where id = $1', [card.id])).rows[0];
});

async function book(c, card, user, type, delta, requestId) {
  await c.query(`insert into events (shop_id, card_id, user_id, type, delta, request_id)
    values ($1, $2, $3, $4, $5, $6)`, [card.shop_id, card.id, user.id, type, delta, requestId]);
  await c.query('update cards set stamps = stamps + $2 where id = $1', [card.id, delta]);
}
const seen = async (c, shopId, requestId) =>
  (await c.query('select 1 from events where shop_id = $1 and request_id = $2', [shopId, requestId])).rowCount > 0;

export const stamp = (user, cardId, amount, requestId) => withCard(user.shop_id, cardId, async (c, card, shop) => {
  if (await seen(c, shop.id, requestId)) return;
  const { rows: [last] } = await c.query(
    `select ceil(extract(epoch from created_at + $2 * interval '1 minute' - now()) / 60)::int as wait
     from events where card_id = $1 and type = 'stamp' and undone_at is null order by id desc limit 1`, [card.id, shop.cooldown_min]);
  if (last?.wait > 0) throw new Refused(`Gerade erst gestempelt. Wieder möglich in ${last.wait} Min.`);
  await book(c, card, user, 'stamp', amount, requestId);
});

export const redeem = (user, cardId, requestId) => withCard(user.shop_id, cardId, async (c, card, shop) => {
  if (await seen(c, shop.id, requestId)) return;
  if (card.stamps < shop.goal) throw new Refused('Die Karte ist noch nicht voll.');
  await book(c, card, user, 'redeem', -shop.goal, requestId);
});

export const undo = (user, cardId, eventId) => withCard(user.shop_id, cardId, async (c, card) => {
  const { rows: [e] } = await c.query('select * from events where id = $1 and card_id = $2', [eventId, card.id]);
  if (!e) throw new Refused('Vorgang nicht gefunden.', 404);
  if (e.undone_at) return;
  const last = await lastEvent(c, card.id);
  if (last.id !== e.id) throw new Refused('Nur der letzte Vorgang lässt sich zurücknehmen.');
  if (!last.fresh) throw new Refused('Rückgängig geht nur innerhalb von 10 Minuten.');
  await c.query('update events set undone_at = now() where id = $1', [e.id]);
  await c.query('update cards set stamps = stamps - $2 where id = $1', [card.id, e.delta]);
});

export const undoable = async cardId => (await one(
  `select id, fresh from (select id, created_at > now() - interval '10 minutes' as fresh from events
   where card_id = $1 and undone_at is null order by id desc limit 1) x where fresh`, [cardId]))?.id ?? null;
