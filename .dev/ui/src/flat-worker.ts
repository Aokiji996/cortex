// The look for one flat colour on a drawn picture, away from the page: the browser decodes the
// picture's bytes and scales them down to about a million pixels here, in a worker of the page's
// own, so that a very large picture never holds the page. Built apart (build.mjs) and started by
// src/ui/viewers/picture.tsx with the bytes, their type and the picture's size; it answers with the
// one colour, or null (more than one colour), or { failed: true } when it could not decode them.
import { flatColour } from './pictures.ts';

interface Ask { bytes: ArrayBuffer; type: string; w: number; h: number }

const scope = globalThis as unknown as { onmessage: ((e: MessageEvent<Ask>) => void) | null; postMessage(m: unknown): void };
scope.onmessage = (e) => {
  void (async () => {
    const { bytes, type, w, h } = e.data;
    const k = Math.min(1, Math.sqrt(1e6 / (w * h))), cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));
    let copy: ImageBitmap;
    try { copy = await createImageBitmap(new Blob([bytes], { type }), { resizeWidth: cw, resizeHeight: ch, resizeQuality: 'high' }); } catch { scope.postMessage({ failed: true }); return; }
    try {
      const g = new OffscreenCanvas(cw, ch).getContext('2d', { willReadFrequently: true });
      if (!g) { scope.postMessage({ failed: true }); return; }
      g.drawImage(copy, 0, 0);
      scope.postMessage({ colour: flatColour(g.getImageData(0, 0, cw, ch).data) });
    } catch { scope.postMessage({ failed: true }); } finally { copy.close(); }
  })();
};
