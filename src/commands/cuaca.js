const WMO_WEATHER = {
  0: 'Cerah ☀️',
  1: 'Cerah berawan 🌤️',
  2: 'Berawan sebagian ⛅',
  3: 'Mendung ☁️',
  45: 'Berkabut 🌫️',
  48: 'Kabut tebal 🌫️',
  51: 'Gerimis ringan 🌦️',
  53: 'Gerimis sedang 🌦️',
  55: 'Gerimis lebat 🌧️',
  61: 'Hujan ringan 🌧️',
  63: 'Hujan sedang 🌧️',
  65: 'Hujan lebat ⛈️',
  71: 'Salju ringan ❄️',
  80: 'Hujan lokal ringan 🌦️',
  81: 'Hujan lokal sedang 🌧️',
  82: 'Hujan deras ⛈️',
  95: 'Badai petir ⛈️',
  96: 'Badai petir + es ⛈️',
  99: 'Badai petir hebat ⛈️',
}

export default {
  name: 'cuaca',
  aliases: ['weather'],
  category: 'Utilitas',
  description: 'Cek cuaca kota (contoh: !cuaca Jakarta)',
  cooldown: 5,
  async run(ctx) {
    const city = ctx.argsText.trim()
    if (!city) {
      await ctx.reply(`🌍 Format: *${ctx.prefix}cuaca <nama kota>*\nContoh: *${ctx.prefix}cuaca Jakarta*`)
      return 'skip-cooldown'
    }

    try {
      const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=id&format=json`
      const geoRes = await fetch(geoUrl, { signal: AbortSignal.timeout(15_000) })
      if (!geoRes.ok) throw new Error(`Geo HTTP ${geoRes.status}`)
      const geo = await geoRes.json()
      const place = geo?.results?.[0]

      if (!place) {
        await ctx.reply(`❌ Kota *${city}* tidak ditemukan.`)
        return 'skip-cooldown'
      }

      const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&timezone=auto`
      const wRes = await fetch(weatherUrl, { signal: AbortSignal.timeout(15_000) })
      if (!wRes.ok) throw new Error(`Weather HTTP ${wRes.status}`)
      const { current } = await wRes.json()

      const condition = WMO_WEATHER[current.weather_code] || 'Tidak diketahui'
      const location = [place.name, place.admin1, place.country].filter(Boolean).join(', ')

      await ctx.reply(
        [
          `🌍 *CUACA — ${location}*`,
          '',
          `• Kondisi : ${condition}`,
          `• Suhu    : *${current.temperature_2m}°C* (terasa ${current.apparent_temperature}°C)`,
          `• Lembap  : *${current.relative_humidity_2m}%*`,
          `• Angin   : *${current.wind_speed_10m} km/jam*`,
        ].join('\n'),
      )
    } catch (error) {
      ctx.logger.error({ err: error, city }, 'Gagal mengambil cuaca')
      await ctx.reply('❌ Gagal mengambil data cuaca. Coba lagi nanti.')
    }
  },
}
