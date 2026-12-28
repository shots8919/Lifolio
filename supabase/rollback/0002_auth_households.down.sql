-- ============================================================================
-- 0002_auth_households の取り消し（緊急時のみ・本番で使う場合は runbooks/S4-auth-rls.md の手順で）
--
-- 世帯モデルを撤去し、スキーマを 0001 の状態に戻す。先に 0003 を取り消してから適用すること
-- （0003 適用中は anon ポリシーが無いため、これだけ戻すと誰もデータを読めなくなる）。
-- 各テーブルのデータ行は消えない（household_id 列と世帯・メンバーの対応だけが消える）。
-- Supabase Auth のユーザー（auth.users）は消さない。不要なら管理画面で削除する。
-- 適用: psql -v ON_ERROR_STOP=1 --single-transaction -f supabase/rollback/0002_auth_households.down.sql
-- ============================================================================

do $$
declare
  t text;
begin
  if exists (select 1 from pg_policies where schemaname = 'public' and policyname = 'allow_anon_all_account_records') is false then
    raise exception '先に 0003_lock_down_anon.down.sql を適用してください';
  end if;
  foreach t in array array[
    'app_settings', 'account_settings', 'account_records', 'meal_preferences',
    'meal_recipes', 'meal_plans', 'ai_proposals', 'meal_shopping_lists'
  ] loop
    execute format('drop policy if exists %I on public.%I', t || '_own_household', t);
    -- 列と一緒に、その列のインデックス・外部キー・既定値も消える
    execute format('alter table public.%I drop column if exists household_id', t);
  end loop;
end $$;

drop table if exists public.household_members;
drop table if exists public.households;
drop function if exists public.current_household_id();
