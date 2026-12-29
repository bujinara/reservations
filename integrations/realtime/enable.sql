-- 대시보드가 듣는 표의 실시간 전송을 켜고, 실행 전/후 상태를 보여줍니다. 데이터는 바꾸지 않으며 여러 번 실행해도 됩니다.
begin;
drop table if exists pg_temp.rt_check;
create temporary table rt_check on commit preserve rows as
  select t as "표", exists (select 1 from pg_publication_tables p where p.pubname = 'supabase_realtime' and p.schemaname = 'public' and p.tablename = t) as "실행 전"
  from unnest(array['reservations', 'customers', 'credit_logs', 'duck_stocks', 'branch_notes', 'branch_notices', 'app_users']) t;
do $$ declare t text; begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then create publication supabase_realtime; end if;
  for t in select "표" from rt_check where not "실행 전" loop
    execute format('alter publication supabase_realtime add table public.%I', t);
  end loop;
end $$;
commit;

select c."표", case when c."실행 전" then '켜짐' else '꺼짐' end as "실행 전",
  case when p.tablename is not null then '켜짐' else '꺼짐' end as "지금"
from rt_check c left join pg_publication_tables p on p.pubname = 'supabase_realtime' and p.schemaname = 'public' and p.tablename = c."표"
order by 1;
