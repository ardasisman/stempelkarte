create table if not exists shops (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  kind text not null default 'cafe',
  prize text not null,
  goal int not null default 10 check (goal in (6, 8, 10, 12)),
  color text not null default '#7a2e3a',
  cooldown_min int not null default 3 check (cooldown_min between 0 and 1440),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid references shops on delete cascade,
  login text not null unique,
  password text not null,
  role text not null check (role in ('super', 'owner', 'staff')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check ((role = 'super') = (shop_id is null))
);
create table if not exists sessions (
  token_hash text primary key,
  user_id uuid not null references users on delete cascade,
  expires_at timestamptz not null
);
create table if not exists cards (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops on delete cascade,
  token text not null unique,
  code text not null,
  stamps int not null default 0 check (stamps >= 0),
  created_at timestamptz not null default now(),
  unique (shop_id, code)
);
-- Protokoll. Löscht ein Kunde seine Karte, bleibt der Vorgang ohne Kartenbezug für die Statistik.
create table if not exists events (
  id bigint generated always as identity primary key,
  shop_id uuid not null references shops on delete cascade,
  card_id uuid references cards on delete set null,
  user_id uuid references users on delete set null,
  type text not null check (type in ('stamp', 'redeem')),
  delta int not null,
  request_id uuid not null,
  undone_at timestamptz,
  created_at timestamptz not null default now(),
  unique (shop_id, request_id)
);
-- Ladenseite. "add column if not exists", damit auch bestehende Datenbanken mitwachsen.
alter table shops add column if not exists tagline text not null default '';
alter table shops add column if not exists font text not null default 'modern';
alter table shops add column if not exists logo_v int not null default 0;  -- 0 = kein Bild, sonst Version für den Browser-Cache
alter table shops add column if not exists photo_v int not null default 0;
alter table shops add column if not exists menu_label text not null default 'Speisekarte';
alter table shops add column if not exists menu jsonb not null default '[]'; -- [[Bereich, Name, Preis, Beschreibung], ...]
alter table shops add column if not exists wifi_name text not null default '';
alter table shops add column if not exists wifi_pass text not null default '';
alter table shops add column if not exists instagram text not null default '';
alter table shops add column if not exists show_game boolean not null default true;
alter table shops add column if not exists show_box boolean not null default true;
alter table shops add column if not exists ask_name boolean not null default true;
alter table shops add column if not exists ask_bday boolean not null default false;
alter table cards add column if not exists first_name text not null default '';
alter table cards add column if not exists bday_month int check (bday_month between 1 and 12);
alter table cards add column if not exists bday_day int check (bday_day between 1 and 31);
create table if not exists images (
  shop_id uuid not null references shops on delete cascade,
  kind text not null check (kind in ('logo', 'photo')),
  mime text not null,
  data bytea not null,
  primary key (shop_id, kind)
);
create table if not exists messages (
  id bigint generated always as identity primary key,
  shop_id uuid not null references shops on delete cascade,
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists messages_shop on messages (shop_id, id desc);
create index if not exists events_card on events (card_id, id desc);
create index if not exists events_shop on events (shop_id, id desc);
create index if not exists cards_shop on cards (shop_id);

-- Wichtig bei Supabase: ohne RLS wären die Tabellen über dessen öffentliche API lesbar.
-- Der Server verbindet sich als Eigentümer der Tabellen und ist davon nicht betroffen.
alter table shops enable row level security;
alter table users enable row level security;
alter table sessions enable row level security;
alter table cards enable row level security;
alter table events enable row level security;
alter table images enable row level security;
alter table messages enable row level security;

-- Verbrauchte Einmal-Links zum Festlegen des Betreiber-Passworts
create table if not exists setup_used (
  token_hash text primary key,
  used_at timestamptz not null default now()
);
alter table setup_used enable row level security;
