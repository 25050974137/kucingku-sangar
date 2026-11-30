import { useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { Capacitor } from '@capacitor/core'
import L from 'leaflet'
import prototypeHtml from '../KucingKu (8).html?raw'
import {
  distanceMeters,
  formatSimulatedAltitude,
  getTrackerSafetyStatus,
  isSuddenGpsAltitudeDrop,
  summarizeTrackerMovement,
  trackerPointNeedsSend,
} from './trackerMetrics.js'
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
  insertPairedCatLocation,
  loadLatestCatLocation,
  loadCatLocationHistory,
  subscribeToCatLocations,
  removeCatLocationsSubscription,
  createTrackerPairing,
  claimTrackerPairing,
  getTrackerPairingStatus,
  disconnectTrackerPairing,
  sendTrackerDeviceCommand,
  consumeTrackerDeviceCommands,
  persistAppData,
  signIn,
  signInWithGoogle,
  signOut,
  signUp,
  sendDirectMessage,
  updateProfile,
} from './services/supabase'
import { requestPlacesProxy } from './services/places'
import KlinikMapTab from './components/KlinikMapTab'
import { cleanAiResponse, generateGeminiText } from './services/gemini'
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

const DEFAULT_TRACKER_LOCATION = {
  latitude: -7.2575,
  longitude: 112.7521,
}

function localDateKey() {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function parseIntegerAmount(value) {
  return Number(String(value ?? '').replace(/\D/g, '')) || 0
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

function trackerIcon(name, className = '') {
  const paths = {
    navigation: '<path d="m3.3 20.7 5.2-17a.7.7 0 0 1 1.3-.1l10.9 16.9a.7.7 0 0 1-.8 1l-6.1-2.2-3.8 1.7a.7.7 0 0 1-1-.3l-1.6-3.1-3.1-1.6a.7.7 0 0 1-.3-1l1.7-3.8-2.2-6.1a.7.7 0 0 1 1-.8Z"/>',
    building: '<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M9 7h2m2 0h2M9 11h2m2 0h2M9 15h2m2 0h2M10 21v-3h4v3"/>',
    battery: '<rect x="3" y="7" width="17" height="10" rx="2"/><path d="M23 10v4M7 10v4m4-4v4m4-4v4"/>',
    signal: '<path d="M2 20h2m3 0v-4h3v4m2 0v-8h3v8m2 0V6h3v14"/>',
    shield: '<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/>',
    siren: '<path d="M7 18v-6a5 5 0 0 1 10 0v6"/><path d="M5 18h14v3H5zM12 2v2m-8 2 2 2m14-2-2 2M2 12h2m16 0h2"/>',
    volume: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7m3-10a9 9 0 0 1 0 13"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>',
    alert: '<path d="m10.3 3.9-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3.1l-8-14a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 4h.01"/>',
    pin: '<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  }
  return `<svg class="tracker-icon ${className}" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`
}

const horizontalScrollMap = new Map()
const transientScrollClasses = new Set([
  'active',
  'collapsed',
  'expanded',
  'hidden',
  'in3',
  'off',
  'on',
  'open',
  'pop',
  'selected',
])

function horizontalScrollSignature(element) {
  if (element.id) return `#${element.id}`
  const classes = [...element.classList]
    .filter((className) => !transientScrollClasses.has(className))
    .sort()
    .map((className) => `.${className}`)
    .join('')
  return `${element.tagName.toLowerCase()}${classes}`
}

function horizontalScrollKey(element, scope) {
  const existingKey = element.getAttribute('data-horizontal-scroll-key')
  if (existingKey) return existingKey

  const path = []
  let current = element
  while (current && current !== scope.parentElement) {
    const signature = horizontalScrollSignature(current)
    const siblings = current.parentElement
      ? [...current.parentElement.children].filter(
          (sibling) => horizontalScrollSignature(sibling) === signature,
        )
      : [current]
    path.unshift(`${signature}[${siblings.indexOf(current)}]`)
    if (current.id) break
    current = current.parentElement
  }

  const key = `horizontal:${path.join('/')}`
  element.setAttribute('data-horizontal-scroll-key', key)
  return key
}

function isHorizontalScrollContainer(element) {
  if (!(element instanceof HTMLElement)) return false
  const overflowX = window.getComputedStyle(element).overflowX
  return (
    (overflowX === 'auto' || overflowX === 'scroll' || overflowX === 'overlay') &&
    element.scrollWidth > element.clientWidth + 1
  )
}

function captureHorizontalScrollPositions(scope) {
  scope.querySelectorAll('*').forEach((element) => {
    if (!isHorizontalScrollContainer(element)) return
    horizontalScrollMap.set(horizontalScrollKey(element, scope), element.scrollLeft)
  })
}

function restoreHorizontalScrollPositions(scope, roots) {
  const elements = new Set()
  const addTree = (root) => {
    if (!(root instanceof Element) || !scope.contains(root)) return
    elements.add(root)
    root.querySelectorAll('*').forEach((element) => elements.add(element))
  }

  if (roots) {
    roots.forEach(addTree)
  } else {
    scope.querySelectorAll('*').forEach((element) => elements.add(element))
  }

  elements.forEach((element) => {
    if (!isHorizontalScrollContainer(element)) return
    const key = horizontalScrollKey(element, scope)
    if (horizontalScrollMap.has(key)) {
      const savedScrollLeft = horizontalScrollMap.get(key)
      if (element.scrollLeft !== savedScrollLeft) element.scrollLeft = savedScrollLeft
    } else {
      horizontalScrollMap.set(key, element.scrollLeft)
    }
  })
}

function installHorizontalScrollPersistence(root) {
  const scope = root.parentElement ?? root
  const handleScroll = (event) => {
    const element = event.target
    if (!(element instanceof HTMLElement) || !scope.contains(element)) return
    if (!isHorizontalScrollContainer(element)) return
    horizontalScrollMap.set(horizontalScrollKey(element, scope), element.scrollLeft)
  }
  const observer = new MutationObserver((records) => {
    const changedRoots = new Set()
    records.forEach((record) => changedRoots.add(record.target))
    restoreHorizontalScrollPositions(scope, changedRoots)
  })

  scope.addEventListener('scroll', handleScroll, true)
  observer.observe(scope, {
    attributes: true,
    attributeFilter: ['class', 'hidden'],
    childList: true,
    subtree: true,
  })
  restoreHorizontalScrollPositions(scope)

  return () => {
    scope.removeEventListener('scroll', handleScroll, true)
    observer.disconnect()
  }
}

function installSwipeTabNavigation(root) {
  const scroll = root.querySelector('#sc')
  if (!scroll) return () => {}
  const nav = root.querySelector('#nv')

  let touchStart
  let suppressClick
  let wheelDelta = 0
  let wheelTimer
  let wheelLocked = false
  const ignoredSwipeTargets =
    'input, select, textarea, [contenteditable="true"], [role="tablist"], .leaflet-container, [data-swipe-ignore]'

  const getSwipeThreshold = () => {
    const currentTab = Number(window.__kkState?.tab)
    const itemWidth = nav?.children[currentTab]?.getBoundingClientRect().width ?? 80
    return Math.max(30, Math.min(44, itemWidth * 0.45))
  }

  const getSwipeDestination = (deltaX) => {
    const currentTab = Number(window.__kkState?.tab)
    const currentItem = nav?.children[currentTab]
    if (!nav || !currentItem) return currentTab

    const currentCenter = currentItem.offsetLeft + currentItem.offsetWidth / 2
    const firstItem = nav.children[0]
    const lastItem = nav.children[nav.children.length - 1]
    const firstCenter = firstItem.offsetLeft + firstItem.offsetWidth / 2
    const lastCenter = lastItem.offsetLeft + lastItem.offsetWidth / 2
    const destinationCenter = Math.max(
      firstCenter,
      Math.min(lastCenter, currentCenter + deltaX),
    )

    let destinationTab = currentTab
    let nearestDistance = Infinity
    Array.from(nav.children).forEach((item, index) => {
      const center = item.offsetLeft + item.offsetWidth / 2
      const distance = Math.abs(center - destinationCenter)
      if (distance < nearestDistance) {
        nearestDistance = distance
        destinationTab = index
      }
    })
    return destinationTab
  }

  const setNavBubble = (
    item,
    x = item?.offsetLeft,
    scale = 1,
    squash = 1,
    tilt = 0,
    gloss = 20,
  ) => {
    if (!nav || !item || x === undefined) return
    nav.style.setProperty('--nav-bubble-x', `${x}px`)
    nav.style.setProperty('--nav-bubble-y', `${item.offsetTop}px`)
    nav.style.setProperty('--nav-bubble-width', `${item.offsetWidth}px`)
    nav.style.setProperty('--nav-bubble-height', `${item.offsetHeight}px`)
    nav.style.setProperty('--nav-bubble-scale', String(scale))
    nav.style.setProperty('--nav-bubble-squash', String(squash))
    nav.style.setProperty('--nav-bubble-tilt', `${tilt}deg`)
    nav.style.setProperty('--nav-bubble-gloss', `${gloss}%`)
  }

  const readNavBubble = (item) => {
    const read = (name, fallback) => {
      const value = Number.parseFloat(nav?.style.getPropertyValue(name) ?? '')
      return Number.isFinite(value) ? value : fallback
    }
    return {
      x: read('--nav-bubble-x', item.offsetLeft),
      y: read('--nav-bubble-y', item.offsetTop),
      width: read('--nav-bubble-width', item.offsetWidth),
      height: read('--nav-bubble-height', item.offsetHeight),
      scale: read('--nav-bubble-scale', 1),
      squash: read('--nav-bubble-squash', 1),
      tilt: read('--nav-bubble-tilt', 0),
      gloss: read('--nav-bubble-gloss', 20),
    }
  }

  const startSwipe = (target, x, y, surface) => {
    if (!(target instanceof Element)) {
      cancelSwipe()
      return
    }
    const swipeSurface = target.closest('#sc, #nv')
    if (!swipeSurface || (surface && surface !== root && surface !== swipeSurface)) {
      cancelSwipe()
      return
    }
    if (
      target.closest(ignoredSwipeTargets) ||
      target.closest('#sh.on, #ob:not(.off), #au:not(.off), #kk-social-screen:not([hidden])')
    ) {
      cancelSwipe()
      return
    }

    if (swipeSurface === scroll) {
      for (let element = target; element && element !== scroll; element = element.parentElement) {
        if (isHorizontalScrollContainer(element)) {
          cancelSwipe()
          return
        }
      }
    }

    touchStart = { x, y }
  }

  const changeTab = (direction, x, y, suppressClickAfter = false) => {
    if (root.classList.contains('auth-screen')) return false

    const state = window.__kkState
    if (!state || root.querySelector('#sh.on, #ob:not(.off), #au:not(.off)')) return false

    const currentTab = Number(state.tab)
    const tabCount = nav?.children.length ?? 0
    const nextTab = currentTab + direction
    if (!Number.isInteger(currentTab) || nextTab < 0 || nextTab >= tabCount) return false

    const currentItem = nav?.querySelector('.on')
    const draggedBubble = suppressClickAfter && currentItem ? readNavBubble(currentItem) : null
    if (suppressClickAfter) suppressClick = { until: Date.now() + 400, x, y }
    state.tab = nextTab
    window.R()
    clearNavDrag()
    scroll.scrollTop = 0
    const activeItem = nav?.querySelector('.on')
    if (activeItem) {
      if (draggedBubble && nav) {
        nav.style.setProperty('--nav-bubble-x', `${draggedBubble.x}px`)
        nav.style.setProperty('--nav-bubble-y', `${draggedBubble.y}px`)
        nav.style.setProperty('--nav-bubble-width', `${draggedBubble.width}px`)
        nav.style.setProperty('--nav-bubble-height', `${draggedBubble.height}px`)
        nav.style.setProperty('--nav-bubble-scale', String(draggedBubble.scale))
        nav.style.setProperty('--nav-bubble-squash', String(draggedBubble.squash))
        nav.style.setProperty('--nav-bubble-tilt', `${draggedBubble.tilt}deg`)
        nav.style.setProperty('--nav-bubble-gloss', `${draggedBubble.gloss}%`)
        nav.classList.add('tab-nav-settling')
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => setNavBubble(activeItem))
        })
        window.setTimeout(() => nav.classList.remove('tab-nav-settling'), 460)
      } else {
        setNavBubble(activeItem)
      }
    }
    return true
  }

  const clearNavDrag = (settle = false) => {
    nav?.classList.remove('tab-nav-dragging')
    if (!settle) {
      nav?.classList.remove('tab-nav-settling')
      return
    }
    nav?.classList.add('tab-nav-settling')
    const activeItem = nav?.children[Number(window.__kkState?.tab)]
    window.requestAnimationFrame(() => setNavBubble(activeItem))
    window.setTimeout(() => {
      nav?.classList.remove('tab-nav-settling')
    }, 460)
  }

  const settleSwipe = () => {
    touchStart = undefined
    clearNavDrag(true)
  }

  const cancelSwipe = () => {
    if (!touchStart && !nav?.classList.contains('tab-nav-dragging')) return
    settleSwipe()
  }

  const updateSwipeDrag = (x, y) => {
    if (!touchStart) return
    const deltaX = x - touchStart.x
    const deltaY = y - touchStart.y
    if (Math.abs(deltaX) < 8 || Math.abs(deltaX) <= Math.abs(deltaY)) return

    const state = window.__kkState
    const tabCount = nav?.children.length ?? 0
    const currentTab = Number(state?.tab)
    if (!nav || !Number.isInteger(currentTab) || !tabCount) return

    const currentItem = nav.children[currentTab]
    if (!currentItem) return
    const progress = Math.min(1, Math.abs(deltaX) / getSwipeThreshold())
    const currentCenter = currentItem.offsetLeft + currentItem.offsetWidth / 2
    const firstItem = nav.children[0]
    const lastItem = nav.children[tabCount - 1]
    const firstCenter = firstItem.offsetLeft + firstItem.offsetWidth / 2
    const lastCenter = lastItem.offsetLeft + lastItem.offsetWidth / 2
    const shift = Math.max(
      firstCenter - currentCenter,
      Math.min(lastCenter - currentCenter, deltaX),
    )

    nav.classList.add('tab-nav-dragging')
    nav.classList.remove('tab-nav-settling')
    const gloss = deltaX < 0 ? 25 + progress * 55 : 75 - progress * 55
    setNavBubble(
      currentItem,
      currentItem.offsetLeft + shift,
      1 + progress * 0.23,
      1 - progress * 0.1,
      Math.sign(deltaX) * progress * 3.5,
      gloss,
    )
  }

  const finishSwipe = (x, y) => {
    if (!touchStart) {
      touchStart = undefined
      return
    }

    const start = touchStart
    touchStart = undefined
    const deltaX = x - start.x
    const deltaY = y - start.y
    if (Math.abs(deltaX) < getSwipeThreshold() || Math.abs(deltaX) <= Math.abs(deltaY) * 1.05) {
      settleSwipe()
      return
    }
    const currentTab = Number(window.__kkState?.tab)
    const targetTab = getSwipeDestination(deltaX)
    if (targetTab === currentTab || !changeTab(targetTab - currentTab, x, y, true)) {
      settleSwipe()
    }
  }

  const handleTouchStart = (event) => {
    if (event.touches.length !== 1) {
      cancelSwipe()
      return
    }
    startSwipe(
      event.target,
      event.touches[0].clientX,
      event.touches[0].clientY,
      root,
    )
  }

  const handleTouchEnd = (event) => {
    if (event.changedTouches.length !== 1) {
      cancelSwipe()
      return
    }
    finishSwipe(event.changedTouches[0].clientX, event.changedTouches[0].clientY)
  }

  const handleTouchMove = (event) => {
    if (!touchStart) return
    if (event.touches.length !== 1) {
      cancelSwipe()
      return
    }
    const deltaX = event.touches[0].clientX - touchStart.x
    const deltaY = event.touches[0].clientY - touchStart.y
    if (Math.abs(deltaX) > 12 && Math.abs(deltaX) > Math.abs(deltaY) * 1.15) {
      event.preventDefault()
    }
    updateSwipeDrag(event.touches[0].clientX, event.touches[0].clientY)
  }

  const handleWheel = (event) => {
    const deltaX = event.shiftKey && Math.abs(event.deltaX) < 1 ? event.deltaY : event.deltaX
    const deltaY = event.shiftKey && Math.abs(event.deltaX) < 1 ? 0 : event.deltaY
    if (wheelLocked || Math.abs(deltaX) <= Math.abs(deltaY) * 1.15) return
    if (!(event.target instanceof Element)) return
    const surface = event.target.closest('#sc, #nv')
    if (!surface || event.target.closest(ignoredSwipeTargets)) return
    if (surface === scroll) {
      for (let element = event.target; element && element !== scroll; element = element.parentElement) {
        if (isHorizontalScrollContainer(element)) return
      }
    }

    event.preventDefault()
    wheelDelta += deltaX
    if (Math.abs(wheelDelta) >= 45) {
      changeTab(wheelDelta > 0 ? 1 : -1, event.clientX, event.clientY)
      wheelDelta = 0
      wheelLocked = true
    }
    window.clearTimeout(wheelTimer)
    wheelTimer = window.setTimeout(() => {
      wheelDelta = 0
      wheelLocked = false
    }, 250)
  }

  const handlePointerStart = (event) => {
    if ((event.pointerType !== 'mouse' && event.pointerType !== 'pen') || event.button !== 0) return
    startSwipe(event.target, event.clientX, event.clientY, root)
  }

  const handlePointerEnd = (event) => {
    if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return
    finishSwipe(event.clientX, event.clientY)
  }

  const handlePointerMove = (event) => {
    if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return
    updateSwipeDrag(event.clientX, event.clientY)
  }

  const handlePointerCancel = (event) => {
    if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return
    settleSwipe()
  }

  const handleNavClick = (event) => {
    if (suppressClick) {
      if (Date.now() > suppressClick.until) {
        suppressClick = undefined
      } else if (
        event.detail !== 0 &&
        Math.abs(event.clientX - suppressClick.x) <= 32 &&
        Math.abs(event.clientY - suppressClick.y) <= 32
      ) {
        suppressClick = undefined
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
    }
    if (event.target instanceof Element && event.target.closest('#nv > div')) {
      window.requestAnimationFrame(() => setNavBubble(nav?.querySelector('.on')))
    }
  }

  const handleTouchCancel = () => {
    settleSwipe()
  }

  const navObserver = nav ? new MutationObserver(() => {
    if (nav.classList.contains('tab-nav-dragging') || nav.classList.contains('tab-nav-settling')) {
      return
    }
    window.requestAnimationFrame(() => {
      if (nav.classList.contains('tab-nav-dragging') || nav.classList.contains('tab-nav-settling')) {
        return
      }
      setNavBubble(nav.querySelector('.on'))
    })
  }) : null
  navObserver?.observe(nav, { childList: true })

  root.addEventListener('touchstart', handleTouchStart, { passive: true, capture: true })
  root.addEventListener('touchmove', handleTouchMove, { passive: false, capture: true })
  root.addEventListener('touchend', handleTouchEnd, { passive: true, capture: true })
  root.addEventListener('touchcancel', handleTouchCancel, { passive: true, capture: true })
  root.addEventListener('pointerdown', handlePointerStart, true)
  root.addEventListener('pointermove', handlePointerMove, true)
  root.addEventListener('pointerup', handlePointerEnd, true)
  root.addEventListener('pointercancel', handlePointerCancel, true)
  root.addEventListener('wheel', handleWheel, { passive: false, capture: true })
  root.addEventListener('click', handleNavClick, true)
  window.requestAnimationFrame(() => setNavBubble(nav?.querySelector('.on')))

  return () => {
    root.removeEventListener('touchstart', handleTouchStart, true)
    root.removeEventListener('touchmove', handleTouchMove, true)
    root.removeEventListener('touchend', handleTouchEnd, true)
    root.removeEventListener('touchcancel', handleTouchCancel, true)
    root.removeEventListener('pointerdown', handlePointerStart, true)
    root.removeEventListener('pointermove', handlePointerMove, true)
    root.removeEventListener('pointerup', handlePointerEnd, true)
    root.removeEventListener('pointercancel', handlePointerCancel, true)
    root.removeEventListener('wheel', handleWheel, true)
    root.removeEventListener('click', handleNavClick, true)
    navObserver?.disconnect()
    window.clearTimeout(wheelTimer)
  }
}

function cleanTrackerMessage(value) {
  return String(value ?? '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .split('\u200d').join('')
    .split('\ufe0f').join('')
    .replace(/\s+/g, ' ')
    .trim()
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character])
}

let trackerMap
let trackerTileFallbackUsed = false
let trackerMapElement
let trackerMapResizeObserver
let trackerInitialFitComplete = false
let trackerCameraMode = 'auto'
let trackerMapPerspective = false
let trackerMapMiniMode = false
let trackerMarker
let trackerMarkerPhoto
let trackerZoneCircle
let trackerZoneLabel
let trackerHomeMarker
let trackerRouteLine
let trackerHeightMarkers = []
let trackerHeightPointsSignature = ''
let trackerMarkerCritical = false
let trackerMapControls
let trackerUserMarker
let trackerNavigationLine
let trackerZoneClickHandler
let trackerCenterButton

const mapTargetSvg =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="2" fill="currentColor"/></svg>'
const googleLogoSvg =
  '<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.72 7.18l7.62 5.91c4.45-4.1 7.14-10.14 7.14-17.56Z"/><path fill="#FBBC05" d="M10.53 28.59A14.4 14.4 0 0 1 9.75 24c0-1.59.27-3.13.76-4.59l-7.98-6.19A23.9 23.9 0 0 0 0 24c0 3.87.93 7.53 2.56 10.78l7.97-6.19Z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.9-5.89l-7.62-5.91c-2.12 1.43-4.83 2.28-8.28 2.28-6.26 0-11.57-4.22-13.47-9.91l-7.97 6.19C6.51 42.62 14.62 48 24 48Z"/></svg>'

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

