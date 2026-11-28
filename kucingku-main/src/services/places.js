import { supabase } from './supabase'
import { fetchPetDirectoryByCity } from './gemini'

export const FALLBACK_DIRECTORY_SNAPSHOT = '2026-11-28'

export const LOCAL_PET_PLACES = [
  { osmType: 'N', osmId: '6433952926', name: 'Klinik & Salon Hewan Cika', category: 'Klinik Hewan', latitude: -7.2782383, longitude: 112.7592058, address: '14, Gubeng Kertajaya XI, Airlangga, Surabaya', city: 'Surabaya' },
  { osmType: 'N', osmId: '6433952925', name: 'Klinik Hewan - Puppy', category: 'Klinik Hewan', latitude: -7.286381, longitude: 112.7526857, address: '27, Jalan Pucang Kerep, Pucang Sewu, Surabaya', city: 'Surabaya' },
  { osmType: 'W', osmId: '451669618', name: 'UPTD Klinik Hewan', category: 'Klinik Hewan', latitude: -7.2303357, longitude: 112.7265772, address: 'Jalan Ikan Teri, Perak Barat, Surabaya', city: 'Surabaya' },
  { osmType: 'N', osmId: '6433684503', name: 'Klinik Hewan drh. M. Herry Susanto', category: 'Klinik Hewan', latitude: -7.2985924, longitude: 112.7582644, address: '24a, Jalan Barata Jaya 12, Baratajaya, Surabaya', city: 'Surabaya' },
  { osmType: 'N', osmId: '6390624701', name: 'Klinik Hewan K and P Clinic', category: 'Klinik Hewan', latitude: -7.2699394, longitude: 112.731262, address: '691, Jalan Wonorejo III, Wonorejo, Surabaya', city: 'Surabaya' },
  { osmType: 'N', osmId: '6434267541', name: 'Klinik Hewan - Drh. Supriyono', category: 'Klinik Hewan', latitude: -7.2870557, longitude: 112.7518613, address: '11, Jalan Kalibokor Selatan, Pucang Sewu, Surabaya', city: 'Surabaya' },
  { osmType: 'N', osmId: '6434251962', name: 'Klinik Hewan - Little Paw', category: 'Klinik Hewan', latitude: -7.3044718, longitude: 112.7570845, address: '15, Jalan Barata Jaya XVII, Baratajaya, Surabaya', city: 'Surabaya' },
  { osmType: 'N', osmId: '4791107622', name: 'Miko Petshop & Vet', category: 'Petshop', latitude: -7.3228227, longitude: 112.7764054, address: 'Jalan Rungkut Alang Alang, Kali Rungkut, Surabaya', city: 'Surabaya' },
  { osmType: 'N', osmId: '12751737877', name: 'Klinik Hewan Satwa Sehat', category: 'Klinik Hewan', latitude: -7.9548433, longitude: 112.5947227, address: 'Jalan Raya Candi V, Karangbesuki, Malang', city: 'Malang' },
  { osmType: 'N', osmId: '12789353468', name: 'WinadiVet Petcare', category: 'Klinik Hewan', latitude: -7.9736063, longitude: 112.6134619, address: 'Jalan Raya Dieng, Bareng, Malang', city: 'Malang' },
  { osmType: 'N', osmId: '13728685967', name: 'Sohib Petshop', category: 'Petshop', latitude: -6.2158393, longitude: 106.8421762, address: 'Jalan Minangkabau Dalam, Setiabudi, Jakarta', city: 'Jakarta' },
  { osmType: 'N', osmId: '4443574206', name: 'Calico Petshop', category: 'Petshop', latitude: -6.2861268, longitude: 106.8189233, address: 'Jalan Ampera Raya, Pasar Minggu, Jakarta', city: 'Jakarta' },
  { osmType: 'N', osmId: '11424083861', name: 'BB Petshop', category: 'Grooming', latitude: -6.1739792, longitude: 106.7801197, address: '1a, Jalan Tanjung Duren Barat I, Grogol Petamburan, Jakarta Barat', city: 'Jakarta' },
  { osmType: 'N', osmId: '13605932819', name: 'Glory Petshop & Glory Pet Clinic', category: 'Klinik Hewan', latitude: -6.1737094, longitude: 106.7815123, address: '19c, Jalan Tanjung Duren Barat I, Grogol Petamburan, Jakarta Barat', city: 'Jakarta' },
  { osmType: 'N', osmId: '3809369310', name: 'Dago Petshop & Groom', category: 'Petshop', latitude: -6.8678667, longitude: 107.6204346, address: 'Jalan Ir. H. Djuanda, Dago, Bandung', city: 'Bandung' },
  { osmType: 'W', osmId: '1181063946', name: 'Indo Petshop', category: 'Petshop', latitude: -6.959751, longitude: 107.6947431, address: '32, Ruby Commercial, Summarecon Bandung', city: 'Bandung' },
  { osmType: 'N', osmId: '6801093290', name: 'Jangki Petshop', category: 'Petshop', latitude: -6.944214, longitude: 107.6418101, address: 'Jalan H. Ibrahim Adjie, Binong, Bandung', city: 'Bandung' },
  { osmType: 'N', osmId: '9807895293', name: 'Petshop Browny Persian', category: 'Petshop', latitude: -7.7515725, longitude: 110.4355134, address: 'Jalan Stadion Baru, Maguwoharjo, Sleman', city: 'Yogyakarta' },
  { osmType: 'W', osmId: '530982792', name: 'Pet Shop', category: 'Petshop', latitude: -7.7045442, longitude: 110.4124264, address: 'Jalan Kaliurang, Sardonoharjo, Sleman', city: 'Yogyakarta' },
  { osmType: 'W', osmId: '531010537', name: 'Mochi Mochi Petshop', category: 'Petshop', latitude: -7.8222276, longitude: 110.4172098, address: '9, Jalan Gilang Raya, Baturetno, Bantul', city: 'Yogyakarta' },
  { osmType: 'N', osmId: '6433952927', name: 'Klinik Hewan', category: 'Klinik Hewan', latitude: -7.2751337, longitude: 112.7551882, address: '54, Jalan Gubeng Kertajaya VII Raya, Airlangga, Surabaya', city: 'Surabaya' },
  { osmType: 'W', osmId: '686398135', name: 'Praktek Dokter Hewan Vero', category: 'Klinik Hewan', latitude: -7.2994083, longitude: 112.7532181, address: '23, Jalan Bratang Gede IV A, Ngagelrejo, Surabaya', city: 'Surabaya' },
  { osmType: 'N', osmId: '4191265215', name: 'Shizuka Pet Shop', category: 'Petshop', latitude: -7.2797792, longitude: 112.744151, address: '29, Jalan Dinoyo, Keputran, Surabaya', city: 'Surabaya' },
  { osmType: 'W', osmId: '875743084', name: 'RS Hewan Setail', category: 'Klinik Hewan', latitude: -7.2936237, longitude: 112.7365644, address: 'Jalan Setail, Darmo, Surabaya', city: 'Surabaya' },
  { osmType: 'R', osmId: '6730745', name: 'Dinas Peternakan Balai Lab. dan Rumah Sakit Hewan', category: 'Klinik Hewan', latitude: -7.3318579, longitude: 112.7299207, address: 'Jalan Ahmad Yani, Gayungan, Surabaya', city: 'Surabaya' },
]

