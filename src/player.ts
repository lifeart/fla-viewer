import type { FLADocument, PlayerState, FrameSound, SoundItem } from './types';
import { FLARenderer } from './renderer';
import { MAX_SCRIPT_RENDER_ROUNDS, ScriptRuntime, documentHasScripts, type RootTimelineControl } from './script-runtime';

interface StreamSound {
  sound: FrameSound;
  soundItem: SoundItem;
  startFrame: number;
  duration: number; // in frames
}

// A sound that is currently playing. Where the source started (offset into
// the buffer + audio-context time at start) lets us detect drift between the
// realtime audio clock and the rendered frame and re-seek.
interface ActiveSound {
  stream: StreamSound;
  source: AudioBufferSourceNode;
  // Stream sounds are locked to the frame (drift-corrected, stopped outside
  // their keyframe span). Event/start sounds play through on their own clock
  // once triggered, like Flash, until they end or playback stops.
  frameLocked: boolean;
  startOffset: number;
  startContextTime: number;
}

export class FLAPlayer {
  private renderer: FLARenderer;
  private doc: FLADocument | null = null;
  private state: PlayerState = {
    playing: false,
    currentFrame: 0,
    totalFrames: 1,
    fps: 24,
    currentScene: 0,
    totalScenes: 1,
    sceneName: 'Scene 1',
    globalFrame: 0,
    globalTotalFrames: 1
  };
  private animationId: number | null = null;
  private lastFrameTime: number = 0;
  private onStateChange: ((state: PlayerState) => void) | null = null;
  // Scene frame offsets for calculating global frame position
  private sceneFrameOffsets: number[] = [];

  // Audio playback
  private audioContext: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private streamSounds: StreamSound[] = [];
  private volume: number = 1;
  // Sounds playing right now. Several can overlap (event sounds keep playing
  // past their keyframe, and different layers can each carry a sound).
  private activeSounds: ActiveSound[] = [];

