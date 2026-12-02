// <scene-3d>: drop a 3D Designer model into any site.
//
//   <script type="module" src="/3d/scene-3d/scene-3d.js"></script>
//   <scene-3d src="/3d/scene-3d.json" mode="viewer" label="Hot tub"></scene-3d>
//   <scene-3d src="/3d/scene-3d.json" mode="scroll" length="200"></scene-3d>
//
// Attributes
//   src         the manifest written by `scene-3d web` (default scene-3d.json)
//   mode        viewer (drag to turn, slow auto-turn) | scroll (the section is
//               pinned while the page scroll plays the camera keys)
//   length      scroll: how long it stays pinned, % of the screen height (default 200)
//   scrub       scroll: seconds the view catches up with the page (default 0.6; true = at once;
//               under Lenis smooth scroll the default is true: the page already glides)
//   mobile      screens up to this width (px) load the mobile model (default 768)
//   autorotate  off = no auto-turn in the viewer
//   effects     off = a still: no steam, no halo, a steady glow (e.g. to compare with the poster)
//   contact     off = no contact shadow under the model (the review's poster comparison)
//   label       accessible name
//   flight      choice: seconds of one flight (default 1.8)
//   ease        choice: a GSAP ease of the flight (default power2.inOut)
//
// mode="choice" (TASK-0880): the plan (the poster's view) and the manifest's spots; the site's own buttons call
// el.fly(id) / el.fly(null), a click on a spot's node sends `scene-pick` ({id}), every flight sends `scene-spot`
// ({id, phase: start|end}). Reduced motion: the 3D still loads, a flight is a cut. No WebGL / Save-Data: the
// poster, and fly(id) shows the spot's still picture.
//
// Text inside the element with data-at (e.g. the hero heading) lies over the
// scene and, in a scroll scene, rises out of its own bottom line when the scroll
// reaches data-at (data-span: over how much of the scroll, 0.2). It is real text:
// without JavaScript, before the 3D loads only if it will not, with reduced
// motion, Save-Data or no WebGL it simply stands where the site's CSS puts it.
// Nothing loads until the element comes near the screen. The poster shows
// first and is hidden once the 3D has faded in; with reduced motion, Save-Data or no WebGL the poster stays (a scroll
// scene is then not pinned). GSAP is taken from the page when it is there.
//
// Smooth scroll (Lenis, every client site): the element sees it (window.lenis or
// <html class="lenis">), lets Lenis tell ScrollTrigger about each scroll and does not
// smooth a second time. scene-3d/smooth-scroll.js sets Lenis up for a page.
import { createPlayer } from './player.js'
import { boxAspect, flight, reveal, scrubFor } from './convert.js'

const here = new URL('.', import.meta.url)
const vendor = (path) => new URL(`vendor/${path}`, here).href
const scripts = {}

function script(url) {
  scripts[url] ??= new Promise((ok, fail) => {
    const tag = document.createElement('script')
    tag.src = url
    tag.onload = ok
    tag.onerror = () => fail(new Error(`scene-3d: could not load ${url}`))
    document.head.appendChild(tag)
  })
  return scripts[url]
}

// A choice scene needs only GSAP's tweens (its eases), not ScrollTrigger.
async function loadGsapCore() {
  if (!globalThis.gsap) await script(vendor('gsap/gsap.min.js'))
  return { gsap: globalThis.gsap }
}

async function loadGsap() {
  if (!globalThis.gsap) await script(vendor('gsap/gsap.min.js'))
  if (!globalThis.ScrollTrigger) await script(vendor('gsap/ScrollTrigger.min.js'))
  globalThis.gsap.registerPlugin(globalThis.ScrollTrigger)
  return { gsap: globalThis.gsap, ScrollTrigger: globalThis.ScrollTrigger }
}

async function loadThree() {
  const [THREE, { GLTFLoader }, { DRACOLoader }, { RoomEnvironment }, { OrbitControls }, { HDRLoader },
    { EffectComposer }, { RenderPass }, { ShaderPass }, { UnrealBloomPass }, { OutputPass }] = await Promise.all([
    import(vendor('three/three.module.js')),
    import(vendor('three/addons/loaders/GLTFLoader.js')),
    import(vendor('three/addons/loaders/DRACOLoader.js')),
    import(vendor('three/addons/environments/RoomEnvironment.js')),
    import(vendor('three/addons/controls/OrbitControls.js')),
    import(vendor('three/addons/loaders/HDRLoader.js')),
    import(vendor('three/addons/postprocessing/EffectComposer.js')),
    import(vendor('three/addons/postprocessing/RenderPass.js')),
    import(vendor('three/addons/postprocessing/ShaderPass.js')),
    import(vendor('three/addons/postprocessing/UnrealBloomPass.js')),
    import(vendor('three/addons/postprocessing/OutputPass.js')),
  ])
  return { THREE, GLTFLoader, DRACOLoader, RoomEnvironment, OrbitControls, HDRLoader,
    EffectComposer, RenderPass, ShaderPass, UnrealBloomPass, OutputPass }
}

