-- ============================================================================
-- seed.sql ── ローカル開発専用のダミーデータ（本番とは無関係）
-- `supabase db reset` 実行時に、全マイグレーションの適用後に自動投入される。
-- ⚠ ここに本番の実データを絶対に書かないこと。
-- ============================================================================

-- ---------------------------------------------------------------------------
-- ログイン用のユーザー（ローカル専用）
--   ユーザー名     パスワード  役割
--   dev-otto       dev12345    わが家の 夫（shota）
--   dev-tsuma      dev12345    わが家の 妻（miyu）
--   dev-other      dev12345    別世帯の人（他の世帯のデータが見えないことの確認用）
-- アプリはユーザー名を「<ユーザー名>@lifolio.invalid」に変換して Supabase Auth でログインする
-- （src/lib/auth.ts）。本番のユーザーは Supabase の管理画面で作成する（runbooks/S4-auth-rls.md）。
-- ---------------------------------------------------------------------------
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  -- GoTrue はこれらが null だと読み込みに失敗するため空文字にする
  confirmation_token, recovery_token, email_change, email_change_token_new
)
select
  '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
  extensions.crypt('dev12345', extensions.gen_salt('bf')), now(),
  '{"provider": "email", "providers": ["email"]}', '{}', now(), now(),
  '', '', '', ''
from (values
  ('10000000-0000-4000-8000-000000000001'::uuid, 'dev-otto@lifolio.invalid'),
  ('10000000-0000-4000-8000-000000000002'::uuid, 'dev-tsuma@lifolio.invalid'),
  ('10000000-0000-4000-8000-000000000003'::uuid, 'dev-other@lifolio.invalid')
) as u(id, email)
on conflict (id) do nothing;

insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
select u.id::text, u.id, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
       'email', now(), now()
from auth.users u
where u.id in ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002',
               '10000000-0000-4000-8000-000000000003')
on conflict do nothing;

-- 世帯（わが家 は 0002 で作成済み）と、ユーザー → 世帯・夫/妻 の対応
insert into households (id, name) values
  ('00000000-0000-4000-8000-000000000002', 'テスト用の別世帯')
on conflict (id) do nothing;

insert into household_members (user_id, household_id, person_key) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'shota'),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', 'miyu'),
  ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000002', 'shota')
on conflict (user_id) do nothing;

-- ---------------------------------------------------------------------------
-- わが家 のデータ。household_id は明示する（seed は未ログインで実行されるため、
-- 既定値 current_household_id() が null になる）。
-- ---------------------------------------------------------------------------

-- 共有口座の設定（控除・目標残高）。アプリの user_settings jsonb 形状に一致させる。
insert into account_settings (key, value, household_id) values
  ('user_settings', '{
    "targetBalance": 100000,
    "shota": { "rentCheck": true, "rent": 20000, "transCheck": false, "trans": 0, "otherCheck": false, "others": [] },
    "miyu":  { "rentCheck": false, "rent": 0, "transCheck": true, "trans": 8000, "otherCheck": false, "others": [] }
  }'::jsonb, '00000000-0000-4000-8000-000000000001')
on conflict (key) do update set value = excluded.value;

-- サンプルレシピ（献立UIの動作確認用）
insert into meal_recipes (name, genre, type, difficulty, duration_min, ingredients, steps, is_favorite, household_id)
select r.*, '00000000-0000-4000-8000-000000000001'::uuid from (values
  ('鶏の唐揚げ', '和食', '主菜', 2, 30, '鶏もも肉, 醤油, 酒, にんにく, 片栗粉', '1. 下味をつける\n2. 片栗粉をまぶす\n3. 揚げる', true),
  ('ほうれん草のごま和え', '和食', '副菜', 1, 10, 'ほうれん草, すりごま, 醤油, 砂糖', '1. 茹でる\n2. 和える', false),
  ('豚汁', '和食', 'スープ・汁物', 1, 20, '豚バラ, 大根, 人参, ごぼう, 味噌', '1. 具を炒める\n2. 煮る\n3. 味噌を溶く', false)
) as r(name, genre, type, difficulty, duration_min, ingredients, steps, is_favorite)
on conflict do nothing;

-- サンプルの好み
insert into meal_preferences (person, type, category, name, household_id) values
  ('shota', 'love', '肉類', '鶏肉', '00000000-0000-4000-8000-000000000001'),
  ('miyu', 'dislike', '魚介類', 'パクチー', '00000000-0000-4000-8000-000000000001')
on conflict do nothing;

-- 共有口座の月次記録（家計分析ページの動作確認用・架空の値）
-- 値は振込計算の仕様どおりに算出: 控除→手取り→比率→按分（Math.round）、端数は miyu 側で吸収。
-- 控除は上の account_settings と同じ（shota: 家賃補助20000 / miyu: 交通費8000）。
insert into account_records (month, target_balance, current_balance, salary_shota, salary_miyu,
  shota_deduct, miyu_deduct, shota_deduct_items, miyu_deduct_items, net_shota, net_miyu,
  ratio_shota, ratio_miyu, trans_shota, trans_miyu, confirmed_at, household_id)
