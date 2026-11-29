import {
  economyErrorMessage,
  formatRupiah,
  getBalance,
  isBetToken,
  parseBet,
  transferBalance,
} from '../lib/economy.js'
import { isBotJid, resolveTargets, validTargets } from '../lib/group.js'
import { jidToNumber } from '../lib/utils.js'

export default {
  name: 'transfer',
  aliases: ['tf', 'pay', 'kirim'],
  category: 'Economy',
  description: 'Transfer saldo Rupiah ke user lain (!tf @user 10k)',
  cooldown: 3,
  async run(ctx) {
    const targetJid = resolveTargets(ctx)[0] || null
    const amountToken = (ctx.args || []).find((a) => !a.startsWith('@')) || ''

    if (!targetJid || !amountToken) {
      await ctx.reply(
        `💸 Format: *${ctx.prefix}transfer @user <nominal>* (atau reply pesan user)\nContoh: *${ctx.prefix}tf @user 10k*, *${ctx.prefix}tf @user all*`,
      )
      return 'skip-cooldown'
    }

    if (isBotJid(ctx, targetJid)) {
      await ctx.reply('❌ Tidak bisa transfer ke bot.')
      return 'skip-cooldown'
    }

    if (!ctx.isOwner && !validTargets(ctx).length) {
      await ctx.reply('❌ Tidak bisa transfer ke diri sendiri.')
      return 'skip-cooldown'
    }

    if (!isBetToken(amountToken)) {
      await ctx.reply(`❌ Nominal tidak valid. Contoh: *${ctx.prefix}tf @user 5000*, *${ctx.prefix}tf @user 10k*.`)
      return 'skip-cooldown'
    }

    try {
      let amount
      if (/^(all|allin|half|50%)$/i.test(amountToken)) {
        const { balance } = await getBalance(ctx)
        amount = parseBet(amountToken, balance)
        if (!amount) {
          await ctx.reply(`❌ Saldo kamu *${formatRupiah(balance)}*.`)
          return 'skip-cooldown'
        }
      } else {
        amount = parseBet(amountToken)
        if (!amount) {
          await ctx.reply(`❌ Nominal transfer harus lebih dari Rp0.`)
          return 'skip-cooldown'
        }
      }

      const res = await transferBalance(ctx, targetJid, amount, { unlimited: ctx.isOwner })
      if (!res.ok) {
        if (res.reason === 'INSUFFICIENT_BALANCE') {
          await ctx.reply(
            `❌ Saldo kamu (*${formatRupiah(res.fromBalance)}*) tidak cukup untuk transfer *${formatRupiah(amount)}*.`,
          )
        } else if (res.reason === 'SELF_TRANSFER') {
          await ctx.reply('❌ Tidak bisa transfer ke diri sendiri.')
        } else {
          await ctx.reply('❌ Transfer gagal diproses.')
        }
        return 'skip-cooldown'
      }

      const lines = [
        res.unlimited ? '👑 *OWNER TRANSFER BERHASIL*' : '💸 *TRANSFER BERHASIL*',
        '',
        `👤 Penerima       : @${jidToNumber(targetJid)}`,
        `💵 Nominal        : *${formatRupiah(amount)}*`,
        `💰 Saldo Penerima : *${formatRupiah(res.toBalance)}*`,
        `💰 Sisa Saldomu   : ${res.unlimited ? '*∞ (Owner Unlimited)*' : `*${formatRupiah(res.fromBalance)}*`}`,
      ]

      await ctx.reply({ text: lines.join('\n'), mentions: [targetJid] })
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Gagal melakukan transfer')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }
  },
}
