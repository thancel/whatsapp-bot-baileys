import { downloadMediaMessage, getContentType } from '@whiskeysockets/baileys'
import sharp from 'sharp'
import { unwrapMessage } from '../lib/utils.js'

export default {
  name: 'toimg',
  aliases: ['toimage'],
  category: 'Media',
  description: 'Ubah sticker jadi gambar (reply sticker)',
  cooldown: 5,
  queue: 'sticker',
  async run(ctx) {
    const target = ctx.quoted ?? ctx.msg
    const inner = unwrapMessage(target.message)
    const type = getContentType(inner)

    if (type !== 'stickerMessage') {
      await ctx.reply(`🖼️ Format: reply sebuah sticker dengan *${ctx.prefix}toimg*.`)
      return 'skip-cooldown'
    }

    await ctx.react('⏳')

    try {
      const buffer = await downloadMediaMessage(target, 'buffer', {}, {
        logger: ctx.logger,
        reuploadRequest: ctx.sock.updateMediaMessage,
      })

      const png = await sharp(buffer).png().toBuffer()

      await ctx.sock.sendMessage(
        ctx.chat,
        { image: png, caption: '✅ *Sticker berhasil diubah menjadi gambar.*' },
        { quoted: ctx.msg },
      )
      await ctx.react('✅')
    } catch (error) {
      ctx.logger.error({ err: error }, 'Gagal mengubah sticker')
      await ctx.react('❌')
      await ctx.reply('❌ Gagal mengubah sticker menjadi gambar.')
    }
  },
}
