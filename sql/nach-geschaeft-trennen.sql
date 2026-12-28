-- Ammodo: Jedes Geschäft sieht nur seine eigenen Reservierungen, Wartelisten, Anprobe-Anfragen und Scans,
-- und ein Schreibcode kann nur die Wochendaten seines eigenen Geschäfts ändern.
-- Einmal im Supabase SQL Editor ausführen. Enthält keine Codes. Mehrfach ausführen schadet nicht.
-- Klappt ein Schritt nicht, wird gar nichts geändert (alles in einem Paket: begin ... commit).
--
-- Der bisherige Code gehört weiter zu Sagmeister, an den Geräten dort ändert sich nichts.
-- Neues Geschäft freischalten (zeigt den neuen Code genau einmal, den Lesecode für die Kassa, den Schreibcode für den Import):
--   select privat.neuer_code('vips', 'lesen');
--   select privat.neuer_code('vips', 'schreiben');

begin;

-- 1. Welcher Code gehört zu welchem Geschäft. Gespeichert wird nur ein Fingerabdruck, nie der Code selbst.
create table if not exists privat.geschaeft_codes (
  code_hash  text primary key,
  store      text not null check (store ~ '^[a-z0-9-]{1,40}$'),
  zweck      text not null check (zweck in ('lesen', 'schreiben')),
  created_at timestamptz not null default now()
);
alter table privat.geschaeft_codes enable row level security;
revoke all on privat.geschaeft_codes from public, anon, authenticated;

create or replace function privat.neuer_code(p_store text, p_zweck text) returns text
language plpgsql set search_path = public as $$
declare neu text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if p_store = 'sagmeister' then raise exception 'Sagmeister hat schon einen Code'; end if;
  insert into privat.geschaeft_codes (code_hash, store, zweck) values (encode(sha256(convert_to(neu, 'UTF8')), 'hex'), p_store, p_zweck);
  return neu;
end $$;
revoke all on function privat.neuer_code(text, text) from public, anon, authenticated;

-- Geschäft zu einem Lesecode, leer bei falschem Code
create or replace function public.ammodo_store(code text) returns text
language plpgsql stable security definer set search_path = public as $$
declare s text;
begin
  if code is null or length(code) < 16 then return null; end if;
  select g.store into s from privat.geschaeft_codes g where g.code_hash = encode(sha256(convert_to(code, 'UTF8')), 'hex') and g.zweck = 'lesen';
  if s is null and exists (select 1 from privat.einstellungen e where e.schluessel = 'lesecode' and e.wert = code) then s := 'sagmeister'; end if;
  return s;
end $$;
revoke all on function public.ammodo_store(text) from public, anon, authenticated;

-- 2. Kassa, Erledigen, Aufräumen und Zahlen: immer nur das eigene Geschäft
create or replace function public.reservierungen_offen(code text)
returns table (id uuid, created_at timestamptz, art text, item_id text, item_name text, groesse text,
               name text, email text, telefon text, termin_at timestamptz, gueltig_bis timestamptz)
language sql security definer set search_path = public as $$
  select r.id, r.created_at, r.art, r.item_id, r.item_name, r.groesse, r.name, r.email, r.telefon, r.termin_at, r.gueltig_bis
  from public.reservierungen r
  where r.store = public.ammodo_store(code)
    and r.erledigt_at is null and (r.gueltig_bis is null or r.gueltig_bis > now())
  order by coalesce(r.termin_at, r.created_at);
$$;

create or replace function public.reservierung_erledigt(code text, p_id uuid)
returns void language sql security definer set search_path = public as $$
  update public.reservierungen set erledigt_at = now()
  where id = p_id and store = public.ammodo_store(code);
$$;

create or replace function public.reservierungen_aufraeumen(code text)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer; s text := public.ammodo_store(code);
begin
  if s is null then return 0; end if;
  delete from public.reservierungen
   where store = s and not newsletter and ((art <> 'melden' and created_at < now() - interval '30 days')
                                        or (art = 'melden' and created_at < now() - interval '90 days'));
  get diagnostics n = row_count;
  update public.reservierungen set telefon = null
   where store = s and newsletter and telefon is not null
     and created_at < now() - (case when art = 'melden' then interval '90 days' else interval '30 days' end);
  return n;
end $$;

