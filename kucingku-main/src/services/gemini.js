const GEMINI_MODEL = 'gemini-3.8-flash'
const GEMINI_FALLBACK_MODEL = 'gemini-3.8-flash-lite'
const RETRYABLE_STATUSES = new Set([429, 503])
const RETRY_DELAYS_MS = [1000, 2000]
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
  const detail = typeof message === 'string' && message.trim() ? ` Detail API: ${message.trim()}` : ''
  if (status === 401 || status === 403) {
    return new Error(`Kunci Gemini tidak valid atau belum diizinkan. Periksa VITE_GEMINI_API_KEY lalu muat ulang aplikasi.${detail}`)
  }
  if (status === 429 || status === 503) {
    return new Error('Asisten KucingKu sedang menerima banyak pertanyaan saat ini. Silakan tunggu beberapa detik dan coba kirim ulang.')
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
    console.error(`Gemini request failed for model ${model}.`, error)
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('Koneksi ke Asisten KucingKu terlalu lama. Periksa jaringan lalu coba lagi.')
    }
    throw new Error('Tidak dapat terhubung ke Asisten KucingKu. Periksa koneksi internet lalu coba lagi.')
  } finally {
    clearTimeout(timeout)
    externalSignal?.removeEventListener('abort', abortRequest)
  }
}

async function requestGeminiWithRetries(model, apiKey, requestBody, externalSignal, onStatus) {
  let response
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    response = await requestGeminiModel(model, apiKey, requestBody, externalSignal)
    if (!RETRYABLE_STATUSES.has(response.status) || attempt === RETRY_DELAYS_MS.length) break
    onStatus?.('Asisten sedang sibuk. Mencoba menghubungkan ulang…')
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]))
  }
  return response
}

export async function generateGeminiText(prompt, history = [], catContext = {}, { onStatus } = {}) {
  const apiKey = import.meta.env.VITE_GEMINI_API_KEY
  if (!apiKey) {
    console.error('Gemini text generation is unavailable: VITE_GEMINI_API_KEY is empty.')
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
  let selectedModel = GEMINI_MODEL
  let response = await requestGeminiWithRetries(
    selectedModel,
    apiKey,
    baseRequestBody,
    undefined,
    onStatus,
  )
  if (response.status === 503) {
    selectedModel = GEMINI_FALLBACK_MODEL
    onStatus?.('Asisten sedang mencoba model cadangan…')
    response = await requestGeminiWithRetries(
      selectedModel,
      apiKey,
      baseRequestBody,
      undefined,
      onStatus,
    )
  }

  let payload
  try {
    payload = await response.json()
  } catch {
    throw new Error('Asisten KucingKu menerima respons yang tidak dapat dibaca. Coba lagi nanti.')
  }

  if (!response.ok) {
    console.error(`Gemini text request failed with HTTP ${response.status} on ${selectedModel}.`, payload?.error?.message)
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

export async function fetchPetDirectoryByCity(areaName, latitude, longitude, signal) {
  const apiKey = import.meta.env.VITE_GEMINI_API_KEY
  if (!apiKey) {
    console.error('Gemini Search Grounding is unavailable: VITE_GEMINI_API_KEY is empty.')
    throw new Error('Kunci Gemini belum tersedia untuk pencarian direktori Klinik.')
  }
  const lat = Number(latitude)
  const lon = Number(longitude)
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -11.5 ||
    lat > 6.5 ||
    lon < 94.5 ||
    lon > 141.5
  ) {
    throw new Error('Koordinat direktori Klinik tidak valid.')
  }

  const locationName = String(areaName ?? '').trim() || `${lat.toFixed(4)}, ${lon.toFixed(4)}`
  const requestBody = {
    contents: [{
      role: 'user',
      parts: [{
        text: `Gunakan Google Search Grounding untuk mencari tempat usaha nyata yang masih beroperasi di sekitar ${locationName}, Indonesia, berpusat pada koordinat ${lat}, ${lon}. Cari 8 sampai 12 tempat yang beragam dari klinik hewan, petshop, dan grooming. Jangan mengarang nama, alamat, atau koordinat; hanya sertakan tempat yang dapat diverifikasi melalui hasil pencarian. Koordinat harus berupa latitude dan longitude tempat tersebut, bukan pusat kota. Alamat harus menyebut jalan bila tersedia. Jika suatu tempat atau koordinat tidak dapat diverifikasi, jangan sertakan. Kembalikan hanya JSON dengan bentuk {"places":[{"name":"...","category":"Klinik Hewan|Petshop|Grooming","latitude":-7.2,"longitude":112.7,"address":"..."}]}.`,
      }],
    }],
    tools: [{ google_search: {} }],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 4096,
      responseMimeType: 'application/json',
    },
  }
  let selectedModel = GEMINI_MODEL
  let response = await requestGeminiWithRetries(
    selectedModel,
    apiKey,
    requestBody,
    signal,
    undefined,
  )
  if (response.status === 503) {
    selectedModel = GEMINI_FALLBACK_MODEL
    response = await requestGeminiWithRetries(
      selectedModel,
      apiKey,
      requestBody,
      signal,
      undefined,
    )
  }

  let payload
  try {
    payload = await response.json()
  } catch {
    throw new Error('Direktori Gemini menerima respons yang tidak dapat dibaca.')
  }
  if (!response.ok) {
    console.error(`Gemini Search Grounding request failed with HTTP ${response.status} on ${selectedModel}.`, payload?.error?.message)
    throw getApiError(response.status, payload?.error?.message)
  }

  const text = payload?.candidates?.[0]?.content?.parts
    ?.map((part) => part.text)
    .filter((part) => typeof part === 'string')
    .join('')
    .trim()
  if (!text) {
    throw new Error('Gemini tidak mengembalikan direktori tempat yang dapat dibaca.')
  }

  let directory
  try {
    directory = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/gi, ''))
  } catch {
    throw new Error('Gemini mengembalikan direktori dengan format JSON yang tidak valid.')
  }
  const places = Array.isArray(directory)
    ? directory
    : directory?.places ?? directory?.results ?? directory?.businesses
  if (!Array.isArray(places)) {
    throw new Error('Gemini tidak mengembalikan daftar tempat yang valid.')
  }

  const normalizeCategory = (category, name) => {
    const text = `${String(category ?? '')} ${String(name ?? '')}`.toLocaleLowerCase('id-ID')
    if (/klinik|dokter|veterin|veterinar|\bvet\b/.test(text)) return 'Klinik Hewan'
    if (/groom|salon|mandi|pet\s*wash/.test(text)) return 'Grooming'
    if (/pet\s*shop|petshop|pet\s*store|pet\s*mart/.test(text)) return 'Petshop'
    return null
  }
  return places
    .map((place) => ({
      name: String(place?.name ?? place?.businessName ?? '').trim(),
      category: normalizeCategory(place?.category ?? place?.type, place?.name ?? place?.businessName),
      latitude: Number(place?.latitude ?? place?.lat),
      longitude: Number(place?.longitude ?? place?.lon ?? place?.lng),
      address: String(place?.address ?? place?.streetAddress ?? place?.street ?? '').trim(),
    }))
    .filter((place) => {
      const placeLatitude = place.latitude
      const placeLongitude = place.longitude
      return (
        place.name &&
        place.category &&
        place.address.trim() &&
        Number.isFinite(placeLatitude) &&
        Number.isFinite(placeLongitude) &&
        placeLatitude >= -11.5 &&
        placeLatitude <= 6.5 &&
        placeLongitude >= 94.5 &&
        placeLongitude <= 141.5
      )
    })
    .slice(0, 12)
}
