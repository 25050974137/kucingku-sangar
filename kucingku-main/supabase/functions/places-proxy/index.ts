import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const userAgent = 'KucingKu/1.0 (OpenStreetMap community data client)'
const indonesiaBounds = '94.5,-11.5,141.5,6.5'

type JsonRecord = Record<string, unknown>

function jsonResponse(body: JsonRecord, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function validCoordinate(latitude: number, longitude: number) {
  return Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -11.5 &&
    latitude <= 6.5 &&
    longitude >= 94.5 &&
    longitude <= 141.5
}

function normalizedLocation(feature: JsonRecord, fallback: string) {
  const properties = (feature.properties ?? {}) as JsonRecord
  const geometry = (feature.geometry ?? {}) as JsonRecord
  const coordinates = geometry.coordinates as number[] | undefined
  const longitude = Number(coordinates?.[0])
  const latitude = Number(coordinates?.[1])
  if (!validCoordinate(latitude, longitude)) return null

  const labelParts = [
    properties.name,
    properties.housenumber && properties.street
      ? `${properties.housenumber} ${properties.street}`
      : properties.street,
    properties.district ?? properties.suburb,
    properties.city ?? properties.locality,
    properties.state,
  ]
    .filter((part): part is string => typeof part === 'string' && Boolean(part.trim()))
  const cityName = String(
    properties.city ??
      properties.town ??
      properties.municipality ??
      properties.county ??
      properties.locality ??
      properties.name ??
      fallback,
  )
  return {
    id: `${properties.osm_type ?? 'photon'}/${properties.osm_id ?? `${latitude}/${longitude}`}`,
    label: [...new Set(labelParts)].join(', ') || fallback,
    detail: [properties.type, properties.city, properties.state]
      .filter((part): part is string => typeof part === 'string' && Boolean(part))
      .join(' · '),
    cityName: cityName.replace(/^(Kota|Kabupaten)\s+/i, '').split(',')[0].trim(),
    latitude,
    longitude,
    placeType: properties.type ?? properties.osm_value ?? '',
  }
}

async function retryFetch(
  url: string,
  init: RequestInit,
  service: string,
  beforeAttempt?: () => Promise<void>,
) {
  let lastError: Error | undefined
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await beforeAttempt?.()
    let response: Response
    try {
      response = await fetch(url, {
        ...init,
        headers: {
          'User-Agent': userAgent,
          ...(init.headers ?? {}),
        },
      })
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error
      lastError = error instanceof Error ? error : new Error(`${service} gagal dihubungi.`)
      if (attempt === 2) throw lastError
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt))
      continue
    }

    if (response.ok) return response
    lastError = new Error(`${service} merespons HTTP ${response.status}.`)
    if ((response.status !== 429 && response.status !== 504) || attempt === 2) {
      throw lastError
    }
    if (attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt))
    }
  }
  throw lastError ?? new Error(`${service} sementara tidak tersedia.`)
}

async function reserveNominatimSlot(admin: ReturnType<typeof createClient>) {
  const { data, error } = await admin.rpc('reserve_places_nominatim_slot')
  if (error) throw new Error(`Antrean pencarian lokasi gagal: ${error.message}`)
  const delayMs = Number(data)
  if (Number.isFinite(delayMs) && delayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, delayMs))
  }
}

async function searchPhoton(
  query: string,
  limit = 8,
  bias?: { latitude: number; longitude: number },
) {
  const url = new URL('https://photon.komoot.io/api/')
  url.searchParams.set('q', query)
  url.searchParams.set('limit', String(limit))
  url.searchParams.set('lang', 'id')
  url.searchParams.set('bbox', indonesiaBounds)
  if (bias && validCoordinate(bias.latitude, bias.longitude)) {
    url.searchParams.set('lat', String(bias.latitude))
    url.searchParams.set('lon', String(bias.longitude))
    url.searchParams.set('location_bias_scale', '0.3')
  }
  const response = await retryFetch(url.toString(), { headers: { Accept: 'application/json' } }, 'Photon')
  const payload = await response.json()
  if (!Array.isArray(payload.features)) throw new Error('Photon mengembalikan format data yang tidak valid.')
  return payload.features
}

