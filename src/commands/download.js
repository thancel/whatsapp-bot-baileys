import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import {
  AUDIO_EXTS,
  IMAGE_EXTS,
  WHATSAPP_AUDIO_LIMIT,
  WHATSAPP_VIDEO_LIMIT,
  cleanupDownload,
  downloadAudio,
  downloadImage,
  downloadVideo,
  ensureMp4,
  formatBytes,
  isHttpUrl,
  isImageUrl,
} from '../lib/downloader.js'
import { editMessage } from '../lib/utils.js'

const QUALITIES = new Set(['360', '480', '720', '1080'])

const AUDIO_MIMETYPES = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  opus: 'audio/ogg; codecs=opus',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  flac: 'audio/flac',
}

function usage(prefix) {
  return [
    '🎬 *DOWNLOADER*',
    '',
    `• *${prefix}download <link>* — video 360p (default)`,
    `• *${prefix}download 720 <link>* — video 720p`,
    `• *${prefix}download audio <link>* — ambil suaranya saja (mp3)`,
    `• *${prefix}download 480/1080 <link>* — kualitas lain`,
    '',
    'Mendukung YouTube, TikTok, Instagram, X/Twitter, Facebook, dan situs lain yang didukung yt-dlp.',
    'Ukuran maksimal 50 MB — video lebih dari 50 MB akan ditolak.',
    'Video di atas 15 MB otomatis dikirim sebagai dokumen.',
  ].join('\n')
}

/** Normalisasi gambar agar aman dikirim ke WhatsApp (JPEG, maks. 1600 px). */
async function toJpeg(buffer) {
  let output = await sharp(buffer)
    .rotate()
    .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 90 })
    .toBuffer()

  if (output.length > 4.5 * 1024 * 1024) {
    output = await sharp(buffer)
      .rotate()
      .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 70 })
      .toBuffer()
  }

  if (output.length > 5 * 1024 * 1024) {
    throw new Error('Gambar terlalu besar untuk dikirim.')
  }

  return output
}

async function updateStatus(ctx, status, text) {
  if (status?.key && (await editMessage(ctx.sock, ctx.chat, status, text))) return
  await ctx.reply(text).catch(() => {})
}

async function sendAudio(ctx, buffer, result) {
  const mimetype = AUDIO_MIMETYPES[result.ext] || 'audio/mpeg'
  const fileName = path.basename(result.filePath)

  if (buffer.length > WHATSAPP_AUDIO_LIMIT) {
    await ctx.sock.sendMessage(
      ctx.chat,
      {
        document: buffer,
        mimetype,
        fileName,
        caption: `🎵 ${result.title}\n📦 ${formatBytes(buffer.length)} — dikirim sebagai dokumen.`,
      },
      { quoted: ctx.msg },
    )
    return
  }

  await ctx.sock.sendMessage(
    ctx.chat,
    { audio: buffer, mimetype, fileName, ptt: false },
    { quoted: ctx.msg },
  )
}

async function sendVideo(ctx, buffer, result, quality) {
  const fileName = path.basename(result.filePath)
  const info = `📺 ${quality}p • ${formatBytes(buffer.length)}`

  if (buffer.length > WHATSAPP_VIDEO_LIMIT) {
    await ctx.sock.sendMessage(
      ctx.chat,
      {
        document: buffer,
        mimetype: 'video/mp4',
        fileName,
        caption: `🎬 ${result.title}\n${info}\n📄 Dikirim sebagai dokumen karena melebihi batas video WhatsApp.`,
      },
      { quoted: ctx.msg },
    )
    return
  }

  await ctx.sock.sendMessage(
    ctx.chat,
    {
      video: buffer,
      mimetype: 'video/mp4',
      fileName,
      caption: `🎬 ${result.title}\n${info}`,
    },
    { quoted: ctx.msg },
  )
}

