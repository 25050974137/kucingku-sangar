import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import { LOCAL_PET_PLACES, searchNearbyPetPlaces } from '../services/places'

const FALLBACK_LOCATION = { lat: -7.4722, lon: 112.4336, accuracy: null }
const CATEGORIES = ['Semua', 'Klinik Hewan', 'Petshop', 'Grooming']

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
    .filter((place) => Number.isFinite(place.lat) && Number.isFinite(place.lon))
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
  button.textContent = 'Rute di Peta'
  button.addEventListener('click', onRoute)
  content.append(name, category, address, button)
  return content
}

export default function KlinikMapTab() {
  const mapElementRef = useRef(null)
  const mapRef = useRef(null)
  const markerLayerRef = useRef(null)
  const routeLineRef = useRef(null)
  const requestRef = useRef(null)
  const lastGpsSearchRef = useRef(null)
  const lastLoadedQueryRef = useRef('')
  const userLocationRef = useRef(FALLBACK_LOCATION)
  const searchTextRef = useRef('')
  const [userLocation, setUserLocation] = useState(FALLBACK_LOCATION)
  const [activeCenter, setActiveCenter] = useState(FALLBACK_LOCATION)
  const [searchText, setSearchText] = useState('')
  const [places, setPlaces] = useState([])
  const [category, setCategory] = useState('Semua')
  const [sourceLabel, setSourceLabel] = useState('Memuat tempat')
  const [loading, setLoading] = useState(true)
  const [locationWarning, setLocationWarning] = useState(() =>
    navigator.geolocation ? '' : 'GPS browser tidak tersedia. Lokasi Mojokerto digunakan sementara.',
  )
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
    try {
      const result = await searchNearbyPetPlaces(
        { lat: center.lat, lon: center.lon, queryText },
        controller.signal,
      )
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
      if (controller.signal.aborted || error?.name === 'AbortError') return
      console.error('Pencarian tempat Klinik tidak dapat diselesaikan.', error)
      setSearchError('Tempat belum dapat dimuat. Periksa koneksi lalu coba lagi.')
      setPlaces(localPlacesFor(center))
      setSourceLabel('Data cadangan lokal')
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    if (!navigator.geolocation) return undefined

    let receivedFix = false
    let fallbackTimer
    let watchId
    let watchStartError
    try {
      watchId = navigator.geolocation.watchPosition(
        (position) => {
          receivedFix = true
          window.clearTimeout(fallbackTimer)
          const nextLocation = {
            lat: position.coords.latitude,
            lon: position.coords.longitude,
            accuracy: position.coords.accuracy,
          }
          userLocationRef.current = nextLocation
          setUserLocation(nextLocation)
          if (!searchTextRef.current.trim()) setActiveCenter(nextLocation)
          setLocationWarning('')
        },
        (error) => {
          if (receivedFix) return
          receivedFix = true
          const warning =
            error.code === 1
              ? 'Izin GPS browser perlu diaktifkan. Lokasi Mojokerto digunakan sementara.'
              : 'GPS tidak merespons. Lokasi Mojokerto digunakan sementara.'
          setLocationWarning(warning)
          if (!searchTextRef.current.trim()) setActiveCenter(FALLBACK_LOCATION)
          setUserLocation(FALLBACK_LOCATION)
          if (searchTextRef.current.trim()) {
            void loadPlaces(FALLBACK_LOCATION, searchTextRef.current.trim())
          }
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 5000 },
      )
    } catch (error) {
      receivedFix = true
      console.error('Pelacakan GPS Klinik tidak dapat dimulai.', error)
      watchStartError = error
    }
    if (watchStartError) {
      fallbackTimer = window.setTimeout(() => {
        setLocationWarning('GPS browser tidak tersedia. Lokasi Mojokerto digunakan sementara.')
      }, 0)
    } else {
      fallbackTimer = window.setTimeout(() => {
        if (receivedFix) return
        receivedFix = true
        setLocationWarning('GPS belum merespons. Lokasi Mojokerto digunakan sementara.')
        if (!searchTextRef.current.trim()) setActiveCenter(FALLBACK_LOCATION)
        setUserLocation(FALLBACK_LOCATION)
        if (searchTextRef.current.trim()) {
          void loadPlaces(FALLBACK_LOCATION, searchTextRef.current.trim())
        }
      }, 4000)
    }

    return () => {
      window.clearTimeout(fallbackTimer)
      if (watchId !== undefined) navigator.geolocation.clearWatch(watchId)
      requestRef.current?.abort()
    }
  }, [loadPlaces])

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
    const map = L.map(element, { zoomControl: true, attributionControl: true })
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
      routeLineRef.current?.remove()
      markerLayerRef.current?.clearLayers()
      map.remove()
      markerLayerRef.current = null
      mapRef.current = null
      routeLineRef.current = null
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
        .filter((place) => category === 'Semua' || place.category === category)
        .sort((first, second) => first.distanceKm - second.distanceKm),
    [places, category, activeCenter],
  )

  const drawRoute = useCallback(async (place) => {
    const origin = userLocation ?? activeCenter
    const directLine = [
      [origin.lat, origin.lon],
      [place.lat, place.lon],
    ]
    setRoute({ placeId: place.id, coordinates: directLine, fallback: true })
    const controller = new AbortController()
    const timeoutId = window.setTimeout(() => controller.abort(), 12000)
    try {
      const url =
        `https://router.project-osrm.org/route/v1/driving/` +
        `${origin.lon},${origin.lat};${place.lon},${place.lat}` +
        '?overview=full&geometries=geojson'
      const response = await fetch(url, { signal: controller.signal })
      if (!response.ok) throw new Error(`Layanan rute merespons HTTP ${response.status}.`)
      const result = await response.json()
      const coordinates = result.routes?.[0]?.geometry?.coordinates
      if (result.code !== 'Ok' || !Array.isArray(coordinates) || coordinates.length < 2) {
        throw new Error('Rute jalan tidak tersedia untuk lokasi ini.')
      }
      setRoute({
        placeId: place.id,
        coordinates: coordinates.map(([lon, lat]) => [lat, lon]),
        fallback: false,
      })
    } catch (error) {
      if (error.name !== 'AbortError') {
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
      const icon = L.divIcon({
        className: 'clinic-tab-place-marker',
        html: '<span aria-hidden="true"></span>',
        iconSize: [28, 38],
        iconAnchor: [14, 36],
      })
      const marker = L.marker([place.lat, place.lon], {
        icon,
        title: `${place.name} · ${place.category}`,
      }).addTo(markerLayer)
      marker.bindPopup(popupContent(place, () => void drawRoute(place)))
    }

    routeLineRef.current?.remove()
    routeLineRef.current = null
    if (route?.coordinates?.length > 1) {
      routeLineRef.current = L.polyline(route.coordinates, {
        color: '#2563eb',
        weight: 5,
        opacity: 0.9,
        dashArray: route.fallback ? '8 10' : null,
      }).addTo(map)
      const bounds = routeLineRef.current.getBounds()
      map.fitBounds(bounds, { padding: [28, 28], maxZoom: 16, animate: true })
    }
  }, [visiblePlaces, userLocation, route, drawRoute])

  const returnToUserLocation = () => {
    searchTextRef.current = ''
    setSearchText('')
    setRoute(null)
    setActiveCenter(userLocation)
    mapRef.current?.flyTo([userLocation.lat, userLocation.lon], 15, { duration: 0.6 })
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
            setRoute(null)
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
              setRoute(null)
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
              Rute di Peta
            </button>
          </article>
        ))}
      </div>
    </section>
  )
}
