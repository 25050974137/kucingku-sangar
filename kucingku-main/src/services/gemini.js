const models = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.5-flash']
const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models'
class GeminiCredentialError extends Error {}

const systemInstruction = [
  'Kamu adalah Asisten AI aplikasi KucingKu.',
  'Jawab HANYA tentang perawatan kucing, kesehatan dasar kucing, nutrisi kucing, atau penggunaan aplikasi KucingKu.',
  'Tolak dengan sopan dan singkat semua pertanyaan di luar topik tersebut.',
  'Gunakan bahasa Indonesia dan jawaban ringkas (maksimal 120 kata), jelas, serta aman.',
  'Jangan memberi diagnosis atau menggantikan dokter hewan. Untuk gejala berat atau darurat, anjurkan segera menghubungi dokter hewan.',
  'Jangan gunakan simbol markdown # atau * dalam jawaban.',
].join(' ')

function apiKeys() {
  const keys = (import.meta.env.VITE_GEMINI_API_KEY ?? '')
    .split(',')
    .map((key) => key.trim())
    .filter(Boolean)
  if (!keys.length) {
    throw new Error('Gemini belum dikonfigurasi. Isi VITE_GEMINI_API_KEY.')
  }
  return keys
}

function contextText({ cat, ownerName, data }) {
  if (!cat) return `Pemilik: ${ownerName || 'pengguna KucingKu'}. Belum ada kucing aktif yang terdaftar.`
  const details = [
    `Pemilik: ${ownerName || 'pengguna KucingKu'}.`,
    `Kucing aktif: ${cat.n || '-'}, ras ${cat.r || '-'}, jenis kelamin ${cat.g || '-'}, umur ${cat.a || '-'}, berat ${cat.w ?? '-'} kg.`,
    `Sterilisasi: ${cat.ste ? 'sudah' : 'belum diketahui'}. Alergi: ${cat.al || 'belum dicatat'}.`,
    `Target gizi: ${JSON.stringify(cat.gz ?? {})}.`,
  ]
  if (data) {
    const recent = (rows) => (Array.isArray(rows) ? rows.slice(-8) : [])
    details.push(
      `Data aplikasi terbaru: jadwal ${JSON.stringify(recent(data.schedules))}; makan/minum ${JSON.stringify(recent(data.nutrition))}; kesehatan ${JSON.stringify(recent(data.health))}; catatan berat ${JSON.stringify(recent(data.weights))}; biaya ${JSON.stringify(recent(data.expenses))}.`,
    )
  }
  return details.join(' ')
}

function responseText(json) {
  return (json.candidates?.[0]?.content?.parts ?? [])
    .map((part) => part.text ?? '')
    .join('')
    .trim()
    .replace(/[#*]/g, '')
}

async function request(model, key, contents, attempt) {
  const response = await fetch(`${endpoint}/${model}:generateContent?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents,
      generationConfig: { maxOutputTokens: 450, temperature: 0.6 },
    }),
  })

  if (response.status === 429 || response.status === 503) {
    if (attempt < 2) {
      await new Promise((resolve) => window.setTimeout(resolve, 600 * (attempt + 1)))
      return request(model, key, contents, attempt + 1)
    }
    return { retryModel: true }
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    const message = body?.error?.message || `Gemini API gagal (HTTP ${response.status}).`
    if (/the bound service account is deleted or disabled/i.test(message)) {
      throw new GeminiCredentialError(
        'API key Gemini terikat ke akun layanan Google yang sudah dinonaktifkan. Buat API key baru di Google AI Studio, ganti VITE_GEMINI_API_KEY di .env, lalu mulai ulang aplikasi.',
      )
    }
    throw new Error(message)
  }
  const text = responseText(await response.json())
  if (!text) throw new Error('Gemini mengembalikan jawaban kosong.')
  return { text }
}

export async function generateGeminiText(prompt, { history = [], cat, ownerName, data } = {}) {
  const keys = apiKeys()
  const context = contextText({ cat, ownerName, data })
  const contents = [
    ...history.slice(-8).map((message) => ({
      role: message.role === 'model' ? 'model' : 'user',
      parts: [{ text: message.text }],
    })),
    { role: 'user', parts: [{ text: `Konteks pengguna KucingKu: ${context}\n\nPertanyaan: ${prompt}` }] },
  ]
  let lastError
  const unusableKeys = new Set()

  for (const model of models) {
    for (let offset = 0; offset < keys.length; offset += 1) {
      const key = keys[offset]
      if (unusableKeys.has(key)) continue
      try {
        const result = await request(model, key, contents, 0)
        if (result.retryModel) continue
        return result.text
      } catch (error) {
        lastError = error
        if (!(error instanceof Error)) throw error
        if (error instanceof GeminiCredentialError) unusableKeys.add(key)
      }
    }
  }

  if (lastError) throw lastError
  throw new Error('Gemini sedang sibuk. Coba lagi sebentar.')
}