export const FALLBACK_PET_PLACES = LOCAL_PET_PLACES

const FALLBACK_AREAS = [
  { name: 'Surabaya', latitude: -7.2575, longitude: 112.7521 },
  { name: 'Mojokerto', latitude: -7.4722, longitude: 112.4336 },
  { name: 'Sidoarjo', latitude: -7.4478, longitude: 112.7183 },
  { name: 'Malang', latitude: -7.9666, longitude: 112.6326 },
  { name: 'Jakarta', latitude: -6.2088, longitude: 106.8456 },
  { name: 'Bandung', latitude: -6.9175, longitude: 107.6191 },
  { name: 'Yogyakarta', latitude: -7.7956, longitude: 110.3695 },
]

function createTimedSignal(signal, timeoutMs = 12000) {
  const controller = new AbortController()
  const timeoutSignal =
    typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(timeoutMs)
      : null
  let fallbackTimer
  const abortFromCaller = () => controller.abort(signal.reason)
  const abortFromTimeout = () =>
    controller.abort(
      timeoutSignal?.reason ??
        new DOMException('Pencarian tempat melewati batas waktu.', 'TimeoutError'),
    )

  if (signal?.aborted) abortFromCaller()
  else signal?.addEventListener('abort', abortFromCaller, { once: true })

  if (timeoutSignal) {
    if (timeoutSignal.aborted) abortFromTimeout()
    else timeoutSignal.addEventListener('abort', abortFromTimeout, { once: true })
  } else {
    fallbackTimer = setTimeout(abortFromTimeout, timeoutMs)
  }

  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(fallbackTimer)
      signal?.removeEventListener('abort', abortFromCaller)
      timeoutSignal?.removeEventListener('abort', abortFromTimeout)
    },
  }
}

