-- 예약 메일 연동용 DB 설정. Supabase SQL Editor에서 전체 실행합니다.
-- 마지막에 표시되는 토큰을 Apps Script의 INGEST_TOKEN에 넣으세요. 다시 실행하면 새 토큰으로 바뀝니다.
begin;
create schema if not exists private;
revoke all on schema private from public;
create table if not exists private.mail_ingest_config (id boolean primary key default true check (id), token_hash bytea not null);

-- 처리 기록: 같은 메일의 중복 처리 방지 + 확인이 필요한 메일 목록
create table if not exists private.mail_ingest_log (
  message_id text primary key, result text not null, event jsonb not null, processed_at timestamptz not null default now()
);

create or replace function public.ingest_reservation_mail(p_token text, p_message_id text, p_event jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  k text := p_event->>'kind'; src text := p_event->>'source'; ext text := p_event->>'externalId';
  prev text := p_event->>'previousId'; received timestamptz := (p_event->>'receivedAt')::timestamptz;
  r public.reservations; found_row boolean; auto jsonb; old_auto jsonb; patch jsonb; f text; res text;
begin
  if not exists (select 1 from private.mail_ingest_config c where c.token_hash = sha256(convert_to(p_token, 'UTF8'))) then
    raise exception 'invalid token' using errcode = '28000';
  end if;
  perform pg_advisory_xact_lock(hashtext('ingest_reservation_mail'));
  if exists (select 1 from private.mail_ingest_log l where l.message_id = p_message_id) then return 'duplicate'; end if;

  if k is null or k not in ('new', 'change', 'cancel') then
    res := 'review: 해석 실패';
  else
    -- 현재 번호 또는 변경 전 번호(_mail.ids)로 기존 예약 찾기
    select x.* into r from public.reservations x
     where x.external_source = src and (x.external_id in (ext, prev) or x.custom_fields->'_mail'->'ids' ?| array_remove(array[ext, prev], null))
     order by (x.external_id = ext) desc limit 1 for update;
    found_row := found;
    auto := jsonb_build_object('name', p_event->>'name', 'phone', p_event->>'phone', 'room', p_event->>'room',
      'menu', p_event->>'menu', 'memo', p_event->>'memo', 'deposit', p_event->'deposit', 'payment_status', p_event->>'paymentStatus',
      'duck', coalesce(p_event->'duck', '0'));

    if k = 'cancel' then
      if not found_row then
        res := 'review: 취소할 예약을 찾지 못함';
      elsif r.external_id <> ext then
        res := 'skipped: 변경 전 예약번호의 취소';
      elsif received < (r.custom_fields->'_mail'->>'at')::timestamptz then
        res := 'skipped: 더 최신 메일이 이미 반영됨';
      else
        update public.reservations set attendance_status = 'cancelled',
          payment_status = case when p_event->>'paymentStatus' = 'refunded' then 'refunded' else payment_status end,
          custom_fields = jsonb_set(custom_fields, '{_mail,at}', to_jsonb(received)),
          updated_by = '메일연동', updated_at = now() where id = r.id;
        res := 'cancelled';
      end if;
    elsif not found_row then
      r := jsonb_populate_record(null::public.reservations, auto || jsonb_build_object(
        'id', src || '_' || md5(ext), 'branch', p_event->>'branch', 'date', p_event->>'date', 'time', p_event->>'time',
        'pax', p_event->'pax', 'kids', p_event->'kids', 'channel', p_event->>'channel', 'external_source', src, 'external_id', ext,
        'etc', '', 'attendance_status', 'confirmed',
        'custom_fields', jsonb_build_object('_mail', jsonb_build_object('at', received, 'auto', auto,
          'ids', to_jsonb(array_remove(array[ext, prev], null))))));
      insert into public.reservations (id, branch, date, time, pax, kids, room, duck, name, phone, menu, memo, deposit, payment_status,
        channel, external_source, external_id, etc, attendance_status, custom_fields, created_by, updated_by, updated_at)
      values (r.id, r.branch, r.date, r.time, r.pax, r.kids, r.room, r.duck, r.name, r.phone, r.menu, r.memo, r.deposit, r.payment_status,
        r.channel, r.external_source, r.external_id, r.etc, r.attendance_status, r.custom_fields, '메일연동', '메일연동', now());
      res := case when k = 'change' then 'review: 변경 전 예약이 없어 새로 등록함' else 'created' end;
    elsif received <= (r.custom_fields->'_mail'->>'at')::timestamptz then
      res := 'skipped: 더 최신 메일이 이미 반영됨';
    elsif k = 'new' and not (src = 'catchtable' and r.attendance_status = 'cancelled') then
      res := 'skipped: 이미 등록된 예약';
    else
      -- 변경, 또는 캐치테이블에서 취소 후 같은 시간으로 재예약.
      -- 날짜·시간·인원은 새 값으로, 나머지는 직원이 고치지 않은 칸만 갱신
      old_auto := coalesce(r.custom_fields->'_mail'->'auto', '{}');
      patch := jsonb_build_object('date', p_event->>'date', 'time', p_event->>'time', 'pax', p_event->'pax', 'kids', p_event->'kids',
        'branch', p_event->>'branch');
      foreach f in array array['name', 'phone', 'room', 'menu', 'memo', 'deposit', 'payment_status', 'duck'] loop
        if to_jsonb(r)->f is not distinct from old_auto->f then patch := patch || jsonb_build_object(f, auto->f); end if;
      end loop;
      r := jsonb_populate_record(r, patch);
      update public.reservations set branch = r.branch, date = r.date, time = r.time, pax = r.pax, kids = r.kids, name = r.name, phone = r.phone,
        room = r.room, menu = r.menu, memo = r.memo, deposit = r.deposit, payment_status = r.payment_status, duck = r.duck,
        external_id = ext, attendance_status = 'confirmed', deleted_at = null,
        custom_fields = coalesce(r.custom_fields, '{}') || jsonb_build_object('_mail', jsonb_build_object('at', received, 'auto', auto,
          'ids', coalesce(r.custom_fields->'_mail'->'ids', '[]') || to_jsonb(ext))),
        updated_by = '메일연동', updated_at = now() where id = r.id;
      -- 새 번호의 확정 메일이 먼저 등록돼 있었다면, 변경 전 예약은 취소로 정리
      update public.reservations x set attendance_status = 'cancelled', updated_by = '메일연동', updated_at = now()
       where x.external_source = src and x.external_id = prev and x.id <> r.id;
      res := 'updated';
    end if;
  end if;

  insert into private.mail_ingest_log (message_id, result, event) values (p_message_id, res, p_event);
  return res;
end $$;

revoke all on function public.ingest_reservation_mail(text, text, jsonb) from public;
grant execute on function public.ingest_reservation_mail(text, text, jsonb) to anon;
commit;

with t as (select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') as token),
     s as (insert into private.mail_ingest_config (token_hash) select sha256(convert_to(token, 'UTF8')) from t
           on conflict (id) do update set token_hash = excluded.token_hash returning 1)
select token as "INGEST_TOKEN" from t, s;
