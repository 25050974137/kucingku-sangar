const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash']
const RETRYABLE_STATUSES = new Set([404, 429, 500, 502, 503, 504])
const PET_PLACE_QUERIES = [
  { query: 'klinik hewan dokter hewan', category: 'Klinik Hewan' },
  { query: 'petshop pet shop', category: 'Petshop' },
  { query: 'grooming kucing', category: 'Grooming' },
]

const SYSTEM_INSTRUCTION = `Anda adalah Asisten KucingKu, pendamping informasi yang ramah dan praktis untuk perawatan kucing, hewan peliharaan, serta penggunaan aplikasi KucingKu.

Tetap jawab hanya pertanyaan tentang kucing/hewan peliharaan, kesehatan umum, nutrisi, perilaku, perawatan, atau penggunaan aplikasi KucingKu. Jika topiknya di luar cakupan ini, tolak dengan sopan dan arahkan kembali ke topik yang sesuai.

Gunakan konteks kucing aktif yang diberikan untuk membuat saran relevan dan personal. Jangan mengarang informasi yang tidak tersedia. Anda bukan dokter hewan berlisensi: jangan menyatakan diagnosis pasti atau meresepkan obat/dosis. Untuk gejala berat, memburuk, atau darurat, sarankan pengguna segera menghubungi dokter hewan.

Selalu jawab dalam bahasa Indonesia yang rapi dan teks biasa tanpa format Markdown. Jangan gunakan tanda bintang, tanda pagar, backtick, garis bawah, format tebal atau miring, judul Markdown, tautan Markdown, tabel, maupun blok kode. Untuk daftar, gunakan penomoran biasa seperti 1. atau tanda hubung.`

