// Keyboard, mouse aim and touch, merged into one stick: x right, y climb.
const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));
const dead = (v: number) => (Math.abs(v) < 0.07 ? 0 : v);

export class Input {
  x = 0; y = 0; burn = false; brake = false;
  touch = matchMedia('(pointer: coarse)').matches;
  private keys = new Set<string>();
  private mouse: { x: number; y: number } | null = null;
  private mouseBurn = false;
  private stick: { id: number; x: number; y: number; dx: number; dy: number } | null = null;
  private held = { burn: new Set<number>(), brake: new Set<number>() };

  constructor(area: HTMLElement, private knob: HTMLElement, burnBtn: HTMLElement, brakeBtn: HTMLElement, onKey: (code: string) => void) {
    addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^(Arrow|Space)/.test(e.code) && !(e.target as HTMLElement).closest?.('button, input')) e.preventDefault();
      if (!e.repeat) onKey(e.code);
      this.keys.add(e.code);
      if (/^(Arrow|Key[WASD]$)/.test(e.code)) this.mouse = null;
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.clear());

    area.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') { this.mouseBurn = e.button === 0; return; }
      this.touch = true;
      if (this.stick) return;
      this.stick = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
      area.setPointerCapture(e.pointerId);
      this.draw();
    });
    area.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') {
        const r = Math.min(innerWidth, innerHeight) * 0.42;
        this.mouse = { x: clamp1((e.clientX - innerWidth / 2) / r), y: clamp1((innerHeight / 2 - e.clientY) / r) };
      } else if (this.stick?.id === e.pointerId) {
        const R = 58;
        let dx = e.clientX - this.stick.x, dy = e.clientY - this.stick.y;
        const l = Math.hypot(dx, dy);
        if (l > R) { // the base follows the thumb, so the stick never runs out
          this.stick.x += dx * (1 - R / l); this.stick.y += dy * (1 - R / l);
          dx *= R / l; dy *= R / l;
        }
        this.stick.dx = dx / R; this.stick.dy = dy / R;
        this.draw();
      }
    });
    const up = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') this.mouseBurn = false;
      if (this.stick?.id === e.pointerId) { this.stick = null; this.draw(); }
    };
    area.addEventListener('pointerup', up);
    area.addEventListener('pointercancel', up);
    area.addEventListener('contextmenu', (e) => e.preventDefault());

    for (const [el, set] of [[burnBtn, this.held.burn], [brakeBtn, this.held.brake]] as const) {
      el.addEventListener('pointerdown', (e) => { set.add(e.pointerId); el.setPointerCapture(e.pointerId); el.classList.add('on'); e.preventDefault(); });
      const off = (e: PointerEvent) => { set.delete(e.pointerId); if (!set.size) el.classList.remove('on'); };
      el.addEventListener('pointerup', off);
      el.addEventListener('pointercancel', off);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }

  private draw() {
    this.knob.hidden = !this.stick;
    if (!this.stick) return;
    this.knob.style.transform = `translate(${this.stick.x}px, ${this.stick.y}px)`;
    (this.knob.firstElementChild as HTMLElement).style.transform = `translate(${this.stick.dx * 58}px, ${this.stick.dy * 58}px)`;
  }

  clear() {
    this.keys.clear(); this.mouse = null; this.mouseBurn = false; this.stick = null;
    this.held.burn.clear(); this.held.brake.clear(); this.draw();
    document.querySelectorAll('.pad .on').forEach((e) => e.classList.remove('on'));
  }

  read(invert: boolean) {
    const k = (...c: string[]) => (c.some((q) => this.keys.has(q)) ? 1 : 0);
    let x = k('ArrowRight', 'KeyD') - k('ArrowLeft', 'KeyA');
    let y = k('ArrowUp', 'KeyW') - k('ArrowDown', 'KeyS');
    if (!x && !y) {
      if (this.stick) { x = dead(this.stick.dx); y = dead(-this.stick.dy); }
      else if (this.mouse) { x = dead(this.mouse.x); y = dead(this.mouse.y); }
    }
    this.x = x; this.y = invert ? -y : y;
    this.burn = !!k('Space') || this.mouseBurn || this.held.burn.size > 0;
    this.brake = !!k('ShiftLeft', 'ShiftRight') || this.held.brake.size > 0;
  }
}
