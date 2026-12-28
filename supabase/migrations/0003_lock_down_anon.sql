-- ============================================================================
-- 0003_lock_down_anon ── S4 段階2: 未ログイン（anon）でのデータアクセスを遮断する
--
-- 適用の前提（本番）: 新しいログイン画面を公開し、夫・妻の2人がログインして
-- データを見られることを確認済みであること。適用後、旧アプリ（anon で動作）は動かない。
--
-- - 移行中に anon で追加された行（household_id が null）を初期世帯に紐付けてから NOT NULL 化
-- - 0001 の anon 全許可ポリシーを撤去し、anon からテーブル権限も外す（多重の防御）
-- - 旧ログイン用のパスワードハッシュ（app_settings.auth_hash）を削除
-- ============================================================================

do $$
declare
  t text;
begin
  foreach t in array array[
    'app_settings', 'account_settings', 'account_records', 'meal_preferences',
    'meal_recipes', 'meal_plans', 'ai_proposals', 'meal_shopping_lists'
  ] loop
    execute format(
      'update public.%I set household_id = %L where household_id is null',
      t, '00000000-0000-4000-8000-000000000001');
    execute format('alter table public.%I alter column household_id set not null', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

drop policy if exists "allow_anon_select"                on public.app_settings;
drop policy if exists "allow_anon_insert"                on public.app_settings;
drop policy if exists "allow_anon_update"                on public.app_settings;
drop policy if exists "allow_anon_all_account_settings"  on public.account_settings;
drop policy if exists "allow_anon_all_account_records"   on public.account_records;
drop policy if exists "allow_anon_all_meal_preferences"  on public.meal_preferences;
drop policy if exists "allow_anon_all_meal_recipes"      on public.meal_recipes;
drop policy if exists "allow_anon_all_meal_plans"        on public.meal_plans;
drop policy if exists "allow_anon_all_ai_proposals"      on public.ai_proposals;
drop policy if exists "allow_anon_all_shopping_lists"    on public.meal_shopping_lists;

revoke execute on function public.current_household_id() from anon;

delete from public.app_settings where key = 'auth_hash';

-- 安全確認（どれか1つでも当てはまれば失敗させる。トランザクションで適用すれば全体が取り消される）
-- 本番は migration 管理外のため、手作業で作られたポリシー・テーブルがあっても気付けるようにする。
--   1. 誰にでも適用されるポリシー（anon / public 向け）が残っている
--   2. public スキーマに RLS が無効のテーブルがある
--   3. anon が public スキーマのテーブル・ビューに何らかの権限を持っている
do $$
declare
  leftover text;
begin
  select string_agg(tablename || '.' || policyname, ', ') into leftover
  from pg_policies
  where schemaname = 'public' and ('anon' = any(roles) or 'public' = any(roles));
  if leftover is not null then
    raise exception '未ログインでも使えるポリシーが残っています: %', leftover;
  end if;

  select string_agg(c.relname, ', ') into leftover
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity;
  if leftover is not null then
    raise exception 'RLS が無効のテーブルがあります: %', leftover;
  end if;

  select string_agg(distinct table_name, ', ') into leftover
  from information_schema.role_table_grants
  where table_schema = 'public' and grantee = 'anon';
  if leftover is not null then
    raise exception 'anon が権限を持つテーブル・ビューがあります: %', leftover;
  end if;
end $$;

notify pgrst, 'reload schema';
