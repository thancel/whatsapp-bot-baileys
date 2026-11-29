import sharp from 'sharp'
import { getText } from '../lib/utils.js'

function escapeXml(str) {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

function wrapText(text, maxCharsPerLine) {
  const lines = []
  for (const rawLine of text.split(/\r?\n/)) {
    let current = ''
    for (const word of rawLine.trim().split(/\s+/).filter(Boolean)) {
      if (word.length > maxCharsPerLine) {
        if (current) {
          lines.push(current)
          current = ''
        }
        for (let i = 0; i < word.length; i += maxCharsPerLine) {
          lines.push(word.slice(i, i + maxCharsPerLine))
        }
        continue
      }
      const next = current ? `${current} ${word}` : word
      if (next.length > maxCharsPerLine) {
        lines.push(current)
        current = word
      } else {
        current = next
      }
    }
    if (current) lines.push(current)
  }
  return lines
}

function renderBratSvg(text) {
  const padding = 36
  const boxSize = 512 - padding * 2
  let fontSize = 84
  let lines = []

  for (; fontSize >= 24; fontSize -= 4) {
    const maxChars = Math.max(6, Math.floor(boxSize / (fontSize * 0.56)))
    lines = wrapText(text, maxChars)
    const lineHeight = fontSize * 1.15
    if (lines.length * lineHeight <= boxSize) break
  }

  const lineHeight = fontSize * 1.15
  const startY = padding + fontSize * 0.9
  const tspans = lines
    .map((line, i) => `<tspan x="${padding}" y="${Math.round(startY + i * lineHeight)}">${escapeXml(line)}</tspan>`)
    .join('')

  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512">
  <rect width="100%" height="100%" fill="#ffffff"/>
  <text font-family="Arial, Helvetica, sans-serif" font-size="${fontSize}" font-weight="600" fill="#111111" letter-spacing="-0.02em">${tspans}</text>
</svg>`
}

export default {
  name: 'brat',
  aliases: ['stext'],
  category: 'Media',
  description: 'Buat sticker teks ala brat (contoh: !brat halo)',
  cooldown: 3,
  queue: 'sticker',
  async run(ctx) {
    const text = (ctx.argsText || getText(ctx.quoted?.message)).trim()
    if (!text) {
      await ctx.reply(
        `🎨 Format: *${ctx.prefix}brat <teks>* (atau reply pesan teks).\nContoh: *${ctx.prefix}brat halo semua*`,
      )
      return 'skip-cooldown'
    }
    if (text.length > 200) {
      await ctx.reply('❌ Teks terlalu panjang (maksimal 200 karakter).')
      return 'skip-cooldown'
    }

    await ctx.react?.('⏳').catch(() => {})

    try {
      const svg = renderBratSvg(text)
      const webp = await sharp(Buffer.from(svg)).blur(0.7).webp({ quality: 85 }).toBuffer()
      await ctx.sock.sendMessage(ctx.chat, { sticker: webp }, { quoted: ctx.msg })
      await ctx.react?.('✅').catch(() => {})
    } catch (error) {
      ctx.logger.error({ err: error }, 'Gagal membuat sticker brat')
      await ctx.react?.('❌').catch(() => {})
      await ctx.reply('❌ Gagal membuat sticker teks.')
    }
  },
}
