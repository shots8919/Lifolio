# S4 Runbook ── 認証（Supabase Auth）と RLS（世帯ごとのデータ分離）

> 目的: リスク R1（誰でもデータを読み書きできる）・R2（認証が画面上の飾り）を解消する。
> 状態: **ローカル検証済み（2026-12-28）／本番は未反映**。本番の各操作は、その都度あなたの確認を取ってから行う。

---

## 1. 何が変わるか

| | これまで | S4 以後 |
|---|---|---|
| ログイン | 画面で `sha256(ユーザー名:パスワード)` を `app_settings.auth_hash` と照合し、ブラウザに「ログイン済み」フラグを保存 | **Supabase Auth** でログイン。ユーザー名は内部で `<ユーザー名>@lifolio.invalid` に変換（`src/lib/auth.ts`） |
| アカウント | 夫婦で1つ | **夫・妻それぞれのアカウント**（管理画面で作成。新規登録は禁止） |
| データの読み書き | 未ログイン（anon key）で全テーブルを読み書き・削除できる | **ログイン中で、世帯に登録されている人だけ**。自分の世帯のデータだけ見える |
| AIまとめ（Edge Function） | anon key で呼べる | ログイン中の世帯メンバーだけ（それ以外は 401） |
| パスワード変更 | `auth_hash` を書き換え（4文字以上） | Supabase Auth で変更（現在のパスワードで本人確認・8文字以上） |
| ログアウト | ブラウザのフラグを消すだけ | その端末のセッションを破棄し、ページを読み直す（他の端末はログインしたまま） |

### 関係するファイル
| ファイル | 内容 |
|---|---|
| `supabase/migrations/0002_auth_households.sql` | 段階1（追加のみ）: `households` / `household_members` / `current_household_id()`、8テーブルに `household_id`（既定値＝ログイン中の世帯）、ログインユーザー向けの「自分の世帯だけ」ポリシー。**旧アプリはそのまま動く** |
| `supabase/migrations/0003_lock_down_anon.sql` | 段階2（遮断）: `household_id` を必須化、anon のポリシー・権限を撤去、`auth_hash` 削除。最後に安全確認（anon/public 向けポリシーが残っている・RLS 無効のテーブルがある・anon が権限を持つテーブルがある、のどれかで失敗し全体が取り消される） |
| `supabase/rollback/0003_…down.sql` / `0002_…down.sql` | 切り戻し用（下の §5） |
| `supabase/tests/database/rls_households.test.sql` | RLS のテスト（`supabase test db`） |
| `supabase/seed.sql` | ローカル用のユーザー（dev-otto / dev-tsuma / dev-other、パスワード dev12345）と別世帯のデータ |
| `supabase/config.toml` | ローカルも新規登録を禁止（`[auth] enable_signup = false`） |
| `src/stores/authStore.ts` ほか | ログイン状態を Supabase のセッションから作る。画面: LoginPage / App（ProtectedRoute）/ Sidebar / SettingsPage |
| `supabase/functions/finance-summary/index.ts` | 世帯メンバーかを確認してから Gemini を呼ぶ |

### 世帯とユーザーの対応
- 既存データはすべて初期世帯 `00000000-0000-4000-8000-000000000001`（わが家）に紐付ける。
- `household_members.person_key` は既存の列名との対応（`shota` = 夫 / `miyu` = 妻）。画面の表示名は `src/lib/people.ts`。
- 追加・変更は管理者（SQL）だけ。アプリからは読むだけ。

---

## 2. ローカル検証の結果（2026-12-28 実施）

| 確認 | 結果 |
|---|---|
| `supabase db reset`（0001→0002→0003→seed） | ✅ |
| RLS テスト `supabase test db`（26件: anon 遮断、世帯の分離、他世帯IDでの追加・他世帯への移動の拒否、見えない行の変更・削除が効かない、未登録ユーザーは何も見えない 等） | ✅ 26/26。期待値を故意に変えると失敗することも確認 |
| 移行中の状態（0002 のみ）で、旧アプリ相当（anon）の読み書き・新ログインの読み書き | ✅ 両方動く。anon で追加した行は `household_id` が空 → 0003 で初期世帯に紐付くことを確認 |
| 想定外のポリシー／RLS 無効のテーブル／anon に権限が残るテーブルがある状態で 0003 を適用 | ✅ それぞれエラーで止まり、何も変わらない（全体が取り消される） |
| 切り戻し（0003.down → 0002.down） | ✅ スキーマ（権限含む）が 0001 と一致。順番を間違えるとエラーで止まる |
| 新規登録 API | ✅ `signup_disabled` で拒否 |
| Edge Function | ✅ anon key だけ → 401 / 不正トークン → 401 / 世帯未登録 → 401 / 世帯メンバー → 通過 |
| 画面の E2E（23項目）: 旧ログイン状態が残っていても入れない、ID・パスワード違い、元のページへ戻る、再読み込みで維持、AIまとめ、パスワード変更（本人確認・8文字・変更後は旧パスワード不可）、ログアウトでセッション破棄（通信エラーでも端末からは消える）、妻でも同じデータ、別世帯からは見えない | ✅ 23/23 |
| 独立レビュー（別エージェント） | ✅ 致命的な指摘なし。指摘（ログアウト失敗時の再ログイン、秘密情報の更新手順、安全確認の拡張、世帯テーブルの権限 等）は反映済み |
| アプリの主な書き込み（振込確定・再確定・控除設定・献立の保存・APIキー保存）がログイン中に動き、自分の世帯の行になる | ✅ |

