import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import indexHtml from '../../index.html?raw';
import { LibraryPanel, safeFileName } from '../library-panel';
import type { FLADocument } from '../types';
import { loadLibraryDocument } from './library-fixtures';
import { exportSingleFrame, exportVideo } from '../video-exporter';
import { measureSymbolBounds } from '../library';

// Real exporters and measuring, wrapped so a test can watch them or make them fail.
vi.mock('../video-exporter', { spy: true });
vi.mock('../library', { spy: true });

const ALL_FORMATS = { webCodecs: true, offscreenCanvas: true };

/** The panel's markup, taken from the real index.html. */
function libraryMarkup(): HTMLElement {
  const page = new DOMParser().parseFromString(indexHtml, 'text/html');
  const panel = page.getElementById('library-panel');
  if (!panel) throw new Error('index.html has no #library-panel');
  return document.importNode(panel, true);
}

let doc: FLADocument;
let root: HTMLElement;
let button: HTMLButtonElement;
let panel: LibraryPanel;
let download: ReturnType<typeof vi.fn<(blob: Blob, name: string) => void>>;

beforeAll(async () => {
  doc = await loadLibraryDocument();
});

beforeEach(() => {
  root = libraryMarkup();
  button = document.createElement('button');
  document.body.append(button, root);
  download = vi.fn<(blob: Blob, name: string) => void>();
  panel = new LibraryPanel(root, { download, capabilities: ALL_FORMATS, button });
  panel.setDocument(doc, 'my file');
  panel.open();
});

afterEach(() => {
  panel.close();
  root.remove();
  button.remove();
  vi.mocked(exportVideo).mockClear();
});

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
const rowNames = () => [...root.querySelectorAll<HTMLElement>('.library-item')].map((r) => r.dataset.name);
const actionLabels = () => [...root.querySelectorAll('.library-action')].map((b) => b.textContent);
const clickAction = (label: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('.library-action')].find((b) => b.textContent === label)!.click();

function type(text: string) {
  const input = $<HTMLInputElement>('.library-search');
  input.value = text;
  input.dispatchEvent(new Event('input'));
}

describe('safeFileName', () => {
  it('replaces characters file systems reject', () => {
    expect(safeFileName('Art/Box:1?')).toBe('Art_Box_1_');
    expect(safeFileName('..hidden')).toBe('_hidden');
    expect(safeFileName('')).toBe('item');
  });
});

