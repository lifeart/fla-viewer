import { describe, it, expect, beforeAll } from 'vitest';
import {
  filterLibraryItems,
  listLibraryItems,
  exportLayout,
  hasNestedAnimation,
  measureSymbolBounds,
  opaqueBounds,
  previewFrameCount,
  PREVIEW_WRAPPER_NAME,
  sampleFrames,
  symbolPreviewDocument,
  type LibraryItem,
} from '../library';
import { FLARenderer } from '../renderer';
import type { FLADocument, SymbolInstance } from '../types';
import { loadLibraryDocument } from './library-fixtures';

let doc: FLADocument;

beforeAll(async () => {
  doc = await loadLibraryDocument();
});

async function renderToPixels(previewDoc: FLADocument, frame = 0): Promise<ImageData> {
  const canvas = document.createElement('canvas');
  canvas.width = previewDoc.width;
  canvas.height = previewDoc.height;
  const renderer = new FLARenderer(canvas);
  await renderer.setDocument(previewDoc, true);
  renderer.renderFrame(frame);
  return canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
}

function pixel(img: ImageData, x: number, y: number): number[] {
  const i = (Math.floor(y) * img.width + Math.floor(x)) * 4;
  return Array.from(img.data.slice(i, i + 4));
}

describe('listLibraryItems', () => {
  it('lists symbols, bitmaps, sounds and videos with details, sorted by kind then name', () => {
    const items = listLibraryItems(doc);
    expect(items.map((i) => `${i.kind}:${i.name}`)).toEqual([
      'symbol:Art/Box',
      'symbol:Btn',
      'symbol:Clip',
      'symbol:Empty',
      'symbol:Far',
      'symbol:Sliced',
      'symbol:Wrapper',
      'bitmap:pixel.png',
    ]);
    expect(items[0].detail).toBe('graphic, 2 frames');
    expect(items[2].detail).toBe('movieclip, 1 frame');
    // The fixture's bitmap has no frame size in the XML; the decoded image gives it.
    expect(items[7].detail).toBe('2×1');
  });

  it('prefers the bitmap size the document declares', () => {
    const bitmaps = new Map([['big.jpg', { name: 'big.jpg', href: 'big.jpg', width: 640, height: 480 }]]);
    const items = listLibraryItems({ ...doc, symbols: new Map(), bitmaps });
    expect(items).toEqual([{ kind: 'bitmap', name: 'big.jpg', detail: '640×480' }]);
  });

  it('describes sounds and videos', () => {
    const withMedia: FLADocument = {
      ...doc,
      symbols: new Map(),
      bitmaps: new Map(),
      sounds: new Map([
        ['b.wav', { name: 'b.wav', href: 'b.wav', format: '44kHz 16bit Stereo', sampleCount: 88200, sampleRate: 44100 }],
        ['a.mp3', { name: 'a.mp3', href: 'a.mp3' }],
      ]),
      videos: new Map([
        ['clip.flv', { name: 'clip.flv', href: 'clip.dat', width: 320, height: 240, fps: 15, duration: 12.4 }],
      ]),
    };
    expect(listLibraryItems(withMedia)).toEqual([
      { kind: 'sound', name: 'a.mp3', detail: 'sound' },
      { kind: 'sound', name: 'b.wav', detail: '44kHz 16bit Stereo, 2.0s' },
      { kind: 'video', name: 'clip.flv', detail: '320×240, 15 fps, 12s' },
    ]);
  });

  it('sorts names naturally and case-insensitively', () => {
    const symbol = doc.symbols.get('Empty')!;
    const symbols = new Map(['item10', 'Item2', 'item1'].map((name) => [name, { ...symbol, name }]));
    const items = listLibraryItems({ ...doc, symbols, bitmaps: new Map() });
    expect(items.map((i) => i.name)).toEqual(['item1', 'Item2', 'item10']);
  });
});

describe('filterLibraryItems', () => {
  const items: LibraryItem[] = [
    { kind: 'symbol', name: 'Characters/Hero Walk', detail: '' },
    { kind: 'symbol', name: 'Characters/Hero Idle', detail: '' },
    { kind: 'bitmap', name: 'hero.png', detail: '' },
    { kind: 'sound', name: 'walk.mp3', detail: '' },
  ];

  it('returns everything for an empty query', () => {
    expect(filterLibraryItems(items, '   ')).toHaveLength(4);
  });

  it('matches every word, case-insensitively, anywhere in the name', () => {
    expect(filterLibraryItems(items, 'HERO walk').map((i) => i.name)).toEqual(['Characters/Hero Walk']);
    expect(filterLibraryItems(items, 'hero').map((i) => i.name)).toEqual([
      'Characters/Hero Walk', 'Characters/Hero Idle', 'hero.png',
    ]);
  });

  it('filters by kind', () => {
    expect(filterLibraryItems(items, 'hero', 'bitmap').map((i) => i.name)).toEqual(['hero.png']);
    expect(filterLibraryItems(items, '', 'sound').map((i) => i.name)).toEqual(['walk.mp3']);
  });
});

