import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { createHandler } from '../src/handler.js'
import { loadCommands } from '../src/lib/commands.js'
import { addScore, getRanking } from '../src/lib/leaderboard.js'
import { parseTtsInput } from '../src/commands/tts.js'
import { parseResolutionArg, validateVideoMeta } from '../src/commands/compress.js'
import { hasExplicitArtistTitle } from '../src/commands/music.js'
import triviaCmd, {
  CATEGORIES,
  buildTriviaRound,
  fetchBatch,
  findCategory,
  parseAnswerIndex,
  startTriviaSession,
  translateTriviaRound,
} from '../src/commands/trivia.js'
import benderaCmd, { buildCountryList, isCountryMatch, startFlagSession } from '../src/commands/bendera.js'
import animeCmd, { buildCharacterEntry, buildTitleEntry, isAnimeMatch, startAnimeSession, verifyAnimeWithAI } from '../src/commands/anime.js'
import bjCmd, { handValue, startBlackjackHand } from '../src/commands/blackjack.js'
import mathCmd, { generateMathQuestion, parseMathAnswer, startMathSession } from '../src/commands/math.js'
import lbCmd from '../src/commands/leaderboard.js'
import balanceCmd from '../src/commands/balance.js'
import dailyCmd from '../src/commands/daily.js'
import workCmd from '../src/commands/work.js'
import coinflipCmd, { parseCoinflipArgs, runCoinflip } from '../src/commands/coinflip.js'
import transferCmd from '../src/commands/transfer.js'
import {
  formatRupiah,
  getDailyPeriod,
  getNextDailyResetMs,
  parseBet,
} from '../src/lib/economy.js'
import { isBotJid, validTargets } from '../src/lib/group.js'
import { maskHint } from '../src/lib/utils.js'

const sent = []
const sock = {
  user: { id: '628000000000:1@s.whatsapp.net' },
  readMessages: async () => {},
  sendMessage: async (chat, content) => {
    sent.push({ chat, text: content.text || '' })
  },
}

const config = {
  prefix: '!',
  ownerNumbers: [],
  readMessages: false,
}

const logger = {
  error: () => {},
  warn: () => {},
  info: () => {},
}

function makeMsg(sender, text) {
  return {
    key: { remoteJid: sender, fromMe: false, id: Math.random().toString(36).slice(2) },
    message: { conversation: text },
  }
}

// 1. Antrian berurutan (FIFO) + error tidak memutus antrian
let active = 0
let maxActive = 0
const order = []

const commands = new Map([
  [
    'slow',
    {
      name: 'slow',
      cooldown: 0.25,
      queue: 'test-media',
      async run(ctx) {
        active += 1
        maxActive = Math.max(maxActive, active)
        order.push(`start:${ctx.senderNumber}`)
        await delay(40)
        if (ctx.args[0] === 'fail') {
          active -= 1
          throw new Error('boom')
        }
        order.push(`end:${ctx.senderNumber}`)
        active -= 1
      },
    },
  ],
  [
    'fast',
    {
      name: 'fast',
      cooldown: 0.25,
      queue: 'test-sticker',
      async run(ctx) {
        order.push(`fast:${ctx.senderNumber}`)
      },
    },
  ],
])

const onMessages = createHandler({ commands, config, logger })

const p1 = onMessages(sock, { type: 'notify', messages: [makeMsg('628111@s.whatsapp.net', '!slow')] })
const p2 = onMessages(sock, { type: 'notify', messages: [makeMsg('628222@s.whatsapp.net', '!slow fail')] })
const p3 = onMessages(sock, { type: 'notify', messages: [makeMsg('628333@s.whatsapp.net', '!slow')] })
// Queue berbeda ('test-sticker') tidak terblokir oleh 'test-media'
const p4 = onMessages(sock, { type: 'notify', messages: [makeMsg('628444@s.whatsapp.net', '!fast')] })

// User yang sama spam saat masih diproses harus ditolak
await onMessages(sock, { type: 'notify', messages: [makeMsg('628111@s.whatsapp.net', '!slow')] })

await Promise.all([p1, p2, p3, p4])

assert.equal(maxActive, 1, 'Eksekusi queue harus berurutan (maks 1 bersamaan)')
assert.deepEqual(
  order.filter((x) => !x.startsWith('fast:')),
  ['start:628111', 'end:628111', 'start:628222', 'start:628333', 'end:628333'],
)
assert.ok(order.includes('fast:628444'), 'Queue lain tidak boleh terblokir')
assert.ok(sent.some((m) => m.chat === '628222@s.whatsapp.net' && m.text.includes('Masuk antrian ke-2')))
assert.ok(sent.some((m) => m.chat === '628111@s.whatsapp.net' && m.text.includes('masih diproses')))

// 2. Cooldown aktif setelah selesai, lalu bebas setelah lewat
sent.length = 0
await onMessages(sock, { type: 'notify', messages: [makeMsg('628333@s.whatsapp.net', '!slow')] })
assert.ok(sent.some((m) => m.chat === '628333@s.whatsapp.net' && m.text.includes('Tunggu')))

await delay(300)
const beforeCount = order.length
await onMessages(sock, { type: 'notify', messages: [makeMsg('628333@s.whatsapp.net', '!slow')] })
assert.equal(order.length, beforeCount + 2)

// 3. Multi-prefix (!, ., /)
const usedPrefixes = []
const multiCommands = new Map([
  [
    'ping',
    {
      name: 'ping',
      async run(ctx) {
        usedPrefixes.push(ctx.prefix)
      },
    },
  ],
])
const onMultiPrefix = createHandler({
  commands: multiCommands,
  config: { prefixes: ['!', '.', '/'], ownerNumbers: [], readMessages: false },
  logger,
})
await onMultiPrefix(sock, { type: 'notify', messages: [makeMsg('628555@s.whatsapp.net', '!ping')] })
await onMultiPrefix(sock, { type: 'notify', messages: [makeMsg('628555@s.whatsapp.net', '.ping')] })
await onMultiPrefix(sock, { type: 'notify', messages: [makeMsg('628555@s.whatsapp.net', '/ping')] })
await onMultiPrefix(sock, { type: 'notify', messages: [makeMsg('628555@s.whatsapp.net', '?ping')] })
assert.deepEqual(usedPrefixes, ['!', '.', '/'], 'Harus menerima semua prefix yang dikonfigurasi')

// 4. Cek command asli memuat cooldown & queue
const realCommands = await loadCommands('./src/commands')
for (const name of ['download', 'music']) {
  assert.equal(realCommands.get(name)?.cooldown, 10)
  assert.equal(realCommands.get(name)?.queue, 'media')
}
for (const name of ['sticker', 'toimg']) {
  assert.equal(realCommands.get(name)?.cooldown, 5)
  assert.equal(realCommands.get(name)?.queue, 'sticker')
}
for (const name of ['tomp3', 'vn', 'rvo', 'qr', 'translate', 'cuaca', 'brat', 'tts', 'compress', 'trivia', 'tebakbendera', 'anime', 'blackjack', 'math', 'leaderboard', 'balance', 'daily', 'work', 'coinflip', 'transfer']) {
  assert.ok(realCommands.has(name), `Command ${name} harus termuat`)
}
assert.equal(realCommands.get('tl')?.name, 'translate')
assert.equal(realCommands.get('tr')?.name, 'trivia')
assert.equal(realCommands.get('bendera')?.name, 'tebakbendera')
assert.equal(realCommands.get('bj')?.name, 'blackjack')
assert.equal(realCommands.get('mtk')?.name, 'math')
assert.equal(realCommands.get('lb')?.name, 'leaderboard')
assert.equal(realCommands.get('top')?.name, 'leaderboard')
assert.equal(realCommands.get('rank')?.name, 'leaderboard')
assert.equal(realCommands.get('bal')?.name, 'balance')
assert.equal(realCommands.get('cash')?.name, 'balance')
assert.equal(realCommands.get('cf')?.name, 'coinflip')
assert.equal(realCommands.get('tf')?.name, 'transfer')

assert.equal(realCommands.get('compress')?.queue, 'media')
assert.equal(realCommands.get('compress')?.cooldown, 3)
assert.equal(parseResolutionArg(undefined), null)
assert.equal(parseResolutionArg('360p'), 360)
assert.equal(parseResolutionArg('481'), 480)
assert.ok(Number.isNaN(parseResolutionArg('abc')))
assert.equal(validateVideoMeta({ seconds: 30, fileLength: 1024 }), null)
assert.ok(validateVideoMeta({ seconds: 31, fileLength: 1024 })?.includes('30 detik'))

assert.deepEqual(parseTtsInput(['halo', 'dunia'], 'halo dunia', ''), { lang: 'id', text: 'halo dunia' })
assert.deepEqual(parseTtsInput(['en', 'hello', 'world'], 'en hello world', ''), { lang: 'en', text: 'hello world' })
assert.deepEqual(parseTtsInput(['ja'], 'ja', 'konnichiwa'), { lang: 'ja', text: 'konnichiwa' })

const ttsHelp = []
const ttsRes = await realCommands.get('tts').run({
  args: [],
  argsText: '',
  prefix: '!',
  quoted: null,
  reply: async (t) => ttsHelp.push(t),
})
assert.equal(ttsRes, 'skip-cooldown')
assert.ok(ttsHelp[0].includes('Daftar Bahasa') && ttsHelp[0].includes('`id`') && ttsHelp[0].includes('`ja`'))

// 5. Music: deteksi Artis - Judul & reply pilihan nomor tanpa prefix + skip-cooldown
assert.equal(hasExplicitArtistTitle('Dewa 19 - Kangen'), true)
assert.equal(hasExplicitArtistTitle('Tulus — Hati-Hati di Jalan'), true)
assert.equal(hasExplicitArtistTitle('kangen'), false)

