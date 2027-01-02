/**
 * Runs the safe subset of frame scripts that `timeline-script.ts` compiles:
 * timeline commands on the main timeline and on movie clips, and mouse
 * handlers on buttons and movie clips. Nothing from the file is evaluated;
 * every effect is one of the commands below applied to player state.
 *
 * Semantics (after Flash Player):
 * - A keyframe's script runs when its timeline enters that frame during
 *   playback, or after a script jumps there. Seeking and scrubbing don't run
 *   scripts, so the viewer can still show every frame.
 * - `stop()` on the main timeline holds it while movie clips keep playing.
 * - A movie clip runs its first frame's script when it appears.
 * - Handlers registered by a timeline (`addEventListener`, AS2
 *   `btn.onRelease = …`) are the ones its frames up to the current one
 *   registered, so a seek gives the same buttons as playing there.
 * - An event goes to the innermost button or clip under the pointer that has a
 *   handler for it; buttons always take the pointer (Over and Down states).
 */
import type { FLADocument, Frame, MovieClipInstanceState, ScriptNode, SymbolInstance, Timeline } from './types';
import type { FLARenderer } from './renderer';
import {
  compileFrameScript,
  compileInstanceScript,
  detectScriptLanguage,
  type CompiledScript,
  type FrameRef,
  type MouseEventKind,
  type PathStep,
  type ScriptAction,
  type ScriptLanguage,
  type ScriptListener,
} from './timeline-script';

/** What the runtime may do to the main timeline (implemented by the player). */
export interface RootTimelineControl {
  getScene(): number;
  getFrame(): number;
  /** Move the main timeline to a frame of a scene (no scripts run). */
  goTo(scene: number, frame: number): void;
  isStopped(): boolean;
  setStopped(stopped: boolean): void;
  /** A script asked the main timeline to play: start playback if paused. */
  requestPlay(): void;
}

interface Handler {
  /** Timeline the handler's commands run in. */
  context: string;
  actions: ScriptAction[];
}

// Frames entered in one run of scripts before the rest are dropped (a
// gotoAndPlay loop between two frames would never end).
const MAX_ENTRIES_PER_RUN = 64;
// Rounds of "scripts moved something, render, run the new clips' scripts".
export const MAX_SCRIPT_RENDER_ROUNDS = 4;

function listenerKey(listener: ScriptListener): string {
  const path = listener.target.map((s) => (s.kind === 'child' ? `.${s.name}` : `/${s.kind}`)).join('');
  return `${path}|${listener.event}|${listener.assign ? '=' : listener.handler}`;
}

export class ScriptRuntime {
  readonly language: ScriptLanguage;
  private frameCache = new WeakMap<Frame, CompiledScript>();
  private instanceCache = new WeakMap<SymbolInstance, CompiledScript | null>();
  private labelCache = new WeakMap<Timeline, Map<string, number>>();
  private listenerCache = new WeakMap<Timeline, Map<number, ScriptListener[]>>();
  private childIndex = new WeakMap<ReadonlyMap<string, ScriptNode>, Map<string, string>>();
  private interactiveCache = new WeakMap<ReadonlyMap<string, ScriptNode>, Map<string, boolean>>();
  private queue: string[] = [];
  private entries = 0;
  private changed = false;
  // Commands and handlers whose target is not on stage, as "timeline: path.command()".
  private unresolved = new Set<string>();
  private over: string | undefined;
  private down: string | undefined;

  constructor(
    private readonly doc: FLADocument,
    private readonly renderer: FLARenderer,
    private readonly root: RootTimelineControl
  ) {
    this.language = detectScriptLanguage(documentScripts(doc));
  }

  // ── frame scripts ──

  /**
   * Run the scripts of the frames entered this tick: the main timeline's (when
   * it moved), those of clips that moved to a new frame, and the first frame of
   * clips that appeared in the last render. Returns true when a script changed
   * something, so the frame should be drawn again.
   */
  runTick(rootEntered: boolean, enteredClips: readonly string[]): boolean {
    this.begin();
    if (rootEntered) this.queue.push('');
    this.queue.push(...enteredClips);
    this.queueCreatedClips();
    return this.finish();
  }

  /** After a render that followed script changes: run the scripts of clips it placed. */
  runCreatedClips(): boolean {
    this.begin();
    this.queueCreatedClips();
    return this.finish();
  }

