import { randomInt } from 'node:crypto'
import { claimWork, economyErrorMessage, formatDuration, formatRupiah } from '../lib/economy.js'

const JOBS = [
  'ojol keliling kota',
  'barista warung kopi',
  'kasir minimarket',
  'desainer logo dadakan',
  'kurir paket ekspres',
  'admin olshop',
  'montir bengkel',
  'freelance ngoding',
]

export default {
  name: 'work',
  aliases: ['kerja'],
  category: 'Economy',
  description: 'Kerja untuk dapat saldo Rupiah (cooldown 10 menit)',
  cooldown: 3,
  async run(ctx) {
    let res
    try {
      res = await claimWork(ctx)
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Gagal menjalankan work')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }

    if (!res?.worked) {
      const nextMs = res?.next_work_at ? Date.parse(res.next_work_at) : Date.now() + 1000
      const waitText = formatDuration(Math.max(1000, nextMs - Date.now()))
      return ctx.reply(
        `⏳ Kamu masih capek! Bisa kerja lagi dalam *${waitText}*.\n💵 Saldo: *${formatRupiah(res?.balance)}*`,
      )
    }

    const job = JOBS[randomInt(0, JOBS.length)]
    await ctx.reply(
      [
        '💼 *KERJA SELESAI!*',
        '',
        `🛠️ Tugas  : Jadi ${job}`,
        `➕ Upah   : *+${formatRupiah(res.amount)}*`,
        `💵 Saldo  : *${formatRupiah(res.balance)}*`,
        `⏳ Cooldown: 10 menit`,
      ].join('\n'),
    )
  },
}
