/*! © ROAMA. All rights reserved. */
// TASK-0797: <roama-medallion> - the ROAMA medallion (dark metal, cream R, amber cursor) as a small three.js
// player. It only draws: where it stands, how big it is and how it turns is set from outside
// (medallion-flight.js) through el.set({ yaw, tilt, glow, flash }).
//   yaw   degrees about the vertical axis (0 = the R faces the viewer; the R never tilts sideways)
//   tilt  degrees forward/back (small, for the hero pose)
//   glow  0..1 the cursor's amber light
//   flash 0..1 a short amber flash on landing
// Without WebGL, with reduced motion or Save-Data it never loads three: the poster <img> inside stays.
// three.js comes from the site's own copy (/3d/scene-3d/vendor), never a CDN; the player never touches /3d/.

// relative to this file (../3d/scene-3d/vendor/): the same build works at the site root and under /preview/ - an
// absolute '/3d/...' 404s on /preview/ and the medallion stays a still poster (Owner 29.11 «не крутиться»)
const VENDOR = new URL('../3d/scene-3d/vendor/', import.meta.url).href
const MODEL = new URL('./medallion.glb', import.meta.url).href // works wherever the folder is published
const AMBER = 0xffc83d

function hasWebGL() {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch {
    return false
  }
}

// a gap for the browser between the heavy steps (one long block would freeze the scroll and the film)
const breathe = () => new Promise((resolve) => {
  if ('requestIdleCallback' in window) requestIdleCallback(() => resolve(), { timeout: 300 })
  else setTimeout(resolve, 16)
})

// the page has loaded (fonts, first pictures) and the main thread had a quiet moment - or the site's preloader asked
// for the medallion now (startNow): then its heavy start runs behind the preloader instead of after it
let kick
const kicked = new Promise((resolve) => { kick = resolve })
function afterStart() {
  return Promise.race([kicked, quiet()])
}
function quiet() {
  const loaded = document.readyState === 'complete'
    ? Promise.resolve()
    : new Promise((resolve) => addEventListener('load', resolve, { once: true }))
  return loaded
    .then(() => new Promise((resolve) => setTimeout(resolve, 400)))
    .then(() => new Promise((resolve) => {
      if ('requestIdleCallback' in window) requestIdleCallback(() => resolve(), { timeout: 2000 })
      else setTimeout(resolve, 200)
    }))
}

export function stillOnly() {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const saveData = navigator.connection?.saveData === true
  return reduced || saveData || !hasWebGL()
}

class RoamaMedallion extends HTMLElement {
  constructor() {
    super()
    this.state = { yaw: -30, tilt: 8, glow: 0.35, flash: 0 }
    this.dirty = true
    this.ready = false
  }

  connectedCallback() {
    this.dirty = true
    if (this.started) return
    this.started = true
    if (stillOnly()) {
      this.dataset.still = ''
      return
    }
    // load when the element comes near the screen - and not before the page has loaded and gone quiet: the poster
    // (the same pose) stands in meanwhile, so the first seconds of the page are not spent on three.js
    // (Owner 29.11: «сайт маленько провисає поначалу» - ~2 MB of three + the shaders ran during the page's own start)
    const io = new IntersectionObserver((list) => {
      if (list.some((e) => e.isIntersecting)) {
        io.disconnect()
        afterStart().then(() => this.load()).catch((err) => {
          console.warn('[roama-medallion] stays a poster:', err?.message || err)
          this.dataset.still = ''
          this.dispatchEvent(new Event('medallion-still'))
        })
      }
    }, { rootMargin: '200px' })
    io.observe(this)
  }

  // TASK-0797 (Owner 29.11 «може прелоадер ... бути довшим»): the preloader starts the player at once and waits
  // for ready() so the glb decode / shader compile / first frames happen behind it
  startNow() {
    kick()
  }

  // resolves when the 3D medallion has drawn its first frame (or will never: a still) - never rejects
  whenReady() {
    if ('still' in this.dataset || this.ready) return Promise.resolve()
    return new Promise((resolve) => {
      this.addEventListener('medallion-ready', () => resolve(), { once: true })
      this.addEventListener('medallion-still', () => resolve(), { once: true })
    })
  }

  disconnectedCallback() {
    // the flight moves the element into its slot and back: only a real removal stops the player
    queueMicrotask(() => {
      if (this.isConnected) return
      this.ro?.disconnect()
      this.renderer?.setAnimationLoop(null)
    })
  }

  // the flight calls set() once per animation frame and the picture is drawn right then: one render per frame,
  // from one place (no second loop drawing a frame behind)
  set(next) {
    Object.assign(this.state, next)
    this.dirty = true
    if (this.draw) this.draw()
  }

