import { FLAParser } from './fla-parser';
import { FLAPlayer } from './player';
import { exportVideo, downloadBlob, exportPNGSequence, exportSingleFrame, exportSpriteSheet, exportGIF, exportWebM, exportSVG } from './video-exporter';
import { generateSampleFLA } from './sample-generator';
import { LibraryPanel } from './library-panel';
import { availableExportFormats, detectExportCapabilities, type ExportFormat } from './export-formats';
import { readDirectoryEntry, type XFLFolderEntry } from './xfl-folder';
import { setEdgeDecoderDebug, setImplicitMoveToAfterClose, setEdgeSplittingOnStyleChange } from './edge-decoder';
import type { PlayerState, FLADocument, DisplayElement, Symbol } from './types';
import { registerSW } from 'virtual:pwa-register';
import { canUseServiceWorker, setupServiceWorker } from './pwa';

// View pan distance in CSS pixels per button press / arrow key press
const PAN_STEP = 20;

export class FLAViewerApp {
  private parser: FLAParser;
  private player: FLAPlayer | null = null;
  private currentDoc: FLADocument | null = null;

  // DOM elements
  private dropZone: HTMLElement;
  private fileInput: HTMLInputElement;
  private loading: HTMLElement;
  private viewer: HTMLElement;
  private canvas: HTMLCanvasElement;
  private playBtn: HTMLButtonElement;
  private stopBtn: HTMLButtonElement;
  private prevBtn: HTMLButtonElement;
  private nextBtn: HTMLButtonElement;
  private debugBtn: HTMLButtonElement;
  private libraryBtn: HTMLButtonElement | null;
  private library: LibraryPanel | null = null;
  private muteBtn: HTMLButtonElement;
  private volumeSlider: HTMLInputElement;
  private fullscreenBtn: HTMLButtonElement;
  private timeline: HTMLElement;
  private timelineProgress: HTMLElement;
  private frameInfo: HTMLElement;
  private infoPanel: HTMLElement;
  private debugPanel: HTMLElement;
  private layerList: HTMLElement;
  private layerOrderSelect: HTMLSelectElement;
  private nestedOrderSelect: HTMLSelectElement;
  private elementOrderSelect: HTMLSelectElement;
  private followCameraCheckbox: HTMLInputElement;
  private edgeDebugCheckbox: HTMLInputElement;
  private implicitMoveToCheckbox: HTMLInputElement;
  private edgeSplittingCheckbox: HTMLInputElement;
  private cameraLayerInfo: HTMLElement;
  private runScriptsCheckbox: HTMLInputElement | null;
  private scriptInfo: HTMLElement | null;
  // A press landed on a button: it is not the start of a pan.
  private pointerOnButton = false;
  private videoControls: HTMLElement;
  private audioControls: HTMLElement;
  private loadingText: HTMLElement;
  private downloadBtn: HTMLButtonElement;
  private exportModal: HTMLElement;
  private exportOptions: HTMLElement;
  private exportProgress: HTMLElement;
  private exportHeader: HTMLElement;
  private exportProgressFill: HTMLElement;
  private exportStatus: HTMLElement;
  private exportStartBtn: HTMLButtonElement;
  private exportCloseBtn: HTMLButtonElement;
  private exportCancelBtn: HTMLButtonElement;
  private exportCancelled: boolean = false;
  private currentFileName: string = 'animation';
  private skipImagesBtn: HTMLButtonElement;
  private skipImagesFix: boolean = false;
  private loadSampleBtn: HTMLButtonElement;
  private dropZoneClose: HTMLButtonElement;
  private openFileBtn: HTMLButtonElement;
  // Whether the user dismissed the floating upload widget (persists across
  // loads in this session so it doesn't keep reappearing)
  private dropZoneDismissed: boolean = false;
  private loadingStages: HTMLElement;
  private loadingProgressFill: HTMLElement;
  // Scene controls
  private sceneControls: HTMLElement;
  private prevSceneBtn: HTMLButtonElement;
  private nextSceneBtn: HTMLButtonElement;
  private sceneInfo: HTMLElement;
  // Mobile zoom/pan controls
  private zoomInBtn: HTMLButtonElement;
  private zoomOutBtn: HTMLButtonElement;
  private resetViewBtn: HTMLButtonElement;
  private panUpBtn: HTMLButtonElement;
  private panDownBtn: HTMLButtonElement;
  private panLeftBtn: HTMLButtonElement;
  private panRightBtn: HTMLButtonElement;
  // Drag state for the floating upload widget
  private isDraggingDropZone: boolean = false;
  private dropZoneDragMoved: boolean = false;
  private dragOffsetX: number = 0;
  private dragOffsetY: number = 0;
  private dropZoneDragStartX: number = 0;
  private dropZoneDragStartY: number = 0;
  private dropZoneDragWidth: number = 0;
  private dropZoneDragHeight: number = 0;
  // Drag state for canvas panning
  private isDraggingCanvas: boolean = false;
  private canvasDragStartX: number = 0;
  private canvasDragStartY: number = 0;
  // Pan deltas accumulated between animation frames during canvas drag
  private pendingPanX: number = 0;
  private pendingPanY: number = 0;
  private panRafId: number | null = null;

