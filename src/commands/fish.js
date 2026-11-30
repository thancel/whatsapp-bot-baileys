import { randomInt } from 'node:crypto'
import { claimFish, economyErrorMessage, formatDuration, formatRupiah } from '../lib/economy.js'

const ROD_NAMES = ['', 'Joran Kayu (Tier 1)', 'Joran Carbon (Tier 2)', 'Joran Sultan (Tier 3)']

const FISH_POOLS = {
  1: [
    { weight: 55, name: 'Ikan Lele', emoji: '🐟', min: 4_000, max: 8_000 },
    { weight: 35, name: 'Ikan Gurame', emoji: '🐠', min: 9_000, max: 14_000 },
    { weight: 10, name: 'Salmon Sungai', emoji: '🐡', min: 16_000, max: 22_000 },
  ],
  2: [
    { weight: 50, name: 'Kakap Merah', emoji: '🐟', min: 12_000, max: 22_000 },
    { weight: 35, name: 'Tuna Sirip Kuning', emoji: '🐠', min: 24_000, max: 36_000 },
    { weight: 15, name: 'Lobster Mutiara', emoji: '🦞', min: 40_000, max: 55_000 },
  ],
  3: [
    { weight: 45, name: 'Tuna Bluefin', emoji: '🐟', min: 30_000, max: 50_000 },
    { weight: 35, name: 'Marlin Biru', emoji: '🦈', min: 55_000, max: 85_000 },
    { weight: 20, name: 'Ikan Naga Emas', emoji: '🐉', min: 70_000, max: 90_000 },
  ],
}

export function rollFishForTier(tier, rng = randomInt) {
  const pool = FISH_POOLS[tier] || FISH_POOLS[1]
  let roll = rng(0, 100)
  let picked = pool[0]
  for (const fish of pool) {
    if (roll < fish.weight) {
      picked = fish
      break
    }
    roll -= fish.weight
  }
  const price = rng(Math.floor(picked.min / 500), Math.floor(picked.max / 500) + 1) * 500
  return { ...picked, price }
}

export default {
  name: 'fish',
  aliases: ['mancing', 'fishing', 'pancing'],
  category: 'Economy',
  description: 'Mancing ikan pakai joran dari toko (cooldown 3 menit)',
  cooldown: 3,
  async run(ctx) {
    const rolled = [rollFishForTier(1), rollFishForTier(2), rollFishForTier(3)]

    let res
    try {
      res = await claimFish(
        ctx,
        rolled.map((c) => c.price),
      )
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Gagal menjalankan fish')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }

    if (!res.ok) {
      if (res.reason === 'NO_ROD') {
        await ctx.reply(
          `🎣 Kamu belum punya joran!\nBeli dulu di *${ctx.prefix}shop* (contoh: *${ctx.prefix}buy joran1*).`,
        )
        return 'skip-cooldown'
      }
      if (res.reason === 'COOLDOWN') {
        const nextMs = res.nextFishAt ? Date.parse(res.nextFishAt) : Date.now() + 1000
        const waitText = formatDuration(Math.max(1000, nextMs - Date.now()))
        return ctx.reply(
          `⏳ Umpan lagi disiapkan! Bisa mancing lagi dalam *${waitText}*.\n💵 Saldo: *${formatRupiah(res.balance)}*`,
        )
      }
      return ctx.reply('❌ Gagal memancing.')
    }

    const catchItem = rolled[(res.rodTier || 1) - 1] || rolled[0]
    await ctx.reply(
      [
        '🎣 *HASIL MANCING!*',
        '',
        `🪄 Joran   : ${ROD_NAMES[res.rodTier] || `Tier ${res.rodTier}`}`,
        `${catchItem.emoji} Dapat   : *${catchItem.name}*`,
        `➕ Terjual : *+${formatRupiah(res.reward || catchItem.price)}*${res.boost ? ' _(+5.9% payout boost)_' : ''}`,
        `💵 Saldo   : *${formatRupiah(res.balance)}*`,
        `⏳ Cooldown: 3 menit`,
      ].join('\n'),
    )
  },
}
