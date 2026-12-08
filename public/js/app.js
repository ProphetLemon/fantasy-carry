/* Fantasy Carry: small progressive enhancements. Every page works without this file: the server renders times in
   UTC (or in the zone stored in the fc_tz cookie) and the remaining time at request time, the lineup board is
   a plain form of radio groups with every list open, items are equipped and removed with plain POST forms, and a
   league's invite link is a read-only text field that can be selected and copied by hand. */
(() => {
  'use strict';

  const HOUR = 3600000;
  const language = document.documentElement.lang === 'es' ? 'es-ES' : 'en-GB';
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  // Remember the browser's time zone in a first-party preference cookie (used by the next server render).
  if (zone && !document.cookie.split('; ').includes('fc_tz=' + zone)) {
    document.cookie = 'fc_tz=' + zone + '; path=/; max-age=31536000; samesite=lax';
  }

  const formatter = new Intl.DateTimeFormat(language, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZoneName: 'short',
  });

  function remaining(ms) {
    const minutes = Math.max(0, Math.floor(ms / 60000));
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    if (days > 0) return days + 'd ' + hours + 'h';
    if (hours > 0) return hours + 'h ' + (minutes % 60) + 'm';
    return (minutes % 60) + 'm';
  }

  function showLocalTimes() {
    for (const element of document.querySelectorAll('time[data-local]')) {
      const date = new Date(element.getAttribute('datetime'));
      if (!Number.isNaN(date.getTime())) element.textContent = formatter.format(date);
    }
  }

  // The countdown is plain text, not a live region, mirrored on the split flaps of the lock timer (two digits a
  // cell: days, hours and minutes; minutes and seconds in the last hour, when its panel takes the urgent look).
  // At zero it says the week is locked (the server refuses the next save anyway).
  function flaps(ms) {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    const minutes = Math.floor(seconds / 60);
    if (ms < HOUR) return [[minutes, 'm'], [seconds % 60, 's']];
    return [[Math.floor(minutes / 1440), 'd'], [Math.floor((minutes % 1440) / 60), 'h'], [minutes % 60, 'm']];
  }

  function write(element, text) {
    if (element.textContent !== text) element.textContent = text;
  }

  function showFlaps(digits, ms) {
    const cells = flaps(ms);
    const units = (digits.getAttribute('data-units') || 'd,h,m,s').split(',');
    while (digits.children.length > cells.length) digits.lastElementChild.remove();
    while (digits.children.length < cells.length) digits.append(digits.firstElementChild.cloneNode(true));
    cells.forEach(([value, unit], index) => {
      const cell = digits.children[index];
      write(cell.firstElementChild, String(value).padStart(2, '0'));
      write(cell.lastElementChild, units['dhms'.indexOf(unit)]);
    });
  }

  function updateCountdowns() {
    for (const element of document.querySelectorAll('[data-countdown]')) {
      const date = new Date(element.getAttribute('data-countdown'));
      if (Number.isNaN(date.getTime())) continue;
      const left = date.getTime() - Date.now();
      const closed = element.getAttribute('data-closed');
      write(element, left <= 0 && closed ? closed : remaining(left));
      const panel = element.closest('[data-lock]');
      if (!panel) continue;
      panel.classList.toggle('lock-hot', left > 0 && left < HOUR);
      panel.classList.toggle('lock-soon', left >= HOUR && left < 24 * HOUR);
      const digits = panel.querySelector('[data-digits]');
      if (digits && digits.firstElementChild) showFlaps(digits, left);
    }
  }

  // --- Lineup stage: only the chosen card of each slot shows; its bench opens under the row -------------------
  // The chosen card is the checked radio itself, so the only state here is which slot is open (one at a time).

  function toggleOf(slot) {
    return slot.querySelector('[data-slot-toggle]');
  }

  function setOpen(slot, open) {
    const board = slot.closest('.board');
    slot.classList.toggle('is-open', open);
    toggleOf(slot).setAttribute('aria-expanded', String(open));
    board.classList.toggle('has-open', board.querySelector('.is-open') !== null);
  }

  function openSlot(slot) {
    for (const other of slot.closest('.board').querySelectorAll('.is-open')) setOpen(other, false);
    setOpen(slot, true);
    const radio = slot.querySelector('.pick-input:checked') || slot.querySelector('.pick-input:not(:disabled)');
    if (radio) radio.focus();
  }

  function closeSlot(slot) {
    setOpen(slot, false);
    toggleOf(slot).focus();
  }

  function foldSlots() {
    for (const toggle of document.querySelectorAll('[data-slot-toggle][hidden]')) {
      toggle.hidden = false;
      toggle.setAttribute('aria-expanded', 'false');
      toggle.closest('.board').classList.add('is-live');
    }
    for (const form of document.querySelectorAll('[data-lineup-form]:not(.is-clean, .is-dirty)')) markDirty(form);
  }

  // Unsaved choices: the save button calls for attention and the tag on the stage says so.
  function markDirty(form) {
    const dirty = [...form.querySelectorAll('.pick-input')].some((radio) => radio.checked !== radio.defaultChecked);
    form.classList.toggle('is-dirty', dirty);
    const tag = form.closest('.stage').querySelector('[data-save-state]');
    if (!tag) return;
    const text = tag.lastElementChild;
    const glyph = tag.querySelector('use');
    if (!tag.dataset.cleanText) {
      tag.dataset.cleanText = text.textContent;
      tag.dataset.cleanGlyph = glyph.getAttribute('href');
    }
    tag.classList.toggle('is-dirty', dirty);
    // Nothing to save: the button rests (a refused save is still unsaved).
    form.classList.toggle('is-clean', !dirty && !tag.classList.contains('save-state-unsaved'));
    write(text, dirty ? tag.dataset.dirtyText : tag.dataset.cleanText);
    glyph.setAttribute('href', dirty ? '#n-w' : tag.dataset.cleanGlyph);
  }

  // The swap badge of a slot (and the coach's banner) take the tier of the card they sit on.
  function tint(slot) {
    const face = slot.querySelector('.pick-input:checked + .pick-face');
    const tier = face && /\bt\d\b/.exec(face.className);
    if (!tier) return;
    for (const mark of slot.querySelectorAll('.slot-toggle, .slot-role')) mark.className = mark.className.replace(/\bt\d\b/, tier[0]);
  }

  document.addEventListener('change', (event) => {
    const form = event.target instanceof Element && event.target.matches('.pick-input') && event.target.closest('[data-lineup-form]');
    if (!form) return;
    markDirty(form);
    tint(event.target.closest('.slot'));
  });

  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const toggle = event.target.closest('[data-slot-toggle]');
    if (toggle) {
      const slot = toggle.closest('.slot');
      if (toggle.getAttribute('aria-expanded') === 'true') closeSlot(slot);
      else openSlot(slot);
      return;
    }
    // A pointer on a card: the chosen card opens (or closes) its bench, a row of the bench is the choice and
    // takes its place. Arrow keys never come through here (they click the radio, not its label), so they only
    // move the choice.
    const face = event.target.closest('.pick-face');
    const slot = face && face.closest('.is-live .slot');
    const radio = slot && document.getElementById(face.htmlFor);
    if (!radio || radio.disabled) return;
    event.preventDefault();
    if (radio.checked) {
      if (slot.classList.contains('is-open')) closeSlot(slot);
      else openSlot(slot);
      return;
    }
    radio.checked = true;
    face.classList.add('is-new');
    face.addEventListener('animationend', () => face.classList.remove('is-new'), { once: true });
    markDirty(radio.form);
    tint(slot);
    closeSlot(slot);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !(event.target instanceof Element)) return;
    const slot = event.target.closest('.slot.is-open');
    if (slot) closeSlot(slot);
  });

  // --- Collection: Escape dismisses the card detail that hover or focus brought up (WCAG 1.4.13). It stays
  // dismissed while the card keeps the pointer or the focus.
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    for (const card of document.querySelectorAll('.vault-card:hover, .vault-card:focus-within')) card.classList.add('detail-closed');
  });

  function restoreDetail(event) {
    const card = event.target instanceof Element && event.target.closest('.detail-closed');
    if (!card || card.contains(event.relatedTarget)) return;
    const held = event.type === 'focusout' ? card.matches(':hover') : card.contains(document.activeElement);
    if (!held) card.classList.remove('detail-closed');
  }

  document.addEventListener('focusout', restoreDetail);
  document.addEventListener('pointerout', restoreDetail);

  // --- Collection: the scroll cue shows only while the shelves continue below the screen. ----------------------
  const shelves = document.querySelector('.vault-shelves');
  if (shelves) {
    const cue = () => shelves.classList.toggle('has-below', shelves.getBoundingClientRect().bottom > innerHeight + 1);
    cue();
    addEventListener('scroll', cue, { passive: true });
    addEventListener('resize', cue);
  }

  // --- Item panel: after an equip or a remove the pressed button can be gone (the slot is full, the item moved).
  // The server leaves that slot's panel open; the keyboard stays there instead of falling back to the page top.
  function keepFocusInPanel() {
    if (document.activeElement && document.activeElement !== document.body) return;
    const summary = document.querySelector('.equip-slot[open] > summary');
    if (summary) summary.focus();
  }

  // --- Copy buttons (the league invite link): the text stays a selectable field without this file. ----------
  function showCopyButtons() {
    if (!navigator.clipboard) return;
    for (const button of document.querySelectorAll('[data-copy][hidden]')) button.hidden = false;
  }

  document.addEventListener('click', (event) => {
    const button = event.target instanceof Element && event.target.closest('[data-copy]');
    const field = button && document.getElementById(button.getAttribute('data-copy'));
    if (!field) return;
    navigator.clipboard.writeText(field.value).then(() => {
      const status = button.parentElement.querySelector('[data-copy-status]');
      if (status) status.textContent = button.getAttribute('data-copied');
      button.textContent = button.getAttribute('data-copied');
    }, () => field.select());
  });

  document.addEventListener('focusin', (event) => {
    if (event.target instanceof HTMLInputElement && event.target.readOnly) event.target.select();
  });

  function refresh() {
    showLocalTimes();
    updateCountdowns();
    foldSlots();
    showCopyButtons();
  }

  refresh();
  setInterval(updateCountdowns, 1000);
  // A swapped-in stage is folded before it is painted.
  document.addEventListener('htmx:afterSwap', foldSlots);
  document.addEventListener('htmx:afterSettle', () => {
    refresh();
    keepFocusInPanel();
  });
})();
