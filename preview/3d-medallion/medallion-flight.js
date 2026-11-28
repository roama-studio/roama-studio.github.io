/*! © ROAMA. All rights reserved. */
// TASK-0797: the medallion's flight from the hero to its slot.
//   <div data-medallion-anchor></div>   the box it sits in on the first screen (hero)
//   <div data-medallion-slot></div>     the box it docks into (intro section)
//   <roama-medallion data-medallion>    absolute in the document; this script moves it
// Its screen position goes from the anchor's place on the first screen to the middle of the screen, where the slot
// arrives at the end of the flight: so its document position ends exactly on the slot's live rect. It shrinks and turns
// a full turn plus the last 30 degrees to face-on, then sits in the slot and simply scrolls with the page (no
// hand-over, so no jump). Scrolling up plays it back. The cursor glow follows the flight into --boot on <html>
// (the CTA glow), with an amber flash on landing. Reduced motion / no WebGL: it sits in its slot from the start.
import { stillOnly } from './medallion.js'

const YAW_FROM = -30
const YAW_TO = 360
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const clamp = (v) => Math.min(1, Math.max(0, v))

function docRect(el) {
  const r = el.getBoundingClientRect()
  return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }
}

export function flight(el, anchor, slot) {
  const root = document.documentElement
  if (stillOnly()) {
    const img = el.querySelector('img')
    if (img && el.dataset.posterDocked) img.src = new URL(el.dataset.posterDocked, document.baseURI).href // face-on
    slot.append(el)
    el.classList.add('is-docked')
    el.set?.({ yaw: 0, tilt: 0, glow: 1 })
    root.style.setProperty('--boot', '1')
    return
  }
  // One requestAnimationFrame loop (not scroll events): the flight follows a damped copy of the scroll, so a wheel
  // step glides instead of jumping, and the disc keeps turning on its own - a slow idle spin that speeds up with
  // the scroll's speed and eases out. Docked, the spin eases back to face-on (the R always stops level).
  const IDLE = 18 // degrees per second at rest
  const BOOST = 0.1 // extra degrees per second for each px/s of scroll speed
  const MAX_SPIN = 220
  // a stable screen height: the phone's address bar showing/hiding changes innerHeight on every swipe; 100lvh does not
  const probe = document.createElement('div')
  probe.style.cssText = 'position:absolute;left:-9px;top:0;width:1px;height:100lvh;visibility:hidden;pointer-events:none'
  document.body.append(probe)
  const screenH = () => probe.offsetHeight || innerHeight
  let landed = false
  let flashT = 0
  let ps = null // damped progress
  let spin = 0 // the free turn added to the flight's turn (degrees)
  let swapAt = null // when the poster was taken away (the idle spin eases in after it)
  let speed = IDLE
  let lastY = scrollY
  let lastT = performance.now()
  const frame = (now) => {
    requestAnimationFrame(frame)
    const dt = Math.min(0.1, Math.max(0.001, (now - lastT) / 1000))
    lastT = now
    const a = docRect(anchor)
    const s = docRect(slot)
    // the flight ends when the slot's centre reaches the middle of the screen
    const end = Math.max(1, s.y + s.h / 2 - screenH() / 2)
    const p = clamp(scrollY / end)
    if (ps === null) ps = p
    ps += (p - ps) * (1 - Math.exp(-dt * 5)) // damped follow, ~0.5 s to settle
    if (Math.abs(p - ps) < 1e-4) ps = p
    const e = ease(ps)
    // scroll speed -> spin speed (eases out by itself)
    const v = Math.abs(scrollY - lastY) / dt
    lastY = scrollY
    const docked = ps >= 0.995
    const target = docked ? 0 : Math.min(MAX_SPIN, IDLE + v * BOOST)
    speed += (target - speed) * (1 - Math.exp(-dt * (target > speed ? 6 : 1.6)))
    if (docked) {
      const home = Math.round(spin / 360) * 360
      spin += (home - spin) * (1 - Math.exp(-dt * 4))
      if (Math.abs(home - spin) < 0.05) spin = home
    } else if ('swapped' in el.dataset) {
      // it holds the poster's pose through the crossfade, then the spin eases in (held 0.6 s, full after 2 s):
      // the swap poster -> 3D never shows a jump
      if (swapAt === null) swapAt = now
      const r = clamp((now - swapAt - 600) / 1400)
      spin += speed * dt * r * r * (3 - 2 * r)
    }
    const size = a.w + (s.w - a.w) * e
    // screen space: from the anchor at scroll 0 to the slot's screen place at the flight's end; + scrollY = document
    const sx = a.x + a.w / 2
    const sy = a.y + a.h / 2
    const ex = s.x + s.w / 2
    const ey = s.y + s.h / 2 - end
    const cx = sx + (ex - sx) * e
    // position: fixed while it flies (an absolute element is moved by the browser's own scroll a frame before this
    // loop can put it back - that was a visible jitter); settled at the end it moves INTO the slot (same spot, so no
    // pop) and scrolls with the page; scrolling back up takes it out again
    // with a gap (dock at the end, undock only below 0.995) so a touch fling or the phone's address bar changing
    // the screen height never flaps it in and out
    // Its box always keeps the anchor's size and only scale changes it: the 3D canvas is never resized (a resize
    // clears the picture for a frame - that was the flicker), not in flight and not in the slot.
    const base = Math.max(1, a.w)
    const box = `${base}px`
    if (el.style.width !== box) el.style.width = el.style.height = box
    const inSlot = el.parentNode === slot
    if (!inSlot && p === 1 && ps === 1) {
      slot.append(el)
    } else if (inSlot && p < 0.995) {
      document.body.append(el)
    }
    if (el.parentNode === slot) {
      el.style.transform = `scale(${(s.w / base).toFixed(5)})` // absolute at the slot's top left
    } else {
      const cy = sy + (ey - sy) * e + Math.min(scrollY, end) - scrollY
      el.style.transform = `translate3d(${cx - scrollX - size / 2}px, ${cy - size / 2}px, 0) scale(${(size / base).toFixed(5)})`
    }
    el.dataset.mode = el.parentNode === slot ? 'slot' : 'fixed' // read by the preview check
    if (docked && !landed) {
      landed = true
      flashT = now
      el.classList.add('is-docked')
    } else if (ps < 0.98 && landed) {
      landed = false
      el.classList.remove('is-docked')
    }
    const flash = flashT ? Math.max(0, 1 - (now - flashT) / 700) : 0
    const yaw = YAW_FROM + (YAW_TO - YAW_FROM) * e + spin
    el.dataset.yaw = yaw.toFixed(2) // read by the preview check
    el.set?.({ yaw, tilt: 8 * (1 - e), glow: 0.35 + 0.65 * e, flash })
    root.style.setProperty('--boot', e.toFixed(3))
  }
  requestAnimationFrame(frame)
}

export function start() {
  const el = document.querySelector('[data-medallion]')
  const anchor = document.querySelector('[data-medallion-anchor]')
  const slot = document.querySelector('[data-medallion-slot]')
  if (el && anchor && slot) flight(el, anchor, slot)
}
