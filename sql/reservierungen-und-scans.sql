-- Ammodo: Reservierungen, Anprobe-Termine, "Melde mich, wenn die Größe wieder da ist" und QR-Scans.
-- Einmal im Supabase SQL Editor ausführen. Enthält keine Codes.
-- Kunden (anon) dürfen nur eintragen. Lesen und Erledigen geht nur über Funktionen mit dem Lesecode.

-- Prüft den Code gegen die vorhandene Tabelle privat.einstellungen, egal wie ihre Spalten heißen.
create or replace function public.ammodo_code_ok(code text) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if code is null or length(code) < 16 then return false; end if;
  return exists (select 1 from privat.einstellungen e, jsonb_each_text(to_jsonb(e)) kv where kv.value = code);
end $$;
revoke all on function public.ammodo_code_ok(text) from public, anon, authenticated;

-- ---------- Reservierungen ----------
create table if not exists public.reservierungen (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  store       text not null default 'sagmeister' check (length(store) <= 40),
  art         text not null check (art in ('reservierung', 'termin', 'melden')),
  item_id     text not null check (length(item_id) <= 80),
  item_name   text not null check (length(item_name) <= 160),
  groesse     text check (length(groesse) <= 20),
  name        text not null check (length(btrim(name)) between 1 and 80),
  email       text not null check (length(email) <= 120 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  telefon     text check (length(telefon) <= 40),
  termin_at   timestamptz,
  newsletter  boolean not null default false,
  gueltig_bis timestamptz,
  erledigt_at timestamptz
);
alter table public.reservierungen enable row level security;
revoke all on public.reservierungen from anon, authenticated;
grant insert (store, art, item_id, item_name, groesse, name, email, telefon, termin_at, newsletter) on public.reservierungen to anon;

drop policy if exists "kunden tragen ein" on public.reservierungen;
create policy "kunden tragen ein" on public.reservierungen for insert to anon
  with check (art <> 'termin' or (termin_at is not null and termin_at between now() and now() + interval '60 days'));

-- Setzt Ablaufzeit, verhindert Massen-Einträge (max. 5 pro E-Mail und Stunde)
create or replace function public.reservierung_vorbereiten() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.created_at := now();
  new.erledigt_at := null;
  new.email := lower(btrim(new.email));
  new.gueltig_bis := case new.art
    when 'reservierung' then now() + interval '48 hours'
    when 'termin' then new.termin_at + interval '2 hours'
    else now() + interval '90 days' end;
  if (select count(*) from public.reservierungen r where r.email = new.email and r.created_at > now() - interval '1 hour') >= 5 then
    raise exception 'zu viele Einträge';
  end if;
  return new;
end $$;
drop trigger if exists reservierung_vorbereiten on public.reservierungen;
create trigger reservierung_vorbereiten before insert on public.reservierungen
  for each row execute function public.reservierung_vorbereiten();

-- Offene Einträge für die Kassa (Team-Bereich)
create or replace function public.reservierungen_offen(code text)
returns table (id uuid, created_at timestamptz, art text, item_id text, item_name text, groesse text,
               name text, email text, telefon text, termin_at timestamptz, gueltig_bis timestamptz)
language sql security definer set search_path = public as $$
  select r.id, r.created_at, r.art, r.item_id, r.item_name, r.groesse, r.name, r.email, r.telefon, r.termin_at, r.gueltig_bis
  from public.reservierungen r
  where public.ammodo_code_ok(code)
    and r.erledigt_at is null and (r.gueltig_bis is null or r.gueltig_bis > now())
  order by coalesce(r.termin_at, r.created_at);
$$;

create or replace function public.reservierung_erledigt(code text, p_id uuid)
returns void language sql security definer set search_path = public as $$
  update public.reservierungen set erledigt_at = now()
  where id = p_id and public.ammodo_code_ok(code);
$$;

-- Für das Wochen-Update: alle Einträge seit einem Zeitpunkt
create or replace function public.reservierungen_liste(code text, seit timestamptz)
returns setof public.reservierungen language sql security definer set search_path = public as $$
  select * from public.reservierungen r
  where public.ammodo_code_ok(code)
    and (r.created_at >= seit or (r.art = 'melden' and r.erledigt_at is null and r.gueltig_bis > now()))
  order by r.created_at;
$$;

-- Datenschutz: nach 30 Tagen löschen (Wartelisten nach 90 Tagen). Wer dem Wochen-Newsletter
-- zugestimmt hat, bleibt mit Name und E-Mail für den Newsletter, die Telefonnummer wird entfernt.
create or replace function public.reservierungen_aufraeumen(code text)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not public.ammodo_code_ok(code) then return 0; end if;
  delete from public.reservierungen
   where not newsletter and ((art <> 'melden' and created_at < now() - interval '30 days')
                          or (art = 'melden' and created_at < now() - interval '90 days'));
  get diagnostics n = row_count;
  update public.reservierungen set telefon = null where newsletter and created_at < now() - interval '30 days';
  return n;
end $$;

-- ---------- QR-Scans am Schaufenster ----------
create table if not exists public.scans (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  store      text not null default 'sagmeister' check (length(store) <= 40),
  item_id    text check (length(item_id) <= 80),
  quelle     text not null default 'fenster' check (length(quelle) <= 20)
);
alter table public.scans enable row level security;
revoke all on public.scans from anon, authenticated;
grant insert (store, item_id, quelle) on public.scans to anon;
drop policy if exists "scans eintragen" on public.scans;
create policy "scans eintragen" on public.scans for insert to anon with check (true);

create or replace function public.scans_zaehlen(code text, seit timestamptz)
returns table (item_id text, anzahl bigint)
language sql security definer set search_path = public as $$
  select s.item_id, count(*) from public.scans s
  where public.ammodo_code_ok(code) and s.created_at >= seit
  group by s.item_id order by 2 desc;
$$;

revoke all on function public.reservierungen_offen(text), public.reservierung_erledigt(text, uuid),
  public.reservierungen_liste(text, timestamptz), public.reservierungen_aufraeumen(text), public.scans_zaehlen(text, timestamptz) from public;
grant execute on function public.reservierungen_offen(text), public.reservierung_erledigt(text, uuid),
  public.reservierungen_liste(text, timestamptz), public.reservierungen_aufraeumen(text), public.scans_zaehlen(text, timestamptz) to anon;

-- Supabase die neuen Tabellen und Funktionen sofort bekannt machen
notify pgrst, 'reload schema';
