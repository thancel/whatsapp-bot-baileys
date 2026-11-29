import { addScore } from '../lib/leaderboard.js'
import { adjustBalance, economyErrorMessage, formatRupiah, getBalance, isBetToken, parseBet, rewardMinigame } from '../lib/economy.js'
import { editMessage } from '../lib/utils.js'

const HAND_TTL_MS = 120_000
const API_BASE = 'https://deckofcardsapi.com/api/deck'
const SUIT_EMOJI = { SPADES: '♠️', HEARTS: '♥️', DIAMONDS: '♦️', CLUBS: '♣️' }
const VALUE_LABEL = { ACE: 'A', KING: 'K', QUEEN: 'Q', JACK: 'J' }

const activeHands = new Map() // ponytail: in-memory per-player Blackjack hand; move to Redis only if multi-process

export function handValue(cards) {
  let total = 0
  let aces = 0

  for (const card of cards || []) {
    const val = String(card?.value || '').toUpperCase()
    if (val === 'ACE') {
      total += 11
      aces += 1
    } else if (val === 'KING' || val === 'QUEEN' || val === 'JACK') {
      total += 10
    } else {
      total += Number.parseInt(val, 10) || 0
    }
  }

  while (total > 21 && aces > 0) {
    total -= 10
    aces -= 1
  }

  return total
}

function formatCards(cards, hideSecond = false) {
  return cards
    .map((c, i) => {
      if (hideSecond && i === 1) return '🂠'
      const v = VALUE_LABEL[c.value] || c.value
      const s = SUIT_EMOJI[c.suit] || ''
      return `${v}${s}`
    })
    .join('  ')
}

