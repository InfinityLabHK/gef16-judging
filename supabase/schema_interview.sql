-- 閃耀之星第十六屆 · 面試評審平台 · 資料庫結構及權限（Supabase / PostgreSQL）
-- 在 Supabase 專案「GEF」的 SQL Editor 執行一次（可重複執行，不會破壞資料）。
-- 本檔只「新增」以 iv_ 開頭的資料表、函數及權限；不修改、不刪除初選平台的任何資料表或紀錄。
-- 不含任何學生資料、密碼或密鑰。
--
-- 權限原則（全部由資料庫列級權限 RLS 強制，前端程式不能繞過）：
--   · 面試評審（iv_judges）與初選評審（profiles）是兩套名單，互不相通：
--     面試評審讀不到初選的 229 人資料；初選評審（非管理員）讀不到面試資料。
--   · 面試評審只讀到自己時段（上午／下午／全日）的面試同學，只讀寫自己的評分。
--   · 管理員（初選平台的 admin，或 iv_judges 內 role=admin）可讀全部評分、設定評分表、鎖定、作委員會決定。
--   · 家境資料（iv_private）另表存放：管理員可讀；評審只有在「顯示資助狀況」開啟時才讀到。

create extension if not exists pgcrypto;

-- ---------- 資料表 ----------
create table if not exists public.iv_judges (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  username     text unique not null,
  display_name text not null,
  seat         int  not null default 0,
  session      text not null default 'ALL' check (session in ('AM','PM','ALL')),
  role         text not null default 'judge' check (role in ('judge','admin')),
  scoring      boolean not null default true,   -- false = 只管理、不評分（不計入匯總）
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);

create table if not exists public.iv_students (
  id       text primary key,
  ord      int  not null,
  session  text not null check (session in ('AM','PM')),
  slot     text not null,
  data     jsonb not null
);

create table if not exists public.iv_private (
  id    text primary key references public.iv_students(id) on delete cascade,
  data  jsonb not null
);

create table if not exists public.iv_scores (
  user_id     uuid not null references public.iv_judges(user_id) on delete cascade,
  student_id  text not null references public.iv_students(id) on delete cascade,
  scores      jsonb not null default '{}'::jsonb,   -- {"p1":4,"p2":3,...} 每項 1–5
  verdict     text check (verdict in ('入選','待定','落選')),
  comment     text not null default '',
  other       text not null default '',
  recused     boolean not null default false,
  asked       jsonb not null default '[]'::jsonb,   -- 已問的參考題編號（只供評審自己備忘）
  updated_at  timestamptz not null default now(),
  primary key (user_id, student_id)
);

create table if not exists public.iv_committee (
  student_id  text primary key references public.iv_students(id) on delete cascade,
  decision    text check (decision in ('得獎','後備','未入選')),
  note        text not null default '',
  updated_by  uuid,
  updated_at  timestamptz not null default now()
);

create table if not exists public.iv_settings (
  id            int primary key default 1 check (id = 1),
  locked        boolean not null default false,
  show_finance  boolean not null default true,
  rubric        jsonb not null default '{}'::jsonb,
  target        int not null default 25,
  updated_at    timestamptz not null default now()
);
alter table public.iv_judges   add column if not exists must_change boolean not null default false;  -- 首次登入須先設定自己的密碼
alter table public.iv_judges   add column if not exists pw_set_at   timestamptz;                     -- 評審設定自己密碼的時間
alter table public.iv_settings add column if not exists login_open      boolean not null default false; -- 評審登入是否已開放（開放時才套用預設密碼）
alter table public.iv_settings add column if not exists login_opened_at timestamptz;
alter table public.iv_settings add column if not exists absent jsonb not null default '[]'::jsonb;  -- 當日缺席的同學編號，例如 ["032"]
insert into public.iv_settings (id) values (1) on conflict do nothing;

-- 保密確認紀錄：評審首次登入按「我明白並同意保密」的時間
create table if not exists public.iv_ack (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  version  text not null default 'v1',
  at       timestamptz not null default now()
);

