-- Wochen-Update bekommt nur noch Zahlen, keine Namen, E-Mails oder Telefonnummern.
create or replace function public.reservierungen_zahlen(code text, seit timestamptz)
returns table (art text, item_id text, item_name text, groesse text, newsletter boolean, offen boolean, created_at timestamptz)
language sql security definer set search_path = public as $$
  select r.art, r.item_id, r.item_name, r.groesse, r.newsletter,
         r.erledigt_at is null and (r.gueltig_bis is null or r.gueltig_bis > now()), r.created_at
  from public.reservierungen r
  where public.ammodo_code_ok(code)
    and (r.created_at >= seit or (r.art = 'melden' and r.erledigt_at is null and r.gueltig_bis > now()))
  order by r.created_at;
$$;
revoke all on function public.reservierungen_zahlen(text, timestamptz) from public;
grant execute on function public.reservierungen_zahlen(text, timestamptz) to anon;
-- Die alte Liste mit Kontaktdaten wird nicht mehr gebraucht
drop function if exists public.reservierungen_liste(text, timestamptz);
notify pgrst, 'reload schema';
