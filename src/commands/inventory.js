import { economyErrorMessage, getBalance } from '../lib/economy.js'
import { resolveTargets } from '../lib/group.js'
import { jidToNumber } from '../lib/utils.js'

const ROD_LABEL = ['Belum punya', 'Joran Kayu (Tier 1)', 'Joran Carbon (Tier 2)', 'Joran Sultan (Tier 3)']

export default {
  name: 'inventory',
  aliases: ['inv', 'tas'],
  category: 'Economy',
  description: 'Lihat isi tas / inventaris item & status boost',
  cooldown: 3,
  async run(ctx) {
    const targetJid = resolveTargets(ctx)[0] || null

    let bal
    try {
      bal = await getBalance(ctx, targetJid)
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Gagal memuat inventaris')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }

    const label = targetJid ? `@${jidToNumber(targetJid)}` : `*${ctx.msg?.pushName || 'Kamu'}*`
    const luckStatus = bal.luckActiveUses > 0 ? ` *(Aktif: ${bal.luckActiveUses}x main)*` : ''
    const loanStatus = bal.loanBoostActive ? ' *(Aktif)*' : ''
    const payoutStatus = bal.payoutBoostUses > 0 ? ` *(Aktif: ${bal.payoutBoostUses}x klaim)*` : ''

    const lines = [
      '🎒 *INVENTARIS PEMAIN*',
      '',
      `👤 Pemilik : ${label}`,
      `🎣 Joran   : *${ROD_LABEL[bal.rodTier] || `Tier ${bal.rodTier}`}*`,
      `🔒 Gembok  : *${bal.padlocks}x*`,
      `⚡ Boost Pinjaman : *${bal.loanBoost}x*${loanStatus}`,
      `🍀 Boost Luck     : *${bal.luckCharges}x*${luckStatus}`,
      `💸 Payout Boost   : *${bal.payoutBoost}x*${payoutStatus}`,
      '',
      `Pakai item: *${ctx.prefix}use <nama>* • Beli item: *${ctx.prefix}shop*`,
    ]

    await ctx.reply({
      text: lines.join('\n'),
      ...(targetJid ? { mentions: [targetJid] } : {}),
    })
  },
}