describe('sampleFrames', () => {
  it('returns every frame of a short timeline', () => {
    expect(sampleFrames(1)).toEqual([0]);
    expect(sampleFrames(0)).toEqual([0]);
    expect(sampleFrames(5)).toEqual([0, 1, 2, 3, 4]);
  });

  it('spreads samples over a long timeline, first and last included', () => {
    const frames = sampleFrames(1000, 10);
    expect(frames).toHaveLength(10);
    expect(frames[0]).toBe(0);
    expect(frames[9]).toBe(999);
    expect([...frames].sort((a, b) => a - b)).toEqual(frames);
  });
});

describe('opaqueBounds', () => {
  it('returns null when nothing is painted', () => {
    expect(opaqueBounds(new Uint8ClampedArray(4 * 4 * 4), 4, 4)).toBeNull();
  });

  it('finds the box around painted pixels', () => {
    const data = new Uint8ClampedArray(5 * 4 * 4);
    data[(1 * 5 + 1) * 4 + 3] = 255; // (1, 1)
    data[(3 * 5 + 3) * 4 + 3] = 10; // (3, 3), faint
    expect(opaqueBounds(data, 5, 4)).toEqual({ x: 1, y: 1, width: 3, height: 3 });
  });
});

describe('symbolPreviewDocument', () => {
  it('plays the symbol alone on an even-sized stage fitted to its bounds', () => {
    const symbol = doc.symbols.get('Art/Box')!;
    const preview = symbolPreviewDocument(doc, symbol, { x: -30, y: -20, width: 151, height: 61 }, 2);
    expect(preview.width).toBe(302);
    expect(preview.height).toBe(122);
    expect(preview.timelines).toHaveLength(1);
    const timeline = preview.timelines[0];
    expect(timeline.totalFrames).toBe(2);
    expect(timeline.layers).toHaveLength(1);
    expect(timeline.layers[0].frames[0].duration).toBe(2);
    const instance = timeline.layers[0].frames[0].elements[0] as SymbolInstance;
    expect(instance.libraryItemName).toBe(PREVIEW_WRAPPER_NAME);
    expect(instance.symbolType).toBe('graphic');
    expect(instance.loop).toBe('loop');
    // The wrapper holds the real symbol at 1:1, following the preview's frames.
    const wrapper = preview.symbols.get(PREVIEW_WRAPPER_NAME)!;
    expect(wrapper.timeline.totalFrames).toBe(2);
    const inner = wrapper.timeline.layers[0].frames[0].elements[0] as SymbolInstance;
    expect(inner.libraryItemName).toBe('Art/Box');
    expect(inner.symbolType).toBe('graphic');
    expect(inner.loop).toBe('loop');
    expect(inner.matrix).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 });
    expect(instance.matrix.a).toBe(2);
    expect(instance.matrix.d).toBe(2);
    // Bounds start at the stage's left/top edge.
    expect(instance.matrix.tx).toBeCloseTo(60);
    expect(instance.matrix.ty).toBeCloseTo(40);
  });

  it('centres odd-sized bounds on the rounded-up stage', () => {
    const symbol = doc.symbols.get('Art/Box')!;
    const preview = symbolPreviewDocument(doc, symbol, { x: -30, y: -20, width: 151, height: 61 }, 1);
    expect(preview.width).toBe(152);
    expect(preview.height).toBe(62);
    const instance = preview.timelines[0].layers[0].frames[0].elements[0] as SymbolInstance;
    expect(instance.matrix.tx).toBeCloseTo(30.5);
    expect(instance.matrix.ty).toBeCloseTo(20.5);
  });

  it('keeps the library and leaves the source document untouched', () => {
    const symbol = doc.symbols.get('Clip')!;
    const before = { width: doc.width, height: doc.height, timelines: doc.timelines };
    const symbolsBefore = new Map(doc.symbols);
    const preview = symbolPreviewDocument(doc, symbol, { x: 0, y: 0, width: 10, height: 10 });
    expect(preview.symbols.get('Clip')).toBe(symbol);
    expect(preview.symbols.size).toBe(doc.symbols.size + 1);
    expect(doc.symbols).toEqual(symbolsBefore);
    expect(doc.symbols.has(PREVIEW_WRAPPER_NAME)).toBe(false);
    expect(preview.bitmaps).toBe(doc.bitmaps);
    expect(preview.frameRate).toBe(doc.frameRate);
    expect({ width: doc.width, height: doc.height, timelines: doc.timelines }).toEqual(before);
  });

  it('pads the stage to a minimum side', () => {
    const preview = symbolPreviewDocument(doc, doc.symbols.get('Empty')!, { x: 0, y: 0, width: 5, height: 40 }, 1, 16);
    expect([preview.width, preview.height]).toEqual([16, 40]);
    const instance = preview.timelines[0].layers[0].frames[0].elements[0] as SymbolInstance;
    expect(instance.matrix.tx).toBeCloseTo(5.5);
  });

  it('shows a button\'s Up state only', () => {
    const preview = symbolPreviewDocument(doc, doc.symbols.get('Btn')!, { x: 0, y: 0, width: 40, height: 20 });
    expect(preview.timelines[0].totalFrames).toBe(1);
    const inner = preview.symbols.get(PREVIEW_WRAPPER_NAME)!.timeline.layers[0].frames[0].elements[0] as SymbolInstance;
    expect(inner.symbolType).toBe('button');
  });

  it('never produces a zero-sized stage', () => {
    const preview = symbolPreviewDocument(doc, doc.symbols.get('Empty')!, { x: 0, y: 0, width: 0, height: 0 });
    expect(preview.width).toBe(2);
    expect(preview.height).toBe(2);
  });

  it('draws the symbol inside the stage', async () => {
    const symbol = doc.symbols.get('Art/Box')!;
    const preview = symbolPreviewDocument(doc, symbol, { x: -30, y: -20, width: 100, height: 60 });
    const img = await renderToPixels(preview, 0);
    expect(pixel(img, 50, 30)).toEqual([255, 0, 0, 255]);
    expect(pixel(img, 1, 1)).toEqual([255, 0, 0, 255]);
    expect(pixel(img, 98, 58)).toEqual([255, 0, 0, 255]);
  });
});

