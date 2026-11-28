import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import { LOCAL_PET_PLACES, searchNearbyPetPlaces } from '../services/places'

const FALLBACK_LOCATION = { lat: -7.4722, lon: 112.4336, accuracy: null }
const CATEGORIES = ['Semua', 'Klinik Hewan', 'Petshop', 'Grooming']
const GPS_CURRENT_OPTIONS = { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
const GPS_WATCH_OPTIONS = { enableHighAccuracy: false, maximumAge: 30000, timeout: 15000 }
const noop = () => {}
const LAST_COORDS_KEY = 'kucingku_last_coords'
const PLACE_MARKER_ICONS = {
  'Klinik Hewan': {
    className: 'clinic',
    svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 3h4v7h7v4h-7v7h-4v-7H3v-4h7z" fill="currentColor"/></svg>',
  },
  Petshop: {
    className: 'petshop',
    svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14l1 13H4L5 8Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 8V6a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="9" cy="13" r="1" fill="currentColor"/><circle cx="12" cy="11.5" r="1" fill="currentColor"/><circle cx="15" cy="13" r="1" fill="currentColor"/><path d="M9.5 16.3c0-1.1 1.1-2 2.5-2s2.5.9 2.5 2c0 .8-.7 1.2-1.4 1.2h-2.2c-.7 0-1.4-.4-1.4-1.2Z" fill="currentColor"/></svg>',
  },
  Grooming: {
    className: 'grooming',
    svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="7" r="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="6" cy="17" r="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m8.2 8.2 11.3 11.3M8.2 15.8 19.5 4.5M13 11l-2 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  },
}

function isValidLocation(location) {
  const lat = Number(location?.lat)
  const lon = Number(location?.lon)
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
}

function readLastCoordinates() {
  if (typeof window === 'undefined') return null
  try {
    const saved = JSON.parse(window.localStorage.getItem(LAST_COORDS_KEY) ?? 'null')
    if (!isValidLocation(saved)) return null
    const accuracy = Number(saved.accuracy)
    return {
      lat: Number(saved.lat),
      lon: Number(saved.lon),
      accuracy: Number.isFinite(accuracy) ? accuracy : null,
    }
  } catch (error) {
    console.warn('Koordinat GPS terakhir tidak dapat dibaca.', error)
    return null
  }
}

function saveLastCoordinates(location) {
  try {
    window.localStorage.setItem(LAST_COORDS_KEY, JSON.stringify(location))
  } catch (error) {
    console.warn('Koordinat GPS terakhir tidak dapat disimpan.', error)
  }
}

function distanceKm(first, second) {
  const radians = (degrees) => (degrees * Math.PI) / 180
  const latitudeDelta = radians(second.lat - first.lat)
  const longitudeDelta = radians(second.lon - first.lon)
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(first.lat)) *
      Math.cos(radians(second.lat)) *
      Math.sin(longitudeDelta / 2) ** 2
  return 6371 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine))
}

function categoryFor(place) {
  const explicit = String(place.tags?.category ?? place.category ?? '')
  if (explicit === 'Pet shop' || explicit === 'Petshop') return 'Petshop'
  if (explicit === 'Grooming') return 'Grooming'
  if (
    place.tags?.shop === 'pet_grooming' ||
    place.tags?.craft === 'pet_grooming' ||
    /grooming|salon hewan/i.test(place.tags?.name ?? place.name ?? '')
  ) return 'Grooming'
  if (
    place.tags?.shop === 'pet' ||
    place.tags?.shop === 'pet_food' ||
    /pet\s*shop|petshop|pet\s*store/i.test(place.tags?.name ?? place.name ?? '')
  ) return 'Petshop'
  return 'Klinik Hewan'
}

function toPlace(element, center) {
  const lat = Number(element.lat ?? element.center?.lat ?? element.latitude)
  const lon = Number(element.lon ?? element.center?.lon ?? element.longitude)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const tags = element.tags ?? {}
  const name = String(tags.name ?? element.name ?? '').trim()
  if (!name) return null
  const address = String(
    tags['addr:full'] ||
    element.address ||
    [tags['addr:housenumber'], tags['addr:street'], tags['addr:suburb'], tags['addr:city']]
      .filter(Boolean)
      .join(', ') ||
    'Alamat tidak tersedia',
  )
  return {
    id: `${element.type ?? 'place'}/${element.id ?? `${lat}/${lon}`}`,
    name,
    category: categoryFor({ ...element, tags }),
    address,
    lat,
    lon,
    distanceKm: distanceKm(center, { lat, lon }),
  }
}

