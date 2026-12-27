// ============================================================================
// Supabase Edge Function: finance-summary
//
// クライアントから受け取った「account_records の集計値(input)」を Gemini に渡し、
// 日本語の要約テキストを返す。Gemini APIキーはサーバの Secret(GEMINI_API_KEY) に
// 保管し、クライアントには一切露出させない（合意アーキテクチャ: キーはサーバ側）。
//
// このFunctionはDBに触れない（純粋な「数値→文章」変換）。読取専用方針を維持し、
// AIには「与えられた数値の事実のみ説明・助言や推測はしない」と指示する。
//
// デプロイ手順は docs/redesign/runbooks/S5-ai-summary.md を参照。
// 実行環境は Deno（フロントの tsc/eslint 対象外）。
// ============================================================================

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'content-type': 'application/json' },
  })
}

// 入力はフロントの buildAiSummaryInput（financeAnalytics.ts）が作る最小限のJSON:
//   { 対象月, 共有口座で使った額の推移: [{ 月, 使った額 }], 対象月の振込合計,
//     使った額の平均: { 何ヶ月分か, 平均額 } }
// Gemini 無料枠の規約（個人情報・機微情報を送らない）に合わせ、給料・残高・氏名は含めない。
// キーを日本語にしているのは、旧版で AI が transTotal などの英語キーを本文に
// 書き写した（2026-12 確認）ため。
function buildPrompt(input: unknown): string {
  return [
    'あなたは家計データを説明するアシスタントです。',
    '次のJSONは、ある世帯の「生活費の支払いに使う共有口座」から、毎月いくら使ったかをまとめた数値です。',
    '「使った額」は前回の補充から今回までに口座から出ていった金額の推定値で、null は前月の記録がなく算出できない月です。金額はすべて円。',
    '',
    '書き方のルール:',
    '- 日本語で2〜3文。箇条書きや見出しは使わない。',
    '- 対象月に使った額と、前の月や平均と比べて多いか少ないかを、数値の事実として述べる。平均に触れるときは「直近◯ヶ月の平均」と、何ヶ月分かを正確に書く。',
    '- 推測・助言・評価（良い／悪い、使いすぎ等）・将来予測はしない。',
    '- JSONの項目名やキー名（例: 「対象月の振込合計」）をそのまま書き写さず、自然な文章にする。',
    '- 金額は「38,000円」のように3桁区切りで書く。',
    '',
    'データ:',
    JSON.stringify(input, null, 2),
  ].join('\n')
}

// @ts-ignore Deno はEdge Function実行環境で提供される
Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)

  // @ts-ignore Deno.env は実行環境で提供される
  const apiKey = Deno.env.get('GEMINI_API_KEY')
  if (!apiKey) {
    return json({ error: 'GEMINI_API_KEY が未設定です（supabase secrets set GEMINI_API_KEY=...）' }, 500)
  }
  // 既定は「最新の Flash-Lite」を指すエイリアス。固定名（例: gemini-2.0-flash）は
  // 提供終了で 404 になるため（2026-12 に実際に発生）、自動追従させる。
  // 特定モデルに固定したい場合は Secret GEMINI_MODEL で上書きする。
  // @ts-ignore
  const model = Deno.env.get('GEMINI_MODEL') || 'gemini-flash-lite-latest'

  let input: unknown
  try {
    const body = await req.json()
    input = body?.input ?? body
  } catch {
    return json({ error: 'リクエストボディが不正なJSONです' }, 400)
  }
  if (!input) return json({ error: 'input がありません' }, 400)

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: buildPrompt(input) }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 400 },
        }),
      },
    )

    if (!res.ok) {
      const detail = (await res.text()).slice(0, 300)
      return json({ error: `Gemini API エラー (${res.status})`, detail }, 502)
    }

    const data = await res.json()
    const parts = data?.candidates?.[0]?.content?.parts ?? []
    const summary = parts.map((p: { text?: string }) => p?.text ?? '').join('').trim()
    if (!summary) return json({ error: 'Gemini から空の応答が返りました' }, 502)

    return json({ summary })
  } catch (e) {
    return json({ error: `リクエスト失敗: ${(e as Error).message}` }, 500)
  }
})
