import { SHOP_ITEMS, economyErrorMessage, formatRupiah, getBalance } from '../lib/economy.js'

export default {
  name: 'shop',
  aliases: ['toko', 'store'],
  category: 'Economy',
  description: 'Lihat daftar item & joran di toko',
  cooldown: 3,
  async run(ctx) {
    let bal = null
    try {
      bal = await getBalance(ctx)
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Gagal memuat info toko')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }

    const owned = [
      bal.rodTier > 0 ? `🎣 Joran Tier ${bal.rodTier}` : '',
      bal.padlocks > 0 ? `🔒 Gembok (${bal.padlocks}x)` : '',
      bal.loanBoost > 0 ? `⚡ Boost Pinjaman (${bal.loanBoost}x${bal.loanBoostActive ? ' • *AKTIF*' : ''})` : '',
      bal.luckCharges > 0 ? `🍀 Boost Luck (${bal.luckCharges}x${bal.luckActive ? ' • *AKTIF*' : ''})` : '',
    ].filter(Boolean)

    const lines = [
      '🏪 *TOKO ECONOMY*',
      `💵 Saldomu: *${formatRupiah(bal.balance)}*`,
      ...(owned.length ? [`🎒 Inventaris: ${owned.join(' • ')}`] : []),
      ...(owned.some((o) => o.includes('Boost')) ? [`💡 Aktifkan: *${ctx.prefix}use boost_loan* atau *${ctx.prefix}use luck*`] : []),
      '',
      ...SHOP_ITEMS.map((item) => {
        const tag = item.rodTier > 0 && bal.rodTier >= item.rodTier ? ' ✅' : ''
        const autoTag = item.autoUse ? '' : ' 〔perlu !use〕'
        return `*${item.num}. ${item.name}*${tag}${autoTag} — *${formatRupiah(item.price)}*\n   ${item.description}`
      }),
      '',
      `Beli: *${ctx.prefix}buy <nomor/nama> [jumlah]*`,
      `Aktif: *${ctx.prefix}use boost_loan* / *${ctx.prefix}use luck*`,
      `Contoh: *${ctx.prefix}buy 1 2*, *${ctx.prefix}buy luck*, *${ctx.prefix}buy joran1*`,
    ]

    await ctx.reply(lines.join('\n'))
  },
}
