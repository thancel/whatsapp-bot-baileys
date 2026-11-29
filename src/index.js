import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys'
import { Boom } from '@hapi/boom'
import pino from 'pino'
import qrcodeTerminal from 'qrcode-terminal'
import QRCode from 'qrcode'
import fs from 'node:fs'
import path from 'node:path'
import { config, rootDir } from './config.js'
import { loadCommands } from './lib/commands.js'
import { clearGroupCache } from './lib/utils.js'
import { createHandler } from './handler.js'

const logger = pino({
  level: config.logLevel,
  ...(process.stdout.isTTY
    ? {
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:HH:MM:ss',
            ignore: 'pid,hostname',
          },
        },
      }
    : {}),
})

const baileysLevel = ['debug', 'trace', 'fatal', 'silent'].includes(config.logLevel)
  ? config.logLevel
  : 'error'
const baileysLogger = logger.child({}, { level: baileysLevel })

// libsignal mencetak rotasi sesi langsung ke console.info/warn; saring tanpa mengubah node_modules.
const LIBSIGNAL_NOISE =
  /^(Closing session:|Opening session:|Removing old closed session:|Closing open session in favor of incoming prekey bundle|Session already (closed|open)|Decrypted message with closed session\.|Migrating session to:)/
for (const method of ['info', 'warn']) {
  const original = console[method].bind(console)
  console[method] = (...args) => {
    if (typeof args[0] === 'string' && LIBSIGNAL_NOISE.test(args[0])) return
    original(...args)
  }
}

let sock = null
let starting = false
let shuttingDown = false
let reconnectTimer = null
let pairingRequested = false
let lastQr = null

async function start() {
  if (starting) return
  starting = true
  clearTimeout(reconnectTimer)

  fs.mkdirSync(config.sessionDir, { recursive: true })

  const { state, saveCreds } = await useMultiFileAuthState(config.sessionDir)
  const { version, isLatest } = await fetchLatestBaileysVersion()
  logger.info(`Baileys v${version.join('.')} (${isLatest ? 'terbaru' : 'cadangan'})`)

  const commands = await loadCommands(config.commandDir, logger)
  logger.info(
    `${new Set(commands.values()).size} command dimuat (${commands.size} termasuk alias)`,
  )

  sock = makeWASocket({
    version,
    logger: baileysLogger,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, baileysLogger),
    },
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: config.markOnline,
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
    shouldIgnoreJid: (jid) => jid === 'status@broadcast' || Boolean(jid?.endsWith('@newsletter')),
  })

  const onMessages = createHandler({ commands, config, logger })

  sock.ev.on('creds.update', saveCreds)
  sock.ev.on('messages.upsert', (event) => onMessages(sock, event))
  sock.ev.on('group-participants.update', ({ id }) => clearGroupCache(id))
  sock.ev.on('connection.update', (update) => handleConnectionUpdate(update, state))

  // Login lewat kode pairing (tanpa scan QR).
  if (config.pairingNumber && !state.creds.registered && !pairingRequested) {
    pairingRequested = true
    setTimeout(() => requestPairingCode(), 3000)
  }
}

async function requestPairingCode() {
  try {
    const code = await sock.requestPairingCode(config.pairingNumber)
    const pretty = code?.match(/.{1,4}/g)?.join('-') || code
    console.log('\n==============================================')
    console.log(`  Kode pairing untuk +${config.pairingNumber}:`)
    console.log(`  ${pretty}`)
    console.log('==============================================')
    console.log('Buka WhatsApp > Perangkat Tertaut > Tautkan dengan nomor telepon,')
    console.log('lalu masukkan kode di atas.\n')
  } catch (error) {
    logger.error({ err: error }, 'Gagal meminta kode pairing')
    pairingRequested = false
  }
}

async function showQr(qr) {
  if (qr === lastQr) return
  lastQr = qr

  console.log('\nScan QR ini: WhatsApp > Perangkat Tertaut > Tautkan perangkat\n')
  qrcodeTerminal.generate(qr, { small: true })

  const file = path.join(rootDir, 'qr.png')
  try {
    await QRCode.toFile(file, qr, { width: 420, margin: 2 })
    console.log(`QR juga disimpan di: ${file}`)
    console.log('Jika QR di terminal tidak terbaca, buka file qr.png lalu scan.\n')
  } catch (error) {
    logger.warn({ err: error }, 'Gagal menyimpan gambar QR')
  }
}

function handleConnectionUpdate({ connection, lastDisconnect, qr }, state) {
  if (qr && !config.pairingNumber) {
    showQr(qr)
  }

  if (connection === 'open') {
    starting = false
    lastQr = null
    try {
      fs.rmSync(path.join(rootDir, 'qr.png'), { force: true })
    } catch {
      // abaikan
    }
    logger.info(`✅ Terhubung sebagai ${jidNormalizedUser(sock.user.id)}`)
    return
  }

  if (connection === 'close') {
    starting = false
    if (shuttingDown) return
    const statusCode = new Boom(lastDisconnect?.error)?.output?.statusCode

    if (statusCode === DisconnectReason.loggedOut) {
      logger.error('❌ Sesi logout / tidak valid. Hapus folder "session", lalu jalankan ulang bot.')
      process.exit(1)
    }

    logger.warn(`Koneksi terputus (kode ${statusCode ?? 'tidak diketahui'}). Menghubungkan ulang...`)
    reconnectTimer = setTimeout(start, 3000)
  }
}

process.on('unhandledRejection', (error) => {
  logger.error({ err: error }, 'Unhandled rejection')
})

async function shutdown() {
  if (shuttingDown) return
  shuttingDown = true
  clearTimeout(reconnectTimer)
  console.log('\nMenutup bot...')
  try {
    await sock?.end(undefined)
  } catch {
    // abaikan error saat menutup
  }
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

start().catch((error) => {
  logger.error({ err: error }, 'Gagal menjalankan bot')
  starting = false
  reconnectTimer = setTimeout(start, 5000)
})
