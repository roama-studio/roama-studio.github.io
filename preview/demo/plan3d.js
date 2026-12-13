/*! © ROAMA. All rights reserved. */
// TASK-0880 demo «3D choice with the view» (/services/3d-hero/#demo, built by tools/gen-pages.mjs planBlock).
// The zone buttons are the controls (keyboard, screen readers); a click or tap on a table in the 3D does the same
// (the element's `scene-pick` event). Choosing a zone flies the camera there (<scene-3d mode="choice">, the 3D
// Designer's package in /3d-plan/); the same button again, «До плану» or Escape fly back to the plan. The name and
// the line of the place change at once (aria-live), the camera follows. Without JavaScript the buttons stay disabled.
// TASK-0984 (3): the 3D loads only after «3D ansehen» (scene-gate.js, strong computers). Until it is ready the buttons
// show the picture of the view from the place in the poster's spot (view-<id>.webp, the 3D Designer's renders) and
// «back» returns to the plan picture; once the 3D is ready the camera flies to the place already chosen.
const block = document.querySelector('[data-plan3d]');

if (block) {
  const scene = block.querySelector('scene-3d');
  const back = block.querySelector('[data-plan3d-back]');
  const name = block.querySelector('[data-plan3d-name]');
  const text = block.querySelector('[data-plan3d-text]');
  const zones = [...block.querySelectorAll('[data-spot]')];
  let texts = {};
  try {
    texts = JSON.parse(block.querySelector('[data-plan3d-texts]')?.textContent || '{}');
  } catch {
    texts = {};
  }
  let current = null;
  let live = false; // the 3D is defined and ready
  const poster = block.querySelector('.plan3d__poster');
  const plan = poster ? { src: poster.getAttribute('src'), alt: poster.alt } : null;
  const picture = (id) => {
    if (!poster) return;
    poster.loading = 'eager';
    // next to the poster, wherever the page serves it from (/preview/ rewrites the HTML, not this script)
    poster.src = id === null ? plan.src : plan.src.replace(/[^/]*$/, `view-${id}.webp`);
    poster.alt = id === null ? plan.alt : (texts[id]?.[0] ?? plan.alt);
  };

  const show = (id) => {
    const [title, line] = texts[id ?? 'plan'] ?? texts.plan ?? ['', ''];
    name.textContent = title;
    text.textContent = line;
  };

  const choose = async (id) => {
    const next = id === current ? null : id; // the same place again = back to the plan
    current = next;
    for (const zone of zones) zone.setAttribute('aria-pressed', String(zone.dataset.spot === next));
    block.dataset.chosen = next ?? '';
    if (next === null && block.contains(document.activeElement) && document.activeElement === back) {
      zones.find((zone) => zone.dataset.spot === id)?.focus({ preventScroll: true });
    }
    back.hidden = next === null;
    show(next);
    if (live) scene.fly(next);
    else picture(next);
  };

  const ready = () => {
    if (live) return;
    live = true;
    picture(null);
    back.hidden = current === null;
    if (current !== null) scene.fly(current);
  };
  customElements.whenDefined('scene-3d').then(() => {
    if (scene.dataset.state === 'ready') ready();
    else scene.addEventListener('scene-ready', ready, { once: true });
  });

  // TASK-0904: a zone button below the 3D (phones): the view follows the camera to the stage (window.viewFollow)
  const stage = block.querySelector('.plan3d__stage') ?? scene;
  const follow = () => window.viewFollow?.(stage, { focus: false });
  for (const zone of zones) {
    zone.disabled = false;
    zone.addEventListener('click', () => {
      choose(zone.dataset.spot);
      follow();
    });
  }
  back.addEventListener('click', () => {
    choose(current); // the chosen place again = the plan
    follow();
  });
  scene.addEventListener('scene-pick', (event) => {
    const id = event.detail?.id;
    if (id && id !== current) choose(id);
  });
  block.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && current !== null) {
      event.preventDefault();
      const was = current;
      choose(current).then(() => zones.find((zone) => zone.dataset.spot === was)?.focus({ preventScroll: true }));
    }
  });
}
