import { isBotJid } from '../lib/group.js'
import { jidToNumber } from '../lib/utils.js'

export default {
  name: 'tagall',
  aliases: ['everyone'],
  category: 'Grup',
  description: 'Tag semua anggota grup',
  groupOnly: true,
  adminOnly: true,
  async run(ctx) {
    const meta = await ctx.getGroupMetadata()
    const mentions = meta.participants
      .filter((p) => !isBotJid(ctx, p.id, meta))
      .map((p) => p.id)
    const body = ctx.argsText || 'Halo semua!'

    const list = mentions.map((jid) => `• @${jidToNumber(jid)}`).join('\n')

    await ctx.sock.sendMessage(
      ctx.chat,
      { text: `📢 *${body}*\n\n${list}`, mentions },
      { quoted: ctx.msg },
    )
  },
}