const musicCalls = []
const mockMusicMap = new Map([
  [
    'music',
    {
      name: 'music',
      cooldown: 10,
      hasPending: (id, chat) => id === 'LIST_MSG_1' && chat === '628777@s.whatsapp.net',
      async run(ctx) {
        musicCalls.push({ args: ctx.args, quotedId: ctx.quoted?.key?.id || null })
        if (ctx.args[0] === 'kangen') return 'skip-cooldown'
      },
    },
  ],
])
const onMusicMsg = createHandler({
  commands: mockMusicMap,
  config: { prefixes: ['!', '.', '/'], ownerNumbers: [], readMessages: false },
  logger,
})
await onMusicMsg(sock, { type: 'notify', messages: [makeMsg('628777@s.whatsapp.net', '!music kangen')] })
await onMusicMsg(sock, {
  type: 'notify',
  messages: [
    {
      key: { remoteJid: '628777@s.whatsapp.net', fromMe: false, id: 'PICK_1' },
      message: {
        extendedTextMessage: {
          text: '2',
          contextInfo: { stanzaId: 'LIST_MSG_1', quotedMessage: { conversation: 'list' } },
        },
      },
    },
  ],
})
// Reply angka tanpa contextInfo valid tidak boleh memicu music
await onMusicMsg(sock, { type: 'notify', messages: [makeMsg('628777@s.whatsapp.net', '2')] })
assert.deepEqual(musicCalls, [
  { args: ['kangen'], quotedId: null },
  { args: ['2'], quotedId: 'LIST_MSG_1' },
])

// 6. Command grup tidak menargetkan bot (termasuk saat grup pakai JID @lid)
const groupMetaLid = {
  participants: [
    { id: '999000@lid', phoneNumber: '628000000000@s.whatsapp.net', admin: 'admin' },
    { id: '111222@lid', phoneNumber: '628111@s.whatsapp.net', admin: 'admin' },
    { id: '333444@lid', phoneNumber: '628333@s.whatsapp.net', admin: null },
  ],
}
const groupCtx = {
  botJid: '628000000000@s.whatsapp.net',
  botLid: '',
  sock: { user: { id: '628000000000:1@s.whatsapp.net' } },
  sender: '628111@s.whatsapp.net',
  groupMetadata: groupMetaLid,
  contextInfo: { mentionedJid: ['999000@lid', '111222@lid', '333444@lid'] },
}
assert.equal(isBotJid(groupCtx, '999000@lid'), true)
assert.equal(isBotJid(groupCtx, '333444@lid'), false)
assert.deepEqual(validTargets(groupCtx), ['333444@lid'])

let kicked = null
const kickCmd = realCommands.get('kick')
const groupReply = []
await kickCmd.run({
  ...groupCtx,
  prefix: '!',
  contextInfo: { mentionedJid: ['999000@lid'] },
  sock: {
    ...groupCtx.sock,
    groupParticipantsUpdate: async (_chat, targets) => {
      kicked = targets
    },
  },
  reply: async (text) => groupReply.push(text),
  logger,
})
assert.equal(kicked, null, 'kick terhadap bot tidak boleh mengeksekusi groupParticipantsUpdate')
assert.ok(groupReply.some((t) => t.includes('Tidak bisa menargetkan bot')))

// 7. Trivia: decode url3986, validasi pilihan, & reply huruf tanpa prefix
const round = buildTriviaRound({
  category: 'Science%3A%20Computers',
  difficulty: 'easy',
  question: 'What%20does%20CPU%20stand%20for%3F',
  correct_answer: 'Central%20Processing%20Unit',
  incorrect_answers: ['Central%20Process%20Unit', 'Computer%20Personal%20Unit', 'Central%20Processor%20Unit'],
})
assert.equal(round.question, 'What does CPU stand for?')
assert.equal(round.options.length, 4)
assert.equal(round.options[round.correctIndex], 'Central Processing Unit')
assert.equal(parseAnswerIndex('b', 4), 1)
assert.equal(parseAnswerIndex('4', 4), 3)
assert.equal(parseAnswerIndex('C', 2), -1)
assert.equal(parseAnswerIndex('chicken', ['Chicken', 'Duck', 'Cow', 'Pig']), 0)
assert.equal(parseAnswerIndex('  duck  ', ['Chicken', 'Duck', 'Cow', 'Pig']), 1)

const translatedRound = await translateTriviaRound(round, (text) => `id:${text}`)
assert.equal(translatedRound.category, 'id:Science: Computers')
assert.equal(translatedRound.difficulty, 'mudah')
assert.equal(translatedRound.question, 'id:What does CPU stand for?')
assert.equal(translatedRound.options[translatedRound.correctIndex], 'Central Processing Unit')

const boolRound = await translateTriviaRound(
  buildTriviaRound({
    category: 'General',
    difficulty: 'hard',
    question: 'Sky%20is%20blue',
    correct_answer: 'True',
    incorrect_answers: ['False'],
  }),
  () => Promise.reject(new Error('offline')),
)
assert.equal(boolRound.difficulty, 'sulit')
assert.equal(boolRound.question, 'Sky is blue')
assert.deepEqual([...boolRound.options].sort(), ['False', 'True'])

assert.equal(findCategory('games')?.id, 15)
assert.equal(findCategory('wibu')?.id, 31)
assert.equal(findCategory('a'), null)
assert.equal(CATEGORIES.length, 24)

const triviaCalls = []
const onTriviaMsg = createHandler({
  commands: new Map([
    [
      'trivia',
      {
        name: 'trivia',
        cooldown: 5,
        hasPending: (id, chat, text) =>
          chat === '628888@s.whatsapp.net' &&
          ((id === 'QUIZ_MSG_1' && /^[a-dA-D1-4]$/.test(text)) ||
            (id === 'PICK_MSG_1' && /^\d{1,2}$/.test(text))),
        async run(ctx) {
          triviaCalls.push({ args: ctx.args, quotedId: ctx.quoted?.key?.id || null })
        },
      },
    ],
  ]),
  config: { prefixes: ['!', '.', '/'], ownerNumbers: [], readMessages: false },
  logger,
})
await onTriviaMsg(sock, {
  type: 'notify',
  messages: [
    {
      key: { remoteJid: '628888@s.whatsapp.net', fromMe: false, id: 'ANS_1' },
      message: {
        extendedTextMessage: {
          text: 'b',
          contextInfo: { stanzaId: 'QUIZ_MSG_1', quotedMessage: { conversation: 'quiz' } },
        },
      },
    },
  ],
})
await onTriviaMsg(sock, {
  type: 'notify',
  messages: [
    {
      key: { remoteJid: '628888@s.whatsapp.net', fromMe: false, id: 'ANS_2' },
      message: {
        extendedTextMessage: {
          text: '15',
          contextInfo: { stanzaId: 'PICK_MSG_1', quotedMessage: { conversation: 'list' } },
        },
      },
    },
  ],
})
await onTriviaMsg(sock, { type: 'notify', messages: [makeMsg('628888@s.whatsapp.net', 'b')] })
assert.deepEqual(triviaCalls, [
  { args: ['b'], quotedId: 'QUIZ_MSG_1' },
  { args: ['15'], quotedId: 'PICK_MSG_1' },
])

// 8. Trivia sesi berkelanjutan: !trivia tanpa argumen -> pilihan, jawab benar -> auto lanjut, timeout -> auto stop
const tMsgs = []
const tChat = '628999@s.whatsapp.net'
const tSock = {
  sendMessage: async (chat, content) => {
    const id = `T_MSG_${tMsgs.length + 1}`
    tMsgs.push({ id, chat, text: content.text || '' })
    return { key: { id } }
  },
}
const makeTriviaCtx = (argsText = '') => ({
  sock: tSock,
  chat: tChat,
  sender: tChat,
  senderNumber: '628999',
  prefix: '!',
  argsText,
  quoted: null,
  reply: async (text) => tSock.sendMessage(tChat, { text }),
  react: async () => {},
  logger,
})

await triviaCmd.run(makeTriviaCtx(''))
assert.ok(tMsgs.at(-1).text.includes('PILIH KATEGORI TRIVIA'))

const session = await startTriviaSession(makeTriviaCtx('games'), 15, {
  timeoutMs: 60,
  translate: (t) => t,
  loadBatch: async () => [
    { category: 'Video Games', difficulty: 'easy', question: 'Q1', correct_answer: 'Ans1', incorrect_answers: ['X', 'Y', 'Z'] },
    { category: 'Video Games', difficulty: 'easy', question: 'Q1', correct_answer: 'Ans1', incorrect_answers: ['X', 'Y', 'Z'] },
    { category: 'Video Games', difficulty: 'easy', question: 'Q2', correct_answer: 'Ans2', incorrect_answers: ['X', 'Y', 'Z'] },
    { category: 'Video Games', difficulty: 'easy', question: 'Q3', correct_answer: 'Ans3', incorrect_answers: ['X', 'Y', 'Z'] },
  ],
})
assert.equal(session.roundNumber, 1)
assert.ok(tMsgs.at(-1).text.includes('KUIS TRIVIA #1'))

const rightLetter = ['A', 'B', 'C', 'D'][session.current.correctIndex]
await triviaCmd.run(makeTriviaCtx(rightLetter))
assert.equal(session.roundNumber, 2, 'Harus otomatis lanjut ke soal #2 setelah terjawab benar')
assert.ok(tMsgs.at(-1).text.includes('KUIS TRIVIA #2'))
assert.ok(tMsgs.at(-1).text.includes('Q2'), 'Soal duplikat Q1 harus dilewati dalam sesi yang sama')

// Jawab via reply teks jawaban langsung tanpa prefix lewat handler
const onRealTrivia = createHandler({
  commands: new Map([['trivia', triviaCmd]]),
  config: { prefixes: ['!'], ownerNumbers: [], readMessages: false },
  logger,
})
assert.equal(triviaCmd.hasPending(session.current.messageId, tChat, 'ans2'), true)
assert.equal(triviaCmd.hasPending(session.current.messageId, tChat, 'ngobrol biasa'), false)
await onRealTrivia(tSock, {
  type: 'notify',
  messages: [
    {
      key: { remoteJid: tChat, fromMe: false, id: 'ANS_TEXT_1' },
      message: {
        extendedTextMessage: {
          text: 'ans2',
          contextInfo: { stanzaId: session.current.messageId, quotedMessage: { conversation: 'quiz' } },
        },
      },
    },
  ],
})
assert.ok(tMsgs.some((m) => m.text.includes('Benar! Jawabannya') && m.text.includes('Ans2')))
assert.equal(session.roundNumber, 3)

