import { config as appConfig } from '../config.js'
import { formatRupiah, rewardMinigame } from '../lib/economy.js'
import { addScore } from '../lib/leaderboard.js'
import { maskHint } from '../lib/utils.js'

const ROUND_TTL_MS = 60_000
const SKIP_COOLDOWN_MS = 5_000
const ANILIST_URL = 'https://graphql.anilist.co'
const MAX_PAGES = 25
const PER_PAGE = 20
const CHAR_QUERY = `{Page(page:__PAGE__,perPage:${PER_PAGE}){characters(sort:FAVOURITES_DESC){id name{full alternative}image{large}media(perPage:1,sort:POPULARITY_DESC){nodes{title{romaji english}synonyms seasonYear}}}}}`
const STOP_WORDS = new Set(['the', 'von', 'san', 'kun', 'chan', 'sama', 'shi'])
// Mode: karakter (default), judul sudah diremove
const MODE_MAP = {
  karakter: 'karakter',
  chara: 'karakter',
  character: 'karakter',
}

// Genre list
const GENRE_LIST = [
  'Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Romance', 'Slice of Life',
  'Horror', 'Sci-Fi', 'Mecha', 'Mystery', 'School', 'Supernatural', 'Harem',
  'Isekai', 'Sports', 'Music', 'Psychological', 'Thriller', 'Seinen', 'Josei',
  'Shounen', 'Shoujo', 'Mahou Shoujo', 'Gore', 'Ecchi', 'Hentai', 'Parody',
  'Slice', 'Iyashikei', 'Military', 'Police', 'Magic', 'Vampire', 'Zombie',
  'Dementia', 'Josei', 'Seinen', 'Shounen', 'Shoujo',
]

const activeSessions = new Map()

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
  const mediaNode = raw?.media?.nodes?.[0]
  const media = mediaNode?.title
  const animeTitle = String(media?.romaji || media?.english || 'Anime').trim()
  const imageUrl = raw?.image?.large || ''
  const genres = (mediaNode?.genres || []).slice(0, 3).join(', ')
  const year = mediaNode?.seasonYear || null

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
    genres,
    year,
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
  return false
}

export function verifyAnimeWithAI(guess, item, mode, ctx = {}) {
  return false
}

function formatAnswer(item) {
  if (!item) return ''
  return `*${item.fullName}* (${item.animeTitle})`
}

function formatHint(item, roundNumber) {
  const meta = [item.genres, item.year].filter(Boolean).join(' • ')
  return [
    `💡 *Hint #${roundNumber}*`,
    `🎬 Anime: *${item.animeTitle}*`,
    `🔤 Nama: \`${maskHint(item.fullName)}\``,
    ...(meta ? [`🏷️ ${meta}`] : []),
  ].join('\n')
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
    .filter((item) => item.fullName && item.imageUrl && item.answers.length)
  if (!items.length) throw new Error('Data anime kosong')
  return items
}

async function fetchImageBuffer(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`Gagal unduh gambar (${res.status})`)
  return Buffer.from(await res.arrayBuffer())
}

