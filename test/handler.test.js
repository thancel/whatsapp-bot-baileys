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
import loanCmd from '../src/commands/loan.js'
import shopCmd from '../src/commands/shop.js'
import buyCmd, { parseBuyArgs } from '../src/commands/buy.js'
import fishCmd, { rollFishForTier } from '../src/commands/fish.js'
import profileCmd from '../src/commands/profile.js'
import slotCmd, { evaluateSlotSpin, runSlot } from '../src/commands/slot.js'
import diceCmd, { parseDiceArgs, runDice } from '../src/commands/dice.js'
import bankCmd from '../src/commands/bank.js'
import depositCmd from '../src/commands/deposit.js'
import withdrawCmd from '../src/commands/withdraw.js'
import robCmd, { runRob } from '../src/commands/rob.js'
import useCmd from '../src/commands/use.js'
import {
  findShopItem,
  formatRupiah,
  getDailyPeriod,
  getNextDailyResetMs,
  parseBet,
  rewardMinigame,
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
for (const name of ['tomp3', 'qr', 'translate', 'cuaca', 'brat', 'tts', 'compress', 'trivia', 'tebakbendera', 'anime', 'blackjack', 'math', 'top', 'balance', 'daily', 'work', 'coinflip', 'transfer', 'loan', 'shop', 'buy', 'fish', 'profile', 'slot', 'dice', 'bank', 'deposit', 'withdraw', 'rob', 'use']) {
  assert.ok(realCommands.has(name), `Command ${name} harus termuat`)
}
assert.ok(!realCommands.has('rvo') && !realCommands.has('vn'), 'Command rvo dan vn harus sudah dihapus')
for (const removed of ['leaderboard', 'lb', 'rank', 'skor']) {
  assert.ok(!realCommands.has(removed), `Alias ${removed} harus sudah dihapus`)
}
assert.equal(realCommands.get('slots')?.name, 'slot')
assert.equal(realCommands.get('dadu')?.name, 'dice')
assert.equal(realCommands.get('brankas')?.name, 'bank')
assert.equal(realCommands.get('depo')?.name, 'deposit')
assert.equal(realCommands.get('wd')?.name, 'withdraw')
assert.equal(realCommands.get('malak')?.name, 'rob')
assert.equal(realCommands.get('tl')?.name, 'translate')
assert.equal(realCommands.get('tr')?.name, 'trivia')
assert.equal(realCommands.get('bendera')?.name, 'tebakbendera')
assert.equal(realCommands.get('bj')?.name, 'blackjack')
assert.equal(realCommands.get('mtk')?.name, 'math')
assert.equal(realCommands.get('top')?.name, 'top')
assert.equal(realCommands.get('bal')?.name, 'balance')
assert.equal(realCommands.get('cash')?.name, 'balance')
assert.equal(realCommands.get('cf')?.name, 'coinflip')
assert.equal(realCommands.get('tf')?.name, 'transfer')
assert.equal(realCommands.get('pinjam')?.name, 'loan')
assert.equal(realCommands.get('toko')?.name, 'shop')
assert.equal(realCommands.get('beli')?.name, 'buy')
assert.equal(realCommands.get('mancing')?.name, 'fish')
assert.equal(realCommands.get('profil')?.name, 'profile')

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
    ['top', lbCmd],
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
  await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', '!top point')] })
  assert.ok(gMsgs.at(-1).text.includes('LEADERBOARD POINT'), '!top point harus tetap bisa dipakai saat game aktif')
  assert.ok(gMsgs.at(-1).text.includes('🥇 @628222 — *4* poin'))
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
assert.equal(isAnimeMatch('shingeki', aotTitle), true, 'Judul anime parsial "shingeki" harus diterima')
assert.equal(isAnimeMatch('attack', aotTitle), true, 'Judul anime parsial "attack" harus diterima')
assert.equal(isAnimeMatch('shingeki no', aotTitle), true, 'Judul anime parsial "shingeki no" harus diterima')
assert.equal(isAnimeMatch('aot', aotTitle), true)
assert.equal(isAnimeMatch('demon slayer', knyTitle), true)
assert.equal(isAnimeMatch('kimetsu', knyTitle), true, 'Judul anime parsial "kimetsu" harus diterima')
assert.equal(isAnimeMatch('naruto', knyTitle), false)
assert.equal(isAnimeMatch('the', aotTitle), false, 'Stopword tunggal tidak boleh cocok')
assert.equal(isAnimeMatch('time', buildTitleEntry({ id: 1, title: { romaji: 'Tensei shitara Slime Datta Ken', english: 'That Time I Got Reincarnated as a Slime' }, coverImage: { large: 'x' } })), false)
assert.equal(isAnimeMatch('slime', buildTitleEntry({ id: 1, title: { romaji: 'Tensei shitara Slime Datta Ken', english: 'That Time I Got Reincarnated as a Slime' }, coverImage: { large: 'x' } })), true)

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

// 21b. Semua minigame bisa dijawab LANGSUNG tanpa reply pesan soal + tanpa prefix
const sDirectTrivia = await startTriviaSession(makeTriviaCtx('games'), 15, {
  timeoutMs: 500,
  translate: (t) => t,
  loadBatch: async () => [
    { category: 'G', difficulty: 'easy', question: 'DQ1', correct_answer: 'DirectAns', incorrect_answers: ['X', 'Y', 'Z'] },
    { category: 'G', difficulty: 'easy', question: 'DQ2', correct_answer: 'NextAns', incorrect_answers: ['X', 'Y', 'Z'] },
  ],
})
await onRealTrivia(tSock, { type: 'notify', messages: [makeMsg(tChat, 'directans')] })
assert.equal(sDirectTrivia.roundNumber, 2, 'Trivia harus bisa dijawab tanpa reply')
await onRealTrivia(tSock, { type: 'notify', messages: [makeMsg(tChat, 'stop')] })

const sDirectFlag = await startFlagSession(
  { sock: grpSock, chat: grpA, prefix: '!', logger },
  { timeoutMs: 500, loadCountries: async () => [jp, idCountry], loadImage: async () => Buffer.from('png') },
)
const firstDirectFlag = sDirectFlag.current.idName.toLowerCase()
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', firstDirectFlag)] })
assert.equal(sDirectFlag.roundNumber, 2, 'Tebak bendera harus bisa dijawab tanpa reply')
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', 'stop')] })

const sDirectAnime = await startAnimeSession(
  { sock: grpSock, chat: grpA, prefix: '!', logger },
  { mode: 'judul', timeoutMs: 500, loadPage: async () => [aotTitle, knyTitle], loadImage: async () => Buffer.from('png') },
)
const firstDirectAnime = sDirectAnime.current.id === 16498 ? 'shingeki' : 'kimetsu'
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', firstDirectAnime)] })
assert.equal(sDirectAnime.roundNumber, 2, 'Tebak judul anime parsial harus bisa dijawab tanpa reply')
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', 'stop')] })

const sDirectMath = await startMathSession(
  { sock: rSock, chat: grpA, prefix: '!', logger },
  {
    timeoutMs: 500,
    nextQuestion: () => ({ level: 'mudah', label: 'Mudah', points: 1, expression: '7 + 8', answer: 15 }),
  },
)
await mathHandler(rSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', '15')] })
assert.equal(sDirectMath.roundNumber, 2, 'Math Blitz harus bisa dijawab tanpa reply')
await mathHandler(rSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', 'stop')] })

const directBjCards = [
  { value: '10', suit: 'SPADES' },
  { value: '9', suit: 'HEARTS' },
  { value: '6', suit: 'CLUBS' },
  { value: '8', suit: 'DIAMONDS' },
  { value: '3', suit: 'HEARTS' },
]
const directBjHand = await startBlackjackHand(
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
    createDeck: async () => 'deck_direct',
    drawCards: async (_id, count) => directBjCards.splice(0, count),
  },
)
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', 'hit')] })
assert.equal(handValue(directBjHand.player), 19, 'Blackjack hit tanpa reply harus diproses')
await onGroupGames(grpSock, { type: 'notify', messages: [makeGroupMsg(grpA, '628111@s.whatsapp.net', 'stand')] })
assert.equal(bjCmd.isActive(grpA), false, 'Blackjack stand tanpa reply harus menyelesaikan ronde')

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

assert.equal(findShopItem('1')?.id, 'boost_loan')
assert.equal(findShopItem('luck')?.id, 'boost_luck')
assert.equal(findShopItem('joran3')?.rodTier, 3)
assert.deepEqual(parseBuyArgs(['1', '3'])?.qty, 3)
assert.deepEqual(parseBuyArgs(['boost', 'luck', '2'])?.item.id, 'boost_luck')
assert.equal(parseBuyArgs(['boost', 'luck', '2'])?.qty, 2)
assert.equal(parseBuyArgs(['joran', 'kayu'])?.item.id, 'rod_1')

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
    ['loan', loanCmd],
    ['pinjam', loanCmd],
    ['shop', shopCmd],
    ['toko', shopCmd],
    ['buy', buyCmd],
    ['beli', buyCmd],
    ['fish', fishCmd],
    ['mancing', fishCmd],
    ['profile', profileCmd],
    ['profil', profileCmd],
    ['slot', slotCmd],
    ['slots', slotCmd],
    ['dice', diceCmd],
    ['dadu', diceCmd],
    ['bank', bankCmd],
    ['brankas', bankCmd],
    ['deposit', depositCmd],
    ['depo', depositCmd],
    ['withdraw', withdrawCmd],
    ['wd', withdrawCmd],
    ['rob', robCmd],
    ['malak', robCmd],
    ['top', lbCmd],
    ['use', useCmd],
    ['pakai', useCmd],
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
    const list = [...econDb.values()].filter((r) => (r.balance || 0) + (r.bank_balance || 0) > 0)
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
    let delta = p.p_delta
    if (p.p_income && delta > 0 && row.payout_boost_uses > 0) {
      delta = Math.round(delta * 1.059)
      row.payout_boost_uses -= 1
    }
    row.balance += delta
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
  if (s.includes('/rest/v1/rpc/get_economy_loan_status')) {
    const p = JSON.parse(init.body)
    const row = econDb.get(p.p_player_id) || {
      player_id: p.p_player_id,
      balance: 0,
      loan_limit: 250000,
      loan_principal: 0,
      loan_due_at: null,
      loan_interest_days: 0,
    }
    const dueMs = row.loan_due_at ? Date.parse(row.loan_due_at) : 0
    const overdueDays = row.loan_principal > 0 && dueMs && simNowMs > dueMs ? Math.ceil((simNowMs - dueMs) / 86_400_000) : 0
    const newDays = Math.max(0, overdueDays - (row.loan_interest_days || 0))
    const interest = row.loan_principal > 0 && newDays > 0 ? Math.floor(row.loan_principal * 0.05 * newDays) : 0
    const loanLimit = row.loan_limit ?? 250000
    const loanBoost = row.loan_boost || 0
    const loanBoostActive = !!row.loan_boost_active
    return new Response(
      JSON.stringify({
        balance: row.balance,
        loan_limit: loanLimit,
        boosted_limit: loanBoostActive ? Math.floor(loanLimit * 1.89) : loanLimit,
        loan_boost: loanBoost,
        loan_boost_active: loanBoostActive,
        loan_principal: row.loan_principal || 0,
        interest,
        total_due: (row.loan_principal || 0) + interest,
        overdue_days: overdueDays,
        loan_due_at: row.loan_due_at || null,
      }),
      { status: 200 },
    )
  }
  if (s.includes('/rest/v1/rpc/take_economy_loan')) {
    const p = JSON.parse(init.body)
    const row = econDb.get(p.p_player_id) || {
      player_id: p.p_player_id,
      jid: p.p_jid || '',
      name: p.p_name || '',
      balance: 0,
      last_daily_at: null,
      last_work_at: null,
      loan_limit: 250000,
      loan_principal: 0,
      loan_due_at: null,
      loan_interest_days: 0,
      loan_boost: 0,
      luck_charges: 0,
      rod_tier: 0,
      last_fish_at: null,
    }
    row.loan_limit ??= 250000
    row.loan_principal ||= 0
    row.loan_boost ||= 0
    if (row.loan_principal > 0) {
      return new Response(
        JSON.stringify({ ok: false, reason: 'ACTIVE_LOAN', loan_principal: row.loan_principal, loan_due_at: row.loan_due_at }),
        { status: 200 },
      )
    }
    let maxAllowed = row.loan_limit
    let boostUsed = false
    if (p.p_amount > row.loan_limit) {
      if (row.loan_boost_active) {
        maxAllowed = Math.floor(row.loan_limit * 1.89)
        if (p.p_amount <= maxAllowed) boostUsed = true
      }
      if (!boostUsed) {
        return new Response(
          JSON.stringify({ ok: false, reason: 'EXCEEDS_LIMIT', loan_limit: row.loan_limit, boosted_limit: maxAllowed, loan_boost: row.loan_boost || 0, loan_boost_active: !!row.loan_boost_active }),
          { status: 200 },
        )
      }
    }
    row.balance += p.p_amount
    row.loan_principal = p.p_amount
    row.loan_due_at = new Date(simNowMs + 86_400_000).toISOString()
    row.loan_interest_days = 0
    if (boostUsed) row.loan_boost_active = false
    econDb.set(p.p_player_id, row)
    return new Response(
      JSON.stringify({
        ok: true,
        amount: p.p_amount,
        balance: row.balance,
        loan_limit: row.loan_limit,
        loan_boost: row.loan_boost,
        boost_used: boostUsed,
        loan_due_at: row.loan_due_at,
      }),
      { status: 200 },
    )
  }
  if (s.includes('/rest/v1/rpc/repay_economy_loan')) {
    const p = JSON.parse(init.body)
    const row = econDb.get(p.p_player_id) || {
      player_id: p.p_player_id,
      balance: 0,
      loan_limit: 250000,
      loan_principal: 0,
      loan_due_at: null,
      loan_interest_days: 0,
    }
    row.loan_limit ??= 250000
    row.loan_principal ||= 0
    if (row.loan_principal <= 0) {
      return new Response(JSON.stringify({ ok: false, reason: 'NO_LOAN', balance: row.balance, loan_limit: row.loan_limit }), { status: 200 })
    }
    const dueMs = row.loan_due_at ? Date.parse(row.loan_due_at) : 0
    const overdueDays = dueMs && simNowMs > dueMs ? Math.ceil((simNowMs - dueMs) / 86_400_000) : 0
    const newDays = Math.max(0, overdueDays - (row.loan_interest_days || 0))
    const addedInterest = newDays > 0 ? Math.floor(row.loan_principal * 0.05 * newDays) : 0
    const totalDue = row.loan_principal + addedInterest
    const pay = p.p_amount == null ? totalDue : Math.min(p.p_amount, totalDue)
    if (row.balance < pay) {
      return new Response(
        JSON.stringify({ ok: false, reason: 'INSUFFICIENT_BALANCE', balance: row.balance, total_due: totalDue, overdue_days: overdueDays }),
        { status: 200 },
      )
    }
    const remaining = totalDue - pay
    row.balance -= pay
    if (remaining === 0) {
      const onTime = !dueMs || simNowMs <= dueMs
      if (onTime) row.loan_limit = Math.floor(row.loan_limit * 1.25)
      row.loan_principal = 0
      row.loan_due_at = null
      row.loan_interest_days = 0
      econDb.set(p.p_player_id, row)
      return new Response(
        JSON.stringify({ ok: true, paid: pay, remaining: 0, paid_off: true, on_time: onTime, balance: row.balance, loan_limit: row.loan_limit }),
        { status: 200 },
      )
    }
    row.loan_principal = remaining
    row.loan_interest_days = overdueDays
    econDb.set(p.p_player_id, row)
    return new Response(
      JSON.stringify({ ok: true, paid: pay, remaining, paid_off: false, on_time: false, balance: row.balance, loan_limit: row.loan_limit, loan_due_at: row.loan_due_at }),
      { status: 200 },
    )
  }
  if (s.includes('/rest/v1/rpc/buy_economy_item')) {
    const p = JSON.parse(init.body)
    const row = econDb.get(p.p_player_id) || {
      player_id: p.p_player_id,
      balance: 0,
      loan_limit: 250000,
      loan_principal: 0,
      loan_boost: 0,
      luck_charges: 0,
      rod_tier: 0,
      last_fish_at: null,
    }
    row.loan_boost ||= 0
    row.luck_charges ||= 0
    row.payout_boost ||= 0
    row.padlocks ||= 0
    row.rod_tier ||= 0
    if (p.p_rod_tier > 0 && p.p_qty !== 1) {
      return new Response(JSON.stringify({ ok: false, reason: 'SINGLE_ONLY' }), { status: 200 })
    }
    if (p.p_rod_tier > 0 && row.rod_tier >= p.p_rod_tier) {
      return new Response(JSON.stringify({ ok: false, reason: 'ALREADY_OWNED', rod_tier: row.rod_tier }), { status: 200 })
    }
    const totalCost = p.p_unit_price * p.p_qty
    if (row.balance < totalCost) {
      return new Response(JSON.stringify({ ok: false, reason: 'INSUFFICIENT_BALANCE', balance: row.balance, total_cost: totalCost }), { status: 200 })
    }
    row.balance -= totalCost
    if (p.p_item_id === 'boost_loan') row.loan_boost += p.p_qty
    if (p.p_item_id === 'boost_luck') row.luck_charges += p.p_qty
    if (p.p_item_id === 'boost_payout') row.payout_boost += p.p_qty
    if (p.p_item_id === 'padlock') row.padlocks += p.p_qty
    if (p.p_rod_tier > 0) row.rod_tier = p.p_rod_tier
    econDb.set(p.p_player_id, row)
    return new Response(
      JSON.stringify({
        ok: true,
        total_cost: totalCost,
        balance: row.balance,
        loan_boost: row.loan_boost,
        luck_charges: row.luck_charges,
        payout_boost: row.payout_boost || 0,
        padlocks: row.padlocks,
        rod_tier: row.rod_tier,
      }),
      { status: 200 },
    )
  }
  if (s.includes('/rest/v1/rpc/use_economy_item')) {
    const p = JSON.parse(init.body)
    const row = econDb.get(p.p_player_id) || { player_id: p.p_player_id, balance: 0, loan_boost: 0, luck_charges: 0 }
    if (p.p_item_id === 'boost_luck') {
      if (!(row.luck_charges > 0)) return new Response(JSON.stringify({ ok: false, reason: 'NO_STOCK', luck_charges: 0 }), { status: 200 })
      row.luck_charges -= 1
      row.luck_active_uses = (row.luck_active_uses || 0) + 8
      econDb.set(p.p_player_id, row)
      return new Response(JSON.stringify({ ok: true, item_id: 'boost_luck', luck_charges: row.luck_charges, luck_active_uses: row.luck_active_uses }), { status: 200 })
    }
    if (p.p_item_id === 'boost_payout') {
      if (!(row.payout_boost > 0)) return new Response(JSON.stringify({ ok: false, reason: 'NO_STOCK', payout_boost: 0 }), { status: 200 })
      row.payout_boost -= 1
      row.payout_boost_uses = (row.payout_boost_uses || 0) + 8
      econDb.set(p.p_player_id, row)
      return new Response(JSON.stringify({ ok: true, item_id: 'boost_payout', payout_boost: row.payout_boost, payout_boost_uses: row.payout_boost_uses }), { status: 200 })
    }
    if (p.p_item_id === 'boost_loan') {
      if (!(row.loan_boost > 0)) return new Response(JSON.stringify({ ok: false, reason: 'NO_STOCK', loan_boost: 0 }), { status: 200 })
      if (row.loan_boost_active) return new Response(JSON.stringify({ ok: false, reason: 'ALREADY_ACTIVE', loan_boost: row.loan_boost }), { status: 200 })
      row.loan_boost -= 1
      row.loan_boost_active = true
      econDb.set(p.p_player_id, row)
      return new Response(JSON.stringify({ ok: true, item_id: 'boost_loan', loan_boost: row.loan_boost, loan_boost_active: true }), { status: 200 })
    }
    return new Response(JSON.stringify({ ok: false, reason: 'NOT_USABLE' }), { status: 200 })
  }
  if (s.includes('/rest/v1/rpc/get_economy_bank') || s.includes('/rest/v1/rpc/deposit_economy_bank') || s.includes('/rest/v1/rpc/withdraw_economy_bank')) {
    const calcInterest = (bank, sinceIso) => {
      if (!bank || bank <= 0) return { newBank: 0, earned: 0, hours: 0, newSince: null }
      const sinceMs = sinceIso ? Date.parse(sinceIso) : simNowMs
      if (!sinceIso || simNowMs <= sinceMs) return { newBank: bank, earned: 0, hours: 0, newSince: new Date(sinceMs).toISOString() }
      const totalHours = Math.floor((simNowMs - sinceMs) / 3_600_000)
      if (totalHours <= 0) return { newBank: bank, earned: 0, hours: 0, newSince: sinceIso }
      const eff = Math.min(totalHours, 168)
      let bal = bank
      for (let i = 0; i < eff; i += 1) {
        bal = Math.min(1_000_000_000_000, bal + Math.floor(bal * 0.015))
      }
      const nextSinceMs = totalHours > 168 ? simNowMs : sinceMs + totalHours * 3_600_000
      return { newBank: bal, earned: Math.max(0, bal - bank), hours: eff, newSince: new Date(nextSinceMs).toISOString() }
    }

    const p = JSON.parse(init.body)
    const row = econDb.get(p.p_player_id) || { player_id: p.p_player_id, balance: 0, bank_balance: 0, bank_interest_at: null }
    row.bank_balance ||= 0
    const calc = calcInterest(row.bank_balance, row.bank_interest_at)

    if (s.includes('/rest/v1/rpc/get_economy_bank')) {
      row.bank_balance = calc.newBank
      row.bank_interest_at = calc.newSince
      econDb.set(p.p_player_id, row)
      const nextInt = row.bank_balance > 0 && calc.newSince ? new Date(Date.parse(calc.newSince) + 3_600_000).toISOString() : null
      return new Response(
        JSON.stringify({
          balance: row.balance,
          bank_balance: row.bank_balance,
          interest_earned: calc.earned,
          hours_applied: calc.hours,
          next_interest_at: nextInt,
        }),
        { status: 200 },
      )
    }

    if (s.includes('/rest/v1/rpc/deposit_economy_bank')) {
      if (p.p_amount <= 0) return new Response(JSON.stringify({ ok: false, reason: 'INVALID_INPUT' }), { status: 200 })
      if (row.balance < p.p_amount) {
        return new Response(JSON.stringify({ ok: false, reason: 'INSUFFICIENT_BALANCE', balance: row.balance, bank_balance: calc.newBank }), { status: 200 })
      }
      row.balance -= p.p_amount
      row.bank_balance = calc.newBank + p.p_amount
      row.bank_interest_at = new Date(simNowMs).toISOString()
      econDb.set(p.p_player_id, row)
      return new Response(
        JSON.stringify({
          ok: true,
          amount: p.p_amount,
          balance: row.balance,
          bank_balance: row.bank_balance,
          interest_earned: calc.earned,
          hours_applied: calc.hours,
          next_interest_at: new Date(simNowMs + 3_600_000).toISOString(),
        }),
        { status: 200 },
      )
    }

    if (p.p_amount <= 0) return new Response(JSON.stringify({ ok: false, reason: 'INVALID_INPUT' }), { status: 200 })
    if (calc.newBank < p.p_amount) {
      return new Response(JSON.stringify({ ok: false, reason: 'INSUFFICIENT_BANK', balance: row.balance, bank_balance: calc.newBank }), { status: 200 })
    }
    row.balance += p.p_amount
    row.bank_balance = calc.newBank - p.p_amount
    row.bank_interest_at = row.bank_balance > 0 ? calc.newSince : null
    econDb.set(p.p_player_id, row)
    const nextInt = row.bank_balance > 0 && calc.newSince ? new Date(Date.parse(calc.newSince) + 3_600_000).toISOString() : null
    return new Response(
      JSON.stringify({
        ok: true,
        amount: p.p_amount,
        balance: row.balance,
        bank_balance: row.bank_balance,
        interest_earned: calc.earned,
        hours_applied: calc.hours,
        next_interest_at: nextInt,
      }),
      { status: 200 },
    )
  }
  if (s.includes('/rest/v1/rpc/rob_economy_player')) {
    const p = JSON.parse(init.body)
    if (p.p_attacker_id === p.p_target_id) {
      return new Response(JSON.stringify({ ok: false, reason: 'SELF_ROB' }), { status: 200 })
    }
    const att = econDb.get(p.p_attacker_id) || { player_id: p.p_attacker_id, balance: 0, bank_balance: 0, padlocks: 0, last_rob_at: null }
    const tgt = econDb.get(p.p_target_id) || { player_id: p.p_target_id, balance: 0, bank_balance: 0, padlocks: 0, last_robbed_at: null }
    if (att.last_rob_at) {
      const nextMs = Date.parse(att.last_rob_at) + p.p_cooldown_seconds * 1000
      if (nextMs > simNowMs) {
        return new Response(JSON.stringify({ ok: false, reason: 'COOLDOWN', next_rob_at: new Date(nextMs).toISOString(), attacker_balance: att.balance }), { status: 200 })
      }
    }
    if (att.balance < p.p_min_balance) {
      return new Response(JSON.stringify({ ok: false, reason: 'ATTACKER_POOR', attacker_balance: att.balance }), { status: 200 })
    }
    if (tgt.balance < p.p_min_balance) {
      return new Response(JSON.stringify({ ok: false, reason: 'TARGET_POOR', target_balance: tgt.balance }), { status: 200 })
    }
    if (tgt.last_robbed_at) {
      const nextMs = Date.parse(tgt.last_robbed_at) + p.p_target_cooldown_seconds * 1000
      if (nextMs > simNowMs) {
        return new Response(JSON.stringify({ ok: false, reason: 'TARGET_COOLDOWN', next_robbed_at: new Date(nextMs).toISOString() }), { status: 200 })
      }
    }
    if ((tgt.padlocks || 0) > 0) {
      const fine = Math.min(att.balance, p.p_padlock_fine)
      att.balance -= fine
      att.last_rob_at = new Date(simNowMs).toISOString()
      tgt.padlocks -= 1
      econDb.set(p.p_attacker_id, att)
      econDb.set(p.p_target_id, tgt)
      return new Response(JSON.stringify({ ok: false, reason: 'PADLOCKED', fine, attacker_balance: att.balance, padlocks: tgt.padlocks }), { status: 200 })
    }
    if (p.p_success) {
      const steal = Math.min(tgt.balance, p.p_max_steal, Math.max(1000, Math.floor(tgt.balance * (p.p_steal_pct / 100))))
      att.balance += steal
      att.last_rob_at = new Date(simNowMs).toISOString()
      tgt.balance -= steal
      tgt.last_robbed_at = new Date(simNowMs).toISOString()
      econDb.set(p.p_attacker_id, att)
      econDb.set(p.p_target_id, tgt)
      return new Response(JSON.stringify({ ok: true, robbed: true, amount: steal, attacker_balance: att.balance, target_balance: tgt.balance }), { status: 200 })
    }
    const fine = Math.min(att.balance, Math.max(5000, Math.min(50000, Math.floor(att.balance * 0.2))))
    att.balance -= fine
    att.last_rob_at = new Date(simNowMs).toISOString()
    tgt.balance += fine
    econDb.set(p.p_attacker_id, att)
    econDb.set(p.p_target_id, tgt)
    return new Response(JSON.stringify({ ok: true, robbed: false, fine, attacker_balance: att.balance, target_balance: tgt.balance }), { status: 200 })
  }
  if (s.includes('/rest/v1/rpc/start_coinflip_bet')) {
    const p = JSON.parse(init.body)
    const row = econDb.get(p.p_player_id) || { player_id: p.p_player_id, balance: 0, luck_charges: 0, luck_active_uses: 0 }
    if (row.balance < p.p_bet) {
      return new Response(JSON.stringify({ ok: false, balance: row.balance }), { status: 200 })
    }
    const boosted = (row.luck_active_uses || 0) > 0
    row.balance -= p.p_bet
    if (boosted) row.luck_active_uses -= 1
    econDb.set(p.p_player_id, row)
    return new Response(
      JSON.stringify({ ok: true, balance: row.balance, boosted, luck_charges: row.luck_charges || 0, luck_active_uses: row.luck_active_uses || 0 }),
      { status: 200 },
    )
  }
  if (s.includes('/rest/v1/rpc/claim_economy_fish')) {
    const p = JSON.parse(init.body)
    const row = econDb.get(p.p_player_id) || { player_id: p.p_player_id, balance: 0, rod_tier: 0, last_fish_at: null }
    if (!row.rod_tier) {
      return new Response(JSON.stringify({ ok: false, reason: 'NO_ROD', rod_tier: 0 }), { status: 200 })
    }
    if (row.last_fish_at) {
      const nextMs = Date.parse(row.last_fish_at) + p.p_cooldown_seconds * 1000
      if (nextMs > simNowMs) {
        return new Response(
          JSON.stringify({ ok: false, reason: 'COOLDOWN', rod_tier: row.rod_tier, balance: row.balance, next_fish_at: new Date(nextMs).toISOString() }),
          { status: 200 },
        )
      }
    }
    const reward = Number(p.p_rewards[row.rod_tier - 1]) || 0
    let boosted = false
    if (row.payout_boost_uses > 0) {
      boosted = true
      row.payout_boost_uses -= 1
    }
    const finalReward = boosted ? Math.round(reward * 1.059) : reward
    row.balance += finalReward
    row.last_fish_at = new Date(simNowMs).toISOString()
    econDb.set(p.p_player_id, row)
    return new Response(
      JSON.stringify({
        ok: true,
        rod_tier: row.rod_tier,
        reward: finalReward,
        boost: boosted ? 1 : 0,
        balance: row.balance,
        next_fish_at: new Date(simNowMs + p.p_cooldown_seconds * 1000).toISOString(),
      }),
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
  const daily1 = econDb.get('628555000').balance
  assert.ok(daily1 >= 50000 && daily1 <= 100000, 'Daily harus acak antara Rp50.000 - Rp100.000')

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
  const daily2 = econDb.get('628555000').balance - daily1
  assert.ok(daily2 >= 50000 && daily2 <= 100000)

  // Work & 5-minute cooldown
  const beforeWorkBal = econDb.get('628555000').balance
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u1, '!work')] })
  const afterWorkBal = econDb.get('628555000').balance
  assert.ok(afterWorkBal - beforeWorkBal >= 5000 && afterWorkBal - beforeWorkBal <= 15000)
  await workCmd.run({
    sender: u1,
    senderNumber: '628555000',
    prefix: '!',
    config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' },
    reply: (content) => econSock.sendMessage(u1, typeof content === 'string' ? { text: content } : content),
    logger,
  })
  assert.ok(econMsgs.at(-1).text.includes('masih capek'))

  // Setelah 10 menit bisa !work lagi
  simNowMs += 600_000
  await workCmd.run({
    sender: u1,
    senderNumber: '628555000',
    prefix: '!',
    config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' },
    reply: (content) => econSock.sendMessage(u1, typeof content === 'string' ? { text: content } : content),
    logger,
  })
  const afterWork2Bal = econDb.get('628555000').balance
  assert.ok(afterWork2Bal > afterWorkBal, 'Setelah 10 menit harus bisa work lagi')

  await balanceCmd.run({
    sender: u1,
    senderNumber: '628555000',
    prefix: '!',
    config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' },
    reply: (content) => econSock.sendMessage(u1, typeof content === 'string' ? { text: content } : content),
    logger,
  })
  assert.ok(econMsgs.at(-1).text.includes(formatRupiah(afterWork2Bal)))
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
  assert.equal(econDb.get('628555000').balance, afterWork2Bal + 10000)
  assert.ok(cfReplies.at(-1).includes('+Rp10.000'))

  await runCoinflip(cfCtx, { side: 'head', betToken: '5000' }, { flip: () => 'tail' })
  assert.equal(econDb.get('628555000').balance, afterWork2Bal + 5000)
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

  // Hanya ada !top bal/cash/balance (tanpa poin) dan !top point (tanpa balance)
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u1, '!top')] })
  assert.ok(econMsgs.at(-1).text.includes('!top bal') && econMsgs.at(-1).text.includes('!top point'))

  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u1, '!top saldo')] })
  assert.ok(econMsgs.at(-1).text.includes('Format: *!top <kategori>*'))

  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u1, '!top bal')] })
  assert.ok(econMsgs.at(-1).text.includes('LEADERBOARD BALANCE'))
  assert.ok(econMsgs.at(-1).text.includes('🥇 @628555111 — *Rp1.010.000*'))
  assert.ok(!econMsgs.at(-1).text.includes('poin'), 'Top balance tidak boleh menampilkan poin')

  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u2, '!top cash')] })
  assert.ok(econMsgs.at(-1).text.includes('LEADERBOARD BALANCE'))
  assert.ok(!econMsgs.at(-1).text.includes('poin'))

  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u2, '!top balance')] })
  assert.ok(econMsgs.at(-1).text.includes('LEADERBOARD BALANCE'))

  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u1, '!top point')] })
  assert.ok(econMsgs.at(-1).text.includes('🏆 *LEADERBOARD POINT*'))
  assert.ok(econMsgs.at(-1).text.includes('🥇 @628555000 — *7* poin'))
  assert.ok(!econMsgs.at(-1).text.includes('Rp'), 'Top point tidak boleh menampilkan balance')

  // !loan / !pinjam: limit awal 250k, lunas tepat waktu -> limit +25%, telat -> bunga +5%/hari
  const u3 = '628555222@s.whatsapp.net'
  const runLoan = (args) =>
    loanCmd.run({
      sender: u3,
      senderNumber: '628555222',
      prefix: '!',
      args,
      config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' },
      reply: (content) => econSock.sendMessage(u3, typeof content === 'string' ? { text: content } : content),
      logger,
    })

  // Melebihi limit 250k ditolak
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u3, '!pinjam 300k')] })
  assert.ok(econMsgs.at(-1).text.includes('Melebihi limit'))

  // Pinjam 200k berhasil
  await runLoan(['200k'])
  assert.equal(econDb.get('628555222').balance, 200000)
  assert.equal(econDb.get('628555222').loan_principal, 200000)

  // Pinjam lagi saat masih ada hutang aktif ditolak
  await runLoan(['10k'])
  assert.ok(econMsgs.at(-1).text.includes('masih punya pinjaman aktif'))

  // Lunas tepat waktu -> limit naik 25% (250k -> 312.500)
  await runLoan(['bayar'])
  assert.equal(econDb.get('628555222').balance, 0)
  assert.equal(econDb.get('628555222').loan_principal, 0)
  assert.equal(econDb.get('628555222').loan_limit, 312500)
  assert.ok(econMsgs.at(-1).text.includes('+25%'))

  // Pinjam max (312.500), lalu telat 1 hari -> bunga naik 5% (+15.625 = 328.125)
  await runLoan(['max'])
  assert.equal(econDb.get('628555222').balance, 312500)
  simNowMs += 86_400_000 + 3_600_000 // +25 jam (telat 1 hari)
  await runLoan([])
  assert.ok(econMsgs.at(-1).text.includes('Rp328.125') && econMsgs.at(-1).text.includes('TELAT'))

  // Tambah saldo via owner transfer agar bisa melunasi bunga telat, limit tidak boleh naik
  econDb.get('628555222').balance += 20000
  await runLoan(['bayar'])
  assert.equal(econDb.get('628555222').loan_principal, 0)
  assert.equal(econDb.get('628555222').loan_limit, 312500, 'Lunas terlambat tidak boleh menaikkan limit')
  assert.ok(econMsgs.at(-1).text.includes('melewati jatuh tempo'))

  // !shop, !buy, Boost Pinjaman +89%, Boost Luck +4.6% (8x cf), dan !fish / !mancing tier 1-3
  const u4 = '628555333@s.whatsapp.net'
  econDb.set('628555333', {
    player_id: '628555333',
    jid: u4,
    name: 'ShopUser',
    balance: 1_000_000,
    loan_limit: 250_000,
    loan_principal: 0,
    loan_boost: 0,
    luck_charges: 0,
    rod_tier: 0,
    last_fish_at: null,
  })
  const runShopUser = (cmd, args) =>
    cmd.run({
      sender: u4,
      senderNumber: '628555333',
      prefix: '!',
      args,
      config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' },
      reply: (content) => econSock.sendMessage(u4, typeof content === 'string' ? { text: content } : content),
      logger,
    })

  // Mancing tanpa joran ditolak
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u4, '!mancing')] })
  assert.ok(econMsgs.at(-1).text.includes('belum punya joran'))

  // Cek !shop
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u4, '!shop')] })
  assert.ok(econMsgs.at(-1).text.includes('TOKO ELIT') && econMsgs.at(-1).text.includes('Joran Sultan'))

  // Beli 2x Boost Pinjaman (2 * 250k = 500k) - stok masuk inventaris, belum aktif
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u4, '!buy 1 2')] })
  assert.equal(econDb.get('628555333').balance, 500_000)
  assert.equal(econDb.get('628555333').loan_boost, 2)
  assert.ok(!econDb.get('628555333').loan_boost_active, 'Boost belum aktif setelah beli')

  // Pinjam max tanpa aktivasi -> diberikan limit dasar 250k (tidak naik +50%)
  await runShopUser(loanCmd, ['max'])
  assert.equal(econDb.get('628555333').loan_principal, 250_000)
  assert.ok(!econDb.get('628555333').loan_boost_active, 'loan_boost_active masih false setelah pinjam max')

  // Setel state loan untuk u4 setelah !use boost_loan
  // (Mock use_economy_item sudah update econDb, cek di assert berikut)
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u4, '!use boost_loan')] })
  assert.ok(econDb.get('628555333').loan_boost_active, '!use harus set loan_boost_active = true')
  assert.equal(econDb.get('628555333').loan_boost, 1, 'Stok berkurang 1 saat !use')

  // !use 1 = Boost Pinjaman (alias numeric)
  // Karena !use boost_loan tadi sudah set loan_boost_active = true,
  // maka !use 1 kembali -> ALREADY_ACTIVE (handler tidak crash)
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u4, '!use 1')] })
  assert.ok(econMsgs.at(-1).text.length > 0, '!use 1 menghasilkan response')

  // !use 2 = Boost Luck (alias numeric)
  // Beli dulu lalu aktifkan
  await runShopUser(buyCmd, ['luck'])
  assert.equal(econDb.get('628555333').luck_charges, 1, 'Beli luck harus 1 charge')
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u4, '!use 2')] })
  assert.ok(econMsgs.at(-1).text.length > 0, '!use 2 menghasilkan response')

  // Catatan: !loan max setelah !use boost_loan akan memakai limit 1.89x
  // Karena econDb balance/state carry-over dari test sebelumnya,
  // gunakan !loan <nominal> spesifik untuk test boost +89%
  // Contoh: !loan 300k akan mendapatkan limit naik +89% jika cukup stok
  await runShopUser(loanCmd, ['300k'])
  // Dengan loan_boost_active = true dan nominal 300k > 250k limit,
  // SQL akan naikkan limit ke 472.500 (1.89x) untuk 1x pinjamannya
  assert.equal(econDb.get('628555333').loan_principal, 300_000)
  assert.ok(econMsgs.at(-1).text.includes('Boost +89%'), 'Boost +89% aktif untuk pinjaman di atas limit')
  assert.ok(!econDb.get('628555333').loan_boost_active, 'loan_boost_active reset setelah dipakai')

  // Beli Boost Luck (75k) - stok +1 charge, belum aktif
  await runShopUser(buyCmd, ['luck'])
  assert.equal(econDb.get('628555333').luck_charges, 1)
  assert.ok(!(econDb.get('628555333').luck_active_uses > 0), 'Luck belum aktif setelah beli')

  // Coinflip tanpa aktivasi -> boost tidak berlaku
  await runCoinflip(
    {
      sender: u4,
      senderNumber: '628555333',
      prefix: '!',
      config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' },
      reply: async (t) => econSock.sendMessage(u4, { text: t }),
      logger,
    },
    { side: 'head', betToken: '10k' },
    { flip: (choice, boosted) => (boosted ? choice : 'tail') },
  )
  assert.equal(econDb.get('628555333').luck_charges, 1, 'Stok tidak berkurang tanpa !use')
  assert.ok(!econMsgs.at(-1).text.includes('Boost Luck'))

  // Aktifkan Boost Luck lewat !use luck
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u4, '!use luck')] })
  assert.equal(econDb.get('628555333').luck_active_uses, 8, '!use luck menambah 8x main')
  assert.equal(econDb.get('628555333').luck_charges, 0, 'Stok berkurang 1 saat !use')
  assert.ok(econMsgs.at(-1).text.includes('BOOST LUCK AKTIF'))

  // !use luck tanpa stok -> NO_STOCK
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u4, '!use luck')] })
  assert.ok(econMsgs.at(-1).text.includes('tidak punya'))

  // Coinflip dengan luck_active -> boost berlaku, luck_active di-reset
  await runCoinflip(
    {
      sender: u4,
      senderNumber: '628555333',
      prefix: '!',
      config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' },
      reply: async (t) => econSock.sendMessage(u4, { text: t }),
      logger,
    },
    { side: 'head', betToken: '10k' },
    { flip: (choice, boosted) => (boosted ? choice : 'tail') },
  )
  assert.equal(econDb.get('628555333').luck_active_uses, 7, 'jatah berkurang 1 per cf')
  assert.ok(econMsgs.at(-1).text.includes('Boost Luck +4.6% aktif'))

  // Beli Joran Tier 1 (50k) -> mancing -> cooldown 3 menit -> upgrade Tier 3 (650k)
  await runShopUser(buyCmd, ['joran1'])
  assert.equal(econDb.get('628555333').rod_tier, 1)
  const balBeforeFish1 = econDb.get('628555333').balance
  await runShopUser(fishCmd, [])
  const fish1Gain = econDb.get('628555333').balance - balBeforeFish1
  assert.ok(fish1Gain >= 4_000 && fish1Gain <= 22_000, 'Hasil mancing Tier 1 harus 4rb-22rb')
  assert.ok(econMsgs.at(-1).text.includes('Joran Kayu'))

  // Cooldown 3 menit menolak mancing beruntun
  await runShopUser(fishCmd, [])
  assert.ok(econMsgs.at(-1).text.includes('Umpan lagi disiapkan'))

  // Upgrade ke Joran Tier 3 setelah 3 menit
  await runShopUser(buyCmd, ['joran3'])
  assert.equal(econDb.get('628555333').rod_tier, 3)
  simNowMs += 180_000
  const balBeforeFish3 = econDb.get('628555333').balance
  await runShopUser(fishCmd, [])
  const fish3Gain = econDb.get('628555333').balance - balBeforeFish3
  assert.ok(fish3Gain >= 30_000 && fish3Gain <= 90_000, 'Hasil mancing Tier 3 harus 30rb-90rb')
  assert.ok(econMsgs.at(-1).text.includes('Joran Sultan'))
  assert.ok(rollFishForTier(2).price >= 12_000 && rollFishForTier(2).price <= 55_000)

  // !profil / !profile (diri sendiri & @mention user lain)
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(u4, '!profil')] })
  const selfProf = econMsgs.at(-1).text
  assert.ok(selfProf.includes('PROFIL PEMAIN'))
  assert.ok(selfProf.includes('Joran Sultan (Tier 3)'))
  assert.ok(selfProf.includes('Boost Pinjaman : *1x*'))
  assert.ok(selfProf.includes('Boost Luck (!cf): *0x* (aktif 7x main)'))
  assert.ok(selfProf.includes(formatRupiah(472_500)))

  await econHandler(econSock, {
    type: 'notify',
    messages: [
      {
        key: { remoteJid: u2, fromMe: false, id: 'PROF_TARGET' },
        message: {
          extendedTextMessage: {
            text: '!profile @628555000',
            contextInfo: { mentionedJid: [u1] },
          },
        },
      },
    ],
  })
  const targetProf = econMsgs.at(-1).text
  assert.ok(targetProf.includes('@628555000') && targetProf.includes('*7* poin'))

  // 23. Minigame reward (1 poin = Rp1.000), !slot, !dice, !bank/!depo/!wd, & !rob + gembok
  const balBeforeMini = econDb.get('628555000').balance
  const miniReward1 = await rewardMinigame({ sender: u1, senderNumber: '628555000', config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' } }, 1)
  const miniReward2 = await rewardMinigame({ sender: u1, senderNumber: '628555000', config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' } }, 2)
  assert.equal(miniReward1, 1000)
  assert.equal(miniReward2, 2000)
  assert.equal(econDb.get('628555000').balance, balBeforeMini + 3000)

  // !slot: evaluasi & runSlot (jackpot, 2 sama, kalah)
  assert.equal(evaluateSlotSpin(['💎', '💎', '💎'], 1000).payout, 12000)
  assert.equal(evaluateSlotSpin(['🍒', '🍒', '🍋'], 1000).payout, 1400)
  assert.equal(evaluateSlotSpin(['🍒', '🍋', '🍇'], 1000).payout, 0)

  const slotBal0 = econDb.get('628555000').balance
  await runSlot(cfCtx, '10k', { spin: () => ['💎', '💎', '💎'] })
  assert.equal(econDb.get('628555000').balance, slotBal0 + 110_000)
  await runSlot(cfCtx, '10k', { spin: () => ['🍒', '🍋', '🍇'] })
  assert.equal(econDb.get('628555000').balance, slotBal0 + 100_000)

  // !dice: argumen fleksibel, angka 1-6 (5x), besar/kecil/genap/ganjil (2x)
  assert.equal(parseDiceArgs(['10k', '6'])?.choice.mult, 5)
  assert.equal(parseDiceArgs(['besar', '10k'])?.choice.type, 'high')
  const diceBal0 = econDb.get('628555000').balance
  await runDice(cfCtx, parseDiceArgs(['5k', '6']), { roll: () => 6 })
  assert.equal(econDb.get('628555000').balance, diceBal0 + 20_000)
  await runDice(cfCtx, parseDiceArgs(['kecil', '5k']), { roll: () => 5 })
  assert.equal(econDb.get('628555000').balance, diceBal0 + 15_000)

  // !bank, !depo, !wd + !top bal mencakup saldo bank
  const robberJid = '628555444@s.whatsapp.net'
  const victimJid = '628555555@s.whatsapp.net'
  econDb.set('628555444', { player_id: '628555444', jid: robberJid, balance: 100_000, bank_balance: 0, padlocks: 0 })
  econDb.set('628555555', { player_id: '628555555', jid: victimJid, balance: 200_000, bank_balance: 0, padlocks: 0 })

  await econHandler(econSock, { type: 'notify', messages: [makeMsg(victimJid, '!depo 100k')] })
  assert.equal(econDb.get('628555555').balance, 100_000)
  assert.equal(econDb.get('628555555').bank_balance, 100_000)
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(victimJid, '!bank')] })
  assert.ok(econMsgs.at(-1).text.includes('BRANKAS BANK') && econMsgs.at(-1).text.includes('Rp200.000'))
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(victimJid, '!wd 20k')] })
  assert.equal(econDb.get('628555555').balance, 120_000)
  assert.equal(econDb.get('628555555').bank_balance, 80_000)

  // Beli Gembok (55k) -> digagalkan gembok (gembok pecah, pelaku didenda 15k)
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(victimJid, '!buy gembok')] })
  assert.equal(econDb.get('628555555').balance, 65_000)
  assert.equal(econDb.get('628555555').padlocks, 1)

  const robCtx = {
    sender: robberJid,
    senderNumber: '628555444',
    prefix: '!',
    config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' },
    reply: (content) => econSock.sendMessage(robberJid, typeof content === 'string' ? { text: content } : content),
    logger,
  }
  await runRob(robCtx, victimJid, { success: true, stealPct: 25, nowMs: simNowMs })
  assert.ok(econMsgs.at(-1).text.includes('DIGAGALKAN GEMBOK'))
  assert.equal(econDb.get('628555555').padlocks, 0)
  assert.equal(econDb.get('628555444').balance, 85_000)

  // Cooldown rob 10 menit menolak rob beruntun
  await runRob(robCtx, victimJid, { success: true, stealPct: 25, nowMs: simNowMs })
  assert.ok(econMsgs.at(-1).text.includes('baru saja beraksi'))

  // Setelah 10 menit -> rob berhasil (25% dari 65k tunai = 16.250; bank 80k tetap aman!)
  simNowMs += 600_000
  await runRob(robCtx, victimJid, { success: true, stealPct: 25, nowMs: simNowMs })
  assert.ok(econMsgs.at(-1).text.includes('ROB BERHASIL') && econMsgs.at(-1).text.includes('Rp16.250'))
  assert.equal(econDb.get('628555444').balance, 101_250)
  assert.equal(econDb.get('628555555').balance, 48_750)
  assert.equal(econDb.get('628555555').bank_balance, 80_000)

  // Target cooldown 30 menit menolak perampok lain setelah korban baru dirampok
  await runRob(
    { ...robCtx, sender: u1, senderNumber: '628555000' },
    victimJid,
    { success: true, stealPct: 20, nowMs: simNowMs },
  )
  assert.ok(econMsgs.at(-1).text.includes('baru saja dirampok'))

  // Gagal tertangkap polisi -> pelaku kena denda 20%, masuk ke korban
  simNowMs += 1_800_000
  await runRob(robCtx, victimJid, { success: false, nowMs: simNowMs })
  assert.ok(econMsgs.at(-1).text.includes('TERTANGKAP POLISI'))
  assert.equal(econDb.get('628555444').balance, 81_000)
  assert.equal(econDb.get('628555555').balance, 69_000)

  // Bunga bank +1.5% per jam (compounded)
  const saverJid = '628555666@s.whatsapp.net'
  econDb.set('628555666', { player_id: '628555666', jid: saverJid, balance: 100_000, bank_balance: 0, bank_interest_at: null })
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(saverJid, '!depo 100k')] })
  assert.equal(econDb.get('628555666').bank_balance, 100_000)

  // < 1 jam -> belum ada bunga
  simNowMs += 30 * 60_000
  await bankCmd.run({
    sender: saverJid,
    senderNumber: '628555666',
    prefix: '!',
    args: [],
    config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' },
    reply: (content) => econSock.sendMessage(saverJid, typeof content === 'string' ? { text: content } : content),
    logger,
  })
  assert.equal(econDb.get('628555666').bank_balance, 100_000)

  // +2 jam total (2.5 jam dari depo) -> bunga 2 jam: 100.000 -> 101.500 -> 103.022 (+Rp3.022)
  simNowMs += 2 * 3_600_000
  await bankCmd.run({
    sender: saverJid,
    senderNumber: '628555666',
    prefix: '!',
    args: [],
    config: { supabaseUrl: 'https://test.supabase.co', supabaseKey: 'test-key' },
    reply: (content) => econSock.sendMessage(saverJid, typeof content === 'string' ? { text: content } : content),
    logger,
  })
  assert.equal(econDb.get('628555666').bank_balance, 103_022)
  assert.ok(econMsgs.at(-1).text.includes('+Rp3.022') && econMsgs.at(-1).text.includes('2 jam'))

  // +30 menit lagi (genap 3 jam dari depo) + !wd all -> bunga jam ke-3 ikut cair (103.022 + 1.545 = 104.567)
  simNowMs += 30 * 60_000
  await econHandler(econSock, { type: 'notify', messages: [makeMsg(saverJid, '!wd all')] })
  assert.equal(econDb.get('628555666').bank_balance, 0)
  assert.equal(econDb.get('628555666').balance, 104_567)
  assert.ok(econMsgs.at(-1).text.includes('+Rp1.545'))

  // 24. LID resolution: owner pakai @lid (participantAlt / lidMapping) & target @lid -> phone number + !tf nomor langsung
  const ownerLid = '999000111@lid'
  const targetLid = '999000222@lid'
  const lidSock = {
    ...econSock,
    signalRepository: {
      lidMapping: {
        getPNForLID: async (lid) => (lid === targetLid ? '628555777@s.whatsapp.net' : null),
      },
    },
    groupMetadata: async () => ({
      id: '1203630001@g.us',
      participants: [
        { id: ownerLid, phoneNumber: '628111000@s.whatsapp.net', lid: ownerLid, admin: 'admin' },
        { id: targetLid, phoneNumber: '628555777@s.whatsapp.net', lid: targetLid, admin: null },
      ],
    }),
  }
  const lidHandler = createHandler({
    commands: new Map([
      ['transfer', transferCmd],
      ['tf', transferCmd],
    ]),
    config: {
      prefix: '!',
      prefixes: ['!'],
      ownerNumbers: ['628111000', '628111001'],
      readMessages: false,
      supabaseUrl: 'https://test.supabase.co',
      supabaseKey: 'test-key',
    },
    logger,
  })
  econDb.set('628555777', { player_id: '628555777', jid: '628555777@s.whatsapp.net', balance: 10_000 })
  await lidHandler(lidSock, {
    type: 'notify',
    messages: [
      {
        key: {
          remoteJid: '1203630001@g.us',
          participant: ownerLid,
          participantAlt: '628111000@s.whatsapp.net',
          fromMe: false,
          id: 'lid-tf-1',
        },
        message: {
          extendedTextMessage: {
            text: '!tf @999000222 50k',
            contextInfo: { mentionedJid: [targetLid] },
          },
        },
      },
    ],
  })
  assert.ok(econMsgs.at(-1).text.includes('OWNER TRANSFER BERHASIL'))
  assert.equal(econDb.get('628555777').balance, 60_000)

  await lidHandler(lidSock, {
    type: 'notify',
    messages: [
      {
        key: { remoteJid: ownerLid, remoteJidAlt: '628111001@s.whatsapp.net', fromMe: false, id: 'lid-tf-2' },
        message: { conversation: '!tf 0855577700 25k' },
      },
    ],
  })
  assert.ok(econMsgs.at(-1).text.includes('OWNER TRANSFER BERHASIL'))
  assert.equal(econDb.get('62855577700').balance, 25_000)
} finally {
  globalThis.fetch = prevFetchEcon
}

console.log('OK: cooldown & sequential queue verified')
