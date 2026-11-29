import { formatRupiah, rewardMinigame } from '../lib/economy.js'
import { addScore } from '../lib/leaderboard.js'
import { maskHint } from '../lib/utils.js'

const ROUND_TTL_MS = 60_000
const SKIP_COOLDOWN_MS = 5_000
const CODES_URL = 'https://flagcdn.com/en/codes.json'
const flagImageUrl = (code) => `https://flagcdn.com/w320/${code}.png`

const activeSessions = new Map() // ponytail: in-memory per-chat flag session; move to JSON/SQLite only if persistent leaderboard needed
let cachedCountries = null // ponytail: in-memory flag list cache; lives for process lifetime

const normalize = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

export function buildCountryList(codesObj) {
  const idDisplay = new Intl.DisplayNames(['id'], { type: 'region' })
  const list = []

  for (const [rawCode, enName] of Object.entries(codesObj || {})) {
    const code = rawCode.toLowerCase()
    if (!/^[a-z]{2}$/.test(code) || code === 'eu' || code === 'un') continue
    const idName = idDisplay.of(code.toUpperCase())
    if (!idName || idName === code.toUpperCase() || /tidak dikenal/i.test(idName)) continue

    const names = [...new Set([idName, enName].map(normalize).filter(Boolean))]
    list.push({ code, idName, enName, names })
  }

  return list
}

function editDistance(a, b) {
  const m = a.length
  const n = b.length
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0))
  for (let i = 0; i <= m; i += 1) dp[i][0] = i
  for (let j = 0; j <= n; j += 1) dp[0][j] = j

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let best = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, dp[i - 2][j - 2] + 1)
      }
      dp[i][j] = best
    }
  }
  return dp[m][n]
}

export function isCountryMatch(guess, country) {
  const q = normalize(guess)
  if (!q || !country?.names?.length) return false
  if (country.names.includes(q)) return true

  return country.names.some((name) => {
    const len = Math.min(q.length, name.length)
    const maxTypo = len >= 10 ? 2 : len >= 5 ? 1 : 0
    if (!maxTypo || Math.abs(q.length - name.length) > maxTypo) return false
    return editDistance(q, name) <= maxTypo
  })
}