create table if not exists public.iv_audit (
  id          bigserial primary key,
  user_id     uuid,
  action      text not null,
  student_id  text,
  detail      jsonb,
  at          timestamptz not null default now()
);

-- ---------- 輔助函數（security definer：只回答「是／否」，不外洩資料） ----------
create or replace function public.iv_is_judge() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.iv_judges j where j.user_id = auth.uid() and j.active and not j.must_change);
$$;

create or replace function public.iv_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.iv_judges j where j.user_id = auth.uid() and j.active and j.role = 'admin')
      or exists (select 1 from public.profiles p where p.user_id = auth.uid() and p.active and p.role = 'admin');
$$;

create or replace function public.iv_my_session() returns text
language sql stable security definer set search_path = public as $$
  select j.session from public.iv_judges j where j.user_id = auth.uid() and j.active and not j.must_change;
$$;

create or replace function public.iv_is_locked() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select locked from public.iv_settings where id = 1), false);
$$;

create or replace function public.iv_show_finance() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select show_finance from public.iv_settings where id = 1), false);
$$;

-- 評審可否看到某位同學（按時段）
create or replace function public.iv_can_see(sess text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.iv_is_admin()
      or exists (select 1 from public.iv_judges j where j.user_id = auth.uid() and j.active and not j.must_change
                 and (j.session = 'ALL' or j.session = sess));
$$;

create or replace function public.iv_can_see_student(sid text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.iv_students s where s.id = sid and public.iv_can_see(s.session));
$$;

-- ---------- 觸發器 ----------
create or replace function public.iv_touch() returns trigger
language plpgsql as $$ begin new.updated_at := now(); return new; end $$;

drop trigger if exists trg_iv_scores_touch on public.iv_scores;
create trigger trg_iv_scores_touch before insert or update on public.iv_scores for each row execute function public.iv_touch();
drop trigger if exists trg_iv_com_touch on public.iv_committee;
create trigger trg_iv_com_touch before insert or update on public.iv_committee for each row execute function public.iv_touch();
drop trigger if exists trg_iv_set_touch on public.iv_settings;
create trigger trg_iv_set_touch before insert or update on public.iv_settings for each row execute function public.iv_touch();

-- 分數必須是 1–5 的整數（資料庫層面把關，防止錯誤資料進入匯總）
create or replace function public.iv_check_scores() returns trigger
language plpgsql as $$
declare k text; v jsonb;
begin
  if jsonb_typeof(new.scores) <> 'object' then raise exception '評分格式不正確'; end if;
  for k, v in select * from jsonb_each(new.scores) loop
    if jsonb_typeof(v) <> 'number' or (v::text)::numeric not in (1,2,3,4,5) then
      raise exception '評分必須是 1 至 5 的整數（%）', k;
    end if;
  end loop;
  if jsonb_typeof(new.asked) <> 'array' then raise exception '已問題目格式不正確'; end if;
  return new;
end $$;
drop trigger if exists trg_iv_scores_check on public.iv_scores;
create trigger trg_iv_scores_check before insert or update on public.iv_scores for each row execute function public.iv_check_scores();

-- 操作紀錄（誰、何時、改了甚麼）
create or replace function public.iv_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.iv_audit (user_id, action, student_id, detail)
  values (
    auth.uid(),
    tg_table_name || ':' || lower(tg_op),
    case tg_op when 'DELETE' then to_jsonb(old)->>'student_id' else to_jsonb(new)->>'student_id' end,
    case tg_op when 'DELETE' then to_jsonb(old) else to_jsonb(new) end
  );
  return coalesce(new, old);
end $$;

drop trigger if exists trg_iv_scores_log on public.iv_scores;
create trigger trg_iv_scores_log after insert or update or delete on public.iv_scores for each row execute function public.iv_log();
drop trigger if exists trg_iv_com_log on public.iv_committee;
create trigger trg_iv_com_log after insert or update or delete on public.iv_committee for each row execute function public.iv_log();
drop trigger if exists trg_iv_set_log on public.iv_settings;
create trigger trg_iv_set_log after update on public.iv_settings for each row execute function public.iv_log();
drop trigger if exists trg_iv_judges_log on public.iv_judges;
create trigger trg_iv_judges_log after update on public.iv_judges for each row execute function public.iv_log();

-- 網站上不可更改角色、帳號（防止誤操作提升權限）；只可改顯示名稱、座號、時段、是否評分、啟用狀態
create or replace function public.iv_guard_judge() returns trigger
language plpgsql as $$
begin
  if auth.uid() is not null and (new.role is distinct from old.role or new.username is distinct from old.username or new.user_id is distinct from old.user_id) then
    raise exception '角色及帳號名稱不可在網站上更改';
  end if;
  return new;
end $$;
drop trigger if exists trg_iv_judges_guard on public.iv_judges;
create trigger trg_iv_judges_guard before update on public.iv_judges for each row execute function public.iv_guard_judge();

-- ---------- 列級權限 ----------
alter table public.iv_judges    enable row level security;
alter table public.iv_students  enable row level security;
alter table public.iv_private   enable row level security;
alter table public.iv_scores    enable row level security;
alter table public.iv_committee enable row level security;
alter table public.iv_settings  enable row level security;
alter table public.iv_audit     enable row level security;
alter table public.iv_ack       enable row level security;

drop policy if exists p_iv_ack_select on public.iv_ack;
create policy p_iv_ack_select on public.iv_ack for select to authenticated
  using (user_id = auth.uid() or public.iv_is_admin());
drop policy if exists p_iv_ack_insert on public.iv_ack;
create policy p_iv_ack_insert on public.iv_ack for insert to authenticated
  with check (user_id = auth.uid() and (public.iv_is_judge() or public.iv_is_admin()));
drop policy if exists p_iv_ack_update on public.iv_ack;
create policy p_iv_ack_update on public.iv_ack for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists p_iv_judges_select on public.iv_judges;
create policy p_iv_judges_select on public.iv_judges for select to authenticated
  using (user_id = auth.uid() or public.iv_is_admin());
drop policy if exists p_iv_judges_update on public.iv_judges;
create policy p_iv_judges_update on public.iv_judges for update to authenticated
  using (public.iv_is_admin()) with check (public.iv_is_admin());

drop policy if exists p_iv_students_select on public.iv_students;
create policy p_iv_students_select on public.iv_students for select to authenticated
  using (public.iv_can_see(session));

drop policy if exists p_iv_private_select on public.iv_private;
create policy p_iv_private_select on public.iv_private for select to authenticated
  using (public.iv_is_admin() or (public.iv_show_finance() and public.iv_can_see_student(id)));

drop policy if exists p_iv_scores_select on public.iv_scores;
create policy p_iv_scores_select on public.iv_scores for select to authenticated
  using ((user_id = auth.uid() and public.iv_is_judge()) or public.iv_is_admin());
drop policy if exists p_iv_scores_insert on public.iv_scores;
create policy p_iv_scores_insert on public.iv_scores for insert to authenticated
  with check (user_id = auth.uid() and public.iv_is_judge() and not public.iv_is_locked() and public.iv_can_see_student(student_id));
drop policy if exists p_iv_scores_update on public.iv_scores;
create policy p_iv_scores_update on public.iv_scores for update to authenticated
  using (user_id = auth.uid() and public.iv_is_judge() and not public.iv_is_locked())
  with check (user_id = auth.uid() and public.iv_can_see_student(student_id));
drop policy if exists p_iv_scores_delete on public.iv_scores;
create policy p_iv_scores_delete on public.iv_scores for delete to authenticated
  using (user_id = auth.uid() and public.iv_is_judge() and not public.iv_is_locked());

drop policy if exists p_iv_com_admin on public.iv_committee;
create policy p_iv_com_admin on public.iv_committee for all to authenticated
  using (public.iv_is_admin()) with check (public.iv_is_admin());

drop policy if exists p_iv_set_select on public.iv_settings;
create policy p_iv_set_select on public.iv_settings for select to authenticated
  using (public.iv_is_judge() or public.iv_is_admin());
drop policy if exists p_iv_set_update on public.iv_settings;
create policy p_iv_set_update on public.iv_settings for update to authenticated
  using (public.iv_is_admin()) with check (public.iv_is_admin());

drop policy if exists p_iv_audit_select on public.iv_audit;
create policy p_iv_audit_select on public.iv_audit for select to authenticated using (public.iv_is_admin());

-- ---------- 存取授權（未登入一律不可讀寫） ----------
revoke all on public.iv_judges, public.iv_students, public.iv_private, public.iv_scores,
              public.iv_committee, public.iv_settings, public.iv_audit, public.iv_ack from anon;
revoke all on public.iv_judges, public.iv_students, public.iv_private, public.iv_scores,
              public.iv_committee, public.iv_settings, public.iv_audit, public.iv_ack from authenticated;
grant usage on schema public to authenticated;
grant select on public.iv_judges, public.iv_students, public.iv_private, public.iv_settings, public.iv_audit to authenticated;
grant update (display_name, seat, session, scoring, active) on public.iv_judges to authenticated;
grant select, insert, update, delete on public.iv_scores to authenticated;
grant select, insert, update, delete on public.iv_committee to authenticated;
grant update (locked, show_finance, rubric, target, absent) on public.iv_settings to authenticated;
grant select, insert, update on public.iv_ack to authenticated;
-- ---------- 登入：選名字＋預設密碼＋首次登入必須自設密碼 ----------
-- 預設密碼不寫在程式或 repo 內，存放在這個只有資料庫內部函數讀得到的表（沒有任何讀取權限給網站）。
create table if not exists public.iv_secret (id int primary key default 1 check (id = 1), default_pw text not null, auto_open_at timestamptz);
alter table public.iv_secret enable row level security;
revoke all on public.iv_secret from anon, authenticated;

-- 把指定評審（或全部尚未自設密碼的評審）的密碼設為預設密碼，並要求首次登入時更改。只供內部呼叫。
create or replace function public.iv__apply_default(target uuid) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare pw text; n int;
begin
  select default_pw into pw from public.iv_secret where id = 1;
  if pw is null or length(pw) < 6 then raise exception '尚未設定預設密碼'; end if;
  update auth.users u set encrypted_password = crypt(pw, gen_salt('bf', 10)), updated_at = now()
   where u.id in (select j.user_id from public.iv_judges j where j.active and j.role <> 'admin'
                  and ((target is not null and j.user_id = target) or (target is null and j.must_change)));
  get diagnostics n = row_count;
  if target is not null then update public.iv_judges set must_change = true, pw_set_at = null where user_id = target and role <> 'admin'; end if;
  return n;
end $$;
revoke all on function public.iv__apply_default(uuid) from public;
revoke all on function public.iv__apply_default(uuid) from anon, authenticated;

-- 到了預定時間（面試日早上）而尚未開放：自動開放。由登入頁載入名單時觸發，毋須任何人操作。
create or replace function public.iv__auto_open() returns void
language plpgsql security definer set search_path = public, extensions as $$
declare t timestamptz;
begin
  if (select login_open from public.iv_settings where id = 1) then return; end if;
  select auto_open_at into t from public.iv_secret where id = 1;
  if t is null or clock_timestamp() < t then return; end if;
  perform public.iv__apply_default(null);
  update public.iv_settings set login_open = true, login_opened_at = clock_timestamp() where id = 1 and not login_open;
end $$;
revoke all on function public.iv__auto_open() from public;
revoke all on function public.iv__auto_open() from anon, authenticated;

-- 登入頁的名單（未登入可讀）：只有座號、顯示名稱、帳號名稱、時段；不含任何同學資料或密碼狀態。
create or replace function public.iv_login_list() returns jsonb
language plpgsql volatile security definer set search_path = public, extensions as $$
declare o jsonb;
begin
  begin perform public.iv__auto_open(); exception when others then null; end;
  select jsonb_build_object(
    'open', (select login_open from public.iv_settings where id = 1),
    'opens_at', (select auto_open_at from public.iv_secret where id = 1),
    'judges', coalesce((select jsonb_agg(jsonb_build_object('seat', j.seat, 'name', j.display_name, 'u', j.username, 'session', j.session) order by j.seat)
                         from public.iv_judges j where j.active), '[]'::jsonb)) into o;
  return o;
end $$;
revoke all on function public.iv_login_list() from public;
grant execute on function public.iv_login_list() to anon, authenticated;

-- 以服務密鑰（只存在於管理員電腦上的工具）呼叫時，視為管理員
create or replace function public.iv__is_service() returns boolean
language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
                  (nullif(current_setting('request.jwt.claims', true), '')::jsonb) ->> 'role', '') = 'service_role';