---

## 3. 本番切替の手順

> 本番DBは migration 管理されていないため、`supabase db push` は使わない。SQL ファイルを psql でトランザクションとして適用する。
> 接続: Session Pooler `aws-1-ap-northeast-1.pooler.supabase.com:5432`、ユーザー `postgres.daxobewnunuofkxrkmri`。

### 3.0 事前準備（あなた）
1. 2人のユーザー名と初期パスワードを決める（ユーザー名は英小文字・数字・`.` `_` `-` の 1〜32 文字。パスワードは8文字以上）。**チャットには書かない。**
   - ⚠ **旧ログインのパスワードは使い回さない**。旧方式のパスワードハッシュ（ソルトなし sha256）は anon key で誰でも読めたため、漏れた前提で扱う。
2. `~/.lifolio-deploy.env`（chmod 600・リポジトリ外）に以下を入れる。使い終わったら削除する。
   - `SUPABASE_DB_PASSWORD`（バックアップと SQL 適用）
   - `SUPABASE_ACCESS_TOKEN`（Edge Function のデプロイ）

### 3.1 バックアップ（Claude・読み取りのみ）
`scripts/backup-prod.sh` で `backups/<時刻>/` に取得し、`MANIFEST.txt` の件数を記録する。

### 3.2 リハーサル（Claude・ローカル）
まず、3.1 の `schema.sql`（本番のスキーマ）と 0001 のスキーマを比べ、本番にだけあるテーブル・ポリシー・権限が無いかを確認する（本番は migration 管理外のため）。差があれば、進める前にあなたに報告して相談する。

次に、ローカルを 0001 だけの状態にして、3.1 の `data.sql` を投入 → 0002 → ローカル用ユーザーを作って紐付け → 0003 → 確認 → 最後に `supabase db reset` でダミーデータに戻す。
確認: 各テーブルの件数が変わらない／`household_id` が空の行が 0／2人で全データが見える／anon では読めない。

### 3.3 0002 を適用（Claude・本番・追加のみ）
```bash
psql "$DB_URL" -v ON_ERROR_STOP=1 --single-transaction -f supabase/migrations/0002_auth_households.sql
```
適用後: 現行の本番アプリ（旧ログイン）がそのまま使えることを確認する。

### 3.4 ユーザー作成と新規登録の禁止（あなた・Supabase 管理画面）
1. **Authentication → Users → Add user → Create new user**
   - Email: `<ユーザー名>@lifolio.invalid`（例: ユーザー名が `otto` なら `otto@lifolio.invalid`）
   - Password: 3.0 で決めた初期パスワード
   - **Auto Confirm User にチェック**（このドメインにはメールが届かないため）
   - 夫・妻の2人分作る
2. **Authentication → Sign In / Providers** で
   - 「Allow new users to sign up」を **OFF**（新規登録の禁止）
   - Email プロバイダは **ON のまま**（OFF にするとパスワードでのログイン自体ができなくなる）
   - ※ 画面の項目名は Supabase の更新で変わることがある

### 3.5 世帯への紐付け（Claude・本番）
```sql
insert into public.household_members (user_id, household_id, person_key)
select id, '00000000-0000-4000-8000-000000000001', 'shota' from auth.users where email = '<夫のユーザー名>@lifolio.invalid'
union all
select id, '00000000-0000-4000-8000-000000000001', 'miyu'  from auth.users where email = '<妻のユーザー名>@lifolio.invalid';
-- 確認: 2行
select m.person_key, u.email from public.household_members m join auth.users u on u.id = m.user_id;
```

### 3.6 新しい画面と Edge Function を公開（Claude）
1. ブランチを main にマージして push → GitHub Actions（テスト→ビルド→Pages）が成功するのを確認。
2. `supabase functions deploy finance-summary --project-ref daxobewnunuofkxrkmri`
3. この時点から旧ログインは使えない（画面が新しくなる）。

