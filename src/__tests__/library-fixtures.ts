import JSZip from 'jszip';
import { FLAParser } from '../fla-parser';
import type { FLADocument } from '../types';

/** A solid red rectangle shape, in pixels (the XML stores twips). */
export function rectShape(x: number, y: number, w: number, h: number, color = '#FF0000'): string {
  const t = (v: number) => Math.round(v * 20);
  const [x0, y0, x1, y1] = [t(x), t(y), t(x + w), t(y + h)];
  return `<DOMShape>
  <fills><FillStyle index="1"><SolidColor color="${color}"/></FillStyle></fills>
  <strokes></strokes>
  <edges><Edge fillStyle0="1" edges="!${x0} ${y0}|${x1} ${y0}|${x1} ${y1}|${x0} ${y1}|${x0} ${y0}"/></edges>
</DOMShape>`;
}

export function symbolXml(name: string, symbolType: string, frames: string[], attributes = ''): string {
  const frameXml = frames
    .map((elements, i) => `<DOMFrame index="${i}" duration="1"><elements>${elements}</elements></DOMFrame>`)
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<DOMSymbolItem xmlns="http://ns.adobe.com/xfl/2008/" name="${name}" symbolType="${symbolType}" ${attributes}>
  <timeline><DOMTimeline name="${name}"><layers><DOMLayer name="Layer 1"><frames>${frameXml}</frames></DOMLayer></layers></DOMTimeline></timeline>
</DOMSymbolItem>`;
}

export function instanceXml(name: string, symbolType: string, tx = 0, ty = 0): string {
  return `<DOMSymbolInstance libraryItemName="${name}" symbolType="${symbolType}"><matrix><Matrix tx="${tx}" ty="${ty}"/></matrix></DOMSymbolInstance>`;
}

// 2×1 PNG: one red pixel, one blue pixel.
export const PNG_2x1 = Uint8Array.from(atob(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADklEQVR4nGP4z8AAQv8BD/kD/YURmXYAAAAASUVORK5CYII='
), (c) => c.charCodeAt(0));

/**
 * A document whose library holds:
 * - `Art/Box`: a graphic whose rectangle jumps between two places over two frames
 *   (frame 1: x -30..70, y -20..40; frame 2: x 100..120, y 0..10);
 * - `Clip`: a one-frame movie clip holding `Art/Box` moved 10px right;
 * - `Empty`: a graphic that draws nothing;
 * - `Far`: a graphic drawn far from its registration point (x 1500..1600, y -2000..-1950);
 * - `Btn`: a button whose Up/Over/Down states are x 0..40, y 0..20 and whose Hit
 *   frame is a huge rectangle (x -500..500);
 * - `Wrapper`: a one-frame movie clip holding `Art/Box` as a movie clip, so it
 *   animates through its child;
 * - `Sliced`: a 9-slice graphic, x -40..40, y -20..20;
 * - `pixel.png`: a 2×1 bitmap.
 */
export async function createLibraryFla(): Promise<File> {
  const zip = new JSZip();
  const symbols: Record<string, string> = {
    'Art/Box': symbolXml('Art/Box', 'graphic', [rectShape(-30, -20, 100, 60), rectShape(100, 0, 20, 10)]),
    'Clip': symbolXml('Clip', 'movieclip', [instanceXml('Art/Box', 'graphic', 10, 0)]),
    'Empty': symbolXml('Empty', 'graphic', ['']),
    'Far': symbolXml('Far', 'graphic', [rectShape(1500, -2000, 100, 50)]),
    'Btn': symbolXml('Btn', 'button', [
      rectShape(0, 0, 40, 20), rectShape(0, 0, 40, 20, '#00FF00'), rectShape(0, 0, 40, 20, '#0000FF'),
      rectShape(-500, -500, 1000, 1000),
    ]),
    'Wrapper': symbolXml('Wrapper', 'movieclip', [instanceXml('Art/Box', 'movieclip')]),
    'Sliced': symbolXml('Sliced', 'graphic', [rectShape(-40, -20, 80, 40)],
      'scalingGrid="true" scalingGridRect="-600 -200 600 200"'),
  };
  const includes = Object.keys(symbols).map((name) => `<Include href="${name}.xml"/>`).join('');
  zip.file('DOMDocument.xml', `<?xml version="1.0" encoding="UTF-8"?>
<DOMDocument xmlns="http://ns.adobe.com/xfl/2008/" width="200" height="150" frameRate="12" backgroundColor="#FFFFFF">
  <media><DOMBitmapItem name="pixel.png" href="pixel.png"/></media>
  <symbols>${includes}</symbols>
  <timelines><DOMTimeline name="Scene 1"><layers><DOMLayer name="Layer 1"><frames>
    <DOMFrame index="0" duration="2"><elements>${instanceXml('Clip', 'movieclip', 60, 60)}</elements></DOMFrame>
  </frames></DOMLayer></layers></DOMTimeline></timelines>
</DOMDocument>`);
  for (const [name, xml] of Object.entries(symbols)) zip.file(`LIBRARY/${name}.xml`, xml);
  zip.file('LIBRARY/pixel.png', PNG_2x1);
  const blob = await zip.generateAsync({ type: 'blob' });
  return new File([blob], 'library.fla', { type: 'application/octet-stream' });
}

export async function loadLibraryDocument(): Promise<FLADocument> {
  return new FLAParser().parse(await createLibraryFla());
}