describe('previewFrameCount and hasNestedAnimation', () => {
  it('counts a symbol\'s frames, and one for a button', () => {
    expect(previewFrameCount(doc.symbols.get('Art/Box')!)).toBe(2);
    expect(previewFrameCount(doc.symbols.get('Empty')!)).toBe(1);
    expect(previewFrameCount(doc.symbols.get('Btn')!)).toBe(1);
  });

  it('finds movie clips that animate inside a symbol', () => {
    expect(hasNestedAnimation(doc, doc.symbols.get('Wrapper')!)).toBe(true);
    // Clip holds Art/Box as a graphic: it follows Clip's single frame.
    expect(hasNestedAnimation(doc, doc.symbols.get('Clip')!)).toBe(false);
    expect(hasNestedAnimation(doc, doc.symbols.get('Art/Box')!)).toBe(false);
  });

  it('stops on symbols that contain themselves', () => {
    const loop = { ...doc.symbols.get('Wrapper')! };
    loop.name = 'Loop';
    loop.timeline = {
      ...loop.timeline,
      layers: [{ ...loop.timeline.layers[0], frames: [{ index: 0, duration: 1, keyMode: 0, elements: [
        { type: 'symbol', libraryItemName: 'Loop', symbolType: 'graphic', matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
          transformationPoint: { x: 0, y: 0 }, loop: 'loop' },
      ] }] }],
    };
    const symbols = new Map(doc.symbols).set('Loop', loop);
    expect(hasNestedAnimation({ ...doc, symbols }, loop)).toBe(false);
  });
});

describe('exportLayout', () => {
  const coded = (w: number, h: number) => Math.ceil(w / 16) * 16 * Math.ceil(h / 16) * 16;
  const stage = (bounds: { x: number; y: number; width: number; height: number }, h264: boolean) => {
    const { scale, minSide } = exportLayout(bounds, h264);
    const d = symbolPreviewDocument(doc, doc.symbols.get('Art/Box')!, bounds, scale, minSide);
    return [d.width, d.height];
  };

  it('exports at 1:1 when it fits', () => {
    expect(exportLayout({ x: 0, y: 0, width: 300, height: 200 }, false)).toEqual({ scale: 1, minSide: 2 });
    expect(exportLayout({ x: 0, y: 0, width: 300, height: 200 }, true)).toEqual({ scale: 1, minSide: 16 });
  });

  it('caps the longest side', () => {
    const { scale } = exportLayout({ x: 0, y: 0, width: 16000, height: 100 }, false);
    expect(16000 * scale).toBeCloseTo(4096);
  });

  it('keeps H.264 frames at least 16px a side', () => {
    expect(stage({ x: 0, y: 0, width: 12, height: 12 }, true)).toEqual([16, 16]);
    expect(stage({ x: 0, y: 0, width: 204, height: 6 }, true)).toEqual([204, 16]);
    expect(stage({ x: 0, y: 0, width: 12, height: 12 }, false)).toEqual([12, 12]);
  });

  it('fits H.264 frames into level 3.1\'s coded area', () => {
    const [w, h] = stage({ x: 0, y: 0, width: 1284, height: 724 }, true);
    expect(coded(w, h)).toBeLessThanOrEqual(921600);
    expect(w).toBeGreaterThan(1200);
    const [w2, h2] = stage({ x: 0, y: 0, width: 3000, height: 3000 }, true);
    expect(coded(w2, h2)).toBeLessThanOrEqual(921600);
    expect(w2 % 2 + h2 % 2).toBe(0);
  });
});