  constructor() {
    this.parser = new FLAParser();

    // Get DOM elements
    this.dropZone = document.getElementById('drop-zone')!;
    this.fileInput = document.getElementById('file-input') as HTMLInputElement;
    this.loading = document.getElementById('loading')!;
    this.viewer = document.getElementById('viewer')!;
    this.canvas = document.getElementById('stage') as HTMLCanvasElement;
    this.playBtn = document.getElementById('play-btn') as HTMLButtonElement;
    this.stopBtn = document.getElementById('stop-btn') as HTMLButtonElement;
    this.prevBtn = document.getElementById('prev-btn') as HTMLButtonElement;
    this.nextBtn = document.getElementById('next-btn') as HTMLButtonElement;
    this.debugBtn = document.getElementById('debug-btn') as HTMLButtonElement;
    this.libraryBtn = document.getElementById('library-btn') as HTMLButtonElement | null;
    const libraryPanel = document.getElementById('library-panel');
    if (libraryPanel) {
      this.library = new LibraryPanel(libraryPanel, { button: this.libraryBtn });
    }
    this.muteBtn = document.getElementById('mute-btn') as HTMLButtonElement;
    this.volumeSlider = document.getElementById('volume-slider') as HTMLInputElement;
    this.fullscreenBtn = document.getElementById('fullscreen-btn') as HTMLButtonElement;
    this.timeline = document.getElementById('timeline')!;
    this.timelineProgress = document.getElementById('timeline-progress')!;
    this.frameInfo = document.getElementById('frame-info')!;
    this.infoPanel = document.getElementById('info-panel')!;
    this.debugPanel = document.getElementById('debug-panel')!;
    this.layerList = document.getElementById('layer-list')!;
    this.layerOrderSelect = document.getElementById('layer-order-select') as HTMLSelectElement;
    this.nestedOrderSelect = document.getElementById('nested-order-select') as HTMLSelectElement;
    this.elementOrderSelect = document.getElementById('element-order-select') as HTMLSelectElement;
    this.followCameraCheckbox = document.getElementById('follow-camera-checkbox') as HTMLInputElement;
    this.edgeDebugCheckbox = document.getElementById('edge-debug-checkbox') as HTMLInputElement;
    this.implicitMoveToCheckbox = document.getElementById('implicit-moveto-checkbox') as HTMLInputElement;
    this.edgeSplittingCheckbox = document.getElementById('edge-splitting-checkbox') as HTMLInputElement;
    this.cameraLayerInfo = document.getElementById('camera-layer-info')!;
    this.runScriptsCheckbox = document.getElementById('run-scripts-checkbox') as HTMLInputElement | null;
    this.scriptInfo = document.getElementById('script-info');
    this.videoControls = document.getElementById('video-controls')!;
    this.audioControls = document.getElementById('audio-controls')!;
    this.loadingText = document.getElementById('loading-text')!;
    this.downloadBtn = document.getElementById('download-btn') as HTMLButtonElement;
    this.exportModal = document.getElementById('export-modal')!;
    this.exportOptions = document.getElementById('export-options')!;
    this.exportProgress = document.getElementById('export-progress')!;
    this.exportHeader = document.getElementById('export-header')!;
    this.exportProgressFill = document.getElementById('export-progress-fill')!;
    this.exportStatus = document.getElementById('export-status')!;
    this.exportStartBtn = document.getElementById('export-start-btn') as HTMLButtonElement;
    this.exportCloseBtn = document.getElementById('export-close-btn') as HTMLButtonElement;
    this.exportCancelBtn = document.getElementById('export-cancel-btn') as HTMLButtonElement;
    this.skipImagesBtn = document.getElementById('skip-images-btn') as HTMLButtonElement;
    this.loadSampleBtn = document.getElementById('load-sample-btn') as HTMLButtonElement;
    this.dropZoneClose = document.getElementById('drop-zone-close') as HTMLButtonElement;
    this.openFileBtn = document.getElementById('open-file-btn') as HTMLButtonElement;
    this.loadingStages = document.getElementById('loading-stages')!;
    this.loadingProgressFill = document.getElementById('loading-progress-fill')!;
    this.debugCloseBtn = document.getElementById('debug-close-btn') as HTMLButtonElement;
    // Scene controls
    this.sceneControls = document.getElementById('scene-controls')!;
    this.prevSceneBtn = document.getElementById('prev-scene-btn') as HTMLButtonElement;
    this.nextSceneBtn = document.getElementById('next-scene-btn') as HTMLButtonElement;
    this.sceneInfo = document.getElementById('scene-info')!;
    // Mobile zoom/pan controls
    this.zoomInBtn = document.getElementById('zoom-in-btn') as HTMLButtonElement;
    this.zoomOutBtn = document.getElementById('zoom-out-btn') as HTMLButtonElement;
    this.resetViewBtn = document.getElementById('reset-view-btn') as HTMLButtonElement;
    this.panUpBtn = document.getElementById('pan-up-btn') as HTMLButtonElement;
    this.panDownBtn = document.getElementById('pan-down-btn') as HTMLButtonElement;
    this.panLeftBtn = document.getElementById('pan-left-btn') as HTMLButtonElement;
    this.panRightBtn = document.getElementById('pan-right-btn') as HTMLButtonElement;

    this.setupEventListeners();
  }

