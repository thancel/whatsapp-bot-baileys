import { economyErrorMessage, formatRupiah, getBalance, useItem } from '../lib/economy.js'

const SHOP_ITEMS = [
  { id: 'boost_loan', label: 'Boost Pinjaman', alias: ['boostloan', 'boostpinjaman', 'boostpinjam', 'pinjaman', 'loanboost'] },
  { id: 'boost_luck', label: 'Boost Luck', alias: ['boostluck', 'luck', 'lucky', 'hoki'] },
  { id: 'rod_1', label: 'Joran Kayu', alias: ['joran1', 'tier1', 'jorankayu', 'kayu', 'rod1'] },
  { id: 'rod_2', label: 'Joran Carbon', alias: ['joran2', 'tier2', 'jorancarbon', 'carbon', 'rod2'] },
  { id: 'rod_3', label: 'Joran Sultan', alias: ['joran3', 'tier3', 'joransultan', 'joranemas', 'sultan', 'emas', 'rod3'] },
  { id: 'padlock', label: 'Gembok Keamanan', alias: ['gembok', 'padlock', 'lock', 'proteksi', 'shield'] },
]

function parseItemArg(token = '') {
  const s = String(token).trim()
  // Coba parse sebagai nomor urut (1-6)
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
  description: 'Aktifkan item dari inventaris (!use 1-6 / !use luck / !use boost_loan)',
  cooldown: 3,
  async run(ctx) {
    const itemId = parseItemArg(ctx.args[0] || '')

    if (!itemId) {
      const usableList = SHOP_ITEMS.map((item) => `*${item.label}*`).join(', ')
      await ctx.reply(
        [
          `🎒 Format: *${ctx.prefix}use <item>*`,
          `Item yang bisa diaktifkan: ${usableList}`,
          `Contoh: *${ctx.prefix}use 1* (Boost Pinjaman), *${ctx.prefix}use 2* (Boost Luck)`,
          `Atau: *${ctx.prefix}use luck*, *${ctx.prefix}use boost_loan*`,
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
          `Peluang menang *${ctx.prefix}cf* jadi *55%* untuk 1x giliran berikutnya!`,
          `Stok sisa: *${res.luckCharges}x*`,
          '',
          `Gunakan sekarang: *${ctx.prefix}cf head 50k*`,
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
          `Limit pinjaman jadi *${formatRupiah(Math.floor(baseLimit * 1.5))}* untuk 1x pinjaman berikutnya!`,
          `Stok sisa: *${res.loanBoost}x*`,
          '',
          `Gunakan sekarang: *${ctx.prefix}loan <nominal>*`,
        ].join('\n'),
      )
    }
  },
}
