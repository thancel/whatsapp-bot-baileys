import { randomInt } from 'node:crypto'
import { supabaseFetch } from './leaderboard.js'
import { jidToNumber } from './utils.js'

export const DAILY_AMOUNT = 25_000
export const WORK_COOLDOWN_SEC = 7_200
const WIB_NOON_OFFSET_MS = 5 * 3_600_000 // 12:00 WIB = 05:00 UTC
const DAY_MS = 86_400_000

const SUFFIX_MULT = { k: 1_000, rb: 1_000, jt: 1_000_000, m: 1_000_000 }

export function formatRupiah(amount) {
  return `Rp${Math.trunc(Number(amount) || 0).toLocaleString('id-ID')}`
}

export function formatDuration(ms) {
  const total = Math.max(1, Math.ceil(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  return [hours ? `${hours}j` : '', hours || minutes ? `${minutes}m` : '', `${seconds}s`]
    .filter(Boolean)
    .join(' ')
}

export function getDailyPeriod(nowMs = Date.now()) {
  return Math.floor((nowMs - WIB_NOON_OFFSET_MS) / DAY_MS)
}

export function getNextDailyResetMs(nowMs = Date.now()) {
  return (getDailyPeriod(nowMs) + 1) * DAY_MS + WIB_NOON_OFFSET_MS
}

export function isBetToken(token = '') {
  return /^(all|allin|half|50%|-?\d[\d.,_]*(?:k|rb|jt|m)?)$/i.test(String(token).trim())
}

export function parseBet(token = '', balance = 0) {
  const raw = String(token).trim().toLowerCase()
  if (!raw) return null
  if (raw === 'all' || raw === 'allin') {
    const all = Math.trunc(Number(balance) || 0)
    return all > 0 ? all : null
  }
  if (raw === 'half' || raw === '50%') {
    const half = Math.floor((Number(balance) || 0) / 2)
    return half > 0 ? half : null
  }

  const m = raw.match(/^(\d[\d.,_]*)(k|rb|jt|m)?$/i)
  if (!m) return null
  const suffix = m[2]?.toLowerCase()
  let num
  if (suffix) {
    num = Math.floor(Number(m[1].replace(/_/g, '').replace(',', '.')) * SUFFIX_MULT[suffix])
  } else {
    num = Number(m[1].replace(/[._,]/g, ''))
  }
  if (!Number.isSafeInteger(num) || num <= 0) return null
  return num
}

export function randomWorkAmount() {
  return randomInt(10, 31) * 500 // Rp5.000 - Rp15.000
}

export function getPlayerId(ctx, targetJid = null) {
  if (targetJid) return jidToNumber(targetJid) || String(targetJid)
  return String(ctx?.senderNumber || jidToNumber(ctx?.sender) || ctx?.sender || '')
}

export function economyErrorMessage(error) {
  const msg = String(error?.message || '')
  if (msg === 'SUPABASE_NOT_CONFIGURED') return '❌ Database Supabase belum dikonfigurasi di .env.'
  if (/HTTP 404|PGRST20[25]/i.test(msg)) {
    return '❌ Tabel/fungsi economy belum tersedia di Supabase. Jalankan supabase/schema.sql di SQL Editor.'
  }
  return '❌ Gagal mengakses database economy.'
}

export async function getBalance(ctx, targetJid = null) {
  const playerId = getPlayerId(ctx, targetJid)
  if (!playerId) return { playerId: '', balance: 0, lastDailyAt: null, lastWorkAt: null }
  const rows = await supabaseFetch(
    ctx,
    `economy?player_id=eq.${encodeURIComponent(playerId)}&select=player_id,balance,last_daily_at,last_work_at`,
  )
  const row = Array.isArray(rows) ? rows[0] : null
  return {
    playerId,
    balance: Number(row?.balance) || 0,
    lastDailyAt: row?.last_daily_at || null,
    lastWorkAt: row?.last_work_at || null,
  }
}

export async function claimDaily(ctx, amount = DAILY_AMOUNT) {
  const playerId = getPlayerId(ctx)
  return supabaseFetch(ctx, 'rpc/claim_economy_daily', {
    method: 'POST',
    body: JSON.stringify({
      p_player_id: playerId,
      p_jid: ctx?.sender || '',
      p_name: ctx?.msg?.pushName || '',
      p_amount: amount,
    }),
  })
}

export async function claimWork(ctx, amount = randomWorkAmount()) {
  const playerId = getPlayerId(ctx)
  return supabaseFetch(ctx, 'rpc/claim_economy_work', {
    method: 'POST',
    body: JSON.stringify({
      p_player_id: playerId,
      p_jid: ctx?.sender || '',
      p_name: ctx?.msg?.pushName || '',
      p_amount: amount,
      p_cooldown_seconds: WORK_COOLDOWN_SEC,
    }),
  })
}

export async function adjustBalance(ctx, delta) {
  const playerId = getPlayerId(ctx)
  const res = await supabaseFetch(ctx, 'rpc/adjust_economy_balance', {
    method: 'POST',
    body: JSON.stringify({
      p_player_id: playerId,
      p_jid: ctx?.sender || '',
      p_name: ctx?.msg?.pushName || '',
      p_delta: Math.trunc(delta),
    }),
  })
  return { ok: Boolean(res?.ok), balance: Number(res?.balance) || 0 }
}

export async function transferBalance(ctx, targetJid, amount, { unlimited = false } = {}) {
  const fromId = getPlayerId(ctx)
  const toId = getPlayerId(ctx, targetJid)
  const res = await supabaseFetch(ctx, 'rpc/transfer_economy_balance', {
    method: 'POST',
    body: JSON.stringify({
      p_from_id: fromId,
      p_from_jid: ctx?.sender || '',
      p_from_name: ctx?.msg?.pushName || '',
      p_to_id: toId,
      p_to_jid: targetJid || '',
      p_amount: Math.trunc(amount),
      p_unlimited: Boolean(unlimited),
    }),
  })
  return {
    ok: Boolean(res?.ok),
    reason: res?.reason || '',
    fromBalance: Number(res?.from_balance) || 0,
    toBalance: Number(res?.to_balance) || 0,
    unlimited: Boolean(res?.unlimited),
  }
}

export async function getBalanceRanking(ctx) {
  const rows = await supabaseFetch(
    ctx,
    'economy?balance=gt.0&order=balance.desc,player_id.asc&select=player_id,jid,name,balance',
  )
  return (Array.isArray(rows) ? rows : [])
    .map((row) => ({
      id: String(row.player_id || ''),
      jid: row.jid || '',
      name: row.name || '',
      balance: Number(row.balance) || 0,
    }))
    .filter((entry) => entry.balance > 0)
    .sort((a, b) => b.balance - a.balance || a.id.localeCompare(b.id))
}
