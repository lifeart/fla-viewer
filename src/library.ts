import type { FLADocument, Symbol, Timeline, SymbolInstance } from './types';
import { FLARenderer } from './renderer';
import { getWithNormalizedPath } from './path-utils';

export type LibraryItemKind = 'symbol' | 'bitmap' | 'sound' | 'video';

export interface LibraryItem {
  kind: LibraryItemKind;
  name: string;
  /** Short human-readable description: symbol type and frames, pixel size, audio format... */
  detail: string;
}

export interface SymbolBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

const KIND_ORDER: Record<LibraryItemKind, number> = { symbol: 0, bitmap: 1, sound: 2, video: 3 };

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function formatSeconds(seconds: number): string {
  return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)}s`;
}

/** Every item in the document's library, sorted by kind, then by name. */
export function listLibraryItems(doc: FLADocument): LibraryItem[] {
  const items: LibraryItem[] = [];

  for (const symbol of doc.symbols.values()) {
    const frames = Math.max(1, symbol.timeline.totalFrames);
    items.push({ kind: 'symbol', name: symbol.name, detail: `${symbol.symbolType}, ${plural(frames, 'frame')}` });
  }
  for (const bitmap of doc.bitmaps.values()) {
    // Older files omit the frame size; the decoded image knows it.
    const width = bitmap.width || bitmap.imageData?.naturalWidth || 0;
    const height = bitmap.height || bitmap.imageData?.naturalHeight || 0;
    items.push({ kind: 'bitmap', name: bitmap.name, detail: width && height ? `${width}×${height}` : 'bitmap' });
  }
  for (const sound of doc.sounds.values()) {
    const parts: string[] = [];
    if (sound.format) parts.push(sound.format);
    const duration = sound.audioData?.duration
      ?? (sound.sampleCount && sound.sampleRate ? sound.sampleCount / sound.sampleRate : undefined);
    if (duration !== undefined) parts.push(formatSeconds(duration));
    items.push({ kind: 'sound', name: sound.name, detail: parts.join(', ') || 'sound' });
  }
  for (const video of doc.videos.values()) {
    const parts = [`${video.width}×${video.height}`];
    if (video.fps) parts.push(`${video.fps} fps`);
    if (video.duration) parts.push(formatSeconds(video.duration));
    items.push({ kind: 'video', name: video.name, detail: parts.join(', ') });
  }

  // Symbols and bitmaps can share a name; keep the first of each kind/name pair.
  const seen = new Set<string>();
  return items
    .filter((item) => {
      const key = `${item.kind}\u0000${item.name}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
      || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}

/** Items whose name contains every word of the query (case-insensitive), optionally of one kind. */
export function filterLibraryItems(items: LibraryItem[], query: string, kind?: LibraryItemKind): LibraryItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (kind && item.kind !== kind) return false;
    const name = item.name.toLowerCase();
    return words.every((w) => name.includes(w));
  });
}

/** Library name of the helper symbol that scales a previewed symbol. */
export const PREVIEW_WRAPPER_NAME = '__fla_viewer_library_preview__';

/**
 * Frames the preview of `symbol` has: its whole timeline, except a button,
 * which shows its Up state (Animate never draws the Hit frame).
 */
export function previewFrameCount(symbol: Symbol): number {
  return symbol.symbolType === 'button' ? 1 : Math.max(1, symbol.timeline.totalFrames);
}

function singleLayerTimeline(name: string, totalFrames: number, instance: SymbolInstance): Timeline {
  return {
    name,
    totalFrames,
    referenceLayers: new Set(),
    layers: [{
      name: 'Preview',
      color: '#000000',
      visible: true,
      locked: false,
      outline: false,
      frames: [{ index: 0, duration: totalFrames, keyMode: 0, elements: [instance] }],
    }],
  };
}

/**
 * A document whose only scene plays `symbol` from its first frame to its last,
 * with the symbol's `bounds` (in the symbol's own coordinates) mapped to the
 * stage at `scale`. Stage sides are rounded up to even numbers (for H.264)
 * and to at least `minSide`; the artwork is centred on the stage.
 *
 * The scale sits on a helper symbol wrapped around the real one, so the
 * symbol itself is placed at 1:1: a 9-slice symbol scales uniformly, as in
 * Animate's library, instead of stretching its centre.
 */
