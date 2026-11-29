import { downloadMediaMessage, getContentType } from '@whiskeysockets/baileys'
import { convertMedia } from '../lib/downloader.js'
import { unwrapMessage } from '../lib/utils.js'

export default {
  name: 'vn',
  aliases: ['tovn', 'ptt'],
  category: 'Media',
  description: 'Ubah video/audio jadi Voice Note (kirim/reply media)',
  cooldown: 5,
  queue: 'media',
  async run(ctx) {
    const target = ctx.quoted ?? ctx.msg
    const inner = unwrapMessage(target.message)
    const type = getContentType(inner)

    if (type !== 'videoMessage' && type !== 'audioMessage') {
      return ctx.reply(`Kirim atau reply video/audio dengan *${ctx.prefix}vn*.`)
    }

    await ctx.react('⏳')

    try {
      const buffer = await downloadMediaMessage(target, 'buffer', {}, {
        logger: ctx.logger,
        reuploadRequest: ctx.sock.updateMediaMessage,
      })
      const ext = type === 'videoMessage' ? 'mp4' : 'ogg'
      const opus = await convertMedia(buffer, ext, 'ogg', (input, output) => [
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
      ctx.logger.error({ err: error }, 'Gagal membuat Voice Note')
      await ctx.react('❌')
      await ctx.reply('❌ Gagal mengubah media menjadi Voice Note.')
    }
  },
}
