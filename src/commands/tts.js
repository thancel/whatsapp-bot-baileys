import { convertMedia } from '../lib/downloader.js'
import { getText } from '../lib/utils.js'

const LANG_NAMES = {
  id: 'Indonesia',
  en: 'Inggris',
  ja: 'Jepang',
  ko: 'Korea',
  ar: 'Arab',
  zh: 'Mandarin (CN)',
  'zh-cn': 'Mandarin (CN)',
  'zh-tw': 'Mandarin (TW)',
  es: 'Spanyol',
  fr: 'Prancis',
  de: 'Jerman',
  it: 'Italia',
  pt: 'Portugis',
  ru: 'Rusia',
  hi: 'Hindi',
  th: 'Thailand',
  vi: 'Vietnam',
  ms: 'Melayu',
  nl: 'Belanda',
  tr: 'Turki',
  tl: 'Tagalog',
}

const MAX_CHARS = 200 // ponytail: single-chunk 200-char TTS; split & concat chunks if longer texts are needed

export function parseTtsInput(args, argsText, quotedText) {
  const first = (args[0] || '').toLowerCase()
  const hasLang = Object.hasOwn(LANG_NAMES, first) && (args.length > 1 || Boolean(quotedText))
  const lang = hasLang ? (first === 'zh' ? 'zh-CN' : first.replace(/-(cn|tw)$/, (m) => m.toUpperCase())) : 'id'
  const text = (hasLang ? (args.length > 1 ? args.slice(1).join(' ') : quotedText) : (argsText || quotedText)).trim()
  return { lang, text }
}

function formatTtsHelp(prefix) {
  const langs = Object.entries(LANG_NAMES)
    .map(([code, name]) => `• \`${code}\` — ${name}`)
    .join('\n')

  return [
    '🗣️ *TEXT TO SPEECH (TTS)*',
    '',
    `Contoh: *${prefix}tts halo semua*, *${prefix}tts en hello*, atau reply teks dengan *${prefix}tts*`,
    '',
    '*Daftar Bahasa:*',
    langs,
  ].join('\n')
}

export default {
  name: 'tts',
  aliases: ['say', 'voice'],
  category: 'Utilitas',
  description: 'Ubah teks jadi Voice Note (contoh: !tts halo atau !tts en hello)',
  cooldown: 5,
  queue: 'media',
  async run(ctx) {
    const quotedText = getText(ctx.quoted?.message).trim()
    const { lang, text } = parseTtsInput(ctx.args, ctx.argsText, quotedText)

    if (!text) {
      await ctx.reply(formatTtsHelp(ctx.prefix))
      return 'skip-cooldown'
    }
    if (text.length > MAX_CHARS) {
      await ctx.reply(`❌ Teks terlalu panjang (maksimal ${MAX_CHARS} karakter).`)
      return 'skip-cooldown'
    }

    await ctx.react('⏳')

    try {
      const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(text)}`
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)

      const mp3 = Buffer.from(await res.arrayBuffer())
      if (!mp3.length) throw new Error('Audio kosong')

      const opus = await convertMedia(mp3, 'mp3', 'ogg', (input, output) => [
        '-i',
        input,
        '-vn',
        '-c:a',
        'libopus',
        '-b:a',
        '64k',
        '-ar',
        '48000',
        '-ac',
        '1',
        output,
      ])

      await ctx.sock.sendMessage(
        ctx.chat,
        { audio: opus, mimetype: 'audio/ogg; codecs=opus', ptt: true },
        { quoted: ctx.msg },
      )
      await ctx.react('✅')
    } catch (error) {
      ctx.logger.error({ err: error }, 'Gagal membuat TTS')
      await ctx.react('❌')
      await ctx.reply('❌ Gagal mengubah teks menjadi suara.')
    }
  },
}