function distanceMeters(
  first: { latitude: number; longitude: number },
  second: { latitude: number; longitude: number },
) {
  const radians = (degrees: number) => (degrees * Math.PI) / 180
  const latitudeDelta = radians(second.latitude - first.latitude)
  const longitudeDelta = radians(second.longitude - first.longitude)
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(first.latitude)) *
      Math.cos(radians(second.latitude)) *
      Math.sin(longitudeDelta / 2) ** 2
  return 6371000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine))
}

function mapPhotonPlace(
  feature: JsonRecord,
  center: { latitude: number; longitude: number },
  radiusMeters: number,
): JsonRecord | null {
  const properties = (feature.properties ?? {}) as JsonRecord
  const geometry = (feature.geometry ?? {}) as JsonRecord
  const coordinates = geometry.coordinates as number[] | undefined
  const longitude = Number(coordinates?.[0])
  const latitude = Number(coordinates?.[1])
  if (
    !validCoordinate(latitude, longitude) ||
    distanceMeters(center, { latitude, longitude }) > radiusMeters
  ) return null

  const osmKey = String(properties.osm_key ?? '')
  const osmValue = String(properties.osm_value ?? '')
  const name = String(properties.name ?? '').trim()
  const supportedTag =
    (osmKey === 'amenity' && osmValue === 'veterinary') ||
    (osmKey === 'healthcare' && /^(vet|veterinary|veterinarian)$/i.test(osmValue)) ||
    (osmKey === 'shop' && /^(pet|pet_food|pet_grooming)$/i.test(osmValue)) ||
    (osmKey === 'craft' && osmValue === 'pet_grooming')
  const nameMatches =
    /\b(klinik\s*hewan|dokter\s*hewan|veterinary|veteriner|pet\s*shop|petshop|pet\s*grooming|grooming)\b/i.test(name)
  if (!supportedTag && !nameMatches) return null

  const tags: JsonRecord = {}
  if (name) tags.name = name
  if (['amenity', 'healthcare', 'shop', 'craft'].includes(osmKey) && osmValue) {
    tags[osmKey] = osmValue
  }
  const tagMappings: Record<string, string> = {
    housenumber: 'addr:housenumber',
    street: 'addr:street',
    district: 'addr:suburb',
    suburb: 'addr:suburb',
    locality: 'addr:place',
    city: 'addr:city',
    state: 'addr:state',
    postcode: 'addr:postcode',
    phone: 'phone',
    website: 'website',
    opening_hours: 'opening_hours',
  }
  for (const [source, target] of Object.entries(tagMappings)) {
    const value = properties[source]
    if (typeof value === 'string' && value.trim()) tags[target] = value.trim()
  }
  const osmType = String(properties.osm_type ?? '').toLowerCase()
  const type = osmType === 'w' ? 'way' : osmType === 'r' ? 'relation' : 'node'
  const id = properties.osm_id ?? `${latitude.toFixed(5)}/${longitude.toFixed(5)}`
  return {
    type,
    id: String(id),
    lat: latitude,
    lon: longitude,
    center: { lat: latitude, lon: longitude },
    tags,
  }
}

async function searchNominatim(
  admin: ReturnType<typeof createClient>,
  query: string,
  limit = 5,
) {
  const url = new URL('https://nominatim.openstreetmap.org/search')
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('countrycodes', 'id')
  url.searchParams.set('limit', String(limit))
  url.searchParams.set('addressdetails', '1')
  url.searchParams.set('extratags', '1')
  url.searchParams.set('q', query)
  const response = await retryFetch(
    url.toString(),
    { headers: { Accept: 'application/json', 'Accept-Language': 'id' } },
    'Nominatim',
    () => reserveNominatimSlot(admin),
  )
  const payload = await response.json()
  if (!Array.isArray(payload)) throw new Error('Nominatim mengembalikan format data yang tidak valid.')
  return payload
}