export function symbolPreviewDocument(
  doc: FLADocument,
  symbol: Symbol,
  bounds: SymbolBounds,
  scale: number = 1,
  minSide: number = 2,
): FLADocument {
  const totalFrames = previewFrameCount(symbol);
  const evenCeil = (v: number) => Math.max(2, Math.ceil(minSide / 2) * 2, Math.ceil(v / 2) * 2);
  const width = evenCeil(bounds.width * scale);
  const height = evenCeil(bounds.height * scale);

  // Centre the bounds on the (rounded-up) stage.
  const tx = (width - bounds.width * scale) / 2 - bounds.x * scale;
  const ty = (height - bounds.height * scale) / 2 - bounds.y * scale;

  const inner: SymbolInstance = {
    type: 'symbol',
    libraryItemName: symbol.name,
    // A graphic instance follows the preview's frame number, so frame N of the
    // preview (and of an export) is frame N of the symbol, whatever its type.
    symbolType: symbol.symbolType === 'button' ? 'button' : 'graphic',
    matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
    transformationPoint: { x: 0, y: 0 },
    loop: 'loop',
    firstFrame: 0,
  };
  const wrapper: Symbol = {
    name: PREVIEW_WRAPPER_NAME,
    itemID: PREVIEW_WRAPPER_NAME,
    symbolType: 'graphic',
    timeline: singleLayerTimeline(PREVIEW_WRAPPER_NAME, totalFrames, inner),
  } as Symbol;
  const outer: SymbolInstance = {
    ...inner,
    libraryItemName: PREVIEW_WRAPPER_NAME,
    symbolType: 'graphic',
    matrix: { a: scale, b: 0, c: 0, d: scale, tx, ty },
  };

  const symbols = new Map(doc.symbols);
  symbols.set(PREVIEW_WRAPPER_NAME, wrapper);

  return {
    ...doc,
    width,
    height,
    symbols,
    timelines: [singleLayerTimeline(symbol.name, totalFrames, outer)],
    viewAngle3D: undefined,
    vanishingPoint3D: undefined,
  };
}

/** Longest side, in pixels, of a symbol export. */
export const MAX_EXPORT_SIDE = 4096;
/** Limits of the H.264 profile the MP4 exporter uses (avc1.42001f, level 3.1). */
export const H264_MIN_SIDE = 16;
export const H264_MAX_CODED_AREA = 921_600;

/**
 * Scale and minimum stage side for exporting a symbol with `bounds`: 1:1 where
 * possible, scaled down to fit MAX_EXPORT_SIDE, and for H.264 also padded to
 * at least 16px a side and scaled to fit level 3.1's coded area (sides rounded
 * up to whole 16px macroblocks).
 */
export function exportLayout(bounds: SymbolBounds, h264: boolean): { scale: number; minSide: number } {
  let scale = Math.min(1, MAX_EXPORT_SIDE / Math.max(bounds.width, bounds.height, 1));
  if (!h264) return { scale, minSide: 2 };

  const side = (v: number) => Math.max(H264_MIN_SIDE, Math.ceil(v * scale / 2) * 2);
  const coded = () => Math.ceil(side(bounds.width) / 16) * 16 * Math.ceil(side(bounds.height) / 16) * 16;
  while (coded() > H264_MAX_CODED_AREA) scale *= 0.98;
  return { scale, minSide: H264_MIN_SIDE };
}

/**
 * Whether `symbol` holds, at any depth, a movie clip with more than one frame:
 * such a symbol animates even when its own timeline has a single frame.
 */
export function hasNestedAnimation(doc: FLADocument, symbol: Symbol, visiting = new Set<string>()): boolean {
  if (visiting.has(symbol.name)) return false;
  visiting.add(symbol.name);
  for (const layer of symbol.timeline.layers) {
    for (const frame of layer.frames) {
      for (const element of frame.elements) {
        if (element.type !== 'symbol') continue;
        const inner = getWithNormalizedPath(doc.symbols, element.libraryItemName);
        if (!inner) continue;
        if (element.symbolType === 'movieclip' && inner.timeline.totalFrames > 1) return true;
        if (hasNestedAnimation(doc, inner, visiting)) return true;
      }
    }
  }
  return false;
}

