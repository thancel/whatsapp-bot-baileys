import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { rootDir } from '../config.js'

const execFileAsync = promisify(execFile)

const IS_WINDOWS = process.platform === 'win32'
const BIN_DIR = path.join(rootDir, 'bin')
const YTDLP_PATH = path.join(BIN_DIR, IS_WINDOWS ? 'yt-dlp.exe' : 'yt-dlp')

/** Batas keras ukuran file yang diunduh. */
export const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024
/** Batas aman video WhatsApp (di atas ini dikirim sebagai dokumen). */
export const WHATSAPP_VIDEO_LIMIT = 15 * 1024 * 1024
export const WHATSAPP_AUDIO_LIMIT = 15 * 1024 * 1024

export const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif'])
export const AUDIO_EXTS = new Set(['mp3', 'm4a', 'aac', 'opus', 'ogg', 'wav', 'flac'])

export function isHttpUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

export function isImageUrl(value) {
  try {
    const pathname = new URL(value).pathname.toLowerCase()
    return /\.(jpe?g|png|webp|gif|bmp|avif)$/.test(pathname)
  } catch {
    return false
  }
}

function hostnameOf(value) {
  try {
    return new URL(value).hostname.toLowerCase()
  } catch {
    return ''
  }
}

export function isSpotifyUrl(value) {
  const host = hostnameOf(value)
  return host === 'spotify.link' || host === 'spotify.com' || host.endsWith('.spotify.com')
}

export function isYouTubeUrl(value) {
  const host = hostnameOf(value)
  return (
    host === 'youtu.be' ||
    host === 'youtube.com' ||
    host.endsWith('.youtube.com') ||
    host === 'youtube-nocookie.com'
  )
}

export function formatBytes(bytes) {
  if (!bytes) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const value = bytes / 1024 ** index
  return `${value.toFixed(value >= 10 || index === 0 ? 0 : 1)} ${units[index]}`
}

let ffmpegPromise

/** Cari ffmpeg: dari paket ffmpeg-static, lalu dari PATH. */
export function getFfmpegPath() {
  if (!ffmpegPromise) {
    ffmpegPromise = (async () => {
      try {
        const { default: ffmpegStatic } = await import('ffmpeg-static')
        if (ffmpegStatic && fs.existsSync(ffmpegStatic)) return ffmpegStatic
      } catch {
        // paket tidak tersedia, lanjut cek PATH
      }

      try {
        await execFileAsync('ffmpeg', ['-version'], { timeout: 10_000, windowsHide: true })
        return 'ffmpeg'
      } catch {
        return null
      }
    })()
  }

  return ffmpegPromise
}

let ytdlpPromise

