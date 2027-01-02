import { describe, it, expect, vi } from 'vitest';
import { breakSymbolCycles } from '../symbol-cycles';
import type { DisplayElement, FLADocument, Symbol, SymbolInstance, Timeline } from '../types';

const inst = (name: string): SymbolInstance => ({
  type: 'symbol',
  libraryItemName: name,
  symbolType: 'movieclip',
  matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
  transformationPoint: { x: 0, y: 0 },
  loop: 'loop',
});

const timeline = (name: string, elements: DisplayElement[]): Timeline => ({
  name,
  totalFrames: 1,
  referenceLayers: new Set<number>(),
  layers: [
    {
      name: 'Layer 1',
      color: '#000000',
      visible: true,
      locked: false,
      outline: false,
      layerType: 'normal',
      frames: [{ index: 0, duration: 1, keyMode: 0, elements }],
    },
  ],
} as unknown as Timeline);

const doc = (scene: DisplayElement[], symbols: Record<string, DisplayElement[]>): FLADocument => ({
  width: 550,
  height: 400,
  frameRate: 12,
  backgroundColor: '#FFFFFF',
  timelines: [timeline('Scene 1', scene)],
  symbols: new Map(
    Object.entries(symbols).map(([name, els]): [string, Symbol] => [
      name,
      { name, itemID: name, symbolType: 'movieclip', timeline: timeline(name, els) },
    ])
  ),
  bitmaps: new Map(),
  sounds: new Map(),
  videos: new Map(),
});

const names = (d: FLADocument, symbol: string) =>
  d.symbols.get(symbol)!.timeline.layers[0].frames[0].elements.map((e) => (e as SymbolInstance).libraryItemName);

describe('breakSymbolCycles', () => {
  it('drops a symbol placed inside itself and keeps everything else', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // The misread Flash MX file: Symbol 1 held several copies of itself.
    const d = doc([inst('Symbol 1'), inst('Symbol 1')], {
      'Symbol 1': [inst('Symbol 1'), inst('Symbol 2'), inst('Symbol 1')],
      'Symbol 2': [],
    });
    expect(breakSymbolCycles(d)).toEqual(['Symbol 1 -> Symbol 1', 'Symbol 1 -> Symbol 1']);
    expect(names(d, 'Symbol 1')).toEqual(['Symbol 2']);
    expect(d.timelines[0].layers[0].frames[0].elements).toHaveLength(2);
  });

  it('breaks a longer loop at the link that closes it', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const d = doc([inst('A')], { A: [inst('B')], B: [inst('C')], C: [inst('A'), inst('D')], D: [] });
    expect(breakSymbolCycles(d)).toEqual(['C -> A']);
    expect(names(d, 'C')).toEqual(['D']);
    expect(names(d, 'A')).toEqual(['B']);
  });

  it('leaves shared symbols alone (a diamond is not a loop)', () => {
    const d = doc([inst('A'), inst('B')], { A: [inst('C')], B: [inst('C')], C: [] });
    expect(breakSymbolCycles(d)).toEqual([]);
    expect(names(d, 'A')).toEqual(['C']);
    expect(names(d, 'B')).toEqual(['C']);
  });

  it('finds loops in symbols the stage never places, and with backslash names', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const d = doc([], { 'Folder/X': [inst('Folder\\X')] });
    expect(breakSymbolCycles(d)).toEqual(['Folder/X -> Folder\\X']);
  });
});
