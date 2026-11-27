import { useEffect, useRef } from 'react'
import { Capacitor } from '@capacitor/core'
import L from 'leaflet'
import prototypeHtml from '../KucingKu (8).html?raw'
import {
  getSession,
  deleteCommunityLikes,
  deleteCommentLikes,
  deleteSavePost,
  deleteStory,
  loadDirectMessages,
  insertStory,
  insertCommunityInteraction,
  loadAppData,
  upsertCatTrackerLiveLocation,
  loadLatestCatTrackerLocation,
  loadTodayCatTrackerLocations,
  resolveCatTrackerCode,
  subscribeToTrackerLocations,
  removeTrackerLocationsSubscription,
  persistAppData,
  signIn,
  signOut,
  signUp,
  sendDirectMessage,
  updateProfile,
} from './services/supabase'
import {
  cleanAiResponse,
  fetchPetDirectoryByCity,
  generateGeminiText,
  searchPetPlacesRealTime,
} from './services/gemini'
import 'leaflet/dist/leaflet.css'
import './App.css'

const collectionKeys = {
  cats: 'cats',
  tk: 'care_schedules',
  fd: 'nutrition_logs',
  hv: 'health_records',
  wt: 'weight_logs',
  ex: 'expenses',
  lr: 'missing_reports',
  fp: 'community_posts',
  waterLog: 'water_logs',
  ad: 'adoptions',
  applications: 'adoption_applications',
}

function localDateKey() {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function parseIntegerAmount(value) {
  return Number(String(value ?? '').replace(/\D/g, '')) || 0
}

function distanceMeters(first, second) {
  const radians = (degrees) => (degrees * Math.PI) / 180
  const latitudeDelta = radians(second.latitude - first.latitude)
  const longitudeDelta = radians(second.longitude - first.longitude)
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(first.latitude)) *
      Math.cos(radians(second.latitude)) *
      Math.sin(longitudeDelta / 2) ** 2
  return 6371000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine))
}

function clinicFallbackName(category, road, area, latitude, longitude) {
  const categoryLabel =
    category === 'Klinik'
      ? 'Klinik Hewan'
      : category === 'Darurat'
        ? 'Klinik Hewan Darurat'
        : category === 'Pet shop'
          ? 'Petshop'
          : category
  const roadName = String(road ?? '').trim()
  const location = roadName
    ? /^(jalan|jl\.?)(?:\s|$)/i.test(roadName)
      ? roadName.replace(/^jl\.?/i, 'Jalan')
      : `Jalan ${roadName}`
    : String(area ?? '').trim() || `Koordinat ${latitude.toFixed(3)}, ${longitude.toFixed(3)}`
  return `${categoryLabel} · ${location}`
}

const CURATED_CLINIC_FALLBACK = [
  {
    id: 'curated/veterinary-gubeng',
    category: 'Klinik',
    name: 'Klinik Hewan',
    address: 'Jl. Gubeng Kertajaya VII Raya No. 54, Airlangga, Surabaya',
    openingHours: 'Mo-Sa 10:00-19:00',
    latitude: -7.2751337,
    longitude: 112.7551882,
  },
  {
    id: 'curated/veterinary-cika',
    category: 'Grooming',
    name: 'Klinik & Salon Hewan Cika',
    address: 'Gubeng Kertajaya XI No. 14, Airlangga, Surabaya',
    latitude: -7.2782383,
    longitude: 112.7592058,
  },
  {
    id: 'curated/petshop-shizuka',
    category: 'Pet shop',
    name: 'Shizuka Pet Shop',
    address: 'Jl. Dinoyo No. 29, Keputran, Surabaya',
    latitude: -7.2797792,
    longitude: 112.744151,
  },
  {
    id: 'curated/veterinary-puppy',
    category: 'Klinik',
    name: 'Klinik Hewan - Puppy',
    address: 'Jl. Pucang Kerep No. 27, Pucang Sewu, Surabaya',
    latitude: -7.286381,
    longitude: 112.7526857,
  },
  {
    id: 'curated/veterinary-kp',
    category: 'Klinik',
    name: 'Klinik Hewan K and P Clinic',
    address: 'Jl. Wonorejo III No. 691, Surabaya',
    latitude: -7.2699394,
    longitude: 112.731262,
  },
  {
    id: 'curated/petshop-hobby',
    category: 'Pet shop',
    name: 'Hobby Pet Center',
    address: 'Jl. Bratang Binangun No. 47, Baratajaya, Surabaya',
    latitude: -7.2963521,
    longitude: 112.7598554,
  },
].map((place) => ({
  ...place,
  openingHours: place.openingHours ?? '',
  openingStatus: 'Tidak diketahui',
}))

function clinicOpeningStatus(openingHours) {
  if (!openingHours) return 'Tidak diketahui'
  if (openingHours.trim() === '24/7') return 'Buka'
  const dayCodes = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
  const now = new Date()
  const currentDay = dayCodes[now.getDay()]
  const minutesNow = now.getHours() * 60 + now.getMinutes()
  const rules = openingHours.split(';').map((rule) => rule.trim())
  let hasDaySchedule = false
  let matchedDaySchedule = false
  for (const rule of rules) {
    const dayMatch = rule.match(/^(Mo|Tu|We|Th|Fr|Sa|Su)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))?\s+/)
    if (dayMatch) {
      hasDaySchedule = true
      const start = dayCodes.indexOf(dayMatch[1])
      const end = dayCodes.indexOf(dayMatch[2] ?? dayMatch[1])
      const today = dayCodes.indexOf(currentDay)
      const matchesDay =
        start <= end ? today >= start && today <= end : today >= start || today <= end
      if (!matchesDay) continue
      matchedDaySchedule = true
    }
    if (/\boff\b/i.test(rule)) return 'Tutup'
    const intervals = [...rule.matchAll(/(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})/g)]
    if (!intervals.length) continue
    return intervals.some((match) => {
      const start = Number(match[1]) * 60 + Number(match[2])
      const end = Number(match[3]) * 60 + Number(match[4])
      return end >= start
        ? minutesNow >= start && minutesNow < end
        : minutesNow >= start || minutesNow < end
    })
      ? 'Buka'
      : 'Tutup'
  }
  return hasDaySchedule && !matchedDaySchedule ? 'Tutup' : 'Tidak diketahui'
}

function clinicMarkerColor(category) {
  if (category === 'Darurat') return '#dc2626'
  if (category === 'Klinik') return '#2563eb'
  if (category === 'Pet shop') return '#16a34a'
  return '#9333ea'
}

const petPlaceNamePatterns = [
  { category: 'Klinik', pattern: /\b(klinik\s*hewan|dokter\s*hewan|drh\.?|vet|veterinary|veteriner|puskeswan|rumah\s*sakit\s*hewan|rsh|praktek\s*dokter\s*hewan)\b/i },
  { category: 'Grooming', pattern: /\b(grooming|pet\s*grooming|cat\s*grooming|salon\s*(kucing|hewan|anjing)|mandi\s*kucing|cat\s*wash|dog\s*wash)\b/i },
  { category: 'Pet shop', pattern: /\b(pet\s*shop|petshop|pet\s*store|pet\s*mart|pet\s*care|pet\s*house|cat\s*care|cat\s*shop|cat\s*house|cat\s*hotel|penitipan\s*(kucing|hewan)|pakan\s*(kucing|hewan)|kebutuhan\s*(kucing|hewan))\b/i },
]

function classifyAndValidatePlace(item) {
  const place = { ...(item?.tags ?? {}), ...(item ?? {}) }
  const amenity = place.amenity ?? (place.osm_key === 'amenity' ? place.osm_value : '')
  const healthcare =
    place.healthcare ?? (place.osm_key === 'healthcare' ? place.osm_value : '')
  const shop = place.shop ?? (place.osm_key === 'shop' ? place.osm_value : '')
  const craft = place.craft ?? (place.osm_key === 'craft' ? place.osm_value : '')
  const explicitVeterinary =
    amenity === 'veterinary' || healthcare === 'veterinary'
  const name = String(place.name ?? '').trim()
  const nameCategory =
    petPlaceNamePatterns.find(({ pattern }) => pattern.test(name))?.category ?? null
  const explicitCategory =
    petPlaceNamePatterns.find(({ pattern }) => pattern.test(String(place.category ?? '')))?.category ??
    null
  const placeTypes = [
    place.osm_value,
    place.type,
    place.place_type,
    place.addresstype,
  ]
    .map((value) => String(value ?? '').toLocaleLowerCase('id-ID'))
    .filter(Boolean)

  if (
    !explicitVeterinary &&
    !nameCategory &&
    !explicitCategory &&
    (placeTypes.includes('clinic') ||
      placeTypes.includes('hospital') ||
      amenity === 'clinic' ||
      amenity === 'hospital')
  ) return null

  if (explicitVeterinary) return 'Klinik'
  if (amenity === 'animal_boarding') return 'Pet shop'
  if (shop === 'pet_grooming' || craft === 'pet_grooming') return 'Grooming'
  if (shop === 'pet' || shop === 'pet_food') return 'Pet shop'

  return nameCategory ?? explicitCategory
}

function isValidPetPlace(item) {
  return classifyAndValidatePlace(item) !== null
}

let trackerMap
let trackerMapElement
let trackerMapMiniMode = false
let trackerMarker
let trackerMarkerPhoto
let trackerZoneCircle
let trackerRouteLine
let trackerUserMarker
let trackerNavigationLine
let trackerZoneClickHandler
let trackerCenterButton
let clinicMap
let clinicMapElement
let clinicMapMarkers
let clinicMapPlaceMarkers
let clinicMapRoute
let clinicMapRouteTarget
let clinicMapSelectedPlaceId
let clinicMapCenterButton
let clinicMapSearchAreaButton
let clinicMapSearchReference
let clinicMapSearchReferenceZoom
let clinicMapProgrammaticMoveUntil = 0
let clinicMapUserMoved = false

const mapTargetSvg =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="2" fill="currentColor"/></svg>'

function addMapOverlayButton(map, className, label, content, onClick) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = className
  button.setAttribute('aria-label', label)
  button.title = label
  button.innerHTML = content
  L.DomEvent.disableClickPropagation(button)
  L.DomEvent.disableScrollPropagation(button)
  L.DomEvent.on(button, 'click', (event) => {
    L.DomEvent.preventDefault(event)
    onClick()
  })
  map.getContainer().append(button)
  return button
}

function setClinicMapSearchReference(center, zoom = clinicMap?.getZoom()) {
  if (!center) return
  clinicMapSearchReference = {
    latitude: Number(center.latitude ?? center.lat),
    longitude: Number(center.longitude ?? center.lng),
  }
  clinicMapSearchReferenceZoom = zoom
}

function updateClinicMapSearchAreaButton() {
  if (!clinicMap || !clinicMapSearchAreaButton) return
  if (Date.now() < clinicMapProgrammaticMoveUntil) {
    clinicMapSearchAreaButton.hidden = true
    return
  }
  const center = clinicMap.getCenter()
  const hasReference = clinicMapSearchReference &&
    Number.isFinite(clinicMapSearchReference.latitude) &&
    Number.isFinite(clinicMapSearchReference.longitude)
  const moved =
    hasReference &&
    (distanceMeters(
      { latitude: center.lat, longitude: center.lng },
      clinicMapSearchReference,
    ) > 1 ||
      Math.abs(clinicMap.getZoom() - clinicMapSearchReferenceZoom) >= 1)
  clinicMapSearchAreaButton.hidden = !moved
  if (moved) {
    clinicMapUserMoved = true
    window.clinicMapCenterChanged?.(center.lat, center.lng)
  }
}

function noteClinicMapProgrammaticMove(map, center, zoom) {
  clinicMapProgrammaticMoveUntil = Date.now() + 1400
  if (center) setClinicMapSearchReference(center, zoom)
  if (clinicMapSearchAreaButton) clinicMapSearchAreaButton.hidden = true
  map.once('moveend', () => {
    if (clinicMap !== map) return
    const currentCenter = map.getCenter()
    setClinicMapSearchReference(currentCenter, map.getZoom())
    clinicMapProgrammaticMoveUntil = 0
    if (clinicMapSearchAreaButton) clinicMapSearchAreaButton.hidden = true
  })
  window.setTimeout(() => {
    if (clinicMap !== map || Date.now() < clinicMapProgrammaticMoveUntil) return
    clinicMapProgrammaticMoveUntil = 0
    updateClinicMapSearchAreaButton()
  }, 1450)
}

function removeTrackerMap() {
  trackerMap?.remove()
  trackerCenterButton?.remove()
  trackerMap = undefined
  trackerMapElement = undefined
  trackerMapMiniMode = false
  trackerMarker = undefined
  trackerMarkerPhoto = undefined
  trackerZoneCircle = undefined
  trackerRouteLine = undefined
  trackerUserMarker = undefined
  trackerNavigationLine = undefined
  trackerZoneClickHandler = undefined
  trackerCenterButton = undefined
}

function createTrackerIcon(photo) {
  const marker = document.createElement('span')
  marker.className = 'tracker-cat-pin'
  if (photo) {
    const image = document.createElement('img')
    image.src = photo
    image.alt = 'Foto kucing yang dilacak'
    marker.append(image)
  } else {
    marker.classList.add('tracker-cat-pin-fallback')
  }
  return L.divIcon({
    className: 'tracker-cat-icon',
    html: marker,
    iconSize: [48, 48],
    iconAnchor: [24, 24],
  })
}

function syncTrackerNavigationLayers(position, route = [], isFallback = false, isActive = false) {
  if (!trackerMap) return
  const userCoordinates = position
    ? [Number(position.latitude), Number(position.longitude)]
    : []
  if (isActive && userCoordinates.length === 2 && userCoordinates.every(Number.isFinite)) {
    const isNewMarker = !trackerUserMarker
    if (trackerUserMarker) trackerUserMarker.setLatLng(userCoordinates)
    else {
      trackerUserMarker = L.circleMarker(userCoordinates, {
        radius: 8,
        color: '#ffffff',
        weight: 3,
        fillColor: '#2563eb',
        fillOpacity: 1,
      }).addTo(trackerMap)
      trackerUserMarker.bindTooltip('Lokasi Saya', {
        permanent: true,
        direction: 'top',
        offset: [0, -8],
        className: 'tracker-user-tooltip',
      })
    }
    if (isNewMarker && trackerMarker) {
      trackerMap.fitBounds(
        [trackerMarker.getLatLng(), trackerUserMarker.getLatLng()],
        { padding: [36, 36], maxZoom: 16, animate: true, duration: 0.8 },
      )
    }
  } else if (trackerUserMarker) {
    trackerUserMarker.remove()
    trackerUserMarker = undefined
  }

  const routeCoordinates = route
    .map((coordinate) => [Number(coordinate[0]), Number(coordinate[1])])
    .filter((coordinate) => coordinate.every(Number.isFinite))
  if (isActive && routeCoordinates.length > 1) {
    const style = {
      color: '#2563eb',
      weight: 5,
      opacity: 0.9,
      dashArray: isFallback ? '8 10' : null,
    }
    if (trackerNavigationLine) {
      trackerNavigationLine.setLatLngs(routeCoordinates)
      trackerNavigationLine.setStyle(style)
    } else {
      trackerNavigationLine = L.polyline(routeCoordinates, style).addTo(trackerMap)
    }
  } else if (trackerNavigationLine) {
    trackerNavigationLine.remove()
    trackerNavigationLine = undefined
  }
}

function syncTrackerMap(
  point,
  catPhoto,
  zoneCenter,
  zoneRadius,
  allowZoneCenterSelection,
  history = [],
  navigationPosition = null,
  navigationRoute = [],
  navigationRouteFallback = false,
  navigationActive = false,
  centerOnPoint = false,
) {
  const element = document.querySelector('#tracker-live-map')
  if (!element || !point) {
    removeTrackerMap()
    return
  }
  const coordinates = [Number(point.latitude), Number(point.longitude)]
  if (!coordinates.every(Number.isFinite)) {
    removeTrackerMap()
    return
  }
  element.classList.toggle('tracker-mini-map', centerOnPoint)
  const zoneCoordinates = zoneCenter
    ? [Number(zoneCenter.latitude), Number(zoneCenter.longitude)]
    : null
  const routeCoordinates = history
    .map((item) => [Number(item.latitude), Number(item.longitude)])
    .filter((coordinate) => coordinate.every(Number.isFinite))
    .reverse()
  if (
    trackerMap &&
    trackerMapElement === element &&
    trackerMapMiniMode === centerOnPoint
  ) {
    if (trackerMarkerPhoto !== catPhoto) {
      trackerMarker.setIcon(createTrackerIcon(catPhoto))
      trackerMarkerPhoto = catPhoto
    }
    const currentCoordinates = trackerMarker.getLatLng()
    const markerMoved =
      currentCoordinates.lat !== coordinates[0] || currentCoordinates.lng !== coordinates[1]
    if (markerMoved) {
      trackerMarker.setLatLng(coordinates)
    }
    if (centerOnPoint) {
      trackerMap.setView(coordinates, trackerMap.getZoom(), { animate: false })
    } else if (markerMoved) {
      const center = trackerMap.getCenter()
      if (
        !navigationActive &&
        distanceMeters(
          { latitude: center.lat, longitude: center.lng },
          { latitude: coordinates[0], longitude: coordinates[1] },
        ) > 100
      ) {
        trackerMap.flyTo(coordinates, trackerMap.getZoom(), { duration: 0.8 })
      }
    }
    if (zoneCoordinates) {
      if (trackerZoneCircle) {
        trackerZoneCircle.setLatLng(zoneCoordinates)
        trackerZoneCircle.setRadius(zoneRadius)
      } else {
        trackerZoneCircle = L.circle(zoneCoordinates, {
          radius: zoneRadius,
          color: '#2563eb',
          interactive: !centerOnPoint,
        }).addTo(trackerMap)
      }
    } else if (trackerZoneCircle) {
      trackerZoneCircle.remove()
      trackerZoneCircle = undefined
    }
    if (trackerRouteLine) trackerRouteLine.setLatLngs(routeCoordinates)
    else if (routeCoordinates.length > 1) {
      trackerRouteLine = L.polyline(routeCoordinates, { color: '#2563eb', weight: 4 }).addTo(trackerMap)
    }
    syncTrackerNavigationLayers(
      navigationPosition,
      navigationRoute,
      navigationRouteFallback,
      navigationActive,
    )
    if (allowZoneCenterSelection) {
      if (!trackerZoneClickHandler) {
        trackerZoneClickHandler = (event) =>
          window.setSafeZoneCenterFromMap?.(event.latlng.lat, event.latlng.lng)
        trackerMap.on('click', trackerZoneClickHandler)
      }
    } else if (trackerZoneClickHandler) {
      trackerMap.off('click', trackerZoneClickHandler)
      trackerZoneClickHandler = undefined
    }
    trackerMap.invalidateSize({ pan: false })
    return
  }
  removeTrackerMap()
  trackerMapElement = element
  trackerMapMiniMode = centerOnPoint
  trackerMap = L.map(element, {
    zoomControl: false,
    attributionControl: true,
    fadeAnimation: false,
    zoomAnimation: false,
    markerZoomAnimation: false,
    dragging: !centerOnPoint,
    touchZoom: !centerOnPoint,
    scrollWheelZoom: !centerOnPoint,
    doubleClickZoom: !centerOnPoint,
    boxZoom: !centerOnPoint,
    keyboard: !centerOnPoint,
  }).setView(coordinates, 16, { animate: false })
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors',
  }).addTo(trackerMap)
  trackerMarkerPhoto = catPhoto
  trackerMarker = L.marker(coordinates, {
    icon: createTrackerIcon(catPhoto),
    keyboard: false,
    interactive: !centerOnPoint,
  }).addTo(trackerMap)
  if (zoneCoordinates) {
    trackerZoneCircle = L.circle(zoneCoordinates, {
      radius: zoneRadius,
      color: '#2563eb',
      interactive: !centerOnPoint,
    }).addTo(trackerMap)
  }
  if (routeCoordinates.length > 1) {
    trackerRouteLine = L.polyline(routeCoordinates, {
      color: '#2563eb',
      weight: 4,
      interactive: !centerOnPoint,
    }).addTo(trackerMap)
  }
  syncTrackerNavigationLayers(
    navigationPosition,
    navigationRoute,
    navigationRouteFallback,
    navigationActive,
  )
  trackerCenterButton = addMapOverlayButton(
    trackerMap,
    'map-center-button',
    'Pusatkan Lokasi',
    mapTargetSvg,
    () => {
      const currentState = window.__kkState
      if (!centerOnPoint && currentState?.trackerNavigationActive && trackerMarker && trackerUserMarker) {
        trackerMap.fitBounds(
          [trackerMarker.getLatLng(), trackerUserMarker.getLatLng()],
          { padding: [36, 36], maxZoom: 16, animate: true, duration: 0.8 },
        )
        return
      }
      const target = trackerMarker?.getLatLng() ?? coordinates
      trackerMap.flyTo(target, Math.max(16, trackerMap.getZoom()), { duration: 0.8 })
    },
  )
  if (allowZoneCenterSelection) {
    trackerZoneClickHandler = (event) =>
      window.setSafeZoneCenterFromMap?.(event.latlng.lat, event.latlng.lng)
    trackerMap.on('click', trackerZoneClickHandler)
  }
  const mapInstance = trackerMap
  window.requestAnimationFrame(() => {
    if (trackerMap !== mapInstance) return
    mapInstance.invalidateSize({ pan: false })
    if (centerOnPoint) mapInstance.setView(coordinates, 16, { animate: false })
  })
}

function removeClinicMap() {
  clinicMap?.remove()
  clinicMapCenterButton?.remove()
  clinicMapSearchAreaButton?.remove()
  clinicMap = undefined
  clinicMapElement = undefined
  clinicMapMarkers = undefined
  clinicMapPlaceMarkers = undefined
  clinicMapRoute = undefined
  clinicMapRouteTarget = undefined
  clinicMapCenterButton = undefined
  clinicMapSearchAreaButton = undefined
  clinicMapSearchReference = undefined
  clinicMapSearchReferenceZoom = undefined
  clinicMapProgrammaticMoveUntil = 0
  clinicMapUserMoved = false
}

