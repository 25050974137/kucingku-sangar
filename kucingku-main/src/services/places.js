import { supabase } from './supabase'
import { fetchPetDirectoryByCity } from './gemini'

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

export async function geocodePlace(query, signal) {
  const normalizedQuery = String(query ?? '').trim()
  if (normalizedQuery.length < 2) {
    throw new Error('Masukkan setidaknya 2 karakter untuk mencari lokasi.')
  }
  const data = await requestPlacesProxy(
    { action: 'geocode', query: normalizedQuery },
    signal,
  )
  if (!data.location) throw new Error('Lokasi tidak ditemukan di Indonesia.')
  if (!isIndonesiaCoordinate(data.location.latitude, data.location.longitude)) {
    throw new Error('Koordinat lokasi tidak valid atau berada di luar Indonesia.')
  }
  return {
    ...data.location,
    latitude: Number(data.location.latitude),
    longitude: Number(data.location.longitude),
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
  photonUrl.searchParams.set('lang', 'id')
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
    requestPlacesProxy(
      {
        action: 'places',
        latitude: lat,
        longitude: lon,
        radiusKm: radius,
        cityName: areaName,
      },
      signal,
    ),
    fetchPetDirectoryByCity(areaName, lat, lon, signal),
  ])
  if (signal?.aborted) throw new DOMException('Pencarian dibatalkan.', 'AbortError')

  const sourceErrors = []
  let osmElements = []
  if (osmResult.status === 'fulfilled') {
    if (!Array.isArray(osmResult.value.elements)) {
      sourceErrors.push('OpenStreetMap mengembalikan daftar tempat yang tidak valid.')
    } else {
      osmElements = osmResult.value.elements
    }
  } else {
    sourceErrors.push(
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
    sourceErrors.push(
      directoryResult.reason instanceof Error
        ? `Gemini Search: ${directoryResult.reason.message}`
        : 'Gemini Search tidak tersedia.',
    )
  }
  if (sourceErrors.length === 2) {
    throw new Error(sourceErrors.join(' '))
  }

  const uniqueElements = []
  const knownIds = new Set()
  for (const element of [...osmElements, ...directoryElements]) {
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
