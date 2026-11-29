import { resolveTargets, validTargets } from '../lib/group.js'

export default {
  name: 'demote',
  aliases: ['cabutadmin'],
  category: 'Grup',
  description: 'Cabut status admin (tag/reply)',
  groupOnly: true,
  adminOnly: true,
  botAdminRequired: true,
  async run(ctx) {
    const rawTargets = resolveTargets(ctx)
    if (!rawTargets.length) {
      return ctx.reply(`ℹ️ Format: tag atau reply admin yang mau dicabut, lalu kirim *${ctx.prefix}demote*.`)
    }

    const targets = validTargets(ctx)
    if (!targets.length) {
      return ctx.reply('❌ Tidak bisa menargetkan bot atau diri sendiri.')
    }

    try {
      await ctx.sock.groupParticipantsUpdate(ctx.chat, targets, 'demote')
      await ctx.reply(`✅ Status admin ${targets.length} anggota dicabut.`)
    } catch (error) {
      ctx.logger.error({ err: error }, 'Gagal mencabut admin')
      await ctx.reply('❌ Gagal mencabut status admin. Pastikan bot adalah admin grup.')
    }
  },
}