function hasWebGL() {
  try {
    return !!document.createElement('canvas').getContext('webgl2')
  } catch {
    return false
  }
}

class Scene3DElement extends HTMLElement {
  async connectedCallback() {
    if (this.started) return
    this.started = true
    this.dataset.state = 'loading'
    this.setAttribute('role', 'img')
    if (this.getAttribute('label')) this.setAttribute('aria-label', this.getAttribute('label'))
    const mode = this.mode
    Object.assign(this.style, { display: 'block', position: 'relative', overflow: 'hidden' })
    if (mode === 'scroll' && !this.style.height) this.style.height = '100svh'
    try {
      this.manifestUrl = new URL(this.getAttribute('src') ?? 'scene-3d.json', document.baseURI)
      this.manifest = await (await fetch(this.manifestUrl)).json()
    } catch (error) {
      this.fail(error)
      return
    }
    const m = this.manifest
    if (m.background && !this.style.background) this.style.background = m.background
    if (mode === 'viewer' && !this.style.height && !this.style.aspectRatio) this.style.aspectRatio = String(boxAspect(m, this.clientWidth))
    this.showPoster()
    const saveData = navigator.connection?.saveData === true
    // A choice scene still loads with reduced motion: nothing moves by itself there, a flight becomes a cut.
    if ((this.reduced && mode !== 'choice') || saveData || !hasWebGL()) {
      if (mode === 'scroll') { // a still in the flow, not a pinned screen
        this.style.height = ''
        this.style.aspectRatio = String(m.aspect ?? 1.6)
      }
      this.dataset.state = 'poster'
      this.dispatchEvent(new CustomEvent('scene-poster'))
      return
    }
    this.overlay() // the text waits under its water line for its moment
    const near = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        near.disconnect()
        this.load().catch((error) => this.fail(error))
      }
    }, { rootMargin: '200px' })
    near.observe(this)
  }

  disconnectedCallback() {
    // Pinning moves the element into GSAP's pin-spacer (out and straight back in):
    // clean up only when it has really left the page.
    queueMicrotask(() => {
      if (this.isConnected) return
      this.watch?.disconnect()
      this.trigger?.kill(true)
      this.player?.dispose()
      this.started = false
    })
  }

  get mode() {
    const mode = this.getAttribute('mode')
    return mode === 'scroll' || mode === 'choice' ? mode : 'viewer'
  }

  // TASK-0880 «choice with the view»: fly(id) takes the camera from wherever it is to the spot `id` of the manifest
  // in one continuous flight (fly(null): back to the plan, the poster's view). It returns when the camera has
  // arrived. A new fly() during a flight starts from where the camera is. With reduced motion it is a cut; before the
  // 3D has loaded it is remembered; without WebGL or with Save-Data the poster turns into the spot's still.
  async fly(id = null, { instant = false } = {}) {
    this.spot = id
    this.dispatchEvent(new CustomEvent('scene-spot', { detail: { id, phase: 'start' } }))
    const done = () => this.dispatchEvent(new CustomEvent('scene-spot', { detail: { id, phase: 'end' } }))
    const player = this.player
    if (!player) {
      if (this.dataset.state === 'poster' || this.dataset.state === 'error') this.showStill(id)
      done()
      return
    }
    // the chosen spot lights up as the flight leaves and fades as the camera arrives (no lit table in the view)
    for (const other of Object.keys(player.spots)) player.mark(other, 0)
    const to = id === null ? player.home : player.spots[id]
    if (!to) { done(); return }
    this.tween?.kill()
    if (instant || this.reduced) {
      player.place(to)
      done()
      return
    }
    const path = flight(player.view(), to, (this.manifest.spots ?? []).find((s) => s.id === id)?.lift)
    const state = { u: 0 }
    const seconds = Number(this.getAttribute('flight') ?? 1.8)
    await new Promise((resolve) => {
      this.tween = this.gsap.to(state, {
        u: 1, duration: seconds, ease: this.getAttribute('ease') ?? 'power2.inOut',
        onUpdate: () => { if (id !== null) player.mark(id, 1 - state.u, false); player.place(path(state.u)) },
        onComplete: resolve,
        onInterrupt: resolve,
      })
    })
    if (this.spot === id) done()
  }

  showStill(id) {
    if (!this.poster) return
    const still = id === null ? this.manifest.poster : (this.manifest.spots ?? []).find((s) => s.id === id)?.still
    if (still) this.poster.src = new URL(still, this.manifestUrl).href
  }

  // A click or tap on a spot's node picks it (the site decides what to do: usually fly there); hover lights it.
  listen() {
    const canvas = this.player.canvas
    let hovered = null
    const hover = (id) => {
      if (id === hovered) return
      const player = this.player
      for (const was of hovered === null ? [] : [hovered]) {
        if (was !== this.spot) this.gsap.to({ a: 1 }, { a: 0, duration: 0.25, onUpdate() { player.mark(was, this.targets()[0].a) } })
      }
      hovered = id
      canvas.style.cursor = id === null ? '' : 'pointer'
      if (id !== null && id !== this.spot) this.gsap.to({ a: 0 }, { a: 0.6, duration: 0.25, onUpdate() { player.mark(id, this.targets()[0].a) } })
    }
    canvas.addEventListener('pointermove', (event) => { if (event.pointerType === 'mouse') hover(this.player.pick(event.clientX, event.clientY)) })
    canvas.addEventListener('pointerleave', () => hover(null))
    canvas.addEventListener('click', (event) => {
      const id = this.player.pick(event.clientX, event.clientY)
      if (id !== null) this.dispatchEvent(new CustomEvent('scene-pick', { detail: { id }, bubbles: true }))
    })
  }

  get reduced() {
    return matchMedia('(prefers-reduced-motion: reduce)').matches
  }

  showPoster() {
    if (!this.manifest.poster || this.poster) return
    this.poster = document.createElement('img')
    this.poster.src = new URL(this.manifest.poster, this.manifestUrl).href
    this.poster.alt = ''
    this.poster.decoding = 'async'
    this.poster.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;display:block'
    this.appendChild(this.poster)
  }

  fail(error) {
    this.dataset.state = 'error' // the poster (if any) stays
    for (const text of this.texts ?? []) Object.assign(text.style, { transform: '', clipPath: '', filter: '', opacity: '' })
    console.error(error)
  }

  // Text over a scroll scene: above the canvas, hidden until its moment.
  overlay() {
    this.texts = this.mode === 'scroll' ? [...this.querySelectorAll(':scope > [data-at]')] : []
    for (const text of this.texts) {
      if (getComputedStyle(text).position === 'static') text.style.position = 'relative'
      if (!text.style.zIndex) text.style.zIndex = '2'
    }
    this.showText(0)
  }

  showText(progress) {
    for (const text of this.texts ?? []) {
      const state = reveal(progress, Number(text.dataset.at), Number(text.dataset.span ?? 0.2))
      const under = state.rise * text.offsetHeight
      text.style.transform = under ? `translateY(${under}px)` : ''
      text.style.clipPath = under ? `inset(0 0 ${under}px 0)` : ''
      text.style.filter = state.blur ? `blur(${state.blur}px)` : ''
      text.style.opacity = String(state.opacity)
    }
  }

  async load() {
    const m = this.manifest
    const small = innerWidth <= Number(this.getAttribute('mobile') ?? 768)
    const modelUrl = new URL(small ? m.models.mobile : m.models.desktop, this.manifestUrl).href
    const [lib, motion] = await Promise.all([loadThree(),
      this.mode === 'scroll' ? loadGsap() : this.mode === 'choice' ? loadGsapCore() : null])
    this.player = await createPlayer(lib, this, m, {
      mode: this.mode,
      modelUrl,
      small,
      dracoPath: vendor('draco/'),
      autorotate: this.getAttribute('autorotate') !== 'off',
      effects: this.getAttribute('effects') !== 'off',
      contact: this.getAttribute('contact') !== 'off',
      resolve: (path) => new URL(path, this.manifestUrl).href,
    })
    const canvas = this.player.canvas
    canvas.style.opacity = '0'
    canvas.style.transition = 'opacity 400ms ease'
    requestAnimationFrame(() => { canvas.style.opacity = '1' })
    // The canvas is transparent: once it has faded in, the poster must not show behind a turned model.
    setTimeout(() => { if (this.poster) this.poster.style.visibility = 'hidden' }, 450)
    if (this.mode === 'scroll') this.pin(motion)
    if (this.mode === 'choice') {
      this.gsap = motion.gsap
      this.listen()
      if (this.spot) this.fly(this.spot, { instant: true }) // chosen before the 3D was there
    }
    // On screen the viewer turns and the effects play; off screen nothing renders.
    this.watch = new IntersectionObserver((entries) => this.player.setVisible(entries.some((e) => e.isIntersecting)))
    this.watch.observe(this)
    this.dataset.state = 'ready'
    this.dispatchEvent(new CustomEvent('scene-ready', { detail: this.player }))
  }

  pin({ gsap, ScrollTrigger }) {
    const lenis = globalThis.lenis
    const smooth = !!lenis || document.documentElement.classList.contains('lenis')
    if (lenis?.on && !lenis.scene3dSynced) { // one listener for all the scenes on the page
      lenis.on('scroll', ScrollTrigger.update)
      lenis.scene3dSynced = true
    }
    const state = { progress: 0 }
    const tween = gsap.to(state, {
      progress: 1,
      ease: 'none',
      onUpdate: () => { this.player.seek(state.progress); this.showText(state.progress) },
      scrollTrigger: {
        trigger: this,
        start: 'top top',
        end: `+=${Number(this.getAttribute('length') ?? 200)}%`,
        pin: true,
        scrub: scrubFor(this.getAttribute('scrub'), smooth),
      },
    })
    this.trigger = tween.scrollTrigger
    ScrollTrigger.refresh()
  }
}

if (!customElements.get('scene-3d')) customElements.define('scene-3d', Scene3DElement)
