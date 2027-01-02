import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { FLAPlayer } from '../player';
import {
  createFrame,
  createLayer,
  createMinimalDoc,
  createRectangleShape,
  createSymbol,
  createSymbolInstance,
  createTimeline,
} from './test-utils';
import type { FLADocument, Frame, Symbol, SymbolInstance } from '../types';

interface Internals {
  animate: () => void;
  lastFrameTime: number;
  animationId: number | null;
  state: { currentFrame: number; playing: boolean };
}

// One tick of the playback loop, deterministically.
function tick(player: FLAPlayer, count = 1): void {
  const p = player as unknown as Internals;
  for (let i = 0; i < count; i++) {
    p.lastFrameTime = performance.now() - 10_000;
    p.animate();
    if (p.animationId !== null) cancelAnimationFrame(p.animationId);
    p.animationId = null;
  }
}

const UP = '#FF0000';
const OVER = '#00FF00';
const DOWN = '#0000FF';

// A 100x100 button: Up red, Over green, Down blue, hit frame a square.
function buttonSymbol(): Symbol {
  const state = (index: number, color: string): Frame =>
    createFrame({ index, duration: 1, elements: [createRectangleShape({ width: 100, height: 100, color })] });
  const symbol = createSymbol('Btn', {
    symbolType: 'button',
    timeline: {
      totalFrames: 4,
      layers: [createLayer({ frames: [state(0, UP), state(1, OVER), state(2, DOWN), state(3, '#000000')] })],
    },
  });
  symbol.hitAreaFrame = 3;
  return symbol;
}

function named(instance: SymbolInstance, name: string, actionScript?: string): SymbolInstance {
  return { ...instance, name, ...(actionScript && { actionScript }) };
}

function docWith(options: {
  frames: number;
  scripts: Record<number, string>;
  labels?: Record<number, string>;
  elements: Frame['elements'];
  symbols: Symbol[];
}): FLADocument {
  const actionFrames: Frame[] = [];
  for (let i = 0; i < options.frames; i++) {
    const script = options.scripts[i];
    const label = options.labels?.[i];
    actionFrames.push(createFrame({ index: i, duration: 1, ...(script && { actionScript: script }), ...(label && { label, labelType: 'name' }) }));
  }
  return createMinimalDoc({
    width: 550,
    height: 400,
    timelines: [createTimeline({
      name: 'Scene 1',
      totalFrames: options.frames,
      layers: [
        createLayer({ name: 'actions', frames: actionFrames }),
        createLayer({ name: 'content', frames: [createFrame({ index: 0, duration: options.frames, elements: options.elements })] }),
      ],
    })],
    symbols: new Map(options.symbols.map((s) => [s.name, s])),
  });
}

