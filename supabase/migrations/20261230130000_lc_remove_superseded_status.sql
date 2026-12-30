-- Remove the legacy 'superseded' lifecycle (0 rows; unused since retire-on-replant/split, 2026-12-14).
-- fn_farm_block_derive_lifecycle KEEPS 'superseded' in its skip list on purpose: without it the BEFORE
-- trigger would turn a stray 'superseded' write into EXP/WIP instead of letting the CHECK reject it.
-- hl_confirm / hp2_link_submissions 'superseded' is a WhatsApp submission status, unrelated.
do $$
declare d text; n int;
begin
  perform set_config('lock_timeout','5s',true);
  select count(*) into n from public.farm_blocks where lifecycle='superseded';
  if n<>0 then raise exception 'abort: % superseded blocks', n; end if;

  alter table public.farm_blocks drop constraint farm_blocks_lifecycle_check;
  alter table public.farm_blocks add constraint farm_blocks_lifecycle_check
    check (lifecycle = any (array['WIP','EXP','retired','nursery']::text[]));

  d := pg_get_functiondef('public.fn_recode_block(uuid,text,text,text,text,text)'::regprocedure);
  if (length(d)-length(replace(d,'''retired'',''superseded'',''cancelled''','')))/length('''retired'',''superseded'',''cancelled''') <> 2 then
    raise exception 'abort: fn_recode_block changed'; end if;
  execute replace(d,'''retired'',''superseded'',''cancelled''','''retired'',''cancelled''');

  d := pg_get_functiondef('public.hp2_valid_block(uuid)'::regprocedure);
  if position('not in (''retired'',''superseded'')' in d)=0 then raise exception 'abort: hp2_valid_block changed'; end if;
  execute replace(d,'not in (''retired'',''superseded'')','not in (''retired'')');
end $$;
notify pgrst, 'reload schema';