/** Pastikan yt-dlp tersedia; unduh otomatis ke folder bin/ jika belum ada. */
export function ensureYtDlp(logger) {
  if (!ytdlpPromise) {
    ytdlpPromise = (async () => {
      try {
        const stat = await fsp.stat(YTDLP_PATH)
        if (stat.size > 1024 * 1024) return YTDLP_PATH
      } catch {
        // belum ada, unduh
      }

      await fsp.mkdir(BIN_DIR, { recursive: true })

      const asset = IS_WINDOWS
        ? 'yt-dlp.exe'
        : process.platform === 'darwin'
          ? 'yt-dlp_macos'
          : process.arch === 'arm64'
            ? 'yt-dlp_linux_aarch64'
            : 'yt-dlp_linux'

      const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`
      logger?.info(`yt-dlp belum ada, mengunduh dari ${url}`)

      const response = await fetch(url, {
        redirect: 'follow',
        signal: AbortSignal.timeout(180_000),
      })
      if (!response.ok) {
        throw new Error(`Gagal mengunduh yt-dlp (HTTP ${response.status})`)
      }

      const buffer = Buffer.from(await response.arrayBuffer())
      await fsp.writeFile(YTDLP_PATH, buffer)
      if (!IS_WINDOWS) await fsp.chmod(YTDLP_PATH, 0o755)

      logger?.info(`yt-dlp siap: ${YTDLP_PATH}`)
      return YTDLP_PATH
    })().catch((error) => {
      ytdlpPromise = null
      throw error
    })
  }

  return ytdlpPromise
}

async function runYtDlp(args, logger) {
  const binary = await ensureYtDlp(logger)
  const ffmpeg = await getFfmpegPath()

  const finalArgs = [
    '--no-playlist',
    '--no-warnings',
    '--quiet',
    '--no-progress',
    '--no-mtime',
    '--restrict-filenames',
    '--retries',
    '3',
    '--socket-timeout',
    '30',
  ]

  if (ffmpeg) finalArgs.push('--ffmpeg-location', ffmpeg)

  const cookies = process.env.YTDLP_COOKIES
  if (cookies && fs.existsSync(cookies)) finalArgs.push('--cookies', cookies)

  finalArgs.push(...args)
  logger?.debug?.(`yt-dlp: ${finalArgs.join(' ')}`)

  try {
    const { stdout, stderr } = await execFileAsync(binary, finalArgs, {
      timeout: 10 * 60 * 1000,
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
    })
    return { stdout, stderr, ffmpeg }
  } catch (error) {
    const detail = String(error.stderr || error.message || '').trim()
    const wrapped = new Error(detail.split(/\r?\n/).slice(-6).join('\n') || 'yt-dlp gagal')
    wrapped.stderr = detail
    wrapped.code = error.code
    wrapped.killed = error.killed
    throw wrapped
  }
}

async function pickDownloadedFile(stdout, dir) {
  const lines = String(stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (fs.existsSync(lines[i])) return lines[i]
  }

  const files = (await fsp.readdir(dir)).filter(
    (file) => !file.endsWith('.part') && !file.endsWith('.ytdl'),
  )
  if (!files.length) throw new Error('File hasil unduhan tidak ditemukan.')

  const withSizes = await Promise.all(
    files.map(async (file) => {
      const filePath = path.join(dir, file)
      const stat = await fsp.stat(filePath)
      return { filePath, size: stat.size }
    }),
  )
  withSizes.sort((a, b) => b.size - a.size)
  return withSizes[0].filePath
}

function titleFromFile(filePath) {
  return path
    .basename(filePath, path.extname(filePath))
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90)
}

async function finalizeDownload(dir, stdout, logger) {
  const filePath = await pickDownloadedFile(stdout, dir)
  const stat = await fsp.stat(filePath)

  if (stat.size > MAX_DOWNLOAD_BYTES) {
    throw new Error(`Ukuran file ${formatBytes(stat.size)} melebihi batas ${formatBytes(MAX_DOWNLOAD_BYTES)}.`)
  }

  return {
    dir,
    filePath,
    size: stat.size,
    ext: path.extname(filePath).slice(1).toLowerCase(),
    title: titleFromFile(filePath) || 'Media',
  }
}

export async function cleanupDownload(dir) {
  if (!dir) return
  await fsp.rm(dir, { recursive: true, force: true }).catch(() => {})
}

/** Konversi buffer media via ffmpeg di folder sementara yang otomatis dibersihkan. */
export async function convertMedia(buffer, inputExt, outputExt, buildArgs) {
  const ffmpeg = await getFfmpegPath()
  if (!ffmpeg) throw new Error('ffmpeg tidak ditemukan.')

  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'wa-ff-'))
  const inputPath = path.join(dir, `in.${inputExt}`)
  const outputPath = path.join(dir, `out.${outputExt}`)

  try {
    await fsp.writeFile(inputPath, buffer)
    await execFileAsync(ffmpeg, ['-y', ...buildArgs(inputPath, outputPath)], {
      timeout: 120_000,
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
    })
    return await fsp.readFile(outputPath)
  } finally {
    await cleanupDownload(dir)
  }
}

/**
 * Perkirakan ukuran hasil unduhan tanpa mengunduh file.
 * Mengembalikan null kalau ukuran tidak diketahui.
 */
async function probeSize(url, format, logger) {
  try {
    const { stdout } = await runYtDlp(
      ['-f', format, '--skip-download', '--print', '%(filesize,filesize_approx)s', url],
      logger,
    )
    const size = Number.parseFloat(String(stdout || '').trim())
    return Number.isFinite(size) && size > 0 ? size : null
  } catch {
    return null
  }
}

/** Unduh video (atau gambar dari post foto) dengan batas tinggi tertentu. */
export async function downloadVideo(url, quality = '360', logger) {
  const height = Number.parseInt(quality, 10) || 360
  const ffmpeg = await getFfmpegPath()

  const format = ffmpeg
    ? `bv*[height<=${height}][ext=mp4]+ba[ext=m4a]/b[height<=${height}][ext=mp4]/b[height<=${height}]/bv*[height<=${height}]+ba/b`
    : `b[height<=${height}][ext=mp4]/b[height<=${height}]/b`

  // Tolak lebih awal sebelum mengunduh file besar.
  const estimated = await probeSize(url, format, logger)
  if (estimated && estimated > MAX_DOWNLOAD_BYTES) {
    throw new Error(`Video lebih dari ${formatBytes(MAX_DOWNLOAD_BYTES)}, permintaan ditolak.`)
  }

  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'wa-dl-'))
  const template = path.join(dir, '%(title).70s.%(ext)s')

  try {
    const { stdout } = await runYtDlp(
      [
        '-f',
        format,
        '--merge-output-format',
        'mp4',
        '--max-filesize',
        String(MAX_DOWNLOAD_BYTES),
        '-o',
        template,
        '--print',
        'after_move:filepath',
        url,
      ],
      logger,
    )

    return await finalizeDownload(dir, stdout, logger)
  } catch (error) {
    await cleanupDownload(dir)
    throw error
  }
}

/** Unduh audio saja (mp3 jika ffmpeg tersedia). */
export async function downloadAudio(url, logger) {
  const ffmpeg = await getFfmpegPath()
  const format = ffmpeg ? 'bestaudio/best' : 'bestaudio[ext=m4a]/bestaudio/best'

  const estimated = await probeSize(url, format, logger)
  if (estimated && estimated > MAX_DOWNLOAD_BYTES) {
    throw new Error(`File lebih dari ${formatBytes(MAX_DOWNLOAD_BYTES)}, permintaan ditolak.`)
  }

  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'wa-dl-'))
  const template = path.join(dir, '%(title).70s.%(ext)s')

  const args = [
    '-f',
    format,
    '--max-filesize',
    String(MAX_DOWNLOAD_BYTES),
    '-o',
    template,
  ]

  if (ffmpeg) {
    args.push('-x', '--audio-format', 'mp3', '--audio-quality', '128K')
  }

  args.push('--print', 'after_move:filepath', url)

  try {
    const { stdout } = await runYtDlp(args, logger)
    return await finalizeDownload(dir, stdout, logger)
  } catch (error) {
    await cleanupDownload(dir)
    throw error
  }
}

const SPOTIFY_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

/** Baca data track dari halaman embed Spotify (judul, artis, durasi, cover). */
async function fetchSpotifyEntity(trackId) {
  try {
    const response = await fetch(`https://open.spotify.com/embed/track/${trackId}`, {
      headers: { 'user-agent': SPOTIFY_UA, 'accept-language': 'en' },
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) return null

    const html = await response.text()
    const match = html.match(/<script[^>]+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)
    if (!match) return null

    const data = JSON.parse(match[1])
    return data?.props?.pageProps?.state?.data?.entity ?? null
  } catch {
    return null
  }
}

/**
 * Ambil judul/artis dari link Spotify lewat halaman embed publik.
 * Link album/playlist ditolak karena butuh daftar track dari API resmi.
 */
export async function resolveSpotifyTrack(url, logger) {
  let target = url
  const host = hostnameOf(url)

  // Link pendek spotify.link harus diikuti dulu untuk mendapat URL aslinya.
  if (host === 'spotify.link') {
    try {
      const response = await fetch(url, {
        redirect: 'follow',
        headers: { 'user-agent': SPOTIFY_UA },
        signal: AbortSignal.timeout(20_000),
      })
      await response.body?.cancel().catch(() => {})
      target = response.url || url
    } catch {
      throw new Error('Link Spotify tidak bisa dibuka. Gunakan link track lengkap.')
    }
  }

  const parsed = new URL(target)
  const match = parsed.pathname.match(/\/track\/([A-Za-z0-9]{10,})/)
  if (!match) {
    throw new Error('Link Spotify harus link lagu (track), bukan album atau playlist.')
  }

  const entity = await fetchSpotifyEntity(match[1])

  let title = String(entity?.name || entity?.title || '').trim()
  let artist = (entity?.artists || [])
    .map((item) => item?.name)
    .filter(Boolean)
    .join(', ')
  let thumbnail = entity?.visualIdentity?.image?.[0]?.url || null
  let duration = Number(entity?.duration) > 0 ? Number(entity.duration) / 1000 : 0

  // Cadangan: endpoint oEmbed (hanya memberi judul + cover).
  if (!title) {
    let response
    try {
      response = await fetch(
        `https://open.spotify.com/oembed?url=${encodeURIComponent(target)}`,
        {
          headers: { 'user-agent': SPOTIFY_UA, accept: 'application/json' },
          signal: AbortSignal.timeout(20_000),
        },
      )
    } catch {
      throw new Error('Gagal menghubungi Spotify. Coba lagi nanti.')
    }

    if (!response.ok) {
      throw new Error(`Gagal membaca metadata Spotify (HTTP ${response.status}).`)
    }

    const data = await response.json()
    title = String(data.title || '').trim()
    artist = String(data.author_name || '').trim()
    thumbnail = data.thumbnail_url || thumbnail
  }

  if (!title) throw new Error('Judul lagu Spotify tidak terbaca.')

  const query = [artist, title].filter(Boolean).join(' ')
  logger?.info(`Spotify: mencari "${query}" di YouTube`)

  return {
    title,
    artist,
    query,
    duration,
    thumbnail,
    sourceUrl: target,
  }
}

/** Cari daftar lagu dari YouTube tanpa mengunduh (dipakai untuk pilih hasil). */
export async function searchMusic(query, count = 5, logger) {
  const { stdout } = await runYtDlp(
    ['--flat-playlist', '--no-playlist', '-J', `ytsearch${count}:${query}`],
    logger,
  )
  const data = JSON.parse(stdout || '{}')
  return (data.entries || [])
    .slice(0, count)
    .map((entry) => ({
      title: String(entry.title || 'Tanpa judul').trim(),
      artist: String(entry.uploader || entry.channel || '').trim(),
      duration: Number(entry.duration) || 0,
      url: entry.webpage_url || entry.url || (entry.id ? `https://www.youtube.com/watch?v=${entry.id}` : ''),
    }))
    .filter((item) => item.url)
}

/**
 * Unduh musik kualitas tinggi (MP3 320 kbps) dari link yang didukung yt-dlp
 * atau dari teks pencarian. Metadata + cover art ikut ditanam ke file.
 */
export async function downloadMusic(target, logger, options = {}) {
  const ffmpeg = await getFfmpegPath()
  if (!ffmpeg) {
    throw new Error('ffmpeg tidak ditemukan, musik tidak bisa dikonversi ke MP3.')
  }

  const bitrate = String(options.bitrate || '320')
  const query = isHttpUrl(target) ? target : `ytsearch1:${target}`

  // Cek ukuran lebih awal untuk link langsung (bukan pencarian).
  if (isHttpUrl(target)) {
    const estimated = await probeSize(query, 'bestaudio/best', logger)
    if (estimated && estimated > MAX_DOWNLOAD_BYTES) {
      throw new Error(`File lebih dari ${formatBytes(MAX_DOWNLOAD_BYTES)}, permintaan ditolak.`)
    }
  }

  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'wa-music-'))
  const template = path.join(dir, '%(title).80s.%(ext)s')

  const args = [
    '-f',
    'bestaudio/best',
    '--no-playlist',
    '-x',
    '--audio-format',
    'mp3',
    '--audio-quality',
    `${bitrate}K`,
    '--embed-thumbnail',
    '--convert-thumbnails',
    'jpg',
    '--add-metadata',
    '--no-simulate',
    '--max-filesize',
    String(MAX_DOWNLOAD_BYTES),
    '-o',
    template,
    '--print',
    'after_move:FILE:%(filepath)s',
    '--print',
    'META_TRACK:%(track,title)s',
    '--print',
    'META_ARTIST:%(artist,uploader)s',
    '--print',
    'META_DURATION:%(duration)s',
    query,
  ]

  try {
    const { stdout } = await runYtDlp(args, logger)

    let filePath = null
    let title = ''
    let artist = ''
    let duration = 0

    for (const line of String(stdout || '').split(/\r?\n/)) {
      if (line.startsWith('FILE:')) filePath = line.slice(5).trim()
      else if (line.startsWith('META_TRACK:')) title = line.slice(11).trim()
      else if (line.startsWith('META_ARTIST:')) artist = line.slice(12).trim()
      else if (line.startsWith('META_DURATION:')) duration = Number.parseFloat(line.slice(14))
    }

    if (!filePath || !fs.existsSync(filePath)) {
      filePath = await pickDownloadedFile(stdout, dir)
    }

    const stat = await fsp.stat(filePath)
    if (stat.size > MAX_DOWNLOAD_BYTES) {
      throw new Error(
        `Ukuran file ${formatBytes(stat.size)} melebihi batas ${formatBytes(MAX_DOWNLOAD_BYTES)}.`,
      )
    }

    return {
      dir,
      filePath,
      size: stat.size,
      ext: path.extname(filePath).slice(1).toLowerCase(),
      title: title || titleFromFile(filePath) || 'Musik',
      artist,
      duration: Number.isFinite(duration) ? duration : 0,
      bitrate: Number.parseInt(bitrate, 10) || 320,
    }
  } catch (error) {
    await cleanupDownload(dir)
    throw error
  }
}

