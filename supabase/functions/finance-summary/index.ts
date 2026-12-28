// ============================================================================
// Supabase Edge Function: finance-summary
//
// クライアントから受け取った月次の金額（input）を Gemini に渡し、日本語の説明文を返す。
// Gemini APIキーはサーバの Secret(GEMINI_API_KEY) に置き、クライアントには出さない。
//
// このFunctionはDBに触れない（純粋な「数値→文章」変換）。AIには「与えられた数値の事実のみ。
// 助言・評価・推測はしない」と指示する。
// 呼べるのはログイン中で世帯に登録されている人だけ（isHouseholdMember。anon key だけでは 401）。
// それでも入力は sanitizeInput で「決まった項目の数値と月表記だけ」に組み直す
// （任意の文章を Gemini に中継させない／名前などを送らせない）。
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

// 入力はフロントの buildAiSummaryInput（financeAnalytics.ts）が作るJSON:
//   { 対象月, 月ごとの記録: [{ 月, 使った額, 補充前の残り, 目標残高,
//       二人の内訳: [{ 人: '夫'|'妻', 給料（手取り）, 振込額, 負担割合（%） }] }],
//     使った額の平均: { 何ヶ月分か, 平均額 } }
// 2026-12-28 ユーザー判断で金額は送ってよいことになった。名前・控除の内訳（自由記述）・
// 識別情報は送らない。キーを日本語にしているのは、旧版で AI が transTotal などの
// 英語キーを本文に書き写した（2026-12 確認）ため。
// ─── 入力の検証と組み直し ──────────────────────────────────────
const MAX_BODY_BYTES = 16 * 1024
const MAX_MONTHS = 24
const MAX_YEN = 100_000_000 // 1億円。これを超える金額は入力ミスか不正とみなす
const MONTH_RE = /^\d{4}年(1[0-2]|[1-9])月$/
const PEOPLE = ['夫', '妻']

class InputError extends Error {}

function yenValue(v: unknown, opts: { nullable?: boolean; min?: number; max?: number } = {}): number | null {
  if (v === null && opts.nullable) return null
  const min = opts.min ?? -MAX_YEN
  const max = opts.max ?? MAX_YEN
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new InputError('数値の項目が不正です')
  return v
}

function monthLabel(v: unknown): string {
  if (typeof v !== 'string' || !MONTH_RE.test(v)) throw new InputError('月の表記が不正です')
  return v
}

function record(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new InputError('項目の形式が不正です')
  return v as Record<string, unknown>
}

/** フロントの buildAiSummaryInput と同じ形だけを受け付け、許可した項目だけで組み直す */
function sanitizeInput(raw: unknown) {
  const o = record(raw)
  const months = o['月ごとの記録']
  if (!Array.isArray(months) || months.length === 0 || months.length > MAX_MONTHS) {
    throw new InputError(`月ごとの記録は1〜${MAX_MONTHS}件にしてください`)
  }
  const avg = record(o['使った額の平均'])
  return {
    対象月: monthLabel(o['対象月']),
    月ごとの記録: months.map(m => {
      const r = record(m)
      const people = r['二人の内訳']
      if (!Array.isArray(people) || people.length !== 2) throw new InputError('二人の内訳が不正です')
      return {
        月: monthLabel(r['月']),
        使った額: yenValue(r['使った額'], { nullable: true }),
        補充前の残り: yenValue(r['補充前の残り']),
        目標残高: yenValue(r['目標残高'], { min: 0 }),
        二人の内訳: people.map(p => {
          const q = record(p)
          if (!PEOPLE.includes(q['人'] as string)) throw new InputError('人の表記が不正です')
          return {
            人: q['人'] as string,
            '給料（手取り）': yenValue(q['給料（手取り）'], { min: 0 }),
            振込額: yenValue(q['振込額']),
            '負担割合（%）': yenValue(q['負担割合（%）'], { min: 0, max: 100 }),
          }
        }),
      }
    }),
    使った額の平均: {
      何ヶ月分か: yenValue(avg['何ヶ月分か'], { min: 0, max: MAX_MONTHS }),
      平均額: yenValue(avg['平均額'], { nullable: true }),
    },
  }
}

function buildPrompt(input: unknown): string {
  return [
    'あなたは家計データを説明するアシスタントです。',
    '次のJSONは、ある夫婦の「生活費の支払いに使う共有口座」の月ごとの記録です。金額はすべて円。',
    '- 使った額: 前回の補充から今回までに口座から出ていった額の推定値。null は前月の記録がなく算出できない月。',
    '- 補充前の残り: 補充する直前に口座に残っていた額。目標残高との差額を2人で振り込んで補充する。',
    '- 二人の内訳: 夫と妻それぞれの給料（手取り）、振込額、負担割合（給料から家賃補助などの手当を除いた額の比率で決まる）。',
    '',
    '書き方のルール:',
    '- 日本語で2〜4文。箇条書きや見出しは使わない。',
    '- まず対象月に使った額を述べ、前の月や平均と比べて多いか少ないかを数値で示す。平均に触れるときは「直近◯ヶ月分の平均」と、何ヶ月分かを正確に書く。',
    '- 対象月の使った額が null のときは、前月の記録がないため算出できないことだけを述べ、比較はしない。',
    '- 前の月と比べて給料や負担割合に目立つ変化があれば、事実として一言添える（無ければ触れなくてよい）。',
    '- 人は「夫」「妻」とだけ呼ぶ。',
    '- 推測・助言・評価（良い／悪い、使いすぎ等）・将来予測はしない。',
    '- JSONの項目名やキー名をそのまま書き写さず、自然な文章にする。',
    '- 金額は「38,000円」のように3桁区切りで書く。',
    '',
    'データ:',
    JSON.stringify(input, null, 2),
  ].join('\n')
}

// 呼び出し元のトークンで current_household_id()（0002 で作成）を呼び、世帯IDが返るかで判定する。
// トークンの検証は PostgREST が行う。anon key・期限切れ・世帯未登録のユーザーはすべて false。
async function isHouseholdMember(req: Request): Promise<boolean> {
  const authorization = req.headers.get('authorization') ?? ''
  // @ts-ignore Deno.env は実行環境で提供される（SUPABASE_URL / SUPABASE_ANON_KEY は自動で入る）
  const url = Deno.env.get('SUPABASE_URL'), anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  if (!authorization.startsWith('Bearer ') || !url || !anonKey) return false
  const res = await fetch(`${url}/rest/v1/rpc/current_household_id`, {
    method: 'POST',
    headers: { apikey: anonKey, authorization, 'content-type': 'application/json' },
    body: '{}',
  })
  if (!res.ok) return false
  const householdId = await res.json()
  return typeof householdId === 'string' && householdId.length > 0
}

// @ts-ignore Deno はEdge Function実行環境で提供される
Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)

  try {
    if (!(await isHouseholdMember(req))) return json({ error: 'ログインが必要です' }, 401)
  } catch {
    return json({ error: 'ログイン状態を確認できませんでした' }, 502)
  }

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

  let input: ReturnType<typeof sanitizeInput>
  try {
    const text = await req.text()
    if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
      return json({ error: 'リクエストが大きすぎます' }, 413)
    }
    const body = JSON.parse(text)
    input = sanitizeInput(body?.input ?? body)
  } catch (e) {
    const message = e instanceof InputError ? e.message : 'リクエストボディが不正なJSONです'
    return json({ error: message }, 400)
  }

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        // キーは URL ではなくヘッダーで渡す（URL はログに残りやすいため）
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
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
