-- 0012: the public edition — a writer publishes chapters, readers follow.
--
-- The private book stays the canon. What readers see is a separate copy, made
-- when the writer approves one exact text with the names of everyone else in
-- it already changed (lib/edition/publish.ts). Nothing here points a reader at
-- a row of chapters, and a revision accepted in the private book changes
-- nothing in public until it is published again.
--
-- Two departures from the own-row pattern in 0001, both deliberate:
--   * Writers may read their own edition but not write it with their own
--     token. A direct insert into published_chapters would skip the name
--     check, so only the server writes these tables.
--   * There is no anonymous read. Public pages are rendered by the server,
--     which is what keeps members-only text from being fetched around them.

create table public.editions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null unique references public.users (id) on delete cascade,
  slug          text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) between 3 and 60),
  pen_name      text not null check (length(pen_name) between 1 and 80),
  line          text check (length(line) <= 200),
  status        text not null default 'open' check (status in ('open', 'closed')),
  -- Handed out once each and never reused, so taking a chapter down cannot
  -- make the next one look like something followers were already sent.
  next_position int not null default 1,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- What each name becomes in public. Private: it is the key to the disguise.
create table public.edition_names (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.users (id) on delete cascade,
  original    text not null,
  -- null = the writer looked at it and chose to leave it as it is
  replacement text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, original)
);

create table public.published_chapters (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.users (id) on delete cascade,
  edition_id     uuid not null references public.editions (id) on delete cascade,
  chapter_id     uuid not null unique references public.chapters (id) on delete cascade,
  position       int not null,
  kind           text not null check (kind in ('prologue', 'chapter', 'interlude')),
  title          text not null,
  body_md        text not null,
  source_version int not null,
  published_at   timestamptz not null default now(),
  revised_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (edition_id, position)
);

-- Readers are not app users: an email they confirmed, and maybe a membership.
create table public.readers (
  id                     uuid primary key default gen_random_uuid(),
  email                  text not null unique check (email = lower(email)),
  confirmed_at           timestamptz,
  stripe_customer_id     text unique,
  -- Stripe's own word for it, or 'none'
  member_status          text not null default 'none',
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create table public.follows (
  id               uuid primary key default gen_random_uuid(),
  reader_id        uuid not null references public.readers (id) on delete cascade,
  edition_id       uuid not null references public.editions (id) on delete cascade,
  -- the newest position this reader has been emailed about
  notified_through int not null default 0,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (reader_id, edition_id)
);

-- What each paid month was worth to each writer followed that month. Kept
-- when a reader or an edition goes: it is a record of money, and by then it
-- names nobody.
create table public.member_credits (
  id         uuid primary key default gen_random_uuid(),
  reader_id  uuid references public.readers (id) on delete set null,
  edition_id uuid references public.editions (id) on delete set null,
  invoice_id text not null,
  cents      int not null check (cents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (invoice_id, edition_id)
);

create index published_chapters_user_id_idx on public.published_chapters (user_id);
create index follows_edition_id_idx on public.follows (edition_id, notified_through);
create index member_credits_edition_id_idx on public.member_credits (edition_id);
create index member_credits_reader_id_idx on public.member_credits (reader_id);

do $$
declare
  t text;
begin
  foreach t in array array['editions', 'edition_names', 'published_chapters', 'readers', 'follows', 'member_credits']
  loop
    execute format('create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()', t);
    execute format('alter table public.%I enable row level security', t);
  end loop;
  -- readers, follows and member_credits get no policy at all: a writer sees
  -- how many people follow, through the server, and never who.
  foreach t in array array['editions', 'edition_names', 'published_chapters']
  loop
    execute format('create policy %I on public.%I for select to authenticated using (user_id = auth.uid())', t || '_select_own', t);
  end loop;
end;
$$;