  // Frame scripts (see script-runtime.ts). Null when the document has none.
  private scriptRuntime: ScriptRuntime | null = null;
  private scriptsEnabled = true;
  // The main timeline is held by a script's stop() (movie clips keep playing).
  private rootStopped = false;
  // The main timeline was moved by the user, so the frame's script runs when playback starts there.
  private pendingEntry = true;
  // A script asked to play while playback was paused.
  private playRequested = false;
  private readonly rootControl: RootTimelineControl = {
    getScene: () => this.state.currentScene,
    getFrame: () => this.state.currentFrame,
    goTo: (scene, frame) => this.scriptGoTo(scene, frame),
    isStopped: () => this.rootStopped,
    setStopped: (stopped) => { this.rootStopped = stopped; },
    requestPlay: () => { if (!this.state.playing) this.playRequested = true; },
  };

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new FLARenderer(canvas);
    // Let the renderer ask for a repaint when an embedded video frame decodes
    // while the timeline is paused (otherwise it would stay on the placeholder).
    this.renderer.setNeedsRedrawCallback(() => this.render());
  }

  async setDocument(doc: FLADocument): Promise<void> {
    // Cancel any ongoing animation before setting new document
    if (this.animationId !== null) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }

    // Stop any playing audio
    this.stopAudio();

    this.doc = doc;
    // Buttons respond to the mouse (Over/Down) even without scripts.
    const interactive = documentHasScripts(doc) || [...doc.symbols.values()].some((symbol) => symbol.symbolType === 'button');
    this.scriptRuntime = interactive ? new ScriptRuntime(doc, this.renderer, this.rootControl) : null;
    this.renderer.setScriptTracking(interactive);
    this.renderer.setButtonPointer(undefined, undefined);
    this.rootStopped = false;
    this.pendingEntry = true;
    this.playRequested = false;

    // Wait for renderer to set up document (including font preloading)
    await this.renderer.setDocument(doc);

    // Calculate scene frame offsets for global frame navigation
    this.sceneFrameOffsets = [];
    let globalTotalFrames = 0;
    for (const timeline of doc.timelines) {
      this.sceneFrameOffsets.push(globalTotalFrames);
      globalTotalFrames += timeline.totalFrames;
    }

    // Get info from first scene
    const totalScenes = doc.timelines.length;
    const totalFrames = doc.timelines[0]?.totalFrames || 1;
    const sceneName = doc.timelines[0]?.name || 'Scene 1';

    this.state = {
      playing: false,
      currentFrame: 0,
      totalFrames,
      fps: doc.frameRate,
      currentScene: 0,
      totalScenes,
      sceneName,
      globalFrame: 0,
      globalTotalFrames
    };

    // Find stream sounds in the current scene's timeline
    this.findStreamSounds();

    this.render();
    this.notifyStateChange();
  }

  private findStreamSounds(): void {
    this.streamSounds = [];
    if (!this.doc) return;

    const timeline = this.doc.timelines[this.state.currentScene];
    if (!timeline) return;
    for (const layer of timeline.layers) {
      for (const frame of layer.frames) {
        // 'event' (Flash's default) and 'start' sounds were previously ignored,
        // leaving most files silent. They are scheduled like stream sounds but
        // keep playing to the end of the sound even past their keyframe.
        if (frame.sound && frame.sound.sync !== 'stop') {
          const soundItem = this.doc.sounds.get(frame.sound.name);
          if (soundItem && soundItem.audioData) {
            const soundFrames = Math.ceil(soundItem.audioData.duration * this.doc.frameRate);
            this.streamSounds.push({
              sound: frame.sound,
              soundItem,
              startFrame: frame.index,
              duration: frame.sound.sync === 'stream'
                ? frame.duration
                : Math.max(frame.duration, soundFrames)
            });
          }
        }
      }
    }
  }

  onStateUpdate(callback: (state: PlayerState) => void): void {
    this.onStateChange = callback;
  }

  getState(): PlayerState {
    return { ...this.state };
  }

  play(): void {
    if (this.state.playing) return;

    this.state.playing = true;
    this.lastFrameTime = performance.now();
    this.renderer.setPlaying(true);
    const runtime = this.activeRuntime();
    if (runtime && this.pendingEntry) {
      // Playback starts on a frame the user moved to: its script runs, as
      // when Flash Player enters it.
      this.pendingEntry = false;
      this.playRequested = false;
      if (runtime.runRootFrame()) this.renderAfterScripts(runtime);
    }
    this.pendingEntry = false;
    this.startAudio();
    this.animate();
    this.notifyStateChange();
  }

  private activeRuntime(): ScriptRuntime | null {
    return this.scriptsEnabled ? this.scriptRuntime : null;
  }

  /** Whether frame scripts and button handlers run (on by default). */
  setScriptsEnabled(enabled: boolean): void {
    this.scriptsEnabled = enabled;
    this.renderer.setScriptTracking(enabled && this.scriptRuntime !== null);
    this.rootStopped = false;
    this.scriptRuntime?.resetPointer();
    this.render();
    this.notifyStateChange();
  }

  getScriptsEnabled(): boolean {
    return this.scriptsEnabled;
  }

  /** Whether the document has frame or button scripts. */
  hasScripts(): boolean {
    return this.doc !== null && documentHasScripts(this.doc);
  }

  /** True while a script's stop() holds the main timeline. */
  isStoppedByScript(): boolean {
    return this.scriptsEnabled && this.rootStopped;
  }

  /** Script commands and handlers whose target wasn't on stage when they ran. */
  getUnresolvedScriptTargets(): string[] {
    return this.scriptRuntime?.unresolvedTargets() ?? [];
  }

  /** Statements in the document's scripts that are not run. */
  getSkippedScriptStatements(): { where: string; statement: string }[] {
    return this.scriptRuntime?.skippedStatements() ?? [];
  }

  // A script moved the main timeline (no reset of movie clips, as in Flash).
  private scriptGoTo(scene: number, frame: number): void {
    if (scene !== this.state.currentScene) this.switchToScene(scene);
    this.state.currentFrame = Math.max(0, Math.min(frame, this.state.totalFrames - 1));
    this.state.globalFrame = (this.sceneFrameOffsets[this.state.currentScene] ?? 0) + this.state.currentFrame;
    this.stopFrameLockedSounds();
    if (this.state.playing) this.startSoundsAtFrame(this.state.currentFrame);
  }

  // After scripts changed something: draw again, run the scripts of clips that
  // appeared, and start playback if a script asked to play.
  private renderAfterScripts(runtime: ScriptRuntime): void {
    let changed = true;
    for (let round = 0; changed && round < MAX_SCRIPT_RENDER_ROUNDS; round++) {
      this.render();
      changed = runtime.runCreatedClips();
    }
    if (this.playRequested) {
      this.playRequested = false;
      this.play();
    }
  }

  // ── Mouse input for buttons (called by the UI with client coordinates) ──

  /** Returns true when the pointer is over a button or a clip with a handler. */
  pointerMove(clientX: number, clientY: number): boolean {
    const runtime = this.activeRuntime();
    if (!runtime) return false;
    const { redraw, clickable } = runtime.pointerMove(clientX, clientY);
    if (redraw) this.afterPointer(runtime);
    return clickable;
  }

  /** Returns true when the press landed on a button or a clip with a handler. */
  pointerDown(clientX: number, clientY: number): boolean {
    const runtime = this.activeRuntime();
    if (!runtime) return false;
    const { handled, redraw } = runtime.pointerDown(clientX, clientY);
    if (redraw) this.afterPointer(runtime);
    return handled;
  }

  pointerUp(clientX: number, clientY: number): void {
    const runtime = this.activeRuntime();
    if (runtime?.pointerUp(clientX, clientY)) this.afterPointer(runtime);
  }

  pointerLeave(): void {
    const runtime = this.activeRuntime();
    if (runtime?.pointerLeave()) this.afterPointer(runtime);
  }

  private afterPointer(runtime: ScriptRuntime): void {
    this.renderAfterScripts(runtime);
    this.notifyStateChange();
  }

  // The user moved the playhead: the script hold is released, and the
  // frame's script runs when playback starts.
  private userMoved(): void {
    this.rootStopped = false;
    this.pendingEntry = true;
  }

  pause(): void {
    this.state.playing = false;
    this.renderer.setPlaying(false);
    this.stopAudio();
    if (this.animationId !== null) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
    this.notifyStateChange();
  }

  /**
   * Stop playback for good and release audio. Call before replacing this
   * player: an abandoned player kept its animation loop and sound running, so
   * loading a second file played two soundtracks at once.
   */
  destroy(): void {
    this.onStateChange = null;
    this.pause();
    this.gainNode?.disconnect();
    void this.audioContext?.close();
    this.audioContext = null;
    this.gainNode = null;
  }

  stop(): void {
    this.pause();
    this.userMoved();
    this.state.currentFrame = 0;
    this.state.globalFrame = 0;
    // Reset to first scene
    if (this.state.currentScene !== 0) {
      this.goToScene(0);
    }
    // Reset MovieClip playheads when stopping
    this.renderer.resetMovieClipPlayheads();
    this.render();
    this.notifyStateChange();
  }

  private ensureAudioContext(): void {
    // Initialize AudioContext on first use (requires user interaction)
    if (!this.audioContext) {
      this.audioContext = new AudioContext();
      this.gainNode = this.audioContext.createGain();
      this.gainNode.gain.value = this.volume;
      this.gainNode.connect(this.audioContext.destination);
    }

    // Resume context if suspended (autoplay policy)
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }
  }

  private coversFrame(stream: StreamSound, frame: number): boolean {
    return frame >= stream.startFrame && frame < stream.startFrame + stream.duration;
  }

  /** Start every sound that covers the current frame (on play, seek or scene change). */
  private startAudio(): void {
    this.stopAudio();
    if (this.streamSounds.length === 0) return;
    this.ensureAudioContext();

    const currentFrame = this.state.currentFrame;
    for (const stream of this.streamSounds) {
      if (this.coversFrame(stream, currentFrame)) {
        this.playStreamSound(stream, currentFrame);
      }
    }
  }

  /** Start sounds whose keyframe the playhead just reached during playback. */
  private startSoundsAtFrame(frame: number): void {
    for (const stream of this.streamSounds) {
      if (stream.startFrame !== frame) continue;
      // 'start' sync never stacks: skip it while the same sound is playing.
      if (stream.sound.sync === 'start' &&
          this.activeSounds.some(a => a.stream.soundItem === stream.soundItem)) {
        continue;
      }
      if (!this.audioContext) this.ensureAudioContext();
      this.playStreamSound(stream, frame);
    }
  }

  private playStreamSound(stream: StreamSound, fromFrame: number): void {
    if (!this.audioContext || !stream.soundItem.audioData) return;

    // Re-seeking a stream sound replaces it (drift correction). Event sounds
    // stack like Flash: re-entering their keyframe starts another instance.
    if (stream.sound.sync === 'stream') this.stopSound(stream);

    const audioBuffer = stream.soundItem.audioData;
    const fps = Math.max(1, this.state.fps);

    // Calculate audio start position
    // inPoint44 is the start offset in the original audio (in samples at 44kHz)
    const inPointSeconds = (stream.sound.inPoint44 || 0) / 44100;

    // Calculate how far into the sound we should be based on current frame
    const framesIntoSound = fromFrame - stream.startFrame;
    const timeIntoSound = framesIntoSound / fps;

    const audioOffset = inPointSeconds + timeIntoSound;

    // Don't play if offset is beyond the audio
    if (audioOffset >= audioBuffer.duration) return;

    // Create source and play through gain node
    const source = this.audioContext.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.gainNode!);
    source.start(0, audioOffset);

    const active: ActiveSound = {
      stream,
      source,
      frameLocked: stream.sound.sync === 'stream',
      startOffset: audioOffset,
      startContextTime: this.audioContext.currentTime,
    };
    this.activeSounds.push(active);
    if (!active.frameLocked) {
      source.onended = () => {
        const index = this.activeSounds.indexOf(active);
        if (index >= 0) this.activeSounds.splice(index, 1);
      };
    }
  }

  /**
   * Keep the audio aligned with the rendered frame. The video advances one
   * frame per render tick, so when rendering can't keep up it lags behind the
   * realtime audio clock. Rather than let the sound race ahead, we re-seek the
   * audio back to the current frame's position whenever drift gets audible, so
   * picture and sound lag together.
   */
  private syncAudioToFrame(): void {
    if (!this.audioContext) return;
    // A one-frame timeline never moves, so there is no frame to lock to.
    if (this.state.totalFrames <= 1) return;

    const fps = Math.max(1, this.state.fps);
    for (const active of [...this.activeSounds]) {
      if (!active.frameLocked) continue;
      const stream = active.stream;

      // Playhead moved outside this sound's range — stop it.
      if (!this.coversFrame(stream, this.state.currentFrame)) {
        this.stopSound(stream);
        continue;
      }

      const framesIntoSound = this.state.currentFrame - stream.startFrame;
      const inPointSeconds = (stream.sound.inPoint44 || 0) / 44100;
      const expectedPos = inPointSeconds + framesIntoSound / fps;
      const actualPos = active.startOffset + (this.audioContext.currentTime - active.startContextTime);

      // Only correct when the audio has run *ahead* of the rendered frame (the
      // render-lag case). Each correction restarts the buffer source, which is an
      // audible discontinuity, so use a generous threshold (~quarter second) and
      // re-seek occasionally rather than many times per second under heavy lag.
      // We never pull the audio forward: the frame can't outrun realtime audio,
      // so a negative drift is noise not worth a clicky restart.
      const drift = actualPos - expectedPos;
      const threshold = Math.max(0.25, 3 / fps);
      if (drift > threshold) {
        this.playStreamSound(stream, this.state.currentFrame);
      }
    }
  }

  private stopFrameLockedSounds(): void {
    for (const active of this.activeSounds.filter(a => a.frameLocked)) {
      this.stopSound(active.stream);
    }
  }

  private stopSound(stream: StreamSound): void {
    const index = this.activeSounds.findIndex(a => a.stream === stream);
    if (index < 0) return;
    const [active] = this.activeSounds.splice(index, 1);
    try {
      active.source.stop();
    } catch {
      // Ignore errors if already stopped
    }
  }

  private stopAudio(): void {
    for (const active of this.activeSounds) {
      try {
        active.source.stop();
      } catch {
        // Ignore errors if already stopped
      }
    }
    this.activeSounds = [];
  }

  nextFrame(): void {
    this.pause();
    this.userMoved();
    this.state.currentFrame = (this.state.currentFrame + 1) % this.state.totalFrames;
    // Advance MovieClip playheads along with main timeline
    this.renderer.advanceMovieClipPlayheads();
    this.render();
    this.notifyStateChange();
  }

  prevFrame(): void {
    this.pause();
    this.userMoved();
    this.state.currentFrame = (this.state.currentFrame - 1 + this.state.totalFrames) % this.state.totalFrames;
    // Reset MovieClip playheads when going backwards (can't easily reverse independent playheads)
    this.renderer.resetMovieClipPlayheads();
    this.render();
    this.notifyStateChange();
  }

  goToFrame(frame: number): void {
    const wasPlaying = this.state.playing;
    this.userMoved();

    // Stop animation loop while seeking
    if (wasPlaying) {
      this.state.playing = false;
      this.stopAudio();
      if (this.animationId !== null) {
        cancelAnimationFrame(this.animationId);
        this.animationId = null;
      }
    }

    this.state.currentFrame = Math.max(0, Math.min(frame, this.state.totalFrames - 1));
    // Update global frame
    this.state.globalFrame = this.sceneFrameOffsets[this.state.currentScene] + this.state.currentFrame;
    // Reset MovieClip playheads when seeking: each clip restarts where playing
    // since its keyframe began would put it (scripts other than stop() aside).
    this.renderer.resetMovieClipPlayheads();
    this.render();
    this.notifyStateChange();

    // Resume playback if it was playing
    if (wasPlaying) {
      this.play();
    }
  }

  seekToProgress(progress: number): void {
    const frame = Math.floor(progress * (this.state.totalFrames - 1));
    this.goToFrame(frame);
  }

  /**
   * Seek to a global frame position across all scenes.
   */
  seekToGlobalFrame(globalFrame: number): void {
    globalFrame = Math.max(0, Math.min(globalFrame, this.state.globalTotalFrames - 1));

    // Find which scene this global frame belongs to
    let targetScene = 0;
    for (let i = 0; i < this.sceneFrameOffsets.length; i++) {
      const nextOffset = this.sceneFrameOffsets[i + 1] ?? this.state.globalTotalFrames;
      if (globalFrame < nextOffset) {
        targetScene = i;
        break;
      }
    }

    // Switch scene if needed
    if (targetScene !== this.state.currentScene) {
      this.switchToScene(targetScene);
    }

    // Calculate local frame within scene
    const localFrame = globalFrame - this.sceneFrameOffsets[targetScene];
    this.goToFrame(localFrame);
  }

  /**
   * Go to a specific scene by index (0-based).
   */
  goToScene(sceneIndex: number): void {
    if (!this.doc) return;
    if (sceneIndex < 0 || sceneIndex >= this.state.totalScenes) return;

    const wasPlaying = this.state.playing;
    if (wasPlaying) {
      this.pause();
    }
    this.userMoved();

    this.switchToScene(sceneIndex);
    this.state.currentFrame = 0;
    this.state.globalFrame = this.sceneFrameOffsets[sceneIndex];
    this.renderer.resetMovieClipPlayheads();
    this.render();
    this.notifyStateChange();

    if (wasPlaying) {
      this.play();
    }
  }

  /**
   * Go to the next scene. Wraps to first scene if at the end.
   */
  nextScene(): void {
    const nextIndex = (this.state.currentScene + 1) % this.state.totalScenes;
    this.goToScene(nextIndex);
  }

  /**
   * Go to the previous scene. Wraps to last scene if at the beginning.
   */
  prevScene(): void {
    const prevIndex = (this.state.currentScene - 1 + this.state.totalScenes) % this.state.totalScenes;
    this.goToScene(prevIndex);
  }

  /**
   * Get scene names for UI display.
   */
  getSceneNames(): string[] {
    if (!this.doc) return [];
    return this.doc.timelines.map(t => t.name);
  }

  /**
   * Internal: Switch to a different scene without stopping/starting playback.
   */
  private switchToScene(sceneIndex: number): void {
    if (!this.doc) return;
    const timeline = this.doc.timelines[sceneIndex];
    if (!timeline) return;

    const sceneChanged = sceneIndex !== this.state.currentScene;
    this.state.currentScene = sceneIndex;
    this.state.currentFrame = 0;
    this.state.totalFrames = timeline.totalFrames;
    this.state.sceneName = timeline.name;
    this.renderer.setCurrentScene(sceneIndex);
    // Each scene has its own sounds; keep the list in step with the scene.
    if (sceneChanged) this.findStreamSounds();
  }

  // Move the main timeline one frame (wrapping into the next scene), with its
  // movie clips and sounds. Returns whether it entered a frame (for scripts).
  private advanceRootFrame(onClipEnter?: (key: string) => void): boolean {
    let entered = true;
    this.state.currentFrame++;
    this.state.globalFrame++;

    // Check if we've reached the end of the current scene
    if (this.state.currentFrame >= this.state.totalFrames) {
      const previousScene = this.state.currentScene;
      // Move to next scene or loop back to first scene
      if (this.state.currentScene < this.state.totalScenes - 1) {
        // Go to next scene
        this.switchToScene(this.state.currentScene + 1);
      } else {
        // Loop back to first scene
        this.switchToScene(0);
        this.state.globalFrame = 0;
      }
      // Movie clips still on stage after the wrap keep playing, as in Flash
      // (a one-frame timeline wraps on every tick). Clips that are not on
      // the new frame are dropped by the renderer and start over if placed again.
      if (this.state.currentScene === previousScene) {
        this.renderer.advanceMovieClipPlayheads(onClipEnter);
        // A one-frame timeline does not enter its frame again.
        entered = this.state.totalFrames > 1;
      }
      // Stream sounds belong to the frames they span, so they stop at the
      // wrap; event sounds already playing carry on. Frame 0's sounds then
      // trigger again, except in a one-frame timeline that just holds (Flash
      // does not re-enter it, and re-triggering every tick would buzz).
      if (this.state.currentScene !== previousScene || this.state.totalFrames > 1) {
        this.stopFrameLockedSounds();
        this.startSoundsAtFrame(0);
      }
    } else {
      // Advance MovieClip playheads along with main timeline
      this.renderer.advanceMovieClipPlayheads(onClipEnter);
      // Sounds keyed later in the timeline start when the playhead gets there.
      this.startSoundsAtFrame(this.state.currentFrame);
    }
    return entered;
  }

  private animate = (): void => {
    if (!this.state.playing) return;

    const now = performance.now();
    const elapsed = now - this.lastFrameTime;
    // Guard against fps <= 0 which would cause division by zero or negative intervals
    const fps = Math.max(1, this.state.fps);
    const frameInterval = 1000 / fps;

    if (elapsed >= frameInterval) {
      this.lastFrameTime = now - (elapsed % frameInterval);
      const runtime = this.activeRuntime();
      // Movie clips that moved to a new frame (their scripts run after the render).
      const enteredClips: string[] = [];
      const onClipEnter = runtime ? (key: string) => enteredClips.push(key) : undefined;
      let rootEntered = false;

      if (runtime && this.rootStopped) {
        // A script's stop() holds the main timeline; movie clips keep playing.
        this.renderer.advanceMovieClipPlayheads(onClipEnter);
      } else {
        rootEntered = this.advanceRootFrame(onClipEnter);
      }

      this.render();
      if (runtime && runtime.runTick(rootEntered, enteredClips)) this.renderAfterScripts(runtime);
      // Keep the sound aligned with the (possibly lagging) rendered frame.
      this.syncAudioToFrame();
      this.notifyStateChange();
    }

    this.animationId = requestAnimationFrame(this.animate);
  };

  private render(): void {
    this.renderer.renderFrame(this.state.currentFrame);
  }

  private notifyStateChange(): void {
    if (this.onStateChange) {
      this.onStateChange(this.getState());
    }
  }

  enableDebugMode(): void {
    this.renderer.enableDebugMode();
    // Re-render current frame to populate debug elements
    this.render();
  }

  disableDebugMode(): void {
    this.renderer.disableDebugMode();
  }

  setHiddenLayers(hiddenLayers: Set<number>): void {
    this.renderer.setHiddenLayers(hiddenLayers);
    this.render();
  }

  setHiddenElements(hiddenElements: Map<number, Set<number>>): void {
    this.renderer.setHiddenElements(hiddenElements);
    this.render();
  }

  setLayerOrder(order: 'forward' | 'reverse'): void {
    this.renderer.setLayerOrder(order);
    this.render();
  }

  setNestedLayerOrder(order: 'forward' | 'reverse'): void {
    this.renderer.setNestedLayerOrder(order);
    this.render();
  }

  setElementOrder(order: 'forward' | 'reverse'): void {
    this.renderer.setElementOrder(order);
    this.render();
  }

  setFollowCamera(enabled: boolean): void {
    this.renderer.setFollowCamera(enabled);
    this.render();
  }

  getFollowCamera(): boolean {
    return this.renderer.getFollowCamera();
  }

  getCameraLayers(): { index: number; name: string }[] {
    return this.renderer.getCameraLayers();
  }

  // Clear all caches and force a re-render
  clearCachesAndRender(): void {
    this.renderer.clearCaches();
    this.render();
  }

  updateCanvasSize(): void {
    this.renderer.updateCanvasSize();
    this.render();
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.gainNode) {
      this.gainNode.gain.value = this.volume;
    }
  }

  getVolume(): number {
    return this.volume;
  }

  // Zoom controls
  zoomIn(): void {
    this.renderer.zoomIn();
    this.render();
  }

  zoomOut(): void {
    this.renderer.zoomOut();
    this.render();
  }

  resetZoom(): void {
    this.renderer.resetZoom();
    this.render();
  }

  getZoomLevel(): number {
    return this.renderer.getZoomLevel();
  }

  // Pan controls
  pan(dx: number, dy: number): void {
    this.renderer.pan(dx, dy);
    this.render();
  }

  resetPan(): void {
    this.renderer.resetPan();
    this.render();
  }

  // Reset zoom and pan together with a single re-render
  resetView(): void {
    this.renderer.resetZoom();
    this.renderer.resetPan();
    this.render();
  }

  getPanOffset(): { x: number; y: number } {
    return this.renderer.getPanOffset();
  }
}
