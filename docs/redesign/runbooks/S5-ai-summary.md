# S5.1 Runbook ── 家計AI要約（Gemini / Supabase Edge Function）

> 目的: 家計分析ページの「AIによる文章まとめ」を有効化する（任意機能）。
> **APIキーはサーバ（Edge Function の Secret）に置き、クライアントに露出させない。**
> このFunctionは**DBに触れない**（集計値→文章の変換のみ）。本番DBは変更しない。
> 既定では AI カード自体を表示しない（`VITE_ENABLE_AI_SUMMARY=true` のときだけ表示）。
> 未デプロイでも分析ページは正常動作する。

---

## 構成
```
ブラウザ（分析ページ）
  └─ supabase.functions.invoke('finance-summary', { input: 直近12ヶ月の金額 })
        └─ Edge Function finance-summary（Deno）
              └─ Gemini API（キーは Secret GEMINI_API_KEY）→ 要約テキスト
```
- 関数コード: `supabase/functions/finance-summary/index.ts`
- クライアント: `src/features/account/AnalysisPage.tsx`（AiSummaryCard）
- 入力の生成: `src/features/account/financeAnalytics.ts` の `buildAiSummaryInput`
- サーバー側の入力検証: `index.ts` の `sanitizeInput`。anon key は配布JSに含まれ誰でも呼べるため、
  決まった項目の数値と「YYYY年M月」表記だけを受け付けて組み直す（任意の文章の中継・名前の送信を防ぐ）。
  本文16KBまで・月数24件まで。キーは `x-goog-api-key` ヘッダーで渡す。

## 送るデータ（2026-12-28 ユーザー判断で拡張）
```json
{
  "対象月": "2026年11月",
  "月ごとの記録": [
    {
      "月": "2026年11月", "使った額": 34000, "補充前の残り": 86000, "目標残高": 120000,
      "二人の内訳": [
        { "人": "夫", "給料（手取り）": 341000, "振込額": 20174, "負担割合（%）": 59.3 },
        { "人": "妻", "給料（手取り）": 228000, "振込額": 13826, "負担割合（%）": 40.7 }
      ]
    }
    // …直近12ヶ月分
  ],
  "使った額の平均": { "何ヶ月分か": 12, "平均額": 42667 }
}
```
- **送らないもの**: 名前（「夫／妻」とだけ渡す）、控除の内訳（「その他」の自由記述に勤務先名などが入りうる）、ユーザーID・確定日時などの識別情報。
- 経緯: 当初は「使った額の推移」だけに絞ったが、ユーザーが「金額だけなら悪用されない」と判断し、給料・振込・負担割合まで広げた（2026-12-28）。
- キーを日本語にしているのは、旧版で AI が `transTotal` 等の英語キーを本文に書き写したため。
- 平均は「何ヶ月分か」を明示する（無いと「直近3ヶ月の平均」と誤記した）。
- 確認結果（ローカル, 2026-12-28）: 6回とも数値・期間が正確で、助言・英語キーの混入なし。給料が大きく増えた月（ボーナス月）を対象にすると「夫と妻の給料が前月より増加」と事実を一言添える。

## Gemini 規約メモ（2026-12-28 確認）
出典: https://aistudio.google.com/docs/terms （Effective March 23, 2026）
- 無料枠（Unpaid Services）: 送信内容と応答は Google の製品改善に使われ、人間のレビュアーが読むことがある。
  規約本文: *"Do not submit sensitive, confidential, or personal information to the Unpaid Services."*
  無料枠でのオプトアウト手段は無い。
- 有料枠（Cloud Billing 有効）: プロンプト・応答を製品改善に使わない（不正利用検知のための限定的なログのみ）。
- 名前を除いても、世帯の支出額や給料は個人に関する情報に当たりうる。
  → **ユーザー決定（2026-12-28）: 無料枠で有効化。送るのは金額のみ（給料・振込・負担割合を含む）、名前・自由記述・識別情報は送らない。**

## フラグ
| 変数 | 既定 | 意味 |
|---|---|---|
| `VITE_ENABLE_AI_SUMMARY` | `false` | `true` のときだけ AI カードを表示。本番は `.github/workflows/deploy.yml` で `'true'` に設定している（Edge Function を先にデプロイしておくこと） |

---

## 状況（2026-12-28 本番反映済み）
- Secret `GEMINI_API_KEY` を設定し、`finance-summary` を本番プロジェクトへデプロイした。
  - 確認: ダミー入力で文章が返る（200）／不正な入力は 400／キーなしは 401／CORS の事前確認 200。