await delay(90)
assert.ok(tMsgs.at(-1).text.includes('Sesi kuis dihentikan'), 'Harus otomatis stop saat tidak ada yang jawab')
assert.equal(triviaCmd.hasPending(session.current.messageId, tChat, 'A'), false)

// Jawab benar berbarengan tidak boleh skip 2 ronde sekaligus, dan reply soal lama tidak menjawab soal baru
const raceSession = await startTriviaSession(makeTriviaCtx('games'), 15, {
  timeoutMs: 200,
  translate: (t) => t,
  loadBatch: async () => [
    { category: 'Video Games', difficulty: 'easy', question: 'RQ1', correct_answer: 'SameAns', incorrect_answers: ['X', 'Y', 'Z'] },
    { category: 'Video Games', difficulty: 'easy', question: 'RQ2', correct_answer: 'SameAns', incorrect_answers: ['X', 'Y', 'Z'] },
    { category: 'Video Games', difficulty: 'easy', question: 'RQ3', correct_answer: 'OtherAns', incorrect_answers: ['X', 'Y', 'Z'] },
  ],
})
const r1MsgId = raceSession.current.messageId
const makeRaceCtx = (senderNumber, quotedId = null) => ({
  ...makeTriviaCtx('sameans'),
  sender: `${senderNumber}@s.whatsapp.net`,
  senderNumber,
  quoted: quotedId ? { key: { id: quotedId } } : null,
  react: async () => delay(10),
  reply: async (text) => {
    await delay(10)
    return tSock.sendMessage(tChat, { text })
  },
})
await Promise.all([triviaCmd.run(makeRaceCtx('628111', r1MsgId)), triviaCmd.run(makeRaceCtx('628222', r1MsgId))])
assert.equal(raceSession.roundNumber, 2, 'Jawaban benar bersamaan hanya boleh lanjut 1 soal (#2)')
await triviaCmd.run(makeRaceCtx('628333', r1MsgId))
assert.equal(raceSession.roundNumber, 2, 'Reply telat ke soal #1 tidak boleh menjawab soal #2')
await triviaCmd.run(makeTriviaCtx('stop'))

await triviaCmd.run(makeTriviaCtx('99'))
assert.ok(tMsgs.at(-1).text.includes('tidak ada'))

const realFetch = globalThis.fetch
let opentdbUrl = ''
let opentdbHits = 0
globalThis.fetch = async (url) => {
  const s = String(url)
  if (s.includes('opentdb.com')) {
    opentdbUrl = s
    opentdbHits += 1
    if (opentdbHits === 1) return new Response('Too Many Requests', { status: 429 })
    return new Response(
      JSON.stringify({
        response_code: 0,
        results: [
          {
            category: 'Video%20Games',
            difficulty: 'easy',
            question: 'Test%20Q',
            correct_answer: 'Yes',
            incorrect_answers: ['No', 'Maybe', 'Never'],
          },
        ],
      }),
      { status: 200 },
    )
  }
  return new Response(JSON.stringify([[['id']], null, 'en']), { status: 200 })
}
try {
  const retried = await fetchBatch(15, { rateLimitMs: 10 })
  assert.equal(retried.length, 1, 'HTTP 429 harus otomatis retry dan berhasil')
  assert.equal(opentdbHits, 2)
  await delay(15)

  await triviaCmd.run(makeTriviaCtx('2'))
  assert.ok(opentdbUrl.includes('category=15'), 'Nomor 2 harus memilih kategori Video Games (id 15)')
  assert.ok(tMsgs.at(-1).text.includes('KUIS TRIVIA #1'))
  await triviaCmd.run(makeTriviaCtx('stop'))
} finally {
  globalThis.fetch = realFetch
}

// 9. Tebak Bendera: ID/EN matching, toleransi typo, auto-lanjut, auto-stop, & reply tanpa prefix
const countries = buildCountryList({ jp: 'Japan', id: 'Indonesia', ir: 'Iran', au: 'Australia', us: 'United States', 'us-ca': 'California' })
assert.equal(countries.length, 5, 'Hanya kode negara 2-huruf yang valid')
const jp = countries.find((c) => c.code === 'jp')
const idCountry = countries.find((c) => c.code === 'id')
const ir = countries.find((c) => c.code === 'ir')
const au = countries.find((c) => c.code === 'au')
const us = countries.find((c) => c.code === 'us')
assert.equal(isCountryMatch('Jepang', jp), true)
assert.equal(isCountryMatch('japan', jp), true)
assert.equal(isCountryMatch('Jpeang', jp), true)
assert.equal(isCountryMatch('Jepng', jp), true)
assert.equal(isCountryMatch('Indoneisa', idCountry), true)
assert.equal(isCountryMatch('Amreika Serkat', us), true)
assert.equal(isCountryMatch('irak', ir), false, 'Nama pendek tidak boleh keliru ke negara lain')
assert.equal(isCountryMatch('austria', au), false, 'Austria tidak boleh cocok ke Australia')
assert.equal(isCountryMatch('korea', jp), false)

const gMsgs = []
const gChat = '628123@s.whatsapp.net'
const gSock = {
  sendMessage: async (chat, content) => {
    const id = `G_MSG_${gMsgs.length + 1}`
    gMsgs.push({ id, chat, text: content.text || content.caption || '', edit: content.edit || null })
    return { key: { id } }
  },
}
const onGamesMsg = createHandler({
  commands: new Map([
    ['bendera', benderaCmd],
    ['anime', animeCmd],
    ['blackjack', bjCmd],
  ]),
  config: { prefixes: ['!'], ownerNumbers: [], readMessages: false },
  logger,
})
const flagSession = await startFlagSession(
  { sock: gSock, chat: gChat, prefix: '!', logger },
  {
    timeoutMs: 60,
    loadCountries: async () => countries,
    loadImage: async () => Buffer.from('png'),
  },
)
assert.equal(flagSession.roundNumber, 1)
const flagAnswer = flagSession.current.idName
await onGamesMsg(gSock, {
  type: 'notify',
  messages: [
    {
      key: { remoteJid: gChat, fromMe: false, id: 'F_ANS' },
      message: {
        extendedTextMessage: {
          text: flagAnswer.toLowerCase(),
          contextInfo: { stanzaId: flagSession.current.messageId, quotedMessage: { conversation: 'flag' } },
        },
      },
    },
  ],
})
assert.equal(flagSession.roundNumber, 2, 'Bendera harus auto-lanjut ke ronde #2')
await delay(90)
assert.ok(gMsgs.at(-1).text.includes('Sesi tebak bendera dihentikan'))

// 10. Tebak Karakter Anime: matching nama/alternatif/token, hint, auto-lanjut, & auto-stop
const gojo = buildCharacterEntry({
  id: 127691,
  name: { full: 'Satoru Gojou', alternative: ['Satoru Gojo'] },
  image: { large: 'https://example.com/gojo.png' },
  media: { nodes: [{ title: { romaji: 'Jujutsu Kaisen' } }] },
})
assert.equal(isAnimeMatch('gojo', gojo), true)
assert.equal(isAnimeMatch('satoru gojou', gojo), true)
assert.equal(isAnimeMatch('luffy', gojo), false)

const animeSession = await startAnimeSession(
  { sock: gSock, chat: gChat, prefix: '!', logger },
  {
    timeoutMs: 60,
    loadPage: async () => [
      gojo,
      buildCharacterEntry({
        id: 40,
        name: { full: 'Monkey D. Luffy', alternative: ['Luffy'] },
        image: { large: 'https://example.com/luffy.png' },
        media: { nodes: [{ title: { romaji: 'One Piece' } }] },
      }),
    ],
    loadImage: async () => Buffer.from('png'),
  },
)
const firstCharAns = animeSession.current.id === 127691 ? 'gojo' : 'luffy'
await onGamesMsg(gSock, {
  type: 'notify',
  messages: [
    {
      key: { remoteJid: gChat, fromMe: false, id: 'A_ANS' },
      message: {
        extendedTextMessage: {
          text: firstCharAns,
          contextInfo: { stanzaId: animeSession.current.messageId, quotedMessage: { conversation: 'anime' } },
        },
      },
    },
  ],
})
assert.equal(animeSession.roundNumber, 2, 'Anime harus auto-lanjut ke ronde #2')
await delay(90)
assert.ok(gMsgs.at(-1).text.includes('Sesi tebak anime dihentikan'))

// 11. Blackjack: hitung Ace 11/1, hit, stand via reply tanpa prefix
assert.equal(handValue([{ value: 'ACE' }, { value: 'KING' }]), 21)
assert.equal(handValue([{ value: 'ACE' }, { value: '9' }, { value: '5' }]), 15)

const bjCards = [
  { value: '10', suit: 'SPADES' }, // player 1
  { value: '9', suit: 'HEARTS' }, // dealer 1
  { value: '6', suit: 'CLUBS' }, // player 2 (total 16)
  { value: '8', suit: 'DIAMONDS' }, // dealer 2 (total 17)
  { value: '4', suit: 'HEARTS' }, // player hit -> 20
]
const bjHand = await startBlackjackHand(
  {
    sock: gSock,
    chat: gChat,
    sender: gChat,
    senderNumber: '628123',
    prefix: '!',
    reply: async (text) => gSock.sendMessage(gChat, { text }),
    logger,
  },
  {
    createDeck: async () => 'deck123',
    drawCards: async (_id, count) => bjCards.splice(0, count),
  },
)
await onGamesMsg(gSock, {
  type: 'notify',
  messages: [
    {
      key: { remoteJid: gChat, fromMe: false, id: 'BJ_HIT' },
      message: {
        extendedTextMessage: {
          text: 'hit',
          contextInfo: { stanzaId: bjHand.messageId, quotedMessage: { conversation: 'bj' } },
        },
      },
    },
  ],
})
assert.equal(handValue(bjHand.player), 20)
assert.equal(gMsgs.at(-1).edit?.id, bjHand.messageId, 'Hit blackjack harus mengedit pesan awal')
await onGamesMsg(gSock, {
  type: 'notify',
  messages: [
    {
      key: { remoteJid: gChat, fromMe: false, id: 'BJ_STAND' },
      message: {
        extendedTextMessage: {
          text: 'stand',
          contextInfo: { stanzaId: bjHand.messageId, quotedMessage: { conversation: 'bj' } },
        },
      },
    },
  ],
})
assert.equal(gMsgs.at(-1).edit?.id, bjHand.messageId, 'Stand blackjack harus mengedit pesan awal')
assert.ok(gMsgs.at(-1).text.includes('Kamu menang! (20 vs 17)'))

