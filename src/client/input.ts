const held = new Set<string>();
let mouseDown = false;
let dashQueued = false;
export const mouse = { x: 0, y: 0 };

const MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'];

/** `active` says whether the match has the controls; otherwise keys belong to the menus. */
export function listen(canvas: HTMLCanvasElement, active: () => boolean): void {
  addEventListener('keydown', (e) => {
    if (!active() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Space' || e.code.startsWith('Shift')) {
      if (!e.repeat) dashQueued = true;
    } else if (MOVE_KEYS.includes(e.code)) held.add(e.code);
    else return;
    e.preventDefault();
  });
  addEventListener('keyup', (e) => held.delete(e.code));
  addEventListener('blur', releaseAll);
  addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
  canvas.addEventListener('mousedown', (e) => {
    if (e.button === 0) mouseDown = true;
    if (e.button === 2) dashQueued = true;
  });
  addEventListener('mouseup', (e) => { if (e.button === 0) mouseDown = false; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
}

export function releaseAll(): void {
  held.clear();
  mouseDown = dashQueued = false;
}

/** Read the controls for one tick; a dash press is reported once. */
export function readControls(): { mx: number; my: number; dash: boolean; fire: boolean } {
  const down = (...codes: string[]) => (codes.some((c) => held.has(c)) ? 1 : 0);
  const dash = dashQueued;
  dashQueued = false;
  return {
    mx: down('KeyD', 'ArrowRight') - down('KeyA', 'ArrowLeft'),
    my: down('KeyS', 'ArrowDown') - down('KeyW', 'ArrowUp'),
    dash, fire: mouseDown,
  };
}
