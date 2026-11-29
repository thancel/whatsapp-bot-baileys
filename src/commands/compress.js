import { downloadMediaMessage, getContentType } from '@whiskeysockets/baileys'
import sharp from 'sharp'
import { MAX_DOWNLOAD_BYTES, convertMedia, formatBytes } from '../lib/downloader.js'
import { unwrapMessage } from '../lib/utils.js'

export const MAX_COMPRESS_VIDEO_SECONDS = 30
const MIN_RES = 64
const MAX_RES = 1920

export function parseResolutionArg(arg) {
  if (!arg) return null
  const match = String(arg).trim().match(/^(\d{2,4})p?$/i)
  if (!match) return Number.NaN
  const value = Number.parseInt(match[1], 10)
  if (value < MIN_RES || value > MAX_RES) return Number.NaN
  return value - (value % 2)
}

export function validateVideoMeta(video) {
  const seconds = Number(video?.seconds || 0)
  if (seconds > MAX_COMPRESS_VIDEO_SECONDS) {
    return `❌ Durasi video ${seconds} detik melebihi batas maksimal ${MAX_COMPRESS_VIDEO_SECONDS} detik.`
  }
  const fileLength = Number(video?.fileLength || 0)
  if (fileLength > MAX_DOWNLOAD_BYTES) {
    return `❌ Ukuran video (${formatBytes(fileLength)}) melebihi batas ${formatBytes(MAX_DOWNLOAD_BYTES)}.`
  }
  return null
}

async function compressImage(buffer, targetPx) {
  const image = sharp(buffer).rotate()
  const meta = await image.metadata()
  const rotated = (meta.orientation || 1) >= 5 && (meta.orientation || 1) <= 8
  const width = (rotated ? meta.height : meta.width) || 1280
  const height = (rotated ? meta.width : meta.height) || 1280

  const resizeOpts = targetPx
    ? { width: targetPx, height: targetPx, fit: 'inside', withoutEnlargement: true }
    : {
        width: Math.max(MIN_RES, Math.round(width * 0.5)),
        height: Math.max(MIN_RES, Math.round(height * 0.5)),
        fit: 'inside',
      }

  return image.resize(resizeOpts).jpeg({ quality: 55, mozjpeg: true }).toBuffer()
}

async function compressVideo(buffer, targetPx) {
  // Tanpa resolusi: turun 50% tiap kompres (dibulatkan genap untuk x264 + yuv420p).
  const vf = targetPx
    ? `scale='if(gt(ih,${targetPx}),-2,trunc(iw/2)*2)':'if(gt(ih,${targetPx}),${targetPx},trunc(ih/2)*2)'`
    : "scale='max(2,trunc(iw*0.5/2)*2)':'max(2,trunc(ih*0.5/2)*2)'"

  return convertMedia(buffer, 'mp4', 'mp4', (input, output) => [
    '-i',
    input,
    '-t',
    String(MAX_COMPRESS_VIDEO_SECONDS),
    '-vf',
    vf,
    '-c:v',
    'libx264',
    '-crf',
    '30',
    '-preset',
    'veryfast',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-c:a',
    'aac',
    '-b:a',
    '96k',
    output,
  ])
}

export default {
  name: 'compress',
  aliases: ['kompres', 'cmp'],
  category: 'Media',
  description: 'Kompres foto/video 50% atau resolusi tertentu (maks 30 detik)',
  cooldown: 3,
  queue: 'media',
  async run(ctx) {
    const target = ctx.quoted ?? ctx.msg
    const inner = unwrapMessage(target.message)
    const type = getContentType(inner)

    if (type !== 'imageMessage' && type !== 'videoMessage') {
      await ctx.reply(
        `🗜️ Format: kirim/reply foto atau video dengan *${ctx.prefix}compress [resolusi]*\nContoh: *${ctx.prefix}compress* (skala 50%), *${ctx.prefix}compress 360* (video maks ${MAX_COMPRESS_VIDEO_SECONDS} detik).`,
      )
      return 'skip-cooldown'
    }

    const targetPx = parseResolutionArg(ctx.args[0])
    if (Number.isNaN(targetPx)) {
      await ctx.reply(`❌ Resolusi harus angka antara ${MIN_RES}–${MAX_RES} (contoh: *${ctx.prefix}compress 480*).`)
      return 'skip-cooldown'
    }

    if (type === 'videoMessage') {
      const errorMsg = validateVideoMeta(inner.videoMessage)
      if (errorMsg) {
        await ctx.reply(errorMsg)
        return 'skip-cooldown'
      }
    }

    await ctx.react('⏳')

    try {
      const buffer = await downloadMediaMessage(target, 'buffer', {}, {
        logger: ctx.logger,
        reuploadRequest: ctx.sock.updateMediaMessage,
      })

      const out =
        type === 'imageMessage' ? await compressImage(buffer, targetPx) : await compressVideo(buffer, targetPx)
      const savedPct = Math.round((1 - out.length / buffer.length) * 100)
      const sizeNote = savedPct >= 0 ? `hemat ${savedPct}%` : `lebih besar ${Math.abs(savedPct)}%`
      const modeNote = targetPx ? `maks ${targetPx}p` : 'skala 50%'
      const caption = `✅ *KOMPRES SELESAI* (${modeNote})\n📦 ${formatBytes(buffer.length)} → ${formatBytes(out.length)} (${sizeNote})`

      if (type === 'imageMessage') {
        await ctx.sock.sendMessage(ctx.chat, { image: out, caption }, { quoted: ctx.msg })
      } else {
        await ctx.sock.sendMessage(
          ctx.chat,
          {
            video: out,
            mimetype: 'video/mp4',
            gifPlayback: Boolean(inner.videoMessage?.gifPlayback),
            caption,
          },
          { quoted: ctx.msg },
        )
      }

      await ctx.react('✅')
    } catch (error) {
      ctx.logger.error({ err: error }, 'Gagal mengompres media')
      await ctx.react('❌')
      await ctx.reply('❌ Gagal mengompres media. Pastikan file valid dan tidak terlalu besar.')
    }
  },
}