function database() {
  if (!supabase) {
    throw new Error('Supabase belum dikonfigurasi untuk layanan Klinik.')
  }
  return supabase
}

function isIndonesiaCoordinate(latitude, longitude) {
  const lat = Number(latitude)
  const lon = Number(longitude)
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -11.5 &&
    lat <= 6.5 &&
    lon >= 94.5 &&
    lon <= 141.5
  )
}

function distanceKm(first, second) {
  const radians = (degrees) => (degrees * Math.PI) / 180
  const latitudeDelta = radians(second.latitude - first.latitude)
  const longitudeDelta = radians(second.longitude - first.longitude)
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(first.latitude)) *
      Math.cos(radians(second.latitude)) *
      Math.sin(longitudeDelta / 2) ** 2
  return (6371 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine)))
}

function mapDirectoryPlace(place, center, radiusKm) {
  const latitude = Number(place.latitude)
  const longitude = Number(place.longitude)
  const distance = distanceKm(center, { latitude, longitude })
  if (!isIndonesiaCoordinate(latitude, longitude) || distance > radiusKm) return null

  const categoryTag =
    place.category === 'Klinik Hewan'
      ? { amenity: 'veterinary' }
      : place.category === 'Grooming'
        ? { shop: 'pet_grooming' }
        : { shop: 'pet' }
  const idPart = place.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return {
    type: 'node',
    id: `gemini/${idPart}/${latitude.toFixed(5)}/${longitude.toFixed(5)}`,
    lat: latitude,
    lon: longitude,
    distanceKm: distance,
    tags: {
      ...categoryTag,
      name: place.name,
      category: place.category,
      'addr:full': place.address,
    },
  }
}