  /** Run the main timeline's current frame script (playback starting on a frame). */
  runRootFrame(): boolean {
    this.begin();
    this.queue.push('');
    return this.finish();
  }

  private begin(): void {
    this.queue = [];
    this.entries = 0;
    this.changed = false;
  }

  private finish(): boolean {
    while (this.queue.length > 0 && this.entries < MAX_ENTRIES_PER_RUN) {
      const key = this.queue.shift()!;
      this.entries++;
      this.enterFrame(key);
    }
    this.queue = [];
    return this.changed;
  }

  private queueCreatedClips(): void {
    for (const key of this.renderer.getCreatedMovieClips()) {
      if (this.renderer.getMovieClipState(key)?.elapsed === 0) this.queue.push(key);
    }
  }

  private enterFrame(key: string): void {
    const node = this.renderer.getScriptNodes().get(key);
    if (!node) return;
    const frame = this.currentFrame(node);
    if (frame === undefined) return;
    for (const compiled of this.frameScripts(node.timeline, frame)) {
      this.runActions(key, compiled.actions);
    }
  }

  private currentFrame(node: ScriptNode): number | undefined {
    if (node.kind === 'root') return this.root.getFrame();
    if (node.kind === 'movieclip') return this.renderer.getMovieClipState(node.key)?.playhead;
    return undefined;
  }

  /** The compiled scripts of the keyframes that start at `frame`, bottom layer first. */
  frameScripts(timeline: Timeline, frame: number): CompiledScript[] {
    const scripts: CompiledScript[] = [];
    for (let i = timeline.layers.length - 1; i >= 0; i--) {
      const layer = timeline.layers[i];
      if (layer.layerType === 'guide') continue;
      for (const keyframe of layer.frames) {
        if (keyframe.index === frame && keyframe.actionScript) scripts.push(this.compiled(keyframe));
        if (keyframe.index >= frame) break;
      }
    }
    return scripts;
  }

  private compiled(frame: Frame): CompiledScript {
    let compiled = this.frameCache.get(frame);
    if (!compiled) {
      compiled = compileFrameScript(frame.actionScript ?? '', this.language);
      this.frameCache.set(frame, compiled);
    }
    return compiled;
  }

  private instanceScript(instance: SymbolInstance | undefined): CompiledScript | null {
    if (!instance?.actionScript) return null;
    let compiled = this.instanceCache.get(instance);
    if (compiled === undefined) {
      compiled = compileInstanceScript(instance.actionScript);
      this.instanceCache.set(instance, compiled);
    }
    return compiled;
  }

  // ── commands ──

  private runActions(context: string, actions: readonly ScriptAction[]): void {
    for (const action of actions) this.exec(context, action);
  }

  private exec(context: string, action: ScriptAction): void {
    const key = this.resolve(context, action.target);
    if (key === undefined) {
      this.noteUnresolved(context, action.target, `${action.op}()`);
      return;
    }
    if (key === '') this.execRoot(action);
    else {
      const node = this.renderer.getScriptNodes().get(key);
      const state = this.renderer.getMovieClipState(key);
      if (node?.kind === 'movieclip' && state) this.execClip(key, node.timeline, state, action);
    }
  }

  private execRoot(action: ScriptAction): void {
    const scene = this.root.getScene();
    const frame = this.root.getFrame();
    const total = this.doc.timelines[scene]?.totalFrames ?? 1;
    const jump = (toScene: number, toFrame: number, stop: boolean) => {
      this.root.goTo(toScene, toFrame);
      this.root.setStopped(stop);
      if (!stop) this.root.requestPlay();
      this.queue.push('');
      this.changed = true;
    };
    switch (action.op) {
      case 'stop':
        if (!this.root.isStopped()) { this.root.setStopped(true); this.changed = true; }
        return;
      case 'play':
        this.root.setStopped(false);
        this.root.requestPlay();
        this.changed = true;
        return;
      case 'nextFrame':
        if (frame + 1 < total) jump(scene, frame + 1, true);
        return;
      case 'prevFrame':
        if (frame > 0) jump(scene, frame - 1, true);
        return;
      case 'nextScene':
        if (scene + 1 < this.doc.timelines.length) jump(scene + 1, 0, true);
        return;
      case 'prevScene':
        if (scene > 0) jump(scene - 1, 0, true);
        return;
      default: {
        const target = this.rootTarget(action.args, scene, frame);
        if (target) jump(target.scene, target.frame, action.op === 'gotoAndStop');
      }
    }
  }

