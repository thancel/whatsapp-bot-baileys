import { runtime } from '../lib/utils.js'

export default {
  name: 'ping',
  aliases: ['p'],
  category: 'Umum',
  description: 'Cek bot aktif dan kecepatan respon',
  async run(ctx) {
    const start = Date.now()
    await ctx.reply(
      `🏓 *PONG!*\n⚡ Respon : *${Date.now() - start} ms*\n⏱️ Uptime : *${runtime()}*`,
    )
  },
}