$$;

-- 管理員：立即開放評審登入（把尚未自設密碼的評審設為預設密碼）
create or replace function public.iv_open_login() returns int
language plpgsql security definer set search_path = public, extensions as $$
declare n int;
begin
  if not (public.iv_is_admin() or public.iv__is_service()) then raise exception '只限管理員' using errcode = '42501'; end if;
  n := public.iv__apply_default(null);
  update public.iv_settings set login_open = true, login_opened_at = coalesce(login_opened_at, clock_timestamp()) where id = 1;
  return n;
end $$;
revoke all on function public.iv_open_login() from public;
revoke all on function public.iv_open_login() from anon;
grant execute on function public.iv_open_login() to authenticated, service_role;

-- 管理員：把某位評審的密碼重設為預設密碼（例如評審忘記了自己設定的密碼）
create or replace function public.iv_reset_pw(target uuid) returns int
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not (public.iv_is_admin() or public.iv__is_service()) then raise exception '只限管理員' using errcode = '42501'; end if;
  if target is null then raise exception '未指定評審'; end if;
  return public.iv__apply_default(target);
end $$;
revoke all on function public.iv_reset_pw(uuid) from public;
revoke all on function public.iv_reset_pw(uuid) from anon;
grant execute on function public.iv_reset_pw(uuid) to authenticated, service_role;

