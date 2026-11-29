import {
  ROB_MIN_BALANCE,
  economyErrorMessage,
  formatDuration,
  formatRupiah,
  robPlayer,
} from '../lib/economy.js'
import { isBotJid, resolveTargets, validTargets } from '../lib/group.js'
import { jidToNumber } from '../lib/utils.js'

export async function runRob(ctx, targetJid, opts = {}) {
  const res = await (opts.rob || robPlayer)(ctx, targetJid, opts)

  if (!res.ok) {
    if (res.reason === 'SELF_ROB') {
      await ctx.reply('❌ Tidak bisa merampok diri sendiri.')
    } else if (res.reason === 'COOLDOWN') {
      const waitMs = Math.max(1000, Date.parse(res.nextRobAt) - (opts.nowMs ?? Date.now()))
      await ctx.reply(`⏳ Kamu baru saja beraksi. Tunggu *${formatDuration(waitMs)}* lagi untuk *${ctx.prefix}rob*.`)
    } else if (res.reason === 'ATTACKER_POOR') {
      await ctx.reply(
        `❌ Butuh minimal *${formatRupiah(ROB_MIN_BALANCE)}* saldo tunai sebagai jaminan denda untuk merampok.`,
      )
    } else if (res.reason === 'TARGET_POOR') {
      await ctx.reply({
        text: `ℹ️ @${jidToNumber(targetJid)} sedang tidak punya cukup uang tunai (minimal *${formatRupiah(ROB_MIN_BALANCE)}*).`,
        mentions: [targetJid],
      })
    } else if (res.reason === 'TARGET_COOLDOWN') {
      const waitMs = Math.max(1000, Date.parse(res.nextRobbedAt) - (opts.nowMs ?? Date.now()))
      await ctx.reply({
        text: `🛡️ @${jidToNumber(targetJid)} baru saja dirampok. Tunggu *${formatDuration(waitMs)}* lagi.`,
        mentions: [targetJid],
      })
    } else if (res.reason === 'PADLOCKED') {
      await ctx.reply({
        text: [
          '🔒 *AKSI DIGAGALKAN GEMBOK!*',
          '',
          `🛡️ @${jidToNumber(targetJid)} dilindungi *Gembok Keamanan*!`,
          `💸 Kamu kena denda *-${formatRupiah(res.fine)}*`,
          `💵 Saldomu : *${formatRupiah(res.attackerBalance)}*`,
        ].join('\n'),
        mentions: [targetJid],
      })
      return
    } else {
      await ctx.reply('❌ Aksi rob gagal diproses.')
    }
    return 'skip-cooldown'
  }

  if (res.robbed) {
    await ctx.reply({
      text: [
        '🥷 *ROB BERHASIL!*',
        '',
        `🎯 Korban  : @${jidToNumber(targetJid)}`,
        `💰 Dirampas: *+${formatRupiah(res.amount)}*`,
        `💵 Saldomu : *${formatRupiah(res.attackerBalance)}*`,
      ].join('\n'),
      mentions: [targetJid],
    })
  } else {
    await ctx.reply({
      text: [
        '🚔 *TERTANGKAP POLISI!*',
        '',
        `🎯 Target  : @${jidToNumber(targetJid)}`,
        `💸 Denda   : *-${formatRupiah(res.fine)}* (masuk ke korban)`,
        `💵 Saldomu : *${formatRupiah(res.attackerBalance)}*`,
      ].join('\n'),
      mentions: [targetJid],
    })
  }
}

export default {
  name: 'rob',
  aliases: ['malak', 'rampok', 'curi'],
  category: 'Economy',
  description: 'Rampok saldo tunai user lain (!rob @user)',
  cooldown: 5,
  async run(ctx) {
    const targetJid = resolveTargets(ctx)[0] || null
    if (!targetJid) {
      await ctx.reply(`🥷 Format: *${ctx.prefix}rob @user* (atau reply pesan target).`)
      return 'skip-cooldown'
    }

    if (isBotJid(ctx, targetJid)) {
      await ctx.reply('❌ Tidak bisa merampok bot.')
      return 'skip-cooldown'
    }

    if (!validTargets(ctx).length) {
      await ctx.reply('❌ Tidak bisa merampok diri sendiri.')
      return 'skip-cooldown'
    }

    try {
      return await runRob(ctx, targetJid)
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Error saat rob')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }
  },
}
