import { formatRupiah, rewardMinigame } from '../lib/economy.js'
import { addScore } from '../lib/leaderboard.js'

const ROUND_TTL_MS = 30_000
const SKIP_COOLDOWN_MS = 5_000

const DIFFICULTIES = {
  mudah: { key: 'mudah', label: 'Mudah', points: 1 },
  easy: { key: 'mudah', label: 'Mudah', points: 1 },
  sedang: { key: 'sedang', label: 'Sedang', points: 2 },
  medium: { key: 'sedang', label: 'Sedang', points: 2 },
  sulit: { key: 'sulit', label: 'Sulit', points: 3 },
  hard: { key: 'sulit', label: 'Sulit', points: 3 },
}

const activeSessions = new Map() // ponytail: in-memory per-chat math session; move to JSON/SQLite only if persistent sessions needed

const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min
const pick = (arr) => arr[randInt(0, arr.length - 1)]

export function generateMathQuestion(level = 'acak') {
  const resolved = DIFFICULTIES[String(level || '').toLowerCase()]?.key || pick(['mudah', 'sedang', 'sulit'])
  const meta = DIFFICULTIES[resolved]

  let expression
  let answer

  if (resolved === 'mudah') {
    const op = pick(['+', '-', '×'])
    if (op === '+') {
      const a = randInt(10, 99)
      const b = randInt(10, 99)
      expression = `${a} + ${b}`
      answer = a + b
    } else if (op === '-') {
      const b = randInt(10, 60)
      const a = b + randInt(5, 65)
      expression = `${a} - ${b}`
      answer = a - b
    } else {
      const a = randInt(2, 12)
      const b = randInt(2, 12)
      expression = `${a} × ${b}`
      answer = a * b
    }
  } else if (resolved === 'sedang') {
    const kind = pick(['mul', 'div', 'addsub', 'twostep'])
    if (kind === 'mul') {
      const a = randInt(6, 25)
      const b = randInt(3, 15)
      expression = `${a} × ${b}`
      answer = a * b
    } else if (kind === 'div') {
      const b = randInt(2, 15)
      const q = randInt(3, 25)
      const a = b * q
      expression = `${a} ÷ ${b}`
      answer = q
    } else if (kind === 'addsub') {
      const a = randInt(100, 450)
      const b = randInt(50, 290)
      const op = pick(['+', '-'])
      expression = `${a} ${op} ${b}`
      answer = op === '+' ? a + b : a - b
    } else {
      const a = randInt(3, 12)
      const b = randInt(3, 12)
      const c = randInt(5, 40)
      const op = pick(['+', '-'])
      expression = `${a} × ${b} ${op} ${c}`
      answer = op === '+' ? a * b + c : a * b - c
    }
  } else {
    const kind = pick(['twostep', 'paren', 'square', 'divstep'])
    if (kind === 'twostep') {
      const a = randInt(12, 28)
      const b = randInt(4, 15)
      const c = randInt(10, 90)
      const op = pick(['+', '-'])
      expression = `${a} × ${b} ${op} ${c}`
      answer = op === '+' ? a * b + c : a * b - c
    } else if (kind === 'paren') {
      const a = randInt(6, 25)
      const b = randInt(4, 20)
      const c = randInt(3, 12)
      const op = pick(['+', '-'])
      const inner = op === '+' ? a + b : Math.max(a, b) - Math.min(a, b) + 2
      const left = op === '+' ? a : Math.max(a, b) + 2
      const right = op === '+' ? b : Math.min(a, b)
      expression = `(${left} ${op} ${right}) × ${c}`
      answer = inner * c
    } else if (kind === 'square') {
      const a = randInt(5, 19)
      const b = randInt(5, 50)
      const op = pick(['+', '-'])
      expression = `${a}² ${op} ${b}`
      answer = op === '+' ? a * a + b : a * a - b
    } else {
      const c = randInt(2, 12)
      const q = randInt(6, 24)
      const b = randInt(2, 9)
      const a = (c * q) / b
      if (Number.isInteger(a) && a >= 2 && b !== c) {
        expression = `${a} × ${b} ÷ ${c}`
        answer = q
      } else {
        const x = randInt(4, 15)
        const y = randInt(6, 25)
        const z = randInt(5, 45)
        expression = `${x} × ${y} + ${z}`
        answer = x * y + z
      }
    }
  }

  return {
    level: meta.key,
    label: meta.label,
    points: meta.points,
    expression,
    answer,
  }
}

export function parseMathAnswer(input) {
  const token = String(input || '').trim()
  if (!/^[+-]?\d{1,9}$/.test(token)) return null
  return Number.parseInt(token, 10)
}

function formatQuestion(round, number, timeoutSec) {
  return [
    `⚡ *MATH BLITZ #${number}* (${round.label} • +${round.points} poin)`,
    '',
    `*${round.expression} = ?*`,
    '',
    `Jawab angka • *skip* • *stop* (${timeoutSec}d)`,
  ].join('\n')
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
    const answer = current ? `\nJawaban: *${current.answer}*` : ''
    sock
      .sendMessage(chat, { text: `⏱️ Waktu habis!${answer}\n🛑 Sesi Math Blitz dihentikan.` })
      .catch((err) => logger?.warn?.({ err, chat }, 'Gagal mengirim timeout math'))
  }, timeoutMs)
  session.timer.unref?.()
}

