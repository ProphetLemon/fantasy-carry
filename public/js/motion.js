/* Fantasy Carry: the physics of the card (progressive enhancement). A card under the pointer leans toward it, lifts
   and catches the light; pressed, it sinks; released or left, it swings back and settles. Every value is a damped
   spring integrated on animation frames, so the motion has weight and a little overshoot and can be interrupted at
   any point. While a card moves the script marks it `is-live` and, on every frame, writes the tilt as a transform on
   each of its faces (its children) and the light (--mx, --my, --live) on its `.card-shine`, whose glare follows the
   pointer; `is-lifted` lifts its shadow (public/css/card.css). It writes nothing on `.card` itself: numbers the whole
   card inherited restyled all of it on every frame, while a face's transform and the shine (an empty box) restyle
   only themselves. At rest every value is removed and the card is flat. Without the script, or with reduced motion,
   cards are the same objects at rest. */
(() => {
  'use strict';

  if (!window.PointerEvent || !window.requestAnimationFrame || !window.matchMedia) return;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  // Springs (unit mass): acceleration = -stiffness * (value - target) - damping * velocity.
  // The damping ratio is damping / (2 * sqrt(stiffness)): 0.58 for the tilt (one visible overshoot, then rest),
  // 0.69 for the lift, 0.59 for the press, which is stiffer because a press is a short, firm movement.
  const TILT = { stiffness: 170, damping: 15 };
  const LIFT = { stiffness: 210, damping: 20 };
  const PRESS = { stiffness: 420, damping: 24 };
  /** Degrees at the edge of the card: around the vertical axis and around the horizontal axis. */
  const MAX_TURN = 15;
  const MAX_NOD = 12;
  /** Fixed integration step, and the longest pause that is integrated (a tab coming back just settles). */
  const STEP = 1 / 120;
  const MAX_FRAME = 0.25;
  const REST = 0.0015;
  const LEAVE_GRACE_MS = 80;
  /** The light written on the shine. */
  const LIGHT = ['--mx', '--my', '--live'];
  /** Channels of a card: [value key, target key, velocity key, spring]. */
  const CHANNELS = [
    ['x', 'tx', 'vx', TILT],
    ['y', 'ty', 'vy', TILT],
    ['live', 'tlive', 'vlive', LIFT],
    ['press', 'tpress', 'vpress', PRESS],
  ];

  /** Cards in motion and their state. */
  const moving = new Map();
  let hovered = null;
  /** When the pointer was reported out of the page (0: it was not); it may be reported back within the grace time. */
  let leaving = 0;
  let frame = 0;
  let last = 0;

  function stateOf(card) {
    let state = moving.get(card);
    if (!state) {
      state = { x: 0, y: 0, live: 0, press: 0, tx: 0, ty: 0, tlive: 0, tpress: 0, vx: 0, vy: 0, vlive: 0, vpress: 0, time: 0 };
      // Where the values go: the tilt on the card's faces, the light on its shine (a pouch has none).
      state.faces = [...card.children];
      state.shine = card.querySelector('.card-shine');
      moving.set(card, state);
      card.classList.add('is-live');
    }
    if (!frame) {
      last = 0;
      frame = requestAnimationFrame(tick);
    }
    return state;
  }

  function release(card) {
    const state = moving.get(card);
    moving.delete(card);
    card.classList.remove('is-live', 'is-lifted');
    if (!state) return;
    for (const face of state.faces) face.style.removeProperty('transform');
    if (state.shine) for (const property of LIGHT) state.shine.style.removeProperty(property);
  }

  function integrate(state, dt) {
    for (const [value, target, velocity, spring] of CHANNELS) {
      const acceleration = -spring.stiffness * (state[value] - state[target]) - spring.damping * state[velocity];
      state[velocity] += acceleration * dt;
      state[value] += state[velocity] * dt;
    }
  }

  function atRest(state) {
    if (state.tlive !== 0 || state.tpress !== 0) return false;
    return CHANNELS.every(([value, , velocity]) => Math.abs(state[value]) < REST && Math.abs(state[velocity]) < REST * 10);
  }

  function tick() {
    // The time that really passed, not the frame's nominal timestamp: the two differ when frames are skipped.
    const now = performance.now();
    const elapsed = last ? Math.min((now - last) / 1000, MAX_FRAME) : STEP;
    last = now;
    if (leaving && now - leaving > LEAVE_GRACE_MS) leave();
    for (const [card, state] of moving) {
      if (!card.isConnected) {
        moving.delete(card);
        continue;
      }
      state.time += elapsed;
      while (state.time >= STEP) {
        integrate(state, STEP);
        state.time -= STEP;
      }
      if (atRest(state)) {
        release(card);
        continue;
      }
      // x and y are the pointer's place on the card, from -1 to 1; the card turns toward it, lifts toward the viewer
      // and sinks when pressed, in a perspective that grows with the card (its container's width).
      const tilt = `perspective(clamp(24rem, 300cqi, 56rem)) translate3d(0, ${(state.live * -0.3).toFixed(4)}rem, 0) `
        + `rotateX(${(-state.y * MAX_NOD).toFixed(3)}deg) rotateY(${(state.x * MAX_TURN).toFixed(3)}deg) `
        + `scale(${(1 + state.live * 0.035 - state.press * 0.05).toFixed(4)})`;
      for (const face of state.faces) face.style.setProperty('transform', tilt);
      if (state.shine) {
        state.shine.style.setProperty('--mx', state.x.toFixed(4));
        state.shine.style.setProperty('--my', state.y.toFixed(4));
        state.shine.style.setProperty('--live', state.live.toFixed(4));
      }
    }
    frame = moving.size > 0 ? requestAnimationFrame(tick) : 0;
  }

  /** The card under an event, unless it is drawn as a row of the open picker (its box is dissolved there). */
  function cardAt(event) {
    const card = event.target instanceof Element ? event.target.closest('.card') : null;
    if (!card || !card.firstElementChild) return null;
    return card.firstElementChild.getClientRects().length > 0 ? card : null;
  }

  function aim(card, event) {
    const box = card.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    const state = stateOf(card);
    state.tx = Math.max(-1, Math.min(1, ((event.clientX - box.left) / box.width) * 2 - 1));
    state.ty = Math.max(-1, Math.min(1, ((event.clientY - box.top) / box.height) * 2 - 1));
    state.tlive = 1;
    card.classList.add('is-lifted');
  }

  function letGo(card) {
    const state = moving.get(card);
    if (!state) return;
    state.tx = 0;
    state.ty = 0;
    state.tlive = 0;
    state.tpress = 0;
    card.classList.remove('is-lifted');
    if (!frame) frame = requestAnimationFrame(tick);
  }

  function follow(event) {
    if (reduced.matches) return;
    // A finger tilts the card only while it drags on it; a mouse or a pen while it is over it.
    if (event.pointerType === 'touch' && event.type === 'pointermove' && event.buttons === 0) return;
    const card = cardAt(event);
    if (card !== hovered) {
      if (hovered) letGo(hovered);
      hovered = card;
    }
    if (card) aim(card, event);
  }

  function leave() {
    leaving = 0;
    if (hovered) letGo(hovered);
    hovered = null;
  }

  document.addEventListener('pointermove', follow, { passive: true });

  document.addEventListener('pointerdown', (event) => {
    follow(event);
    if (hovered) stateOf(hovered).tpress = 1;
  }, { passive: true });

  document.addEventListener('pointerup', (event) => {
    const state = hovered && moving.get(hovered);
    if (state) state.tpress = 0;
    if (event.pointerType === 'touch') leave();
  }, { passive: true });

  document.addEventListener('pointercancel', leave, { passive: true });

  // The pointer left the page. Browsers also report "out" and, a frame later, "over" when they look again at what is
  // under a resting pointer; that is not leaving, so the card is let go only if nothing comes back within the grace
  // time. "Over" also aims the card: it may have arrived under a pointer that did not move (a scroll, a new page).
  document.addEventListener('pointerout', (event) => {
    if (!event.relatedTarget) leaving = performance.now();
  }, { passive: true });

  document.addEventListener('pointerover', (event) => {
    leaving = 0;
    follow(event);
  }, { passive: true });

  window.addEventListener('blur', leave);

  // Reduced motion switched on while a card moves: put everything back at once.
  const stop = () => {
    if (!reduced.matches) return;
    hovered = null;
    for (const card of [...moving.keys()]) release(card);
  };
  if (reduced.addEventListener) reduced.addEventListener('change', stop);
})();
