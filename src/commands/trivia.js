import { setTimeout as delay } from 'node:timers/promises'
import { config as appConfig } from '../config.js'
import { formatRupiah, rewardMinigame } from '../lib/economy.js'
import { addScore } from '../lib/leaderboard.js'
import { translateText } from './translate.js'

const LABELS = ['A', 'B', 'C', 'D']
const ROUND_TTL_MS = 60_000
const SKIP_COOLDOWN_MS = 5_000
const PICKER_TTL_MS = 5 * 60_000
const BATCH_SIZE = 50
const RATE_LIMIT_MS = 5200
const API_URL = 'https://opentdb.com/api.php?encode=url3986'
const DIFFICULTY_ID = { easy: 'mudah', medium: 'sedang', hard: 'sulit' }
const BOOL_ID = { True: 'Benar', False: 'Salah' }

let nextFetchAt = 0 // ponytail: in-process OpenTDB 5s throttle; share via Redis if multi-process

export const CATEGORIES = [
  { id: 9, key: 'umum', label: 'Pengetahuan Umum', aliases: ['general'] },
  { id: 15, key: 'games', label: 'Video Games', aliases: ['game', 'gaming'] },
  { id: 31, key: 'anime', label: 'Anime & Manga', aliases: ['manga', 'wibu'] },
  { id: 11, key: 'film', label: 'Film', aliases: ['movie', 'movies'] },
  { id: 12, key: 'musik', label: 'Musik', aliases: ['music', 'lagu'] },
  { id: 14, key: 'tv', label: 'Televisi', aliases: ['television'] },
  { id: 10, key: 'buku', label: 'Buku', aliases: ['books', 'book'] },
  { id: 29, key: 'komik', label: 'Komik', aliases: ['comics', 'comic'] },
  { id: 32, key: 'kartun', label: 'Kartun & Animasi', aliases: ['cartoon', 'animasi'] },
  { id: 16, key: 'boardgame', label: 'Board Games', aliases: ['papan'] },
  { id: 13, key: 'teater', label: 'Musikal & Teater', aliases: ['musical', 'theater'] },
  { id: 17, key: 'sains', label: 'Sains & Alam', aliases: ['science', 'alam', 'ipa'] },
  { id: 18, key: 'komputer', label: 'Komputer & IT', aliases: ['computer', 'computers', 'it', 'tech'] },
  { id: 19, key: 'matematika', label: 'Matematika', aliases: ['math', 'mtk'] },
  { id: 30, key: 'gadget', label: 'Gadget', aliases: ['gadgets'] },
  { id: 20, key: 'mitologi', label: 'Mitologi', aliases: ['mythology', 'mitos'] },
  { id: 21, key: 'olahraga', label: 'Olahraga', aliases: ['sports', 'sport'] },
  { id: 22, key: 'geografi', label: 'Geografi', aliases: ['geography', 'geo'] },
  { id: 23, key: 'sejarah', label: 'Sejarah', aliases: ['history', 'ips'] },
  { id: 24, key: 'politik', label: 'Politik', aliases: ['politics'] },
  { id: 25, key: 'seni', label: 'Seni', aliases: ['art'] },
  { id: 26, key: 'selebriti', label: 'Selebriti', aliases: ['celebrities', 'artis'] },
  { id: 27, key: 'hewan', label: 'Hewan', aliases: ['animals', 'animal', 'binatang'] },
  { id: 28, key: 'kendaraan', label: 'Kendaraan', aliases: ['vehicles', 'otomotif'] },
]

const activeSessions = new Map() // ponytail: in-memory per-chat session & timeout; move to JSON/SQLite only if persistent leaderboard needed
const pendingPickers = new Map() // ponytail: in-memory category picker TTL 5m; move to Redis only if multi-process

function safeDecode(value) {
  try {
    return decodeURIComponent(String(value ?? ''))
  } catch {
    return String(value ?? '')
  }
}

export function findCategory(input) {
  const q = String(input || '').trim().toLowerCase()
  if (!q) return null

  return (
    CATEGORIES.find(
      (c) => c.key === q || c.label.toLowerCase() === q || c.aliases.includes(q),
    ) ||
    (q.length >= 3
      ? CATEGORIES.find((c) => c.key.includes(q) || c.label.toLowerCase().includes(q))
      : null) ||
    null
  )
}

