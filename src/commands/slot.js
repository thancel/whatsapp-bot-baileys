import { randomInt } from 'node:crypto'
import {
  adjustBalance,
  economyErrorMessage,
  formatRupiah,
  getBalance,
  isBetToken,
  parseBet,
} from '../lib/economy.js'

export const SLOT_SYMBOLS = ['🍒', '🍋', '🍇', '🔔', '💎']

export function evaluateSlotSpin(reels, bet) {
  const [a, b, c] = reels
  if (a === b && b === c) {
    if (a === '💎') return { multiplier: 12, payout: bet * 12, label: 'JACKPOT DIAMOND (12x)!' }
    if (a === '🔔') return { multiplier: 8, payout: bet * 8, label: 'TRIPLE BELL (8x)!' }
    return { multiplier: 5, payout: bet * 5, label: 'TRIPLE BUAH (5x)!' }
  }
  if (a === b || b === c || a === c) {
    return { multiplier: 1.4, payout: Math.floor(bet * 1.4), label: '2 SIMBOL SAMA (1.4x)!' }
  }
  return { multiplier: 0, payout: 0, label: 'Belum beruntung' }
}

export async function runSlot(ctx, betToken, deps = {}) {
  const fetchBal = deps.getBalance || getBalance
  const adjust = deps.adjustBalance || adjustBalance
  const spinReels =
    deps.spin ||
    (() => [
      SLOT_SYMBOLS[randomInt(0, SLOT_SYMBOLS.length)],
      SLOT_SYMBOLS[randomInt(0, SLOT_SYMBOLS.length)],
      SLOT_SYMBOLS[randomInt(0, SLOT_SYMBOLS.length)],
    ])

  let bet
  if (/^(all|allin|half|50%)$/i.test(betToken)) {
    const { balance } = await fetchBal(ctx)
    bet = parseBet(betToken, balance)
    if (!bet) {
      await ctx.reply(`❌ Saldo kamu *${formatRupiah(balance)}*. Klaim *${ctx.prefix}daily* atau *${ctx.prefix}work* dulu.`)
      return 'skip-cooldown'
    }
  } else {
    bet = parseBet(betToken)
    if (!bet) {
      await ctx.reply(`❌ Nominal taruhan tidak valid. Contoh: *${ctx.prefix}slot 5000*, *${ctx.prefix}slot 10k*, *${ctx.prefix}slot all*.`)
      return 'skip-cooldown'
    }
  }

  const debit = await adjust(ctx, -bet)
  if (!debit.ok) {
    await ctx.reply(`❌ Saldo kamu (*${formatRupiah(debit.balance)}*) tidak cukup untuk taruhan *${formatRupiah(bet)}*.`)
    return 'skip-cooldown'
  }

  const reels = spinReels()
  const result = evaluateSlotSpin(reels, bet)
  let balance = debit.balance

  if (result.payout > 0) {
    const credit = await adjust(ctx, result.payout)
    balance = credit.balance
  }

  const profit = result.payout - bet
  await ctx.reply(
    [
      '🎰 *MESIN SLOT*',
      '',
      `┃ ${reels.join(' │ ')} ┃`,
      '',
      profit >= 0
        ? `🎉 *${result.label}* (+${formatRupiah(profit)})`
        : `😔 *${result.label}* (-${formatRupiah(bet)})`,
      `💵 Saldo : *${formatRupiah(balance)}*`,
    ].join('\n'),
  )
}

export default {
  name: 'slot',
  aliases: ['slots'],
  category: 'Game',
  description: 'Main mesin slot pakai balance Rupiah (!slot 10k)',
  cooldown: 3,
  async run(ctx) {
    const betToken = (ctx.args[0] || '').trim()
    if (!betToken || !isBetToken(betToken)) {
      await ctx.reply(
        `🎰 Format: *${ctx.prefix}slot <taruhan>*\nContoh: *${ctx.prefix}slot 5000*, *${ctx.prefix}slot 10k*, *${ctx.prefix}slot all*`,
      )
      return 'skip-cooldown'
    }

    try {
      return await runSlot(ctx, betToken)
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Error saat slot')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }
  },
}
