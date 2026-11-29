// TASK-0627 «word = image»: the shape math of a letter turning into its object.
//
// A shape is a list of rings (outer outline + holes), each ring a list of [x, y]
// points. Both shapes are resampled to the same number of points per ring, rings
// are paired largest with largest (a hole with no partner shrinks to a point),
// each pair is turned to the same direction and rotated so its points start at
// the nearest partner, so the outline flows instead of twisting. No dependencies:
// the player samples the real SVG outlines (getPointAtLength) and calls this.

const fmt = (v) => String(Math.round(v * 1000) / 1000 + 0)

function closedLength(ring) {
  const lengths = [0]
  for (let i = 1; i <= ring.length; i++) {
    const [ax, ay] = ring[i - 1]
    const [bx, by] = ring[i % ring.length]
    lengths.push(lengths[i - 1] + Math.hypot(bx - ax, by - ay))
  }
  return lengths
}

// n points spaced evenly along the closed outline, starting at the first point.
export function resample(ring, n) {
  if (ring.length === 1) return Array.from({ length: n }, () => [...ring[0]])
  const lengths = closedLength(ring)
  const total = lengths[lengths.length - 1]
  const out = []
  let seg = 0
  for (let k = 0; k < n; k++) {
    const at = (total * k) / n
    while (seg < ring.length - 1 && lengths[seg + 1] < at) seg++
    const [ax, ay] = ring[seg]
    const [bx, by] = ring[(seg + 1) % ring.length]
    const span = lengths[seg + 1] - lengths[seg]
    const f = span > 0 ? (at - lengths[seg]) / span : 0
    out.push([ax + (bx - ax) * f, ay + (by - ay) * f])
  }
  return out
}

export function area(ring) {
  let a = 0
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i]
    const [bx, by] = ring[(i + 1) % ring.length]
    a += ax * by - bx * ay
  }
  return a / 2
}

export function centroid(ring) {
  const sx = ring.reduce((s, p) => s + p[0], 0)
  const sy = ring.reduce((s, p) => s + p[1], 0)
  return [sx / ring.length, sy / ring.length]
}

// b turned to a's direction and rotated so b[i] is the best partner of a[i].
function align(a, b) {
  const turned = Math.sign(area(a)) !== Math.sign(area(b)) && area(a) !== 0 && area(b) !== 0 ? [...b].reverse() : b
  let best = 0
  let bestCost = Infinity
  for (let shift = 0; shift < turned.length; shift++) {
    let cost = 0
    for (let i = 0; i < a.length; i++) {
      const [bx, by] = turned[(i + shift) % turned.length]
      cost += (a[i][0] - bx) ** 2 + (a[i][1] - by) ** 2
      if (cost >= bestCost) break
    }
    if (cost < bestCost) {
      bestCost = cost
      best = shift
    }
  }
  return { ring: a.map((_, i) => turned[(i + best) % turned.length]), cost: bestCost }
}

const rotate = ([x, y], angle) => [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)]
const minus = (rings, [cx, cy]) => rings.map((r) => r.map(([x, y]) => [x - cx, y - cy]))

// The morph plan: the letter's rings, the object's rings re-expressed in the letter's frame, and the turn and
// move between them. A shape that is the same form turned (a letter that falls over) turns as a solid body
// instead of squashing through a blob; whatever differs in form blends on the way.
export function plan(fromRings, toRings, n = 96) {
  const bySize = (rings) => rings.map((r) => resample(r, n)).sort((p, q) => Math.abs(area(q)) - Math.abs(area(p)))
  const a = bySize(fromRings)
  const b = bySize(toRings)
  const count = Math.max(a.length, b.length)
  const from = Array.from({ length: count }, (_, i) => a[i] ?? Array.from({ length: n }, () => centroid(b[i])))
  const to = Array.from({ length: count }, (_, i) => b[i] ?? Array.from({ length: n }, () => centroid(a[i])))
  const ca = centroid(from[0])
  const cb = centroid(to[0])
  const fromC = minus(from, ca)
  const toC = minus(to, cb)
  const tries = []
  for (let step = -12; step <= 12; step++) {
    const angle = (step * Math.PI) / 12 // every 15 degrees
    const back = toC.map((r) => r.map((p) => rotate(p, -angle)))
    let cost = 0
    const rings = back.map((r, i) => {
      if (!a[i] || !b[i]) return r
      const aligned = align(fromC[i], r)
      cost += aligned.cost
      return aligned.ring
    })
    tries.push({ step, angle, rings, cost })
  }
  // Equal fits (a symmetric bar fits turned either way): the smaller turn, then the turn that tips the shape
  // towards where it moves - a letter falling to the right turns its top to the right.
  const least = Math.min(...tries.map((x) => x.cost))
  const towards = Math.sign(cb[0] - ca[0]) || 1
  const straight = tries.find((x) => x.step === 0)
  // A turn only when it is really the same form turned (fits 4x better); a different form (a letter becoming a
  // tea bag) blends upright - spinning it would only look like a mistake.
  const best = least > straight.cost * 0.25 ? straight : tries.filter((x) => x.cost <= least * 1.001 + 1e-6)
    .sort((p, q) => Math.abs(p.step) - Math.abs(q.step) || Math.sign(q.step) * towards - Math.sign(p.step) * towards)[0]
  // A turn has one fixed point (the corner a falling letter pivots on): R(ca - P) + P = cb.
  let pivot = null
  if (best.angle !== 0) {
    const c = Math.cos(best.angle)
    const s = Math.sin(best.angle)
    const [rx, ry] = rotate(ca, best.angle)
    const [ux, uy] = [cb[0] - rx, cb[1] - ry] // (I - R) P = cb - R ca
    const [m11, m12, m21, m22] = [1 - c, s, -s, 1 - c]
    const det = m11 * m22 - m12 * m21
    pivot = [(ux * m22 - m12 * uy) / det, (m11 * uy - m21 * ux) / det]
  }
  return { from: fromC, to: best.rings, angle: best.angle, start: ca, end: cb, pivot, length: count }
}

// The in-between shape at t (0 = the letter, 1 = the object).
export function at(morph, t) {
  return morph.from.map((ring, r) => ring.map(([x, y], i) => {
    const [tx, ty] = morph.to[r][i]
    const [bx, by] = [x + (tx - x) * t, y + (ty - y) * t] // the form, blended in the letter's own frame
    if (!morph.pivot) {
      return [bx + morph.start[0] + (morph.end[0] - morph.start[0]) * t,
        by + morph.start[1] + (morph.end[1] - morph.start[1]) * t]
    }
    const [px, py] = morph.pivot
    const [rx, ry] = rotate([bx + morph.start[0] - px, by + morph.start[1] - py], morph.angle * t)
    return [rx + px, ry + py]
  }))
}

export function pathData(rings) {
  return rings.map((ring) => ring.map(([x, y], i) => `${i ? 'L' : 'M'}${fmt(x)} ${fmt(y)}`).join('') + 'Z').join('')
}

// Absolute path data split into its subpaths (svgprep writes absolute commands).
export function subpaths(d) {
  return String(d).trim().split(/(?=M)/).map((s) => s.trim()).filter(Boolean)
}