export function buildTriviaRound(item, now = Date.now()) {
  const correct = safeDecode(item.correct_answer)
  const options = [correct, ...(item.incorrect_answers || []).map(safeDecode)]

  for (let i = options.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[options[i], options[j]] = [options[j], options[i]]
  }

  return {
    category: safeDecode(item.category),
    difficulty: safeDecode(item.difficulty),
    question: safeDecode(item.question),
    options,
    correctIndex: options.indexOf(correct),
    messageId: null,
    expiresAt: now + ROUND_TTL_MS,
    tried: new Set(),
  }
}

async function translateRoundWithAI(round, ctx = {}) {
  const baseUrl = (ctx?.config?.aiApiUrl ?? appConfig.aiApiUrl).trim().replace(/\/+$/, '')
  const apiKey = (ctx?.config?.aiApiKey ?? appConfig.aiApiKey).trim()
  const model = (ctx?.config?.aiModel || appConfig.aiModel || 'bot-tools').trim()
  if (!baseUrl) return null

  const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 300,
        reasoning: { effort: 'none' },
        messages: [
          {
            role: 'system',
            content:
              'Translate this trivia item into natural Indonesian and reply ONLY with valid JSON {"category":"...","question":"...","options":["..."]}. Translate general sentences, descriptions, common words, and True/False (Benar/Salah). Do NOT translate proper names, people, characters, brands, titles (games/movies/songs/books), places, abbreviations, technical terms, or specific object/feature names—keep them in their original form. Keep options in the exact same order and count.',
          },
          {
            role: 'user',
            content: JSON.stringify({
              category: round.category,
              question: round.question,
              options: round.options,
            }),
          },
        ],
      }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) return null
    const data = await res.json()
    const raw = String(data?.choices?.[0]?.message?.content || '')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (
      typeof parsed?.question !== 'string' ||
      !parsed.question.trim() ||
      !Array.isArray(parsed.options) ||
      parsed.options.length !== round.options.length ||
      parsed.options.some((o) => typeof o !== 'string' || !o.trim())
    ) {
      return null
    }
    return {
      category: typeof parsed.category === 'string' && parsed.category.trim() ? parsed.category.trim() : round.category,
      question: parsed.question.trim(),
      options: parsed.options.map((o) => o.trim()),
    }
  } catch (error) {
    ctx?.logger?.warn?.({ err: error }, 'Gagal translate trivia via AI')
    return null
  }
}

export async function translateTriviaRound(round, translatorOrCtx, maybeCtx) {
  const toIndo =
    typeof translatorOrCtx === 'function'
      ? translatorOrCtx
      : (text) => translateText(text, 'id', 'en').then((r) => r.translated)
  const ctx = typeof translatorOrCtx === 'function' ? maybeCtx : translatorOrCtx

  if (typeof translatorOrCtx !== 'function') {
    const ai = await translateRoundWithAI(round, ctx)
    if (ai) {
      return {
        ...round,
        ...ai,
        difficulty: DIFFICULTY_ID[round.difficulty] || round.difficulty,
      }
    }
  }

  const safeTranslate = (text) => Promise.resolve(toIndo(text)).catch(() => text)
  const [category, question] = await Promise.all([
    safeTranslate(round.category),
    safeTranslate(round.question),
  ])

  return {
    ...round,
    category,
    difficulty: DIFFICULTY_ID[round.difficulty] || round.difficulty,
    question,
    options: typeof translatorOrCtx === 'function' ? round.options : round.options.map((o) => BOOL_ID[o] || o),
  }
}

const normalizeAnswer = (text) => String(text || '').trim().replace(/\s+/g, ' ').toLowerCase()

export function parseAnswerIndex(input, optionsOrCount) {
  const token = String(input || '').trim()
  if (!token) return -1

  const count = Array.isArray(optionsOrCount) ? optionsOrCount.length : optionsOrCount
  const upper = token.toUpperCase()
  const byLabel = /^[1-4]$/.test(upper) ? Number(upper) - 1 : LABELS.indexOf(upper)
  if (byLabel >= 0 && byLabel < count) return byLabel

  if (!Array.isArray(optionsOrCount)) return -1
  const target = normalizeAnswer(token)
  return optionsOrCount.findIndex((opt) => normalizeAnswer(opt) === target)
}

