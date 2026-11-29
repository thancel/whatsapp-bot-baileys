import { resolveTargets, validTargets } from '../lib/group.js'

export default {
  name: 'kick',
  aliases: ['tendang'],
  category: 'Grup',
  description: 'Keluarkan anggota (tag/reply)',
  groupOnly: true,
  adminOnly: true,
  botAdminRequired: true,
  async run(ctx) {
    const rawTargets = resolveTargets(ctx)
    if (!rawTargets.length) {
      return ctx.reply(`ℹ️ Format: tag atau reply anggota yang mau dikeluarkan, lalu kirim *${ctx.prefix}kick*.`)
    }

    const targets = validTargets(ctx)
    if (!targets.length) {
      return ctx.reply('❌ Tidak bisa menargetkan bot atau diri sendiri.')
    }

    try {
      await ctx.sock.groupParticipantsUpdate(ctx.chat, targets, 'remove')
      await ctx.reply(`✅ ${targets.length} anggota dikeluarkan dari grup.`)
    } catch (error) {
      ctx.logger.error({ err: error }, 'Gagal mengeluarkan anggota')
      await ctx.reply('❌ Gagal mengeluarkan anggota. Pastikan bot adalah admin grup.')
    }
  },
}
