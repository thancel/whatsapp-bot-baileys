import {
  buyShopItem,
  economyErrorMessage,
  findShopItem,
  formatRupiah,
} from '../lib/economy.js'

export function parseBuyArgs(args = []) {
  const clean = args.map((a) => String(a).trim()).filter(Boolean)
  if (!clean.length) return null

  const fullMatch = findShopItem(clean.join(' '))
  if (fullMatch) return { item: fullMatch, qty: 1 }

  if (clean.length >= 2 && /^-?\d+$/.test(clean.at(-1))) {
    const qty = Number(clean.at(-1))
    const item = findShopItem(clean.slice(0, -1).join(' '))
    if (item) return { item, qty }
  }

  return null
}

export default {
  name: 'buy',
  aliases: ['beli'],
  category: 'Economy',
  description: 'Beli item atau joran dari toko (!buy <nomor/nama> [jumlah])',
  cooldown: 3,
  async run(ctx) {
    const parsed = parseBuyArgs(ctx.args)
    if (!parsed) {
      await ctx.reply(
        `🛒 Format: *${ctx.prefix}buy <nomor/nama> [jumlah]*\nCek daftar barang di *${ctx.prefix}shop*.`,
      )
      return 'skip-cooldown'
    }

    const { item, qty } = parsed
    if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
      await ctx.reply('❌ Jumlah pembelian harus antara 1 sampai 100.')
      return 'skip-cooldown'
    }

    if (!item.stackable && qty > 1) {
      await ctx.reply(`❌ *${item.name}* adalah item permanen, cukup beli 1x.`)
      return 'skip-cooldown'
    }

    try {
      const res = await buyShopItem(ctx, item, qty)
      if (!res.ok) {
        if (res.reason === 'ALREADY_OWNED') {
          await ctx.reply(`ℹ️ Kamu sudah memiliki Joran Tier *${res.rodTier}* (tidak perlu beli tier yang sama/lebih rendah).`)
        } else if (res.reason === 'INSUFFICIENT_BALANCE') {
          await ctx.reply(
            `❌ Saldo kamu (*${formatRupiah(res.balance)}*) tidak cukup untuk membeli *${qty}x ${item.name}* (*${formatRupiah(res.totalCost)}*).`,
          )
        } else if (res.reason === 'SINGLE_ONLY') {
          await ctx.reply(`❌ *${item.name}* hanya bisa dibeli 1x.`)
        } else {
          await ctx.reply('❌ Pembelian gagal diproses.')
        }
        return 'skip-cooldown'
      }

      const detail =
        item.id === 'boost_loan'
          ? `⚡ Stok Boost Pinjaman: *${res.loanBoost}x*`
          : item.id === 'boost_luck'
            ? `🍀 Sisa Boost Luck (!cf): *${res.luckCharges}x*`
            : item.id === 'boost_payout'
              ? `💸 Sisa Payout Boost: *${res.payoutBoost}x*`
              : item.id === 'padlock'
              ? `🔒 Stok Gembok: *${res.padlocks}x*`
              : `🎣 Joran aktif: *Tier ${res.rodTier}*`

      await ctx.reply(
        [
          '🛍️ *PEMBELIAN BERHASIL!*',
          '',
          `📦 Item   : *${qty}x ${item.name}*`,
          `💸 Total  : *-${formatRupiah(res.totalCost)}*`,
          detail,
          `💵 Saldo  : *${formatRupiah(res.balance)}*`,
        ].join('\n'),
      )
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Gagal membeli item toko')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }
  },
}
