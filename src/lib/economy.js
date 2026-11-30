import { randomInt } from 'node:crypto'
import { supabaseFetch } from './leaderboard.js'
import { findParticipant, jidToNumber } from './utils.js'

export const DAILY_MIN = 50_000
export const DAILY_MAX = 100_000
export const WORK_COOLDOWN_SEC = 600
export const FISH_COOLDOWN_SEC = 180
export const MINIGAME_REWARD_PER_POINT = 1_000
export const BANK_HOURLY_RATE = 0.004
export const BANK_MAX_INTEREST_HOURS = 168
export const BANK_MAX_BALANCE = 1_000_000_000_000
export const QUEST_TARGETS = { work: 1, fish: 2, game: 3 }
export const QUEST_REWARD = 75_000
export const ROB_COOLDOWN_SEC = 600
export const ROB_TARGET_COOLDOWN_SEC = 1800
export const ROB_MIN_BALANCE = 10_000
export const ROB_MAX_STEAL = 150_000
export const ROB_PADLOCK_FINE = 15_000
export const BASE_LOAN_LIMIT = 250_000
export const LOAN_BOOST_MULT = 1.89
export const LUCK_WIN_PCT = 54.6
export const LUCK_USES_PER_USE = 8
export const PAYOUT_BOOST_PCT = 5.9
export const PAYOUT_BOOST_USES = 8
const WIB_NOON_OFFSET_MS = 5 * 3_600_000 // 12:00 WIB = 05:00 UTC
const DAY_MS = 86_400_000

const SUFFIX_MULT = { k: 1_000, rb: 1_000, jt: 1_000_000, m: 1_000_000 }

export const SHOP_ITEMS = [
  {
    num: 1,
    id: 'boost_loan',
    name: 'Boost Pinjaman +89%',
    price: 250_000,
    stackable: true,
    rodTier: 0,
    autoUse: false,
    description: 'Naikkan limit pinjaman +89% untuk 1x pinjaman (aktifkan dulu: !use loan, lalu !loan)',
    aliases: ['boostpinjaman', 'boostpinjam', 'boostloan', 'pinjaman', 'loanboost', 'loan'],
  },
  {
    num: 2,
    id: 'boost_luck',
    name: 'Boost Luck +4.6%',
    price: 100_000,
    stackable: true,
    rodTier: 0,
    autoUse: false,
    description: 'Peluang menang !cf jadi 54.6%. Tiap !use luck = +8x main, bisa ditumpuk',
    aliases: ['boostluck', 'luck', 'lucky', 'hoki'],
  },
  {
    num: 3,
    id: 'boost_payout',
    name: 'Payout Boost +5.9%',
    price: 100_000,
    stackable: true,
    rodTier: 0,
    autoUse: false,
    description: 'Semua income (daily/work/fish) +5.9%. Tiap !use payout = +8x klaim, bisa ditumpuk',
    aliases: ['payoutboost', 'payout', 'boostpayout', 'incomeboost', 'boostincome'],
  },
  {
    num: 4,
    id: 'rod_1',
    name: 'Joran Kayu (Tier 1)',
    price: 37_500,
    stackable: false,
    rodTier: 1,
    autoUse: true,
    description: 'Pancing ikan sungai (Rp4rb - Rp22rb / mancing, otomatis aktif)',
    aliases: ['joran1', 'tier1', 'jorankayu', 'kayu', 'rod1'],
  },
  {
    num: 5,
    id: 'rod_2',
    name: 'Joran Carbon (Tier 2)',
    price: 150_000,
    stackable: false,
    rodTier: 2,
    autoUse: true,
    description: 'Pancing ikan laut (Rp12rb - Rp55rb / mancing, otomatis aktif)',
    aliases: ['joran2', 'tier2', 'jorancarbon', 'carbon', 'rod2'],
  },
  {
    num: 6,
    id: 'rod_3',
    name: 'Joran Sultan (Tier 3)',
    price: 487_500,
    stackable: false,
    rodTier: 3,
    autoUse: true,
    description: 'Pancing ikan legendaris (Rp30rb - Rp90rb / mancing, otomatis aktif)',
    aliases: ['joran3', 'tier3', 'joransultan', 'joranemas', 'sultan', 'emas', 'rod3'],
  },
  {
    num: 7,
    id: 'padlock',
    name: 'Gembok Keamanan',
    price: 55_000,
    stackable: true,
    rodTier: 0,
    autoUse: true,
    description: 'Gagalkan aksi !rob ke saldomu (1x pakai, otomatis aktif)',
    aliases: ['gembok', 'padlock', 'lock', 'proteksi', 'shield'],
  },
]

