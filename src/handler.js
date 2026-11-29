import { jidNormalizedUser } from '@whiskeysockets/baileys'
import {
  findParticipant,
  getContextInfo,
  getGroupMetadata,
  getText,
  isGroupJid,
  isParticipantAdmin,
  jidToNumber,
  unwrapMessage,
} from './lib/utils.js'

const cooldowns = new Map()
const queues = new Map()
const MAX_QUEUE = 10 // ponytail: in-memory cooldown & FIFO queue; replace with Redis/worker queue only if multi-process

function getCooldownRemaining(key) {
  const until = cooldowns.get(key)
  if (!until) return 0
  if (until === Infinity) return Infinity
  const remaining = Math.ceil((until - Date.now()) / 1000)
  if (remaining <= 0) {
    cooldowns.delete(key)
    return 0
  }
  return remaining
}

function setCooldown(key, seconds) {
  if (cooldowns.size > 500) {
    const now = Date.now()
    for (const [k, until] of cooldowns) {
      if (until !== Infinity && until <= now) cooldowns.delete(k)
    }
  }
  cooldowns.set(key, Date.now() + seconds * 1000)
}

function getQueue(name) {
  let state = queues.get(name)
  if (!state) {
    state = { tail: Promise.resolve(), pending: 0 }
    queues.set(name, state)
  }
  return state
}

/**
 * Membuat handler messages.upsert.
 * Perintah hanya diproses kalau diawali salah satu prefix (default "!", ".", "/").
 */