function localPlacesFor(center) {
  return LOCAL_PET_PLACES.map((place) => {
    const lat = Number(place.latitude)
    const lon = Number(place.longitude)
    return {
      id: `local/${place.osmType}/${place.osmId}`,
      name: place.name,
      category: place.category,
      address: place.address,
      lat,
      lon,
      distanceKm: distanceKm(center, { lat, lon }),
    }
  })
    .filter(
      (place) =>
        Number.isFinite(place.lat) &&
        Number.isFinite(place.lon) &&
        place.distanceKm <= 10,
    )
    .sort((first, second) => first.distanceKm - second.distanceKm)
    .slice(0, 12)
}

function popupContent(place, onRoute) {
  const content = document.createElement('div')
  const name = document.createElement('strong')
  name.textContent = place.name
  const category = document.createElement('div')
  category.textContent = `${place.category} · ${place.distanceKm.toFixed(1)} km`
  const address = document.createElement('div')
  address.textContent = place.address
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'clinic-tab-popup-route'
  button.textContent = 'Rute'
  button.addEventListener('click', onRoute)
  content.append(name, category, address, button)
  return content
}

export default function KlinikMapTab({ onPermissionChange = noop }) {
  const [initialLocation] = useState(() => readLastCoordinates() ?? FALLBACK_LOCATION)
  const mapElementRef = useRef(null)
  const mapRef = useRef(null)
  const markerLayerRef = useRef(null)
  const routeLayerRef = useRef(null)
  const routeRequestRef = useRef(0)
  const requestRef = useRef(null)
  const watchIdRef = useRef(null)
  const fallbackTimerRef = useRef(null)
  const gpsGenerationRef = useRef(0)
  const hasRealGpsRef = useRef(false)
  const lastGpsSearchRef = useRef(null)
  const lastLoadedQueryRef = useRef('')
  const userLocationRef = useRef(initialLocation)
  const searchTextRef = useRef('')
  const [userLocation, setUserLocation] = useState(initialLocation)
  const [activeCenter, setActiveCenter] = useState(initialLocation)
  const [searchText, setSearchText] = useState('')
  const [places, setPlaces] = useState([])
  const [category, setCategory] = useState('Semua')
  const [sourceLabel, setSourceLabel] = useState('Memuat tempat')
  const [loading, setLoading] = useState(true)
  const [locationWarning, setLocationWarning] = useState('')
  const [searchError, setSearchError] = useState('')
  const [route, setRoute] = useState(null)

  useEffect(() => {
    userLocationRef.current = userLocation
    searchTextRef.current = searchText
  }, [userLocation, searchText])

  const loadPlaces = useCallback(async (center, queryText = '') => {
    requestRef.current?.abort()
    const controller = new AbortController()
    requestRef.current = controller
    lastLoadedQueryRef.current = queryText
    setLoading(true)
    setSearchError('')
    setActiveCenter(center)
    setPlaces(localPlacesFor(center))
    setSourceLabel('Data lokal')

    const timeoutSignal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(12000)
        : null
    let timeoutId
    let timeoutHandler
    try {
      const request = searchNearbyPetPlaces(
        { lat: center.lat, lon: center.lon, queryText },
        controller.signal,
        (location) => {
          if (controller.signal.aborted) return
          const target = {
            lat: Number(location.latitude),
            lon: Number(location.longitude),
            accuracy: center.accuracy ?? null,
          }
          if (!Number.isFinite(target.lat) || !Number.isFinite(target.lon)) return
          setActiveCenter(target)
          setPlaces(localPlacesFor(target))
          setSourceLabel('Data lokal')
        },
      )
      const timeout = new Promise((resolve, reject) => {
        const expire = () => {
          const error =
            timeoutSignal?.reason ??
            new DOMException('Pencarian tempat melewati batas waktu.', 'TimeoutError')
          controller.abort(error)
          reject(error)
        }
        if (timeoutSignal) {
          timeoutHandler = expire
          if (timeoutSignal.aborted) expire()
          else timeoutSignal.addEventListener('abort', expire, { once: true })
        } else {
          timeoutId = window.setTimeout(expire, 12000)
        }
      })
      const result = await Promise.race([request, timeout])
      if (controller.signal.aborted) return
      const location = result.location
        ? {
            lat: Number(result.location.latitude),
            lon: Number(result.location.longitude),
            accuracy: center.accuracy ?? null,
          }
        : center
      if (Number.isFinite(location.lat) && Number.isFinite(location.lon)) {
        setActiveCenter(location)
        if (!queryText) lastGpsSearchRef.current = center
      }
      const searchCenter = {
        lat: Number(location.lat),
        lon: Number(location.lon),
      }
      const mapped = (result.elements ?? [])
        .map((element) => toPlace(element, searchCenter))
        .filter(Boolean)
        .sort((first, second) => first.distanceKm - second.distanceKm)
      setPlaces(mapped.length ? mapped : localPlacesFor(searchCenter))
      setSourceLabel(
        mapped.length && !result.sources?.fallback
          ? 'Overpass, Photon & Gemini'
          : 'Data cadangan lokal',
      )
    } catch (error) {
      if (controller.signal.aborted && requestRef.current !== controller) return
      if (error?.name === 'TimeoutError') {
        setSourceLabel('Data lokal · sumber online melewati batas waktu')
        return
      }
      if (controller.signal.aborted || error?.name === 'AbortError') {
        setSourceLabel('Data lokal · sumber online dibatalkan')
        return
      }
      console.error('Pencarian tempat Klinik tidak dapat diselesaikan.', error)
      setSearchError('Tempat belum dapat dimuat. Periksa koneksi lalu coba lagi.')
      setPlaces(localPlacesFor(center))
      setSourceLabel('Data cadangan lokal')
    } finally {
      window.clearTimeout(timeoutId)
      if (timeoutSignal && timeoutHandler) {
        timeoutSignal.removeEventListener('abort', timeoutHandler)
      }
      if (requestRef.current === controller) {
        requestRef.current = null
        setLoading(false)
      }
    }
  }, [])

  const startGpsTracking = useCallback(() => {
    if (initialLocation !== FALLBACK_LOCATION) hasRealGpsRef.current = true
    const generation = gpsGenerationRef.current + 1
    gpsGenerationRef.current = generation
    window.clearTimeout(fallbackTimerRef.current)
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current)
      watchIdRef.current = null
    }

    let hasGpsFix = false
    let fallbackApplied = false
    let permissionReported = false
    let active = true
    const isCurrent = () => active && gpsGenerationRef.current === generation
    const adoptSavedLocation = () => {
      const saved = readLastCoordinates()
      if (saved) {
        hasRealGpsRef.current = true
        if (!hasGpsFix) {
          userLocationRef.current = saved
          setUserLocation(saved)
          if (!searchTextRef.current.trim()) setActiveCenter(saved)
        }
        setLocationWarning('')
        return true
      }
      return hasRealGpsRef.current
    }
    const applyFallbackLocation = (message) => {
      if (!isCurrent() || hasGpsFix) return
      if (adoptSavedLocation()) return
      setLocationWarning(message)
      if (fallbackApplied) return
      fallbackApplied = true
      window.clearTimeout(fallbackTimerRef.current)
      userLocationRef.current = FALLBACK_LOCATION
      setUserLocation(FALLBACK_LOCATION)
      if (!searchTextRef.current.trim()) setActiveCenter(FALLBACK_LOCATION)
      void loadPlaces(FALLBACK_LOCATION, searchTextRef.current.trim())
    }
    const receivePosition = (position) => {
      if (!isCurrent()) return
      const nextLocation = {
        lat: position.coords.latitude,
        lon: position.coords.longitude,
        accuracy: position.coords.accuracy,
      }
      if (!isValidLocation(nextLocation)) return
      hasGpsFix = true
      hasRealGpsRef.current = true
      saveLastCoordinates(nextLocation)
      window.clearTimeout(fallbackTimerRef.current)
      userLocationRef.current = nextLocation
      setUserLocation(nextLocation)
      if (!searchTextRef.current.trim()) setActiveCenter(nextLocation)
      setLocationWarning('')
      if (!permissionReported) {
        permissionReported = true
        onPermissionChange(true)
      }
    }
    const handlePositionError = (error) => {
      if (!isCurrent()) return
      if (adoptSavedLocation()) {
        if (error.code === 1 && !permissionReported) {
          permissionReported = true
          onPermissionChange(false)
        }
        return
      }
      if (error.code === 1) {
        if (!permissionReported) {
          permissionReported = true
          onPermissionChange(false)
        }
        applyFallbackLocation('Izin GPS browser perlu diaktifkan. Lokasi Mojokerto digunakan sementara.')
      } else if (!hasGpsFix && !fallbackApplied) {
        applyFallbackLocation('GPS tidak merespons. Lokasi Mojokerto digunakan sementara.')
      }
    }

    if (!navigator.geolocation) {
      applyFallbackLocation('GPS browser tidak tersedia. Lokasi Mojokerto digunakan sementara.')
      return () => {
        active = false
      }
    }

    fallbackTimerRef.current = window.setTimeout(() => {
      applyFallbackLocation('GPS belum merespons. Lokasi Mojokerto digunakan sementara.')
    }, 4000)

    try {
      navigator.geolocation.getCurrentPosition(
        receivePosition,
        handlePositionError,
        GPS_CURRENT_OPTIONS,
      )
      watchIdRef.current = navigator.geolocation.watchPosition(
        receivePosition,
        handlePositionError,
        GPS_WATCH_OPTIONS,
      )
    } catch (error) {
      console.error('Pelacakan GPS Klinik tidak dapat dimulai.', error)
      applyFallbackLocation('GPS browser tidak tersedia. Lokasi Mojokerto digunakan sementara.')
    }

    return () => {
      active = false
      window.clearTimeout(fallbackTimerRef.current)
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current)
        watchIdRef.current = null
      }
    }
  }, [initialLocation, loadPlaces, onPermissionChange])

  useEffect(() => {
    const stopTracking = startGpsTracking()
    return () => {
      stopTracking?.()
      gpsGenerationRef.current += 1
      requestRef.current?.abort()
    }
  }, [startGpsTracking])

  useEffect(() => {
    if (searchText.trim()) return
    const returningFromSearch = Boolean(lastLoadedQueryRef.current)
    if (returningFromSearch) {
      lastLoadedQueryRef.current = ''
      lastGpsSearchRef.current = null
    }
    const lastSearch = lastGpsSearchRef.current
    if (
      !returningFromSearch &&
      lastSearch &&
      distanceKm(
        { lat: lastSearch.lat, lon: lastSearch.lon },
        { lat: userLocation.lat, lon: userLocation.lon },
      ) < 1
    ) return
    void loadPlaces(userLocation)
  }, [userLocation, searchText, loadPlaces])

  useEffect(() => {
    if (!searchText.trim()) return undefined
    const timer = window.setTimeout(() => {
      void loadPlaces(userLocationRef.current, searchText.trim())
    }, 500)
    return () => window.clearTimeout(timer)
  }, [searchText, loadPlaces])

  useEffect(() => {
    const element = mapElementRef.current
    if (!element) return undefined
    const map = L.map(element, { zoomControl: false, attributionControl: true })
      .setView([FALLBACK_LOCATION.lat, FALLBACK_LOCATION.lon], 13)
    L.tileLayer(
      import.meta.env.VITE_MAP_TILE_URL ||
        'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' },
    ).addTo(map)
    markerLayerRef.current = L.layerGroup().addTo(map)
    mapRef.current = map
    window.requestAnimationFrame(() => map.invalidateSize({ pan: false }))
    return () => {
      routeLayerRef.current?.remove()
      markerLayerRef.current?.clearLayers()
      map.remove()
      markerLayerRef.current = null
      mapRef.current = null
      routeLayerRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!mapRef.current || !Number.isFinite(activeCenter.lat) || !Number.isFinite(activeCenter.lon)) {
      return
    }
    mapRef.current.setView([activeCenter.lat, activeCenter.lon], 13, { animate: false })
  }, [activeCenter])

  const visiblePlaces = useMemo(
    () =>
      places
        .map((place) => ({
          ...place,
          distanceKm: distanceKm(
            { lat: activeCenter.lat, lon: activeCenter.lon },
            { lat: place.lat, lon: place.lon },
          ),
        }))
        .filter(
          (place) =>
            place.distanceKm <= 10 &&
            (category === 'Semua' || place.category === category),
        )
        .sort((first, second) => first.distanceKm - second.distanceKm),
    [places, category, activeCenter],
  )

  const drawRoute = useCallback(async (place) => {
    const origin = userLocation ?? activeCenter
    const requestId = routeRequestRef.current + 1
    routeRequestRef.current = requestId
    mapElementRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    routeLayerRef.current?.remove()
    routeLayerRef.current = null

    const directDistanceKm = distanceKm(origin, { lat: place.lat, lon: place.lon })
    const directLine = [
      [origin.lat, origin.lon],
      [place.lat, place.lon],
    ]
    setRoute({
      placeName: place.name,
      coordinates: directLine,
      distanceKm: directDistanceKm,
      durationMinutes: Math.max(1, Math.round((directDistanceKm / 30) * 60)),
      fallback: true,
    })
    const controller = new AbortController()
    const timeoutId = window.setTimeout(() => controller.abort(), 6000)
    const routeSignal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(6000)
        : controller.signal
    try {
      const url =
        `https://router.project-osrm.org/route/v1/driving/` +
        `${origin.lon},${origin.lat};${place.lon},${place.lat}` +
        '?overview=full&geometries=geojson'
      const response = await fetch(url, { signal: routeSignal })
      if (!response.ok) throw new Error(`Layanan rute merespons HTTP ${response.status}.`)
      const result = await response.json()
      const routeResult = result.routes?.[0]
      const coordinates = routeResult?.geometry?.coordinates
      if (result.code !== 'Ok' || !Array.isArray(coordinates) || coordinates.length < 2) {
        throw new Error('Rute jalan tidak tersedia untuk lokasi ini.')
      }
      if (!Number.isFinite(routeResult.distance) || !Number.isFinite(routeResult.duration)) {
        throw new Error('Estimasi rute yang diterima tidak valid.')
      }
      if (routeRequestRef.current !== requestId) return
      setRoute({
        placeName: place.name,
        coordinates: coordinates.map(([lon, lat]) => [lat, lon]),
        distanceKm: routeResult.distance / 1000,
        durationMinutes: Math.max(1, Math.round(routeResult.duration / 60)),
        fallback: false,
      })
    } catch (error) {
      if (routeRequestRef.current === requestId && error?.name !== 'AbortError') {
        console.error('Rute jalan Klinik tidak dapat dimuat.', error)
      }
    } finally {
      window.clearTimeout(timeoutId)
    }
  }, [userLocation, activeCenter])

  useEffect(() => {
    const map = mapRef.current
    const markerLayer = markerLayerRef.current
    if (!map || !markerLayer) return
    markerLayer.clearLayers()

    if (Number.isFinite(userLocation.lat) && Number.isFinite(userLocation.lon)) {
      const userIcon = L.divIcon({
        className: 'clinic-tab-user-marker',
        html: '<span class="clinic-tab-user-dot"></span>',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      })
      L.marker([userLocation.lat, userLocation.lon], {
        icon: userIcon,
        title: 'Lokasi Anda Sekarang',
      })
        .bindPopup('Lokasi Anda Sekarang')
        .addTo(markerLayer)
      if (Number.isFinite(userLocation.accuracy) && userLocation.accuracy > 0) {
        L.circle([userLocation.lat, userLocation.lon], {
          radius: Math.min(userLocation.accuracy, 1000),
          color: '#60a5fa',
          weight: 1,
          fillColor: '#3b82f6',
          fillOpacity: 0.1,
          interactive: false,
        }).addTo(markerLayer)
      }
    }

    for (const place of visiblePlaces) {
      const markerIcon = PLACE_MARKER_ICONS[place.category] ?? PLACE_MARKER_ICONS['Klinik Hewan']
      const icon = L.divIcon({
        className: `clinic-tab-place-marker clinic-tab-place-marker--${markerIcon.className}`,
        html: `<span class="clinic-tab-place-pin" aria-hidden="true">${markerIcon.svg}</span>`,
        iconSize: [28, 38],
        iconAnchor: [14, 36],
      })
      const marker = L.marker([place.lat, place.lon], {
        icon,
        title: `${place.name} · ${place.category}`,
      }).addTo(markerLayer)
      marker.bindPopup(popupContent(place, () => void drawRoute(place)))
    }

    routeLayerRef.current?.remove()
    routeLayerRef.current = null
    if (route?.coordinates?.length > 1) {
      routeLayerRef.current = L.polyline(route.coordinates, {
        color: '#2563eb',
        weight: 5,
        opacity: 0.9,
      }).addTo(map)
      map.fitBounds(routeLayerRef.current.getBounds(), { padding: [36, 36] })
    }
  }, [visiblePlaces, userLocation, activeCenter, route, drawRoute])

  const clearRoute = () => {
    routeRequestRef.current += 1
    setRoute(null)
  }

  const returnToUserLocation = () => {
    searchTextRef.current = ''
    setSearchText('')
    clearRoute()
    setActiveCenter(userLocation)
    mapRef.current?.flyTo([userLocation.lat, userLocation.lon], 15, { duration: 0.6 })
    startGpsTracking()
  }

  return (
    <section className="clinic-tab" aria-label="Klinik dan layanan hewan terdekat">
      <label className="clinic-tab-search">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="10.8" cy="10.8" r="6.8" />
          <path d="m16 16 5 5" />
        </svg>
        <input
          type="text"
          value={searchText}
          onChange={(event) => {
            const value = event.target.value
            searchTextRef.current = value
            setSearchText(value)
            clearRoute()
            if (!value.trim()) setActiveCenter(userLocationRef.current)
          }}
          placeholder="Cari kota atau alamat..."
          aria-label="Cari kota atau alamat"
        />
        {searchText && (
          <button
            type="button"
            className="clinic-tab-clear"
            aria-label="Hapus pencarian"
            onClick={() => {
              searchTextRef.current = ''
              setSearchText('')
              clearRoute()
              setActiveCenter(userLocationRef.current)
            }}
          >
            ×
          </button>
        )}
      </label>

      <div className="clinic-tab-categories" aria-label="Filter kategori">
        {CATEGORIES.map((item) => (
          <button
            key={item}
            type="button"
            className={category === item ? 'is-active' : ''}
            aria-pressed={category === item}
            onClick={() => setCategory(item)}
          >
            {item}
          </button>
        ))}
      </div>

      {locationWarning && <p className="clinic-tab-warning" role="status">{locationWarning}</p>}
      {searchError && <p className="clinic-tab-error" role="alert">{searchError}</p>}

      <div className="clinic-tab-map-wrap">
        <div
          ref={mapElementRef}
          className="clinic-tab-map"
          role="application"
          aria-label="Peta klinik hewan, petshop, dan grooming"
        />
        <div className="clinic-tab-legend" aria-label="Legenda kategori peta">
          <span><i className="clinic-tab-legend-dot clinic-tab-legend-dot--clinic" />Klinik</span>
          <span><i className="clinic-tab-legend-dot clinic-tab-legend-dot--petshop" />Petshop</span>
          <span><i className="clinic-tab-legend-dot clinic-tab-legend-dot--grooming" />Grooming</span>
        </div>
        <button
          type="button"
          className="clinic-tab-locate"
          aria-label="Lokasi Saya"
          title="Lokasi Saya"
          onClick={returnToUserLocation}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="7" />
            <path d="M12 2v3m0 14v3M2 12h3m14 0h3" />
            <circle cx="12" cy="12" r="2" />
          </svg>
        </button>
      </div>

      {route && (
        <div className="clinic-tab-route-banner" role="status">
          <div>
            <strong>Rute ke {route.placeName}</strong>
            <span>
              {route.fallback ? 'Perkiraan ' : ''}
              {route.distanceKm.toFixed(1)} km · {route.durationMinutes} menit
            </span>
          </div>
          <button
            type="button"
            aria-label="Tutup rute"
            onClick={clearRoute}
          >
            ×
          </button>
        </div>
      )}

      <div className="clinic-tab-results" aria-live="polite">
        <div className="clinic-tab-results-heading">
          <h2>Tempat Terdekat</h2>
          <span>{sourceLabel}{loading ? ' · Memuat…' : ` · ${visiblePlaces.length} tempat`}</span>
        </div>
        {!loading && !visiblePlaces.length && (
          <p className="clinic-tab-empty">Belum ada tempat dalam kategori ini di area pencarian.</p>
        )}
        {visiblePlaces.map((place) => (
          <article className="clinic-tab-card" key={place.id}>
            <div className="clinic-tab-card-heading">
              <span className={`clinic-tab-badge ${place.category.toLowerCase().replace(/\s+/g, '-')}`}>
                {place.category}
              </span>
              <span className="clinic-tab-distance">{place.distanceKm.toFixed(1)} km</span>
            </div>
            <h3>{place.name}</h3>
            <p>{place.address}</p>
            <button type="button" className="clinic-tab-route" onClick={() => void drawRoute(place)}>
              Rute
            </button>
          </article>
        ))}
      </div>
    </section>
  )
}