describe('script runtime (player)', () => {
  let canvas: HTMLCanvasElement;
  let player: FLAPlayer;

  beforeEach(() => {
    canvas = document.createElement('canvas');
    canvas.width = 550;
    canvas.height = 400;
    canvas.style.width = '550px';
    canvas.style.height = '400px';
    document.body.appendChild(canvas);
    player = new FLAPlayer(canvas);
  });

  afterEach(() => {
    player.destroy();
    document.body.removeChild(canvas);
  });

  // Client coordinates of the stage point (x, y), found through the renderer's own mapping.
  function clientPoint(x: number, y: number): { x: number; y: number } {
    const internals = player as unknown as { renderer: { scale: number; zoomLevel: number; dpr: number; panX: number; panY: number } };
    const r = internals.renderer;
    const rect = canvas.getBoundingClientRect();
    const s = r.scale * r.zoomLevel * r.dpr;
    const cx = x * s + r.panX * r.dpr;
    const cy = y * s + r.panY * r.dpr;
    return { x: rect.left + cx * (rect.width / canvas.width), y: rect.top + cy * (rect.height / canvas.height) };
  }

  function colorAt(x: number, y: number): string {
    const p = clientPoint(x, y);
    const rect = canvas.getBoundingClientRect();
    const px = Math.round((p.x - rect.left) * (canvas.width / rect.width));
    const py = Math.round((p.y - rect.top) * (canvas.height / rect.height));
    const [r, g, b] = canvas.getContext('2d')!.getImageData(px, py, 1, 1).data;
    return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  }

  function menuDoc(): FLADocument {
    return docWith({
      frames: 4,
      scripts: {
        0: 'stop();\nnext_btn.addEventListener(MouseEvent.CLICK, onNext);\nfunction onNext(e:MouseEvent):void {\n  gotoAndStop("end");\n}',
      },
      labels: { 3: 'end' },
      elements: [named(createSymbolInstance('Btn', { symbolType: 'button', matrix: { tx: 100, ty: 100 } }), 'next_btn')],
      symbols: [buttonSymbol()],
    });
  }

  it('holds the main timeline on a stop() frame while playing', async () => {
    await player.setDocument(menuDoc());
    player.play();
    tick(player, 3);
    expect(player.getState().currentFrame).toBe(0);
    expect(player.getState().playing).toBe(true);
    expect(player.isStoppedByScript()).toBe(true);
  });

  it('shows the Over and Down states and runs a click handler', async () => {
    await player.setDocument(menuDoc());
    expect(colorAt(150, 150)).toBe(UP);

    const p = clientPoint(150, 150);
    expect(player.pointerMove(p.x, p.y)).toBe(true);
    expect(colorAt(150, 150)).toBe(OVER);
    expect(player.pointerDown(p.x, p.y)).toBe(true);
    expect(colorAt(150, 150)).toBe(DOWN);
    player.pointerUp(p.x, p.y);
    expect(player.getState().currentFrame).toBe(3);

    // Outside the button nothing is clickable.
    const outside = clientPoint(400, 350);
    expect(player.pointerMove(outside.x, outside.y)).toBe(false);
    expect(player.pointerDown(outside.x, outside.y)).toBe(false);
  });

  it('does not click when released outside the button', async () => {
    await player.setDocument(menuDoc());
    const p = clientPoint(150, 150);
    const outside = clientPoint(400, 350);
    player.pointerMove(p.x, p.y);
    player.pointerDown(p.x, p.y);
    player.pointerUp(outside.x, outside.y);
    expect(player.getState().currentFrame).toBe(0);
  });

  it('runs AS2 on() handlers on a button instance', async () => {
    await player.setDocument(docWith({
      frames: 5,
      scripts: { 0: 'stop();' },
      elements: [named(createSymbolInstance('Btn', { symbolType: 'button', matrix: { tx: 100, ty: 100 } }), 'b', 'on (release) {\n  gotoAndStop(5);\n}')],
      symbols: [buttonSymbol()],
    }));
    const p = clientPoint(150, 150);
    player.pointerMove(p.x, p.y);
    player.pointerDown(p.x, p.y);
    player.pointerUp(p.x, p.y);
    expect(player.getState().currentFrame).toBe(4);
  });

  it('starts playback when a handler calls play() while paused', async () => {
    await player.setDocument(docWith({
      frames: 5,
      scripts: { 0: 'stop();' },
      elements: [named(createSymbolInstance('Btn', { symbolType: 'button', matrix: { tx: 100, ty: 100 } }), 'b', 'on (press) { gotoAndPlay(3); }')],
      symbols: [buttonSymbol()],
    }));
    const p = clientPoint(150, 150);
    player.pointerMove(p.x, p.y);
    player.pointerDown(p.x, p.y);
    expect(player.getState().currentFrame).toBe(2);
    expect(player.getState().playing).toBe(true);
    tick(player);
    expect(player.getState().currentFrame).toBe(3);
  });

  it('lets a movie clip script move the main timeline and a frame script control a clip', async () => {
    const clip = createSymbol('Clip', {
      symbolType: 'movieclip',
      timeline: {
        totalFrames: 3,
        layers: [createLayer({ frames: [
          createFrame({ index: 0, duration: 2, elements: [createRectangleShape({ width: 10, height: 10 })] }),
          createFrame({ index: 2, duration: 1, actionScript: 'stop();\nMovieClip(root).gotoAndStop(5);' }),
        ] })],
      },
    });
    const doc = docWith({
      frames: 6,
      scripts: { 0: 'intro.play();' },
      elements: [named(createSymbolInstance('Clip', { symbolType: 'movieclip' }), 'intro')],
      symbols: [clip],
    });
    await player.setDocument(doc);
    player.play();
    tick(player); // root 1, clip 1
    expect(player.getState().currentFrame).toBe(1);
    tick(player); // root 2, clip 2: the clip sends the root to frame 5 (index 4) and stops it
    expect(player.getState().currentFrame).toBe(4);
    tick(player);
    expect(player.getState().currentFrame).toBe(4);
    expect(player.isStoppedByScript()).toBe(true);
  });

  it('stops a child clip from the main timeline', async () => {
    const clip = createSymbol('Clip', {
      symbolType: 'movieclip',
      timeline: {
        totalFrames: 3,
        layers: [createLayer({ frames: [
          createFrame({ index: 0, duration: 1, elements: [createRectangleShape({ width: 100, height: 100, color: UP })] }),
          createFrame({ index: 1, duration: 1, elements: [createRectangleShape({ width: 100, height: 100, color: OVER })] }),
          createFrame({ index: 2, duration: 1, elements: [createRectangleShape({ width: 100, height: 100, color: DOWN })] }),
        ] })],
      },
    });
    await player.setDocument(docWith({
      frames: 10,
      scripts: { 1: 'lights.gotoAndStop(3);' },
      elements: [named(createSymbolInstance('Clip', { symbolType: 'movieclip', matrix: { tx: 100, ty: 100 } }), 'lights')],
      symbols: [clip],
    }));
    player.play();
    tick(player);
    expect(colorAt(150, 150)).toBe(DOWN);
    tick(player, 2);
    expect(colorAt(150, 150)).toBe(DOWN);
  });

  it('does not run scripts when seeking, nor when scripts are off', async () => {
    await player.setDocument(docWith({
      frames: 6,
      scripts: { 2: 'gotoAndStop(6);', 0: 'stop();' },
      elements: [],
      symbols: [],
    }));
    player.goToFrame(2);
    expect(player.getState().currentFrame).toBe(2);

    player.goToFrame(1);
    player.setScriptsEnabled(false);
    player.play();
    tick(player);
    expect(player.getState().currentFrame).toBe(2);
    tick(player);
    expect(player.getState().currentFrame).toBe(3);
  });

  it('runs the frame script where playback starts', async () => {
    await player.setDocument(docWith({
      frames: 6,
      scripts: { 2: 'gotoAndStop(6);' },
      elements: [],
      symbols: [],
    }));
    player.goToFrame(2);
    player.play();
    expect(player.getState().currentFrame).toBe(5);
  });

  it('reports commands and handlers whose target is not on stage', async () => {
    await player.setDocument(docWith({
      frames: 3,
      scripts: { 1: 'missing_mc.gotoAndStop(2);\nghost_btn.addEventListener(MouseEvent.CLICK, go);\nfunction go(e) { play(); }' },
      elements: [named(createSymbolInstance('Btn', { symbolType: 'button', matrix: { tx: 100, ty: 100 } }), 'b')],
      symbols: [buttonSymbol()],
    }));
    player.play();
    tick(player);
    const p = clientPoint(150, 150);
    player.pointerMove(p.x, p.y);
    player.pointerDown(p.x, p.y);
    player.pointerUp(p.x, p.y);
    expect(player.getUnresolvedScriptTargets()).toEqual([
      'Scene 1: missing_mc.gotoAndStop()',
      'Scene 1: ghost_btn.release handler',
    ]);
    expect(player.getState().currentFrame).toBe(1);
  });

  it('gives up on a goto loop instead of hanging', async () => {
    await player.setDocument(docWith({
      frames: 3,
      scripts: { 1: 'gotoAndPlay(3);', 2: 'gotoAndPlay(2);' },
      elements: [],
      symbols: [],
    }));
    player.play();
    tick(player);
    expect([1, 2]).toContain(player.getState().currentFrame);
  });
});
