import { jidToNumber } from '../lib/utils.js'

export default {
  name: 'groupinfo',
  aliases: ['ginfo', 'infogrup'],
  category: 'Grup',
  description: 'Info grup ini',
  groupOnly: true,
  async run(ctx) {
    const meta = await ctx.getGroupMetadata()
    const admins = meta.participants.filter((p) => p.admin)
    const created = meta.creation
      ? new Date(meta.creation * 1000).toLocaleDateString('id-ID', {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        })
      : '-'

    const description = (meta.desc || '-').slice(0, 300)

    const text = [
      `*${meta.subject}*`,
      '',
      `🆔 ID      : ${meta.id}`,
      `👥 Anggota : ${meta.participants.length}`,
      `👑 Admin   : ${admins.length}`,
      `📅 Dibuat  : ${created}`,
      '',
      '*Deskripsi:*',
      description,
    ].join('\n')

    await ctx.sock.sendMessage(
      ctx.chat,
      { text, mentions: admins.map((p) => p.id) },
      { quoted: ctx.msg },
    )

    if (admins.length) {
      const list = admins.map((p) => `• @${jidToNumber(p.id)}`).join('\n')
      await ctx.sock.sendMessage(
        ctx.chat,
        { text: `*Daftar admin:*\n${list}`, mentions: admins.map((p) => p.id) },
        { quoted: ctx.msg },
      )
    }
  },
}