- フロントは main（`f8ca03b`）のマージで GitHub Pages に公開。`VITE_ENABLE_AI_SUMMARY='true'`。
- 本番DB（テーブル/RLS/データ）は変更していない。

## モデル選定メモ（2026-12-28 検証）
| モデル | 結果 |
|---|---|
| `gemini-2.0-flash`（旧既定） | ❌ 404 提供終了 |
| `gemini-2.5-flash` | ❌ 404 新規ユーザー提供終了 |
| `gemini-flash-latest` | ❌ 120秒でタイムアウト（Edge Functionに不向き） |
| **`gemini-flash-lite-latest`（新既定）** | ✅ 約1秒・ルール遵守・前月比の数値も正確 |
| `gemini-3.5-flash-lite` | ✅ 動作（固定したい場合の候補） |

## 前提
- Supabase CLI: 導入済み（v2.116.0 / `~/.local/bin/supabase`）。手順は `S1-environments.md §1`。
  ```bash
  export PATH="$HOME/.local/bin:$PATH"   # 次回ログイン以降は ~/.profile が自動で通す
  supabase --version
  ```
- **Docker は不要**（`--use-api` でサーバ側バンドル）。
- Gemini APIキー（無料）: Google AI Studio で取得 → https://aistudio.google.com/app/apikey

---

## デプロイ手順（本番プロジェクト。DBは変更しない）
```bash
cd /home/miyuu/workspaces_vscode/Lifolio

# 1) プロジェクトにリンク（初回のみ）
supabase login
supabase link --project-ref daxobewnunuofkxrkmri

# 2) Gemini キーを Secret として登録（クライアントには出ない）
 supabase secrets set GEMINI_API_KEY='＜Google AI StudioのAPIキー＞'
#   任意でモデル固定: supabase secrets set GEMINI_MODEL='gemini-3.5-flash-lite'
#   （既定は自動追従エイリアス gemini-flash-lite-latest。gemini-2.0-flash / 2.5-flash は提供終了）

# 3) 関数をデプロイ（--use-api で Docker 不要）
supabase functions deploy finance-summary --use-api
```

> ⚠ APIキー・アクセストークンは**チャットや共有ドキュメントに貼らない**こと。
> `supabase secrets set` はコマンド先頭にスペースを入れてシェル履歴に残さない。

> `supabase functions deploy` は Edge Function（サーバレス）を追加するだけで、
> テーブルやRLSなどDBには一切変更を加えない。無料枠内で動作。

---

## 動作確認
1. アプリの `共有口座管理 › 家計分析` を開く。
2. 「AIによる文章まとめ」の **[まとめを作る]** を押す（カードが無ければ `VITE_ENABLE_AI_SUMMARY` を確認）。
3. 数秒で2〜4文のまとめ（使った額と前月・直近平均との比較、目立つ変化があれば給料・負担割合）が表示されればOK。
   英語の項目名（transTotal 等）や助言・評価が含まれていないことも確認する。

CLIからの単体テスト（任意）:
```bash
curl -i -X POST \
  "https://daxobewnunuofkxrkmri.supabase.co/functions/v1/finance-summary" \
  -H "Authorization: Bearer <SUPABASE_ANON_KEY>" \
  -H "content-type: application/json" \
  -d '{"input":{"対象月":"2026年6月","月ごとの記録":[{"月":"2026年6月","使った額":62000,"補充前の残り":58000,"目標残高":120000,"二人の内訳":[{"人":"夫","給料（手取り）":468000,"振込額":36936,"負担割合（%）":59.6},{"人":"妻","給料（手取り）":312000,"振込額":25064,"負担割合（%）":40.4}]}],"使った額の平均":{"何ヶ月分か":1,"平均額":62000}}}'
```

---

## 設計上の約束（要件遵守）
- AIには **「与えられた数値の事実のみ説明。推測・助言・将来予測はしない」** と指示（プロンプト内）。
- Function は検証済みの金額だけを受け取り、**DBの読み書きをしない**。
- キーは Secret 管理でクライアント非露出（現行のクライアント側AIキー方式=R4 とは別の安全な方式。将来 S3 で献立AIも同方式へ寄せる）。

## 完了条件
- [x] `supabase functions deploy finance-summary --use-api` 成功（2026-12-28）
- [x] `GEMINI_API_KEY` を Secret 設定（2026-12-28）
- [x] 規約を踏まえた利用方針をユーザーが決定 → 無料枠・金額のみ送る（2026-12-28）
- [ ] 本番の分析ページの「まとめを作る」で文章が表示される（ローカル・本番APIでは 2026-12-28 確認済み。本番画面はユーザー確認待ち）
- [x] 本番DB（テーブル/RLS/データ）は無変更のまま
