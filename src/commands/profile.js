import {
  WORK_COOLDOWN_SEC,
  economyErrorMessage,
  formatDuration,
  formatRupiah,
  formatWibTime,
  getBalance,
  getBalanceRanking,
  getBankStatus,
  getDailyPeriod,
  getLoanStatus,
  getNextDailyResetMs,
  getPlayerId,
} from '../lib/economy.js'
import { resolveTargets } from '../lib/group.js'
import { getRanking } from '../lib/leaderboard.js'
import { jidToNumber } from '../lib/utils.js'

const ROD_LABEL = ['Belum punya', 'Joran Kayu (Tier 1)', 'Joran Carbon (Tier 2)', 'Joran Sultan (Tier 3)']

export default {
  name: 'profile',
  aliases: ['profil', 'me', 'stat', 'stats'],
  category: 'Economy',
  description: 'Lihat profil lengkap saldo, inventaris, pinjaman & skor',
  cooldown: 3,
  async run(ctx) {
    const targetJid = resolveTargets(ctx)[0] || null
    const playerId = getPlayerId(ctx, targetJid)

    let bal
    let loan
    try {
      ;[bal, loan] = await Promise.all([getBalance(ctx, targetJid), getLoanStatus(ctx, targetJid)])
      if (bal.bankBalance > 0) {
        const bank = await getBankStatus(ctx, targetJid)
        bal = { ...bal, bankBalance: bank.bankBalance }
      }
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Gagal memuat profil user')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }

    const [balRankList, pointRankList] = await Promise.all([
      getBalanceRanking(ctx).catch(() => []),
      ctx.chat ? getRanking(ctx.chat, null, ctx).catch(() => []) : Promise.resolve([]),
    ])

    const balRankIdx = balRankList.findIndex((e) => e.id === playerId)
    const pointRankIdx = pointRankList.findIndex((e) => e.id === playerId)
    const pointEntry = pointRankIdx >= 0 ? pointRankList[pointRankIdx] : null

    const now = Date.now()
    const dailyClaimed = bal.lastDailyAt && getDailyPeriod(Date.parse(bal.lastDailyAt)) >= getDailyPeriod(now)
    const dailyText = dailyClaimed
      ? `Sudah klaim (reset *${formatDuration(Math.max(1000, getNextDailyResetMs(now) - now))}*)`
      : '✅ Siap diklaim'

    const nextWorkMs = bal.lastWorkAt ? Date.parse(bal.lastWorkAt) + WORK_COOLDOWN_SEC * 1000 : 0
    const workText =
      nextWorkMs > now ? `⏳ Cooldown *${formatDuration(nextWorkMs - now)}*` : '✅ Siap kerja'

    const label = targetJid ? `@${jidToNumber(targetJid)}` : `*${ctx.msg?.pushName || 'Kamu'}*`
    const balRankTag = balRankIdx >= 0 ? ` (#${balRankIdx + 1})` : ''
    const pointText = pointEntry ? `*${pointEntry.score}* poin (#${pointRankIdx + 1})` : '*0* poin'

    const loanLine =
      loan.loanPrincipal > 0
        ? `*${formatRupiah(loan.totalDue)}* (tempo: ${formatWibTime(loan.loanDueAt)}${loan.overdueDays > 0 ? ', TELAT' : ''})`
        : '✅ Tidak ada'

    const lines = [
      '🪪 *PROFIL PEMAIN*',
      '',
      `👤 Pemain   : ${label}`,
      `💵 Tunai    : *${formatRupiah(loan.balance)}*${balRankTag}`,
      `🏛️ Bank     : *${formatRupiah(bal.bankBalance)}*`,
      `🏆 Skor     : ${pointText}`,
      '',
      '🏦 *Pinjaman*',
      `• Limit     : *${formatRupiah(loan.loanLimit)}*${loan.loanBoost > 0 ? ` (⚡ *${formatRupiah(loan.boostedLimit)}*)` : ''}`,
      `• Tagihan   : ${loanLine}`,
      '',
      '🎒 *Inventaris & Boost*',
      `• 🎣 Joran  : *${ROD_LABEL[bal.rodTier] || `Tier ${bal.rodTier}`}*`,
      `• 🔒 Gembok : *${bal.padlocks}x*`,
      `• ⚡ Boost Pinjaman : *${bal.loanBoost}x*`,
      `• 🍀 Boost Luck (!cf): *${bal.luckCharges}x*${bal.luckActiveUses > 0 ? ` (aktif ${bal.luckActiveUses}x main)` : ''}`,
      `• 💸 Payout Boost: *${bal.payoutBoost}x*${bal.payoutBoostUses > 0 ? ` (aktif ${bal.payoutBoostUses}x klaim)` : ''}`,
      '',
      '⏰ *Status Klaim*',
      `• 🎁 Daily  : ${dailyText}`,
      `• 💼 Work   : ${workText}`,
    ]

    await ctx.reply({
      text: lines.join('\n'),
      ...(targetJid ? { mentions: [targetJid] } : {}),
    })
  },
}
