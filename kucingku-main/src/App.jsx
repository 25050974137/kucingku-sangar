import { useEffect, useRef } from 'react'
import { Capacitor } from '@capacitor/core'
import { Geolocation } from '@capacitor/geolocation'
import L from 'leaflet'
import OpeningHours from 'opening_hours'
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
  insertCatLocation,
  loadLatestCatLocation,
  loadCatLocationHistory,
  subscribeToCatLocations,
  removeCatLocationsSubscription,
  persistAppData,
  signIn,
  signOut,
  signUp,
  sendDirectMessage,
  updateProfile,
} from './services/supabase'
import { searchNearbyPetPlaces, loadFavoritePlaces, loadPlaceReviews, requestPlacesProxy, saveFavoritePlace, removeFavoritePlace, addPlaceReview, searchPlaceSuggestions } from './services/places'
import { cleanAiResponse, generateGeminiText } from './services/gemini'
import 'leaflet/dist/leaflet.css'
import 'leaflet.markercluster/dist/MarkerCluster.Default.css'
import 'leaflet.markercluster'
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

const DEFAULT_TRACKER_LOCATION = {
  latitude: -7.2575,
  longitude: 112.7521,
}

const DEFAULT_CLINIC_LOCATION = {
  latitude: -7.4722,
  longitude: 112.4336,
  cityName: 'Mojokerto',
  label: 'Mojokerto, Jawa Timur',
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

function validNavigationPoint(point) {
  const latitude = Number(point?.latitude)
  const longitude = Number(point?.longitude)
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
  )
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

function clinicOpeningStatus(openingHours) {
  if (!openingHours) return 'Tidak diketahui'
  try {
    const hours = new OpeningHours(openingHours)
    return hours.getState() ? 'Buka' : 'Tutup'
  } catch {
    return 'Tidak diketahui'
  }
}

function clinicMarkerColor() {
  return '#2563eb'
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
    amenity === 'veterinary' ||
    ['vet', 'veterinary', 'veterinarian'].includes(String(healthcare).toLowerCase()) ||
    place['healthcare:speciality'] === 'veterinary' ||
    place['healthcare:specialty'] === 'veterinary'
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
let trackerMapFallbackCenter
let trackerMarker
let trackerMarkerPhoto
let trackerZoneCircle
let trackerRouteLine
let trackerMapControls
let trackerUserMarker
let trackerNavigationLine
let trackerZoneClickHandler
let trackerCenterButton
let clinicMap
let clinicMapElement
let clinicMapMarkers
let clinicMapPlaceMarkers
let clinicUserMarker
let clinicAccuracyCircle
let clinicMapRoute
let clinicMapRouteTarget
let clinicMapSelectedPlaceId
let clinicMapCenterButton
let clinicMapSearchAreaButton
let clinicMapSearchReference
let clinicMapSearchReferenceZoom
let clinicMapLastTarget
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
  trackerMapFallbackCenter = undefined
  trackerMarker = undefined
  trackerMarkerPhoto = undefined
  trackerZoneCircle = undefined
  trackerRouteLine = undefined
  trackerMapControls?.remove()
  trackerMapControls = undefined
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

function syncTrackerNavigationLayers(
  position,
  route = [],
  isFallback = false,
  routeActive = false,
  showUserMarker = true,
) {
  if (!trackerMap) return
  const userCoordinates = position
    ? [Number(position.latitude), Number(position.longitude)]
    : []
  if (showUserMarker && userCoordinates.length === 2 && userCoordinates.every(Number.isFinite)) {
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
  if (routeActive && routeCoordinates.length > 1) {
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

function addTrackerMapControls(map) {
  const controls = document.createElement('div')
  controls.className = 'tracker-map-controls'
  L.DomEvent.disableClickPropagation(controls)
  L.DomEvent.disableScrollPropagation(controls)

  const trailButton = document.createElement('button')
  trailButton.type = 'button'
  trailButton.className = 'tracker-map-control'
  trailButton.setAttribute('aria-label', 'Tampilkan jejak hari ini')
  trailButton.title = 'Jejak hari ini'
  trailButton.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 18c3-8 5-11 8-11 2.5 0 2.5 4 5 4 1.2 0 2.1-.7 3-2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="4" cy="18" r="2" fill="currentColor"/><circle cx="20" cy="9" r="2" fill="currentColor"/></svg><span>Jejak</span>'
  trailButton.addEventListener('click', () => window.toggleTrackerTrail?.())

  const zoneButton = document.createElement('button')
  zoneButton.type = 'button'
  zoneButton.className = 'tracker-map-control'
  zoneButton.setAttribute('aria-label', 'Atur zona rumah')
  zoneButton.title = 'Atur zona rumah'
  zoneButton.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg><span>Zona</span>'
  zoneButton.addEventListener('click', () => window.toggleTrackerZoneSettings?.())

  const zonePopover = document.createElement('div')
  zonePopover.className = 'tracker-zone-popover'
  zonePopover.setAttribute('role', 'group')
  zonePopover.setAttribute('aria-label', 'Radius zona rumah')
  const zoneLabel = document.createElement('span')
  zoneLabel.textContent = 'Titik rumah: lokasi HP ini'
  zonePopover.append(zoneLabel)
  for (const radius of [50, 100, 250]) {
    const radiusButton = document.createElement('button')
    radiusButton.type = 'button'
    radiusButton.dataset.radius = String(radius)
    radiusButton.textContent = `${radius} m`
    radiusButton.setAttribute('aria-label', `Atur radius zona rumah ${radius} meter`)
    radiusButton.addEventListener('click', () => window.setTrackerHomeZone?.(radius))
    zonePopover.append(radiusButton)
  }

  controls.append(trailButton, zoneButton, zonePopover)
  map.getContainer().append(controls)
  trackerMapControls = controls
}

function updateTrackerMapControls(trailEnabled, zoneSettingsOpen, zoneRadius, hasHomeZone) {
  if (!trackerMapControls) return
  const [trailButton, zoneButton, zonePopover] = trackerMapControls.children
  trailButton?.classList.toggle('is-active', trailEnabled)
  trailButton?.setAttribute('aria-pressed', String(Boolean(trailEnabled)))
  trailButton?.setAttribute(
    'aria-label',
    trailEnabled ? 'Sembunyikan jejak hari ini' : 'Tampilkan jejak hari ini',
  )
  zoneButton?.classList.toggle('is-active', hasHomeZone)
  zoneButton?.setAttribute('aria-expanded', String(Boolean(zoneSettingsOpen)))
  if (zonePopover) zonePopover.hidden = !zoneSettingsOpen
  zonePopover?.querySelectorAll('button[data-radius]').forEach((button) => {
    const selected = Number(button.dataset.radius) === Number(zoneRadius)
    button.classList.toggle('is-active', selected)
    button.setAttribute('aria-pressed', String(selected))
  })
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
  fallbackCenter = DEFAULT_TRACKER_LOCATION,
  trailEnabled = false,
  zoneSettingsOpen = false,
  homeZoneConfigured = false,
  userPosition = null,
  showUserMarker = true,
  mapControlsEnabled = true,
) {
  const element = document.querySelector('#tracker-live-map')
  if (!element) {
    removeTrackerMap()
    return
  }
  const hasPoint = validNavigationPoint(point)
  const mapPoint = hasPoint ? point : fallbackCenter
  const coordinates = [Number(mapPoint.latitude), Number(mapPoint.longitude)]
  element.classList.toggle('tracker-mini-map', centerOnPoint)
  const circleCenter = zoneCenter || userPosition || (homeZoneConfigured ? null : mapPoint)
  const zoneCoordinates = circleCenter
    ? [Number(circleCenter.latitude), Number(circleCenter.longitude)]
    : null
  const catOutsideHomeZone =
    homeZoneConfigured &&
    hasPoint &&
    validNavigationPoint(circleCenter) &&
    distanceMeters(point, circleCenter) > zoneRadius
  const routeCoordinates = hasPoint && trailEnabled
    ? history
        .map((item) => [Number(item.latitude), Number(item.longitude)])
        .filter((coordinate) => coordinate.every(Number.isFinite))
        .reverse()
    : []
  const fallbackChanged =
    !trackerMapFallbackCenter ||
    distanceMeters(trackerMapFallbackCenter, fallbackCenter) > 100
  if (
    trackerMap &&
    trackerMapElement === element &&
    trackerMapMiniMode === centerOnPoint
  ) {
    let markerMoved = false
    let markerRemoved = false
    if (hasPoint) {
      if (!trackerMarker) {
        trackerMarker = L.marker(coordinates, {
          icon: createTrackerIcon(catPhoto),
          keyboard: false,
          interactive: !centerOnPoint,
        }).addTo(trackerMap)
        trackerMarkerPhoto = catPhoto
        markerMoved = true
      } else {
        if (trackerMarkerPhoto !== catPhoto) {
          trackerMarker.setIcon(createTrackerIcon(catPhoto))
          trackerMarkerPhoto = catPhoto
        }
        const currentCoordinates = trackerMarker.getLatLng()
        markerMoved =
          currentCoordinates.lat !== coordinates[0] ||
          currentCoordinates.lng !== coordinates[1]
        if (markerMoved) trackerMarker.setLatLng(coordinates)
      }
      if (centerOnPoint) {
        trackerMap.setView(coordinates, trackerMap.getZoom(), { animate: false })
      } else if (
        catOutsideHomeZone &&
        !navigationActive &&
        (!trackerMap.getBounds().contains(coordinates) ||
          !trackerMap.getBounds().contains(zoneCoordinates))
      ) {
        trackerMap.fitBounds([coordinates, zoneCoordinates], {
          padding: [36, 36],
          maxZoom: 15,
          animate: true,
        })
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
    } else if (trackerMarker) {
      trackerMarker.remove()
      trackerMarker = undefined
      trackerMarkerPhoto = undefined
      markerRemoved = true
    }
    if (!hasPoint && (markerRemoved || fallbackChanged)) {
      trackerMap.flyTo(coordinates, Math.max(13, trackerMap.getZoom()), { duration: 0.8 })
    }
    trackerMapFallbackCenter = {
      latitude: Number(fallbackCenter.latitude),
      longitude: Number(fallbackCenter.longitude),
    }
    if (zoneCoordinates && zoneCoordinates.every(Number.isFinite)) {
      if (trackerZoneCircle) {
        trackerZoneCircle.setLatLng(zoneCoordinates)
        trackerZoneCircle.setRadius(zoneRadius)
        trackerZoneCircle.setStyle({
          color: '#22c55e',
          fillColor: '#22c55e',
          fillOpacity: 0.12,
          weight: 2,
        })
        const label = homeZoneConfigured
          ? 'Zona Aman Rumah'
          : 'Area sementara · atur Zona Rumah'
        if (trackerZoneCircle.getTooltip()) trackerZoneCircle.setTooltipContent(label)
        else trackerZoneCircle.bindTooltip(label)
      } else {
        trackerZoneCircle = L.circle(zoneCoordinates, {
          radius: zoneRadius,
          color: '#22c55e',
          fillColor: '#22c55e',
          fillOpacity: 0.12,
          weight: 2,
          interactive: !centerOnPoint,
        }).addTo(trackerMap).bindTooltip(
          homeZoneConfigured ? 'Zona Aman Rumah' : 'Area sementara · atur Zona Rumah',
        )
      }
    } else if (trackerZoneCircle) {
      trackerZoneCircle.remove()
      trackerZoneCircle = undefined
    }
    if (routeCoordinates.length > 1 && trackerRouteLine) {
      trackerRouteLine.setLatLngs(routeCoordinates)
    } else if (routeCoordinates.length > 1) {
      trackerRouteLine = L.polyline(routeCoordinates, { color: '#2563eb', weight: 4 }).addTo(trackerMap)
    } else if (trackerRouteLine) {
      trackerRouteLine.remove()
      trackerRouteLine = undefined
    }
    syncTrackerNavigationLayers(
      userPosition || navigationPosition,
      navigationRoute,
      navigationRouteFallback,
      navigationActive,
      showUserMarker,
    )
    if (!centerOnPoint && mapControlsEnabled && !trackerMapControls) {
      addTrackerMapControls(trackerMap)
    } else if (!mapControlsEnabled && trackerMapControls) {
      trackerMapControls.remove()
      trackerMapControls = undefined
    }
    updateTrackerMapControls(
      trailEnabled,
      zoneSettingsOpen,
      zoneRadius,
      homeZoneConfigured,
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
  }).setView(coordinates, hasPoint ? 16 : 13, { animate: false })
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors',
  }).addTo(trackerMap)
  trackerMapFallbackCenter = {
    latitude: Number(fallbackCenter.latitude),
    longitude: Number(fallbackCenter.longitude),
  }
  if (hasPoint) {
    trackerMarkerPhoto = catPhoto
    trackerMarker = L.marker(coordinates, {
      icon: createTrackerIcon(catPhoto),
      keyboard: false,
      interactive: !centerOnPoint,
    }).addTo(trackerMap)
  }
  if (zoneCoordinates && zoneCoordinates.every(Number.isFinite)) {
    trackerZoneCircle = L.circle(zoneCoordinates, {
      radius: zoneRadius,
      color: '#22c55e',
      fillColor: '#22c55e',
      fillOpacity: 0.12,
      weight: 2,
      interactive: !centerOnPoint,
    }).addTo(trackerMap).bindTooltip(
      homeZoneConfigured ? 'Zona Aman Rumah' : 'Area sementara · atur Zona Rumah',
    )
  }
  if (routeCoordinates.length > 1) {
    trackerRouteLine = L.polyline(routeCoordinates, {
      color: '#2563eb',
      weight: 4,
      interactive: !centerOnPoint,
    }).addTo(trackerMap)
  }
  syncTrackerNavigationLayers(
    userPosition || navigationPosition,
    navigationRoute,
    navigationRouteFallback,
    navigationActive,
    showUserMarker,
  )
  if (centerOnPoint) {
    trackerCenterButton = addMapOverlayButton(
      trackerMap,
      'map-center-button',
      'Pusatkan Lokasi',
      mapTargetSvg,
      () => {
        const target = trackerMarker?.getLatLng() ?? coordinates
        trackerMap.flyTo(target, Math.max(16, trackerMap.getZoom()), { duration: 0.8 })
      },
    )
  }
  if (catOutsideHomeZone && !centerOnPoint) {
    trackerMap.fitBounds([coordinates, zoneCoordinates], {
      padding: [36, 36],
      maxZoom: 15,
      animate: false,
    })
  }
  if (allowZoneCenterSelection) {
    trackerZoneClickHandler = (event) =>
      window.setSafeZoneCenterFromMap?.(event.latlng.lat, event.latlng.lng)
    trackerMap.on('click', trackerZoneClickHandler)
  }
  if (!centerOnPoint && mapControlsEnabled) addTrackerMapControls(trackerMap)
  updateTrackerMapControls(
    trailEnabled,
    zoneSettingsOpen,
    zoneRadius,
    homeZoneConfigured,
  )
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
  clinicUserMarker = undefined
  clinicAccuracyCircle = undefined
  clinicMapRoute = undefined
  clinicMapRouteTarget = undefined
  clinicMapCenterButton = undefined
  clinicMapSearchAreaButton = undefined
  clinicMapSearchReference = undefined
  clinicMapSearchReferenceZoom = undefined
  clinicMapLastTarget = undefined
  clinicMapProgrammaticMoveUntil = 0
  clinicMapUserMoved = false
}

function createClinicMarkerIcon(category, selected = false) {
  const color = clinicMarkerColor()
  const glyph =
    category === 'Pet shop'
      ? '<path d="M5 9h14l1 11H4L5 9Zm3 0a4 4 0 0 1 8 0" fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
      : category === 'Grooming'
        ? '<path d="M6 5l12 14M18 5 6 19M5 8l2-2m10 12 2-2M5 16l2 2m10-12 2 2" fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round"/>'
        : '<path d="M12 5v14M5 12h14" fill="none" stroke="white" stroke-width="2.4" stroke-linecap="round"/>'
  return L.divIcon({
    className: 'clinic-marker-icon',
    html: `<span class="clinic-marker-pin${selected ? ' is-selected' : ''}" style="--clinic-marker-color:${color}"><svg viewBox="0 0 24 24" aria-hidden="true">${glyph}</svg></span>`,
    iconSize: selected ? [46, 54] : [38, 46],
    iconAnchor: selected ? [23, 50] : [19, 42],
    popupAnchor: [0, -38],
  })
}

function syncClinicMap(element, center, places, route, centerSource = 'gps', userLocation = null) {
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
      zoomControl: true,
      attributionControl: true,
      fadeAnimation: false,
      zoomAnimation: false,
      dragging: true,
      touchZoom: true,
      scrollWheelZoom: true,
      doubleClickZoom: true,
      boxZoom: true,
    }).setView(coordinates, 13, { animate: false })
    clinicMapLastTarget = {
      latitude: coordinates[0],
      longitude: coordinates[1],
      source: centerSource,
    }
    L.tileLayer(
      import.meta.env.VITE_MAP_TILE_URL ||
        'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
      },
    ).addTo(clinicMap)
    clinicMapMarkers = L.markerClusterGroup({
      maxClusterRadius: 44,
      showCoverageOnHover: false,
      spiderfyOnMaxZoom: true,
    }).addTo(clinicMap)
    clinicMapPlaceMarkers = new Map()
    clinicMapUserMoved = false
    clinicMapProgrammaticMoveUntil = 0
    setClinicMapSearchReference(center, 13)
    const mapInstance = clinicMap
    clinicMapCenterButton = addMapOverlayButton(
      clinicMap,
      'map-center-button',
      'Lokasi Saya',
      mapTargetSvg,
      () => {
        const currentState = window.__kkState
        const userLocation = currentState?.userLocation
        if (currentState) {
          currentState.clinicLocationSource = 'gps'
          currentState.clinicQuery = ''
          window.clinicUseLocation?.()
        }
        clinicMapUserMoved = false
        if (userLocation) {
          const target = {
            latitude: Number(userLocation.latitude),
            longitude: Number(userLocation.longitude),
          }
          if (!Number.isFinite(target.latitude) || !Number.isFinite(target.longitude)) return
          noteClinicMapProgrammaticMove(mapInstance, target, Math.max(15, mapInstance.getZoom()))
          mapInstance.flyTo(
            [target.latitude, target.longitude],
            Math.max(15, mapInstance.getZoom()),
            { duration: 0.8 },
          )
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
  } else if (!route) {
    const targetChanged =
      !clinicMapLastTarget ||
      distanceMeters(clinicMapLastTarget, center) > 100
    const sourceChanged = clinicMapLastTarget?.source !== centerSource
    if (targetChanged && (!clinicMapUserMoved || sourceChanged)) {
      noteClinicMapProgrammaticMove(clinicMap, center, clinicMap.getZoom())
      clinicMap.setView(coordinates, clinicMap.getZoom(), { animate: false })
      clinicMapUserMoved = false
    }
    clinicMapLastTarget = {
      latitude: coordinates[0],
      longitude: coordinates[1],
      source: centerSource,
    }
  }
  clinicMapMarkers.clearLayers()
  clinicMapPlaceMarkers.clear()
  clinicUserMarker?.remove()
  clinicAccuracyCircle?.remove()
  clinicUserMarker = undefined
  clinicAccuracyCircle = undefined
  for (const place of places.filter(isValidPetPlace)) {
    const categoryLabel =
      place.category === 'Pet shop'
        ? 'Petshop'
        : place.category === 'Grooming'
          ? 'Grooming'
          : 'Klinik Hewan'
    const marker = L.marker([place.latitude, place.longitude], {
      icon: createClinicMarkerIcon(place.category, place.id === clinicMapSelectedPlaceId),
      title: `${place.name} · ${categoryLabel}`,
      alt: `${categoryLabel}: ${place.name}`,
    })
    const popup = document.createElement('div')
    const name = document.createElement('strong')
    name.textContent = place.name
    const details = document.createElement('div')
    details.textContent = `${categoryLabel} · ${place.distanceKm.toFixed(1)} km`
    const address = document.createElement('div')
    address.textContent = place.address || 'Alamat tidak dicantumkan di OpenStreetMap'
    const hours = document.createElement('div')
    hours.textContent = place.openingHours || 'Jam buka tidak tercantum'
    const routeButton = document.createElement('button')
    routeButton.type = 'button'
    routeButton.className = 'clinic-popup-route'
    routeButton.textContent = 'Rute di Peta'
    routeButton.addEventListener('click', (event) => {
      L.DomEvent.stopPropagation(event)
      window.clinicRouteOnMap?.(place.id)
    })
    popup.append(name, details, address, hours, routeButton)
    marker.bindPopup(popup)
    marker.on('click', () => window.clinicSelectPlace?.(place.id))
    marker.addTo(clinicMapMarkers)
    clinicMapPlaceMarkers.set(place.id, marker)
    if (place.id === clinicMapSelectedPlaceId) marker.openPopup()
  }
  const userLatitude = Number(userLocation?.latitude ?? userLocation?.lat)
  const userLongitude = Number(userLocation?.longitude ?? userLocation?.lon)
  const hasUserLocation =
    Number.isFinite(userLatitude) && Number.isFinite(userLongitude)
  if (hasUserLocation) {
    const accuracy = Number(userLocation?.accuracy)
    if (Number.isFinite(accuracy) && accuracy > 0) {
      clinicAccuracyCircle = L.circle([userLatitude, userLongitude], {
        radius: Math.min(accuracy, 1000),
        color: '#60a5fa',
        weight: 1,
        opacity: 0.7,
        fillColor: '#3b82f6',
        fillOpacity: 0.12,
        interactive: false,
      }).addTo(clinicMap)
    }
    clinicUserMarker = L.marker(coordinates, {
      icon: L.divIcon({
        className: 'clinic-user-location-icon',
        html: '<span class="clinic-user-location-dot" aria-hidden="true"></span>',
        iconSize: [32, 32],
        iconAnchor: [16, 16],
      }),
      title: 'Lokasi Anda Sekarang',
      alt: 'Lokasi Anda Sekarang',
    }).bindPopup('Lokasi Anda Sekarang')
      .addTo(clinicMap)
  }
  if (centerSource !== 'gps') {
    const centerMarkerLabel =
      centerSource === 'manual' ? 'Pusat pencarian' : 'Pusat sementara'
    const centerMarker = L.marker(coordinates, {
      icon: L.divIcon({
        className: 'clinic-search-pin-wrap',
        html: '<span class="clinic-search-pin" aria-hidden="true"></span>',
        iconSize: [28, 38],
        iconAnchor: [14, 36],
      }),
      title: centerMarkerLabel,
    }).bindTooltip(centerMarkerLabel, { direction: 'top' })
    centerMarker.addTo(clinicMapMarkers)
  }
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
  state.clinicCategoryFilters = ['Klinik Hewan', 'Petshop', 'Grooming']
  state.clinicRadiusKm = 10
  state.clinicOpenNowOnly = false
  state.clinicSelectedPlaceId = null
  state.clinicFavorites = []
  state.clinicReviews = []
  state.clinicReviewsLoading = false
  state.clinicShowSaved = false
  state.clinicRoute = null
  state.clinicError = ''
  state.clinicErrorStage = ''
  state.clinicLocationWarning = ''
  state.clinicSourceWarning = ''
  state.clinicDataSource = 'Menunggu data'
  state.clinicQuery = ''
  state.clinicSuggestions = []
  state.clinicSuggestionsLoading = false
  state.clinicSuggestionQuery = ''
  state.clinicSuggestionError = ''
  state.bud = 0
  state.zone = { r: 100, on: 0, center: null }
  state.gpsPosition = null
  state.gpsDistance = 0
  state.gpsError = ''
  state.trackedPosition = null
  state.trackedHistory = []
  state.trackerReportHistory = []
  state.lastLocationTimestamp = null
  state.now = Date.now()
  state.trackerAlerts = []
  state.trackerRole = 'monitor'
  state.trackerSelectedCatId = null
  state.trackerTransmitting = false
  state.trackerPackageCount = 0
  state.trackerLastPacketAt = null
  state.trackerTransmitError = ''
  state.trackerSatelliteStatus = 'Pemancar belum aktif'
  state.trackerBatteryPercent = null
  state.trackerAddress = ''
  state.trackerShowTrail = false
  state.trackerZoneSettingsOpen = false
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
            : { r: 100, on: 0, centerLat: null, centerLng: null },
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
      let trackerNavigationCatId = ''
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
      let trackerTransmitterWatchId
      let trackerTransmitterInterval
      let trackerTransmitterPoint
      let trackerTransmitterLastSentPoint
      let trackerTransmitterLastSentAt = 0
      let trackerTransmitterCatId = ''
      let trackerTransmitterUserId = ''
      let trackerTransmitterInFlight = false
      let trackerTransmitterGeneration = 0
      let trackerWakeLock
      let trackerWakeLockVisibilityHandler
      let trackerAddressController
      let trackerAddressLastPoint
      let trackerAddressLastAt = 0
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
          const outside = distance > (Number(state.zone.r) || 100)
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
        const catKey = getSelectedTrackerCat()?.trackingId ?? 'cat'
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
        trackerNavigationCatId = ''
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
        if (state.trackerRole !== 'monitor') {
          window.toast('Navigasi tersedia dalam Mode Pemantau.')
          return
        }
        if (state.trackerNavigationActive) return
        if (!state.st[1]) {
          locationPermissionDenied = false
          state.gpsError = ''
          state.st[1] = 1
          window.R()
          window.toast('Izinkan akses lokasi untuk membuat rute ke kucing.')
          return
        }
        if (!validNavigationPoint(state.gpsPosition)) {
          window.toast('Menunggu lokasi GPS HP Anda untuk membuat rute.')
          return
        }
        trackerNavigationCatId = getSelectedTrackerCat()?.trackingId ?? ''
        if (!navigator.geolocation) {
          state.trackerNavigationError = 'GPS tidak didukung perangkat ini.'
          state.trackerNavigationActive = false
          window.toast(state.trackerNavigationError)
          window.R()
          return
        }
        state.trackerNavigationActive = true
        const currentPosition =
          Date.now() - lastGpsPositionAt < 30000 ? state.gpsPosition : null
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
          if (!navigator.geolocation) {
            window.toast('GPS tidak didukung perangkat ini.')
            return
          }
          locationPermissionDenied = false
          state.gpsError = ''
          state.st[1] = 1
          window.R()
          window.toast('Izinkan akses lokasi untuk memusatkan peta ke posisi Anda.')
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
      window.centerTrackerMap = () => {
        if (!trackerMap) return
        const point =
          state.trackedPosition ||
          state.gpsPosition ||
          state.zone?.center ||
          DEFAULT_TRACKER_LOCATION
        trackerMap.flyTo(
          [Number(point.latitude), Number(point.longitude)],
          Math.max(15, trackerMap.getZoom()),
          { duration: 0.8 },
        )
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
      const refreshTrackerAddress = async (point) => {
        if (!validNavigationPoint(point)) return
        const now = Date.now()
        if (
          trackerAddressLastPoint &&
          distanceMeters(trackerAddressLastPoint, point) < 150 &&
          now - trackerAddressLastAt < 300000
        ) return
        trackerAddressLastPoint = { ...point }
        trackerAddressLastAt = now
        trackerAddressController?.abort()
        const controller = new AbortController()
        trackerAddressController = controller
        state.trackerAddress = 'Memuat lokasi...'
        try {
          const response = await requestPlacesProxy({
            action: 'reverse',
            latitude: point.latitude,
            longitude: point.longitude,
          }, controller.signal)
          if (trackerAddressController !== controller) return
          const result = response.result ?? {}
          const address = result.address ?? {}
          const road =
            address.road ||
            address.pedestrian ||
            address.footway ||
            address.residential ||
            address.path
          const locality =
            address.neighbourhood ||
            address.suburb ||
            address.quarter ||
            address.village ||
            address.town ||
            address.city ||
            address.municipality
          state.trackerAddress =
            [road, locality].filter(Boolean).join(', ') ||
            String(result.display_name ?? '').split(',').slice(0, 2).join(', ').trim() ||
            'Lokasi tidak bernama'
          window.R()
        } catch (error) {
          if (error?.name === 'AbortError' || trackerAddressController !== controller) return
          console.warn('Alamat lokasi kucing tidak dapat dimuat.', error)
          state.trackerAddress = 'Alamat tidak tersedia'
          window.R()
        } finally {
          if (trackerAddressController === controller) trackerAddressController = undefined
        }
      }
      const stopTrackerRealtime = () => {
        const channel = trackerRealtimeChannel
        trackerRealtimeChannel = undefined
        trackerRealtimeKey = ''
        if (channel) void removeCatLocationsSubscription(channel).catch(showError)
      }
      const getSelectedTrackerCat = () => {
        const cats = state.cats ?? []
        const selected =
          cats.find((cat) => cat.trackingId === state.trackerSelectedCatId) ??
          cats[state.cur] ??
          cats[0]
        if (selected) state.trackerSelectedCatId = selected.trackingId
        return selected
      }
      const normalizeTrackerLocation = (row) => ({
        ...row,
        latitude: Number(row.latitude),
        longitude: Number(row.longitude),
        accuracy: Number(row.accuracy),
        battery_percent: row.battery_percent == null ? null : Number(row.battery_percent),
        altitude: row.altitude == null ? null : Number(row.altitude),
        speed: row.speed == null ? null : Number(row.speed),
        heading: row.heading == null ? null : Number(row.heading),
      })
      const acceptTrackerLocation = (row, catId) => {
        if (
          !row?.id ||
          row.cat_id !== catId ||
          !Number.isFinite(Date.parse(row.created_at)) ||
          !validNavigationPoint(row)
        ) return
        const point = normalizeTrackerLocation(row)
        const existing = state.trackedHistory ?? []
        if (existing.some((entry) => entry.id === point.id)) return
        evaluateTrackedPoint(point)
        state.trackedHistory = [point, ...existing]
          .sort((first, second) => Date.parse(second.created_at) - Date.parse(first.created_at))
          .slice(0, 100)
        state.trackerReportHistory = [point, ...(state.trackerReportHistory ?? [])]
          .filter((entry, index, history) => history.findIndex((item) => item.id === entry.id) === index)
          .sort((first, second) => Date.parse(second.created_at) - Date.parse(first.created_at))
          .slice(0, 1000)
        const rowTimestamp = Date.parse(point.created_at)
        if (!state.trackedPosition || rowTimestamp >= (state.lastLocationTimestamp ?? 0)) {
          state.trackedPosition = point
          state.lastLocationTimestamp = rowTimestamp
        }
        state.trackerStatus = 'Online · Live GPS · Baru saja'
        state.now = Date.now()
        if (state.trackedPosition === point) void refreshTrackerAddress(point)
        if (isReady) window.R()
      }
      const releaseTrackerWakeLock = () => {
        if (trackerWakeLockVisibilityHandler) {
          document.removeEventListener('visibilitychange', trackerWakeLockVisibilityHandler)
          trackerWakeLockVisibilityHandler = undefined
        }
        const wakeLock = trackerWakeLock
        trackerWakeLock = undefined
        if (wakeLock && !wakeLock.released) {
          void wakeLock.release().catch((error) =>
            console.warn('Wake lock pemancar tidak dapat dilepas.', error),
          )
        }
      }
      const requestTrackerWakeLock = async () => {
        if (typeof navigator.wakeLock?.request !== 'function') return
        try {
          const wakeLock = await navigator.wakeLock.request('screen')
          if (!state.trackerTransmitting) {
            await wakeLock.release()
            return
          }
          trackerWakeLock = wakeLock
          wakeLock.addEventListener('release', () => {
            if (trackerWakeLock === wakeLock) trackerWakeLock = undefined
          })
        } catch (error) {
          console.warn('Wake lock layar pemancar tidak tersedia.', error)
        }
      }
      const resumeTrackerWakeLock = () => {
        if (
          state.trackerTransmitting &&
          document.visibilityState === 'visible' &&
          !trackerWakeLock
        ) void requestTrackerWakeLock()
      }
      const stopTrackerTransmitter = () => {
        if (trackerTransmitterWatchId !== undefined && navigator.geolocation) {
          navigator.geolocation.clearWatch(trackerTransmitterWatchId)
          trackerTransmitterWatchId = undefined
        }
        window.clearInterval(trackerTransmitterInterval)
        trackerTransmitterInterval = undefined
        trackerTransmitterPoint = undefined
        trackerTransmitterLastSentPoint = undefined
        trackerTransmitterLastSentAt = 0
        trackerTransmitterCatId = ''
        trackerTransmitterUserId = ''
        trackerTransmitterGeneration += 1
        trackerTransmitterInFlight = false
        releaseTrackerWakeLock()
        state.trackerTransmitting = false
        state.trackerTransmitError = ''
        state.trackerSatelliteStatus = 'Pemancar dihentikan'
      }
      const syncCatTracking = (cat) => {
        const catId = cat.trackingId
        const key = `${activeUser.id}:${catId}`
        if (trackerMonitorKey !== key) {
          trackerMonitorKey = key
          trackerStartedAt = Date.now()
          state.trackedPosition = null
          state.trackedHistory = []
          state.trackerReportHistory = []
          state.lastLocationTimestamp = null
          state.trackerAddress = ''
          trackerAddressController?.abort()
          trackerAddressController = undefined
          trackerAddressLastPoint = undefined
          trackerAddressLastAt = 0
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
          const loadLatest = () => {
            void loadLatestCatLocation(activeUser.id, catId)
              .then((row) => {
                if (trackerRealtimeKey !== key) return
                if (!row) {
                  if (!state.trackedPosition) state.trackerStatus = 'Menunggu Sinyal'
                  window.R()
                  return
                }
                acceptTrackerLocation(row, catId)
              })
              .catch((error) => {
                if (trackerRealtimeKey !== key) return
                state.trackerStatus = error instanceof Error
                  ? `Gagal membaca lokasi: ${error.message}`
                  : 'Gagal membaca lokasi.'
                showError(error)
                window.R()
              })
          }
          void loadCatLocationHistory(activeUser.id, catId, 1000)
            .then((rows) => {
              if (trackerRealtimeKey !== key) return
              const points = [...rows.map(normalizeTrackerLocation), ...(state.trackedHistory ?? [])]
                .filter((point, index, history) =>
                  history.findIndex((entry) => entry.id === point.id) === index,
                )
                .sort((first, second) => Date.parse(second.created_at) - Date.parse(first.created_at))
                .slice(0, 1000)
              state.trackedHistory = points.slice(0, 100)
              state.trackerReportHistory = points
              const latest = points[0]
              if (latest) {
                state.trackedPosition = latest
                state.lastLocationTimestamp = Date.parse(latest.created_at)
                void refreshTrackerAddress(latest)
                state.trackerStatus = Date.now() - state.lastLocationTimestamp < 30000
                  ? 'Online · Live GPS · Baru saja'
                  : 'Menunggu Sinyal'
              } else {
                state.trackerStatus = 'Menunggu Sinyal'
              }
              window.R()
            })
            .catch((error) => {
              if (trackerRealtimeKey !== key) return
              state.trackerStatus = error instanceof Error
                ? `Gagal membaca riwayat: ${error.message}`
                : 'Gagal membaca riwayat lokasi.'
              showError(error)
              window.R()
            })
          loadLatest()
          trackerHistoryInterval = window.setInterval(loadLatest, 5000)
          void subscribeToCatLocations(
            catId,
            (row) => {
              if (trackerRealtimeKey === key) acceptTrackerLocation(row, catId)
            },
            (status, error) => {
              if (trackerRealtimeKey !== key) return
              if (status === 'SUBSCRIBED') {
                window.clearInterval(trackerHistoryInterval)
                trackerHistoryInterval = undefined
                state.trackerStatus = state.trackedPosition
                  ? Date.now() - Date.parse(state.trackedPosition.created_at) < 30000
                    ? 'Online · Live GPS · Baru saja'
                    : 'Menunggu Sinyal'
                  : 'Menunggu Sinyal'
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
          )
            .then((channel) => {
              if (trackerRealtimeKey !== key) {
                void removeCatLocationsSubscription(channel).catch(showError)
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
          const end = new Date()
          end.setHours(23, 59, 59, 999)
          const start = new Date(end)
          start.setDate(start.getDate() - (historyView === 'week' ? 6 : 0))
          start.setHours(0, 0, 0, 0)
          void loadCatLocationHistory(activeUser.id, catId, 1000)
            .then((rows) => {
              if (trackerRealtimeKey !== key) return
              const mergeHistory = (loaded, realtime, limit) => {
                const uniquePoints = new Map()
                for (const point of [...loaded, ...realtime]) uniquePoints.set(point.id, point)
                return [...uniquePoints.values()]
                  .sort((first, second) => Date.parse(second.created_at) - Date.parse(first.created_at))
                  .slice(0, limit)
              }
              const periodRows = rows.filter((point) => {
                const timestamp = Date.parse(point.created_at)
                return timestamp >= start.getTime() && timestamp <= end.getTime()
              }).map(normalizeTrackerLocation)
              if (historyView === 'week') {
                state.trackerReportHistory = mergeHistory(
                  periodRows,
                  state.trackerReportHistory,
                  1000,
                )
              } else {
                state.trackedHistory = mergeHistory(periodRows, state.trackedHistory, 100)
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
        const cat = getSelectedTrackerCat()
        if (
          state.trackerTransmitting &&
          (!cat?.trackingId || cat.trackingId !== trackerTransmitterCatId)
        ) {
          stopTrackerTransmitter()
        }
        if (activeUser && isReady && cat?.trackingId && trackerNowInterval === undefined) {
          trackerNowInterval = window.setInterval(() => {
            state.now = Date.now()
            if (state.tab === 2 && state.sub[2] === 0) window.R()
          }, 2000)
        }
        if (
          activeUser &&
          isReady &&
          cat?.trackingId &&
          state.trackerRole !== 'transmitter'
        ) {
          syncCatTracking(cat)
          return
        }
        trackerMonitorKey = ''
        trackerStartedAt = 0
        window.clearInterval(trackerHistoryInterval)
        trackerHistoryInterval = undefined
        window.clearInterval(trackerMonitorInterval)
        trackerMonitorInterval = undefined
        stopTrackerRealtime()
        if (!activeUser || !isReady || !cat?.trackingId) {
          window.clearInterval(trackerNowInterval)
          trackerNowInterval = undefined
        }
      }
      const sendTrackerTransmitterPoint = async () => {
        if (
          trackerTransmitterInFlight ||
          !validNavigationPoint(trackerTransmitterPoint) ||
          !trackerTransmitterCatId ||
          !trackerTransmitterUserId ||
          !state.trackerTransmitting
        ) return
        const now = Date.now()
        const movedMeters = trackerTransmitterLastSentPoint
          ? distanceMeters(trackerTransmitterLastSentPoint, trackerTransmitterPoint)
          : Infinity
        if (
          trackerTransmitterLastSentAt &&
          movedMeters < 3 &&
          now - trackerTransmitterLastSentAt < 5000
        ) return
        const generation = trackerTransmitterGeneration
        const sourcePoint = { ...trackerTransmitterPoint }
        trackerTransmitterInFlight = true
        try {
          const batteryPercent = await readBatteryPercent()
          if (generation !== trackerTransmitterGeneration) return
          const point = {
            ...sourcePoint,
            batteryPercent,
          }
          const row = await insertCatLocation(
            trackerTransmitterUserId,
            trackerTransmitterCatId,
            point,
          )
          if (generation !== trackerTransmitterGeneration) return
          if (
            !state.trackerTransmitting ||
            state.trackerSelectedCatId !== trackerTransmitterCatId
          ) return
          state.trackerPackageCount = Number(state.trackerPackageCount || 0) + 1
          state.trackerLastPacketAt = row.created_at
          state.trackerBatteryPercent = batteryPercent
          state.trackerSatelliteStatus =
            Number.isFinite(Number(sourcePoint.accuracy)) && Number(sourcePoint.accuracy) <= 30
              ? `Terkunci Akurat ±${Math.round(Number(sourcePoint.accuracy))} m`
              : `Akurasi GPS rendah ±${Math.round(Number(sourcePoint.accuracy) || 0)} m`
          trackerTransmitterLastSentPoint = sourcePoint
          trackerTransmitterLastSentAt = Date.now()
          state.trackerTransmitError = ''
          acceptTrackerLocation(row, trackerTransmitterCatId)
          window.R()
        } catch (error) {
          if (generation !== trackerTransmitterGeneration) return
          const message = error instanceof Error ? error.message : 'Paket GPS gagal dikirim.'
          if (state.trackerTransmitError !== message) showError(error)
          state.trackerTransmitError = message
          state.trackerStatus = `Gagal mengirim GPS: ${message}`
          window.R()
        } finally {
          if (generation === trackerTransmitterGeneration) {
            trackerTransmitterInFlight = false
          }
        }
      }
      const ensureTrackerTransmitterInterval = () => {
        if (trackerTransmitterInterval !== undefined) return
        trackerTransmitterInterval = window.setInterval(() => {
          void sendTrackerTransmitterPoint()
        }, 5000)
      }
      const startTrackerTransmitter = (cat) => {
        if (!activeUser || !isReady || !cat?.trackingId) {
          window.toast('Masuk dan pilih profil kucing untuk mulai memancarkan GPS.')
          return
        }
        stopTrackerTransmitter()
        state.trackerRole = 'transmitter'
        state.trackerSelectedCatId = cat.trackingId
        state.trackerPackageCount = 0
        state.trackerLastPacketAt = null
        state.trackerBatteryPercent = null
        state.trackerSatelliteStatus = 'Mencari Satelit...'
        trackerTransmitterCatId = cat.trackingId
        trackerTransmitterUserId = activeUser.id
        state.trackerTransmitting = Boolean(
          navigator.geolocation &&
          (window.isSecureContext ||
            ['localhost', '127.0.0.1'].includes(window.location.hostname)),
        )
        state.trackerTransmitError = ''
        if (!navigator.geolocation) {
          state.trackerTransmitError = 'GPS tidak didukung perangkat atau browser ini.'
          state.trackerSatelliteStatus = 'GPS tidak tersedia'
          window.R()
          return
        }
        if (
          !window.isSecureContext &&
          !['localhost', '127.0.0.1'].includes(window.location.hostname)
        ) {
          state.trackerTransmitting = false
          state.trackerTransmitError = 'Mode Kalung memerlukan koneksi HTTPS agar GPS dapat digunakan.'
          state.trackerSatelliteStatus = 'GPS memerlukan HTTPS'
          window.R()
          return
        }
        const generation = trackerTransmitterGeneration
        trackerWakeLockVisibilityHandler = resumeTrackerWakeLock
        document.addEventListener('visibilitychange', trackerWakeLockVisibilityHandler)
        void requestTrackerWakeLock()
        window.R()
        try {
          trackerTransmitterWatchId = navigator.geolocation.watchPosition(
            (position) => {
              if (!state.trackerTransmitting || generation !== trackerTransmitterGeneration) return
              trackerTransmitterPoint = {
                latitude: position.coords.latitude,
                longitude: position.coords.longitude,
                accuracy: position.coords.accuracy,
                altitude: position.coords.altitude,
                speed: position.coords.speed,
                heading: position.coords.heading,
              }
              if (!validNavigationPoint(trackerTransmitterPoint)) {
                state.trackerTransmitError = 'GPS memberikan koordinat yang tidak valid.'
                state.trackerSatelliteStatus = 'Mencari Satelit...'
              } else {
                const accuracy = Number(trackerTransmitterPoint.accuracy)
                state.trackerSatelliteStatus =
                  Number.isFinite(accuracy) && accuracy <= 30
                    ? `Terkunci Akurat ±${Math.round(accuracy)} m`
                    : Number.isFinite(accuracy)
                      ? `Akurasi GPS rendah ±${Math.round(accuracy)} m`
                      : 'Terkunci GPS'
                state.trackerTransmitError = ''
              }
              if (validNavigationPoint(trackerTransmitterPoint)) {
                if (trackerTransmitterInterval === undefined) {
                  void sendTrackerTransmitterPoint()
                  ensureTrackerTransmitterInterval()
                } else {
                  const movedMeters = trackerTransmitterLastSentPoint
                    ? distanceMeters(trackerTransmitterLastSentPoint, trackerTransmitterPoint)
                    : Infinity
                  if (movedMeters >= 3 || Date.now() - trackerTransmitterLastSentAt >= 5000) {
                    void sendTrackerTransmitterPoint()
                  }
                }
              }
              if (state.tab === 2 && state.sub[2] === 0) window.R()
            },
            (error) => {
              const message =
                error.code === 1
                  ? 'Izin lokasi ditolak. Aktifkan izin lokasi untuk KucingKu di pengaturan perangkat.'
                  : error.code === 3
                    ? 'Waktu mencari GPS habis. Bawa HP ke area terbuka dan tunggu sinyal.'
                    : 'GPS belum tersedia. Pastikan layanan lokasi perangkat aktif.'
              state.trackerTransmitError = message
              state.trackerSatelliteStatus =
                error.code === 1 ? 'Izin lokasi diperlukan' : 'Mencari Satelit...'
              if (error.code === 1) {
                if (trackerTransmitterWatchId !== undefined) {
                  navigator.geolocation.clearWatch(trackerTransmitterWatchId)
                  trackerTransmitterWatchId = undefined
                }
                window.clearInterval(trackerTransmitterInterval)
                trackerTransmitterInterval = undefined
                trackerTransmitterPoint = undefined
                state.trackerTransmitting = false
                releaseTrackerWakeLock()
              }
              window.R()
            },
            { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 },
          )
        } catch (error) {
          showError(error)
          state.trackerTransmitting = false
          state.trackerTransmitError =
            error instanceof Error ? error.message : 'GPS tidak dapat diaktifkan.'
          state.trackerSatelliteStatus = 'GPS tidak tersedia'
          releaseTrackerWakeLock()
          window.R()
        }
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
        if (document.visibilityState !== 'visible') {
          if (clinicViewActive) stopClinicLocationWatch()
          return
        }
        if (
          clinicViewActive &&
          !clinicLocationWatchFailed
        ) {
          startClinicLocationWatch()
        }
        if (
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
      let clinicSearchDebounceTimer
      let clinicRouteController
      let clinicRouteRequestId = 0
      let clinicViewActive = false
      let clinicGeoWatchId
      let clinicNativeGeoWatchId
      let clinicGeoWatchGeneration = 0
      let clinicGeoWatchStarting = false
      let clinicLocationWatchFailed = false
      let clinicLocationFallbackTimer
      let clinicLocationFallbackActive = false
      let clinicGpsFixReceived = false
      let clinicAreaSearchActive = false
      let clinicPlaces = []
      let lastClinicFetchCenter = null
      let lastClinicFetchSource = ''
      let clinicLastDistanceSortCenter = null
      const clinicLocationOptions = {
        enableHighAccuracy: true,
        timeout: 8000,
        maximumAge: 5000,
      }
      const clearClinicLocationFallbackTimer = () => {
        window.clearTimeout(clinicLocationFallbackTimer)
        clinicLocationFallbackTimer = undefined
      }
      const stopClinicLocationWatch = () => {
        clinicGeoWatchGeneration += 1
        clearClinicLocationFallbackTimer()
        if (clinicGeoWatchId !== undefined && navigator.geolocation) {
          navigator.geolocation.clearWatch(clinicGeoWatchId)
          clinicGeoWatchId = undefined
        }
        if (clinicNativeGeoWatchId !== undefined) {
          const watchId = clinicNativeGeoWatchId
          clinicNativeGeoWatchId = undefined
          void Geolocation.clearWatch({ id: watchId }).catch((error) => {
            console.warn('Pelacakan lokasi Klinik tidak dapat dihentikan.', error)
          })
        }
        clinicGeoWatchStarting = false
      }
      const activateClinicLocationFallback = (
        generation,
        warning,
        savedPoint,
        allowDatabaseLookup = true,
      ) => {
        if (
          generation !== clinicGeoWatchGeneration ||
          !clinicViewActive ||
          clinicGpsFixReceived
        ) return
        const savedCatPoint =
          validNavigationPoint(savedPoint)
            ? savedPoint
            : validNavigationPoint(state.trackedPosition)
              ? state.trackedPosition
              : null
        const cachedPoint =
          savedCatPoint ??
          (validNavigationPoint(state.userLocation)
            ? state.userLocation
            : validNavigationPoint(state.gpsPosition)
              ? state.gpsPosition
              : null)
        const rememberedCity =
          [state.clinicCenter, state.clinicSearchCenter].find(
            (point) => point?.cityName && validNavigationPoint(point),
          ) ?? DEFAULT_CLINIC_LOCATION
        const point = cachedPoint ?? rememberedCity
        const latitude = Number(point.latitude ?? point.lat)
        const longitude = Number(point.longitude ?? point.lon)
        if (!isIndonesiaCoordinate(latitude, longitude)) return
        const accuracy = Number(point.accuracy)
        state.userLocation = {
          lat: latitude,
          lon: longitude,
          latitude,
          longitude,
          accuracy: Number.isFinite(accuracy) ? accuracy : undefined,
        }
        clinicLocationFallbackActive = true
        state.clinicLocationWarning = warning
        state.clinicLocating = false
        const manualSearch =
          Boolean(String(state.clinicQuery ?? '').trim()) || clinicAreaSearchActive
        if (!manualSearch) {
          state.clinicLocationSource = 'gps'
          state.clinicCenter = { ...point, latitude, longitude }
          state.clinicSearchCenter = { ...state.clinicCenter }
          state.clinicsLoaded = false
          lastClinicFetchCenter = null
          lastClinicFetchSource = ''
        }
        window.R()

        const cat = getSelectedTrackerCat()
        if (
          allowDatabaseLookup &&
          !savedCatPoint &&
          activeUser?.id &&
          cat?.trackingId
        ) {
          void loadLatestCatLocation(activeUser.id, cat.trackingId)
            .then((row) => {
              if (
                !row ||
                generation !== clinicGeoWatchGeneration ||
                !clinicLocationFallbackActive
              ) return
              const lastCatPoint = normalizeTrackerLocation(row)
              if (!validNavigationPoint(lastCatPoint)) return
              activateClinicLocationFallback(
                generation,
                warning,
                lastCatPoint,
                false,
              )
            })
            .catch((error) => {
              console.warn('Lokasi GPS kucing terakhir tidak dapat dimuat.', error)
            })
        }
      }
      const updateClinicLivePosition = (position, generation) => {
        if (
          generation !== clinicGeoWatchGeneration ||
          !clinicViewActive
        ) return
        const latitude = Number(position?.coords?.latitude)
        const longitude = Number(position?.coords?.longitude)
        if (!isIndonesiaCoordinate(latitude, longitude)) return
        const center = { latitude, longitude }
        const accuracy = Number(position.coords.accuracy)
        state.userLocation = {
          lat: latitude,
          lon: longitude,
          ...center,
          accuracy: Number.isFinite(accuracy) ? accuracy : undefined,
        }
        clinicGpsFixReceived = true
        clinicLocationFallbackActive = false
        clearClinicLocationFallbackTimer()
        state.clinicLocationWarning = ''
        const manualSearch =
          Boolean(String(state.clinicQuery ?? '').trim()) || clinicAreaSearchActive
        if (!manualSearch) state.clinicLocationSource = 'gps'
        state.clinicLocating = false
        if (state.clinicErrorStage === 'geolocation') {
          state.clinicError = ''
          state.clinicErrorStage = ''
        }
        if (!manualSearch) {
          state.clinicCenter = center
          state.clinicSearchCenter = center
          if (
            !clinicLastDistanceSortCenter ||
            distanceMeters(clinicLastDistanceSortCenter, center) > 100
          ) {
            clinicLastDistanceSortCenter = center
            if (clinicPlaces.length) sortClinicsFrom(center)
          }
        }
        window.R()
      }
      const failClinicLocationWatch = (error, generation) => {
        if (generation !== clinicGeoWatchGeneration) return
        clinicLocationWatchFailed = true
        const warning =
          error?.code === 1 || /permission|denied/i.test(String(error?.message ?? ''))
            ? 'Izin GPS browser perlu diaktifkan. Daftar tetap dimuat dari lokasi terakhir atau Mojokerto.'
            : 'GPS tidak merespons. Daftar tetap dimuat dari lokasi terakhir atau Mojokerto.'
        stopClinicLocationWatch()
        activateClinicLocationFallback(
          clinicGeoWatchGeneration,
          warning,
        )
      }
      const startClinicLocationWatch = () => {
        if (
          clinicGeoWatchId !== undefined ||
          clinicNativeGeoWatchId !== undefined ||
          clinicGeoWatchStarting ||
          clinicLocationWatchFailed ||
          !clinicViewActive
        ) return
        const generation = ++clinicGeoWatchGeneration
        clinicGeoWatchStarting = true
        clinicGpsFixReceived = false
        clearClinicLocationFallbackTimer()
        clinicLocationFallbackTimer = window.setTimeout(() => {
          clinicLocationFallbackTimer = undefined
          if (
            generation === clinicGeoWatchGeneration &&
            !clinicGpsFixReceived
          ) {
            activateClinicLocationFallback(
              generation,
              'GPS belum merespons. Lokasi terakhir atau Mojokerto digunakan sementara.',
            )
          }
        }, 4000)
        const startBrowserWatch = () => {
          if (generation !== clinicGeoWatchGeneration) return
          if (!navigator.geolocation) {
            clinicGeoWatchStarting = false
            failClinicLocationWatch(new Error('Geolokasi tidak didukung.'), generation)
            return
          }
          try {
            clinicGeoWatchId = navigator.geolocation.watchPosition(
              (position) => updateClinicLivePosition(position, generation),
              (error) => failClinicLocationWatch(error, generation),
              clinicLocationOptions,
            )
            clinicGeoWatchStarting = false
          } catch (error) {
            clinicGeoWatchStarting = false
            failClinicLocationWatch(error, generation)
          }
        }
        if (!Capacitor.isNativePlatform()) {
          startBrowserWatch()
          return
        }
        void (async () => {
          try {
            let permission = await Geolocation.checkPermissions()
            if (permission.location !== 'granted') {
              permission = await Geolocation.requestPermissions({
                permissions: ['location'],
              })
            }
            if (permission.location !== 'granted') {
              throw new Error('Izin lokasi tidak diberikan.')
            }
            const watchId = await Geolocation.watchPosition(
              clinicLocationOptions,
              (position, error) => {
                if (error) failClinicLocationWatch(error, generation)
                else if (position) updateClinicLivePosition(position, generation)
              },
            )
            if (
              generation !== clinicGeoWatchGeneration ||
              !clinicViewActive
            ) {
              await Geolocation.clearWatch({ id: watchId })
              return
            }
            clinicNativeGeoWatchId = watchId
            clinicGeoWatchStarting = false
          } catch (error) {
            if (generation !== clinicGeoWatchGeneration) return
            console.warn('GPS Capacitor tidak tersedia; mencoba geolokasi browser.', error)
            startBrowserWatch()
          }
        })()
      }
      const cancelClinicRequest = () => {
        const wasLoading = Boolean(clinicRequestController)
        stopClinicLocationWatch()
        clinicRequestId += 1
        clinicRequestController?.abort()
        clinicRequestController = undefined
        clinicSuggestionRequestId += 1
        window.clearTimeout(clinicSuggestionTimer)
        clinicSuggestionTimer = undefined
        window.clearTimeout(clinicSearchDebounceTimer)
        clinicSearchDebounceTimer = undefined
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
      const clinicSearchRadiusKm = 10
      const indonesiaBounds = { minLatitude: -11.5, maxLatitude: 6.5, minLongitude: 94.5, maxLongitude: 141.5 }
      const isIndonesiaCoordinate = (latitude, longitude) =>
        latitude >= indonesiaBounds.minLatitude && latitude <= indonesiaBounds.maxLatitude &&
        longitude >= indonesiaBounds.minLongitude && longitude <= indonesiaBounds.maxLongitude
      const fetchClinicSuggestions = searchPlaceSuggestions
      const saveClinicSearchHistory = (location) => {
        if (
          !Number.isFinite(Number(location.latitude)) ||
          !Number.isFinite(Number(location.longitude))
        ) return
        try {
          const current = JSON.parse(
            localStorage.getItem('kucingku.clinicSearchHistory') || '[]',
          )
          const history = Array.isArray(current) ? current : []
          const entry = {
            id: location.id || `${location.latitude}/${location.longitude}`,
            label: location.label,
            detail: '',
            cityName: location.cityName || location.label,
            latitude: Number(location.latitude),
            longitude: Number(location.longitude),
          }
          const updated = [
            entry,
            ...history.filter((item) => item.id !== entry.id && item.label !== entry.label),
          ].slice(0, 5)
          localStorage.setItem('kucingku.clinicSearchHistory', JSON.stringify(updated))
        } catch (error) {
          console.warn('Riwayat pencarian Klinik tidak dapat disimpan.', error)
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
          website: tags['contact:website'] || tags.website || '',
          openingHours: tags.opening_hours || '',
          openingStatus: clinicOpeningStatus(tags.opening_hours || ''),
          latitude,
          longitude,
          distanceKm,
          source: element.source === 'fallback' ? 'fallback' : 'api',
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
              (place.source === 'fallback' ||
                place.distanceKm <= (Number(state.clinicRadiusKm) || clinicSearchRadiusKm)),
          )
          .sort((first, second) => first.distanceKm - second.distanceKm)
      }
      const loadClinicsAt = async (center, source = 'gps', initialResponse = null) => {
        clinicRequestController?.abort()
        const controller = new AbortController()
        clinicRequestController = controller
        const requestId = ++clinicRequestId
        let timedOut = false
        const timeoutId = window.setTimeout(() => {
          timedOut = true
          controller.abort()
        }, 70000)
        lastClinicFetchSource = source
        state.clinicLocationSource = source
        state.clinicCenter = center
        state.clinicSearchCenter = center
        clinicPlaces = []
        state.clinics = []
        state.clinicLoading = true
        state.clinicLocating = false
        state.clinicsLoaded = false
        state.clinicError = ''
        state.clinicErrorStage = ''
        state.clinicSourceWarning = ''
        state.clinicDataSource = 'Memuat data'
        window.R()
        let searchCenter = center
        try {
          if (requestId !== clinicRequestId || controller.signal.aborted) return
          const response = initialResponse ?? await searchNearbyPetPlaces({
            lat: searchCenter.latitude,
            lon: searchCenter.longitude,
            queryText: '',
          }, controller.signal)
          if (requestId !== clinicRequestId || controller.signal.aborted) return
          if (response.location) {
            searchCenter = { ...searchCenter, ...response.location }
            if (state.clinicLocationSource === source) {
              state.clinicCenter = { ...state.clinicCenter, ...response.location }
              state.clinicSearchCenter = { ...state.clinicSearchCenter, ...response.location }
            }
          }
          lastClinicFetchCenter = searchCenter
          state.clinicSourceWarning = (response.warnings ?? []).join(' ')
          state.clinicDataSource = response.sources?.fallback
            ? 'Fallback OSM'
            : 'API'
          const currentCenter =
            source === 'gps' &&
            !String(state.clinicQuery ?? '').trim() &&
            state.userLocation
              ? state.userLocation
              : searchCenter
          clinicPlaces = (response.elements ?? [])
            .map((element) => parseClinicPlace(element, currentCenter))
            .filter(Boolean)
          clinicLastDistanceSortCenter = currentCenter
          sortClinicsFrom(currentCenter)
          if (
            !state.clinics.length &&
            Number(state.clinicRadiusKm) < clinicSearchRadiusKm &&
            source === 'manual' &&
            !state.clinicOpenNowOnly
          ) {
            state.clinicRadiusKm = clinicSearchRadiusKm
            sortClinicsFrom(currentCenter)
            window.toast('Tidak ada tempat pada jarak tersebut. Jarak pencarian diperluas hingga 10 km.')
          }
          state.clinicsLoaded = true
          state.clinicCacheHit = Boolean(response.cached)
          state.clinicError = ''
          state.clinicErrorStage = ''
        } catch (error) {
          if (requestId !== clinicRequestId) return
          if (controller.signal.aborted || error.name === 'AbortError') {
            if (timedOut) {
              state.clinicsLoaded = false
              state.clinicErrorStage = 'places'
              state.clinicError = 'Pencarian tempat terlalu lama. Periksa koneksi lalu coba lagi.'
            }
            return
          }
          console.error('Pencarian tempat Klinik tidak dapat diselesaikan.', error)
          state.clinicsLoaded = false
          state.clinicErrorStage = 'places'
          state.clinicError = error instanceof Error
            ? error.message
            : 'Pencarian tempat sementara tidak tersedia. Periksa koneksi lalu coba lagi.'
          state.clinicDataSource = 'Tidak tersedia'
        } finally {
          window.clearTimeout(timeoutId)
          if (requestId === clinicRequestId) {
            clinicRequestController = undefined
            state.clinicLoading = false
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
        clinicAreaSearchActive = true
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
        return loadClinicsAt(center, 'manual')
      }
      window.clinicMapCenterChanged = (latitude, longitude) => {
        const center = { latitude: Number(latitude), longitude: Number(longitude) }
        if (Number.isFinite(center.latitude) && Number.isFinite(center.longitude)) {
          state.clinicSearchCenter = center
        }
      }
      const selectClinicSearchLocation = (center, query, initialResponse = null) => {
        clinicAreaSearchActive = false
        clinicMapUserMoved = false
        clinicMapSelectedPlaceId = null
        clinicRouteRequestId += 1
        clinicRouteController?.abort()
        clinicRouteController = undefined
        state.clinicRoute = null
        state.clinicQuery = query
        state.clinicFilter = 'Semua'
        state.clinicSuggestions = []
        state.clinicSuggestionsLoading = false
        state.clinicSuggestionError = ''
        state.clinicSuggestionQuery = ''
        state.clinicSearchCenter = center
        state.clinicLocationSource = 'manual'
        clinicLastDistanceSortCenter = null
        const loading = loadClinicsAt(center, 'manual', initialResponse)
        if (clinicMap) {
          clinicMapUserMoved = true
          noteClinicMapProgrammaticMove(clinicMap, center, 13)
          clinicMap.flyTo(
            [center.latitude, center.longitude],
            13,
            { duration: 0.8 },
          )
        }
        return loading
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
            clinicAreaSearchActive = false
            cancelClinicRequest()
          }
          return
        }
        if (!clinicViewActive) {
          clinicViewActive = true
        }
        if (!clinicLocationWatchFailed) startClinicLocationWatch()
        const hasManualQuery =
          Boolean(String(state.clinicQuery ?? '').trim()) || clinicAreaSearchActive
        if (!hasManualQuery) {
          state.clinicLocationSource = 'gps'
          if (!state.userLocation) {
            const shouldRenderLoading =
              !clinicLocationWatchFailed && !state.clinicLocating
            state.clinicLocating = !clinicLocationWatchFailed
            if (shouldRenderLoading) {
              window.setTimeout(() => {
                if (clinicViewActive) window.R()
              }, 0)
            }
            return
          }
          const center = {
            latitude: Number(state.userLocation.latitude ?? state.userLocation.lat),
            longitude: Number(state.userLocation.longitude ?? state.userLocation.lon),
          }
          state.clinicCenter = {
            ...center,
            accuracy: state.userLocation.accuracy,
          }
          state.clinicSearchCenter = { ...state.clinicCenter }
          if (
            !clinicLastDistanceSortCenter ||
            distanceMeters(clinicLastDistanceSortCenter, center) > 100
          ) {
            clinicLastDistanceSortCenter = center
            sortClinicsFrom(center)
          }
          const shouldRefreshPlaces =
            !lastClinicFetchCenter ||
            lastClinicFetchSource !== 'gps' ||
            distanceMeters(lastClinicFetchCenter, center) > 1000
          if (!state.clinicLoading && shouldRefreshPlaces) {
            void loadClinicsAt(center, 'gps')
          }
          return
        }
        state.clinicLocating = false
        if (state.clinicLocationSource === 'manual') {
          const center =
            state.clinicSearchCenter ?? state.clinicCenter ?? DEFAULT_CLINIC_LOCATION
          if (
            !state.clinicLoading &&
            !state.clinicsLoaded &&
            !state.clinicError
          ) {
            void loadClinicsAt(center, 'manual')
          }
          return
        }
      }
      window.clinicSelectPlace = async (clinicId) => {
        const clinic = state.clinics?.find((place) => place.id === clinicId)
        if (!clinic || !Number.isFinite(clinic.latitude) || !Number.isFinite(clinic.longitude)) return
        clinicMapSelectedPlaceId = clinicId
        state.clinicSelectedPlaceId = clinicId
        clinicMapUserMoved = true
        state.clinicRoute = null
        clinicRouteController?.abort()
        clinicRouteController = undefined
        clinicRouteRequestId += 1
        state.clinicReviews = []
        state.clinicReviewError = ''
        state.clinicReviewsLoading = true
        window.R()
        document.querySelector('#clinic-map')?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        })
        const marker = clinicMapPlaceMarkers?.get(clinicId)
        if (clinicMap && marker) {
          const target = marker.getLatLng()
          const zoom = Math.max(15, clinicMap.getZoom())
          noteClinicMapProgrammaticMove(clinicMap, target, zoom)
          clinicMap.flyTo(target, zoom, { duration: 0.8 })
          marker.openPopup()
        }
        const tasks = [loadPlaceReviews(clinicId)]
        if (!clinic.address || clinic.address.startsWith('Alamat tidak dicantumkan')) {
          tasks.push(
            requestPlacesProxy({
              action: 'reverse',
              latitude: clinic.latitude,
              longitude: clinic.longitude,
            }),
          )
        }
        const results = await Promise.allSettled(tasks)
        const reviewsResult = results[0]
        if (reviewsResult.status === 'fulfilled') {
          state.clinicReviews = reviewsResult.value
        } else {
          state.clinicReviewError = 'Ulasan komunitas belum dapat dimuat.'
          console.error('Ulasan Klinik tidak dapat dimuat.', reviewsResult.reason)
        }
        if (results[1]?.status === 'fulfilled') {
          const label = results[1].value.result?.display_name
          if (label) clinic.address = label
        } else if (results[1]?.status === 'rejected') {
          console.error('Alamat Klinik tidak dapat dilengkapi.', results[1].reason)
        }
        state.clinicReviewsLoading = false
        window.R()
      }
      window.clinicRoute = (clinicId) => {
        const clinic = state.clinics?.find((place) => place.id === clinicId)
        if (!clinic || !Number.isFinite(clinic.latitude) || !Number.isFinite(clinic.longitude)) {
          window.toast('Koordinat tempat tidak tersedia. Coba muat ulang daftar klinik.')
          return
        }
        clinicMapSelectedPlaceId = clinicId
        const destination = `${clinic.latitude},${clinic.longitude}`
        const routeUrl = Capacitor.isNativePlatform()
          ? `geo:${destination}?q=${destination}(${encodeURIComponent(clinic.name)})`
          : `https://www.google.com/maps/dir/?api=1&destination=${destination}`
        window.location.href = routeUrl
      }
      window.clinicRouteOnMap = async (clinicId) => {
        const clinic = state.clinics?.find((place) => place.id === clinicId)
        if (!clinic || !validNavigationPoint(clinic)) {
          window.toast('Koordinat tempat tidak tersedia. Coba muat ulang daftar klinik.')
          return
        }
        const origin =
          state.clinicLocationSource === 'gps' &&
          !String(state.clinicQuery ?? '').trim() &&
          validNavigationPoint(state.userLocation)
          ? state.userLocation
          : state.clinicSearchCenter ?? state.clinicCenter ?? DEFAULT_CLINIC_LOCATION
        if (!validNavigationPoint(origin)) {
          window.toast('Titik awal rute tidak tersedia.')
          return
        }
        clinicRouteController?.abort()
        const controller = new AbortController()
        clinicRouteController = controller
        const requestId = ++clinicRouteRequestId
        const timeoutId = window.setTimeout(() => controller.abort(), 12000)
        clinicMapSelectedPlaceId = clinicId
        state.clinicSelectedPlaceId = clinicId
        state.clinicRoute = {
          targetId: clinicId,
          fallback: true,
          coordinates: [
            [Number(origin.longitude), Number(origin.latitude)],
            [Number(clinic.longitude), Number(clinic.latitude)],
          ],
        }
        window.R()
        document.querySelector('.clinic-map-wrap')?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        })
        try {
          const routeUrl =
            `https://router.project-osrm.org/route/v1/driving/` +
            `${Number(origin.longitude)},${Number(origin.latitude)};` +
            `${Number(clinic.longitude)},${Number(clinic.latitude)}` +
            '?overview=full&geometries=geojson'
          const response = await fetch(routeUrl, { signal: controller.signal })
          if (!response.ok) throw new Error(`Layanan rute merespons HTTP ${response.status}.`)
          const result = await response.json()
          const coordinates = result.routes?.[0]?.geometry?.coordinates
          if (result.code !== 'Ok' || !Array.isArray(coordinates) || coordinates.length < 2) {
            throw new Error('Rute jalan tidak tersedia untuk lokasi ini.')
          }
          if (requestId !== clinicRouteRequestId || controller.signal.aborted) return
          state.clinicRoute = { targetId: clinicId, fallback: false, coordinates }
        } catch (error) {
          if (requestId !== clinicRouteRequestId) return
          if (error.name !== 'AbortError') {
            console.error('Rute jalan Klinik tidak dapat dimuat.', error)
          }
          window.toast('Rute jalan belum tersedia; garis langsung ke tempat ditampilkan.')
        } finally {
          window.clearTimeout(timeoutId)
          if (requestId === clinicRouteRequestId) {
            clinicRouteController = undefined
            window.R()
          }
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
      window.clinicToggleCategory = (category) => {
        const allCategories = ['Klinik Hewan', 'Petshop', 'Grooming']
        state.clinicCategoryFilters =
          category === 'Semua'
            ? allCategories
            : allCategories.includes(category)
              ? [category]
              : allCategories
        state.clinicSelectedPlaceId = null
        clinicMapSelectedPlaceId = null
        window.R()
      }
      window.clinicSetRadius = (radiusKm) => {
        const radius = Number(radiusKm)
        if (![1, 3, 5, 10].includes(radius)) return
        if (Number(state.clinicRadiusKm) === radius) return
        state.clinicRadiusKm = radius
        const center = state.clinicSearchCenter ?? state.clinicCenter
        if (center) sortClinicsFrom(center)
        window.R()
      }
      window.clinicToggleOpenNow = () => {
        state.clinicOpenNowOnly = !state.clinicOpenNowOnly
        window.R()
      }
      window.clinicToggleSaved = async () => {
        if (state.clinicShowSaved) {
          state.clinicShowSaved = false
          window.R()
          return
        }
        state.clinicFavoritesLoading = true
        state.clinicShowSaved = true
        window.R()
        try {
          state.clinicFavorites = await loadFavoritePlaces()
          const center = state.clinicSearchCenter ?? state.clinicCenter
          const savedPlaces = state.clinicFavorites.map((favorite) => ({
            id: favorite.osm_id,
            name: favorite.name,
            category: favorite.category,
            latitude: Number(favorite.lat),
            longitude: Number(favorite.lng),
            address: 'Alamat tidak dicantumkan di OpenStreetMap',
            openingHours: '',
            openingStatus: 'Tidak diketahui',
            distanceKm: center
              ? distanceMeters(center, { latitude: Number(favorite.lat), longitude: Number(favorite.lng) }) / 1000
              : 0,
          }))
          state.clinics = [
            ...(state.clinics ?? []).filter((place) => !savedPlaces.some((saved) => saved.id === place.id)),
            ...savedPlaces,
          ]
        } catch (error) {
          state.clinicShowSaved = false
          window.toast(error instanceof Error ? error.message : 'Tempat tersimpan tidak dapat dimuat.')
        } finally {
          state.clinicFavoritesLoading = false
          window.R()
        }
      }
      window.clinicSelectSavedPlace = (osmId) => {
        const favorite = state.clinicFavorites?.find((place) => place.osm_id === osmId)
        if (!favorite) return
        const center = state.clinicSearchCenter ?? state.clinicCenter
        const place = {
          id: favorite.osm_id,
          name: favorite.name,
          category: favorite.category,
          latitude: Number(favorite.lat),
          longitude: Number(favorite.lng),
          address: 'Alamat tidak dicantumkan di OpenStreetMap',
          distanceKm: center
            ? distanceMeters(center, { latitude: Number(favorite.lat), longitude: Number(favorite.lng) }) / 1000
            : 0,
          openingHours: '',
          openingStatus: 'Tidak diketahui',
        }
        state.clinics = [...(state.clinics ?? []).filter((entry) => entry.id !== place.id), place]
        void window.clinicSelectPlace(place.id)
      }
      window.clinicToggleFavorite = async (osmId) => {
        const place = state.clinics?.find((entry) => entry.id === osmId)
        if (!place) return
        const isSaved = state.clinicFavorites?.some((entry) => entry.osm_id === osmId)
        try {
          if (isSaved) {
            await removeFavoritePlace(osmId)
            state.clinicFavorites = state.clinicFavorites.filter((entry) => entry.osm_id !== osmId)
          } else {
            await saveFavoritePlace(place)
            state.clinicFavorites = [
              { osm_id: place.id, name: place.name, category: place.category, lat: place.latitude, lng: place.longitude },
              ...(state.clinicFavorites ?? []),
            ]
          }
          window.toast(isSaved ? 'Dihapus dari tempat tersimpan.' : 'Tempat disimpan.')
        } catch (error) {
          window.toast(error instanceof Error ? error.message : 'Tempat tidak dapat disimpan.')
        }
        window.R()
      }
      window.clinicSharePlace = async (osmId) => {
        const place = state.clinics?.find((entry) => entry.id === osmId)
        if (!place) return
        const text = `${place.name} · ${place.address}\nhttps://www.openstreetmap.org/${encodeURIComponent(osmId)}`
        try {
          if (navigator.share) await navigator.share({ title: place.name, text })
          else {
            await navigator.clipboard.writeText(text)
            window.toast('Detail tempat disalin untuk dibagikan.')
          }
        } catch (error) {
          if (error instanceof Error && error.name === 'AbortError') return
          window.toast('Detail tempat belum dapat dibagikan.')
        }
      }
      window.clinicReviewSubmit = async () => {
        const placeId = state.clinicSelectedPlaceId
        const rating = Number(document.querySelector('#clinic-review-rating')?.value)
        const comment = String(document.querySelector('#clinic-review-comment')?.value ?? '').trim()
        if (!placeId || !Number.isInteger(rating) || rating < 1 || rating > 5 || !comment) {
          window.toast('Pilih nilai 1–5 dan tulis komentar ulasan.')
          return
        }
        try {
          await addPlaceReview(placeId, rating, comment)
          state.clinicReviews = await loadPlaceReviews(placeId)
          state.clinicReviewError = ''
          window.toast('Ulasan komunitas berhasil dikirim.')
        } catch (error) {
          window.toast(error instanceof Error ? error.message : 'Ulasan belum dapat disimpan.')
        }
        window.R()
      }
      window.clinicClearQuery = () => {
        const input = document.querySelector('#clinic-query')
        if (input) input.value = ''
        window.clinicQueryChanged('')
        document.querySelector('#clinic-query')?.focus()
      }
      window.clinicOpenSettings = () => {
        if (Capacitor.getPlatform() === 'ios') {
          window.location.href = 'app-settings:'
          return
        }
        window.toast('Buka Pengaturan perangkat → Aplikasi → KucingKu → Izin → Lokasi.')
      }
      window.clinicQueryChanged = (value) => {
        state.clinicQuery = value
        const query = value.trim()
        window.clearTimeout(clinicSearchDebounceTimer)
        clinicSearchDebounceTimer = undefined
        if (query) {
          clinicAreaSearchActive = false
          state.clinicLocating = false
          if (clinicRequestController && state.clinicLocationSource === 'manual') {
            clinicRequestController.abort()
            clinicRequestController = undefined
            clinicRequestId += 1
            state.clinicLoading = false
          }
        } else {
          clinicAreaSearchActive = false
          clinicLocationWatchFailed = false
        }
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
        if (!query) {
          try {
            state.clinicSuggestions = JSON.parse(
              localStorage.getItem('kucingku.clinicSearchHistory') || '[]',
            )
          } catch (error) {
            console.warn('Riwayat pencarian Klinik tidak dapat dibaca.', error)
            state.clinicSuggestions = []
          }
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
              state.clinicSuggestionError = 'Saran lokasi tidak tersedia. Pencarian otomatis tetap akan mencoba lokasi ini.'
            } finally {
              if (requestId === clinicSuggestionRequestId) {
                state.clinicSuggestionsLoading = false
                clinicSuggestionController = undefined
                window.R()
              }
            }
          }, 550)
        }
        if (query.length >= 2) {
          clinicSearchDebounceTimer = window.setTimeout(() => {
            clinicSearchDebounceTimer = undefined
            if (state.clinicQuery.trim() === query) void window.clinicSearch()
          }, 500)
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
              latitude: Number(state.userLocation.latitude ?? state.userLocation.lat),
              longitude: Number(state.userLocation.longitude ?? state.userLocation.lon),
            }
          : null
        state.clinicLocationSource = 'gps'
        state.clinicError = ''
        state.clinicErrorStage = ''
        state.clinicLocationWarning = ''
        state.clinicLoading = false
        state.clinicLocating = !center && !clinicLocationWatchFailed
        state.clinicsLoaded = false
        clinicLastDistanceSortCenter = null
        if (center) {
          state.clinicCenter = center
          state.clinicSearchCenter = center
          sortClinicsFrom(center)
        }
        window.R()
      }
      window.clinicQueryKeydown = (event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          window.clearTimeout(clinicSearchDebounceTimer)
          clinicSearchDebounceTimer = undefined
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
        saveClinicSearchHistory(suggestion)
        clinicSuggestionRequestId += 1
        window.clearTimeout(clinicSuggestionTimer)
        clinicSuggestionController?.abort()
        clinicSuggestionController = undefined
        selectClinicSearchLocation(suggestion, suggestion.label)
      }
      window.clinicUseLocation = () => {
        clinicAreaSearchActive = false
        clinicSuggestionRequestId += 1
        window.clearTimeout(clinicSuggestionTimer)
        clinicSuggestionController?.abort()
        clinicSuggestionController = undefined
        clinicMapUserMoved = false
        state.clinicQuery = ''
        state.clinicSuggestions = []
        state.clinicSuggestionsLoading = false
        state.clinicSuggestionError = ''
        state.clinicSuggestionQuery = ''
        state.clinicRoute = null
        state.clinicLocationSource = 'gps'
        state.clinicError = ''
        state.clinicErrorStage = ''
        state.clinicLocationWarning = ''
        state.clinicLoading = false
        state.clinicLocating = !state.userLocation
        state.clinicsLoaded = false
        clinicLocationWatchFailed = false
        clinicLastDistanceSortCenter = null
        lastClinicFetchCenter = null
        lastClinicFetchSource = ''
        clinicRouteRequestId += 1
        clinicRouteController?.abort()
        clinicRouteController = undefined
        stopClinicLocationWatch()
        window.R()
      }
      window.clinicSearch = async () => {
        window.clearTimeout(clinicSearchDebounceTimer)
        clinicSearchDebounceTimer = undefined
        const query = document.querySelector('#clinic-query')?.value?.trim()
        if (!query) {
          window.clinicQueryChanged('')
          return
        }
        state.clinicQuery = query
        clinicAreaSearchActive = false
        state.clinicFilter = 'Semua'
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
        let timeoutId
        try {
          timeoutId = window.setTimeout(() => {
            controller.abort()
          }, 100000)
          if (requestId !== clinicRequestId) return
          const start = validNavigationPoint(state.userLocation)
            ? state.userLocation
            : DEFAULT_CLINIC_LOCATION
          const response = await searchNearbyPetPlaces({
            lat: Number(start.latitude ?? start.lat),
            lon: Number(start.longitude ?? start.lon),
            queryText: query,
          }, controller.signal)
          if (requestId !== clinicRequestId) return
          const center = response.location
          saveClinicSearchHistory({
            ...center,
            label: center.label || query,
            cityName: center.cityName || query,
          })
          await selectClinicSearchLocation(center, query, response)
        } catch (error) {
          if (requestId !== clinicRequestId) return
          if (error.name === 'AbortError') {
            state.clinicsLoaded = false
            state.clinicErrorStage = 'places'
            state.clinicError = 'Pencarian lokasi terlalu lama. Periksa koneksi lalu coba lagi.'
            return
          }
          console.warn('Pencarian lokasi Klinik tidak berhasil.', error)
          state.clinicLoading = false
          state.clinicsLoaded = false
          state.clinicErrorStage = error.stage === 'geocode' ? 'nominatim' : 'places'
          state.clinicError = error instanceof Error
            ? error.message
            : 'Pencarian lokasi belum tersedia. Periksa koneksi lalu coba lagi.'
          state.clinics = []
          if (validNavigationPoint(error.location)) {
            state.clinicCenter = error.location
            state.clinicSearchCenter = error.location
          } else if (error.stage === 'geocode') {
            state.clinicCenter = null
            state.clinicSearchCenter = null
          }
          state.clinicLocationSource = 'manual'
          clinicPlaces = []
          window.R()
        } finally {
          window.clearTimeout(timeoutId)
          if (requestId === clinicRequestId) {
            clinicRequestController = undefined
            state.clinicLoading = false
            window.R()
          }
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
        const categories = ['Klinik Hewan', 'Petshop', 'Grooming']
        const categoryFor = (place) => place.category === 'Pet shop' ? 'Petshop' : place.category === 'Grooming' ? 'Grooming' : 'Klinik Hewan'
        const selectedCategories =
          Array.isArray(state.clinicCategoryFilters) &&
          state.clinicCategoryFilters.length
            ? categories.filter((category) =>
                state.clinicCategoryFilters.includes(category),
              )
            : categories
        const radiusKm = Number(state.clinicRadiusKm) || clinicSearchRadiusKm
        const query = String(state.clinicQuery || '').trim()
        const isFavorite = (id) => state.clinicFavorites?.some((favorite) => favorite.osm_id === id)
        const candidates = state.clinicShowSaved
          ? (state.clinicFavorites ?? []).map((favorite) => state.clinics?.find((place) => place.id === favorite.osm_id) ?? {
              id: favorite.osm_id, name: favorite.name, category: favorite.category,
              latitude: Number(favorite.lat), longitude: Number(favorite.lng),
              address: 'Alamat tidak dicantumkan di OpenStreetMap', openingHours: '', openingStatus: 'Tidak diketahui', distanceKm: 0,
            })
          : (state.clinics ?? [])
        const places = candidates.filter((place) =>
          isValidPetPlace(place) && selectedCategories.includes(categoryFor(place)) &&
          (place.source === 'fallback' || Number(place.distanceKm ?? 0) <= radiusKm) &&
          (!state.clinicOpenNowOnly || place.openingStatus === 'Buka'),
        ).sort((first, second) => Number(first.distanceKm) - Number(second.distanceKm))
        const selectedPlace = places.find((place) => place.id === state.clinicSelectedPlaceId) ?? candidates.find((place) => place.id === state.clinicSelectedPlaceId)
        const filters = [
          ['Semua', selectedCategories.length === categories.length],
          ...categories.map((category) => [
            category,
            selectedCategories.length === 1 && selectedCategories[0] === category,
          ]),
        ].map(([label, selected]) =>
          `<button type="button" class="chip clinic-filter-chip ${selected ? 'on' : ''}" aria-pressed="${selected}" onclick="clinicToggleCategory('${label}')">${label}</button>`,
        ).join('')
        const suggestions = (state.clinicSuggestions ?? []).map((suggestion, index) =>
          `<button type="button" class="clinic-suggestion" role="option" onclick="clinicChooseSuggestion(${index})"><span>${clinicEscape(suggestion.label)}</span>${suggestion.detail ? `<small>${clinicEscape(suggestion.detail)}</small>` : '<small>Riwayat pencarian</small>'}</button>`,
        ).join('')
        const suggestionVisible = state.clinicSuggestionsLoading || state.clinicSuggestionError || suggestions
        const suggestionContent = state.clinicSuggestionsLoading
          ? '<div class="clinic-suggestion-status">Mencari saran lokasi…</div>'
          : state.clinicSuggestionError ? `<div class="clinic-suggestion-status">${clinicEscape(state.clinicSuggestionError)}</div>` : suggestions
        const errorStatus = state.clinicError
          ? `<div class="clinic-error" role="alert"><span>${clinicEscape(state.clinicError)}</span>${state.clinicErrorStage === 'geolocation' ? '<button type="button" class="btn s o" onclick="clinicOpenSettings()">Pengaturan lokasi</button>' : ''}<button type="button" class="btn s o" onclick="clinicRetry()">${state.clinicErrorStage === 'geolocation' ? 'Coba GPS lagi' : 'Coba lagi'}</button></div>` : ''
        const loadingStatus = state.clinicLoading || state.clinicLocating
          ? '<div class="clinic-loading" role="status"><span class="clinic-loading-spinner" aria-hidden="true"></span>Mencari lokasi dan tempat di sekitar…</div>' : ''
        const offlineStatus = navigator.onLine ? '' : '<div class="clinic-error" role="status">Koneksi offline. Hasil yang tersimpan mungkin masih dapat dilihat.</div>'
        const sourceWarning = state.clinicSourceWarning
          ? `<div class="clinic-source-warning" role="status">${clinicEscape(state.clinicSourceWarning)}</div>`
          : ''
        const locationWarning = state.clinicLocationWarning
          ? `<div class="clinic-location-warning" role="status">${clinicEscape(state.clinicLocationWarning)}</div>`
          : ''
        const statusCenter =
          state.clinicSearchCenter ??
          state.clinicCenter ??
          state.userLocation ??
          DEFAULT_CLINIC_LOCATION
        const statusLatitude = Number(statusCenter.latitude ?? statusCenter.lat)
        const statusLongitude = Number(statusCenter.longitude ?? statusCenter.lon)
        const statusCoordinates = Number.isFinite(statusLatitude) && Number.isFinite(statusLongitude)
          ? `${statusLatitude.toFixed(4)}, ${statusLongitude.toFixed(4)}`
          : 'belum tersedia'
        const dataStatus = `<div class="clinic-data-status" role="status">v2.2 · Lokasi: ${statusCoordinates} · Sumber: ${clinicEscape(state.clinicDataSource || 'Menunggu data')} · ${places.length} tempat</div>`
        const markerMap = '<div id="clinic-map" class="clinic-map" role="application" aria-label="Peta klinik hewan, pet shop, dan grooming; © OpenStreetMap contributors"></div>'
        const reviews = state.clinicReviews ?? []
        const reviewSummary = reviews.length
          ? `<div class="clinic-review-summary">${(reviews.reduce((sum, review) => sum + Number(review.rating), 0) / reviews.length).toFixed(1)} / 5 · ${reviews.length} ulasan KucingKu</div>`
          : '<div class="clinic-review-summary">Belum ada ulasan komunitas.</div>'
        const reviewList = reviews.map((review) => `<div class="clinic-review"><b>${review.rating} / 5</b><span>${clinicEscape(review.comment)}</span><small>${new Date(review.created_at).toLocaleDateString('id-ID')}</small></div>`).join('')
        const detail = selectedPlace ? `<section class="clinic-detail card" aria-label="Detail tempat">
          <button type="button" class="btn s o clinic-back" onclick="clinicCloseDetail()">Kembali ke hasil</button>
          <span class="tag clinic-category-badge ${categoryFor(selectedPlace) === 'Petshop' ? 'petshop' : categoryFor(selectedPlace) === 'Grooming' ? 'grooming' : 'veterinary'}">${categoryFor(selectedPlace)}</span>
          <h2>${clinicEscape(selectedPlace.name)}</h2><div class="m">${clinicEscape(selectedPlace.address || 'Alamat tidak dicantumkan di OpenStreetMap')}</div>
          <div class="clinic-opening-hours">${selectedPlace.openingHours ? `${selectedPlace.openingStatus} · ${clinicEscape(selectedPlace.openingHours)}` : 'Jam buka tidak tersedia'}</div>
          <div class="clinic-detail-actions">${selectedPlace.phone ? `<a class="btn s o" href="tel:${clinicEscape(selectedPlace.phone.replace(/[^\d+*#,;]/g, ''))}">Telepon</a>` : ''}
            <button type="button" class="btn s" onclick="clinicRoute('${clinicEscape(selectedPlace.id)}')">Rute</button><button type="button" class="btn s o" onclick="clinicSharePlace('${clinicEscape(selectedPlace.id)}')">Bagikan</button>
            <button type="button" class="btn s o" aria-pressed="${Boolean(isFavorite(selectedPlace.id))}" onclick="clinicToggleFavorite('${clinicEscape(selectedPlace.id)}')">${isFavorite(selectedPlace.id) ? 'Tersimpan' : 'Simpan'}</button></div>
          ${selectedPlace.website ? `<a class="clinic-website" href="${clinicEscape(selectedPlace.website)}" target="_blank" rel="noopener noreferrer">Kunjungi website</a>` : ''}
          <h3>Ulasan komunitas</h3>${reviewSummary}${state.clinicReviewsLoading ? '<div class="clinic-loading">Memuat ulasan…</div>' : ''}${state.clinicReviewError ? `<div class="m" role="status">${clinicEscape(state.clinicReviewError)}</div>` : ''}${reviewList}
          ${state.clinicReviewForm ? `<label for="clinic-review-rating">Nilai</label><select id="clinic-review-rating"><option value="5">5 - Sangat baik</option><option value="4">4 - Baik</option><option value="3">3 - Cukup</option><option value="2">2 - Kurang</option><option value="1">1 - Buruk</option></select><label for="clinic-review-comment">Komentar</label><textarea id="clinic-review-comment" maxlength="2000" placeholder="Bagikan pengalaman Anda"></textarea><button type="button" class="btn s" onclick="clinicReviewSubmit()">Kirim ulasan</button>` : '<button type="button" class="btn s o" onclick="clinicToggleReviewForm()">Tulis ulasan</button>'}
        </section>` : ''
        const cards = places.map((place) => `<article class="clinic-result-card ${place.id === state.clinicSelectedPlaceId ? 'is-selected' : ''}">
          <div class="clinic-result-heading"><span class="tag clinic-category-badge ${categoryFor(place) === 'Petshop' ? 'petshop' : categoryFor(place) === 'Grooming' ? 'grooming' : 'veterinary'}">${categoryFor(place)}</span><span class="clinic-result-distance">${Number(place.distanceKm || 0).toFixed(1)} km</span></div>
          <b class="clinic-result-name">${clinicEscape(place.name)}</b>
          <small class="clinic-result-address">${clinicEscape(place.address || 'Alamat tidak dicantumkan di OpenStreetMap')}</small>
          <div class="clinic-result-actions"><button type="button" class="btn s clinic-result-route" data-clinic-id="${clinicEscape(place.id)}" onclick="clinicRouteOnMap(this.dataset.clinicId)">Rute di Peta</button></div></article>`).join('')
        const empty = !state.clinicShowSaved && !state.clinicLoading && !state.clinicError && !state.clinicLocating ? '<div class="clinic-empty" role="status">Belum ada data terdaftar di area ini — coba geser peta atau perluas area pencarian.</div>' : ''
        return `<div class="clinic-screen">
          <div class="clinic-search" role="search">
          <div class="clinic-search-field"><svg class="clinic-search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" fill="none" stroke="currentColor" stroke-width="2"/><path d="m16 16 5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><input id="clinic-query" role="combobox" aria-label="Cari kota atau alamat" aria-autocomplete="list" aria-controls="clinic-suggestions" aria-expanded="${Boolean(suggestionVisible)}" autocomplete="off" value="${clinicEscape(query)}" placeholder="Cari kota atau alamat…" onfocus="clinicQueryFocus()" oninput="clinicQueryChanged(this.value)" onkeydown="clinicQueryKeydown(event)"><button type="button" class="clinic-clear-button" aria-label="Hapus pencarian" onclick="clinicClearQuery()" ${query ? '' : 'hidden'}>×</button><div id="clinic-suggestions" class="clinic-suggestions" role="listbox" aria-label="Saran dan riwayat lokasi">${suggestionContent}</div></div></div>
          <div class="clinic-control-row"><div class="clinic-filters" aria-label="Filter kategori">${filters}</div></div>
          ${offlineStatus}${sourceWarning}${locationWarning}${errorStatus}${loadingStatus}
          <div class="clinic-map-wrap">${markerMap}</div>
          <div class="clinic-results-list" aria-label="Daftar klinik dan layanan hewan">${dataStatus}${state.clinicFavoritesLoading ? '<div class="clinic-loading">Memuat tempat tersimpan…</div>' : ''}${state.clinicShowSaved && !state.clinicFavoritesLoading && !places.length ? '<div class="clinic-empty">Belum ada tempat tersimpan.</div>' : ''}${detail}${cards || empty}</div></div>`
      }
      window.clinicCloseDetail = () => {
        state.clinicSelectedPlaceId = null
        clinicMapSelectedPlaceId = null
        state.clinicReviewForm = false
        window.R()
      }
      window.clinicToggleReviewForm = () => {
        state.clinicReviewForm = !state.clinicReviewForm
        window.R()
      }
      window.clinicQueryFocus = () => {
        if (!String(state.clinicQuery ?? '').trim()) window.clinicQueryChanged('')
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
        return `<main class="community-screen app-page" aria-label="Komunitas"><header class="community-header page-header"><h1>Komunitas</h1><div class="community-header-actions"><button type="button" class="btn s o community-message-button" aria-label="Buka pesan" onclick="openInbox()">Pesan</button></div></header><div class="seg community-tabs" role="tablist" aria-label="Bagian komunitas">${tabs}</div><div class="community-panel" role="tabpanel">${panels[selected]?.() ?? '<div class="empty">Konten komunitas belum tersedia.</div>'}</div></main>`
      }
      const originalMapView = window.mapv
      window.mapv = () => {
        if (state.tab === 2) {
          return '<div id="tracker-live-map" class="tracker-live-map" role="application" aria-label="Peta posisi kucing"></div>'
        }
        if (state.tab === 0 && !state.trackedPosition) {
          return '<div class="tracker-map-empty">Belum ada lokasi GPS kucing yang dapat ditampilkan.</div>'
        }
        return originalMapView()
      }
      window.selectTrackerCat = (catId) => {
        const cat = (state.cats ?? []).find((item) => item.trackingId === catId)
        if (!cat) return
        if (state.trackerTransmitting) {
          stopTrackerTransmitter()
          state.trackerRole = 'monitor'
        }
        stopTrackerNavigation(false)
        state.trackerSelectedCatId = cat.trackingId
        trackerMonitorKey = ''
        trackerHistoryKey = ''
        state.trackedPosition = null
        state.trackedHistory = []
        state.trackerReportHistory = []
        state.lastLocationTimestamp = null
        state.trackerAddress = ''
        trackerAddressController?.abort()
        trackerAddressController = undefined
        trackerAddressLastPoint = undefined
        trackerAddressLastAt = 0
        window.R()
      }
      window.startTrackerTransmitter = () => {
        const cat = getSelectedTrackerCat()
        if (!cat) {
          window.toast('Tambahkan profil kucing sebelum memancarkan GPS.')
          return
        }
        state.trackerRole = 'transmitter'
        startTrackerTransmitter(cat)
      }
      window.setTrackerTransmitterMode = (enabled) => {
        const shouldTransmit = Boolean(enabled)
        if (shouldTransmit === (state.trackerRole === 'transmitter')) return
        if (shouldTransmit) {
          if (!getSelectedTrackerCat()) {
            window.toast('Tambahkan profil kucing sebelum mengaktifkan mode pemancar.')
            window.R()
            return
          }
          stopTrackerNavigation(false)
          state.trackerRole = 'transmitter'
        } else {
          if (state.trackerTransmitting) stopTrackerTransmitter()
          state.trackerRole = 'monitor'
        }
        window.R()
      }
      window.toggleTrackerTransmitter = () => {
        if (state.trackerTransmitting) {
          stopTrackerTransmitter()
          state.trackerStatus = 'Pemancar GPS dihentikan.'
          window.R()
          return
        }
        const cat = getSelectedTrackerCat()
        if (!cat) {
          window.toast('Tambahkan profil kucing sebelum memancarkan GPS.')
          return
        }
        state.trackerRole = 'transmitter'
        startTrackerTransmitter(cat)
      }
      window.stopTrackerTransmitter = () => {
        stopTrackerTransmitter()
        state.trackerStatus = 'Pemancar GPS dihentikan.'
        window.R()
      }
      window.toggleTrackerTrail = () => {
        state.trackerShowTrail = !state.trackerShowTrail
        window.R()
      }
      window.toggleTrackerZoneSettings = () => {
        state.trackerZoneSettingsOpen = !state.trackerZoneSettingsOpen
        window.R()
      }
      window.setTrackerHomeZone = (radius) => {
        const selectedRadius = Number(radius)
        if (![50, 100, 250].includes(selectedRadius)) return
        const applyZone = (point) => {
          if (!validNavigationPoint(point)) {
            window.toast('Lokasi HP belum tersedia untuk menetapkan zona rumah.')
            return
          }
          state.gpsPosition = {
            latitude: Number(point.latitude),
            longitude: Number(point.longitude),
            accuracy: Number(point.accuracy) || null,
          }
          lastGpsPositionAt = Date.now()
          state.zone = {
            ...state.zone,
            r: selectedRadius,
            on: 1,
            center: {
              latitude: Number(point.latitude),
              longitude: Number(point.longitude),
            },
          }
          if (validNavigationPoint(state.trackedPosition)) {
            evaluateTrackedPoint(state.trackedPosition)
          }
          state.trackerZoneSettingsOpen = false
          saveState(state)
          window.R()
          window.toast(`Zona rumah diatur dengan radius ${selectedRadius} m.`)
        }
        const currentPosition =
          Date.now() - lastGpsPositionAt < 30000 ? state.gpsPosition : null
        if (validNavigationPoint(currentPosition)) {
          applyZone(currentPosition)
          return
        }
        if (!navigator.geolocation) {
          window.toast('GPS tidak didukung. Aktifkan lokasi untuk mengatur zona rumah.')
          return
        }
        navigator.geolocation.getCurrentPosition(
          (position) => applyZone({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: position.coords.accuracy,
          }),
          (error) => {
            const message = error.code === 1
              ? 'Izin lokasi diperlukan untuk menetapkan titik rumah.'
              : 'Lokasi HP belum tersedia. Coba lagi di area dengan sinyal GPS.'
            window.toast(message)
          },
          { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 },
        )
      }
      window.shareTrackerLocation = async () => {
        const cat = getSelectedTrackerCat()
        const point = state.trackedPosition
        if (!cat || !validNavigationPoint(point)) {
          window.toast('Belum ada koordinat lokasi kucing untuk dibagikan.')
          return
        }
        const coordinates = `${Number(point.latitude).toFixed(6)}, ${Number(point.longitude).toFixed(6)}`
        const mapLink = `https://www.openstreetmap.org/?mlat=${point.latitude}&mlon=${point.longitude}#map=17/${point.latitude}/${point.longitude}`
        const text = `Lokasi ${cat.n || 'kucing'}: ${coordinates}\nStatus: ${state.trackerStatus || 'Lokasi terakhir'}\n${mapLink}`
        try {
          if (navigator.share) {
            await navigator.share({ title: `Lokasi ${cat.n || 'kucing'}`, text })
            return
          }
          if (!navigator.clipboard?.writeText) throw new Error('Fitur berbagi dan clipboard tidak tersedia.')
          await navigator.clipboard.writeText(text)
          window.toast('Lokasi kucing disalin untuk dibagikan.')
        } catch (error) {
          if (error?.name === 'AbortError') return
          window.toast(error instanceof Error ? error.message : 'Lokasi kucing tidak dapat dibagikan.')
        }
      }
      window.gps = () => {
        const cat = getSelectedTrackerCat()
        const point = state.trackedPosition
        const userPoint = state.gpsPosition
        const userDistance =
          validNavigationPoint(point) && validNavigationPoint(userPoint)
            ? Math.round(distanceMeters(point, userPoint))
            : null
        const userDistanceLabel =
          userDistance === null
            ? '—'
            : userDistance >= 1000
              ? `${(userDistance / 1000).toFixed(1)} km`
              : `${userDistance} m`
        const battery =
          point?.battery_percent == null || !Number.isFinite(Number(point.battery_percent))
            ? '—'
            : `${Math.round(Number(point.battery_percent))}%`
        const configuredZoneCenter = state.zone?.on && validNavigationPoint(state.zone?.center)
          ? state.zone.center
          : null
        const zoneDistance =
          validNavigationPoint(point) && validNavigationPoint(configuredZoneCenter)
            ? distanceMeters(point, configuredZoneCenter)
            : null
        const zoneRadius = Number(state.zone?.r) || 100
        const outsideZone = zoneDistance !== null && zoneDistance > zoneRadius
        const lastUpdate = Number(state.lastLocationTimestamp ?? (point ? Date.parse(point.created_at) : NaN))
        const age = Number.isFinite(lastUpdate) ? Number(state.now ?? Date.now()) - lastUpdate : Infinity
        const isOnline = age >= 0 && age < 30000
        const updatedText = Number.isFinite(lastUpdate)
          ? new Date(lastUpdate).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
          : ''
        const todayStart = new Date(state.now ?? Date.now())
        todayStart.setHours(0, 0, 0, 0)
        const todayPoints = [...new Map(
          [...(state.trackerReportHistory ?? []), ...(state.trackedHistory ?? [])]
            .filter((entry) => {
              const timestamp = Date.parse(entry.created_at)
              return Number.isFinite(timestamp) && timestamp >= todayStart.getTime()
            })
            .map((entry) => [entry.id, entry]),
        ).values()].sort((first, second) =>
          Date.parse(first.created_at) - Date.parse(second.created_at),
        )
        let dailyDistance = 0
        for (let index = 1; index < todayPoints.length; index += 1) {
          const previous = todayPoints[index - 1]
          const current = todayPoints[index]
          const elapsed = Date.parse(current.created_at) - Date.parse(previous.created_at)
          const segmentDistance = distanceMeters(previous, current)
          if (elapsed > 0 && elapsed <= 1800000 && segmentDistance >= 3) {
            dailyDistance += segmentDistance
          }
        }
        const formatDistance = (meters) =>
          meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`
        const dailyDistanceLabel = todayPoints.length > 1 ? formatDistance(dailyDistance) : '—'
        let speed = point?.speed == null ? null : Number(point.speed)
        if ((!Number.isFinite(speed) || speed < 0) && todayPoints.length > 1) {
          const previous = todayPoints[todayPoints.length - 2]
          const current = todayPoints[todayPoints.length - 1]
          const elapsed = (Date.parse(current.created_at) - Date.parse(previous.created_at)) / 1000
          if (elapsed > 0 && elapsed <= 30) speed = distanceMeters(previous, current) / elapsed
        }
        const activity = speed == null || !Number.isFinite(speed)
          ? '—'
          : speed >= 2
            ? 'Berlari'
            : speed >= 0.5
              ? 'Berjalan'
              : 'Diam'
        const navigationActive = Boolean(state.trackerNavigationActive)
        const signalLabel = isOnline
          ? 'Live GPS · Baru saja'
          : updatedText
            ? 'Terakhir aktif'
            : 'Menunggu Sinyal'
        const latestLocation = validNavigationPoint(point)
          ? state.trackerAddress ||
            `${Number(point.latitude).toFixed(5)}, ${Number(point.longitude).toFixed(5)}`
          : 'Lokasi belum tersedia'
        const zoneWarning = outsideZone
          ? `Peringatan: ${cat?.n || 'Kucing'} keluar dari Zona Aman (${formatDistance(zoneDistance)} dari rumah)`
          : ''
        return `<section class="card tracker-mode-card" aria-label="Status pelacakan">
          ${zoneWarning ? `<div class="tracker-zone-warning" role="alert">${clinicEscape(zoneWarning)}</div>` : ''}
          <div class="tracker-monitor-summary">
            <div class="tracker-monitor-status ${isOnline ? 'is-online' : ''}" role="status">
              <span class="tracker-status-dot"></span><b>${signalLabel}</b>
              ${updatedText ? `<time>${clinicEscape(updatedText)}</time>` : ''}
            </div>
            <div class="tracker-monitor-address" title="${clinicEscape(latestLocation)}">${clinicEscape(latestLocation)}</div>
          </div>
          <div class="tracker-monitor-stats">
            <div><b>${clinicEscape(userDistanceLabel)}</b><span>Jarak Anda</span></div>
            <div><b>${clinicEscape(battery)}</b><span>Baterai</span></div>
            <div><b>${clinicEscape(activity)}</b><span>Aktivitas</span></div>
            <div><b>${clinicEscape(dailyDistanceLabel)}</b><span>Jelajah</span></div>
          </div>
          <div class="tracker-map-actions tracker-map-actions-three">
            <button type="button" class="btn tracker-primary-action" ${(point && state.trackerRole === 'monitor') || navigationActive ? '' : 'disabled'} onclick="${navigationActive ? 'stopTrackerNavigation()' : 'startTrackerNavigation()'}">${navigationActive ? 'Hentikan Rute' : 'Rute ke Kucing'}</button>
            <button type="button" class="btn o tracker-primary-action" onclick="centerTrackerMap()">Pusatkan</button>
            <button type="button" class="btn o tracker-primary-action" ${point ? '' : 'disabled'} onclick="shareTrackerLocation()">Bagikan</button>
          </div>
          ${state.trackerTransmitError ? `<p class="tracker-transmitter-error" role="alert">${clinicEscape(state.trackerTransmitError)}</p>` : ''}
        </section>`
      }
      window.track = () => {
        const cats = state.cats ?? []
        const cat = getSelectedTrackerCat()
        const selectedCatId = getSelectedTrackerCat()?.trackingId
        const profilePills = cats.length
          ? cats
              .map((cat) => {
                const avatar = cat.photo
                  ? `<img src="${clinicEscape(cat.photo)}" alt="" class="tracker-cat-photo">`
                  : `<span class="tracker-cat-initial" aria-hidden="true">${clinicEscape(String(cat.n || 'K').slice(0, 1).toUpperCase())}</span>`
                  return `<button type="button" class="tracker-cat-pill ${cat.trackingId === selectedCatId ? 'is-active' : ''}" aria-pressed="${cat.trackingId === selectedCatId}" onclick="selectTrackerCat('${clinicEscape(cat.trackingId)}')"><span class="tracker-cat-avatar">${avatar}</span><span class="tracker-cat-copy"><b>${clinicEscape(cat.n || 'Kucing')}</b><small>${clinicEscape(cat.r || 'Ras belum diisi')}</small></span></button>`
              })
              .join('')
          : '<button type="button" class="tracker-cat-empty" onclick="S.tab=1;S.sub[0]=0;R()">Tambah profil kucing</button>'
        const mode = state.trackerRole === 'transmitter' ? 'transmitter' : 'monitor'
        if (state.sub[2] !== 0) state.sub[2] = 0
          const coordinates = validNavigationPoint(trackerTransmitterPoint)
            ? `${trackerTransmitterPoint.latitude.toFixed(5)}, ${trackerTransmitterPoint.longitude.toFixed(5)}`
            : ''
        const modePanel = mode === 'transmitter'
          ? `<section class="card tracker-mode-card tracker-transmitter-card" aria-label="Pemancar GPS kalung">
              <h2>Mode Kalung</h2>
              <p class="tracker-mode-description">HP kedua hanya mengirim paket sensor GPS nyata; tidak ada lokasi simulasi.</p>
              <div class="tracker-transmitter-actions">
                <button type="button" class="btn tracker-transmitter-start ${state.trackerTransmitting ? 'is-stop' : ''}" ${cat ? '' : 'disabled'} onclick="toggleTrackerTransmitter()">${state.trackerTransmitting ? 'Hentikan Pemancar' : 'Mulai Pancarkan GPS Kalung'}</button>
              </div>
              <div class="tracker-transmitter-diagnostics" aria-live="polite">
                <div class="tracker-transmitter-signal ${state.trackerTransmitting && validNavigationPoint(trackerTransmitterPoint) ? 'is-active' : ''}" role="status"><b>Status Sinyal Satelit</b><span class="tracker-status-dot"></span><span>${clinicEscape(state.trackerSatelliteStatus || 'Mencari Satelit...')}</span></div>
                <div><span>Koordinat Aktif</span><b>${coordinates ? clinicEscape(coordinates) : 'Menunggu GPS'}</b></div>
                <div><span>Baterai Kalung</span><b>${state.trackerBatteryPercent == null ? 'Tidak tersedia' : `${Math.round(Number(state.trackerBatteryPercent))}%`}</b></div>
                <div><span>Terakhir Terkirim</span><b>${state.trackerLastPacketAt ? clinicEscape(new Date(state.trackerLastPacketAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })) : 'Belum ada paket'}</b></div>
              </div>
              ${state.trackerTransmitting ? `<div class="tracker-transmitter-meta">${Number(state.trackerPackageCount || 0)} paket terkirim${state.trackerBatteryPercent == null ? ' · data baterai tidak didukung perangkat' : ''}</div>` : ''}
              ${state.trackerTransmitError ? `<p class="tracker-transmitter-error" role="alert">${clinicEscape(state.trackerTransmitError)}</p>` : ''}
            </section>`
          : window.gps()
        return `<main class="tracker-page app-page">
          <header class="tracker-header page-header">
            <div class="page-title-block"><h1>Lacak</h1><p class="subtitle">Pantau lokasi dan zona aman kucingmu</p></div>
            <div class="seg tracker-mode-switch" role="group" aria-label="Mode pelacakan">
              <button type="button" class="chip ${mode === 'monitor' ? 'on' : ''}" aria-pressed="${mode === 'monitor'}" onclick="setTrackerTransmitterMode(false)">Pantau</button>
              <button type="button" class="chip ${mode === 'transmitter' ? 'on' : ''}" aria-pressed="${mode === 'transmitter'}" ${cats.length ? '' : 'disabled'} onclick="setTrackerTransmitterMode(true)">Mode Kalung</button>
            </div>
          </header>
          <section class="card tracker-profile-card" aria-label="Pemilih profil kucing">
            <div class="tracker-cat-card" role="group" aria-label="Pilih kucing">${profilePills}</div>
          </section>
          <div class="tracker-map-wrap">${window.mapv()}</div>
          ${modePanel}
        </main>`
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
          `Ringkasan pelacakan ${getSelectedTrackerCat()?.n ?? 'kucing'}`,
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
        window.clearInterval(dmPollTimer)
        window.clearTimeout(storyTimer)
        stopTrackerTransmitter()
        stopTrackerNavigation(false)
        window.clearInterval(trackerHistoryInterval)
        trackerHistoryInterval = undefined
        window.clearInterval(trackerMonitorInterval)
        trackerMonitorInterval = undefined
        window.clearInterval(trackerNowInterval)
        trackerNowInterval = undefined
        stopTrackerRealtime()
        trackerAddressController?.abort()
        trackerAddressController = undefined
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
        state.fp.forEach((post) => {
          if (!post.__rowId) post.__rowId = crypto.randomUUID()
        })
        if (
          state.trackerNavigationActive &&
          (state.tab !== 2 ||
            state.sub[2] !== 0 ||
            state.trackerRole !== 'monitor' ||
            (getSelectedTrackerCat()?.trackingId ?? '') !== trackerNavigationCatId)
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
          const trackerFallbackPoint = validNavigationPoint(state.gpsPosition)
            ? state.gpsPosition
            : validNavigationPoint(state.zone?.center)
              ? state.zone.center
              : DEFAULT_TRACKER_LOCATION
          const trackerPoint =
            state.tab === 2
              ? state.trackedPosition || trackerFallbackPoint
              : state.trackedPosition
          const todayStart = new Date(state.now ?? Date.now())
          todayStart.setHours(0, 0, 0, 0)
          const trackerTrailHistory = (state.trackerReportHistory ?? state.trackedHistory ?? [])
            .filter((point) => {
              const timestamp = Date.parse(point.created_at)
              return Number.isFinite(timestamp) && timestamp >= todayStart.getTime()
            })
          syncTrackerMap(
            trackerPoint,
            getSelectedTrackerCat()?.photo,
            state.zone?.center,
            state.tab === 2 ? Number(state.zone?.r) || 100 : Number(state.zone?.r) || 150,
            false,
            state.tab === 2 &&
              state.trackerRole !== 'transmitter' &&
              state.trackerShowTrail
              ? trackerTrailHistory
              : [],
            state.trackerNavigationPosition,
            state.trackerNavigationRoute,
            state.trackerNavigationFallback,
            state.trackerNavigationActive && state.tab === 2,
            state.tab === 0,
            trackerFallbackPoint,
            state.tab === 2 &&
              state.trackerRole !== 'transmitter' &&
              state.trackerShowTrail,
            state.tab === 2 &&
              state.trackerRole !== 'transmitter' &&
              state.trackerZoneSettingsOpen,
            Boolean(state.zone?.on && validNavigationPoint(state.zone?.center)),
            state.gpsPosition,
            state.tab === 2 && state.trackerRole !== 'transmitter',
            state.tab === 2 && state.trackerRole !== 'transmitter',
          )
        } else {
          removeTrackerMap()
        }
        const currentClinicMap = document.querySelector('#clinic-map')
        const clinicCenter =
          state.clinicSearchCenter ??
          state.clinicCenter ??
          state.userLocation ??
          DEFAULT_CLINIC_LOCATION
        if (
          currentClinicMap &&
          state.tab === 3 &&
          state.sub[1] === 2 &&
          clinicCenter
        ) {
          const categories = state.clinicCategoryFilters?.length
            ? state.clinicCategoryFilters
            : ['Klinik Hewan', 'Petshop', 'Grooming']
          const radiusKm = Number(state.clinicRadiusKm) || clinicSearchRadiusKm
          const clinicMapPlaces = (state.clinics ?? []).filter(
            (place) => {
              const category =
                place.category === 'Pet shop'
                  ? 'Petshop'
                  : place.category === 'Grooming'
                    ? 'Grooming'
                    : 'Klinik Hewan'
              return (
                isValidPetPlace(place) &&
                categories.includes(category) &&
                (place.source === 'fallback' ||
                  Number(place.distanceKm ?? 0) <= radiusKm) &&
                (!state.clinicOpenNowOnly || place.openingStatus === 'Buka')
              )
            },
          )
          syncClinicMap(
            currentClinicMap,
            clinicCenter,
            clinicMapPlaces,
            state.clinicRoute,
            state.clinicLocationSource,
            state.userLocation,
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
          stopTrackerTransmitter()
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
          r: [50, 100, 250].includes(Number(savedZone.r)) ? Number(savedZone.r) : 100,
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
      const originalCommunityFeed = window.feed
      window.feed = () => {
        const stories = storyList()
        const ownStory = stories.find((story) => story.me)
        const storyEntries = stories
          .filter((story) => story.__rowId !== ownStory?.__rowId)
          .map((story) => `<button type="button" class="story-entry" onclick="storyOpen('${socialEscape(story.__rowId)}')" aria-label="Lihat story ${socialEscape(story.authorName || 'Pengguna')}"><span class="story-ring"><span class="story-avatar">${story.photo ? `<img src="${socialEscape(story.photo)}" alt="">` : socialEscape(initials(story.authorName))}</span></span><span class="story-label">${socialEscape(story.authorName || 'Pengguna')}</span></button>`)
          .join('')
        const ownStoryEntry = ownStory
          ? `<button type="button" class="story-entry" onclick="storyOpen('${socialEscape(ownStory.__rowId)}')" aria-label="Lihat story Anda"><span class="story-ring"><span class="story-avatar">${ownStory.photo ? `<img src="${socialEscape(ownStory.photo)}" alt="">` : socialEscape(initials(state.name))}</span></span><span class="story-label">Story Anda</span></button>`
          : `<button type="button" class="story-entry" onclick="newStory()" aria-label="Buat story"><span class="story-ring add"><span aria-hidden="true">+</span></span><span class="story-label">Story Anda</span></button>`
        return `<section class="card community-stories" aria-label="Sorotan kucing sekitar"><div class="community-stories-heading">Sorotan kucing sekitar</div><div class="story-rail">${ownStoryEntry}${storyEntries || '<span class="community-stories-empty">Belum ada story baru.</span>'}</div></section>${originalCommunityFeed?.() ?? '<div class="empty">Feed komunitas belum tersedia.</div>'}`
      }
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
