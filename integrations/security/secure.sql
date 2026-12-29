-- DB 잠금: 매장 계정으로 로그인한 기기에서만 데이터를 읽고 쓸 수 있게 합니다.
-- 실행 전: (1) Supabase Authentication에서 매장 계정을 만들고 (2) 매장 로그인이 들어간 index.html을 사이트에 반영해야 합니다.
-- 아래 한 줄의 이메일을 매장 계정 이메일로 바꾼 뒤 전체 실행하세요. 여러 번 실행해도 됩니다.
begin;
create temporary table store_email on commit drop as select 'store@example.com'::text as email;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;
create table if not exists private.store_accounts (user_id uuid primary key);
truncate private.store_accounts;
insert into private.store_accounts select u.id from auth.users u join store_email s on lower(u.email) = lower(trim(s.email));
do $$ begin
  if not exists (select 1 from private.store_accounts) then
    raise exception '매장 계정을 찾을 수 없습니다. 이메일을 확인하세요. (아무것도 바뀌지 않았습니다)';
  end if;
end $$;

create or replace function private.is_store_account() returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from private.store_accounts where user_id = auth.uid()) $$;
revoke all on function private.is_store_account() from public;
grant execute on function private.is_store_account() to authenticated;

-- 모두에게 열려 있던 임시 정책을 지우고 매장 계정 전용 정책으로 교체
do $$ declare t text; p record; begin
  foreach t in array array['app_users', 'customers', 'audit_logs', 'credit_logs', 'duck_stocks', 'branch_notes',
    'notice_reads', 'reservations', 'branch_notices', 'user_column_configs'] loop
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy store_only on public.%I for all to authenticated using ((select private.is_store_account())) with check ((select private.is_store_account()))', t);
  end loop;
end $$;

-- 충전금 함수도 호출한 사람의 권한으로만 동작하게 함
alter function public.apply_credit_log(text, text, text, bigint, text, text, date) security invoker;
alter function public.recalc_customer_credit_balance(text) security invoker;
alter function public.trg_credit_logs_recalc() security invoker;
revoke all on function public.apply_credit_log(text, text, text, bigint, text, text, date) from public, anon;
revoke all on function public.recalc_customer_credit_balance(text) from public, anon;
grant execute on function public.apply_credit_log(text, text, text, bigint, text, text, date) to authenticated;
grant execute on function public.recalc_customer_credit_balance(text) to authenticated;
commit;

select tablename, policyname, roles from pg_policies where schemaname = 'public' order by tablename;
