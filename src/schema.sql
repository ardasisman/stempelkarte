create table if not exists shops (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  kind text not null default 'cafe',
  prize text not null,
  goal int not null default 10 check (goal in (6, 8, 10, 12)),
  color text not null default '#7a2e3a',
  logo text not null default '',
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
