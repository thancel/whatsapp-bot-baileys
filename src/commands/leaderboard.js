import { economyErrorMessage, formatRupiah, getBalanceRanking } from '../lib/economy.js'
import { getRanking } from '../lib/leaderboard.js'
import { jidToNumber } from '../lib/utils.js'

const MEDALS = ['🥇', '🥈', '🥉']
const BALANCE_ARGS = new Set(['bal', 'balance', 'cash', 'saldo', 'uang', 'duit'])
const POINT_ARGS = new Set(['point', 'points', 'poin', 'skor'])

function formatEntryLabel(entry, mentions) {
  if (entry.jid) {
    mentions.push(entry.jid)
    return `@${jidToNumber(entry.jid)}`
  }
  return `*${entry.name || entry.id}*`
}

export default {
  name: 'leaderboard',
  aliases: ['lb', 'skor', 'top', 'rank'],
  category: 'Game',
  description: 'Tampilkan papan skor/saldo (!top point, !top bal, !top trivia)',
  async run(ctx) {
    const arg = (ctx.args[0] || '').trim().toLowerCase()
    const meId = ctx.senderNumber || jidToNumber(ctx.sender) || ctx.sender

    if (BALANCE_ARGS.has(arg)) {
      let ranking
      try {
        ranking = await getBalanceRanking(ctx)
      } catch (error) {
        ctx.logger?.warn?.({ err: error }, 'Gagal memuat leaderboard balance dari Supabase')
        return ctx.reply(economyErrorMessage(error))
      }

      if (!ranking.length) {
        return ctx.reply(
          `💰 Belum ada pemain yang memiliki saldo.\nKlaim *${ctx.prefix}daily* atau *${ctx.prefix}work* dulu!`,
        )
      }

      const mentions = []
      const top = ranking.slice(0, 10)
      const lines = [
        '🏆 *LEADERBOARD BALANCE*',
        '',
        ...top.map((entry, i) => {
          const rank = MEDALS[i] || `${i + 1}.`
          return `${rank} ${formatEntryLabel(entry, mentions)} — *${formatRupiah(entry.balance)}*`
        }),
      ]

      const myIdx = ranking.findIndex((entry) => entry.id === meId)
      if (myIdx >= 10) {
        lines.push('', `📍 Posisimu: *#${myIdx + 1}* (${formatRupiah(ranking[myIdx].balance)})`)
      }

      return ctx.reply({ text: lines.join('\n'), mentions })
    }

    let gameFilter = null
    if (arg && !POINT_ARGS.has(arg)) {
      const target = ctx.commands?.get(arg)
      if (!target || typeof target.isActive !== 'function') {
        return ctx.reply(
          `❌ Kategori *${arg}* tidak ditemukan. Pilihan: *point*, *bal*, *trivia*, *tebakbendera*, *anime*, *blackjack*, *math*.`,
        )
      }
      gameFilter = target.name
    }

    let ranking
    try {
      ranking = await getRanking(ctx.chat, gameFilter, ctx)
    } catch (error) {
      ctx.logger?.warn?.({ err: error, chat: ctx.chat }, 'Gagal memuat leaderboard dari Supabase')
      return ctx.reply(
        error.message === 'SUPABASE_NOT_CONFIGURED'
          ? '❌ Database Supabase belum dikonfigurasi di .env.'
          : '❌ Gagal memuat leaderboard dari Supabase.',
      )
    }
    if (!ranking.length) {
      const scope = gameFilter ? ` untuk *${gameFilter}*` : ''
      return ctx.reply(
        `🏆 Belum ada skor${scope} di chat ini.\nMainkan *${ctx.prefix}trivia*, *${ctx.prefix}tebakbendera*, *${ctx.prefix}anime*, *${ctx.prefix}math*, atau *${ctx.prefix}bj*!`,
      )
    }

    const mentions = []
    const top = ranking.slice(0, 10)
    const lines = [
      `🏆 *LEADERBOARD${gameFilter ? ` ${gameFilter.toUpperCase()}` : ''}*`,
      '',
      ...top.map((entry, i) => {
        const rank = MEDALS[i] || `${i + 1}.`
        return `${rank} ${formatEntryLabel(entry, mentions)} — *${entry.score}* poin`
      }),
    ]

    const myIdx = ranking.findIndex((entry) => entry.id === meId)
    if (myIdx >= 10) {
      lines.push('', `📍 Posisimu: *#${myIdx + 1}* (${ranking[myIdx].score} poin)`)
    }

    await ctx.reply({ text: lines.join('\n'), mentions })
  },
}