function fallbackLocationForQuery(query, latitude, longitude) {
  const normalizedQuery = String(query ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('id-ID')
  const area = FALLBACK_AREAS.find((candidate) =>
    normalizedQuery.includes(candidate.name.toLocaleLowerCase('id-ID')),
  )
  if (area) {
    return {
      label: String(query).trim(),
      cityName: area.name,
      latitude: area.latitude,
      longitude: area.longitude,
    }
  }
  if (isIndonesiaCoordinate(latitude, longitude)) {
    return {
      label: String(query).trim(),
      cityName: String(query).trim(),
      latitude: Number(latitude),
      longitude: Number(longitude),
    }
  }
  return null
}

function mapFallbackPetPlace(place, center) {
  const distance = distanceKm(center, place)
  const osmElementType = { N: 'node', W: 'way', R: 'relation' }[place.osmType] ?? 'node'
  const categoryTag =
    place.category === 'Klinik Hewan'
      ? { amenity: 'veterinary' }
      : place.category === 'Grooming'
        ? { shop: 'pet_grooming' }
        : { shop: 'pet' }
  return {
    type: osmElementType,
    id: place.osmId,
    lat: place.latitude,
    lon: place.longitude,
    distanceKm: distance,
    source: 'fallback',
    tags: {
      ...categoryTag,
      name: place.name,
      category: place.category,
      'addr:full': place.address,
      'source:ref': `https://www.openstreetmap.org/${osmElementType}/${place.osmId}`,
    },
  }
}

function mapPhotonFeature(feature, center, radiusKm) {
  const properties = feature?.properties ?? {}
  const [longitude, latitude] = feature?.geometry?.coordinates ?? []
  const lat = Number(latitude)
  const lon = Number(longitude)
  if (!isIndonesiaCoordinate(lat, lon)) return null
  const distance = distanceKm(center, { latitude: lat, longitude: lon })
  if (distance > radiusKm) return null

  const osmKey = String(properties.osm_key ?? '')
  const osmValue = String(properties.osm_value ?? '')
  const name = String(properties.name ?? '').trim()
  const supportedTag =
    (osmKey === 'amenity' && osmValue === 'veterinary') ||
    (osmKey === 'healthcare' && /^(vet|veterinary|veterinarian)$/i.test(osmValue)) ||
    (osmKey === 'shop' && /^(pet|pet_food|pet_grooming)$/i.test(osmValue)) ||
    (osmKey === 'craft' && osmValue === 'pet_grooming')
  const nameMatches =
    /\b(klinik\s*hewan|dokter\s*hewan|veterinary|veteriner|pet\s*shop|petshop|grooming)\b/i.test(name)
  if (!supportedTag && !nameMatches) return null

  const tags = {}
  if (name) tags.name = name
  if (['amenity', 'healthcare', 'shop', 'craft'].includes(osmKey) && osmValue) {
    tags[osmKey] = osmValue
  }
  const addressParts = [
    properties.housenumber && properties.street
      ? `${properties.housenumber} ${properties.street}`
      : properties.street,
    properties.district ?? properties.suburb,
    properties.city ?? properties.locality,
    properties.state,
  ].filter((part) => typeof part === 'string' && part.trim())
  if (addressParts.length) tags['addr:full'] = addressParts.join(', ')
  const propertyTags = {
    phone: 'phone',
    website: 'website',
    opening_hours: 'opening_hours',
  }
  for (const [source, target] of Object.entries(propertyTags)) {
    if (typeof properties[source] === 'string' && properties[source].trim()) {
      tags[target] = properties[source].trim()
    }
  }
  const osmType = String(properties.osm_type ?? '').toLowerCase()
  const type = osmType === 'w' ? 'way' : osmType === 'r' ? 'relation' : 'node'
  return {
    type,
    id: String(properties.osm_id ?? `${lat.toFixed(5)}/${lon.toFixed(5)}`),
    lat,
    lon,
    distanceKm: distance,
    tags,
  }
}

async function fetchDirectOverpass(center, radiusKm, signal) {
  const radiusMeters = Math.round(radiusKm * 1000)
  const query =
    `[out:json][timeout:10];(nwr["amenity"="veterinary"](around:${radiusMeters},${center.latitude},${center.longitude});` +
    `nwr["healthcare"~"^(vet|veterinary|veterinarian)$"](around:${radiusMeters},${center.latitude},${center.longitude});` +
    `nwr["shop"~"^(pet|pet_food|pet_grooming)$"](around:${radiusMeters},${center.latitude},${center.longitude});` +
    `nwr["craft"="pet_grooming"](around:${radiusMeters},${center.latitude},${center.longitude});` +
    `nwr["name"~"klinik hewan|dokter hewan|petshop|pet shop|grooming",i](around:${radiusMeters},${center.latitude},${center.longitude}););out center tags;`
  const errors = []
  for (const endpoint of [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ]) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal,
      })
      if (!response.ok) throw new Error(`Overpass merespons HTTP ${response.status}.`)
      const payload = await response.json()
      if (!Array.isArray(payload.elements)) {
        throw new Error('Overpass mengembalikan format data yang tidak valid.')
      }
      return payload.elements
    } catch (error) {
      if (signal?.aborted) throw error
      errors.push(error instanceof Error ? error.message : 'Overpass tidak tersedia.')
    }
  }
  throw new Error(errors.join(' '))
}

async function fetchDirectPetPlaces(center, radiusKm, areaName, signal) {
  const queries = ['klinik hewan', 'petshop', 'grooming'].map((term) =>
    areaName ? `${term} ${areaName}` : term,
  )
  const outcomes = await Promise.allSettled([
    fetchDirectOverpass(center, radiusKm, signal),
    ...queries.map(async (query) => {
      const url = new URL('https://photon.komoot.io/api/')
      url.searchParams.set('q', query)
      url.searchParams.set('limit', '20')
      url.searchParams.set('lat', String(center.latitude))
      url.searchParams.set('lon', String(center.longitude))
      url.searchParams.set('location_bias_scale', '0.3')
      const response = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal,
      })
      if (!response.ok) throw new Error(`Photon merespons HTTP ${response.status}.`)
      const payload = await response.json()
      if (!Array.isArray(payload.features)) {
        throw new Error('Photon mengembalikan format data yang tidak valid.')
      }
      return payload.features
    }),
  ])
  const errors = []
  const elements = []
  for (const outcome of outcomes) {
    if (outcome.status === 'rejected') {
      if (signal?.aborted) throw outcome.reason
      errors.push(outcome.reason instanceof Error ? outcome.reason.message : 'Sumber peta tidak tersedia.')
      continue
    }
    if (Array.isArray(outcome.value)) {
      if (outcome.value.length && outcome.value[0]?.geometry) {
        elements.push(
          ...outcome.value
            .map((feature) => mapPhotonFeature(feature, center, radiusKm))
            .filter(Boolean),
        )
      } else {
        elements.push(...outcome.value)
      }
    }
  }
  if (errors.length === outcomes.length) throw new Error(errors.join(' '))
  return { elements, warnings: errors }
}

