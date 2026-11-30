import { economyErrorMessage, formatRupiah, getBalance, LOAN_BOOST_MULT, LUCK_USES_PER_USE, LUCK_WIN_PCT, PAYOUT_BOOST_PCT, PAYOUT_BOOST_USES, useItem } from '../lib/economy.js'

const SHOP_ITEMS = [
  { id: 'boost_loan', label: 'Boost Pinjaman', alias: ['boostloan', 'boostpinjaman', 'boostpinjam', 'pinjaman', 'loanboost', 'loan'] },
  { id: 'boost_luck', label: 'Boost Luck', alias: ['boostluck', 'luck', 'lucky', 'hoki'] },
  { id: 'boost_payout', label: 'Payout Boost', alias: ['payoutboost', 'payout', 'boostpayout', 'incomeboost', 'boostincome'] },
  { id: 'rod_1', label: 'Joran Kayu', alias: ['joran1', 'tier1', 'jorankayu', 'kayu', 'rod1'] },
  { id: 'rod_2', label: 'Joran Carbon', alias: ['joran2', 'tier2', 'jorancarbon', 'carbon', 'rod2'] },
  { id: 'rod_3', label: 'Joran Sultan', alias: ['joran3', 'tier3', 'joransultan', 'joranemas', 'sultan', 'emas', 'rod3'] },
  { id: 'padlock', label: 'Gembok Keamanan', alias: ['gembok', 'padlock', 'lock', 'proteksi', 'shield'] },
]

function parseItemArg(token = '') {
  const s = String(token).trim()
  // Coba parse sebagai nomor urut (1-7)
  const num = parseInt(s, 10)
  if (num >= 1 && num <= SHOP_ITEMS.length) {
    return SHOP_ITEMS[num - 1].id
  }
  // Coba match alias atau nama lengkap
  const lower = s.toLowerCase()
  for (const item of SHOP_ITEMS) {
    if (lower === item.id || item.alias.includes(lower)) return item.id
  }
  // Coba match teks biasa (boost_luck, boost_loan)
  for (const item of SHOP_ITEMS) {
    if (lower === item.id) return item.id
  }
  return null
}

export default {
  name: 'use',
  aliases: ['pakai', 'aktifkan'],
  category: 'Economy',
  description: 'Aktifkan item dari inventaris (!use 1-7 / !use loan / !use luck / !use payout)',
  cooldown: 3,
  async run(ctx) {
    const itemId = parseItemArg(ctx.args[0] || '')

    if (!itemId) {
      const usableList = SHOP_ITEMS.map((item) => `*${item.label}*`).join(', ')
      await ctx.reply(
        [
          `🎒 Format: *${ctx.prefix}use <item>*`,
          `Item yang bisa diaktifkan: ${usableList}`,
          `Contoh: *${ctx.prefix}use 1* (Boost Pinjaman), *${ctx.prefix}use 2* (Boost Luck), *${ctx.prefix}use 3* (Payout Boost)`,
          `Atau: *${ctx.prefix}use loan*, *${ctx.prefix}use luck*, *${ctx.prefix}use payout*`,
          '',
          `Joran & Gembok aktif otomatis setelah dibeli.`,
        ].join('\n'),
      )
      return 'skip-cooldown'
    }

    let res
    try {
      res = await useItem(ctx, itemId)
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Gagal menggunakan item')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }

    if (!res.ok) {
      if (res.reason === 'NO_STOCK') {
        const item = SHOP_ITEMS.find((i) => i.id === itemId)
        const label = item ? item.label : itemId
        await ctx.reply(
          `❌ Kamu tidak punya *${label}* di inventaris.\nBeli dulu: *${ctx.prefix}buy ${itemId}*`,
        )
      } else if (res.reason === 'ALREADY_ACTIVE') {
        const item = SHOP_ITEMS.find((i) => i.id === itemId)
        const label = item ? item.label : itemId
        await ctx.reply(`⚠️ *${label}* sudah aktif! Gunakan sekarang sebelum kedaluwarsa.`)
      } else {
        await ctx.reply(`❌ Gagal mengaktifkan item: ${res.reason || 'tidak dikenal'}`)
      }
      return 'skip-cooldown'
    }

    if (itemId === 'boost_luck') {
      await ctx.reply(
        [
          `🍀 *BOOST LUCK AKTIF!*`,
          '',
          `Peluang menang *${ctx.prefix}cf* jadi *${LUCK_WIN_PCT}%*`,
          `Jatah main: *+${LUCK_USES_PER_USE}x* → total sisa *${res.luckActiveUses}x*`,
          `Stok Boost Luck: *${res.luckCharges}x*`,
          '',
          `Bisa ditumpuk: *${ctx.prefix}use luck* lagi untuk +${LUCK_USES_PER_USE}x.`,
          `Gunakan sekarang: *${ctx.prefix}cf head 50k*`,
        ].join('\n'),
      )
    } else if (itemId === 'boost_payout') {
      await ctx.reply(
        [
          `💸 *PAYOUT BOOST AKTIF!*`,
          '',
          `Semua income (*daily/work/fish*) jadi *+${PAYOUT_BOOST_PCT}%*`,
          `Jatah klaim: *+${PAYOUT_BOOST_USES}x* → total sisa *${res.payoutBoostUses}x*`,
          `Stok Payout Boost: *${res.payoutBoost}x*`,
          '',
          `Bisa ditumpuk: *${ctx.prefix}use payout* lagi untuk +${PAYOUT_BOOST_USES}x.`,
        ].join('\n'),
      )
    } else if (itemId === 'boost_loan') {
      let bal = null
      try { bal = await getBalance(ctx) } catch { /* skip */ }
      const baseLimit = bal?.loanLimit || 250_000
      await ctx.reply(
        [
          `⚡ *BOOST PINJAMAN AKTIF!*`,
          '',
          `Limit pinjaman jadi *${formatRupiah(Math.floor(baseLimit * LOAN_BOOST_MULT))}* untuk 1x pinjaman berikutnya!`,
          `Stok sisa: *${res.loanBoost}x*`,
          '',
          `Gunakan sekarang: *${ctx.prefix}loan <nominal>*`,
        ].join('\n'),
      )
    }
  },
}
