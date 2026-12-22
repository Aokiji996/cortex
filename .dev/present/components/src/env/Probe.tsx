// The environment probe: proves, in each host, that the library is linked as source, that one
// React is shared, that the browser-only libraries load by dynamic import, and that WebGL draws.
// Rendered by apps/deck/env-probe.html and apps/docs/src/env-probe/env-probe.tsx; read by
// scripts/env-check.mjs. It is env tooling, not one of the eight content components.
import { useEffect, useState, version as reactVersion } from 'react';

type Report = Record<string, string | number | boolean>;

declare global {
  interface Window {
    __envProbe?: Report;
  }
}

async function runProbe(host: string): Promise<Report> {
  const report: Report = { host, react: reactVersion };

  const THREE = await import('three');
  report.three = THREE.REVISION;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  report.gl = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  renderer.setClearColor(0xd33682, 1);
  renderer.render(new THREE.Scene(), new THREE.PerspectiveCamera());
  const px = new Uint8Array(4);
  gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  report.drewPixel = px[0] === 0xd3 && px[1] === 0x36 && px[2] === 0x82;

  const spark = await import('@sparkjsdev/spark');
  report.spark = typeof spark.SplatMesh === 'function';
  renderer.dispose();
  renderer.forceContextLoss();

  const plotly = await import('plotly.js-dist-min');
  report.plotly = String((plotly.default ?? plotly).version);

  const slider = await import('react-compare-slider');
  report.compareSlider = typeof slider.ReactCompareSlider === 'function';

  const katex = await import('katex');
  report.katex = (katex.default ?? katex).version;
  return report;
}

export default function EnvProbe({ host }: { host: string }) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    runProbe(host).then(
      (r) => {
        window.__envProbe = r;
        setReport(r);
      },
      (e: unknown) => {
        window.__envProbe = { host, error: String(e) };
        setError(String(e));
      },
    );
  }, [host]);

  const state = error ? 'error' : report ? 'ok' : 'loading';
  return (
    <pre id="env-probe" data-state={state}>
      {error ?? (report ? JSON.stringify(report, null, 2) : `env probe (${host}): loading`)}
    </pre>
  );
}