export function createHandler({ commands, config, logger }) {
  const prefixes = (
    Array.isArray(config.prefixes) && config.prefixes.length
      ? config.prefixes
      : [config.prefix || '!']
  )
    .slice()
    .sort((a, b) => b.length - a.length)

  return async function onMessagesUpsert(sock, { messages, type }) {
    if (type !== 'notify') return

    for (const msg of messages) {
      try {
        await handleMessage(sock, msg)
      } catch (error) {
        logger.error({ err: error, id: msg?.key?.id }, 'Gagal memproses pesan')
      }
    }
  }

  async function handleMessage(sock, msg) {
    if (!msg?.message) return

    const chat = msg.key.remoteJid
    if (!chat || chat === 'status@broadcast' || chat.endsWith('@newsletter')) return

    const rawMessage = msg.message
    const message = unwrapMessage(rawMessage)
    const text = getText(message).trim()
    const contextInfo = getContextInfo(message)
    const isGroup = isGroupJid(chat)
    const botJid = jidNormalizedUser(sock.user?.id || '')
    const botLid = jidNormalizedUser(sock.user?.lid || '')
    const resolveLid = async (jid, meta = null) => {
      if (!jid || !String(jid).endsWith('@lid')) return jid
      const pnFromMeta = findParticipant(meta, jid)?.phoneNumber
      if (pnFromMeta) return jidNormalizedUser(pnFromMeta)
      const pn = await sock.signalRepository?.lidMapping?.getPNForLID?.(jid).catch(() => null)
      return pn ? jidNormalizedUser(pn) : jid
    }
    let sender = msg.key.fromMe
      ? botJid
      : msg.key.participantAlt || msg.key.remoteJidAlt || msg.key.participant || chat
    let senderNumber = jidToNumber(sender)
    let isOwner = Boolean(msg.key.fromMe) || config.ownerNumbers.includes(senderNumber)
    let prefix = prefixes.find((p) => text.startsWith(p))
    let command = null
    let args = []
    let isReplyChoice = false

    if (prefix) {
      const [rawCommand, ...rest] = text.slice(prefix.length).trim().split(/\s+/)
      command = commands.get((rawCommand || '').toLowerCase())
      args = rest
    } else if (text) {
      const pendingCmd = [...new Set(commands.values())].find((c) => {
        if (typeof c?.hasPending !== 'function') return false
        if (c.name === 'music' && !/^[1-5]$/.test(text)) return false
        return c.hasPending(contextInfo?.stanzaId || null, chat, text, senderNumber || sender)
      })
      if (pendingCmd) {
        command = pendingCmd
        args = [text]
        prefix = prefixes[0]
        isReplyChoice = true
      }
    }

    if (!command) return

    const quoted = contextInfo?.quotedMessage
      ? {
          key: {
            remoteJid: chat,
            fromMe: false,
            id: contextInfo.stanzaId,
            participant: contextInfo.participant,
          },
          message: unwrapMessage(contextInfo.quotedMessage),
        }
      : null

    const reply = (content, options = {}) =>
      sock.sendMessage(chat, typeof content === 'string' ? { text: content } : content, {
        quoted: msg,
        ...options,
      })

    const react = (emoji) =>
      sock.sendMessage(chat, { react: { text: emoji, key: msg.key } })

    let groupMetadata = null
    if (isGroup) {
      try {
        groupMetadata = await getGroupMetadata(sock, chat)
      } catch (error) {
        logger.warn({ err: error, chat }, 'Gagal mengambil metadata grup')
      }
    }

    if (!msg.key.fromMe && String(sender).endsWith('@lid')) {
      sender = await resolveLid(sender, groupMetadata)
      senderNumber = jidToNumber(sender)
      isOwner = config.ownerNumbers.includes(senderNumber)
    }

    const pnMap = new Map()
    for (const target of [...(contextInfo?.mentionedJid || []), quoted?.key?.participant]) {
      if (target && String(target).endsWith('@lid') && !pnMap.has(target)) {
        pnMap.set(target, await resolveLid(target, groupMetadata))
      }
    }

    const isAdmin = isGroup ? isParticipantAdmin(groupMetadata, sender) : false
    const isBotAdmin = isGroup
      ? isParticipantAdmin(groupMetadata, botJid) ||
        (botLid ? isParticipantAdmin(groupMetadata, botLid) : false)
      : false

    if (command.ownerOnly && !isOwner) {
      return reply('❌ Perintah ini khusus owner bot.')
    }
    if (command.groupOnly && !isGroup) {
      return reply('❌ Perintah ini hanya bisa dipakai di grup.')
    }
    if (command.adminOnly && !isAdmin) {
      return reply('❌ Perintah ini khusus admin grup.')
    }
    if (command.botAdminRequired && !isBotAdmin) {
      return reply('❌ Jadikan bot sebagai admin grup dulu.')
    }
    if (isGroup && typeof command.isActive === 'function') {
      const activeGame = [...new Set(commands.values())].find(
        (c) => c !== command && typeof c?.isActive === 'function' && c.isActive(chat),
      )
      if (activeGame) {
        return reply(
          `⏳ Masih ada minigame *${activeGame.name}* yang aktif di grup ini. Selesaikan atau ketik *${prefix}${activeGame.name} stop* dulu.`,
        )
      }
    }

    const cooldownSec = isReplyChoice ? 0 : Number(command.cooldown) || 0
    const cooldownKey = `${command.name}:${senderNumber || sender}`
    if (cooldownSec > 0) {
      const remaining = getCooldownRemaining(cooldownKey)
      if (remaining === Infinity) {
        return reply(`⏳ Permintaan *${prefix}${command.name}* kamu sebelumnya masih diproses.`)
      }
      if (remaining > 0) {
        return reply(`⏳ Tunggu ${remaining} detik lagi sebelum memakai *${prefix}${command.name}*.`)
      }
    }

    if (config.readMessages) {
      sock.readMessages([msg.key]).catch(() => {})
    }

    const ctx = {
      sock,
      msg,
      rawMessage,
      message,
      chat,
      sender,
      senderNumber,
      pnMap,
      botJid,
      botLid,
      isGroup,
      isOwner,
      isFromMe: Boolean(msg.key.fromMe),
      text,
      args,
      argsText: args.join(' '),
      command: command.name,
      prefix,
      quoted,
      contextInfo,
      groupMetadata,
      getGroupMetadata: () => getGroupMetadata(sock, chat),
      isAdmin,
      isBotAdmin,
      reply,
      react,
      commands,
      config,
      logger,
    }

    const execute = async () => {
      let result
      try {
        result = await command.run(ctx)
      } catch (error) {
        logger.error({ err: error, command: command.name }, 'Command error')
        await reply(`❌ Terjadi error saat menjalankan *${command.name}*.`).catch(() => {})
      } finally {
        if (cooldownSec > 0) {
          if (result === 'skip-cooldown') cooldowns.delete(cooldownKey)
          else setCooldown(cooldownKey, cooldownSec)
        }
      }
    }

    if (command.queue) {
      const queueName = typeof command.queue === 'string' ? command.queue : 'default'
      const state = getQueue(queueName)

      if (state.pending >= MAX_QUEUE) {
        return reply('⏳ Antrian sedang penuh, coba lagi sebentar.')
      }

      const position = ++state.pending
      if (cooldownSec > 0) cooldowns.set(cooldownKey, Infinity)

      const runQueued = async () => {
        try {
          await execute()
        } finally {
          state.pending -= 1
        }
      }

      state.tail = state.tail.then(runQueued, runQueued)

      if (position > 1) {
        reply(`⏳ Masuk antrian ke-${position}, mohon tunggu giliran...`).catch(() => {})
      }

      return state.tail
    }

    if (cooldownSec > 0) cooldowns.set(cooldownKey, Infinity)
    await execute()
  }
}