/** Pastikan video berformat MP4 agar kompatibel dengan WhatsApp. */
export async function ensureMp4(result, logger) {
  if (['mp4', 'm4v', 'mov'].includes(result.ext)) return result

  const ffmpeg = await getFfmpegPath()
  if (!ffmpeg) return result

  const output = path.join(result.dir, 'converted.mp4')
  logger?.info(`Mengonversi ${result.ext} ke mp4...`)

  await execFileAsync(
    ffmpeg,
    [
      '-y',
      '-i',
      result.filePath,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '26',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      output,
    ],
    { timeout: 10 * 60 * 1000, maxBuffer: 10 * 1024 * 1024, windowsHide: true },
  )

  const stat = await fsp.stat(output)
  if (stat.size > MAX_DOWNLOAD_BYTES) {
    throw new Error(
      `Ukuran video setelah konversi ${formatBytes(stat.size)} melebihi batas ${formatBytes(MAX_DOWNLOAD_BYTES)}.`,
    )
  }

  return {
    ...result,
    filePath: output,
    ext: 'mp4',
    size: stat.size,
  }
}

/** Unduh gambar langsung dari URL (jpg/png/webp/gif). */
export async function downloadImage(url) {
  const response = await fetch(url, {
    redirect: 'follow',
    headers: {
      'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
      accept: 'image/avif,image/webp,image/*,*/*;q=0.8',
    },
    signal: AbortSignal.timeout(45_000),
  })

  if (!response.ok) {
    throw new Error(`Gagal mengunduh gambar (HTTP ${response.status})`)
  }

  const contentType = response.headers.get('content-type') || ''
  if (!contentType.startsWith('image/')) {
    throw new Error('Link tersebut bukan file gambar.')
  }

  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.length > 20 * 1024 * 1024) {
    throw new Error('Gambar terlalu besar (maksimal 20 MB).')
  }

  return buffer
}
