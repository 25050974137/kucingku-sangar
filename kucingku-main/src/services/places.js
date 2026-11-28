import { supabase } from './supabase'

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
  const data = await requestPlacesProxy(
    { action: 'reverse', latitude: lat, longitude: lon, zoom: 14 },
    signal,
  )
  const result = data.result
  const address = result?.address ?? {}
  const cityName =
    address.city ||
    address.town ||
    address.municipality ||
    address.village ||
    address.county ||
    address.suburb ||
    address.state ||
    ''
  return {
    label: String(result?.display_name ?? '').trim(),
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

  const data = await requestPlacesProxy(
    {
      action: 'places',
      latitude: lat,
      longitude: lon,
      radiusKm: radius,
      cityName: String(cityName ?? '').trim(),
    },
    signal,
  )
  if (!Array.isArray(data.elements)) {
    throw new Error('Layanan pencarian Klinik tidak mengembalikan daftar tempat yang valid.')
  }
  return data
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
