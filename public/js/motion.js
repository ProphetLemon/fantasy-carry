/* Fantasy Carry: the physics of the card (progressive enhancement). A card under the pointer leans toward it, lifts
   and catches the light; pressed, it sinks; released or left, it swings back and settles. A finger moves a card only
   once its touch is a press (held still a moment, or lifted: a tap), never under a scroll. Every value is a damped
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
  /** A finger may be starting a scroll: its press waits this long, and gives up if it drifts this far (CSS px). */
  const TOUCH_HOLD_MS = 100;
  const TOUCH_SLOP = 8;
  /** The least time a press holds its card down, so that a finger lifted early still shows it. */
  const TAP_MS = 90;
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
  /** A finger whose touch is a press (it held still, or it lifted: a tap); only such a finger moves a card. */
  let pressing = false;
  /** The touch waiting to become a press: the event it went down with, and its timer. */
  let waiting = null;
  /** When the last press began, and how many touches went down (a stale lift must not end a newer touch). */
  let pressedAt = 0;
  let touches = 0;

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
    // A mouse or a pen moves the card it is over. A finger moves one only once its touch is a press, and then tilts it
    // while it drags on it: the browser reports `pointerover` and `pointerdown` before it knows a touch is a scroll,
    // and a card pressed under a scroll that begins on it made the whole scroll stutter.
    if (event.pointerType === 'touch' && !pressing) return;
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

  function press(event) {
    follow(event);
    if (hovered) stateOf(hovered).tpress = 1;
  }

  /** The waiting touch is a press: the card under it sinks. */
  function confirm() {
    const down = waiting.event;
    clearTimeout(waiting.timer);
    waiting = null;
    pressing = true;
    pressedAt = performance.now();
    press(down);
  }

  /** The waiting touch is not a press (it drifted into a scroll, or the browser took it). */
  function drop() {
    if (!waiting) return;
    clearTimeout(waiting.timer);
    waiting = null;
  }

  /** A finger is gone: its card swings back. */
  function lift() {
    drop();
    pressing = false;
    leave();
  }

  document.addEventListener('pointermove', (event) => {
    if (waiting && event.pointerType === 'touch'
      && Math.hypot(event.clientX - waiting.event.clientX, event.clientY - waiting.event.clientY) > TOUCH_SLOP) drop();
    follow(event);
  }, { passive: true });

  document.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'touch') {
      press(event);
      return;
    }
    // A new touch: the card of the last one is let go at once.
    if (pressing) lift();
    drop();
    touches += 1;
    waiting = { event, timer: setTimeout(confirm, TOUCH_HOLD_MS) };
  }, { passive: true });

  document.addEventListener('pointerup', (event) => {
    if (event.pointerType === 'touch') {
      // A tap (the finger lifted before its press was confirmed) presses the card now. Either way the card stays down
      // at least a moment, then swings back.
      if (waiting) confirm();
      const touch = touches;
      setTimeout(() => {
        if (touch === touches) lift();
      }, Math.max(0, pressedAt + TAP_MS - performance.now()));
      return;
    }
    const state = hovered && moving.get(hovered);
    if (state) state.tpress = 0;
  }, { passive: true });

  document.addEventListener('pointercancel', lift, { passive: true });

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

  window.addEventListener('blur', lift);

  // Reduced motion switched on while a card moves: put everything back at once.
  const stop = () => {
    if (!reduced.matches) return;
    drop();
    pressing = false;
    hovered = null;
    for (const card of [...moving.keys()]) release(card);
  };
  if (reduced.addEventListener) reduced.addEventListener('change', stop);
})();