export async function requestPlacesProxy(payload, signal) {
  const controller = new AbortController()
  let timedOut = false
  const abortRequest = () => controller.abort(signal?.reason)
  if (signal?.aborted) abortRequest()
  else signal?.addEventListener('abort', abortRequest, { once: true })
  const timeoutId = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, 35000)
  try {
    const { data, error } = await database().functions.invoke('places-proxy', {
      body: payload,
      signal: controller.signal,
    })
    if (signal?.aborted) throw error ?? new DOMException('Pencarian dibatalkan.', 'AbortError')
    if (timedOut) {
      throw new Error('Pencarian lokasi memerlukan waktu lebih lama. Coba lagi sebentar.')
    }
    if (error) {
      const status = error.context?.status
      if (status === 429) {
        throw new Error('Pencarian sedang dibatasi sementara. Tunggu sebentar lalu coba lagi.')
      }
      if (status === 504) {
        throw new Error('Pencarian lokasi memerlukan waktu lebih lama. Coba lagi sebentar.')
      }
      throw new Error(error.message || 'Layanan pencarian Klinik sedang tidak tersedia.')
    }
    if (!data || data.error) {
      throw new Error(data?.error || 'Layanan pencarian Klinik tidak mengembalikan data.')
    }
    return data
  } catch (error) {
    if (signal?.aborted) throw error
    if (timedOut) {
      throw new Error('Pencarian lokasi memerlukan waktu lebih lama. Coba lagi sebentar.')
    }
    throw error
  } finally {
    clearTimeout(timeoutId)
    signal?.removeEventListener('abort', abortRequest)
  }
}

export async function searchPlaceSuggestions(query, signal) {
  const normalizedQuery = String(query ?? '').trim()
  if (normalizedQuery.length < 3) return []
  const data = await requestPlacesProxy(
    { action: 'autocomplete', query: normalizedQuery },
    signal,
  )
  if (!Array.isArray(data.suggestions)) {
    throw new Error('Layanan saran lokasi tidak mengembalikan daftar yang valid.')
  }
  return data.suggestions.filter((suggestion) =>
    isIndonesiaCoordinate(suggestion?.latitude, suggestion?.longitude),
  )
}

export async function geocodePlace(query, signal, bias = null) {
  const normalizedQuery = String(query ?? '').trim()
  if (normalizedQuery.length < 2) {
    throw new Error('Masukkan setidaknya 2 karakter untuk mencari lokasi.')
  }
  let proxyError
  try {
    const data = await requestPlacesProxy(
      { action: 'geocode', query: normalizedQuery },
      signal,
    )
    if (data.location) {
      if (!isIndonesiaCoordinate(data.location.latitude, data.location.longitude)) {
        throw new Error('Koordinat lokasi tidak valid atau berada di luar Indonesia.')
      }
      return {
        ...data.location,
        latitude: Number(data.location.latitude),
        longitude: Number(data.location.longitude),
      }
    }
    proxyError = new Error('Lokasi tidak ditemukan di Indonesia.')
  } catch (error) {
    if (signal?.aborted) throw error
    proxyError = error instanceof Error ? error : new Error('Proxy geocoding tidak tersedia.')
  }

  const photonUrl = new URL('https://photon.komoot.io/api/')
  photonUrl.searchParams.set('q', normalizedQuery)
  photonUrl.searchParams.set('limit', '10')
  photonUrl.searchParams.set('bbox', '94.5,-11.5,141.5,6.5')
  if (bias && isIndonesiaCoordinate(bias.latitude, bias.longitude)) {
    photonUrl.searchParams.set('lat', String(bias.latitude))
    photonUrl.searchParams.set('lon', String(bias.longitude))
    photonUrl.searchParams.set('location_bias_scale', '0.3')
  }
  try {
    const response = await fetch(photonUrl, {
      headers: { Accept: 'application/json' },
      signal,
    })
    if (!response.ok) throw new Error(`Photon merespons HTTP ${response.status}.`)
    const payload = await response.json()
    if (!Array.isArray(payload.features)) {
      throw new Error('Photon mengembalikan format geocoding yang tidak valid.')
    }
    const feature = payload.features.find((candidate) => {
      const [longitude, latitude] = candidate?.geometry?.coordinates ?? []
      return isIndonesiaCoordinate(latitude, longitude)
    })
    if (!feature) throw new Error('Photon tidak menemukan lokasi tersebut di Indonesia.')
    const properties = feature.properties ?? {}
    const [longitude, latitude] = feature.geometry.coordinates
    const cityName = String(
      properties.city ??
        properties.town ??
        properties.municipality ??
        properties.county ??
        properties.locality ??
        properties.name ??
        normalizedQuery,
    )
    return {
      id: `${properties.osm_type ?? 'photon'}/${properties.osm_id ?? `${latitude}/${longitude}`}`,
      label: [
        properties.name,
        properties.housenumber && properties.street
          ? `${properties.housenumber} ${properties.street}`
          : properties.street,
        properties.district ?? properties.suburb,
        properties.city ?? properties.locality,
        properties.state,
      ]
        .filter((part) => typeof part === 'string' && part.trim())
        .join(', ') || normalizedQuery,
      cityName: cityName.replace(/^(Kota|Kabupaten)\s+/i, '').split(',')[0].trim(),
      latitude: Number(latitude),
      longitude: Number(longitude),
    }
  } catch (error) {
    if (signal?.aborted) throw error
    const photonError = error instanceof Error ? error.message : 'Photon tidak tersedia.'
    throw new Error(`${proxyError.message} ${photonError}`)
  }
}

