import { getText } from '../lib/utils.js'

export async function translateText(text, target = 'id', source = 'auto') {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(source)}&tl=${encodeURIComponent(target)}&dt=t&q=${encodeURIComponent(text)}`
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)

  const data = await res.json()
  const translated = (data?.[0] || []).map((part) => part?.[0] || '').join('').trim()
  if (!translated) throw new Error('Hasil kosong')

  return { translated, detected: data?.[2] || source }
}

export default {
  name: 'translate',
  aliases: ['tl', 'terjemah'],
  category: 'Utilitas',
  description: 'Terjemahkan teks (contoh: !tl en selamat pagi)',
  cooldown: 3,
  async run(ctx) {
    const quotedText = getText(ctx.quoted?.message).trim()
    let target = 'id'
    let text = ''

    if (quotedText && ctx.args.length <= 1) {
      target = (ctx.args[0] || 'id').toLowerCase()
      text = quotedText
    } else if (ctx.args.length >= 2) {
      target = ctx.args[0].toLowerCase()
      text = ctx.args.slice(1).join(' ').trim()
    }

    if (!/^[a-z]{2,3}(-[a-z]{2,4})?$/i.test(target) || !text) {
      await ctx.reply(
        `🌐 Format: *${ctx.prefix}tl <kode_bahasa> <teks>* atau reply pesan dengan *${ctx.prefix}tl [kode_bahasa]*.\nContoh: *${ctx.prefix}tl en selamat pagi*`,
      )
      return 'skip-cooldown'
    }

    try {
      const { translated, detected } = await translateText(text, target)
      await ctx.reply(`🌐 *TERJEMAHAN (${detected} → ${target})*\n\n${translated}`)
    } catch (error) {
      ctx.logger.error({ err: error }, 'Gagal menerjemahkan')
      await ctx.reply('❌ Gagal menerjemahkan. Pastikan kode bahasa benar (id, en, ja, ar, ko, dll).')
    }
  },
}
