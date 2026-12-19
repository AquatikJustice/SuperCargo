// box-size lookups for the app, cached in KV so repeat asks never reach Supabase

const GAME = /^\d{1,2}\.\d{1,3}$/
const CONTRACT = /^[A-Za-z0-9_ ]{1,160}$/
// free KV takes 1,000 writes a day; six hours per type stays under it
const FRESH_S = 6 * 60 * 60

const reply = (status, body) => new Response(body, { status, headers: { 'Content-Type': 'text/plain' } })
const answers = (body) => new Response(body, { headers: { 'Content-Type': 'application/json' } })

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    if (request.method !== 'GET' || url.pathname !== '/box') return reply(404, 'Not found')
    const game = url.searchParams.get('game') ?? ''
    const contract = url.searchParams.get('contract') ?? ''
    if (!GAME.test(game) || !CONTRACT.test(contract)) return reply(400, 'Bad lookup')

    const key = `${game}|${contract}`
    const hit = await env.ANSWERS.get(key)
    if (hit !== null) return answers(hit)

    const { success } = await env.LIMITER.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' })
    // marked so the app can tell it from Cloudflare's own quota 429
    if (!success) return new Response('Slow down', { status: 429, headers: { 'Content-Type': 'text/plain', 'X-Box-Limit': '1' } })

    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/box_lookup`, {
      method: 'POST',
      headers: { apikey: env.SUPABASE_KEY, Authorization: `Bearer ${env.SUPABASE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ game, contract })
    })
    if (!res.ok) return reply(502, 'Lookup failed')
    const body = await res.text()
    // past the daily write cap the answer still goes out, just uncached
    ctx.waitUntil(env.ANSWERS.put(key, body, { expirationTtl: FRESH_S }).catch(() => {}))
    return answers(body)
  }
}
