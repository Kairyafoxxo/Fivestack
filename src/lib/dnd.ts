/**
 * Pointer-based drag and drop from a palette onto a map. HTML5 drag and drop is
 * unreliable inside the Windows webview, so this follows the pointer itself and
 * fires a "fs-drop" window event where the pointer is released.
 */
export interface DropDetail {
  clientX: number;
  clientY: number;
  data: string;
}

let lastDragEnd = 0;
/** True right after a drag ended, so the click that may follow can be ignored. */
export const justDragged = () => Date.now() - lastDragEnd < 300;

export function startPaletteDrag(e: React.PointerEvent, data: object, icon?: string) {
  if (e.button !== 0) return;
  const sx = e.clientX;
  const sy = e.clientY;
  let ghost: HTMLElement | null = null;

  const move = (ev: PointerEvent) => {
    if (!ghost && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 4) {
      ghost = document.createElement("div");
      ghost.className = "drag-ghost";
      if (icon) {
        const img = document.createElement("img");
        img.src = icon;
        ghost.appendChild(img);
      }
      document.body.appendChild(ghost);
      document.body.classList.add("dragging");
    }
    if (ghost) ghost.style.transform = `translate(${ev.clientX - 18}px, ${ev.clientY - 18}px)`;
  };
  const end = (ev: PointerEvent) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", cancel);
    if (!ghost) return;
    ghost.remove();
    document.body.classList.remove("dragging");
    window.dispatchEvent(
      new CustomEvent<DropDetail>("fs-drop", { detail: { clientX: ev.clientX, clientY: ev.clientY, data: JSON.stringify(data) } }),
    );
    lastDragEnd = Date.now();
  };
  const cancel = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", cancel);
    ghost?.remove();
    document.body.classList.remove("dragging");
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", cancel);
}
