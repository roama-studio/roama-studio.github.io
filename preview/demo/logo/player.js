// Logo Creator web player: plays a motion spec on an inline logo SVG.
//
//   import { createLogoAnimation } from './player.js'
//   const logo = createLogoAnimation(svgElement, spec, { gsap, trigger: 'visible' })
//   logo.replay()
//
// GSAP is the clock (play, pause, seek, loop, scroll triggers); every frame is
// computed by motion.js, the same math the video and Blender renderers use.
// Works with any normalized logo SVG (elements marked data-el) on any page.
import { cameraProgress, effectProgress, elementScale, fadeOutFactor, state, sweepReveal } from './motion.js'
import { at, pathData, plan, subpaths } from './morph.js'

const NS = 'http://www.w3.org/2000/svg'
const SHAPES = 'path, circle, rect, ellipse, line, polyline, polygon'
let instances = 0

function bboxIn(el) {
  // The element's box in its parent's coordinates (its own transform applied).
  const b = el.getBBox()
  const t = el.transform?.baseVal?.consolidate?.()
  if (!t) return { x: b.x, y: b.y, width: b.width, height: b.height }
  const m = t.matrix
  const pts = [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]
    .map(([x, y]) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f])
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
}

// The element in `source` at the same position as `el` in its copy `copy`.
function findTwin(source, copy, el) {
  const path = []
  for (let node = el; node !== copy; node = node.parentNode) path.unshift([...node.parentNode.children].indexOf(node))
  return path.reduce((node, i) => node.children[i], source)
}

function clipRect(box, r, direction) {
  // The visible part of the element box while it is revealed (r: 0..1).
  const hide = 1 - r
  switch (direction) {
    case 'down': return [box.x, box.y, box.width, box.height * r]
    case 'left': return [box.x + box.width * hide, box.y, box.width * r, box.height]
    case 'right': return [box.x, box.y, box.width * r, box.height]
    case 'center': return [box.x + box.width * hide / 2, box.y + box.height * hide / 2, box.width * r, box.height * r]
    default: return [box.x, box.y + box.height * hide, box.width, box.height * r] // up
  }
}