export async function reverseGeocodePlace(latitude, longitude, signal) {
  const lat = Number(latitude)
  const lon = Number(longitude)
  if (!isIndonesiaCoordinate(lat, lon)) {
    throw new Error('Titik lokasi harus berada di wilayah Indonesia.')
  }
  const photonUrl = new URL('https://photon.komoot.io/reverse')
  photonUrl.searchParams.set('lat', String(lat))
  photonUrl.searchParams.set('lon', String(lon))
  const [nominatimResult, photonResult] = await Promise.allSettled([
    requestPlacesProxy(
      { action: 'reverse', latitude: lat, longitude: lon, zoom: 14 },
      signal,
    ),
    fetch(photonUrl, { headers: { Accept: 'application/json' }, signal }).then((response) => {
      if (!response.ok) throw new Error(`Photon merespons HTTP ${response.status}.`)
      return response.json()
    }),
  ])
  if (signal?.aborted) throw new DOMException('Pencarian dibatalkan.', 'AbortError')
  if (nominatimResult.status === 'rejected' && photonResult.status === 'rejected') {
    throw new Error('Nominatim dan Photon tidak dapat menemukan nama area lokasi.')
  }
  if (nominatimResult.status === 'rejected') {
    console.warn('Reverse geocoding Nominatim tidak tersedia.', nominatimResult.reason)
  }
  if (photonResult.status === 'rejected') {
    console.warn('Reverse geocoding Photon tidak tersedia.', photonResult.reason)
  }
  const result = nominatimResult.status === 'fulfilled' ? nominatimResult.value.result : null
  const photonFeature =
    photonResult.status === 'fulfilled' ? photonResult.value.features?.[0] : null
  const photonProperties = photonFeature?.properties ?? {}
  const address = result?.address ?? {}
  const cityName =
    address.city ||
    address.town ||
    address.municipality ||
    address.city_district ||
    address.district ||
    address.village ||
    address.county ||
    address.suburb ||
    address.state ||
    photonProperties.city ||
    photonProperties.town ||
    photonProperties.municipality ||
    photonProperties.district ||
    photonProperties.suburb ||
    photonProperties.locality ||
    ''
  return {
    label: String(
      result?.display_name ??
        photonProperties.name ??
        [photonProperties.street, photonProperties.city, photonProperties.state]
          .filter(Boolean)
          .join(', ') ??
        '',
    ).trim(),
    cityName: String(cityName).trim(),
  }
}

