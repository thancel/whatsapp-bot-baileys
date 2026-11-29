import { economyErrorMessage, formatRupiah, getBalanceRanking } from '../lib/economy.js'
import { getRanking } from '../lib/leaderboard.js'
import { findParticipant, jidToNumber } from '../lib/utils.js'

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

function resolveEntryKey(ctx, entry) {
  const raw = entry.jid || entry.id
  const participant = findParticipant(ctx?.groupMetadata, raw)
  return jidToNumber(participant?.phoneNumber || raw) || String(entry.id || '')
}

function buildScoreMap(ctx, pointRanking) {
  const map = new Map()
  for (const entry of pointRanking) {
    const key = resolveEntryKey(ctx, entry)
    map.set(key, (map.get(key) || 0) + entry.score)
  }
  return map
}

function buildBalanceMap(ctx, balRanking) {
  const map = new Map()
  for (const entry of balRanking) {
    map.set(resolveEntryKey(ctx, entry), entry.balance)
  }
  return map
}

async function sendCashLeaderboard(ctx, meId, { title = '🏆 *LEADERBOARD*', prefetchedBal, prefetchedPoints } = {}) {
  const ranking = prefetchedBal || (await getBalanceRanking(ctx))
  if (!ranking.length) {
    return ctx.reply(
      `💰 Belum ada pemain yang memiliki saldo.\nKlaim *${ctx.prefix}daily* atau *${ctx.prefix}work* dulu!`,
    )
  }

  const pointRanking = prefetchedPoints ?? (await getRanking(ctx.chat, null, ctx).catch(() => []))
  const scoreMap = buildScoreMap(ctx, pointRanking)

  const mentions = []
  const top = ranking.slice(0, 10)
  const lines = [
    title,
    '',
    ...top.map((entry, i) => {
      const rank = MEDALS[i] || `${i + 1}.`
      const score = scoreMap.get(resolveEntryKey(ctx, entry)) || 0
      const scoreTag = score > 0 ? ` • *${score}* poin` : ''
      return `${rank} ${formatEntryLabel(entry, mentions)} — *${formatRupiah(entry.balance)}*${scoreTag}`
    }),
  ]

  const myIdx = ranking.findIndex((entry) => resolveEntryKey(ctx, entry) === meId)
  if (myIdx >= 10) {
    lines.push('', `📍 Posisimu: *#${myIdx + 1}* (${formatRupiah(ranking[myIdx].balance)})`)
  }

  return ctx.reply({ text: lines.join('\n'), mentions })
}

export default {
  name: 'leaderboard',
  aliases: ['lb', 'skor', 'top', 'rank'],
  category: 'Game',
  description: 'Tampilkan papan skor/saldo (!top, !top bal, !top point, !top trivia)',
  async run(ctx) {
    const arg = (ctx.args[0] || '').trim().toLowerCase()
    const meId = ctx.senderNumber || jidToNumber(ctx.sender) || ctx.sender

    if (BALANCE_ARGS.has(arg)) {
      try {
        return await sendCashLeaderboard(ctx, meId, { title: '🏆 *LEADERBOARD BALANCE*' })
      } catch (error) {
        ctx.logger?.warn?.({ err: error }, 'Gagal memuat leaderboard balance dari Supabase')
        return ctx.reply(economyErrorMessage(error))
      }
    }

    let gameFilter = null
    const isPointMode = POINT_ARGS.has(arg)
    if (arg && !isPointMode) {
      const target = ctx.commands?.get(arg)
      if (!target || typeof target.isActive !== 'function') {
        return ctx.reply(
          `❌ Kategori *${arg}* tidak ditemukan. Pilihan: *point*, *bal*, *trivia*, *tebakbendera*, *anime*, *blackjack*, *math*.`,
        )
      }
      gameFilter = target.name
    }

    if (!arg) {
      try {
        const [balRanking, pointRanking] = await Promise.all([
          getBalanceRanking(ctx).catch(() => []),
          getRanking(ctx.chat, null, ctx).catch(() => []),
        ])
        if (balRanking.length) {
          return await sendCashLeaderboard(ctx, meId, {
            title: '🏆 *LEADERBOARD*',
            prefetchedBal: balRanking,
            prefetchedPoints: pointRanking,
          })
        }
      } catch (error) {
        ctx.logger?.warn?.({ err: error }, 'Gagal memuat leaderboard terpadu')
      }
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

    const balRanking = await getBalanceRanking(ctx).catch(() => [])
    const balMap = buildBalanceMap(ctx, balRanking)

    const mentions = []
    const top = ranking.slice(0, 10)
    const lines = [
      `🏆 *LEADERBOARD${gameFilter ? ` ${gameFilter.toUpperCase()}` : ''}*`,
      '',
      ...top.map((entry, i) => {
        const rank = MEDALS[i] || `${i + 1}.`
        const bal = balMap.get(resolveEntryKey(ctx, entry))
        const balTag = Number.isFinite(bal) && bal > 0 ? ` • *${formatRupiah(bal)}*` : ''
        return `${rank} ${formatEntryLabel(entry, mentions)} — *${entry.score}* poin${balTag}`
      }),
    ]

    const myIdx = ranking.findIndex((entry) => resolveEntryKey(ctx, entry) === meId)
    if (myIdx >= 10) {
      lines.push('', `📍 Posisimu: *#${myIdx + 1}* (${ranking[myIdx].score} poin)`)
    }

    await ctx.reply({ text: lines.join('\n'), mentions })
  },
}