create or replace function public.reservierungen_zahlen(code text, seit timestamptz)
returns table (art text, item_id text, item_name text, groesse text, newsletter boolean, offen boolean, created_at timestamptz)
language sql security definer set search_path = public as $$
  select r.art, r.item_id, r.item_name, r.groesse, r.newsletter,
         r.erledigt_at is null and (r.gueltig_bis is null or r.gueltig_bis > now()), r.created_at
  from public.reservierungen r
  where r.store = public.ammodo_store(code)
    and (r.created_at >= seit or (r.art = 'melden' and r.erledigt_at is null and r.gueltig_bis > now()))
  order by r.created_at;
$$;

create or replace function public.scans_zaehlen(code text, seit timestamptz)
returns table (item_id text, anzahl bigint)
language sql security definer set search_path = public as $$
  select s.item_id, count(*) from public.scans s
  where s.store = public.ammodo_store(code) and s.created_at >= seit
  group by s.item_id order by 2 desc;
$$;

-- Alte Liste mit Kontaktdaten aller Geschäfte (seit nur-zahlen-fuer-claude.sql nicht mehr gebraucht)
drop function if exists public.reservierungen_liste(text, timestamptz);

revoke all on function public.reservierungen_offen(text), public.reservierung_erledigt(text, uuid),
  public.reservierungen_aufraeumen(text), public.reservierungen_zahlen(text, timestamptz),
  public.scans_zaehlen(text, timestamptz) from public;
grant execute on function public.reservierungen_offen(text), public.reservierung_erledigt(text, uuid),
  public.reservierungen_aufraeumen(text), public.reservierungen_zahlen(text, timestamptz),
  public.scans_zaehlen(text, timestamptz) to anon;

-- 3. Reservierungen nur für freigeschaltete Geschäfte annehmen. Sonst lägen Kundendaten herum, die niemand sieht und löscht.
create or replace function public.reservierung_geschaeft_pruefen() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.store <> 'sagmeister' and not exists (select 1 from privat.geschaeft_codes g where g.store = new.store and g.zweck = 'lesen') then
    raise exception 'unbekanntes Geschäft';
  end if;
  return new;
end $$;
revoke all on function public.reservierung_geschaeft_pruefen() from public, anon, authenticated;
drop trigger if exists reservierung_geschaeft_pruefen on public.reservierungen;
create trigger reservierung_geschaeft_pruefen before insert on public.reservierungen
  for each row execute function public.reservierung_geschaeft_pruefen();

-- 4. Anprobe-Anfragen der Tablets: nur das eigene Geschäft
create or replace function public.anfragen_offen(code text)
returns table (id bigint, created_at timestamptz, item_id text, item_name text, section text, geraet text)
language sql security definer set search_path = public, privat as $$
  select a.id, a.created_at, a.item_id, a.item_name, a.section, a.geraet
  from public.anfragen a
  where a.store = public.ammodo_store(code)
    and a.erledigt_at is null and a.created_at > now() - interval '12 hours'
  order by a.created_at;
$$;

create or replace function public.anfrage_erledigt(code text, p_id bigint)
returns void language plpgsql security definer set search_path = public, privat as $$
declare s text := public.ammodo_store(code);
begin
  if s is null then raise exception 'falscher Code'; end if;
  update public.anfragen set erledigt_at = now() where id = p_id and store = s;
end $$;

-- 5. Wochendaten: Ein Schreibcode gilt nur für sein Geschäft
create or replace function public.daten_speichern(code text, p_store text, p_art text, p_inhalt jsonb)
returns void language plpgsql security definer set search_path = public, privat as $$
declare s text;
begin
  select g.store into s from privat.geschaeft_codes g where g.zweck = 'schreiben' and g.code_hash = encode(sha256(convert_to(code, 'UTF8')), 'hex');
  if s is null and exists (select 1 from privat.einstellungen e where e.schluessel = 'schreibcode' and e.wert = code) then s := 'sagmeister'; end if;
  if s is null then raise exception 'falscher Code'; end if;
  if p_store is distinct from s then raise exception 'Code gehört zu einem anderen Geschäft'; end if;
  if p_art not in ('screen', 'team', 'admin') then raise exception 'unbekannte Art'; end if;
  insert into public.ammodo_daten (store, art, inhalt, updated_at) values (p_store, p_art, p_inhalt, now())
  on conflict (store, art) do update set inhalt = excluded.inhalt, updated_at = now();
end $$;

commit;

notify pgrst, 'reload schema';
