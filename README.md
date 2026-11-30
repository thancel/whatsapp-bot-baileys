# Bot WhatsApp (Baileys + Node.js)

Bot WhatsApp multifungsi berbasis [Baileys](https://github.com/WhiskeySockets/Baileys) dengan sistem plugin otomatis di `src/commands`, dukungan **QR / Pairing Code**, **Media & Downloader**, **Minigame berhadiah Rupiah**, serta sistem **Ekonomi, Bank (+0.4%/jam), Toko, Pinjaman, dan Rob** terintegrasi **Supabase**.

> ⚠️ Baileys adalah library tidak resmi (bukan WhatsApp Business API). Gunakan **nomor cadangan**, bukan nomor utama. Risiko banned sepenuhnya tanggung jawab pengguna.

---

## Fitur Utama

- **Login QR & Pairing Code** — sesi tersimpan permanen di folder `session/`, auto-reconnect saat terputus, dan cache metadata grup.
- **Auto-load Command & Cooldown** — tambah file di `src/commands` langsung aktif di `!menu`, dilengkapi antrean berurutan per chat dan proteksi cooldown per command.
- **Media & Utilitas** — stiker gambar/video (`!sticker`, `!brat`), ekstrak gambar/MP3 (`!toimg`, `!tomp3`), kompresi media (`!compress`), downloader sosmed (`!download`), musik MP3 320 kbps (`!music`), QR code, terjemahan, cuaca, dan TTS.
- **Grup & Moderasi** — `!tagall`, `!hidetag`, `!kick`, `!promote`, `!demote`, `!groupinfo` dengan cek permission owner/admin/bot-admin.
- **Minigame & Papan Skor** — `!trivia`, `!tebakbendera`, `!anime`, `!math`, dan `!blackjack`. Setiap **1 poin** minigame otomatis memberi hadiah **Rp1.000** ke saldo.
- **Ekonomi & Bank (Supabase)** — `!daily`, `!work`, `!fish` (joran Tier 1–3), `!coinflip`, `!slot`, `!dice`, `!bank` (bunga **+0.4%/jam** & aman dari `!rob`), `!loan`, `!shop`/`!buy` (termasuk **Gembok Keamanan**), `!transfer`, `!rob`, `!profile`, dan `!leaderboard`.

---

## Persyaratan

- **Node.js 20 atau lebih baru** (diuji di Node.js 24)
- **npm**
- Nomor WhatsApp aktif (disarankan nomor cadangan)
- Project **Supabase** *(opsional, wajib jika mengaktifkan fitur Ekonomi, Bank, & Leaderboard)*

## Instalasi

```bash
npm install
```

---

## Konfigurasi

Salin `.env.example` menjadi `.env`, lalu isi sesuai kebutuhan:

```bash
cp .env.example .env
```

| Variabel | Keterangan |
|---|---|
| `BOT_NAME` | Nama bot yang muncul di `!menu` (default `Bot WA`) |
| `PREFIX` | Awalan perintah, pisahkan koma/spasi (default `!,.,/`) |
| `OWNER_NUMBER` | Nomor owner (`628xxx` tanpa `+`), pisahkan koma jika lebih dari satu |
| `PAIRING_NUMBER` | Isi nomor bot (`628xxx`) untuk login kode pairing; kosongkan untuk scan QR |
| `SESSION_DIR` | Folder penyimpanan sesi Baileys (opsional, default `session`) |
| `READ_MESSAGES` | `true` = tandai pesan perintah sudah dibaca |
| `MARK_ONLINE` | `true` = status selalu online |
| `LOG_LEVEL` | Level log (`fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent`) |
| `YTDLP_COOKIES` | Opsional, path file `cookies.txt` (format Netscape) untuk link yang butuh login |
| `SUPABASE_URL` | URL project Supabase (untuk leaderboard & sistem ekonomi) |
| `SUPABASE_ANON_KEY` | Anon key Supabase (fallback jika service role key kosong) |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key Supabase (direkomendasikan untuk RPC ekonomi) |
| `AI_API_URL` | Endpoint OpenAI-compatible untuk translate selektif `!trivia` & toleransi typo `!anime` |
| `AI_API_KEY` | API key untuk layanan AI (opsional) |
| `AI_MODEL` | Nama model AI (default `bot-tools`) |

### Setup Database (Supabase)

Jika memakai fitur Ekonomi & Leaderboard:

1. Buka **SQL Editor** di dashboard Supabase.
2. Jalankan seluruh isi file `supabase/schema.sql` (membuat tabel `leaderboard` dan `economy` beserta fungsi RPC atomik untuk daily, work, fish, bank + bunga 0.4%/jam, loan, shop, transfer, dan rob).
3. Isi `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` di `.env`.

---

## Menjalankan Bot

```bash
npm start
```

Untuk mode pengembangan (auto-restart saat file di `src/` berubah):

```bash
npm run dev
```

### Login dengan QR

1. Jalankan `npm start`.
2. QR muncul di terminal dan disimpan sementara sebagai `qr.png`.
3. Buka WhatsApp di HP → **Perangkat tertaut** → **Tautkan perangkat** → scan QR.
4. Setelah muncul `✅ Terhubung sebagai ...`, `qr.png` otomatis dihapus.

### Login dengan Kode Pairing (tanpa QR)

1. Isi `PAIRING_NUMBER=628xxx` di `.env` (nomor WhatsApp bot).
2. Jalankan `npm start`, lalu salin kode 8 digit dari terminal (contoh `ABCD-1234`).
3. Buka WhatsApp → **Perangkat tertaut** → **Tautkan dengan nomor telepon** → masukkan kode.
4. Setelah terhubung, kosongkan kembali `PAIRING_NUMBER` agar tidak meminta kode ulang.

> Folder `session/` dan file `.env` berisi kredensial sensitif — **jangan dibagikan atau di-commit ke Git**. Untuk logout, hapus folder `session/` lalu jalankan ulang.

---

## Pengujian

Jalankan test suite (menggunakan mock Baileys & mock Supabase, tidak butuh koneksi WA/DB live):

```bash
node test/handler.test.js
```

---

## Daftar Perintah

### Umum & Grup

| Perintah | Alias | Keterangan | Akses |
|---|---|---|---|
| `!menu` | `!help`, `!bantuan` | Daftar semua perintah | Semua |
| `!ping` | `!p` | Cek status bot & uptime | Semua |
| `!owner` | `!creator` | Kirim kontak owner | Semua |
| `!groupinfo` | `!ginfo`, `!infogrup` | Informasi grup | Grup |
| `!tagall` | `!everyone` | Tag semua anggota grup | Admin grup |
| `!hidetag` | `!h` | Tag semua anggota tanpa daftar nama | Admin grup |
| `!kick` | `!tendang` | Keluarkan anggota (tag/reply) | Admin + bot admin |
| `!promote` | `!jadikanadmin` | Jadikan anggota admin (tag/reply) | Admin + bot admin |
| `!demote` | `!cabutadmin` | Cabut status admin (tag/reply) | Admin + bot admin |

### Media & Utilitas

| Perintah | Alias | Keterangan |
|---|---|---|
| `!sticker` | `!s`, `!stiker` | Gambar/video/GIF → stiker (kirim/reply media) |
| `!brat` | `!stext` | Stiker teks ala brat (`!brat halo`) |
| `!toimg` | `!toimage` | Stiker → gambar (reply stiker) |
| `!tomp3` | `!toaudio`, `!mp3` | Ekstrak audio MP3 dari video/audio |
| `!compress` | `!kompres`, `!cmp` | Kompres foto/video (50% atau target resolusi, maks 30 dtk) |
| `!download` | `!dl` | Unduh video (`360`/`480`/`720`/`1080`), gambar, atau `audio` dari link |
| `!music` | `!musik`, `!song`, `!lagu` | Unduh musik MP3 320 kbps dari Spotify/YouTube atau pencarian judul |
| `!qr` | `!qrcode` | Buat gambar QR code dari teks atau link |
| `!translate` | `!tl`, `!terjemah` | Terjemahkan teks (`!tl en selamat pagi`) |
| `!cuaca` | `!weather` | Cek prakiraan cuaca kota (`!cuaca Jakarta`) |
| `!tts` | `!say`, `!voice` | Ubah teks jadi Voice Note (`!tts halo`, `!tts en hello`) |

### Game & Leaderboard

| Perintah | Alias | Keterangan |
|---|---|---|
| `!trivia` | `!tr`, `!kuis`, `!quiz` | Kuis trivia berkelanjutan (`+Rp1.000/poin`) |
| `!tebakbendera` | `!bendera`, `!flag` | Tebak bendera negara ID/EN (`+Rp1.000/poin`) |
| `!anime` | `!tebakanime`, `!chara` | Tebak karakter atau judul anime (`+Rp1.000/poin`) |
| `!manga` | `!tebkomanga`, `!mangakarakter` | Tebak karakter manga (`+Rp1.000/poin`) |
| `!math` | `!mtk`, `!hitung`, `!mathblitz` | Adu cepat hitung (`mudah`/`sedang`/`sulit`, `1–3 poin` × Rp1.000) |
| `!blackjack` | `!bj` | Main Blackjack 21 (gratis `+Rp1.000` atau taruhan `!bj 10k`) |
| `!coinflip` | `!cf` | Taruhan lempar koin `head`/`tail` (`!cf 10k head`) |
| `!slot` | `!slots` | Mesin slot Rupiah (3💎 = 12x, 3🔔 = 8x, 3 buah = 5x, 2 sama = 1.4x) |
| `!dice` | `!dadu` | Lempar dadu (`1–6` = 5x, `besar`/`kecil`/`genap`/`ganjil` = 2x) |
| `!top` | — | Papan peringkat (`!top bal`/`cash`/`balance` & `!top point`) |

### Ekonomi & Bank

| Perintah | Alias | Keterangan |
|---|---|---|
| `!balance` | `!bal`, `!cash` | Cek saldo tunai, bank, hutang, dan item |
| `!profile` | `!profil`, `!me`, `!stat`, `!stats` | Profil lengkap saldo, bank, inventaris, pinjaman & skor |
| `!daily` | `!claim` | Klaim harian Rp50rb–Rp100rb + bonus streak hingga +100% (reset jam 12:00 WIB) |
| `!quest` | `!misi`, `!quests` | Misi harian: kerja 1x, mancing 2x, menang 3x game → Rp75.000 |
| `!work` | `!kerja` | Kerja berhadiah Rupiah (cooldown 10 menit) |
| `!fish` | `!mancing`, `!fishing`, `!pancing` | Mancing ikan sesuai tier joran (cooldown 3 menit) |
| `!bank` | `!brankas`, `!tabungan` | Cek brankas bank (**+0.4%/jam** & aman dari `!rob`) |
| `!deposit` | `!depo`, `!setor`, `!simpan` | Setor saldo tunai ke bank (`!depo 50k` / `!depo all`) |
| `!withdraw` | `!wd`, `!tarik` | Tarik saldo dari bank ke tunai (`!wd 50k` / `!wd all`) |
| `!transfer` | `!tf`, `!pay`, `!kirim` | Transfer saldo ke user lain (`!tf @user 10k`) |
| `!loan` | `!pinjam`, `!hutang`, `!utang` | Pinjam & bayar hutang (limit awal Rp250rb, bunga telat 5%/hari) |
| `!shop` | `!toko`, `!store` | Lihat daftar item *TOKO ELIT* (Boost Pinjaman, Boost Luck, Payout Boost, Joran 1–3, Gembok) |
| `!buy` | `!beli` | Beli item di toko (`!buy gembok`, `!buy joran1`) |
| `!use` | `!pakai`, `!aktifkan` | Aktifkan item dari inventaris (`!use luck`, `!use loan`) |
| `!inventory` | `!inv`, `!tas` | Lihat isi tas / inventaris item & status boost |
| `!rob` | `!malak`, `!rampok`, `!curi` | Rampok saldo tunai user lain (`!rob @user`, bisa digagalkan Gembok) |
| `!quest` | `!misi` | Misi harian (kerja 1x, mancing 2x, menang 3x game) → hadiah Rp75.000, klaim `!quest claim` |

---

## Downloader & Musik

```text
!download <link>          → video 360p (default)
!download 720 <link>      → video 720p (tersedia 480 / 1080)
!download audio <link>    → audio MP3
!music <link/judul>       → MP3 320 kbps + cover art & metadata
```

- Mendukung YouTube, TikTok, Instagram, X/Twitter, Facebook, Spotify (track → dicari di YouTube), dan situs lain yang didukung **yt-dlp**.
- Batas unduhan **50 MB**; file di atas **15 MB** otomatis dikirim sebagai dokumen agar tidak gagal.
- `bin/yt-dlp.exe` diunduh otomatis jika belum ada; penggabungan video/audio dan konversi memakai `ffmpeg-static`.
- Untuk konten privat/butuh login, isi `YTDLP_COOKIES` di `.env` ke file `cookies.txt` (jangan di-commit).

---

## Struktur Folder

```text
BOT_WA/
├─ src/
│  ├─ index.js              # koneksi WhatsApp, QR/pairing, auto-reconnect
│  ├─ config.js             # konfigurasi dari .env
│  ├─ handler.js            # parsing pesan, permission, cooldown, antrean chat
│  ├─ commands/             # semua command (auto-load ke !menu)
│  └─ lib/
│     ├─ commands.js        # loader command
│     ├─ downloader.js      # wrapper yt-dlp & ffmpeg
│     ├─ economy.js         # helper ekonomi, bank, shop, rob (Supabase RPC)
│     ├─ group.js           # helper target & admin grup
│     ├─ leaderboard.js     # skor minigame
│     └─ utils.js           # helper media & teks
├─ supabase/
│  └─ schema.sql            # skema tabel & RPC PostgreSQL untuk Supabase
├─ test/
│  └─ handler.test.js       # test suite handler, minigame, & economy
├─ session/                 # kredensial login (diabaikan git, jangan dibagikan)
├─ .env                     # konfigurasi lokal (diabaikan git)
├─ .env.example
├─ .gitignore
└─ package.json
```

---

## Menambah Command Baru

Buat file baru di `src/commands/`, misalnya `halo.js`:

```js
export default {
  name: 'halo',
  aliases: ['hi'],
  category: 'Umum',
  description: 'Sapaan sederhana',
  cooldown: 3, // opsional (detik)

  // Opsional permission:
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
| `ctx.msg`, `ctx.message` | Objek pesan Baileys & pesan yang sudah di-unwrap |
| `ctx.chat` | JID chat (grup atau DM) |
| `ctx.sender`, `ctx.senderNumber` | JID pengirim & nomor bersih |
| `ctx.prefix`, `ctx.command` | Prefix yang dipakai & nama command |
| `ctx.text`, `ctx.args`, `ctx.argsText` | Teks lengkap, array argumen, dan string argumen |
| `ctx.reply(content)` | Balas pesan (quote otomatis; dukung string atau objek pesan) |
| `ctx.react(emoji)` | Reaksi emoji ke pesan |
| `ctx.quoted` | Pesan yang di-reply (`{ key, message }`) |
| `ctx.isGroup`, `ctx.isOwner`, `ctx.isAdmin`, `ctx.isBotAdmin` | Status akses |
| `ctx.getGroupMetadata()` | Metadata grup (cached) |
| `ctx.config`, `ctx.logger`, `ctx.commands` | Konfigurasi, logger, registry command |

---

## Troubleshooting

- **QR tidak muncul / terus reconnect**: pastikan koneksi stabil, cek `LOG_LEVEL=debug`, atau pakai `PAIRING_NUMBER`. Jika perlu reset sesi, hapus folder `session/` lalu jalankan ulang.
- **Error `Connection Failure` / `405`**: perbarui Baileys dengan `npm install @whiskeysockets/baileys@latest`.
- **Sharp gagal di Windows**: jalankan `npm rebuild sharp`.
- **Video 720p tidak tergabung / ffmpeg hilang**: jalankan `node node_modules/ffmpeg-static/install.js`.
- **`!download` gagal pada link tertentu**: perbarui yt-dlp (`bin\yt-dlp.exe -U` di Windows atau `./bin/yt-dlp -U` di Linux/macOS) atau isi `YTDLP_COOKIES`.
- **Fitur economy/leaderboard error**: pastikan `SUPABASE_URL` & `SUPABASE_SERVICE_ROLE_KEY` terisi dan `supabase/schema.sql` sudah dijalankan di Supabase SQL Editor.

---

## Menjalankan 24 Jam (PM2)

```bash
npm install -g pm2
pm2 start src/index.js --name wa-bot
pm2 logs wa-bot
pm2 save
```
