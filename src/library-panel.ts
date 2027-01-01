import type { FLADocument, Symbol } from './types';
import { FLARenderer } from './renderer';
import { getWithNormalizedPath } from './path-utils';
import {
  exportLayout,
  filterLibraryItems,
  hasNestedAnimation,
  listLibraryItems,
  measureSymbolBounds,
  previewFrameCount,
  symbolPreviewDocument,
  type LibraryItem,
  type LibraryItemKind,
  type SymbolBounds,
} from './library';
import { availableExportFormats, detectExportCapabilities, type ExportCapabilities } from './export-formats';
import { downloadBlob, exportGIF, exportSingleFrame, exportVideo, exportWebM } from './video-exporter';

export interface LibraryPanelOptions {
  /** Where exported and saved files go. Defaults to a browser download. */
  download?: (blob: Blob, fileName: string) => void;
  capabilities?: ExportCapabilities;
  /** The button that opens the panel: marked active while open, and given focus back on close. */
  button?: HTMLElement | null;
}

const PREVIEW_MAX_WIDTH = 276;
const PREVIEW_MAX_HEIGHT = 180;
const PREVIEW_MAX_ZOOM = 4;

const KIND_LABELS: Record<LibraryItemKind, string> = {
  symbol: 'Symbol',
  bitmap: 'Bitmap',
  sound: 'Sound',
  video: 'Video',
};

/** Replace characters that aren't allowed in file names on common systems. */
export function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/^\.+/, '_') || 'item';
}

/**
 * The Library panel: a searchable list of the document's symbols, bitmaps,
 * sounds and videos, with a preview of the selected item. A symbol plays its
 * own timeline and exports alone (PNG frame, GIF, MP4, WebM); a bitmap saves
 * as PNG; a sound plays.
 */
export class LibraryPanel {
  private root: HTMLElement;
  private searchInput: HTMLInputElement;
  private kindSelect: HTMLSelectElement;
  private list: HTMLElement;
  private count: HTMLElement;
  private preview: HTMLElement;
  private canvas: HTMLCanvasElement;
  private info: HTMLElement;
  private actions: HTMLElement;
  private status: HTMLElement;

  private download: (blob: Blob, fileName: string) => void;
  private capabilities: ExportCapabilities;
  private button: HTMLElement | null;

  private doc: FLADocument | null = null;
  private fileName = 'library';
  private items: LibraryItem[] = [];
  private selected: LibraryItem | null = null;
  private boundsCache = new Map<string, SymbolBounds>();
  /** Bumped on every selection or document change; stale async work checks it and stops. */
  private generation = 0;
  /** Generation whose export is running, if any. */
  private exportingGeneration: number | null = null;
  private exportStatus = '';

  // Symbol playback
  private renderer: FLARenderer | null = null;
  private previewFrame = 0;
  private previewTotalFrames = 1;
  private playing = false;
  private rafId: number | null = null;
  private lastTick = 0;
  private playBtn: HTMLButtonElement | null = null;

  // Sound playback
  private audioContext: AudioContext | null = null;
  private audioSource: AudioBufferSourceNode | null = null;