  private setupEventListeners(): void {
    // File drop zone is a <label for="file-input">, so a plain click opens the
    // file picker natively (works on mobile browsers where a programmatic
    // input.click() can be blocked). Suppress the click that follows a drag of
    // the floating widget so dragging it doesn't open the picker.
    this.dropZone.addEventListener('click', (e) => {
      if (this.dropZoneDragMoved) {
        e.preventDefault();
        this.dropZoneDragMoved = false;
      }
    });
    this.dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      this.dropZone.classList.add('dragover');
    });
    this.dropZone.addEventListener('dragleave', () => {
      this.dropZone.classList.remove('dragover');
    });
    this.dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      this.dropZone.classList.remove('dragover');
      // A dropped folder is an uncompressed XFL document (CS5+ "Save as XFL").
      const entry = e.dataTransfer?.items?.[0]?.webkitGetAsEntry?.();
      if (entry?.isDirectory) {
        readDirectoryEntry(entry as FileSystemDirectoryEntry)
          .then((entries) => this.loadFile({ name: entry.name, entries }))
          .catch((error) => alert('Failed to read the dropped folder: ' + (error as Error).message));
        return;
      }
      const files = e.dataTransfer?.files;
      if (files && files.length > 0) {
        this.loadFile(files[0]);
      }
    });

    // Dismiss the floating upload widget. preventDefault/stopPropagation keep
    // the surrounding <label> from opening the file picker on this click.
    this.dropZoneClose?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.dropZoneDismissed = true;
      this.dropZone.classList.add('hidden');
    });

    // Drag to reposition the floating upload widget (viewer mode only)
    this.dropZone.addEventListener('mousedown', (e) => {
      this.dropZoneDragMoved = false;
      if (!this.dropZone.classList.contains('viewer-mode')) return;
      if ((e.target as HTMLElement).closest('button')) return;
      this.startDropZoneDrag(e.clientX, e.clientY);
    });

    this.dropZone.addEventListener('touchstart', (e) => {
      this.dropZoneDragMoved = false;
      if (!this.dropZone.classList.contains('viewer-mode')) return;
      if ((e.target as HTMLElement).closest('button')) return;
      this.startDropZoneDrag(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });

    // Buttons and clips with mouse handlers (frame scripts). Pointer events
    // fire before the mouse/touch events that pan, so a press on a button
    // doesn't drag the stage.
    this.canvas.addEventListener('pointerdown', (e) => {
      this.pointerOnButton = !!this.player && e.button === 0 && this.player.pointerDown(e.clientX, e.clientY);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.player || this.isDraggingCanvas) return;
      this.canvas.style.cursor = this.player.pointerMove(e.clientX, e.clientY) ? 'pointer' : '';
    });
    this.canvas.addEventListener('pointerleave', () => {
      this.player?.pointerLeave();
      this.canvas.style.cursor = '';
    });
    document.addEventListener('pointerup', (e) => {
      if (!this.pointerOnButton) return;
      this.pointerOnButton = false;
      this.player?.pointerUp(e.clientX, e.clientY);
    });

    // Canvas drag to pan
    this.canvas.addEventListener('mousedown', (e) => {
      if (!this.player || this.pointerOnButton) return;
      this.isDraggingCanvas = true;
      this.canvasDragStartX = e.clientX;
      this.canvasDragStartY = e.clientY;
    });

    // Double-click resets pan/zoom (same as the "0" key); the Reset View
    // button only exists in the mobile controls.
    this.canvas.addEventListener('dblclick', () => this.player?.resetView());

    this.canvas.addEventListener('touchstart', (e) => {
      if (!this.player || e.touches.length > 1 || this.pointerOnButton) return;
      this.isDraggingCanvas = true;
      this.canvasDragStartX = e.touches[0].clientX;
      this.canvasDragStartY = e.touches[0].clientY;
    }, { passive: true });

    document.addEventListener('mousemove', (e) => {
      this.handlePointerMove(e.clientX, e.clientY);
    });

    document.addEventListener('touchmove', (e) => {
      if (e.touches.length > 0) {
        this.handlePointerMove(e.touches[0].clientX, e.touches[0].clientY);
      }
    }, { passive: true });

    document.addEventListener('mouseup', () => this.endPointerDrag());
    document.addEventListener('touchend', () => this.endPointerDrag());
    document.addEventListener('touchcancel', () => this.endPointerDrag());

    // File input
    this.fileInput.addEventListener('change', () => {
      const files = this.fileInput.files;
      if (files && files.length > 0) {
        this.loadFile(files[0]);
      }
    });

    // Load sample button
    this.loadSampleBtn.addEventListener('click', async (e) => {
      e.preventDefault(); // Don't trigger the surrounding label's file picker
      e.stopPropagation();
      const sampleFile = await generateSampleFLA();
      this.loadFile(sampleFile);
    });

    // Player controls
    this.playBtn.addEventListener('click', () => this.togglePlay());
    this.stopBtn.addEventListener('click', () => this.player?.stop());
    this.prevBtn.addEventListener('click', () => this.player?.prevFrame());
    this.nextBtn.addEventListener('click', () => this.player?.nextFrame());
    this.debugBtn.addEventListener('click', () => this.toggleDebug());
    this.libraryBtn?.addEventListener('click', () => this.toggleLibrary());
    this.debugCloseBtn?.addEventListener('click', () => this.closeDebug());

    // Scene navigation
    this.prevSceneBtn?.addEventListener('click', () => this.player?.prevScene());
    this.nextSceneBtn?.addEventListener('click', () => this.player?.nextScene());

    // Audio controls
    this.muteBtn.addEventListener('click', () => this.toggleMute());
    this.volumeSlider.addEventListener('input', () => this.updateVolume());

    // Fullscreen
    this.fullscreenBtn.addEventListener('click', () => this.toggleFullscreen());
    document.addEventListener('fullscreenchange', () => {
      this.updateFullscreenButton();
      // Re-fit the canvas to the new viewport: fill the screen when entering
      // fullscreen, restore the normal layout when exiting. A rAF lets the
      // fullscreen reflow settle so the container reports its final size.
      requestAnimationFrame(() => this.player?.updateCanvasSize());
    });

    // Open a new file from the transport bar (always available, even after the
    // floating upload widget has been dismissed).
    this.openFileBtn?.addEventListener('click', () => this.fileInput.click());

    // Download/Export
    this.downloadBtn.addEventListener('click', () => this.showExportModal());
    this.exportStartBtn.addEventListener('click', () => this.startExport());
    this.exportCloseBtn.addEventListener('click', () => this.hideExportModal());
    this.exportCancelBtn.addEventListener('click', () => this.cancelExport());

    // Skip images fix
    this.skipImagesBtn.addEventListener('click', () => {
      this.skipImagesFix = true;
      this.skipImagesBtn.classList.add('hidden');
    });

    // Mobile zoom/pan controls
    this.zoomInBtn?.addEventListener('click', () => this.player?.zoomIn());
    this.zoomOutBtn?.addEventListener('click', () => this.player?.zoomOut());
    this.resetViewBtn?.addEventListener('click', () => this.player?.resetView());
    this.panUpBtn?.addEventListener('click', () => this.player?.pan(0, PAN_STEP));
    this.panDownBtn?.addEventListener('click', () => this.player?.pan(0, -PAN_STEP));
    this.panLeftBtn?.addEventListener('click', () => this.player?.pan(PAN_STEP, 0));
    this.panRightBtn?.addEventListener('click', () => this.player?.pan(-PAN_STEP, 0));

    // Collapsible mobile zoom/pan panel (it covers the stage on phones).
    // The choice is remembered per device; storage may be unavailable
    // (private mode), in which case the panel just starts expanded.
    const mobileControls = document.getElementById('mobile-controls');
    const mobileToggle = document.getElementById('mobile-controls-toggle');
    const setControlsCollapsed = (collapsed: boolean) => {
      mobileControls?.classList.toggle('collapsed', collapsed);
      mobileToggle?.setAttribute('aria-expanded', String(!collapsed));
      const label = collapsed ? 'Show zoom and pan controls' : 'Hide zoom and pan controls';
      mobileToggle?.setAttribute('aria-label', label);
      mobileToggle?.setAttribute('title', label);
    };
    try {
      setControlsCollapsed(localStorage.getItem('mobileControlsCollapsed') === '1');
    } catch {
      // Storage blocked: keep the default (expanded).
    }
    mobileToggle?.addEventListener('click', () => {
      const collapsed = !mobileControls?.classList.contains('collapsed');
      setControlsCollapsed(collapsed);
      try {
        localStorage.setItem('mobileControlsCollapsed', collapsed ? '1' : '0');
      } catch {
        // Storage blocked: the choice lasts until reload.
      }
    });

    // Timeline scrubbing (uses global frames to seek across scenes). Pointer
    // events so the playhead follows a drag, not just a click; playback pauses
    // while dragging (seeking a playing timeline restarts the audio on every
    // move) and resumes on release.
    const seekTo = (clientX: number) => {
      const rect = this.timeline.getBoundingClientRect();
      const progress = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const state = this.player?.getState();
      if (state && state.totalScenes > 1) {
        // Seek across all scenes using global frame
        const globalFrame = Math.floor(progress * (state.globalTotalFrames - 1));
        this.player?.seekToGlobalFrame(globalFrame);
      } else {
        this.player?.seekToProgress(progress);
      }
    };
    let resumeAfterScrub = false;
    this.timeline.addEventListener('pointerdown', (e) => {
      if (!this.player || e.button !== 0) return;
      resumeAfterScrub = this.player.getState().playing;
      if (resumeAfterScrub) this.player.pause();
      this.timeline.setPointerCapture(e.pointerId);
      this.timeline.classList.add('scrubbing');
      seekTo(e.clientX);
    });
    this.timeline.addEventListener('pointermove', (e) => {
      if (this.timeline.hasPointerCapture(e.pointerId)) seekTo(e.clientX);
    });
    const endScrub = (e: PointerEvent) => {
      if (!this.timeline.hasPointerCapture(e.pointerId)) return;
      this.timeline.releasePointerCapture(e.pointerId);
      this.timeline.classList.remove('scrubbing');
      if (resumeAfterScrub) this.player?.play();
      resumeAfterScrub = false;
    };
    this.timeline.addEventListener('pointerup', endScrub);
    this.timeline.addEventListener('pointercancel', endScrub);

    // Layer order change
    this.layerOrderSelect.addEventListener('change', () => {
      this.player?.setLayerOrder(this.layerOrderSelect.value as 'forward' | 'reverse');
      this.populateLayerList();
    });

    // Nested layer order change
    this.nestedOrderSelect.addEventListener('change', () => {
      this.player?.setNestedLayerOrder(this.nestedOrderSelect.value as 'forward' | 'reverse');
    });

    // Element order change
    this.elementOrderSelect.addEventListener('change', () => {
      this.player?.setElementOrder(this.elementOrderSelect.value as 'forward' | 'reverse');
    });

    // Follow camera toggle
    this.runScriptsCheckbox?.addEventListener('change', () => {
      this.player?.setScriptsEnabled(this.runScriptsCheckbox!.checked);
    });

    this.followCameraCheckbox.addEventListener('change', () => {
      this.player?.setFollowCamera(this.followCameraCheckbox.checked);
    });

    // Edge decoder debug toggle
    this.edgeDebugCheckbox.addEventListener('change', () => {
      setEdgeDecoderDebug(this.edgeDebugCheckbox.checked);
      // Clear caches and re-render to apply changes
      if (this.player) {
        this.player.clearCachesAndRender();
      }
      if (this.edgeDebugCheckbox.checked) {
        console.log('Edge debug enabled. Reload file to see edge decoding debug output.');
      }
    });

    // Implicit moveTo after close path toggle (experimental)
    this.implicitMoveToCheckbox.addEventListener('change', () => {
      setImplicitMoveToAfterClose(this.implicitMoveToCheckbox.checked);
      // Clear caches and re-render to apply changes
      if (this.player) {
        this.player.clearCachesAndRender();
      }
      if (this.implicitMoveToCheckbox.checked) {
        console.log('Implicit MoveTo enabled. Reload file to apply to edge decoding.');
      }
    });

    // Edge splitting on style change toggle (experimental)
    this.edgeSplittingCheckbox.addEventListener('change', () => {
      setEdgeSplittingOnStyleChange(this.edgeSplittingCheckbox.checked);
      // Clear caches and re-render to apply changes
      if (this.player) {
        this.player.clearCachesAndRender();
      }
      if (this.edgeSplittingCheckbox.checked) {
        console.log('Edge Splitting enabled. Reload file to apply to edge parsing.');
      }
    });

    // Window resize handler
    let resizeTimeout: number | null = null;
    window.addEventListener('resize', () => {
      // Debounce resize events
      if (resizeTimeout) {
        clearTimeout(resizeTimeout);
      }
      resizeTimeout = window.setTimeout(() => {
        this.player?.updateCanvasSize();
        resizeTimeout = null;
      }, 100);
    });

    // Keyboard controls
    document.addEventListener('keydown', (e) => {
      if (!this.player) return;

      // Don't hijack keys from focused form controls (e.g. the volume slider)
      const target = e.target as HTMLElement | null;
      if (target && (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target.isContentEditable ||
        // The library panel's rows and buttons handle their own keys (Space,
        // Enter, arrows). Check the event path: selecting a row rebuilds the
        // list, so the target may already be detached from the panel.
        e.composedPath().some((el) => el instanceof HTMLElement && el.classList.contains('library-panel'))
      )) {
        return;
      }

      switch (e.key) {
        case ' ':
          e.preventDefault();
          this.togglePlay();
          break;
        case 'ArrowLeft':
        case 'ArrowRight':
        case 'ArrowUp':
        case 'ArrowDown': {
          if (e.shiftKey) {
            // Shift+arrows pan the view
            e.preventDefault();
            if (e.key === 'ArrowLeft') {
              this.player.pan(PAN_STEP, 0);
            } else if (e.key === 'ArrowRight') {
              this.player.pan(-PAN_STEP, 0);
            } else if (e.key === 'ArrowUp') {
              this.player.pan(0, PAN_STEP);
            } else {
              this.player.pan(0, -PAN_STEP);
            }
          } else if (e.key === 'ArrowLeft') {
            this.player.prevFrame();
          } else if (e.key === 'ArrowRight') {
            this.player.nextFrame();
          }
          break;
        }
        case '+':
        case '=':
          e.preventDefault();
          this.player.zoomIn();
          break;
        case '-':
        case '_':
          e.preventDefault();
          this.player.zoomOut();
          break;
        case '0':
          if (!e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            this.player.resetView();
          }
          break;
        case 'Home':
          this.player.goToFrame(0);
          break;
        case 'End':
          this.player.goToFrame(this.player.getState().totalFrames - 1);
          break;
        case 'd':
        case 'D':
          this.toggleDebug();
          break;
        case 'l':
        case 'L':
          if (!e.ctrlKey && !e.metaKey && !e.altKey) {
            // Opening focuses the search box; don't let this key type an "l" into it.
            e.preventDefault();
            this.toggleLibrary();
          }
          break;
        case 'm':
        case 'M':
          this.toggleMute();
          break;
        case 'f':
        case 'F':
          this.toggleFullscreen();
          break;
        case 'PageUp':
          e.preventDefault();
          this.player.prevScene();
          break;
        case 'PageDown':
          e.preventDefault();
          this.player.nextScene();
          break;
      }
    });
  }

  private startDropZoneDrag(clientX: number, clientY: number): void {
    this.isDraggingDropZone = true;
    this.dropZoneDragStartX = clientX;
    this.dropZoneDragStartY = clientY;
    const rect = this.dropZone.getBoundingClientRect();
    this.dragOffsetX = clientX - rect.left;
    this.dragOffsetY = clientY - rect.top;
    // Cache size so the move handler doesn't force layout on every event
    this.dropZoneDragWidth = rect.width;
    this.dropZoneDragHeight = rect.height;
  }

  private handlePointerMove(clientX: number, clientY: number): void {
    if (this.isDraggingDropZone) {
      if (!this.dropZoneDragMoved) {
        const dist = Math.hypot(clientX - this.dropZoneDragStartX, clientY - this.dropZoneDragStartY);
        // Ignore sub-threshold jitter so a normal click still opens the picker
        if (dist < 4) return;
        this.dropZoneDragMoved = true;
      }
      const x = clientX - this.dragOffsetX;
      const y = clientY - this.dragOffsetY;
      const maxX = window.innerWidth - this.dropZoneDragWidth;
      const maxY = window.innerHeight - this.dropZoneDragHeight;
      this.dropZone.style.right = 'auto';
      this.dropZone.style.bottom = 'auto';
      this.dropZone.style.left = `${Math.max(0, Math.min(x, maxX))}px`;
      this.dropZone.style.top = `${Math.max(0, Math.min(y, maxY))}px`;
      return;
    }

    if (this.isDraggingCanvas && this.player) {
      // Coalesce pan deltas into one render per animation frame; a full
      // renderFrame per mousemove event janks on heavy documents
      this.pendingPanX += clientX - this.canvasDragStartX;
      this.pendingPanY += clientY - this.canvasDragStartY;
      this.canvasDragStartX = clientX;
      this.canvasDragStartY = clientY;
      if (this.panRafId === null) {
        this.panRafId = requestAnimationFrame(() => this.flushPendingPan());
      }
    }
  }

  private flushPendingPan(): void {
    this.panRafId = null;
    if (this.pendingPanX !== 0 || this.pendingPanY !== 0) {
      this.player?.pan(this.pendingPanX, this.pendingPanY);
      this.pendingPanX = 0;
      this.pendingPanY = 0;
    }
  }

  private endPointerDrag(): void {
    this.isDraggingDropZone = false;
    this.isDraggingCanvas = false;
    if (this.panRafId !== null) {
      cancelAnimationFrame(this.panRafId);
      this.flushPendingPan();
    }
  }

  // Clear inline positioning left over from dragging the floating widget so
  // the drop zone can return to its CSS-defined (fullscreen or corner) layout
  private resetDropZonePosition(): void {
    this.dropZone.style.left = '';
    this.dropZone.style.top = '';
    this.dropZone.style.right = '';
    this.dropZone.style.bottom = '';
  }

  private debugMode: boolean = false;
  private hiddenLayers: Set<number> = new Set();
  private hiddenElements: Map<number, Set<number>> = new Map(); // layerIndex -> Set of hidden element indices
  private collapsedLayers: Set<number> = new Set();
  private collapsedSymbols: Set<string> = new Set(); // Track collapsed symbols by path
  private lastDebugFrame: number = -1; // Track frame for debug panel refresh
  private debugCloseBtn: HTMLButtonElement;
  private isMuted: boolean = false;
  private lastVolume: number = 100;

  // Audio icons
  private volumeIcon = '<svg viewBox="0 0 24 24"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>';
  private mutedIcon = '<svg viewBox="0 0 24 24"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>';
  private fullscreenIcon = '<svg viewBox="0 0 24 24"><path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"/></svg>';
  private exitFullscreenIcon = '<svg viewBox="0 0 24 24"><path d="M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z"/></svg>';

  private toggleMute(): void {
    this.isMuted = !this.isMuted;
    if (this.isMuted) {
      this.lastVolume = parseInt(this.volumeSlider.value);
      this.volumeSlider.value = '0';
      this.muteBtn.classList.add('muted');
    } else {
      this.volumeSlider.value = String(this.lastVolume);
      this.muteBtn.classList.remove('muted');
    }
    this.updateVolume();
    this.updateMuteButton();
  }

  private updateMuteButton(): void {
    this.muteBtn.innerHTML = this.isMuted ? this.mutedIcon : this.volumeIcon;
  }

  private updateVolume(): void {
    const volume = parseInt(this.volumeSlider.value) / 100;
    this.player?.setVolume(volume);

    // Update muted state based on slider
    if (volume === 0 && !this.isMuted) {
      this.isMuted = true;
      this.muteBtn.classList.add('muted');
      this.updateMuteButton();
    } else if (volume > 0 && this.isMuted) {
      this.isMuted = false;
      this.muteBtn.classList.remove('muted');
      this.updateMuteButton();
    }
  }

  private toggleFullscreen(): void {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {
        // Ignore fullscreen exit errors (e.g., no user gesture in tests)
      });
    } else {
      this.viewer.requestFullscreen().catch(() => {
        // Ignore fullscreen request errors (e.g., no user gesture in tests)
      });
    }
  }

  private updateFullscreenButton(): void {
    this.fullscreenBtn.innerHTML = document.fullscreenElement
      ? this.exitFullscreenIcon
      : this.fullscreenIcon;
  }

  private toggleLibrary(): void {
    if (!this.player) return;
    this.library?.toggle();
  }

  private toggleDebug(): void {
    if (!this.player) return;

    if (!this.debugMode) {
      this.debugMode = true;
      this.player.enableDebugMode();
      this.updateScriptInfo();
      this.debugBtn.classList.add('active');
      this.debugPanel.classList.add('active');
      this.lastDebugFrame = this.player.getState().currentFrame;
      this.populateLayerList();
    } else {
      this.closeDebug();
    }
  }

  private closeDebug(): void {
    if (!this.debugMode) return;
    this.debugMode = false;
    this.player?.disableDebugMode();
    this.debugBtn.classList.remove('active');
    this.debugPanel.classList.remove('active');
  }

  private findFrameAtIndex(frames: { index: number; duration: number; elements: DisplayElement[] }[], index: number) {
    for (const frame of frames) {
      if (index >= frame.index && index < frame.index + frame.duration) {
        return frame;
      }
    }
    return null;
  }

  private populateLayerList(): void {
    if (!this.currentDoc || !this.currentDoc.timelines[0]) return;

    const layers = this.currentDoc.timelines[0].layers;
    const isReverse = this.layerOrderSelect.value === 'reverse';
    const currentFrame = this.player?.getState().currentFrame ?? 0;

    this.layerList.innerHTML = '';

    // Update camera layer info
    this.updateCameraInfo();

    // Create layer items in render order
    const indices = isReverse
      ? [...Array(layers.length).keys()].reverse()
      : [...Array(layers.length).keys()];

    let renderOrder = 1;
    for (const i of indices) {
      const layer = layers[i];
      const layerContainer = document.createElement('div');
      layerContainer.className = 'layer-container';

      const div = document.createElement('div');
      div.className = 'layer-item';
      if (layer.layerType === 'folder') div.className += ' folder';
      if (layer.layerType === 'guide') div.className += ' guide';

      const isRenderable = layer.layerType !== 'guide' && layer.layerType !== 'folder';
      const orderNum = isRenderable ? renderOrder++ : '-';

      // Get elements from the current frame for display
      const frame = this.findFrameAtIndex(layer.frames, currentFrame);
      const elements = frame?.elements || [];
      const hasElements = elements.length > 0 && isRenderable;
      const isCollapsed = this.collapsedLayers.has(i);

      div.innerHTML = `
        <span class="layer-toggle ${isCollapsed ? 'collapsed' : ''} ${!hasElements ? 'no-children' : ''}">&#9660;</span>
        <input type="checkbox" ${this.hiddenLayers.has(i) ? '' : 'checked'} data-layer="${i}" ${!isRenderable ? 'disabled' : ''}>
        <span class="layer-index">${i}</span>
        <span class="layer-color" style="background: ${layer.color}"></span>
        <span class="layer-name">${layer.name}</span>
        ${layer.parentLayerIndex !== undefined ? `<span class="layer-parent">(${layer.parentLayerIndex})</span>` : ''}
        ${isRenderable ? `<span class="render-order">${orderNum}</span>` : ''}
      `;

      // Layer visibility checkbox
      const checkbox = div.querySelector('input') as HTMLInputElement;
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) {
          this.hiddenLayers.delete(i);
        } else {
          this.hiddenLayers.add(i);
        }
        this.player?.setHiddenLayers(this.hiddenLayers);
      });

      // Toggle collapse/expand
      const toggleBtn = div.querySelector('.layer-toggle') as HTMLElement;
      if (hasElements) {
        toggleBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.collapsedLayers.has(i)) {
            this.collapsedLayers.delete(i);
            toggleBtn.classList.remove('collapsed');
            elementsContainer.classList.add('expanded');
          } else {
            this.collapsedLayers.add(i);
            toggleBtn.classList.add('collapsed');
            elementsContainer.classList.remove('expanded');
          }
        });
      }

      layerContainer.appendChild(div);

      // Create elements container
      const elementsContainer = document.createElement('div');
      elementsContainer.className = `layer-elements ${!isCollapsed && hasElements ? 'expanded' : ''}`;

      // Add element items
      if (hasElements) {
        for (let j = 0; j < elements.length; j++) {
          const element = elements[j];
          const elementContainer = this.createElementItem(element, i, j, `layer-${i}-el-${j}`);
          elementsContainer.appendChild(elementContainer);
        }
      }

      layerContainer.appendChild(elementsContainer);
      this.layerList.appendChild(layerContainer);
    }
  }

  private createElementItem(
    element: DisplayElement,
    layerIndex: number,
    elementIndex: number,
    path: string,
    depth: number = 0
  ): HTMLElement {
    const container = document.createElement('div');
    container.className = 'element-container';

    const elementDiv = document.createElement('div');
    elementDiv.className = 'element-item';

    // Generate element name based on type
    let elementName = '';
    let symbol: Symbol | undefined;
    if (element.type === 'symbol') {
      elementName = element.libraryItemName;
      symbol = this.currentDoc?.symbols.get(element.libraryItemName);
    } else if (element.type === 'text') {
      const text = element.textRuns.map(r => r.characters).join('');
      elementName = text.length > 20 ? text.substring(0, 20) + '...' : text;
    } else if (element.type === 'bitmap') {
      elementName = element.libraryItemName;
    } else if (element.type === 'video') {
      elementName = element.libraryItemName;
    } else if (element.type === 'shape') {
      elementName = `${element.fills.length}f/${element.strokes.length}s`;
    }

    // Check if this element is hidden (only for top-level elements)
    const hiddenSet = this.hiddenElements.get(layerIndex);
    const isHidden = depth === 0 ? (hiddenSet?.has(elementIndex) ?? false) : false;

    // Check if symbol has content to expand
    const hasSymbolContent = symbol && symbol.timeline.layers.length > 0;
    const isCollapsed = this.collapsedSymbols.has(path);

    // Build element HTML
    const toggleHtml = hasSymbolContent
      ? `<span class="element-toggle ${isCollapsed ? 'collapsed' : ''}">&#9660;</span>`
      : `<span class="element-toggle no-children"></span>`;

    const checkboxHtml = depth === 0
      ? `<input type="checkbox" ${isHidden ? '' : 'checked'} data-layer="${layerIndex}" data-element="${elementIndex}">`
      : '';

    elementDiv.innerHTML = `
      ${toggleHtml}
      ${checkboxHtml}
      <span class="element-id">#${elementIndex}</span>
      <span class="element-type ${element.type}">${element.type}</span>
      <span class="element-name" title="${elementName}">${elementName}</span>
    `;

    // Element visibility checkbox (only for top-level)
    if (depth === 0) {
      const elCheckbox = elementDiv.querySelector('input') as HTMLInputElement;
      if (elCheckbox) {
        elCheckbox.addEventListener('change', () => {
          if (!this.hiddenElements.has(layerIndex)) {
            this.hiddenElements.set(layerIndex, new Set());
          }
          const set = this.hiddenElements.get(layerIndex)!;
          if (elCheckbox.checked) {
            set.delete(elementIndex);
          } else {
            set.add(elementIndex);
          }
          this.player?.setHiddenElements(this.hiddenElements);
        });
      }
    }

    container.appendChild(elementDiv);

    // Create symbol content container
    if (hasSymbolContent && symbol) {
      const symbolContent = document.createElement('div');
      symbolContent.className = `symbol-content ${!isCollapsed ? 'expanded' : ''}`;

      // Add symbol layers and their elements
      const timeline = symbol.timeline;
      for (let li = 0; li < timeline.layers.length; li++) {
        const layer = timeline.layers[li];
        const layerDiv = document.createElement('div');
        layerDiv.className = 'symbol-layer';
        layerDiv.innerHTML = `
          <span class="sym-layer-color" style="background: ${layer.color}"></span>
          <span class="sym-layer-name">${layer.name}</span>
          <span class="sym-layer-info">(${layer.frames[0]?.elements.length || 0} el)</span>
        `;
        symbolContent.appendChild(layerDiv);

        // Add elements from first frame
        const frameElements = layer.frames[0]?.elements || [];
        for (let ei = 0; ei < frameElements.length; ei++) {
          const childElement = frameElements[ei];
          const childPath = `${path}/${symbol.name}-L${li}-E${ei}`;
          // Limit depth to prevent infinite recursion and performance issues
          if (depth < 3) {
            const childContainer = this.createElementItem(
              childElement,
              layerIndex,
              elementIndex,
              childPath,
              depth + 1
            );
            symbolContent.appendChild(childContainer);
          } else {
            // Just show a summary for deep nesting
            const summaryDiv = document.createElement('div');
            summaryDiv.className = 'element-item';
            summaryDiv.innerHTML = `
              <span class="element-toggle no-children"></span>
              <span class="element-id">#${ei}</span>
              <span class="element-type ${childElement.type}">${childElement.type}</span>
              <span class="element-name">...</span>
            `;
            symbolContent.appendChild(summaryDiv);
          }
        }
      }

      container.appendChild(symbolContent);

      // Toggle collapse/expand for symbol
      const toggleBtn = elementDiv.querySelector('.element-toggle') as HTMLElement;
      toggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.collapsedSymbols.has(path)) {
          this.collapsedSymbols.delete(path);
          toggleBtn.classList.remove('collapsed');
          symbolContent.classList.add('expanded');
        } else {
          this.collapsedSymbols.add(path);
          toggleBtn.classList.add('collapsed');
          symbolContent.classList.remove('expanded');
        }
      });
    }

    return container;
  }

  private updateCameraInfo(): void {
    if (!this.player) {
      this.cameraLayerInfo.textContent = '';
      return;
    }

    const cameraLayers = this.player.getCameraLayers();
    if (cameraLayers.length > 0) {
      const names = cameraLayers.map(l => `"${l.name}"`).join(', ');
      this.cameraLayerInfo.textContent = `Found: ${names}`;
      this.followCameraCheckbox.disabled = false;
    } else {
      this.cameraLayerInfo.textContent = 'No camera layer found';
      this.followCameraCheckbox.disabled = true;
      this.followCameraCheckbox.checked = false;
    }
  }

  // Debug panel: whether scripts run, and which statements in them don't.
  private updateScriptInfo(): void {
    if (!this.player || !this.runScriptsCheckbox || !this.scriptInfo) return;
    if (!this.player.hasScripts()) {
      this.scriptInfo.textContent = 'No scripts';
      this.scriptInfo.title = '';
      return;
    }
    const skipped = this.player.getSkippedScriptStatements();
    const unresolved = this.player.getUnresolvedScriptTargets();
    const parts: string[] = [];
    if (skipped.length > 0) parts.push(`${skipped.length} statement${skipped.length === 1 ? '' : 's'} not run`);
    if (unresolved.length > 0) parts.push(`${unresolved.length} target${unresolved.length === 1 ? '' : 's'} not found`);
    this.scriptInfo.textContent = parts.length === 0 ? 'Timeline commands and buttons run' : `${parts.join(', ')} (hover to list)`;
    const lines = [
      ...unresolved.map((u) => `Target not found: ${u}`),
      ...skipped.map((s) => `${s.where}: ${s.statement}`),
    ];
    this.scriptInfo.title = lines.slice(0, 40).join('\n') + (lines.length > 40 ? `\n… and ${lines.length - 40} more` : '');
  }

  private hasLoadedAudio(doc: FLADocument): boolean {
    for (const sound of doc.sounds.values()) {
      if (sound.audioData) {
        return true;
      }
    }
    return false;
  }

  private readonly loadingStageOrder = ['extract', 'symbols', 'images', 'audio', 'timeline'];

  private updateLoadingStage(message: string): void {
    // Determine current stage from message
    let currentStage = '';
    let progress = 0;

    if (message.startsWith('Extracting') || message.startsWith('Repairing')) {
      currentStage = 'extract';
      progress = 10;
    } else if (message.startsWith('Parsing document')) {
      currentStage = 'extract';
      progress = 15;
    } else if (message.startsWith('Loading symbols')) {
      currentStage = 'symbols';
      progress = 20;
      // Extract progress from "Loading symbols... (X/Y)"
      const match = message.match(/\((\d+)\/(\d+)\)/);
      if (match) {
        const current = parseInt(match[1]);
        const total = parseInt(match[2]);
        progress = 20 + (current / total) * 20;
      }
    } else if (message.startsWith('Loading images') || message.startsWith('Fixing images') || message.startsWith('Skipping')) {
      currentStage = 'images';
      progress = 45;
      const match = message.match(/(\d+)\/(\d+)/);
      if (match) {
        const current = parseInt(match[1]);
        const total = parseInt(match[2]);
        progress = 45 + (current / total) * 25;
      }
    } else if (message.startsWith('Loading audio')) {
      currentStage = 'audio';
      progress = 75;
    } else if (message.startsWith('Loading videos')) {
      currentStage = 'audio'; // Combined with audio stage
      progress = 80;
    } else if (message.startsWith('Building timeline')) {
      currentStage = 'timeline';
      progress = 85;
    } else if (message.startsWith('Loading fonts') || message.startsWith('Preparing')) {
      currentStage = 'timeline';
      progress = 95;
    }

    // Update stage indicators
    const stageIndex = this.loadingStageOrder.indexOf(currentStage);
    const stages = this.loadingStages.querySelectorAll('.loading-stage');
    stages.forEach((stage, i) => {
      stage.classList.remove('active', 'done');
      if (i < stageIndex) {
        stage.classList.add('done');
      } else if (i === stageIndex) {
        stage.classList.add('active');
      }
    });

    // Update progress bar
    this.loadingProgressFill.style.width = `${progress}%`;
  }

  private resetLoadingStages(): void {
    const stages = this.loadingStages.querySelectorAll('.loading-stage');
    stages.forEach(stage => {
      stage.classList.remove('active', 'done');
    });
    this.loadingProgressFill.style.width = '0%';
  }

  private async loadFile(file: File | { name: string; entries: XFLFolderEntry[] }): Promise<void> {
    const isFolder = 'entries' in file;
    if (!isFolder && !/\.(fla|xfl)$/i.test(file.name)) {
      alert(`Please select a valid FLA file.\nReceived: "${file.name}" (${file.type || 'unknown type'})`);
      return;
    }

    try {
      // Show loading state
      this.dropZone.classList.add('hidden');
      this.loading.classList.add('active');
      this.viewer.classList.remove('active');
      this.loadingText.textContent = 'Loading...';
      this.skipImagesFix = false;
      this.skipImagesBtn.classList.add('hidden');
      this.resetLoadingStages();

      // Parse FLA file with progress updates
      const doc = await this.parser.parse(isFolder ? file.entries : file, (message) => {
        this.loadingText.textContent = message;
        this.updateLoadingStage(message);
        // Show skip button when fixing images
        if (message.startsWith('Fixing images')) {
          this.skipImagesBtn.classList.remove('hidden');
        } else {
          this.skipImagesBtn.classList.add('hidden');
        }
      }, () => this.skipImagesFix);
      this.currentDoc = doc;

      // Create player and wait for fonts to load
      this.loadingText.textContent = 'Loading fonts...';
      this.updateLoadingStage('Loading fonts...');
      // Stop the previous file's player; otherwise its loop and sound keep
      // running under the new one (two soundtracks at once).
      this.player?.destroy();
      this.player = new FLAPlayer(this.canvas);
      await this.player.setDocument(doc);
      this.player.onStateUpdate((state) => this.updateUI(state));

      this.loadingText.textContent = 'Preparing...';
      this.updateLoadingStage('Preparing...');

      // Update info panel
      const state = this.player.getState();
      const sceneInfo = state.totalScenes > 1
        ? `<span><span class="label">Scenes:</span> <span class="value">${state.totalScenes}</span></span>`
        : '';
      this.infoPanel.innerHTML = `
        <span><span class="label">File:</span> <span class="value">${file.name}</span></span>
        <span><span class="label">Size:</span> <span class="value">${doc.width}x${doc.height}</span></span>
        <span><span class="label">FPS:</span> <span class="value">${doc.frameRate}</span></span>
        <span><span class="label">Frames:</span> <span class="value">${state.globalTotalFrames}</span></span>
        ${sceneInfo}
        <span><span class="label">Symbols:</span> <span class="value">${doc.symbols.size}</span></span>
      `;

      // Show viewer
      this.loading.classList.remove('active');
      this.viewer.classList.add('active');

      // Keep the upload UI available as a compact floating widget, unless the
      // user dismissed it (they can reopen files from the transport bar).
      this.dropZone.classList.add('viewer-mode');
      if (this.dropZoneDismissed) {
        this.dropZone.classList.add('hidden');
      } else {
        this.dropZone.classList.remove('hidden');
      }

      // Check if we have audio and multiple frames
      const hasAudio = this.hasLoadedAudio(doc);
      const hasMultipleFrames = state.globalTotalFrames > 1;

      // Show/hide controls based on content
      if (hasMultipleFrames) {
        this.videoControls.classList.remove('hidden');
      } else {
        this.videoControls.classList.add('hidden');
      }

      if (hasAudio && hasMultipleFrames) {
        this.audioControls.classList.remove('hidden');
      } else {
        this.audioControls.classList.add('hidden');
      }

      // Show/hide scene controls based on whether there are multiple scenes
      if (state.totalScenes > 1) {
        this.sceneControls?.classList.remove('hidden');
        this.updateSceneInfo(state);
      } else {
        this.sceneControls?.classList.add('hidden');
      }

      // Export is always offered once a file is loaded: a single frame can
      // still be saved as PNG/SVG, and only MP4/WebM need WebCodecs. The
      // dialog disables the formats this document or browser can't do.
      this.currentFileName = file.name.replace(/\.(fla|xfl)$/i, '');
      this.library?.setDocument(doc, this.currentFileName);
      this.updateExportFormats(hasMultipleFrames);
      this.downloadBtn.classList.remove('hidden');

      // Reset follow camera state for new file
      this.followCameraCheckbox.checked = false;
      this.updateCameraInfo();
      if (this.runScriptsCheckbox) this.player.setScriptsEnabled(this.runScriptsCheckbox.checked);
      this.updateScriptInfo();

      // Update initial state
      this.updateUI(this.player.getState());

    } catch (error) {
      console.error('Failed to load FLA file:', error);
      alert('Failed to load FLA file: ' + (error as Error).message);
      this.loading.classList.remove('active');
      this.dropZone.classList.remove('hidden', 'viewer-mode');
      this.resetDropZonePosition();
      this.skipImagesBtn.classList.add('hidden');
    }
  }

  private togglePlay(): void {
    if (!this.player) return;

    const state = this.player.getState();
    if (state.playing) {
      this.player.pause();
    } else {
      this.player.play();
    }
  }

  // SVG icons for play/pause
  private playIcon = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
  private pauseIcon = '<svg viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>';

  private updateUI(state: PlayerState): void {
    // Update play button icon — only when it changes. updateUI runs every
    // frame; rewriting the SVG under the cursor between mousedown and mouseup
    // swallowed clicks on the icon (only the button's edges responded).
    const icon = state.playing ? this.pauseIcon : this.playIcon;
    if (this.playBtn.dataset.icon !== icon) {
      this.playBtn.innerHTML = icon;
      this.playBtn.dataset.icon = icon;
    }

    // Update frame info (timecode style)
    if (state.totalScenes > 1) {
      // Show scene-aware frame info
      this.frameInfo.innerHTML = `<span class="current">${state.globalFrame + 1}</span> / ${state.globalTotalFrames}`;
    } else {
      this.frameInfo.innerHTML = `<span class="current">${state.currentFrame + 1}</span> / ${state.totalFrames}`;
    }

    // Update timeline progress (use global progress for multi-scene)
    const progress = state.totalScenes > 1
      ? (state.globalTotalFrames > 1 ? (state.globalFrame / (state.globalTotalFrames - 1)) * 100 : 0)
      : (state.totalFrames > 1 ? (state.currentFrame / (state.totalFrames - 1)) * 100 : 0);
    this.timelineProgress.style.width = `${progress}%`;

    // Update scene info if multiple scenes
    if (state.totalScenes > 1) {
      this.updateSceneInfo(state);
    }

    // Refresh debug panel when frame changes
    if (this.debugMode && state.currentFrame !== this.lastDebugFrame) {
      this.lastDebugFrame = state.currentFrame;
      this.populateLayerList();
    }
  }

  private updateSceneInfo(state: PlayerState): void {
    if (this.sceneInfo) {
      this.sceneInfo.innerHTML = `<span class="scene-current">${state.currentScene + 1}</span>/<span class="scene-total">${state.totalScenes}</span> <span class="scene-name">${state.sceneName}</span>`;
    }
  }

  private showExportModal(): void {
    // Reset to options view
    this.exportOptions.style.display = 'block';
    this.exportProgress.style.display = 'none';
    this.exportHeader.textContent = 'Export';
    this.exportModal.classList.add('active');
  }

  /**
   * Enable only the export formats that work for the loaded document in this
   * browser. If the selected format is no longer available, select the first
   * one that is, so the Export button never starts an export that can't run.
   */
  private updateExportFormats(multipleFrames: boolean): void {
    const available = availableExportFormats(multipleFrames, detectExportCapabilities());
    const radios = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[name="export-format"]')
    );
    for (const radio of radios) {
      const enabled = available.has(radio.value as ExportFormat);
      radio.disabled = !enabled;
      radio.closest('.export-format-option')?.classList.toggle('unavailable', !enabled);
    }
    const checked = radios.find((r) => r.checked);
    if (!checked || checked.disabled) {
      const first = radios.find((r) => !r.disabled);
      if (first) first.checked = true;
    }
  }

  private hideExportModal(): void {
    this.exportModal.classList.remove('active');
  }

  private async startExport(): Promise<void> {
    if (!this.currentDoc) return;

    // Get selected format
    const formatRadio = document.querySelector('input[name="export-format"]:checked') as HTMLInputElement;
    const format = formatRadio?.value || 'mp4';

    // Pause playback during export
    this.player?.pause();

    // Switch to progress view
    this.exportOptions.style.display = 'none';
    this.exportProgress.style.display = 'block';
    this.exportCancelled = false;
    this.exportProgressFill.style.width = '0%';
    this.exportStatus.textContent = 'Preparing...';

    // Non-fatal degradations reported by the exporter (e.g. audio dropped
    // because the browser has no suitable AudioEncoder -- issue #46).
    const exportWarnings: string[] = [];
    const onExportWarning = (message: string) => {
      exportWarnings.push(message);
    };

    try {
      if (format === 'mp4') {
        this.exportHeader.textContent = 'Exporting Video';
        const blob = await exportVideo(
          this.currentDoc,
          (progress) => {
            const percent = (progress.currentFrame / progress.totalFrames) * 100;
            this.exportProgressFill.style.width = `${percent}%`;

            if (progress.stage === 'encoding') {
              this.exportStatus.textContent = `Encoding frame ${progress.currentFrame} / ${progress.totalFrames}`;
            } else if (progress.stage === 'encoding-audio') {
              this.exportStatus.textContent = 'Encoding audio...';
            } else {
              this.exportStatus.textContent = 'Finalizing video...';
            }
          },
          () => this.exportCancelled,
          onExportWarning
        );

        if (!this.exportCancelled) {
          downloadBlob(blob, `${this.currentFileName}.mp4`);
          if (exportWarnings.length > 0) {
            alert(exportWarnings.join('\n'));
          }
        }
      } else if (format === 'webm') {
        this.exportHeader.textContent = 'Exporting WebM Video';
        const blob = await exportWebM(
          this.currentDoc,
          (progress) => {
            const percent = (progress.currentFrame / progress.totalFrames) * 100;
            this.exportProgressFill.style.width = `${percent}%`;

            if (progress.stage === 'encoding') {
              this.exportStatus.textContent = `Encoding frame ${progress.currentFrame} / ${progress.totalFrames}`;
            } else if (progress.stage === 'encoding-audio') {
              this.exportStatus.textContent = 'Encoding audio...';
            } else {
              this.exportStatus.textContent = 'Finalizing video...';
            }
          },
          () => this.exportCancelled,
          onExportWarning
        );

        if (!this.exportCancelled) {
          downloadBlob(blob, `${this.currentFileName}.webm`);
          if (exportWarnings.length > 0) {
            alert(exportWarnings.join('\n'));
          }
        }
      } else if (format === 'png-sequence') {
        this.exportHeader.textContent = 'Exporting PNG Sequence';
        const blob = await exportPNGSequence(
          this.currentDoc,
          { framePrefix: `${this.currentFileName}_` },
          (progress) => {
            const percent = (progress.currentFrame / progress.totalFrames) * 100;
            this.exportProgressFill.style.width = `${percent}%`;

            if (progress.stage === 'rendering') {
              this.exportStatus.textContent = `Rendering frame ${progress.currentFrame} / ${progress.totalFrames}`;
            } else {
              this.exportStatus.textContent = 'Creating ZIP file...';
            }
          },
          () => this.exportCancelled
        );

        if (!this.exportCancelled) {
          downloadBlob(blob, `${this.currentFileName}_frames.zip`);
        }
      } else if (format === 'png-frame') {
        this.exportHeader.textContent = 'Exporting Frame';
        this.exportStatus.textContent = 'Rendering frame...';
        this.exportProgressFill.style.width = '50%';

        const currentFrame = this.player?.getState().currentFrame || 0;
        const blob = await exportSingleFrame(this.currentDoc, currentFrame);

        this.exportProgressFill.style.width = '100%';

        if (!this.exportCancelled) {
          const frameNum = String(currentFrame).padStart(5, '0');
          downloadBlob(blob, `${this.currentFileName}_frame_${frameNum}.png`);
        }
      } else if (format === 'svg') {
        this.exportHeader.textContent = 'Exporting SVG';
        this.exportStatus.textContent = 'Generating SVG...';
        this.exportProgressFill.style.width = '50%';

        const currentFrame = this.player?.getState().currentFrame || 0;
        const blob = await exportSVG(this.currentDoc, currentFrame);

        this.exportProgressFill.style.width = '100%';

        if (!this.exportCancelled) {
          const frameNum = String(currentFrame).padStart(5, '0');
          downloadBlob(blob, `${this.currentFileName}_frame_${frameNum}.svg`);
        }
      } else if (format === 'gif') {
        this.exportHeader.textContent = 'Exporting GIF';
        const blob = await exportGIF(
          this.currentDoc,
          {},
          (progress) => {
            const percent = (progress.currentFrame / progress.totalFrames) * 100;
            this.exportProgressFill.style.width = `${percent}%`;

            if (progress.stage === 'rendering') {
              this.exportStatus.textContent = `Rendering frame ${progress.currentFrame} / ${progress.totalFrames}`;
            } else if (progress.stage === 'encoding') {
              this.exportStatus.textContent = `Encoding frame ${progress.currentFrame} / ${progress.totalFrames}`;
            } else {
              this.exportStatus.textContent = 'Finalizing GIF...';
            }
          },
          () => this.exportCancelled
        );

        if (!this.exportCancelled) {
          downloadBlob(blob, `${this.currentFileName}.gif`);
        }
      } else if (format === 'sprite-sheet') {
        this.exportHeader.textContent = 'Exporting Sprite Sheet';
        const result = await exportSpriteSheet(
          this.currentDoc,
          { includeJson: true },
          (progress) => {
            const percent = (progress.currentFrame / progress.totalFrames) * 100;
            this.exportProgressFill.style.width = `${percent}%`;

            if (progress.stage === 'rendering') {
              this.exportStatus.textContent = `Rendering frame ${progress.currentFrame} / ${progress.totalFrames}`;
            } else {
              this.exportStatus.textContent = 'Compositing sprite sheet...';
            }
          },
          () => this.exportCancelled
        );

        if (!this.exportCancelled) {
          // Download both PNG and JSON
          downloadBlob(result.image, `${this.currentFileName}_spritesheet.png`);
          if (result.json) {
            const jsonBlob = new Blob([result.json], { type: 'application/json' });
            downloadBlob(jsonBlob, `${this.currentFileName}_spritesheet.json`);
          }
        }
      }
    } catch (error) {
      if ((error as Error).message !== 'Export cancelled') {
        console.error('Export failed:', error);
        alert('Export failed: ' + (error as Error).message);
      }
    } finally {
      this.hideExportModal();
    }
  }

  private cancelExport(): void {
    this.exportCancelled = true;
  }
}

// Initialize app when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  new FLAViewerApp();
  if (canUseServiceWorker()) setupServiceWorker(registerSW);
});