export function findShopItem(query = '') {
  const raw = String(query).trim().toLowerCase().replace(/\s+/g, ' ')
  if (!raw) return null
  const compact = raw.replace(/\s+/g, '')
  return (
    SHOP_ITEMS.find(
      (item) =>
        String(item.num) === compact ||
        item.id === compact ||
        item.name.toLowerCase() === raw ||
        item.name.toLowerCase().replace(/\s+/g, '') === compact ||
        item.aliases.includes(compact),
    ) || null
  )
}

export function formatRupiah(amount) {
  return `Rp${Math.trunc(Number(amount) || 0).toLocaleString('id-ID')}`
}

export function formatWibTime(isoOrMs) {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs)
  if (!Number.isFinite(ms)) return '-'
  const d = new Date(ms + 7 * 3_600_000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} WIB`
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

export function randomDailyAmount() {
  return randomInt(50, 101) * 1_000 // Rp50.000 - Rp100.000
}

export function randomWorkAmount() {
  return randomInt(10, 31) * 500 // Rp5.000 - Rp15.000
}

export function getPlayerId(ctx, targetJid = null) {
  if (targetJid) {
    const mapped =
      ctx?.pnMap?.get(targetJid) ||
      findParticipant(ctx?.groupMetadata, targetJid)?.phoneNumber ||
      targetJid
    return jidToNumber(mapped) || String(mapped)
  }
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
  if (!playerId) {
    return {
      playerId: '',
      balance: 0,
      bankBalance: 0,
      lastDailyAt: null,
      lastWorkAt: null,
      loanPrincipal: 0,
      loanBoost: 0,
      luckCharges: 0,
      luckActiveUses: 0,
      payoutBoost: 0,
      payoutBoostUses: 0,
      padlocks: 0,
      rodTier: 0,
    }
  }
  const rows = await supabaseFetch(
    ctx,
    `economy?player_id=eq.${encodeURIComponent(playerId)}&select=player_id,balance,bank_balance,daily_streak,last_daily_at,last_work_at,loan_limit,loan_principal,loan_boost,loan_boost_active,luck_charges,luck_active,luck_active_uses,payout_boost,payout_boost_uses,padlocks,rod_tier`,
  )
  const row = Array.isArray(rows) ? rows[0] : null
  return {
    playerId,
    balance: Number(row?.balance) || 0,
    bankBalance: Number(row?.bank_balance) || 0,
    dailyStreak: Number(row?.daily_streak) || 0,
    lastDailyAt: row?.last_daily_at || null,
    lastWorkAt: row?.last_work_at || null,
    loanLimit: Number(row?.loan_limit) || BASE_LOAN_LIMIT,
    loanPrincipal: Number(row?.loan_principal) || 0,
    loanBoost: Number(row?.loan_boost) || 0,
    luckCharges: Number(row?.luck_charges) || 0,
    luckActiveUses: Number(row?.luck_active_uses) || 0,
    luckActive: (Number(row?.luck_active_uses) || 0) > 0,
    payoutBoost: Number(row?.payout_boost) || 0,
    payoutBoostUses: Number(row?.payout_boost_uses) || 0,
    loanBoostActive: Boolean(row?.loan_boost_active),
    padlocks: Number(row?.padlocks) || 0,
    rodTier: Number(row?.rod_tier) || 0,
  }
}

export async function claimDaily(ctx, amount = randomDailyAmount()) {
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

export async function adjustBalance(ctx, delta, { income = false } = {}) {
  const playerId = getPlayerId(ctx)
  const res = await supabaseFetch(ctx, 'rpc/adjust_economy_balance', {
    method: 'POST',
    body: JSON.stringify({
      p_player_id: playerId,
      p_jid: ctx?.sender || '',
      p_name: ctx?.msg?.pushName || '',
      p_delta: Math.trunc(delta),
      p_income: Boolean(income),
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
    'economy?or=(balance.gt.0,bank_balance.gt.0)&order=balance.desc,player_id.asc&select=player_id,jid,name,balance,bank_balance',
  )
  return (Array.isArray(rows) ? rows : [])
    .map((row) => {
      const cashBalance = Number(row.balance) || 0
      const bankBalance = Number(row.bank_balance) || 0
      return {
        id: String(row.player_id || ''),
        jid: row.jid || '',
        name: row.name || '',
        cashBalance,
        bankBalance,
        balance: cashBalance + bankBalance,
      }
    })
    .filter((entry) => entry.balance > 0)
    .sort((a, b) => b.balance - a.balance || a.id.localeCompare(b.id))
}

export async function getLoanStatus(ctx, targetJid = null) {
  const playerId = getPlayerId(ctx, targetJid)
  const res = await supabaseFetch(ctx, 'rpc/get_economy_loan_status', {
    method: 'POST',
    body: JSON.stringify({ p_player_id: playerId }),
  })
  return {
    balance: Number(res?.balance) || 0,
    loanLimit: Number(res?.loan_limit) || BASE_LOAN_LIMIT,
    boostedLimit: Number(res?.boosted_limit) || Number(res?.loan_limit) || BASE_LOAN_LIMIT,
    loanBoost: Number(res?.loan_boost) || 0,
    loanBoostActive: Boolean(res?.loan_boost_active),
    loanPrincipal: Number(res?.loan_principal) || 0,
    interest: Number(res?.interest) || 0,
    totalDue: Number(res?.total_due) || 0,
    overdueDays: Number(res?.overdue_days) || 0,
    loanDueAt: res?.loan_due_at || null,
  }
}

export async function takeLoan(ctx, amount) {
  const playerId = getPlayerId(ctx)
  const res = await supabaseFetch(ctx, 'rpc/take_economy_loan', {
    method: 'POST',
    body: JSON.stringify({
      p_player_id: playerId,
      p_jid: ctx?.sender || '',
      p_name: ctx?.msg?.pushName || '',
      p_amount: Math.trunc(amount),
    }),
  })
  return {
    ok: Boolean(res?.ok),
    reason: res?.reason || '',
    amount: Number(res?.amount) || 0,
    balance: Number(res?.balance) || 0,
    loanLimit: Number(res?.loan_limit) || BASE_LOAN_LIMIT,
    boostedLimit: Number(res?.boosted_limit) || Number(res?.loan_limit) || BASE_LOAN_LIMIT,
    loanBoost: Number(res?.loan_boost) || 0,
    boostUsed: Boolean(res?.boost_used),
    loanPrincipal: Number(res?.loan_principal) || 0,
    loanDueAt: res?.loan_due_at || null,
  }
}

export async function repayLoan(ctx, amount = null) {
  const playerId = getPlayerId(ctx)
  const res = await supabaseFetch(ctx, 'rpc/repay_economy_loan', {
    method: 'POST',
    body: JSON.stringify({
      p_player_id: playerId,
      p_jid: ctx?.sender || '',
      p_name: ctx?.msg?.pushName || '',
      p_amount: amount == null ? null : Math.trunc(amount),
    }),
  })
  return {
    ok: Boolean(res?.ok),
    reason: res?.reason || '',
    paid: Number(res?.paid) || 0,
    remaining: Number(res?.remaining) || 0,
    paidOff: Boolean(res?.paid_off),
    onTime: Boolean(res?.on_time),
    balance: Number(res?.balance) || 0,
    loanLimit: Number(res?.loan_limit) || BASE_LOAN_LIMIT,
    totalDue: Number(res?.total_due) || 0,
    overdueDays: Number(res?.overdue_days) || 0,
    loanDueAt: res?.loan_due_at || null,
  }
}

export async function buyShopItem(ctx, item, qty = 1) {
  const playerId = getPlayerId(ctx)
  const res = await supabaseFetch(ctx, 'rpc/buy_economy_item', {
    method: 'POST',
    body: JSON.stringify({
      p_player_id: playerId,
      p_jid: ctx?.sender || '',
      p_name: ctx?.msg?.pushName || '',
      p_item_id: item.id,
      p_qty: Math.trunc(qty),
      p_unit_price: item.price,
      p_rod_tier: item.rodTier || 0,
    }),
  })
  return {
    ok: Boolean(res?.ok),
    reason: res?.reason || '',
    totalCost: Number(res?.total_cost) || item.price * qty,
    balance: Number(res?.balance) || 0,
    loanBoost: Number(res?.loan_boost) || 0,
    luckCharges: Number(res?.luck_charges) || 0,
    payoutBoost: Number(res?.payout_boost) || 0,
    padlocks: Number(res?.padlocks) || 0,
    rodTier: Number(res?.rod_tier) || 0,
  }
}

export async function useItem(ctx, itemId) {
  const playerId = getPlayerId(ctx)
  const res = await supabaseFetch(ctx, 'rpc/use_economy_item', {
    method: 'POST',
    body: JSON.stringify({
      p_player_id: playerId,
      p_jid: ctx?.sender || '',
      p_name: ctx?.msg?.pushName || '',
      p_item_id: itemId,
    }),
  })
  return {
    ok: Boolean(res?.ok),
    reason: res?.reason || '',
    itemId: res?.item_id || itemId,
    luckCharges: Number(res?.luck_charges) ?? null,
    luckActiveUses: Number(res?.luck_active_uses) ?? null,
    payoutBoost: Number(res?.payout_boost) ?? null,
    payoutBoostUses: Number(res?.payout_boost_uses) ?? null,
    loanBoost: Number(res?.loan_boost) ?? null,
    loanBoostActive: Boolean(res?.loan_boost_active),
  }
}

export async function startCoinflipBet(ctx, bet) {
  const playerId = getPlayerId(ctx)
  const res = await supabaseFetch(ctx, 'rpc/start_coinflip_bet', {
    method: 'POST',
    body: JSON.stringify({
      p_player_id: playerId,
      p_jid: ctx?.sender || '',
      p_name: ctx?.msg?.pushName || '',
      p_bet: Math.trunc(bet),
    }),
  })
  return {
    ok: Boolean(res?.ok),
    balance: Number(res?.balance) || 0,
    boosted: Boolean(res?.boosted),
    luckCharges: Number(res?.luck_charges) || 0,
    luckActiveUses: Number(res?.luck_active_uses) || 0,
  }
}

export async function claimFish(ctx, rewardsByTier) {
  const playerId = getPlayerId(ctx)
  const res = await supabaseFetch(ctx, 'rpc/claim_economy_fish', {
    method: 'POST',
    body: JSON.stringify({
      p_player_id: playerId,
      p_jid: ctx?.sender || '',
      p_name: ctx?.msg?.pushName || '',
      p_rewards: rewardsByTier,
      p_cooldown_seconds: FISH_COOLDOWN_SEC,
    }),
  })
  return {
    ok: Boolean(res?.ok),
    reason: res?.reason || '',
    rodTier: Number(res?.rod_tier) || 0,
    reward: Number(res?.reward) || 0,
    boost: Number(res?.boost) || 0,
    balance: Number(res?.balance) || 0,
    nextFishAt: res?.next_fish_at || null,
  }
}

export async function rewardMinigame(ctx, points = 1) {
  const reward = Math.max(0, Math.trunc(Number(points) || 0)) * MINIGAME_REWARD_PER_POINT
  if (!reward || !getPlayerId(ctx)) return 0
  try {
    const res = await adjustBalance(ctx, reward, { income: true })
    if (res.ok) trackQuest(ctx, 'game').catch(() => {})
    return res.ok ? reward : 0
  } catch (error) {
    ctx?.logger?.warn?.({ err: error }, 'Gagal memberi hadiah minigame ke balance')
    return 0
  }
}

export async function trackQuest(ctx, kind) {
  const playerId = getPlayerId(ctx)
  if (!playerId || !QUEST_TARGETS[kind]) return null
  return supabaseFetch(ctx, 'rpc/add_economy_quest_progress', {
    method: 'POST',
    body: JSON.stringify({
      p_player_id: playerId,
      p_kind: kind,
      p_jid: ctx?.sender || '',
      p_name: ctx?.msg?.pushName || '',
    }),
  })
}

export async function getQuest(ctx) {
  const playerId = getPlayerId(ctx)
  if (!playerId) return null
  return supabaseFetch(ctx, 'rpc/get_economy_quest', {
    method: 'POST',
    body: JSON.stringify({ p_player_id: playerId }),
  })
}

export async function claimQuest(ctx) {
  const playerId = getPlayerId(ctx)
  const res = await supabaseFetch(ctx, 'rpc/claim_economy_quest', {
    method: 'POST',
    body: JSON.stringify({
      p_player_id: playerId,
      p_jid: ctx?.sender || '',
      p_name: ctx?.msg?.pushName || '',
      p_work_target: QUEST_TARGETS.work,
      p_fish_target: QUEST_TARGETS.fish,
      p_game_target: QUEST_TARGETS.game,
      p_reward: QUEST_REWARD,
    }),
  })
  return { ok: Boolean(res?.ok), reason: res?.reason || '', reward: Number(res?.reward) || 0, balance: Number(res?.balance) || 0 }
}

export async function getBankStatus(ctx, targetJid = null) {
  const playerId = getPlayerId(ctx, targetJid)
  const res = await supabaseFetch(ctx, 'rpc/get_economy_bank', {
    method: 'POST',
    body: JSON.stringify({
      p_player_id: playerId,
      p_jid: targetJid ? '' : ctx?.sender || '',
      p_name: targetJid ? '' : ctx?.msg?.pushName || '',
    }),
  })
  return {
    balance: Number(res?.balance) || 0,
    bankBalance: Number(res?.bank_balance) || 0,
    interestEarned: Number(res?.interest_earned) || 0,
    hoursApplied: Number(res?.hours_applied) || 0,
    nextInterestAt: res?.next_interest_at || null,
  }
}

export async function depositBank(ctx, amount) {
  const playerId = getPlayerId(ctx)
  const res = await supabaseFetch(ctx, 'rpc/deposit_economy_bank', {
    method: 'POST',
    body: JSON.stringify({
      p_player_id: playerId,
      p_jid: ctx?.sender || '',
      p_name: ctx?.msg?.pushName || '',
      p_amount: Math.trunc(amount),
    }),
  })
  return {
    ok: Boolean(res?.ok),
    reason: res?.reason || '',
    amount: Number(res?.amount) || 0,
    balance: Number(res?.balance) || 0,
    bankBalance: Number(res?.bank_balance) || 0,
    interestEarned: Number(res?.interest_earned) || 0,
    hoursApplied: Number(res?.hours_applied) || 0,
    nextInterestAt: res?.next_interest_at || null,
  }
}

export async function withdrawBank(ctx, amount) {
  const playerId = getPlayerId(ctx)
  const res = await supabaseFetch(ctx, 'rpc/withdraw_economy_bank', {
    method: 'POST',
    body: JSON.stringify({
      p_player_id: playerId,
      p_jid: ctx?.sender || '',
      p_name: ctx?.msg?.pushName || '',
      p_amount: Math.trunc(amount),
    }),
  })
  return {
    ok: Boolean(res?.ok),
    reason: res?.reason || '',
    amount: Number(res?.amount) || 0,
    balance: Number(res?.balance) || 0,
    bankBalance: Number(res?.bank_balance) || 0,
    interestEarned: Number(res?.interest_earned) || 0,
    hoursApplied: Number(res?.hours_applied) || 0,
    nextInterestAt: res?.next_interest_at || null,
  }
}

export async function robPlayer(ctx, targetJid, { success, stealPct } = {}) {
  const attackerId = getPlayerId(ctx)
  const targetId = getPlayerId(ctx, targetJid)
  const willSucceed = typeof success === 'boolean' ? success : randomInt(0, 100) < 45
  const pct = Number.isFinite(stealPct) ? stealPct : randomInt(15, 31)

  const res = await supabaseFetch(ctx, 'rpc/rob_economy_player', {
    method: 'POST',
    body: JSON.stringify({
      p_attacker_id: attackerId,
      p_attacker_jid: ctx?.sender || '',
      p_attacker_name: ctx?.msg?.pushName || '',
      p_target_id: targetId,
      p_target_jid: targetJid || '',
      p_success: willSucceed,
      p_steal_pct: Math.trunc(pct),
      p_cooldown_seconds: ROB_COOLDOWN_SEC,
      p_target_cooldown_seconds: ROB_TARGET_COOLDOWN_SEC,
      p_min_balance: ROB_MIN_BALANCE,
      p_max_steal: ROB_MAX_STEAL,
      p_padlock_fine: ROB_PADLOCK_FINE,
    }),
  })

  return {
    ok: Boolean(res?.ok),
    reason: res?.reason || '',
    robbed: Boolean(res?.robbed),
    amount: Number(res?.amount) || 0,
    fine: Number(res?.fine) || 0,
    attackerBalance: Number(res?.attacker_balance) || 0,
    targetBalance: Number(res?.target_balance) || 0,
    padlocks: Number(res?.padlocks) || 0,
    nextRobAt: res?.next_rob_at || null,
    nextRobbedAt: res?.next_robbed_at || null,
  }
}