export async function searchNearbyPetPlaces(
  { lat, lon, queryText = '' },
  signal,
  onLocation,
) {
  const timedRequest = createTimedSignal(signal)
  const requestSignal = timedRequest.signal
  try {
    let location
    const locationWarnings = []
    const query = String(queryText ?? '').trim()
    if (query) {
      try {
        location = await geocodePlace(query, requestSignal, {
          latitude: Number(lat),
          longitude: Number(lon),
        })
      } catch (error) {
        if (requestSignal.aborted) throw error
        location = fallbackLocationForQuery(query, lat, lon)
        if (!location) {
          if (error instanceof Error) error.stage = 'geocode'
          throw error
        }
        locationWarnings.push(
          'Geocoding tidak tersedia; lokasi cadangan area digunakan. Periksa pin sebelum berangkat.',
        )
      }
    } else {
      const latitude = Number(lat)
      const longitude = Number(lon)
      if (!isIndonesiaCoordinate(latitude, longitude)) {
        throw new Error('Titik pencarian harus berada di wilayah Indonesia.')
      }
      location = { latitude, longitude }
      try {
        location = {
          ...location,
          ...(await reverseGeocodePlace(latitude, longitude, requestSignal)),
        }
      } catch (error) {
        if (requestSignal.aborted) throw error
        console.warn('Nama area lokasi GPS tidak tersedia; pencarian memakai koordinat.', error)
      }
    }

    onLocation?.(location)
    if (requestSignal.aborted) throw requestSignal.reason
    try {
      const result = await fetchPetPlaces({
        latitude: location.latitude,
        longitude: location.longitude,
        radiusKm: 10,
        cityName: location.cityName || query,
      }, requestSignal)
      return {
        ...result,
        location,
        warnings: [...locationWarnings, ...(result.warnings ?? [])],
      }
    } catch (error) {
      if (error instanceof Error) {
        error.location = location
        error.stage = 'places'
      }
      throw error
    }
  } finally {
    timedRequest.cleanup()
  }
}

export async function fetchPetPlaces(
  { latitude, longitude, radiusKm = 10, cityName = '' },
  signal,
) {
  const lat = Number(latitude)
  const lon = Number(longitude)
  const radius = Number(radiusKm)
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -11.5 ||
    lat > 6.5 ||
    lon < 94.5 ||
    lon > 141.5
  ) {
    throw new Error('Titik pencarian harus berada di wilayah Indonesia.')
  }
  if (!Number.isFinite(radius) || radius <= 0 || radius > 10) {
    throw new Error('Jarak pencarian Klinik harus antara 0 dan 10 km.')
  }

  const center = { latitude: lat, longitude: lon }
  const areaName = String(cityName ?? '').trim()
  const [osmResult, directoryResult] = await Promise.allSettled([
    (async () => {
      let proxyError
      try {
        const data = await requestPlacesProxy(
          {
            action: 'places',
            latitude: lat,
            longitude: lon,
            radiusKm: radius,
            cityName: areaName,
          },
          signal,
        )
        if (!Array.isArray(data.elements)) {
          throw new Error('Layanan pencarian Klinik tidak mengembalikan daftar tempat yang valid.')
        }
        if (data.elements.length) return data
        proxyError = data.cached
          ? 'Cache peta tersimpan tanpa hasil; sumber peta langsung dicoba.'
          : 'Proxy peta tidak menemukan hasil; sumber peta langsung dicoba.'
      } catch (error) {
        if (signal?.aborted) throw error
        proxyError = error instanceof Error ? error.message : 'Proxy peta tidak tersedia.'
      }

      try {
        const direct = await fetchDirectPetPlaces(center, radius, areaName, signal)
        return {
          elements: direct.elements,
          cached: false,
          directFallback: true,
          warnings: [proxyError, ...direct.warnings],
        }
      } catch (error) {
        if (signal?.aborted) throw error
        throw new Error(
          `${proxyError} ${error instanceof Error ? error.message : 'Sumber peta langsung tidak tersedia.'}`,
        )
      }
    })(),
    fetchPetDirectoryByCity(areaName, lat, lon, signal),
  ])
  if (signal?.aborted) throw new DOMException('Pencarian dibatalkan.', 'AbortError')

  const sourceErrors = []
  const failedSources = []
  let osmElements = []
  if (osmResult.status === 'fulfilled') {
    osmElements = osmResult.value.elements
    sourceErrors.push(...(osmResult.value.warnings ?? []))
  } else {
    failedSources.push(
      osmResult.reason instanceof Error
        ? `OpenStreetMap: ${osmResult.reason.message}`
        : 'OpenStreetMap tidak tersedia.',
    )
  }

  let directoryElements = []
  if (directoryResult.status === 'fulfilled') {
    directoryElements = directoryResult.value
      .map((place) => mapDirectoryPlace(place, center, radius))
      .filter(Boolean)
  } else {
    failedSources.push(
      directoryResult.reason instanceof Error
        ? `Gemini Search: ${directoryResult.reason.message}`
        : 'Gemini Search tidak tersedia.',
    )
  }
  sourceErrors.push(...failedSources)

  const uniqueElements = []
  const knownIds = new Set()
  const localElements = FALLBACK_PET_PLACES.map((place) => mapFallbackPetPlace(place, center))
  for (const element of [...osmElements, ...directoryElements, ...localElements]) {
    const latitude = Number(element.lat ?? element.center?.lat)
    const longitude = Number(element.lon ?? element.center?.lon)
    if (!isIndonesiaCoordinate(latitude, longitude)) continue
    const distance = distanceKm(center, { latitude, longitude })
    if (distance > radius) continue
    const name = String(element.tags?.name ?? '').trim().toLocaleLowerCase('id-ID')
    const id = `${element.type}/${element.id}`
    if (knownIds.has(id)) continue
    knownIds.add(id)
    const duplicate = name && uniqueElements.some((existing) => {
      const existingName = String(existing.tags?.name ?? '').trim().toLocaleLowerCase('id-ID')
      return (
        name === existingName &&
        distanceKm(
          { latitude, longitude },
          {
            latitude: Number(existing.lat ?? existing.center?.lat),
            longitude: Number(existing.lon ?? existing.center?.lon),
          },
        ) <= 0.2
      )
    })
    if (duplicate) continue
    uniqueElements.push({ ...element, distanceKm: distance })
  }
  uniqueElements.sort((a, b) => a.distanceKm - b.distanceKm)

  const onlinePlaceCount = uniqueElements.filter((element) => element.source !== 'fallback').length
  const fallbackUsed = onlinePlaceCount === 0
  if (fallbackUsed) {
    sourceErrors.push(
      `API tidak menemukan tempat dalam radius ${radius} km. Menampilkan direktori cadangan OpenStreetMap snapshot ${FALLBACK_DIRECTORY_SNAPSHOT}; status operasional belum terverifikasi.`,
    )
  }
  uniqueElements.sort((a, b) => a.distanceKm - b.distanceKm)
  if (sourceErrors.length) {
    console.warn('Sebagian sumber pencarian Klinik tidak tersedia.', sourceErrors)
  }
  return {
    elements: uniqueElements.slice(0, 12),
    cached: osmResult.status === 'fulfilled' && Boolean(osmResult.value.cached),
    warnings: sourceErrors,
    sources: {
      overpassAndPhoton: osmResult.status === 'fulfilled',
      geminiSearch: directoryResult.status === 'fulfilled',
      fallback: fallbackUsed,
    },
  }
}

