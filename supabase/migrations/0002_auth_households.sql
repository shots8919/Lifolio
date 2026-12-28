-- ============================================================================
-- 0002_auth_households ── S4 段階1: 世帯モデルの追加（追加のみ・現行アプリを止めない）
--
-- - households / household_members を新設（ログインユーザー → 世帯・夫/妻 の対応）
-- - 既存8テーブルに household_id を追加し、既存データを初期世帯に紐付ける
-- - ログインユーザー（authenticated）向けの「自分の世帯だけ」ポリシーを追加
--
-- ⚠ 旧来の anon 全許可ポリシーはここでは消さない。現行の本番アプリ（anon で動作）が
--   移行中も動き続けるようにするため。撤去は 0003（新ログインで2人が使えることを確認後）。
-- ⚠ account_records / account_settings は保護対象: 列の追加のみ。既存の列・制約は変更しない。
-- ============================================================================

-- 初期世帯（既存の単一データの持ち主）。固定IDにして移行手順・seed から参照しやすくする。
create table if not exists public.households (
  id         uuid        primary key default gen_random_uuid(),
  name       text        not null default 'わが家',
  created_at timestamptz not null default now()
);

insert into public.households (id, name)
values ('00000000-0000-4000-8000-000000000001', 'わが家')
on conflict (id) do nothing;

-- ログインユーザーと世帯の対応。person_key は既存データの列名（*_shota / *_miyu）との対応で、
-- 画面の表示名（夫/妻）は src/lib/people.ts で決める。当面は1ユーザー1世帯。
create table if not exists public.household_members (
  user_id      uuid        primary key references auth.users(id) on delete cascade,
  household_id uuid        not null references public.households(id) on delete cascade,
  person_key   text        not null check (person_key in ('shota', 'miyu')),
  created_at   timestamptz not null default now(),
  unique (household_id, person_key)
);

alter table public.households        enable row level security;
alter table public.household_members enable row level security;

-- ログイン中のユーザーの世帯ID（未ログイン・未登録なら null）。
-- security definer: household_members の RLS を経由せずに引く（ポリシー内での再帰を避ける）。
create or replace function public.current_household_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select household_id from public.household_members where user_id = auth.uid()
$$;

revoke all on function public.current_household_id() from public;
-- anon にも実行権を与えるのは移行中だけ（household_id の既定値として評価されるため。
-- 旧アプリの anon での追加が失敗しないように）。0003 で anon から外す。
grant execute on function public.current_household_id() to anon, authenticated;

-- 世帯・メンバーは「自分の世帯の分だけ見える」。追加・変更は管理者（SQL）のみ。
-- Supabase の既定権限では authenticated に書き込み・TRUNCATE（RLS が効かない）も付くため、読み取りだけに絞る。
revoke all on public.households, public.household_members from anon, authenticated;
grant select on public.households, public.household_members to authenticated;

create policy "members_select_own_household" on public.households
  for select to authenticated
  using (id = (select public.current_household_id()));

create policy "members_select_same_household" on public.household_members
  for select to authenticated
  using (household_id = (select public.current_household_id()));

-- 既存8テーブルに household_id を追加 → 既存データを初期世帯へ → 世帯単位のポリシーを追加
do $$
declare
  t text;
begin
  foreach t in array array[
    'app_settings', 'account_settings', 'account_records', 'meal_preferences',
    'meal_recipes', 'meal_plans', 'ai_proposals', 'meal_shopping_lists'
  ] loop
    execute format(
      'alter table public.%I add column if not exists household_id uuid '
      'references public.households(id) default public.current_household_id()', t);
    execute format('create index if not exists %I on public.%I (household_id)', t || '_household_id_idx', t);
    execute format(
      'update public.%I set household_id = %L where household_id is null',
      t, '00000000-0000-4000-8000-000000000001');
    execute format(
      'create policy %I on public.%I for all to authenticated '
      'using (household_id = (select public.current_household_id())) '
      'with check (household_id = (select public.current_household_id()))',
      t || '_own_household', t);
  end loop;
end $$;

-- API（PostgREST）に新しいテーブル・関数をすぐ認識させる
notify pgrst, 'reload schema';
