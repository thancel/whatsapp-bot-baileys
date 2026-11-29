import { downloadMediaMessage, getContentType } from '@whiskeysockets/baileys'
import { unwrapMessage } from '../lib/utils.js'

function isViewOnce(rawMessage) {
  let current = rawMessage
  for (let i = 0; i < 5 && current; i += 1) {
    const type = getContentType(current)
    if (!type) return false
    if (type.startsWith('viewOnceMessage') || current[type]?.viewOnce) return true
    current = current[type]?.message
  }
  return false
}

export default {
  name: 'rvo',
  aliases: ['readviewonce', 'lihat'],
  category: 'Media',
  description: 'Buka pesan sekali lihat / view once (reply pesan)',
  cooldown: 5,
  async run(ctx) {
    if (!ctx.quoted) {
      return ctx.reply(`Reply pesan sekali lihat (view once) dengan *${ctx.prefix}rvo*.`)
    }

    if (!isViewOnce(ctx.contextInfo?.quotedMessage)) {
      return ctx.reply('❌ Pesan yang di-reply bukan pesan sekali lihat (view once).')
    }

    const inner = unwrapMessage(ctx.quoted.message)
    const type = getContentType(inner)
    if (type !== 'imageMessage' && type !== 'videoMessage' && type !== 'audioMessage') {
      return ctx.reply('❌ Hanya mendukung view once foto, video, atau audio.')
    }

    await ctx.react('⏳')

    try {
      const buffer = await downloadMediaMessage(ctx.quoted, 'buffer', {}, {
        logger: ctx.logger,
        reuploadRequest: ctx.sock.updateMediaMessage,
      })

      const caption = inner[type]?.caption || undefined
      const payload =
        type === 'imageMessage'
          ? { image: buffer, caption }
          : type === 'videoMessage'
            ? { video: buffer, caption }
            : { audio: buffer, mimetype: inner.audioMessage?.mimetype || 'audio/ogg; codecs=opus', ptt: Boolean(inner.audioMessage?.ptt) }

      await ctx.sock.sendMessage(ctx.chat, payload, { quoted: ctx.msg })
      await ctx.react('✅')
    } catch (error) {
      ctx.logger.error({ err: error }, 'Gagal membuka view once')
      await ctx.react('❌')
      await ctx.reply('❌ Gagal membuka pesan sekali lihat. Mungkin medianya sudah kedaluwarsa.')
    }
  },
}