  private execClip(key: string, timeline: Timeline, state: MovieClipInstanceState, action: ScriptAction): void {
    const total = Math.max(1, state.totalFrames);
    const jump = (frame: number, playing: boolean) => {
      state.playhead = frame;
      state.isPlaying = playing;
      state.scriptedTicks = 0;
      this.queue.push(key);
      this.changed = true;
    };
    switch (action.op) {
      case 'stop':
        if (state.isPlaying) { state.isPlaying = false; this.changed = true; }
        return;
      case 'play':
        if (!state.isPlaying) { state.isPlaying = true; this.changed = true; }
        return;
      case 'nextFrame':
        if (state.playhead + 1 < total) jump(state.playhead + 1, false);
        return;
      case 'prevFrame':
        if (state.playhead > 0) jump(state.playhead - 1, false);
        return;
      case 'nextScene':
      case 'prevScene':
        return;
      default: {
        // A clip has one scene: a scene argument is ignored.
        const ref = action.args.length === 2 && this.sceneIndex(action.args[0]) !== undefined ? action.args[1] : action.args[0];
        const frame = this.resolveFrame(timeline, ref, state.playhead);
        if (frame !== undefined) jump(frame, action.op === 'gotoAndPlay');
      }
    }
  }

  private sceneIndex(ref: FrameRef | undefined): number | undefined {
    if (!ref || ref.kind !== 'label') return undefined;
    const index = this.doc.timelines.findIndex((t) => t.name === ref.label);
    return index >= 0 ? index : undefined;
  }

  /** Where a main-timeline goto lands: AS2 `(scene, frame)`, AS3 `(frame, scene)`, or a frame. */
  private rootTarget(args: FrameRef[], scene: number, frame: number): { scene: number; frame: number } | undefined {
    let ref = args[0];
    let toScene: number | undefined;
    if (args.length === 2) {
      const first = this.sceneIndex(args[0]);
      const second = this.sceneIndex(args[1]);
      if (first !== undefined && args[1].kind !== 'label') { toScene = first; ref = args[1]; }
      else if (second !== undefined) { toScene = second; ref = args[0]; }
      else if (first !== undefined) { toScene = first; ref = args[1]; }
    }
    if (toScene !== undefined) {
      const timeline = this.doc.timelines[toScene];
      const f = this.resolveFrame(timeline, ref, 0);
      return f === undefined ? undefined : { scene: toScene, frame: f };
    }
    const current = this.doc.timelines[scene];
    if (!current) return undefined;
    const f = this.resolveFrame(current, ref, frame);
    if (f !== undefined) return { scene, frame: f };
    // A label in another scene (the main timeline is one sequence of scenes).
    if (ref?.kind === 'label') {
      for (let i = 0; i < this.doc.timelines.length; i++) {
        if (i === scene) continue;
        const other = this.labels(this.doc.timelines[i]).get(ref.label);
        if (other !== undefined) return { scene: i, frame: other };
      }
    }
    return undefined;
  }

  private resolveFrame(timeline: Timeline, ref: FrameRef | undefined, current: number): number | undefined {
    if (!ref) return undefined;
    const last = Math.max(0, timeline.totalFrames - 1);
    const clamp = (f: number) => Math.max(0, Math.min(last, f));
    if (ref.kind === 'number') return clamp(ref.frame);
    if (ref.kind === 'relative') return clamp(current + ref.delta);
    return this.labels(timeline).get(ref.label);
  }

  private labels(timeline: Timeline): Map<string, number> {
    let labels = this.labelCache.get(timeline);
    if (!labels) {
      labels = new Map();
      for (const layer of timeline.layers) {
        for (const frame of layer.frames) {
          if (frame.label && frame.labelType !== 'comment' && !labels.has(frame.label)) labels.set(frame.label, frame.index);
        }
      }
      this.labelCache.set(timeline, labels);
    }
    return labels;
  }

  /** The key a path from `context` names, if that instance is on stage. */
  resolve(context: string, steps: readonly PathStep[]): string | undefined {
    const nodes = this.renderer.getScriptNodes();
    let key: string | undefined = context;
    for (const step of steps) {
      if (key === undefined) return undefined;
      if (step.kind === 'root') key = '';
      else if (step.kind === 'parent') key = key === '' ? undefined : nodes.get(key)?.parent;
      else key = this.children(nodes).get(`${key}\u0000${step.name}`);
    }
    return key !== undefined && nodes.has(key) ? key : undefined;
  }

