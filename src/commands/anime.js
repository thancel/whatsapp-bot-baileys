import { config as appConfig } from '../config.js'
import { formatRupiah, rewardMinigame } from '../lib/economy.js'
import { addScore } from '../lib/leaderboard.js'
import { maskHint } from '../lib/utils.js'

const ROUND_TTL_MS = 60_000
const SKIP_COOLDOWN_MS = 5_000
const ANILIST_URL = 'https://graphql.anilist.co'
const MAX_PAGES = 25
const PER_PAGE = 20
const CHAR_QUERY = `{Page(page:__PAGE__,perPage:${PER_PAGE}){characters(sort:FAVOURITES_DESC){id name{full alternative}image{large}media(perPage:1,sort:POPULARITY_DESC){nodes{title{romaji english}}}}}}`
const TITLE_QUERY = `{Page(page:__PAGE__,perPage:${PER_PAGE}){media(type:ANIME,sort:POPULARITY_DESC,isAdult:false){id title{romaji english}synonyms genres seasonYear coverImage{extraLarge large}}}}`
const STOP_WORDS = new Set(['the', 'von', 'san', 'kun', 'chan', 'sama', 'shi'])
const TITLE_STOP_WORDS = new Set([
  'the', 'a', 'an', 'of', 'on', 'in', 'at', 'to', 'for', 'and', 'or', 'is', 'are', 'was',
  'with', 'from', 'into', 'by', 'as', 'that', 'this', 'what', 'when', 'no', 'wa', 'ga',
  'ni', 'wo', 'de', 'kara', 'made', 'dake', 'datta', 'ken', 'season', 'part', 'cour',
  'film', 'movie', 'ova', 'special', 'edition', 'chapter', 'episode', 'story', 'time',
  'beyond', 'end', 'new', 'final', '2nd', '3rd', '4th', 'ii', 'iii', 'iv',
])
const MODE_MAP = {
  judul: 'judul',
  title: 'judul',
  karakter: 'karakter',
  chara: 'karakter',
  character: 'karakter',
}

const activeSessions = new Map() // ponytail: in-memory per-chat anime session; move to JSON/SQLite only if persistent leaderboard needed

const normalize = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

export function buildCharacterEntry(raw) {
  const fullName = String(raw?.name?.full || '').trim()
  const alts = (raw?.name?.alternative || []).map((a) => String(a || '').trim()).filter(Boolean)
  const media = raw?.media?.nodes?.[0]?.title
  const animeTitle = String(media?.romaji || media?.english || 'Anime').trim()
  const imageUrl = raw?.image?.large || ''

  const answers = new Set()
  for (const name of [fullName, ...alts]) {
    const norm = normalize(name)
    if (!norm) continue
    answers.add(norm)
    for (const part of norm.split(' ')) {
      if (part.length >= 3 && !STOP_WORDS.has(part)) answers.add(part)
    }
  }

  return {
    id: raw?.id || fullName,
    fullName,
    animeTitle,
    imageUrl,
    answers: [...answers],
  }
}

export function buildTitleEntry(raw) {
  const romaji = String(raw?.title?.romaji || '').trim()
  const english = String(raw?.title?.english || '').trim()
  const mainTitle = romaji || english
  const altTitle = english && english.toLowerCase() !== mainTitle.toLowerCase() ? english : ''
  const imageUrl = raw?.coverImage?.extraLarge || raw?.coverImage?.large || ''
  const genres = (raw?.genres || []).slice(0, 3).join(', ')
  const year = raw?.seasonYear || ''

  const candidates = [romaji, english, ...(raw?.synonyms || [])]
  for (const t of [romaji, english]) {
    for (const part of t.split(/\s*[:/–]\s*|\s+-\s+/)) {
      if (normalize(part).length >= 4) candidates.push(part)
    }
  }

  const answers = new Set()
  for (const name of candidates) {
    const norm = normalize(name)
    if (norm.length >= 2) answers.add(norm)
  }

  return {
    id: raw?.id || mainTitle,
    mainTitle,
    altTitle,
    genres,
    year,
    imageUrl,
    answers: [...answers],
  }
}

