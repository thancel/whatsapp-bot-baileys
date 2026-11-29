import { randomInt } from 'node:crypto'
import {
  adjustBalance,
  economyErrorMessage,
  formatRupiah,
  getBalance,
  isBetToken,
  parseBet,
} from '../lib/economy.js'

const DICE_EMOJI = ['', '1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣']

const WORD_CHOICES = {
  besar: { type: 'high', label: 'Besar (4-6)', mult: 2 },
  big: { type: 'high', label: 'Besar (4-6)', mult: 2 },
  high: { type: 'high', label: 'Besar (4-6)', mult: 2 },
  atas: { type: 'high', label: 'Besar (4-6)', mult: 2 },
  kecil: { type: 'low', label: 'Kecil (1-3)', mult: 2 },
  small: { type: 'low', label: 'Kecil (1-3)', mult: 2 },
  low: { type: 'low', label: 'Kecil (1-3)', mult: 2 },
  bawah: { type: 'low', label: 'Kecil (1-3)', mult: 2 },
  genap: { type: 'even', label: 'Genap (2,4,6)', mult: 2 },
  even: { type: 'even', label: 'Genap (2,4,6)', mult: 2 },
  ganjil: { type: 'odd', label: 'Ganjil (1,3,5)', mult: 2 },
  odd: { type: 'odd', label: 'Ganjil (1,3,5)', mult: 2 },
}

export function parseDiceChoice(token = '') {
  const s = String(token).trim().toLowerCase()
  if (WORD_CHOICES[s]) return WORD_CHOICES[s]
  if (/^[1-6]$/.test(s)) {
    const val = Number(s)
    return { type: 'exact', value: val, label: `Angka ${val}`, mult: 5 }
  }
  return null
}

export function parseDiceArgs(args = []) {
  if (args.length < 2) return null
  const [a, b] = args
  const sa = String(a).trim().toLowerCase()
  const sb = String(b).trim().toLowerCase()

  if (WORD_CHOICES[sa] && isBetToken(b)) return { choice: WORD_CHOICES[sa], betToken: b }
  if (WORD_CHOICES[sb] && isBetToken(a)) return { choice: WORD_CHOICES[sb], betToken: a }

  const choiceB = parseDiceChoice(b)
  if (choiceB && isBetToken(a)) return { choice: choiceB, betToken: a }

  const choiceA = parseDiceChoice(a)
  if (choiceA && isBetToken(b)) return { choice: choiceA, betToken: b }

  return null
}

export function isDiceWin(choice, roll) {
  if (choice.type === 'exact') return roll === choice.value
  if (choice.type === 'high') return roll >= 4
  if (choice.type === 'low') return roll <= 3
  if (choice.type === 'even') return roll % 2 === 0
  if (choice.type === 'odd') return roll % 2 === 1
  return false
}

export async function runDice(ctx, { choice, betToken }, deps = {}) {
  const fetchBal = deps.getBalance || getBalance
  const adjust = deps.adjustBalance || adjustBalance
  const rollDice = deps.roll || (() => randomInt(1, 7))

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
      await ctx.reply(
        `❌ Nominal taruhan tidak valid. Contoh: *${ctx.prefix}dice 10k besar*, *${ctx.prefix}dice 5k 6*.`,
      )
      return 'skip-cooldown'
    }
  }

  const debit = await adjust(ctx, -bet)
  if (!debit.ok) {
    await ctx.reply(`❌ Saldo kamu (*${formatRupiah(debit.balance)}*) tidak cukup untuk taruhan *${formatRupiah(bet)}*.`)
    return 'skip-cooldown'
  }

  const roll = rollDice()
  const won = isDiceWin(choice, roll)
  let balance = debit.balance
  const payout = won ? bet * choice.mult : 0

  if (payout > 0) {
    const credit = await adjust(ctx, payout)
    balance = credit.balance
  }

  await ctx.reply(
    [
      '🎲 *LEMPAR DADU*',
      '',
      `🎯 Pilihan : *${choice.label}* (${choice.mult}x)`,
      `🎲 Hasil   : ${DICE_EMOJI[roll] || roll} (*${roll}*)`,
      '',
      won
        ? `🎉 Kamu menang *+${formatRupiah(payout - bet)}*!`
        : `😔 Kamu kalah *-${formatRupiah(bet)}*.`,
      `💵 Saldo   : *${formatRupiah(balance)}*`,
    ].join('\n'),
  )
}

export default {
  name: 'dice',
  aliases: ['dadu'],
  category: 'Game',
  description: 'Taruhan lempar dadu (1-6 = 5x, besar/kecil/genap/ganjil = 2x)',
  cooldown: 3,
  async run(ctx) {
    const parsed = parseDiceArgs(ctx.args)
    if (!parsed) {
      await ctx.reply(
        [
          `🎲 Format: *${ctx.prefix}dice <taruhan> <pilihan>*`,
          'Pilihan: *1–6* (5x) • *besar/kecil/genap/ganjil* (2x)',
          `Contoh: *${ctx.prefix}dice 10k besar*, *${ctx.prefix}dice 5k 6*`,
        ].join('\n'),
      )
      return 'skip-cooldown'
    }

    try {
      return await runDice(ctx, parsed)
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Error saat dice')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }
  },
}
