# Bot WhatsApp (Baileys + Node.js)

Bot WhatsApp sederhana namun rapi, dibangun dengan [Baileys](https://github.com/WhiskeySockets/Baileys). Perintah dimuat otomatis dari folder `src/commands`, sesi login tersimpan permanen, dan mendukung login lewat **QR** maupun **kode pairing**.

> ⚠️ Baileys adalah library tidak resmi (bukan WhatsApp Business API). Gunakan **nomor cadangan**, bukan nomor utama. Risiko banned sepenuhnya tanggung jawab pengguna.

---

## Fitur

- Login QR atau pairing code, sesi tersimpan di folder `session/` (tidak perlu scan ulang setiap restart).
- Sistem command/plugin otomatis: cukup tambah file di `src/commands`.
- Cek permission: khusus owner, khusus grup, khusus admin grup, dan bot harus admin.
- Command bawaan:
  - `menu` — daftar perintah
  - `ping` — cek bot aktif + uptime
  - `owner` — kontak owner
  - `sticker` — gambar jadi stiker
  - `toimg` — stiker jadi gambar
  - `download` — unduh video 360p/720p, gambar, atau audio dari link
  - `music` — unduh musik MP3 320 kbps dari Spotify/YouTube atau pencarian
  - `tagall` / `hidetag` — tag semua anggota
  - `kick` / `promote` / `demote` — kelola anggota (admin)
  - `groupinfo` — info grup
- Auto-reconnect saat koneksi terputus.
- Cache metadata grup agar tidak spam request.

---

## Persyaratan

- **Node.js 20 atau lebih baru** (sudah diuji di Node 24)
- npm
- Nomor WhatsApp aktif (disarankan nomor cadangan)

## Instalasi

```bash
npm install
```

## Konfigurasi

Edit file `.env` (atau salin dari `.env.example`):

```env
BOT_NAME=Bot WA
PREFIX=!
OWNER_NUMBER=6281234567890
PAIRING_NUMBER=
READ_MESSAGES=true
MARK_ONLINE=false
LOG_LEVEL=info
```

| Variabel | Keterangan |
|---|---|
| `BOT_NAME` | Nama bot yang muncul di menu |
| `PREFIX` | Awalan perintah, default `!` |
| `OWNER_NUMBER` | Nomor owner, pisahkan koma jika lebih dari satu. Format `628xxx` tanpa `+` |
| `PAIRING_NUMBER` | Isi nomor bot untuk login pakai kode pairing. Kosongkan untuk QR |
| `READ_MESSAGES` | `true` = pesan perintah ditandai sudah dibaca |
| `MARK_ONLINE` | `true` = status selalu online |
| `LOG_LEVEL` | Level log Baileys (`info`, `warn`, `error`, `silent`, dll.) |
| `YTDLP_COOKIES` | Opsional, path `cookies.txt` untuk konten yang butuh login |

## Menjalankan Bot

```bash
npm start
```

### Login dengan QR

1. Jalankan `npm start`.
2. QR muncul di terminal, dan juga disimpan sebagai `qr.png` di folder proyek.
3. Buka WhatsApp di HP → **Perangkat tertaut** → **Tautkan perangkat** → scan QR.
4. Setelah muncul `✅ Terhubung sebagai ...`, bot siap dipakai. File `qr.png` otomatis dihapus.

### Login dengan kode pairing (tanpa QR)

1. Isi `PAIRING_NUMBER=628xxx` di `.env` (nomor WhatsApp bot).
2. Jalankan `npm start`.
3. Terminal menampilkan kode 8 digit, contoh `ABCD-1234`.
4. Buka WhatsApp → **Perangkat tertaut** → **Tautkan dengan nomor telepon** → masukkan kode.
5. Setelah terhubung, kosongkan kembali `PAIRING_NUMBER` agar tidak meminta kode lagi.

> Folder `session/` menyimpan kredensial login. **Jangan bagikan atau commit folder ini.** Untuk logout, hapus folder `session/` lalu jalankan ulang.

---

## Daftar Perintah

| Perintah | Alias | Keterangan | Akses |
|---|---|---|---|
| `!menu` | `!help`, `!bantuan` | Daftar perintah | Semua |
| `!ping` | `!p` | Cek bot + uptime | Semua |
| `!owner` | `!creator` | Kirim kontak owner | Semua |
| `!sticker` | `!s`, `!stiker` | Gambar → stiker (kirim/reply gambar) | Semua |
| `!toimg` | `!toimage` | Stiker → gambar (reply stiker) | Semua |
| `!download` | `!dl` | Unduh video 360p/720p, gambar, atau audio dari link | Semua |
| `!music` | `!musik`, `!song`, `!lagu` | Unduh musik MP3 320 kbps (Spotify/YouTube/pencarian) | Semua |
| `!groupinfo` | `!ginfo`, `!infogrup` | Info grup | Grup |
| `!tagall` | `!everyone` | Tag semua anggota | Admin grup |
| `!hidetag` | `!h` | Tag semua tanpa daftar nama | Admin grup |
| `!kick` | `!tendang` | Keluarkan anggota (tag/reply) | Admin + bot admin |
| `!promote` | `!jadikanadmin` | Jadikan admin (tag/reply) | Admin + bot admin |
| `!demote` | `!cabutadmin` | Cabut admin (tag/reply) | Admin + bot admin |

Contoh:
- Kirim gambar dengan caption `!sticker`, atau reply gambar lalu kirim `!sticker`.
- `!kick @user` atau reply pesan user lalu kirim `!kick`.
- `!tagall Rapat jam 8 malam`.

## Downloader

```text
!download <link>          → video 360p (default)
!download 720 <link>      → video 720p
!download 480 <link>      → video 480p
!download 1080 <link>     → video 1080p
!download audio <link>    → suara saja (mp3)
```

- Mendukung YouTube, TikTok, Instagram, X/Twitter, Facebook, dan situs lain yang didukung **yt-dlp**.
- Video/gambar dari post foto otomatis dikenali: hasil gambar dikirim sebagai foto.
- Batas unduhan **50 MB**. Video lebih dari 50 MB ditolak dengan pesan *"Video lebih dari 50 MB, permintaan ditolak."*
- Video di atas 15 MB dikirim sebagai dokumen agar tidak gagal.
- Pesan status tidak dihapus: setelah selesai, pesan itu berubah menjadi **✅ Berhasil** atau **❌ Gagal**.
- `bin/yt-dlp.exe` sudah disertakan. Jika file itu hilang, bot mengunduhnya otomatis saat pertama dipakai.
- Kualitas 720p/1080p digabung dengan **ffmpeg** (sudah termasuk lewat paket `ffmpeg-static`).
- Konten privat/butuh login: isi `YTDLP_COOKIES` di `.env` dengan path file `cookies.txt` (format Netscape).
- Gunakan hanya untuk konten yang kamu berhak unduh.

### Musik (`!music`)

```text
!music <link Spotify>    → MP3 320 kbps dari lagu Spotify
!music <link YouTube>    → MP3 320 kbps dari video/lagu YouTube
!music <judul lagu>      → cari otomatis lalu unduh
```

- Output **MP3 320 kbps** dengan metadata (judul/artis) dan cover art yang ditanam ke file.
- Link Spotify dibaca lewat oEmbed publik, lalu lagunya dicari di YouTube (yt-dlp tidak mendukung Spotify secara langsung). Gunakan link **track**, bukan album/playlist.
- File di atas 15 MB dikirim sebagai dokumen agar tidak gagal.
- Batas maksimal **50 MB**; lebih dari itu permintaan ditolak.
- Pesan status berubah menjadi **✅ Berhasil** atau **❌ Gagal** setelah proses selesai.
- Butuh **ffmpeg** untuk konversi, metadata, dan cover.

---

## Struktur Folder

```
BOT_WA/
├─ src/
│  ├─ index.js          # koneksi WhatsApp, QR/pairing, reconnect
│  ├─ config.js         # baca .env
│  ├─ handler.js        # parsing pesan, permission, eksekusi command
│  ├─ commands/         # semua command (auto-load)
│  │  ├─ menu.js
│  │  ├─ ping.js
│  │  ├─ sticker.js
│  │  └─ ...
│  └─ lib/
│     ├─ commands.js    # loader command
│     ├─ group.js       # helper target grup
│     └─ utils.js       # helper umum
├─ session/             # kredensial login (dibuat otomatis, jangan di-share)
├─ .env                 # konfigurasi (jangan di-commit)
├─ .env.example
└─ package.json
```

## Menambah Command Baru

Buat file baru di `src/commands/`, misalnya `halo.js`:

```js
export default {
  name: 'halo',
  aliases: ['hi'],
  category: 'Umum',
  description: 'Sapaan sederhana',

  // Opsional:
  // groupOnly: true,
  // ownerOnly: true,
  // adminOnly: true,
  // botAdminRequired: true,

  async run(ctx) {
    await ctx.reply(`Halo, ${ctx.isGroup ? 'semua' : 'kak'}! 👋`)
  },
}
```

Restart bot — command langsung terdaftar dan otomatis muncul di `!menu`.

### Objek `ctx` yang tersedia

| Properti | Keterangan |
|---|---|
| `ctx.sock` | Socket Baileys (`sendMessage`, `groupMetadata`, dll.) |
| `ctx.msg` | Pesan asli |
| `ctx.chat` | JID chat (grup/DM) |
| `ctx.sender` | JID pengirim |
| `ctx.text`, `ctx.args`, `ctx.argsText` | Teks lengkap dan argumen setelah command |
| `ctx.reply(text)` | Balas pesan (otomatis quote) |
| `ctx.react(emoji)` | Reaksi ke pesan |
| `ctx.quoted` | Pesan yang di-reply (`{ key, message }`) |
| `ctx.isGroup`, `ctx.isOwner`, `ctx.isAdmin`, `ctx.isBotAdmin` | Status |
| `ctx.getGroupMetadata()` | Metadata grup (cached) |
| `ctx.config`, `ctx.logger`, `ctx.commands` | Konfigurasi, logger, registry command |

---

## Troubleshooting

**QR tidak muncul / terus reconnect**
Pastikan internet stabil, lalu hapus folder `session/` dan jalankan ulang. Cek juga `LOG_LEVEL=debug` untuk detail error. Jika QR di terminal tampak rusak, buka file `qr.png` yang dibuat otomatis, atau gunakan login kode pairing.

**`Sesi logout / tidak valid`**
Sesi sudah tidak berlaku (misalnya logout dari HP). Hapus folder `session/`, jalankan ulang, lalu login lagi.

**Kode pairing gagal**
Pastikan `PAIRING_NUMBER` memakai format internasional tanpa `+` (contoh `6281234567890`) dan nomor belum tertaut ke WhatsApp Web lain. Tunggu beberapa detik setelah `npm start` sebelum memasukkan kode.

**Error `Connection Failure` / `405`**
Versi WhatsApp Web berubah. Perbarui Baileys ke versi terbaru:
```bash
npm install @whiskeysockets/baileys@latest
```
Proyek ini memakai Baileys **7.x** (`7.0.0-rc14`). Jika masih gagal, cek [rilis Baileys](https://github.com/WhiskeySockets/Baileys/releases) untuk versi yang direkomendasikan.

**Sharp gagal di Windows**
Jalankan `npm rebuild sharp`. Sharp membutuhkan Windows 10/11 64-bit; biasanya binary prebuilt sudah otomatis.

**Bot tidak merespons perintah**
Cek prefix di `.env`, pastikan pesan diawali prefix (`!menu`), dan lihat log terminal untuk error.

**`!download` gagal / link tidak didukung**
Pastikan link bisa dibuka tanpa login. Coba kualitas lebih rendah (`!download 360 <link>`). Perbarui yt-dlp dengan `bin\yt-dlp.exe -U` (Windows) atau `./bin/yt-dlp -U` (Linux/macOS). Untuk Instagram/YouTube yang butuh login, isi `YTDLP_COOKIES` dengan path `cookies.txt`.

**Video 720p malah turun kualitas / tidak tergabung**
Pastikan ffmpeg tersedia. Jika `node_modules/ffmpeg-static/ffmpeg.exe` belum ada, jalankan:
```bash
node node_modules/ffmpeg-static/install.js
```

---

## Menjalankan 24 Jam (opsional)

Dengan PM2:

```bash
npm install -g pm2
pm2 start src/index.js --name wa-bot
pm2 logs wa-bot
pm2 save
```

## Catatan Penting

- Ini bukan API resmi WhatsApp. Akun bisa dibanned jika dipakai untuk spam atau perilaku mencurigakan.
- Jangan commit `.env` dan folder `session/`.
- Untuk produksi berskala besar, gunakan WhatsApp Cloud API resmi.