async function sendNextRound(ctx, session) {
  session.advancing = true
  clearTimeout(session.timer)
  if (session.current?.messageId) session.pastMessageIds.add(session.current.messageId)

  try {
    const q = await session.nextQuestion(session.level)
    if (activeSessions.get(ctx.chat) !== session) return

    session.roundNumber += 1
    session.current = { ...q, messageId: null, expiresAt: Date.now() + session.timeoutMs }
    const sent = await ctx.sock.sendMessage(ctx.chat, {
      text: formatQuestion(session.current, session.roundNumber, Math.round(session.timeoutMs / 1000)),
    })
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

export async function startMathSession(ctx, options = {}) {
  if (activeSessions.has(ctx.chat)) throw new Error('SESSION_ACTIVE')
  const session = {
    level: options.level || 'acak',
    roundNumber: 0,
    pastMessageIds: new Set(),
    current: null,
    timer: null,
    advancing: false,
    skipCooldownUntil: 0,
    nextQuestion: options.nextQuestion || generateMathQuestion,
    timeoutMs: options.timeoutMs || ROUND_TTL_MS,
  }
  activeSessions.set(ctx.chat, session)
  await sendNextRound(ctx, session)
  return session
}

export default {
  name: 'math',
  aliases: ['mtk', 'hitung', 'mathblitz'],
  category: 'Game',
  description: 'Adu cepat hitung matematika (!math | !math mudah/sedang/sulit)',
  cooldown: 5,
  isActive: (chat) => activeSessions.has(chat),
  hasPending(stanzaId, chat, text = '') {
    const token = String(text).trim()
    const session = activeSessions.get(chat)
    if (!session?.current || session.advancing) return false
    if (/^(skip|stop|berhenti|end)$/i.test(token)) {
      return !stanzaId || !session.pastMessageIds.has(stanzaId)
    }
    return (!stanzaId || session.current.messageId === stanzaId) && parseMathAnswer(token) !== null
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

      if (ctx.quoted?.key?.id && session.pastMessageIds.has(ctx.quoted.key.id)) {
        await ctx.reply('⏳ Soal ini sudah terjawab/dilewati.')
        return 'skip-cooldown'
      }

      if (session.advancing || !session.current) {
        await ctx.reply('⏳ Menyiapkan soal berikutnya...')
        return 'skip-cooldown'
      }

      if (!input) {
        const left = Math.max(1, Math.ceil((session.current.expiresAt - Date.now()) / 1000))
        await ctx.reply(
          `⏳ Math Blitz masih aktif (#${session.roundNumber}, ${left} detik tersisa).\nKetik *skip* atau *stop*.`,
        )
        return 'skip-cooldown'
      }

      if (['stop', 'berhenti', 'end'].includes(lower)) {
        const { current } = session
        clearSession(ctx.chat)
        await ctx.reply(`🛑 Sesi Math Blitz dihentikan.\nJawaban terakhir: *${current.answer}*`)
        return 'skip-cooldown'
      }

      if (lower === 'skip') {
        session.skipCooldownUntil = Date.now() + SKIP_COOLDOWN_MS
        const { current } = session
        session.advancing = true
        clearTimeout(session.timer)
        await ctx.reply(`🏳️ Soal #${session.roundNumber} dilewati! Jawaban: *${current.answer}*`).catch(() => {})
        await sendNextRound(ctx, session)
        return 'skip-cooldown'
      }

      const guess = parseMathAnswer(input)
      if (guess === null) {
        await ctx.reply('❌ Masukkan angka jawaban yang valid.')
        return 'skip-cooldown'
      }

      if (guess === session.current.answer) {
        const { current } = session
        session.advancing = true
        clearTimeout(session.timer)
        const [total, reward] = await Promise.all([
          addScore(ctx, 'math', current.points),
          rewardMinigame(ctx, current.points),
        ])
        const rewardTag = reward > 0 ? ` • +${formatRupiah(reward)}` : ''
        await ctx.react('🎉').catch(() => {})
        await ctx
          .reply(`✅ Benar! *${current.expression} = ${current.answer}* (+${current.points} poin${rewardTag} • Total: ${total})`)
          .catch(() => {})
        await sendNextRound(ctx, session)
        return 'skip-cooldown'
      }

      await ctx.react('❌').catch(() => {})
      return 'skip-cooldown'
    }

    let level = 'acak'
    if (input) {
      if (['acak', 'random'].includes(lower)) {
        level = 'acak'
      } else if (DIFFICULTIES[lower]) {
        level = DIFFICULTIES[lower].key
      } else if (['skip', 'stop', 'berhenti', 'end'].includes(lower)) {
        await ctx.reply(`ℹ️ Belum ada sesi Math Blitz aktif. Ketik *${ctx.prefix}math* untuk mulai.`)
        return 'skip-cooldown'
      } else {
        await ctx.reply(
          `❌ Level *${input}* tidak dikenal. Gunakan *${ctx.prefix}math*, *${ctx.prefix}math mudah*, *${ctx.prefix}math sedang*, atau *${ctx.prefix}math sulit*.`,
        )
        return 'skip-cooldown'
      }
    }

    try {
      await startMathSession(ctx, { level })
    } catch (error) {
      if (error.message === 'SESSION_ACTIVE') {
        await ctx.reply('⏳ Sesi Math Blitz masih aktif di chat ini.')
        return 'skip-cooldown'
      }
      ctx.logger.error({ err: error }, 'Gagal memulai math blitz')
      await ctx.reply('❌ Gagal memulai Math Blitz.')
    }
  },
}