describe('LibraryPanel', () => {
  it('opens and closes, marking its button', () => {
    expect(panel.isOpen).toBe(true);
    expect(button.classList.contains('active')).toBe(true);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe($('.library-search'));
    panel.toggle();
    expect(panel.isOpen).toBe(false);
    expect(root.classList.contains('active')).toBe(false);
    expect(button.classList.contains('active')).toBe(false);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    panel.toggle();
    expect(panel.isOpen).toBe(true);
  });

  it('closes on Escape and from the close button, giving focus back to its button', () => {
    $('.library-search').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(panel.isOpen).toBe(false);
    expect(document.activeElement).toBe(button);
    panel.open();
    $('.library-close-btn').click();
    expect(panel.isOpen).toBe(false);
  });

  it('leaves focus alone when closed while focus is elsewhere', () => {
    const other = document.createElement('input');
    document.body.append(other);
    other.focus();
    panel.close();
    expect(document.activeElement).toBe(other);
    other.remove();
  });

  it('keeps focus inside, so Escape still works, after a click on the panel', async () => {
    // The panel itself is focusable; a click on a non-focusable part lands there.
    expect(root.tabIndex).toBe(-1);
    root.focus();
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(panel.isOpen).toBe(false);
  });

  it('selects rows from the keyboard', async () => {
    const search = $<HTMLInputElement>('.library-search');
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect((document.activeElement as HTMLElement).dataset.name).toBe('Art/Box');
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect((document.activeElement as HTMLElement).dataset.name).toBe('Btn');
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect((document.activeElement as HTMLElement).dataset.name).toBe('Art/Box');

    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    document.activeElement!.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect($('.library-item.selected').dataset.name).toBe('Art/Box'));
    // The list is rebuilt on selection; focus stays on the chosen row.
    await vi.waitFor(() => expect((document.activeElement as HTMLElement).dataset.name).toBe('Art/Box'));
    expect($('.library-item.selected').getAttribute('aria-selected')).toBe('true');

    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect($('.library-item.selected').dataset.name).toBe('Btn'));
  });

  it('lists every item with its kind and detail', () => {
    expect(rowNames()).toEqual(['Art/Box', 'Btn', 'Clip', 'Empty', 'Far', 'Sliced', 'Wrapper', 'pixel.png']);
    expect($('.library-count').textContent).toBe('8');
    const rows = root.querySelectorAll<HTMLElement>('.library-item');
    expect([...rows].every((r) => r.tabIndex === 0 && r.getAttribute('role') === 'option')).toBe(true);
    const first = root.querySelector('.library-item')!;
    expect(first.querySelector('.library-badge')!.textContent).toBe('Symbol');
    expect(first.querySelector('.library-item-detail')!.textContent).toBe('graphic, 2 frames');
  });

  it('filters by search text and by kind', () => {
    type('ar');
    expect(rowNames()).toEqual(['Art/Box', 'Far']);
    expect($('.library-count').textContent).toBe('2 of 8');

    type('');
    const kind = $<HTMLSelectElement>('.library-kind');
    kind.value = 'bitmap';
    kind.dispatchEvent(new Event('change'));
    expect(rowNames()).toEqual(['pixel.png']);

    type('nothing matches this');
    expect(rowNames()).toEqual([]);
    expect($('.library-empty').textContent).toBe('No matches');
  });

  it('says so when the library is empty, and clears on a new document', async () => {
    await panel.select('symbol', 'Art/Box');
    panel.setDocument(null);
    expect(rowNames()).toEqual([]);
    expect($('.library-empty').textContent).toBe('The library is empty');
    expect($('.library-preview').hidden).toBe(true);
  });

  it('previews a symbol when its row is clicked, with play and every export', async () => {
    root.querySelector<HTMLElement>('.library-item[data-name="Art/Box"]')!.click();
    await vi.waitFor(() => expect($('.library-canvas').hidden).toBe(false));
    await vi.waitFor(() => expect(actionLabels()).toEqual(['Play', 'PNG', 'GIF', 'MP4', 'WebM']));
    expect($('.library-preview').hidden).toBe(false);
    expect($('.library-item.selected').dataset.name).toBe('Art/Box');
    expect($('.library-preview-info').textContent).toBe('Art/Box (graphic, 2 frames)');
    expect($('.library-status').textContent).toBe('Frame 1 / 2');

    // The canvas fits the preview box and shows the artwork.
    const canvas = $<HTMLCanvasElement>('.library-canvas');
    expect(parseFloat(canvas.style.width)).toBeLessThanOrEqual(276);
    expect(parseFloat(canvas.style.height)).toBeLessThanOrEqual(180);
    const ctx = canvas.getContext('2d')!;
    const mid = ctx.getImageData(Math.floor(canvas.width * 0.3), Math.floor(canvas.height * 0.5), 1, 1).data;
    expect(Array.from(mid)).toEqual([255, 0, 0, 255]);
  });

  it('offers only the formats the symbol and browser allow', async () => {
    await panel.select('symbol', 'Clip');
    expect(actionLabels()).toEqual(['PNG']); // one frame: no play, no animation formats

    // A one-frame clip that animates through a child clip can play, but exports a frame.
    await panel.select('symbol', 'Wrapper');
    expect(actionLabels()).toEqual(['Play', 'PNG']);

    // A button previews its Up state.
    await panel.select('symbol', 'Btn');
    expect(actionLabels()).toEqual(['PNG']);

    const limited = new LibraryPanel(root, { download, capabilities: { webCodecs: false, offscreenCanvas: true } });
    limited.setDocument(doc);
    await limited.select('symbol', 'Art/Box');
    expect(actionLabels()).toEqual(['Play', 'PNG', 'GIF']);
  });

  it('plays and pauses the symbol timeline', async () => {
    await panel.select('symbol', 'Art/Box');
    clickAction('Play');
    expect(actionLabels()[0]).toBe('Pause');
    await vi.waitFor(() => expect($('.library-status').textContent).toBe('Frame 2 / 2'), { timeout: 2000 });
    clickAction('Pause');
    expect(actionLabels()[0]).toBe('Play');
    const status = $('.library-status').textContent;
    await new Promise((r) => setTimeout(r, 250));
    expect($('.library-status').textContent).toBe(status);
  });

  it('stops playing when closed', async () => {
    await panel.select('symbol', 'Art/Box');
    clickAction('Play');
    panel.close();
    expect(actionLabels()[0]).toBe('Play');
  });

  it('exports the symbol\'s current frame as a PNG at its own size', async () => {
    await panel.select('symbol', 'Art/Box');
    clickAction('PNG');
    await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    const [blob, name] = download.mock.calls[0];
    expect(name).toBe('my file_Art_Box_frame_1.png');
    expect(blob.type).toBe('image/png');
    const bitmap = await createImageBitmap(blob);
    // Art/Box spans 150×60 units plus padding; the export is 1:1, rounded to even.
    expect(Math.abs(bitmap.width - 154)).toBeLessThanOrEqual(4);
    expect(Math.abs(bitmap.height - 64)).toBeLessThanOrEqual(4);
    expect(bitmap.width % 2).toBe(0);
    expect($('.library-status').textContent).toBe('Saved my file_Art_Box_frame_1.png');
  });

  it('exports MP4 at a size H.264 accepts', async () => {
    await panel.select('symbol', 'Art/Box');
    clickAction('MP4');
    await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(1), { timeout: 15000 });
    const [blob, name] = download.mock.calls[0];
    expect(name).toBe('my file_Art_Box.mp4');
    expect(blob.size).toBeGreaterThan(0);
    const exported = vi.mocked(exportVideo).mock.calls[0][0];
    expect(exported.width % 2 + exported.height % 2).toBe(0);
  });

  it('exports a tiny symbol\'s MP4 on a 16px stage', async () => {
    const tiny = { ...doc.symbols.get('Btn')!, name: 'Dot', symbolType: 'graphic' as const };
    tiny.timeline = { ...tiny.timeline, totalFrames: 2, layers: [{ ...tiny.timeline.layers[0], frames: [
      { index: 0, duration: 2, keyMode: 0, elements: [] },
    ] }] };
    panel.setDocument({ ...doc, symbols: new Map(doc.symbols).set('Dot', tiny) }, 'my file');
    await panel.select('symbol', 'Dot');
    clickAction('MP4');
    await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(1), { timeout: 15000 });
    const exported = vi.mocked(exportVideo).mock.calls[0][0];
    expect(Math.min(exported.width, exported.height)).toBeGreaterThanOrEqual(16);
  });

  it('names the PNG after the frame it shows when clicked, even if playback moves on', async () => {
    await panel.select('symbol', 'Art/Box');
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.mocked(exportSingleFrame).mockImplementationOnce(async () => {
      await gate;
      return new Blob([], { type: 'image/png' });
    });
    clickAction('PNG');
    clickAction('Play');
    // Wait until the preview has moved to frame 2, then let the export finish.
    await vi.waitFor(() => expect((panel as unknown as { previewFrame: number }).previewFrame).toBe(1), { timeout: 2000 });
    clickAction('Pause');
    release();
    await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    expect(download.mock.calls[0][1]).toBe('my file_Art_Box_frame_1.png');
  });

  it('lets a new selection export while an earlier one is still unwinding', async () => {
    await panel.select('symbol', 'Art/Box');
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.mocked(exportSingleFrame).mockImplementationOnce(async () => {
      await gate;
      return new Blob([], { type: 'image/png' });
    });
    clickAction('PNG');
    await panel.select('symbol', 'Clip');
    clickAction('PNG');
    await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    expect(download.mock.calls[0][1]).toBe('my file_Clip.png');
    release();
    await new Promise((r) => setTimeout(r, 50));
    // The cancelled export never downloads.
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('shows an error when the preview cannot be built', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(measureSymbolBounds).mockRejectedValueOnce(new Error('no canvas'));
    await panel.select('symbol', 'Art/Box');
    expect($('.library-status').textContent).toBe('Preview failed: no canvas');
    error.mockRestore();
  });

  it('names a one-frame symbol\'s PNG without a frame number', async () => {
    await panel.select('symbol', 'Clip');
    clickAction('PNG');
    await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    expect(download.mock.calls[0][1]).toBe('my file_Clip.png');
  });

  it('exports the symbol as a GIF', async () => {
    await panel.select('symbol', 'Art/Box');
    clickAction('GIF');
    // Buttons are disabled while the export runs.
    expect(root.querySelector<HTMLButtonElement>('.library-action:not(.library-play)')!.disabled).toBe(true);
    await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(1), { timeout: 10000 });
    const [blob, name] = download.mock.calls[0];
    expect(name).toBe('my file_Art_Box.gif');
    const header = new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()).slice(0, 6));
    expect(header).toBe('GIF89a');
    expect(root.querySelector<HTMLButtonElement>('.library-action:not(.library-play)')!.disabled).toBe(false);
  });

  it('reports an export failure without downloading', async () => {
    await panel.select('symbol', 'Art/Box');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(exportSingleFrame).mockRejectedValueOnce(new Error('boom'));
    clickAction('PNG');
    await vi.waitFor(() => expect($('.library-status').textContent).toBe('PNG export failed: boom'));
    expect(download).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('shows the latest selection when an earlier one finishes later', async () => {
    const first = panel.select('symbol', 'Far'); // slow: needs the wide probe
    const second = panel.select('symbol', 'Clip');
    await Promise.all([first, second]);
    expect($('.library-preview-info').textContent).toBe('Clip (movieclip, 1 frame)');
    expect(actionLabels()).toEqual(['PNG']);
    expect($('.library-item.selected').dataset.name).toBe('Clip');
  });

  it('previews a bitmap and saves it as PNG', async () => {
    await panel.select('bitmap', 'pixel.png');
    // Drawn from the decoded image (its blob URL is revoked after loading), enlarged crisply.
    const canvas = $<HTMLCanvasElement>('.library-canvas');
    expect(canvas.hidden).toBe(false);
    const ctx = canvas.getContext('2d')!;
    const at = (fx: number) => Array.from(ctx.getImageData(Math.floor(canvas.width * fx), 0, 1, 1).data);
    expect(at(0.25)).toEqual([255, 0, 0, 255]);
    expect(at(0.75)).toEqual([0, 0, 255, 255]);
    expect(actionLabels()).toEqual(['Save PNG']);

    clickAction('Save PNG');
    await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    const [blob, name] = download.mock.calls[0];
    expect(name).toBe('pixel.png');
    const bitmap = await createImageBitmap(blob);
    expect([bitmap.width, bitmap.height]).toEqual([2, 1]);
    const saved = new OffscreenCanvas(2, 1).getContext('2d')!;
    saved.drawImage(bitmap, 0, 0);
    expect(Array.from(saved.getImageData(0, 0, 2, 1).data)).toEqual([255, 0, 0, 255, 0, 0, 255, 255]);
  });

  it('says when a bitmap or sound has nothing to preview', async () => {
    const bare: FLADocument = {
      ...doc,
      symbols: new Map(),
      bitmaps: new Map([['missing.png', { name: 'missing.png', href: 'missing.png', width: 4, height: 4 }]]),
      sounds: new Map([['silent.wav', { name: 'silent.wav', href: 'silent.wav' }]]),
    };
    panel.setDocument(bare);
    await panel.select('bitmap', 'missing.png');
    expect($('.library-status').textContent).toBe('This bitmap has no embedded image data.');
    expect(actionLabels()).toEqual([]);
    await panel.select('sound', 'silent.wav');
    expect($('.library-status').textContent).toBe('This sound could not be decoded.');
    expect(actionLabels()).toEqual([]);
  });

  it('plays and stops a sound', async () => {
    const buffer = new AudioBuffer({ length: 44100, sampleRate: 44100, numberOfChannels: 1 });
    panel.setDocument({ ...doc, sounds: new Map([['beep.wav', { name: 'beep.wav', href: 'beep.wav', audioData: buffer }]]) });
    await panel.select('sound', 'beep.wav');
    expect(actionLabels()).toEqual(['Play']);
    clickAction('Play');
    expect(actionLabels()).toEqual(['Stop']);
    clickAction('Stop');
    expect(actionLabels()).toEqual(['Play']);
    clickAction('Play');
    panel.close();
    expect(actionLabels()).toEqual(['Play']);
  });

  it('ignores selecting an item that is not in the library', async () => {
    await panel.select('symbol', 'Nope');
    expect($('.library-preview').hidden).toBe(true);
  });
});