function mapNominatimResult(result: JsonRecord, fallback: string) {
  const latitude = Number(result.lat)
  const longitude = Number(result.lon)
  if (!validCoordinate(latitude, longitude)) return null
  const address = (result.address ?? {}) as JsonRecord
  const cityName = String(
    address.city ?? address.town ?? address.municipality ?? address.county ?? address.state ?? fallback,
  )
  return {
    id: `${result.osm_type ?? 'place'}/${result.osm_id ?? `${latitude}/${longitude}`}`,
    label: String(result.display_name ?? result.name ?? fallback),
    detail: String(result.type ?? result.class ?? ''),
    cityName,
    latitude,
    longitude,
    placeType: String(result.addresstype ?? result.type ?? ''),
  }
}

async function requireUser(request: Request) {
  const url = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const authorization = request.headers.get('Authorization')
  if (!url || !anonKey || !serviceKey) {
    throw new Error('Konfigurasi Supabase Edge Function belum lengkap.')
  }
  if (!authorization?.startsWith('Bearer ')) {
    return { error: jsonResponse({ error: 'Masuk ke akun KucingKu untuk memakai pencarian Klinik.' }, 401) }
  }
  const token = authorization.slice('Bearer '.length)
  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await userClient.auth.getUser(token)
  if (error || !data.user) {
    return { error: jsonResponse({ error: 'Sesi pengguna tidak valid. Masuk kembali lalu coba lagi.' }, 401) }
  }
  return {
    user: data.user,
    admin: createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  }
}

async function enforceUserLimit(
  admin: ReturnType<typeof createClient>,
  userId: string,
) {
  const { data, error } = await admin.rpc('consume_places_request', {
    p_user_id: userId,
  })
  if (error) throw new Error(`Pembatasan laju pencarian gagal: ${error.message}`)
  if (data !== true) {
    return jsonResponse(
      { error: 'Pencarian terlalu sering. Tunggu sebentar sebelum mencoba lagi.' },
      429,
    )
  }
  return null
}

function makeOverpassQuery(latitude: number, longitude: number, radius: number) {
  return `[out:json][timeout:25];(nwr["amenity"="veterinary"](around:${radius},${latitude},${longitude});nwr["healthcare"~"^(vet|veterinary|veterinarian)$"](around:${radius},${latitude},${longitude});nwr["healthcare:speciality"="veterinary"](around:${radius},${latitude},${longitude});nwr["healthcare:specialty"="veterinary"](around:${radius},${latitude},${longitude});nwr["shop"="pet"](around:${radius},${latitude},${longitude});nwr["shop"="pet_food"](around:${radius},${latitude},${longitude});nwr["shop"="pet_grooming"](around:${radius},${latitude},${longitude});nwr["craft"="pet_grooming"](around:${radius},${latitude},${longitude});nwr["name"~"klinik hewan|dokter hewan|petshop|pet shop|grooming",i](around:${radius},${latitude},${longitude}););out center tags;`
}

async function fetchOverpass(query: string) {
  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ]
  const errors: string[] = []
  for (const endpoint of endpoints) {
    try {
      const response = await retryFetch(
        endpoint,
        {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          },
          body: `data=${encodeURIComponent(query)}`,
        },
        'Overpass',
      )
      const payload = await response.json()
      if (!Array.isArray(payload.elements)) {
        throw new Error('Overpass mengembalikan format data yang tidak valid.')
      }
      return payload
    } catch (error) {
      errors.push(error instanceof Error ? error.message : 'Mirror Overpass tidak tersedia.')
    }
  }
  throw new Error(errors.join(' '))
}

