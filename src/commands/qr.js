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
      return ctx.reply(`Contoh: *${ctx.prefix}qr https://example.com* (atau reply pesan teks).`)
    }
    if (text.length > 2000) {
      return ctx.reply('❌ Teks terlalu panjang (maksimal 2000 karakter).')
    }

    try {
      const buffer = await QRCode.toBuffer(text, { width: 512, margin: 2 })
      await ctx.sock.sendMessage(ctx.chat, { image: buffer, caption: '✅ QR Code' }, { quoted: ctx.msg })
    } catch (error) {
      ctx.logger.error({ err: error }, 'Gagal membuat QR')
      await ctx.reply('❌ Gagal membuat QR code.')
    }
  },
}
