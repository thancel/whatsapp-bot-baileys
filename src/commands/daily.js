import {
  claimDaily,
  economyErrorMessage,
  formatDuration,
  formatRupiah,
  getNextDailyResetMs,
  randomDailyAmount,
} from '../lib/economy.js'

export default {
  name: 'daily',
  aliases: ['claim'],
  category: 'Economy',
  description: 'Klaim saldo harian Rp50rb-100rb (reset jam 12:00 WIB)',
  cooldown: 3,
  async run(ctx) {
    let res
    const reward = randomDailyAmount()
    try {
      res = await claimDaily(ctx, reward)
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Gagal klaim daily')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }

    const nextResetMs = res?.next_reset_at ? Date.parse(res.next_reset_at) : getNextDailyResetMs()
    const waitText = formatDuration(Math.max(1000, nextResetMs - Date.now()))

    if (!res?.claimed) {
      const streakLine = res?.streak > 0 ? `\n🔥 Streak: *${res.streak} hari*` : ''
      return ctx.reply(
        `⏳ Daily hari ini sudah diklaim!\nReset jam *12:00 WIB* (*${waitText}* lagi).${streakLine}\n💵 Saldo: *${formatRupiah(res?.balance)}*`,
      )
    }

    const bonusNote = res?.streak_bonus > 0 ? ` (+${formatRupiah(res.streak_bonus)} bonus streak)` : ''
    await ctx.reply(
      [
        '🎁 *DAILY BERHASIL DIKLAIM!*',
        '',
        `➕ Dapat  : *+${formatRupiah(res.amount ?? reward)}*${bonusNote}`,
        `🔥 Streak : *${res.streak ?? 1} hari*`,
        `💵 Saldo  : *${formatRupiah(res.balance)}*`,
        `🕛 Reset  : 12:00 WIB (${waitText} lagi)`,
      ].join('\n'),
    )
  },
}