  constructor(root: HTMLElement, options: LibraryPanelOptions = {}) {
    this.root = root;
    const find = <T extends HTMLElement>(selector: string) => {
      const el = root.querySelector<T>(selector);
      if (!el) throw new Error(`LibraryPanel: missing ${selector}`);
      return el;
    };
    this.searchInput = find<HTMLInputElement>('.library-search');
    this.kindSelect = find<HTMLSelectElement>('.library-kind');
    this.list = find('.library-list');
    this.count = find('.library-count');
    this.preview = find('.library-preview');
    this.canvas = find<HTMLCanvasElement>('.library-canvas');
    this.info = find('.library-preview-info');
    this.actions = find('.library-actions');
    this.status = find('.library-status');

    this.download = options.download ?? downloadBlob;
    this.capabilities = options.capabilities ?? detectExportCapabilities();
    this.button = options.button ?? null;

    this.searchInput.addEventListener('input', () => this.renderList());
    this.kindSelect.addEventListener('change', () => this.renderList());
    this.list.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('.library-item');
      if (row) this.selectRow(row);
    });
    this.list.addEventListener('keydown', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('.library-item');
      if (!row) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.selectRow(row);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const next = e.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling;
        if (next instanceof HTMLElement && next.classList.contains('library-item')) next.focus();
      }
    });
    this.searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.list.querySelector<HTMLElement>('.library-item')?.focus();
      }
    });
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        this.close();
      }
    });
    root.querySelector('.library-close-btn')?.addEventListener('click', () => this.close());
  }

  get isOpen(): boolean {
    return this.root.classList.contains('active');
  }

  open(): void {
    this.root.classList.add('active');
    this.button?.classList.add('active');
    this.button?.setAttribute('aria-expanded', 'true');
    this.searchInput.focus();
  }

  close(): void {
    const hadFocus = this.root.contains(document.activeElement);
    this.root.classList.remove('active');
    this.button?.classList.remove('active');
    this.button?.setAttribute('aria-expanded', 'false');
    this.pause();
    this.stopSound();
    if (hadFocus) this.button?.focus();
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  setDocument(doc: FLADocument | null, fileName: string = 'library'): void {
    this.generation++;
    this.doc = doc;
    this.fileName = fileName;
    this.boundsCache.clear();
    this.items = doc ? listLibraryItems(doc) : [];
    this.clearPreview();
    this.renderList();
  }

  /** Names of the items the list currently shows, in order. */
  visibleItems(): LibraryItem[] {
    const kind = (this.kindSelect.value || undefined) as LibraryItemKind | undefined;
    return filterLibraryItems(this.items, this.searchInput.value, kind);
  }

  private renderList(): void {
    const visible = this.visibleItems();
    this.count.textContent = visible.length === this.items.length
      ? `${this.items.length}`
      : `${visible.length} of ${this.items.length}`;

    const fragment = document.createDocumentFragment();
    for (const item of visible) {
      const row = document.createElement('li');
      row.className = 'library-item';
      row.tabIndex = 0;
      row.setAttribute('role', 'option');
      row.dataset.kind = item.kind;
      row.dataset.name = item.name;
      row.title = item.name;
      const selected = this.selected?.kind === item.kind && this.selected.name === item.name;
      row.classList.toggle('selected', selected);
      row.setAttribute('aria-selected', String(selected));
      const badge = document.createElement('span');
      badge.className = `library-badge library-badge-${item.kind}`;
      badge.textContent = KIND_LABELS[item.kind];
      const name = document.createElement('span');
      name.className = 'library-item-name';
      name.textContent = item.name;
      const detail = document.createElement('span');
      detail.className = 'library-item-detail';
      detail.textContent = item.detail;
      row.append(badge, name, detail);
      fragment.append(row);
    }
    if (visible.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'library-empty';
      empty.textContent = this.items.length === 0 ? 'The library is empty' : 'No matches';
      fragment.append(empty);
    }
    this.list.replaceChildren(fragment);
  }

  private selectRow(row: HTMLElement): void {
    const { kind, name } = row.dataset;
    if (!kind || name === undefined) return;
    void this.select(kind as LibraryItemKind, name).then(() => {
      // The list was rebuilt; keep keyboard focus on the chosen row.
      if (this.root.contains(document.activeElement) || document.activeElement === document.body) {
        [...this.list.querySelectorAll<HTMLElement>('.library-item')]
          .find((r) => r.dataset.kind === kind && r.dataset.name === name)?.focus();
      }
    });
  }

  /** Show `name` of `kind` in the preview. Resolves once the preview is drawn. */
  async select(kind: LibraryItemKind, name: string): Promise<void> {
    const item = this.items.find((i) => i.kind === kind && i.name === name);
    if (!item || !this.doc) return;
    const generation = ++this.generation;
    this.clearPreview();
    this.selected = item;
    this.renderList();
    this.preview.hidden = false;
    this.info.textContent = `${item.name} (${item.detail})`;

    switch (item.kind) {
      case 'symbol': {
        const symbol = getWithNormalizedPath(this.doc.symbols, item.name);
        if (!symbol) break;
        try {
          await this.showSymbol(symbol, generation);
        } catch (error) {
          if (generation !== this.generation) break;
          console.error('Library preview failed:', error);
          this.status.textContent = `Preview failed: ${error instanceof Error ? error.message : String(error)}`;
        }
        break;
      }
      case 'bitmap':
        this.showBitmap(item.name);
        break;
      case 'sound':
        this.showSound(item.name);
        break;
      case 'video':
        // Embedded video streams have no standalone preview here; the list shows size and length.
        break;
    }
  }

  private clearPreview(): void {
    this.pause();
    this.stopSound();
    this.renderer = null;
    this.playBtn = null;
    this.selected = null;
    this.preview.hidden = true;
    this.canvas.hidden = true;
    this.actions.replaceChildren();
    this.status.textContent = '';
    this.info.textContent = '';
  }

  private addButton(label: string, onClick: () => void, className = ''): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `library-action ${className}`.trim();
    button.textContent = label;
    button.addEventListener('click', onClick);
    this.actions.append(button);
    return button;
  }

  private async symbolBounds(symbol: Symbol): Promise<SymbolBounds> {
    const cached = this.boundsCache.get(symbol.name);
    if (cached) return cached;
    const bounds = await measureSymbolBounds(this.doc!, symbol);
    this.boundsCache.set(symbol.name, bounds);
    return bounds;
  }

  private async showSymbol(symbol: Symbol, generation: number): Promise<void> {
    this.status.textContent = 'Measuring…';
    const bounds = await this.symbolBounds(symbol);
    if (generation !== this.generation || !this.doc) return;
    this.status.textContent = '';

    const dpr = window.devicePixelRatio || 1;
    const fit = Math.min(PREVIEW_MAX_WIDTH / bounds.width, PREVIEW_MAX_HEIGHT / bounds.height, PREVIEW_MAX_ZOOM);
    const previewDoc = symbolPreviewDocument(this.doc, symbol, bounds, fit * dpr);

    this.canvas.width = previewDoc.width;
    this.canvas.height = previewDoc.height;
    this.canvas.style.width = `${previewDoc.width / dpr}px`;
    this.canvas.style.height = `${previewDoc.height / dpr}px`;
    this.canvas.hidden = false;

    const renderer = new FLARenderer(this.canvas);
    await renderer.setDocument(previewDoc, true, false);
    if (generation !== this.generation) return;
    this.renderer = renderer;
    this.previewTotalFrames = previewFrameCount(symbol);
    this.previewFrame = 0;
    this.drawPreviewFrame();

    const multipleFrames = this.previewTotalFrames > 1;
    // A one-frame clip can still animate through the movie clips inside it.
    if (multipleFrames || hasNestedAnimation(this.doc, symbol)) {
      this.playBtn = this.addButton('Play', () => this.togglePlay(), 'library-play');
    }
    const formats = availableExportFormats(multipleFrames, this.capabilities);
    const exportDoc = (h264 = false) => {
      const { scale, minSide } = exportLayout(bounds, h264);
      return symbolPreviewDocument(this.doc!, symbol, bounds, scale, minSide);
    };
    const base = `${safeFileName(this.fileName)}_${safeFileName(symbol.name)}`;
    if (formats.has('png-frame')) {
      this.addButton('PNG', () => this.runExport('PNG', async () => {
        const frame = this.previewFrame;
        const blob = await exportSingleFrame(exportDoc(), frame);
        return [blob, multipleFrames ? `${base}_frame_${frame + 1}.png` : `${base}.png`];
      }));
    }
    if (formats.has('gif')) {
      this.addButton('GIF', () => this.runExport('GIF', async (progress, cancelled) => {
        const blob = await exportGIF(exportDoc(), {}, (p) => progress(p.currentFrame, p.totalFrames), cancelled);
        return [blob, `${base}.gif`];
      }));
    }
    if (formats.has('mp4')) {
      this.addButton('MP4', () => this.runExport('MP4', async (progress, cancelled) => {
        const blob = await exportVideo(exportDoc(true), (p) => progress(p.currentFrame, p.totalFrames), cancelled);
        return [blob, `${base}.mp4`];
      }));
    }
    if (formats.has('webm')) {
      this.addButton('WebM', () => this.runExport('WebM', async (progress, cancelled) => {
        const blob = await exportWebM(exportDoc(), (p) => progress(p.currentFrame, p.totalFrames), cancelled);
        return [blob, `${base}.webm`];
      }));
    }
  }

  private drawPreviewFrame(): void {
    this.renderer?.renderFrame(this.previewFrame);
    this.status.textContent = this.previewTotalFrames > 1
      ? `Frame ${this.previewFrame + 1} / ${this.previewTotalFrames}`
      : '';
    if (this.exportingGeneration === this.generation) this.status.textContent = this.exportStatus;
  }

  private togglePlay(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  private play(): void {
    if (!this.renderer || this.playing || !this.doc) return;
    this.playing = true;
    if (this.playBtn) this.playBtn.textContent = 'Pause';
    const frameDuration = 1000 / (this.doc.frameRate || 24);
    this.lastTick = performance.now();
    const tick = (now: number) => {
      if (!this.playing) return;
      // Catch up at most a few frames after a stall rather than fast-forwarding.
      let steps = Math.min(Math.floor((now - this.lastTick) / frameDuration), 3);
      if (steps > 0) {
        this.lastTick = now;
        while (steps-- > 0) {
          this.renderer!.advanceMovieClipPlayheads();
          this.previewFrame = (this.previewFrame + 1) % this.previewTotalFrames;
        }
        this.drawPreviewFrame();
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private pause(): void {
    this.playing = false;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    if (this.playBtn) this.playBtn.textContent = 'Play';
  }

  private async runExport(
    label: string,
    work: (progress: (current: number, total: number) => void, cancelled: () => boolean) => Promise<[Blob, string]>
  ): Promise<void> {
    const generation = this.generation;
    // One export at a time per selection; one left over from an earlier
    // selection is already cancelled and doesn't block this one.
    if (this.exportingGeneration === generation) return;
    const cancelled = () => generation !== this.generation;
    const buttons = [...this.actions.querySelectorAll<HTMLButtonElement>('.library-action:not(.library-play)')];
    const setStatus = (text: string) => {
      if (cancelled()) return;
      this.exportStatus = text;
      this.status.textContent = text;
    };
    this.exportingGeneration = generation;
    buttons.forEach((b) => (b.disabled = true));
    setStatus(`Exporting ${label}…`);
    try {
      const [blob, name] = await work((current, total) => {
        setStatus(`Exporting ${label}… ${Math.round((current / Math.max(1, total)) * 100)}%`);
      }, cancelled);
      if (!cancelled()) {
        this.download(blob, name);
        setStatus(`Saved ${name}`);
      }
    } catch (error) {
      if (!cancelled()) {
        console.error(`Library ${label} export failed:`, error);
        setStatus(`${label} export failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    } finally {
      if (this.exportingGeneration === generation) this.exportingGeneration = null;
      buttons.forEach((b) => (b.disabled = false));
    }
  }

  private showBitmap(name: string): void {
    const bitmap = getWithNormalizedPath(this.doc!.bitmaps, name);
    const img = bitmap?.imageData;
    if (!bitmap || !img) {
      this.status.textContent = 'This bitmap has no embedded image data.';
      return;
    }
    // Draw the decoded image: its source URL may already be revoked.
    const width = img.naturalWidth || bitmap.width;
    const height = img.naturalHeight || bitmap.height;
    const dpr = window.devicePixelRatio || 1;
    const fit = Math.min(PREVIEW_MAX_WIDTH / width, PREVIEW_MAX_HEIGHT / height, PREVIEW_MAX_ZOOM);
    this.canvas.width = Math.max(1, Math.round(width * fit * dpr));
    this.canvas.height = Math.max(1, Math.round(height * fit * dpr));
    this.canvas.style.width = `${this.canvas.width / dpr}px`;
    this.canvas.style.height = `${this.canvas.height / dpr}px`;
    const ctx = this.canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = fit < 1; // keep pixel art crisp when enlarged
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(img, 0, 0, this.canvas.width, this.canvas.height);
    this.canvas.hidden = false;
    const base = safeFileName(name.replace(/\.[a-z0-9]+$/i, ''));
    this.addButton('Save PNG', () => this.runExport('PNG', async () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || bitmap.width;
      canvas.height = img.naturalHeight || bitmap.height;
      canvas.getContext('2d')!.drawImage(img, 0, 0);
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('could not encode PNG'))), 'image/png'));
      return [blob, `${base}.png`];
    }));
  }

  private showSound(name: string): void {
    const sound = getWithNormalizedPath(this.doc!.sounds, name);
    const buffer = sound?.audioData;
    if (!buffer) {
      this.status.textContent = 'This sound could not be decoded.';
      return;
    }
    const button = this.addButton('Play', () => {
      if (this.audioSource) {
        this.stopSound();
        return;
      }
      this.audioContext ??= new AudioContext();
      const source = this.audioContext.createBufferSource();
      source.buffer = buffer;
      source.connect(this.audioContext.destination);
      source.onended = () => {
        if (this.audioSource === source) this.stopSound();
      };
      source.start();
      this.audioSource = source;
      button.textContent = 'Stop';
    }, 'library-play');
  }

  private stopSound(): void {
    const source = this.audioSource;
    this.audioSource = null;
    if (source) {
      source.onended = null;
      try { source.stop(); } catch { /* already stopped */ }
      source.disconnect();
    }
    const button = this.actions.querySelector<HTMLButtonElement>('.library-play');
    if (button && this.selected?.kind === 'sound') button.textContent = 'Play';
  }
}