function syncClinicMap(element, center, places, route, centerSource = 'gps') {
  if (!element || !center) {
    removeClinicMap()
    return
  }
  const coordinates = [Number(center.latitude), Number(center.longitude)]
  if (!coordinates.every(Number.isFinite)) {
    removeClinicMap()
    return
  }
  if (clinicMap && clinicMapElement !== element) removeClinicMap()
  if (!clinicMap) {
    clinicMapElement = element
    clinicMap = L.map(element, {
      zoomControl: false,
      attributionControl: true,
      fadeAnimation: false,
      zoomAnimation: false,
      dragging: true,
      touchZoom: true,
      scrollWheelZoom: true,
      doubleClickZoom: true,
      boxZoom: true,
    }).setView(coordinates, 13, { animate: false })
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(clinicMap)
    clinicMapMarkers = L.layerGroup().addTo(clinicMap)
    clinicMapPlaceMarkers = new Map()
    clinicMapUserMoved = false
    clinicMapProgrammaticMoveUntil = 0
    setClinicMapSearchReference(center, 13)
    const mapInstance = clinicMap
    clinicMapCenterButton = addMapOverlayButton(
      clinicMap,
      'map-center-button',
      'Pusatkan ke Lokasi Saya',
      mapTargetSvg,
      () => {
        const currentState = window.__kkState
        const userLocation = currentState?.userLocation
        const target = userLocation
          ? {
              latitude: Number(userLocation.latitude),
              longitude: Number(userLocation.longitude),
            }
          : center
        if (!Number.isFinite(Number(target.latitude)) || !Number.isFinite(Number(target.longitude))) return
        clinicMapUserMoved = true
        noteClinicMapProgrammaticMove(mapInstance, target, Math.max(15, mapInstance.getZoom()))
        mapInstance.flyTo(
          [Number(target.latitude), Number(target.longitude)],
          Math.max(15, mapInstance.getZoom()),
          { duration: 0.8 },
        )
        if (currentState) {
          currentState.clinicLocationSource = 'gps'
          currentState.clinicQuery = ''
          window.clinicUseLocation?.()
        }
      },
    )
    clinicMapSearchAreaButton = addMapOverlayButton(
      clinicMap,
      'clinic-search-area-button',
      'Cari di area ini',
      'Cari di area ini',
      () => {
        const mapCenter = mapInstance.getCenter()
        clinicMapUserMoved = false
        setClinicMapSearchReference(mapCenter, mapInstance.getZoom())
        clinicMapSearchAreaButton.hidden = true
        window.clinicSearchArea?.(mapCenter.lat, mapCenter.lng)
      },
    )
    clinicMapSearchAreaButton.hidden = true
    const updateSearchArea = () => {
      if (clinicMap !== mapInstance || Date.now() < clinicMapProgrammaticMoveUntil) return
      updateClinicMapSearchAreaButton()
    }
    clinicMap.on('moveend zoomend', updateSearchArea)
  } else if (!route && !clinicMapUserMoved) {
    const currentCenter = clinicMap.getCenter()
    if (
      distanceMeters(
        { latitude: currentCenter.lat, longitude: currentCenter.lng },
        center,
      ) > 1
    ) {
      noteClinicMapProgrammaticMove(clinicMap, center, clinicMap.getZoom())
      clinicMap.flyTo(coordinates, clinicMap.getZoom(), { duration: 0.8 })
    }
  }
  clinicMapMarkers.clearLayers()
  clinicMapPlaceMarkers.clear()
  for (const place of places.filter(isValidPetPlace)) {
    const color = clinicMarkerColor(place.category)
    const marker = L.circleMarker([place.latitude, place.longitude], {
      radius: place.id === clinicMapSelectedPlaceId ? 11 : 8,
      color: '#ffffff',
      weight: 2,
      fillColor: color,
      fillOpacity: 0.95,
    })
    const popup = document.createElement('div')
    const name = document.createElement('strong')
    name.textContent = place.name
    const details = document.createElement('div')
    const ratingText = Number.isFinite(place.rating) ? ` · ★ ${place.rating.toFixed(1)}` : ''
    details.textContent = `${place.category} · ${place.distanceKm.toFixed(1)} km${ratingText}`
    const hours = document.createElement('div')
    hours.textContent = place.openingHours || 'Jam buka tidak tercantum'
    popup.append(name, details, hours)
    marker.bindPopup(popup)
    marker.on('click', () => window.clinicSelectPlace?.(place.id))
    marker.addTo(clinicMapMarkers)
    clinicMapPlaceMarkers.set(place.id, marker)
    if (place.id === clinicMapSelectedPlaceId) marker.openPopup()
  }
  const centerMarkerLabel =
    centerSource === 'gps'
      ? 'Lokasi Saya'
      : centerSource === 'manual'
        ? 'Pusat pencarian'
        : 'Pusat sementara'
  const centerMarker =
    centerSource === 'manual'
        ? L.marker(coordinates, {
            icon: L.divIcon({
              className: 'clinic-search-pin-wrap',
              html: '<span class="clinic-search-pin" aria-hidden="true"></span>',
              iconSize: [28, 38],
              iconAnchor: [14, 36],
            }),
            title: centerMarkerLabel,
          }).bindTooltip(centerMarkerLabel, { direction: 'top' })
        : L.circleMarker(coordinates, {
            radius: 8,
            color: '#ffffff',
            weight: 2,
            fillColor: centerSource === 'gps' ? '#2563eb' : '#16a34a',
            fillOpacity: 0.95,
          }).bindTooltip(centerMarkerLabel, { direction: 'top' })
  centerMarker.addTo(clinicMapMarkers)
  if (clinicMapRoute) clinicMapRoute.remove()
  clinicMapRoute = undefined
  const routeCoordinates = (route?.coordinates ?? [])
    .map((point) => [Number(point[1]), Number(point[0])])
    .filter((point) => point.every(Number.isFinite))
  if (routeCoordinates.length > 1) {
    clinicMapRoute = L.polyline(routeCoordinates, {
      color: '#2563eb',
      weight: 5,
      opacity: 0.9,
      dashArray: route.fallback ? '8 10' : null,
    }).addTo(clinicMap)
    const routeTargetKey = `${route.targetId}:${route.fallback ? 'fallback' : 'road'}`
    if (clinicMapRouteTarget !== routeTargetKey) {
      const bounds = clinicMapRoute.getBounds()
      clinicMapUserMoved = true
      noteClinicMapProgrammaticMove(clinicMap, bounds.getCenter())
      clinicMap.fitBounds(bounds, {
        padding: [36, 36],
        maxZoom: 16,
        animate: true,
        duration: 0.8,
      })
    }
  }
  clinicMapRouteTarget = route
    ? `${route.targetId}:${route.fallback ? 'fallback' : 'road'}`
    : ''
  const mapInstance = clinicMap
  window.requestAnimationFrame(() => {
    if (clinicMap !== mapInstance) return
    mapInstance.invalidateSize({ pan: false })
  })
}

