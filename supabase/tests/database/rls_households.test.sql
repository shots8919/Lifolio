-- ============================================================================
-- RLS（世帯ごとの分離）のテスト。`supabase test db` で実行する（ローカル専用）。
-- 前提: supabase db reset 済み（0001〜0003 と seed.sql の dev ユーザー・別世帯データ）。
-- テストはトランザクション内で行い、最後に rollback するのでデータは残らない。
--
--   dev-otto  (…0001) わが家 の夫   dev-tsuma (…0002) わが家 の妻
--   dev-other (…0003) 別世帯の人    （このテスト内で作る）世帯に未登録のユーザー (…0009)
-- ============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(26);

-- ---------------------------------------------------------------------------
-- 構造: 8テーブルすべてで RLS 有効・household_id 必須・anon 向けのポリシーが無い
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from pg_tables
    where schemaname = 'public' and rowsecurity
      and tablename in ('app_settings', 'account_settings', 'account_records', 'meal_preferences',
                        'meal_recipes', 'meal_plans', 'ai_proposals', 'meal_shopping_lists',
                        'households', 'household_members')),
  10, '全テーブルで RLS が有効');

select is(
  (select count(*)::int from information_schema.columns
    where table_schema = 'public' and column_name = 'household_id' and is_nullable = 'NO'
      and table_name in ('app_settings', 'account_settings', 'account_records', 'meal_preferences',
                         'meal_recipes', 'meal_plans', 'ai_proposals', 'meal_shopping_lists')),
  8, '8テーブルすべてで household_id が NOT NULL');

select is(
  (select count(*)::int from pg_policies
    where schemaname = 'public' and ('anon' = any(roles) or 'public' = any(roles))),
  0, 'anon / public 向けのポリシーが残っていない');

select is(
  (select count(*)::int from public.app_settings where key = 'auth_hash'),
  0, '旧ログインのパスワードハッシュが削除されている');

-- 世帯に未登録のユーザー（管理者が作ったが household_members に入れ忘れた、などを想定）
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change, email_change_token_new)
values ('00000000-0000-0000-0000-000000000000', '10000000-0000-4000-8000-000000000009',
  'authenticated', 'authenticated', 'nobody@lifolio.invalid', '', now(),
  '{}', '{}', now(), now(), '', '', '', '');

-- ---------------------------------------------------------------------------
-- 未ログイン（anon）: テーブルにも関数にも触れない
-- ---------------------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);

select throws_ok($$ select * from public.account_records $$, '42501', null,
  'anon は共有口座の記録を読めない');
select throws_ok($$ select * from public.app_settings $$, '42501', null,
  'anon はアプリ設定（APIキー等）を読めない');
select throws_ok($$ insert into public.meal_recipes (name, genre, type) values ('x', '和食', '主菜') $$,
  '42501', null, 'anon はデータを追加できない');
select throws_ok($$ select * from public.household_members $$, '42501', null,
  'anon は世帯メンバーを読めない');
select throws_ok($$ select public.current_household_id() $$, '42501', null,
  'anon は current_household_id() を実行できない');

-- ---------------------------------------------------------------------------
-- わが家の夫（dev-otto）: 自分の世帯のデータだけ
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub": "10000000-0000-4000-8000-000000000001", "role": "authenticated"}', true);

select is(public.current_household_id(), '00000000-0000-4000-8000-000000000001'::uuid,
  '夫の世帯ID が わが家');
select is((select count(*)::int from public.account_records), 14, '夫は わが家 の記録14件だけ見える');
select is((select count(*)::int from public.account_records where month = '2000-01'), 0,
  '夫には別世帯の記録が見えない');
select is((select count(*)::int from public.meal_recipes where name = '別世帯のレシピ'), 0,
  '夫には別世帯のレシピが見えない');
select is((select count(*)::int from public.household_members), 2, '夫には わが家 の2人だけ見える');
select is((select count(*)::int from public.households), 1, '夫には自分の世帯だけ見える');

-- household_id を省略して追加すると、自分の世帯になる（アプリは household_id を送らない）
insert into public.meal_recipes (name, genre, type) values ('テスト追加', '和食', '主菜');
select is((select household_id from public.meal_recipes where name = 'テスト追加'),
  '00000000-0000-4000-8000-000000000001'::uuid, '追加した行は既定で自分の世帯になる');

select throws_ok(
  $$ insert into public.meal_recipes (name, genre, type, household_id)
     values ('なりすまし', '和食', '主菜', '00000000-0000-4000-8000-000000000002') $$,
  '42501', null, '他の世帯のIDを指定した追加は拒否される');
select throws_ok(
  $$ update public.meal_recipes set household_id = '00000000-0000-4000-8000-000000000002'
     where name = 'テスト追加' $$,
  '42501', null, '自分の行を他の世帯へ移す変更は拒否される');

-- 見えない行は変更・削除できない（0件扱い）
update public.account_records set current_balance = 0 where month = '2000-01';
delete from public.meal_recipes where name = '別世帯のレシピ';

select throws_ok(
  $$ insert into public.household_members (user_id, household_id, person_key)
     values ('10000000-0000-4000-8000-000000000009', '00000000-0000-4000-8000-000000000001', 'miyu') $$,
  '42501', null, 'ログインユーザーは世帯メンバーを追加できない（管理者のみ）');

-- ---------------------------------------------------------------------------
-- 別世帯の人（dev-other）
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  '{"sub": "10000000-0000-4000-8000-000000000003", "role": "authenticated"}', true);

select is((select count(*)::int from public.account_records), 1, '別世帯の人には自分の記録1件だけ見える');
select is((select current_balance from public.account_records where month = '2000-01'), 10000,
  '夫からの変更は別世帯の記録に反映されていない');
select is((select count(*)::int from public.meal_recipes), 1, '別世帯のレシピは夫に削除されていない');
select is((select count(*)::int from public.meal_recipes where name = 'テスト追加'), 0,
  '別世帯の人には わが家 の追加分が見えない');

-- ---------------------------------------------------------------------------
-- 世帯に未登録のユーザー: 何も見えず、何も追加できない
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  '{"sub": "10000000-0000-4000-8000-000000000009", "role": "authenticated"}', true);

select is(public.current_household_id(), null, '未登録ユーザーの世帯ID は null');
select is((select count(*)::int from public.account_records), 0, '未登録ユーザーには記録が見えない');
select throws_ok($$ insert into public.meal_recipes (name, genre, type) values ('x', '和食', '主菜') $$,
  '42501', null, '未登録ユーザーは追加できない');

reset role;
select * from finish();
rollback;
