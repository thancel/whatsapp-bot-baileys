import { config } from '../config.js'
import { jidToNumber } from './utils.js'

function getSupabaseConfig(ctx) {
  const url = (ctx?.config?.supabaseUrl ?? config.supabaseUrl).trim().replace(/\/+$/, '')
  const key = (ctx?.config?.supabaseKey ?? config.supabaseKey).trim()
  return { url, key }
}

export async function supabaseFetch(ctx, path, init = {}) {
  const { url, key } = getSupabaseConfig(ctx)
  if (!url || !key) throw new Error('SUPABASE_NOT_CONFIGURED')

  const res = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...init.headers,
    },
    signal: AbortSignal.timeout(10_000),
  })

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`Supabase HTTP ${res.status}: ${body.slice(0, 200)}`)
  }

  return res.json()
}

export async function addScore(ctx, game, points = 1) {
  const chat = ctx?.chat
  const playerId = ctx?.senderNumber || jidToNumber(ctx?.sender) || ctx?.sender
  if (!chat || !playerId || !game || !points) return 0

  try {
    const total = await supabaseFetch(ctx, 'rpc/add_leaderboard_score', {
      method: 'POST',
      body: JSON.stringify({
        p_chat: chat,
        p_player_id: String(playerId),
        p_jid: ctx.sender || '',
        p_name: ctx.msg?.pushName || '',
        p_game: game,
        p_points: points,
      }),
    })
    return Number(total) || 0
  } catch (error) {
    ctx?.logger?.warn?.({ err: error, chat, game }, 'Gagal menyimpan skor ke Supabase')
    return 0
  }
}

export async function getRanking(chat, game = null, ctx = null) {
  if (!chat) return []
  const query = `leaderboard?chat=eq.${encodeURIComponent(chat)}&select=player_id,jid,name,total,games`
  const rows = await supabaseFetch(ctx, query)

  return (Array.isArray(rows) ? rows : [])
    .map((row) => ({
      id: row.player_id,
      jid: row.jid || '',
      name: row.name || '',
      total: row.total || 0,
      score: game ? row.games?.[game] || 0 : row.total || 0,
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.total - a.total || a.id.localeCompare(b.id))
}
