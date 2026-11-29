import {
  DAILY_AMOUNT,
  claimDaily,
  economyErrorMessage,
  formatDuration,
  formatRupiah,
  getNextDailyResetMs,
} from '../lib/economy.js'

export default {
  name: 'daily',
  aliases: ['claim'],
  category: 'Economy',
  description: 'Klaim saldo harian (reset tiap jam 12:00 WIB)',
  cooldown: 3,
  async run(ctx) {
    let res
    try {
      res = await claimDaily(ctx, DAILY_AMOUNT)
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Gagal klaim daily')
      return ctx.reply(economyErrorMessage(error))
    }

    const nextResetMs = res?.next_reset_at ? Date.parse(res.next_reset_at) : getNextDailyResetMs()
    const waitText = formatDuration(Math.max(1000, nextResetMs - Date.now()))

    if (!res?.claimed) {
      return ctx.reply(
        `⏳ Daily hari ini sudah diklaim!\nReset jam *12:00 WIB* (*${waitText}* lagi).\n💵 Saldo: *${formatRupiah(res?.balance)}*`,
      )
    }

    await ctx.reply(
      [
        '🎁 *DAILY BERHASIL DIKLAIM!*',
        '',
        `➕ Dapat  : *+${formatRupiah(res.amount ?? DAILY_AMOUNT)}*`,
        `💵 Saldo  : *${formatRupiah(res.balance)}*`,
        `🕛 Reset  : 12:00 WIB (${waitText} lagi)`,
      ].join('\n'),
    )
  },
}