// 12. Dalam 1 grup, tidak bisa main minigame lain saat ada minigame aktif
const grpA = '11111@g.us'
const grpB = '22222@g.us'
const grpSock = {
  user: { id: '628000000000:1@s.whatsapp.net' },
  groupMetadata: async () => ({ participants: [] }),
  sendMessage: async (chat, content) => {
    const id = `GRP_MSG_${gMsgs.length + 1}`
    gMsgs.push({ id, chat, text: content.text || content.caption || '' })
    return { key: { id } }
  },
}
const onGroupGames = createHandler({
  commands: new Map([
    ['tebakbendera', benderaCmd],
    ['bendera', benderaCmd],
    ['flag', benderaCmd],
    ['anime', animeCmd],
    ['trivia', triviaCmd],
    ['blackjack', bjCmd],
    ['bj', bjCmd],
    ['leaderboard', lbCmd],
    ['lb', lbCmd],
  ]),
  config: {
    prefixes: ['!'],
    ownerNumbers: [],
    readMessages: false,
    supabaseUrl: 'https://test.supabase.co',
    supabaseKey: 'test-key',
  },
  logger,
})
const makeGroupMsg = (chat, sender, text) => ({
  key: { remoteJid: chat, participant: sender, fromMe: false, id: Math.random().toString(36).slice(2) },
  message: { conversation: text },
})

await startFlagSession(
  { sock: grpSock, chat: grpA, prefix: '!', logger },
  {
    timeoutMs: 500,
    loadCountries: async () => countries,
    loadImage: async () => Buffer.from('png'),
  },
)

const beforeBlocked = gMsgs.length
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', '!anime')] })
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', '!trivia')] })
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', '!bj')] })
assert.equal(animeCmd.isActive(grpA), false)
assert.equal(triviaCmd.isActive(grpA), false)
assert.equal(bjCmd.isActive(grpA), false)
assert.equal(
  gMsgs.slice(beforeBlocked).filter((m) => m.chat === grpA && m.text.includes('bendera')).length,
  3,
  'Semua minigame lain di grup yang sama harus diblokir saat bendera aktif',
)

// Grup lain tetap bisa main
await startAnimeSession(
  { sock: grpSock, chat: grpB, prefix: '!', logger },
  {
    timeoutMs: 500,
    loadPage: async () => [gojo],
    loadImage: async () => Buffer.from('png'),
  },
)
assert.equal(animeCmd.isActive(grpB), true)
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpB, '628222@s.whatsapp.net', '!anime stop')] })
assert.equal(animeCmd.isActive(grpB), false)

// Stop bendera di grpA -> game lain (blackjack) kembali bisa dimulai, lalu memblokir trivia
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', '!tebakbendera stop')] })
assert.equal(benderaCmd.isActive(grpA), false)

await startBlackjackHand(
  {
    sock: grpSock,
    chat: grpA,
    sender: '628111@s.whatsapp.net',
    senderNumber: '628111',
    prefix: '!',
    reply: async (text) => grpSock.sendMessage(grpA, { text }),
    logger,
  },
  {
    createDeck: async () => 'deck_grp',
    drawCards: async () => [
      { value: '10', suit: 'SPADES' },
      { value: '9', suit: 'HEARTS' },
      { value: '6', suit: 'CLUBS' },
      { value: '8', suit: 'DIAMONDS' },
    ],
  },
)
assert.equal(bjCmd.isActive(grpA), true)
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628222@s.whatsapp.net', '!trivia 2')] })
assert.equal(triviaCmd.isActive(grpA), false)
assert.ok(gMsgs.at(-1).text.includes('blackjack'))
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', '!bj stop')] })
assert.equal(bjCmd.isActive(grpA), false)

// 13. Leaderboard: simpan & ambil skor dari Supabase, tetap bisa dicek saat game lain aktif
const sbRows = new Map()
const sbConfig = { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' }
const prevFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  const s = String(url)
  if (s.includes('/rest/v1/rpc/add_leaderboard_score')) {
    assert.equal(init.headers.apikey, 'test-key')
    const p = JSON.parse(init.body)
    const key = `${p.p_chat}:${p.p_player_id}`
    const row = sbRows.get(key) || { chat: p.p_chat, player_id: p.p_player_id, jid: '', name: '', total: 0, games: {} }
    row.jid = p.p_jid || row.jid
    row.name = p.p_name || row.name
    row.total += p.p_points
    row.games[p.p_game] = (row.games[p.p_game] || 0) + p.p_points
    sbRows.set(key, row)
    return new Response(JSON.stringify(row.total), { status: 200 })
  }
  if (s.includes('/rest/v1/leaderboard?')) {
    const chatParam = new URL(s).searchParams.get('chat')?.replace(/^eq\./, '')
    const list = [...sbRows.values()].filter((r) => r.chat === chatParam)
    return new Response(JSON.stringify(list), { status: 200 })
  }
  return new Response('Not found', { status: 404 })
}
try {
  await addScore({ chat: grpA, sender: '628111@s.whatsapp.net', senderNumber: '628111', msg: { pushName: 'Budi' }, config: sbConfig }, 'trivia', 3)
  await addScore({ chat: grpA, sender: '628222@s.whatsapp.net', senderNumber: '628222', msg: { pushName: 'Siti' }, config: sbConfig }, 'tebakbendera', 2)
  await addScore({ chat: grpA, sender: '628222@s.whatsapp.net', senderNumber: '628222', msg: { pushName: 'Siti' }, config: sbConfig }, 'anime', 2)
  const grpARank = await getRanking(grpA, null, { config: sbConfig })
  assert.equal(grpARank[0].id, '628222')
  assert.equal(grpARank[0].score, 4)
  assert.equal(grpARank[1].id, '628111')
  assert.equal(grpARank[1].score, 3)

  await startFlagSession(
    { sock: grpSock, chat: grpA, prefix: '!', logger },
    { timeoutMs: 500, loadCountries: async () => countries, loadImage: async () => Buffer.from('png') },
  )
  await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', '!lb')] })
  assert.ok(gMsgs.at(-1).text.includes('LEADERBOARD'), '!lb harus tetap bisa dipakai saat game aktif')
  assert.ok(gMsgs.at(-1).text.includes('🥇 @628222 — *4* poin'))
  await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', '!lb trivia')] })
  assert.ok(gMsgs.at(-1).text.includes('LEADERBOARD TRIVIA'))
  assert.ok(gMsgs.at(-1).text.includes('🥇 @628111 — *3* poin'))
  await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', '!tebakbendera stop')] })
} finally {
  globalThis.fetch = prevFetch
}

// 14. Jawaban salah di trivia, tebakbendera, dan anime hanya memberi reaction ❌ tanpa reply teks
const rReacts = []
const rTexts = []
const rSock = {
  sendMessage: async (_chat, content) => {
    if (content.react) rReacts.push(content.react.text)
    else rTexts.push(content.text || content.caption || '')
    return { key: { id: `R_${rTexts.length}` } }
  },
}
const rReply = async (text) => rSock.sendMessage(grpA, { text })
const rReact = async (emoji) => rSock.sendMessage(grpA, { react: { text: emoji } })

await startTriviaSession(
  { sock: rSock, chat: grpA, prefix: '!', logger },
  15,
  {
    timeoutMs: 500,
    translate: (t) => t,
    loadBatch: async () => [
      { category: 'G', difficulty: 'easy', question: 'Q?', correct_answer: 'Right', incorrect_answers: ['Wrong1', 'Wrong2', 'Wrong3'] },
    ],
  },
)
const beforeTriviaWrong = rTexts.length
await triviaCmd.run({
  sock: rSock,
  chat: grpA,
  sender: '628555@s.whatsapp.net',
  senderNumber: '628555',
  prefix: '!',
  argsText: 'Wrong1',
  quoted: null,
  reply: rReply,
  react: rReact,
  logger,
})
assert.equal(rTexts.length, beforeTriviaWrong, 'Trivia salah tidak boleh reply teks')
assert.equal(rReacts.at(-1), '❌')
await triviaCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'stop', reply: rReply, react: rReact, logger })

await startFlagSession(
  { sock: rSock, chat: grpA, prefix: '!', logger },
  { timeoutMs: 500, loadCountries: async () => countries, loadImage: async () => Buffer.from('png') },
)
const beforeFlagWrong = rTexts.length
await benderaCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'Atlantis', reply: rReply, react: rReact, logger })
assert.equal(rTexts.length, beforeFlagWrong, 'Tebak bendera salah tidak boleh reply teks')
assert.equal(rReacts.at(-1), '❌')
await benderaCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'stop', reply: rReply, react: rReact, logger })

await startAnimeSession(
  { sock: rSock, chat: grpA, prefix: '!', logger },
  { timeoutMs: 500, loadPage: async () => [gojo], loadImage: async () => Buffer.from('png') },
)
const beforeAnimeWrong = rTexts.length
await animeCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'Naruto', config: { aiApiUrl: '' }, reply: rReply, react: rReact, logger })
assert.equal(rTexts.length, beforeAnimeWrong, 'Tebak anime salah tidak boleh reply teks')
assert.equal(rReacts.at(-1), '❌')
await animeCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'stop', reply: rReply, react: rReact, logger })