function removeTrackerMap() {
  trackerMapResizeObserver?.disconnect()
  trackerMapResizeObserver = undefined
  trackerInitialFitComplete = false
  trackerCameraMode = 'auto'
  trackerMapPerspective = false
  trackerMap?.remove()
  trackerTileFallbackUsed = false
  trackerCenterButton?.remove()
  trackerMap = undefined
  trackerMapElement = undefined
  trackerMapMiniMode = false
  trackerMarker = undefined
  trackerMarkerPhoto = undefined
  trackerZoneCircle = undefined
  trackerZoneLabel = undefined
  trackerHomeMarker = undefined
  trackerRouteLine = undefined
  trackerHeightMarkers = []
  trackerHeightPointsSignature = ''
  trackerMarkerCritical = false
  trackerMapControls?.remove()
  trackerMapControls = undefined
  trackerUserMarker = undefined
  trackerNavigationLine = undefined
  trackerZoneClickHandler = undefined
  trackerCenterButton = undefined
}

function createTrackerIcon(photo, critical = false) {
  const marker = document.createElement('span')
  marker.className = 'tracker-cat-pin'
  if (critical) marker.classList.add('is-critical')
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
    iconSize: [54, 54],
    iconAnchor: [27, 27],
  })
}

function createTrackerHomeIcon() {
  return L.divIcon({
    className: 'tracker-home-icon',
    html: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  })
}

function addTrackerTileLayer(map) {
  const attribution = 'Tiles &copy; Esri &mdash; Sources: Esri, HERE, Garmin, OpenStreetMap contributors'
  const primaryLayer = L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    { maxZoom: 19, attribution },
  )
  primaryLayer.on('tileerror', () => {
    if (trackerTileFallbackUsed || trackerMap !== map) return
    trackerTileFallbackUsed = true
    map.removeLayer(primaryLayer)
    L.tileLayer(
      'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors', subdomains: 'abc' },
    ).addTo(map)
  })
  primaryLayer.addTo(map)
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
    let userMarkerMoved = isNewMarker
    if (trackerUserMarker) {
      const currentCoordinates = trackerUserMarker.getLatLng()
      userMarkerMoved =
        currentCoordinates.lat !== userCoordinates[0] ||
        currentCoordinates.lng !== userCoordinates[1]
      trackerUserMarker.setLatLng(userCoordinates)
    } else {
      trackerUserMarker = L.circleMarker(userCoordinates, {
        radius: 5.75,
        color: '#ffffff',
        weight: 2.5,
        fillColor: '#2563eb',
        fillOpacity: 1,
      }).addTo(trackerMap).bindTooltip('HP Pemantau', {
        permanent: true,
        direction: 'top',
        offset: [0, -8],
        className: 'tracker-user-tooltip',
      })
    }
    if (trackerCameraMode === 'user' && userMarkerMoved) {
      trackerMap.flyTo(
        userCoordinates,
        isNewMarker ? Math.max(17, trackerMap.getZoom()) : trackerMap.getZoom(),
        { duration: 0.6 },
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
  const buttons = [
    {
      label: 'Atur titik rumah atau Zona Aman',
      className: 'tracker-map-control',
      content: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11.2 12 4l9 7.2"/><path d="M5.5 10v10h13V10"/><path d="M9.5 20v-6h5v6"/></svg>',
      action: () => window.startTrackerZoneMapSelection?.(),
    },
    {
      label: 'Pusatkan lokasi kucing',
      className: 'tracker-map-control',
      content: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20 10 4l4 10 6 6-16 0Z"/><path d="m10 4 4 10"/></svg>',
      action: () => window.centerTrackerMap?.(),
    },
    {
      label: 'Perbesar peta',
      className: 'tracker-map-control is-zoom-control',
      content: '<span aria-hidden="true">+</span>',
      action: () => map.zoomIn(),
    },
    {
      label: 'Aktifkan mode perspektif 3D',
      className: 'tracker-map-control is-mode-control',
      content: '<span aria-hidden="true">3D</span>',
      action: (button) => {
        trackerMapPerspective = !trackerMapPerspective
        map.getContainer().classList.toggle('is-perspective', trackerMapPerspective)
        button.classList.toggle('is-active', trackerMapPerspective)
        button.setAttribute('aria-pressed', String(trackerMapPerspective))
        button.setAttribute(
          'aria-label',
          trackerMapPerspective ? 'Matikan mode perspektif 3D' : 'Aktifkan mode perspektif 3D',
        )
        button.title = button.getAttribute('aria-label')
      },
    },
    {
      label: 'Reset tampilan dan pusatkan lokasi',
      className: 'tracker-map-control',
      content: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m15.6 8.4-2.2 5-5 2.2 2.2-5z" fill="#ef4444" stroke="#ef4444"/><path d="m8.4 15.6 5-2.2 2.2-5" stroke="#64748b"/></svg>',
      action: () => {
        trackerMapPerspective = false
        map.getContainer().classList.remove('is-perspective')
        const modeButton = controls.querySelector('.is-mode-control')
        modeButton?.classList.remove('is-active')
        modeButton?.setAttribute('aria-pressed', 'false')
        const target = trackerHomeMarker?.getLatLng()
          ?? trackerUserMarker?.getLatLng()
          ?? trackerMarker?.getLatLng()
        if (!target) return
        trackerCameraMode = trackerHomeMarker ? 'auto' : trackerUserMarker ? 'user' : 'cat'
        map.flyTo(target, Math.max(13, map.getZoom()), { duration: 0.6 })
      },
    },
  ]
  buttons.forEach(({ label, className, content, action }) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = className
    button.setAttribute('aria-label', label)
    button.title = label
    if (className.includes('is-mode-control')) button.setAttribute('aria-pressed', 'false')
    button.innerHTML = content
    button.addEventListener('click', () => action(button))
    controls.append(button)
  })
  map.getContainer().append(controls)
  trackerMapControls = controls
}

function updateTrackerZoneLabel(center, radius) {
  if (!trackerMap || !validNavigationPoint(center)) {
    trackerZoneLabel?.remove()
    trackerZoneLabel = undefined
    return
  }
  const position = [
    Number(center.latitude) - Number(radius) / 111320,
    Number(center.longitude),
  ]
  const icon = L.divIcon({
    className: 'tracker-zone-label-marker',
    html: `<span class="tracker-zone-label">${escapeHtml(`Zona Aman • ${Math.round(radius)}m`)}</span>`,
    iconSize: [150, 26],
    iconAnchor: [75, 0],
  })
  if (trackerZoneLabel) {
    trackerZoneLabel.setLatLng(position)
    trackerZoneLabel.setIcon(icon)
    return
  }
  trackerZoneLabel = L.marker(position, {
    icon,
    interactive: false,
    keyboard: false,
    zIndexOffset: 500,
  }).addTo(trackerMap)
}

function updateTrackerMapControls(trailEnabled, zoneSettingsOpen, zoneRadius, hasHomeZone) {
  void trailEnabled
  void zoneSettingsOpen
  void zoneRadius
  void hasHomeZone
}