export async function fetchBatch(categoryId, { rateLimitMs = RATE_LIMIT_MS } = {}) {
  const catParam = categoryId ? `&category=${categoryId}` : ''
  for (const amount of [BATCH_SIZE, 10, 1]) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const waitMs = nextFetchAt - Date.now()
      nextFetchAt = Math.max(nextFetchAt, Date.now()) + rateLimitMs
      if (waitMs > 0) await delay(waitMs)

      const res = await fetch(`${API_URL}&amount=${amount}${catParam}`, {
        signal: AbortSignal.timeout(15_000),
      })
      if (res.status === 429) {
        if (attempt === 0) continue
        throw new Error('RATE_LIMIT')
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`)

      const data = await res.json()
      if (data.response_code === 0 && data.results?.length) return data.results
      if (data.response_code === 5) {
        if (attempt === 0) continue
        throw new Error('RATE_LIMIT')
      }
      if (data.response_code === 1) break
      throw new Error(`OpenTDB response_code ${data.response_code}`)
    }
  }
  throw new Error('Soal tidak tersedia untuk kategori ini.')
}

function clearSession(chat) {
  const session = activeSessions.get(chat)
  if (!session) return
  clearTimeout(session.timer)
  activeSessions.delete(chat)
}

function getPicker(stanzaId, chat) {
  if (!stanzaId) return null
  const entry = pendingPickers.get(stanzaId)
  if (!entry) return null
  if (entry.expiresAt <= Date.now()) {
    pendingPickers.delete(stanzaId)
    return null
  }
  return entry.chat === chat ? entry : null
}

function savePicker(stanzaId, chat) {
  if (!stanzaId) return
  if (pendingPickers.size > 100) {
    const now = Date.now()
    for (const [key, entry] of pendingPickers) {
      if (entry.expiresAt <= now) pendingPickers.delete(key)
    }
  }
  pendingPickers.set(stanzaId, { chat, expiresAt: Date.now() + PICKER_TTL_MS })
}

function formatQuestion(round, number) {
  return [
    `🧠 *KUIS TRIVIA #${number}* (${round.category} • ${round.difficulty})`,
    '',
    round.question,
    '',
    ...round.options.map((opt, i) => `*${LABELS[i]}.* ${opt}`),
    '',
    `Jawab *A-${LABELS[round.options.length - 1]}* / teks • *skip* • *stop* (60d)`,
  ].join('\n')
}

function formatCategoryList(prefix) {
  return [
    '📚 *PILIH KATEGORI TRIVIA*',
    '',
    '0. *Acak* (_acak_)',
    ...CATEGORIES.map((c, i) => `${i + 1}. *${c.label}* (_${c.key}_)`),
    '',
    `Reply *0–${CATEGORIES.length}* atau ketik *${prefix}trivia <kategori>*`,
  ].join('\n')
}

function scheduleStop(chat, session, sock, logger, timeoutMs = ROUND_TTL_MS) {
  clearTimeout(session.timer)
  session.timer = setTimeout(() => {
    if (activeSessions.get(chat) !== session) return
    const { current } = session
    activeSessions.delete(chat)
    const answer = current ? `\nJawaban: *${LABELS[current.correctIndex]}. ${current.options[current.correctIndex]}*` : ''
    sock
      .sendMessage(chat, {
        text: `⏱️ Waktu habis! Tidak ada yang menjawab benar.${answer}\n🛑 Sesi kuis dihentikan.`,
      })
      .catch((err) => logger?.warn?.({ err, chat }, 'Gagal mengirim timeout trivia'))
  }, timeoutMs)
  session.timer.unref?.()
}

async function nextUnseenItem(session) {
  for (let tries = 0; tries < 3; tries += 1) {
    if (!session.queue.length) {
      session.queue.push(...(await session.loadBatch(session.categoryId)))
    }
    while (session.queue.length) {
      const item = session.queue.shift()
      const key = safeDecode(item.question)
      if (!session.seen.has(key)) {
        session.seen.add(key)
        return item
      }
    }
  }
  return null
}

function lockRound(session) {
  session.advancing = true
  clearTimeout(session.timer)
  if (session.current?.messageId) session.pastMessageIds.add(session.current.messageId)
}

async function sendNextRound(ctx, session) {
  lockRound(session)

  try {
    const item = await nextUnseenItem(session)
    if (!item) {
      clearSession(ctx.chat)
      await ctx.sock.sendMessage(ctx.chat, {
        text: '🏁 Soal unik untuk sesi ini sudah habis. Sesi kuis selesai!',
      })
      return
    }
    if (activeSessions.get(ctx.chat) !== session) return

    const nextRound = await translateTriviaRound(buildTriviaRound(item), session.translate, ctx)
    if (activeSessions.get(ctx.chat) !== session) return

    session.roundNumber += 1
    session.current = nextRound
    const sent = await ctx.sock.sendMessage(ctx.chat, {
      text: formatQuestion(nextRound, session.roundNumber),
    })
    if (activeSessions.get(ctx.chat) !== session) return

    nextRound.messageId = sent?.key?.id || null
    nextRound.expiresAt = Date.now() + session.timeoutMs
    scheduleStop(ctx.chat, session, ctx.sock, ctx.logger, session.timeoutMs)
  } catch (error) {
    clearSession(ctx.chat)
    throw error
  } finally {
    session.advancing = false
  }
}