// 15. Sesi tidak tertimpa saat startup async & skip punya cooldown 5 detik (react ❌)
let bjDeckCalls = 0
const slowBjStart = startBlackjackHand(
  {
    sock: grpSock,
    chat: grpA,
    sender: '628777@s.whatsapp.net',
    senderNumber: '628777',
    prefix: '!',
    reply: async (text) => grpSock.sendMessage(grpA, { text }),
    logger,
  },
  {
    createDeck: async () => {
      bjDeckCalls += 1
      await delay(30)
      return 'deck_slow'
    },
    drawCards: async () => [
      { value: '10', suit: 'SPADES' },
      { value: '9', suit: 'HEARTS' },
      { value: '6', suit: 'CLUBS' },
      { value: '8', suit: 'DIAMONDS' },
    ],
  },
)
await assert.rejects(
  startBlackjackHand({
    sock: grpSock,
    chat: grpA,
    sender: '628777@s.whatsapp.net',
    senderNumber: '628777',
    prefix: '!',
    reply: async (text) => grpSock.sendMessage(grpA, { text }),
    logger,
  }),
  /SESSION_ACTIVE/,
)
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628888@s.whatsapp.net', '!trivia')] })
assert.equal(triviaCmd.isActive(grpA), false, 'Game lain tidak boleh mulai saat blackjack masih dealing')
await slowBjStart
assert.equal(bjDeckCalls, 1)
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628777@s.whatsapp.net', '!bj stop')] })

// Skip cooldown 5 detik langsung react ❌ (trivia, tebakbendera, anime)
const sTrivia = await startTriviaSession(
  { sock: rSock, chat: grpA, prefix: '!', logger },
  15,
  {
    timeoutMs: 500,
    translate: (t) => t,
    loadBatch: async () => [
      { category: 'G', difficulty: 'easy', question: 'SQ1', correct_answer: 'A1', incorrect_answers: ['X', 'Y', 'Z'] },
      { category: 'G', difficulty: 'easy', question: 'SQ2', correct_answer: 'A2', incorrect_answers: ['X', 'Y', 'Z'] },
      { category: 'G', difficulty: 'easy', question: 'SQ3', correct_answer: 'A3', incorrect_answers: ['X', 'Y', 'Z'] },
    ],
  },
)
await triviaCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'skip', reply: rReply, react: rReact, logger })
assert.equal(sTrivia.roundNumber, 2)
const tSkipReacts = rReacts.length
const tSkipTexts = rTexts.length
await triviaCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'skip', reply: rReply, react: rReact, logger })
assert.equal(sTrivia.roundNumber, 2, 'Skip dalam 5 detik tidak boleh lanjut soal')
assert.equal(rReacts.length, tSkipReacts + 1)
assert.equal(rReacts.at(-1), '❌')
assert.equal(rTexts.length, tSkipTexts, 'Skip dalam cooldown tidak boleh kirim pesan teks')
await triviaCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'stop', reply: rReply, react: rReact, logger })

const sFlag = await startFlagSession(
  { sock: rSock, chat: grpA, prefix: '!', logger },
  { timeoutMs: 500, loadCountries: async () => countries, loadImage: async () => Buffer.from('png') },
)
await benderaCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'skip', reply: rReply, react: rReact, logger })
assert.equal(sFlag.roundNumber, 2)
const fSkipReacts = rReacts.length
const fSkipTexts = rTexts.length
await benderaCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'skip', reply: rReply, react: rReact, logger })
assert.equal(sFlag.roundNumber, 2)
assert.equal(rReacts.length, fSkipReacts + 1)
assert.equal(rReacts.at(-1), '❌')
assert.equal(rTexts.length, fSkipTexts)
await benderaCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'stop', reply: rReply, react: rReact, logger })

const sAnime = await startAnimeSession(
  { sock: rSock, chat: grpA, prefix: '!', logger },
  {
    timeoutMs: 500,
    loadPage: async () => [
      gojo,
      buildCharacterEntry({
        id: 40,
        name: { full: 'Monkey D. Luffy', alternative: ['Luffy'] },
        image: { large: 'https://example.com/luffy.png' },
        media: { nodes: [{ title: { romaji: 'One Piece' } }] },
      }),
    ],
    loadImage: async () => Buffer.from('png'),
  },
)
await animeCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'skip', reply: rReply, react: rReact, logger })
assert.equal(sAnime.roundNumber, 2)
const aSkipReacts = rReacts.length
const aSkipTexts = rTexts.length
await animeCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'skip', reply: rReply, react: rReact, logger })
assert.equal(sAnime.roundNumber, 2)
assert.equal(rReacts.length, aSkipReacts + 1)
assert.equal(rReacts.at(-1), '❌')
assert.equal(rTexts.length, aSkipTexts)
await animeCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'stop', reply: rReply, react: rReact, logger })

// 16. Hint huruf depan & paling belakang (anime karakter, anime judul, tebakbendera) + mode !anime judul
assert.equal(maskHint('Satoru Gojou'), 'S_____ ____u')
assert.equal(maskHint('Jepang'), 'J____g')
assert.equal(maskHint('Amerika Serikat'), 'A______ ______t')
assert.equal(maskHint('Ai'), 'A_')
assert.equal(maskHint('L'), '_')

const aotTitle = buildTitleEntry({
  id: 16498,
  title: { romaji: 'Shingeki no Kyojin', english: 'Attack on Titan' },
  synonyms: ['AoT', 'SnK'],
  genres: ['Action', 'Drama', 'Fantasy'],
  seasonYear: 2013,
  coverImage: { extraLarge: 'https://example.com/aot.png' },
})
const knyTitle = buildTitleEntry({
  id: 101922,
  title: { romaji: 'Kimetsu no Yaiba', english: 'Demon Slayer: Kimetsu no Yaiba' },
  synonyms: ['KnY'],
  genres: ['Action', 'Supernatural'],
  seasonYear: 2019,
  coverImage: { extraLarge: 'https://example.com/kny.png' },
})
assert.equal(isAnimeMatch('attack on titan', aotTitle), true)
assert.equal(isAnimeMatch('shingeki no kyojin', aotTitle), true)
assert.equal(isAnimeMatch('aot', aotTitle), true)
assert.equal(isAnimeMatch('demon slayer', knyTitle), true)
assert.equal(isAnimeMatch('naruto', knyTitle), false)

// !anime judul & !anime karakter via command run + hint
const sFlagHint = await startFlagSession(
  { sock: rSock, chat: grpA, prefix: '!', logger },
  { timeoutMs: 500, loadCountries: async () => [jp], loadImage: async () => Buffer.from('png') },
)
assert.equal(sFlagHint.current.idName, 'Jepang')
await benderaCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'hint', reply: rReply, react: rReact, logger })
assert.ok(rTexts.at(-1).includes('`J____g`'), 'Hint bendera harus menampilkan huruf depan dan paling belakang')
await benderaCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'stop', reply: rReply, react: rReact, logger })

const sAnimeCharHint = await startAnimeSession(
  { sock: rSock, chat: grpA, prefix: '!', logger },
  { timeoutMs: 500, loadPage: async () => [gojo], loadImage: async () => Buffer.from('png') },
)
await animeCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'hint', reply: rReply, react: rReact, logger })
assert.ok(rTexts.at(-1).includes('`S_____ ____u`'), 'Hint anime karakter harus huruf depan dan paling belakang')
assert.equal(sAnimeCharHint.mode, 'karakter')
await animeCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'stop', reply: rReply, react: rReact, logger })

const sAnimeTitle = await startAnimeSession(
  { sock: rSock, chat: grpA, prefix: '!', logger },
  { mode: 'judul', timeoutMs: 500, loadPage: async () => [aotTitle, knyTitle], loadImage: async () => Buffer.from('png') },
)
assert.equal(sAnimeTitle.mode, 'judul')
assert.ok(rTexts.at(-1).includes('TEBAK JUDUL ANIME #1'))
const expectedMask = maskHint(sAnimeTitle.current.mainTitle)
await animeCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'hint', reply: rReply, react: rReact, logger })
assert.ok(rTexts.at(-1).includes(`\`${expectedMask}\``), 'Hint judul anime harus huruf depan dan paling belakang')
const titleGuess = sAnimeTitle.current.id === 16498 ? 'attack on titan' : 'demon slayer'
await animeCmd.run({
  sock: rSock,
  chat: grpA,
  sender: '628111@s.whatsapp.net',
  senderNumber: '628111',
  prefix: '!',
  argsText: titleGuess,
  reply: rReply,
  react: rReact,
  logger,
})
assert.equal(sAnimeTitle.roundNumber, 2, 'Tebak judul anime harus auto-lanjut ke ronde #2')
await animeCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'stop', reply: rReply, react: rReact, logger })

// Validasi argumen tidak dikenal saat sesi belum aktif
await animeCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'ngasal', reply: rReply, react: rReact, logger })
assert.ok(rTexts.at(-1).includes('!anime karakter') && rTexts.at(-1).includes('!anime judul'))

// 17. Toleransi spasi & typo karakter anime via 9router (bot-tools)
assert.equal(isAnimeMatch('satorugojou', gojo), true)
assert.equal(isAnimeMatch('satoru goj', gojo), false)

