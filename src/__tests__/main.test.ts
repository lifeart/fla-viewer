import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import JSZip from 'jszip';
import { FLAViewerApp } from '../main';
import { FLAPlayer } from '../player';
import indexHtml from '../../index.html?raw';
import { createLibraryFla } from './library-fixtures';

// Helper to create a minimal FLA zip file
async function createMinimalFlaZip(): Promise<File> {
  const domDocument = `<?xml version="1.0" encoding="UTF-8"?>
<DOMDocument width="550" height="400" frameRate="24" backgroundColor="#FFFFFF">
  <timelines>
    <DOMTimeline name="Scene 1">
      <layers>
        <DOMLayer name="Layer 1">
          <frames>
            <DOMFrame index="0" duration="5">
              <elements>
                <DOMShape>
                  <fills>
                    <FillStyle index="1">
                      <SolidColor color="#FF0000"/>
                    </FillStyle>
                  </fills>
                  <strokes></strokes>
                  <edges>
                    <Edge fillStyle0="1" edges="!0 0|100 0|100 100|0 100|0 0"/>
                  </edges>
                </DOMShape>
              </elements>
            </DOMFrame>
          </frames>
        </DOMLayer>
      </layers>
    </DOMTimeline>
  </timelines>
</DOMDocument>`;

  const zip = new JSZip();
  zip.file('DOMDocument.xml', domDocument);
  const blob = await zip.generateAsync({ type: 'blob' });
  return new File([blob], 'test.fla', { type: 'application/octet-stream' });
}

