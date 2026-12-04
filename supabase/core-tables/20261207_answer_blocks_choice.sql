-- Answer blocks gain a third kind, 'choice' (pick the hidden flags from a grid):
--   {id, question, kind: 'choice', options: ['jp','kr',...], correct: ['jp']}
-- The team picks flags; the p_values entry for the block is the picked codes
-- joined by commas ("jp,kr"). It passes only when the picked set equals
-- `correct` exactly. Replaces check_answer_blocks from 20261006_answer_blocks.sql
-- (text and number behave as before: text ignores case, spaces and punctuation).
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
  return jsonb_build_object('passed', all_ok, 'results', results);
end $$;

grant execute on function public.check_answer_blocks(uuid, jsonb) to anon, authenticated;