export async function startTriviaSession(ctx, categoryId, options = {}) {
  if (activeSessions.has(ctx.chat)) throw new Error('SESSION_ACTIVE')
  const session = {
    categoryId,
    roundNumber: 0,
    queue: [],
    seen: new Set(),
    pastMessageIds: new Set(),
    current: null,
    timer: null,
    advancing: false,
    skipCooldownUntil: 0,
    loadBatch: options.loadBatch || fetchBatch,
    translate: options.translate,
    timeoutMs: options.timeoutMs || ROUND_TTL_MS,
  }
  activeSessions.set(ctx.chat, session)
  await sendNextRound(ctx, session)
  return session
}

export default {
  name: 'trivia',
  aliases: ['tr', 'kuis', 'quiz'],
  category: 'Game',
  description: 'Kuis trivia berkelanjutan (!trivia atau !trivia games)',
  cooldown: 5,
  isActive: (chat) => activeSessions.has(chat),
  hasPending(stanzaId, chat, text = '') {
    const token = String(text).trim()
    const session = activeSessions.get(chat)
    if (session?.current && !session.advancing) {
      if (/^(skip|stop|berhenti|end)$/i.test(token)) {
        return !stanzaId || !session.pastMessageIds.has(stanzaId)
      }
      if (!stanzaId || session.current.messageId === stanzaId) {
        return parseAnswerIndex(token, session.current.options) !== -1
      }
    }
    if (stanzaId && getPicker(stanzaId, chat)) {
      const n = Number(token)
      return /^\d{1,2}$/.test(token) && n >= 0 && n <= CATEGORIES.length
    }
    return false
  },
  async run(ctx) {
    const input = ctx.argsText.trim()
    const lower = input.toLowerCase()
    const session = activeSessions.get(ctx.chat)
    const picker = getPicker(ctx.quoted?.key?.id, ctx.chat)

    if (session) {
      if (lower === 'skip' && Date.now() < session.skipCooldownUntil) {
        await ctx.react('❌').catch(() => {})
        return 'skip-cooldown'
      }

      if (ctx.quoted?.key?.id && session.pastMessageIds.has(ctx.quoted.key.id)) {
        await ctx.reply('⏳ Soal ini sudah terjawab/dilewati.')
        return 'skip-cooldown'
      }

      if (session.advancing || !session.current) {
        await ctx.reply('⏳ Menyiapkan soal berikutnya...')
        return 'skip-cooldown'
      }

      if (picker) {
        const left = Math.max(1, Math.ceil((session.current.expiresAt - Date.now()) / 1000))
        await ctx.reply(`⏳ Sesi kuis masih aktif (${left} detik tersisa). Ketik *${ctx.prefix}trivia stop* untuk berhenti.`)
        return 'skip-cooldown'
      }

      if (!input) {
        const left = Math.max(1, Math.ceil((session.current.expiresAt - Date.now()) / 1000))
        await ctx.reply(
          `⏳ Sesi kuis masih aktif (Soal #${session.roundNumber}, ${left} detik tersisa).\nKetik *${ctx.prefix}trivia skip* atau *${ctx.prefix}trivia stop*.`,
        )
        return 'skip-cooldown'
      }

      if (['stop', 'berhenti', 'end'].includes(lower)) {
        const { current } = session
        clearSession(ctx.chat)
        await ctx.reply(
          `🛑 Sesi kuis dihentikan.\nJawaban soal terakhir: *${LABELS[current.correctIndex]}. ${current.options[current.correctIndex]}*`,
        )
        return 'skip-cooldown'
      }

      if (lower === 'skip') {
        session.skipCooldownUntil = Date.now() + SKIP_COOLDOWN_MS
        const { current } = session
        lockRound(session)
        try {
          await ctx
            .reply(
              `🏳️ Soal #${session.roundNumber} dilewati. Jawaban benar: *${LABELS[current.correctIndex]}. ${current.options[current.correctIndex]}*`,
            )
            .catch(() => {})
          await sendNextRound(ctx, session)
        } catch (error) {
          ctx.logger.error({ err: error }, 'Gagal lanjut soal trivia')
          const msg =
            error.message === 'RATE_LIMIT'
              ? '⏳ API trivia sedang limit. Sesi dihentikan sementara, mulai lagi sebentar.'
              : '❌ Gagal mengambil soal berikutnya. Sesi dihentikan.'
          await ctx.reply(msg).catch(() => {})
        }
        return 'skip-cooldown'
      }

      const round = session.current
      const idx = parseAnswerIndex(input, round.options)
      if (idx === -1) {
        if (findCategory(input) || ['acak', 'random'].includes(lower)) {
          await ctx.reply(`⏳ Sesi kuis masih aktif. Ketik *${ctx.prefix}trivia stop* dulu untuk ganti kategori.`)
        } else {
          await ctx.reply(`❌ Pilih huruf *A-${LABELS[round.options.length - 1]}*, angka *1-${round.options.length}*, atau tulis teks jawabannya.`)
        }
        return 'skip-cooldown'
      }

      const player = ctx.senderNumber || ctx.sender
      if (round.tried.has(player)) {
        await ctx.reply('⚠️ Kamu sudah mencoba menjawab di soal ini.')
        return 'skip-cooldown'
      }
      round.tried.add(player)

      if (idx === round.correctIndex) {
        lockRound(session)
        const [total, reward] = await Promise.all([addScore(ctx, 'trivia'), rewardMinigame(ctx, 1)])
        const rewardTag = reward > 0 ? ` • +${formatRupiah(reward)}` : ''
        try {
          await ctx.react('🎉').catch(() => {})
          await ctx
            .reply(
              `✅ Benar! Jawabannya *${LABELS[idx]}. ${round.options[idx]}* (+1 poin${rewardTag} • Total: ${total})\n➡️ Lanjut soal berikutnya...`,
            )
            .catch(() => {})
          await sendNextRound(ctx, session)
        } catch (error) {
          ctx.logger.error({ err: error }, 'Gagal lanjut soal trivia')
          const msg =
            error.message === 'RATE_LIMIT'
              ? '⏳ API trivia sedang limit. Sesi dihentikan sementara, mulai lagi sebentar.'
              : '❌ Gagal mengambil soal berikutnya. Sesi dihentikan.'
          await ctx.reply(msg).catch(() => {})
        }
        return 'skip-cooldown'
      }

      await ctx.react('❌').catch(() => {})
      return 'skip-cooldown'
    }

    if (!input) {
      const sent = await ctx.reply(formatCategoryList(ctx.prefix))
      savePicker(sent?.key?.id, ctx.chat)
      return 'skip-cooldown'
    }

    let categoryId = null
    if (/^\d{1,2}$/.test(input)) {
      const num = Number(input)
      if (num > CATEGORIES.length) {
        await ctx.reply(`❌ Nomor kategori *${input}* tidak ada. Pilih *0–${CATEGORIES.length}*.`)
        return 'skip-cooldown'
      }
      categoryId = num === 0 ? null : CATEGORIES[num - 1].id
    } else if (['acak', 'random'].includes(lower)) {
      categoryId = null
    } else {
      if (/^([a-d]|skip|stop|berhenti)$/i.test(input)) {
        await ctx.reply(`ℹ️ Belum ada sesi kuis aktif. Ketik *${ctx.prefix}trivia* untuk memilih kategori.`)
        return 'skip-cooldown'
      }
      const category = findCategory(input)
      if (!category) {
        await ctx.reply(`❌ Kategori *${input}* tidak ditemukan. Ketik *${ctx.prefix}trivia* untuk melihat daftar kategori.`)
        return 'skip-cooldown'
      }
      categoryId = category.id
    }

    try {
      await startTriviaSession(ctx, categoryId)
    } catch (error) {
      if (error.message === 'SESSION_ACTIVE') {
        await ctx.reply('⏳ Sesi kuis masih aktif di chat ini.')
        return 'skip-cooldown'
      }
      if (error.message === 'RATE_LIMIT') {
        return ctx.reply('⏳ API trivia sedang limit, coba lagi 5 detik lagi.')
      }
      ctx.logger.error({ err: error, categoryId }, 'Gagal memulai sesi trivia')
      await ctx.reply('❌ Gagal mengambil soal trivia. Coba lagi nanti.')
    }
  },
}