function installLegacyApp(root) {
  if (window.__kkLegacyScriptLoaded) {
    window.location.reload()
    return () => {}
  }

  const parsed = new DOMParser().parseFromString(prototypeHtml, 'text/html')
  const addedStyles = []
  const addedLinks = []
  const addedScripts = []

  parsed.querySelectorAll('link[rel="preconnect"], link[rel="stylesheet"]').forEach((link) => {
    const copy = document.createElement('link')
    for (const attr of link.attributes) copy.setAttribute(attr.name, attr.value)
    document.head.appendChild(copy)
    addedLinks.push(copy)
  })
  parsed.querySelectorAll('style').forEach((style) => {
    const copy = document.createElement('style')
    copy.textContent = style.textContent
    document.head.appendChild(copy)
    addedStyles.push(copy)
  })

  root.innerHTML = [...parsed.body.childNodes]
    .filter((node) => !(node.nodeType === Node.ELEMENT_NODE && node.tagName === 'SCRIPT'))
    .map((node) => node.outerHTML ?? node.textContent)
    .join('')

  const originalScript = parsed.querySelector('script')?.textContent
  if (!originalScript) throw new Error('Skrip prototipe tidak ditemukan.')
  const startup = /R\(\);\['Menyiapkan data kucing…'[\s\S]*?setTimeout\(\(\)=>\{\$\('#ld'\)\.className='ov off';onb\(\)\},6300\);/
  if (!startup.test(originalScript)) throw new Error('Titik inisialisasi prototipe tidak ditemukan.')

  window.__kkToday = localDateKey
  const script = document.createElement('script')
  script.textContent = originalScript
    .replace(startup, 'window.__kkState=S;window.__kkLegacyReady();')
    .replaceAll('(e[3]||0)===S.cur', "(e[3]||0)===S.cur&&(!e[4]||e[4]===window.__kkToday())")
    .replaceAll("S.cur=0;auth(0)", 'signOutKucingKu()')
  document.body.appendChild(script)
  addedScripts.push(script)
  window.__kkLegacyScriptLoaded = true

  return () => {
    window.__kkCleanupSocial?.()
    delete window.__kkCleanupSocial
    addedScripts.forEach((element) => element.remove())
    addedStyles.forEach((element) => element.remove())
    addedLinks.forEach((element) => element.remove())
    root.replaceChildren()
  }
}

function emptyLegacyData(state) {
  state.cats = []
  state.cur = 0
  state.tk = []
  state.fd = []
  state.waterLog = []
  state.waterLog = []
  state.hv = []
  state.wt = []
  state.ex = []
  state.lr = []
  state.fp = []
  state.stories = []
  state.replyTarget = null
  state.dmPartner = null
  state.dmMessages = []
  state.dmSending = false
  state.interactions = []
  state.ad = []
  state.ap = []
  state.applications = []
  state.cl = []
  state.clSearch = ''
  state.userLocation = null
  state.clinics = []
  state.clinicCenter = null
  state.clinicSearchCenter = null
  state.clinicLocationSource = ''
  state.clinicLocating = false
  state.clinicLoading = false
  state.clinicsLoaded = Boolean(state.clinics?.length)
  state.clinicFilter = 'Semua'
  state.clinicRoute = null
  state.clinicError = ''
  state.clinicErrorStage = ''
  state.clinicQuery = ''
  state.clinicSuggestions = []
  state.clinicSuggestionsLoading = false
  state.clinicSuggestionQuery = ''
  state.clinicSuggestionError = ''
  state.bud = 0
  state.zone = { r: 150, on: 0, center: null }
  state.gpsPosition = null
  state.gpsDistance = 0
  state.gpsError = ''
  state.trackedPosition = null
  state.trackedHistory = []
  state.trackerReportHistory = []
  state.lastLocationTimestamp = null
  state.now = Date.now()
  state.trackerAlerts = []
  state.trackerAlertStates = {}
  state.trackerConditionStates = {}
  state.trackerStatus = ''
  state.trackerNavigationActive = false
  state.trackerNavigationPosition = null
  state.trackerNavigationRoute = []
  state.trackerNavigationFallback = false
  state.trackerNavigationDistanceMeters = null
  state.trackerNavigationDurationSeconds = null
  state.trackerNavigationMessage = ''
  state.trackerNavigationError = ''
  state.wmap = {}
  state.idn = 0
  state.name = ''
  state.email = ''
  state.phone = ''
  state.pph = null
  state.st = [0, 1]
  state.dk = 0
  state.out = 0
}

function App() {
  const mountRef = useRef(null)

  useEffect(() => {
    if (Capacitor.isNativePlatform()) document.body.classList.add('native-app')
    let activeUser = null
    let isReady = false
    let saveTimer
    let saveChain = Promise.resolve()
    let cleanup = () => {}

    const showError = (error) => {
      const message = error instanceof Error ? error.message : 'Terjadi kesalahan yang tidak diketahui.'
      if (typeof window.toast === 'function') window.toast(message)
      else console.error(message)
    }

    const saveState = (state) => {
      if (!activeUser || !isReady) return
      window.clearTimeout(saveTimer)
      saveTimer = window.setTimeout(() => {
        const userId = activeUser.id
        const snapshot = Object.fromEntries(
          Object.entries(collectionKeys).map(([key]) => [key, state[key] ?? []]),
        )
        snapshot.ex = snapshot.ex.map((expense) =>
          Array.isArray(expense)
            ? [...expense.slice(0, 2), parseIntegerAmount(expense[2]), ...expense.slice(3)]
            : expense,
        )
        snapshot.preferences = {
          budget: parseIntegerAmount(state.bud),
          waterMap: state.wmap ?? {},
          fullName: state.name ?? '',
          phone: state.phone ?? '',
          profilePhoto: state.pph ?? null,
          waterDate: state.waterDate ?? '',
          taskDate: state.taskDate ?? '',
          darkMode: state.dk ?? 0,
          settings: state.st ?? [],
          zone: state.zone
            ? {
                r: state.zone.r,
                on: state.zone.on,
                centerLat: state.zone.center?.latitude ?? null,
                centerLng: state.zone.center?.longitude ?? null,
              }
            : { r: 150, on: 0, centerLat: null, centerLng: null },
          trackerAlerts: state.trackerAlerts ?? [],
        }
        saveChain = saveChain
          .then(() => persistAppData(userId, snapshot))
          .then(({ catCodes }) => {
            if (activeUser?.id !== userId || !isReady) return
            let updated = false
            state.cats.forEach((cat) => {
              const catCode = catCodes?.[cat.trackingId]
              if (catCode && cat.catCode !== catCode) {
                cat.catCode = catCode
                updated = true
              }
            })
            if (updated) window.R()
          })
          .catch(showError)
      }, 350)
    }

    window.__kkLegacyReady = async () => {
      const state = window.__kkState
      window.__kkDistanceMeters = distanceMeters
      emptyLegacyData(state)
      state.replyTarget = null
      window.__kkUser = null

      let publicTrackerOverlay
      const publicTrackerButton = document.createElement('button')
      publicTrackerButton.type = 'button'
      publicTrackerButton.textContent = 'Mode Kalung · Tanpa Login'
      publicTrackerButton.style.cssText =
        'position:fixed;right:16px;bottom:18px;z-index:9998;border:0;border-radius:999px;padding:13px 18px;background:#2563eb;color:#fff;font:700 14px sans-serif;box-shadow:0 6px 20px #0003'
      document.body.append(publicTrackerButton)
      const closePublicTrackerMode = () => {
        if (publicTrackerOverlay?.watchId !== undefined) {
          navigator.geolocation.clearWatch(publicTrackerOverlay.watchId)
        }
        publicTrackerOverlay?.element.remove()
        publicTrackerOverlay = undefined
      }
      window.openStandaloneTrackerMode = (prefill = '') => {
        if (publicTrackerOverlay) {
          const input = publicTrackerOverlay.element.querySelector('#public-tracker-code')
          if (input && prefill) input.value = prefill
          publicTrackerOverlay.element.hidden = false
          return
        }
        const element = document.createElement('section')
        element.setAttribute('aria-label', 'Mode Kalung')
        element.style.cssText =
          'position:fixed;inset:0;z-index:10000;display:grid;place-items:center;padding:20px;background:#f4f7fb;font-family:system-ui,sans-serif'
        element.innerHTML =
          '<div style="width:min(100%,440px);padding:24px;border-radius:22px;background:#fff;box-shadow:0 15px 50px #12203a30;text-align:center">' +
          '<button id="public-tracker-close" type="button" aria-label="Tutup" style="float:right;border:0;background:transparent;font-size:24px">×</button>' +
          '<h2 style="margin:22px 0 8px">Mode Kalung</h2><p style="color:#64748b">Gunakan HP ini sebagai chip GPS simulasi.</p>' +
          '<div id="public-tracker-form"><label for="public-tracker-code" style="display:block;text-align:left;margin:18px 0 6px;font-weight:700">Nomor ID Kucing</label>' +
          '<input id="public-tracker-code" inputmode="numeric" autocomplete="off" placeholder="Contoh: 00000001" style="box-sizing:border-box;width:100%;padding:14px;border:1px solid #cbd5e1;border-radius:12px;font-size:18px">' +
          '<button id="public-tracker-start" type="button" style="width:100%;margin-top:14px;padding:16px;border:0;border-radius:14px;background:#2563eb;color:#fff;font-weight:800;font-size:16px">Hubungkan &amp; Mulai Kirim Lokasi</button></div>' +
          '<p id="public-tracker-status" role="status" style="min-height:44px;margin:18px 0;color:#475569"></p>' +
          '<button id="public-tracker-stop" type="button" hidden style="width:100%;padding:16px;border:0;border-radius:14px;background:#dc2626;color:#fff;font-weight:800;font-size:16px">Putuskan / Berhenti</button>' +
          '<p style="margin:12px 0 0;color:#64748b;font-size:12px">Izinkan akses lokasi. Browser HP memerlukan HTTPS.</p></div>'
        document.body.append(element)
        publicTrackerOverlay = { element, watchId: undefined, resolvedCat: null, inFlight: false, lastAttemptAt: 0 }
        const input = element.querySelector('#public-tracker-code')
        const status = element.querySelector('#public-tracker-status')
        const form = element.querySelector('#public-tracker-form')
        const startButton = element.querySelector('#public-tracker-start')
        const stopButton = element.querySelector('#public-tracker-stop')
        element.querySelector('#public-tracker-close').addEventListener('click', closePublicTrackerMode)
        stopButton.addEventListener('click', closePublicTrackerMode)
        startButton.addEventListener('click', async () => {
          const session = publicTrackerOverlay
          if (!session || session.watchId !== undefined) return
          if (!window.isSecureContext && !['localhost', '127.0.0.1'].includes(window.location.hostname)) {
            status.textContent = 'GPS di browser memerlukan alamat HTTPS. Buka aplikasi melalui domain HTTPS/tunnel.'
            return
          }
          if (!navigator.geolocation) {
            status.textContent = 'Browser ini tidak mendukung GPS.'
            return
          }
          startButton.disabled = true
          status.textContent = 'Mencari Nomor ID Kucing…'
          try {
            session.resolvedCat = await resolveCatTrackerCode(input.value)
          } catch (error) {
            status.textContent = error instanceof Error ? error.message : 'Nomor ID tidak dapat diverifikasi.'
            startButton.disabled = false
            return
          }
          form.hidden = true
          element.querySelector('#public-tracker-close').hidden = true
          stopButton.hidden = false
          status.textContent = `ID ${session.resolvedCat.cat_code} ditemukan. Menunggu izin dan sinyal GPS…`
          session.watchId = navigator.geolocation.watchPosition(
            async (position) => {
              if (
                session.inFlight ||
                !publicTrackerOverlay ||
                Date.now() - session.lastAttemptAt < 5000
              ) return
              session.inFlight = true
              session.lastAttemptAt = Date.now()
              const point = {
                latitude: position.coords.latitude,
                longitude: position.coords.longitude,
                altitude: position.coords.altitude,
                speed: position.coords.speed,
                accuracy: position.coords.accuracy,
                heading: position.coords.heading,
                batteryPercent: await readBatteryPercent(),
              }
              if (publicTrackerOverlay !== session) return
              try {
                const row = await upsertCatTrackerLiveLocation(session.resolvedCat.cat_code, point)
                const name = row.cat_name || session.resolvedCat.cat_name
                status.textContent =
                  `Terhubung ke ${name} (ID: ${session.resolvedCat.cat_code}) — Live ${new Date(row.created_at).toLocaleTimeString('id-ID')}. ${row.history_saved ? 'Riwayat disimpan.' : 'Riwayat tidak berubah.'}`
                status.style.color = '#15803d'
              } catch (error) {
                status.textContent =
                  error instanceof Error ? `Gagal mengirim paket GPS: ${error.message}` : 'Gagal mengirim paket GPS.'
                status.style.color = '#b91c1c'
              } finally {
                session.inFlight = false
              }
            },
            (error) => {
              status.textContent =
                error.code === 1
                  ? 'Izin lokasi ditolak. Aktifkan izin lokasi untuk browser ini.'
                  : 'GPS belum memberi lokasi. Periksa layanan lokasi dan coba lagi.'
              status.style.color = '#b91c1c'
            },
            { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 },
          )
        })
        input.value = prefill
        input.focus()
      }
      publicTrackerButton.addEventListener('click', () => window.openStandaloneTrackerMode())
      window.addEventListener('pagehide', closePublicTrackerMode, { once: true })
      const socialRoot = document.createElement('div')
      socialRoot.id = 'kk-social-screen'
      socialRoot.hidden = true
      document.querySelector('#ph').append(socialRoot)
      let dmPollTimer
      let storyTimer
      let geoWatchId
      let trackerNavigationRouteController
      let trackerNavigationRouteTimeout
      let trackerNavigationRefreshTimer
      let trackerNavigationRequestId = 0
      let trackerNavigationLastRequestAt = 0
      let trackerNavigationLastOrigin
      let trackerNavigationLastDestination
      let trackerNavigationCatCode = ''
      let lastGpsPositionAt = 0
      let locationPermissionDenied = false
      let trackerHistoryInterval
      let trackerMonitorInterval
      let trackerNowInterval
      let trackerMonitorKey = ''
      let trackerStartedAt = 0
      let trackerRealtimeChannel
      let trackerRealtimeKey = ''
      let trackerHistoryKey = ''
      const locationOptions = { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
      const locationPermissionGuide =
        'Izin lokasi ditolak. Aktifkan akses lokasi KucingKu di pengaturan browser/perangkat, lalu nyalakan kembali toggle "Izin lokasi" di Profil.'
      const raiseTrackerAlert = (type, message) => {
        state.trackerAlertStates ||= {}
        const lastAlertAt = state.trackerAlertStates[type]
        if (lastAlertAt && Date.now() - lastAlertAt < 60000) return
        state.trackerAlertStates[type] = Date.now()
        state.trackerAlerts = [
          { id: crypto.randomUUID(), type, message, created_at: new Date().toISOString() },
          ...(state.trackerAlerts ?? []),
        ].slice(0, 100)
        if (navigator.vibrate) navigator.vibrate([250, 100, 250])
        if (window.AudioContext) {
          try {
            const audio = new window.AudioContext()
            const oscillator = audio.createOscillator()
            const gain = audio.createGain()
            oscillator.connect(gain)
            gain.connect(audio.destination)
            oscillator.frequency.value = 880
            gain.gain.setValueAtTime(0.18, audio.currentTime)
            gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.35)
            oscillator.start()
            oscillator.stop(audio.currentTime + 0.35)
            oscillator.onended = () => void audio.close()
          } catch (error) {
            console.warn('Suara peringatan tidak dapat diputar.', error)
          }
        }
        saveState(state)
        if (isReady) window.R()
      }
      const evaluateTrackedPoint = (point) => {
        state.trackerAlertStates ||= {}
        state.trackerConditionStates ||= {}
        const catKey = point.cat_id ?? point.tracker_code ?? state.cats[state.cur]?.trackingId ?? 'cat'
        const zoneKey = `${catKey}:outside-zone`
        const batteryKey = `${catKey}:low-battery`
        const center = state.zone?.center
        if (state.zone?.on && center) {
          const distance = distanceMeters(center, point)
          const outside = distance > (Number(state.zone.r) || 150)
          if (outside && !state.trackerConditionStates[zoneKey]) {
            raiseTrackerAlert(zoneKey, 'Kucing Keluar dari Radius Zona Aman!')
          }
          state.trackerConditionStates[zoneKey] = outside
        } else {
          state.trackerConditionStates[zoneKey] = false
        }
        if (point.battery_percent != null && Number(point.battery_percent) < 20) {
          if (!state.trackerConditionStates[batteryKey]) {
            raiseTrackerAlert(batteryKey, 'Baterai pelacak di bawah 20%.')
          }
          state.trackerConditionStates[batteryKey] = true
        } else if (point.battery_percent != null) {
          state.trackerConditionStates[batteryKey] = false
        }
        const previous = state.trackedPosition
        const elapsed = previous ? Date.parse(point.created_at) - Date.parse(previous.created_at) : Infinity
        state.trackerConditionStates[`${catKey}:signal-lost`] = false
        if (
          previous?.altitude != null &&
          point.altitude != null &&
          elapsed >= 0 &&
          elapsed <= 10000 &&
          Number(previous.altitude) - Number(point.altitude) > 2.5
        ) {
          raiseTrackerAlert('possible-fall', 'Bahaya: Terdeteksi Kemungkinan Kucing Jatuh dari Ketinggian!')
        }
      }
      const evaluateTrackerSignal = () => {
        const lastPoint = state.trackedPosition
        const catKey = state.cats[state.cur]?.trackingId ?? 'cat'
        const signalKey = `${catKey}:signal-lost`
        const lastUpdateAt = lastPoint ? Date.parse(lastPoint.created_at) : trackerStartedAt
        if (trackerStartedAt && Date.now() - lastUpdateAt > 30000) {
          if (!state.trackerConditionStates?.[signalKey]) {
            raiseTrackerAlert(signalKey, 'Sinyal GPS pelacak hilang lebih dari 30 detik.')
          }
          state.trackerConditionStates ||= {}
          state.trackerConditionStates[signalKey] = true
        } else if (lastPoint) {
          state.trackerConditionStates ||= {}
          state.trackerConditionStates[signalKey] = false
        }
      }
      const stopLocationWatch = () => {
        if (geoWatchId !== undefined && navigator.geolocation) {
          navigator.geolocation.clearWatch(geoWatchId)
          geoWatchId = undefined
        }
      }
      const validNavigationPoint = (point) => {
        const latitude = Number(point?.latitude)
        const longitude = Number(point?.longitude)
        return (
          Number.isFinite(latitude) &&
          Number.isFinite(longitude) &&
          Math.abs(latitude) <= 90 &&
          Math.abs(longitude) <= 180
        )
      }
      const setNavigationFallback = (origin, destination, message) => {
        state.trackerNavigationRoute = [
          [Number(origin.latitude), Number(origin.longitude)],
          [Number(destination.latitude), Number(destination.longitude)],
        ]
        state.trackerNavigationFallback = true
        state.trackerNavigationDistanceMeters = distanceMeters(origin, destination)
        state.trackerNavigationDurationSeconds = state.trackerNavigationDistanceMeters / 1.2
        state.trackerNavigationMessage = message
      }
      const stopTrackerNavigation = (render = true) => {
        window.clearTimeout(trackerNavigationRefreshTimer)
        trackerNavigationRefreshTimer = undefined
        window.clearTimeout(trackerNavigationRouteTimeout)
        trackerNavigationRouteTimeout = undefined
        trackerNavigationRouteController?.abort()
        trackerNavigationRouteController = undefined
        trackerNavigationRequestId += 1
        trackerNavigationLastRequestAt = 0
        trackerNavigationLastOrigin = undefined
        trackerNavigationLastDestination = undefined
        trackerNavigationCatCode = ''
        state.trackerNavigationActive = false
        state.trackerNavigationPosition = null
        state.trackerNavigationRoute = []
        state.trackerNavigationFallback = false
        state.trackerNavigationDistanceMeters = null
        state.trackerNavigationDurationSeconds = null
        state.trackerNavigationMessage = ''
        state.trackerNavigationError = ''
        if (render && isReady) window.R()
      }
      const updateNavigationRoute = () => {
        const origin = state.trackerNavigationPosition
        const destination = state.trackedPosition
        if (
          !state.trackerNavigationActive ||
          !validNavigationPoint(origin) ||
          !validNavigationPoint(destination)
        ) {
          return
        }
        const hasMoved =
          !trackerNavigationLastOrigin ||
          !trackerNavigationLastDestination ||
          distanceMeters(origin, trackerNavigationLastOrigin) > 25 ||
          distanceMeters(destination, trackerNavigationLastDestination) > 25
        if (!hasMoved) return
        const wait = 15000 - (Date.now() - trackerNavigationLastRequestAt)
        if (wait > 0) {
          if (trackerNavigationRefreshTimer === undefined) {
            trackerNavigationRefreshTimer = window.setTimeout(() => {
              trackerNavigationRefreshTimer = undefined
              updateNavigationRoute()
            }, wait)
          }
          return
        }

        trackerNavigationLastRequestAt = Date.now()
        trackerNavigationLastOrigin = { ...origin }
        trackerNavigationLastDestination = {
          latitude: Number(destination.latitude),
          longitude: Number(destination.longitude),
        }
        const requestId = ++trackerNavigationRequestId
        const controller = new AbortController()
        trackerNavigationRouteController?.abort()
        trackerNavigationRouteController = controller
        const requestTimeout = window.setTimeout(() => controller.abort(), 12000)
        trackerNavigationRouteTimeout = requestTimeout
        state.trackerNavigationMessage = 'Memperbarui rute jalan…'
        const url =
          `https://router.project-osrm.org/route/v1/foot/` +
          `${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}` +
          '?overview=full&geometries=geojson'
        void fetch(url, { signal: controller.signal })
          .then(async (response) => {
            if (!response.ok) throw new Error(`Layanan rute merespons HTTP ${response.status}.`)
            const result = await response.json()
            const route = result.routes?.[0]
            const coordinates = route?.geometry?.coordinates
            if (
              result.code !== 'Ok' ||
              !Array.isArray(coordinates) ||
              coordinates.length < 2 ||
              !Number.isFinite(Number(route.distance)) ||
              !Number.isFinite(Number(route.duration))
            ) {
              throw new Error('Rute jalan tidak tersedia.')
            }
            if (requestId !== trackerNavigationRequestId || !state.trackerNavigationActive) return
            state.trackerNavigationRoute = coordinates
              .map(([longitude, latitude]) => [Number(latitude), Number(longitude)])
              .filter((coordinate) => coordinate.every(Number.isFinite))
            state.trackerNavigationFallback = false
            state.trackerNavigationDistanceMeters = Number(route.distance)
            state.trackerNavigationDurationSeconds = Number(route.duration)
            state.trackerNavigationMessage = ''
            window.R()
          })
          .catch(() => {
            if (requestId !== trackerNavigationRequestId || !state.trackerNavigationActive) return
            const latestOrigin = state.trackerNavigationPosition
            const latestDestination = state.trackedPosition
            if (!validNavigationPoint(latestOrigin) || !validNavigationPoint(latestDestination)) return
            setNavigationFallback(
              latestOrigin,
              latestDestination,
              'Rute jalan tidak tersedia; garis lurus ditampilkan.',
            )
            window.R()
          })
          .finally(() => {
            window.clearTimeout(requestTimeout)
            if (trackerNavigationRouteTimeout === requestTimeout) {
              trackerNavigationRouteTimeout = undefined
            }
            if (trackerNavigationRouteController === controller) {
              trackerNavigationRouteController = undefined
            }
          })
      }
      window.startTrackerNavigation = () => {
        const destination = state.trackedPosition
        if (!validNavigationPoint(destination)) {
          window.toast('Lokasi kucing belum tersedia.')
          return
        }
        if (state.trackerNavigationActive) return
        if (!state.st[1]) {
          window.toast('Aktifkan Izin lokasi di Profil untuk memulai navigasi.')
          return
        }
        trackerNavigationCatCode = state.cats[state.cur]?.catCode ?? ''
        if (!navigator.geolocation) {
          state.trackerNavigationError = 'GPS tidak didukung perangkat ini.'
          state.trackerNavigationActive = false
          window.toast(state.trackerNavigationError)
          window.R()
          return
        }
        state.trackerNavigationActive = true
        const currentPosition = state.gpsPosition
        const origin = validNavigationPoint(currentPosition)
          ? {
              latitude: Number(currentPosition.latitude),
              longitude: Number(currentPosition.longitude),
            }
          : null
        state.trackerNavigationPosition = origin
        state.trackerNavigationRoute = []
        state.trackerNavigationFallback = false
        state.trackerNavigationDistanceMeters = null
        state.trackerNavigationDurationSeconds = null
        state.trackerNavigationError = ''
        state.trackerNavigationMessage = origin
          ? 'Menghitung rute jalan…'
          : 'Menunggu lokasi GPS…'
        if (origin) {
          setNavigationFallback(origin, destination, state.trackerNavigationMessage)
        }
        window.R()
      }
      window.stopTrackerNavigation = () => stopTrackerNavigation()
      window.centerTrackerNavigationMap = () => {
        if (!trackerMap) return
        if (trackerMarker && trackerUserMarker) {
          trackerMap.fitBounds(
            [trackerMarker.getLatLng(), trackerUserMarker.getLatLng()],
            { padding: [36, 36], maxZoom: 16, animate: true, duration: 0.8 },
          )
        } else if (trackerUserMarker) {
          trackerMap.flyTo(trackerUserMarker.getLatLng(), Math.max(16, trackerMap.getZoom()), { duration: 0.8 })
        } else if (trackerMarker) {
          trackerMap.flyTo(trackerMarker.getLatLng(), Math.max(16, trackerMap.getZoom()), { duration: 0.8 })
        }
      }
      window.centerTrackerMyLocation = () => {
        const point = state.trackerNavigationPosition || state.gpsPosition
        if (!validNavigationPoint(point)) {
          window.toast('Menunggu lokasi GPS. Periksa toggle Izin lokasi di Profil.')
          return
        }
        if (trackerMap) {
          trackerMap.flyTo(
            [Number(point.latitude), Number(point.longitude)],
            Math.max(16, trackerMap.getZoom()),
            { duration: 0.8 },
          )
        }
      }
      const showLocationError = (error) => {
        if (error.code === 1) {
          state.gpsError = locationPermissionGuide
          locationPermissionDenied = true
          state.st[1] = 0
          stopTrackerNavigation(false)
          stopLocationWatch()
        } else {
          state.gpsError =
            error.code === 3
              ? 'Waktu mendapatkan lokasi habis. Periksa GPS lalu coba lagi.'
              : 'Lokasi belum tersedia. Periksa sinyal GPS lalu coba lagi.'
        }
        const errorElement = document.querySelector('#gps-error')
        if (errorElement) {
          errorElement.textContent = state.gpsError
          errorElement.hidden = !state.gpsError
        }
        if (
          isReady &&
          (error.code === 1 || state.tab === 2 || (state.tab === 3 && state.sub[1] === 2))
        ) window.R()
        if (error.code === 1) window.toast(state.gpsError)
      }
      const readBatteryPercent = async () => {
        if (typeof navigator.getBattery !== 'function') return null
        try {
          const battery = await navigator.getBattery()
          return Math.round(battery.level * 100)
        } catch (error) {
          console.warn('Status baterai perangkat tidak tersedia.', error)
          return null
        }
      }
      const trackerDayRange = (days = 1) => {
        const end = new Date()
        end.setHours(0, 0, 0, 0)
        end.setDate(end.getDate() + 1)
        const start = new Date(end)
        start.setDate(start.getDate() - days)
        return { start: start.toISOString(), end: end.toISOString() }
      }
      const stopTrackerRealtime = () => {
        const channel = trackerRealtimeChannel
        trackerRealtimeChannel = undefined
        trackerRealtimeKey = ''
        if (channel) void removeTrackerLocationsSubscription(channel).catch(showError)
      }
      const syncCatCodeTracking = (cat) => {
        const catCode = cat.catCode
        const key = `${activeUser.id}:${catCode}`
        if (trackerMonitorKey !== key) {
          trackerMonitorKey = key
          trackerStartedAt = Date.now()
          state.trackedPosition = null
          state.trackedHistory = []
          state.trackerReportHistory = []
          state.lastLocationTimestamp = null
          state.now = Date.now()
          trackerHistoryKey = ''
        }
        if (trackerMonitorInterval === undefined) {
          trackerMonitorInterval = window.setInterval(evaluateTrackerSignal, 5000)
        }
        if (trackerNowInterval === undefined) {
          trackerNowInterval = window.setInterval(() => {
            state.now = Date.now()
            if (state.tab === 2 && state.sub[2] === 0) window.R()
          }, 2000)
        }
        if (trackerRealtimeKey !== key) {
          stopTrackerRealtime()
          trackerRealtimeKey = key
          window.clearInterval(trackerHistoryInterval)
          trackerHistoryInterval = undefined
          const receivePoint = (row) => {
            if (trackerRealtimeKey !== key || row.tracker_code !== catCode) return
            if (state.trackedHistory.some((point) => point.id === row.id)) return
            evaluateTrackedPoint(row)
            const rowTimestamp = Date.parse(row.created_at)
            if (
              !state.trackedPosition ||
              rowTimestamp >= (state.lastLocationTimestamp ?? Date.parse(state.trackedPosition.created_at))
            ) {
              state.trackedPosition = row
              state.lastLocationTimestamp = rowTimestamp
            }
            state.trackedHistory = [row, ...state.trackedHistory].slice(0, 100)
            if (state.sub[2] === 3) {
              state.trackerReportHistory = [row, ...state.trackerReportHistory]
                .filter((point, index, history) => history.findIndex((entry) => entry.id === point.id) === index)
                .slice(0, 1000)
            }
            state.trackerStatus = `Kalung online · pembaruan ${new Date(row.created_at).toLocaleTimeString('id-ID')}.`
            window.R()
          }
          const receiveLivePoint = (row) => {
            if (trackerRealtimeKey !== key || row.tracker_code !== catCode) return
            const rowTimestamp = Date.parse(row.created_at)
            if (
              !Number.isFinite(rowTimestamp) ||
              rowTimestamp <= (state.lastLocationTimestamp ?? 0)
            ) {
              return
            }
            evaluateTrackedPoint(row)
            state.trackedPosition = row
            state.lastLocationTimestamp = rowTimestamp
            state.trackerStatus = `Kalung online · pembaruan ${new Date(rowTimestamp).toLocaleTimeString('id-ID')}.`
            window.R()
          }
          const loadLatest = () => {
            void loadLatestCatTrackerLocation(activeUser.id, catCode)
              .then((row) => {
                if (trackerRealtimeKey !== key) return
                if (!row) {
                  if (!state.trackedPosition) state.trackerStatus = `Menunggu sinyal dari ID ${catCode}.`
                  window.R()
                  return
                }
                const rowTimestamp = Date.parse(row.created_at)
                if (
                  Number.isFinite(rowTimestamp) &&
                  rowTimestamp > (state.lastLocationTimestamp ?? 0)
                ) {
                  evaluateTrackedPoint(row)
                  state.trackedPosition = row
                  state.lastLocationTimestamp = rowTimestamp
                  state.trackerStatus = `Kalung online · pembaruan ${new Date(rowTimestamp).toLocaleTimeString('id-ID')}.`
                  window.R()
                }
              })
              .catch((error) => {
                if (trackerRealtimeKey !== key) return
                state.trackerStatus =
                  error instanceof Error ? `Gagal membaca lokasi: ${error.message}` : 'Gagal membaca lokasi.'
                showError(error)
                window.R()
              })
          }
          loadLatest()
          trackerHistoryInterval = window.setInterval(loadLatest, 3000)
          void subscribeToTrackerLocations(
            catCode,
            receivePoint,
            (status, error) => {
              if (trackerRealtimeKey !== key) return
              if (status === 'SUBSCRIBED') {
                window.clearInterval(trackerHistoryInterval)
                trackerHistoryInterval = undefined
                state.trackerStatus = state.trackedPosition
                  ? `Kalung online · pembaruan ${new Date(state.trackedPosition.created_at).toLocaleTimeString('id-ID')}.`
                  : `Realtime aktif · menunggu sinyal dari ID ${catCode}.`
                window.R()
              } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
                if (trackerHistoryInterval === undefined) {
                  loadLatest()
                  trackerHistoryInterval = window.setInterval(loadLatest, 3000)
                }
                state.trackerStatus =
                  error instanceof Error
                    ? `Realtime terputus: ${error.message}`
                    : `Realtime ${status.toLocaleLowerCase('id-ID')}; mencoba ulang.`
                window.R()
              }
            },
            receiveLivePoint,
          )
            .then((channel) => {
              if (trackerRealtimeKey !== key) {
                void removeTrackerLocationsSubscription(channel).catch(showError)
                return
              }
              trackerRealtimeChannel = channel
            })
            .catch((error) => {
              if (trackerRealtimeKey !== key) return
              state.trackerStatus =
                error instanceof Error ? error.message : 'Koneksi realtime gagal.'
              if (trackerHistoryInterval === undefined) {
                loadLatest()
                trackerHistoryInterval = window.setInterval(loadLatest, 3000)
              }
              window.R()
            })
        }
        if (state.sub[2] !== 1 && state.sub[2] !== 3) trackerHistoryKey = ''
        const historyView = state.sub[2] === 3 ? 'week' : 'day'
        const historyRequestKey = `${key}:${historyView}`
        if (
          (state.sub[2] === 1 || state.sub[2] === 3) &&
          trackerHistoryKey !== historyRequestKey
        ) {
          trackerHistoryKey = historyRequestKey
          const { start, end } = trackerDayRange(historyView === 'week' ? 7 : 1)
          void loadTodayCatTrackerLocations(activeUser.id, catCode, start, end)
            .then((rows) => {
              if (trackerRealtimeKey !== key) return
              const mergeHistory = (loaded, realtime, limit) => {
                const uniquePoints = new Map()
                for (const point of [...loaded, ...realtime]) uniquePoints.set(point.id, point)
                return [...uniquePoints.values()]
                  .sort((first, second) => Date.parse(second.created_at) - Date.parse(first.created_at))
                  .slice(0, limit)
              }
              if (historyView === 'week') {
                state.trackerReportHistory = mergeHistory(rows, state.trackerReportHistory, 1000)
              } else {
                state.trackedHistory = mergeHistory(rows, state.trackedHistory, 100)
              }
              window.R()
            })
            .catch((error) => {
              trackerHistoryKey = ''
              showError(error)
            })
        }
      }
      const syncTrackingData = () => {
        const cat = state.cats[state.cur]
        if (activeUser && isReady && cat?.catCode) {
          syncCatCodeTracking(cat)
          return
        }
        trackerMonitorKey = ''
        trackerStartedAt = 0
        window.clearInterval(trackerHistoryInterval)
        trackerHistoryInterval = undefined
        window.clearInterval(trackerMonitorInterval)
        trackerMonitorInterval = undefined
        window.clearInterval(trackerNowInterval)
        trackerNowInterval = undefined
        stopTrackerRealtime()
      }
      const updateLocation = (position) => {
        const point = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
          altitude: position.coords.altitude,
          speed: position.coords.speed,
          heading: position.coords.heading,
        }
        state.gpsPosition = point
        lastGpsPositionAt = Date.now()
        state.gpsError = ''
        if (state.trackerNavigationActive) {
          const origin = { latitude: point.latitude, longitude: point.longitude }
          state.trackerNavigationPosition = origin
          state.trackerNavigationError = ''
          if (
            validNavigationPoint(state.trackedPosition) &&
            (state.trackerNavigationFallback || !state.trackerNavigationRoute.length)
          ) {
            setNavigationFallback(
              origin,
              state.trackedPosition,
              'Menghitung rute jalan…',
            )
          }
        }
        if (!state.zone.center) {
          state.zone.center = { latitude: point.latitude, longitude: point.longitude }
        }
        state.gpsDistance = distanceMeters(state.zone.center, point)
        if (isReady && state.tab === 2) window.R()
      }
      const syncLocationWatch = () => {
        const shouldWatch = activeUser && isReady && Boolean(state.st[1])
        if (!shouldWatch) {
          stopLocationWatch()
          state.gpsPosition = null
          state.gpsDistance = 0
          return
        }
        if (!navigator.geolocation) {
          state.st[1] = 0
          state.gpsError = 'Geolokasi tidak didukung perangkat atau browser ini.'
          const errorElement = document.querySelector('#gps-error')
          if (errorElement) {
            errorElement.textContent = state.gpsError
            errorElement.hidden = false
          }
          window.toast(state.gpsError)
          saveState(state)
          window.R()
          return
        }
        if (locationPermissionDenied) return
        if (geoWatchId !== undefined) return
        state.gpsError = ''
        try {
          geoWatchId = navigator.geolocation.watchPosition(
            updateLocation,
            showLocationError,
            locationOptions,
          )
        } catch (error) {
          state.st[1] = 0
          state.gpsError =
            error instanceof Error
              ? `GPS tidak dapat dimulai: ${error.message}`
              : 'GPS tidak dapat dimulai. Periksa izin lokasi perangkat.'
          window.toast(state.gpsError)
          saveState(state)
          window.R()
        }
      }
      const handleLocationVisibility = () => {
        if (
          document.visibilityState !== 'visible' ||
          !activeUser ||
          !isReady ||
          !state.st[1] ||
          locationPermissionDenied ||
          geoWatchId !== undefined
        ) return
        syncLocationWatch()
      }
      document.addEventListener('visibilitychange', handleLocationVisibility)
      let clinicRequestId = 0
      let clinicRequestController
      let clinicSuggestionRequestId = 0
      let clinicSuggestionController
      let clinicSuggestionTimer
      let clinicRouteController
      let clinicRouteRequestId = 0
      let clinicViewActive = false
      let clinicPlaces = []
      let activeLocationLabel = ''
      let activeLocationCity = ''
      let clinicCache = null
      let lastClinicFetchCenter = null
      let lastClinicFetchSource = ''
      const cancelClinicRequest = () => {
        const wasLoading = Boolean(clinicRequestController)
        clinicRequestId += 1
        clinicRequestController?.abort()
        clinicRequestController = undefined
        clinicSuggestionRequestId += 1
        window.clearTimeout(clinicSuggestionTimer)
        clinicSuggestionTimer = undefined
        clinicSuggestionController?.abort()
        clinicSuggestionController = undefined
        clinicRouteRequestId += 1
        clinicRouteController?.abort()
        clinicRouteController = undefined
        state.clinicRoute = null
        if (wasLoading) {
          lastClinicFetchCenter = null
          lastClinicFetchSource = ''
        }
        state.clinicLoading = false
        state.clinicLocating = false
        state.clinicSuggestions = []
        state.clinicSuggestionsLoading = false
      }
      const readServiceJson = async (response, serviceName) => {
        try {
          return await response.json()
        } catch {
          throw new Error(`${serviceName} tidak mengembalikan data JSON yang valid.`)
        }
      }
      const fetchClinicJson = async (url, signal, serviceName, options = {}, timeoutMs = 7000) => {
        const requestController = new AbortController()
        const abortRequest = () => requestController.abort()
        signal.addEventListener('abort', abortRequest, { once: true })
        const timeout = window.setTimeout(abortRequest, timeoutMs)
        try {
          const response = await fetch(url, { ...options, signal: requestController.signal })
          if (!response.ok) throw new Error(`${serviceName} merespons HTTP ${response.status}.`)
          return await readServiceJson(response, serviceName)
        } catch (error) {
          if (signal.aborted) throw new DOMException('Permintaan dibatalkan.', 'AbortError')
          if (requestController.signal.aborted) {
            throw new Error(`Waktu permintaan ${serviceName} habis.`)
          }
          throw error
        } finally {
          window.clearTimeout(timeout)
          signal.removeEventListener('abort', abortRequest)
        }
      }
      const clinicSearchRadiusKm = 30
      const clinicPhotonRadiusKm = 35
      const indonesiaBounds = {
        minLatitude: -11.5,
        maxLatitude: 6.5,
        minLongitude: 94.5,
        maxLongitude: 141.5,
      }
      const isIndonesiaCoordinate = (latitude, longitude) =>
        latitude >= indonesiaBounds.minLatitude &&
        latitude <= indonesiaBounds.maxLatitude &&
        longitude >= indonesiaBounds.minLongitude &&
        longitude <= indonesiaBounds.maxLongitude
      const normalizeClinicLocationQuery = (query) => {
        const cleaned = String(query ?? '').trim()
        const alias = cleaned.toLocaleLowerCase('id-ID').replace(/[.,]+$/g, '')
        const cityAliases = {
          solo: 'Surakarta, Jawa Tengah, Indonesia',
          jogja: 'Yogyakarta, Indonesia',
          yogya: 'Yogyakarta, Indonesia',
          sby: 'Surabaya, Indonesia',
          jkt: 'Jakarta, Indonesia',
          bdg: 'Bandung, Indonesia',
          mlg: 'Malang, Indonesia',
        }
        if (Object.prototype.hasOwnProperty.call(cityAliases, alias)) {
          return cityAliases[alias]
        }
        return /(?:,\s*)?indonesia\s*$/i.test(cleaned)
          ? cleaned
          : `${cleaned}, Indonesia`
      }
      const clinicLocationPresets = {
        mojokerto: {
          latitude: -7.4722,
          longitude: 112.4336,
          label: 'Kota Mojokerto, Jawa Timur, Indonesia',
        },
        'kota mojokerto': {
          latitude: -7.4722,
          longitude: 112.4336,
          label: 'Kota Mojokerto, Jawa Timur, Indonesia',
        },
        'kabupaten mojokerto': {
          latitude: -7.5198,
          longitude: 112.5537,
          label: 'Kabupaten Mojokerto, Jawa Timur, Indonesia',
        },
        solo: {
          latitude: -7.5755,
          longitude: 110.8243,
          label: 'Kota Surakarta, Jawa Tengah, Indonesia',
        },
        surakarta: {
          latitude: -7.5755,
          longitude: 110.8243,
          label: 'Kota Surakarta, Jawa Tengah, Indonesia',
        },
        nganjuk: {
          latitude: -7.6051,
          longitude: 111.9035,
          label: 'Nganjuk, Jawa Timur, Indonesia',
        },
        sidoarjo: {
          latitude: -7.4478,
          longitude: 112.7183,
          label: 'Sidoarjo, Jawa Timur, Indonesia',
        },
        'kabupaten sidoarjo': {
          latitude: -7.4478,
          longitude: 112.7183,
          label: 'Kabupaten Sidoarjo, Jawa Timur, Indonesia',
        },
        malang: {
          latitude: -7.9666,
          longitude: 112.6326,
          label: 'Kota Malang, Jawa Timur, Indonesia',
        },
        'kabupaten malang': {
          latitude: -8.1327,
          longitude: 112.5727,
          label: 'Kabupaten Malang, Jawa Timur, Indonesia',
        },
        surabaya: {
          latitude: -7.2575,
          longitude: 112.7521,
          label: 'Kota Surabaya, Jawa Timur, Indonesia',
        },
        yogyakarta: {
          latitude: -7.7956,
          longitude: 110.3695,
          label: 'Kota Yogyakarta, Indonesia',
        },
        jogja: {
          latitude: -7.7956,
          longitude: 110.3695,
          label: 'Kota Yogyakarta, Indonesia',
        },
        yogya: {
          latitude: -7.7956,
          longitude: 110.3695,
          label: 'Kota Yogyakarta, Indonesia',
        },
        jakarta: {
          latitude: -6.2088,
          longitude: 106.8456,
          label: 'Kota Jakarta, Indonesia',
        },
        bandung: {
          latitude: -6.9175,
          longitude: 107.6191,
          label: 'Kota Bandung, Jawa Barat, Indonesia',
        },
        bogor: {
          latitude: -6.5971,
          longitude: 106.806,
          label: 'Kota Bogor, Jawa Barat, Indonesia',
        },
        depok: {
          latitude: -6.4025,
          longitude: 106.7942,
          label: 'Kota Depok, Jawa Barat, Indonesia',
        },
        tangerang: {
          latitude: -6.1783,
          longitude: 106.6319,
          label: 'Kota Tangerang, Banten, Indonesia',
        },
        bekasi: {
          latitude: -6.2383,
          longitude: 106.9756,
          label: 'Kota Bekasi, Jawa Barat, Indonesia',
        },
        semarang: {
          latitude: -6.9667,
          longitude: 110.4167,
          label: 'Kota Semarang, Jawa Tengah, Indonesia',
        },
        denpasar: {
          latitude: -8.6705,
          longitude: 115.2126,
          label: 'Kota Denpasar, Bali, Indonesia',
        },
        medan: {
          latitude: -3.5952,
          longitude: 98.6722,
          label: 'Kota Medan, Sumatera Utara, Indonesia',
        },
        makassar: {
          latitude: -5.1477,
          longitude: 119.4327,
          label: 'Kota Makassar, Sulawesi Selatan, Indonesia',
        },
        kediri: {
          latitude: -7.848,
          longitude: 112.0178,
          label: 'Kota Kediri, Jawa Timur, Indonesia',
        },
        jombang: {
          latitude: -7.545,
          longitude: 112.2331,
          label: 'Jombang, Jawa Timur, Indonesia',
        },
        madiun: {
          latitude: -7.6298,
          longitude: 111.5137,
          label: 'Kota Madiun, Jawa Timur, Indonesia',
        },
        pasuruan: {
          latitude: -7.6453,
          longitude: 112.9075,
          label: 'Kota Pasuruan, Jawa Timur, Indonesia',
        },
        probolinggo: {
          latitude: -7.7764,
          longitude: 113.2037,
          label: 'Kota Probolinggo, Jawa Timur, Indonesia',
        },
        banyuwangi: {
          latitude: -8.2191,
          longitude: 114.3691,
          label: 'Banyuwangi, Jawa Timur, Indonesia',
        },
        gresik: {
          latitude: -7.1568,
          longitude: 112.6555,
          label: 'Gresik, Jawa Timur, Indonesia',
        },
        'kabupaten gresik': {
          latitude: -7.1568,
          longitude: 112.6555,
          label: 'Kabupaten Gresik, Jawa Timur, Indonesia',
        },
        lamongan: {
          latitude: -7.1167,
          longitude: 112.4167,
          label: 'Lamongan, Jawa Timur, Indonesia',
        },
        'kabupaten lamongan': {
          latitude: -7.1167,
          longitude: 112.4167,
          label: 'Lamongan, Jawa Timur, Indonesia',
        },
        tuban: {
          latitude: -6.895,
          longitude: 112.0646,
          label: 'Tuban, Jawa Timur, Indonesia',
        },
        bojonegoro: {
          latitude: -7.1502,
          longitude: 111.8817,
          label: 'Bojonegoro, Jawa Timur, Indonesia',
        },
      }
      const normalizeClinicPresetKey = (query) =>
        String(query ?? '')
          .toLocaleLowerCase('id-ID')
          .replace(/\b(?:indonesia|jawa timur|jawa tengah|jawa barat|bali|banten|sumatera utara|sulawesi selatan|dki jakarta|daerah istimewa yogyakarta)\b/g, ' ')
          .replace(/^kab\.?\s+/i, 'kabupaten ')
          .replace(/^kota\s+/i, '')
          .replace(/[^a-z0-9 ]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
      const getClinicLocationPreset = (query) =>
        clinicLocationPresets[normalizeClinicPresetKey(query)]
      const getClinicLocationPresetMatches = (query) => {
        const key = normalizeClinicPresetKey(query)
        if (key.length < 3) return []
        const suggestions = []
        const seenCoordinates = new Set()
        for (const [alias, preset] of Object.entries(clinicLocationPresets)) {
          if (!normalizeClinicPresetKey(alias).startsWith(key)) continue
          const coordinateKey = `${preset.latitude},${preset.longitude}`
          if (seenCoordinates.has(coordinateKey)) continue
          seenCoordinates.add(coordinateKey)
          suggestions.push({
            id: `preset/${coordinateKey}`,
            label: preset.label,
            cityName: preset.label.replace(/^(?:Kota|Kabupaten)\s+/i, '').split(',')[0].trim(),
            detail: 'Pusat kota · Indonesia',
            latitude: preset.latitude,
            longitude: preset.longitude,
            placeType: 'city',
            population: 0,
          })
        }
        return suggestions
      }
      const findClinicPresetInQuery = (query) => {
        const normalized = normalizeClinicPresetKey(query)
        if (!normalized) return null
        const uniquePresets = new Map()
        for (const preset of Object.values(clinicLocationPresets)) {
          uniquePresets.set(`${preset.latitude},${preset.longitude}`, preset)
        }
        return [...uniquePresets.values()]
          .sort((first, second) => second.label.length - first.label.length)
          .find((preset) => {
            const cityName = normalizeClinicPresetKey(
              preset.label.split(',')[0].replace(/^(?:Kota|Kabupaten)\s+/i, ''),
            )
            return cityName && new RegExp(`(^| )${cityName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($| )`).test(normalized)
          }) ?? null
      }
      const clinicLocationTypePriority = (placeType, query = '') => {
        const type = String(placeType ?? '').toLocaleLowerCase('id-ID')
        const queryLooksLikeStreet = /\b(jalan|jl\.?|street|road|gang|gg\.?|lorong)\b/i.test(query)
        if (queryLooksLikeStreet) {
          if (type === 'road' || type === 'street') return 0
          if (type === 'city') return 2
          if (type === 'town') return 3
        }
        if (type === 'city') return 0
        if (type === 'town') return 1
        if (type === 'municipality') return 2
        if (type === 'county') return 3
        if (type === 'suburb') return 4
        if (type === 'district') return 5
        if (type === 'road' || type === 'street') return 6
        if (type === 'village') return 8
        return 7
      }
      const addPhotonIndonesiaBounds = (url) => {
        url.searchParams.set('bbox', '94.5,-11.5,141.5,6.5')
      }
      const clinicSuggestionLabel = (properties, fallback = '') =>
        [
          properties.name,
          properties.street
            ? [properties.housenumber, properties.street].filter(Boolean).join(' ')
            : '',
          properties.district || properties.suburb,
          properties.city || properties.locality,
          properties.state,
        ]
          .filter((part, index, parts) => part && parts.indexOf(part) === index)
          .join(', ') || fallback
      const clinicCityName = (properties, fallback) =>
        String(
          properties.city ||
            properties.town ||
            properties.municipality ||
            properties.county ||
            properties.locality ||
            properties.name ||
            fallback,
        )
        .replace(/^(?:Kota|Kabupaten)\s+/i, '')
          .split(',')[0]
          .trim()
      const fetchClinicSuggestions = async (query, signal) => {
        const presetSuggestions = getClinicLocationPresetMatches(query)
        const normalizedQuery = normalizeClinicLocationQuery(query)
        const photonRequest = async () => {
          const url = new URL('https://photon.komoot.io/api/')
          url.searchParams.set('q', normalizedQuery)
          url.searchParams.set('limit', '10')
          url.searchParams.set('lang', 'id')
          addPhotonIndonesiaBounds(url)
          const data = await fetchClinicJson(url, signal, 'Photon')
          return (data.features ?? [])
            .map((feature, index) => {
              const coordinates = feature.geometry?.coordinates
              const longitude = Number(coordinates?.[0])
              const latitude = Number(coordinates?.[1])
              if (
                !Number.isFinite(latitude) ||
                !Number.isFinite(longitude) ||
                !isIndonesiaCoordinate(latitude, longitude)
              ) return null
              const properties = feature.properties ?? {}
              return {
                id: properties.osm_id
                  ? `${properties.osm_type ?? 'osm'}/${properties.osm_id}`
                  : `photon/${index}/${latitude}/${longitude}`,
                label: clinicSuggestionLabel(properties, normalizedQuery),
                cityName: clinicCityName(properties, query),
                detail: [properties.type, properties.city, properties.state]
                  .filter(Boolean)
                  .join(' · '),
                latitude,
                longitude,
                population: Number(properties.population ?? properties.extratags?.population) || 0,
                placeType:
                  properties.place_type ||
                  properties.type ||
                  properties.osm_value ||
                  properties.osm_key,
              }
            })
            .filter(Boolean)
            .sort(
              (first, second) =>
                clinicLocationTypePriority(first.placeType, query) -
                  clinicLocationTypePriority(second.placeType, query) ||
                second.population - first.population,
            )
        }
        const nominatimRequest = async () => {
          const url = new URL('https://nominatim.openstreetmap.org/search')
          url.searchParams.set('format', 'jsonv2')
          url.searchParams.set('countrycodes', 'id')
          url.searchParams.set('limit', '10')
          url.searchParams.set('addressdetails', '1')
          url.searchParams.set('extratags', '1')
          url.searchParams.set('q', normalizedQuery)
          const results = await fetchClinicJson(
            url,
            signal,
            'Nominatim OpenStreetMap',
            { headers: { 'Accept-Language': 'id' } },
          )
          return results
            .map((result, index) => {
              const latitude = Number(result.lat)
              const longitude = Number(result.lon)
              if (
                !Number.isFinite(latitude) ||
                !Number.isFinite(longitude) ||
                !isIndonesiaCoordinate(latitude, longitude)
              ) return null
              return {
                id: result.osm_id
                  ? `${result.osm_type ?? 'osm'}/${result.osm_id}`
                  : `nominatim/${index}/${latitude}/${longitude}`,
                label: result.display_name || result.name || query,
                cityName: clinicCityName(result.address ?? {}, query),
                detail: [result.type, result.class].filter(Boolean).join(' · '),
                latitude,
                longitude,
                population:
                  Number(result.extratags?.population) ||
                  Math.round(Number(result.importance || 0) * 1000),
                placeType:
                  result.addresstype ||
                  result.place_type ||
                  result.type ||
                  result.class,
              }
            })
            .filter(Boolean)
            .sort(
              (first, second) =>
                clinicLocationTypePriority(first.placeType, query) -
                  clinicLocationTypePriority(second.placeType, query) ||
                second.population - first.population,
            )
        }
        const [photonResult, nominatimResult] = await Promise.allSettled([
          photonRequest(),
          nominatimRequest(),
        ])
        if (signal.aborted) throw new DOMException('Permintaan dibatalkan.', 'AbortError')
        const providerErrors = [photonResult, nominatimResult]
          .filter((result) => result.status === 'rejected')
          .map((result) => result.reason)
        const remoteSuggestions = [photonResult, nominatimResult]
          .filter((result) => result.status === 'fulfilled')
          .flatMap((result) => result.value)
        if (!presetSuggestions.length && !remoteSuggestions.length && providerErrors.length) {
          throw new Error(
            providerErrors
              .map((error) => (error instanceof Error ? error.message : 'Gagal mencari lokasi.'))
              .join(' '),
          )
        }
        const normalizeSuggestion = (label) =>
          normalizeClinicPresetKey(label).replace(/^kabupaten\s+/, '')
        const isUrbanSuggestion = (placeType) =>
          ['city', 'town', 'municipality', 'county'].includes(
            String(placeType ?? '').toLocaleLowerCase('id-ID'),
          )
        const merged = [...presetSuggestions]
        for (const suggestion of remoteSuggestions.sort(
          (first, second) =>
            clinicLocationTypePriority(first.placeType, query) -
              clinicLocationTypePriority(second.placeType, query) ||
            second.population - first.population,
        )) {
          const cityKey = normalizeSuggestion(suggestion.cityName || suggestion.label)
          const duplicate = merged.some((existing) => {
            if (existing.id === suggestion.id) return true
            const existingCityKey = normalizeSuggestion(existing.cityName || existing.label)
            const isUrbanMatch =
              isUrbanSuggestion(suggestion.placeType) &&
              isUrbanSuggestion(existing.placeType) &&
              cityKey &&
              cityKey === existingCityKey
            return isUrbanMatch || normalizeSuggestion(existing.label) === normalizeSuggestion(suggestion.label)
          })
          if (!duplicate) merged.push(suggestion)
        }
        return merged
      }
      const geocodeClinicQuery = async (query, signal) => {
        const preset = getClinicLocationPreset(query)
        if (preset) return preset
        const biasPreset = findClinicPresetInQuery(query)
        const normalizedQuery = normalizeClinicLocationQuery(query)
        let photonError
        try {
          const url = new URL('https://photon.komoot.io/api/')
          url.searchParams.set('q', normalizedQuery)
          if (biasPreset) {
            url.searchParams.set('lat', String(biasPreset.latitude))
            url.searchParams.set('lon', String(biasPreset.longitude))
          }
          url.searchParams.set('limit', '10')
          addPhotonIndonesiaBounds(url)
          const data = await fetchClinicJson(url, signal, 'Photon')
          const feature = data.features
            ?.filter((candidate) => {
              const coordinates = candidate.geometry?.coordinates
              const candidateLatitude = Number(coordinates?.[1])
              const candidateLongitude = Number(coordinates?.[0])
              return (
                isIndonesiaCoordinate(candidateLatitude, candidateLongitude) &&
                (!biasPreset ||
                  distanceMeters(biasPreset, {
                    latitude: candidateLatitude,
                    longitude: candidateLongitude,
                  }) <= 80000)
              )
            })
            .sort(
              (first, second) => {
                const firstCoordinates = first.geometry?.coordinates ?? []
                const secondCoordinates = second.geometry?.coordinates ?? []
                const typePriority =
                  clinicLocationTypePriority(
                    first.properties?.place_type || first.properties?.type,
                    query,
                  ) -
                  clinicLocationTypePriority(
                    second.properties?.place_type || second.properties?.type,
                    query,
                  )
                if (typePriority) return typePriority
                if (!biasPreset) return 0
                return (
                  distanceMeters(biasPreset, {
                    latitude: Number(firstCoordinates[1]),
                    longitude: Number(firstCoordinates[0]),
                  }) -
                  distanceMeters(biasPreset, {
                    latitude: Number(secondCoordinates[1]),
                    longitude: Number(secondCoordinates[0]),
                  })
                )
              },
            )[0]
          const coordinates = feature?.geometry?.coordinates
          const longitude = Number(coordinates?.[0])
          const latitude = Number(coordinates?.[1])
          if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
            return {
              latitude,
              longitude,
              label: clinicSuggestionLabel(feature.properties ?? {}, normalizedQuery),
              cityName: clinicCityName(feature.properties ?? {}, query),
            }
          }
          photonError = new Error('Lokasi tidak ditemukan di Photon.')
        } catch (error) {
          if (signal.aborted || error.name === 'AbortError') throw error
          photonError = error
        }
        try {
          const url = new URL('https://nominatim.openstreetmap.org/search')
          url.searchParams.set('format', 'jsonv2')
          url.searchParams.set('countrycodes', 'id')
          url.searchParams.set('limit', '5')
          url.searchParams.set('addressdetails', '1')
          if (biasPreset) {
            const latitudeDelta = 0.8
            const longitudeDelta =
              latitudeDelta /
              Math.max(Math.cos((biasPreset.latitude * Math.PI) / 180), 0.2)
            url.searchParams.set(
              'viewbox',
              [
                biasPreset.longitude - longitudeDelta,
                biasPreset.latitude + latitudeDelta,
                biasPreset.longitude + longitudeDelta,
                biasPreset.latitude - latitudeDelta,
              ].join(','),
            )
          }
          url.searchParams.set('q', normalizedQuery)
          const results = await fetchClinicJson(
            url,
            signal,
            'Nominatim OpenStreetMap',
            { headers: { 'Accept-Language': 'id' } },
          )
          const result = results
            .filter((candidate) =>
              isIndonesiaCoordinate(Number(candidate.lat), Number(candidate.lon)) &&
              (!biasPreset ||
                distanceMeters(biasPreset, {
                  latitude: Number(candidate.lat),
                  longitude: Number(candidate.lon),
                }) <= 80000),
            )
            .sort(
              (first, second) => {
                const typePriority =
                  clinicLocationTypePriority(
                    first.addresstype || first.place_type || first.type || first.class,
                    query,
                  ) -
                  clinicLocationTypePriority(
                    second.addresstype || second.place_type || second.type || second.class,
                    query,
                  )
                if (typePriority) return typePriority
                if (!biasPreset) {
                  return Number(second.importance || 0) - Number(first.importance || 0)
                }
                return (
                  distanceMeters(biasPreset, {
                    latitude: Number(first.lat),
                    longitude: Number(first.lon),
                  }) -
                  distanceMeters(biasPreset, {
                    latitude: Number(second.lat),
                    longitude: Number(second.lon),
                  })
                )
              },
            )[0]
          if (
            result &&
            Number.isFinite(Number(result.lat)) &&
            Number.isFinite(Number(result.lon))
          ) {
            return {
              latitude: Number(result.lat),
              longitude: Number(result.lon),
              label: result.display_name || result.name || query,
              cityName: clinicCityName(result.address ?? {}, query),
            }
          }
          throw new Error('Lokasi tidak ditemukan di Nominatim.')
        } catch (error) {
          if (signal.aborted || error.name === 'AbortError') throw error
          throw new Error(
            `Lokasi tidak ditemukan. Photon: ${photonError instanceof Error ? photonError.message : 'gagal'}. Nominatim: ${error instanceof Error ? error.message : 'gagal'}.`,
          )
        }
      }
      const parseClinicPlace = (element, center) => {
        const tags = element.tags ?? {}
        const latitude = Number(element.lat ?? element.center?.lat)
        const longitude = Number(element.lon ?? element.center?.lon)
        if (
          !Number.isFinite(latitude) ||
          !Number.isFinite(longitude) ||
          !isIndonesiaCoordinate(latitude, longitude)
        ) return null
        const emergency =
          tags.emergency === 'yes' ||
          tags['emergency:veterinary'] === 'yes' ||
          /emergency|darurat|24\s*jam|igd|siaga/i.test(tags.name ?? '')
        const baseCategory = classifyAndValidatePlace(tags)
        if (!baseCategory) return null
        const category = baseCategory === 'Klinik' && emergency ? 'Darurat' : baseCategory
        const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ')
        const locality = [tags['addr:suburb'], tags['addr:city'], tags['addr:state']].filter(Boolean).join(', ')
        const address =
          tags['addr:full'] ||
          [street, locality].filter(Boolean).join(', ') ||
          tags['addr:place'] ||
          tags['addr:street'] ||
          'Alamat tidak dicantumkan di OpenStreetMap'
        const distanceKm = distanceMeters(center, { latitude, longitude }) / 1000
        if (distanceKm > clinicSearchRadiusKm) return null
        const name = String(tags.name ?? '').trim()
        return {
          id: `${element.type}/${element.id}`,
          category,
          name:
            name ||
            clinicFallbackName(
              category,
              tags['addr:street'] || tags['addr:place'],
              locality,
              latitude,
              longitude,
            ),
          address,
          phone: tags['contact:phone'] || tags.phone || tags['contact:mobile'] || '',
          openingHours: tags.opening_hours || '',
          openingStatus: clinicOpeningStatus(tags.opening_hours || ''),
          latitude,
          longitude,
          distanceKm,
        }
      }
      const sortClinicsFrom = (center) => {
        state.clinics = clinicPlaces
          .map((place) => ({
            ...place,
            distanceKm: distanceMeters(center, place) / 1000,
          }))
          .filter(
            (place) =>
              isValidPetPlace(place) &&
              place.distanceKm <= clinicPhotonRadiusKm,
          )
          .sort((first, second) => first.distanceKm - second.distanceKm)
      }
      const curatedClinicsAt = (center) =>
        CURATED_CLINIC_FALLBACK
          .map((place) => ({
            ...place,
            distanceKm: distanceMeters(center, place) / 1000,
            openingStatus: clinicOpeningStatus(place.openingHours),
          }))
          .filter(
            (place) =>
              isValidPetPlace(place) &&
              place.distanceKm <= clinicSearchRadiusKm,
          )
      const clinicCacheDuration = 15 * 60 * 1000
      const restoreClinicCache = (center, source) => {
        if (!clinicCache || Date.now() - clinicCache.timestamp >= clinicCacheDuration) {
          clinicCache = null
          return false
        }
        if (distanceMeters(center, clinicCache.center) >= 300) return false
        if (
          source === 'manual' &&
          clinicCache.locationLabel !== activeLocationLabel
        ) return false
        clinicPlaces = clinicCache.places
        state.clinicCenter = center
        state.clinicSearchCenter = center
        sortClinicsFrom(center)
        state.clinicsLoaded = true
        state.clinicLoading = false
        state.clinicError = ''
        state.clinicErrorStage = ''
        return true
      }
      const saveClinicCache = (center, places) => {
        clinicCache = {
          center: { latitude: center.latitude, longitude: center.longitude },
          timestamp: Date.now(),
          locationLabel: activeLocationLabel,
          places,
        }
      }
      const fetchOverpass = async (query, signal) => {
        const endpoints = [
          'https://overpass-api.de/api/interpreter',
          'https://overpass.kumi.systems/api/interpreter',
          'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
        ]
        const requestControllers = []
        const failures = []
        let emptyResponses = 0
        const attempts = endpoints.map((endpoint) => {
          const requestController = new AbortController()
          requestControllers.push(requestController)
          const abortRequest = () => requestController.abort()
          signal.addEventListener('abort', abortRequest, { once: true })
          return (async () => {
            const timeout = window.setTimeout(abortRequest, 14000)
            try {
              const response = await fetch(endpoint, {
                method: 'POST',
                headers: {
                  Accept: 'application/json',
                  'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
                },
                body: `data=${encodeURIComponent(query)}`,
                signal: requestController.signal,
              })
              if (!response.ok) {
                throw new Error(`Mirror Overpass merespons HTTP ${response.status}.`)
              }
              const data = await readServiceJson(response, 'Overpass OpenStreetMap')
              if (!Array.isArray(data.elements)) {
                throw new Error('Respons Overpass tidak berisi daftar tempat.')
              }
              if (!data.elements.length) {
                emptyResponses += 1
                throw new Error('Mirror Overpass tidak menemukan tempat di radius ini.')
              }
              return data
            } catch (error) {
              if (signal.aborted) throw new DOMException('Permintaan dibatalkan.', 'AbortError')
              const failure = requestController.signal.aborted
                ? new Error('Waktu permintaan mirror Overpass habis.')
                : error
              failures.push(failure)
              throw failure
            } finally {
              window.clearTimeout(timeout)
              signal.removeEventListener('abort', abortRequest)
            }
          })()
        })
        try {
          return await Promise.any(attempts)
        } catch {
          if (signal.aborted) throw new DOMException('Permintaan dibatalkan.', 'AbortError')
          if (emptyResponses) return { elements: [] }
          throw new Error(
            failures.map((error) => error.message).join(' · ') ||
              'Semua mirror Overpass sementara tidak tersedia.',
          )
        } finally {
          requestControllers.forEach((requestController) => requestController.abort())
        }
      }
      const clinicOverpassQuery = (center) => {
        const latitude = center.latitude.toFixed(6)
        const longitude = center.longitude.toFixed(6)
        const radiusMeters = clinicSearchRadiusKm * 1000
        const namePattern =
          '(pet|klinik\\s*hewan|dokter\\s*hewan|drh|vet|puskeswan|grooming|kucing|cat)'
        return `[out:json][timeout:12];(nwr["amenity"~"veterinary|animal_boarding|animal_shelter",i](around:${radiusMeters},${latitude},${longitude});nwr["shop"~"pet|pet_grooming|pet_food",i](around:${radiusMeters},${latitude},${longitude});nwr["name"~"${namePattern}",i](around:${radiusMeters},${latitude},${longitude}););out center 100;`
      }
      const parsePhotonPlaces = (features, center) => {
        const places = []
        for (const feature of features) {
          const coordinates = feature.geometry?.coordinates
          const longitude = Number(coordinates?.[0])
          const latitude = Number(coordinates?.[1])
          if (
            !Number.isFinite(latitude) ||
            !Number.isFinite(longitude) ||
            !isIndonesiaCoordinate(latitude, longitude)
          ) continue
          const properties = feature.properties ?? {}
          const originalName = String(properties.name ?? '').trim()
          const category = classifyAndValidatePlace({
            ...properties,
            name: originalName,
          })
          if (!category) continue
          const emergency =
            category === 'Klinik' &&
            (properties.emergency === 'yes' || /emergency|darurat|24\s*jam|igd|siaga/i.test(originalName))
          const displayCategory = emergency ? 'Darurat' : category
          const distanceKm = distanceMeters(center, { latitude, longitude }) / 1000
          if (distanceKm > clinicPhotonRadiusKm) continue
          const area = [properties.district, properties.city, properties.state].filter(Boolean).join(', ')
          const name =
            originalName ||
            clinicFallbackName(displayCategory, properties.street, area, latitude, longitude)
          const address = [
            [properties.housenumber, properties.street].filter(Boolean).join(' '),
            properties.district,
            properties.city,
            properties.state,
            properties.postcode,
          ]
            .filter(Boolean)
            .join(', ')
          const osmId = properties.osm_id
            ? `${properties.osm_type ?? 'osm'}/${properties.osm_id}`
            : `${name.toLocaleLowerCase('id-ID')}/${latitude.toFixed(4)}/${longitude.toFixed(4)}`
          places.push({
            id: `photon/${osmId}`,
            category: displayCategory,
            name,
            address: address || properties.name || 'Alamat tidak dicantumkan',
            phone: properties.phone || properties['contact:phone'] || '',
            openingHours: properties.opening_hours || '',
            openingStatus: clinicOpeningStatus(properties.opening_hours || ''),
            latitude,
            longitude,
            distanceKm,
          })
        }
        return places
      }
      const fetchPhotonPlaces = async (center, signal) => {
        const searches = [
          'petshop',
          'pet shop',
          'klinik hewan',
          'dokter hewan',
          'grooming',
          'kucing',
        ]
        const results = await Promise.allSettled(
          searches.map(async (query) => {
            const requestController = new AbortController()
            const abortRequest = () => requestController.abort()
            signal.addEventListener('abort', abortRequest, { once: true })
            const timeout = window.setTimeout(abortRequest, 7000)
            try {
              const url = new URL('https://photon.komoot.io/api/')
              url.searchParams.set('q', query)
              url.searchParams.set('lat', String(center.latitude))
              url.searchParams.set('lon', String(center.longitude))
              url.searchParams.set('limit', '25')
              const response = await fetch(url, { signal: requestController.signal })
              if (!response.ok) throw new Error(`Photon merespons HTTP ${response.status}.`)
              const data = await readServiceJson(response, 'Photon')
              return parsePhotonPlaces(data.features ?? [], center)
            } catch (error) {
              if (signal.aborted) throw new DOMException('Permintaan dibatalkan.', 'AbortError')
              if (requestController.signal.aborted) {
                throw new Error('Waktu permintaan Photon habis.')
              }
              throw error
            } finally {
              window.clearTimeout(timeout)
              signal.removeEventListener('abort', abortRequest)
            }
          }),
        )
        if (signal.aborted) throw new DOMException('Permintaan dibatalkan.', 'AbortError')
        const successfulResults = results.filter((result) => result.status === 'fulfilled')
        if (!successfulResults.length) {
          const failure = results.find((result) => result.status === 'rejected')
          throw new Error(
            failure?.reason instanceof Error
              ? `Overpass tidak tersedia dan pencarian cadangan Photon gagal: ${failure.reason.message}`
              : 'Overpass dan pencarian cadangan Photon tidak tersedia.',
          )
        }
        const uniquePlaces = new Map()
        for (const result of successfulResults) {
          for (const place of result.value) {
            const key = `${place.name.toLocaleLowerCase('id-ID')}/${place.latitude.toFixed(4)}/${place.longitude.toFixed(4)}`
            if (!uniquePlaces.has(key)) uniquePlaces.set(key, place)
          }
        }
        return [...uniquePlaces.values()]
      }
      const fetchNominatimPlaces = async (center, locationQuery, categories, signal) => {
        const searches = [
          { query: 'klinik hewan', category: 'Klinik' },
          { query: 'dokter hewan', category: 'Klinik' },
          { query: 'petshop', category: 'Pet shop' },
          { query: 'grooming kucing', category: 'Grooming' },
        ].filter((search) => categories.includes(search.category))
        const latitudeDelta = clinicSearchRadiusKm / 111.32
        const longitudeDelta =
          clinicSearchRadiusKm /
          (111.32 * Math.max(Math.cos((center.latitude * Math.PI) / 180), 0.15))
        const viewbox = [
          center.longitude - longitudeDelta,
          center.latitude + latitudeDelta,
          center.longitude + longitudeDelta,
          center.latitude - latitudeDelta,
        ].join(',')
        const places = []
        const failures = []
        const searchResults = await Promise.allSettled(
          searches.map(async ({ query }, index) => {
            if (signal.aborted) throw new DOMException('Permintaan dibatalkan.', 'AbortError')
            if (index > 0) {
              await new Promise((resolve, reject) => {
                const timeout = window.setTimeout(() => {
                  signal.removeEventListener('abort', abort)
                  resolve()
                }, index * 1000)
                const abort = () => {
                  window.clearTimeout(timeout)
                  signal.removeEventListener('abort', abort)
                  reject(new DOMException('Permintaan dibatalkan.', 'AbortError'))
                }
                signal.addEventListener('abort', abort, { once: true })
              })
            }
            const url = new URL('https://nominatim.openstreetmap.org/search')
            url.searchParams.set('format', 'jsonv2')
            url.searchParams.set('countrycodes', 'id')
            url.searchParams.set('limit', '10')
            url.searchParams.set('addressdetails', '1')
            url.searchParams.set('extratags', '1')
            url.searchParams.set('viewbox', viewbox)
            url.searchParams.set('bounded', '0')
            url.searchParams.set('q', [query, locationQuery].filter(Boolean).join(' '))
            return fetchClinicJson(
              url,
              signal,
              'Nominatim OpenStreetMap',
              { headers: { 'Accept-Language': 'id' } },
              2500,
            )
          }),
        )
        if (signal.aborted) throw new DOMException('Permintaan dibatalkan.', 'AbortError')
        let successfulSearches = 0
        for (const searchResult of searchResults) {
          if (searchResult.status === 'rejected') {
            failures.push(searchResult.reason)
            continue
          }
          successfulSearches += 1
          for (const result of searchResult.value) {
            const latitude = Number(result.lat)
            const longitude = Number(result.lon)
            if (
              !Number.isFinite(latitude) ||
              !Number.isFinite(longitude) ||
              !isIndonesiaCoordinate(latitude, longitude)
            ) continue
            const distanceKm = distanceMeters(center, { latitude, longitude }) / 1000
            if (distanceKm > clinicSearchRadiusKm) continue
            const addressData = result.address ?? {}
            const road = [
              addressData.house_number,
              addressData.road || addressData.pedestrian || addressData.footway,
            ]
              .filter(Boolean)
              .join(' ')
            const locality = [
              addressData.neighbourhood,
              addressData.suburb,
              addressData.city_district,
              addressData.city || addressData.town || addressData.village,
              addressData.county,
              addressData.state,
            ]
              .filter((part, index, parts) => part && parts.indexOf(part) === index)
              .join(', ')
            const name = String(result.name ?? '').trim()
            const placeCategory = classifyAndValidatePlace({
              ...(result.extratags ?? {}),
              name,
              type: result.type,
              category: result.category,
            })
            if (!placeCategory) continue
            const openingHours = result.extratags?.opening_hours || ''
            places.push({
              id: `nominatim/${result.osm_type ?? 'place'}/${result.osm_id ?? `${latitude}/${longitude}`}`,
              category: placeCategory,
              name:
                name ||
                clinicFallbackName(placeCategory, road, locality, latitude, longitude),
              address:
                result.display_name ||
                [road, locality].filter(Boolean).join(', ') ||
                'Alamat tidak dicantumkan',
              phone:
                result.extratags?.phone ||
                result.extratags?.['contact:phone'] ||
                '',
              openingHours,
              openingStatus: clinicOpeningStatus(openingHours),
              latitude,
              longitude,
              distanceKm,
            })
          }
        }
        if (!successfulSearches) {
          throw new Error(
            failures.map((error) => error.message).join(' · ') ||
              'Pencarian Nominatim sementara tidak tersedia.',
          )
        }
        return places
      }
      const mergeClinicPlaces = (groups) => {
        const merged = []
        const normalizeName = (name) =>
          String(name ?? '')
            .toLocaleLowerCase('id-ID')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]/g, '')
        const similarNames = (first, second) => {
          const a = normalizeName(first)
          const b = normalizeName(second)
          if (!a || !b) return false
          if (a === b || a.includes(b) || b.includes(a)) return true
          const firstTokens = new Set(String(first).toLocaleLowerCase('id-ID').match(/[a-z0-9]+/g) ?? [])
          const secondTokens = new Set(String(second).toLocaleLowerCase('id-ID').match(/[a-z0-9]+/g) ?? [])
          const overlap = [...firstTokens].filter((token) => secondTokens.has(token)).length
          return overlap > 0 && overlap / Math.max(firstTokens.size, secondTokens.size) >= 0.8
        }
        const score = (place) =>
          (place.name.includes(' · ') ? 0 : 3) +
          Math.min(place.name.length, 80) / 80 +
          Number(Boolean(place.phone)) +
          Number(Boolean(place.openingHours)) +
          Number(place.address && !place.address.startsWith('Alamat tidak'))
        for (const places of groups) {
          for (const place of places) {
            const duplicateIndex = merged.findIndex((candidate) => {
              const distance = distanceMeters(candidate, place)
              return distance < 50 || (distance < 1000 && similarNames(candidate.name, place.name))
            })
            if (duplicateIndex < 0) {
              merged.push(place)
              continue
            }
            const existing = merged[duplicateIndex]
            const preferred = score(place) > score(existing) ? place : existing
            const other = preferred === existing ? place : existing
            merged[duplicateIndex] = {
              ...other,
              ...preferred,
              phone: preferred.phone || other.phone,
              openingHours: preferred.openingHours || other.openingHours,
              rating: preferred.rating ?? other.rating,
              address:
                preferred.address && !preferred.address.startsWith('Alamat tidak')
                  ? preferred.address
                  : other.address,
            }
          }
        }
        return merged
      }
      const mergeLiveAndCuratedPlaces = (liveGroups, center) => {
        const livePlaces = mergeClinicPlaces(liveGroups)
        return livePlaces.length < 5
          ? mergeClinicPlaces([...liveGroups, curatedClinicsAt(center)])
          : livePlaces
      }
      const loadClinicsAt = async (center, source = 'gps') => {
        clinicRequestController?.abort()
        const controller = new AbortController()
        clinicRequestController = controller
        const requestId = ++clinicRequestId
        lastClinicFetchCenter = center
        lastClinicFetchSource = source
        state.clinicLocationSource = source
        state.clinicCenter = center
        state.clinicSearchCenter = center
        if (restoreClinicCache(center, source) && state.clinics.length > 0) {
          clinicRequestController = undefined
          window.R()
          return
        }
        clinicPlaces = []
        sortClinicsFrom(center)
        state.clinicLoading = true
        state.clinicLocating = false
        state.clinicsLoaded = clinicPlaces.length > 0
        state.clinicError = ''
        state.clinicErrorStage = ''
        const locationQuery =
          source === 'manual'
            ? activeLocationCity || activeLocationLabel || state.clinicQuery.trim()
            : ''
        window.R()
        try {
          const sourceResults = new Map()
          const sources = [
            {
              name: 'Overpass',
              fetch: async () => {
                const data = await fetchOverpass(
                  clinicOverpassQuery(center),
                  controller.signal,
                )
                return data.elements
                  .map((element) => parseClinicPlace(element, center))
                  .filter(Boolean)
              },
            },
            {
              name: 'Photon',
              fetch: () => fetchPhotonPlaces(center, controller.signal),
            },
            {
              name: 'Nominatim',
              fetch: () =>
                fetchNominatimPlaces(
                  center,
                  locationQuery,
                  ['Klinik', 'Pet shop', 'Grooming'],
                  controller.signal,
                ),
            },
            {
              name: 'Google Places / Gemini Search',
              fetch: async () => {
                const directoryCity =
                  locationQuery || 'area berdasarkan lokasi GPS pengguna'
                const directoryPlaces = import.meta.env.VITE_GOOGLE_MAPS_API_KEY
                  ? await searchPetPlacesRealTime({
                      query: state.clinicQuery.trim() || locationQuery,
                      lat: center.latitude,
                      lon: center.longitude,
                      cityName: locationQuery,
                      signal: controller.signal,
                    })
                  : (await fetchPetDirectoryByCity(
                      directoryCity,
                      center.latitude,
                      center.longitude,
                      controller.signal,
                    )).map((place) => ({
                      ...place,
                      openingHours: place.hours || '',
                    }))
                const resolvedPlaces = await Promise.allSettled(
                  directoryPlaces.map(async (place, index) => {
                    const category = classifyAndValidatePlace({
                      name: place.name,
                      category: place.category,
                    })
                    if (!category) return null
                    let latitude =
                      place.lat === null || place.lat === '' ? NaN : Number(place.lat)
                    let longitude =
                      place.lon === null || place.lon === '' ? NaN : Number(place.lon)
                    let distanceKm =
                      Number.isFinite(latitude) &&
                      Number.isFinite(longitude) &&
                      isIndonesiaCoordinate(latitude, longitude)
                        ? distanceMeters(center, { latitude, longitude }) / 1000
                        : Infinity
                    if (
                      !Number.isFinite(latitude) ||
                      !Number.isFinite(longitude) ||
                      !isIndonesiaCoordinate(latitude, longitude) ||
                      distanceKm > clinicPhotonRadiusKm
                    ) {
                      const location = await geocodeClinicQuery(
                        [place.name, place.address, directoryCity].filter(Boolean).join(', '),
                        controller.signal,
                      )
                      latitude = Number(location.latitude)
                      longitude = Number(location.longitude)
                      distanceKm =
                        distanceMeters(center, { latitude, longitude }) / 1000
                    }
                    if (
                      !isIndonesiaCoordinate(latitude, longitude) ||
                      distanceKm > clinicPhotonRadiusKm
                    ) return null
                    const rating =
                      place.rating === null || place.rating === ''
                        ? null
                        : Number(place.rating)
                    return {
                      id:
                        place.id ||
                        `directory/${index}/${latitude.toFixed(5)}/${longitude.toFixed(5)}`,
                      category,
                      name: place.name,
                      address: place.address || 'Alamat tidak dicantumkan',
                      phone: '',
                      openingHours: place.openingHours || place.hours || '',
                      openingStatus: clinicOpeningStatus(
                        place.openingHours || place.hours || '',
                      ),
                      rating: Number.isFinite(rating) ? rating : null,
                      latitude,
                      longitude,
                      distanceKm,
                    }
                  }),
                )
                if (controller.signal.aborted) {
                  throw controller.signal.reason ?? new DOMException('Aborted', 'AbortError')
                }
                const failedGeocodes = resolvedPlaces.filter(
                  (result) => result.status === 'rejected',
                )
                if (failedGeocodes.length) {
                  console.warn(
                    `${failedGeocodes.length} hasil direktori tidak dapat di-geocode.`,
                    failedGeocodes[0].reason,
                  )
                }
                return resolvedPlaces
                  .filter((result) => result.status === 'fulfilled')
                  .map((result) => result.value)
                  .filter(Boolean)
              },
            },
          ]
          const outcomes = await Promise.allSettled(
            sources.map(async (sourceTask) => {
              try {
                const places = await sourceTask.fetch()
                if (requestId !== clinicRequestId || controller.signal.aborted) {
                  return { success: false, places: [] }
                }
                sourceResults.set(sourceTask.name, places)
                clinicPlaces = mergeLiveAndCuratedPlaces(
                  [...sourceResults.values()],
                  center,
                )
                sortClinicsFrom(center)
                if (clinicPlaces.length) {
                  state.clinicsLoaded = true
                  state.clinicError = ''
                  state.clinicErrorStage = ''
                  window.R()
                }
                return { success: true, places }
              } catch (error) {
                if (controller.signal.aborted || error.name === 'AbortError') {
                  return { success: false, places: [] }
                }
                console.warn(`Pencarian tempat ${sourceTask.name} tidak tersedia.`, error)
                return { success: false, places: [] }
              }
            }),
          )
          if (requestId !== clinicRequestId || controller.signal.aborted) return
          const successfulSources = outcomes.filter(
            (outcome) =>
              outcome.status === 'fulfilled' &&
              outcome.value.success,
          ).length
          clinicPlaces = mergeLiveAndCuratedPlaces(
            [...sourceResults.values()],
            center,
          )
          const activeCenter = center
          state.clinicCenter = activeCenter
          state.clinicSearchCenter = activeCenter
          sortClinicsFrom(activeCenter)
          state.clinicsLoaded =
            successfulSources > 0 || state.clinics.length > 0
          state.clinicLoading = false
          state.clinicError =
            successfulSources || state.clinics.length
              ? ''
              : 'Pencarian tempat sementara tidak tersedia. Coba geser peta atau ulangi beberapa saat lagi.'
          state.clinicErrorStage = state.clinicError ? 'places' : ''
          if (successfulSources || clinicPlaces.length) saveClinicCache(center, clinicPlaces)
        } catch (error) {
          if (error.name === 'AbortError' || requestId !== clinicRequestId) return
          console.error('Pencarian tempat Klinik tidak dapat diselesaikan.', error)
          state.clinicLoading = false
          state.clinicsLoaded = false
          state.clinicErrorStage = 'places'
          state.clinicError =
            'Pencarian tempat sementara tidak tersedia. Coba geser peta atau ulangi beberapa saat lagi.'
        } finally {
          if (requestId === clinicRequestId) {
            clinicRequestController = undefined
            window.R()
          }
        }
      }
      window.clinicSearchArea = (latitude, longitude) => {
        const center = { latitude: Number(latitude), longitude: Number(longitude) }
        if (!Number.isFinite(center.latitude) || !Number.isFinite(center.longitude)) {
          window.toast('Titik tengah peta tidak valid. Geser peta lalu coba lagi.')
          return
        }
        clinicSuggestionRequestId += 1
        window.clearTimeout(clinicSuggestionTimer)
        clinicSuggestionController?.abort()
        clinicSuggestionController = undefined
        clinicMapUserMoved = false
        clinicMapSelectedPlaceId = null
        state.clinicQuery = ''
        state.clinicSuggestions = []
        state.clinicSuggestionsLoading = false
        state.clinicSuggestionError = ''
        state.clinicSuggestionQuery = ''
        state.clinicSearchCenter = center
        state.clinicRoute = null
        clinicRouteRequestId += 1
        clinicRouteController?.abort()
        clinicRouteController = undefined
        void loadClinicsAt(center, 'manual')
      }
      window.clinicMapCenterChanged = (latitude, longitude) => {
        const center = { latitude: Number(latitude), longitude: Number(longitude) }
        if (Number.isFinite(center.latitude) && Number.isFinite(center.longitude)) {
          state.clinicSearchCenter = center
        }
      }
      const selectClinicSearchLocation = (
        center,
        query,
        locationLabel = query,
        cityName = query,
      ) => {
        clinicLocationRequestId += 1
        clinicMapUserMoved = false
        clinicMapSelectedPlaceId = null
        clinicRouteRequestId += 1
        clinicRouteController?.abort()
        clinicRouteController = undefined
        state.clinicRoute = null
        state.clinicQuery = query
        state.clinicFilter = 'Semua'
        activeLocationLabel = locationLabel
        activeLocationCity =
          String(cityName || query)
            .replace(/^Kota\s+/i, '')
            .split(',')[0]
            .trim() || query
        state.clinicSuggestions = []
        state.clinicSuggestionsLoading = false
        state.clinicSuggestionError = ''
        state.clinicSuggestionQuery = ''
        state.clinicSearchCenter = center
        state.clinicLocationSource = 'manual'
        void loadClinicsAt(center, 'manual')
        if (clinicMap) {
          clinicMapUserMoved = true
          noteClinicMapProgrammaticMove(clinicMap, center, 13)
          clinicMap.flyTo(
            [center.latitude, center.longitude],
            13,
            { duration: 0.8 },
          )
        }
      }
      const clinicFallbackCoords = { latitude: -7.2575, longitude: 112.7521 }
      let clinicLocationRequestId = 0
      const requestUserClinicLocation = () => {
        const requestId = ++clinicLocationRequestId
        if (!navigator.geolocation) {
          state.userLocation = { ...clinicFallbackCoords }
          state.clinicLocationSource = 'default'
          state.clinicLocating = false
          window.R()
          return
        }
        navigator.geolocation.getCurrentPosition(
          (position) => {
            if (requestId !== clinicLocationRequestId) return
            const manualSearchActive = state.clinicLocationSource === 'manual'
            state.userLocation = {
              latitude: position.coords.latitude,
              longitude: position.coords.longitude,
            }
            if (!manualSearchActive) state.clinicLocationSource = 'gps'
            state.clinicLocating = false
            window.R()
          },
          (error) => {
            if (requestId !== clinicLocationRequestId) return
            const manualSearchActive = state.clinicLocationSource === 'manual'
            if (error.code === 1 || error.code === 2) {
              state.userLocation = { ...clinicFallbackCoords }
              state.clinicError = ''
              state.clinicErrorStage = ''
              if (!manualSearchActive) state.clinicLocationSource = 'default'
            } else {
              if (!manualSearchActive) {
                state.userLocation = null
                state.clinicError =
                  'Lokasi GPS belum tersedia. Tekan ikon GPS untuk mencoba lagi.'
                state.clinicErrorStage = 'geolocation'
              }
            }
            state.clinicLocating = false
            window.R()
          },
          locationOptions,
        )
      }
      const syncClinicData = () => {
        const shouldLoad =
          activeUser &&
          isReady &&
          state.tab === 3 &&
          state.sub[1] === 2
        if (!shouldLoad) {
          if (clinicViewActive) {
            clinicViewActive = false
            cancelClinicRequest()
          }
          return
        }
        if (!clinicViewActive) {
          clinicViewActive = true
          if (!state.userLocation) {
            state.clinicLocationSource = 'gps'
            state.clinicLocating = true
            state.clinicError = ''
            state.clinicErrorStage = ''
            requestUserClinicLocation()
            window.R()
            return
          }
        }
        if (state.clinicLocationSource === 'manual') {
          if (
            !state.clinicLoading &&
            !state.clinicsLoaded &&
            !state.clinicError &&
            state.clinicCenter
          ) {
            void loadClinicsAt(state.clinicCenter, 'manual')
          }
          return
        }
        if (!state.userLocation) return
        const center = {
          latitude: Number(state.userLocation.latitude),
          longitude: Number(state.userLocation.longitude),
        }
        state.clinicCenter = center
        state.clinicSearchCenter = center
        sortClinicsFrom(center)
        const changed =
          !lastClinicFetchCenter ||
          lastClinicFetchSource !== state.clinicLocationSource ||
          distanceMeters(lastClinicFetchCenter, center) > 300
        if (!state.clinicLoading && changed) {
          void loadClinicsAt(center, state.clinicLocationSource || 'gps')
        }
      }
      window.clinicSelectPlace = (clinicId) => {
        const clinic = state.clinics?.find((place) => place.id === clinicId)
        if (!clinic || !Number.isFinite(clinic.latitude) || !Number.isFinite(clinic.longitude)) return
        clinicMapSelectedPlaceId = clinicId
        clinicMapUserMoved = true
        state.clinicRoute = null
        clinicRouteController?.abort()
        clinicRouteController = undefined
        clinicRouteRequestId += 1
        window.R()
        const marker = clinicMapPlaceMarkers?.get(clinicId)
        if (!clinicMap || !marker) return
        const target = marker.getLatLng()
        const zoom = Math.max(15, clinicMap.getZoom())
        noteClinicMapProgrammaticMove(clinicMap, target, zoom)
        clinicMap.flyTo(target, zoom, { duration: 0.8 })
        marker.openPopup()
      }
      window.clinicRoute = async (clinicId) => {
        const clinic = state.clinics?.find((place) => place.id === clinicId)
        if (!clinic || !Number.isFinite(clinic.latitude) || !Number.isFinite(clinic.longitude)) {
          window.toast('Koordinat tempat tidak tersedia. Coba muat ulang daftar klinik.')
          return
        }
        clinicMapSelectedPlaceId = clinicId
        clinicMapUserMoved = true
        const center =
          state.userLocation ??
          (state.clinicCenter
            ? {
                latitude: state.clinicCenter.latitude,
                longitude: state.clinicCenter.longitude,
              }
            : null)
        if (!center) {
          window.toast('Lokasi pengguna belum tersedia untuk membuat rute.')
          return
        }
        clinicRouteController?.abort()
        const controller = new AbortController()
        clinicRouteController = controller
        const requestId = ++clinicRouteRequestId
        const directDistance = distanceMeters(center, clinic)
        state.clinicRoute = {
          targetId: clinic.id,
          coordinates: [
            [Number(center.longitude), Number(center.latitude)],
            [clinic.longitude, clinic.latitude],
          ],
          distanceMeters: directDistance,
          durationSeconds: (directDistance / 1.25) * 1.35,
          fallback: true,
          message: 'Jalur langsung sementara; rute jalan belum tersedia.',
        }
        window.R()
        const timeout = window.setTimeout(() => controller.abort(), 9000)
        try {
          const routeUrl =
            `https://router.project-osrm.org/route/v1/driving/` +
            `${center.longitude},${center.latitude};${clinic.longitude},${clinic.latitude}` +
            '?overview=full&geometries=geojson'
          const response = await fetch(routeUrl, { signal: controller.signal })
          if (!response.ok) throw new Error(`Layanan rute merespons HTTP ${response.status}.`)
          const result = await readServiceJson(response, 'Layanan rute')
          const route = result.routes?.[0]
          if (!route?.geometry?.coordinates?.length) throw new Error('Rute jalan tidak ditemukan.')
          if (clinicRouteRequestId !== requestId) return
          state.clinicRoute = {
            targetId: clinic.id,
            coordinates: route.geometry.coordinates,
            distanceMeters: route.distance,
            durationSeconds: route.duration,
            fallback: false,
            message: '',
          }
          window.R()
        } catch (error) {
          if (clinicRouteRequestId !== requestId || error.name === 'AbortError') return
          console.warn('Rute jalan Klinik tidak tersedia; garis langsung tetap ditampilkan.', error)
          state.clinicRoute = {
            ...state.clinicRoute,
            message: 'Rute jalan tidak tersedia; menampilkan garis langsung.',
          }
          window.R()
        } finally {
          window.clearTimeout(timeout)
          if (clinicRouteRequestId === requestId) clinicRouteController = undefined
        }
      }
      window.clinicSetFilter = (filter) => {
        state.clinicFilter = filter
        window.R()
      }
      window.clinicClearRoute = () => {
        clinicRouteRequestId += 1
        clinicRouteController?.abort()
        clinicRouteController = undefined
        state.clinicRoute = null
        window.R()
      }
      window.clinicQueryChanged = (value) => {
        state.clinicQuery = value
        const query = value.trim()
        if (!query) activeLocationLabel = ''
        clinicSuggestionRequestId += 1
        window.clearTimeout(clinicSuggestionTimer)
        clinicSuggestionTimer = undefined
        clinicSuggestionController?.abort()
        clinicSuggestionController = undefined
        state.clinicSuggestions = []
        state.clinicSuggestionsLoading = false
        state.clinicSuggestionError = ''
        state.clinicSuggestionQuery = query
        document.querySelector('#clinic-suggestions')?.replaceChildren()
        if (
          state.clinicLocationSource === 'manual' &&
          state.clinicLoading &&
          !state.clinicCenter
        ) {
          clinicRequestController?.abort()
          clinicRequestController = undefined
          clinicRequestId += 1
          state.clinicLoading = false
        }
        if (query.length >= 3) {
          const requestId = clinicSuggestionRequestId
          clinicSuggestionTimer = window.setTimeout(async () => {
            if (requestId !== clinicSuggestionRequestId) return
            const controller = new AbortController()
            clinicSuggestionController = controller
            state.clinicSuggestionsLoading = true
            window.R()
            try {
              const suggestions = await fetchClinicSuggestions(query, controller.signal)
              if (requestId !== clinicSuggestionRequestId || controller.signal.aborted) return
              state.clinicSuggestions = suggestions
            } catch (error) {
              if (error.name === 'AbortError' || requestId !== clinicSuggestionRequestId) return
              state.clinicSuggestionError = 'Saran lokasi tidak tersedia. Tekan Cari untuk mencoba pencarian langsung.'
            } finally {
              if (requestId === clinicSuggestionRequestId) {
                state.clinicSuggestionsLoading = false
                clinicSuggestionController = undefined
                window.R()
              }
            }
          }, 400)
        }
        if (query) return
        if (state.clinicLocationSource !== 'manual') {
          window.R()
          return
        }
        clinicRequestController?.abort()
        clinicRequestController = undefined
        clinicRequestId += 1
        const center = state.userLocation
          ? {
              latitude: state.userLocation.latitude,
              longitude: state.userLocation.longitude,
            }
          : null
        if (!center) {
          state.clinicLocationSource = 'gps'
          state.clinicLocating = true
          state.clinicError = ''
          state.clinicErrorStage = ''
          window.R()
          requestUserClinicLocation()
          return
        }
        state.clinicLocationSource = 'gps'
        state.clinicError = ''
        state.clinicErrorStage = ''
        state.clinicLoading = false
        state.clinicLocating = false
        state.clinicsLoaded = false
        state.clinicCenter = center
        state.clinicSearchCenter = center
        sortClinicsFrom(center)
        window.R()
      }
      window.clinicQueryKeydown = (event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          void window.clinicSearch()
        } else if (event.key === 'ArrowDown') {
          const firstSuggestion = document.querySelector('#clinic-suggestions button')
          if (firstSuggestion) {
            event.preventDefault()
            firstSuggestion.focus()
          }
        } else if (event.key === 'Escape') {
          state.clinicSuggestions = []
          state.clinicSuggestionsLoading = false
          state.clinicSuggestionError = ''
          window.R()
          document.querySelector('#clinic-query')?.focus()
        }
      }
      window.clinicChooseSuggestion = (index) => {
        const suggestion = state.clinicSuggestions?.[index]
        if (!suggestion) return
        clinicSuggestionRequestId += 1
        window.clearTimeout(clinicSuggestionTimer)
        clinicSuggestionController?.abort()
        clinicSuggestionController = undefined
        selectClinicSearchLocation(
          { latitude: suggestion.latitude, longitude: suggestion.longitude },
          suggestion.label,
          suggestion.label,
          suggestion.cityName || state.clinicQuery,
        )
      }
      window.clinicUseLocation = () => {
        clinicSuggestionRequestId += 1
        window.clearTimeout(clinicSuggestionTimer)
        clinicSuggestionController?.abort()
        clinicSuggestionController = undefined
        clinicMapUserMoved = false
        state.clinicQuery = ''
        activeLocationLabel = ''
        state.clinicSuggestions = []
        state.clinicSuggestionsLoading = false
        state.clinicSuggestionError = ''
        state.clinicSuggestionQuery = ''
        state.clinicRoute = null
        state.clinicLocationSource = 'gps'
        state.clinicError = ''
        state.clinicErrorStage = ''
        state.clinicLoading = false
        state.clinicLocating = true
        state.clinicsLoaded = false
        state.userLocation = null
        clinicRouteRequestId += 1
        clinicRouteController?.abort()
        clinicRouteController = undefined
        window.R()
        requestUserClinicLocation()
      }
      window.clinicSearch = async () => {
        const query = document.querySelector('#clinic-query')?.value?.trim()
        if (!query) {
          window.clinicQueryChanged('')
          return
        }
        state.clinicQuery = query
        state.clinicFilter = 'Semua'
        clinicLocationRequestId += 1
        const preset = getClinicLocationPreset(query)
        if (preset) {
          clinicSuggestionRequestId += 1
          window.clearTimeout(clinicSuggestionTimer)
          clinicSuggestionController?.abort()
          clinicSuggestionController = undefined
          selectClinicSearchLocation(
            { latitude: preset.latitude, longitude: preset.longitude },
            query,
            preset.label,
            clinicCityName({}, preset.label),
          )
          return
        }
        const presetMatches = getClinicLocationPresetMatches(query)
        if (presetMatches.length === 1) {
          clinicSuggestionRequestId += 1
          window.clearTimeout(clinicSuggestionTimer)
          clinicSuggestionController?.abort()
          clinicSuggestionController = undefined
          const suggestion = presetMatches[0]
          selectClinicSearchLocation(
            { latitude: suggestion.latitude, longitude: suggestion.longitude },
            suggestion.label,
            suggestion.label,
            suggestion.cityName,
          )
          return
        }
        if (presetMatches.length > 1) {
          clinicSuggestionRequestId += 1
          window.clearTimeout(clinicSuggestionTimer)
          clinicSuggestionController?.abort()
          clinicSuggestionController = undefined
          state.clinicSuggestions = presetMatches
          state.clinicSuggestionsLoading = false
          state.clinicSuggestionError = ''
          state.clinicSuggestionQuery = query
          window.R()
          window.toast('Pilih kota yang dimaksud dari saran lokasi.')
          return
        }
        if (
          state.clinicSuggestionQuery === query &&
          state.clinicSuggestions?.length
        ) {
          window.clinicChooseSuggestion(0)
          return
        }
        clinicMapUserMoved = false
        clinicMapSelectedPlaceId = null
        clinicSuggestionRequestId += 1
        window.clearTimeout(clinicSuggestionTimer)
        clinicSuggestionController?.abort()
        clinicSuggestionController = undefined
        state.clinicSuggestions = []
        state.clinicSuggestionsLoading = false
        state.clinicSuggestionError = ''
        clinicRouteRequestId += 1
        clinicRouteController?.abort()
        clinicRouteController = undefined
        state.clinicRoute = null
        clinicRequestController?.abort()
        const controller = new AbortController()
        clinicRequestController = controller
        const requestId = ++clinicRequestId
        state.clinicQuery = query
        state.clinicLocationSource = 'manual'
        state.clinics = []
        state.clinicCenter = null
        state.clinicSearchCenter = null
        clinicPlaces = []
        state.clinicLoading = true
        state.clinicLocating = false
        state.clinicsLoaded = false
        state.clinicError = ''
        state.clinicErrorStage = ''
        window.R()
        try {
          if (requestId !== clinicRequestId) return
          const center = await geocodeClinicQuery(query, controller.signal)
          if (requestId !== clinicRequestId) return
          selectClinicSearchLocation(
            center,
            query,
            center.label || query,
            center.cityName || query,
          )
        } catch (error) {
          if (error.name === 'AbortError' || requestId !== clinicRequestId) return
          console.warn('Pencarian lokasi Klinik tidak berhasil.', error)
          state.clinicLoading = false
          state.clinicsLoaded = false
          state.clinicErrorStage = 'nominatim'
          state.clinicError =
            'Lokasi belum ditemukan. Periksa ejaan atau pilih salah satu saran lokasi.'
          state.clinics = []
          state.clinicCenter = null
          state.clinicSearchCenter = null
          state.clinicLocationSource = 'manual'
          clinicPlaces = []
          clinicRequestController = undefined
          window.R()
        }
      }
      window.clinicRetry = () => {
        if (state.clinicErrorStage === 'nominatim') {
          void window.clinicSearch()
          return
        }
        if (state.clinicErrorStage === 'geolocation') {
          window.clinicUseLocation()
          return
        }
        const center = state.clinicSearchCenter ?? state.clinicCenter
        if (center) {
          state.clinicError = ''
          state.clinicErrorStage = ''
          void loadClinicsAt(
            center,
            state.clinicLocationSource || 'gps',
          )
        } else {
          state.clinicsLoaded = false
          state.clinicError = ''
          state.clinicErrorStage = ''
          window.R()
        }
      }
      window.clin = () => {
        const categories = ['Semua', 'Klinik Hewan', 'Petshop', 'Grooming']
        const categoryFor = (place) =>
          place.category === 'Pet shop'
            ? 'Petshop'
            : place.category === 'Grooming'
              ? 'Grooming'
              : 'Klinik Hewan'
        const filter = state.clinicFilter || 'Semua'
        const query = String(state.clinicQuery || '').trim()
        const allPlaces = (state.clinics ?? []).filter(isValidPetPlace)
        const categoryCounts = {
          Semua: allPlaces.length,
          'Klinik Hewan': allPlaces.filter((place) => categoryFor(place) === 'Klinik Hewan').length,
          Petshop: allPlaces.filter((place) => categoryFor(place) === 'Petshop').length,
          Grooming: allPlaces.filter((place) => categoryFor(place) === 'Grooming').length,
        }
        const places = (state.clinics ?? []).filter(
          (place) =>
            isValidPetPlace(place) &&
            (filter === 'Semua' || categoryFor(place) === filter),
        )
        const cards = places
          .map((place) => {
            const badgeClass =
              place.category === 'Pet shop'
                ? 'petshop'
                : place.category === 'Grooming'
                  ? 'grooming'
                  : place.category === 'Darurat'
                    ? 'emergency'
                    : 'veterinary'
            const rating = Number.isFinite(place.rating)
              ? `<span class="clinic-rating">★ ${place.rating.toFixed(1)}</span>`
              : ''
            const openingHours = place.openingHours
              ? `<div class="clinic-opening-hours">Jam buka: ${clinicEscape(place.openingHours)}</div>`
              : ''
            return `<article class="card clinic-card" data-clinic-id="${clinicEscape(place.id)}" tabindex="0" aria-label="Rute ke ${clinicEscape(place.name)}" onclick="clinicRoute(this.dataset.clinicId)" onkeydown="if(event.target===this&&(event.key==='Enter'||event.key===' ')){event.preventDefault();clinicRoute(this.dataset.clinicId)}"><div class="r sb"><span class="tag clinic-category-badge ${badgeClass}">${clinicEscape(categoryFor(place))}</span><span class="clinic-distance">${Number(place.distanceKm || 0).toFixed(1)} km</span></div><h3>${clinicEscape(place.name)}</h3>${rating ? `<div class="clinic-place-meta">${rating}</div>` : ''}<div class="m">${clinicEscape(place.address || 'Alamat tidak dicantumkan')}</div>${openingHours}<div class="r"><button class="btn s" data-clinic-id="${clinicEscape(place.id)}" onclick="event.stopPropagation();clinicRoute(this.dataset.clinicId)">Rute di Peta</button></div></article>`
          })
          .join('')
        const route = state.clinicRoute
        const routeTarget = route
          ? state.clinics?.find((place) => place.id === route.targetId)
          : null
        const distanceText = (meters) =>
          meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`
        const durationText = (seconds) => {
          const minutes = Math.max(1, Math.round(seconds / 60))
          return minutes >= 60
            ? `${Math.floor(minutes / 60)} jam ${minutes % 60} menit`
            : `${minutes} menit`
        }
        const routePanel =
          route && routeTarget
            ? `<div class="card clinic-route-panel"><div class="r sb"><div><b>Rute ke ${clinicEscape(routeTarget.name)}</b><div class="m">${distanceText(route.distanceMeters)} · sekitar ${durationText(route.durationSeconds)}</div>${route.message ? `<div class="m">${clinicEscape(route.message)}</div>` : ''}</div><button class="btn s o" onclick="clinicClearRoute()">Tutup</button></div></div>`
            : ''
        const status = state.clinicError
          ? `<div class="empty" role="status">${clinicEscape(state.clinicError)}<br><br><button class="btn s" onclick="clinicRetry()">Coba lagi</button></div>`
          : state.clinicLoading || state.clinicLocating
            ? '<div class="clinic-loading" role="status"><span class="clinic-loading-spinner" aria-hidden="true"></span>Mencari lokasi dan tempat di sekitar…</div>'
            : ''
        const empty =
          !state.clinicLoading &&
          !state.clinicLocating &&
          !state.clinicError &&
          state.clinicsLoaded &&
          !places.length
            ? '<div class="empty">Belum ada tempat pada kategori ini di area pencarian.</div>'
            : ''
        const filterButtons = categories
          .map(
            (category) =>
              `<button class="btn s clinic-filter-chip ${filter === category ? '' : 'o'}" aria-pressed="${filter === category}" onclick="clinicSetFilter('${category}')"><span>${category}</span><span class="clinic-filter-count">${categoryCounts[category]}</span></button>`,
          )
          .join('')
        const suggestions = (state.clinicSuggestions ?? [])
          .map(
            (suggestion, index) => {
              const cityPreset = suggestion.id.startsWith('preset/')
              return `<button type="button" class="clinic-suggestion${cityPreset ? ' clinic-suggestion-city' : ''}" role="option" aria-selected="false" onclick="clinicChooseSuggestion(${index})"><span>${clinicEscape(suggestion.label)}</span>${suggestion.detail ? `<small>${clinicEscape(suggestion.detail)}</small>` : ''}</button>`
            },
          )
          .join('')
        const suggestionContent = state.clinicSuggestionsLoading
          ? '<div class="clinic-suggestion-status">Mencari saran lokasi…</div>'
          : state.clinicSuggestionError
            ? `<div class="clinic-suggestion-status">${clinicEscape(state.clinicSuggestionError)}</div>`
            : suggestions
        const suggestionsExpanded = Boolean(
          state.clinicSuggestionsLoading ||
          state.clinicSuggestionError ||
          state.clinicSuggestions?.length,
        )
        return `<div class="r clinic-search"><div class="clinic-search-field"><input id="clinic-query" role="combobox" aria-autocomplete="list" aria-controls="clinic-suggestions" aria-expanded="${suggestionsExpanded}" autocomplete="off" value="${clinicEscape(query)}" placeholder="Cari kota, kecamatan, jalan, atau tempat…" oninput="clinicQueryChanged(this.value)" onkeydown="clinicQueryKeydown(event)"><div id="clinic-suggestions" class="clinic-suggestions" role="listbox" aria-label="Saran lokasi">${suggestionContent}</div></div><button type="button" class="btn s" onclick="clinicSearch()">Cari</button></div><div class="r clinic-filters">${filterButtons}</div>${status}<div id="clinic-map" class="clinic-map" aria-label="Peta Klinik Hewan, Petshop, dan Grooming"></div>${routePanel}<div class="clinic-card-list">${cards || empty}</div>`
      }
      window.communitySetTab = (index) => {
        if (!Number.isInteger(index) || index < 0 || index > 2) return
        state.sub[1] = index
        window.R()
      }
      window.com = () => {
        const selected = Math.min(2, Math.max(0, Number(state.sub[1]) || 0))
        const panels = [window.feed, window.adopt, window.clin]
        const labels = ['Feed', 'Adopsi', 'Klinik']
        const tabs = labels
          .map(
            (label, index) =>
              `<button type="button" class="chip ${selected === index ? 'on' : ''}" role="tab" aria-selected="${selected === index}" onclick="communitySetTab(${index})">${label}</button>`,
          )
          .join('')
        return `<div class="r sb" style="margin-bottom:14px"><h1>Komunitas</h1><button class="btn s o" onclick="openInbox()" aria-label="Pesan langsung">Pesan</button></div><div class="seg" role="tablist">${tabs}</div><div role="tabpanel">${panels[selected]?.() ?? '<div class="empty">Konten komunitas belum tersedia.</div>'}</div>`
      }
      const originalMapView = window.mapv
      window.mapv = () => {
        if (
          (state.tab === 2 && state.sub[2] === 0 && !state.trackedPosition) ||
          (state.tab === 0 && !state.trackedPosition)
        ) {
          return '<div class="tracker-map-empty">Belum ada lokasi GPS kucing yang dapat ditampilkan.</div>'
        }
        const markup = originalMapView()
        return state.tab === 2 && state.sub[2] === 0
          ? markup.replace(/<div id="tracker-live-coords"[^>]*>[\s\S]*?<\/div>/, '')
          : markup
      }
      window.gps = () => {
        const point = state.trackedPosition
        const catCode = state.cats[state.cur]?.catCode ?? ''
        const zoneCenter = state.zone?.center
        const zoneDistance =
          validNavigationPoint(point) && validNavigationPoint(zoneCenter)
            ? Math.round(distanceMeters(zoneCenter, point))
            : null
        const outsideSafeZone =
          zoneDistance !== null &&
          state.zone?.on &&
          zoneDistance > (Number(state.zone.r) || 150)
        const lastUpdate = Number(state.lastLocationTimestamp ?? (point ? Date.parse(point.created_at) : NaN))
        const age = Number.isFinite(lastUpdate) ? Number(state.now ?? Date.now()) - lastUpdate : Infinity
        const isOnline = age >= 0 && age < 30000
        const statusText = isOnline
          ? 'Online · baru saja'
          : Number.isFinite(lastUpdate)
            ? `Terakhir aktif ${new Date(lastUpdate).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })} · Sinyal terhenti`
            : 'Belum pernah aktif · Sinyal terhenti'
        const speed = point?.speed == null ? null : Number(point.speed) * 3.6
        const activity =
          speed === null || !Number.isFinite(speed) ? 'Belum tersedia' : speed < 1.8 ? 'Diam' : 'Bergerak'
        const battery =
          point?.battery_percent == null || !Number.isFinite(Number(point.battery_percent))
            ? '—'
            : `${Math.round(Number(point.battery_percent))}%`
        const coordinateText = validNavigationPoint(point)
          ? `${Number(point.latitude).toFixed(6)}, ${Number(point.longitude).toFixed(6)}`
          : 'Belum tersedia'
        const altitude =
          point?.altitude == null ? 'Belum tersedia' : `${Number(point.altitude).toFixed(1)} m`
        const accuracy =
          point?.accuracy == null ? 'Belum tersedia' : `${Math.round(Number(point.accuracy))} m`
        const navigationActive = Boolean(state.trackerNavigationActive)
        const navigationDistance = Number(state.trackerNavigationDistanceMeters)
        const navigationDuration = Number(state.trackerNavigationDurationSeconds)
        const distanceLabel =
          state.trackerNavigationDistanceMeters == null || !Number.isFinite(navigationDistance)
            ? '—'
            : navigationDistance < 1000
              ? `${Math.round(navigationDistance)} m`
              : `${(navigationDistance / 1000).toFixed(1)} km`
        const durationLabel =
          state.trackerNavigationDurationSeconds == null || !Number.isFinite(navigationDuration)
            ? '—'
            : `${Math.max(1, Math.round(navigationDuration / 60))} menit`
        const navigationPanel = navigationActive
          ? `<div class="tracker-navigation-panel">
              <div class="tracker-navigation-stats">
                <div><b>${distanceLabel}</b><span>Jarak ke kucing</span></div>
                <div><b>${durationLabel}</b><span>Estimasi jalan kaki</span></div>
              </div>
              ${state.trackerNavigationError ? `<div class="tracker-navigation-message is-error">${clinicEscape(state.trackerNavigationError)}</div>` : ''}
              ${state.trackerNavigationMessage ? `<div class="tracker-navigation-message">${clinicEscape(state.trackerNavigationMessage)}</div>` : ''}
              <div class="tracker-navigation-panel-actions">
                <button class="btn s o" onclick="centerTrackerNavigationMap()">Pusatkan Peta</button>
                <button class="btn s d" onclick="stopTrackerNavigation()">Hentikan Navigasi</button>
              </div>
            </div>`
          : ''
        return `<div class="card tracker-card">
          <div class="tracker-status ${isOnline ? 'is-online' : 'is-offline'}" role="status">
            <span class="tracker-status-dot"></span><span>${statusText}</span>
          </div>
          ${window.mapv()}
          <div class="tracker-map-actions">
            <button class="btn" ${point && !navigationActive ? '' : 'disabled'} onclick="startTrackerNavigation()">${navigationActive ? 'Navigasi Aktif' : 'Navigasi ke Kucing'}</button>
            <button class="btn o" onclick="centerTrackerMyLocation()">Lokasi Saya</button>
          </div>
          ${navigationPanel}
          <div id="gps-error" class="empty" ${state.gpsError ? '' : 'hidden'}>${clinicEscape(state.gpsError || '')}</div>
          <div class="tracker-telemetry">
            <div class="tracker-metric ${outsideSafeZone ? 'is-warning' : ''}"><b>${zoneDistance === null ? '—' : `${zoneDistance} m`}</b><span>Jarak${zoneCenter ? ' · dari zona' : ''}</span></div>
            <div class="tracker-metric"><b>${battery}</b><span>Baterai</span></div>
            <div class="tracker-metric"><b>${activity}</b><span>Aktivitas</span></div>
          </div>
          ${outsideSafeZone ? '<button class="btn s d tracker-lost-action" onclick="reportLostFromTracker()">Laporkan Kucing Hilang</button>' : ''}
          <details class="tracker-details">
            <summary>Pengaturan Kalung &amp; Detail Teknis</summary>
            <div class="tracker-details-content">
              <div class="tracker-code-row">
                <div><span class="tracker-detail-label">Nomor ID Pelacak</span><b class="tracker-code">${clinicEscape(catCode || 'Menyiapkan ID…')}</b></div>
                <button class="btn s o" ${catCode ? '' : 'disabled'} onclick="copyCatTrackerCode('${clinicEscape(catCode)}')">Salin</button>
              </div>
              <button class="btn s tracker-collar-button" onclick="toggleCollarMode()">Mode Kalung (Gunakan HP Ini Sebagai Chip GPS)</button>
              <div class="tracker-technical-grid">
                <div><span class="tracker-detail-label">Koordinat</span><b>${coordinateText}</b></div>
                <div><span class="tracker-detail-label">Ketinggian</span><b>${altitude}</b></div>
                <div><span class="tracker-detail-label">Akurasi GPS</span><b>${accuracy}</b></div>
              </div>
            </div>
          </details>
        </div>`
      }
      window.setSafeZoneCenterFromMap = (latitude, longitude) => {
        state.zone.center = { latitude, longitude }
        state.gpsDistance = 0
        window.R()
        window.toast('Pusat zona aman diperbarui dari peta.')
      }
      window.dismissTrackerAlert = (alertId) => {
        state.trackerAlerts = (state.trackerAlerts ?? []).filter((alert) => alert.id !== alertId)
        window.R()
      }
      const originalTrackerReports = window.lost
      window.lost = () => {
        const points = [...(state.trackerReportHistory ?? state.trackedHistory ?? [])].sort(
          (first, second) => Date.parse(first.created_at) - Date.parse(second.created_at),
        )
        const now = new Date(state.now ?? Date.now())
        const todayStart = new Date(now)
        todayStart.setHours(0, 0, 0, 0)
        const weekStart = new Date(todayStart)
        weekStart.setDate(weekStart.getDate() - 6)
        const within = (point, start) => {
          const timestamp = Date.parse(point.created_at)
          return Number.isFinite(timestamp) && timestamp >= start.getTime() && timestamp <= now.getTime()
        }
        const todayPoints = points.filter((point) => within(point, todayStart))
        const weekPoints = points.filter((point) => within(point, weekStart))
        const summarize = (samples) => {
          let distance = 0
          let activeSeconds = 0
          let idleSeconds = 0
          for (let index = 1; index < samples.length; index += 1) {
            const previous = samples[index - 1]
            const current = samples[index]
            const elapsed = (Date.parse(current.created_at) - Date.parse(previous.created_at)) / 1000
            if (!Number.isFinite(elapsed) || elapsed <= 0 || elapsed > 1800) continue
            const segmentDistance = distanceMeters(previous, current)
            distance += segmentDistance
            if (segmentDistance / elapsed >= 0.3 || Number(current.speed ?? 0) >= 0.5) {
              activeSeconds += elapsed
            } else {
              idleSeconds += elapsed
            }
          }
          return { distance, activeSeconds, idleSeconds }
        }
        const todaySummary = summarize(todayPoints)
        const weekSummary = summarize(weekPoints)
        const formatDistance = (meters) =>
          meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : `${Math.round(meters)} m`
        const formatDuration = (seconds) => {
          const hours = Math.floor(seconds / 3600)
          const minutes = Math.round((seconds % 3600) / 60)
          return hours ? `${hours} jam ${minutes} menit` : `${minutes} menit`
        }
        const zoneAlertRows = (state.trackerAlerts ?? [])
          .filter((alert) => {
            const timestamp = Date.parse(alert.created_at)
            return (
              Number.isFinite(timestamp) &&
              timestamp >= weekStart.getTime() &&
              timestamp <= now.getTime() &&
              (String(alert.type ?? '').includes('outside-zone') ||
                /zona aman/i.test(alert.message ?? ''))
            )
          })
        const zoneAlerts = zoneAlertRows
          .map(
            (alert) =>
              `<div class="li"><div class="ic y">!</div><div><h3>${clinicEscape(alert.message)}</h3><div class="m">${new Date(alert.created_at).toLocaleString('id-ID')}</div></div></div>`,
          )
          .join('')
        const summaryText = [
          `Ringkasan pelacakan ${state.cats[state.cur]?.n ?? 'kucing'}`,
          `Hari ini: jarak ${formatDistance(todaySummary.distance)}, aktif ${formatDuration(todaySummary.activeSeconds)}, diam ${formatDuration(todaySummary.idleSeconds)}.`,
          `7 hari: jarak ${formatDistance(weekSummary.distance)}, aktif ${formatDuration(weekSummary.activeSeconds)}, diam ${formatDuration(weekSummary.idleSeconds)}.`,
          `Peringatan zona aman: ${zoneAlertRows.length}.`,
          ...zoneAlertRows.map(
            (alert) =>
              `- ${new Date(alert.created_at).toLocaleString('id-ID')}: ${alert.message}`,
          ),
        ].join('\n')
        window.exportTrackerReport = async () => {
          try {
            if (!navigator.clipboard?.writeText) throw new Error('Clipboard tidak tersedia.')
            await navigator.clipboard.writeText(summaryText)
            window.toast('Ringkasan laporan disalin.')
          } catch (error) {
            console.warn('Clipboard tidak tersedia; laporan akan diekspor sebagai file.', error)
            try {
              const blob = new Blob([summaryText], { type: 'text/plain;charset=utf-8' })
              const link = document.createElement('a')
              const fileUrl = URL.createObjectURL(blob)
              link.href = fileUrl
              link.download = `laporan-pelacakan-${localDateKey()}.txt`
              document.body.append(link)
              link.click()
              link.remove()
              URL.revokeObjectURL(fileUrl)
              window.toast('Ringkasan laporan diekspor sebagai file TXT.')
            } catch (downloadError) {
              showError(downloadError)
            }
          }
        }
        const summary = `<div class="card"><div class="r sb"><h2>Ringkasan pelacakan</h2><button class="btn s o" onclick="exportTrackerReport()">Salin / Ekspor Ringkasan Laporan</button></div><div class="g g2" style="margin-top:10px"><div><b>Hari ini</b><div class="m">Jarak ${formatDistance(todaySummary.distance)}</div><div class="m">Aktif ${formatDuration(todaySummary.activeSeconds)} · Diam ${formatDuration(todaySummary.idleSeconds)}</div></div><div><b>7 hari</b><div class="m">Jarak ${formatDistance(weekSummary.distance)}</div><div class="m">Aktif ${formatDuration(weekSummary.activeSeconds)} · Diam ${formatDuration(weekSummary.idleSeconds)}</div></div></div><div class="m" style="margin-top:8px">Estimasi dihitung dari titik riwayat yang tersedia.</div></div><div class="card"><h2>Peringatan keluar zona aman · 7 hari</h2>${zoneAlerts || '<div class="empty">Tidak ada peringatan keluar zona aman.</div>'}</div>`
        return summary + (originalTrackerReports?.() ?? '')
      }
      window.copyCatTrackerCode = async (catCode) => {
        if (!catCode) return
        try {
          await navigator.clipboard.writeText(catCode)
          window.toast(`Nomor ID ${catCode} disalin.`)
        } catch (error) {
          showError(error)
        }
      }
      window.toggleCollarMode = () => {
        const cat = state.cats[state.cur]
        if (!cat) {
          window.toast('Tambahkan kucing terlebih dahulu.')
          return
        }
        window.openStandaloneTrackerMode(cat.catCode ?? '')
      }
      window.openTrackedCatMaps = () => window.startTrackerNavigation()
      window.reportLostFromTracker = () => {
        const point = state.trackedPosition
        if (!point) {
          window.toast('Lokasi terakhir kucing belum tersedia.')
          return
        }
        window.rep('Hilang')
        const location = document.querySelector('#rl')
        const description = document.querySelector('#rdc')
        if (location) location.value = `${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}`
        if (description) {
          const lastSeen = `Lokasi terakhir GPS: ${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}`
          description.value = description.value
            ? `${description.value}\n${lastSeen}`
            : lastSeen
        }
      }
      window.__kkCleanupSocial = () => {
        closePublicTrackerMode()
        publicTrackerButton.remove()
        window.clearInterval(dmPollTimer)
        window.clearTimeout(storyTimer)
        stopTrackerNavigation(false)
        window.clearInterval(trackerHistoryInterval)
        trackerHistoryInterval = undefined
        window.clearInterval(trackerMonitorInterval)
        trackerMonitorInterval = undefined
        window.clearInterval(trackerNowInterval)
        trackerNowInterval = undefined
        stopTrackerRealtime()
        removeTrackerMap()
        removeClinicMap()
        stopLocationWatch()
        cancelClinicRequest()
        document.removeEventListener('visibilitychange', handleLocationVisibility)
        clinicPlaces = []
        socialRoot.remove()
      }

      const originalAuth = window.auth
      const originalRender = window.R
      const originalHome = window.home
      const originalMoney = window.money
      const originalHealth = window.health
      const originalChart = window.chart
      const originalProfile = window.prof

      const syncBottomNavigation = () => {
        const nav = document.querySelector('#nv')
        const authOverlay = document.querySelector('#au')
        const showNavigation =
          Boolean(activeUser) && Boolean(authOverlay?.classList.contains('off'))
        if (nav) {
          nav.hidden = !showNavigation
          if (!showNavigation) nav.replaceChildren()
        }
        mountRef.current?.classList.toggle('auth-screen', !showNavigation)
      }

      window.auth = (mode = 0) => {
        originalAuth(mode)
        syncBottomNavigation()
      }

      window.prof = (...args) =>
        originalProfile(...args).replace(
          'onclick="S.st[1]^=1;R()"',
          'onclick="toggleLocationPermission()"',
        ).replace(
          'Hubungkan GPS di Lacak.',
          'Nyalakan Izin lokasi di Profil untuk pembaruan GPS otomatis.',
        )

      window.toggleLocationPermission = () => {
        const enabling = !state.st[1]
        if (enabling && !navigator.geolocation) {
          state.gpsError = 'Geolokasi tidak didukung perangkat atau browser ini.'
          state.st[1] = 0
          window.R()
          window.toast(state.gpsError)
          return
        }
        state.st[1] = enabling ? 1 : 0
        locationPermissionDenied = false
        state.gpsError = ''
        if (!enabling) {
          stopTrackerNavigation(false)
          stopLocationWatch()
          state.gpsPosition = null
          state.gpsDistance = 0
        }
        window.R()
        window.toast(
          enabling
            ? 'Meminta izin lokasi perangkat…'
            : 'Pelacakan lokasi perangkat dimatikan.',
        )
      }

      window.app = async (registering) => {
        const email = document.querySelector('#x2')?.value?.trim()
        const password = document.querySelector('#x3')?.value ?? ''
        const name = document.querySelector('#x1')?.value?.trim() ?? ''
        try {
          const result = registering
            ? await signUp(email, password, name)
            : await signIn(email, password)

          if (!result.session) {
            window.toast('Akun dibuat. Periksa email untuk konfirmasi, lalu masuk.')
            return
          }
          activeUser = result.user
          window.__kkUser = result.user
          await initializeForUser(state, result.user)
        } catch (error) {
          showError(error)
        }
      }

      window.R = (...args) => {
        publicTrackerButton.hidden = Boolean(activeUser)
        state.fp.forEach((post) => {
          if (!post.__rowId) post.__rowId = crypto.randomUUID()
        })
        if (
          state.trackerNavigationActive &&
          (state.tab !== 2 ||
            state.sub[2] !== 0 ||
            (state.cats[state.cur]?.catCode ?? '') !== trackerNavigationCatCode)
        ) {
          stopTrackerNavigation(false)
        }
        const previousTrackerMap = document.querySelector('#tracker-live-map')
        const previousClinicMap = document.querySelector('#clinic-map')
        const previousClinicInput = document.querySelector('#clinic-query')
        const clinicInputWasFocused = document.activeElement === previousClinicInput
        const clinicInputSelectionStart = previousClinicInput?.selectionStart
        const clinicInputSelectionEnd = previousClinicInput?.selectionEnd
        const previousTrackerDetails = document.querySelector('.tracker-details')
        const trackerDetailsOpen = previousTrackerDetails?.open ?? false
        const result = originalRender(...args)
        syncBottomNavigation()
        const renderedTrackerMap = document.querySelector('#tracker-live-map')
        const renderedClinicMap = document.querySelector('#clinic-map')
        const renderedTrackerDetails = document.querySelector('.tracker-details')
        if (renderedTrackerDetails && trackerDetailsOpen) renderedTrackerDetails.open = true
        if (previousTrackerMap && renderedTrackerMap && previousTrackerMap !== renderedTrackerMap) {
          renderedTrackerMap.replaceWith(previousTrackerMap)
        }
        if (previousClinicMap && renderedClinicMap && previousClinicMap !== renderedClinicMap) {
          renderedClinicMap.replaceWith(previousClinicMap)
        }
        const renderedClinicInput = document.querySelector('#clinic-query')
        if (clinicInputWasFocused && renderedClinicInput) {
          renderedClinicInput.focus()
          if (
            typeof clinicInputSelectionStart === 'number' &&
            typeof clinicInputSelectionEnd === 'number'
          ) {
            renderedClinicInput.setSelectionRange(
              clinicInputSelectionStart,
              clinicInputSelectionEnd,
            )
          }
        }
        const currentTrackerMap = document.querySelector('#tracker-live-map')
        if (currentTrackerMap) {
          syncTrackerMap(
            state.tab === 0
              ? state.trackedPosition
              : state.trackedPosition || state.gpsPosition || state.zone?.center,
            state.cats[state.cur]?.photo,
            state.zone?.center,
            Number(state.zone?.r) || 150,
            state.tab === 2 && state.sub[2] === 2,
            state.tab === 2 && state.sub[2] === 1 ? state.trackedHistory : [],
            state.trackerNavigationPosition,
            state.trackerNavigationRoute,
            state.trackerNavigationFallback,
            state.trackerNavigationActive && state.tab === 2 && state.sub[2] === 0,
            state.tab === 0,
          )
        } else {
          removeTrackerMap()
        }
        const currentClinicMap = document.querySelector('#clinic-map')
        const clinicCenter =
          state.clinicSearchCenter ??
          state.clinicCenter ??
          state.userLocation
        if (
          currentClinicMap &&
          state.tab === 3 &&
          state.sub[1] === 2 &&
          clinicCenter
        ) {
          const filter = state.clinicFilter || 'Semua'
          const clinicMapPlaces = (state.clinics ?? []).filter(
            (place) =>
              isValidPetPlace(place) &&
              (filter === 'Semua' ||
                (filter === 'Petshop' && place.category === 'Pet shop') ||
                (filter === 'Grooming' && place.category === 'Grooming') ||
                (filter === 'Klinik Hewan' &&
                  place.category !== 'Pet shop' &&
                  place.category !== 'Grooming')),
          )
          syncClinicMap(
            currentClinicMap,
            clinicCenter,
            clinicMapPlaces,
            state.clinicRoute,
            state.clinicLocationSource,
          )
        } else {
          removeClinicMap()
        }
        if (state.trackerNavigationActive) updateNavigationRoute()
        saveState(state)
        syncLocationWatch()
        syncClinicData()
        syncTrackingData()
        return result
      }

      window.home = () => {
        if (!state.cats.length) {
          return '<div class="card hero"><h1>Selamat datang di KucingKu</h1><p class="m" style="margin:8px 0 16px">Tambahkan kucing untuk mulai mencatat perawatannya.</p><button class="btn" onclick="S.tab=1;S.sub[0]=0;R()">Tambah kucing</button></div>'
        }
        return originalHome()
          .replaceAll('S.tab=2;R()', "S.tab=2;S.sub[2]=0;R();$('#sc').scrollTop=0")
          .replace('GPS belum terhubung', state.trackedPosition ? 'GPS kucing terhubung' : 'Menunggu GPS kucing')
          .replace(
            'Ilustrasi, bukan lokasi aktual',
            state.trackedPosition ? 'Lokasi GPS kucing terkini' : 'Lokasi GPS belum diterima',
          )
      }
      window.money = () =>
        !state.ex.length && !state.bud
          ? '<div class="empty">Belum ada biaya atau anggaran.<br><br><button class="btn s" onclick="setBud()">Atur anggaran</button></div>'
          : originalMoney()
      window.health = () =>
        !state.wt.length && !state.hv.length
          ? '<div class="empty">Belum ada catatan kesehatan atau berat badan.<br><br><button class="btn s" onclick="addHv()">Tambah catatan kesehatan</button> <button class="btn s o" onclick="addWt()">Catat berat</button></div>'
          : originalHealth()
      window.chart = (values) =>
        values?.length ? originalChart(values) : '<div class="empty">Belum ada catatan berat badan.</div>'

      window.signOutKucingKu = async () => {
        try {
          await signOut()
          window.closeSocialScreen?.()
          stopTrackerNavigation(false)
          stopLocationWatch()
          cancelClinicRequest()
          window.clearInterval(trackerHistoryInterval)
          trackerHistoryInterval = undefined
          window.clearInterval(trackerMonitorInterval)
          trackerMonitorInterval = undefined
          window.clearInterval(trackerNowInterval)
          trackerNowInterval = undefined
          stopTrackerRealtime()
          clinicViewActive = false
          clinicPlaces = []
          activeUser = null
          isReady = false
          publicTrackerButton.hidden = false
          emptyLegacyData(state)
          window.__kkAiHistory = []
          window.__kkAiChatMessages = []
          window.__kkAiCatKey = null
          window.__kkUser = null
          window.auth(0)
          window.R()
        } catch (error) {
          showError(error)
        }
      }

      window.__kkSaveProfile = async (fullName, phone, photo) => {
        try {
          await updateProfile({ fullName, phone, photo })
        } catch (error) {
          showError(error)
          throw error
        }
      }

      const initializeForUser = async (legacyState, user) => {
        isReady = false
        stopTrackerNavigation(false)
        const loaded = await loadAppData(user.id)
        for (const [key, rows] of Object.entries(loaded.collections)) {
          legacyState[key] = rows
        }
        const commentLikesMap = new Map()
        legacyState.interactions
          .filter(
            (interaction) =>
              (interaction.type === 'comment_like' || interaction.kind === 'comment_like') &&
              interaction.active !== false,
          )
          .forEach((interaction) => {
            const cId = interaction.commentId
            if (!cId) return
            const entry = commentLikesMap.get(cId) ?? { count: 0, liked: false }
            entry.count += 1
            if (interaction.userId === user.id) entry.liked = true
            commentLikesMap.set(cId, entry)
          })

        legacyState.fp.forEach((post) => {
          const likes = legacyState.interactions.filter(
            (interaction) =>
              interaction.postId === post.__rowId &&
              interaction.type === 'like' &&
              interaction.active !== false,
          )
          post.l = likes.length
          post.k = likes.some(
            (interaction) =>
              interaction.userId === user.id,
          )
          post.saved = legacyState.interactions.some(
            (interaction) =>
              interaction.postId === post.__rowId &&
              interaction.type === 'save_post' &&
              interaction.userId === user.id &&
              interaction.active !== false,
          )
          post.cm = legacyState.interactions
            .filter((interaction) => interaction.postId === post.__rowId && interaction.type === 'comment')
            .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))
            .map((interaction) => {
              const cId = interaction.__rowId
              const lInfo = commentLikesMap.get(cId) ?? { count: 0, liked: false }
              return {
                id: cId,
                authorName: interaction.authorName,
                authorId: interaction.userId,
                text: interaction.text,
                parentCommentId: interaction.parentCommentId ?? null,
                replyToName: interaction.replyToName ?? null,
                createdAt: interaction.createdAt,
                likes: lInfo.count,
                liked: lInfo.liked,
              }
            })
        })
        legacyState.bud = loaded.preferences.budget ?? 0
        legacyState.wmap = loaded.preferences.waterMap ?? {}
        const savedZone = loaded.preferences.zone ?? {}
        legacyState.zone = {
          r: Math.min(500, Math.max(10, Number(savedZone.r) || 150)),
          on: savedZone.on ? 1 : 0,
          center:
            Number.isFinite(Number(savedZone.centerLat)) &&
            Number.isFinite(Number(savedZone.centerLng))
              ? {
                  latitude: Number(savedZone.centerLat),
                  longitude: Number(savedZone.centerLng),
                }
              : null,
        }
        legacyState.gpsPosition = null
        legacyState.gpsDistance = 0
        legacyState.gpsError = ''
        legacyState.clinicFilter = 'Semua'
        legacyState.clinicRoute = null
        legacyState.trackedPosition = null
        legacyState.trackedHistory = []
        legacyState.trackerReportHistory = []
        legacyState.lastLocationTimestamp = null
        legacyState.now = Date.now()
        legacyState.trackerAlerts = loaded.preferences.trackerAlerts ?? []
        legacyState.trackerAlertStates = {}
        legacyState.trackerConditionStates = {}
        legacyState.trackerStatus = ''
        legacyState.trackerNavigationActive = false
        legacyState.trackerNavigationPosition = null
        legacyState.trackerNavigationRoute = []
        legacyState.trackerNavigationFallback = false
        legacyState.trackerNavigationDistanceMeters = null
        legacyState.trackerNavigationDurationSeconds = null
        legacyState.trackerNavigationMessage = ''
        legacyState.trackerNavigationError = ''
        const today = localDateKey()
        legacyState.waterDate = loaded.preferences.waterDate ?? ''
        if (legacyState.waterDate !== today) legacyState.wmap = {}
        legacyState.waterDate = today
        legacyState.taskDate = loaded.preferences.taskDate ?? ''
        if (legacyState.taskDate !== today) {
          legacyState.tk.forEach((task) => {
            if (Array.isArray(task)) task[2] = 0
          })
        }
        legacyState.taskDate = today
        legacyState.dk = loaded.preferences.darkMode ?? 0
        const savedSettings = loaded.preferences.settings
        legacyState.st = Array.isArray(savedSettings) ? [...savedSettings] : [0, 1]
        if (legacyState.st[1] === undefined) legacyState.st[1] = 1
        legacyState.name =
          loaded.preferences.fullName ||
          user.user_metadata?.full_name ||
          user.email?.split('@')[0] ||
          ''
        legacyState.email = user.email ?? ''
        legacyState.phone = loaded.preferences.phone ?? ''
        legacyState.pph = loaded.preferences.profilePhoto ?? null
        legacyState.cur = Math.min(legacyState.cur, Math.max(0, legacyState.cats.length - 1))
        window.__kkAiHistory = []
        window.__kkAiChatMessages = []
        window.__kkAiCatKey = null
        window.__kkUser = user
        activeUser = user
        isReady = true
        document.querySelector('#au')?.classList.add('off')
        document.querySelector('#ob')?.classList.add('off')
        document.querySelector('#ld')?.classList.add('off')
        window.R()
        window.toast(`Selamat datang, ${legacyState.name}`)
      }

      const renderAiMessage = (box, role, text, isLoading = false) => {
        const bubble = document.createElement('div')
        bubble.className = `bb ${role === 'user' ? 'me' : 'ai'}${isLoading ? ' ai-chat-loading' : ''}`
        bubble.textContent = text
        box.appendChild(bubble)
        return bubble
      }

      window.aiOpen = (shortcut) => {
        const cat = state.cats[state.cur]
        const catKey = `${activeUser?.id ?? 'guest'}:${cat?.id ?? cat?.n ?? state.cur}`
        if (window.__kkAiCatKey !== catKey) {
          window.__kkAiHistory = []
          window.__kkAiChatMessages = []
          window.__kkAiCatKey = catKey
        }
        const messages = (window.__kkAiChatMessages ??= [])
        if (!messages.length && window.__kkAiHistory?.length) {
          for (const message of window.__kkAiHistory) {
            messages.push({ role: message.role === 'user' ? 'user' : 'model', text: message.text })
          }
        }
        const catName = clinicEscape(cat?.n ?? 'kucing aktif')
        window.open_(
          `<div class="ai-chat-header"><div><h2>Asisten AI</h2><p class="m">Tanya seputar ${catName}, hewan peliharaan, atau aplikasi KucingKu.</p></div><button class="btn o ai-chat-close" type="button" onclick="cl_()" aria-label="Tutup Asisten AI">Tutup</button></div>
          <div class="ai-chat-suggestions" aria-label="Saran pertanyaan">
            <button class="chip" type="button" onclick="aiSend('Beri saran gizi dan pola makan hari ini untuk kucing aktif berdasarkan profilnya.')">Saran gizi</button>
            <button class="chip" type="button" onclick="aiSend('Bantu tinjau catatan kesehatan kucing aktif dan sebutkan hal yang perlu diawasi.')">Cek kesehatan</button>
            <button class="chip" type="button" onclick="aiSend('Berikan tiga cara realistis menghemat biaya perawatan kucing tanpa mengurangi kesehatannya.')">Hemat biaya</button>
            <button class="chip" type="button" onclick="aiSend('Berikan tips perilaku positif yang sesuai untuk kucing aktif.')">Tips perilaku</button>
          </div>
          <div class="aim ai-chat-history" id="aim" role="log" aria-live="polite" aria-label="Riwayat percakapan"></div>
          <form class="ai-chat-form" onsubmit="event.preventDefault();aiSend()">
            <textarea id="aiq" rows="1" aria-label="Pertanyaan untuk Asisten KucingKu" placeholder="Tulis pertanyaan tentang kucing…" onkeydown="if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();aiSend()}"></textarea>
            <button class="btn" id="ai-send-btn" type="submit">Kirim</button>
          </form>`,
        )
        document.querySelector('#sh')?.classList.add('ai-chat-open')
        const box = document.querySelector('#aim')
        if (box) {
          for (const message of messages) renderAiMessage(box, message.role, message.text)
          if (window.__kkAiBusy) {
            renderAiMessage(box, 'model', 'Asisten KucingKu sedang mengetik', true)
            const sendButton = document.querySelector('#ai-send-btn')
            if (sendButton) sendButton.disabled = true
          }
          box.scrollTop = box.scrollHeight
        }
        document.querySelector('#aiq')?.focus()

        const shortcuts = {
          gizi: 'Beri saran gizi dan pola makan hari ini untuk kucing aktif berdasarkan profilnya.',
          sehat: 'Bantu tinjau catatan kesehatan kucing aktif dan sebutkan hal yang perlu diawasi.',
          biaya: 'Berikan tiga cara realistis menghemat biaya perawatan kucing tanpa mengurangi kesehatannya.',
          tips: 'Berikan tips perilaku positif yang sesuai untuk kucing aktif.',
        }
        if (shortcuts[shortcut]) window.aiSend(shortcuts[shortcut])
      }

      window.aiSend = async (question) => {
        const input = document.querySelector('#aiq')
        const prompt = (typeof question === 'string' ? question : input?.value ?? '').trim()
        const box = document.querySelector('#aim')
        if (!prompt || !box || window.__kkAiBusy) return
        if (input) input.value = ''
        window.__kkAiBusy = true
        const messages = (window.__kkAiChatMessages ??= [])
        messages.push({ role: 'user', text: prompt })
        renderAiMessage(box, 'user', prompt)
        const reply = renderAiMessage(box, 'model', 'Asisten KucingKu sedang mengetik', true)
        const sendButton = document.querySelector('#ai-send-btn')
        if (sendButton) sendButton.disabled = true
        box.scrollTop = box.scrollHeight
        try {
          const context = window.__kkState
          const cat = context.cats[context.cur] ?? null
          const history = (window.__kkAiHistory ??= [])
          const recent = (items) => (Array.isArray(items) ? items.slice(-8) : [])
          const answer = cleanAiResponse(
            await generateGeminiText(prompt, history, {
              ownerName: context.name,
              cat: cat
                ? {
                    name: cat.n,
                    breed: cat.r,
                    age: cat.a,
                    weightKg: cat.w,
                    sterilized: cat.ste,
                    allergies: cat.al,
                    feedingAndCareTargets: cat.gz ?? {},
                  }
                : null,
              data: {
                schedules: recent(context.tk),
                meals: recent(context.fd),
                water: {
                  todayMl: context.water,
                  targetMl: cat?.gz?.water,
                  recentLogs: recent(context.waterLog),
                },
                health: recent(context.hv),
                weights: recent(context.wt),
                expenses: recent(context.ex),
              },
            }),
          )
          history.push({ role: 'user', text: prompt }, { role: 'model', text: answer })
          if (history.length > 24) history.splice(0, history.length - 24)
          messages.push({ role: 'model', text: answer })
          reply.classList.remove('ai-chat-loading')
          reply.textContent = answer
          const activeBox = document.querySelector('#aim')
          if (activeBox && activeBox !== box) {
            const activeReply = activeBox.querySelector('.ai-chat-loading')
            if (activeReply) {
              activeReply.classList.remove('ai-chat-loading')
              activeReply.textContent = answer
            }
          }
        } catch (error) {
          const fallback = cleanAiResponse(
            error instanceof Error
              ? error.message
              : 'Asisten KucingKu belum dapat menjawab. Periksa koneksi lalu coba lagi.',
          )
          messages.push({ role: 'model', text: fallback })
          reply.classList.remove('ai-chat-loading')
          reply.textContent = fallback
          const activeBox = document.querySelector('#aim')
          if (activeBox && activeBox !== box) {
            const activeReply = activeBox.querySelector('.ai-chat-loading')
            if (activeReply) {
              activeReply.classList.remove('ai-chat-loading')
              activeReply.textContent = fallback
            }
          }
        } finally {
          window.__kkAiBusy = false
          document.querySelector('#ai-send-btn')?.removeAttribute('disabled')
          box.scrollTop = box.scrollHeight
        }
      }

      window.aiWrite = async () => {
        const textArea = document.querySelector('#pt')
        if (!textArea) return
        const stateNow = window.__kkState
        const cat = stateNow.cats[stateNow.cur]
        textArea.placeholder = 'AI sedang menulis…'
        try {
          const text = cleanAiResponse(
            await generateGeminiText(
              `Bantu tulis postingan komunitas kategori ${window.NP?.cat ?? 'Diskusi'} dalam bahasa Indonesia, maksimal 40 kata, hangat, tanpa hashtag. ${cat ? `Konteks kucing: ${cat.n}, ${cat.r}.` : ''} ${textArea.value ? `Kembangkan ide ini: ${textArea.value}` : ''} Balas hanya dengan teks postingan.`,
              [],
              { cat: cat ?? null, ownerName: stateNow.name },
            ),
          )
          textArea.value = text
        } catch (error) {
          showError(error)
        } finally {
          textArea.placeholder = 'Tulis postingan atau tips…'
        }
      }

      window.usePostLocation = async () => {
        const draft = window.NP
        const button = document.querySelector('#np-location-btn')
        const postButton = document.querySelector('#np-post-btn')
        const status = document.querySelector('#np-location-status')
        if (!draft || !button || !status) return
        if (!navigator.geolocation) {
          status.textContent = 'GPS tidak didukung perangkat atau browser ini.'
          return
        }

        button.disabled = true
        if (postButton) postButton.disabled = true
        status.textContent = 'Mengambil kota/daerah dari lokasi GPS…'
        try {
          const cachedPoint =
            state.gpsPosition && Date.now() - lastGpsPositionAt < 5 * 60 * 1000
              ? state.gpsPosition
              : null
          const point =
            cachedPoint ??
            (await new Promise((resolve, reject) => {
              navigator.geolocation.getCurrentPosition(
                (position) =>
                  resolve({
                    latitude: position.coords.latitude,
                    longitude: position.coords.longitude,
                  }),
                (error) => {
                  const message =
                    error.code === 1
                      ? 'Izin lokasi ditolak. Izinkan akses lokasi untuk menambahkan kota/daerah.'
                      : error.code === 3
                        ? 'Lokasi GPS belum didapat dalam 30 detik. Periksa izin lokasi dan layanan lokasi perangkat, lalu coba lagi.'
                        : 'Lokasi belum tersedia. Periksa layanan lokasi perangkat lalu coba lagi.'
                  reject(new Error(message))
                },
                { enableHighAccuracy: false, maximumAge: 300000, timeout: 30000 },
              )
            }))
          const url = new URL('https://nominatim.openstreetmap.org/reverse')
          url.searchParams.set('format', 'jsonv2')
          url.searchParams.set('zoom', '10')
          url.searchParams.set('addressdetails', '1')
          url.searchParams.set('lat', String(point.latitude))
          url.searchParams.set('lon', String(point.longitude))
          const response = await fetch(url, { headers: { 'Accept-Language': 'id' } })
          if (!response.ok) {
            throw new Error(`Layanan pencarian lokasi merespons HTTP ${response.status}.`)
          }
          const result = await readServiceJson(response, 'Nominatim OpenStreetMap')
          const address = result.address ?? {}
          const locality =
            address.city ||
            address.town ||
            address.village ||
            address.municipality ||
            address.county ||
            address.state
          if (!locality) throw new Error('Nama kota/daerah tidak ditemukan dari lokasi GPS.')
          const locationName =
            address.state && address.state !== locality ? `${locality}, ${address.state}` : locality
          if (window.NP !== draft) return
          draft.locationName = locationName
          status.textContent = `Lokasi posting: ${locationName}`
          button.disabled = false
          if (postButton) postButton.disabled = false
          button.textContent = 'Hapus lokasi'
          button.onclick = window.removePostLocation
        } catch (error) {
          if (window.NP !== draft) return
          status.textContent =
            error instanceof Error ? error.message : 'Lokasi tidak dapat ditambahkan.'
          button.disabled = false
          if (postButton) postButton.disabled = false
        }
      }
      window.removePostLocation = () => {
        const draft = window.NP
        const button = document.querySelector('#np-location-btn')
        const status = document.querySelector('#np-location-status')
        if (!draft || !button || !status) return
        delete draft.locationName
        status.textContent = ''
        button.textContent = 'Tambahkan lokasi'
        button.disabled = false
        button.onclick = window.usePostLocation
      }

      const socialEscape = (value) =>
        String(value ?? '').replace(/[&<>"']/g, (character) => ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        })[character])
      const storyList = () =>
        state.stories
          .filter((story) => {
            const created = Date.parse(story.createdAt)
            return Number.isFinite(created) && created <= Date.now() && Date.now() - created < 86400000
          })
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      const closeStoryTimer = () => window.clearTimeout(storyTimer)
      const initials = (name) =>
        String(name || 'Pengguna')
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((part) => part[0] ?? '')
          .join('')
          .toUpperCase()

      window.closeSocialScreen = () => {
        window.clearInterval(dmPollTimer)
        dmPollTimer = undefined
        closeStoryTimer()
        socialRoot.hidden = true
        socialRoot.replaceChildren()
      }

      window.newStory = () => {
        if (!activeUser) return
        window.__kkStoryPhoto = null
        window.open_(
          `<h2 style="margin-bottom:12px">Buat Story</h2><div class="up"><div class="upv" id="story-preview"><div class="nop">Pilih foto</div></div><div style="flex:1"><label class="btn o s" style="margin:0;cursor:pointer">Pilih foto<input type="file" accept="image/*" capture="environment" style="display:none" onchange="storyPhoto(this)"></label><div class="m" style="font-size:12px;margin-top:8px">Ambil foto atau pilih dari galeri</div></div></div><label>Caption singkat</label><textarea id="story-caption" rows="2" maxlength="140" placeholder="Tambahkan cerita…"></textarea><button class="btn w" onclick="storyCreate()">Bagikan Story</button>`,
        )
      }
      window.storyPhoto = (input) =>
        window.proc(input.files?.[0], (photo) => {
          window.__kkStoryPhoto = photo
          document.querySelector('#story-preview').innerHTML =
            `<img src="${photo}" alt="Pratinjau Story" style="width:100%;height:100%;object-fit:cover;border-radius:16px">`
        })
      window.storyCreate = async () => {
        const photo = window.__kkStoryPhoto
        const caption = document.querySelector('#story-caption')?.value?.trim() ?? ''
        if (!activeUser) return
        if (!photo) {
          window.toast('Pilih foto untuk Story terlebih dahulu.')
          return
        }
        if (state.storySaving) return
        state.storySaving = true
        const createdAt = new Date().toISOString()
        const storyId = crypto.randomUUID()
        const payload = { authorName: state.name, photo, caption, createdAt }
        const story = { ...payload, me: 1, __rowId: storyId }
        state.stories.unshift(story)
        window.cl_()
        window.R()
        try {
          await insertStory(activeUser.id, storyId, payload)
          window.toast('Story dibagikan dan akan hilang setelah 24 jam.')
        } catch (error) {
          state.stories = state.stories.filter((item) => item.__rowId !== storyId)
          window.R()
          showError(error)
        } finally {
          state.storySaving = false
        }
      }

      const showStory = (storyId) => {
        const stories = storyList()
        const index = stories.findIndex((story) => story.__rowId === storyId)
        const story = stories[index]
        if (!story) {
          window.closeSocialScreen()
          return
        }
        closeStoryTimer()
        socialRoot.hidden = false
        socialRoot.innerHTML = `<div class="story-viewer"><div><div class="story-progress"><i></i></div><div class="social-head" style="color:#fff;margin-top:12px"><b>${socialEscape(story.authorName || 'Pengguna')}</b><span style="flex:1"></span>${story.me ? `<button class="btn s d" onclick="storyDelete('${story.__rowId}')">Hapus</button>` : ''}<button class="btn s o" style="color:#fff" onclick="closeSocialScreen()">Tutup</button></div></div><div class="story-content"><img src="${socialEscape(story.photo)}" alt="Story ${socialEscape(story.authorName)}"><div class="story-caption">${socialEscape(story.caption)}</div></div><div class="m" style="color:#fff;text-align:center">${index + 1} / ${stories.length}</div></div>`
        storyTimer = window.setTimeout(() => {
          if (index + 1 < stories.length) showStory(stories[index + 1].__rowId)
          else window.closeSocialScreen()
        }, 5000)
      }
      window.storyOpen = showStory
      window.storyDelete = async (storyId) => {
        const story = state.stories.find((item) => item.__rowId === storyId)
        if (!story?.me || !activeUser) return
        state.stories = state.stories.filter((item) => item.__rowId !== storyId)
        window.R()
        window.closeSocialScreen()
        try {
          await deleteStory(activeUser.id, storyId)
          window.toast('Story dihapus.')
        } catch (error) {
          state.stories.push(story)
          window.R()
          showError(error)
        }
      }

      const knownName = (userId) =>
        state.fp.find((post) => post.authorId === userId)?.a ??
        state.stories.find((story) => story.authorId === userId)?.authorName ??
        'Pengguna'
      const participantFor = (message) => {
        const participant =
          message.senderId === activeUser.id
            ? { id: message.recipientId, name: message.recipientName }
            : { id: message.senderId, name: message.senderName }
        return { ...participant, name: participant.name || knownName(participant.id) }
      }
      const messagesFor = (messages, otherUserId) =>
        messages.filter(
          (message) =>
            (message.senderId === activeUser.id && message.recipientId === otherUserId) ||
            (message.senderId === otherUserId && message.recipientId === activeUser.id),
        )
      const renderConversationList = (messages) => {
        const latestByUser = new Map()
        messages.slice().reverse().forEach((message) => {
          const partner = participantFor(message)
          if (partner.id && !latestByUser.has(partner.id)) latestByUser.set(partner.id, { partner, message })
        })
        const conversations = [...latestByUser.values()]
        socialRoot.innerHTML = `<div class="social-head"><button class="btn s o" onclick="closeSocialScreen()">Tutup</button><h2>Pesan</h2></div><div class="social-scroll">${conversations.length ? conversations.map(({ partner, message }) => `<div class="dm-item" onclick="openConversation('${socialEscape(partner.id)}')"><div class="dm-avatar">${socialEscape(initials(partner.name))}</div><div class="dm-text"><b>${socialEscape(partner.name || 'Pengguna')}</b><div class="m" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${socialEscape(message.text)}</div></div><span class="m">${new Date(message.createdAt).toLocaleDateString('id-ID')}</span></div>`).join('') : '<div class="empty">Belum ada percakapan. Ketuk nama pengguna di Feed untuk memulai.</div>'}</div>`
      }
      const renderMessageBubbles = (messages) =>
        messages.map((message) => `<div class="dm-bubble ${message.senderId === activeUser.id ? 'mine' : ''}"><div>${socialEscape(message.text)}</div><div style="font-size:10px;opacity:.72;margin-top:4px">${new Date(message.createdAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</div></div>`).join('')
      const renderChatMessages = () => {
        const bubbles = socialRoot.querySelector('#dm-bubbles')
        if (!bubbles) return
        bubbles.innerHTML = renderMessageBubbles(state.dmMessages ?? [])
        bubbles.scrollTop = bubbles.scrollHeight
      }
      const renderChatScreen = () => {
        const partner = state.dmPartner
        socialRoot.hidden = false
        socialRoot.innerHTML = `<div class="social-head"><button class="btn s o" onclick="dmBack()">Kembali</button><div class="dm-avatar">${socialEscape(initials(partner.name))}</div><h2>${socialEscape(partner.name)}</h2></div><div class="dm-bubbles" id="dm-bubbles"></div><div class="dm-compose"><input id="dm-input" placeholder="Tulis pesan…" onkeydown="if(event.key==='Enter')sendDm()"><button class="btn" onclick="sendDm()">Kirim</button></div>`
        renderChatMessages()
      }
      const refreshConversation = async () => {
        const messages = await loadDirectMessages(activeUser.id, state.dmPartner.id)
        state.dmMessages = messagesFor(messages, state.dmPartner.id)
        renderChatMessages()
      }
      window.openInbox = async () => {
        if (!activeUser) return
        window.clearInterval(dmPollTimer)
        closeStoryTimer()
        socialRoot.hidden = false
        socialRoot.innerHTML = '<div class="social-head"><button class="btn s o" onclick="closeSocialScreen()">Tutup</button><h2>Pesan</h2></div><div class="empty">Memuat percakapan…</div>'
        try {
          renderConversationList(await loadDirectMessages(activeUser.id))
        } catch (error) {
          showError(error)
          socialRoot.innerHTML = '<div class="social-head"><button class="btn s o" onclick="closeSocialScreen()">Tutup</button><h2>Pesan</h2></div><div class="empty">Percakapan tidak dapat dimuat.</div>'
        }
      }
      window.openUserCard = (userId) => {
        if (!activeUser || !userId || userId === activeUser.id) return
        const post = state.fp.find((item) => item.authorId === userId)
        const story = state.stories.find((item) => item.authorId === userId)
        const name = post?.a ?? story?.authorName ?? 'Pengguna'
        window.open_(
          `<div style="text-align:center;padding:8px 0 16px"><div class="dm-avatar" style="margin:0 auto 10px">${socialEscape(initials(name))}</div><h2>${socialEscape(name)}</h2></div><button class="btn w" onclick="cl_();openConversation('${socialEscape(userId)}')">Kirim Pesan</button>`,
        )
      }
      window.openConversation = async (recipientId) => {
        if (!activeUser || !recipientId || recipientId === activeUser.id) return
        const post = state.fp.find((item) => item.authorId === recipientId)
        const story = state.stories.find((item) => item.authorId === recipientId)
        state.dmPartner = {
          id: recipientId,
          name: post?.a ?? story?.authorName ?? 'Pengguna',
        }
        window.clearInterval(dmPollTimer)
        closeStoryTimer()
        state.dmMessages = []
        renderChatScreen()
        try {
          await refreshConversation()
          dmPollTimer = window.setInterval(async () => {
            try {
              await refreshConversation()
            } catch (error) {
              window.clearInterval(dmPollTimer)
              dmPollTimer = undefined
              showError(error)
            }
          }, 4000)
        } catch (error) {
          showError(error)
        }
      }
      window.dmBack = () => {
        window.clearInterval(dmPollTimer)
        dmPollTimer = undefined
        window.openInbox()
      }
      window.sendDm = async () => {
        const input = socialRoot.querySelector('#dm-input')
        const text = input?.value?.trim()
        if (!text || !activeUser || !state.dmPartner || state.dmSending) return
        state.dmSending = true
        const payload = {
          senderId: activeUser.id,
          senderName: state.name,
          recipientId: state.dmPartner.id,
          recipientName: state.dmPartner.name,
          text,
          createdAt: new Date().toISOString(),
        }
        const optimisticId = crypto.randomUUID()
        state.dmMessages.push({ ...payload, __optimisticId: optimisticId })
        if (input) input.value = ''
        renderChatMessages()
        try {
          const saved = await sendDirectMessage(activeUser.id, payload)
          state.dmMessages = state.dmMessages.map((message) =>
            message.__optimisticId === optimisticId ? saved : message,
          )
          renderChatMessages()
        } catch (error) {
          state.dmMessages = state.dmMessages.filter((message) => message.__optimisticId !== optimisticId)
          renderChatMessages()
          showError(error)
        } finally {
          state.dmSending = false
        }
      }

      window.apply = (name) => {
        window.open_(
          `<h2 style="margin-bottom:14px">Ajukan adopsi · ${name}</h2><label>Nama lengkap</label><input id="ap_name"><label>No. HP</label><input id="ap_phone" type="tel"><label>Alasan ingin mengadopsi</label><textarea id="ap_reason" rows="3"></textarea><button class="btn w" onclick="submitAdoption('${name.replaceAll("'", "\\'")}')">Kirim</button>`,
        )
      }
      window.submitAdoption = (name) => {
        const applicant = document.querySelector('#ap_name')?.value?.trim()
        const phone = document.querySelector('#ap_phone')?.value?.trim()
        const reason = document.querySelector('#ap_reason')?.value?.trim()
        if (!applicant || !phone || !reason) {
          window.toast('Lengkapi nama, nomor HP, dan alasan adopsi.')
          return
        }
        state.applications.push({ petName: name, applicant, phone, reason, createdAt: new Date().toISOString() })
        if (!state.ap.includes(name)) state.ap.push(name)
        window.cl_()
        window.R()
        window.toast('Pengajuan adopsi terkirim.')
      }

      const interactionWrites = new Set()
      window.fLike = async (index) => {
        const post = state.fp[index]
        if (!post || !activeUser) return
        const postId = post.__rowId
        if (interactionWrites.has(postId)) return
        interactionWrites.add(postId)

        const previousInteractions = state.interactions
        const previousLiked = Boolean(post.k)
        const previousCount = Number(post.l) || 0
        const ownLikes = previousInteractions.filter(
          (interaction) =>
            interaction.postId === postId &&
            interaction.type === 'like' &&
            interaction.userId === activeUser.id &&
            interaction.active !== false,
        )
        if (previousLiked) {
          state.interactions = previousInteractions.filter((interaction) => !ownLikes.includes(interaction))
          post.k = 0
          post.l = Math.max(0, previousCount - Math.max(1, ownLikes.length))
        } else {
          state.interactions = [
            ...previousInteractions,
            {
              type: 'like',
              postId,
              authorName: state.name,
              userId: activeUser.id,
              __optimisticId: crypto.randomUUID(),
            },
          ]
          post.k = 1
          post.l = previousCount + 1
        }
        window.R()

        try {
          if (previousLiked) {
            await deleteCommunityLikes(activeUser.id, postId)
          } else {
            await insertCommunityInteraction(activeUser.id, {
              type: 'like',
              postId,
              authorName: state.name,
            })
          }
        } catch (error) {
          state.interactions = previousInteractions
          post.k = previousLiked ? 1 : 0
          post.l = previousCount
          window.R()
          showError(error)
        } finally {
          interactionWrites.delete(postId)
        }
      }

      window.fSend = async (index) => {
        const post = state.fp[index]
        const input = document.querySelector('#cmi')
        const text = input?.value?.trim()
        if (!post || !text || !activeUser) return

        const replyTarget =
          state.replyTarget?.postId === post.__rowId ? state.replyTarget : null
        const commentId = crypto.randomUUID()
        const payload = {
          type: 'comment',
          postId: post.__rowId,
          authorName: state.name,
          text,
          createdAt: new Date().toISOString(),
        }
        if (replyTarget) {
          payload.parentCommentId = replyTarget.commentId
          payload.replyToName = replyTarget.authorName
        }
        const comment = {
          ...payload,
          id: commentId,
          authorId: activeUser.id,
          __optimisticId: commentId,
        }
        state.interactions.push(comment)
        ;(post.cm ??= []).push(comment)
        state.replyTarget = null
        if (input) input.value = ''
        window.R()

        try {
          await insertCommunityInteraction(activeUser.id, payload, commentId)
        } catch (error) {
          state.interactions = state.interactions.filter(
            (interaction) => interaction.__optimisticId !== comment.__optimisticId,
          )
          post.cm = post.cm.filter((item) => item !== comment)
          if (replyTarget && !state.replyTarget) state.replyTarget = replyTarget
          window.R()
          showError(error)
        }
      }
      window.fReply = (index, commentId) => {
        const post = state.fp[index]
        const comment = post?.cm.find((item) => item.id === commentId)
        if (!post || !comment) return
        state.replyTarget = {
          postId: post.__rowId,
          commentId,
          authorName: comment.authorName,
        }
        state.fo = index
        window.R()
        document.querySelector('#cmi')?.focus()
      }
      window.fReplyCancel = () => {
        state.replyTarget = null
        window.R()
      }

      window.syncCommentLike = async (post, comment) => {
        if (!activeUser) return
        const cId = comment.id || comment.__rowId
        if (!cId) return
        try {
          if (comment.liked) {
            await insertCommunityInteraction(activeUser.id, {
              type: 'comment_like',
              commentId: cId,
              postId: post.__rowId,
              createdAt: new Date().toISOString(),
            })
          } else {
            await deleteCommentLikes(activeUser.id, cId)
          }
        } catch (error) {
          showError(error)
        }
      }

      window.fSendWithText = async (index, text) => {
        const post = state.fp[index]
        if (!post || !text || !activeUser) return

        const commentId = crypto.randomUUID()
        const payload = {
          type: 'comment',
          postId: post.__rowId,
          authorName: state.name,
          text,
          createdAt: new Date().toISOString(),
        }
        const comment = {
          ...payload,
          id: commentId,
          authorId: activeUser.id,
          __optimisticId: commentId,
        }
        state.interactions.push(comment)
        ;(post.cm ??= []).push(comment)
        window.R()

        try {
          await insertCommunityInteraction(activeUser.id, payload, commentId)
        } catch (error) {
          post.cm = post.cm.filter((item) => item !== comment)
          window.R()
          showError(error)
        }
      }

      window.syncSavePost = async (post) => {
        if (!activeUser || !post.__rowId) return
        try {
          if (post.saved) {
            await insertCommunityInteraction(activeUser.id, {
              type: 'save_post',
              postId: post.__rowId,
              createdAt: new Date().toISOString(),
            })
          } else {
            await deleteSavePost(activeUser.id, post.__rowId)
          }
        } catch (error) {
          showError(error)
        }
      }

      window.fdAdd = (kind, grams) => {
        if (!state.cats.length) {
          window.toast('Tambahkan kucing terlebih dahulu.')
          return
        }
        state.fd.unshift([
          new Date().toTimeString().slice(0, 5),
          grams,
          kind,
          state.cur,
          localDateKey(),
        ])
        window.R()
        window.toast(`Makan tercatat untuk ${state.cats[state.cur].n}`)
      }
      window.gzFeed = (kind, grams) => window.fdAdd(kind, grams)

      window.drink = (ml) => {
        if (!state.cats.length) {
          window.toast('Tambahkan kucing terlebih dahulu.')
          return
        }
        state.water = Math.max(0, state.water + ml)
        state.waterLog.unshift({
          catId: state.cats[state.cur].id ?? state.cur,
          deltaMl: ml,
          loggedAt: new Date().toISOString(),
        })
        window.R()
        window.toast(ml > 0 ? `+${ml} ml air tercatat untuk ${state.cats[state.cur].n}` : 'Catatan minum dikurangi')
      }

      const originalSignOut = window.signOutKucingKu
      window.__kkSignOut = originalSignOut
      window.auth(0)

      const setInitialSession = async () => {
        const fallbackTimer = window.setTimeout(() => {
          document.querySelector('#ld')?.classList.add('off')
        }, 3000)
        try {
          const sessionPromise = getSession()
          const timeoutPromise = new Promise((resolve) => window.setTimeout(() => resolve(null), 2500))
          const session = await Promise.race([sessionPromise, timeoutPromise])
          if (session?.user) {
            await initializeForUser(state, session.user)
          } else {
            window.R()
            window.setTimeout(() => {
              document.querySelector('#ld')?.classList.add('off')
              window.onb()
            }, 500)
          }
        } catch (error) {
          showError(error)
          window.R()
          document.querySelector('#ld')?.classList.add('off')
          window.auth(0)
        } finally {
          window.clearTimeout(fallbackTimer)
          document.querySelector('#ld')?.classList.add('off')
        }
      }

      await setInitialSession()
    }

    try {
      cleanup = installLegacyApp(mountRef.current)
    } catch (error) {
      showError(error)
    }

    return () => {
      window.clearTimeout(saveTimer)
      cleanup()
      document.body.classList.remove('native-app')
      delete window.__kkLegacyReady
      delete window.__kkState
      delete window.__kkUser
      delete window.__kkSaveProfile
      delete window.__kkSignOut
      delete window.__kkToday
    }
  }, [])

  return <div id="prototype-root" ref={mountRef} />
}

export default App
