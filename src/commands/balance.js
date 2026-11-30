import { economyErrorMessage, formatRupiah, getBalance, getBankStatus } from '../lib/economy.js'
import { resolveTargets } from '../lib/group.js'
import { jidToNumber } from '../lib/utils.js'

export default {
  name: 'balance',
  aliases: ['bal', 'cash'],
  category: 'Economy',
  description: 'Cek saldo Rupiah kamu atau user lain',
  cooldown: 3,
  async run(ctx) {
    const targetJid = resolveTargets(ctx)[0] || null

    let data
    try {
      data = await getBalance(ctx, targetJid)
      if (data.bankBalance > 0) {
        const bank = await getBankStatus(ctx, targetJid)
        data = { ...data, bankBalance: bank.bankBalance }
      }
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Gagal mengambil balance')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }

    const label = targetJid ? `@${jidToNumber(targetJid)}` : `*${ctx.msg?.pushName || 'Kamu'}*`
    const items = [
      data.bankBalance > 0 ? `🏛️ Bank   : *${formatRupiah(data.bankBalance)}*` : '',
      data.loanPrincipal > 0 ? `🏦 Hutang : *${formatRupiah(data.loanPrincipal)}*` : '',
      data.rodTier > 0 ? `🎣 Joran  : *Tier ${data.rodTier}*` : '',
      data.padlocks > 0 ? `🔒 Gembok : *${data.padlocks}x*` : '',
      data.loanBoost > 0 ? `⚡ Boost Pinjaman : *${data.loanBoost}x*` : '',
      data.luckCharges > 0 ? `🍀 Boost Luck : *${data.luckCharges}x*${data.luckActiveUses > 0 ? ` (aktif ${data.luckActiveUses}x main)` : ''}` : '',
      data.payoutBoost > 0 ? `💸 Payout Boost : *${data.payoutBoost}x*${data.payoutBoostUses > 0 ? ` (aktif ${data.payoutBoostUses}x klaim)` : ''}` : '',
    ].filter(Boolean)

    const lines = [
      `💰 *BALANCE*`,
      '',
      `👤 Pemain : ${label}`,
      `💵 Saldo  : *${formatRupiah(data.balance)}*`,
      ...items,
      '',
      `Ketik *${ctx.prefix}daily*, *${ctx.prefix}work*, atau *${ctx.prefix}shop*.`,
    ]

    await ctx.reply({
      text: lines.join('\n'),
      ...(targetJid ? { mentions: [targetJid] } : {}),
    })
  },
}
