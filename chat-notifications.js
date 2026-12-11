(() => {
  'use strict';

  function create(role) {
    const key = `ural-chat-sound-${role}`;
    let soundEnabled = true;
    try { soundEnabled = window.localStorage.getItem(key) !== 'off'; } catch {}

    const live = document.createElement('span');
    live.className = 'ural-notice-live';
    live.setAttribute('role', 'status');
    live.setAttribute('aria-atomic', 'true');
    document.body.append(live);

    const notice = document.createElement('div');
    notice.className = 'ural-chat-notice';
    notice.hidden = true;
    const usesPopover = typeof notice.showPopover === 'function';
    if (usesPopover) notice.setAttribute('popover', 'manual');
    const text = document.createElement('span');
    const open = document.createElement('button');
    open.type = 'button';
    open.textContent = 'Открыть';
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Скрыть уведомление');
    notice.append(text, open, close);

    let audio;
    let lastChime = -Infinity;
    let action;
    let timer;

    function prepareAudio() {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!soundEnabled || !Audio) return;
      try {
        audio ??= new Audio();
        if (audio.state !== 'running') audio.resume().catch(() => {});
      } catch {}
    }

    window.addEventListener('pointerdown', prepareAudio, {capture: true, passive: true});
    window.addEventListener('click', prepareAudio, {capture: true, passive: true});
    window.addEventListener('keydown', prepareAudio, {capture: true});

    function chime() {
      if (!soundEnabled || audio?.state !== 'running' || Date.now() - lastChime < 800) return;
      try {
        const start = audio.currentTime;
        const tone = audio.createOscillator();
        const volume = audio.createGain();
        tone.frequency.setValueAtTime(622, start);
        tone.frequency.setValueAtTime(830, start + 0.1);
        volume.gain.setValueAtTime(0.0001, start);
        volume.gain.exponentialRampToValueAtTime(0.18, start + 0.025);
        volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);
        tone.connect(volume);
        volume.connect(audio.destination);
        tone.start(start);
        tone.stop(start + 0.25);
        lastChime = Date.now();
      } catch {}
    }

    function dismiss() {
      clearTimeout(timer);
      if (usesPopover && notice.matches(':popover-open')) notice.hidePopover();
      notice.hidden = true;
      live.textContent = '';
      action = null;
    }

    function placeNotice() {
      const container = document.activeElement?.closest('dialog[open]')
        || document.querySelector('dialog[open]') || document.body;
      if (notice.parentElement !== container) container.append(live, notice);
      if (usesPopover && !notice.matches(':popover-open')) notice.showPopover();
    }

    function scheduleDismiss() {
      clearTimeout(timer);
      if (!document.hidden && !notice.hidden) timer = setTimeout(dismiss, 9000);
    }

    document.addEventListener('visibilitychange', scheduleDismiss);
    document.addEventListener('close', event => {
      if (!notice.hidden && event.target.contains(notice)) placeNotice();
    }, true);

    close.addEventListener('click', dismiss);
    open.addEventListener('click', () => {
      const callback = action;
      dismiss();
      callback?.();
    });

    function notify(message, onOpen) {
      clearTimeout(timer);
      action = onOpen;
      text.textContent = message;
      open.hidden = typeof onOpen !== 'function';
      notice.hidden = false;
      placeNotice();
      live.textContent = message;
      chime();
      scheduleDismiss();
    }

    function bindToggle(button) {
      if (!button) return;
      function renderToggle() {
        button.textContent = soundEnabled ? 'Звук включён' : 'Звук выключен';
        button.setAttribute('aria-pressed', soundEnabled ? 'true' : 'false');
      }
      button.addEventListener('click', () => {
        soundEnabled = !soundEnabled;
        try { window.localStorage.setItem(key, soundEnabled ? 'on' : 'off'); } catch {}
        renderToggle();
        prepareAudio();
      });
      renderToggle();
    }

    return {notify, bindToggle, dismiss};
  }

  window.UralNotifications = {create};
})();
