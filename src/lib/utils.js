import { getContentType } from '@whiskeysockets/baileys'

/** Jeda dalam milidetik. */
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Ambil nomor dari JID: "62812:3@s.whatsapp.net" -> "62812". */
export function jidToNumber(jid = '') {
  return String(jid).split('@')[0].split(':')[0]
}

/** Bandingkan dua JID berdasarkan nomornya (aman untuk JID dengan device/LID). */
export function isSameJid(a, b) {
  if (!a || !b) return false
  return jidToNumber(a) === jidToNumber(b)
}

export function isGroupJid(jid = '') {
  return String(jid).endsWith('@g.us')
}

/**
 * Buka pesan yang dibungkus (ephemeral / view once / dokumen dengan caption)
 * agar isi aslinya bisa dibaca.
 */
export function unwrapMessage(message) {
  if (!message) return message
  let current = message

  for (let i = 0; i < 5; i += 1) {
    const type = getContentType(current)
    if (!type) break

    const wrapper = current[type]
    const wrapped =
      type === 'ephemeralMessage' ||
      type === 'viewOnceMessage' ||
      type === 'viewOnceMessageV2' ||
      type === 'viewOnceMessageV2Extension' ||
      type === 'documentWithCaptionMessage'

    if (!wrapped || !wrapper?.message) break
    current = wrapper.message
  }

  return current
}

/** Ambil contextInfo (info reply, mention, dll.) dari sebuah pesan. */
export function getContextInfo(message) {
  if (!message) return undefined
  const type = getContentType(message)
  if (!type) return undefined
  return message[type]?.contextInfo
}

/** Ambil teks dari pesan apa pun (teks, caption, tombol, dan daftar). */
export function getText(message) {
  if (!message) return ''
  const type = getContentType(message)
  if (!type) return ''
  const content = message[type] || {}

  switch (type) {
    case 'conversation':
      return message.conversation || ''
    case 'extendedTextMessage':
      return content.text || ''
    case 'imageMessage':
    case 'videoMessage':
    case 'documentMessage':
      return content.caption || ''
    case 'buttonsResponseMessage':
      return content.selectedButtonId || content.selectedDisplayText || ''
    case 'listResponseMessage':
      return content.singleSelectReply?.selectedRowId || ''
    case 'templateButtonReplyMessage':
      return content.selectedId || ''
    default:
      return ''
  }
}

/** Uptime proses dalam format "1j 2m 3s". */
export function runtime() {
  const total = Math.floor(process.uptime())
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60

  return [
    days ? `${days}h` : '',
    days || hours ? `${hours}j` : '',
    days || hours || minutes ? `${minutes}m` : '',
    `${seconds}s`,
  ]
    .filter(Boolean)
    .join(' ')
}

const groupCache = new Map()
const GROUP_CACHE_TTL = 60_000

/** groupMetadata dengan cache 60 detik agar tidak spam request. */
export async function getGroupMetadata(sock, jid) {
  const cached = groupCache.get(jid)
  if (cached && Date.now() - cached.at < GROUP_CACHE_TTL) return cached.meta

  const meta = await sock.groupMetadata(jid)
  groupCache.set(jid, { meta, at: Date.now() })
  return meta
}

export function clearGroupCache(jid) {
  if (jid) groupCache.delete(jid)
  else groupCache.clear()
}

/** Ubah teks pesan yang sudah dikirim (dipakai untuk update status). */
export async function editMessage(sock, chat, message, text) {
  if (!message?.key) return false
  try {
    await sock.sendMessage(chat, { text, edit: message.key })
    return true
  } catch {
    return false
  }
}

/** Cari participant grup, cocokkan lewat id / phoneNumber / lid. */
export function findParticipant(meta, jid) {
  if (!meta?.participants || !jid) return undefined
  return meta.participants.find(
    (p) =>
      isSameJid(p.id, jid) ||
      (p.phoneNumber && isSameJid(p.phoneNumber, jid)) ||
      (p.lid && isSameJid(p.lid, jid)),
  )
}

export function isParticipantAdmin(meta, jid) {
  const participant = findParticipant(meta, jid)
  return participant?.admin === 'admin' || participant?.admin === 'superadmin'
}

/** Masking hint: tampilkan huruf depan dan paling belakang saja, spasi/tanda baca dipertahankan. */
export function maskHint(text) {
  const chars = [...String(text || '').trim().replace(/\s+/g, ' ')]
  const alnum = []
  for (let i = 0; i < chars.length; i += 1) {
    if (/[\p{L}\p{N}]/u.test(chars[i])) alnum.push(i)
  }
  if (!alnum.length) return chars.join('')
  const first = alnum.length >= 2 ? alnum[0] : -1
  const last = alnum.length >= 3 ? alnum[alnum.length - 1] : -1
  return chars
    .map((ch, i) => {
      if (!/[\p{L}\p{N}]/u.test(ch)) return ch
      return i === first || i === last ? ch : '_'
    })
    .join('')
}
