// Time zone overlay widget.

// Settings that were in the Tweaks panel. Colors, sizes and gaps are in styles/widget.css.
const CONFIGURATION = Object.freeze({
  primaryHand: 'You',                  // 'You' or 'Alex'
  alexTimeZone: 'Europe/Kyiv',           // IANA time zone name
  soundInterval: 50,                    // ms between hour sounds, 0 to 100
  scrollSmoothing: 50,                  // ms, 0 to 150
  soundUrl: '/assets/sfx/tz-sfx.wav'    // Tick sfx
});

const byClass = (root, name) => root.querySelector('.' + name);
const pad = (n) => String(n).padStart(2, '0');
const formatter = (timeZone) => new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const readTime = (format, at) => {
  const o = {};
  format.formatToParts(at).forEach((p) => { o[p.type] = p.value; });
  const h = +o.hour, m = +o.minute, s = +o.second;
  return { h, m, frac: h + m / 60 + s / 3600, day: Date.UTC(+o.year, +o.month - 1, +o.day) };
};
const formatDate = (day) => {
  const d = new Date(day);
  return 'Sun Mon Tue Wed Thu Fri Sat'.split(' ')[d.getUTCDay()] + ', ' + 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[d.getUTCMonth()] + ' ' + d.getUTCDate();
};
const point = (frac, r) => {
  const a = ((frac - 12) / 24) * 2 * Math.PI;
  return { x: (200 + r * Math.sin(a)).toFixed(2), y: (200 - r * Math.cos(a)).toFixed(2) };
};
const setAttributes = (el, values) => { for (const key in values) el.setAttribute(key, values[key]); };