/** Frame indices to sample when measuring a timeline of `totalFrames` frames. */
export function sampleFrames(totalFrames: number, maxSamples: number = 240): number[] {
  const total = Math.max(1, Math.floor(totalFrames));
  if (total <= maxSamples) return Array.from({ length: total }, (_, i) => i);
  const frames = new Set<number>();
  for (let i = 0; i < maxSamples; i++) {
    frames.add(Math.round((i * (total - 1)) / (maxSamples - 1)));
  }
  return [...frames].sort((a, b) => a - b);
}

/** Bounding box of the non-transparent pixels, or null when every pixel is transparent. */
export function opaqueBounds(data: Uint8ClampedArray, width: number, height: number): SymbolBounds | null {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (data[row + x * 4 + 3] !== 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

const EMPTY_BOUNDS: SymbolBounds = { x: -50, y: -50, width: 100, height: 100 };

const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Measure what `symbol` draws, in its own coordinates, by rendering its
 * frames around its registration point and finding the painted pixels. The
 * renderer has no geometric bounds for every element kind (text, bitmaps,
 * filters, nested clips), so measuring pixels is the one way that covers them
 * all. Tries a 1:2 probe covering ±1024 units first, then a 1:16 probe
 * covering ±8192 when the artwork reaches the edge or isn't found. Timelines
 * over 240 frames are sampled. A symbol whose animation lives in nested movie
 * clips is run for at least 48 ticks so their frames are seen. An empty
 * symbol gets a 100×100 box around its registration point. Yields to the
 * browser every few frames so the page stays responsive.
 */
export async function measureSymbolBounds(doc: FLADocument, symbol: Symbol, padding: number = 2): Promise<SymbolBounds> {
  const probeSize = 1024;
  const totalFrames = previewFrameCount(symbol);
  const ticks = hasNestedAnimation(doc, symbol) ? Math.max(totalFrames, 48) : totalFrames;
  const steps = sampleFrames(ticks);

  for (const scale of [0.5, 1 / 16]) {
    const half = probeSize / 2 / scale;
    const probeDoc = {
      ...symbolPreviewDocument(doc, symbol, { x: -half, y: -half, width: 2 * half, height: 2 * half }, scale),
      backgroundColor: 'rgba(0, 0, 0, 0)',
    };

    const canvas = new OffscreenCanvas(probeSize, probeSize);
    const mockCanvas = {
      width: probeSize,
      height: probeSize,
      style: { width: '', height: '' },
      getContext: (type: string) => canvas.getContext(type as '2d'),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: probeSize, height: probeSize }),
    } as unknown as HTMLCanvasElement;
    const renderer = new FLARenderer(mockCanvas);
    await renderer.setDocument(probeDoc, true, false);

    // Composite every rendered frame, then read the pixels back once.
    const accumulator = new OffscreenCanvas(probeSize, probeSize);
    const accCtx = accumulator.getContext('2d')!;
    let previous = -1;
    for (let n = 0; n < steps.length; n++) {
      const tick = steps[n];
      // Step movie clips to roughly where they'd be at this tick.
      for (let i = previous + 1; i < tick; i++) renderer.advanceMovieClipPlayheads();
      renderer.renderFrame(tick % totalFrames);
      renderer.advanceMovieClipPlayheads();
      previous = tick;
      accCtx.drawImage(canvas, 0, 0);
      if (n % 8 === 7) await yieldToBrowser();
    }

    const painted = opaqueBounds(accCtx.getImageData(0, 0, probeSize, probeSize).data, probeSize, probeSize);
    // Nothing within ±1024 units may still mean artwork further out.
    if (!painted) continue;

    const touchesEdge = painted.x === 0 || painted.y === 0
      || painted.x + painted.width === probeSize || painted.y + painted.height === probeSize;
    if (touchesEdge && scale !== 1 / 16) continue;

    // Probe pixel p covers symbol units [p / scale - half, (p + 1) / scale - half).
    return {
      x: painted.x / scale - half - padding,
      y: painted.y / scale - half - padding,
      width: painted.width / scale + 2 * padding,
      height: painted.height / scale + 2 * padding,
    };
  }
  return EMPTY_BOUNDS;
}