### 3.7 2人がログインして確認（あなた・妻）
- [ ] それぞれの端末でログインできる（サイドバーに「夫（…）でログイン中」/「妻（…）でログイン中」）
- [ ] データ照会・家計分析にこれまでのデータが全部出る
- [ ] 振込額計算の画面が開ける（確定は必要なときだけ）
- [ ] 献立・レシピ・好み設定が出る
- [ ] 設定 → パスワード変更で、初期パスワードから各自のパスワードに変える
- [ ] AIまとめが作れる

### 3.8 0003 を適用（Claude・本番・遮断）
3.7 がすべて OK になってから。
```bash
psql "$DB_URL" -v ON_ERROR_STOP=1 --single-transaction -f supabase/migrations/0003_lock_down_anon.sql
```

### 3.9 遮断の確認（Claude）
- anon key だけで REST を呼ぶ → `permission denied`（401/42501）
- anon key だけで Edge Function を呼ぶ → 401
- 2人の画面は引き続き使える
- `select tablename, policyname, roles from pg_policies where schemaname = 'public';` に anon/public が無い

### 3.10 後片付け
- `~/.lifolio-deploy.env` を削除（Claude）
- Supabase のアクセストークンを Revoke（あなた・Account → Access Tokens）
- **献立AIの APIキー（Groq）を作り直す**（あなた）: このキーは `app_settings` に保存されていて、0003 までは anon key で誰でも読めたため。Groq Console で新しいキーを発行 → アプリの 設定 → AI設定 で登録 → 古いキーを削除。
- `backups/` のダンプには旧パスワードハッシュと上のキーが含まれる。ローカル以外に置かない・共有しない（`.gitignore` 済み）。不要になった古いダンプは削除してよい
- `04-risks-and-architecture.md` の R1/R2 を「解消」に更新

---

## 4. 本番切替後の運用

| こんなとき | どうする |
|---|---|
| パスワードを忘れた | 管理画面 Authentication → Users で該当ユーザーを選び、パスワードを再設定する（メールが届かないため「パスワード再設定メール」は使えない） |
| 端末を替えた・ログアウトした | もう一度ログインする（ログイン状態は端末ごと） |
| 人を追加したい | 現状は夫・妻の2人だけを想定（`person_key` は shota/miyu のみ）。追加する場合は設計から |

---

## 5. 切り戻し

| どこまで進んだか | 戻し方 |
|---|---|
| 3.3（0002）の後 | `psql … --single-transaction -f supabase/rollback/0002_auth_households.down.sql`。旧アプリはずっと動いている |
| 3.6（新画面）の後、0003 の前 | 新画面に問題 → main を revert して push（旧ログインに戻る。`auth_hash` は 0003 まで残っている）。Edge Function も前の版を再デプロイ |
| 3.8（0003）の後 | まず `supabase/rollback/0003_lock_down_anon.down.sql`（anon のアクセスが戻る）。旧画面に戻す場合は下の「旧ログインに戻す場合」も必要 |
| 何かおかしくなった | 3.1 のバックアップから復元（S0 Runbook の手順） |

**旧ログインに戻す場合**（0003 で `auth_hash` を消しているため）: パスワードを SQL Editor の履歴に残さないよう、ハッシュは手元で計算してから登録する。旧方式は誰でもハッシュを読める状態に戻るため、新しいパスワードを使う。
```bash
# 入力は画面に表示されず、シェルの履歴にも残らない。「ユーザー名:パスワード」の形で入力する
read -rs -p 'ユーザー名:パスワード> ' up; echo; printf '%s' "$up" | sha256sum | cut -d' ' -f1; unset up
```
```sql
insert into public.app_settings (key, value, household_id)
values ('auth_hash', '<上で表示された64文字>', '00000000-0000-4000-8000-000000000001');
```

---

## 6. 既知の制約・後続の作業

- **一意制約は全体で一意のまま**: `account_records.month`、`app_settings.key`、`account_settings.key`、`meal_plans (date, meal_type, dish_role)`。1世帯での運用なら問題ない。2つ目の世帯を本番に作る前に、`(household_id, …)` の一意制約へ変え、アプリの `onConflict` も合わせる（`account_records` は保護対象のため、その時に別途計画する）。
- **移行中（0002〜0003 の間）**: 旧ポリシーがログインユーザーにも効くため、世帯で絞り込まれない。本番は1世帯なので影響なし。0003 で解消する。
- **献立AIの Groq キー**は引き続き `app_settings` にある（世帯のログインユーザーだけが読める状態にはなった）。サーバへの退避は S3。
