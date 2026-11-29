import { findParticipant, isSameJid } from './utils.js'

function matchesParticipant(participant, jid) {
  if (!participant || !jid) return false
  return Boolean(
    isSameJid(participant.id, jid) ||
      (participant.phoneNumber && isSameJid(participant.phoneNumber, jid)) ||
      (participant.lid && isSameJid(participant.lid, jid)),
  )
}

/** Cek apakah JID termasuk identitas bot (nomor maupun LID di metadata grup). */
export function isBotJid(ctx, jid, meta = ctx.groupMetadata) {
  if (!jid) return false
  const botLid = ctx.botLid || ctx.sock?.user?.lid || ''
  if (isSameJid(jid, ctx.botJid) || isSameJid(jid, botLid)) return true

  const botParticipant =
    findParticipant(meta, ctx.botJid) || (botLid ? findParticipant(meta, botLid) : undefined)
  return matchesParticipant(botParticipant, jid)
}

/** Target dari mention, atau dari pesan yang di-reply. */
export function resolveTargets(ctx) {
  const mentioned = ctx.contextInfo?.mentionedJid || []
  if (mentioned.length) return [...new Set(mentioned)]

  const quotedParticipant = ctx.quoted?.key?.participant
  if (quotedParticipant) return [quotedParticipant]

  return []
}

/** Target yang valid: bukan bot sendiri dan bukan pengirim. */
export function validTargets(ctx) {
  const senderParticipant = findParticipant(ctx.groupMetadata, ctx.sender)
  return resolveTargets(ctx).filter(
    (jid) =>
      !isBotJid(ctx, jid) &&
      !isSameJid(jid, ctx.sender) &&
      !matchesParticipant(senderParticipant, jid),
  )
}

export const ACTION_LABEL = {
  remove: 'dikeluarkan dari grup',
  promote: 'dijadikan admin',
  demote: 'dicabut status adminnya',
}
