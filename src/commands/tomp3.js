import { downloadMediaMessage, getContentType } from '@whiskeysockets/baileys'
import { convertMedia } from '../lib/downloader.js'
import { unwrapMessage } from '../lib/utils.js'

export default {
  name: 'tomp3',
  aliases: ['toaudio', 'mp3'],
  category: 'Media',
  description: 'Ekstrak audio MP3 dari video/audio (kirim/reply media)',
  cooldown: 5,
  queue: 'media',
  async run(ctx) {
    const target = ctx.quoted ?? ctx.msg
    const inner = unwrapMessage(target.message)
    const type = getContentType(inner)

    if (type !== 'videoMessage' && type !== 'audioMessage') {
      await ctx.reply(`🎵 Format: kirim/reply video atau audio dengan *${ctx.prefix}tomp3*.`)
      return 'skip-cooldown'
    }

    await ctx.react('⏳')

    try {
      const buffer = await downloadMediaMessage(target, 'buffer', {}, {
        logger: ctx.logger,
        reuploadRequest: ctx.sock.updateMediaMessage,
      })
      const ext = type === 'videoMessage' ? 'mp4' : 'ogg'
      const mp3 = await convertMedia(buffer, ext, 'mp3', (input, output) => [
        '-i',
        input,
        '-vn',
        '-acodec',
        'libmp3lame',
        '-b:a',
        '192k',
        output,
      ])

      await ctx.sock.sendMessage(
        ctx.chat,
        { audio: mp3, mimetype: 'audio/mpeg', fileName: 'audio.mp3', ptt: false },
        { quoted: ctx.msg },
      )
      await ctx.react('✅')
    } catch (error) {
      ctx.logger.error({ err: error }, 'Gagal konversi ke MP3')
      await ctx.react('❌')
      await ctx.reply('❌ Gagal mengekstrak audio MP3.')
    }
  },
}