// Create DOM structure that FLAViewerApp expects
function createAppDOM(): HTMLElement {
  const container = document.createElement('div');
  container.id = 'app-container';

  container.innerHTML = `
    <label id="drop-zone" for="file-input">
      <input type="file" id="file-input" accept=".fla" />
      <button id="load-sample-btn">Load Sample</button>
    </label>
    <div id="loading">
      <div id="loading-stages">
        <div class="loading-stage" data-stage="extract">Extract</div>
        <div class="loading-stage" data-stage="symbols">Symbols</div>
        <div class="loading-stage" data-stage="images">Images</div>
        <div class="loading-stage" data-stage="audio">Audio</div>
        <div class="loading-stage" data-stage="timeline">Timeline</div>
      </div>
      <div class="loading-progress-bar">
        <div id="loading-progress-fill"></div>
      </div>
      <span id="loading-text">Loading...</span>
      <button id="skip-images-btn" class="hidden">Skip images fix</button>
    </div>
    <div id="viewer">
      <canvas id="stage" width="550" height="400"></canvas>
      <div id="info-panel"></div>
      <div id="video-controls">
        <button id="play-btn"></button>
        <button id="stop-btn"></button>
        <button id="prev-btn"></button>
        <button id="next-btn"></button>
        <button id="debug-btn"></button>
        <div id="timeline">
          <div id="timeline-progress"></div>
        </div>
        <span id="frame-info"></span>
      </div>
      <div id="audio-controls">
        <button id="mute-btn"></button>
        <input type="range" id="volume-slider" min="0" max="100" value="100" />
      </div>
      <button id="fullscreen-btn"></button>
      <button id="download-btn"></button>
      <div id="debug-panel">
        <div id="layer-list"></div>
        <select id="layer-order-select">
          <option value="forward">Forward</option>
          <option value="reverse">Reverse</option>
        </select>
        <select id="nested-order-select">
          <option value="forward">Forward</option>
          <option value="reverse">Reverse</option>
        </select>
        <select id="element-order-select">
          <option value="forward">Forward</option>
          <option value="reverse">Reverse</option>
        </select>
        <input type="checkbox" id="follow-camera-checkbox" />
        <input type="checkbox" id="edge-debug-checkbox" />
        <input type="checkbox" id="implicit-moveto-checkbox" />
        <input type="checkbox" id="edge-splitting-checkbox" />
        <span id="camera-layer-info"></span>
      </div>
      <div id="export-modal">
        <div id="export-header">Export</div>
        <div id="export-options">
          <input type="radio" name="export-format" value="mp4" checked />
          <input type="radio" name="export-format" value="webm" />
          <input type="radio" name="export-format" value="png-sequence" />
          <input type="radio" name="export-format" value="png-frame" />
          <input type="radio" name="export-format" value="svg" />
          <input type="radio" name="export-format" value="gif" />
          <input type="radio" name="export-format" value="sprite-sheet" />
          <button id="export-start-btn"></button>
          <button id="export-close-btn"></button>
        </div>
        <div id="export-progress" style="display: none;">
          <div id="export-progress-fill"></div>
          <span id="export-status"></span>
          <button id="export-cancel-btn"></button>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(container);
  return container;
}

describe('main.ts', () => {
  describe('DOM structure requirements', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
    });

    afterEach(() => {
      container.remove();
    });

    it('should have drop-zone element', () => {
      const dropZone = document.getElementById('drop-zone');
      expect(dropZone).not.toBeNull();
    });

    it('should have file-input element', () => {
      const fileInput = document.getElementById('file-input') as HTMLInputElement;
      expect(fileInput).not.toBeNull();
      expect(fileInput.type).toBe('file');
    });

    it('should have canvas element', () => {
      const canvas = document.getElementById('stage') as HTMLCanvasElement;
      expect(canvas).not.toBeNull();
      expect(canvas.tagName.toLowerCase()).toBe('canvas');
    });

    it('should have player control buttons', () => {
      expect(document.getElementById('play-btn')).not.toBeNull();
      expect(document.getElementById('stop-btn')).not.toBeNull();
      expect(document.getElementById('prev-btn')).not.toBeNull();
      expect(document.getElementById('next-btn')).not.toBeNull();
      expect(document.getElementById('debug-btn')).not.toBeNull();
    });

    it('should have audio controls', () => {
      expect(document.getElementById('mute-btn')).not.toBeNull();
      expect(document.getElementById('volume-slider')).not.toBeNull();
    });

    it('should have timeline elements', () => {
      expect(document.getElementById('timeline')).not.toBeNull();
      expect(document.getElementById('timeline-progress')).not.toBeNull();
      expect(document.getElementById('frame-info')).not.toBeNull();
    });

    it('should have debug panel elements', () => {
      expect(document.getElementById('debug-panel')).not.toBeNull();
      expect(document.getElementById('layer-list')).not.toBeNull();
      expect(document.getElementById('layer-order-select')).not.toBeNull();
      expect(document.getElementById('nested-order-select')).not.toBeNull();
      expect(document.getElementById('element-order-select')).not.toBeNull();
      expect(document.getElementById('follow-camera-checkbox')).not.toBeNull();
      expect(document.getElementById('camera-layer-info')).not.toBeNull();
    });

    it('should have export modal elements', () => {
      expect(document.getElementById('export-modal')).not.toBeNull();
      expect(document.getElementById('export-progress-fill')).not.toBeNull();
      expect(document.getElementById('export-status')).not.toBeNull();
      expect(document.getElementById('export-cancel-btn')).not.toBeNull();
    });
  });

  describe('FLA file handling', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
    });

    afterEach(() => {
      container.remove();
    });

    it('should create valid FLA test file', async () => {
      const flaFile = await createMinimalFlaZip();
      expect(flaFile).toBeInstanceOf(File);
      expect(flaFile.name).toBe('test.fla');
      expect(flaFile.size).toBeGreaterThan(0);
    });

    it('should extract DOMDocument.xml from FLA zip', async () => {
      const flaFile = await createMinimalFlaZip();
      const zip = await JSZip.loadAsync(flaFile);
      const domDoc = zip.file('DOMDocument.xml');
      expect(domDoc).not.toBeNull();

      const content = await domDoc!.async('text');
      expect(content).toContain('DOMDocument');
      expect(content).toContain('width="550"');
      expect(content).toContain('height="400"');
    });
  });

  describe('drag and drop events', () => {
    let container: HTMLElement;
    let dropZone: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
      dropZone = document.getElementById('drop-zone')!;
    });

    afterEach(() => {
      container.remove();
    });

    it('should handle dragover event', () => {
      const dragEvent = new DragEvent('dragover', {
        bubbles: true,
        cancelable: true,
      });

      // Prevent default should be called - we can verify it doesn't throw
      expect(() => dropZone.dispatchEvent(dragEvent)).not.toThrow();
    });

    it('should handle dragleave event', () => {
      const dragEvent = new DragEvent('dragleave', {
        bubbles: true,
      });

      expect(() => dropZone.dispatchEvent(dragEvent)).not.toThrow();
    });

    it('should handle drop event', async () => {
      const flaFile = await createMinimalFlaZip();

      // Create a mock DataTransfer
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(flaFile);

      const dropEvent = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      });

      expect(() => dropZone.dispatchEvent(dropEvent)).not.toThrow();
    });
  });

  describe('file input events', () => {
    let container: HTMLElement;
    let fileInput: HTMLInputElement;

    beforeEach(() => {
      container = createAppDOM();
      fileInput = document.getElementById('file-input') as HTMLInputElement;
    });

    afterEach(() => {
      container.remove();
    });

    it('should accept .fla files', () => {
      expect(fileInput.accept).toBe('.fla');
    });

    it('should trigger change event', async () => {
      const flaFile = await createMinimalFlaZip();

      // Create a FileList-like object
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(flaFile);

      fileInput.files = dataTransfer.files;

      const changeEvent = new Event('change', { bubbles: true });
      expect(() => fileInput.dispatchEvent(changeEvent)).not.toThrow();
    });
  });

  describe('keyboard controls', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
    });

    afterEach(() => {
      container.remove();
    });

    it('should handle space key', () => {
      const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true });
      expect(() => document.dispatchEvent(event)).not.toThrow();
    });

    it('should handle arrow keys', () => {
      const leftEvent = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true });
      const rightEvent = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true });

      expect(() => document.dispatchEvent(leftEvent)).not.toThrow();
      expect(() => document.dispatchEvent(rightEvent)).not.toThrow();
    });

    it('should handle home/end keys', () => {
      const homeEvent = new KeyboardEvent('keydown', { key: 'Home', bubbles: true });
      const endEvent = new KeyboardEvent('keydown', { key: 'End', bubbles: true });

      expect(() => document.dispatchEvent(homeEvent)).not.toThrow();
      expect(() => document.dispatchEvent(endEvent)).not.toThrow();
    });

    it('should handle shortcut keys', () => {
      const debugEvent = new KeyboardEvent('keydown', { key: 'd', bubbles: true });
      const muteEvent = new KeyboardEvent('keydown', { key: 'm', bubbles: true });
      const fullscreenEvent = new KeyboardEvent('keydown', { key: 'f', bubbles: true });

      expect(() => document.dispatchEvent(debugEvent)).not.toThrow();
      expect(() => document.dispatchEvent(muteEvent)).not.toThrow();
      expect(() => document.dispatchEvent(fullscreenEvent)).not.toThrow();
    });
  });

  describe('timeline scrubbing', () => {
    let container: HTMLElement;
    let timeline: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
      timeline = document.getElementById('timeline')!;
    });

    afterEach(() => {
      container.remove();
    });

    it('should handle click event', () => {
      const clickEvent = new MouseEvent('click', {
        bubbles: true,
        clientX: 100,
        clientY: 50,
      });

      expect(() => timeline.dispatchEvent(clickEvent)).not.toThrow();
    });
  });

  describe('select dropdowns', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
    });

    afterEach(() => {
      container.remove();
    });

    it('should have layer order options', () => {
      const select = document.getElementById('layer-order-select') as HTMLSelectElement;
      expect(select.options.length).toBe(2);
      expect(select.options[0].value).toBe('forward');
      expect(select.options[1].value).toBe('reverse');
    });

    it('should handle layer order change', () => {
      const select = document.getElementById('layer-order-select') as HTMLSelectElement;
      select.value = 'reverse';

      const changeEvent = new Event('change', { bubbles: true });
      expect(() => select.dispatchEvent(changeEvent)).not.toThrow();
    });

    it('should handle nested order change', () => {
      const select = document.getElementById('nested-order-select') as HTMLSelectElement;
      select.value = 'reverse';

      const changeEvent = new Event('change', { bubbles: true });
      expect(() => select.dispatchEvent(changeEvent)).not.toThrow();
    });

    it('should handle element order change', () => {
      const select = document.getElementById('element-order-select') as HTMLSelectElement;
      select.value = 'reverse';

      const changeEvent = new Event('change', { bubbles: true });
      expect(() => select.dispatchEvent(changeEvent)).not.toThrow();
    });
  });

  describe('checkbox toggle', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
    });

    afterEach(() => {
      container.remove();
    });

    it('should toggle follow camera checkbox', () => {
      const checkbox = document.getElementById('follow-camera-checkbox') as HTMLInputElement;
      expect(checkbox.type).toBe('checkbox');

      checkbox.checked = true;
      const changeEvent = new Event('change', { bubbles: true });
      expect(() => checkbox.dispatchEvent(changeEvent)).not.toThrow();

      checkbox.checked = false;
      expect(() => checkbox.dispatchEvent(changeEvent)).not.toThrow();
    });
  });

  describe('volume slider', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
    });

    afterEach(() => {
      container.remove();
    });

    it('should have correct range attributes', () => {
      const slider = document.getElementById('volume-slider') as HTMLInputElement;
      expect(slider.type).toBe('range');
      expect(slider.min).toBe('0');
      expect(slider.max).toBe('100');
      expect(slider.value).toBe('100');
    });

    it('should handle input event', () => {
      const slider = document.getElementById('volume-slider') as HTMLInputElement;
      slider.value = '50';

      const inputEvent = new Event('input', { bubbles: true });
      expect(() => slider.dispatchEvent(inputEvent)).not.toThrow();
    });
  });

  describe('button clicks', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
    });

    afterEach(() => {
      container.remove();
    });

    it('should handle play button click', () => {
      const btn = document.getElementById('play-btn')!;
      expect(() => btn.click()).not.toThrow();
    });

    it('should handle stop button click', () => {
      const btn = document.getElementById('stop-btn')!;
      expect(() => btn.click()).not.toThrow();
    });

    it('should handle prev button click', () => {
      const btn = document.getElementById('prev-btn')!;
      expect(() => btn.click()).not.toThrow();
    });

    it('should handle next button click', () => {
      const btn = document.getElementById('next-btn')!;
      expect(() => btn.click()).not.toThrow();
    });

    it('should handle debug button click', () => {
      const btn = document.getElementById('debug-btn')!;
      expect(() => btn.click()).not.toThrow();
    });

    it('should handle mute button click', () => {
      const btn = document.getElementById('mute-btn')!;
      expect(() => btn.click()).not.toThrow();
    });

    it('should handle fullscreen button click', () => {
      const btn = document.getElementById('fullscreen-btn')!;
      expect(() => btn.click()).not.toThrow();
    });

    it('should handle download button click', () => {
      const btn = document.getElementById('download-btn')!;
      expect(() => btn.click()).not.toThrow();
    });

    it('should handle export cancel button click', () => {
      const btn = document.getElementById('export-cancel-btn')!;
      expect(() => btn.click()).not.toThrow();
    });
  });

  describe('window events', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
    });

    afterEach(() => {
      container.remove();
    });

    it('should handle resize event', () => {
      const resizeEvent = new Event('resize');
      expect(() => window.dispatchEvent(resizeEvent)).not.toThrow();
    });

    it('should handle fullscreenchange event', () => {
      const fullscreenEvent = new Event('fullscreenchange');
      expect(() => document.dispatchEvent(fullscreenEvent)).not.toThrow();
    });
  });

  describe('CSS class manipulation', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
    });

    afterEach(() => {
      container.remove();
    });

    it('should allow adding hidden class', () => {
      const dropZone = document.getElementById('drop-zone')!;
      dropZone.classList.add('hidden');
      expect(dropZone.classList.contains('hidden')).toBe(true);
    });

    it('should allow adding active class', () => {
      const viewer = document.getElementById('viewer')!;
      viewer.classList.add('active');
      expect(viewer.classList.contains('active')).toBe(true);
    });

    it('should allow adding dragover class', () => {
      const dropZone = document.getElementById('drop-zone')!;
      dropZone.classList.add('dragover');
      expect(dropZone.classList.contains('dragover')).toBe(true);
    });

    it('should allow adding muted class', () => {
      const muteBtn = document.getElementById('mute-btn')!;
      muteBtn.classList.add('muted');
      expect(muteBtn.classList.contains('muted')).toBe(true);
    });
  });

  describe('innerHTML updates', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
    });

    afterEach(() => {
      container.remove();
    });

    it('should update info panel HTML', () => {
      const infoPanel = document.getElementById('info-panel')!;
      infoPanel.innerHTML = '<span>Test Info</span>';
      expect(infoPanel.innerHTML).toBe('<span>Test Info</span>');
    });

    it('should update frame info HTML', () => {
      const frameInfo = document.getElementById('frame-info')!;
      frameInfo.innerHTML = '<span class="current">1</span> / 100';
      expect(frameInfo.textContent).toContain('1');
      expect(frameInfo.textContent).toContain('100');
    });

    it('should update button innerHTML with SVG', () => {
      const playBtn = document.getElementById('play-btn')!;
      playBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
      expect(playBtn.querySelector('svg')).not.toBeNull();
    });
  });

  describe('style manipulation', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
    });

    afterEach(() => {
      container.remove();
    });

    it('should update timeline progress width', () => {
      const progress = document.getElementById('timeline-progress')!;
      progress.style.width = '50%';
      expect(progress.style.width).toBe('50%');
    });

    it('should update export progress width', () => {
      const progress = document.getElementById('export-progress-fill')!;
      progress.style.width = '75%';
      expect(progress.style.width).toBe('75%');
    });
  });

  describe('getBoundingClientRect', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
    });

    afterEach(() => {
      container.remove();
    });

    it('should return rect for timeline', () => {
      const timeline = document.getElementById('timeline')!;
      const rect = timeline.getBoundingClientRect();
      expect(rect).toHaveProperty('left');
      expect(rect).toHaveProperty('width');
    });
  });

  describe('FLAViewerApp class', () => {
    let container: HTMLElement;
    let app: FLAViewerApp;

    beforeEach(() => {
      container = createAppDOM();
      app = new FLAViewerApp();
    });

    afterEach(() => {
      container.remove();
    });

    it('should create app instance', () => {
      expect(app).toBeInstanceOf(FLAViewerApp);
    });

    it('opens the file picker via native label activation', () => {
      const dropZone = document.getElementById('drop-zone') as HTMLLabelElement;
      const fileInput = document.getElementById('file-input') as HTMLInputElement;

      expect(dropZone.tagName).toBe('LABEL');
      expect(dropZone.htmlFor).toBe('file-input');
      expect(Array.from(fileInput.labels ?? [])).toContain(dropZone);

      // Label activation forwards the click to the input (cancel it so no
      // real file picker opens during the test)
      let inputClicks = 0;
      fileInput.addEventListener('click', (e) => {
        inputClicks++;
        e.preventDefault();
      });
      dropZone.click();
      expect(inputClicks).toBe(1);
    });

    it('should add dragover class on dragover', () => {
      const dropZone = document.getElementById('drop-zone')!;

      const dragoverEvent = new DragEvent('dragover', {
        bubbles: true,
        cancelable: true,
      });

      dropZone.dispatchEvent(dragoverEvent);
      expect(dropZone.classList.contains('dragover')).toBe(true);
    });

    it('should remove dragover class on dragleave', () => {
      const dropZone = document.getElementById('drop-zone')!;
      dropZone.classList.add('dragover');

      const dragleaveEvent = new DragEvent('dragleave', { bubbles: true });
      dropZone.dispatchEvent(dragleaveEvent);

      expect(dropZone.classList.contains('dragover')).toBe(false);
    });

    it('should handle file input change', async () => {
      const fileInput = document.getElementById('file-input') as HTMLInputElement;
      const flaFile = await createMinimalFlaZip();

      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(flaFile);
      fileInput.files = dataTransfer.files;

      const changeEvent = new Event('change', { bubbles: true });
      fileInput.dispatchEvent(changeEvent);

      // Wait for async operations
      await new Promise(resolve => setTimeout(resolve, 100));
    });

    it('should handle volume slider input', () => {
      const volumeSlider = document.getElementById('volume-slider') as HTMLInputElement;
      volumeSlider.value = '50';

      const inputEvent = new Event('input', { bubbles: true });
      volumeSlider.dispatchEvent(inputEvent);

      // Should not throw
    });

    it('should handle layer order select change', () => {
      const select = document.getElementById('layer-order-select') as HTMLSelectElement;
      select.value = 'reverse';

      const changeEvent = new Event('change', { bubbles: true });
      select.dispatchEvent(changeEvent);

      // Should not throw
    });

    it('should handle nested order select change', () => {
      const select = document.getElementById('nested-order-select') as HTMLSelectElement;
      select.value = 'reverse';

      const changeEvent = new Event('change', { bubbles: true });
      select.dispatchEvent(changeEvent);
    });

    it('should handle element order select change', () => {
      const select = document.getElementById('element-order-select') as HTMLSelectElement;
      select.value = 'reverse';

      const changeEvent = new Event('change', { bubbles: true });
      select.dispatchEvent(changeEvent);
    });

    it('should handle follow camera checkbox change', () => {
      const checkbox = document.getElementById('follow-camera-checkbox') as HTMLInputElement;
      checkbox.checked = true;

      const changeEvent = new Event('change', { bubbles: true });
      checkbox.dispatchEvent(changeEvent);
    });

    it('should handle edge debug checkbox change', () => {
      const checkbox = document.getElementById('edge-debug-checkbox') as HTMLInputElement;
      expect(checkbox.checked).toBe(false); // Should be disabled by default

      checkbox.checked = true;
      const changeEvent = new Event('change', { bubbles: true });
      checkbox.dispatchEvent(changeEvent);

      // Verify it can be toggled back off
      checkbox.checked = false;
      checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    });

    it('should handle timeline click', () => {
      const timeline = document.getElementById('timeline')!;

      const clickEvent = new MouseEvent('click', {
        bubbles: true,
        clientX: 50,
        clientY: 10,
      });

      timeline.dispatchEvent(clickEvent);
    });

    it('should handle window resize', () => {
      const resizeEvent = new Event('resize');
      window.dispatchEvent(resizeEvent);

      // Wait for debounce
      return new Promise(resolve => setTimeout(resolve, 150));
    });

    it('should handle keyboard events', () => {
      // Space
      document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));

      // Arrow keys
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));

      // Home/End
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));

      // Shortcuts (excluding 'f' which triggers fullscreen on disconnected element)
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'D', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'M', bubbles: true }));
      // Note: 'f'/'F' keys are tested separately in fullscreen tests
    });

    it('should handle export cancel button', () => {
      const cancelBtn = document.getElementById('export-cancel-btn')!;
      cancelBtn.click();
    });

    it('should handle mute button toggle', () => {
      const muteBtn = document.getElementById('mute-btn')!;
      const volumeSlider = document.getElementById('volume-slider') as HTMLInputElement;

      // Click mute
      muteBtn.click();
      expect(muteBtn.classList.contains('muted')).toBe(true);
      expect(volumeSlider.value).toBe('0');

      // Click unmute
      muteBtn.click();
      expect(muteBtn.classList.contains('muted')).toBe(false);
    });
  });

  describe('FLAViewerApp with loaded file', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
      new FLAViewerApp();
    });

    afterEach(() => {
      container.remove();
    });

    it('should load and display FLA file', async () => {
      const flaFile = await createMinimalFlaZip();
      const dropZone = document.getElementById('drop-zone')!;

      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(flaFile);

      const dropEvent = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      });

      dropZone.dispatchEvent(dropEvent);

      // Wait for file to be processed
      await new Promise(resolve => setTimeout(resolve, 500));

      // Viewer should be active
      const viewer = document.getElementById('viewer')!;
      expect(viewer.classList.contains('active')).toBe(true);
    });

    it('should show loading state while parsing', async () => {
      const flaFile = await createMinimalFlaZip();

      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(flaFile);

      const fileInput = document.getElementById('file-input') as HTMLInputElement;
      fileInput.files = dataTransfer.files;
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));

      // Loading should become active briefly
      await new Promise(resolve => setTimeout(resolve, 50));

      // Wait for completion
      await new Promise(resolve => setTimeout(resolve, 500));
    });

    it('should display file info after loading', async () => {
      const flaFile = await createMinimalFlaZip();
      const dropZone = document.getElementById('drop-zone')!;

      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(flaFile);

      const dropEvent = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      });

      dropZone.dispatchEvent(dropEvent);

      // Wait for file to be processed
      await new Promise(resolve => setTimeout(resolve, 500));

      // Info panel should have content
      const infoPanel = document.getElementById('info-panel')!;
      expect(infoPanel.innerHTML).toContain('550');
      expect(infoPanel.innerHTML).toContain('400');
    });

    it('should enable playback controls after loading', async () => {
      const flaFile = await createMinimalFlaZip();
      const dropZone = document.getElementById('drop-zone')!;

      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(flaFile);

      const dropEvent = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      });

      dropZone.dispatchEvent(dropEvent);

      // Wait for file to be processed
      await new Promise(resolve => setTimeout(resolve, 500));

      // Play button should work
      const playBtn = document.getElementById('play-btn')!;
      playBtn.click();

      // Stop button should work
      const stopBtn = document.getElementById('stop-btn')!;
      stopBtn.click();
    });

    it('should handle debug toggle after loading', async () => {
      const flaFile = await createMinimalFlaZip();
      const dropZone = document.getElementById('drop-zone')!;

      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(flaFile);

      const dropEvent = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      });

      dropZone.dispatchEvent(dropEvent);

      // Wait for file to be processed
      await new Promise(resolve => setTimeout(resolve, 500));

      // Toggle debug mode
      const debugBtn = document.getElementById('debug-btn')!;
      debugBtn.click();

      expect(debugBtn.classList.contains('active')).toBe(true);

      // Debug panel should be active
      const debugPanel = document.getElementById('debug-panel')!;
      expect(debugPanel.classList.contains('active')).toBe(true);

      // Layer list should have content
      const layerList = document.getElementById('layer-list')!;
      expect(layerList.children.length).toBeGreaterThan(0);

      // Toggle off
      debugBtn.click();
      expect(debugBtn.classList.contains('active')).toBe(false);
    });

    it('should update frame navigation after loading', async () => {
      const flaFile = await createMinimalFlaZip();
      const dropZone = document.getElementById('drop-zone')!;

      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(flaFile);

      const dropEvent = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      });

      dropZone.dispatchEvent(dropEvent);

      // Wait for file to be processed
      await new Promise(resolve => setTimeout(resolve, 500));

      // Next frame
      const nextBtn = document.getElementById('next-btn')!;
      nextBtn.click();

      // Prev frame
      const prevBtn = document.getElementById('prev-btn')!;
      prevBtn.click();
    });
  });

  describe('player controls (play icon, reload, scrubbing, view reset, mobile panel)', () => {
    let container: HTMLElement;

    async function dropFile(): Promise<void> {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(await createMinimalFlaZip());
      document.getElementById('drop-zone')!.dispatchEvent(
        new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }),
      );
      await new Promise(resolve => setTimeout(resolve, 500));
    }

    beforeEach(() => {
      container = createAppDOM();
      container.insertAdjacentHTML('beforeend', `
        <div id="mobile-controls" class="mobile-controls">
          <button id="mobile-controls-toggle" aria-expanded="true"></button>
          <div class="mobile-controls-group"></div>
        </div>`);
      try {
        localStorage.removeItem('mobileControlsCollapsed');
      } catch {
        // Storage unavailable: the toggle still works for the session.
      }
    });

    afterEach(() => {
      vi.restoreAllMocks();
      container.remove();
    });

    it('keeps the same play-button icon node while the play state is unchanged', async () => {
      const app = new FLAViewerApp();
      await dropFile();
      const playBtn = document.getElementById('play-btn')!;
      const player = (app as unknown as { player: FLAPlayer }).player;

      player.play();
      await new Promise(resolve => setTimeout(resolve, 50));
      const icon = playBtn.firstElementChild;
      expect(icon).not.toBeNull();
      // Several frames render meanwhile; rewriting the icon each frame
      // swallowed clicks that landed on it.
      await new Promise(resolve => setTimeout(resolve, 150));
      expect(playBtn.firstElementChild).toBe(icon);

      player.pause();
      expect(playBtn.firstElementChild).not.toBe(icon);
    });

    it('destroys the previous player when another file loads', async () => {
      const destroy = vi.spyOn(FLAPlayer.prototype, 'destroy');
      new FLAViewerApp();
      await dropFile();
      expect(destroy).not.toHaveBeenCalled();
      await dropFile();
      expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('resets zoom/pan on canvas double-click', async () => {
      const resetView = vi.spyOn(FLAPlayer.prototype, 'resetView');
      new FLAViewerApp();
      await dropFile();
      document.getElementById('stage')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      expect(resetView).toHaveBeenCalledTimes(1);
    });

    it('scrubs the timeline by dragging and resumes playback on release', async () => {
      const app = new FLAViewerApp();
      await dropFile();
      const player = (app as unknown as { player: FLAPlayer }).player;
      const timeline = document.getElementById('timeline')!;
      timeline.style.width = '400px';
      timeline.style.height = '4px';
      // Synthetic pointers have no capture target in Chromium; emulate capture.
      let captured = false;
      timeline.setPointerCapture = () => { captured = true; };
      timeline.releasePointerCapture = () => { captured = false; };
      timeline.hasPointerCapture = () => captured;
      const rect = timeline.getBoundingClientRect();
      const at = (fraction: number) => rect.left + rect.width * fraction;
      const pointer = (type: string, fraction: number) =>
        timeline.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: at(fraction) }));

      player.play();
      pointer('pointerdown', 0);
      expect(player.getState().playing).toBe(false); // paused while dragging
      pointer('pointermove', 1);
      expect(player.getState().currentFrame).toBe(4); // last of 5 frames
      pointer('pointermove', 0.5);
      expect(player.getState().currentFrame).toBe(2);
      pointer('pointerup', 0.5);
      expect(player.getState().playing).toBe(true);
      player.pause();

      // A move without a press does not seek.
      pointer('pointermove', 1);
      expect(player.getState().currentFrame).toBe(2);
    });

    it('collapses the mobile zoom/pan panel and remembers it', () => {
      new FLAViewerApp();
      const panel = document.getElementById('mobile-controls')!;
      const toggle = document.getElementById('mobile-controls-toggle')!;
      expect(panel.classList.contains('collapsed')).toBe(false);

      toggle.click();
      expect(panel.classList.contains('collapsed')).toBe(true);
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(localStorage.getItem('mobileControlsCollapsed')).toBe('1');

      // A fresh app starts collapsed.
      container.remove();
      container = createAppDOM();
      container.insertAdjacentHTML('beforeend', `
        <div id="mobile-controls" class="mobile-controls">
          <button id="mobile-controls-toggle" aria-expanded="true"></button>
        </div>`);
      new FLAViewerApp();
      expect(document.getElementById('mobile-controls')!.classList.contains('collapsed')).toBe(true);
      localStorage.removeItem('mobileControlsCollapsed');
    });
  });

  describe('FLAViewerApp error handling', () => {
    let container: HTMLElement;
    let originalAlert: typeof window.alert;

    beforeEach(() => {
      container = createAppDOM();
      new FLAViewerApp();
      originalAlert = window.alert;
      window.alert = vi.fn();
    });

    afterEach(() => {
      container.remove();
      window.alert = originalAlert;
    });

    it('should reject non-FLA files', async () => {
      const txtFile = new File(['test content'], 'test.txt', { type: 'text/plain' });
      const dropZone = document.getElementById('drop-zone')!;

      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(txtFile);

      const dropEvent = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      });

      dropZone.dispatchEvent(dropEvent);

      // Wait a bit
      await new Promise(resolve => setTimeout(resolve, 100));

      // Alert should have been called with file info
      expect(window.alert).toHaveBeenCalledWith(
        'Please select a valid FLA file.\nReceived: "test.txt" (text/plain)'
      );
    });

    it('should handle invalid FLA file', async () => {
      // Create an invalid FLA (zip without DOMDocument.xml)
      const zip = new JSZip();
      zip.file('invalid.txt', 'not a valid fla');
      const blob = await zip.generateAsync({ type: 'blob' });
      const invalidFla = new File([blob], 'invalid.fla', { type: 'application/octet-stream' });

      const dropZone = document.getElementById('drop-zone')!;

      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(invalidFla);

      const dropEvent = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      });

      dropZone.dispatchEvent(dropEvent);

      // Wait for error
      await new Promise(resolve => setTimeout(resolve, 500));

      // Alert should have been called with error message
      expect(window.alert).toHaveBeenCalled();
    });
  });

  describe('volume slider muting', () => {
    let container: HTMLElement;

    beforeEach(async () => {
      container = createAppDOM();
      new FLAViewerApp();

      // Load a file to enable player
      const flaFile = await createMinimalFlaZip();
      const dropZone = document.getElementById('drop-zone')!;
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(flaFile);
      const dropEvent = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      });
      dropZone.dispatchEvent(dropEvent);
      await new Promise(resolve => setTimeout(resolve, 500));
    });

    afterEach(() => {
      container.remove();
    });

    it('should mute when volume slider set to 0', async () => {
      const muteBtn = document.getElementById('mute-btn')!;
      const volumeSlider = document.getElementById('volume-slider') as HTMLInputElement;

      // Set volume to 0
      volumeSlider.value = '0';
      volumeSlider.dispatchEvent(new Event('input', { bubbles: true }));

      expect(muteBtn.classList.contains('muted')).toBe(true);
    });

    it('should unmute when volume slider set above 0', async () => {
      const muteBtn = document.getElementById('mute-btn')!;
      const volumeSlider = document.getElementById('volume-slider') as HTMLInputElement;

      // First mute
      volumeSlider.value = '0';
      volumeSlider.dispatchEvent(new Event('input', { bubbles: true }));
      expect(muteBtn.classList.contains('muted')).toBe(true);

      // Then unmute by setting volume
      volumeSlider.value = '50';
      volumeSlider.dispatchEvent(new Event('input', { bubbles: true }));
      expect(muteBtn.classList.contains('muted')).toBe(false);
    });
  });

  describe('fullscreen functionality', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
      new FLAViewerApp();
    });

    afterEach(() => {
      container.remove();
    });

    it('should update fullscreen button on fullscreenchange event', async () => {
      const fullscreenBtn = document.getElementById('fullscreen-btn')!;

      // Dispatch fullscreenchange event
      document.dispatchEvent(new Event('fullscreenchange'));

      // Button should still have SVG content
      expect(fullscreenBtn.querySelector('svg')).not.toBeNull();
    });

    it('should handle F key for fullscreen', async () => {
      // Note: Fullscreen API requires user gesture and connected element
      // This test verifies the key handler is wired up without actually
      // entering fullscreen mode which isn't possible in headless tests
      const flaFile = await createMinimalFlaZip();
      const dropZone = document.getElementById('drop-zone')!;
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(flaFile);
      const dropEvent = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      });
      dropZone.dispatchEvent(dropEvent);
      await new Promise(resolve => setTimeout(resolve, 500));

      // Fullscreen button exists
      const fullscreenBtn = document.getElementById('fullscreen-btn');
      expect(fullscreenBtn).not.toBeNull();

      // Dispatch F key event to trigger fullscreen toggle code path
      // The actual fullscreen won't activate without user gesture but the code runs
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }));
    });
  });

  describe('layer visibility', () => {
    let container: HTMLElement;

    beforeEach(async () => {
      container = createAppDOM();
      new FLAViewerApp();

      const flaFile = await createMinimalFlaZip();
      const dropZone = document.getElementById('drop-zone')!;
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(flaFile);
      const dropEvent = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      });
      dropZone.dispatchEvent(dropEvent);
      await new Promise(resolve => setTimeout(resolve, 500));

      // Open debug panel
      const debugBtn = document.getElementById('debug-btn')!;
      debugBtn.click();
    });

    afterEach(() => {
      container.remove();
    });

    it('should toggle layer visibility', async () => {
      const layerList = document.getElementById('layer-list')!;
      const layerItems = layerList.querySelectorAll('.layer-item');
      expect(layerItems.length).toBeGreaterThan(0);

      const checkbox = layerItems[0]?.querySelector('input[type="checkbox"]') as HTMLInputElement;
      if (checkbox && !checkbox.disabled) {
        checkbox.checked = false;
        checkbox.dispatchEvent(new Event('change', { bubbles: true }));

        checkbox.checked = true;
        checkbox.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });

    it('should handle layer order change', async () => {
      const layerOrderSelect = document.getElementById('layer-order-select') as HTMLSelectElement;
      layerOrderSelect.value = 'reverse';
      layerOrderSelect.dispatchEvent(new Event('change', { bubbles: true }));

      // Check layer list was updated
      const layerList = document.getElementById('layer-list')!;
      expect(layerList.children.length).toBeGreaterThan(0);
    });
  });

  describe('export functionality', () => {
    let container: HTMLElement;

    beforeEach(async () => {
      container = createAppDOM();
      new FLAViewerApp();

      const flaFile = await createMinimalFlaZip();
      const dropZone = document.getElementById('drop-zone')!;
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(flaFile);
      const dropEvent = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      });
      dropZone.dispatchEvent(dropEvent);
      await new Promise(resolve => setTimeout(resolve, 500));
    });

    afterEach(() => {
      container.remove();
    });

    it('should show export modal when download button clicked', async () => {
      const downloadBtn = document.getElementById('download-btn')!;

      // Click download - will start export
      downloadBtn.click();

      // Modal should be active briefly
      await new Promise(resolve => setTimeout(resolve, 100));
      // Note: Export may complete quickly with simple animation
    });

    it('should cancel export when cancel button clicked', async () => {
      const downloadBtn = document.getElementById('download-btn')!;
      const closeBtn = document.getElementById('export-close-btn')!;

      // Show export modal
      downloadBtn.click();

      // Modal should be active
      const exportModal = document.getElementById('export-modal')!;
      expect(exportModal.classList.contains('active')).toBe(true);

      // Close modal without starting export
      closeBtn.click();

      // Wait for cleanup
      await new Promise(resolve => setTimeout(resolve, 200));

      // Modal should be hidden
      expect(exportModal.classList.contains('active')).toBe(false);
    });
  });

  describe('resize debouncing', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
      new FLAViewerApp();
    });

    afterEach(() => {
      container.remove();
    });

    it('should debounce multiple resize events', async () => {
      // Trigger multiple resize events rapidly
      window.dispatchEvent(new Event('resize'));
      window.dispatchEvent(new Event('resize'));
      window.dispatchEvent(new Event('resize'));

      // Wait for debounce timeout
      await new Promise(resolve => setTimeout(resolve, 150));

      // No error should occur - debouncing worked
    });
  });

  describe('single frame animation', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
    });

    afterEach(() => {
      container.remove();
    });

    it('should hide video controls for single frame document', async () => {
      // Create FLA with only 1 frame (duration=1)
      const domDocument = `<?xml version="1.0" encoding="UTF-8"?>
<DOMDocument width="550" height="400" frameRate="24" backgroundColor="#FFFFFF">
  <timelines>
    <DOMTimeline name="Scene 1">
      <layers>
        <DOMLayer name="Layer 1">
          <frames>
            <DOMFrame index="0" duration="1">
              <elements>
                <DOMShape>
                  <fills><FillStyle index="1"><SolidColor color="#FF0000"/></FillStyle></fills>
                  <edges><Edge fillStyle0="1" edges="!0 0|50 0|50 50|0 50|0 0"/></edges>
                </DOMShape>
              </elements>
            </DOMFrame>
          </frames>
        </DOMLayer>
      </layers>
    </DOMTimeline>
  </timelines>
</DOMDocument>`;

      const zip = new JSZip();
      zip.file('DOMDocument.xml', domDocument);
      const blob = await zip.generateAsync({ type: 'blob' });
      const flaFile = new File([blob], 'single.fla', { type: 'application/octet-stream' });

      new FLAViewerApp();

      // Trigger file drop
      const dropZone = document.getElementById('drop-zone')!;
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(flaFile);
      const dropEvent = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      });
      dropZone.dispatchEvent(dropEvent);

      await new Promise(resolve => setTimeout(resolve, 500));

      // Video controls should be hidden for single frame
      const videoControls = document.getElementById('video-controls')!;
      expect(videoControls.classList.contains('hidden')).toBe(true);

      // Export is still offered, limited to a PNG or SVG of the one frame.
      expect(document.getElementById('download-btn')!.classList.contains('hidden')).toBe(false);
      const radios = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="export-format"]'));
      const enabled = radios.filter((r) => !r.disabled).map((r) => r.value).sort();
      expect(enabled).toEqual(['png-frame', 'svg']);
      // MP4 was checked by default; the selection moves to an available format.
      expect(radios.find((r) => r.checked)?.value).toBe('png-frame');
    });

    it('offers every export format again after loading an animation', async () => {
      new FLAViewerApp();
      const drop = async (file: File) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(file);
        document.getElementById('drop-zone')!.dispatchEvent(
          new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }),
        );
        await new Promise(resolve => setTimeout(resolve, 500));
      };
      const singleZip = new JSZip();
      singleZip.file('DOMDocument.xml', `<?xml version="1.0" encoding="UTF-8"?>
<DOMDocument width="550" height="400" frameRate="24"><timelines><DOMTimeline name="Scene 1"><layers>
<DOMLayer name="Layer 1"><frames><DOMFrame index="0" duration="1"><elements/></DOMFrame></frames></DOMLayer>
</layers></DOMTimeline></timelines></DOMDocument>`);
      await drop(new File([await singleZip.generateAsync({ type: 'blob' })], 'single.fla'));
      await drop(await createMinimalFlaZip()); // 5 frames

      const radios = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="export-format"]'));
      expect(radios.every((r) => !r.disabled)).toBe(true);
    });
  });

  describe('camera layer detection', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
    });

    afterEach(() => {
      container.remove();
    });

    it('should display camera layer info when camera layer found', async () => {
      // Create FLA with a Camera layer
      const domDocument = `<?xml version="1.0" encoding="UTF-8"?>
<DOMDocument width="1920" height="1080" frameRate="24" backgroundColor="#FFFFFF">
  <timelines>
    <DOMTimeline name="Scene 1">
      <layers>
        <DOMLayer name="Camera">
          <frames>
            <DOMFrame index="0" duration="10">
              <elements>
                <DOMSymbolInstance libraryItemName="Ramka">
                  <matrix><Matrix/></matrix>
                </DOMSymbolInstance>
              </elements>
            </DOMFrame>
          </frames>
        </DOMLayer>
        <DOMLayer name="Background">
          <frames>
            <DOMFrame index="0" duration="10">
              <elements>
                <DOMShape>
                  <fills><FillStyle index="1"><SolidColor color="#0000FF"/></FillStyle></fills>
                  <edges><Edge fillStyle0="1" edges="!0 0|100 0|100 100|0 100|0 0"/></edges>
                </DOMShape>
              </elements>
            </DOMFrame>
          </frames>
        </DOMLayer>
      </layers>
    </DOMTimeline>
  </timelines>
</DOMDocument>`;

      const zip = new JSZip();
      zip.file('DOMDocument.xml', domDocument);
      const blob = await zip.generateAsync({ type: 'blob' });
      const flaFile = new File([blob], 'camera.fla', { type: 'application/octet-stream' });

      new FLAViewerApp();

      // Trigger file drop
      const dropZone = document.getElementById('drop-zone')!;
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(flaFile);
      const dropEvent = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      });
      dropZone.dispatchEvent(dropEvent);

      await new Promise(resolve => setTimeout(resolve, 500));

      // Camera layer info should show found camera
      const cameraInfo = document.getElementById('camera-layer-info')!;
      expect(cameraInfo.textContent).toContain('Found');
    });
  });

  describe('mobile responsive styles', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
    });

    afterEach(() => {
      container.remove();
    });

    it('should have required elements for mobile styling', () => {
      // Check that elements targeted by mobile CSS exist
      const stopBtn = document.getElementById('stop-btn');
      const audioControls = document.getElementById('audio-controls');

      expect(stopBtn).not.toBeNull();
      expect(audioControls).not.toBeNull();

      // Verify elements exist and can be styled
      expect(stopBtn?.tagName).toBe('BUTTON');
      expect(audioControls?.id).toBe('audio-controls');
    });

    it('should have stop button visible by default', () => {
      const stopBtn = document.getElementById('stop-btn')!;
      const computedStyle = window.getComputedStyle(stopBtn);

      // On desktop (default), stop button should be visible (not display:none)
      expect(computedStyle.display).not.toBe('none');
    });

    it('should have audio controls visible by default', () => {
      const audioControls = document.getElementById('audio-controls')!;
      const computedStyle = window.getComputedStyle(audioControls);

      // Audio controls should be visible by default
      expect(computedStyle.display).not.toBe('none');
    });

    it('should have info panel visible by default', () => {
      const infoPanel = document.getElementById('info-panel')!;
      const computedStyle = window.getComputedStyle(infoPanel);

      expect(computedStyle.display).not.toBe('none');
    });

    it('should have download button visible by default', () => {
      const downloadBtn = document.getElementById('download-btn')!;
      const computedStyle = window.getComputedStyle(downloadBtn);

      expect(computedStyle.display).not.toBe('none');
    });

    it('should support mobile breakpoint media query', () => {
      // Test that matchMedia works for mobile breakpoint
      const mobileQuery = window.matchMedia('(max-width: 768px)');
      expect(mobileQuery).toBeDefined();
      expect(typeof mobileQuery.matches).toBe('boolean');
    });

    it('should support extra small breakpoint media query', () => {
      const extraSmallQuery = window.matchMedia('(max-width: 480px)');
      expect(extraSmallQuery).toBeDefined();
      expect(typeof extraSmallQuery.matches).toBe('boolean');
    });

    it('should have video controls container', () => {
      const videoControls = document.getElementById('video-controls');
      expect(videoControls).not.toBeNull();
      expect(videoControls?.children.length).toBeGreaterThan(0);
    });

    it('should have timeline element', () => {
      const timeline = document.getElementById('timeline');
      expect(timeline).not.toBeNull();
    });

    it('should have debug panel', () => {
      const debugPanel = document.getElementById('debug-panel');
      expect(debugPanel).not.toBeNull();
    });
  });

  describe('mobile viewport simulation', () => {
    let container: HTMLElement;
    let mobileStyleSheet: HTMLStyleElement;

    beforeEach(() => {
      container = createAppDOM();

      // Add a style element that simulates mobile styles for testing
      mobileStyleSheet = document.createElement('style');
      mobileStyleSheet.id = 'mobile-test-styles';
      document.head.appendChild(mobileStyleSheet);
    });

    afterEach(() => {
      container.remove();
      mobileStyleSheet.remove();
    });

    it('should hide stop button when mobile styles applied', () => {
      // Simulate mobile by applying the same CSS rules directly
      mobileStyleSheet.textContent = `#stop-btn { display: none !important; }`;

      const stopBtn = document.getElementById('stop-btn')!;
      const computedStyle = window.getComputedStyle(stopBtn);

      expect(computedStyle.display).toBe('none');
    });

    it('should hide audio controls when mobile styles applied', () => {
      // Use ID selector since test DOM uses id="audio-controls"
      mobileStyleSheet.textContent = `#audio-controls { display: none !important; }`;

      const audioControls = document.getElementById('audio-controls')!;
      const computedStyle = window.getComputedStyle(audioControls);

      expect(computedStyle.display).toBe('none');
    });

    it('should hide header when extra small styles applied', () => {
      const header = document.createElement('header');
      header.className = 'fla-header';
      container.insertBefore(header, container.firstChild);

      mobileStyleSheet.textContent = `.fla-header { display: none !important; }`;

      const computedStyle = window.getComputedStyle(header);
      expect(computedStyle.display).toBe('none');
    });

    it('should hide download button when extra small styles applied', () => {
      mobileStyleSheet.textContent = `#download-btn { display: none !important; }`;

      const downloadBtn = document.getElementById('download-btn')!;
      const computedStyle = window.getComputedStyle(downloadBtn);

      expect(computedStyle.display).toBe('none');
    });

    it('should hide info panel when extra small styles applied', () => {
      // Use ID selector since test DOM uses id="info-panel"
      mobileStyleSheet.textContent = `#info-panel { display: none !important; }`;

      const infoPanel = document.getElementById('info-panel')!;
      const computedStyle = window.getComputedStyle(infoPanel);

      expect(computedStyle.display).toBe('none');
    });

    it('should adjust video controls height when mobile styles applied', () => {
      // Use ID selector since test DOM uses id="video-controls"
      mobileStyleSheet.textContent = `#video-controls { height: 40px !important; }`;

      const videoControls = document.getElementById('video-controls')!;
      const computedStyle = window.getComputedStyle(videoControls);

      expect(computedStyle.height).toBe('40px');
    });

    it('should adjust button size when mobile styles applied', () => {
      mobileStyleSheet.textContent = `#play-btn { width: 32px !important; height: 32px !important; }`;

      const playBtn = document.getElementById('play-btn')!;
      const computedStyle = window.getComputedStyle(playBtn);

      expect(computedStyle.width).toBe('32px');
      expect(computedStyle.height).toBe('32px');
    });

    it('should adjust frame info font size when mobile styles applied', () => {
      // Use ID selector since test DOM uses id="frame-info"
      mobileStyleSheet.textContent = `#frame-info { font-size: 10px !important; }`;

      const frameInfo = document.getElementById('frame-info')!;
      const computedStyle = window.getComputedStyle(frameInfo);

      expect(computedStyle.fontSize).toBe('10px');
    });

    it('should adjust debug panel width when mobile styles applied', () => {
      mobileStyleSheet.textContent = `#debug-panel { width: 220px !important; }`;

      const debugPanel = document.getElementById('debug-panel')!;
      const computedStyle = window.getComputedStyle(debugPanel);

      expect(computedStyle.width).toBe('220px');
    });

    it('should support dvh viewport units', () => {
      // Test that the CSS with dvh is valid (browser may fall back)
      mobileStyleSheet.textContent = `#viewer { height: 100dvh; }`;

      const viewer = document.getElementById('viewer');
      expect(viewer).not.toBeNull();
      // Just verify no error is thrown - dvh support varies by browser
    });
  });
  describe('library panel', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = createAppDOM();
      // Add the real library button and panel from index.html.
      const page = new DOMParser().parseFromString(indexHtml, 'text/html');
      container.append(
        document.importNode(page.getElementById('library-btn')!, true),
        document.importNode(page.getElementById('library-panel')!, true),
      );
    });

    afterEach(() => {
      container.remove();
    });

    async function loadLibraryFile(): Promise<void> {
      new FLAViewerApp();
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(await createLibraryFla());
      document.getElementById('drop-zone')!.dispatchEvent(
        new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
      await vi.waitFor(() => expect(document.getElementById('viewer')!.classList.contains('active')).toBe(true),
        { timeout: 5000 });
    }

    const names = () => [...document.querySelectorAll<HTMLElement>('#library-panel .library-item')]
      .map((row) => row.dataset.name);

    it('opens from the button with the loaded file\'s library', async () => {
      await loadLibraryFile();
      const btn = document.getElementById('library-btn')!;
      const libraryPanel = document.getElementById('library-panel')!;
      expect(libraryPanel.classList.contains('active')).toBe(false);

      btn.click();
      expect(libraryPanel.classList.contains('active')).toBe(true);
      expect(btn.classList.contains('active')).toBe(true);
      expect(names()).toEqual(['Art/Box', 'Btn', 'Clip', 'Empty', 'Far', 'Sliced', 'Wrapper', 'pixel.png']);

      btn.click();
      expect(libraryPanel.classList.contains('active')).toBe(false);
      expect(btn.classList.contains('active')).toBe(false);
    });

    it('toggles with the L key, but not while typing in the search box', async () => {
      await loadLibraryFile();
      const libraryPanel = document.getElementById('library-panel')!;
      const open = new KeyboardEvent('keydown', { key: 'l', bubbles: true, cancelable: true });
      document.dispatchEvent(open);
      expect(libraryPanel.classList.contains('active')).toBe(true);
      // The panel focuses its search box; the key must not also type into it.
      expect(open.defaultPrevented).toBe(true);

      const search = libraryPanel.querySelector<HTMLInputElement>('.library-search')!;
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }));
      expect(libraryPanel.classList.contains('active')).toBe(true);

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'L', bubbles: true }));
      expect(libraryPanel.classList.contains('active')).toBe(false);

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', ctrlKey: true, bubbles: true }));
      expect(libraryPanel.classList.contains('active')).toBe(false);
    });

    it('leaves Space and other keys to the panel\'s own rows and buttons', async () => {
      await loadLibraryFile();
      document.getElementById('library-btn')!.click();
      const row = document.querySelector<HTMLElement>('#library-panel .library-item')!;
      const space = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
      // The stage loops on its own, so watch the Space handler rather than the player.
      const togglePlay = vi.spyOn(FLAViewerApp.prototype as unknown as { togglePlay: () => void }, 'togglePlay');
      row.dispatchEvent(space);
      // The row selected itself instead of the stage toggling playback.
      await vi.waitFor(() => expect(document.querySelector('#library-panel .library-item.selected')).not.toBeNull());
      expect(togglePlay).not.toHaveBeenCalled();
      // Outside the panel, Space still toggles playback.
      document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
      // (Apps from earlier tests still listen too, so count at least one call.)
      expect(togglePlay).toHaveBeenCalled();
      togglePlay.mockRestore();

      // D typed on a row does not open the debug panel.
      document.querySelector<HTMLElement>('#library-panel .library-item')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true }));
      expect(document.getElementById('debug-panel')!.classList.contains('active')).toBe(false);
    });

    it('does nothing before a file is loaded', () => {
      new FLAViewerApp();
      document.getElementById('library-btn')!.click();
      expect(document.getElementById('library-panel')!.classList.contains('active')).toBe(false);
    });
  });
});
