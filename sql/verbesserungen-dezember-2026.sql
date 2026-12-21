-- Ammodo, Dezember 2026: Spamschutz, Telefonnummern bei Wartelisten, Testeinträge weg.
-- Einmal im Supabase SQL Editor ausführen. Enthält keine Codes. Mehrfach ausführen schadet nicht.

-- 1. Spamschutz: höchstens 5 Einträge pro E-Mail und 40 insgesamt pro Stunde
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
  if (select count(*) from public.reservierungen r where r.email = new.email and r.created_at > now() - interval '1 hour') >= 5
     or (select count(*) from public.reservierungen r where r.store = new.store and r.created_at > now() - interval '1 hour') >= 40 then
    raise exception 'zu viele Einträge';
  end if;
  return new;
end $$;

-- 2. Aufräumen: Bei offenen Wartelisten bleibt die Telefonnummer 90 Tage.
--    Bisher war sie bei Newsletter-Kunden schon nach 30 Tagen weg.
create or replace function public.reservierungen_aufraeumen(code text)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not public.ammodo_code_ok(code) then return 0; end if;
  delete from public.reservierungen
   where not newsletter and ((art <> 'melden' and created_at < now() - interval '30 days')
                          or (art = 'melden' and created_at < now() - interval '90 days'));
  get diagnostics n = row_count;
  update public.reservierungen set telefon = null
   where newsletter and telefon is not null
     and created_at < now() - (case when art = 'melden' then interval '90 days' else interval '30 days' end);
  return n;
end $$;

-- 3. Nur die beiden Testeinträge löschen, echte Reservierungen bleiben
delete from public.reservierungen where item_name like 'TEST %';
delete from public.scans where item_id = 'TEST';

notify pgrst, 'reload schema';