  async load() {
    const [THREE, { GLTFLoader }, { DRACOLoader }, { RoomEnvironment }] = await Promise.all([
      import(VENDOR + 'three/three.module.js'),
      import(VENDOR + 'three/addons/loaders/GLTFLoader.js'),
      import(VENDOR + 'three/addons/loaders/DRACOLoader.js'),
      import(VENDOR + 'three/addons/environments/RoomEnvironment.js'),
    ])
    await breathe()
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.NeutralToneMapping // the brand colours stay exact (cream, amber)
    renderer.toneMappingExposure = 1.05
    renderer.setClearColor(0x000000, 0)
    const scene = new THREE.Scene()
    await breathe()
    const pmrem = new THREE.PMREMGenerator(renderer)
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    pmrem.dispose() // the baked environment stays; the generator's own targets and shaders go
    scene.environmentIntensity = 1.25
    const key = new THREE.DirectionalLight(0xfff4e0, 2.2)
    key.position.set(-0.6, 1.0, 1.2)
    scene.add(key)
    const rim = new THREE.DirectionalLight(0xffe2b0, 1.4)
    rim.position.set(1.0, 0.4, -0.8)
    scene.add(rim)
    await breathe()

    const draco = new DRACOLoader().setDecoderPath(VENDOR + 'draco/')
    const gltf = await new GLTFLoader().setDRACOLoader(draco).loadAsync(MODEL)
    const root = gltf.scene
    // centre the disc on the origin (it stands on its rim in the file)
    const box = new THREE.Box3().setFromObject(root)
    const centre = box.getCenter(new THREE.Vector3())
    root.position.sub(centre)
    const pivot = new THREE.Group()
    pivot.add(root)
    scene.add(pivot)
    const radius = Math.max(...box.getSize(new THREE.Vector3()).toArray()) / 2

    // the cursor's light: its emissive strength + a soft halo sprite in front of it
    const cursors = []
    root.traverse((o) => {
      if (o.isMesh && /cursor/i.test(o.name + (o.material?.name || ''))) cursors.push(o)
    })
    const halo = this.halo(THREE)
    const front = cursors.find((o) => /front/i.test(o.name)) || cursors[0]
    if (front) {
      const p = new THREE.Box3().setFromObject(front).getCenter(new THREE.Vector3())
      halo.position.copy(p) // the box is taken before root moves: it is already in root's own space
      halo.position.z += radius * 0.12
      root.add(halo)
    }
    halo.scale.setScalar(radius * 0.9)

    const camera = new THREE.PerspectiveCamera(24, 1, radius * 0.1, radius * 40)
    let size = ''
    const fit = () => {
      const w = Math.max(1, this.clientWidth)
      const h = Math.max(1, this.clientHeight)
      // setSize clears the picture: only on a real size change, and it is redrawn right here (in the same frame),
      // never left blank until the next animation frame (that blank frame was the flicker)
      if (`${w}x${h}` === size) return
      size = `${w}x${h}`
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      // the disc (2r plus its turn) fills ~86 % of the shorter side
      const fov = THREE.MathUtils.degToRad(camera.fov)
      const fill = radius * 1.16 / Math.min(1, camera.aspect)
      camera.position.set(0, 0, fill / Math.tan(fov / 2))
      camera.lookAt(0, 0, 0)
      camera.updateProjectionMatrix()
      this.dirty = true
      if (draw) draw()
    }
    let draw = null
    // the shaders are built off the main thread where the browser can (KHR_parallel_shader_compile), before the
    // first picture: the first render() no longer compiles them in one long block
    await breathe()
    await renderer.compileAsync?.(scene, camera)
    await breathe()
    this.ro = new ResizeObserver(fit)
    this.ro.observe(this)
    fit()

    const canvas = renderer.domElement
    canvas.className = 'medallion__gl'
    canvas.setAttribute('aria-hidden', 'true')
    this.append(canvas)
    this.renderer = renderer

    let shown = false
    draw = () => {
      this.dirty = false
      const s = this.state
      pivot.rotation.set(THREE.MathUtils.degToRad(s.tilt), THREE.MathUtils.degToRad(s.yaw), 0, 'YXZ')
      const g = Math.min(1, Math.max(0, s.glow + s.flash))
      for (const o of cursors) {
        o.material.emissive?.setHex(AMBER)
        o.material.emissiveIntensity = 0.6 + g * 3.4
      }
      halo.material.opacity = 0.15 + g * 0.75
      halo.scale.setScalar(radius * (0.7 + g * 0.6 + s.flash * 1.4))
      renderer.render(scene, camera)
      if (!shown) {
        shown = true
        this.dataset.live = '' // the poster over the canvas fades out (CSS), then it is taken out of the layout
        setTimeout(() => { this.dataset.swapped = '' }, 300)
        this.dispatchEvent(new Event('medallion-ready'))
      }
      this.frames = (this.frames || 0) + 1
    }
    this.draw = draw
    // a fallback for redraws nobody asked for by set() (resize, a first frame): at most one per animation frame
    renderer.setAnimationLoop(() => {
      if (this.dirty) draw()
    })
    this.ready = true
  }

  halo(THREE) {
    const size = 128
    const c = document.createElement('canvas')
    c.width = c.height = size
    const g = c.getContext('2d')
    const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
    grad.addColorStop(0, 'rgba(255,200,61,0.9)')
    grad.addColorStop(0.35, 'rgba(255,200,61,0.35)')
    grad.addColorStop(1, 'rgba(255,200,61,0)')
    g.fillStyle = grad
    g.fillRect(0, 0, size, size)
    const tex = new THREE.CanvasTexture(c)
    tex.colorSpace = THREE.SRGBColorSpace
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.NormalBlending })
    return new THREE.Sprite(mat)
  }
}

if (!customElements.get('roama-medallion')) customElements.define('roama-medallion', RoamaMedallion)