let aiEndpoint = ''
let aiModelUsed = ''
let aiAuth = ''
globalThis.fetch = async (url, init) => {
  if (String(url).includes('192.168.1.254:20128/v1/chat/completions')) {
    aiEndpoint = String(url)
    const body = JSON.parse(init.body)
    aiModelUsed = body.model
    aiAuth = init.headers.Authorization
    const isTypoGojo = body.messages[1].content.includes('satoru goj')
    return new Response(JSON.stringify({ choices: [{ message: { content: isTypoGojo ? 'YES' : 'NO' } }] }), { status: 200 })
  }
  return new Response('Not found', { status: 404 })
}
try {
  const aiCtx = { config: { aiApiUrl: 'http://192.168.1.254:20128/v1', aiApiKey: 'nr-key', aiModel: 'bot-tools' }, logger }
  assert.equal(await verifyAnimeWithAI('satoru goj', gojo, 'karakter', aiCtx), true)
  assert.equal(await verifyAnimeWithAI('naruto', gojo, 'karakter', aiCtx), false)
  assert.equal(aiEndpoint, 'http://192.168.1.254:20128/v1/chat/completions')
  assert.equal(aiModelUsed, 'bot-tools')
  assert.equal(aiAuth, 'Bearer nr-key')

  const noKeyCtx = { config: { aiApiUrl: 'http://192.168.1.254:20128/v1/', aiApiKey: '', aiModel: 'bot-tools' }, logger }
  assert.equal(await verifyAnimeWithAI('satoru goj', gojo, 'karakter', noKeyCtx), true)
  assert.equal(aiAuth, undefined)

  const sAi = await startAnimeSession(
    { sock: rSock, chat: grpA, prefix: '!', logger },
    {
      timeoutMs: 500,
      loadPage: async () => [
        gojo,
        buildCharacterEntry({
          id: 40,
          name: { full: 'Monkey D. Luffy', alternative: ['Luffy'] },
          image: { large: 'https://example.com/luffy.png' },
          media: { nodes: [{ title: { romaji: 'One Piece' } }] },
        }),
      ],
      loadImage: async () => Buffer.from('png'),
    },
  )
  const typoGuess = sAi.current.id === 127691 ? 'satoru goj' : 'lufy'
  if (sAi.current.id !== 127691) {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: 'YES' } }] }), { status: 200 })
  }
  await animeCmd.run({
    sock: rSock,
    chat: grpA,
    sender: '628111@s.whatsapp.net',
    senderNumber: '628111',
    prefix: '!',
    argsText: typoGuess,
    config: aiCtx.config,
    reply: rReply,
    react: rReact,
    logger,
  })
  assert.equal(sAi.roundNumber, 2, 'Jawaban typo sedikit harus diterima oleh AI judge dan lanjut ronde #2')
  await animeCmd.run({ sock: rSock, chat: grpA, prefix: '!', argsText: 'stop', reply: rReply, react: rReact, logger })
} finally {
  globalThis.fetch = realFetch
}

// 18. Trivia translate selektif via AI (nama benda/fitur tetap asli) + fallback
const aiTriviaRound = buildTriviaRound({
  category: 'Science%3A%20Computers',
  difficulty: 'medium',
  question: 'Which%20feature%20allows%20Minecraft%20players%20to%20build%20circuits%3F',
  correct_answer: 'Redstone',
  incorrect_answers: ['Blue%20crystal', 'Command%20Block', 'Gold%20wire'],
})
globalThis.fetch = async (url) => {
  if (String(url).includes('192.168.1.254:20128/v1/chat/completions')) {
    const mappedOptions = aiTriviaRound.options.map((opt) =>
      opt === 'Blue crystal' ? 'Kristal biru' : opt === 'Gold wire' ? 'Kabel emas' : opt,
    )
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                category: 'Sains: Komputer',
                question: 'Fitur apa yang memungkinkan pemain Minecraft membuat sirkuit?',
                options: mappedOptions,
              }),
            },
          },
        ],
      }),
      { status: 200 },
    )
  }
  return new Response(JSON.stringify([[['Terjemahan']], null, 'en']), { status: 200 })
}
try {
  const aiCtx = { config: { aiApiUrl: 'http://192.168.1.254:20128/v1', aiApiKey: 'nr-key', aiModel: 'bot-tools' }, logger }
  const translated = await translateTriviaRound(aiTriviaRound, aiCtx)
  assert.equal(translated.category, 'Sains: Komputer')
  assert.equal(translated.difficulty, 'sedang')
  assert.equal(translated.question, 'Fitur apa yang memungkinkan pemain Minecraft membuat sirkuit?')
  assert.equal(translated.options[translated.correctIndex], 'Redstone', 'Nama benda/fitur Redstone tidak boleh diterjemahkan')
  assert.ok(translated.options.includes('Command Block'), 'Nama fitur Command Block harus tetap asli')
  assert.ok(translated.options.includes('Kristal biru'), 'Jawaban umum harus ikut diterjemahkan')

  globalThis.fetch = async (url) => {
    if (String(url).includes('192.168.1.254:20128/v1/chat/completions')) return new Response('err', { status: 500 })
    return new Response(JSON.stringify([[['Langit biru?']], null, 'en']), { status: 200 })
  }
  const fallbackBool = await translateTriviaRound(
    buildTriviaRound({
      category: 'General',
      difficulty: 'easy',
      question: 'Sky%20is%20blue%3F',
      correct_answer: 'True',
      incorrect_answers: ['False'],
    }),
    aiCtx,
  )
  assert.equal(fallbackBool.question, 'Langit biru?')
  assert.deepEqual([...fallbackBool.options].sort(), ['Benar', 'Salah'])
} finally {
  globalThis.fetch = realFetch
}

// 19. Reply langsung "skip" & "stop" pada soal trivia tanpa prefix
const sReplySkip = await startTriviaSession(makeTriviaCtx('games'), 15, {
  timeoutMs: 500,
  translate: (t) => t,
  loadBatch: async () => [
    { category: 'G', difficulty: 'easy', question: 'Q1', correct_answer: 'A1', incorrect_answers: ['X', 'Y', 'Z'] },
    { category: 'G', difficulty: 'easy', question: 'Q2', correct_answer: 'A2', incorrect_answers: ['X', 'Y', 'Z'] },
  ],
})
await onRealTrivia(tSock, {
  type: 'notify',
  messages: [
    {
      key: { remoteJid: tChat, fromMe: false, id: 'TR_REPLY_SKIP' },
      message: {
        extendedTextMessage: {
          text: 'skip',
          contextInfo: { stanzaId: sReplySkip.current.messageId, quotedMessage: { conversation: 'quiz' } },
        },
      },
    },
  ],
})
assert.equal(sReplySkip.roundNumber, 2, 'Reply "skip" tanpa prefix harus langsung melewati soal')
await onRealTrivia(tSock, {
  type: 'notify',
  messages: [
    {
      key: { remoteJid: tChat, fromMe: false, id: 'TR_REPLY_STOP' },
      message: {
        extendedTextMessage: {
          text: 'stop',
          contextInfo: { stanzaId: sReplySkip.current.messageId, quotedMessage: { conversation: 'quiz' } },
        },
      },
    },
  ],
})
assert.equal(triviaCmd.isActive(tChat), false, 'Reply "stop" tanpa prefix harus menghentikan sesi')

// 20. skip/stop/hint tanpa perlu reply dan tanpa prefix di semua minigame
const sNoReplyTrivia = await startTriviaSession(makeTriviaCtx('games'), 15, {
  timeoutMs: 500,
  translate: (t) => t,
  loadBatch: async () => [
    { category: 'G', difficulty: 'easy', question: 'Q1', correct_answer: 'A1', incorrect_answers: ['X', 'Y', 'Z'] },
    { category: 'G', difficulty: 'easy', question: 'Q2', correct_answer: 'A2', incorrect_answers: ['X', 'Y', 'Z'] },
  ],
})
const beforeHintTrivia = tMsgs.length
await onRealTrivia(tSock, { type: 'notify', messages: [makeMsg(tChat, 'hint')] })
assert.equal(tMsgs.length, beforeHintTrivia, 'Trivia tidak punya hint sehingga "hint" tanpa reply tidak boleh memicu apa pun')
await onRealTrivia(tSock, { type: 'notify', messages: [makeMsg(tChat, 'skip')] })
assert.equal(sNoReplyTrivia.roundNumber, 2, '"skip" tanpa reply & tanpa prefix harus melewati soal trivia')
await onRealTrivia(tSock, { type: 'notify', messages: [makeMsg(tChat, 'stop')] })
assert.equal(triviaCmd.isActive(tChat), false, '"stop" tanpa reply & tanpa prefix harus menghentikan trivia')

// Tebak bendera: hint, skip, stop tanpa reply
const sNoReplyFlag = await startFlagSession(
  { sock: grpSock, chat: grpA, prefix: '!', logger },
  { timeoutMs: 500, loadCountries: async () => [jp, idCountry], loadImage: async () => Buffer.from('png') },
)
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', 'hint')] })
assert.ok(gMsgs.at(-1).text.includes('Hint #1'), '"hint" tanpa reply harus menampilkan hint bendera')
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', 'skip')] })
assert.equal(sNoReplyFlag.roundNumber, 2, '"skip" tanpa reply harus lanjut bendera #2')
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', 'stop')] })
assert.equal(benderaCmd.isActive(grpA), false, '"stop" tanpa reply harus menghentikan bendera')

// Tebak anime: hint, skip, stop tanpa reply
const sNoReplyAnime = await startAnimeSession(
  { sock: grpSock, chat: grpA, prefix: '!', logger },
  {
    timeoutMs: 500,
    loadPage: async () => [
      gojo,
      buildCharacterEntry({
        id: 40,
        name: { full: 'Monkey D. Luffy', alternative: ['Luffy'] },
        image: { large: 'https://example.com/luffy.png' },
        media: { nodes: [{ title: { romaji: 'One Piece' } }] },
      }),
    ],
    loadImage: async () => Buffer.from('png'),
  },
)
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', 'hint')] })
assert.ok(gMsgs.at(-1).text.includes('Hint #1'), '"hint" tanpa reply harus menampilkan hint anime')
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', 'skip')] })
assert.equal(sNoReplyAnime.roundNumber, 2, '"skip" tanpa reply harus lanjut anime #2')
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', 'stop')] })
assert.equal(animeCmd.isActive(grpA), false, '"stop" tanpa reply harus menghentikan anime')