const fetchCharacterPage = () => fetchAniListPage(CHAR_QUERY, 'characters', buildCharacterEntry)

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
    const answer = current ? `\nJawaban: ${formatAnswer(current)}` : ''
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

    const caption = [
      `🎌 *TEBAK KARAKTER ANIME #${session.roundNumber}*`,
      '',
      `Siapa nama karakter ini?`,
      `Jawab nama • *hint* • *skip* • *stop* (60d)`,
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

// Parse args: !anime genre romance 2011 2020 atau !anime 2011 2020
function parseAnimeArgs(args) {
  const result = { filterGenre: null, filterYearMin: null, filterYearMax: null }
  
  // Cek format: !anime genre romance 2011 2020
  // atau !anime 2011 2020 (tanpa genre)
  // args[0] bisa genre atau tahun pertama
  
  // Cari kata 'genre'
  const genreIndex = args.findIndex((a) => a.toLowerCase() === 'genre')
  if (genreIndex >= 0 && genreIndex + 1 < args.length) {
    result.filterGenre = args[genreIndex + 1]
    const yearArgs = args.slice(genreIndex + 2)
    if (yearArgs.length >= 2) {
      const y1 = parseInt(yearArgs[0], 10)
      const y2 = parseInt(yearArgs[1], 10)
      if (!isNaN(y1) && !isNaN(y2)) {
        result.filterYearMin = Math.min(y1, y2)
        result.filterYearMax = Math.max(y1, y2)
      }
    }
  }
  
  // Format tanpa 'genre': !anime 2011 2020
  if (result.filterGenre === null) {
    // Cek apakah arg[0] adalah angka (tahun)
    if (args.length >= 2 && !isNaN(parseInt(args[0], 10))) {
      const y1 = parseInt(args[0], 10)
      const y2 = parseInt(args[args.length - 1], 10)
      if (!isNaN(y1) && !isNaN(y2)) {
        result.filterYearMin = Math.min(y1, y2)
        result.filterYearMax = Math.max(y1, y2)
        result.filterGenre = null
      }
    }
    // Atau arg[0] adalah genre dari daftar
    else if (args.length >= 1 && GENRE_LIST.some(g => g.toLowerCase() === args[0].toLowerCase())) {
      result.filterGenre = args[0]
    }
  }
  
  return result
}

export async function startAnimeSession(ctx, options = {}) {
  if (activeSessions.has(ctx.chat)) throw new Error('SESSION_ACTIVE')
  const mode = 'karakter'
  const session = {
    mode,
    roundNumber: 0,
    queue: [],
    seen: new Set(),
    current: null,
    timer: null,
    advancing: false,
    skipCooldownUntil: 0,
    loadPage: options.loadPage || fetchCharacterPage,
    loadImage: options.loadImage || fetchImageBuffer,
    aiJudge: options.aiJudge || ((guess, item) => false),
    timeoutMs: options.timeoutMs || ROUND_TTL_MS,
    filterGenre: options.filterGenre || null,
    filterYearMin: options.filterYearMin || null,
    filterYearMax: options.filterYearMax || null,
  }
  activeSessions.set(ctx.chat, session)
  await sendNextItem(ctx, session)
  return session
}

export default {
  name: 'anime',
  aliases: ['tebakanime', 'chara'],
  category: 'Game',
  description: 'Tebak karakter anime (!anime). Format: !anime, !anime genre <nama>, atau !anime <tahun1> <tahun2>',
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

    // Parse args untuk filter genre & tahun
    const parsed = parseAnimeArgs(ctx.args || [])
    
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
          `⏳ Sesi tebak karakter anime masih aktif (#${session.roundNumber}, ${left} detik tersisa).\nKetik *${ctx.prefix}anime hint*, *${ctx.prefix}anime skip*, atau *${ctx.prefix}anime stop*.`,
        )
        return 'skip-cooldown'
      }

      if (lower === 'hint') {
        await ctx.reply(formatHint(session.current, session.roundNumber))
        return 'skip-cooldown'
      }

      if (['stop', 'berhenti', 'end'].includes(lower)) {
        const { current, mode } = session
        clearSession(ctx.chat)
        await ctx.reply(`🛑 Sesi tebak anime dihentikan.\nJawaban: ${formatAnswer(current)}`)
        return 'skip-cooldown'
      }

      if (lower === 'skip') {
        session.advancing = true
        clearTimeout(session.timer)
        session.skipCooldownUntil = Date.now() + SKIP_COOLDOWN_MS
        const { current, mode } = session
        await ctx.reply(`🏳️ Soal #${session.roundNumber} dilewati! Jawaban: ${formatAnswer(current)}`)
        try {
          await sendNextItem(ctx, session)
        } catch (error) {
          ctx.logger.error({ err: error }, 'Gagal lanjut tebak anime')
          await ctx.reply('❌ Gagal mengambil soal anime berikutnya. Sesi dihentikan.')
        }
        return 'skip-cooldown'
      }

      const target = session.current
      let matched = input.toLowerCase() === normalize(target.fullName) || input.toLowerCase() === normalize(target.animeTitle)
      if (!matched && normalize(input).length >= 3) {
        const q = normalize(input)
        matched = target.answers.includes(q)
        if (!matched) {
          const compact = q.replace(/\s+/g, '')
          if (compact.length >= 3) {
            matched = target.answers.some((a) => a.replace(/\s+/g, '') === compact)
          }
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
          `✅ Benar! ${formatAnswer(current)} (+1 poin${rewardTag} • Total: ${total})\n➡️ Lanjut soal berikutnya...`,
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

    // Start session dengan filter yang diparse dari args
    try {
      await startAnimeSession(ctx, {
        filterGenre: parsed.filterGenre,
        filterYearMin: parsed.filterYearMin,
        filterYearMax: parsed.filterYearMax,
      })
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