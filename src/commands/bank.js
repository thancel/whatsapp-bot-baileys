import {
  depositBank,
  economyErrorMessage,
  formatDuration,
  formatRupiah,
  getBalance,
  getBankStatus,
  isBetToken,
  parseBet,
  withdrawBank,
} from '../lib/economy.js'

export async function handleDeposit(ctx, amountToken) {
  if (!amountToken || !isBetToken(amountToken)) {
    await ctx.reply(
      `🏛️ Format: *${ctx.prefix}deposit <nominal>*\nContoh: *${ctx.prefix}depo 50k*, *${ctx.prefix}depo all*`,
    )
    return 'skip-cooldown'
  }

  let amount
  if (/^(all|allin|half|50%)$/i.test(amountToken)) {
    const { balance } = await getBalance(ctx)
    amount = parseBet(amountToken, balance)
    if (!amount) {
      await ctx.reply(`❌ Saldo tunai kamu *${formatRupiah(balance)}*.`)
      return 'skip-cooldown'
    }
  } else {
    amount = parseBet(amountToken)
    if (!amount) {
      await ctx.reply('❌ Nominal setor harus lebih dari Rp0.')
      return 'skip-cooldown'
    }
  }

  const res = await depositBank(ctx, amount)
  if (!res.ok) {
    if (res.reason === 'INSUFFICIENT_BALANCE') {
      await ctx.reply(
        `❌ Saldo tunai kamu (*${formatRupiah(res.balance)}*) tidak cukup untuk setor *${formatRupiah(amount)}*.`,
      )
    } else {
      await ctx.reply('❌ Setor ke bank gagal diproses.')
    }
    return 'skip-cooldown'
  }

  await ctx.reply(
    [
      '🏛️ *SETOR BANK BERHASIL!*',
      '',
      `➕ Disetor : *${formatRupiah(res.amount)}*`,
      ...(res.interestEarned > 0
        ? [`📈 Bunga   : *+${formatRupiah(res.interestEarned)}* (${res.hoursApplied} jam)`]
        : []),
      `💵 Tunai   : *${formatRupiah(res.balance)}*`,
      `🔒 Bank    : *${formatRupiah(res.bankBalance)}* (+1.5%/jam)`,
      `💰 Total   : *${formatRupiah(res.balance + res.bankBalance)}*`,
    ].join('\n'),
  )
}

export async function handleWithdraw(ctx, amountToken) {
  if (!amountToken || !isBetToken(amountToken)) {
    await ctx.reply(
      `🏛️ Format: *${ctx.prefix}withdraw <nominal>*\nContoh: *${ctx.prefix}wd 50k*, *${ctx.prefix}wd all*`,
    )
    return 'skip-cooldown'
  }

  let amount
  let preInterest = 0
  let preHours = 0
  if (/^(all|allin|half|50%)$/i.test(amountToken)) {
    const bankSt = await getBankStatus(ctx)
    preInterest = bankSt.interestEarned
    preHours = bankSt.hoursApplied
    amount = parseBet(amountToken, bankSt.bankBalance)
    if (!amount) {
      await ctx.reply(`❌ Saldo bank kamu *${formatRupiah(bankSt.bankBalance)}*.`)
      return 'skip-cooldown'
    }
  } else {
    amount = parseBet(amountToken)
    if (!amount) {
      await ctx.reply('❌ Nominal tarik harus lebih dari Rp0.')
      return 'skip-cooldown'
    }
  }

  const res = await withdrawBank(ctx, amount)
  if (!res.ok) {
    if (res.reason === 'INSUFFICIENT_BANK') {
      await ctx.reply(
        `❌ Saldo bank kamu (*${formatRupiah(res.bankBalance)}*) tidak cukup untuk tarik *${formatRupiah(amount)}*.`,
      )
    } else {
      await ctx.reply('❌ Penarikan dari bank gagal diproses.')
    }
    return 'skip-cooldown'
  }

  const totalInterest = preInterest + res.interestEarned
  const totalHours = preHours + res.hoursApplied

  await ctx.reply(
    [
      '🏛️ *TARIK BANK BERHASIL!*',
      '',
      `➖ Ditarik : *${formatRupiah(res.amount)}*`,
      ...(totalInterest > 0
        ? [`📈 Bunga   : *+${formatRupiah(totalInterest)}* (${totalHours} jam)`]
        : []),
      `💵 Tunai   : *${formatRupiah(res.balance)}*`,
      `🔒 Bank    : *${formatRupiah(res.bankBalance)}*`,
      `💰 Total   : *${formatRupiah(res.balance + res.bankBalance)}*`,
    ].join('\n'),
  )
}

export default {
  name: 'bank',
  aliases: ['brankas', 'tabungan'],
  category: 'Economy',
  description: 'Brankas bank (+1.5%/jam & aman dari !rob)',
  cooldown: 3,
  async run(ctx) {
    const sub = (ctx.args[0] || '').trim().toLowerCase()
    const token = (ctx.args[1] || '').trim()

    try {
      if (['depo', 'deposit', 'setor', 'simpan'].includes(sub)) {
        return await handleDeposit(ctx, token)
      }
      if (['wd', 'withdraw', 'tarik', 'ambil'].includes(sub)) {
        return await handleWithdraw(ctx, token)
      }

      const st = await getBankStatus(ctx)
      const nextLine = st.nextInterestAt
        ? `⏳ Bunga Berikutnya: *${formatDuration(Math.max(1000, Date.parse(st.nextInterestAt) - Date.now()))}*`
        : ''

      await ctx.reply(
        [
          '🏛️ *BRANKAS BANK*',
          '',
          `💵 Tunai : *${formatRupiah(st.balance)}* _(bisa dirampok)_`,
          `🔒 Bank  : *${formatRupiah(st.bankBalance)}* _(+1.5%/jam, aman dari !rob)_`,
          `💰 Total : *${formatRupiah(st.balance + st.bankBalance)}*`,
          ...(st.interestEarned > 0
            ? [`📈 Bunga Masuk: *+${formatRupiah(st.interestEarned)}* (${st.hoursApplied} jam)`]
            : []),
          ...(nextLine ? [nextLine] : []),
          '',
          `• Setor : *${ctx.prefix}depo <nominal/all>*`,
          `• Tarik : *${ctx.prefix}wd <nominal/all>*`,
        ].join('\n'),
      )
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Gagal mengakses bank')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }
  },
}