export async function loadFavoritePlaces() {
  const { data, error } = await database()
    .from('favorite_places')
    .select('osm_id,name,category,lat,lng,created_at')
    .order('created_at', { ascending: false })
  if (error) throw new Error(error.message)
  return data
}

export async function saveFavoritePlace(place) {
  const { data: sessionData, error: sessionError } = await database().auth.getSession()
  if (sessionError) throw new Error(sessionError.message)
  const userId = sessionData.session?.user.id
  if (!userId) throw new Error('Masuk ke akun KucingKu untuk menyimpan tempat.')

  const { error } = await database().from('favorite_places').upsert(
    {
      user_id: userId,
      osm_id: place.id,
      name: place.name,
      category: place.category,
      lat: place.latitude,
      lng: place.longitude,
    },
    { onConflict: 'user_id,osm_id' },
  )
  if (error) throw new Error(error.message)
}

export async function removeFavoritePlace(osmId) {
  const { data: sessionData, error: sessionError } = await database().auth.getSession()
  if (sessionError) throw new Error(sessionError.message)
  const userId = sessionData.session?.user.id
  if (!userId) throw new Error('Masuk ke akun KucingKu untuk mengelola tempat tersimpan.')

  const { error } = await database()
    .from('favorite_places')
    .delete()
    .eq('user_id', userId)
    .eq('osm_id', osmId)
  if (error) throw new Error(error.message)
}

export async function loadPlaceReviews(osmId) {
  const { data, error } = await database()
    .from('place_reviews')
    .select('id,user_id,rating,comment,created_at')
    .eq('osm_id', osmId)
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) throw new Error(error.message)
  return data
}

export async function addPlaceReview(osmId, rating, comment) {
  const { data: sessionData, error: sessionError } = await database().auth.getSession()
  if (sessionError) throw new Error(sessionError.message)
  const userId = sessionData.session?.user.id
  if (!userId) throw new Error('Masuk ke akun KucingKu untuk menulis ulasan.')

  const { error } = await database().from('place_reviews').insert({
    user_id: userId,
    osm_id: osmId,
    rating,
    comment,
  })
  if (error) throw new Error(error.message)
}