// Blackjack: stop tanpa reply hanya menghentikan pemain yang sedang main
await startBlackjackHand(
  {
    sock: grpSock,
    chat: grpA,
    sender: '628111@s.whatsapp.net',
    senderNumber: '628111',
    prefix: '!',
    reply: async (text) => grpSock.sendMessage(grpA, { text }),
    logger,
  },
  {
    createDeck: async () => 'deck_noreply',
    drawCards: async () => [
      { value: '10', suit: 'SPADES' },
      { value: '9', suit: 'HEARTS' },
      { value: '6', suit: 'CLUBS' },
      { value: '8', suit: 'DIAMONDS' },
    ],
  },
)
const beforeOtherStop = gMsgs.length
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628999@s.whatsapp.net', 'stop')] })
assert.equal(gMsgs.length, beforeOtherStop, '"stop" dari user lain tidak boleh memicu blackjack')
assert.equal(bjCmd.isActive(grpA), true)
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', 'stop')] })
assert.equal(bjCmd.isActive(grpA), false, '"stop" tanpa reply dari pemain harus menghentikan blackjack')

// 21. Math Blitz: generator soal, parse angka, reply jawaban, skip/stop tanpa reply, & blokir game lain
for (const lvl of ['mudah', 'sedang', 'sulit']) {
  const q = generateMathQuestion(lvl)
  assert.equal(q.level, lvl)
  assert.ok(Number.isInteger(q.answer))
  assert.ok(q.points >= 1 && q.points <= 3)
}
assert.equal(parseMathAnswer(' 42 '), 42)
assert.equal(parseMathAnswer('-15'), -15)
assert.equal(parseMathAnswer('12abc'), null)

const mathHandler = createHandler({
  commands: new Map([
    ['math', mathCmd],
    ['mtk', mathCmd],
    ['trivia', triviaCmd],
  ]),
  config: { prefixes: ['!'], ownerNumbers: [], readMessages: false },
  logger,
})
const mathSeq = [
  { level: 'mudah', label: 'Mudah', points: 1, expression: '12 + 8', answer: 20 },
  { level: 'sedang', label: 'Sedang', points: 2, expression: '9 × 7', answer: 63 },
  { level: 'sulit', label: 'Sulit', points: 3, expression: '10² - 15', answer: 85 },
]
const sMath = await startMathSession(
  { sock: rSock, chat: grpA, prefix: '!', logger },
  { timeoutMs: 500, nextQuestion: () => mathSeq.shift() },
)
assert.equal(sMath.roundNumber, 1)
assert.ok(rTexts.at(-1).includes('12 + 8 = ?'))