export function isAnimeMatch(guess, item) {
  const q = normalize(guess)
  if (!q || !item?.answers?.length) return false
  if (item.answers.includes(q)) return true
  const compact = q.replace(/\s+/g, '')
  if (compact.length >= 3 && item.answers.some((a) => a.replace(/\s+/g, '') === compact)) return true

  if (item.mainTitle && !item.fullName) {
    const qWords = q.split(' ').filter(Boolean)
    const meaningful = qWords.filter((w) => w.length >= 4 && !TITLE_STOP_WORDS.has(w))
    if (meaningful.length >= 1 || (qWords.length >= 2 && compact.length >= 6)) {
      return item.answers.some((ans) => {
        const aWords = new Set(ans.split(' '))
        return qWords.every((w) => aWords.has(w))
      })
    }
  }

  return false
}

export async function verifyAnimeWithAI(guess, item, mode, ctx = {}) {
  const baseUrl = (ctx.config?.aiApiUrl ?? appConfig.aiApiUrl).trim().replace(/\/+$/, '')
  const apiKey = (ctx.config?.aiApiKey ?? appConfig.aiApiKey).trim()
  const model = (ctx.config?.aiModel || appConfig.aiModel || 'bot-tools').trim()
  if (!baseUrl || !item || normalize(guess).length < 3) return false

  const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`
  const target =
    mode === 'judul'
      ? `${item.mainTitle}${item.altTitle ? ` / ${item.altTitle}` : ''}`
      : `${item.fullName} (anime: ${item.animeTitle})`
  const cleanGuess = String(guess || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 100)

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
        max_tokens: 10,
        reasoning: { effort: 'none' },
        messages: [
          {
            role: 'system',
            content:
              'You judge anime quiz answers. Reply ONLY "YES" or "NO". Reply YES if the guess clearly refers to the same character or title (including well-known short/partial titles, subtitles, abbreviations, minor typos, missing spaces, or romanization variants). Reply NO otherwise.',
          },
          { role: 'user', content: `Target: "${target}"\nGuess: "${cleanGuess}"` },
        ],
      }),
      signal: AbortSignal.timeout(8_000),
    })
    if (!res.ok) return false
    const data = await res.json()
    const reply = String(data?.choices?.[0]?.message?.content || '').trim()
    return /^\s*(yes|ya|benar|true)\b/i.test(reply)
  } catch (error) {
    ctx.logger?.warn?.({ err: error }, 'Gagal validasi jawaban anime via AI')
    return false
  }
}

function formatAnswer(item, mode) {
  if (!item) return ''
  if (mode === 'judul') return `*${item.mainTitle}*${item.altTitle ? ` (${item.altTitle})` : ''}`
  return `*${item.fullName}* (${item.animeTitle})`
}

function formatHint(item, roundNumber, mode) {
  if (mode === 'judul') {
    const meta = [item.genres, item.year].filter(Boolean).join(' • ')
    return [
      `💡 *Hint #${roundNumber}*`,
      `🔤 Judul: \`${maskHint(item.mainTitle)}\``,
      ...(meta ? [`🏷️ ${meta}`] : []),
    ].join('\n')
  }
  return `💡 *Hint #${roundNumber}*\n🎬 Anime: *${item.animeTitle}*\n🔤 Nama: \`${maskHint(item.fullName)}\``
}

async function fetchAniListPage(query, pickField, mapper) {
  const page = Math.floor(Math.random() * MAX_PAGES) + 1
  const res = await fetch(ANILIST_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: query.replace('__PAGE__', String(page)) }),
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) throw new Error(`AniList HTTP ${res.status}`)
  const data = await res.json()
  const items = (data?.data?.Page?.[pickField] || [])
    .map(mapper)
    .filter((item) => (item.fullName || item.mainTitle) && item.imageUrl && item.answers.length)
  if (!items.length) throw new Error('Data anime kosong')
  return items
}

