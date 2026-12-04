-- Every time a team checks a system-checked answer (typed / number / flag
-- pick), the server keeps what they entered so a marshal can see it on the
-- Approvals page next to the team's photo. Written only by the check functions
-- below (security definer); the browser can read it only when signed in as an
-- admin, never as a player, so teams can't see each other's picks.
create table if not exists public.bingo_answer_attempts (
  id         uuid primary key default gen_random_uuid(),
  scan_id    uuid not null references public.bingo_scans(id) on delete cascade,
  kind       text not null check (kind in ('blocks', 'number')),
  "values"   jsonb not null default '[]'::jsonb,  -- what the team sent, one entry per question
  results    jsonb not null default '[]'::jsonb,  -- per-question true/false
  passed     boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists bingo_answer_attempts_scan_idx on public.bingo_answer_attempts(scan_id, created_at desc);

alter table public.bingo_answer_attempts enable row level security;

drop policy if exists "admins read" on public.bingo_answer_attempts;
create policy "admins read" on public.bingo_answer_attempts for select to authenticated
  using (public.can_use_game('bingo'));

-- check_answer_blocks: as in 20261207_answer_blocks_choice.sql, plus recording the attempt.
create or replace function public.check_answer_blocks(p_scan uuid, p_values jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  blocks  jsonb;
  b       jsonb;
  i       int := 0;
  v       text;
  ok      boolean;
  results jsonb := '[]'::jsonb;
  all_ok  boolean := true;
begin
  select t.answer_blocks into blocks
    from public.bingo_scans s join public.bingo_tasks t on t.id = s.task_id
   where s.id = p_scan;

  if blocks is null or jsonb_typeof(blocks) <> 'array' or jsonb_array_length(blocks) = 0 then
    return jsonb_build_object('passed', false, 'results', '[]'::jsonb);
  end if;

  for b in select * from jsonb_array_elements(blocks) loop
    v := coalesce(p_values ->> i, '');
    if b ->> 'kind' = 'number' then
      v := regexp_replace(v, '[,\s]', '', 'g');
      ok := case
              when (b ->> 'min') is null then false
              when v ~ '^-?[0-9]+(\.[0-9]+)?$' then v::numeric >= (b ->> 'min')::numeric
              else false
            end;
    elsif b ->> 'kind' = 'choice' then
      ok := jsonb_typeof(b -> 'correct') = 'array'
        and jsonb_array_length(b -> 'correct') > 0
        and (select coalesce(array_agg(distinct x order by x), '{}'::text[])
               from regexp_split_to_table(lower(v), ',') x where x <> '')
          = (select coalesce(array_agg(distinct lower(c) order by lower(c)), '{}'::text[])
               from jsonb_array_elements_text(b -> 'correct') c);
    else
      ok := coalesce(b ->> 'answer', '') <> ''
        and lower(regexp_replace(v, '[^[:alnum:]]', '', 'g'))
          = lower(regexp_replace(coalesce(b ->> 'answer', ''), '[^[:alnum:]]', '', 'g'))
        and regexp_replace(coalesce(b ->> 'answer', ''), '[^[:alnum:]]', '', 'g') <> '';
    end if;
    results := results || to_jsonb(ok);
    all_ok := all_ok and ok;
    i := i + 1;
  end loop;

  if all_ok then
    update public.bingo_scans set answer_ok = true where id = p_scan;
  end if;

  insert into public.bingo_answer_attempts (scan_id, kind, "values", results, passed)
  values (
    p_scan, 'blocks',
    case when jsonb_typeof(p_values) = 'array' and jsonb_array_length(p_values) <= 20 then p_values else '[]'::jsonb end,
    results, all_ok
  );

  return jsonb_build_object('passed', all_ok, 'results', results);
end $$;

grant execute on function public.check_answer_blocks(uuid, jsonb) to anon, authenticated;

-- check_answer_min (Walkathon-style number floor): as in 042_answer_min.sql, plus recording the attempt.
create or replace function public.check_answer_min(p_scan uuid, p_value numeric)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_min   integer;
  v_found boolean;
  v_ok    boolean;
begin
  select t.answer_min, true into v_min, v_found
    from public.bingo_scans s join public.bingo_tasks t on t.id = s.task_id
   where s.id = p_scan;
  if not coalesce(v_found, false) then
    return false;
  end if;

  v_ok := v_min is not null and p_value is not null and p_value >= v_min;
  if v_ok then
    update public.bingo_scans set answer_ok = true where id = p_scan;
  end if;

  if v_min is not null and p_value is not null then
    insert into public.bingo_answer_attempts (scan_id, kind, "values", results, passed)
    values (p_scan, 'number', jsonb_build_array(p_value::text), jsonb_build_array(v_ok), v_ok);
  end if;

  return v_ok;
end $$;

grant execute on function public.check_answer_min(uuid, numeric) to anon, authenticated;