-- 評審：設定了自己的密碼後回報。資料庫會核實密碼確實已不是預設密碼，才解除「首次登入」限制。
create or replace function public.iv_password_changed() returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare pw text; h text;
begin
  if auth.uid() is null then return false; end if;
  if not exists (select 1 from public.iv_judges where user_id = auth.uid() and active and must_change) then return true; end if;
  if not (select login_open from public.iv_settings where id = 1) then raise exception '評審登入尚未開放'; end if;
  select default_pw into pw from public.iv_secret where id = 1;
  select encrypted_password into h from auth.users where id = auth.uid();
  if h is null or pw is null or h = crypt(pw, h) then raise exception '請先設定一個與預設密碼不同的新密碼'; end if;
  update public.iv_judges set must_change = false, pw_set_at = clock_timestamp() where user_id = auth.uid();
  return true;
end $$;
revoke all on function public.iv_password_changed() from public;
revoke all on function public.iv_password_changed() from anon;
grant execute on function public.iv_password_changed() to authenticated;

-- 伺服器時間：評審裝置的時鐘如果不準，計時列會自動以伺服器時間校正
create or replace function public.iv_now() returns timestamptz language sql volatile as $$ select clock_timestamp() $$;
revoke all on function public.iv_now() from public;
revoke all on function public.iv_now() from anon;
grant execute on function public.iv_now() to authenticated;
grant execute on function public.iv_is_judge(), public.iv_is_admin(), public.iv_my_session(), public.iv_is_locked(),
                          public.iv_show_finance(), public.iv_can_see(text), public.iv_can_see_student(text) to authenticated;

-- 通知 Supabase 的資料介面重新讀取結構（令新資料表即時可用）
notify pgrst, 'reload schema';

-- 完成。可用以下查詢確認（應見到 8 個 iv_ 資料表，全部 rowsecurity = true）：
-- select tablename, rowsecurity from pg_tables where schemaname='public' and tablename like 'iv_%' order by 1;