select r.*, '00000000-0000-4000-8000-000000000001'::uuid from (values
  ('2025-10', 100000, 52000, 312000, 214000, 20000, 8000, '[{"label": "家賃補助", "amount": 20000}]'::jsonb, '[{"label": "交通費", "amount": 8000}]'::jsonb, 292000, 206000, 0.5863, 0.4137, 28145, 19855, '2025-10-25 21:00:00+09'::timestamptz),
  ('2025-11', 100000, 48000, 318000, 214000, 20000, 8000, '[{"label": "家賃補助", "amount": 20000}]', '[{"label": "交通費", "amount": 8000}]', 298000, 206000, 0.5913, 0.4087, 30746, 21254, '2025-11-25 21:00:00+09'),
  ('2025-12', 100000, 61000, 455000, 301000, 20000, 8000, '[{"label": "家賃補助", "amount": 20000}]', '[{"label": "交通費", "amount": 8000}]', 435000, 293000, 0.5975, 0.4025, 23304, 15696, '2025-12-25 21:00:00+09'),
  ('2026-01', 100000, 44000, 315000, 216000, 20000, 8000, '[{"label": "家賃補助", "amount": 20000}]', '[{"label": "交通費", "amount": 8000}]', 295000, 208000, 0.5865, 0.4135, 32843, 23157, '2026-01-25 21:00:00+09'),
  ('2026-02', 100000, 57000, 315000, 216000, 20000, 8000, '[{"label": "家賃補助", "amount": 20000}]', '[{"label": "交通費", "amount": 8000}]', 295000, 208000, 0.5865, 0.4135, 25219, 17781, '2026-02-25 21:00:00+09'),
  ('2026-03', 100000, 39000, 322000, 219000, 20000, 8000, '[{"label": "家賃補助", "amount": 20000}]', '[{"label": "交通費", "amount": 8000}]', 302000, 211000, 0.5887, 0.4113, 35910, 25090, '2026-03-25 21:00:00+09'),
  ('2026-04', 120000, 66000, 330000, 222000, 20000, 8000, '[{"label": "家賃補助", "amount": 20000}]', '[{"label": "交通費", "amount": 8000}]', 310000, 214000, 0.5916, 0.4084, 31947, 22053, '2026-04-25 21:00:00+09'),
  ('2026-05', 120000, 71000, 330000, 224000, 20000, 8000, '[{"label": "家賃補助", "amount": 20000}]', '[{"label": "交通費", "amount": 8000}]', 310000, 216000, 0.5894, 0.4106, 28878, 20122, '2026-05-25 21:00:00+09'),
  ('2026-06', 120000, 58000, 468000, 312000, 20000, 8000, '[{"label": "家賃補助", "amount": 20000}]', '[{"label": "交通費", "amount": 8000}]', 448000, 304000, 0.5957, 0.4043, 36936, 25064, '2026-06-25 21:00:00+09'),
  ('2026-07', 120000, 80000, 334000, 224000, 20000, 8000, '[{"label": "家賃補助", "amount": 20000}]', '[{"label": "交通費", "amount": 8000}]', 314000, 216000, 0.5925, 0.4075, 23698, 16302, '2026-07-25 21:00:00+09'),
  ('2026-08', 120000, 92000, 334000, 226000, 20000, 8000, '[{"label": "家賃補助", "amount": 20000}]', '[{"label": "交通費", "amount": 8000}]', 314000, 218000, 0.5902, 0.4098, 16526, 11474, '2026-08-25 21:00:00+09'),
  ('2026-09', 120000, 75000, 338000, 226000, 20000, 8000, '[{"label": "家賃補助", "amount": 20000}]', '[{"label": "交通費", "amount": 8000}]', 318000, 218000, 0.5933, 0.4067, 26698, 18302, '2026-09-25 21:00:00+09'),
  ('2026-10', 120000, 99000, 338000, 228000, 20000, 8000, '[{"label": "家賃補助", "amount": 20000}]', '[{"label": "交通費", "amount": 8000}]', 318000, 220000, 0.5911, 0.4089, 12413, 8587, '2026-10-25 21:00:00+09'),
  ('2026-11', 120000, 86000, 341000, 228000, 20000, 8000, '[{"label": "家賃補助", "amount": 20000}]', '[{"label": "交通費", "amount": 8000}]', 321000, 220000, 0.5933, 0.4067, 20174, 13826, '2026-11-25 21:00:00+09')
) as r
on conflict (month) do nothing;

-- ---------------------------------------------------------------------------
-- 別世帯のデータ（dev-other にだけ見え、わが家の2人には見えないことの確認用）。
-- account_records.month は現状「全体で一意」のため、わが家と重ならない月にする。
-- ---------------------------------------------------------------------------
insert into account_records (month, target_balance, current_balance, salary_shota, salary_miyu,
  net_shota, net_miyu, ratio_shota, ratio_miyu, trans_shota, trans_miyu, household_id) values
  ('2000-01', 50000, 10000, 200000, 200000, 200000, 200000, 0.5, 0.5, 20000, 20000,
   '00000000-0000-4000-8000-000000000002')
on conflict (month) do nothing;

insert into meal_recipes (name, genre, type, difficulty, duration_min, household_id) values
  ('別世帯のレシピ', '和食', '主菜', 1, 10, '00000000-0000-4000-8000-000000000002')
on conflict do nothing;