async function createDeck() {
  const res = await fetch(`${API_BASE}/new/shuffle/?deck_count=1`, {
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) throw new Error(`Deck HTTP ${res.status}`)
  const data = await res.json()
  if (!data.success || !data.deck_id) throw new Error('Gagal membuat deck')
  return data.deck_id
}

async function drawCards(deckId, count) {
  const res = await fetch(`${API_BASE}/${encodeURIComponent(deckId)}/draw/?count=${count}`, {
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) throw new Error(`Draw HTTP ${res.status}`)
  const data = await res.json()
  if (!data.success || !Array.isArray(data.cards) || data.cards.length < count) {
    throw new Error('Kartu habis atau deck tidak valid')
  }
  return data.cards
}

function clearHand(key) {
  const hand = activeHands.get(key)
  if (!hand) return
  clearTimeout(hand.timer)
  activeHands.delete(key)
}

function scheduleExpire(key, hand) {
  clearTimeout(hand.timer)
  hand.timer = setTimeout(() => {
    if (activeHands.get(key) === hand) activeHands.delete(key)
  }, HAND_TTL_MS)
  hand.timer.unref?.()
}

function renderHand(hand, prefix, { reveal = false, footer = '' } = {}) {
  const pTotal = handValue(hand.player)
  const dText = reveal
    ? `${formatCards(hand.dealer)}  *(${handValue(hand.dealer)})*`
    : `${formatCards(hand.dealer, true)}  *(?)*`

  return [
    '🃏 *BLACKJACK*',
    ...(hand.bet > 0 ? [`💰 Taruhan: *${formatRupiah(hand.bet)}*`] : []),
    '',
    `🎩 Dealer : ${dText}`,
    `🧑 Kamu   : ${formatCards(hand.player)}  *(${pTotal})*`,
    '',
    footer || `Ketik *hit* / *stand* • *stop*`,
  ].join('\n')
}

async function updateHandMessage(ctx, hand, text) {
  if (await editMessage(ctx.sock, ctx.chat, hand.message, text)) return
  const sent = await ctx.reply(text)
  hand.message = sent || hand.message
  hand.messageId = sent?.key?.id || hand.messageId
}

async function resolveStand(ctx, key, hand) {
  while (handValue(hand.dealer) < 17) {
    const [card] = await hand.draw(hand.deckId, 1)
    hand.dealer.push(card)
  }

  const pTotal = handValue(hand.player)
  const dTotal = handValue(hand.dealer)
  clearHand(key)

  let footer
  if (dTotal > 21) {
    const [total, reward] = await Promise.all([
      addScore(ctx, 'blackjack'),
      hand.bet === 0 ? rewardMinigame(ctx, 1) : Promise.resolve(0),
    ])
    if (hand.bet > 0) {
      const res = await hand.adjust(ctx, hand.bet * 2)
      footer = `🎉 Dealer *BUST* (${dTotal})! Kamu menang! (+${formatRupiah(hand.bet)} • +1 poin • Saldo: ${formatRupiah(res.balance)})`
    } else {
      const rewardTag = reward > 0 ? ` • +${formatRupiah(reward)}` : ''
      footer = `🎉 Dealer *BUST* (${dTotal})! Kamu menang! (+1 poin${rewardTag} • Total: ${total})`
    }
  } else if (pTotal > dTotal) {
    const [total, reward] = await Promise.all([
      addScore(ctx, 'blackjack'),
      hand.bet === 0 ? rewardMinigame(ctx, 1) : Promise.resolve(0),
    ])
    if (hand.bet > 0) {
      const res = await hand.adjust(ctx, hand.bet * 2)
      footer = `🎉 Kamu menang! (${pTotal} vs ${dTotal}) (+${formatRupiah(hand.bet)} • +1 poin • Saldo: ${formatRupiah(res.balance)})`
    } else {
      const rewardTag = reward > 0 ? ` • +${formatRupiah(reward)}` : ''
      footer = `🎉 Kamu menang! (${pTotal} vs ${dTotal}) (+1 poin${rewardTag} • Total: ${total})`
    }
  } else if (pTotal < dTotal) {
    footer = `😔 Kamu kalah! (${pTotal} vs ${dTotal})${hand.bet > 0 ? ` (-${formatRupiah(hand.bet)})` : ''}`
  } else if (hand.bet > 0) {
    const res = await hand.adjust(ctx, hand.bet)
    footer = `🤝 Seri (Push)! (${pTotal} vs ${dTotal}) • Taruhan dikembalikan (Saldo: ${formatRupiah(res.balance)})`
  } else {
    footer = `🤝 Seri (Push)! (${pTotal} vs ${dTotal})`
  }

  await updateHandMessage(ctx, hand, renderHand(hand, ctx.prefix, { reveal: true, footer }))
}

export async function startBlackjackHand(ctx, options = {}) {
  const key = `${ctx.chat}:${ctx.senderNumber || ctx.sender}`
  if (activeHands.has(key)) throw new Error('SESSION_ACTIVE')

  const bet = Math.max(0, Math.trunc(Number(options.bet) || 0))
  const adjust = options.adjustBalance || adjustBalance
  if (bet > 0) {
    const debit = await adjust(ctx, -bet)
    if (!debit.ok) throw new Error(`INSUFFICIENT_BALANCE:${debit.balance}`)
  }

  const newDeck = options.createDeck || createDeck
  const draw = options.drawCards || drawCards
  const hand = {
    chat: ctx.chat,
    deckId: null,
    player: [],
    dealer: [],
    bet,
    adjust,
    message: null,
    messageId: null,
    busy: true,
    timer: null,
    draw,
  }
  activeHands.set(key, hand)

  try {
    const deckId = await newDeck()
    const cards = await draw(deckId, 4)
    if (activeHands.get(key) !== hand) return hand

    hand.deckId = deckId
    hand.player = [cards[0], cards[2]]
    hand.dealer = [cards[1], cards[3]]

    const pTotal = handValue(hand.player)
    const dTotal = handValue(hand.dealer)

    if (pTotal === 21) {
      clearHand(key)
      let footer
      if (dTotal === 21) {
        if (bet > 0) {
          const res = await adjust(ctx, bet)
          footer = `🤝 Seri! Sama-sama Blackjack (21)! Taruhan dikembalikan (Saldo: ${formatRupiah(res.balance)})`
        } else {
          footer = '🤝 Seri! Sama-sama Blackjack (21)!'
        }
      } else {
        const [total, reward] = await Promise.all([
          addScore(ctx, 'blackjack'),
          bet === 0 ? rewardMinigame(ctx, 1) : Promise.resolve(0),
        ])
        if (bet > 0) {
          const payout = Math.floor(bet * 2.5)
          const res = await adjust(ctx, payout)
          footer = `🃏 *BLACKJACK!* Kamu menang! (+${formatRupiah(payout - bet)} • +1 poin • Saldo: ${formatRupiah(res.balance)})`
        } else {
          const rewardTag = reward > 0 ? ` • +${formatRupiah(reward)}` : ''
          footer = `🃏 *BLACKJACK!* Kamu menang! (+1 poin${rewardTag} • Total: ${total})`
        }
      }
      await ctx.reply(renderHand(hand, ctx.prefix, { reveal: true, footer }))
      return hand
    }

    const sent = await ctx.reply(renderHand(hand, ctx.prefix))
    if (activeHands.get(key) !== hand) return hand

    hand.message = sent || null
    hand.messageId = sent?.key?.id || null
    hand.busy = false
    scheduleExpire(key, hand)
    return hand
  } catch (error) {
    clearHand(key)
    if (bet > 0) {
      await adjust(ctx, bet).catch((err) => ctx.logger?.warn?.({ err }, 'Gagal refund taruhan blackjack'))
    }
    throw error
  }
}

export default {
  name: 'blackjack',
  aliases: ['bj'],
  category: 'Game',
  description: 'Main kartu Blackjack 21 (gratis atau !bj <taruhan>)',
  cooldown: 3,
  isActive: (chat) => [...activeHands.values()].some((h) => h.chat === chat),
  hasPending(stanzaId, chat, text = '', senderId = '') {
    const token = String(text).trim()
    if (/^(stop|berhenti|end)$/i.test(token)) {
      if (senderId) {
        const hand = activeHands.get(`${chat}:${senderId}`)
        return Boolean(hand && !hand.busy)
      }
      return [...activeHands.values()].some((h) => h.chat === chat && !h.busy && (!stanzaId || h.messageId === stanzaId))
    }
    if (!/^(hit|h|stand|s)$/i.test(token)) return false
    if (senderId) {
      const hand = activeHands.get(`${chat}:${senderId}`)
      return Boolean(hand && !hand.busy && (!stanzaId || hand.messageId === stanzaId))
    }
    for (const hand of activeHands.values()) {
      if (hand.chat === chat && !hand.busy && (!stanzaId || hand.messageId === stanzaId)) return true
    }
    return false
  },
  async run(ctx) {
    const key = `${ctx.chat}:${ctx.senderNumber || ctx.sender}`
    const action = (ctx.args[0] || '').trim().toLowerCase()
    const hand = activeHands.get(key)

    if (hand) {
      if (hand.busy) {
        await ctx.reply('⏳ Sedang mengambil kartu...')
        return 'skip-cooldown'
      }

      if (!action) {
        const sent = await ctx.reply(renderHand(hand, ctx.prefix))
        hand.message = sent || hand.message
        hand.messageId = sent?.key?.id || hand.messageId
        scheduleExpire(key, hand)
        return 'skip-cooldown'
      }

      if (['stop', 'berhenti', 'end'].includes(action)) {
        clearHand(key)
        await ctx.reply(
          hand.bet > 0
            ? `🛑 Permainan Blackjack dihentikan. Taruhan *${formatRupiah(hand.bet)}* hangus.`
            : '🛑 Permainan Blackjack dihentikan.',
        )
        return 'skip-cooldown'
      }

      if (action === 'hit' || action === 'h') {
        hand.busy = true
        try {
          const [card] = await hand.draw(hand.deckId, 1)
          hand.player.push(card)
          const pTotal = handValue(hand.player)

          if (pTotal > 21) {
            clearHand(key)
            await updateHandMessage(
              ctx,
              hand,
              renderHand(hand, ctx.prefix, {
                reveal: true,
                footer: `💥 *BUST!* Total kamu ${pTotal}, kamu kalah.${hand.bet > 0 ? ` (-${formatRupiah(hand.bet)})` : ''}`,
              }),
            )
          } else if (pTotal === 21) {
            await resolveStand(ctx, key, hand)
          } else {
            await updateHandMessage(ctx, hand, renderHand(hand, ctx.prefix))
            scheduleExpire(key, hand)
          }
        } catch (error) {
          clearHand(key)
          ctx.logger.error({ err: error }, 'Error saat hit blackjack')
          await ctx.reply('❌ Gagal mengambil kartu. Permainan direset.')
        } finally {
          hand.busy = false
        }
        return 'skip-cooldown'
      }

      if (action === 'stand' || action === 's') {
        hand.busy = true
        try {
          await resolveStand(ctx, key, hand)
        } catch (error) {
          clearHand(key)
          ctx.logger.error({ err: error }, 'Error saat stand blackjack')
          await ctx.reply('❌ Gagal menyelesaikan giliran dealer. Permainan direset.')
        } finally {
          hand.busy = false
        }
        return 'skip-cooldown'
      }

      await ctx.reply(`❌ Pilih *hit* atau *stand* (atau *${ctx.prefix}bj stop*).`)
      return 'skip-cooldown'
    }

    let bet = 0
    if (action) {
      if (!isBetToken(action)) {
        await ctx.reply(`ℹ️ Belum ada ronde Blackjack aktif. Ketik *${ctx.prefix}bj* atau *${ctx.prefix}bj <taruhan>* untuk mulai.`)
        return 'skip-cooldown'
      }
      try {
        if (/^(all|allin|half|50%)$/i.test(action)) {
          const { balance } = await getBalance(ctx)
          bet = parseBet(action, balance)
          if (!bet) {
            await ctx.reply(`❌ Saldo kamu *${formatRupiah(balance)}*. Klaim *${ctx.prefix}daily* atau *${ctx.prefix}work* dulu.`)
            return 'skip-cooldown'
          }
        } else {
          bet = parseBet(action)
          if (!bet) {
            await ctx.reply(`❌ Nominal taruhan tidak valid. Contoh: *${ctx.prefix}bj 5000*, *${ctx.prefix}bj 10k*, *${ctx.prefix}bj all*.`)
            return 'skip-cooldown'
          }
        }
      } catch (error) {
        ctx.logger?.warn?.({ err: error }, 'Gagal memeriksa saldo blackjack')
        await ctx.reply(economyErrorMessage(error))
        return 'skip-cooldown'
      }
    }

    try {
      await startBlackjackHand(ctx, { bet })
    } catch (error) {
      if (error.message === 'SESSION_ACTIVE') {
        await ctx.reply('⏳ Ronde Blackjack kamu masih berjalan.')
        return 'skip-cooldown'
      }
      if (error.message?.startsWith('INSUFFICIENT_BALANCE:')) {
        const bal = Number(error.message.split(':')[1]) || 0
        await ctx.reply(`❌ Saldo kamu (*${formatRupiah(bal)}*) tidak cukup untuk taruhan *${formatRupiah(bet)}*.`)
        return 'skip-cooldown'
      }
      if (/SUPABASE_NOT_CONFIGURED|Supabase HTTP|PGRST/i.test(String(error.message))) {
        await ctx.reply(economyErrorMessage(error))
        return 'skip-cooldown'
      }
      ctx.logger.error({ err: error }, 'Gagal memulai blackjack')
      await ctx.reply('❌ Gagal menghubungi Deck of Cards API. Coba lagi nanti.')
    }
  },
}