function syncTrackerHeightMarkers(history, heightLimit) {
  if (!trackerMap) return
  const highPoints = history.filter((entry) =>
    Number.isFinite(Number(entry.altitude)) &&
    Number(entry.altitude) > heightLimit &&
    validNavigationPoint(entry),
  ).slice(-30)
  const signature = highPoints
    .map((entry) => entry.id || `${entry.latitude}:${entry.longitude}:${entry.created_at}`)
    .join('|')
  if (signature === trackerHeightPointsSignature) return
  trackerHeightMarkers.forEach((marker) => marker.remove())
  trackerHeightMarkers = highPoints.map((entry) =>
    L.circleMarker([Number(entry.latitude), Number(entry.longitude)], {
      radius: 7,
      color: '#fff',
      weight: 2,
      fillColor: '#f97316',
      fillOpacity: 1,
    }).addTo(trackerMap).bindTooltip(`${Number(entry.altitude).toFixed(1)} m`, {
      permanent: true,
      direction: 'top',
      className: 'tracker-height-tooltip',
    }),
  )
  trackerHeightPointsSignature = signature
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
  catName = 'Kucing',
  heightLimit = 3,
  criticalAlert = false,
  historyRoute = false,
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
  element.classList.toggle('has-critical-tracker', Boolean(criticalAlert))
  const circleCenter = homeZoneConfigured ? zoneCenter : null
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
  if (
    trackerMap &&
    trackerMapElement === element &&
    trackerMapMiniMode === centerOnPoint
  ) {
    let markerMoved = false
    if (hasPoint) {
      if (!trackerMarker) {
        trackerMarker = L.marker(coordinates, {
          icon: createTrackerIcon(catPhoto, criticalAlert),
          keyboard: false,
          interactive: !centerOnPoint,
        }).addTo(trackerMap)
        trackerMarkerPhoto = catPhoto
        trackerMarkerCritical = Boolean(criticalAlert)
        trackerMarker.bindTooltip(catName, { permanent: true, direction: 'bottom', offset: [0, 20], className: 'tracker-cat-tooltip' })
        markerMoved = true
      } else {
        if (trackerMarkerPhoto !== catPhoto || trackerMarkerCritical !== Boolean(criticalAlert)) {
          trackerMarker.setIcon(createTrackerIcon(catPhoto, criticalAlert))
          trackerMarkerPhoto = catPhoto
          trackerMarkerCritical = Boolean(criticalAlert)
        }
        trackerMarker?.unbindTooltip()
        trackerMarker?.bindTooltip(catName, { permanent: true, direction: 'bottom', offset: [0, 20], className: 'tracker-cat-tooltip' })
        const currentCoordinates = trackerMarker.getLatLng()
        markerMoved =
          currentCoordinates.lat !== coordinates[0] ||
          currentCoordinates.lng !== coordinates[1]
        if (markerMoved) trackerMarker.setLatLng(coordinates)
      }
      if (centerOnPoint) {
        trackerMap.setView(coordinates, trackerMap.getZoom(), { animate: false })
      } else if (markerMoved && trackerCameraMode === 'cat') {
        trackerMap.flyTo(coordinates, trackerMap.getZoom(), { duration: 0.6 })
      }
    } else if (trackerMarker) {
      trackerMarker.remove()
      trackerMarker = undefined
      trackerMarkerPhoto = undefined
    }
    if (zoneCoordinates && zoneCoordinates.every(Number.isFinite)) {
      if (trackerZoneCircle) {
        trackerZoneCircle.setLatLng(zoneCoordinates)
        trackerZoneCircle.setRadius(zoneRadius)
        trackerZoneCircle.setStyle({
          color: '#3b82f6',
          fillColor: '#60a5fa',
          fillOpacity: 0.16,
          weight: 1.5,
        })
      } else {
        trackerZoneCircle = L.circle(zoneCoordinates, {
          radius: zoneRadius,
          color: '#3b82f6',
          fillColor: '#60a5fa',
          fillOpacity: 0.16,
          weight: 1.5,
          interactive: !centerOnPoint,
        }).addTo(trackerMap)
        trackerHomeMarker = L.marker(zoneCoordinates, {
          icon: createTrackerHomeIcon(),
          interactive: false,
        }).addTo(trackerMap).bindTooltip('Rumah', { direction: 'top', offset: [0, -12] })
      }
      updateTrackerZoneLabel(zoneCenter, zoneRadius)
    } else if (trackerZoneCircle) {
      trackerZoneCircle.remove()
      trackerZoneCircle = undefined
      trackerZoneLabel?.remove()
      trackerZoneLabel = undefined
    }
    if (zoneCoordinates && zoneCoordinates.every(Number.isFinite)) {
      if (trackerHomeMarker) trackerHomeMarker.setLatLng(zoneCoordinates)
      else {
        trackerHomeMarker = L.marker(zoneCoordinates, {
          icon: createTrackerHomeIcon(),
          interactive: false,
        }).addTo(trackerMap).bindTooltip('Rumah', { direction: 'top', offset: [0, -12] })
      }
    } else if (trackerHomeMarker) {
      trackerHomeMarker.remove()
      trackerHomeMarker = undefined
    }
    if (routeCoordinates.length > 1 && trackerRouteLine) {
      trackerRouteLine.setLatLngs(routeCoordinates)
      trackerRouteLine.setStyle({
        color: '#2563eb',
        weight: 3.5,
        dashArray: historyRoute ? null : '4 6',
      })
    } else if (routeCoordinates.length > 1) {
      trackerRouteLine = L.polyline(routeCoordinates, {
        color: '#2563eb',
        weight: 3.5,
        dashArray: historyRoute ? null : '4 6',
      }).addTo(trackerMap)
    } else if (trackerRouteLine) {
      trackerRouteLine.remove()
      trackerRouteLine = undefined
    }
    syncTrackerHeightMarkers(trailEnabled ? history : [], heightLimit)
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
  addTrackerTileLayer(trackerMap)
  if (hasPoint) {
    trackerMarkerPhoto = catPhoto
    trackerMarkerCritical = Boolean(criticalAlert)
    trackerMarker = L.marker(coordinates, {
      icon: createTrackerIcon(catPhoto, criticalAlert),
      keyboard: false,
      interactive: !centerOnPoint,
    }).addTo(trackerMap)
    trackerMarker.bindTooltip(catName, {
      permanent: true,
      direction: 'bottom',
      offset: [0, 20],
      className: 'tracker-cat-tooltip',
    })
  }
  if (zoneCoordinates && zoneCoordinates.every(Number.isFinite)) {
    trackerZoneCircle = L.circle(zoneCoordinates, {
      radius: zoneRadius,
      color: '#3b82f6',
      fillColor: '#60a5fa',
      fillOpacity: 0.16,
      weight: 1.5,
      interactive: !centerOnPoint,
    }).addTo(trackerMap)
    updateTrackerZoneLabel(zoneCenter, zoneRadius)
    trackerHomeMarker = L.marker(zoneCoordinates, {
      icon: createTrackerHomeIcon(),
      interactive: false,
    }).addTo(trackerMap).bindTooltip('Rumah', { direction: 'top', offset: [0, -12] })
  }
  if (routeCoordinates.length > 1) {
    trackerRouteLine = L.polyline(routeCoordinates, {
      color: '#2563eb',
      weight: 3.5,
      dashArray: historyRoute ? null : '4 6',
      interactive: !centerOnPoint,
    }).addTo(trackerMap)
  }
  syncTrackerHeightMarkers(trailEnabled ? history : [], heightLimit)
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
  if (!centerOnPoint && !trackerInitialFitComplete) {
    trackerInitialFitComplete = true
    const initialFitBounds = catOutsideHomeZone
      ? [coordinates, zoneCoordinates]
      : hasPoint && trackerUserMarker
        ? [coordinates, trackerUserMarker.getLatLng()]
        : null
    if (initialFitBounds) {
      trackerMap.fitBounds(initialFitBounds, {
        padding: [36, 36],
        maxZoom: 16,
        animate: false,
      })
    }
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
  const invalidateMapSize = () => {
    if (trackerMap !== mapInstance || !element.isConnected) return
    mapInstance.invalidateSize({ pan: false })
  }
  if (typeof ResizeObserver === 'function') {
    trackerMapResizeObserver = new ResizeObserver(invalidateMapSize)
    trackerMapResizeObserver.observe(element)
    if (element.parentElement) trackerMapResizeObserver.observe(element.parentElement)
  }
  window.requestAnimationFrame(() => {
    if (trackerMap !== mapInstance) return
    mapInstance.invalidateSize({ pan: false })
    if (centerOnPoint) mapInstance.setView(coordinates, 16, { animate: false })
  })
  for (const delay of [0, 100, 400]) {
    window.setTimeout(invalidateMapSize, delay)
  }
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

  const cleanupHorizontalScrollPersistence = installHorizontalScrollPersistence(root)
  const cleanupSwipeTabNavigation = installSwipeTabNavigation(root)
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
    cleanupHorizontalScrollPersistence()
    cleanupSwipeTabNavigation()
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
  state.adoptionFilter = 'Semua'
  state.adoptionQuery = ''
  state.cl = []
  state.clSearch = ''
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
  state.trackerZoneSelecting = false
  state.trackerAlertStates = {}
  state.trackerConditionStates = {}
  state.trackerPanelTab = 0
  state.trackerSheetMinimized = false
  state.trackerHistoryRange = 'today'
  state.trackerPairingCode = ''
  state.trackerPairingSecondaryInput = ''
  state.trackerPairingCatId = null
  state.trackerPairingCatName = ''
  state.trackerPairingStatus = null
  state.trackerPairingBusy = false
  state.trackerCriticalAlert = null
  state.trackerHeightLimit = 3
  state.trackerHeightAlertOn = true
  state.trackerFallAlertOn = true
  state.trackerEmergencyMode = false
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
    const resetTrackerViewport = () => {
      window.scrollTo(0, 0)
      const scrollContainer = document.querySelector('#sc')
      if (scrollContainer) scrollContainer.scrollTop = 0
    }
    window.addEventListener('tracker:reset-viewport', resetTrackerViewport)
    let activeUser = null
    let isReady = false
    let saveTimer
    let saveChain = Promise.resolve()
    let cleanup = () => {}
    let clinicTabReactRoot = null
    let clinicTabReactContainer = null

    const unmountClinicTab = () => {
      clinicTabReactRoot?.unmount()
      clinicTabReactRoot = null
      clinicTabReactContainer = null
    }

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
          trackerSafety: {
            heightOn: state.trackerHeightAlertOn !== false,
            heightLimit: Math.min(3, Number(state.trackerHeightLimit) || 3),
            fallOn: state.trackerFallAlertOn !== false,
          },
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
      const persistLocationPermission = (enabled) => {
        try {
          window.localStorage.setItem('kk-location-permission', enabled ? '1' : '0')
        } catch (error) {
          console.error('Preferensi izin lokasi tidak dapat disimpan di perangkat.', error)
        }
      }
      const updateClinicLocationPermission = (enabled) => {
        const nextValue = enabled ? 1 : 0
        const changed = Number(state.st?.[1]) !== nextValue
        state.st ||= [0, 1]
        state.st[1] = nextValue
        persistLocationPermission(Boolean(nextValue))
        if (changed) {
          saveState(state)
          if (isReady) window.R()
        }
      }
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
      let trackerPairingStatusInterval
      let trackerMonitorKey = ''
      let trackerStartedAt = 0
      let trackerRealtimeChannel
      let trackerRealtimeKey = ''
      let trackerHistoryKey = ''
      let trackerTransmitterWatchId
      let trackerTransmitterInterval
      let trackerDeviceCommandInterval
      let trackerTransmitterPoint
      let trackerTransmitterLastSentPoint
      let trackerTransmitterLastSentAt = 0
      let trackerTransmitterCatId = ''
      let trackerTransmitterUserId = ''
      let trackerTransmitterInFlight = false
      let trackerTransmitterGeneration = 0
      let trackerHistoryForceVersion = 0
      let trackerHistorySavedForceVersion = 0
      let trackerMotionHandler
      let trackerMotionCheckInterval
      let trackerImpactAt = 0
      let trackerLastAccelerationMagnitude
      let trackerLastMovingAt = 0
      let trackerHeightSince = {}
      let trackerWakeLock
      let trackerWakeLockVisibilityHandler
      let trackerAddressController
      let trackerAddressLastPoint
      let trackerAddressLastAt = 0
      const locationOptions = { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      const TRACKER_LOCATION_FRESHNESS_MS = 30000
      const locationPermissionGuide =
        'Izin lokasi ditolak. Aktifkan akses lokasi KucingKu di pengaturan browser/perangkat, lalu nyalakan kembali toggle "Izin lokasi" di Profil.'
      const raiseTrackerAlert = (type, message) => {
        state.trackerAlertStates ||= {}
        const lastAlertAt = state.trackerAlertStates[type]
        if (lastAlertAt && Date.now() - lastAlertAt < 60000) return
        state.trackerAlertStates[type] = Date.now()
        if (type.startsWith('high-altitude') || type.includes('fall')) {
          trackerHistoryForceVersion += 1
          if (state.trackerRole !== 'transmitter') {
            Promise.resolve().then(() => window.recordTrackerPointNow?.(true))
          }
        }
        state.trackerAlerts = [
          { id: crypto.randomUUID(), type, message, created_at: new Date().toISOString() },
          ...(state.trackerAlerts ?? []),
        ].slice(0, 100)
        if (type === 'critical-fall' || type === 'possible-fall') {
          state.trackerCriticalAlert = state.trackerAlerts[0]
        }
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
        const heightLimit = Math.min(3, Number(state.trackerHeightLimit) || 3)
        const safety = getTrackerSafetyStatus(point, state.zone, heightLimit)
        if (safety.hasSafeZone) {
          if (safety.outsideZone && !state.trackerConditionStates[zoneKey]) {
            raiseTrackerAlert(zoneKey, 'Kucing Keluar dari Radius Zona Aman!')
          }
          state.trackerConditionStates[zoneKey] = safety.outsideZone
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
        if (isSuddenGpsAltitudeDrop(previous, point, elapsed)) {
          if (state.trackerFallAlertOn !== false) {
            raiseTrackerAlert('critical-fall', 'DARURAT KRITIS • Kucing terdeteksi jatuh / perubahan ketinggian mendadak.')
          }
        }
        const heightKey = `${catKey}:high-altitude`
        const isStationary = Number(point.speed ?? 0) < 0.5
        if (
          state.trackerHeightAlertOn !== false &&
          point.altitude != null &&
          Number(point.altitude) > heightLimit &&
          isStationary
        ) {
          trackerHeightSince[heightKey] ||= Date.parse(point.created_at)
          if (Date.parse(point.created_at) - trackerHeightSince[heightKey] >= 30000) {
            raiseTrackerAlert('high-altitude', `${getSelectedTrackerCat()?.n || 'Kucing'} berada di tempat tinggi.`)
            trackerHeightSince[heightKey] = Date.parse(point.created_at)
          }
        } else {
          delete trackerHeightSince[heightKey]
        }
      }
      const evaluateTrackerSignal = () => {
        const lastPoint = state.trackedPosition
        const catKey = getSelectedTrackerCat()?.trackingId ?? 'cat'
        const signalKey = `${catKey}:signal-lost`
        const lastUpdateAt = lastPoint ? Date.parse(lastPoint.created_at) : trackerStartedAt
        if (trackerStartedAt && Date.now() - lastUpdateAt > 30000) {
          if (state.trackedPosition) {
            clearTrackerCurrentLocation()
            window.R()
          }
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
        const target = trackerUserMarker?.getLatLng() ?? trackerMarker?.getLatLng()
        if (!target) return
        trackerCameraMode = trackerUserMarker ? 'user' : 'cat'
        trackerMap.flyTo(target, 17, { duration: 0.6 })
      }
      window.centerTrackerMyLocation = () => {
        const point = state.trackerNavigationPosition || state.gpsPosition
        if (!validNavigationPoint(point)) {
          if (!navigator.geolocation) {
            window.toast('GPS tidak didukung perangkat ini.')
            return
          }
          trackerCameraMode = 'user'
          locationPermissionDenied = false
          state.gpsError = ''
          state.st[1] = 1
          window.R()
          window.toast('Izinkan akses lokasi untuk memusatkan peta ke posisi Anda.')
          return
        }
        if (trackerMap) {
          trackerCameraMode = 'user'
          trackerMap.flyTo(
            [Number(point.latitude), Number(point.longitude)],
            17,
            { duration: 0.6 },
          )
        }
      }
      window.centerTrackerMap = () => {
        if (!trackerMap) return
        const point = validNavigationPoint(state.trackedPosition)
          ? state.trackedPosition
          : trackerMarker?.getLatLng()
        if (!point) {
          window.toast('Lokasi GPS kucing belum tersedia.')
          return
        }
        trackerCameraMode = 'cat'
        trackerMap.flyTo(
          [
            Number(point.latitude ?? point.lat),
            Number(point.longitude ?? point.lng),
          ],
          17,
          { duration: 0.6 },
        )
      }
      const showLocationError = (error) => {
        if (error.code === 1) {
          state.gpsError = locationPermissionGuide
          locationPermissionDenied = true
          updateClinicLocationPermission(false)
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
        altitude_gps: row.altitude_gps == null ? null : Number(row.altitude_gps),
        speed: row.speed == null ? null : Number(row.speed),
        heading: row.heading == null ? null : Number(row.heading),
      })
      const clearTrackerCurrentLocation = (status = 'Menunggu Sinyal') => {
        state.trackedPosition = null
        state.lastLocationTimestamp = null
        state.trackerAddress = ''
        state.trackedHistory = []
        state.trackerReportHistory = []
        state.trackerStatus = status
        stopTrackerNavigation(false)
      }
      const acceptTrackerLocation = (row, catId) => {
        if (
          state.trackerRole !== 'transmitter' &&
          state.trackerPairingStatus &&
          state.trackerPairingStatus.is_connected === false
        ) {
          clearTrackerCurrentLocation()
          return
        }
        if (
          !row?.id ||
          row.cat_id !== catId ||
          !Number.isFinite(Date.parse(row.created_at)) ||
          !validNavigationPoint(row)
        ) return
        const point = normalizeTrackerLocation(row)
        const rowTimestamp = Date.parse(point.created_at)
        if (Date.now() - rowTimestamp > TRACKER_LOCATION_FRESHNESS_MS) {
          clearTrackerCurrentLocation()
          window.R()
          return
        }
        const existing = state.trackedHistory ?? []
        if (
          state.trackedPosition?.id === point.id ||
          existing.some((entry) => entry.id === point.id)
        ) return
        evaluateTrackedPoint(point)
        if (point.history_saved !== false) {
          state.trackedHistory = [point, ...existing]
            .sort((first, second) => Date.parse(second.created_at) - Date.parse(first.created_at))
            .slice(0, 100)
          state.trackerReportHistory = [point, ...(state.trackerReportHistory ?? [])]
            .filter((entry, index, history) => history.findIndex((item) => item.id === entry.id) === index)
            .sort((first, second) => Date.parse(second.created_at) - Date.parse(first.created_at))
            .slice(0, 1000)
        }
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
        window.clearInterval(trackerDeviceCommandInterval)
        trackerDeviceCommandInterval = undefined
        window.clearInterval(trackerMotionCheckInterval)
        trackerMotionCheckInterval = undefined
        if (trackerMotionHandler) {
          window.removeEventListener('devicemotion', trackerMotionHandler)
          trackerMotionHandler = undefined
        }
        trackerImpactAt = 0
        trackerLastAccelerationMagnitude = undefined
        trackerTransmitterPoint = undefined
        trackerTransmitterLastSentPoint = undefined
        trackerTransmitterLastSentAt = 0
        trackerTransmitterCatId = ''
        trackerTransmitterUserId = ''
        trackerTransmitterGeneration += 1
        trackerTransmitterInFlight = false
        trackerHistoryForceVersion = 0
        trackerHistorySavedForceVersion = 0
        releaseTrackerWakeLock()
        state.trackerTransmitting = false
        state.trackerTransmitError = ''
        state.trackerSatelliteStatus = 'Pemancar dihentikan'
      }
      const startTrackerMotionDetection = () => {
        if (!window.DeviceMotionEvent || trackerMotionHandler) return
        const listen = () => {
          trackerMotionHandler = (event) => {
            const acceleration = event.acceleration || event.accelerationIncludingGravity
            if (!acceleration) return
            const magnitude = Math.hypot(
              Number(acceleration.x) || 0,
              Number(acceleration.y) || 0,
              Number(acceleration.z) || 0,
            )
            const now = Date.now()
            if (Number.isFinite(trackerLastAccelerationMagnitude) &&
              Math.abs(magnitude - trackerLastAccelerationMagnitude) > 2.5) {
              trackerLastMovingAt = now
            }
            if (magnitude > 24) {
              trackerImpactAt = now
              trackerLastMovingAt = now
            }
            trackerLastAccelerationMagnitude = magnitude
            state.trackerMotionStatus = 'Sensor gerak aktif'
          }
          window.addEventListener('devicemotion', trackerMotionHandler)
          trackerMotionCheckInterval = window.setInterval(() => {
            if (
              trackerImpactAt &&
              state.trackerFallAlertOn !== false &&
              Date.now() - trackerImpactAt >= 30000 &&
              Date.now() - trackerLastMovingAt >= 25000
            ) {
              trackerImpactAt = 0
              raiseTrackerAlert(
                'critical-fall',
                `DARURAT KRITIS • ${state.trackerPairingCatName || getSelectedTrackerCat()?.n || 'Kucing'} terdeteksi jatuh / tidak bergerak.`,
              )
            }
          }, 3000)
        }
        if (typeof window.DeviceMotionEvent.requestPermission === 'function') {
          void window.DeviceMotionEvent.requestPermission()
            .then((permission) => {
              if (permission === 'granted' && state.trackerTransmitting) listen()
              else state.trackerMotionStatus = 'Izin sensor gerak belum diberikan'
            })
            .catch((error) => {
              console.warn('Izin sensor gerak tidak tersedia.', error)
              state.trackerMotionStatus = 'Sensor gerak tidak tersedia'
            })
        } else {
          listen()
        }
      }
      const triggerTrackerDeviceSignal = (command) => {
        if (navigator.vibrate) navigator.vibrate(command === 'alarm' ? [250, 120, 250, 120, 500] : [100, 100, 100])
        if (command === 'signal') {
          document.body.classList.add('tracker-signal-flash')
          window.setTimeout(() => document.body.classList.remove('tracker-signal-flash'), 5000)
        } else if (window.AudioContext) {
          try {
            const audio = new window.AudioContext()
            const oscillator = audio.createOscillator()
            const gain = audio.createGain()
            oscillator.connect(gain)
            gain.connect(audio.destination)
            oscillator.frequency.value = 880
            gain.gain.setValueAtTime(0.18, audio.currentTime)
            gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 1)
            oscillator.start()
            oscillator.stop(audio.currentTime + 1)
            oscillator.onended = () => void audio.close()
          } catch (error) {
            console.warn('Alarm perangkat tidak dapat diputar.', error)
          }
        }
      }
      const pollTrackerDeviceCommands = async () => {
        if (!state.trackerPairingCode || !state.trackerPairingCatId || !state.trackerTransmitting) return
        try {
          const commands = await consumeTrackerDeviceCommands(state.trackerPairingCode)
          commands.forEach(triggerTrackerDeviceSignal)
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Perintah perangkat gagal dimuat.'
          if (state.trackerTransmitError !== message) {
            state.trackerTransmitError = message
            showError(error)
            window.R()
          }
        }
      }
      const currentTransmitterCat = () =>
        state.trackerPairingCode && state.trackerPairingCatId
          ? {
              trackingId: state.trackerPairingCatId,
              n: state.trackerPairingCatName || 'Kucing',
            }
          : getSelectedTrackerCat()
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
          trackerMonitorInterval = window.setInterval(() => {
            evaluateTrackerSignal()
            if (state.trackerRole !== 'transmitter') {
              void getTrackerPairingStatus(activeUser.id, catId)
                .then((pairingStatus) => {
                  if (trackerMonitorKey !== key) return
                  state.trackerPairingStatus = pairingStatus
                  if (pairingStatus && !pairingStatus.is_connected) {
                    clearTrackerCurrentLocation()
                    window.R()
                  }
                })
                .catch(() => {})
            }
          }, 5000)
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
                const latestTimestamp = Date.parse(latest.created_at)
                if (Date.now() - latestTimestamp < TRACKER_LOCATION_FRESHNESS_MS) {
                  state.trackedPosition = latest
                  state.lastLocationTimestamp = latestTimestamp
                  void refreshTrackerAddress(latest)
                  state.trackerStatus = 'Online · Live GPS · Baru saja'
                } else {
                  clearTrackerCurrentLocation()
                }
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
        const cat = currentTransmitterCat()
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
          window.clearInterval(trackerPairingStatusInterval)
          trackerPairingStatusInterval = undefined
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
        if (
          trackerTransmitterLastSentAt &&
          !trackerPointNeedsSend(
            trackerTransmitterLastSentPoint,
            trackerTransmitterPoint,
            trackerTransmitterLastSentAt,
          )
        ) return
        const generation = trackerTransmitterGeneration
        const sourcePoint = { ...trackerTransmitterPoint }
        const forceHistoryVersion = trackerHistoryForceVersion
        const forceHistory = forceHistoryVersion > trackerHistorySavedForceVersion
        trackerTransmitterInFlight = true
        try {
          const batteryPercent = await readBatteryPercent()
          if (generation !== trackerTransmitterGeneration) return
          const point = {
            ...sourcePoint,
            batteryPercent,
          }
          const row = state.trackerPairingCode && state.trackerPairingCatId
            ? await insertPairedCatLocation(state.trackerPairingCode, point, forceHistory)
            : await insertCatLocation(trackerTransmitterUserId, trackerTransmitterCatId, point, forceHistory)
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
          trackerHistorySavedForceVersion = Math.max(
            trackerHistorySavedForceVersion,
            forceHistoryVersion,
          )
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
        if (state.trackerPairingCode && trackerDeviceCommandInterval === undefined) {
          void pollTrackerDeviceCommands()
          trackerDeviceCommandInterval = window.setInterval(() => {
            void pollTrackerDeviceCommands()
          }, 3000)
        }
        const generation = trackerTransmitterGeneration
        trackerWakeLockVisibilityHandler = resumeTrackerWakeLock
        document.addEventListener('visibilitychange', trackerWakeLockVisibilityHandler)
        startTrackerMotionDetection()
        void requestTrackerWakeLock()
        window.R()
        try {
          trackerTransmitterWatchId = navigator.geolocation.watchPosition(
            (position) => {
              if (!state.trackerTransmitting || generation !== trackerTransmitterGeneration) return
              const relativeAltitude = Number(state.trackerDemoAltitude ?? 0.8)
              let gpsAltitude = null
              if (Number.isFinite(position.coords.altitude)) {
                gpsAltitude = position.coords.altitude
              }
              trackerTransmitterPoint = {
                latitude: position.coords.latitude,
                longitude: position.coords.longitude,
                accuracy: position.coords.accuracy,
                altitude: relativeAltitude,
                altitudeGps: gpsAltitude,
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
                  if (trackerPointNeedsSend(
                    trackerTransmitterLastSentPoint,
                    trackerTransmitterPoint,
                    trackerTransmitterLastSentAt,
                  )) {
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
        if (document.visibilityState !== 'visible') return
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
      window.clin = () => '<div id="clinic-map-tab-root"></div>'
      window.communitySetTab = (index) => {
        if (!Number.isInteger(index) || index < 0 || index > 2) return
        if (!Array.isArray(state.sub)) state.sub = [0, 0, 0]
        state.sub[1] = index
        window.R()
      }
      let communityActivitySeenAt = 0
      const getCommunityActivityEntries = () => {
        if (!activeUser) return []
        const postIndexes = new Map(
          (Array.isArray(state.fp) ? state.fp : [])
            .map((post, index) => ({ post, index }))
            .filter(({ post }) => post && typeof post === 'object' && post.__rowId)
            .map(({ post, index }) => [post.__rowId, index]),
        )
        return (Array.isArray(state.interactions) ? state.interactions : [])
          .filter((interaction) => {
            const type = interaction.type ?? interaction.kind
            return (
              (type === 'like' || type === 'comment') &&
              interaction.active !== false &&
              interaction.userId !== activeUser.id
            )
          })
          .map((interaction) => ({
            interaction,
            postIndex: postIndexes.get(interaction.postId),
          }))
          .filter(({ postIndex }) => {
            if (postIndex === undefined) return false
            const post = state.fp[postIndex]
            return Boolean(post.me) || post.authorId === activeUser.id
          })
          .sort((first, second) => {
            const firstTime = Date.parse(first.interaction.createdAt) || 0
            const secondTime = Date.parse(second.interaction.createdAt) || 0
            return secondTime - firstTime
          })
      }
      const hasUnreadCommunityActivity = () =>
        getCommunityActivityEntries().some(({ interaction }) => {
          const createdAt = Date.parse(interaction.createdAt)
          return Number.isFinite(createdAt) && createdAt > communityActivitySeenAt
        })
      window.openCommunityCreateMenu = () => {
        window.open_(
            `<section class="community-create-menu">
              <header class="community-create-header"><h2>Buat sesuatu</h2><button type="button" class="community-create-close" onclick="cl_()">Tutup</button></header>
              <button type="button" class="community-create-action" onclick="newPost()">
                <span class="community-create-action-main"><span class="community-create-icon"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"></rect><circle cx="9" cy="10" r="1.5"></circle><path d="m20 15-4-4-8 8M18 3v5M15.5 5.5h5"></path></svg></span><span class="community-create-copy"><strong>Postingan Baru</strong><span>Bagikan foto atau cerita tentang kucingmu</span></span></span>
                <svg class="community-create-chevron" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 18 6-6-6-6"></path></svg>
              </button>
              <button type="button" class="community-create-action" onclick="newStory()">
                <span class="community-create-action-main"><span class="community-create-icon"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h2l1.2-1.5h4.6L15.5 6h2A2.5 2.5 0 0 1 20 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5z"></path><circle cx="12" cy="13" r="3.5"></circle></svg></span><span class="community-create-copy"><strong>Story Baru</strong><span>Momen singkat yang hilang dalam 24 jam</span></span></span>
                <svg class="community-create-chevron" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 18 6-6-6-6"></path></svg>
              </button>
            </section>`,
        )
      }
      const originalAddCat = window.addCat
      if (typeof originalAddCat === 'function') {
        window.addCat = (...args) => {
          originalAddCat(...args)
          const sheet = document.querySelector('#sh .bd')
          const title = sheet?.firstElementChild
          const saveButton = sheet?.lastElementChild
          if (
            !sheet?.querySelector('.up') ||
            !(title instanceof HTMLHeadingElement) ||
            !(saveButton instanceof HTMLButtonElement) ||
            !saveButton.classList.contains('btn') ||
            !saveButton.classList.contains('w')
          ) return
          const header = document.createElement('header')
          header.className = 'cat-editor-header'
          const closeButton = document.createElement('button')
          closeButton.type = 'button'
          closeButton.className = 'cat-editor-close'
          closeButton.textContent = 'Tutup'
          closeButton.setAttribute('aria-label', 'Tutup form kucing')
          closeButton.addEventListener('click', () => window.cl_())
          header.append(title, closeButton)
          const form = document.createElement('div')
          form.className = 'cat-editor-scroll'
          const modal = document.createElement('div')
          modal.className = 'cat-editor-modal'
          Array.from(sheet.childNodes).forEach((node) => {
            if (node !== title) form.append(node)
          })
          modal.append(header, form)
          sheet.replaceChildren(modal)
        }
      }
      window.com = () => {
        const selected = Math.min(2, Math.max(0, Number(state.sub?.[1]) || 0))
        const panels = [window.feed, window.adopt, window.clin]
        const labels = ['Feed', 'Adopsi', 'Klinik']
        const tabs = labels
          .map(
            (label, index) =>
              `<button type="button" class="chip ${selected === index ? 'on' : ''}" role="tab" aria-selected="${selected === index}" onclick="communitySetTab(${index})">${label}</button>`,
          )
          .join('')
        const panel = typeof panels[selected] === 'function'
          ? panels[selected]()
          : '<div class="empty">Konten komunitas belum tersedia.</div>'
        const headerAction = selected === 0
          ? '<button type="button" class="community-create-button" onclick="openCommunityCreateMenu()" aria-label="Buat postingan atau story"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke-width="2"></path></svg></button>'
          : '<span class="community-header-spacer" aria-hidden="true"></span>'
        const activityAction = selected === 0
          ? `<button type="button" class="community-activity-button" onclick="openCommunityActivity()" aria-label="Aktivitas dan postingan disukai"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z" stroke-width="2"></path></svg>${hasUnreadCommunityActivity() ? '<span class="community-activity-dot" aria-label="Aktivitas baru"></span>' : ''}</button>`
          : '<span class="community-header-spacer" aria-hidden="true"></span>'
        return `<main class="community-screen app-page" aria-label="Komunitas"><header class="community-header page-header">${headerAction}<h1>Komunitas</h1>${activityAction}</header><div class="seg community-tabs" role="tablist" aria-label="Bagian komunitas">${tabs}</div><div class="community-panel" role="tabpanel">${panel}</div></main>`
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
        if (!state.trackerPairingCatId) {
          state.trackerPairingCode = ''
          state.trackerPairingStatus = null
        }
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
        if (state.trackerPanelTab === 3) void window.refreshTrackerPairingStatus()
        window.R()
      }
      window.startTrackerTransmitter = () => {
        const cat = currentTransmitterCat()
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
          if (!currentTransmitterCat()) {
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
        const cat = currentTransmitterCat()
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
      window.startTrackerZoneMapSelection = () => {
        state.trackerZoneSettingsOpen = true
        state.trackerZoneSelecting = true
        state.zone.on = 1
        saveState(state)
        window.R()
        window.toast('Ketuk titik pada peta untuk menetapkan rumah atau Zona Aman.')
      }
      window.setTrackerHomeZone = (radius) => {
        const selectedRadius = Number(radius)
        if (!Number.isFinite(selectedRadius) || selectedRadius < 50 || selectedRadius > 500) return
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
      window.activateTrackerEmergency = () => {
        state.trackerEmergencyMode = true
        window.R()
        if (state.trackerRole === 'monitor') window.startTrackerNavigation()
      }
      window.connectTrackerPairingFromSecondary = () => {
        return window.connectTrackerPairing(state.trackerPairingSecondaryInput)
      }
      window.setTrackerPairingInput = (input) => {
        const value = String(input.value ?? '').replace(/\D/g, '').slice(0, 6)
        input.value = value
        state.trackerPairingSecondaryInput = value
      }
      window.copyTrackerPairingCode = async () => {
        if (!/^\d{6}$/.test(state.trackerPairingCode || '')) {
          window.toast('Buat kode pairing di HP 1 terlebih dahulu.')
          return
        }
        try {
          if (!navigator.clipboard?.writeText) throw new Error('Clipboard tidak tersedia di browser ini.')
          await navigator.clipboard.writeText(state.trackerPairingCode)
          window.toast('Kode pairing disalin.')
        } catch (error) {
          showError(error)
        }
      }
      window.sendTrackerDeviceCommand = async (command) => {
        const cat = getSelectedTrackerCat()
        if (!activeUser || !cat?.trackingId) {
          window.toast('Pilih profil kucing yang terhubung terlebih dahulu.')
          return
        }
        try {
          await sendTrackerDeviceCommand(activeUser.id, cat.trackingId, command)
          window.toast(command === 'alarm' ? 'Alarm dikirim ke HP 2.' : 'Sinyal dikirim ke HP 2.')
        } catch (error) {
          showError(error)
        }
      }
      window.setTrackerDemoValue = (kind, rawValue) => {
        const value = Number(rawValue)
        if (!Number.isFinite(value)) return
        if (kind === 'altitude') {
          state.trackerDemoAltitude = value
          const label = document.querySelector('.tracker-demo-altitude')
          if (label) label.textContent = `${value.toFixed(1)} m`
          if (trackerTransmitterPoint) {
            trackerTransmitterPoint = { ...trackerTransmitterPoint, altitude: value }
            if (state.trackerTransmitting) void sendTrackerTransmitterPoint()
          }
        } else if (kind === 'motion') {
          state.trackerDemoMotion = Math.round(value)
          const label = document.querySelector('.tracker-demo-motion')
          if (label) label.textContent = `${Math.round(value)}%`
        }
      }
      window.setTrackerPanelTab = (tab) => {
        if (![0, 1, 2, 3].includes(Number(tab))) return
        const wasMinimized = Boolean(state.trackerSheetMinimized)
        state.trackerPanelTab = Number(tab)
        state.trackerSheetMinimized = false
        state.trackerShowTrail = state.trackerPanelTab === 1
        if (state.trackerPanelTab === 3) {
          void window.refreshTrackerPairingStatus()
          if (trackerPairingStatusInterval === undefined) {
            trackerPairingStatusInterval = window.setInterval(
              () => void window.refreshTrackerPairingStatus(),
              5000,
            )
          }
        } else {
          window.clearInterval(trackerPairingStatusInterval)
          trackerPairingStatusInterval = undefined
        }
        window.R()
        if (wasMinimized) window.dispatchEvent(new Event('tracker:reset-viewport'))
      }
      window.toggleTrackerSheet = () => {
        state.trackerSheetMinimized = !state.trackerSheetMinimized
        window.R()
        window.dispatchEvent(new Event('tracker:reset-viewport'))
      }
      window.setTrackerHistoryRange = (range) => {
        if (!['today', 'yesterday', 'week'].includes(range)) return
        state.trackerHistoryRange = range
        state.trackerShowTrail = true
        window.R()
      }
      window.refreshTrackerPairingStatus = async () => {
        const cat = getSelectedTrackerCat()
        if (!activeUser || !cat?.trackingId) return
        try {
          state.trackerPairingStatus = await getTrackerPairingStatus(activeUser.id, cat.trackingId)
          if (
            state.trackerRole !== 'transmitter' &&
            state.trackerPairingStatus &&
            !state.trackerPairingStatus.is_connected
          ) {
            clearTrackerCurrentLocation()
          }
          window.R()
        } catch (error) {
          showError(error)
        }
      }
      window.createTrackerPairing = async () => {
        const cat = getSelectedTrackerCat()
        if (!activeUser || !cat?.trackingId) {
          window.toast('Tambahkan profil kucing sebelum memasangkan perangkat.')
          return
        }
        state.trackerPairingBusy = true
        window.R()
        try {
          const pairing = await createTrackerPairing(activeUser.id, cat.trackingId)
          state.trackerPairingCode = pairing.pairing_code
          state.trackerPairingStatus = {
            is_connected: false,
            expires_at: pairing.expires_at,
            last_sync_at: null,
          }
          window.R()
        } catch (error) {
          showError(error)
        } finally {
          state.trackerPairingBusy = false
          window.R()
        }
      }
      window.connectTrackerPairing = async (submittedCode) => {
        const code = submittedCode?.trim()
        if (!/^\d{6}$/.test(code || '')) {
          window.toast('Masukkan kode pairing yang terdiri dari 6 angka.')
          return
        }
        if (!activeUser) {
          window.toast('Masuk terlebih dahulu untuk memasangkan perangkat.')
          return
        }
        state.trackerPairingBusy = true
        window.R()
        try {
          const pairing = await claimTrackerPairing(activeUser.id, code)
          state.trackerPairingCode = code
          state.trackerPairingSecondaryInput = ''
          state.trackerPairingCatId = pairing.cat_id
          state.trackerPairingCatName = pairing.cat_name
          window.localStorage.setItem('kk-tracker-pairing', JSON.stringify({
            code,
            catId: pairing.cat_id,
            catName: pairing.cat_name,
            userId: activeUser.id,
          }))
          state.trackerPairingStatus = { is_connected: true, last_sync_at: null }
          window.toast(`Perangkat terhubung ke ${pairing.cat_name}.`)
          startTrackerTransmitter({
            trackingId: pairing.cat_id,
            n: pairing.cat_name,
          })
        } catch (error) {
          showError(error)
        } finally {
          state.trackerPairingBusy = false
          window.R()
        }
      }
      window.disconnectTrackerPairing = async () => {
        const cat = getSelectedTrackerCat()
        if (!activeUser || !cat?.trackingId) {
          window.toast('Pilih profil kucing yang akan diputus.')
          return
        }
        try {
          await disconnectTrackerPairing(activeUser.id, cat.trackingId)
          state.trackerPairingCode = ''
          state.trackerPairingStatus = null
          clearTrackerCurrentLocation()
          window.toast('Perangkat berhasil diputus.')
          window.R()
        } catch (error) {
          showError(error)
        }
      }
      window.releasePairedTracker = () => {
        if (state.trackerTransmitting) stopTrackerTransmitter()
        state.trackerPairingCode = ''
        state.trackerPairingCatId = null
        state.trackerPairingCatName = ''
        window.localStorage.removeItem('kk-tracker-pairing')
        state.trackerRole = 'monitor'
        window.toast('Pairing perangkat ini dihapus.')
        window.R()
      }
      window.setTrackerSafety = (key, enabled) => {
        if (key === 'zone') {
          state.zone.on = enabled ? 1 : 0
          if (enabled && !validNavigationPoint(state.zone.center)) {
            window.setTrackerHomeZone(state.zone.r || 100)
          }
        } else if (key === 'height') {
          state.trackerHeightAlertOn = Boolean(enabled)
        } else if (key === 'fall') {
          state.trackerFallAlertOn = Boolean(enabled)
        }
        saveState(state)
        window.R()
      }
      window.setTrackerZoneRadius = (radius) => {
        const nextRadius = Math.min(500, Math.max(50, Number(radius) || 100))
        state.zone.r = nextRadius
        if (trackerZoneCircle) trackerZoneCircle.setRadius(nextRadius)
        updateTrackerZoneLabel(state.zone.center, nextRadius)
        const label = document.querySelector('.tracker-zone-value')
        if (label) label.textContent = `${nextRadius} m`
        saveState(state)
        saveState(state)
      }
      window.setTrackerHeightLimit = (height) => {
        const nextHeight = Math.min(3, Math.max(1.5, Number(height) || 3))
        state.trackerHeightLimit = nextHeight
        const label = document.querySelector('.tracker-height-value')
        if (label) label.textContent = `${nextHeight.toFixed(1)} m`
        saveState(state)
      }
      window.simulateTrackerAlert = (type) => {
        const catName = getSelectedTrackerCat()?.n || state.trackerPairingCatName || 'Ucup'
        if (type === 'height') {
          raiseTrackerAlert('high-altitude-demo', `${catName} berada di ketinggian +3,5 m.`)
          return
        }
        raiseTrackerAlert('critical-fall', `DARURAT KRITIS • ${catName} Terdeteksi Jatuh / Tidak Bergerak.`)
      }
      window.markTrackerSafe = () => {
        const currentAlertId = state.trackerCriticalAlert?.id
        if (currentAlertId) window.dismissTrackerAlert(currentAlertId)
        state.trackerCriticalAlert = null
        window.toast('Status kucing ditandai sudah dicek dan aman.')
        window.R()
      }
      window.dismissTrackerAlert = (alertId) => {
        state.trackerAlerts = (state.trackerAlerts ?? []).filter((alert) => alert.id !== alertId)
        if (state.trackerCriticalAlert?.id === alertId) state.trackerCriticalAlert = null
        window.R()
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
        const previousPoint = todayPoints.length > 1 ? todayPoints[todayPoints.length - 2] : null
        const movement = summarizeTrackerMovement(point, previousPoint)
        const activity = movement.activity
        const speedLabel = movement.speedMetersPerSecond === null
          ? movement.movementUncertain
            ? `Belum pasti · akurasi GPS ±${Math.round(movement.uncertaintyMeters)} m`
            : 'Belum tersedia'
          : `${movement.speedMetersPerSecond.toFixed(1)} m/s${movement.speedEstimated ? ' · perkiraan' : ''}`
        const directionLabel = movement.direction ?? 'Belum tersedia'
        const altitudeLabel = formatSimulatedAltitude(point)
        const accuracyLabel = point?.accuracy == null || !Number.isFinite(Number(point.accuracy))
          ? 'Belum tersedia'
          : `±${Math.round(Number(point.accuracy))} m`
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
          ${zoneWarning ? `<div class="tracker-zone-warning" role="alert">${escapeHtml(zoneWarning)}</div>` : ''}
          <div class="tracker-monitor-summary">
            <div class="tracker-monitor-status ${isOnline ? 'is-online' : ''}" role="status">
              <span class="tracker-status-dot"></span><b>${signalLabel}</b>
              ${updatedText ? `<time>${escapeHtml(updatedText)}</time>` : ''}
            </div>
            <div class="tracker-monitor-address" title="${escapeHtml(latestLocation)}">${escapeHtml(latestLocation)}</div>
          </div>
          <div class="tracker-monitor-stats">
            <div><b>${escapeHtml(userDistanceLabel)}</b><span>Jarak Anda</span></div>
            <div><b>${escapeHtml(battery)}</b><span>Baterai</span></div>
            <div><b>${escapeHtml(activity)}</b><span>Aktivitas</span></div>
            <div><b>${escapeHtml(dailyDistanceLabel)}</b><span>Jelajah</span></div>
          </div>
          <div class="tracker-motion-details" aria-label="Detail gerakan dan GPS">
            <div><span>Kecepatan</span><b>${escapeHtml(speedLabel)}</b></div>
            <div><span>Arah</span><b>${escapeHtml(directionLabel)}</b></div>
            <div><span>Ketinggian</span><b>${escapeHtml(altitudeLabel)}</b></div>
            <div><span>Akurasi GPS</span><b>${escapeHtml(accuracyLabel)}</b></div>
          </div>
          <p class="tracker-motion-note">Ketinggian sementara memakai simulasi pada HP 2. Ubah nilai di panel perangkat HP 2; elevasi GPS asli tetap disimpan terpisah.</p>
          <div class="tracker-map-actions tracker-map-actions-three">
            <button type="button" class="btn tracker-primary-action" ${(point && state.trackerRole === 'monitor') || navigationActive ? '' : 'disabled'} onclick="${navigationActive ? 'stopTrackerNavigation()' : 'startTrackerNavigation()'}">${navigationActive ? 'Hentikan Rute' : 'Rute ke Kucing'}</button>
            <button type="button" class="btn o tracker-primary-action" onclick="centerTrackerMap()">Pusatkan</button>
            <button type="button" class="btn o tracker-primary-action" ${point ? '' : 'disabled'} onclick="shareTrackerLocation()">Bagikan</button>
          </div>
          ${state.trackerTransmitError ? `<p class="tracker-transmitter-error" role="alert">${escapeHtml(state.trackerTransmitError)}</p>` : ''}
        </section>`
      }
      window.track = () => {
        if (state.sub[2] !== 0) state.sub[2] = 0
        const cat = getSelectedTrackerCat()
        const trackerCats = state.cats ?? []
        const trackerCatSwitcher = trackerCats.length > 1
          ? `<label class="tracker-cat-switcher"><span>Pilih kucing</span><select onchange="selectTrackerCat(this.value)">${trackerCats.map((item) => `<option value="${escapeHtml(item.trackingId)}" ${item.trackingId === cat?.trackingId ? 'selected' : ''}>${escapeHtml(item.n || 'Kucing')}</option>`).join('')}</select></label>`
          : ''
        const isTransmitter = state.trackerRole === 'transmitter'
        const catName = cat?.n || state.trackerPairingCatName || 'Kucing'
        const point = state.trackedPosition
        const userPoint = state.gpsPosition
        const distance = validNavigationPoint(point) && validNavigationPoint(userPoint)
          ? Math.round(distanceMeters(point, userPoint))
          : null
        let compassDirection = ''
        if (validNavigationPoint(point) && validNavigationPoint(state.trackerNavigationPosition)) {
          const toRadians = (degrees) => degrees * Math.PI / 180
          const fromLatitude = toRadians(Number(state.trackerNavigationPosition.latitude))
          const toLatitude = toRadians(Number(point.latitude))
          const longitudeDelta = toRadians(
            Number(point.longitude) - Number(state.trackerNavigationPosition.longitude),
          )
          const bearing = (Math.atan2(
            Math.sin(longitudeDelta) * Math.cos(toLatitude),
            Math.cos(fromLatitude) * Math.sin(toLatitude) -
              Math.sin(fromLatitude) * Math.cos(toLatitude) * Math.cos(longitudeDelta),
          ) * 180 / Math.PI + 360) % 360
          compassDirection = ['Utara', 'Timur Laut', 'Timur', 'Tenggara', 'Selatan', 'Barat Daya', 'Barat', 'Barat Laut'][
            Math.round(bearing / 45) % 8
          ]
        }
        const battery = point?.battery_percent == null ? '—' : `${Math.round(Number(point.battery_percent))}%`
        const accuracy = Number(point?.accuracy)
        const signal = !Number.isFinite(accuracy)
          ? 'Menunggu'
          : accuracy <= 20 ? 'Kuat' : accuracy <= 50 ? 'Sedang' : 'Lemah'
        const altitude = Number(point?.altitude)
        const altitudeText = Number.isFinite(altitude) ? `${altitude.toFixed(1)} m` : '—'
        const heightLimit = Math.min(3, Number(state.trackerHeightLimit) || 3)
        const safety = getTrackerSafetyStatus(point, state.zone, heightLimit)
        const zoneDistance = safety.zoneDistance
        const outsideZone = safety.outsideZone
        const activeAlert = state.trackerCriticalAlert
        const activeWarning = safety.aboveHeightLimit
          ? (state.trackerAlerts ?? []).find((alert) =>
              String(alert.type ?? '').startsWith('high-altitude') &&
              Date.now() - Date.parse(alert.created_at) < 30 * 60 * 1000,
            )
          : null
        const isOnline = point && Date.now() - Date.parse(point.created_at) < 30000
        const now = new Date(state.now ?? Date.now())
        const range = state.trackerHistoryRange || 'today'
        const rangeStart = new Date(now)
        rangeStart.setHours(0, 0, 0, 0)
        if (range === 'yesterday') rangeStart.setDate(rangeStart.getDate() - 1)
        if (range === 'week') rangeStart.setDate(rangeStart.getDate() - 6)
        const rangeEnd = new Date(now)
        if (range === 'yesterday') {
          rangeEnd.setTime(rangeStart.getTime())
          rangeEnd.setHours(23, 59, 59, 999)
        }
        const history = [...new Map(
          [...(state.trackerReportHistory ?? []), ...(state.trackedHistory ?? [])]
            .filter((entry) => {
              const time = Date.parse(entry.created_at)
              return Number.isFinite(time) && time >= rangeStart.getTime() && time <= rangeEnd.getTime()
            })
            .map((entry) => [entry.id, entry]),
        ).values()].sort((first, second) => Date.parse(first.created_at) - Date.parse(second.created_at))
        let historyDistance = 0
        let activeSeconds = 0
        for (let index = 1; index < history.length; index += 1) {
          const previous = history[index - 1]
          const current = history[index]
          const elapsed = (Date.parse(current.created_at) - Date.parse(previous.created_at)) / 1000
          const segment = distanceMeters(previous, current)
          if (elapsed > 0 && elapsed <= 1800) {
            historyDistance += segment
            if (segment / elapsed >= 0.3 || Number(current.speed ?? 0) >= 0.5) activeSeconds += elapsed
          }
        }
        const maxAltitude = history.reduce((max, entry) =>
          Number.isFinite(Number(entry.altitude)) ? Math.max(max, Number(entry.altitude)) : max, 0)
        const formatDistance = (meters) => meters >= 1000
          ? `${(meters / 1000).toFixed(1)} km`
          : `${Math.round(meters)} m`
        const formatActive = (seconds) => {
          const minutes = Math.round(seconds / 60)
          return minutes >= 60 ? `${Math.floor(minutes / 60)}j ${minutes % 60}m` : `${minutes}m`
        }
        const tabs = ['Ringkasan', 'Riwayat', 'Keamanan', 'Perangkat']
        const tabButtons = tabs.map((label, index) =>
          `<button type="button" role="tab" id="tracker-tab-${index}" aria-selected="${state.trackerPanelTab === index}" aria-controls="tracker-panel" class="${state.trackerPanelTab === index ? 'is-active' : ''}" onclick="setTrackerPanelTab(${index})">${label}</button>`,
        ).join('')
        const emergency = activeAlert || outsideZone
        const statusNeedsAttention = Boolean(emergency || activeWarning || safety.aboveHeightLimit)
        const statusDistance = validNavigationPoint(point) && validNavigationPoint(userPoint)
          ? `${distanceMeters(point, userPoint).toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} m`
          : ''
        const statusText = statusNeedsAttention
          ? `${catName} • ${activeAlert ? 'Peringatan kritis aktif' : 'Perlu perhatian'}${statusDistance ? ` (${statusDistance})` : ''}`
          : `${catName} • ${isOnline
              ? safety.isSafe
                ? 'Aman di Rumah'
                : !safety.hasSafeZone
                  ? 'Atur Zona Rumah'
                  : !safety.hasAltitude
                    ? 'Menunggu Ketinggian'
                    : 'Menunggu Kondisi Aman'
              : 'Menunggu sinyal GPS'}`
        const statusClass = statusNeedsAttention
          ? 'is-danger'
          : isOnline && safety.isSafe
            ? 'is-safe'
            : 'is-waiting'
        const alertDetails = activeAlert
          ? cleanTrackerMessage(activeAlert.message)
          : activeWarning
            ? cleanTrackerMessage(activeWarning.message)
            : outsideZone
              ? `${catName} keluar dari Zona Rumah.`
              : safety.aboveHeightLimit
              ? `Ketinggian ${altitudeText} melebihi ${heightLimit.toFixed(1)} m. Notifikasi muncul jika kucing diam selama 30 detik.`
              : ''
        const alertActions = statusNeedsAttention
          ? `<div class="tracker-alert-actions" role="alert"><div>${trackerIcon(activeAlert ? 'siren' : 'alert', 'tracker-icon-red')}<b>${escapeHtml(alertDetails)}</b></div><button type="button" class="btn o" onclick="shareTrackerLocation()">Bagikan Lokasi GPS Live</button>${activeAlert ? '<button type="button" class="btn o" onclick="markTrackerSafe()">Tandai Sudah Dicek / Aman</button>' : ''}</div>`
          : ''
        const safetyCardWarning = statusNeedsAttention || !safety.isSafe
        const ringkasan = `<div class="tracker-panel-content tracker-summary-panel">
          <div class="tracker-metric-grid">
            <article><div class="tracker-metric-top"><span>Jarak dari HP ini</span>${trackerIcon('navigation', 'tracker-icon-blue')}</div><strong>${distance === null ? '—' : formatDistance(distance)}</strong><small>${distance === null ? 'Nyalakan izin lokasi' : 'Perkiraan GPS'}</small></article>
            <article><div class="tracker-metric-top"><span>Ketinggian simulasi</span>${trackerIcon('building', 'tracker-icon-slate')}</div><strong>${altitudeText}</strong><small>${Number.isFinite(altitude) && altitude > heightLimit ? 'Di atas batas aman' : 'Dari simulasi HP 2'}</small></article>
            <article><div class="tracker-metric-top"><span>Baterai kalung</span>${trackerIcon('battery', 'tracker-icon-green')}</div><strong>${battery}</strong><small>Data sensor terbaru</small></article>
            <article><div class="tracker-metric-top"><span>Sinyal GPS</span>${trackerIcon('signal', 'tracker-icon-blue')}</div><strong>${signal}</strong><small>${Number.isFinite(accuracy) ? `Akurasi ±${Math.round(accuracy)} m` : 'Belum ada data'}</small></article>
          </div>
          <div class="tracker-normal-card ${emergency ? 'is-danger' : safetyCardWarning ? 'is-warning' : ''}" role="status">${trackerIcon(emergency ? 'siren' : safetyCardWarning ? 'alert' : 'shield', emergency ? 'tracker-icon-red' : safetyCardWarning ? 'tracker-icon-amber' : 'tracker-icon-green')}${emergency ? 'Perlu perhatian • Periksa lokasi kucing' : activeWarning ? 'Peringatan ketinggian aktif • Periksa kondisi kucing' : safety.aboveHeightLimit ? `Tidak aman • Ketinggian di atas ${heightLimit.toFixed(1)} m; notifikasi jika kucing diam 30 detik` : safety.isSafe ? `Aman • di dalam radius rumah dan ketinggian ≤ ${heightLimit.toFixed(1)} m` : !safety.hasSafeZone ? 'Status aman belum tersedia • Atur Zona Rumah' : !safety.hasAltitude ? 'Status aman belum tersedia • Menunggu ketinggian' : 'Status aman belum terpenuhi • Periksa lokasi dan ketinggian'}</div><p class="tracker-history-hint">Status Aman hanya aktif di dalam radius rumah dan pada ketinggian ≤ ${heightLimit.toFixed(1)} m. Peringatan ketinggian dikirim jika kucing diam di atas batas selama 30 detik.</p>
          ${alertActions}
          ${state.trackerEmergencyMode ? `<div class="tracker-emergency-tools"><p>${escapeHtml(cleanTrackerMessage(state.trackerNavigationMessage || 'Mode Kucing Hilang aktif. Ikuti arah ke titik terakhir kucing.'))}</p><b>${escapeHtml(compassDirection ? `Arah ${compassDirection} · ${state.trackerNavigationDistanceMeters == null ? 'jarak dihitung dari GPS' : formatDistance(state.trackerNavigationDistanceMeters)}` : state.trackerNavigationDistanceMeters == null ? 'Arah lokasi terakhir' : formatDistance(state.trackerNavigationDistanceMeters))}</b><button type="button" class="btn o" onclick="shareTrackerLocation()">Bagikan lokasi GPS Live</button><button type="button" class="btn o" onclick="stopTrackerNavigation();S.trackerEmergencyMode=false;R()">Akhiri Mode Darurat</button></div>` : ''}
          <button type="button" class="tracker-emergency-button" onclick="activateTrackerEmergency()">${trackerIcon('siren')}<span>${state.trackerEmergencyMode ? 'Mode Darurat Aktif' : 'Aktifkan Mode Darurat'}</span></button>
        </div>`
        const periodButtons = [
          ['today', 'Hari Ini'],
          ['yesterday', 'Kemarin'],
          ['week', '7 Hari'],
        ].map(([key, label]) =>
          `<button type="button" class="${range === key ? 'is-active' : ''}" aria-pressed="${range === key}" onclick="setTrackerHistoryRange('${key}')">${label}</button>`,
        ).join('')
        const timeline = [...history].reverse().slice(0, 40).map((entry) => {
          const date = new Date(entry.created_at)
          const height = Number(entry.altitude)
          const high = Number.isFinite(height) && height > heightLimit
          const time = date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
          return `<li class="${high ? 'is-high' : ''}"><time>${time}</time><div><b>${high ? 'Tempat Tinggi' : 'Titik singgah'}</b><span>${Number.isFinite(height) ? `${height.toFixed(1)} m${high ? ' • Tinggi' : ''}` : 'Ketinggian belum tersedia'}</span></div></li>`
        }).join('')
        const riwayat = `<div class="tracker-panel-content">
          <div class="tracker-filter-tabs" role="group" aria-label="Rentang riwayat">${periodButtons}</div>
          <div class="tracker-history-stats"><article><b>${formatDistance(historyDistance)}</b><span>Total Jarak</span></article><article><b>${formatActive(activeSeconds)}</b><span>Durasi Aktif</span></article><article><b>${maxAltitude ? `${maxAltitude.toFixed(1)} m` : '—'}</b><span>Maks Tinggi</span></article></div>
          <p class="tracker-history-hint">Jejak rute dan titik tinggi ditampilkan di peta selama tab Riwayat terbuka.</p>
          <div class="tracker-history-recording"><span>Diperbarui otomatis setiap 30 menit atau perpindahan ≥ 100 m</span><button type="button" onclick="recordTrackerPointNow()">${trackerIcon('pin')}<span>Catat Titik Sekarang</span></button></div>
          <ol class="tracker-timeline">${timeline || '<li class="tracker-timeline-empty">Belum ada riwayat pada rentang ini.</li>'}</ol>
        </div>`
        const keamanan = `<div class="tracker-panel-content tracker-security-panel">
          <article class="tracker-setting-card"><div class="tracker-setting-heading"><div><b>Batas Zona Aman</b><p>Peringatkan saat kucing keluar dari area rumah.</p></div><label class="tracker-toggle"><input type="checkbox" ${state.zone?.on ? 'checked' : ''} onchange="setTrackerSafety('zone',this.checked)"><span></span><i class="sr-only">Aktifkan batas zona aman</i></label></div>
            <label class="tracker-range-label">Radius <b class="tracker-zone-value">${Number(state.zone?.r || 100)} m</b></label><input type="range" min="50" max="500" step="10" value="${Number(state.zone?.r || 100)}" oninput="setTrackerZoneRadius(this.value)"><small>50 m – 500 m</small>
            <div class="tracker-zone-location-actions">
              <button type="button" class="btn o" onclick="setTrackerHomeZone(${Number(state.zone?.r || 100)})">Gunakan Lokasi HP Ini</button>
              <button type="button" class="btn o" onclick="startTrackerZoneMapSelection()">Pilih Titik di Peta</button>
            </div>
            ${validNavigationPoint(state.zone?.center) ? `<small>Lokasi rumah saat ini: ${Number(state.zone.center.latitude).toFixed(5)}, ${Number(state.zone.center.longitude).toFixed(5)}</small>` : '<small>Lokasi rumah belum ditentukan.</small>'}
          </article>
          <article class="tracker-setting-card"><div class="tracker-setting-heading"><div><b>Peringatan Ketinggian</b><p>Kirim peringatan jika kucing diam di tempat tinggi (&gt; batas selama 30 detik).</p></div><label class="tracker-toggle"><input type="checkbox" ${state.trackerHeightAlertOn !== false ? 'checked' : ''} onchange="setTrackerSafety('height',this.checked)"><span></span><i class="sr-only">Aktifkan peringatan ketinggian</i></label></div>
            <label class="tracker-range-label">Batas Tinggi <b class="tracker-height-value">${Math.min(3, Number(state.trackerHeightLimit) || 3).toFixed(1)} m</b></label><input type="range" min="1.5" max="3" step="0.5" value="${Math.min(3, Number(state.trackerHeightLimit) || 3)}" oninput="setTrackerHeightLimit(this.value)"><small>1,5 m – 3,0 m</small>
          </article>
          <article class="tracker-setting-card"><div class="tracker-setting-heading"><div><b>Deteksi Jatuh &amp; Darurat Kritis</b><p>Deteksi benturan atau perubahan ketinggian mendadak.</p></div><label class="tracker-toggle"><input type="checkbox" ${state.trackerFallAlertOn !== false ? 'checked' : ''} onchange="setTrackerSafety('fall',this.checked)"><span></span><i class="sr-only">Aktifkan deteksi jatuh dan darurat</i></label></div></article>
          <div class="tracker-simulation"><b>Uji peringatan</b><p>Simulasi hanya untuk demonstrasi, bukan data sensor nyata.</p><button type="button" class="btn o" onclick="simulateTrackerAlert('height')">Simulasi Peringatan Ketinggian</button><button type="button" class="btn o" onclick="simulateTrackerAlert('critical')">Simulasi Peringatan Kritis</button></div>
        </div>`
        const pairingConnected = Boolean(state.trackerPairingStatus?.is_connected)
        const pairingExpiry = state.trackerPairingStatus?.expires_at
          ? new Date(state.trackerPairingStatus.expires_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
          : ''
        const deviceTab = state.trackerPairingCode && state.trackerPairingCatId
          ? `<div class="tracker-panel-content">
              <article class="tracker-device-card"><div class="tracker-device-heading"><div><b>${state.trackerTransmitting ? 'Mode Kalung Aktif' : 'Perangkat Terhubung'}</b><span>${state.trackerTransmitting ? 'HP ini sedang mengirim GPS' : 'HP ini siap mengirim GPS'} untuk ${escapeHtml(state.trackerPairingCatName || 'kucing')}</span></div><span class="tracker-connected-badge">${state.trackerTransmitting ? 'Live' : 'Siap'}</span></div>
                <div class="tracker-device-grid"><div><span>Baterai</span><b>${state.trackerBatteryPercent == null ? '—' : `${state.trackerBatteryPercent}%`}</b></div><div><span>Sinyal GPS</span><b>${escapeHtml(state.trackerSatelliteStatus || 'Mencari…')}</b></div><div><span>Ketinggian simulasi</span><b>${Number.isFinite(altitude) ? `Simulasi ${altitude.toFixed(1)} m` : `Simulasi ${Number(state.trackerDemoAltitude ?? 0.8).toFixed(1)} m`}</b></div><div><span>Sensor gerak</span><b>${escapeHtml(state.trackerMotionStatus || (state.trackerTransmitting ? 'Aktif' : 'Menunggu'))}</b></div></div>
                <button type="button" class="btn tracker-device-action ${state.trackerTransmitting ? 'is-stop' : ''}" onclick="toggleTrackerTransmitter()">${state.trackerTransmitting ? 'Hentikan Pemantauan' : 'Jadikan HP Ini Sebagai Kalung'}</button>
                <label class="tracker-range-label">Simulasi ketinggian <b class="tracker-demo-altitude">${Number(state.trackerDemoAltitude ?? 0.8).toFixed(1)} m</b></label><input type="range" min="0" max="10" step="0.1" value="${Number(state.trackerDemoAltitude ?? 0.8)}" oninput="setTrackerDemoValue('altitude',this.value)"><label class="tracker-range-label">Simulasi guncangan <b class="tracker-demo-motion">${Number(state.trackerDemoMotion ?? 0)}%</b></label><input type="range" min="0" max="100" step="1" value="${Number(state.trackerDemoMotion ?? 0)}" oninput="setTrackerDemoValue('motion',this.value)">
                <button type="button" class="btn o" onclick="releasePairedTracker()">Lepas perangkat ini</button>
                ${state.trackerTransmitError ? `<p class="tracker-transmitter-error" role="alert">${escapeHtml(state.trackerTransmitError)}</p>` : ''}
              </article>
            </div>`
          : pairingConnected
            ? `<div class="tracker-panel-content"><article class="tracker-device-card"><div class="tracker-device-heading"><div><b>Kalung GPS / HP 2 • Terhubung</b><span>${escapeHtml(catName)}</span></div><span class="tracker-connected-badge">Terhubung</span></div>
              <div class="tracker-device-grid"><div><span>Baterai</span><b>${battery}</b></div><div><span>Sinyal GPS</span><b>${signal}</b></div><div><span>Ketinggian simulasi HP 2</span><b>${altitudeText}</b></div><div><span>Sensor Gerak</span><b>${isOnline ? 'Aktif' : 'Menunggu'}</b></div></div>
              <small>Sinkron terakhir: ${state.trackerPairingStatus?.last_sync_at ? new Date(state.trackerPairingStatus.last_sync_at).toLocaleString('id-ID') : 'Menunggu lokasi GPS'}</small>
              <div class="tracker-device-actions"><button type="button" class="btn o" onclick="sendTrackerDeviceCommand('alarm')">${trackerIcon('volume')}<span>Bunyikan Buzzer / Alarm HP 2</span></button><button type="button" class="btn o" onclick="sendTrackerDeviceCommand('signal')">${trackerIcon('sun')}<span>Nyalakan Sinyal / LED</span></button></div>
              <button type="button" class="btn o" onclick="disconnectTrackerPairing()">Putuskan Perangkat</button>
            </article></div>`
            : `<div class="tracker-panel-content tracker-pairing-layout">
                <article class="tracker-setting-card"><b>HP 1 • Pemantau</b><p>Buat kode di HP ini, lalu masukkan kode tersebut di HP 2. Status akan berubah otomatis setelah HP 2 tersambung.</p>${state.trackerPairingCode && !state.trackerPairingCatId ? `<div class="tracker-pairing-waiting" role="status"><span>Kode untuk HP 2</span><b>${escapeHtml(state.trackerPairingCode)}</b><small>Menunggu HP 2 tersambung${pairingExpiry ? ` · berlaku sampai ${pairingExpiry}` : ''}</small><button type="button" class="btn o" onclick="copyTrackerPairingCode()">Salin Kode</button><small>Kode berlaku 10 menit dan hanya bisa digunakan sekali. Membuat kode baru akan membatalkan kode ini.</small></div>` : ''}<button type="button" class="btn tracker-device-action" ${state.trackerPairingBusy || !cat ? 'disabled' : ''} onclick="createTrackerPairing()">${state.trackerPairingCode && !state.trackerPairingCatId ? 'Buat Kode Baru' : 'Buat Kode Pairing untuk HP 2'}</button></article>
                <article class="tracker-setting-card"><b>HP 2 • Kalung</b><p>Masukkan kode enam digit yang tampil di HP 1. Izin lokasi harus aktif untuk mengirim GPS.</p><label for="tracker-pairing-input-secondary">Kode Pairing 6-Digit</label><input id="tracker-pairing-input-secondary" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="Masukkan kode" value="${escapeHtml(state.trackerPairingSecondaryInput || '')}" oninput="setTrackerPairingInput(this)"><button type="button" class="btn o" ${state.trackerPairingBusy ? 'disabled' : ''} onclick="connectTrackerPairingFromSecondary()">Hubungkan HP Ini</button></article>
              </div>`
        const tabsContent = [ringkasan, riwayat, keamanan, deviceTab]
        const tabContent = tabsContent[Number(state.trackerPanelTab) || 0]
        const distancePill = `<div class="tracker-distance-pill" aria-label="Jarak lokasi">
          <span><b>${distance === null ? '—' : formatDistance(distance)}</b> dari HP Pemantau</span>
          <span><b>${zoneDistance === null ? '—' : formatDistance(zoneDistance)}</b> dari Rumah</span>
        </div>`
        const transmitterCoordinates = validNavigationPoint(trackerTransmitterPoint)
          ? `${trackerTransmitterPoint.latitude.toFixed(5)}, ${trackerTransmitterPoint.longitude.toFixed(5)}`
          : ''
        const sheetMinimized = Boolean(state.trackerSheetMinimized)
        return `<main class="tracker-page app-page${sheetMinimized ? ' is-sheet-minimized' : ''}">
          <div class="tracker-map-wrap">
            ${window.mapv()}
            <div class="tracker-status-pill ${statusClass}" role="status"><span class="tracker-status-indicator"></span><b>${escapeHtml(statusText)}</b><span class="tracker-status-battery" aria-label="Baterai ${escapeHtml(battery)}">${trackerIcon('battery', 'tracker-icon-green')}<small>${escapeHtml(battery)}</small></span></div>
          </div>
          ${distancePill}
          <section class="tracker-bottom-sheet" aria-label="Informasi pelacakan" ${sheetMinimized ? 'inert aria-hidden="true"' : ''}>
            <button type="button" class="tracker-sheet-handle" aria-label="${sheetMinimized ? 'Tampilkan panel Lacak' : 'Sembunyikan panel Lacak'}" aria-controls="tracker-sheet-content" aria-expanded="${!sheetMinimized}" onclick="toggleTrackerSheet()"><span class="tracker-sheet-grip" aria-hidden="true"></span></button>
            ${sheetMinimized ? '' : `<div id="tracker-sheet-content" class="tracker-sheet-content">
              ${trackerCatSwitcher}
              <div class="tracker-tabs" role="tablist" aria-label="Informasi Lacak">${tabButtons}</div>
              <div id="tracker-panel" role="tabpanel" aria-labelledby="tracker-tab-${Number(state.trackerPanelTab) || 0}">${tabContent}</div>
            </div>`}
          </section>
          ${sheetMinimized ? '<button type="button" class="tracker-sheet-dock" aria-label="Tampilkan panel Lacak" onclick="toggleTrackerSheet()"><span class="tracker-sheet-grip" aria-hidden="true"></span></button>' : ''}
          ${isTransmitter ? `<div class="tracker-transmitter-live" role="status"><span>Mode Kalung ${state.trackerTransmitting ? 'aktif' : 'dijeda'}</span><span>${escapeHtml(transmitterCoordinates || 'Menunggu GPS')}</span></div>` : ''}
        </main>`
      }
      window.recordTrackerPointNow = async (quiet = false) => {
        const cat = getSelectedTrackerCat()
        const currentPoint = state.trackedPosition
        if (!activeUser) {
          if (!quiet) window.toast('Masuk untuk mencatat titik lokasi.')
          return
        }
        if (!validNavigationPoint(currentPoint) || !cat?.trackingId) {
          if (!quiet) window.toast('Lokasi GPS kucing belum tersedia untuk dicatat.')
          return
        }
        try {
          const point = {
            ...currentPoint,
            batteryPercent: currentPoint.battery_percent ?? state.trackerBatteryPercent,
          }
          const row = state.trackerRole === 'transmitter' &&
            state.trackerPairingCode &&
            state.trackerPairingCatId
            ? await insertPairedCatLocation(state.trackerPairingCode, point, true)
            : await insertCatLocation(activeUser.id, cat.trackingId, point, true)
          acceptTrackerLocation(row, cat.trackingId)
          if (!quiet) window.toast('Titik riwayat berhasil dicatat.')
        } catch (error) {
          showError(error)
        }
      }
      window.setSafeZoneCenterFromMap = (latitude, longitude) => {
        const nextLatitude = Number(latitude)
        const nextLongitude = Number(longitude)
        if (
          !Number.isFinite(nextLatitude) ||
          nextLatitude < -90 ||
          nextLatitude > 90 ||
          !Number.isFinite(nextLongitude) ||
          nextLongitude < -180 ||
          nextLongitude > 180
        ) {
          window.toast('Titik peta tidak valid. Coba pilih lokasi lain.')
          return
        }
        state.zone.center = {
          latitude: nextLatitude,
          longitude: nextLongitude,
        }
        state.zone.on = 1
        state.gpsDistance = 0
        state.trackerZoneSettingsOpen = false
        state.trackerZoneSelecting = false
        saveState(state)
        window.R()
        window.toast('Pusat zona aman diperbarui dari peta.')
      }
      window.dismissTrackerAlert = (alertId) => {
        state.trackerAlerts = (state.trackerAlerts ?? []).filter((alert) => alert.id !== alertId)
        if (state.trackerCriticalAlert?.id === alertId) state.trackerCriticalAlert = null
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
              `<div class="li"><div class="ic y">!</div><div><h3>${escapeHtml(alert.message)}</h3><div class="m">${new Date(alert.created_at).toLocaleString('id-ID')}</div></div></div>`,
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
      const hasCommunityModalOpen = () =>
        Boolean(document.querySelector('#sh .bd .community-create-menu, #sh .bd .community-compose'))
      const hasCatEditorModalOpen = () =>
        Boolean(document.querySelector('#sh .bd .cat-editor-modal'))
      const handleModalNavigation = (event) => {
        const navItem = event.target instanceof Element
          ? event.target.closest('#nv > *')
          : null
        if (navItem && (hasCommunityModalOpen() || hasCatEditorModalOpen())) window.cl_()
      }
      document.addEventListener('click', handleModalNavigation, true)
      window.__kkCleanupSocial = () => {
        window.clearInterval(dmPollTimer)
        window.clearTimeout(storyTimer)
        window.removeEventListener('hashchange', navigateFeedPostFromHash)
        stopTrackerTransmitter()
        stopTrackerNavigation(false)
        window.clearInterval(trackerHistoryInterval)
        trackerHistoryInterval = undefined
        window.clearInterval(trackerMonitorInterval)
        trackerMonitorInterval = undefined
        window.clearInterval(trackerNowInterval)
        trackerNowInterval = undefined
        window.clearInterval(trackerPairingStatusInterval)
        trackerPairingStatusInterval = undefined
        stopTrackerRealtime()
        document.body.classList.remove('tracker-signal-flash')
        trackerAddressController?.abort()
        trackerAddressController = undefined
        removeTrackerMap()
        unmountClinicTab()

        stopLocationWatch()

        document.removeEventListener('visibilitychange', handleLocationVisibility)
        document.removeEventListener('click', handleModalNavigation, true)

        stopCommunityCamera()
        socialRoot.remove()
      }

      const originalAuth = window.auth
      const originalRender = window.R
      const originalHome = window.home
      const originalMoney = window.money
      const originalHealth = window.health
      const originalChart = window.chart
      const originalProfile = window.prof
      let lastRenderedTab = Number(state.tab) || 0

      const onboardingRing = (value, id, label = value) => {
        const circumference = 2 * Math.PI * 23
        const progress = (Number(value) / 100) * circumference
        return `<svg class="ob-onboarding-ring" viewBox="0 0 60 60" role="img" aria-label="Progress ${label} persen">
          <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4c8dff"/><stop offset="1" stop-color="#ffc93c"/></linearGradient></defs>
          <circle cx="30" cy="30" r="23" fill="none" stroke="#e8eefb" stroke-width="6"/>
          <circle cx="30" cy="30" r="23" fill="none" stroke="url(#${id})" stroke-width="6" stroke-linecap="round" stroke-dasharray="${progress} ${circumference - progress}" transform="rotate(-90 30 30)"/>
          <text x="30" y="34" text-anchor="middle">${label}${label === value ? '%' : ''}</text>
        </svg>`
      }

      window.obv = (slide) => {
        if (slide === 0) {
          return `<div class="card ob-onboarding-card ob-onboarding-meal" style="left:0;top:10px;width:270px;--r:-3deg">
            <div class="r">
              <div class="ic ob-onboarding-icon" style="background:rgba(245,158,11,.12);color:#f59e0b" aria-hidden="true">
                <svg viewBox="0 0 24 24"><path d="M3 12h18a8 8 0 0 1-8 8h-2a8 8 0 0 1-8-8Zm5-4c0-1.5 1-1.5 1-3m4 3c0-1.5 1-1.5 1-3" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/></svg>
              </div>
              <div class="ob-onboarding-copy"><h3>Beri makan malam</h3><div class="m">19:30</div></div>
              <span class="pill g">Selesai</span>
            </div>
          </div>
          <div class="card ob-onboarding-card ob-onboarding-tasks" style="right:0;top:110px;width:230px;--r:3deg;animation-delay:.2s,1s">
            <div class="r">${onboardingRing(75, 'obRing75')}<div><h3>3 dari 4 tugas</h3><div class="m">Hari ini</div></div></div>
          </div>
          <div class="card ob-onboarding-card ob-onboarding-grooming" style="left:14px;top:215px;width:260px;--r:-2deg;animation-delay:.4s,1s">
            <div class="r">
              <div class="ic ob-onboarding-icon" style="background:rgba(139,92,246,.12);color:#8b5cf6" aria-hidden="true">
                <svg viewBox="0 0 24 24"><path d="m12 2 1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8L12 2Zm7 13 .9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z" fill="currentColor"/></svg>
              </div>
              <div class="ob-onboarding-copy"><h3>Sisir bulu</h3><div class="m">17:00</div></div>
              <span class="pill y">Berikutnya</span>
            </div>
          </div>`
          + `<span class="ob-onboarding-ornament ob-onboarding-coin" aria-hidden="true">
            <svg viewBox="0 0 40 40"><defs><linearGradient id="obCoinGold" x1="0" x2="1" y1="0" y2="1"><stop stop-color="#fff0a6"/><stop offset=".48" stop-color="#ffc93c"/><stop offset="1" stop-color="#e58a12"/></linearGradient></defs><circle cx="20" cy="20" r="18" fill="url(#obCoinGold)"/><circle cx="20" cy="20" r="14" fill="none" stroke="#fff2b7" stroke-width="1.5"/><path d="M13.5 22.5c0-2.4 2-4.1 4.1-4.1 1 0 1.8.5 2.4 1.2.6-.7 1.4-1.2 2.4-1.2 2.1 0 4.1 1.7 4.1 4.1 0 3-3.1 5.2-6.5 7.3-3.4-2.1-6.5-4.3-6.5-7.3ZM14 15.8c1.3 0 2.2-1.4 2.2-2.8S15.3 10 14 10s-2.2 1.4-2.2 2.8 1 3 2.2 3Zm12 0c1.3 0 2.2-1.4 2.2-2.8S27.3 10 26 10s-2.2 1.4-2.2 2.8 1 3 2.2 3Zm-6-2c1.4 0 2.5-1.5 2.5-3.1S21.4 7.5 20 7.5s-2.5 1.6-2.5 3.2 1.1 3.1 2.5 3.1Z" fill="#fff9df"/></svg>
          </span>
          <span class="ob-onboarding-ornament ob-onboarding-bell" aria-hidden="true">
            <svg viewBox="0 0 32 32"><defs><linearGradient id="obBellGold" x1="0" x2="1" y1="0" y2="1"><stop stop-color="#fff0a6"/><stop offset=".5" stop-color="#ffc93c"/><stop offset="1" stop-color="#df7c0b"/></linearGradient></defs><path d="M16 4a7 7 0 0 0-7 7v4.2c0 1.8-.7 3.3-2 4.6-.7.7-.2 1.9.8 1.9h16.4c1 0 1.5-1.2.8-1.9-1.3-1.3-2-2.8-2-4.6V11a7 7 0 0 0-7-7Z" fill="url(#obBellGold)"/><path d="M13 25a3.1 3.1 0 0 0 6 0" fill="none" stroke="#a85d05" stroke-linecap="round" stroke-width="2"/><path d="M16 7v2" stroke="#fff4c4" stroke-linecap="round" stroke-width="1.5"/></svg>
          </span>`
        }

        if (slide === 1) {
          const mapBlocks = [
            { x: 18, y: 18, w: 76, h: 48 },
            { x: 116, y: 16, w: 76, h: 36 },
            { x: 250, y: 20, w: 70, h: 54 },
            { x: 22, y: 158, w: 80, h: 50 },
            { x: 238, y: 158, w: 82, h: 48 },
            { x: 118, y: 178, w: 88, h: 34 },
          ].map(({ x, y, w, h }) => `<g class="ob-onboarding-building">
            <path d="M${x} ${y + h}h${w}v8H${x}z" fill="#9bb8e8"/>
            <path d="M${x + w} ${y}l8-6v${h}l-8 6z" fill="#a9c5ef"/>
            <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="9" fill="#c3d6f5"/>
            <path d="M${x + 8} ${y + 8}h${Math.max(12, w - 24)}" stroke="#e8f1ff" stroke-linecap="round" stroke-width="2"/>
          </g>`).join('')

          return `<div class="card ob-onboarding-card ob-onboarding-map" style="left:8px;top:0;width:290px;padding:10px">
            <svg class="ob-onboarding-map-svg" viewBox="0 0 340 230" role="img" aria-label="Peta simulasi lokasi kucing di zona aman">
              <rect width="340" height="230" rx="18" fill="#dbe8ff"/>
              ${mapBlocks}
              <g fill="none" stroke="#fff" stroke-linecap="round" stroke-width="16">
                <path d="M-8 104C72 92 130 112 202 96s104-24 154-8"/>
                <path d="M112-10c18 52 13 92 31 132s35 72 40 118"/>
                <path d="M279-8c-22 44-27 79-8 116s30 68 18 130"/>
              </g>
              <circle cx="184" cy="110" r="70" fill="rgba(43,196,138,.12)" stroke="#2bc48a" stroke-dasharray="7 7" stroke-width="2"/>
              <path d="M76 155C108 150 123 126 148 125s35 18 50-8 34-32 58-26" fill="none" stroke="#2563eb" stroke-dasharray="7 7" stroke-linecap="round" stroke-width="4"/>
              <g class="ob-onboarding-map-pulse"><circle cx="184" cy="110" r="27" fill="rgba(76,141,255,.16)" stroke="#4c8dff" stroke-width="2"/></g>
              <g class="ob-onboarding-map-pin">
                <path d="M184 77c-17 0-30 13-30 30 0 21 30 48 30 48s30-27 30-48c0-17-13-30-30-30Z" fill="#2563eb" stroke="#fff" stroke-width="4"/>
                <circle cx="184" cy="107" r="8" fill="#fff"/>
              </g>
              <text x="28" y="38" fill="#5a6b8c" font-size="11" font-weight="700">RUMAH</text>
              <text x="253" y="142" fill="#2563eb" font-size="10" font-weight="700">UCUP</text>
            </svg>
          </div>
          <div class="card ob-onboarding-card ob-onboarding-safe" style="right:0;top:250px;--r:3deg;animation-delay:.3s,1s">
            <div class="r"><span class="pill g">Zona aman</span><span class="m">1 mnt lalu</span></div>
          </div>`
        }

        const bars = [
          { x: 24, h: 58, value: '3.6', fill: 'url(#obBarBlue)', top: '#9cc2ff', side: '#1e40af' },
          { x: 68, h: 72, value: '3.8', fill: 'url(#obBarBlue)', top: '#9cc2ff', side: '#1e40af' },
          { x: 112, h: 82, value: '3.9', fill: 'url(#obBarBlue)', top: '#9cc2ff', side: '#1e40af' },
          { x: 156, h: 94, value: '4.0', fill: 'url(#obBarBlue)', top: '#9cc2ff', side: '#1e40af' },
          { x: 200, h: 105, value: '4.1', fill: 'url(#obBarBlue)', top: '#9cc2ff', side: '#1e40af' },
          { x: 244, h: 116, value: '4.2', fill: 'url(#obBarGold)', top: '#ffe99e', side: '#d99212' },
        ]
        const barSvg = bars.map(({ x, h, value, fill, top, side }) => {
          const y = 148 - h
          return `<g class="ob-onboarding-bar">
            <polygon points="${x},${y} ${x + 8},${y - 6} ${x + 36},${y - 6} ${x + 28},${y}" fill="${top}"/>
            <polygon points="${x + 28},${y} ${x + 36},${y - 6} ${x + 36},${y + h - 6} ${x + 28},${y + h}" fill="${side}"/>
            <rect x="${x}" y="${y}" width="28" height="${h}" rx="2" fill="${fill}"/>
            <text x="${x + 18}" y="171" text-anchor="middle">${value}</text>
          </g>`
        }).join('')

        return `<div class="card ob-onboarding-card ob-onboarding-chart" style="left:0;top:0;width:290px;--r:-2deg">
          <svg class="ob-onboarding-bars" viewBox="0 0 320 184" role="img" aria-label="Grafik berat badan Ucup dari 3.6 hingga 4.2 kilogram">
            <defs>
              <linearGradient id="obBarBlue" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#4c8dff"/><stop offset="1" stop-color="#2563eb"/></linearGradient>
              <linearGradient id="obBarGold" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#ffd75e"/><stop offset="1" stop-color="#ffb82e"/></linearGradient>
            </defs>
            <path d="M14 148H304" stroke="#dbe5f6" stroke-width="1.5"/>
            ${barSvg}
          </svg>
        </div>
        <div class="card ob-onboarding-card ob-onboarding-health" style="right:0;top:200px;--r:3deg;animation-delay:.3s,1s">
          <div class="r">${onboardingRing(92, 'obRing92', '92')}<div><h3>Kondisi baik</h3><div class="m">Skor kesehatan</div></div></div>
        </div>`
      }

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
        const authOverlay = document.querySelector('#au')
        const submitButton = authOverlay?.querySelector('.btn.w')
        if (submitButton) {
          const separator = document.createElement('div')
          separator.className = 'auth-google-divider'
          separator.textContent = 'atau'
          const googleButton = document.createElement('button')
          googleButton.type = 'button'
          googleButton.className = 'auth-google-button'
          googleButton.innerHTML = `${googleLogoSvg}<span>${mode ? 'Daftar dengan Google' : 'Masuk dengan Google'}</span>`
          googleButton.addEventListener('click', () => window.googleAuth())
          const errorMessage = document.createElement('p')
          errorMessage.className = 'auth-google-error'
          errorMessage.setAttribute('role', 'alert')
          submitButton.insertAdjacentElement('afterend', separator)
          separator.insertAdjacentElement('afterend', googleButton)
          googleButton.insertAdjacentElement('afterend', errorMessage)
        }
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
          updateClinicLocationPermission(false)
          window.R()
          window.toast(state.gpsError)
          return
        }
        locationPermissionDenied = false
        state.gpsError = ''
        if (!enabling) {
          stopTrackerNavigation(false)
          stopLocationWatch()
          state.gpsPosition = null
          state.gpsDistance = 0
        }
        updateClinicLocationPermission(enabling)
        if (enabling) {
          try {
            navigator.geolocation.getCurrentPosition(
              updateLocation,
              showLocationError,
              { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
            )
          } catch (error) {
            console.error('Permintaan lokasi perangkat tidak dapat dimulai.', error)
            showLocationError({ code: 2 })
          }
        } else if (!isReady) {
          window.R()
        }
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

      window.googleAuth = async () => {
        const button = document.querySelector('#au .auth-google-button')
        const errorMessage = document.querySelector('#au .auth-google-error')
        if (!button || button.disabled) return
        const label = button.querySelector('span')
        const defaultLabel = label?.textContent ?? 'Masuk dengan Google'
        button.disabled = true
        button.setAttribute('aria-busy', 'true')
        if (label) label.textContent = 'Menghubungkan ke Google…'
        if (errorMessage) errorMessage.textContent = ''
        try {
          await signInWithGoogle()
        } catch (error) {
          if (errorMessage) {
            errorMessage.textContent = error instanceof Error
              ? error.message
              : 'Tidak dapat memulai autentikasi Google. Coba lagi.'
          }
          button.disabled = false
          button.removeAttribute('aria-busy')
          if (label) label.textContent = defaultLabel
        }
      }

      window.R = (...args) => {
        if (!Array.isArray(state.fp)) state.fp = []
        if (!Array.isArray(state.stories)) state.stories = []
        if (!Array.isArray(state.ad)) state.ad = []
        if (!Array.isArray(state.sub)) state.sub = [0, 0, 0]
        const leavingCommunity = lastRenderedTab === 3 && state.tab !== 3
        const leavingCare = lastRenderedTab === 1 && state.tab !== 1
        if (
          (leavingCommunity && hasCommunityModalOpen()) ||
          (leavingCare && hasCatEditorModalOpen())
        ) {
          window.cl_()
        }
        state.fp.forEach((post) => {
          if (post && typeof post === 'object' && !post.__rowId) post.__rowId = crypto.randomUUID()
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
        const trackerPageWasOpen = Boolean(document.querySelector('.tracker-page'))
        const previousTrackerMap = document.querySelector('#tracker-live-map')
        const previousTrackerPanel = document.querySelector('#tracker-panel')
        const trackerPanelScrollTop = previousTrackerPanel?.scrollTop ?? 0
        const focusedTrackerInputId = [
          'tracker-pairing-input-secondary',
        ].includes(document.activeElement?.id)
          ? document.activeElement.id
          : ''
        const focusedTrackerInput = focusedTrackerInputId
          ? document.activeElement
          : null
        const trackerInputSelection = focusedTrackerInput
          ? {
              start: focusedTrackerInput.selectionStart,
              end: focusedTrackerInput.selectionEnd,
            }
          : null
        const previousClinicTabRoot = document.querySelector('#clinic-map-tab-root')
        const previousTrackerDetails = document.querySelector('.tracker-details')
        const trackerDetailsOpen = previousTrackerDetails?.open ?? false
        captureHorizontalScrollPositions(root.parentElement ?? root)
        const result = originalRender(...args)
        restoreHorizontalScrollPositions(root.parentElement ?? root)
        lastRenderedTab = Number(state.tab) || 0
        syncBottomNavigation()
        if (!trackerPageWasOpen && document.querySelector('.tracker-page')) {
          window.dispatchEvent(new Event('tracker:reset-viewport'))
        }
        const renderedTrackerMap = document.querySelector('#tracker-live-map')
        const renderedTrackerPanel = document.querySelector('#tracker-panel')
        const renderedClinicTabRoot = document.querySelector('#clinic-map-tab-root')
        const renderedTrackerDetails = document.querySelector('.tracker-details')
        if (previousTrackerPanel && renderedTrackerPanel) {
          renderedTrackerPanel.scrollTop = trackerPanelScrollTop
        }
        if (focusedTrackerInputId) {
          const restoredInput = document.getElementById(focusedTrackerInputId)
          if (restoredInput) {
            restoredInput.focus({ preventScroll: true })
            if (
              trackerInputSelection &&
              trackerInputSelection.start !== null &&
              trackerInputSelection.end !== null
            ) {
              restoredInput.setSelectionRange(
                trackerInputSelection.start,
                trackerInputSelection.end,
              )
            }
          }
        }
        if (renderedTrackerDetails && trackerDetailsOpen) renderedTrackerDetails.open = true
        if (previousTrackerMap && renderedTrackerMap && previousTrackerMap !== renderedTrackerMap) {
          renderedTrackerMap.replaceWith(previousTrackerMap)
        }
        if (
          previousClinicTabRoot &&
          renderedClinicTabRoot &&
          previousClinicTabRoot !== renderedClinicTabRoot
        ) {
          renderedClinicTabRoot.replaceWith(previousClinicTabRoot)
        }
        const currentClinicTabRoot = document.querySelector('#clinic-map-tab-root')
        if (currentClinicTabRoot) {
          if (clinicTabReactContainer !== currentClinicTabRoot) {
            unmountClinicTab()
            clinicTabReactContainer = currentClinicTabRoot
            clinicTabReactRoot = createRoot(currentClinicTabRoot)
            clinicTabReactRoot.render(
              <KlinikMapTab onPermissionChange={updateClinicLocationPermission} />,
            )
          }
        } else {
          unmountClinicTab()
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
              ? state.trackedPosition
              : state.trackedPosition
          const historyStart = new Date(state.now ?? Date.now())
          historyStart.setHours(0, 0, 0, 0)
          if (state.trackerPanelTab === 1 && state.trackerHistoryRange === 'yesterday') historyStart.setDate(historyStart.getDate() - 1)
          if (state.trackerPanelTab === 1 && state.trackerHistoryRange === 'week') historyStart.setDate(historyStart.getDate() - 6)
          const historyEnd = new Date(state.now ?? Date.now())
          if (state.trackerPanelTab === 1 && state.trackerHistoryRange === 'yesterday') {
            historyEnd.setTime(historyStart.getTime())
            historyEnd.setHours(23, 59, 59, 999)
          }
          const trackerTrailHistory = (
            state.trackedPosition &&
            state.trackerPairingStatus?.is_connected !== false
              ? (state.trackerReportHistory ?? state.trackedHistory ?? [])
              : []
          ).filter((point) => {
              const timestamp = Date.parse(point.created_at)
              return Number.isFinite(timestamp) &&
                timestamp >= historyStart.getTime() &&
                timestamp <= historyEnd.getTime() &&
                Date.now() - timestamp < TRACKER_LOCATION_FRESHNESS_MS
            })
          syncTrackerMap(
            trackerPoint,
            getSelectedTrackerCat()?.photo,
            state.zone?.center,
            state.tab === 2 ? Number(state.zone?.r) || 100 : Number(state.zone?.r) || 150,
            state.tab === 2 &&
              state.trackerRole !== 'transmitter' &&
              state.trackerZoneSelecting,
            state.tab === 2 && state.trackerRole !== 'transmitter' ? trackerTrailHistory : [],
            state.trackerNavigationPosition,
            state.trackerNavigationRoute,
            state.trackerNavigationFallback,
            state.trackerNavigationActive && state.tab === 2,
            state.tab === 0,
            trackerFallbackPoint,
            state.tab === 2 && state.trackerRole !== 'transmitter',
            state.tab === 2 &&
              state.trackerRole !== 'transmitter' &&
              state.trackerZoneSettingsOpen,
            Boolean(state.zone?.on && validNavigationPoint(state.zone?.center)),
            state.gpsPosition,
            state.tab === 2 && state.trackerRole !== 'transmitter',
            state.tab === 2 && state.trackerRole !== 'transmitter',
            getSelectedTrackerCat()?.n || state.trackerPairingCatName || 'Kucing',
            Math.min(3, Number(state.trackerHeightLimit) || 3),
            Boolean(state.trackerCriticalAlert || (
              state.zone?.on &&
              validNavigationPoint(state.trackedPosition) &&
              validNavigationPoint(state.zone?.center) &&
              distanceMeters(state.zone.center, state.trackedPosition) > Number(state.zone.r || 100)
            )),
            state.trackerPanelTab === 1,
          )
        } else {
          removeTrackerMap()
        }
        if (state.trackerNavigationActive) updateNavigationRoute()
        saveState(state)
        syncLocationWatch()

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

          window.clearInterval(trackerHistoryInterval)
          trackerHistoryInterval = undefined
          window.clearInterval(trackerMonitorInterval)
          trackerMonitorInterval = undefined
          window.clearInterval(trackerNowInterval)
          trackerNowInterval = undefined
          stopTrackerRealtime()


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
        communityActivitySeenAt = 0
        try {
          communityActivitySeenAt =
            Number(window.localStorage.getItem(`kk-community-activity-seen-${user.id}`)) || 0
        } catch (error) {
          showError(error)
        }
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
          r: Math.min(500, Math.max(50, Number(savedZone.r) || 100)),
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
        legacyState.trackedPosition = null
        legacyState.trackedHistory = []
        legacyState.trackerReportHistory = []
        legacyState.lastLocationTimestamp = null
        legacyState.now = Date.now()
        legacyState.trackerAlerts = loaded.preferences.trackerAlerts ?? []
        legacyState.trackerCriticalAlert = legacyState.trackerAlerts.find((alert) =>
          ['critical-fall', 'possible-fall'].includes(alert.type),
        ) ?? null
        legacyState.trackerEmergencyMode = false
        const savedSafety = loaded.preferences.trackerSafety ?? {}
        legacyState.trackerHeightAlertOn = savedSafety.heightOn !== false
        legacyState.trackerHeightLimit = Math.min(3, Math.max(1.5, Number(savedSafety.heightLimit) || 3))
        legacyState.trackerFallAlertOn = savedSafety.fallOn !== false
        legacyState.trackerPanelTab = 0
        legacyState.trackerSheetMinimized = false
        legacyState.trackerHistoryRange = 'today'
        try {
          const savedPairing = JSON.parse(window.localStorage.getItem('kk-tracker-pairing') || 'null')
          const belongsToUser = savedPairing?.userId === user.id
          legacyState.trackerPairingCode =
            belongsToUser && /^\d{6}$/.test(savedPairing?.code) ? savedPairing.code : ''
          legacyState.trackerPairingCatId = belongsToUser ? savedPairing?.catId || null : null
          legacyState.trackerPairingCatName = belongsToUser ? savedPairing?.catName || '' : ''
        } catch (error) {
          console.warn('Data pairing lokal tidak dapat dibaca.', error)
        }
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
        persistLocationPermission(Boolean(legacyState.st[1]))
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
        navigateFeedPostFromHash()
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
        const catName = escapeHtml(cat?.n ?? 'kucing aktif')
        window.open_(
          `<div class="ai-chat-header"><h2>Asisten AI</h2><button class="btn o ai-chat-close" type="button" onclick="cl_()" aria-label="Tutup Asisten AI">Tutup</button></div>
          <p class="m ai-chat-intro">Tanya seputar ${catName}, hewan peliharaan, atau aplikasi KucingKu.</p>
          <div class="aim ai-chat-history" id="aim" role="log" aria-live="polite" aria-label="Riwayat percakapan">
            <div class="ai-chat-empty" aria-hidden="true">
              <span class="ai-chat-empty-icon"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 10 6.5 4 11 7h2l4.5-3 1.5 6a7 7 0 1 1-14 0Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M9 11h.01M15 11h.01M10 15c1.2 1 2.8 1 4 0" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></span>
              <p>Mulai percakapan dengan memilih topik di bawah atau mengetik pertanyaanmu.</p>
            </div>
          </div>
          <div class="ai-chat-suggestions" aria-label="Saran pertanyaan">
            <button class="chip" type="button" onclick="aiSend('Beri saran gizi dan pola makan hari ini untuk kucing aktif berdasarkan profilnya.')">Saran gizi</button>
            <button class="chip" type="button" onclick="aiSend('Bantu tinjau catatan kesehatan kucing aktif dan sebutkan hal yang perlu diawasi.')">Cek kesehatan</button>
            <button class="chip" type="button" onclick="aiSend('Berikan tiga cara realistis menghemat biaya perawatan kucing tanpa mengurangi kesehatannya.')">Hemat biaya</button>
            <button class="chip" type="button" onclick="aiSend('Berikan tips perilaku positif yang sesuai untuk kucing aktif.')">Tips perilaku</button>
          </div>
          <form class="ai-chat-form" onsubmit="event.preventDefault();aiSend()">
            <textarea id="aiq" rows="1" aria-label="Pertanyaan untuk Asisten KucingKu" placeholder="Tulis pertanyaan tentang kucing…" onkeydown="if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();aiSend()}"></textarea>
            <button class="btn" id="ai-send-btn" type="submit">Kirim</button>
          </form>`,
        )
        document.querySelector('#sh')?.classList.add('ai-chat-open')
        const box = document.querySelector('#aim')
        if (box) {
          if (messages.length) box.querySelector('.ai-chat-empty')?.remove()
          for (const message of messages) renderAiMessage(box, message.role, message.text)
          if (window.__kkAiBusy) {
            renderAiMessage(box, 'model', 'Asisten sedang berpikir…', true)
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
        box.querySelector('.ai-chat-empty')?.remove()
        if (input) input.value = ''
        window.__kkAiBusy = true
        const messages = (window.__kkAiChatMessages ??= [])
        messages.push({ role: 'user', text: prompt })
        renderAiMessage(box, 'user', prompt)
        const reply = renderAiMessage(box, 'model', 'Asisten sedang berpikir…', true)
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
            }, {
              onStatus: (status) => {
                const activeReply = document.querySelector('#aim .ai-chat-loading')
                if (activeReply) activeReply.textContent = status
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
          const fallback =
            error instanceof Error
              ? error.message
              : 'Asisten KucingKu belum dapat menjawab. Periksa koneksi lalu coba lagi.'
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
        (Array.isArray(state.stories) ? state.stories : [])
          .filter((story) => {
            if (!story || typeof story !== 'object') return false
            const created = Date.parse(story.createdAt)
            return Number.isFinite(created) && created <= Date.now() && Date.now() - created < 86400000
          })
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      const expandedFeedCaptions = new Set()
      const formatFeedPostTime = (value) => {
        const timestamp = typeof value === 'number' ? value : Date.parse(value)
        if (!Number.isFinite(timestamp)) return 'Baru saja'
        const minutes = Math.max(0, Math.round((Date.now() - timestamp) / 60000))
        if (minutes < 1) return 'Baru saja'
        if (minutes < 60) return `${minutes} mnt lalu`
        if (minutes < 1440) return `${Math.floor(minutes / 60)} jam lalu`
        return `${Math.floor(minutes / 1440)} hari lalu`
      }
      const feedPostLink = (post) => {
        const postId = post.__rowId ?? post.id
        const url = new URL(window.location.href)
        url.hash = `feed-post-${encodeURIComponent(postId ?? '')}`
        return url.href
      }
      const navigateFeedPostFromHash = () => {
        const prefix = '#feed-post-'
        if (!activeUser || !isReady || !window.location.hash.startsWith(prefix)) return
        const encodedId = window.location.hash.slice(prefix.length)
        const post = (Array.isArray(state.fp) ? state.fp : []).find(
          (item) => encodeURIComponent(item.__rowId ?? item.id ?? '') === encodedId,
        )
        if (!post) {
          window.toast('Postingan dari tautan ini tidak ditemukan.')
          return
        }
        state.tab = 3
        state.sub[1] = 0
        window.R()
        window.requestAnimationFrame(() => {
          document.getElementById(`feed-post-${post.__rowId ?? post.id}`)?.scrollIntoView({ block: 'start' })
        })
      }
      window.addEventListener('hashchange', navigateFeedPostFromHash)
      const renderFeedCommentsSheet = (index) => {
        const post = (Array.isArray(state.fp) ? state.fp : [])[index]
        if (!post) return ''
        const comments = (Array.isArray(post.cm) ? post.cm : []).slice().reverse()
        const commentRows = comments.map((comment) => {
          const authorName = Array.isArray(comment) ? comment[0] : comment.authorName
          const text = Array.isArray(comment) ? comment[1] : comment.text
          return `<p class="feed-comment-sheet-item ig-caption-row"><strong class="ig-caption-author">${socialEscape(authorName || 'Pengguna')}</strong> <span class="ig-caption-text">${socialEscape(text || '')}</span></p>`
        }).join('')
        return `<section class="feed-comments-sheet"><header><h2>Komentar</h2><button type="button" class="feed-sheet-close" aria-label="Tutup komentar" onclick="cl_()">×</button></header><div class="feed-comments-sheet-list">${commentRows || '<p class="feed-comments-empty">Belum ada komentar. Jadilah yang pertama berkomentar.</p>'}</div><form class="feed-comment-compose" onsubmit="event.preventDefault();feedCommentSubmit(${index})"><input id="feed-comment-input" maxlength="500" placeholder="Tambahkan komentar..." aria-label="Tulis komentar" required><button type="submit" aria-label="Kirim komentar">${I('arrowRight',18)}</button></form></section>`
      }
      window.openCommunityActivity = () => {
        const activities = getCommunityActivityEntries()
        const activityRows = activities.map(({ interaction, postIndex }) => {
          const isLike = (interaction.type ?? interaction.kind) === 'like'
          const activityText = isLike
            ? 'menyukai postingan Anda'
            : 'berkomentar pada postingan Anda'
          const commentText = !isLike && interaction.text
            ? `<span class="community-activity-comment">${socialEscape(interaction.text)}</span>`
            : ''
          return `<button type="button" class="community-activity-row" onclick="openCommunityActivityPost(${postIndex})"><span class="community-activity-avatar">${socialEscape(initials(interaction.authorName || 'Pengguna'))}</span><span class="community-activity-copy"><span><strong>${socialEscape(interaction.authorName || 'Pengguna')}</strong> ${activityText}</span>${commentText}<time>${formatFeedPostTime(interaction.createdAt)}</time></span></button>`
        }).join('')
        const likedPosts = (Array.isArray(state.fp) ? state.fp : [])
          .map((post, index) => ({ post, index }))
          .filter(({ post }) => post && typeof post === 'object' && post.k)
        const likedRows = likedPosts.map(({ post, index }) =>
          `<button type="button" class="community-activity-row community-liked-post" onclick="openCommunityActivityPost(${index})"><span class="community-activity-thumb">${socialEscape(initials(post.a || 'Pengguna'))}</span><span class="community-activity-copy"><strong>${socialEscape(post.a || 'Pengguna')}</strong><span>${socialEscape(post.txt || 'Postingan yang Anda sukai')}</span></span></button>`,
        ).join('')
        communityActivitySeenAt = Date.now()
        try {
          window.localStorage.setItem(
            `kk-community-activity-seen-${activeUser.id}`,
            String(communityActivitySeenAt),
          )
        } catch (error) {
          showError(error)
        }
        document.querySelector('.community-activity-dot')?.remove()
        window.open_(
          `<section class="community-activity-sheet"><header><h2>Aktivitas &amp; Disukai</h2><button type="button" class="feed-sheet-close" aria-label="Tutup aktivitas" onclick="cl_()">×</button></header><div class="community-activity-list"><h3>Aktivitas</h3>${activityRows || '<p class="community-activity-empty">Belum ada suka atau komentar pada postingan Anda.</p>'}<h3>Postingan yang Disukai</h3>${likedRows || '<p class="community-activity-empty">Postingan yang Anda sukai akan muncul di sini.</p>'}</div></section>`,
        )
      }
      window.openCommunityActivityPost = (index) => {
        const post = (Array.isArray(state.fp) ? state.fp : [])[index]
        if (!post) return
        const postId = post.__rowId ?? post.id ?? index
        window.cl_()
        window.requestAnimationFrame(() => {
          document.getElementById(`feed-post-${postId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        })
      }
      window.feed = () => {
        const stories = storyList()
        const ownStory = stories.find((story) => story.me)
        const storyEntries = stories
          .filter((story) => story.__rowId !== ownStory?.__rowId)
          .map((story) => `<button type="button" class="story-entry" onclick="storyOpen('${socialEscape(story.__rowId)}')" aria-label="Lihat story ${socialEscape(story.authorName || 'Pengguna')}"><span class="story-ring"><span class="story-avatar">${story.photo ? `<img src="${socialEscape(story.photo)}" alt="">` : socialEscape(initials(story.authorName))}</span></span><span class="story-label">${socialEscape(story.authorName || 'Pengguna')}</span></button>`)
          .join('')
        const ownStoryPhoto = state.pph || ownStory?.photo
        const ownStoryAvatar = ownStoryPhoto
          ? `<img src="${socialEscape(ownStoryPhoto)}" alt="">`
          : socialEscape(initials(state.name))
        const ownStoryEntry = `<div class="story-entry story-entry-own"><span class="story-own-avatar-wrap"><button type="button" class="story-entry-avatar-button" onclick="newStory()" aria-label="Buat story"><span class="story-ring story-ring--own"><span class="story-avatar">${ownStoryAvatar}</span></span></button><button type="button" class="story-add-badge" onclick="newStory()" aria-label="Buat story">+</button></span><span class="story-label">Cerita Anda</span></div>`
        const posts = (Array.isArray(state.fp) ? state.fp : [])
          .map((value, index) => ({ value, index }))
          .filter(({ value }) => value && typeof value === 'object')
          .map(({ value, index }) => {
            const post = Array.isArray(value)
              ? { a: value[0], txt: value[1], l: value[2], k: value[3], cm: [] }
              : value
            return { post, index }
          })
        const postMarkup = posts.map(({ post, index }) => {
          const photos = Array.isArray(post.photos) && post.photos.length
            ? post.photos
            : post.photo
              ? [post.photo]
              : []
          const avatar = post.me && state.pph
            ? `<img class="feed-post-avatar-photo" src="${socialEscape(state.pph)}" alt="">`
            : `<span class="feed-post-avatar-initial">${socialEscape(initials(post.a))}</span>`
          const media = photos.length
            ? `<div class="post-media-container" ondblclick="feedDoubleTapLike(${index})">${photos.length > 1 ? `<span class="gallery-badge" id="gbadge-${index}">${1}/${photos.length}</span>` : ''}${photos.length > 1 ? `<div class="post-gallery" onscroll="window.handleGalleryScroll(this,${index})">${photos.map((photo, photoIndex) => `<img class="pimg-slide" src="${socialEscape(photo)}" alt="Foto ${photoIndex + 1} dari ${photos.length}" loading="lazy">`).join('')}</div>` : `<img class="pimg" src="${socialEscape(photos[0])}" alt="Foto postingan dari ${socialEscape(post.a || 'Pengguna')}" loading="lazy">`}</div>`
            : ''
          const galleryDotsMarkup = photos.length > 1
            ? `<div class="feed-gallery-dots" id="gdots-${index}" aria-label="Foto 1 dari ${photos.length}">${photos.map((_, photoIndex) => `<span class="gdot ${photoIndex === 0 ? 'active' : ''}"></span>`).join('')}</div>`
            : ''
          const caption = String(post.txt ?? '')
          const expanded = expandedFeedCaptions.has(index)
          const visibleCaption = expanded || caption.length <= 120
            ? caption
            : `${caption.slice(0, 120).trimEnd()}…`
          const captionMarkup = caption
            ? `<div class="post-caption-container"><p class="post-caption ig-caption-row"><strong class="ig-caption-author">${socialEscape(post.a || 'Pengguna')}</strong> <span class="ig-caption-text">${socialEscape(visibleCaption)}</span>${caption.length > 120 ? `<button type="button" class="feed-caption-toggle" onclick="toggleFeedCaption(${index})">${expanded ? 'lebih sedikit' : 'selengkapnya'}</button>` : ''}</p></div>`
            : ''
          const comments = Array.isArray(post.cm) ? post.cm : []
          const latestComment = comments[comments.length - 1]
          const latestCommentMarkup = latestComment
            ? `<p class="feed-latest-comment ig-caption-row"><strong class="ig-caption-author">${socialEscape(Array.isArray(latestComment) ? latestComment[0] : latestComment.authorName || 'Pengguna')}</strong> <span class="ig-caption-text">${socialEscape(Array.isArray(latestComment) ? latestComment[1] : latestComment.text || '')}</span></p>`
            : ''
          const postId = post.__rowId ?? post.id ?? index
          return `<article class="card post-card" id="feed-post-${socialEscape(postId)}">
            <header class="post-header"><span class="feed-post-avatar">${avatar}</span><div class="post-author-info"><div class="post-author-line"><h3 class="post-author-name">${socialEscape(post.a || 'Pengguna')}</h3></div></div><button type="button" class="post-menu-button" aria-label="Opsi postingan" title="Opsi postingan" onclick="openFeedPostMenu(${index})"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.5"></circle><circle cx="12" cy="12" r="1.5"></circle><circle cx="19" cy="12" r="1.5"></circle></svg></button></header>
            ${media}${galleryDotsMarkup}
            <div class="post-action-bar"><div class="post-action-group"><button type="button" class="post-action-btn ${post.k ? 'liked' : ''}" aria-label="${post.k ? 'Batal suka' : 'Suka'}" title="${post.k ? 'Batal suka' : 'Suka'}" onclick="fLike(${index})">${I('heart',24,post.k)}</button><span class="post-action-count-group"><button type="button" class="post-action-btn" aria-label="Lihat komentar" title="Komentar" onclick="openFeedComments(${index})">${I('msg',24)}</button>${comments.length ? `<span class="post-action-count">${comments.length}</span>` : ''}</span><button type="button" class="post-action-btn" aria-label="Bagikan postingan" title="Bagikan" onclick="fShare(${index})">${I('send',24)}</button></div><button type="button" class="post-action-btn bookmark-btn ${post.saved ? 'saved' : ''}" aria-label="${post.saved ? 'Hapus dari simpanan' : 'Simpan postingan'}" title="${post.saved ? 'Hapus dari simpanan' : 'Simpan'}" onclick="fSavePost(${index})">${I('bookmark',24,post.saved)}</button></div>
            ${post.l > 0 ? `<div class="liked-by-line">${post.l === 1 ? '1 suka' : `Disukai oleh <b>Iqbal</b> dan <b>${post.l - 1} lainnya</b>`}</div>` : ''}
            ${captionMarkup}
            <div class="feed-post-footer"><button type="button" class="comments-toggle-link" onclick="openFeedComments(${index})">Lihat semua ${comments.length} komentar</button>${latestCommentMarkup}<time class="feed-post-time">${formatFeedPostTime(post.t ?? Date.now())}</time></div>
          </article>`
        }).join('')
        return `<section class="community-stories" aria-label="Story"><div class="story-rail">${ownStoryEntry}${storyEntries}</div></section>${postMarkup || '<div class="empty">Belum ada postingan.</div>'}`
      }
      window.toggleFeedCaption = (index) => {
        if (expandedFeedCaptions.has(index)) expandedFeedCaptions.delete(index)
        else expandedFeedCaptions.add(index)
        window.R()
      }
      window.feedDoubleTapLike = (index) => {
        const post = (Array.isArray(state.fp) ? state.fp : [])[index]
        if (!post) return
        const postId = post.__rowId ?? post.id ?? index
        if (!post.k) window.fLike(index)
        window.requestAnimationFrame(() => {
          const media = document.getElementById(`feed-post-${postId}`)?.querySelector('.post-media-container')
          if (!media) return
          const burst = document.createElement('span')
          burst.className = 'feed-heart-burst'
          burst.setAttribute('aria-hidden', 'true')
          burst.innerHTML = '<svg viewBox="0 0 24 24"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z"></path></svg>'
          media.appendChild(burst)
          window.setTimeout(() => burst.remove(), 800)
        })
      }
      window.openFeedComments = (index) => {
        window.open_(renderFeedCommentsSheet(index))
      }
      window.feedCommentSubmit = async (index) => {
        const input = document.querySelector('#feed-comment-input')
        const text = input?.value?.trim()
        if (!text || typeof window.fSendWithText !== 'function') return
        await window.fSendWithText(index, text)
        window.open_(renderFeedCommentsSheet(index))
      }
      window.openFeedPostMenu = (index) => {
        const post = (Array.isArray(state.fp) ? state.fp : [])[index]
        if (!post) return
        const actions = post.me
          ? `<button type="button" class="feed-post-menu-danger" onclick="deleteFeedPost(${index})">Hapus postingan</button>`
          : `<button type="button" onclick="openFeedReport(${index})">Laporkan postingan</button>`
        window.open_(`<div class="feed-post-menu"><h2>Opsi postingan</h2>${actions}<button type="button" onclick="copyFeedPostLink(${index})">Salin tautan</button><button type="button" class="feed-post-menu-cancel" onclick="cl_()">Batal</button></div>`)
      }
      window.copyFeedPostLink = async (index) => {
        const post = (Array.isArray(state.fp) ? state.fp : [])[index]
        if (!post) return
        try {
          await navigator.clipboard.writeText(feedPostLink(post))
          window.cl_()
          window.toast('Tautan postingan disalin.')
        } catch (error) {
          showError(error)
        }
      }
      window.deleteFeedPost = (index) => {
        const posts = Array.isArray(state.fp) ? state.fp : []
        const post = posts[index]
        if (!post?.me) return
        posts.splice(index, 1)
        state.fp = posts
        saveState(state)
        window.cl_()
        window.R()
        window.toast('Postingan dihapus.')
      }
      window.openFeedReport = (index) => {
        const post = (Array.isArray(state.fp) ? state.fp : [])[index]
        if (!post || post.me) return
        window.open_(`<form class="feed-report-form" onsubmit="event.preventDefault();submitFeedReport(${index})"><h2>Laporkan postingan</h2><label for="feed-report-reason">Alasan laporan</label><select id="feed-report-reason" required><option value="">Pilih alasan</option><option>Konten tidak pantas</option><option>Spam</option><option>Informasi menyesatkan</option><option>Lainnya</option></select><button type="submit" class="btn w">Kirim laporan</button></form>`)
      }
      window.submitFeedReport = async (index) => {
        const reason = document.querySelector('#feed-report-reason')?.value
        const post = (Array.isArray(state.fp) ? state.fp : [])[index]
        if (!post || !reason || !activeUser) {
          window.toast('Pilih alasan laporan dan pastikan Anda sudah masuk.')
          return
        }
        const payload = {
          type: 'report',
          postId: post.__rowId,
          reason,
          createdAt: new Date().toISOString(),
        }
        try {
          const reportId = await insertCommunityInteraction(activeUser.id, payload)
          state.interactions.push({ ...payload, userId: activeUser.id, __rowId: reportId })
          window.cl_()
          window.toast('Laporan berhasil dikirim.')
        } catch (error) {
          showError(error)
        }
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

      let communityCameraStream = null
      let communityCameraRequest = 0
      let pendingCommunityPhoto = null
      let pendingCommunityPhotoTarget = null
      let communityCameraReturnFocus = null
      const communityComposerDrafts = { post: null, story: null }
      const stopCommunityCameraStream = () => {
        communityCameraRequest += 1
        communityCameraStream?.getTracks().forEach((track) => track.stop())
        communityCameraStream = null
        const video = document.querySelector('#community-camera-video')
        if (video) {
          video.pause()
          video.srcObject = null
        }
      }
      const closeCommunityCameraView = () => {
        const returnFocus = communityCameraReturnFocus
        communityCameraReturnFocus = null
        stopCommunityCameraStream()
        pendingCommunityPhoto = null
        pendingCommunityPhotoTarget = null
        document.querySelector('#community-camera-view')?.remove()
        document.body.classList.remove('community-camera-open')
        if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
      }
      const stopCommunityCamera = closeCommunityCameraView
      const createCommunityCameraView = (target, facingMode) => {
        communityCameraReturnFocus = document.querySelector(
          target === 'story'
            ? '#story-preview .community-photo-preview-trigger'
            : '#community-post-preview .community-photo-preview-trigger',
        )
        const view = document.createElement('section')
        view.id = 'community-camera-view'
        view.className = 'community-camera-view'
        view.dataset.target = target
        view.setAttribute('role', 'dialog')
        view.setAttribute('aria-modal', 'true')
        view.setAttribute('aria-labelledby', 'community-camera-title')
        view.innerHTML = `<header class="community-camera-header"><button type="button" class="community-camera-back" onclick="closeCommunityCameraView()"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m14 18-6-6 6-6M8 12h12"></path></svg><span>Kembali</span></button><h1 id="community-camera-title">Kamera</h1><span class="community-camera-header-spacer" aria-hidden="true"></span></header><div class="community-camera-stage"><video id="community-camera-video" autoplay muted playsinline></video><img id="community-camera-review" alt="Pratinjau foto" hidden><p class="community-camera-status" role="status">Membuka kamera…</p></div><div class="community-camera-live-controls"><button type="button" class="community-camera-switch" id="community-camera-switch" data-facing="${facingMode}" hidden onclick="switchCommunityCamera()">Ganti kamera</button><button type="button" class="community-camera-shutter" onclick="captureCommunityCamera()" aria-label="Ambil foto"></button><span class="community-camera-control-spacer" aria-hidden="true"></span></div><div class="community-camera-review-controls" hidden><button type="button" class="community-camera-retake" onclick="retakeCommunityPhoto()">Ambil Ulang</button><button type="button" class="community-camera-confirm" onclick="confirmCommunityPhoto()">Gunakan Foto</button></div>`
        document.body.append(view)
        document.body.classList.add('community-camera-open')
        view.querySelector('.community-camera-back')?.focus({ preventScroll: true })
        return view
      }
      window.closeCommunityCameraView = closeCommunityCameraView
      const resetCommunityComposer = () => {
        stopCommunityCamera()
        window.NP = { photos: [], cat: 'Diskusi' }
        window.__kkStoryPhoto = null
        communityComposerDrafts.post = null
        communityComposerDrafts.story = null
        const postCaption = document.querySelector('#pt')
        const storyCaption = document.querySelector('#story-caption')
        if (postCaption) postCaption.value = ''
        if (storyCaption) storyCaption.value = ''
        document.querySelectorAll('#community-camera-fallback, #community-gallery-input')
          .forEach((input) => {
            input.value = ''
          })
        document.querySelector('#sh .bd')?.replaceChildren()
      }
      const originalCloseModal = window.cl_
      window.cl_ = (...args) => {
        if (hasCommunityModalOpen()) resetCommunityComposer()
        else {
          stopCommunityCamera()
          if (hasCatEditorModalOpen()) {
            document.querySelector('#sh .bd')?.replaceChildren()
          }
        }
        return originalCloseModal?.(...args)
      }
      window.backToCommunityCreateMenu = () => {
        const postForm = document.querySelector('.community-post-compose')
        const storyForm = document.querySelector('.community-story-compose')
        if (postForm) {
          communityComposerDrafts.post = {
            caption: document.querySelector('#pt')?.value ?? '',
            photos: [...(window.NP?.photos ?? [])],
            cat: window.NP?.cat || 'Diskusi',
          }
        } else if (storyForm) {
          communityComposerDrafts.story = {
            caption: document.querySelector('#story-caption')?.value ?? '',
            photo: window.__kkStoryPhoto ?? null,
          }
        }
        stopCommunityCamera()
        document.querySelectorAll('.community-media-picker').forEach((menu) => {
          menu.hidden = true
        })
        document.querySelectorAll('.community-photo-preview-trigger').forEach((trigger) => {
          trigger.setAttribute('aria-expanded', 'false')
        })
        window.openCommunityCreateMenu()
      }
      window.startCommunityCamera = async (facingMode = 'environment') => {
        stopCommunityCamera()
        const fallbackInput = document.querySelector('#community-camera-fallback')
        const target = fallbackInput?.dataset.target === 'story' ? 'story' : 'post'
        if (target === 'post' && (window.NP?.photos?.length ?? 0) >= 5) {
          window.toast('Maksimal 5 foto per postingan.')
          return
        }
        if (!navigator.mediaDevices?.getUserMedia) {
          fallbackInput?.click()
          return
        }
        const view = createCommunityCameraView(target, facingMode)
        const video = view.querySelector('#community-camera-video')
        const requestId = communityCameraRequest
        try {
          let stream
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: { facingMode },
              audio: false,
            })
          } catch {
            if (requestId !== communityCameraRequest) return
            stream = await navigator.mediaDevices.getUserMedia({ video: true })
          }
          if (requestId !== communityCameraRequest) {
            stream.getTracks().forEach((track) => track.stop())
            return
          }
          communityCameraStream = stream
          video.srcObject = stream
          await video.play()
          if (requestId !== communityCameraRequest) return
          const cameraStatus = view.querySelector('.community-camera-status')
          if (cameraStatus) cameraStatus.hidden = true
          let videoInputs = []
          if (navigator.mediaDevices.enumerateDevices) {
            try {
              videoInputs = (await navigator.mediaDevices.enumerateDevices())
                .filter((device) => device.kind === 'videoinput')
            } catch {
              videoInputs = []
            }
          }
          if (requestId !== communityCameraRequest) return
          const switchButton = document.querySelector('#community-camera-switch')
          if (switchButton) switchButton.hidden = videoInputs.length < 2
        } catch {
          if (requestId !== communityCameraRequest) return
          closeCommunityCameraView()
          window.toast('Kamera tidak dapat dibuka. Coba pilih foto melalui kamera atau galeri.')
          fallbackInput?.click()
        }
      }
      window.switchCommunityCamera = () => {
        const currentFacing = document.querySelector('#community-camera-switch')?.dataset.facing
          || 'environment'
        const nextFacing = currentFacing === 'environment' ? 'user' : 'environment'
        const switchButton = document.querySelector('#community-camera-switch')
        if (switchButton) switchButton.dataset.facing = nextFacing
        window.startCommunityCamera(nextFacing)
      }
      window.captureCommunityCamera = () => {
        const video = document.querySelector('#community-camera-video')
        if (!video?.videoWidth || !video.videoHeight) {
          window.toast('Kamera belum siap. Tunggu pratinjau muncul lalu coba lagi.')
          return
        }
        const size = 480
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const context = canvas.getContext('2d')
        if (!context) {
          window.toast('Foto tidak dapat diproses di perangkat ini.')
          return
        }
        const cropSize = Math.min(video.videoWidth, video.videoHeight)
        context.drawImage(
          video,
          (video.videoWidth - cropSize) / 2,
          (video.videoHeight - cropSize) / 2,
          cropSize,
          cropSize,
          0,
          0,
          size,
          size,
        )
        const photo = canvas.toDataURL('image/jpeg', 0.85)
        pendingCommunityPhoto = photo
        pendingCommunityPhotoTarget =
          document.querySelector('#community-camera-view')?.dataset.target ?? 'post'
        stopCommunityCameraStream()
        const review = document.querySelector('#community-camera-review')
        const liveControls = document.querySelector('.community-camera-live-controls')
        const reviewControls = document.querySelector('.community-camera-review-controls')
        if (!review || !liveControls || !reviewControls) {
          closeCommunityCameraView()
          window.toast('Pratinjau foto tidak dapat ditampilkan. Silakan coba lagi.')
          return
        }
        review.src = photo
        review.hidden = false
        video.hidden = true
        liveControls.hidden = true
        reviewControls.hidden = false
      }
      window.retakeCommunityPhoto = () => {
        const facingMode =
          document.querySelector('#community-camera-switch')?.dataset.facing ?? 'environment'
        window.startCommunityCamera(facingMode)
      }
      window.confirmCommunityPhoto = () => {
        if (!pendingCommunityPhoto || !pendingCommunityPhotoTarget) return
        const photo = pendingCommunityPhoto
        const target = pendingCommunityPhotoTarget
        closeCommunityCameraView()
        window.setCommunityPhoto(photo, target)
      }
      window.communityCameraFallback = (input, target) => {
        if (!input.files?.[0]) return
        if (target === 'story') window.storyPhoto(input)
        else window.npPhotos(input)
      }
      const getCommunityPhotoPicker = (target) =>
        document.querySelector(target === 'story' ? '#story-preview' : '#community-post-preview')
      const updateCommunityPhotoPreview = (target, photo) => {
        const picker = getCommunityPhotoPicker(target)
        const display = picker?.querySelector('.community-photo-display')
        if (!display) return
        display.innerHTML = photo
          ? `<img src="${socialEscape(photo)}" alt="Pratinjau foto ${target === 'story' ? 'Story' : 'postingan'}">`
          : '<span class="community-photo-placeholder"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"></rect><circle cx="9" cy="10" r="1.5"></circle><path d="m20 15-4-4-8 8"></path></svg><strong>Pilih foto</strong><span>Ketuk untuk memilih sumber foto</span></span>'
        picker.classList.toggle('has-photo', Boolean(photo))
        const trigger = picker.querySelector('.community-photo-preview-trigger')
        trigger?.setAttribute('aria-label', photo ? 'Ganti foto' : 'Pilih foto')
        trigger?.setAttribute('aria-expanded', 'false')
        const changeLabel = picker.querySelector('.community-photo-change')
        if (changeLabel) changeLabel.hidden = !photo
      }
      window.toggleCommunityMediaMenu = (target) => {
        const picker = getCommunityPhotoPicker(target)
        const menu = picker?.querySelector('.community-media-picker')
        if (!picker || !menu) return
        const shouldOpen = menu.hidden
        document.querySelectorAll('.community-media-picker').forEach((item) => {
          item.hidden = true
        })
        document.querySelectorAll('.community-photo-preview-trigger').forEach((item) => {
          item.setAttribute('aria-expanded', 'false')
        })
        menu.hidden = !shouldOpen
        picker.querySelector('.community-photo-preview-trigger')
          ?.setAttribute('aria-expanded', String(shouldOpen))
      }
      window.chooseCommunityMedia = (source, target) => {
        const picker = getCommunityPhotoPicker(target)
        const menu = picker?.querySelector('.community-media-picker')
        if (menu) menu.hidden = true
        picker?.querySelector('.community-photo-preview-trigger')
          ?.setAttribute('aria-expanded', 'false')
        if (source === 'camera') {
          window.startCommunityCamera('environment')
          return
        }
        document.querySelector('#community-gallery-input')?.click()
      }
      window.setCommunityPhoto = (photo, target) => {
        if (target === 'story') {
          window.__kkStoryPhoto = photo
          updateCommunityPhotoPreview('story', photo)
          return
        }
        const photos = window.NP?.photos ?? (window.NP = { photos: [], cat: 'Diskusi' }).photos
        if (photos.length >= 5) {
          window.toast('Maksimal 5 foto per postingan.')
          return
        }
        photos.push(photo)
        window.renderNpPreviews?.()
      }
      const renderLegacyPostPreviews = window.renderNpPreviews
      window.renderNpPreviews = () => {
        renderLegacyPostPreviews?.()
        const photo = window.NP?.photos?.[0]
        updateCommunityPhotoPreview('post', photo)
      }

      window.closeSocialScreen = () => {
        window.clearInterval(dmPollTimer)
        dmPollTimer = undefined
        closeStoryTimer()
        stopCommunityCamera()
        socialRoot.hidden = true
        socialRoot.replaceChildren()
      }

      window.newPost = () => {
        if (!activeUser) return
        const draft = communityComposerDrafts.post
        window.NP = {
          photos: draft ? [...draft.photos] : [],
          cat: draft?.cat || 'Diskusi',
        }
        window.open_(
          `<section class="community-compose community-post-compose">
            <header class="community-compose-header"><button type="button" class="community-compose-back" onclick="backToCommunityCreateMenu()" aria-label="Kembali ke pilihan Buat sesuatu"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m14 18-6-6 6-6M8 12h12"></path></svg><span>Kembali</span></button><h2>Postingan Baru</h2><button type="button" class="community-compose-close" onclick="cl_()">Tutup</button></header>
            <div class="community-compose-content">
              <div class="community-photo-picker community-post-preview" id="community-post-preview">
                <button type="button" class="community-photo-preview-trigger" aria-label="Pilih foto" aria-controls="community-post-media-picker" aria-expanded="false" onclick="toggleCommunityMediaMenu('post')">
                  <span class="community-photo-display"><span class="community-photo-placeholder"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"></rect><circle cx="9" cy="10" r="1.5"></circle><path d="m20 15-4-4-8 8"></path></svg><strong>Pilih foto</strong><span>Ketuk untuk memilih sumber foto</span></span></span>
                  <span class="community-photo-change" hidden>Ganti foto</span>
                </button>
                <div class="community-media-picker" id="community-post-media-picker" role="group" aria-label="Pilih sumber foto" hidden>
                  <button type="button" onclick="chooseCommunityMedia('camera','post')"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h2l1.2-1.5h4.6L15.5 6h2A2.5 2.5 0 0 1 20 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5z"></path><circle cx="12" cy="13" r="3.5"></circle></svg><span>Ambil Foto (Kamera)</span></button>
                  <button type="button" onclick="chooseCommunityMedia('gallery','post')"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"></rect><circle cx="9" cy="10" r="1.5"></circle><path d="m20 15-4-4-8 8"></path></svg><span>Pilih dari Galeri / Dokumen</span></button>
                </div>
              </div>
              <div id="npp"></div>
              <input id="community-camera-fallback" data-target="post" type="file" accept="image/*" capture="environment" hidden onchange="communityCameraFallback(this,'post')">
              <input id="community-gallery-input" type="file" accept="image/*" multiple hidden onchange="npPhotos(this)">
              <textarea id="pt" rows="4" placeholder="Tulis cerita atau caption tentang kucingmu...">${socialEscape(draft?.caption ?? '')}</textarea>
            </div>
            <button type="button" class="btn w community-compose-submit" id="np-post-btn" onclick="postIt()">Bagikan Postingan</button>
          </section>`,
        )
        window.renderNpPreviews?.()
      }

      window.newStory = () => {
        if (!activeUser) return
        const draft = communityComposerDrafts.story
        window.__kkStoryPhoto = draft?.photo ?? null
        window.open_(
          `<section class="community-compose community-story-compose">
            <header class="community-compose-header"><button type="button" class="community-compose-back" onclick="backToCommunityCreateMenu()" aria-label="Kembali ke pilihan Buat sesuatu"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m14 18-6-6 6-6M8 12h12"></path></svg><span>Kembali</span></button><h2>Story Baru</h2><button type="button" class="community-compose-close" onclick="cl_()">Tutup</button></header>
            <div class="community-compose-content">
              <div class="community-photo-picker community-story-preview" id="story-preview">
                <button type="button" class="community-photo-preview-trigger" aria-label="Pilih foto" aria-controls="community-story-media-picker" aria-expanded="false" onclick="toggleCommunityMediaMenu('story')">
                  <span class="community-photo-display"><span class="community-photo-placeholder"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"></rect><circle cx="9" cy="10" r="1.5"></circle><path d="m20 15-4-4-8 8"></path></svg><strong>Pilih foto</strong><span>Ketuk untuk memilih sumber foto</span></span></span>
                  <span class="community-photo-change" hidden>Ganti foto</span>
                </button>
                <div class="community-media-picker" id="community-story-media-picker" role="group" aria-label="Pilih sumber foto" hidden>
                  <button type="button" onclick="chooseCommunityMedia('camera','story')"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h2l1.2-1.5h4.6L15.5 6h2A2.5 2.5 0 0 1 20 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5z"></path><circle cx="12" cy="13" r="3.5"></circle></svg><span>Ambil Foto (Kamera)</span></button>
                  <button type="button" onclick="chooseCommunityMedia('gallery','story')"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"></rect><circle cx="9" cy="10" r="1.5"></circle><path d="m20 15-4-4-8 8"></path></svg><span>Pilih dari Galeri / Dokumen</span></button>
                </div>
              </div>
              <input id="community-camera-fallback" data-target="story" type="file" accept="image/*" capture="environment" hidden onchange="communityCameraFallback(this,'story')">
              <input id="community-gallery-input" type="file" accept="image/*" hidden onchange="storyPhoto(this)">
              <label for="story-caption">Caption singkat</label>
              <textarea id="story-caption" rows="2" maxlength="140" placeholder="Tambahkan cerita…">${socialEscape(draft?.caption ?? '')}</textarea>
            </div>
            <button type="button" class="btn w community-compose-submit" onclick="storyCreate()">Bagikan Story</button>
          </section>`,
        )
        if (window.__kkStoryPhoto) {
          updateCommunityPhotoPreview('story', window.__kkStoryPhoto)
        }
      }
      window.storyPhoto = (input) =>
        window.proc(input.files?.[0], (photo) => {
          window.__kkStoryPhoto = photo
          updateCommunityPhotoPreview('story', photo)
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
        saveState(state)
        window.cl_()
        window.R()
        window.toast('Pengajuan adopsi terkirim.')
      }
      window.adoptionPhoto = (input) => {
        window.proc(input.files?.[0], (photo) => {
          window.__kkAdoptionPhoto = photo
          const preview = document.querySelector('#ad-photo-preview')
          if (preview) preview.innerHTML = `<img src="${escapeHtml(photo)}" alt="Pratinjau foto kucing">`
          const remove = document.querySelector('#ad-photo-remove')
          if (remove) remove.hidden = false
        })
        input.value = ''
      }
      window.removeAdoptionPhoto = () => {
        window.__kkAdoptionPhoto = null
        const preview = document.querySelector('#ad-photo-preview')
        if (preview) preview.innerHTML = '<span>Pilih foto untuk melihat pratinjau</span>'
        const remove = document.querySelector('#ad-photo-remove')
        if (remove) remove.hidden = true
      }
      const adoptionCategories = ['Semua', 'Tersedia', 'Jantan', 'Betina', 'Teradopsi']
      window.adoptionSetFilter = (filter) => {
        if (filter === 'Sudah Teradopsi') filter = 'Teradopsi'
        if (!adoptionCategories.includes(filter)) return
        state.adoptionFilter = filter
        window.R()
      }
      window.adoptionSearchChanged = (input) => {
        state.adoptionQuery = input.value
        const query = state.adoptionQuery.trim().toLocaleLowerCase('id-ID')
        let visibleCount = 0
        document.querySelectorAll('#adoption-list .community-adoption-card').forEach((card) => {
          const matches = card.dataset.categoryMatch === 'true' &&
            (!query || card.dataset.search.includes(query))
          card.hidden = !matches
          if (matches) visibleCount += 1
        })
        const emptyState = document.querySelector('#adoption-search-empty')
        if (emptyState) emptyState.hidden = visibleCount > 0
      }
      window.adoptionToggleStatus = (index) => {
        const adoption = (Array.isArray(state.ad) ? state.ad : [])[index]
        if (!adoption?.[5]) return
        const adopted = adoption[7] === 1 || adoption[7] === true || adoption[7] === '1'
        adoption[7] = adopted ? 0 : 1
        saveState(state)
        window.R()
      }
      window.adoptionDelete = (index) => {
        const adoptions = Array.isArray(state.ad) ? state.ad : []
        if (!adoptions[index]?.[5]) return
        adoptions.splice(index, 1)
        state.ad = adoptions
        saveState(state)
        window.R()
        window.toast('Iklan adopsi dihapus.')
      }
      window.addAd = () => {
        window.__kkAdoptionPhoto = null
        window.open_(
          `<form class="adoption-form" onsubmit="event.preventDefault();adoptionSubmit()"><h2>Pasang Iklan Adopsi</h2><label for="adoption-name">Nama kucing</label><input id="adoption-name" maxlength="60" required placeholder="Contoh: Mochi"><div class="adoption-form-grid"><div><label for="adoption-breed">Ras</label><select id="adoption-breed"><option>Domestik</option><option>Persia</option><option>Anggora</option><option>Lainnya</option></select></div><div><label for="adoption-age">Usia</label><input id="adoption-age" maxlength="30" placeholder="Contoh: 6 Bulan"></div></div><label for="adoption-location">Kota/Lokasi</label><input id="adoption-location" maxlength="80" placeholder="Contoh: Surabaya"><label for="adoption-gender">Jenis kelamin</label><select id="adoption-gender"><option>Jantan</option><option>Betina</option></select><label for="adoption-health">Kondisi kesehatan</label><input id="adoption-health" maxlength="120" placeholder="Contoh: Sehat"><div class="adoption-form-checks"><label><input id="adoption-vaccinated" type="checkbox"> Sudah vaksin</label><label><input id="adoption-sterilized" type="checkbox"> Steril</label></div><label for="adoption-description">Deskripsi singkat</label><textarea id="adoption-description" maxlength="300" rows="3" placeholder="Ceritakan sifat dan kebutuhan kucing"></textarea><label>Foto kucing</label><div class="adoption-photo-field"><div class="upv adoption-photo-preview" id="ad-photo-preview"><span>Pilih foto untuk melihat pratinjau</span></div><label class="btn o s adoption-photo-picker">Pilih foto<input type="file" accept="image/*" capture="environment" onchange="adoptionPhoto(this)"></label><button type="button" class="btn s d adoption-photo-remove" id="ad-photo-remove" hidden onclick="removeAdoptionPhoto()">Hapus foto</button></div><button class="btn w adoption-submit" type="submit">Pasang Iklan Adopsi</button></form>`,
        )
      }
      window.adoptionSubmit = () => {
        const name = document.querySelector('#adoption-name')?.value?.trim()
        if (!name) {
          window.toast('Nama kucing wajib diisi.')
          return
        }
        const health = [
          document.querySelector('#adoption-health')?.value?.trim(),
          document.querySelector('#adoption-vaccinated')?.checked ? 'Sudah Vaksin' : '',
          document.querySelector('#adoption-sterilized')?.checked ? 'Steril' : '',
        ].filter(Boolean).join(' · ')
        if (!Array.isArray(state.ad)) state.ad = []
        state.ad.unshift([
          name,
          document.querySelector('#adoption-breed')?.value || 'Domestik',
          document.querySelector('#adoption-age')?.value?.trim() || 'Belum diketahui',
          document.querySelector('#adoption-location')?.value?.trim() || 'Lokasi belum dicantumkan',
          health || 'Belum dicantumkan',
          1,
          window.__kkAdoptionPhoto,
          0,
          document.querySelector('#adoption-gender')?.value || '',
          document.querySelector('#adoption-description')?.value?.trim() || '',
        ])
        window.__kkAdoptionPhoto = null
        saveState(state)
        window.cl_()
        window.R()
        window.toast('Iklan adopsi berhasil dipasang.')
      }
      window.apply = (name) => {
        const safeName = escapeHtml(name)
        window.open_(
          `<form class="adoption-form adoption-application-form" onsubmit="event.preventDefault();submitAdoption(document.querySelector('#ap_name').dataset.petName)"><h2>Ajukan adopsi · ${safeName}</h2><label for="ap_name">Nama lengkap</label><input id="ap_name" data-pet-name="${safeName}" required><label for="ap_phone">No. HP</label><input id="ap_phone" type="tel" required><label for="ap_reason">Alasan ingin mengadopsi</label><textarea id="ap_reason" rows="3" required></textarea><button class="btn w adoption-submit" type="submit">Kirim Pengajuan</button></form>`,
        )
      }
      window.adopt = () => {
        const savedFilter = state.adoptionFilter === 'Sudah Teradopsi'
          ? 'Teradopsi'
          : state.adoptionFilter
        const activeFilter = adoptionCategories.includes(savedFilter)
          ? savedFilter
          : 'Semua'
        const query = String(state.adoptionQuery ?? '')
        const chips = adoptionCategories.map((category) =>
          `<button type="button" class="chip ${activeFilter === category ? 'on' : ''}" aria-pressed="${activeFilter === category}" onclick="adoptionSetFilter('${category}')">${category}</button>`,
        ).join('')
        const normalizedQuery = query.trim().toLocaleLowerCase('id-ID')
        let visibleCount = 0
        const adoptions = (Array.isArray(state.ad) ? state.ad : [])
          .map((value, index) => ({ value, index }))
          .filter(({ value }) => value && typeof value === 'object')
          .map(({ value, index }) => {
            const adoption = value
            const name = String(adoption[0] ?? 'Kucing')
            const breed = String(adoption[1] ?? 'Domestik')
            const age = String(adoption[2] ?? 'Belum diketahui')
            const location = String(adoption[3] ?? 'Lokasi belum dicantumkan')
            const health = String(adoption[4] ?? '')
            const gender = String(adoption[8] ?? '')
            const adopted = adoption[7] === 1 || adoption[7] === true || adoption[7] === '1'
            const own = Boolean(adoption[5])
            const owner = own ? state.name || 'Iklan Anda' : adoption.ownerName || adoption.authorName || 'Pengguna Komunitas'
            const photo = typeof adoption[6] === 'string' && adoption[6].startsWith('data:image/')
              ? `<img src="${escapeHtml(adoption[6])}" alt="Foto ${escapeHtml(name)}">`
              : `<span class="adoption-photo-fallback" aria-hidden="true">${escapeHtml(name.trim().slice(0, 1).toLocaleUpperCase('id-ID'))}</span>`
            const healthTags = health.split(/[·,;|]/).map((tag) => tag.trim()).filter((tag) => /vaksin|steril/i.test(tag))
            const otherHealthDetails = health.split(/[·,;|]/).map((tag) => tag.trim()).filter((tag) => !/vaksin|steril/i.test(tag))
            const description = String(adoption[9] ?? '').trim() || otherHealthDetails.join(' · ') || 'Informasi kesehatan belum dicantumkan.'
            const searchText = [name, breed, age, location].join(' ').toLocaleLowerCase('id-ID')
            const categoryMatch =
              activeFilter === 'Semua' ||
              (activeFilter === 'Tersedia' && !adopted) ||
              (activeFilter === 'Teradopsi' && adopted) ||
              (activeFilter === 'Jantan' && gender === 'Jantan') ||
              (activeFilter === 'Betina' && gender === 'Betina')
            const isVisible = categoryMatch && (!normalizedQuery || searchText.includes(normalizedQuery))
            if (isVisible) visibleCount += 1
            const status = adopted
              ? '<span class="adoption-status adoption-status--adopted">Teradopsi</span>'
              : '<span class="adoption-status">Tersedia</span>'
            const genderBadge = gender
              ? `<span class="adoption-gender ${gender === 'Betina' ? 'adoption-gender--female' : ''}">${escapeHtml(gender)}</span>`
              : ''
            const healthMarkup = healthTags.map((tag) => `<span class="adoption-health-tag">${escapeHtml(tag)}</span>`).join('')
            const actions = own
              ? `<button type="button" class="btn s adoption-status-toggle" onclick="adoptionToggleStatus(${index})">${adopted ? 'Tandai Tersedia' : 'Tandai Teradopsi'}</button><button type="button" class="adoption-delete" aria-label="Hapus iklan ${escapeHtml(name)}" title="Hapus iklan" onclick="adoptionDelete(${index})"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3" /></svg></button>`
              : adopted
                ? '<span class="adoption-unavailable">Sudah menemukan rumah</span>'
                : `<button type="button" class="btn s adoption-apply" data-pet-name="${escapeHtml(name)}" onclick="apply(this.dataset.petName)">Ajukan Adopsi</button>`
            return `<article class="community-adoption-card" data-category-match="${categoryMatch}" data-search="${escapeHtml(searchText)}" ${isVisible ? '' : 'hidden'}><div class="adoption-photo">${photo}${status}</div><div class="adoption-card-content"><div class="adoption-name-row"><h2>${escapeHtml(name)}</h2>${genderBadge}</div><div class="adoption-metadata">${escapeHtml(breed)} <span>•</span> ${escapeHtml(age)} <span>•</span> ${escapeHtml(location)}</div>${healthMarkup ? `<div class="adoption-health-tags">${healthMarkup}</div>` : ''}<p class="adoption-description">${escapeHtml(description)}</p><footer class="adoption-card-footer"><span class="adoption-owner">${escapeHtml(owner)}</span><div class="adoption-card-actions">${actions}</div></footer></div></article>`
          }).join('')
        const hasAdoptionRecords = (Array.isArray(state.ad) ? state.ad : [])
          .some((adoption) => adoption && typeof adoption === 'object')
        const emptyState = hasAdoptionRecords
          ? '<div class="adoption-no-results">Tidak ada iklan adopsi yang cocok dengan pencarian atau filter ini.</div>'
          : `<div class="adoption-empty-card"><span class="adoption-empty-icon" aria-hidden="true"><svg viewBox="0 0 48 48"><path d="M24 41S6 30 6 17a10 10 0 0 1 18-6 10 10 0 0 1 18 6c0 13-18 24-18 24Z"></path><path d="M15 22c1.5-2 3.5-2 5 0m8 0c1.5-2 3.5-2 5 0M18 29c3 3 9 3 12 0"></path></svg></span><h2>Belum Ada Kucing Siap Adopsi</h2><p>Pasang iklan untuk membantu kucing menemukan rumah penuh kasih.</p><button type="button" class="btn adoption-empty-cta" onclick="addAd()">+ Pasang Iklan Pertama</button></div>`
        return `<section class="adoption-tab" aria-label="Adopsi kucing"><div class="adoption-top-row"><label class="adoption-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"></circle><path d="m16 16 5 5"></path></svg><input type="search" value="${escapeHtml(query)}" placeholder="Cari ras, lokasi, atau nama kucing..." aria-label="Cari ras, lokasi, atau nama kucing" oninput="adoptionSearchChanged(this)"></label></div><div class="adoption-category-filters" role="group" aria-label="Filter kategori">${chips}</div><div class="adoption-list" id="adoption-list">${adoptions}</div><div class="adoption-empty" id="adoption-search-empty" ${visibleCount ? 'hidden' : ''}>${emptyState}</div></section>`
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
      window.removeEventListener('tracker:reset-viewport', resetTrackerViewport)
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