class TimezoneWidget {
  constructor(overlay) {
    this.state = { overlay: null, offsetMin: 0, ghost: null };
    this.overlay = overlay;
    const find = (name) => byClass(overlay, name);
    this.el = {
      dial: find('tz-dial'), arc: find('tz-arc'), ghost: find('tz-ghost'), dots: find('tz-dots'), hub: find('tz-hub'),
      hint: find('tz-hint'), shiftLabel: find('tz-shift-label'), reset: find('tz-reset'), position: find('tz-position'),
      hands: [...overlay.querySelectorAll('.tz-hand')], readouts: [...overlay.querySelectorAll('.tz-readout')]
    };
    this.localFormat = formatter(undefined);
    let zone = CONFIGURATION.alexTimeZone;
    try { this.alexFormat = formatter(zone); } catch (e) { this.alexFormat = formatter('Asia/Tokyo'); }
  }
  setState(values) {
    Object.assign(this.state, values);
    this.requestRender();
  }
  // At most one redraw for each frame.
  requestRender() {
    if (!this.pending) this.pending = requestAnimationFrame(() => { this.pending = null; this.render(); });
  }
  // The dial width is read only on open and resize. It sets the size of the dots.
  measure() {
    this.unitsPerPixel = 400 / (this.el.dial.parentElement.clientWidth || 320);
    // Sizes from the style variables, converted from screen pixels to dial units.
    const styles = getComputedStyle(this.overlay);
    const size = (name) => (parseFloat(styles.getPropertyValue(name)) || 0) * this.unitsPerPixel;
    this.sizes = { arc: size('--tz-arc-width'), dot: size('--tz-dot-size'), distance: size('--tz-dot-distance'), spacing: size('--tz-dot-spacing') };
    this.requestRender();
  }
  mount() {
    // Timers slow down in a hidden tab, so redraw when the tab returns.
    document.addEventListener('visibilitychange', () => { if (!document.hidden && this.state.overlay) this.requestRender(); });
    // The dialog closes itself on Escape. Keep the state the same.
    this.overlay.addEventListener('cancel', (e) => { e.preventDefault(); this.closeOverlay(); });
    this.overlay.addEventListener('close', () => { if (!this.overlay.open) this.closeOverlay(); });
    const onHash = () => {
      if (location.hash === '#timezone-header') this.openOverlay('header');
      else if (location.hash === '#timezone-footer') this.openOverlay('footer');
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('keydown', (e) => this.handleKey(e));
    window.addEventListener('resize', () => { if (this.state.overlay) this.measure(); });
    const dial = this.el.dial;
    dial.addEventListener('pointerdown', (e) => this.handleDown(e));
    dial.addEventListener('pointermove', (e) => this.handleMove(e));
    dial.addEventListener('pointerup', (e) => this.handleUp(e));
    dial.addEventListener('pointercancel', (e) => this.handleUp(e));
    this.overlay.addEventListener('wheel', (e) => this.handleWheel(e), { passive: false });
    this.overlay.addEventListener('pointerdown', (e) => this.pressBackdrop(e));
    this.overlay.addEventListener('click', (e) => this.clickBackdrop(e));
    byClass(this.overlay, 'tz-close').addEventListener('click', () => this.closeOverlay());
    byClass(this.overlay, 'tz-reset').addEventListener('click', () => this.startReset());
    onHash();
  }
  // Only a press outside the widget box can close the overlay.
  pressBackdrop(e) {
    this.unlockSound();
    const outside = !e.target.closest('.tz-root');
    this.backdropPress = outside && e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
  }
  clickBackdrop(e) {
    const p = this.backdropPress;
    this.backdropPress = null;
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) this.closeOverlay();
  }
  // Physical key codes are used, so that the letters also work with a Ukrainian keyboard layout.
  handleKey(e) {
    // Do not take browser shortcuts or text that the person types in a field.
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const el = e.target;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    const open = Boolean(this.state && this.state.overlay);
    if (e.code === 'KeyT' || e.code === 'KeyK') {
      if (e.repeat) return;
      e.preventDefault();
      if (open) { this.closeOverlay(); return; }
      this.unlockSound();
      this.openOverlay(this.lastPosition || 'header');
      return;
    }
    if (!open) return;
    const minutes = {
      ArrowUp: 60, ArrowRight: 60, ArrowDown: -60, ArrowLeft: -60,
      KeyL: 30, KeyJ: -30, Period: 5, Comma: -5
    }[e.code];
    if (!minutes && e.code !== 'Backspace') return;
    e.preventDefault();
    this.unlockSound();
    if (minutes) this.nudge(minutes);
    else this.startReset();
  }
  // Moves to the next mark of the given size: 1 hour, 30 minutes or 5 minutes.
  nudge(minutes) {
    const gliding = this.glideTarget != null;
    if (!gliding) this.cancelReset();
    const from = gliding ? this.glideTarget : (this.state && this.state.offsetMin) || 0;
    this.moveTo(from, Math.abs(minutes), minutes > 0 ? Math.floor : Math.ceil, Math.sign(minutes), true);
  }
  // A reopened overlay shows the time that was selected when it closed.
  openOverlay(position) {
    this.lastPosition = position;
    if (this.state && this.state.overlay) {
      this.setState({ overlay: position });
      return;
    }
    this.cancelReset();
    this.stopGhost();
    this.drag = null;
    this.lockedHour = null;
    const offsetMin = this.savedTime == null ? 0 : (this.savedTime - Date.now()) / 60000;
    this.setState({ overlay: position, offsetMin });
    // A second render, after the dial has a size.
    this.overlay.showModal();
    // The sound loads on the first open. Each later open resumes it.
    if (!this.audio) this.loadSound(CONFIGURATION.soundUrl);
    if (this.audio) this.audio.resume().catch(() => {});
    this.measure();
    this.render();
  }
  closeOverlay() {
    if (!this.state || !this.state.overlay) return;
    // Keep the selected moment, not the shift amount. A reset in progress counts as the current time.
    const offset = this.resetting && this.raf ? 0 : (this.glideTarget ?? this.state.offsetMin ?? 0);
    this.savedTime = offset ? Date.now() + offset * 60000 : null;
    this.cancelReset();
    this.stopGhost();
    this.drag = null;
    this.setState({ overlay: null });
    clearTimeout(this.minuteTimer);
    if (this.audio) this.audio.suspend().catch(() => {});
    if (this.overlay.open) this.overlay.close();
    if (location.hash.startsWith('#timezone-')) history.replaceState(null, '', location.pathname + location.search);
  }
  async loadSound(url) {
    this.voices = [];
    if (!url) return;
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      this.audio = new Context({ latencyHint: 'interactive' });
      const data = await (await fetch(url)).arrayBuffer();
      // Callback form, for older Safari.
      this.buffer = await new Promise((ok, fail) => this.audio.decodeAudioData(data, ok, fail));
    } catch (e) { console.warn('Sound not available', e); }
  }
  // Browsers start audio only after a click, tap or key press.
  unlockSound() {
    const a = this.audio;
    if (a && a.state !== 'running') a.resume().catch(() => {});
  }
  // One sound for each full hour that the reset passes, without the interval limit.
  scheduleResetSounds(from, duration) {
    const nowMs = Date.now();
    const zone = new Date(nowMs).getTimezoneOffset();
    const end = nowMs / 60000 - zone;
    const start = end + from;
    const round = from > 0 ? Math.ceil : Math.floor;
    const count = Math.abs(round(start / 60) - round(end / 60));
    const first = round(start / 60) - (from > 0 ? 1 : -1);
    for (let i = 0; i < count; i++) {
      const hour = (first - (from > 0 ? i : -i)) * 60;
      const f = Math.min(1, Math.max(0, (start - hour) / from));
      // Inverse of the reset easing, so that each sound matches the hand position.
      const p = f < 0.5 ? Math.cbrt(f / 4) : 1 - Math.cbrt(2 * (1 - f)) / 2;
      this.startVoice((p * duration) / 1000);
    }
  }
  cancelReset() {
    this.resetting = false;
    this.spinning = false;
    this.glideTarget = null;
    this.stopSounds();
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = null;
    }
  }
  startReset() {
    this.stopGhost();
    this.unlockSound();
    const from = (this.state && this.state.offsetMin) || 0;
    if (!from) return;
    this.cancelReset();
    this.resetting = true;
    const duration = 700;
    const t0 = performance.now();
    this.lockedHour = null;
    this.scheduleResetSounds(from, duration);
    const tick = (t) => {
      const p = Math.min(1, (t - t0) / duration);
      const eased = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      const value = p >= 1 ? 0 : from * (1 - eased);
      this.setState({ offsetMin: value });
      this.raf = p < 1 ? requestAnimationFrame(tick) : null;
    };
    this.raf = requestAnimationFrame(tick);
  }
  playSfx() {
    const t = performance.now();
    if (t - (this.sfxAt || 0) < (CONFIGURATION.soundInterval ?? 80)) return;
    this.sfxAt = t;
    this.stopSounds();
    this.startVoice(0);
  }
  // Starts one sound after 'delay' seconds. The previous sound fades out to prevent clicks.
  startVoice(delay) {
    const a = this.audio;
    // Sounds queued on a suspended context would all play together later.
    if (!a || !this.buffer || a.state !== 'running') return;
    const at = a.currentTime + delay;
    const source = a.createBufferSource();
    const gain = a.createGain();
    source.buffer = this.buffer;
    gain.gain.value = 0.6;
    source.connect(gain).connect(a.destination);
    const last = this.voices[this.voices.length - 1];
    if (last && last.end > at) {
      last.gain.gain.setValueAtTime(0.6, at);
      last.gain.gain.linearRampToValueAtTime(0, at + 0.005);
      last.source.stop(at + 0.006);
    }
    source.start(at);
    const voice = { source, gain, end: at + this.buffer.duration };
    this.voices.push(voice);
    source.onended = () => { this.voices = this.voices.filter((v) => v !== voice); };
  }
  stopSounds() {
    const a = this.audio;
    if (!a) return;
    const now = a.currentTime;
    this.voices.forEach((v) => {
      try {
        v.gain.gain.cancelScheduledValues(now);
        v.gain.gain.setValueAtTime(v.gain.gain.value, now);
        v.gain.gain.linearRampToValueAtTime(0, now + 0.005);
        v.source.stop(now + 0.006);
      } catch (e) {}
    });
    this.voices = [];
  }
  formatShift(min) {
    if (!min) return '00m';
    const sign = min < 0 ? '\u2212' : '+';
    let rest = Math.round(Math.abs(min));
    if (!rest) return sign + '00m';
    const d = Math.floor(rest / 1440);
    rest -= d * 1440;
    const h = Math.floor(rest / 60);
    const m = rest - h * 60;
    const parts = [];
    if (d) parts.push(d + 'd');
    if (h || d) parts.push(h + 'h');
    parts.push(String(m).padStart(2, '0') + 'm');
    return sign + parts.join(' ');
  }
  handleWheel(e) {
    // Pinch zoom arrives as a wheel event with Ctrl. Leave it to the browser.
    if (e.ctrlKey) return;
    // Stop every other event, also small ones that do not make a step, so that the page does not scroll.
    try { e.preventDefault(); } catch (err) {}
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= 400;
    if (!dy) return;
    const step = this.wheelStep(dy);
    const eventAt = performance.now();
    // An event that follows a pause of 50 ms or more is treated as one wheel notch.
    const isolated = eventAt - (this.wheelAt || 0) >= 50;
    this.wheelAt = eventAt;
    let steps = 0;
    if (Math.abs(dy) >= 50 || isolated) {
      steps = dy > 0 ? 1 : -1;
      this.wheelAcc = 0;
    } else {
      this.wheelAcc = (this.wheelAcc || 0) + dy;
      if (Math.abs(this.wheelAcc) >= 40) {
        steps = this.wheelAcc > 0 ? 1 : -1;
        this.wheelAcc = 0;
      }
    }
    if (!steps) return;
    // Limit the step rate so that trackpad momentum cannot run away.
    const t = performance.now();
    if (t - (this.stepAt || 0) < 30) return;
    this.stepAt = t;
    // A step during a glide starts from the glide target, so that no step is lost.
    const gliding = this.glideTarget != null;
    if (!gliding) this.cancelReset();
    const from = gliding ? this.glideTarget : (this.state && this.state.offsetMin) || 0;
    this.moveTo(from, step, steps > 0 ? Math.floor : Math.ceil, steps > 0 ? 1 : -1, true);
  }
  // Step size in minutes, selected from the scroll distance in the last 150 ms.
  wheelStep(dy) {
    const t = performance.now();
    const dir = Math.sign(dy);
    let list = this.samples || [];
    const last = list[list.length - 1];
    if (!last || t - last.t > 200 || Math.sign(last.d) !== dir) {
      list = [];
      this.gear = 0;
    }
    list = list.filter((s) => t - s.t <= 150);
    list.push({ t, d: dy });
    this.samples = list;
    const distance = list.reduce((sum, s) => sum + Math.abs(s.d), 0);
    let gear = this.gear || 0;
    if (distance > 450) gear = 2;
    else if (distance > 200) gear = Math.max(gear, 1);
    if (gear === 2 && distance < 350) gear = 1;
    if (gear === 1 && distance < 150) gear = 0;
    this.gear = gear;
    return [5, 15, 60][gear];
  }
  // Moves the shift to a multiple of 'step' minutes on the local clock.
  moveTo(raw, step, round, advance, smooth) {
    const nowMs = Date.now();
    const zone = new Date(nowMs + raw * 60000).getTimezoneOffset();
    const localMin = Math.floor((nowMs + raw * 60000) / 60000) - zone;
    const target = (round(localMin / step) + advance) * step + zone;
    const next = (target * 60000 - nowMs) / 60000;
    if (smooth) this.glide(next);
    else this.applyOffset(next);
  }
  // Eases the hands to the target. A new target redirects a glide in progress.
  glide(target) {
    if (!(CONFIGURATION.scrollSmoothing ?? 80)) {
      this.glideTarget = null;
      this.applyOffset(target);
      return;
    }
    const running = this.glideTarget != null;
    this.glideTarget = target;
    if (running) return;
    let prev = performance.now() - 16;
    const tick = (t) => {
      const dt = Math.max(0, Math.min(50, t - prev));
      prev = t;
      const cur = (this.state && this.state.offsetMin) || 0;
      // About 95 % of the distance is covered in the smoothing time.
      const share = 1 - Math.exp((-3 * dt) / (CONFIGURATION.scrollSmoothing ?? 80));
      let next = cur + (this.glideTarget - cur) * share;
      const done = Math.abs(this.glideTarget - next) < 0.5;
      if (done) next = this.glideTarget;
      this.applyOffset(next);
      if (done) this.glideTarget = null;
      this.raf = done ? null : requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }
  // Shows the completed circle and shrinks it toward the arc end point in 200 ms.
  startGhost(direction) {
    this.stopGhost();
    const start = performance.now();
    this.setState({ ghost: { done: 0, direction } });
    const tick = (t) => {
      const done = Math.max(0, Math.min(1, (t - start) / 200));
      this.setState({ ghost: done < 1 ? { done, direction } : null });
      this.ghostRaf = done < 1 ? requestAnimationFrame(tick) : null;
    };
    this.ghostRaf = requestAnimationFrame(tick);
  }
  stopGhost() {
    if (this.ghostRaf) cancelAnimationFrame(this.ghostRaf);
    this.ghostRaf = null;
    if (this.state && this.state.ghost) this.setState({ ghost: null });
  }
  applyOffset(next) {
    const nowMs = Date.now();
    const cur = (this.state && this.state.offsetMin) || 0;
    this.setState({ offsetMin: next });
    const turnsBefore = Math.floor(Math.abs(cur) / 1440);
    const turnsAfter = Math.floor(Math.abs(next) / 1440);
    if (turnsAfter > turnsBefore) this.startGhost(Math.sign(next));
    else if (turnsAfter < turnsBefore) this.stopGhost();
    // Local minutes, rounded to absorb the time that passes during a glide.
    const toLocal = (offset) => {
      const ms = nowMs + offset * 60000;
      return Math.round(ms / 6000) / 10 - new Date(ms).getTimezoneOffset();
    };
    const a = toLocal(cur);
    const b = toLocal(next);
    // An hour that made a sound stays silent until the time is more than 5 minutes from it.
    if (this.lockedHour != null && Math.abs(b - this.lockedHour) > 5) this.lockedHour = null;
    const round = b > a ? Math.floor : Math.ceil;
    if (round(a / 60) !== round(b / 60)) {
      const hour = round(b / 60) * 60;
      if (hour !== this.lockedHour) {
        this.lockedHour = hour;
        this.playSfx();
      }
    }
  }
  // Clockwise angle of the pointer in degrees, or null near the center.
  pointerAngle(e) {
    const box = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - box.left - box.width / 2;
    const y = e.clientY - box.top - box.height / 2;
    if (Math.hypot(x, y) < box.width * 0.05) return null;
    return (Math.atan2(x, -y) * 180) / Math.PI;
  }
  handleDown(e) {
    this.unlockSound();
    if (e.button !== 0 || this.drag) return;
    // A press that stops a spin, or that occurs during scrolling, is not a reset click.
    const busy = Boolean(this.spinning && this.raf) || performance.now() - (this.wheelAt || -1000) < 100;
    const box = e.currentTarget.getBoundingClientRect();
    const onDial = Math.hypot(e.clientX - box.left - box.width / 2, e.clientY - box.top - box.height / 2) <= box.width * 0.5;
    // A press during a glide completes the glide, so that the hands stay on a mark.
    const target = this.glideTarget;
    if (target != null) this.applyOffset(target);
    this.cancelReset();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {}
    const raw = target ?? ((this.state && this.state.offsetMin) || 0);
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, at: performance.now(), moved: false, click: onDial && !busy, angle: this.pointerAngle(e), raw, trail: [{ t: performance.now(), raw }] };
  }
  handleMove(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    // Small pointer movement remains a click.
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
    d.moved = true;
    const angle = this.pointerAngle(e);
    const prev = d.angle;
    d.angle = angle;
    if (angle === null || prev === null) return;
    const delta = ((angle - prev + 540) % 360) - 180;
    if (!delta) return;
    d.raw += delta * 4;
    const t = performance.now();
    d.trail = d.trail.filter((s) => t - s.t <= 100);
    d.trail.push({ t, raw: d.raw });
    this.moveTo(d.raw, 5, Math.round, 0);
  }
  handleUp(e) {
    this.unlockSound();
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    const t = performance.now();
    if (!d.moved) {
      const scrolled = (this.wheelAt || -1000) > d.at;
      if (e.type === 'pointerup' && d.click && !scrolled) this.startReset();
      return;
    }
    const first = d.trail[0];
    const last = d.trail[d.trail.length - 1];
    if (e.type === 'pointercancel' || t - last.t > 80 || last.t <= first.t) return;
    const speed = (last.raw - first.raw) / (last.t - first.t);
    if (Math.abs(speed) > 0.3) this.spin(d.raw, Math.max(-8, Math.min(8, speed)));
  }
  // Continues a flick and decreases its speed until it stops.
  spin(raw, speed) {
    let prev = performance.now();
    this.spinning = true;
    const tick = (t) => {
      const dt = Math.max(0, Math.min(50, t - prev));
      prev = t;
      raw += speed * dt;
      speed *= Math.exp(-dt / 500);
      this.moveTo(raw, 5, Math.round, 0);
      this.raf = Math.abs(speed) > 0.05 ? requestAnimationFrame(tick) : null;
    };
    this.raf = requestAnimationFrame(tick);
  }
  render() {
    const { overlay, offsetMin, ghost } = this.state;
    if (!overlay) return;
    const shifted = offsetMin !== 0;
    const footer = overlay === 'footer';
    this.el.position.classList.toggle('lg:items-start', !footer);
    this.el.position.classList.toggle('lg:justify-end', !footer);
    this.el.position.classList.toggle('lg:items-end', footer);
    this.el.position.classList.toggle('lg:justify-start', footer);
    if (!this.unitsPerPixel) this.measure();
    const realNow = new Date();
    const now = new Date(realNow.getTime() + offsetMin * 60000);
    const local = readTime(this.localFormat, now);
    const alex = readTime(this.alexFormat, now);
    const sameTime = local.h === alex.h && local.m === alex.m;
    const difference = ((alex.day - local.day) / 60000 + (alex.h - local.h) * 60 + alex.m - local.m) / 60;
    const suffix = difference ? ` (${difference > 0 ? '+' : '–'}${Math.abs(difference)}h)` : '';
    const primary = CONFIGURATION.primaryHand === 'Alex' ? 'Alex' : 'You';
    const you = { name: 'You', time: local };
    const other = { name: 'Alex', time: alex };
    const people = sameTime ? [{ name: 'You & Alex', time: local }] : [you, other];
    const isPrimary = (p) => sameTime || p.name === primary;

    this.el.readouts.forEach((row, i) => {
      const p = people[i];
      row.hidden = !p;
      if (!p) return;
      row.style.background = shifted && isPrimary(p) ? 'var(--tz-color-highlight)' : 'transparent';
      const name = byClass(row, 'tz-name');
      name.textContent = p.name;
      if (p.name === 'Alex' && suffix) {
        const span = document.createElement('span');
        span.className = 'tz-difference';
        span.textContent = suffix;
        name.append(span);
      }
      byClass(row, 'tz-time').textContent = pad(p.time.h) + ':' + pad(p.time.m);
      byClass(row, 'tz-date').textContent = formatDate(p.time.day);
    });

    // The primary hand is last, so that it is drawn on top.
    const ordered = [...people].sort((a, b) => isPrimary(a) - isPrimary(b));
    this.el.hands.forEach((hand, i) => {
      const p = ordered[i];
      hand.hidden = !p;
      if (!p) return;
      const angle = ((p.time.frac - 12) / 24) * 360;
      hand.style.transform = `rotate(${angle}deg)`;
      hand.style.color = shifted && isPrimary(p) ? 'var(--tz-color-accent)' : 'var(--tz-color-hand)';
      const label = byClass(hand, 'tz-hand-label');
      label.textContent = p.name.toUpperCase();
      label.style.transform = `rotate(${Math.sin((angle * Math.PI) / 180) >= 0 ? 180 : 0}deg)`;
    });
    this.el.hub.style.borderColor = shifted ? 'var(--tz-color-accent)' : 'var(--tz-color-hand)';

    const primaryFrac = primary === 'Alex' ? alex.frac : local.frac;
    const realFrac = (((primaryFrac - offsetMin / 60) % 24) + 24) % 24;
    const startTurn = ((realFrac - 12) / 24) * 360 - 90;
    const arcRadius = 200 - this.sizes.arc / 2 + 0.4 * this.unitsPerPixel;
    const circumference = 2 * Math.PI * arcRadius;
    const sweep = (offsetMin / 1440) * 360;
    const arcLength = Math.abs(sweep) % 360;
    const drawArc = (el, degrees, turn) => setAttributes(el, { r: arcRadius, 'stroke-width': this.sizes.arc, 'stroke-dasharray': `${(degrees / 360) * circumference} ${circumference}`, transform: `rotate(${turn} 200 200)` });
    drawArc(this.el.arc, arcLength, startTurn - (sweep < 0 ? arcLength : 0));
    drawArc(this.el.ghost, ghost ? 360 * (1 - ghost.done) : 0, startTurn + (ghost && ghost.direction > 0 ? 360 * ghost.done : 0));
    this.el.ghost.style.display = ghost ? '' : 'none';

    // Dots are kept between redraws, so that each one is delayed only when it first appears.
    const turns = Math.floor(Math.abs(offsetMin) / 1440);
    const dots = this.el.dots;
    while (dots.childElementCount > turns) dots.lastElementChild.remove();
    while (dots.childElementCount < turns) {
      const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('class', 'tz-turn-dot');
      dots.append(dot);
    }
    const radius = this.sizes.dot / 2;
    const orbit = 200 + this.sizes.distance + radius;
    const pitch = ((2 * radius + this.sizes.spacing) / orbit) * (12 / Math.PI) * Math.sign(offsetMin);
    [...dots.children].forEach((dot, i) => {
      const at = point(realFrac + i * pitch, orbit);
      setAttributes(dot, { cx: at.x, cy: at.y, r: radius });
    });

    this.el.hint.hidden = shifted;
    this.el.shiftLabel.hidden = !shifted;
    this.el.reset.hidden = !shifted;
    this.el.shiftLabel.textContent = this.formatShift(offsetMin);

    // Next redraw at the next minute of the shifted or the real clock, whichever is first.
    const wait = Math.min(60000 - (now.getTime() % 60000), 60000 - (realNow.getTime() % 60000));
    clearTimeout(this.minuteTimer);
    this.minuteTimer = setTimeout(() => this.requestRender(), wait + 20);
  }
}

new TimezoneWidget(document.querySelector('.tz-overlay')).mount();
