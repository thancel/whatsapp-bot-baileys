import fs from 'node:fs/promises'
import {
  WHATSAPP_AUDIO_LIMIT,
  cleanupDownload,
  downloadMusic,
  formatBytes,
  isHttpUrl,
  isSpotifyUrl,
  resolveSpotifyTrack,
  searchMusic,
} from '../lib/downloader.js'
import { editMessage } from '../lib/utils.js'

const SEARCH_TTL_MS = 5 * 60 * 1000
const pendingSearches = new Map() // ponytail: in-memory search list TTL 5m; move to Redis only if multi-process

export function hasExplicitArtistTitle(input) {
  return /^.+?\s+[-–—|]\s+.+$/.test(String(input || '').trim())
}

function getPending(stanzaId, chat) {
  if (!stanzaId) return null
  const entry = pendingSearches.get(stanzaId)
  if (!entry) return null
  if (entry.expiresAt <= Date.now()) {
    pendingSearches.delete(stanzaId)
    return null
  }
  return entry.chat === chat ? entry : null
}

function savePending(stanzaId, chat, items) {
  if (!stanzaId) return
  if (pendingSearches.size > 100) {
    const now = Date.now()
    for (const [key, entry] of pendingSearches) {
      if (entry.expiresAt <= now) pendingSearches.delete(key)
    }
  }
  pendingSearches.set(stanzaId, { chat, items, expiresAt: Date.now() + SEARCH_TTL_MS })
}

function usage(prefix) {
  return [
    '🎵 *MUSIC*',
    '',
    `• *${prefix}music <judul lagu>* — tampilkan 5 pilihan lagu`,
    `• *${prefix}music <artis> - <judul>* — langsung unduh tanpa list`,
    `• *${prefix}music <link Spotify / YouTube>* — unduh dari link`,
    '',
    `Contoh: *${prefix}music* kangen`,
    `Contoh: *${prefix}music* Dewa 19 - Kangen`,
    `Contoh: *${prefix}music* https://open.spotify.com/track/...`,
    '',
    'Hasil: MP3 320 kbps + metadata & cover art.',
    'Ukuran maksimal 50 MB — lebih dari itu ditolak.',
    'Lagu di atas 15 MB dikirim sebagai dokumen.',
  ].join('\n')
}