function friendlyError(error, mode = 'video') {
  const detail = String(error?.stderr || error?.message || '').replace(/\u001b\[[0-9;]*m/g, '')

  if (/Unsupported URL|is not a valid URL/i.test(detail)) {
    return '❌ Link tidak didukung. Coba link video/gambar yang publik.'
  }
  if (/Private video|Sign in|login required|requires authentication|cookies|This video is private/i.test(detail)) {
    return '❌ Media privat atau butuh login. Gunakan link publik, atau atur cookies lewat `YTDLP_COOKIES` di `.env`.'
  }
  if (/max-filesize|larger than|File is larger|melebihi batas|terlalu besar|permintaan ditolak/i.test(detail)) {
    return mode === 'audio'
      ? '❌ File lebih dari 50 MB, permintaan ditolak.'
      : '❌ Video lebih dari 50 MB, permintaan ditolak.'
  }
  if (/Video unavailable|not available|has been removed|HTTP Error 404/i.test(detail)) {
    return '❌ Media tidak tersedia atau sudah dihapus.'
  }
  if (error?.killed || /timed out|ETIMEDOUT|killed/i.test(detail)) {
    return '❌ Unduhan melebihi batas waktu. Coba lagi atau pilih kualitas lebih rendah.'
  }
  if (/not a file image|bukan file gambar/i.test(detail)) {
    return '❌ Link tersebut bukan file gambar.'
  }

  return '❌ Gagal mengunduh. Pastikan link publik dan didukung (YouTube, TikTok, Instagram, X, Facebook, dll).'
}

export default {
  name: 'download',
  aliases: ['dl'],
  category: 'Media',
  description: 'Unduh video/gambar/audio dari link (360p default, 720p, audio)',
  cooldown: 10,
  queue: 'media',
  async run(ctx) {
    let mode = 'video'
    let quality = '360'
    let url = null

    for (const rawArg of ctx.args) {
      const arg = rawArg.toLowerCase()

      if (['audio', 'mp3', 'suara'].includes(arg)) {
        mode = 'audio'
        continue
      }

      const match = arg.match(/^(\d{3,4})p?$/)
      if (match && QUALITIES.has(match[1])) {
        quality = match[1]
        continue
      }

      if (!url && isHttpUrl(rawArg)) {
        url = rawArg
      }
    }

    if (!url) {
      await ctx.reply(usage(ctx.prefix))
      return 'skip-cooldown'
    }

    const react = (emoji) => ctx.react(emoji).catch(() => {})

    await react('⏳')
    const status = await ctx
      .reply(
        mode === 'audio'
          ? '⏳ Mengunduh audio, mohon tunggu...'
          : `⏳ Mengunduh media ${quality}p, mohon tunggu...`,
      )
      .catch(() => null)

    let dir = null

    try {
      if (mode === 'audio') {
        const result = await downloadAudio(url, ctx.logger)
        dir = result.dir
        const buffer = await fs.readFile(result.filePath)

        await sendAudio(ctx, buffer, result)
        await updateStatus(
          ctx,
          status,
          ['✅ *BERHASIL DIUNDUH*', `🎵 ${result.title}`, `🎚️ ${formatBytes(buffer.length)}`].join(
            '\n',
          ),
        )
      } else if (isImageUrl(url)) {
        const buffer = await downloadImage(url)
        const jpeg = await toJpeg(buffer)

        await ctx.sock.sendMessage(
          ctx.chat,
          { image: jpeg, caption: '🖼️ *Gambar berhasil diunduh.*' },
          { quoted: ctx.msg },
        )
        await updateStatus(ctx, status, '✅ *BERHASIL DIUNDUH*\n🖼️ Gambar')
      } else {
        let result = await downloadVideo(url, quality, ctx.logger)
        dir = result.dir

        if (IMAGE_EXTS.has(result.ext)) {
          const buffer = await fs.readFile(result.filePath)
          const jpeg = await toJpeg(buffer)

          await ctx.sock.sendMessage(
            ctx.chat,
            { image: jpeg, caption: `🖼️ ${result.title}` },
            { quoted: ctx.msg },
          )
          await updateStatus(ctx, status, `✅ *BERHASIL DIUNDUH*\n🖼️ ${result.title}`)
        } else if (AUDIO_EXTS.has(result.ext)) {
          const buffer = await fs.readFile(result.filePath)

          await sendAudio(ctx, buffer, result)
          await updateStatus(
            ctx,
            status,
            ['✅ *BERHASIL DIUNDUH*', `🎵 ${result.title}`, `🎚️ ${formatBytes(buffer.length)}`].join(
              '\n',
            ),
          )
        } else {
          result = await ensureMp4(result, ctx.logger)
          const buffer = await fs.readFile(result.filePath)

          await sendVideo(ctx, buffer, result, quality)
          await updateStatus(
            ctx,
            status,
            [
              '✅ *BERHASIL DIUNDUH*',
              `🎬 ${result.title}`,
              `📺 ${quality}p • ${formatBytes(buffer.length)}`,
            ].join('\n'),
          )
        }
      }

      await react('✅')
    } catch (error) {
      ctx.logger.error({ err: error, url }, 'Gagal mengunduh media')
      await react('❌')
      await updateStatus(ctx, status, friendlyError(error, mode))
    } finally {
      await cleanupDownload(dir)
    }
  },
}
