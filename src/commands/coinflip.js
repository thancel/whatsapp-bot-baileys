import { randomInt } from 'node:crypto'
import {
  adjustBalance,
  economyErrorMessage,
  formatRupiah,
  getBalance,
  isBetToken,
  LUCK_WIN_PCT,
  parseBet,
  startCoinflipBet,
} from '../lib/economy.js'

const HEAD_ALIASES = new Set(['head', 'heads', 'h', 'kepala', 'gambar'])
const TAIL_ALIASES = new Set(['tail', 'tails', 't', 'ekor', 'angka'])

export function parseCoinflipSide(token = '') {
  const s = String(token).trim().toLowerCase()
  if (HEAD_ALIASES.has(s)) return 'head'
  if (TAIL_ALIASES.has(s)) return 'tail'
  return null
}

export function parseCoinflipArgs(args = []) {
  if (args.length < 2) return null
  const [a, b] = args
  const sideA = parseCoinflipSide(a)
  const sideB = parseCoinflipSide(b)

  if (sideA && isBetToken(b)) return { side: sideA, betToken: b }
  if (sideB && isBetToken(a)) return { side: sideB, betToken: a }
  return null
}

export async function runCoinflip(ctx, { side, betToken }, deps = {}) {
  const fetchBal = deps.getBalance || getBalance
  const startBet = deps.startFlip || startCoinflipBet
  const adjust = deps.adjustBalance || adjustBalance
  const flipOutcome =
    deps.flip ||
    ((choice, boosted) => {
      if (boosted) {
        const win = randomInt(0, 1000) < LUCK_WIN_PCT * 10
        return win ? choice : choice === 'head' ? 'tail' : 'head'
      }
      return randomInt(0, 2) === 0 ? 'head' : 'tail'
    })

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
      await ctx.reply(`❌ Nominal taruhan tidak valid. Contoh: *${ctx.prefix}cf 5000 head*, *${ctx.prefix}cf 10k t*, *${ctx.prefix}cf all h*.`)
      return 'skip-cooldown'
    }
  }

  const debit = await startBet(ctx, bet)
  if (!debit.ok) {
    await ctx.reply(`❌ Saldo kamu (*${formatRupiah(debit.balance)}*) tidak cukup untuk taruhan *${formatRupiah(bet)}*.`)
    return 'skip-cooldown'
  }

  const outcome = flipOutcome(side, debit.boosted)
  const won = outcome === side
  let balance = debit.balance

  if (won) {
    const credit = await adjust(ctx, bet * 2)
    balance = credit.balance
  }

  await ctx.reply(
    [
      '🪙 *COINFLIP*',
      ...(debit.boosted ? [`🍀 *Boost Luck +4.6% aktif!* (Sisa: ${debit.luckActiveUses}x)`] : []),
      '',
      `🎯 Pilihan : *${side.toUpperCase()}*`,
      `🪙 Hasil   : *${outcome.toUpperCase()}*`,
      '',
      won
        ? `🎉 Kamu menang *+${formatRupiah(bet)}*!`
        : `😔 Kamu kalah *-${formatRupiah(bet)}*.`,
      `💵 Saldo   : *${formatRupiah(balance)}*`,
    ].join('\n'),
  )
}

export default {
  name: 'coinflip',
  aliases: ['cf'],
  category: 'Game',
  description: 'Taruhan lempar koin head/tail pakai balance Rupiah',
  cooldown: 3,
  async run(ctx) {
    const parsed = parseCoinflipArgs(ctx.args)
    if (!parsed) {
      await ctx.reply(
        `🪙 Format: *${ctx.prefix}cf <taruhan> <head/tail>*\nContoh: *${ctx.prefix}cf 5000 head*, *${ctx.prefix}cf 10k t*, *${ctx.prefix}cf all h*`,
      )
      return 'skip-cooldown'
    }

    try {
      return await runCoinflip(ctx, parsed)
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Error saat coinflip')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }
  },
}
