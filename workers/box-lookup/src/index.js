// box-size lookups for the app, cached at the edge so repeat asks never reach Supabase

const GAME = /^\d{1,2}\.\d{1,3}$/
const CONTRACT = /^[A-Za-z0-9_ ]{1,160}$/
const FRESH_S = 600

const reply = (status, body) => new Response(body, { status, headers: { 'Content-Type': 'text/plain' } })

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    if (request.method !== 'GET' || url.pathname !== '/box') return reply(404, 'Not found')
    const game = url.searchParams.get('game') ?? ''
    const contract = url.searchParams.get('contract') ?? ''
    if (!GAME.test(game) || !CONTRACT.test(contract)) return reply(400, 'Bad lookup')

    // rebuilt so stray query params can't split the cache
    const key = new Request(`${url.origin}/box?game=${encodeURIComponent(game)}&contract=${encodeURIComponent(contract)}`)
    const cache = caches.default
    const hit = await cache.match(key)
    if (hit) return hit

    const { success } = await env.LIMITER.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' })
    if (!success) return reply(429, 'Slow down')

    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/box_lookup`, {
      method: 'POST',
      headers: { apikey: env.SUPABASE_KEY, Authorization: `Bearer ${env.SUPABASE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ game, contract })
    })
    if (!res.ok) return reply(502, 'Lookup failed')
    const out = new Response(await res.text(), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${FRESH_S}` }
    })
    ctx.waitUntil(cache.put(key, out.clone()))
    return out
  }
}