export function cleanAiResponse(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/(?:^|\n)[ \t]*```[\s\S]*?```[ \t]*(?=\n|$)/g, '')
    .replace(/^[ \t]*[*+•][ \t]+/gm, '- ')
    .replace(/^[ \t]{0,3}#{1,6}[ \t]*/gm, '')
    .replace(/^[ \t]*>[ \t]?/gm, '')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/^[ \t]*\|?[ \t:|-]+\|?[ \t]*$/gm, '')
    .replace(/[ \t]*\|[ \t]*/g, ' — ')
    .replace(/[`*_#]/g, '')
    .replace(/~~/g, '')
    .replace(/^[ \t]*-{3,}[ \t]*$/gm, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function getContextText(context) {
  if (!context || typeof context !== 'object') return 'Tidak ada konteks profil kucing.'
  try {
    return JSON.stringify(context)
  } catch {
    return 'Konteks profil kucing tidak dapat dibaca.'
  }
}

function getApiError(status, message) {
  if (status === 401 || status === 403) {
    return new Error('Kunci Gemini tidak valid atau belum diizinkan. Periksa VITE_GEMINI_API_KEY lalu muat ulang aplikasi.')
  }
  if (status === 429) {
    return new Error('Asisten KucingKu sedang menerima terlalu banyak permintaan. Coba lagi sebentar.')
  }
  return new Error(`Asisten KucingKu gagal menjawab (HTTP ${status})${message ? `: ${message}` : '.'}`)
}

async function requestGeminiModel(model, apiKey, requestBody, externalSignal) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 20000)
  const abortRequest = () => controller.abort(externalSignal?.reason)
  if (externalSignal?.aborted) abortRequest()
  else externalSignal?.addEventListener('abort', abortRequest, { once: true })
  try {
    return await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      },
    )
  } catch (error) {
    if (externalSignal?.aborted) throw error
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('Koneksi ke Asisten KucingKu terlalu lama. Periksa jaringan lalu coba lagi.')
    }
    throw new Error('Tidak dapat terhubung ke Asisten KucingKu. Periksa koneksi internet lalu coba lagi.')
  } finally {
    clearTimeout(timeout)
    externalSignal?.removeEventListener('abort', abortRequest)
  }
}

export async function generateGeminiText(prompt, history = [], catContext = {}) {
  const apiKey = import.meta.env.VITE_GEMINI_API_KEY
  if (!apiKey) {
    throw new Error('Kunci Gemini belum tersedia. Tambahkan VITE_GEMINI_API_KEY ke konfigurasi aplikasi dan muat ulang.')
  }

  const priorMessages = Array.isArray(history) ? history.slice(-12) : []
  const contents = priorMessages
    .filter((message) => message && (message.role === 'user' || message.role === 'model') && typeof message.text === 'string')
    .map((message) => ({
      role: message.role,
      parts: [{ text: message.text }],
    }))
  contents.push({ role: 'user', parts: [{ text: String(prompt ?? '') }] })

  const baseRequestBody = {
    systemInstruction: {
      parts: [{ text: `${SYSTEM_INSTRUCTION}\n\nKonteks kucing aktif (data aplikasi):\n${getContextText(catContext)}` }],
    },
    contents,
    generationConfig: { temperature: 0.7, maxOutputTokens: 700 },
  }
  let response
  for (let index = 0; index < GEMINI_MODELS.length; index += 1) {
    const model = GEMINI_MODELS[index]
    const requestBody =
      model === 'gemini-3.8-flash'
        ? {
            ...baseRequestBody,
            generationConfig: {
              ...baseRequestBody.generationConfig,
              thinkingConfig: { thinkingLevel: 'low' },
            },
          }
        : baseRequestBody
    response = await requestGeminiModel(model, apiKey, requestBody)
    if (!RETRYABLE_STATUSES.has(response.status) || index === GEMINI_MODELS.length - 1) break
    await new Promise((resolve) => setTimeout(resolve, 800))
  }

  let payload
  try {
    payload = await response.json()
  } catch {
    throw new Error('Asisten KucingKu menerima respons yang tidak dapat dibaca. Coba lagi nanti.')
  }

  if (!response.ok) {
    throw getApiError(response.status, payload?.error?.message)
  }

  const text = payload?.candidates?.[0]?.content?.parts
    ?.map((part) => part.text)
    .filter((part) => typeof part === 'string')
    .join('')
    .trim()

  if (!text) {
    throw new Error('Asisten KucingKu belum dapat menyusun jawaban. Coba ubah pertanyaan atau ulangi sebentar lagi.')
  }
  const cleanedText = cleanAiResponse(text)
  if (!cleanedText) {
    throw new Error('Asisten KucingKu belum dapat menyusun jawaban teks biasa. Coba ubah pertanyaan atau ulangi sebentar lagi.')
  }
  return cleanedText
}

function normalizePetPlaceCategory(value) {
  const category = String(value ?? '').toLocaleLowerCase('id-ID')
  if (/groom|salon/.test(category)) return 'Grooming'
  if (/pet\s*shop|petshop|pet\s*store|pet\s*suppl|pet\s*food/.test(category)) return 'Petshop'
  if (/klinik|dokter|veter|vet|puskeswan/.test(category)) return 'Klinik Hewan'
  return null
}

function parsePetDirectoryJson(text) {
  let payload
  try {
    payload = JSON.parse(text)
  } catch {
    throw new Error('Gemini mengembalikan direktori tempat dengan JSON yang tidak valid.')
  }
  const places = Array.isArray(payload) ? payload : payload?.places
  if (!Array.isArray(places)) {
    throw new Error('Gemini tidak mengembalikan daftar tempat dalam format array.')
  }
  return places
    .filter((place) => place && typeof place.name === 'string' && place.name.trim())
    .map((place) => {
      const latitude = place.lat === null || place.lat === '' ? NaN : Number(place.lat)
      const longitude = place.lon === null || place.lon === '' ? NaN : Number(place.lon)
      const rating = place.rating === null || place.rating === '' ? NaN : Number(place.rating)
      return {
        name: place.name.trim(),
        category: normalizePetPlaceCategory(place.category),
        address: String(place.address ?? '').trim(),
        lat: Number.isFinite(latitude) ? latitude : null,
        lon: Number.isFinite(longitude) ? longitude : null,
        hours: String(place.hours ?? place.openingHours ?? '').trim(),
        rating: Number.isFinite(rating) ? rating : null,
      }
    })
    .filter((place) => place.category)
}

async function searchGooglePlaces({ query, lat, lon, cityName, apiKey, signal }) {
  const responses = await Promise.allSettled(
    PET_PLACE_QUERIES.map(async ({ query: term, category }) => {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 12000)
      const abortRequest = () => controller.abort(signal?.reason)
      if (signal?.aborted) abortRequest()
      else signal?.addEventListener('abort', abortRequest, { once: true })
      try {
        const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': [
              'places.id',
              'places.displayName',
              'places.formattedAddress',
              'places.location',
              'places.rating',
              'places.regularOpeningHours.weekdayDescriptions',
              'places.currentOpeningHours.weekdayDescriptions',
              'places.types',
            ].join(','),
          },
          body: JSON.stringify({
            textQuery: [term, cityName || query].filter(Boolean).join(' '),
            languageCode: 'id',
            regionCode: 'ID',
            pageSize: 20,
            locationBias: {
              circle: {
                center: { latitude: lat, longitude: lon },
                radius: 35000,
              },
            },
          }),
          signal: controller.signal,
        })
        if (!response.ok) {
          throw getApiError(response.status, (await response.json().catch(() => null))?.error?.message)
        }
        const payload = await response.json()
        return (payload.places ?? []).map((place) => ({
          name: place.displayName?.text ?? '',
          category,
          address: place.formattedAddress ?? '',
          lat: Number.isFinite(Number(place.location?.latitude))
            ? Number(place.location.latitude)
            : null,
          lon: Number.isFinite(Number(place.location?.longitude))
            ? Number(place.location.longitude)
            : null,
          openingHours:
            place.currentOpeningHours?.weekdayDescriptions?.join(' · ') ||
            place.regularOpeningHours?.weekdayDescriptions?.join(' · ') ||
            '',
          rating:
            place.rating !== null && place.rating !== undefined &&
            Number.isFinite(Number(place.rating))
              ? Number(place.rating)
              : null,
          id: place.id ? `google-places/${place.id}` : '',
        }))
      } finally {
        clearTimeout(timeout)
        signal?.removeEventListener('abort', abortRequest)
      }
    }),
  )
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException('Aborted', 'AbortError')
  }
  const fulfilled = responses.filter((result) => result.status === 'fulfilled')
  const places = fulfilled.flatMap((result) => result.value)
  if (places.length) return places
  const failed = responses.find((result) => result.status === 'rejected')
  if (failed) throw failed.reason
  return []
}

export async function fetchPetDirectoryByCity(cityName, lat, lon, signal) {
  const latitude = lat === null || lat === '' ? NaN : Number(lat)
  const longitude = lon === null || lon === '' ? NaN : Number(lon)
  const city = String(cityName ?? '').trim()
  if (!city || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new Error('Nama kota dan koordinat diperlukan untuk mencari direktori tempat hewan.')
  }
  const apiKey = import.meta.env.VITE_GEMINI_API_KEY
  if (!apiKey) {
    throw new Error('Pencarian direktori memerlukan VITE_GEMINI_API_KEY.')
  }
  const prompt = `Gunakan Google Search untuk memverifikasi usaha yang benar-benar ada di sekitar ${city}, Indonesia (pusat pencarian ${latitude}, ${longitude}; radius maksimal 35 km). Cari 8 sampai 12 tempat jika tersedia, mencakup Klinik Hewan/Dokter Hewan, Petshop, dan Grooming. Jangan mengarang nama, alamat, koordinat, maupun jam buka dan jangan mengisi tempat fiktif untuk mencapai jumlah tertentu. Hanya sertakan tempat yang didukung sumber pencarian; bila koordinat atau jam buka tidak dapat diverifikasi, isi null atau string kosong. Kembalikan hanya JSON array dengan skema {"name":"nama tempat","category":"Klinik Hewan|Petshop|Grooming","address":"alamat","lat":null,"lon":null,"hours":""}.`
  let lastError
  for (const model of ['gemini-3.5-flash-lite', 'gemini-3.8-flash']) {
    try {
      const response = await requestGeminiModel(model, apiKey, {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1,
          maxOutputTokens: 4500,
        },
      }, signal)
      let payload
      try {
        payload = await response.json()
      } catch {
        lastError = new Error('Gemini Search tidak mengembalikan respons JSON yang dapat dibaca.')
        continue
      }
      if (!response.ok) {
        lastError = getApiError(response.status, payload?.error?.message)
        if (response.status === 401 || response.status === 403) throw lastError
        continue
      }
      const candidate = payload?.candidates?.[0]
      if (!candidate?.groundingMetadata?.groundingChunks?.length) {
        lastError = new Error('Gemini tidak mengembalikan sumber Google Search yang dapat diverifikasi.')
        continue
      }
      const text = candidate.content?.parts
        ?.map((part) => part.text)
        .filter((part) => typeof part === 'string')
        .join('')
        .trim()
      return parsePetDirectoryJson(text ?? '')
    } catch (error) {
      if (signal?.aborted) throw error
      lastError = error
    }
  }
  throw lastError ?? new Error('Pencarian direktori hewan berbasis Google Search tidak tersedia.')
}

async function searchGeminiGroundedPetPlaces({ query, lat, lon, cityName, signal }) {
  const city = cityName || query || `sekitar koordinat ${lat}, ${lon}`
  return (await fetchPetDirectoryByCity(city, lat, lon, signal)).map((place) => ({
    ...place,
    openingHours: place.hours,
  }))
}

export async function searchPetPlacesRealTime({ query = '', lat, lon, cityName = '', signal }) {
  const latitude = lat === null || lat === '' ? NaN : Number(lat)
  const longitude = lon === null || lon === '' ? NaN : Number(lon)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new Error('Koordinat pencarian direktori tempat hewan tidak valid.')
  }
  const placesApiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY
  if (placesApiKey) {
    try {
      const places = await searchGooglePlaces({
        query,
        lat: latitude,
        lon: longitude,
        cityName,
        apiKey: placesApiKey,
        signal,
      })
      if (places.length) return places
    } catch (error) {
      if (signal?.aborted) throw error
      console.warn('Google Places tidak tersedia; mencoba Gemini Search Grounding.', error)
    }
  }
  const apiKey = import.meta.env.VITE_GEMINI_API_KEY
  if (!apiKey) {
    throw new Error(
      placesApiKey
        ? 'Google Places tidak mengembalikan hasil dan VITE_GEMINI_API_KEY tidak tersedia untuk pencarian alternatif.'
        : 'Pencarian Google Search memerlukan VITE_GEMINI_API_KEY atau VITE_GOOGLE_MAPS_API_KEY.',
    )
  }
  return searchGeminiGroundedPetPlaces({
    query,
    lat: latitude,
    lon: longitude,
    cityName,
    apiKey,
    signal,
  })
}