const fetchCharacterPage = () => fetchAniListPage(CHAR_QUERY, 'characters', buildCharacterEntry)
const fetchTitlePage = () => fetchAniListPage(TITLE_QUERY, 'media', buildTitleEntry)

async function fetchImageBuffer(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`Image HTTP ${res.status}`)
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
    const { current, mode } = session
    activeSessions.delete(chat)
    const answer = current ? `\nJawaban: ${formatAnswer(current, mode)}` : ''
    sock
      .sendMessage(chat, { text: `⏱️ Waktu habis!${answer}\n🛑 Sesi tebak anime dihentikan.` })
      .catch((err) => logger?.warn?.({ err, chat }, 'Gagal mengirim timeout anime'))
  }, timeoutMs)
  session.timer.unref?.()
}

async function nextUnseenItem(session) {
  for (let tries = 0; tries < 3; tries += 1) {
    if (!session.queue.length) {
      const batch = await session.loadPage()
      for (let i = batch.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[batch[i], batch[j]] = [batch[j], batch[i]]
      }
      session.queue.push(...batch)
    }
    while (session.queue.length) {
      const item = session.queue.shift()
      if (!session.seen.has(item.id)) {
        session.seen.add(item.id)
        return item
      }
    }
  }
  return null
}

async function sendNextItem(ctx, session) {
  session.advancing = true
  clearTimeout(session.timer)

  try {
    const picked = await nextUnseenItem(session)
    if (!picked) {
      clearSession(ctx.chat)
      await ctx.sock.sendMessage(ctx.chat, { text: '🏁 Soal anime di sesi ini sudah habis! Sesi selesai.' })
      return
    }
    if (activeSessions.get(ctx.chat) !== session) return

    const image = await session.loadImage(picked.imageUrl)
    if (activeSessions.get(ctx.chat) !== session) return

    session.roundNumber += 1
    session.current = { ...picked, messageId: null, expiresAt: Date.now() + session.timeoutMs }

    const isTitle = session.mode === 'judul'
    const caption = [
      isTitle
        ? `🎬 *TEBAK JUDUL ANIME #${session.roundNumber}*`
        : `🎌 *TEBAK KARAKTER ANIME #${session.roundNumber}*`,
      '',
      isTitle ? `Apa judul anime ini?` : `Siapa nama karakter ini?`,
      `Jawab ${isTitle ? 'judul' : 'nama'} • *hint* • *skip* • *stop* (60d)`,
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

export async function startAnimeSession(ctx, options = {}) {
  if (activeSessions.has(ctx.chat)) throw new Error('SESSION_ACTIVE')
  const mode = options.mode === 'judul' ? 'judul' : 'karakter'
  const session = {
    mode,
    roundNumber: 0,
    queue: [],
    seen: new Set(),
    current: null,
    timer: null,
    advancing: false,
    skipCooldownUntil: 0,
    loadPage: options.loadPage || (mode === 'judul' ? fetchTitlePage : fetchCharacterPage),
    loadImage: options.loadImage || fetchImageBuffer,
    aiJudge: options.aiJudge || verifyAnimeWithAI,
    timeoutMs: options.timeoutMs || ROUND_TTL_MS,
  }
  activeSessions.set(ctx.chat, session)
  await sendNextItem(ctx, session)
  return session
}

export default {
  name: 'anime',
  aliases: ['tebakanime', 'chara'],
  category: 'Game',
  description: 'Tebak karakter/judul anime (!anime karakter | !anime judul)',
  cooldown: 5,
  isActive: (chat) => activeSessions.has(chat),
  hasPending(stanzaId, chat, text = '') {
    const token = String(text).trim()
    const session = activeSessions.get(chat)
    if (!session?.current || session.advancing) return false
    if (/^(hint|skip|stop|berhenti|end)$/i.test(token)) return true
    return (!stanzaId || session.current.messageId === stanzaId) && token.length > 0 && token.length <= 100 && !token.includes('\n')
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
        await ctx.reply('⏳ Menyiapkan soal anime berikutnya...')
        return 'skip-cooldown'
      }

      if (!input) {
        const left = Math.max(1, Math.ceil((session.current.expiresAt - Date.now()) / 1000))
        await ctx.reply(
          `⏳ Sesi tebak ${session.mode} anime masih aktif (#${session.roundNumber}, ${left} detik tersisa).\nKetik *${ctx.prefix}anime hint*, *${ctx.prefix}anime skip*, atau *${ctx.prefix}anime stop*.`,
        )
        return 'skip-cooldown'
      }

      if (lower === 'hint') {
        await ctx.reply(formatHint(session.current, session.roundNumber, session.mode))
        return 'skip-cooldown'
      }

      if (['stop', 'berhenti', 'end'].includes(lower)) {
        const { current, mode } = session
        clearSession(ctx.chat)
        await ctx.reply(`🛑 Sesi tebak anime dihentikan.\nJawaban: ${formatAnswer(current, mode)}`)
        return 'skip-cooldown'
      }

      if (lower === 'skip') {
        session.advancing = true
        clearTimeout(session.timer)
        session.skipCooldownUntil = Date.now() + SKIP_COOLDOWN_MS
        const { current, mode } = session
        await ctx.reply(`🏳️ Soal #${session.roundNumber} dilewati! Jawaban: ${formatAnswer(current, mode)}`)
        try {
          await sendNextItem(ctx, session)
        } catch (error) {
          ctx.logger.error({ err: error }, 'Gagal lanjut tebak anime')
          await ctx.reply('❌ Gagal mengambil soal anime berikutnya. Sesi dihentikan.')
        }
        return 'skip-cooldown'
      }

      const target = session.current
      let matched = isAnimeMatch(input, target)
      if (!matched && normalize(input).length >= 3) {
        matched = await session.aiJudge(input, target, session.mode, ctx)
        if (activeSessions.get(ctx.chat) !== session || session.advancing || session.current !== target) {
          return 'skip-cooldown'
        }
      }

      if (matched) {
        session.advancing = true
        clearTimeout(session.timer)
        const { current, mode } = session
        const [total, reward] = await Promise.all([addScore(ctx, 'anime'), rewardMinigame(ctx, 1)])
        const rewardTag = reward > 0 ? ` • +${formatRupiah(reward)}` : ''
        await ctx.react('🎉').catch(() => {})
        await ctx.reply(
          `✅ Benar! ${formatAnswer(current, mode)} (+1 poin${rewardTag} • Total: ${total})\n➡️ Lanjut soal berikutnya...`,
        )
        try {
          await sendNextItem(ctx, session)
        } catch (error) {
          ctx.logger.error({ err: error }, 'Gagal lanjut tebak anime')
          await ctx.reply('❌ Gagal mengambil soal anime berikutnya. Sesi dihentikan.')
        }
        return 'skip-cooldown'
      }

      await ctx.react('❌').catch(() => {})
      return 'skip-cooldown'
    }

    const mode = input ? MODE_MAP[lower] : 'karakter'
    if (!mode) {
      await ctx.reply(
        `ℹ️ Belum ada sesi tebak anime aktif. Ketik *${ctx.prefix}anime karakter* atau *${ctx.prefix}anime judul* untuk mulai.`,
      )
      return 'skip-cooldown'
    }

    try {
      await startAnimeSession(ctx, { mode })
    } catch (error) {
      if (error.message === 'SESSION_ACTIVE') {
        await ctx.reply('⏳ Sesi tebak anime masih aktif di chat ini.')
        return 'skip-cooldown'
      }
      ctx.logger.error({ err: error }, 'Gagal memulai tebak anime')
      await ctx.reply('❌ Gagal memuat data anime. Coba lagi nanti.')
    }
  },
}