function sanitizeFileName(value) {
  return String(value || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
    .slice(0, 80)
}

function formatDuration(seconds) {
  const total = Math.round(Number(seconds) || 0)
  if (!total) return null
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${minutes}:${String(rest).padStart(2, '0')}`
}

async function updateStatus(ctx, status, text) {
  if (status?.key && (await editMessage(ctx.sock, ctx.chat, status, text))) return
  await ctx.reply(text).catch(() => {})
}

function friendlyError(error) {
  const detail = String(error?.stderr || error?.message || '').replace(/\u001b\[[0-9;]*m/g, '')

  if (/ffmpeg tidak ditemukan/i.test(detail)) {
    return '❌ ffmpeg tidak tersedia. Jalankan `node node_modules/ffmpeg-static/install.js` lalu coba lagi.'
  }
  if (/Link Spotify harus link lagu/i.test(detail)) {
    return '❌ Link Spotify harus link *lagu* (track), bukan album atau playlist.'
  }
  if (/Private video|Sign in|login required|requires authentication|cookies|age-restricted/i.test(detail)) {
    return '❌ Lagu privat atau butuh login. Gunakan link publik, atau atur cookies lewat `YTDLP_COOKIES` di `.env`.'
  }
  if (/max-filesize|larger than|File is larger|melebihi batas|terlalu besar|permintaan ditolak/i.test(detail)) {
    return '❌ File lebih dari 50 MB, permintaan ditolak.'
  }
  if (/Unsupported URL|is not a valid URL/i.test(detail)) {
    return '❌ Link tidak didukung. Gunakan link Spotify atau YouTube yang publik.'
  }
  if (/Video unavailable|not available|has been removed|HTTP Error 404/i.test(detail)) {
    return '❌ Lagu tidak ditemukan atau sudah dihapus.'
  }
  if (error?.killed || /timed out|ETIMEDOUT|killed/i.test(detail)) {
    return '❌ Unduhan melebihi batas waktu. Coba lagi.'
  }
  if (/No video formats found|no suitable|Requested format/i.test(detail)) {
    return '❌ Format audio tidak tersedia untuk link tersebut.'
  }

  return '❌ Gagal mengunduh lagu. Pastikan link publik dan coba lagi.'
}

export default {
  name: 'music',
  aliases: ['musik', 'song', 'lagu'],
  category: 'Media',
  description: 'Unduh musik MP3 320 kbps dari Spotify/YouTube atau pencarian',
  cooldown: 10,
  queue: 'media',
  hasPending(stanzaId, chat) {
    return Boolean(getPending(stanzaId, chat))
  },
  async run(ctx) {
    const input = ctx.argsText.trim()
    if (!input) {
      await ctx.reply(usage(ctx.prefix))
      return 'skip-cooldown'
    }

    const react = (emoji) => ctx.react(emoji).catch(() => {})

    let target = input
    let spotify = null
    let picked = null

    const pending = getPending(ctx.quoted?.key?.id, ctx.chat)
    if (pending && /^[1-5]$/.test(input)) {
      picked = pending.items[Number(input) - 1]
      if (!picked) {
        await ctx.reply(`❌ Pilihan tidak tersedia. Pilih angka *1–${pending.items.length}*.`)
        return 'skip-cooldown'
      }
      target = picked.url
    } else if (isHttpUrl(input) && isSpotifyUrl(input)) {
      await react('⏳')
      try {
        spotify = await resolveSpotifyTrack(input, ctx.logger)
        target = spotify.query
      } catch (error) {
        ctx.logger.warn({ err: error, url: input }, 'Gagal membaca metadata Spotify')
        await react('❌')
        await ctx.reply(`❌ ${error.message}`)
        return 'skip-cooldown'
      }
    } else if (!isHttpUrl(input) && !hasExplicitArtistTitle(input)) {
      await react('⏳')
      try {
        const items = await searchMusic(input, 5, ctx.logger)
        if (!items.length) {
          await react('❌')
          await ctx.reply('❌ Lagu tidak ditemukan. Coba kata kunci lain.')
          return 'skip-cooldown'
        }

        const list = items
          .map((item, i) => {
            const dur = formatDuration(item.duration)
            const meta = [item.artist ? `👤 ${item.artist}` : null, dur ? `⏱️ ${dur}` : null]
              .filter(Boolean)
              .join(' • ')
            return `${i + 1}. *${item.title}*${meta ? `\n   ${meta}` : ''}`
          })
          .join('\n')

        const text = [
          `🎵 *HASIL PENCARIAN:* ${input}`,
          '',
          list,
          '',
          `Reply pesan ini dengan nomor *1–${items.length}* untuk mengunduh.`,
          `_(Tips: pakai *Artis - Judul* agar langsung unduh tanpa list)_`,
        ].join('\n')

        const sent = await ctx.reply(text)
        savePending(sent?.key?.id, ctx.chat, items)
        await react('✅')
        return 'skip-cooldown'
      } catch (error) {
        ctx.logger.error({ err: error, input }, 'Gagal mencari lagu')
        await react('❌')
        await ctx.reply('❌ Gagal mencari lagu. Coba lagi sebentar.')
        return 'skip-cooldown'
      }
    }

    await react('⏳')

    if (!target) {
      await react('❌')
      await ctx.reply(usage(ctx.prefix))
      return 'skip-cooldown'
    }

    const status = await ctx
      .reply(
        spotify
          ? `🎵 Mengunduh *${spotify.title}* — ${spotify.artist || 'Spotify'}...`
          : picked
            ? `🎵 Mengunduh *${picked.title}*...`
            : '🎵 Mencari & mengunduh lagu, mohon tunggu...',
      )
      .catch(() => null)

    let dir = null

    try {
      const result = await downloadMusic(target, ctx.logger)
      dir = result.dir

      const buffer = await fs.readFile(result.filePath)
      const title = spotify?.title || result.title || picked?.title || 'Musik'
      const artist = spotify?.artist || result.artist || picked?.artist || ''
      const fileName = `${sanitizeFileName(artist ? `${artist} - ${title}` : title) || 'musik'}.mp3`
      const duration = formatDuration(result.duration || spotify?.duration || picked?.duration)

      let sentAsDocument = false

      if (buffer.length > WHATSAPP_AUDIO_LIMIT) {
        sentAsDocument = true
        await ctx.sock.sendMessage(
          ctx.chat,
          {
            document: buffer,
            mimetype: 'audio/mpeg',
            fileName,
            caption: [
              `🎵 *${title}*`,
              artist ? `👤 ${artist}` : null,
              `📦 ${formatBytes(buffer.length)} — dikirim sebagai dokumen.`,
            ]
              .filter(Boolean)
              .join('\n'),
          },
          { quoted: ctx.msg },
        )
      } else {
        await ctx.sock.sendMessage(
          ctx.chat,
          { audio: buffer, mimetype: 'audio/mpeg', fileName, ptt: false },
          { quoted: ctx.msg },
        )
      }

      const info = [
        '✅ *BERHASIL DIUNDUH*',
        `🎵 *${title}*`,
        artist ? `👤 ${artist}` : null,
        `🎚️ MP3 ${result.bitrate} kbps${duration ? ` • ⏱️ ${duration}` : ''} • ${formatBytes(buffer.length)}`,
        sentAsDocument ? '📦 Dikirim sebagai dokumen.' : null,
      ]
        .filter(Boolean)
        .join('\n')

      await updateStatus(ctx, status, info)
      await react('✅')
    } catch (error) {
      ctx.logger.error({ err: error, target }, 'Gagal mengunduh musik')
      await react('❌')
      await updateStatus(ctx, status, friendlyError(error))
    } finally {
      await cleanupDownload(dir)
    }
  },
}