export function createLogoAnimation(svg, spec, options = {}) {
  const gsap = options.gsap ?? globalThis.gsap
  if (!gsap) throw new Error('Logo Creator: GSAP is required (pass { gsap } or load gsap.min.js)')
  const id = `lc${++instances}`
  const [lx, ly, lw, lh] = spec.canvas.logo_bbox
  const cx = lx + lw / 2
  const cy = ly + lh / 2
  const unit = lw // x, y, z and blur are fractions of the logo width

  let defs = svg.querySelector(':scope > defs')
  if (!defs) {
    defs = document.createElementNS(NS, 'defs')
    svg.insertBefore(defs, svg.firstChild)
  }
  const camera = document.createElementNS(NS, 'g')
  camera.setAttribute('data-camera', '')
  const wrappers = [...svg.querySelectorAll(':scope > [data-el]')]
  svg.insertBefore(camera, wrappers[0] ?? null)

  const items = []
  const byIndex = new Map()
  for (const wrapper of wrappers) {
    const anim = document.createElementNS(NS, 'g')
    anim.setAttribute('data-anim', wrapper.dataset.el)
    camera.appendChild(anim)
    anim.appendChild(wrapper)
    byIndex.set(wrapper.dataset.el, { wrapper, anim })
  }

  for (const layer of spec.layers) {
    const reveal = layer.reveal ?? { type: 'none' }
    for (const element of layer.elements) {
      const found = byIndex.get(element.id.replace(/^el-/, ''))
      if (!found) continue
      const item = { layer, element, ...found, mode: 'none' }
      if (reveal.type === 'draw') {
        const shapes = [...found.wrapper.querySelectorAll(SHAPES)]
        const stroked = shapes.filter((s) => {
          const cs = getComputedStyle(s)
          return cs.stroke !== 'none' && parseFloat(cs.strokeWidth) > 0
        })
        if (stroked.length) {
          item.mode = 'draw'
          item.stroked = stroked
          item.filled = shapes.filter((s) => getComputedStyle(s).fill !== 'none')
          for (const s of stroked) {
            s.setAttribute('pathLength', '1')
            s.style.strokeDasharray = '1 1'
          }
        }
        // A filled shape in a draw reveal simply fades in whole: cut from its
        // centre it read as a grey wedge (TASK-0132).
      } else if (reveal.type === 'mask' || reveal.type === 'clip') {
        item.mode = 'clip'
        item.direction = reveal.direction ?? 'up'
      }
      if ((spec.effects ?? []).some((e) => e.type === 'sweep' && e.target === element.id)) {
        // TASK-0778 shadow sweep: the shape is uncovered by a rect on the element itself (its own user space),
        // so it works with any reveal of its layer.
        const box = found.wrapper.getBBox()
        const clip = document.createElementNS(NS, 'clipPath')
        clip.id = `${id}-sweep-${element.id}`
        clip.setAttribute('clipPathUnits', 'userSpaceOnUse')
        const rect = document.createElementNS(NS, 'rect')
        clip.appendChild(rect)
        defs.appendChild(clip)
        item.sweep = { box, rect, url: `url(#${clip.id})`,
          direction: spec.effects.find((e) => e.type === 'sweep' && e.target === element.id).direction ?? 'right' }
      }
      if (item.mode === 'clip') {
        item.box = bboxIn(found.wrapper)
        const clip = document.createElementNS(NS, 'clipPath')
        clip.id = `${id}-clip-${element.id}`
        clip.setAttribute('clipPathUnits', 'userSpaceOnUse')
        item.rect = document.createElementNS(NS, 'rect')
        clip.appendChild(item.rect)
        defs.appendChild(clip)
        item.clipUrl = `url(#${clip.id})`
      }
      items.push(item)
    }
  }

  // Light sweep: a soft band of light, clipped to the logo's own shapes.
  const sweeps = (spec.effects ?? []).filter((e) => e.type === 'light_sweep').map((effect, n) => {
    const targets = items.filter((i) => effect.target === 'all' || !effect.target || i.layer.role === effect.target)
    // A mask of white copies of the logo's shapes (strokes stay strokes); a
    // clipPath would ignore strokes and references to groups.
    const clip = document.createElementNS(NS, 'mask')
    clip.id = `${id}-sweep-mask-${n}`
    clip.setAttribute('maskUnits', 'userSpaceOnUse')
    clip.setAttribute('x', String(lx - lw))
    clip.setAttribute('y', String(ly - lh))
    clip.setAttribute('width', String(lw * 3))
    clip.setAttribute('height', String(lh * 3))
    for (const t of targets) {
      const copy = t.wrapper.cloneNode(true)
      copy.removeAttribute('id')
      copy.removeAttribute('data-el')
      copy.removeAttribute('opacity')
      copy.style.opacity = ''
      for (const el of [copy, ...copy.querySelectorAll('*')]) {
        el.removeAttribute('id')
        const source = el === copy ? t.wrapper : null
        if (el.matches(SHAPES) || source) {
          const cs = getComputedStyle(el.matches(SHAPES) ? findTwin(t.wrapper, copy, el) : t.wrapper)
          if (cs.fill !== 'none') el.setAttribute('fill', '#fff')
          if (cs.stroke !== 'none') el.setAttribute('stroke', '#fff')
          el.style.fill = ''
          el.style.stroke = ''
        }
      }
      clip.appendChild(copy)
    }
    const band = lw * 0.35
    const gradient = document.createElementNS(NS, 'linearGradient')
    gradient.id = `${id}-sweep-${n}`
    gradient.setAttribute('gradientUnits', 'userSpaceOnUse')
    gradient.setAttribute('y1', String(cy))
    gradient.setAttribute('y2', String(cy))
    gradient.setAttribute('gradientTransform', `rotate(${effect.angle ?? 20} ${cx} ${cy})`)
    const a = effect.intensity ?? 0.5
    const color = effect.color ?? '#ffffff'
    for (const [offset, alpha] of [[0, 0], [0.5, a], [1, 0]]) {
      const stop = document.createElementNS(NS, 'stop')
      stop.setAttribute('offset', String(offset))
      stop.setAttribute('stop-color', color)
      stop.setAttribute('stop-opacity', String(alpha))
      gradient.appendChild(stop)
    }
    defs.append(clip, gradient)
    const group = document.createElementNS(NS, 'g')
    group.setAttribute('mask', `url(#${clip.id})`)
    const rect = document.createElementNS(NS, 'rect')
    rect.setAttribute('x', String(lx - lw))
    rect.setAttribute('y', String(ly - lh))
    rect.setAttribute('width', String(lw * 3))
    rect.setAttribute('height', String(lh * 3))
    rect.setAttribute('fill', `url(#${gradient.id})`)
    rect.style.mixBlendMode = 'screen'
    group.appendChild(rect)
    group.style.display = 'none'
    camera.appendChild(group)
    return { effect, group, gradient, band }
  })
  const glows = (spec.effects ?? []).filter((e) => e.type === 'glow')

  // «Word = image» (TASK-0627): ONE letter turns into its object. The real outlines
  // are sampled once in logo coordinates; morph.js computes the in-between shape.
  const STEPS = 240
  const rootCTM = svg.getScreenCTM?.()
  function outline(wrapper) {
    const rings = []
    for (const shape of wrapper.querySelectorAll(SHAPES)) {
      if (typeof shape.getTotalLength !== 'function') continue
      const pieces = shape.tagName.toLowerCase() === 'path'
        ? subpaths(shape.getAttribute('d')).map((d) => {
          const piece = document.createElementNS(NS, 'path')
          piece.setAttribute('d', d)
          if (shape.getAttribute('transform')) piece.setAttribute('transform', shape.getAttribute('transform'))
          shape.parentNode.insertBefore(piece, shape)
          return piece
        })
        : [shape]
      for (const piece of pieces) {
        const m = rootCTM && piece.getScreenCTM ? rootCTM.inverse().multiply(piece.getScreenCTM()) : null
        const total = piece.getTotalLength()
        const ring = []
        for (let k = 0; k < STEPS; k++) {
          const p = piece.getPointAtLength((total * k) / STEPS)
          ring.push(m ? [m.a * p.x + m.c * p.y + m.e, m.b * p.x + m.d * p.y + m.f] : [p.x, p.y])
        }
        if (total > 0) rings.push(ring)
        if (piece !== shape) piece.remove()
      }
    }
    return rings
  }
  const fillOf = (wrapper) => {
    const shape = [...wrapper.querySelectorAll(SHAPES)].find((s) => getComputedStyle(s).fill !== 'none')
    return shape ? getComputedStyle(shape).fill : 'currentColor'
  }
  const morphs = (spec.effects ?? []).filter((e) => e.type === 'morph').map((effect) => {
    const from = byIndex.get(effect.target.replace(/^el-/, ''))
    const to = byIndex.get(effect.to.replace(/^el-/, ''))
    if (!from || !to) return null
    const path = document.createElementNS(NS, 'path')
    path.setAttribute('data-morph', '')
    path.setAttribute('fill-rule', 'evenodd')
    path.style.display = 'none'
    camera.appendChild(path)
    return { effect, from, to, path, pairs: plan(outline(from.wrapper), outline(to.wrapper), 160),
      fromFill: fillOf(from.wrapper), toFill: fillOf(to.wrapper) }
  }).filter(Boolean)

  let pxPerUnit = 1
  function measure() {
    const rect = svg.getBoundingClientRect()
    const vb = svg.viewBox.baseVal
    pxPerUnit = vb && vb.width ? Math.min(rect.width / vb.width, rect.height / vb.height) || 1 : 1
  }
  measure()

  function render(t) {
    for (const item of items) {
      const s = state(item.layer, item.element, spec, t)
      const [ox, oy] = item.layer.origin
      const persp = 'z' in s ? 1 / Math.max(1 - s.z, 0.2) : 1
      const turn = 'rotate_y' in s ? Math.cos((s.rotate_y * Math.PI) / 180) : 1
      const sx = s.scale * persp * turn
      const sy = s.scale * persp
      const dx = s.x * unit
      const dy = s.y * unit
      const parts = []
      if (!(dx === 0 && dy === 0 && s.rotate === 0 && sx === 1 && sy === 1)) {
        parts.push(`translate(${ox + dx} ${oy + dy}) rotate(${s.rotate}) scale(${sx} ${sy}) translate(${-ox} ${-oy})`)
      }
      const extra = elementScale(spec, item.element.id, t) // TASK-0778 grow / pulse, applied to the element first
      if (extra) {
        const [gx, gy, px, py] = extra
        parts.push(`translate(${px} ${py}) scale(${gx} ${gy}) translate(${-px} ${-py})`)
      }
      if (parts.length) item.anim.setAttribute('transform', parts.join(' '))
      else item.anim.removeAttribute('transform')
      if (item.sweep) {
        const r = sweepReveal(spec, item.element.id, t)
        if (r >= 1) {
          item.wrapper.removeAttribute('clip-path')
        } else {
          const [x, y, w, h] = clipRect(item.sweep.box, r, item.sweep.direction)
          item.sweep.rect.setAttribute('x', String(x))
          item.sweep.rect.setAttribute('y', String(y))
          item.sweep.rect.setAttribute('width', String(Math.max(w, 0)))
          item.sweep.rect.setAttribute('height', String(Math.max(h, 0)))
          item.wrapper.setAttribute('clip-path', item.sweep.url)
        }
      }
      item.anim.style.opacity = s.opacity >= 1 ? '' : String(s.opacity)
      const filters = []
      if (s.blur > 0) filters.push(`blur(${(s.blur * unit * pxPerUnit).toFixed(2)}px)`)
      for (const glow of glows) {
        if (glow.target && glow.target !== 'all' && glow.target !== item.layer.role) continue
        const p = effectProgress(glow, t)
        if (p === null) continue
        const alpha = (glow.intensity ?? 0.4) * Math.sin(Math.PI * p)
        if (alpha > 0.001) {
          const color = glow.color ?? getComputedStyle(item.wrapper.querySelector(SHAPES) ?? item.wrapper).fill
          const tinted = `color-mix(in srgb, ${color} ${(alpha * 100).toFixed(1)}%, transparent)`
          filters.push(`drop-shadow(0 0 ${(0.02 * unit * pxPerUnit).toFixed(1)}px ${tinted})`)
        }
      }
      item.anim.style.filter = filters.join(' ')
      if (item.mode === 'draw') {
        for (const shape of item.stroked) shape.style.strokeDashoffset = String(1 - s.reveal)
        const fillIn = Math.min(Math.max((s.reveal - 0.55) / 0.45, 0), 1)
        for (const shape of item.filled) shape.style.fillOpacity = fillIn >= 1 ? '' : String(fillIn)
      } else if (item.mode === 'clip') {
        if (s.reveal >= 1) {
          item.anim.removeAttribute('clip-path')
        } else {
          const [x, y, w, h] = clipRect(item.box, s.reveal, item.direction)
          item.rect.setAttribute('x', String(x))
          item.rect.setAttribute('y', String(y))
          item.rect.setAttribute('width', String(Math.max(w, 0)))
          item.rect.setAttribute('height', String(Math.max(h, 0)))
          item.anim.setAttribute('clip-path', item.clipUrl)
        }
      }
    }
    for (const sweep of sweeps) {
      const p = effectProgress(sweep.effect, t)
      if (p === null) {
        sweep.group.style.display = 'none'
        continue
      }
      const x = lx - sweep.band + (lw + 2 * sweep.band) * p
      sweep.gradient.setAttribute('x1', String(x - sweep.band / 2))
      sweep.gradient.setAttribute('x2', String(x + sweep.band / 2))
      sweep.group.style.display = ''
    }
    for (const morph of morphs) {
      const { start, duration } = morph.effect
      const before = t < start
      const after = t >= start + duration
      morph.from.wrapper.style.visibility = before ? '' : 'hidden'
      morph.to.wrapper.style.visibility = after ? '' : 'hidden'
      if (before || after) {
        morph.path.style.display = 'none'
        continue
      }
      const p = effectProgress(morph.effect, t) ?? 0
      morph.path.setAttribute('d', pathData(at(morph.pairs, p)))
      morph.path.style.fill = (morph.fromFill === morph.toFill ? morph.fromFill
        : `color-mix(in srgb, ${morph.toFill} ${(p * 100).toFixed(1)}%, ${morph.fromFill})`)
      const factor = fadeOutFactor(spec, t)
      morph.path.style.opacity = factor >= 1 ? '' : String(factor)
      morph.path.style.display = ''
    }
    const camera_ = spec.camera ?? { move: 'none' }
    const rest = 1 - cameraProgress(spec, t)
    const amount = camera_.amount ?? 0.05
    let transform = ''
    if (rest > 0) {
      if (camera_.move === 'dolly_in') transform = `translate(${cx} ${cy}) scale(${1 - amount * rest}) translate(${-cx} ${-cy})`
      if (camera_.move === 'dolly_out') transform = `translate(${cx} ${cy}) scale(${1 + amount * rest}) translate(${-cx} ${-cy})`
      if (camera_.move === 'rise') transform = `translate(0 ${amount * unit * rest})`
      if (camera_.move === 'drift') transform = `translate(${amount * unit * 0.5 * rest} 0)`
      if (camera_.move === 'orbit') {
        const turn = Math.cos((((camera_.angle ?? 10) * rest) * Math.PI) / 180)
        transform = `translate(${cx} ${cy}) scale(${turn} 1) translate(${-cx} ${-cy})`
      }
    }
    if (transform) camera.setAttribute('transform', transform)
    else camera.removeAttribute('transform')
  }

  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const reducedMode = options.reducedMotion ?? 'auto'
  const clock = { t: 0 }
  const timeline = gsap.timeline({
    paused: true,
    repeat: options.loop ? -1 : 0,
    repeatDelay: options.loopDelay ?? 0.8,
    onComplete: options.onComplete,
  })
  timeline.to(clock, { t: spec.duration, duration: spec.duration, ease: 'none', onUpdate: () => render(clock.t) })

  let observer = null
  let resize = null
  if (typeof ResizeObserver === 'function') {
    resize = new ResizeObserver(() => { measure(); render(clock.t) })
    resize.observe(svg)
  }

  const controller = {
    timeline,
    duration: spec.duration,
    play() { if (!(reduced && reducedMode === 'auto')) timeline.play() },
    pause() { timeline.pause() },
    replay() {
      if (reduced && reducedMode === 'auto') return
      clock.t = 0
      render(0)
      timeline.restart()
    },
    seek(t) {
      timeline.pause()
      timeline.seek(t)
      clock.t = t
      render(t)
    },
    destroy() {
      timeline.kill()
      observer?.disconnect()
      resize?.disconnect()
    },
  }

  if (reduced && reducedMode === 'auto') {
    // Reduced motion: the finished logo, no movement.
    clock.t = spec.duration
    render(spec.duration)
    return controller
  }
  render(0)
  const trigger = options.trigger ?? 'load'
  if (trigger === 'load') {
    timeline.play()
  } else if (trigger === 'visible' && typeof IntersectionObserver === 'function') {
    observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        timeline.play()
        observer.disconnect()
      }
    }, { threshold: options.threshold ?? 0.35 })
    observer.observe(svg)
  }
  return controller
}
