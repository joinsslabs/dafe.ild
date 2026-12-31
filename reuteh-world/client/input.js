// Touch, mouse, keyboard and gamepad all feed one small state object, so gameplay code never asks what device it is on.
export const isTouch = () => matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
export class Input {
  constructor(canvas, stick) {
    this.c = canvas; this.stick = stick; this.move = [0, 0]; this.look = [0, 0]; this.zoom = 0; this.keys = new Set(); this.taps = []; this.hold = null; this.hover = null; this.enabled = false; this.on = {}; this.jumpHeld = false; this.downHeld = false; this.sens = 1; this.ptr = new Map(); this.mouse = [0, 0];
    const start = (e) => {
      if (!this.enabled) return; e.preventDefault(); this.on.any?.(e.pointerType);
      if (document.pointerLockElement === canvas) { this.taps.push({ centre: true, erase: e.button === 2, pick: e.button === 1 }); if (e.button === 0 || e.button === 2) this.hold = { centre: true, erase: e.button === 2, at: performance.now(), lock: true }; return; }
      try { canvas.setPointerCapture(e.pointerId); } catch {}
      const touch = e.pointerType !== 'mouse', side = touch && e.clientX < innerWidth * .42 && e.clientY > innerHeight * .32 && ![...this.ptr.values()].some(p => p.stick);
      this.ptr.set(e.pointerId, { stick: side, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, at: performance.now(), moved: 0, btn: e.button, touch });
      if (side) { stick.style.left = e.clientX + 'px'; stick.style.top = e.clientY + 'px'; stick.classList.add('on'); }
    };
    const move = (e) => {
      if (!this.enabled) return;
      if (document.pointerLockElement === canvas) { if (Math.abs(e.movementX) < 400) { this.look[0] -= e.movementX * .0024 * this.sens; this.look[1] -= e.movementY * .0024 * this.sens; } return; }
      this.mouse = [e.clientX, e.clientY]; if (e.pointerType === 'mouse') this.hover = this.mouse;
      const p = this.ptr.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; p.moved = Math.max(p.moved, Math.hypot(p.x - p.x0, p.y - p.y0));
      if (p.stick) { let mx = (p.x - p.x0) / 56, my = (p.y - p.y0) / 56; const l = Math.hypot(mx, my); if (l > 1) { mx /= l; my /= l; } this.stickV = l < .18 ? [0, 0] : [mx, -my]; stick.firstElementChild.style.transform = `translate(${mx * 40}px,${my * 40}px)`; return; }
      const looks = [...this.ptr.values()].filter(q => !q.stick);
      if (looks.length === 2) { const d = Math.hypot(looks[0].x - looks[1].x, looks[0].y - looks[1].y); if (this.pinch) this.zoom += (this.pinch - d) * .02; this.pinch = d; p.moved = 99; return; }
      if (p.moved > 9) { this.look[0] -= dx * .0052 * this.sens; this.look[1] -= dy * .0052 * this.sens; if (this.hold?.p === p) this.hold = null; }
    };
    const end = (e) => {
      if (document.pointerLockElement === canvas || this.hold?.lock) { this.hold = null; return; }
      const p = this.ptr.get(e.pointerId); if (!p) return; this.ptr.delete(e.pointerId); this.pinch = 0;
      if (p.stick) { this.stickV = [0, 0]; stick.classList.remove('on'); stick.firstElementChild.style.transform = ''; return; }
      const held = this.hold?.p === p; if (held) this.hold = null;
      if (e.type === 'pointerup' && p.moved < 12 && !held && performance.now() - p.at < 420) this.taps.push({ x: p.x, y: p.y, erase: p.btn === 2, pick: p.btn === 1, touch: p.touch });
    };
    canvas.addEventListener('pointerdown', start); addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('wheel', e => { e.preventDefault(); if (this.enabled) this.on.wheel?.(Math.sign(e.deltaY), e.ctrlKey || e.altKey); }, { passive: false });
    const typing = () => /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
    addEventListener('keydown', e => { if (typing()) return; if (['Space', 'ArrowUp', 'ArrowDown', 'Tab'].includes(e.code) && this.enabled) e.preventDefault(); if (e.repeat) return; this.keys.add(e.code); this.on.key?.(e.code, e); });
    addEventListener('keyup', e => this.keys.delete(e.code)); addEventListener('blur', () => { this.keys.clear(); this.hold = null; });
    // pages must not scroll, zoom or select under small hands
    for (const n of ['gesturestart', 'dblclick']) document.addEventListener(n, e => e.preventDefault());
  }
  lock() { if (!isTouch()) try { this.c.requestPointerLock?.()?.catch?.(() => {}); } catch {} }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); this.hold = null; }
  get locked() { return document.pointerLockElement === this.c; }
  poll() {
    const k = (...c) => c.some(q => this.keys.has(q)) ? 1 : 0; let x = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft'), y = k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown'); const l = Math.hypot(x, y) || 1; x /= l; y /= l; this.run = !!k('ShiftLeft', 'ShiftRight');
    if (this.stickV && (this.stickV[0] || this.stickV[1])) { [x, y] = this.stickV; if (Math.hypot(x, y) > .92) this.run = true; }
    let jump = !!k('Space') || this.jumpHeld, down = !!k('KeyC', 'ControlLeft') || this.downHeld;
    const g = navigator.getGamepads?.()?.find?.(q => q?.connected);
    if (g) { const dz = (v) => (Math.abs(v) < .16 ? 0 : v); if (dz(g.axes[0]) || dz(g.axes[1])) { x = dz(g.axes[0]); y = -dz(g.axes[1]); this.run = Math.hypot(x, y) > .92; } this.look[0] -= dz(g.axes[2] ?? 0) * .045 * this.sens; this.look[1] -= dz(g.axes[3] ?? 0) * .035 * this.sens; const b = g.buttons.map(q => q.pressed), was = this.pad ?? []; b.forEach((v, i) => { if (v && !was[i]) this.on.pad?.(i); }); this.pad = b; jump ||= b[0]; down ||= !!b[10]; }
    this.move = [x, y]; this.jump = jump; this.down = down;
    for (const p of this.ptr.values()) if (!p.stick && !this.hold && p.moved < 10 && performance.now() - p.at > 380) this.hold = { p, x: p.x, y: p.y, at: performance.now(), touch: p.touch, erase: true };
  }
}