// Blokir game lain saat math aktif di grup
await mathHandler(rSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', '!trivia')] })
assert.equal(triviaCmd.isActive(grpA), false)

// Jawaban salah reply ke soal -> react ❌ tanpa teks
const beforeMathWrong = rTexts.length
await mathHandler(rSock, {
  type: 'notify',
  messages: [
    {
      key: { remoteJid: grpA, participant: '628111@s.whatsapp.net', fromMe: false, id: 'M_WRONG' },
      message: {
        extendedTextMessage: {
          text: '99',
          contextInfo: { stanzaId: sMath.current.messageId, quotedMessage: { conversation: 'math' } },
        },
      },
    },
  ],
})
assert.equal(rTexts.length, beforeMathWrong)
assert.equal(rReacts.at(-1), '❌')

// Jawaban benar reply tanpa prefix -> auto lanjut ke #2
await mathHandler(rSock, {
  type: 'notify',
  messages: [
    {
      key: { remoteJid: grpA, participant: '628111@s.whatsapp.net', fromMe: false, id: 'M_RIGHT' },
      message: {
        extendedTextMessage: {
          text: '20',
          contextInfo: { stanzaId: sMath.current.messageId, quotedMessage: { conversation: 'math' } },
        },
      },
    },
  ],
})
assert.equal(sMath.roundNumber, 2)
assert.ok(rTexts.at(-1).includes('9 × 7 = ?'))

// skip & stop tanpa reply
await mathHandler(rSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', 'skip')] })
assert.equal(sMath.roundNumber, 3)
await mathHandler(rSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', 'stop')] })
assert.equal(mathCmd.isActive(grpA), false)

// 22. Economy: Rupiah, daily reset 12:00 WIB, work cooldown 2 jam, coinflip (cf), & blackjack bet
assert.equal(formatRupiah(25000), 'Rp25.000')
assert.equal(parseBet('5000'), 5000)
assert.equal(parseBet('10.000'), 10000)
assert.equal(parseBet('5k'), 5000)
assert.equal(parseBet('1.5rb'), 1500)
assert.equal(parseBet('2jt'), 2000000)
assert.equal(parseBet('all', 12500), 12500)
assert.equal(parseBet('half', 12501), 6250)
assert.equal(parseBet('0'), null)
assert.equal(parseBet('-500'), null)
assert.equal(parseBet('abc'), null)

// Reset 12:00 WIB (= 05:00 UTC)
const beforeNoonWib = Date.parse('2026-11-29T04:59:59.000Z') // 11:59:59 WIB
const atNoonWib = Date.parse('2026-11-29T05:00:00.000Z') // 12:00:00 WIB
const nextMorningWib = Date.parse('2026-11-30T04:59:59.000Z') // 11:59:59 WIB esoknya
assert.notEqual(getDailyPeriod(beforeNoonWib), getDailyPeriod(atNoonWib), '11:59 WIB dan 12:00 WIB harus beda periode daily')
assert.equal(getDailyPeriod(atNoonWib), getDailyPeriod(nextMorningWib), '12:00 WIB hari ini s/d 11:59 WIB besok satu periode')
assert.equal(getNextDailyResetMs(beforeNoonWib), atNoonWib)
assert.equal(getNextDailyResetMs(atNoonWib), Date.parse('2026-11-30T05:00:00.000Z'))

assert.deepEqual(parseCoinflipArgs(['5k', 'h']), { side: 'head', betToken: '5k' })
assert.deepEqual(parseCoinflipArgs(['tail', 'all']), { side: 'tail', betToken: 'all' })
assert.equal(parseCoinflipArgs(['5k']), null)

const econDb = new Map()
let simNowMs = Date.parse('2026-11-29T04:50:00.000Z') // 11:50 WIB
const econMsgs = []
const econSock = {
  user: { id: '628000000000:1@s.whatsapp.net' },
  sendMessage: async (chat, content) => {
    const id = `EC_${econMsgs.length + 1}`
    econMsgs.push({ id, chat, text: content.text || '', edit: content.edit || null })
    return { key: { id } }
  },
}
const econHandler = createHandler({
  commands: new Map([
    ['balance', balanceCmd],
    ['bal', balanceCmd],
    ['cash', balanceCmd],
    ['daily', dailyCmd],
    ['work', workCmd],
    ['coinflip', coinflipCmd],
    ['cf', coinflipCmd],
    ['transfer', transferCmd],
    ['tf', transferCmd],
    ['leaderboard', lbCmd],
    ['lb', lbCmd],
    ['top', lbCmd],
    ['rank', lbCmd],
  ]),
  config: {
    prefixes: ['!'],
    ownerNumbers: ['628999000'],
    readMessages: false,
    supabaseUrl: 'https://test.supabase.co',
    supabaseKey: 'test-key',
  },
  logger,
})

const prevFetchEcon = globalThis.fetch
globalThis.fetch = async (url, init) => {
  const s = String(url)
  if (s.includes('/rest/v1/economy?')) {
    const parsedUrl = new URL(s)
    const pidParam = parsedUrl.searchParams.get('player_id')
    if (pidParam) {
      const pid = decodeURIComponent(pidParam.replace(/^eq\./, ''))
      const row = econDb.get(pid)
      return new Response(JSON.stringify(row ? [row] : []), { status: 200 })
    }
    const list = [...econDb.values()].filter((r) => r.balance > 0)
    return new Response(JSON.stringify(list), { status: 200 })
  }
  if (s.includes('/rest/v1/leaderboard?')) {
    return new Response(
      JSON.stringify([
        { player_id: '628555000', jid: '628555000@s.whatsapp.net', name: 'U1', total: 7, games: { trivia: 7 } },
      ]),
      { status: 200 },
    )
  }
  if (s.includes('/rest/v1/rpc/claim_economy_daily')) {
    const p = JSON.parse(init.body)
    const row = econDb.get(p.p_player_id) || { player_id: p.p_player_id, jid: p.p_jid || '', name: p.p_name || '', balance: 0, last_daily_at: null, last_work_at: null }
    row.jid = p.p_jid || row.jid
    const period = getDailyPeriod(simNowMs)
    const nextReset = new Date(getNextDailyResetMs(simNowMs)).toISOString()
    if (row.last_daily_at && getDailyPeriod(Date.parse(row.last_daily_at)) >= period) {
      return new Response(JSON.stringify({ claimed: false, balance: row.balance, next_reset_at: nextReset }), { status: 200 })
    }
    row.balance += p.p_amount
    row.last_daily_at = new Date(simNowMs).toISOString()
    econDb.set(p.p_player_id, row)
    return new Response(JSON.stringify({ claimed: true, amount: p.p_amount, balance: row.balance, next_reset_at: nextReset }), { status: 200 })
  }
  if (s.includes('/rest/v1/rpc/claim_economy_work')) {
    const p = JSON.parse(init.body)
    const row = econDb.get(p.p_player_id) || { player_id: p.p_player_id, jid: p.p_jid || '', name: p.p_name || '', balance: 0, last_daily_at: null, last_work_at: null }
    row.jid = p.p_jid || row.jid
    if (row.last_work_at) {
      const nextWorkMs = Date.parse(row.last_work_at) + p.p_cooldown_seconds * 1000
      if (nextWorkMs > simNowMs) {
        return new Response(JSON.stringify({ worked: false, balance: row.balance, next_work_at: new Date(nextWorkMs).toISOString() }), { status: 200 })
      }
    }
    row.balance += p.p_amount
    row.last_work_at = new Date(simNowMs).toISOString()
    econDb.set(p.p_player_id, row)
    return new Response(
      JSON.stringify({ worked: true, amount: p.p_amount, balance: row.balance, next_work_at: new Date(simNowMs + p.p_cooldown_seconds * 1000).toISOString() }),
      { status: 200 },
    )
  }
  if (s.includes('/rest/v1/rpc/adjust_economy_balance')) {
    const p = JSON.parse(init.body)
    const row = econDb.get(p.p_player_id) || { player_id: p.p_player_id, jid: p.p_jid || '', name: p.p_name || '', balance: 0, last_daily_at: null, last_work_at: null }
    row.jid = p.p_jid || row.jid
    if (row.balance + p.p_delta < 0) {
      return new Response(JSON.stringify({ ok: false, balance: row.balance }), { status: 200 })
    }
    row.balance += p.p_delta
    econDb.set(p.p_player_id, row)
    return new Response(JSON.stringify({ ok: true, balance: row.balance }), { status: 200 })
  }
  if (s.includes('/rest/v1/rpc/transfer_economy_balance')) {
    const p = JSON.parse(init.body)
    const toRow = econDb.get(p.p_to_id) || { player_id: p.p_to_id, jid: p.p_to_jid || '', name: '', balance: 0, last_daily_at: null, last_work_at: null }
    toRow.jid = p.p_to_jid || toRow.jid
    let fromBalance = 0
    if (!p.p_unlimited) {
      if (p.p_from_id === p.p_to_id) {
        return new Response(JSON.stringify({ ok: false, reason: 'SELF_TRANSFER' }), { status: 200 })
      }
      const fromRow = econDb.get(p.p_from_id) || { player_id: p.p_from_id, jid: p.p_from_jid || '', name: '', balance: 0, last_daily_at: null, last_work_at: null }
      if (fromRow.balance < p.p_amount) {
        return new Response(JSON.stringify({ ok: false, reason: 'INSUFFICIENT_BALANCE', from_balance: fromRow.balance }), { status: 200 })
      }
      fromRow.balance -= p.p_amount
      fromBalance = fromRow.balance
      econDb.set(p.p_from_id, fromRow)
    }
    toRow.balance += p.p_amount
    econDb.set(p.p_to_id, toRow)
    return new Response(
      JSON.stringify({ ok: true, from_balance: fromBalance, to_balance: toRow.balance, unlimited: p.p_unlimited }),
      { status: 200 },
    )
  }
  return new Response('Not found', { status: 404 })
}

try {
  const u1 = '628555000@s.whatsapp.net'
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u1, '!bal')] })
  assert.ok(econMsgs.at(-1).text.includes('Rp0'))

  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u1, '!daily')] })
  assert.ok(econMsgs.at(-1).text.includes('+Rp25.000'))
  assert.equal(econDb.get('628555000').balance, 25000)

  // Klaim ulang sebelum jam 12:00 WIB ditolak (bypass handler cooldown 3s)
  await dailyCmd.run({
    sender: u1,
    senderNumber: '628555000',
    prefix: '!',
    config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' },
    reply: (content) => econSock.sendMessage(u1, typeof content === 'string' ? { text: content } : content),
    logger,
  })
  assert.ok(econMsgs.at(-1).text.includes('sudah diklaim'))

  // Lewat jam 12:00 WIB -> bisa klaim daily lagi
  simNowMs = Date.parse('2026-11-29T05:01:00.000Z') // 12:01 WIB
  await dailyCmd.run({
    sender: u1,
    senderNumber: '628555000',
    prefix: '!',
    config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' },
    reply: (content) => econSock.sendMessage(u1, typeof content === 'string' ? { text: content } : content),
    logger,
  })
  assert.ok(econMsgs.at(-1).text.includes('+Rp25.000'))
  assert.equal(econDb.get('628555000').balance, 50000)

  // Work & 2-hour cooldown
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u1, '!work')] })
  const afterWorkBal = econDb.get('628555000').balance
  assert.ok(afterWorkBal >= 55000 && afterWorkBal <= 65000)
  await workCmd.run({
    sender: u1,
    senderNumber: '628555000',
    prefix: '!',
    config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' },
    reply: (content) => econSock.sendMessage(u1, typeof content === 'string' ? { text: content } : content),
    logger,
  })
  assert.ok(econMsgs.at(-1).text.includes('masih capek'))

  await balanceCmd.run({
    sender: u1,
    senderNumber: '628555000',
    prefix: '!',
    config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' },
    reply: (content) => econSock.sendMessage(u1, typeof content === 'string' ? { text: content } : content),
    logger,
  })
  assert.ok(econMsgs.at(-1).text.includes(formatRupiah(afterWorkBal)))
  await econHandler(econSock, { type: 'notify', messages: [makeMsg('628555111@s.whatsapp.net', '!cash')] })
  assert.ok(econMsgs.at(-1).text.includes('Rp0'))

  // Coinflip menang & kalah + saldo kurang
  const cfReplies = []
  const cfCtx = {
    sender: u1,
    senderNumber: '628555000',
    prefix: '!',
    config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' },
    reply: async (t) => cfReplies.push(t),
    logger,
  }
  await runCoinflip(cfCtx, { side: 'head', betToken: '10k' }, { flip: () => 'head' })
  assert.equal(econDb.get('628555000').balance, afterWorkBal + 10000)
  assert.ok(cfReplies.at(-1).includes('+Rp10.000'))

  await runCoinflip(cfCtx, { side: 'head', betToken: '5000' }, { flip: () => 'tail' })
  assert.equal(econDb.get('628555000').balance, afterWorkBal + 5000)
  assert.ok(cfReplies.at(-1).includes('-Rp5.000'))

  await runCoinflip(cfCtx, { side: 'head', betToken: '999jt' }, { flip: () => 'head' })
  assert.ok(cfReplies.at(-1).includes('tidak cukup'))

  // Blackjack pakai balance Rupiah: menang 2x, natural BJ 2.5x, gagal API refund
  const balBeforeBj = econDb.get('628555000').balance
  const bjEconCtx = {
    sock: econSock,
    chat: u1,
    sender: u1,
    senderNumber: '628555000',
    prefix: '!',
    config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' },
    reply: async (text) => econSock.sendMessage(u1, { text }),
    logger,
  }
  await assert.rejects(
    startBlackjackHand(bjEconCtx, {
      bet: 10000,
      createDeck: async () => {
        throw new Error('API down')
      },
    }),
    /API down/,
  )
  assert.equal(econDb.get('628555000').balance, balBeforeBj, 'Gagal deal kartu harus refund taruhan')

  // Natural Blackjack (21) -> menang +1.5x taruhan
  await startBlackjackHand(bjEconCtx, {
    bet: 10000,
    createDeck: async () => 'deck_nat',
    drawCards: async () => [
      { value: 'ACE', suit: 'SPADES' },
      { value: '9', suit: 'HEARTS' },
      { value: 'KING', suit: 'CLUBS' },
      { value: '8', suit: 'DIAMONDS' },
    ],
  })
  assert.equal(econDb.get('628555000').balance, balBeforeBj + 15000)
  assert.ok(econMsgs.at(-1).text.includes('+Rp15.000'))

  // !bj <taruhan> saldo kurang lewat bjCmd.run
  await bjCmd.run({ ...bjEconCtx, args: ['999jt'], argsText: '999jt' })
  assert.ok(econMsgs.at(-1).text.includes('tidak cukup'))
  assert.equal(bjCmd.isActive(u1), false)

  // Transfer normal & unlimited transfer owner
  const u2 = '628555111@s.whatsapp.net'
  const ownerJid = '628999000@s.whatsapp.net'
  const balU1BeforeTf = econDb.get('628555000').balance
  await econHandler(econSock, {
    type: 'notify',
    messages: [
      {
        key: { remoteJid: u1, fromMe: false, id: 'TF_1' },
        message: {
          extendedTextMessage: {
            text: '!tf @628555111 10k',
            contextInfo: { mentionedJid: [u2] },
          },
        },
      },
    ],
  })
  assert.equal(econDb.get('628555000').balance, balU1BeforeTf - 10000)
  assert.equal(econDb.get('628555111').balance, 10000)
  assert.ok(econMsgs.at(-1).text.includes('TRANSFER BERHASIL'))

  // Transfer ke diri sendiri ditolak untuk user biasa
  await transferCmd.run({
    sender: u1,
    senderNumber: '628555000',
    isOwner: false,
    prefix: '!',
    args: ['@628555000', '5k'],
    contextInfo: { mentionedJid: [u1] },
    config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' },
    reply: (content) => econSock.sendMessage(u1, typeof content === 'string' ? { text: content } : content),
    logger,
  })
  assert.ok(econMsgs.at(-1).text.includes('diri sendiri'))

  // Owner unlimited transfer (meski saldo owner 0, tetap bisa kirim 1jt tanpa pengurangan saldo)
  await econHandler(econSock, {
    type: 'notify',
    messages: [
      {
        key: { remoteJid: ownerJid, fromMe: false, id: 'TF_OWN' },
        message: {
          extendedTextMessage: {
            text: '!tf @628555111 1jt',
            contextInfo: { mentionedJid: [u2] },
          },
        },
      },
    ],
  })
  assert.equal(econDb.get('628555111').balance, 1010000)
  assert.equal(econDb.get('628999000'), undefined, 'Saldo owner tidak boleh berkurang')
  assert.ok(econMsgs.at(-1).text.includes('OWNER TRANSFER BERHASIL'))
  assert.ok(econMsgs.at(-1).text.includes('Owner Unlimited'))

  // !top bal / balance / cash vs !top point / lb point / rank point
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u1, '!top bal')] })
  assert.ok(econMsgs.at(-1).text.includes('LEADERBOARD BALANCE'))
  assert.ok(econMsgs.at(-1).text.includes('🥇 @628555111 — *Rp1.010.000*'))

  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u2, '!lb cash')] })
  assert.ok(econMsgs.at(-1).text.includes('LEADERBOARD BALANCE'))

  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u1, '!top point')] })
  assert.ok(econMsgs.at(-1).text.includes('🏆 *LEADERBOARD*'))
  assert.ok(econMsgs.at(-1).text.includes('🥇 @628555000 — *7* poin'))

  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u2, '!rank point')] })
  assert.ok(econMsgs.at(-1).text.includes('🥇 @628555000 — *7* poin'))
} finally {
  globalThis.fetch = prevFetchEcon
}

console.log('OK: cooldown & sequential queue verified')