async function getCountries() {
  if (cachedCountries?.length) return cachedCountries
  const res = await fetch(CODES_URL, { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  cachedCountries = buildCountryList(await res.json())
  return cachedCountries
}

async function fetchFlagBuffer(code) {
  const res = await fetch(flagImageUrl(code), { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`Flag HTTP ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

function clearSession(chat) {
  const session = activeSessions.get(chat)
  if (!session) return
  clearTimeout(session.timer)
  activeSessions.delete(chat)
}

function scheduleStop(chat, session, sock, logger, timeoutMs = ROUND_TTL_MS) {
  clearTimeout(session.timer)
  session.timer = setTimeout(() => {
    if (activeSessions.get(chat) !== session) return
    const { current } = session
    activeSessions.delete(chat)
    const answer = current ? `\nJawaban: *${current.idName}* (${current.enName})` : ''
    sock
      .sendMessage(chat, { text: `⏱️ Waktu habis!${answer}\n🛑 Sesi tebak bendera dihentikan.` })
      .catch((err) => logger?.warn?.({ err, chat }, 'Gagal mengirim timeout bendera'))
  }, timeoutMs)
  session.timer.unref?.()
}

async function sendNextFlag(ctx, session) {
  session.advancing = true
  clearTimeout(session.timer)

  try {
    const pool = await session.loadCountries()
    const unseen = pool.filter((c) => !session.seen.has(c.code))
    if (!unseen.length) {
      clearSession(ctx.chat)
      await ctx.sock.sendMessage(ctx.chat, {
        text: '🏁 Semua bendera di sesi ini sudah terjawab! Sesi selesai.',
      })
      return
    }

    const picked = unseen[Math.floor(Math.random() * unseen.length)]
    session.seen.add(picked.code)
    const image = await session.loadImage(picked.code)
    if (activeSessions.get(ctx.chat) !== session) return

    session.roundNumber += 1
    session.current = { ...picked, messageId: null, expiresAt: Date.now() + session.timeoutMs }

    const caption = [
      `🏳️ *TEBAK BENDERA #${session.roundNumber}*`,
      '',
      `Bendera negara apakah ini?`,
      `Jawab nama negara • *hint* • *skip* • *stop* (60d)`,
    ].join('\n')

    const sent = await ctx.sock.sendMessage(ctx.chat, { image, caption })
    if (activeSessions.get(ctx.chat) !== session) return

    session.current.messageId = sent?.key?.id || null
    session.current.expiresAt = Date.now() + session.timeoutMs
    scheduleStop(ctx.chat, session, ctx.sock, ctx.logger, session.timeoutMs)
  } catch (error) {
    clearSession(ctx.chat)
    throw error
  } finally {
    session.advancing = false
  }
}

export async function startFlagSession(ctx, options = {}) {
  if (activeSessions.has(ctx.chat)) throw new Error('SESSION_ACTIVE')
  const session = {
    roundNumber: 0,
    seen: new Set(),
    current: null,
    timer: null,
    advancing: false,
    skipCooldownUntil: 0,
    loadCountries: options.loadCountries || getCountries,
    loadImage: options.loadImage || fetchFlagBuffer,
    timeoutMs: options.timeoutMs || ROUND_TTL_MS,
  }
  activeSessions.set(ctx.chat, session)
  await sendNextFlag(ctx, session)
  return session
}

export default {
  name: 'tebakbendera',
  aliases: ['bendera', 'flag'],
  category: 'Game',
  description: 'Tebak bendera negara (ID/EN, auto-lanjut)',
  cooldown: 5,
  isActive: (chat) => activeSessions.has(chat),
  hasPending(stanzaId, chat, text = '') {
    const token = String(text).trim()
    const session = activeSessions.get(chat)
    if (!session?.current || session.advancing) return false
    if (/^(hint|skip|stop|berhenti|end)$/i.test(token)) return true
    return (!stanzaId || session.current.messageId === stanzaId) && token.length > 0 && token.length <= 40 && !token.includes('\n')
  },
  async run(ctx) {
    const input = ctx.argsText.trim()
    const lower = input.toLowerCase()
    const session = activeSessions.get(ctx.chat)

    if (session) {
      if (lower === 'skip' && Date.now() < session.skipCooldownUntil) {
        await ctx.react('❌').catch(() => {})
        return 'skip-cooldown'
      }

      if (session.advancing || !session.current) {
        await ctx.reply('⏳ Menyiapkan bendera berikutnya...')
        return 'skip-cooldown'
      }

      if (!input) {
        const left = Math.max(1, Math.ceil((session.current.expiresAt - Date.now()) / 1000))
        await ctx.reply(
          `⏳ Sesi tebak bendera masih aktif (#${session.roundNumber}, ${left} detik tersisa).\nKetik *${ctx.prefix}tebakbendera hint*, *${ctx.prefix}tebakbendera skip*, atau *${ctx.prefix}tebakbendera stop*.`,
        )
        return 'skip-cooldown'
      }

      if (lower === 'hint') {
        await ctx.reply(
          `💡 *Hint #${session.roundNumber}*\n🏳️ Negara: \`${maskHint(session.current.idName)}\``,
        )
        return 'skip-cooldown'
      }

      if (['stop', 'berhenti', 'end'].includes(lower)) {
        const { current } = session
        clearSession(ctx.chat)
        await ctx.reply(`🛑 Sesi tebak bendera dihentikan.\nJawaban: *${current.idName}* (${current.enName})`)
        return 'skip-cooldown'
      }

      if (lower === 'skip') {
        session.advancing = true
        clearTimeout(session.timer)
        session.skipCooldownUntil = Date.now() + SKIP_COOLDOWN_MS
        const { current } = session
        await ctx.reply(`🏳️ Soal #${session.roundNumber} dilewati! Jawaban: *${current.idName}* (${current.enName})`)
        try {
          await sendNextFlag(ctx, session)
        } catch (error) {
          ctx.logger.error({ err: error }, 'Gagal lanjut tebak bendera')
          await ctx.reply('❌ Gagal mengambil bendera berikutnya. Sesi dihentikan.')
        }
        return 'skip-cooldown'
      }

      if (isCountryMatch(input, session.current)) {
        session.advancing = true
        clearTimeout(session.timer)
        const { current } = session
        const [total, reward] = await Promise.all([addScore(ctx, 'tebakbendera'), rewardMinigame(ctx, 1)])
        const rewardTag = reward > 0 ? ` • +${formatRupiah(reward)}` : ''
        await ctx.react('🎉').catch(() => {})
        await ctx.reply(
          `✅ Benar! *${current.idName}* (${current.enName}) (+1 poin${rewardTag} • Total: ${total})\n➡️ Lanjut bendera berikutnya...`,
        )
        try {
          await sendNextFlag(ctx, session)
        } catch (error) {
          ctx.logger.error({ err: error }, 'Gagal lanjut tebak bendera')
          await ctx.reply('❌ Gagal mengambil bendera berikutnya. Sesi dihentikan.')
        }
        return 'skip-cooldown'
      }

      await ctx.react('❌').catch(() => {})
      return 'skip-cooldown'
    }

    if (input) {
      await ctx.reply(`ℹ️ Belum ada sesi tebak bendera aktif. Ketik *${ctx.prefix}tebakbendera* untuk mulai.`)
      return 'skip-cooldown'
    }

    try {
      await startFlagSession(ctx)
    } catch (error) {
      if (error.message === 'SESSION_ACTIVE') {
        await ctx.reply('⏳ Sesi tebak bendera masih aktif di chat ini.')
        return 'skip-cooldown'
      }
      ctx.logger.error({ err: error }, 'Gagal memulai tebak bendera')
      await ctx.reply('❌ Gagal memuat data bendera. Coba lagi nanti.')
    }
  },
}
