// The motion-spec math, line for line the same as engine/easing.py and
// engine/sampling.py, so the web, the video and Blender move identically.
// No dependencies: runs in browsers and in Node.

export const NAMED = {
  linear: [0, 0, 1, 1],
  'sine.in': [0.12, 0, 0.39, 0],
  'sine.out': [0.61, 1, 0.88, 1],
  'sine.inOut': [0.37, 0, 0.63, 1],
  'power2.in': [0.55, 0.085, 0.68, 0.53],
  'power2.out': [0.25, 0.46, 0.45, 0.94],
  'power2.inOut': [0.455, 0.03, 0.515, 0.955],
  'power3.in': [0.55, 0.055, 0.675, 0.19],
  'power3.out': [0.215, 0.61, 0.355, 1],
  'power3.inOut': [0.645, 0.045, 0.355, 1],
  'power4.out': [0.165, 0.84, 0.44, 1],
  'power4.inOut': [0.77, 0, 0.175, 1],
  'expo.in': [0.95, 0.05, 0.795, 0.035],
  'expo.out': [0.19, 1, 0.22, 1],
  'expo.inOut': [1, 0, 0, 1],
  'circ.out': [0.075, 0.82, 0.165, 1],
  'back.out': [0.34, 1.36, 0.64, 1],
  'back.outSoft': [0.3, 1.18, 0.6, 1],
  smooth: [0.32, 0.72, 0, 1],
}

const BEZIER = /^cubic-bezier\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)$/

export function points(name) {
  if (NAMED[name]) return NAMED[name]
  const m = BEZIER.exec(String(name).trim())
  if (m) return m.slice(1).map(Number)
  throw new Error(`unknown ease: ${name}`)
}

function bezier([x1, y1, x2, y2]) {
  const coord = (t, a, b) => 3 * a * (1 - t) ** 2 * t + 3 * b * (1 - t) * t ** 2 + t ** 3
  const slope = (t, a, b) => 3 * a * (1 - t) ** 2 + 6 * (b - a) * (1 - t) * t + 3 * (1 - b) * t ** 2
  function solveT(x) {
    let t = x
    for (let i = 0; i < 8; i++) {
      const dx = coord(t, x1, x2) - x
      const d = slope(t, x1, x2)
      if (Math.abs(dx) < 1e-7) return t
      if (Math.abs(d) < 1e-6) break
      t -= dx / d
    }
    let lo = 0
    let hi = 1
    t = x
    for (let i = 0; i < 60; i++) {
      const v = coord(t, x1, x2)
      if (Math.abs(v - x) < 1e-7) break
      if (v < x) lo = t
      else hi = t
      t = (lo + hi) / 2
    }
    return t
  }
  return (x) => (x <= 0 ? 0 : x >= 1 ? 1 : coord(solveT(x), y1, y2))
}

const cache = new Map()
export function ease(name) {
  if (!cache.has(name)) cache.set(name, bezier(points(name)))
  return cache.get(name)
}

export const IDENTITY = { opacity: 1, x: 0, y: 0, z: 0, scale: 1, rotate: 0, rotate_y: 0, blur: 0 }
const BASE = ['opacity', 'x', 'y', 'scale', 'rotate', 'blur']
const round6 = (v) => Math.round(v * 1e6) / 1e6

export function progress(start, duration, easeName, t) {
  if (duration <= 0) return t >= start ? 1 : 0
  return ease(easeName)(Math.min(Math.max((t - start) / duration, 0), 1))
}

export function fadeOutFactor(spec, t) {
  const f = spec.fade_out
  if (!f) return 1
  return 1 - progress(f.start, f.duration, f.ease ?? 'sine.inOut', t)
}

export function state(layer, element, spec, t) {
  const p = progress(element.start, element.duration, layer.ease, t)
  const from = layer.from
  const keys = [...BASE, ...['z', 'rotate_y'].filter((k) => k in from)]
  const out = {}
  for (const key of keys) {
    const a = key in from ? from[key] : IDENTITY[key]
    const v = a + (IDENTITY[key] - a) * p
    out[key] = Math.abs(v - IDENTITY[key]) > 1e-9 ? round6(v) : IDENTITY[key]
  }
  if (element.offset) {
    out.x = round6(out.x + element.offset[0] * (1 - p))
    out.y = round6(out.y + element.offset[1] * (1 - p))
  }
  const reveal = layer.reveal ?? { type: 'none' }
  out.reveal = reveal.type === 'none' || p >= 1 ? 1 : round6(p)
  const factor = fadeOutFactor(spec, t)
  if (factor < 1) out.opacity = round6(out.opacity * factor)
  return out
}

export function effectProgress(effect, t) {
  if (t < effect.start || t > effect.start + effect.duration) return null
  return progress(effect.start, effect.duration, effect.ease ?? 'sine.inOut', t)
}

export function cameraProgress(spec, t) {
  // The camera arrives when the final hold begins: the hold never moves.
  const camera = spec.camera ?? { move: 'none' }
  if (camera.move === 'none') return 0
  const end = spec.hold?.start || spec.duration
  return progress(0, end, camera.ease ?? 'sine.inOut', t)
}

// TASK-0778 grow / pulse: the extra scale of one element [sx, sy, origin x, origin y], null when there is none.
// Line for line engine/sampling.py element_scale.
export function elementScale(spec, elementId, t) {
  for (const effect of spec.effects ?? []) {
    if (effect.target !== elementId || (effect.type !== 'grow' && effect.type !== 'pulse')) continue
    let sx
    let sy
    if (effect.type === 'grow') {
      const p = progress(effect.start, effect.duration, effect.ease ?? 'back.outSoft', t)
      const k = effect.from + (1 - effect.from) * p
      ;[sx, sy] = effect.axis === 'x' ? [k, 1] : [1, k]
    } else {
      const p = effectProgress(effect, t)
      if (p === null) continue
      sx = sy = 1 + effect.amount * Math.sin(Math.PI * p)
    }
    sx = round6(sx)
    sy = round6(sy)
    if (Math.abs(sx - 1) < 1e-9 && Math.abs(sy - 1) < 1e-9) continue
    return [sx, sy, effect.origin[0], effect.origin[1]]
  }
  return null
}

// TASK-0778 sweep: how much of the element is revealed (0 before its beat, 1 after), null without a sweep.
export function sweepReveal(spec, elementId, t) {
  for (const effect of spec.effects ?? []) {
    if (effect.type === 'sweep' && effect.target === elementId) {
      const p = progress(effect.start, effect.duration, effect.ease ?? 'power2.inOut', t)
      return round6(Math.min(Math.max(p, 0), 1))
    }
  }
  return null
}