async function handleRequest(
  request: Request,
  admin: ReturnType<typeof createClient>,
) {
  const body = await request.json() as JsonRecord
  const action = String(body.action ?? '')

  if (action === 'autocomplete') {
    const query = String(body.query ?? '').trim()
    if (query.length < 3 || query.length > 180) {
      return jsonResponse({ error: 'Masukkan setidaknya 3 karakter untuk mencari lokasi.' }, 400)
    }
    let photonError: Error | undefined
    try {
      const features = await searchPhoton(query, 6, { latitude: -7.2575, longitude: 112.7521 })
      const suggestions = features
        .map((feature: JsonRecord) => normalizedLocation(feature, query))
        .filter((feature: ReturnType<typeof normalizedLocation>) => feature !== null)
      if (suggestions.length) return jsonResponse({ suggestions, provider: 'photon' })
    } catch (error) {
      photonError = error instanceof Error ? error : new Error('Photon tidak tersedia.')
    }

    const results = await searchNominatim(admin, query, 6)
    const suggestions = results
      .map((result: JsonRecord) => mapNominatimResult(result, query))
      .filter((result: ReturnType<typeof mapNominatimResult>) => result !== null)
    if (suggestions.length) return jsonResponse({ suggestions, provider: 'nominatim' })
    if (photonError) throw photonError
    return jsonResponse({ suggestions: [], provider: 'nominatim' })
  }

  if (action === 'geocode') {
    const query = String(body.query ?? '').trim()
    if (query.length < 2 || query.length > 180) {
      return jsonResponse({ error: 'Nama lokasi yang dicari tidak valid.' }, 400)
    }
    const [photonResult, nominatimResult] = await Promise.allSettled([
      searchPhoton(query, 10, { latitude: -7.2575, longitude: 112.7521 }),
      searchNominatim(admin, query, 5),
    ])
    const photonLocation =
      photonResult.status === 'fulfilled'
        ? photonResult.value
            .map((feature: JsonRecord) => normalizedLocation(feature, query))
            .find((feature: ReturnType<typeof normalizedLocation>) => feature !== null)
        : null
    const nominatimLocation =
      nominatimResult.status === 'fulfilled'
        ? nominatimResult.value
            .map((result: JsonRecord) => mapNominatimResult(result, query))
            .find((result: ReturnType<typeof mapNominatimResult>) => result !== null)
        : null
    const location = nominatimLocation ?? photonLocation
    if (!location) {
      const errors = [photonResult, nominatimResult]
        .filter((result) => result.status === 'rejected')
        .map((result) =>
          result.status === 'rejected' && result.reason instanceof Error
            ? result.reason.message
            : '',
        )
        .filter(Boolean)
      if (errors.length) throw new Error(errors.join(' '))
      return jsonResponse({ error: 'Lokasi tidak ditemukan di Indonesia.' }, 404)
    }
    return jsonResponse({
      location,
      provider: nominatimLocation ? 'nominatim' : 'photon',
      fallbackProvider: photonLocation && nominatimLocation ? 'photon' : null,
    })
  }

  if (action === 'reverse') {
    const latitude = Number(body.latitude)
    const longitude = Number(body.longitude)
    if (!validCoordinate(latitude, longitude)) {
      return jsonResponse({ error: 'Koordinat lokasi tidak valid.' }, 400)
    }
    const url = new URL('https://nominatim.openstreetmap.org/reverse')
    url.searchParams.set('format', 'jsonv2')
    url.searchParams.set('zoom', String(Math.min(18, Math.max(3, Number(body.zoom) || 10))))
    url.searchParams.set('addressdetails', '1')
    url.searchParams.set('lat', String(latitude))
    url.searchParams.set('lon', String(longitude))
    const response = await retryFetch(
      url.toString(),
      { headers: { Accept: 'application/json', 'Accept-Language': 'id' } },
      'Nominatim',
      () => reserveNominatimSlot(admin),
    )
    const result = await response.json()
    return jsonResponse({ result })
  }

  if (action === 'places') {
    const latitude = Number(body.latitude)
    const longitude = Number(body.longitude)
    const radiusKm = Number(body.radiusKm ?? 10)
    if (
      !validCoordinate(latitude, longitude) ||
      !Number.isFinite(radiusKm) ||
      radiusKm < 1 ||
      radiusKm > 10
    ) {
      return jsonResponse({ error: 'Lokasi atau radius pencarian tidak valid.' }, 400)
    }
    const roundedLatitude = Number(latitude.toFixed(3))
    const roundedLongitude = Number(longitude.toFixed(3))
    const category = 'veterinary,pet,grooming:v3'
    const bounds = `${(roundedLatitude - radiusKm / 111).toFixed(3)},${(roundedLongitude - radiusKm / 100).toFixed(3)},${(roundedLatitude + radiusKm / 111).toFixed(3)},${(roundedLongitude + radiusKm / 100).toFixed(3)}`
    const cacheKey = `${category}:${bounds}:${radiusKm}`
    const { data: cached, error: cacheError } = await admin
      .from('places_cache')
      .select('data,fetched_at')
      .eq('cache_key', cacheKey)
      .maybeSingle()
    if (cacheError) throw new Error(`Cache lokasi gagal dibaca: ${cacheError.message}`)
    if (
      cached &&
      Date.now() - new Date(cached.fetched_at).getTime() < 24 * 60 * 60 * 1000
    ) {
      return jsonResponse({ elements: cached.data, cached: true, fetchedAt: cached.fetched_at })
    }

    const query = makeOverpassQuery(latitude, longitude, Math.round(radiusKm * 1000))
    const cityName = String(body.cityName ?? '').trim()
    const photonQueries = ['klinik hewan', 'petshop', 'grooming'].map((term) =>
      cityName ? `${term} ${cityName}` : term,
    )
    const outcomes = await Promise.allSettled([
      fetchOverpass(query),
      ...photonQueries.map((photonQuery) =>
        searchPhoton(photonQuery, 10, { latitude, longitude }),
      ),
    ])
    const elements: JsonRecord[] = []
    const failures: string[] = []
    const overpassOutcome = outcomes[0]
    if (overpassOutcome.status === 'fulfilled') {
      elements.push(...(overpassOutcome.value.elements as JsonRecord[]))
    } else {
      failures.push(overpassOutcome.reason instanceof Error
        ? overpassOutcome.reason.message
        : 'Overpass tidak tersedia.')
    }
    let photonFeatureCount = 0
    for (const outcome of outcomes.slice(1)) {
      if (outcome.status === 'fulfilled') {
        photonFeatureCount += outcome.value.length
        elements.push(
          ...outcome.value
            .map((feature: JsonRecord) =>
              mapPhotonPlace(feature, { latitude, longitude }, radiusKm * 1000),
            )
            .filter((element: JsonRecord | null): element is JsonRecord => element !== null),
        )
      } else {
        failures.push(outcome.reason instanceof Error
          ? outcome.reason.message
          : 'Photon tidak tersedia.')
      }
    }
    if (failures.length === outcomes.length) {
      throw new Error(failures.join(' '))
    }
    const uniqueElements = [
      ...new Map(
        elements.map((element) => [
          `${String(element.type)}/${String(element.id)}`,
          element,
        ]),
      ).values(),
    ]
    const fetchedAt = new Date().toISOString()
    const { error: writeError } = await admin.from('places_cache').upsert({
      cache_key: cacheKey,
      category,
      bbox: bounds,
      data: uniqueElements,
      fetched_at: fetchedAt,
    })
    if (writeError) throw new Error(`Cache lokasi gagal disimpan: ${writeError.message}`)
    return jsonResponse({
      elements: uniqueElements,
      cached: false,
      fetchedAt,
      sources: {
        overpass: overpassOutcome.status === 'fulfilled',
        photonFeatures: photonFeatureCount,
      },
    })
  }

  return jsonResponse({ error: 'Operasi pencarian tidak dikenal.' }, 400)
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Metode permintaan tidak didukung.' }, 405)
  }
  try {
    const auth = await requireUser(request)
    if ('error' in auth) return auth.error
    const rateLimitResponse = await enforceUserLimit(auth.admin, auth.user.id)
    if (rateLimitResponse) return rateLimitResponse
    return await handleRequest(request, auth.admin)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Layanan Klinik sedang tidak tersedia.'
    console.error('places-proxy request failed:', message)
    const status = /merespons HTTP 429|merespons HTTP 504/.test(message) ? 503 : 500
    return jsonResponse(
      {
        error: status === 503
          ? 'Pencarian sedang padat. Coba lagi beberapa saat.'
          : 'Pencarian tempat sementara tidak tersedia. Periksa koneksi lalu coba lagi.',
      },
      status,
    )
  }
})
