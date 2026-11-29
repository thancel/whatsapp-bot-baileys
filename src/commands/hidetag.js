import { isBotJid } from '../lib/group.js'

export default {
  name: 'hidetag',
  aliases: ['h'],
  category: 'Grup',
  description: 'Tag semua anggota tanpa menampilkan daftar',
  groupOnly: true,
  adminOnly: true,
  async run(ctx) {
    const meta = await ctx.getGroupMetadata()
    const mentions = meta.participants
      .filter((p) => !isBotJid(ctx, p.id, meta))
      .map((p) => p.id)
    const body = ctx.argsText || 'Halo semua!'

    await ctx.sock.sendMessage(
      ctx.chat,
      { text: `📢 ${body}`, mentions },
      { quoted: ctx.msg },
    )
  },
}
