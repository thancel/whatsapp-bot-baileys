import { economyErrorMessage, formatRupiah, getBalanceRanking } from '../lib/economy.js'
import { getRanking } from '../lib/leaderboard.js'
import { findParticipant, jidToNumber } from '../lib/utils.js'

const MEDALS = ['🥇', '🥈', '🥉']
const BALANCE_ARGS = new Set(['bal', 'cash', 'balance'])
const POINT_ARGS = new Set(['point'])

function resolveEntryKey(ctx, entry) {
  const raw = entry.jid || entry.id
  const participant = findParticipant(ctx?.groupMetadata, raw)
  if (participant?.phoneNumber) return jidToNumber(participant.phoneNumber)
  if (entry.jid && !String(entry.jid).endsWith('@lid')) return jidToNumber(entry.jid)
  return jidToNumber(entry.id) || String(entry.id || '')
}

function formatEntryLabel(ctx, entry) {
  const name = String(entry.name || '').trim()
  if (name) return `*${name}*`
  const number = resolveEntryKey(ctx, entry)
  return `*${number || entry.id}*`
}

export default {
  name: 'top',
  aliases: [],
  category: 'Game',
  description: 'Tampilkan papan peringkat (!top bal / !top cash / !top balance / !top point)',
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

      const top = ranking.slice(0, 10)
      const lines = [
        '🏆 *LEADERBOARD BALANCE*',
        '',
        ...top.map((entry, i) => {
          const rank = MEDALS[i] || `${i + 1}.`
          return `${rank} ${formatEntryLabel(ctx, entry)} — *${formatRupiah(entry.balance)}*`
        }),
      ]

      const myIdx = ranking.findIndex((entry) => resolveEntryKey(ctx, entry) === meId)
      if (myIdx >= 10) {
        lines.push('', `📍 Posisimu: *#${myIdx + 1}* (${formatRupiah(ranking[myIdx].balance)})`)
      }

      return ctx.reply(lines.join('\n'))
    }

    if (POINT_ARGS.has(arg)) {
      let ranking
      try {
        ranking = await getRanking(ctx.chat, null, ctx)
      } catch (error) {
        ctx.logger?.warn?.({ err: error, chat: ctx.chat }, 'Gagal memuat leaderboard dari Supabase')
        return ctx.reply(
          error.message === 'SUPABASE_NOT_CONFIGURED'
            ? '❌ Database Supabase belum dikonfigurasi di .env.'
            : '❌ Gagal memuat leaderboard dari Supabase.',
        )
      }

      if (!ranking.length) {
        return ctx.reply(
          `🏆 Belum ada skor di chat ini.\nMainkan *${ctx.prefix}trivia*, *${ctx.prefix}tebakbendera*, *${ctx.prefix}anime*, *${ctx.prefix}math*, atau *${ctx.prefix}bj*!`,
        )
      }

      const top = ranking.slice(0, 10)
      const lines = [
        '🏆 *LEADERBOARD POINT*',
        '',
        ...top.map((entry, i) => {
          const rank = MEDALS[i] || `${i + 1}.`
          return `${rank} ${formatEntryLabel(ctx, entry)} — *${entry.score}* poin`
        }),
      ]

      const myIdx = ranking.findIndex((entry) => resolveEntryKey(ctx, entry) === meId)
      if (myIdx >= 10) {
        lines.push('', `📍 Posisimu: *#${myIdx + 1}* (${ranking[myIdx].score} poin)`)
      }

      return ctx.reply(lines.join('\n'))
    }

    await ctx.reply(
      [
        `🏆 Format: *${ctx.prefix}top <kategori>*`,
        `• *${ctx.prefix}top bal* / *${ctx.prefix}top cash* / *${ctx.prefix}top balance*`,
        `• *${ctx.prefix}top point*`,
      ].join('\n'),
    )
    return 'skip-cooldown'
  },
}