describe('measureSymbolBounds', () => {
  const near = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(3);

  it('covers the artwork of every frame, in the symbol\'s own coordinates', async () => {
    const b = await measureSymbolBounds(doc, doc.symbols.get('Art/Box')!);
    // Frame 1: x -30..70, y -20..40; frame 2: x 100..120, y 0..10; plus 2px padding.
    near(b.x, -32);
    near(b.y, -22);
    near(b.x + b.width, 122);
    near(b.y + b.height, 42);
  });

  it('includes nested symbols and their offsets', async () => {
    const b = await measureSymbolBounds(doc, doc.symbols.get('Clip')!);
    // The clip shows Art/Box frame 1 moved 10px right.
    near(b.x, -22);
    near(b.x + b.width, 82);
    near(b.y, -22);
    near(b.y + b.height, 42);
  });

  it('measures artwork far from the registration point', async () => {
    const b = await measureSymbolBounds(doc, doc.symbols.get('Far')!);
    // The far probe has 16px cells, so allow one cell of slack.
    expect(Math.abs(b.x - 1500)).toBeLessThanOrEqual(20);
    expect(Math.abs(b.y + 2000)).toBeLessThanOrEqual(20);
    expect(Math.abs(b.width - 100)).toBeLessThanOrEqual(40);
    expect(Math.abs(b.height - 50)).toBeLessThanOrEqual(40);
  });

  it('ignores a button\'s Hit frame', async () => {
    const b = await measureSymbolBounds(doc, doc.symbols.get('Btn')!);
    near(b.x, -2);
    near(b.y, -2);
    near(b.width, 44);
    near(b.height, 24);
  });

  it('sees the frames of movie clips animating inside a one-frame symbol', async () => {
    const b = await measureSymbolBounds(doc, doc.symbols.get('Wrapper')!);
    // Art/Box's second frame (x 100..120) only shows once the child clip plays on.
    near(b.x + b.width, 122);
  });

  it('measures and previews a 9-slice symbol as drawn, scaled uniformly', async () => {
    const symbol = doc.symbols.get('Sliced')!;
    const b = await measureSymbolBounds(doc, symbol);
    near(b.x, -42);
    near(b.y, -22);
    near(b.width, 84);
    near(b.height, 44);
    const img = await renderToPixels({ ...symbolPreviewDocument(doc, symbol, b, 3), backgroundColor: 'rgba(0, 0, 0, 0)' });
    const painted = opaqueBounds(img.data, img.width, img.height)!;
    expect(Math.abs(painted.width - 240)).toBeLessThanOrEqual(3);
    expect(Math.abs(painted.height - 120)).toBeLessThanOrEqual(3);
  });

  it('gives an empty symbol a box around its registration point', async () => {
    expect(await measureSymbolBounds(doc, doc.symbols.get('Empty')!)).toEqual({ x: -50, y: -50, width: 100, height: 100 });
  });

  it('measured bounds keep every frame fully on the preview stage', async () => {
    const symbol = doc.symbols.get('Art/Box')!;
    const bounds = await measureSymbolBounds(doc, symbol);
    const preview = symbolPreviewDocument(doc, symbol, bounds);
    for (const frame of [0, 1]) {
      const img = await renderToPixels({ ...preview, backgroundColor: 'rgba(0, 0, 0, 0)' }, frame);
      const painted = opaqueBounds(img.data, img.width, img.height)!;
      expect(painted.x).toBeGreaterThan(0);
      expect(painted.y).toBeGreaterThan(0);
      expect(painted.x + painted.width).toBeLessThan(img.width);
      expect(painted.y + painted.height).toBeLessThan(img.height);
    }
  });
});
