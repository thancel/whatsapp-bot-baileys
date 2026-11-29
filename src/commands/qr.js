import QRCode from 'qrcode'
import { getText } from '../lib/utils.js'

export default {
  name: 'qr',
  aliases: ['qrcode'],
  category: 'Utilitas',
  description: 'Buat gambar QR code dari teks atau link',
  cooldown: 3,
  async run(ctx) {
    const text = (ctx.argsText || getText(ctx.quoted?.message)).trim()
    if (!text) {
      await ctx.reply(
        `📱 Format: *${ctx.prefix}qr <teks/link>* (atau reply pesan teks).\nContoh: *${ctx.prefix}qr https://example.com*`,
      )
      return 'skip-cooldown'
    }
    if (text.length > 2000) {
      await ctx.reply('❌ Teks terlalu panjang (maksimal 2000 karakter).')
      return 'skip-cooldown'
    }

    try {
      const buffer = await QRCode.toBuffer(text, { width: 512, margin: 2 })
      await ctx.sock.sendMessage(ctx.chat, { image: buffer, caption: '✅ *QR Code berhasil dibuat.*' }, { quoted: ctx.msg })
    } catch (error) {
      ctx.logger.error({ err: error }, 'Gagal membuat QR')
      await ctx.reply('❌ Gagal membuat QR code.')
    }
  },
}
