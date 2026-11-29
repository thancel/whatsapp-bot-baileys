import { resolveTargets, validTargets } from '../lib/group.js'

export default {
  name: 'promote',
  aliases: ['jadikanadmin'],
  category: 'Grup',
  description: 'Jadikan anggota admin (tag/reply)',
  groupOnly: true,
  adminOnly: true,
  botAdminRequired: true,
  async run(ctx) {
    const rawTargets = resolveTargets(ctx)
    if (!rawTargets.length) {
      return ctx.reply(`ℹ️ Format: tag atau reply anggota yang mau dijadikan admin, lalu kirim *${ctx.prefix}promote*.`)
    }

    const targets = validTargets(ctx)
    if (!targets.length) {
      return ctx.reply('❌ Tidak bisa menargetkan bot atau diri sendiri.')
    }

    try {
      await ctx.sock.groupParticipantsUpdate(ctx.chat, targets, 'promote')
      await ctx.reply(`✅ ${targets.length} anggota dijadikan admin.`)
    } catch (error) {
      ctx.logger.error({ err: error }, 'Gagal menjadikan admin')
      await ctx.reply('❌ Gagal menjadikan admin. Pastikan bot adalah admin grup.')
    }
  },
}
