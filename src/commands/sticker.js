import { downloadMediaMessage, getContentType } from '@whiskeysockets/baileys'
import sharp from 'sharp'
import { convertMedia } from '../lib/downloader.js'
import { unwrapMessage } from '../lib/utils.js'

const MAX_STICKER_BYTES = 1024 * 1024

async function imageToSticker(buffer) {
  let webp = await sharp(buffer)
    .resize(512, 512, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .webp({ quality: 85 })
    .toBuffer()

  if (webp.length > MAX_STICKER_BYTES) {
    webp = await sharp(buffer)
      .resize(512, 512, {
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .webp({ quality: 55 })
      .toBuffer()
  }

  return webp
}

async function videoToSticker(buffer, fps = 15, quality = 60) {
  const vf = `scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,fps=${fps}`
  return convertMedia(buffer, 'mp4', 'webp', (input, output) => [
    '-i',
    input,
    '-t',
    '6',
    '-vf',
    vf,
    '-vcodec',
    'libwebp',
    '-loop',
    '0',
    '-an',
    '-vsync',
    '0',
    '-q:v',
    String(quality),
    output,
  ])
}

export default {
  name: 'sticker',
  aliases: ['s', 'stiker'],
  category: 'Media',
  description: 'Ubah gambar/video/GIF jadi sticker (kirim/reply media)',
  cooldown: 5,
  queue: 'sticker',
  async run(ctx) {
    const target = ctx.quoted ?? ctx.msg
    const inner = unwrapMessage(target.message)
    const type = getContentType(inner)

    if (type !== 'imageMessage' && type !== 'videoMessage') {
      await ctx.reply(
        `🎨 Format: kirim/reply gambar, video, atau GIF dengan *${ctx.prefix}sticker* (video maks 6 detik).`,
      )
      return 'skip-cooldown'
    }

    await ctx.react('⏳')

    try {
      const buffer = await downloadMediaMessage(target, 'buffer', {}, {
        logger: ctx.logger,
        reuploadRequest: ctx.sock.updateMediaMessage,
      })

      let webp
      if (type === 'imageMessage') {
        webp = await imageToSticker(buffer)
      } else {
        webp = await videoToSticker(buffer, 15, 60)
        if (webp.length > MAX_STICKER_BYTES) {
          webp = await videoToSticker(buffer, 10, 35)
        }
      }

      if (webp.length > MAX_STICKER_BYTES) {
        await ctx.react('❌')
        return ctx.reply('❌ Sticker melebihi 1 MB. Coba video yang lebih pendek.')
      }

      await ctx.sock.sendMessage(ctx.chat, { sticker: webp }, { quoted: ctx.msg })
      await ctx.react('✅')
    } catch (error) {
      ctx.logger.error({ err: error }, 'Gagal membuat sticker')
      await ctx.react('❌')
      await ctx.reply('❌ Gagal membuat sticker. Pastikan medianya valid dan tidak terlalu besar.')
    }
  },
}