  private children(nodes: ReadonlyMap<string, ScriptNode>): Map<string, string> {
    let index = this.childIndex.get(nodes);
    if (!index) {
      index = new Map();
      for (const node of nodes.values()) {
        const name = node.instance?.name;
        if (name && !index.has(`${node.parent}\u0000${name}`)) index.set(`${node.parent}\u0000${name}`, node.key);
      }
      this.childIndex.set(nodes, index);
    }
    return index;
  }

  // ── mouse ──

  /** Listeners a timeline's frames up to `frame` registered, in order. */
  private activeListeners(timeline: Timeline, frame: number): ScriptListener[] {
    let byFrame = this.listenerCache.get(timeline);
    if (!byFrame) {
      byFrame = new Map();
      this.listenerCache.set(timeline, byFrame);
    }
    let listeners = byFrame.get(frame);
    if (!listeners) {
      const keyframes: Frame[] = [];
      for (const layer of timeline.layers) {
        if (layer.layerType === 'guide') continue;
        for (const keyframe of layer.frames) {
          if (keyframe.index <= frame && keyframe.actionScript) keyframes.push(keyframe);
        }
      }
      keyframes.sort((a, b) => a.index - b.index);
      const active = new Map<string, ScriptListener>();
      for (const keyframe of keyframes) {
        for (const listener of this.compiled(keyframe).listeners) {
          const id = listenerKey(listener);
          if (listener.remove) active.delete(id);
          else if (listener.assign || !active.has(id)) active.set(id, listener);
        }
      }
      listeners = [...active.values()];
      byFrame.set(frame, listeners);
    }
    return listeners;
  }

  private handlersFor(node: ScriptNode, event: MouseEventKind): Handler[] {
    const handlers: Handler[] = [];
    const own = this.instanceScript(node.instance);
    if (own) {
      // AS2 `on()` on a button runs in the timeline holding it; on a clip, in the clip.
      const context = node.kind === 'button' ? node.parent : node.key;
      for (const listener of own.listeners) {
        if (listener.event === event) handlers.push({ context, actions: listener.actions });
      }
    }
    for (const timelineNode of this.renderer.getScriptNodes().values()) {
      if (timelineNode.kind === 'button') continue;
      const frame = this.currentFrame(timelineNode);
      if (frame === undefined) continue;
      for (const listener of this.activeListeners(timelineNode.timeline, frame)) {
        if (listener.event !== event) continue;
        const target = this.resolve(timelineNode.key, listener.target);
        if (target === node.key) handlers.push({ context: timelineNode.key, actions: listener.actions });
        else if (target === undefined) this.noteUnresolved(timelineNode.key, listener.target, `${listener.event} handler`);
      }
    }
    return handlers;
  }

  private isInteractive(node: ScriptNode): boolean {
    if (node.kind === 'button') return true;
    if (node.kind !== 'movieclip') return false;
    const nodes = this.renderer.getScriptNodes();
    let cache = this.interactiveCache.get(nodes);
    if (!cache) {
      cache = new Map();
      this.interactiveCache.set(nodes, cache);
    }
    let interactive = cache.get(node.key);
    if (interactive === undefined) {
      interactive = (['press', 'release', 'releaseOutside', 'over', 'out'] as const)
        .some((event) => this.handlersFor(node, event).length > 0);
      cache.set(node.key, interactive);
    }
    return interactive;
  }

  /** Send an event to a node, or to the nearest node holding it that handles it. */
  private dispatch(key: string | undefined, event: MouseEventKind): boolean {
    this.begin();
    const nodes = this.renderer.getScriptNodes();
    let node = key !== undefined ? nodes.get(key) : undefined;
    while (node && node.kind !== 'root') {
      const handlers = this.handlersFor(node, event);
      if (handlers.length > 0) {
        for (const handler of handlers) this.runActions(handler.context, handler.actions);
        break;
      }
      node = nodes.get(node.parent);
    }
    return this.finish();
  }

  private hit(clientX: number, clientY: number): string | undefined {
    return this.renderer.hitTestNodes(clientX, clientY, (node) => this.isInteractive(node))?.key;
  }

