/** Long enough for a resetting graphics driver to come back before the page asks for a context. */
export const RELOAD_DELAY_MS = 3000;

/**
 * Reloads the page when the WebGL context is lost: the decoded textures are gone by then
 * (`releaseImageAfterUpload`), so three cannot restore the scene in place. The fish's memory is
 * saved on the way out (`pagehide`).
 */
export function reloadOnContextLoss(
  canvas: Pick<EventTarget, 'addEventListener'>,
  reload: () => void,
  schedule: (run: () => void, ms: number) => unknown = setTimeout,
): void {
  canvas.addEventListener('webglcontextlost', () => schedule(reload, RELOAD_DELAY_MS), {
    once: true,
  });
}
