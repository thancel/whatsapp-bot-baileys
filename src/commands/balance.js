import { economyErrorMessage, formatRupiah, getBalance } from '../lib/economy.js'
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
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Gagal mengambil balance')
      return ctx.reply(economyErrorMessage(error))
    }

    const label = targetJid ? `@${jidToNumber(targetJid)}` : `*${ctx.msg?.pushName || 'Kamu'}*`
    const lines = [
      `💰 *BALANCE*`,
      '',
      `👤 Pemain : ${label}`,
      `💵 Saldo  : *${formatRupiah(data.balance)}*`,
      '',
      `Ketik *${ctx.prefix}daily* / *${ctx.prefix}work* untuk tambah saldo.`,
    ]

    await ctx.reply({
      text: lines.join('\n'),
      ...(targetJid ? { mentions: [targetJid] } : {}),
    })
  },
}
