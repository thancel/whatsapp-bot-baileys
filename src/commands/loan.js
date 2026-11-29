import {
  economyErrorMessage,
  formatRupiah,
  formatWibTime,
  getLoanStatus,
  isBetToken,
  parseBet,
  repayLoan,
  takeLoan,
} from '../lib/economy.js'

const PAY_WORDS = new Set(['bayar', 'pay', 'lunas', 'cicil', 'repay'])
const STATUS_WORDS = new Set(['status', 'cek', 'info'])

export default {
  name: 'loan',
  aliases: ['pinjam', 'hutang', 'utang'],
  category: 'Economy',
  description: 'Pinjam & bayar hutang (max awal Rp250rb, bunga telat 5%/hari)',
  cooldown: 3,
  async run(ctx) {
    const sub = (ctx.args[0] || '').trim().toLowerCase()

    try {
      if (!sub || STATUS_WORDS.has(sub)) {
        const st = await getLoanStatus(ctx)
        const lines = [
          '🏦 *STATUS PINJAMAN*',
          '',
          `💵 Saldo       : *${formatRupiah(st.balance)}*`,
          `📈 Limit Max   : *${formatRupiah(st.loanLimit)}*${st.loanBoost > 0 ? ` (📦 Stok Boost: ${st.loanBoost}x${st.loanBoostActive ? ' • ⚡ *AKTIF*' : ` → ketik *${ctx.prefix}use boost_loan*`})` : ''}`,
        ]

        if (st.loanPrincipal > 0) {
          lines.push(
            `💳 Pokok        : *${formatRupiah(st.loanPrincipal)}*`,
            ...(st.interest > 0 ? [`⚠️ Bunga Telat  : *+${formatRupiah(st.interest)}* (${st.overdueDays} hari)`] : []),
            `💰 Total Tagihan: *${formatRupiah(st.totalDue)}*`,
            `⏳ Jatuh Tempo  : *${formatWibTime(st.loanDueAt)}*${st.overdueDays > 0 ? ' *(TELAT)*' : ''}`,
            '',
            `Bayar: *${ctx.prefix}pinjam bayar* atau *${ctx.prefix}pinjam bayar <nominal>*`,
          )
        } else {
          lines.push(
            '✅ Tidak ada pinjaman aktif.',
            '',
            `Pinjam: *${ctx.prefix}pinjam <nominal|max>*`,
            '• Jatuh tempo: maks 24 jam (besok)',
            '• Telat: bunga +5%/hari • Lunas tepat waktu: limit naik +25%',
          )
        }

        return ctx.reply(lines.join('\n'))
      }

      if (PAY_WORDS.has(sub)) {
        const arg2 = (ctx.args[1] || '').trim().toLowerCase()
        let payAmount = null

        if (arg2 && !['all', 'allin', 'lunas'].includes(arg2)) {
          if (!isBetToken(arg2)) {
            await ctx.reply(`❌ Nominal pembayaran tidak valid. Contoh: *${ctx.prefix}pinjam bayar 50k* atau *${ctx.prefix}pinjam bayar*.`)
            return 'skip-cooldown'
          }
          if (arg2 === 'half' || arg2 === '50%') {
            const st = await getLoanStatus(ctx)
            payAmount = Math.floor(st.totalDue / 2)
          } else {
            payAmount = parseBet(arg2)
          }
          if (!payAmount || payAmount <= 0) {
            await ctx.reply('❌ Nominal pembayaran harus lebih dari Rp0.')
            return 'skip-cooldown'
          }
        }

        const res = await repayLoan(ctx, payAmount)
        if (!res.ok) {
          if (res.reason === 'NO_LOAN') {
            await ctx.reply('ℹ️ Kamu tidak punya pinjaman aktif.')
          } else if (res.reason === 'INSUFFICIENT_BALANCE') {
            await ctx.reply(
              `❌ Saldo kamu (*${formatRupiah(res.balance)}*) tidak cukup untuk melunasi tagihan *${formatRupiah(res.totalDue)}*.\nGunakan *${ctx.prefix}pinjam bayar <nominal>* untuk mencicil.`,
            )
          } else {
            await ctx.reply('❌ Gagal memproses pembayaran pinjaman.')
          }
          return 'skip-cooldown'
        }

        if (res.paidOff) {
          return ctx.reply(
            [
              '✅ *PINJAMAN LUNAS!*',
              '',
              `💸 Dibayar : *${formatRupiah(res.paid)}*`,
              `💵 Saldo   : *${formatRupiah(res.balance)}*`,
              res.onTime
                ? `🚀 Lunas sebelum jatuh tempo! Limit naik +25% → *${formatRupiah(res.loanLimit)}*`
                : `⚠️ Lunas melewati jatuh tempo (limit tetap *${formatRupiah(res.loanLimit)}*)`,
            ].join('\n'),
          )
        }

        return ctx.reply(
          [
            '💳 *CICILAN PINJAMAN DITERIMA*',
            '',
            `💸 Dibayar     : *${formatRupiah(res.paid)}*`,
            `📌 Sisa Hutang : *${formatRupiah(res.remaining)}*`,
            `💵 Saldo       : *${formatRupiah(res.balance)}*`,
            `⏳ Jatuh Tempo : *${formatWibTime(res.loanDueAt)}*`,
          ].join('\n'),
        )
      }

      let amount
      if (sub === 'max' || sub === 'all') {
        const st = await getLoanStatus(ctx)
        if (st.loanPrincipal > 0) {
          await ctx.reply(
            `❌ Kamu masih punya pinjaman aktif *${formatRupiah(st.totalDue)}* (jatuh tempo: *${formatWibTime(st.loanDueAt)}*).\nLunasi dulu dengan *${ctx.prefix}pinjam bayar*.`,
          )
          return 'skip-cooldown'
        }
        if (st.loanBoostActive) {
          amount = st.boostedLimit
        } else {
          amount = st.loanLimit
        }
      } else if (isBetToken(sub) && !['half', '50%', 'allin'].includes(sub)) {
        amount = parseBet(sub)
      } else {
        await ctx.reply(
          `🏦 Format:\n• *${ctx.prefix}pinjam <nominal|max>* — ajukan pinjaman\n• *${ctx.prefix}pinjam bayar [nominal]* — bayar/lunasi\n• *${ctx.prefix}pinjam* — cek status & limit`,
        )
        return 'skip-cooldown'
      }

      if (!amount || amount <= 0) {
        await ctx.reply(`❌ Nominal pinjaman tidak valid. Contoh: *${ctx.prefix}pinjam 100k*, *${ctx.prefix}pinjam max*.`)
        return 'skip-cooldown'
      }

      const res = await takeLoan(ctx, amount)
      if (!res.ok) {
        if (res.reason === 'ACTIVE_LOAN') {
          await ctx.reply(
            `❌ Kamu masih punya pinjaman aktif sebesar *${formatRupiah(res.loanPrincipal)}* (jatuh tempo: *${formatWibTime(res.loanDueAt)}*).\nLunasi dulu dengan *${ctx.prefix}pinjam bayar*.`,
          )
        } else if (res.reason === 'EXCEEDS_LIMIT') {
          await ctx.reply(
            `❌ Melebihi limit pinjaman kamu (*${formatRupiah(res.loanBoost > 0 ? res.boostedLimit : res.loanLimit)}*).\nLunasi pinjaman sebelum jatuh tempo untuk menaikkan limit +25% atau beli *Boost Pinjaman* di *${ctx.prefix}shop*!`,
          )
        } else {
          await ctx.reply('❌ Gagal mengajukan pinjaman.')
        }
        return 'skip-cooldown'
      }

      await ctx.reply(
        [
          '🏦 *PINJAMAN CAIR!*',
          '',
          `➕ Diterima     : *+${formatRupiah(res.amount)}*`,
          ...(res.boostUsed ? [`⚡ Boost +50%   : Terpakai (sisa ${res.loanBoost}x)`] : []),
          `💵 Saldo        : *${formatRupiah(res.balance)}*`,
          `⏳ Jatuh Tempo  : *${formatWibTime(res.loanDueAt)}* (maks 24 jam)`,
          '⚠️ Bunga telat  : 5% per hari',
          '🚀 Bonus lunas  : Limit +25% jika lunas tepat waktu',
          '',
          `Bayar: *${ctx.prefix}pinjam bayar*`,
        ].join('\n'),
      )
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Error pada command loan')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }
  },
}
