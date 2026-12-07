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

  // The countdown is plain text, not a live region. In the last hour its panel takes the urgent look; at zero it
  // says the week is locked (the server refuses the next save anyway).
  function updateCountdowns() {
    for (const element of document.querySelectorAll('[data-countdown]')) {
      const date = new Date(element.getAttribute('data-countdown'));
      if (Number.isNaN(date.getTime())) continue;
      const left = date.getTime() - Date.now();
      const closed = element.getAttribute('data-closed');
      element.textContent = left <= 0 && closed ? closed : remaining(left);
      const panel = element.closest('[data-lock]');
      if (panel) panel.classList.toggle('lock-hot', left > 0 && left < HOUR);
    }
  }

  // --- Lineup board: fold each slot down to its chosen card -------------------------------------------------
  // The chosen card is the checked radio itself, so there is no state here beyond which lists are open.

  function toggleOf(slot) {
    return slot.querySelector('[data-slot-toggle]');
  }

  function setOpen(slot, open) {
    slot.classList.toggle('is-collapsed', !open);
    toggleOf(slot).setAttribute('aria-expanded', String(open));
  }

  function openSlot(slot) {
    setOpen(slot, true);
    const radio = slot.querySelector('.pick-input:checked') || slot.querySelector('.pick-input:not(:disabled)');
    if (radio) radio.focus();
  }

  function closeSlot(slot) {
    setOpen(slot, false);
    toggleOf(slot).focus();
  }

  function foldSlots() {
    for (const slot of document.querySelectorAll('.slot')) {
      const toggle = toggleOf(slot);
      if (!toggle || !toggle.hidden) continue;
      toggle.hidden = false;
      setOpen(slot, false);
    }
  }

  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const toggle = event.target.closest('[data-slot-toggle]');
    if (toggle) {
      const slot = toggle.closest('.slot');
      if (toggle.getAttribute('aria-expanded') === 'true') closeSlot(slot);
      else openSlot(slot);
      return;
    }
    // A pointer on a card: the folded card opens its list, a card in the open list is the choice and folds it.
    // Arrow keys never come through here (they click the radio, not its label), so they only move the choice.
    const face = event.target.closest('.pick-face');
    const slot = face && face.closest('.slot');
    if (!slot || !toggleOf(slot) || toggleOf(slot).hidden) return;
    const radio = document.getElementById(face.htmlFor);
    if (!radio || radio.disabled) return;
    if (slot.classList.contains('is-collapsed')) {
      event.preventDefault();
      openSlot(slot);
    } else {
      radio.checked = true;
      event.preventDefault();
      closeSlot(slot);
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !(event.target instanceof Element)) return;
    const slot = event.target.closest('.slot');
    if (slot && toggleOf(slot) && !toggleOf(slot).hidden && !slot.classList.contains('is-collapsed')) closeSlot(slot);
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
  setInterval(updateCountdowns, 30000);
  document.addEventListener('htmx:afterSettle', () => {
    refresh();
    keepFocusInPanel();
  });
})();