  /** The pointer moved. Returns whether to redraw, and whether the pointer is over something clickable. */
  pointerMove(clientX: number, clientY: number): { redraw: boolean; clickable: boolean } {
    const over = this.hit(clientX, clientY);
    let redraw = false;
    if (over !== this.over) {
      const previous = this.over;
      this.over = over;
      redraw = this.dispatch(previous, 'out') || redraw;
      redraw = this.dispatch(over, 'over') || redraw;
      this.updateButtons();
      redraw = true;
    }
    return { redraw, clickable: over !== undefined };
  }

  /** A press. Returns true when it landed on something clickable (so the viewer doesn't pan). */
  pointerDown(clientX: number, clientY: number): { handled: boolean; redraw: boolean } {
    const target = this.hit(clientX, clientY);
    this.over = target;
    if (target === undefined) return { handled: false, redraw: false };
    this.down = target;
    this.dispatch(target, 'press');
    this.updateButtons();
    return { handled: true, redraw: true };
  }

  pointerUp(clientX: number, clientY: number): boolean {
    if (this.down === undefined) return false;
    const pressed = this.down;
    this.down = undefined;
    const over = this.hit(clientX, clientY);
    this.over = over;
    if (over === pressed) this.dispatch(pressed, 'release');
    else this.dispatch(pressed, 'releaseOutside');
    this.updateButtons();
    return true;
  }

  pointerLeave(): boolean {
    if (this.over === undefined && this.down === undefined) return false;
    const previous = this.over;
    this.over = undefined;
    if (this.down === undefined) this.dispatch(previous, 'out');
    this.updateButtons();
    return true;
  }

  /** Forget the pointer (a new document, scripts switched off). */
  resetPointer(): void {
    this.over = undefined;
    this.down = undefined;
    this.updateButtons();
  }

  private updateButtons(): void {
    const nodes = this.renderer.getScriptNodes();
    const isButton = (key: string | undefined) => key !== undefined && nodes.get(key)?.kind === 'button';
    this.renderer.setButtonPointer(isButton(this.over) ? this.over : undefined, isButton(this.down) ? this.down : undefined);
  }

  private noteUnresolved(context: string, steps: readonly PathStep[], what: string): void {
    const node = this.renderer.getScriptNodes().get(context);
    const where = node ? (node.kind === 'root' ? node.timeline.name : node.instance?.libraryItemName ?? node.timeline.name) : '?';
    const path = steps.map((s) => (s.kind === 'child' ? s.name : s.kind === 'root' ? '_root' : '_parent')).join('.');
    const text = `${where}: ${path ? `${path}.` : ''}${what}`;
    if (this.unresolved.has(text)) return;
    this.unresolved.add(text);
    console.warn(`Script target not found on stage, skipped: ${text}`);
  }

  /** Commands and handlers seen so far whose target was not on stage (for the debug panel). */
  unresolvedTargets(): string[] {
    return [...this.unresolved];
  }

  /** Statements the document's scripts contain that are not run (for the debug panel). */
  skippedStatements(): { where: string; statement: string }[] {
    const out: { where: string; statement: string }[] = [];
    const visit = (name: string, timeline: Timeline) => {
      for (const layer of timeline.layers) {
        if (layer.layerType === 'guide') continue;
        for (const frame of layer.frames) {
          if (frame.actionScript) {
            for (const statement of this.compiled(frame).skipped) out.push({ where: `${name}, ${layer.name}, frame ${frame.index + 1}`, statement });
          }
          for (const element of frame.elements) {
            if (element.type !== 'symbol') continue;
            for (const statement of this.instanceScript(element)?.skipped ?? []) {
              out.push({ where: `${name}, ${layer.name}, frame ${frame.index + 1}, ${element.name ?? element.libraryItemName}`, statement });
            }
          }
        }
      }
    };
    this.doc.timelines.forEach((t) => visit(t.name, t));
    for (const symbol of this.doc.symbols.values()) visit(symbol.name, symbol.timeline);
    return out;
  }
}

/** Every frame and instance script in a document. */
export function* documentScripts(doc: FLADocument): Generator<string> {
  const timelines = [...doc.timelines, ...[...doc.symbols.values()].map((s) => s.timeline)];
  for (const timeline of timelines) {
    for (const layer of timeline.layers) {
      for (const frame of layer.frames) {
        if (frame.actionScript) yield frame.actionScript;
        for (const element of frame.elements) {
          if (element.type === 'symbol' && element.actionScript) yield element.actionScript;
        }
      }
    }
  }
}

/** Whether a document has any script the runtime could act on. */
export function documentHasScripts(doc: FLADocument): boolean {
  return !documentScripts(doc).next().done;
}
