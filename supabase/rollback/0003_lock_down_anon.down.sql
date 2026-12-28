-- ============================================================================
-- 0003_lock_down_anon の取り消し（緊急時のみ・本番で使う場合は runbooks/S4-auth-rls.md の手順で）
--
-- 未ログイン（anon）でのアクセスを 0001 の状態に戻す。旧アプリ（anon で動作）に戻すときに使う。
-- ⚠ 旧ログイン用の app_settings.auth_hash は戻らない（0003 で削除済み）。旧アプリでログインするには
--   バックアップから戻すか、runbook の「旧ログインに戻す場合」の SQL で作り直す。
-- 適用: psql -v ON_ERROR_STOP=1 --single-transaction -f supabase/rollback/0003_lock_down_anon.down.sql
-- ============================================================================

do $$
declare
  t text;
begin
  foreach t in array array[
    'app_settings', 'account_settings', 'account_records', 'meal_preferences',
    'meal_recipes', 'meal_plans', 'ai_proposals', 'meal_shopping_lists'
  ] loop
    execute format('alter table public.%I alter column household_id drop not null', t);
    execute format('grant all on public.%I to anon', t);
  end loop;
end $$;

grant execute on function public.current_household_id() to anon;

-- 0001 と同じ定義
create policy "allow_anon_select" on public.app_settings for select using (true);
create policy "allow_anon_insert" on public.app_settings for insert with check (true);
create policy "allow_anon_update" on public.app_settings for update using (true) with check (true);
create policy "allow_anon_all_account_settings" on public.account_settings using (true) with check (true);
create policy "allow_anon_all_account_records"  on public.account_records  using (true) with check (true);
create policy "allow_anon_all_meal_preferences" on public.meal_preferences using (true) with check (true);
create policy "allow_anon_all_meal_recipes"     on public.meal_recipes     using (true) with check (true);
create policy "allow_anon_all_meal_plans"       on public.meal_plans       using (true) with check (true);
create policy "allow_anon_all_ai_proposals"     on public.ai_proposals     using (true) with check (true);
create policy "allow_anon_all_shopping_lists"   on public.meal_shopping_lists using (true) with check (true);
