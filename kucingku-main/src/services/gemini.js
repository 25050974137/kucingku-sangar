const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash']
const RETRYABLE_STATUSES = new Set([404, 429, 500, 502, 503, 504])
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
