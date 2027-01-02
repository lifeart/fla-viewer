# FLA Viewer - Missing Features & Improvements

Based on analysis of [JPEXS Free Flash Decompiler](https://github.com/jindrapetrik/jpexs-decompiler) source code.

---

## Filters (High Priority) ✅

Currently implemented: `blur`, `glow`, `dropShadow`, `bevel`, `colorMatrix` (AdjustColorFilter), `convolution`, `gradientGlow`, `gradientBevel`

All standard Flash filters are now supported with varying levels of fidelity:
- **BevelFilter**: Uses shadow offset to approximate bevel effect
- **ColorMatrixFilter**: Full 4x5 matrix support via inline SVG filters
- **AdjustColorFilter**: Brightness, contrast, saturation, hue adjustments
- **ConvolutionFilter**: Recognized sharpen/edge-detect kernels, others require pixel manipulation
- **GradientGlowFilter/GradientBevelFilter**: Uses middle gradient color for glow/shadow effect

---

## Gradient Fills (Medium Priority) ✅

Currently implemented: Linear/radial gradients with color stops, spread modes (pad, reflect, repeat), interpolation modes, focal point for radial gradients

### Implementation Details

| Feature | Status | Notes |
|---------|--------|-------|
| **Spread Modes** | ✅ | `pad` (default), `reflect` (simulated via mirrored stops), `repeat` |
| **Interpolation Modes** | ✅ | Parsed but Canvas uses native RGB interpolation |
| **Focal Point** | ✅ | Full support via Canvas `createRadialGradient(fx, fy, 0, cx, cy, r)` |

**Notes:**
- Canvas doesn't natively support spread modes; `reflect` is approximated by compressing and mirroring color stops
- Linear RGB interpolation is parsed but Canvas uses standard RGB blending

---

## Bitmap Fills (Medium Priority) ✅

Currently implemented: Repeating bitmap pattern with matrix transform, clipped bitmap, non-smoothed (pixel-perfect) modes

### Implementation Details

| Feature | Status | Notes |
|---------|--------|-------|
| **Repeating Bitmap** | ✅ | Default mode using `createPattern(image, 'repeat')` |
| **Clipped Bitmap** | ✅ | Uses `createPattern(image, 'no-repeat')` |
| **Non-Smoothed Repeating** | ✅ | Sets `imageSmoothingEnabled = false` |
| **Non-Smoothed Clipped** | ✅ | Combines clipped + non-smoothed |
| **ClippedBitmapFill element** | ✅ | Alternative XFL format supported |

---

## Stroke Styles (Medium Priority) ✅

Currently implemented: Solid strokes with weight, all cap styles (round, none/butt, square), all joint styles (miter, round, bevel), miter limit, scale mode, pixel hinting

### Implementation Details

| Feature | Status | Notes |
|---------|--------|-------|
| **All Cap Styles** | ✅ | `round`, `none` (mapped to `butt`), `square` |
| **All Joint Styles** | ✅ | `miter`, `round`, `bevel` |
| **Miter Limit** | ✅ | Parsed and applied via `ctx.miterLimit` |
| **Scale Modes** | ✅ | Parsed (`normal`, `horizontal`, `vertical`, `none`) |
| **Pixel Hinting** | ✅ | Parsed (rendering hint stored) |
| **Gradient/Bitmap Strokes** | ✅ | Linear/radial gradients and bitmap patterns for strokes |

**Note:** Scale mode and pixel hinting are parsed but rendering implementation is basic. Full scale mode support would require tracking transform and adjusting stroke width dynamically.

---

## Audio Formats (Medium Priority) ✅

Currently implemented: MP3, ADPCM, Uncompressed PCM (8-bit, 16-bit, 24-bit, 32-bit float)

### Supported Formats

| Format | Status | Notes |
|--------|--------|-------|
| **MP3** | ✅ | Via Web Audio API `decodeAudioData()` |
| **Uncompressed PCM** | ✅ | 8/16/24/32-bit, mono/stereo, little-endian |
| **ADPCM** | ✅ | SWF-style IMA ADPCM with 2/3/4/5 bits per sample |

### ADPCM Implementation Details

The ADPCM decoder (`src/adpcm-decoder.ts`) supports:
- Variable bits per sample: 2, 3, 4, or 5 bits
- Mono and stereo audio
- SWF-style block structure with initial sample and step index
- IMA ADPCM step and index tables

Format detection:
- Detected from `format` attribute containing "ADPCM"
- Example: "22kHz ADPCM Stereo"

### Missing Formats

| Format | JPEXS Reference | Description |
|--------|-----------------|-------------|
| **NellyMoser** | `types/sound/SoundFormat.java` | Voice codec (8kHz, 16kHz, standard) |
| **Speex** | `types/sound/SoundFormat.java` | Voice codec (rare) |

**JPEXS format constants:**
```java
FORMAT_UNCOMPRESSED_NATIVE_ENDIAN = 0
FORMAT_ADPCM = 1
FORMAT_MP3 = 2
FORMAT_UNCOMPRESSED_LITTLE_ENDIAN = 3
FORMAT_NELLYMOSER16KHZ = 4
FORMAT_NELLYMOSER8KHZ = 5
FORMAT_NELLYMOSER = 6
FORMAT_SPEEX = 11
```

**Implementation notes:**
- NellyMoser/Speex may require WebAssembly decoders
- PCM format is detected from `format` attribute (e.g., "44kHz 16bit Stereo")
- Raw PCM/ADPCM data loaded from `soundDataHRef` in bin/ folder or from `href`

---

## Video Playback (Low Priority)

Currently implemented: FLV container parsing, Sorenson Spark (H.263) decoding, placeholder rendering for other codecs

### Implemented Features

| Feature | Status | Notes |
|---------|--------|-------|
| **FLV Parsing** | ✅ | Full FLV container parsing (header, video/audio/script tags) |
| **Metadata Extraction** | ✅ | Duration, dimensions, framerate, codecs from FLV metadata |
| **Keyframe Detection** | ✅ | Extract keyframes for seeking support |
| **Codec Identification** | ✅ | Detect H.263, VP6, AVC, MP3, AAC, etc. |
| **H.263 Codec** | ✅ | Sorenson Spark decoding (`src/sorenson-h263.ts`), from FLV files and embedded `.dat` video (issue #57) |

### Missing Features (Require Codec Decoders)

| Feature | JPEXS Reference | Description |
|---------|-----------------|-------------|
| **VP6 Codec** | FLV video tags | On2 VP6 video decoding |
| **Audio Sync** | FLV audio tags | Synchronize embedded audio with video |

**Implementation notes:**
- FLV container parsing is complete - extracts all video/audio tags
- Full video playback requires codec decoders (possibly via WebAssembly FFmpeg)
- Consider linking to external video players as interim solution
- Video info (codec, duration, frames) is now available in debug panel

---

## Tweening & Animation (Low Priority) ✅

Currently implemented: Motion tweens with linear/custom easing, shape tweens, rotation tweens (CW/CCW), scale tweens, color transform tweening

### Implementation Details

| Feature | Status | Notes |
|---------|--------|-------|
| **Classic Tween** | ✅ | XFL `tweenType="motion"` fully supported |
| **Motion Path** | ✅ | `motionTweenOrientToPath` parsed and rendered |
| **Orient to Path** | ✅ | Instance rotates to follow motion direction |
| **Rotation Tweens** | ✅ | CW/CCW rotation with `motionTweenRotateTimes` count |
| **Scale Tweens** | ✅ | `motionTweenScale` parsed, scale interpolation via matrix decomposition |
| **Color Transform Tweening** | ✅ | Full interpolation of all colorTransform values (alpha, RGB multipliers and offsets) |

**JPEXS easing:**
```java
// Ease value: -100 to 100
// Negative = ease in
// Positive = ease out
// Calculated via Bezier curves
```

---

## Interactive Elements (Low Priority)

Currently implemented: Button symbols show first frame (up state), frame labels are parsed, hit areas detected

### Implementation Details

| Feature | Status | Notes |
|---------|--------|-------|
| **Frame Labels** | ✅ | Parsed from `name` and `labelType` attributes |
| **Button States** | ✅ | Up, Over and Down follow the pointer |
| **Mouse Events** | ✅ | Press, release, release outside, rollover, rollout on buttons and on clips with handlers (`src/script-runtime.ts`) |
| **Hit Area** | ✅ | Detected from frame 4 or "hit" labeled frame, visualized in debug mode |
| **MovieClip Independence** | ✅ | Each instance has independent playhead, auto-advances during playback |
| **Scenes** | ✅ | Multiple scenes with navigation, global frame seeking, auto-advance |
| **Frame Scripts** | ⚠️ | Timeline commands and simple mouse handlers run (`src/timeline-script.ts`); everything else is skipped |

### Hit Area Implementation

Button hit areas are detected in two ways:
1. **Frame 4** - Standard Flash button timeline (Up, Over, Down, Hit)
2. **"hit" label** - Frame with label "hit" or "_hit"

In debug mode:
- Hit areas are rendered with a semi-transparent cyan overlay
- Click detection uses the hit area shape for buttons
- Console shows "BUTTON-HIT-AREA" type when clicking on hit areas

### Scene Support Implementation

Multiple scenes (DOMTimeline elements in XFL) are now fully supported:

**Playback Features:**
- Scenes play sequentially - when one scene ends, playback auto-advances to the next
- Loop back to first scene after the last scene completes
- Stream audio restarts when transitioning between scenes

**Navigation:**
- `nextScene()` / `prevScene()` - Navigate between scenes (wraps at boundaries)
- `goToScene(index)` - Jump to specific scene by index
- `seekToGlobalFrame(frame)` - Seek to any frame across all scenes
- `getSceneNames()` - Get list of scene names for UI

**UI Controls:**
- Scene navigation buttons appear when document has multiple scenes
- Scene info display shows current scene number and name
- Timeline scrubber spans all scenes with global frame progress
- Keyboard shortcuts: PageUp (prev scene), PageDown (next scene)

**State Tracking:**
- `currentScene` - Current scene index (0-based)
- `totalScenes` - Total number of scenes
- `sceneName` - Name of current scene
- `globalFrame` - Frame index across all scenes
- `globalTotalFrames` - Total frames across all scenes

### keyMode Values (Reference)

Frame keyMode indicates the type of keyframe:
```
9728  = Normal keyframe
17922 = Keyframe with motion tween
22017 = Keyframe with shape tween
8195  = Blank keyframe
```

**Note:** These values are parsed but not used functionally - the `tweenType` attribute determines actual behavior.

---

## Symbol Instance Features (Low Priority) ✅

Currently implemented: Matrix, transformationPoint, loop mode, firstFrame, lastFrame, filters, colorTransform, blendMode, isVisible, centerPoint3D

### Implementation Details

| Feature | Status | Notes |
|---------|--------|-------|
| **Visible** | ✅ | `isVisible="false"` skips rendering |
| **Last Frame** | ✅ | Limits playback range for graphic symbols |
| **Center Point 3D** | ✅ | Parsed (2D rendering only) |
| **3D Transform** | ✅ | Perspective projection for rotationX/Y/Z and z-depth |
| **Cache as Bitmap** | ✅ | Renders to offscreen canvas for reuse |
| **Silent Sound Sync** | ❌ | Not implemented |
| **Accessibility** | ❌ | Not implemented |
| **Tracking as Menu** | ❌ | Not implemented |

---

## Text Features (Low Priority) ✅

Currently implemented: Characters, alignment, size, lineHeight, face, fillColor, bold, italic, letterSpacing, underline, indent, leftMargin, rightMargin, url, target, characterPosition (subscript/superscript)

### Implementation Details

| Feature | Status | Notes |
|---------|--------|-------|
| **Underline** | ✅ | Rendered with `ctx.strokeStyle` line below text |
| **URL/Hyperlinks** | ✅ | Parsed and stored (click handling not implemented) |
| **Indent** | ✅ | First-line paragraph indent in twips |
| **Left/Right Margin** | ✅ | Affects text wrapping boundaries |
| **Target** | ✅ | Link target frame (_blank, _self, etc.) |
| **Character Position** | ✅ | Subscript/superscript with size and position adjustment |
| **Auto Kerning** | ✅ | Common kerning pairs (AV, WA, To, etc.) with adjustments |
| **Per-Char Rotation** | ✅ | Individual character rotation around center |

---

## Path & Edge Parsing (Low Priority) ✅

Currently implemented in `edge-decoder.ts`:
- MoveTo (`!`), LineTo (`|`), QuadraticCurveTo (`[`), ClosePath (`/`)
- Cubic bezier via `(;...);` and `(anchor;...);` formats
- Hex coordinate encoding (`#XX.YY` with two's complement for negatives)
- Style indicators (`S`) parsed and tracked
- Auto-close paths when end matches start
- Debug logging option for edge decoding

### Implementation Details

| Feature | Status | Notes |
|---------|--------|-------|
| **Mid-Path Style Changes** | ✅ | `Sn` token tracked; style from XML Edge attributes is authoritative |
| **Absolute Coordinates** | ✅ | XFL uses absolute coords (SWF delta coords are converted) |
| **EndShapeRecord** | N/A | Implicit in XFL format (not needed) |
| **Edge Debug Logging** | ✅ | Toggle in debug panel; logs command counts to console |

### Experimental Features (Debug Panel)

These features are disabled by default and can be enabled in the debug panel. They may break rendering of some FLA files:

| Feature | Description |
|---------|-------------|
| **Implicit MoveTo** | Adds implicit moveTo command after close path (`/`) when drawing commands follow |
| **Edge Splitting** | Splits edges into multiple segments when mid-path style changes (`Sn`) are encountered |

**Note:** Style changes via `S` tokens are tracked by `decodeEdgesWithStyleChanges()`. Edge splitting can be enabled experimentally but XML `fillStyle0/1` and `strokeStyle` attributes on Edge elements are the authoritative source for styles.

### Shape Record Types (SWF Internal)

JPEXS handles these record types internally:
```
SHAPERECORD (base)
├── StraightEdgeRecord   → XFL: | x y
├── CurvedEdgeRecord     → XFL: [ cx cy x y
├── StyleChangeRecord    → XFL: ! x y (moveTo) + style changes
└── EndShapeRecord       → (implicit in XFL)
```

**XFL Edge Format Reference:**
```
!x y           MoveTo (absolute, in twips ÷20 for pixels)
|x y           LineTo
[cx cy x y     QuadraticCurveTo (control + end point)
/              ClosePath
Sn             Style change (n = style index)
(;...);        Cubic bezier segment
#XX.YY         Hex coordinate (signed int.fraction)
```

---

## Layer Features (Low Priority)

Currently implemented: normal, guide, folder, camera, mask, masked layers with visibility, outline, transparency

### Missing Features

| Feature | XFL Reference | Description |
|---------|---------------|-------------|
| **Layer Height** | `DOMLayer.heightMode`, `DOMLayer.height` | Custom layer height in timeline |
| **Layer Color (Outline)** | `DOMLayer.outlineColor` | Custom outline color for editor |
| **Auto-Named Layers** | `DOMLayer.autoNamed` | System-generated layer names |
| **Current Frame** | `DOMLayer.current` | Current editing frame marker |
| **Animation Type** | `DOMLayer.animationType` | IK/armature animation mode |

**Note:** Most layer features are editor-only and don't affect playback rendering.

---

## Shape Handling (Low Priority) ✅

Currently implemented: Edge paths, fill styles, stroke styles, path area calculation, fill side correction, shape fixer, duplicate edge removal

### Implementation Details

| Feature | Status | Notes |
|---------|--------|-------|
| **Path Area Calculation** | ✅ | Shoelace formula for winding determination |
| **Fill Side Correction** | ✅ | Auto-detect and fix inverted fill directions based on path area |
| **Shape Fixer** | ✅ | Comprehensive repair: duplicate removal, fill correction, chain connection, auto-close |
| **Duplicate Edge Removal** | ✅ | Merge edges with identical paths, combine fill/stroke styles |
| **Chain Connection** | ✅ | Connect broken edge chains with epsilon tolerance |
| **Auto-Close Paths** | ✅ | Automatically close paths that nearly return to start |
| **Morph Shape Validation** | ✅ | Validate start/end shape compatibility for shape tweens |

**Shape Utilities Location:** `src/shape-utils.ts`

---

## 9-Slice Scaling (Low Priority) ✅

| Feature | Status | Notes |
|---------|--------|-------|
| **scale9Grid Parsing** | ✅ | Parses `scalingGrid` and `scalingGridRect` attributes |
| **9-slice Rendering** | ✅ | Full region-based rendering with offscreen canvas |

### Implementation Details

9-slice scaling divides the symbol into 9 regions:
```
+---+---+---+
| 1 | 2 | 3 |  Corners (1,3,7,9): No scaling
+---+---+---+
| 4 | 5 | 6 |  Edges (2,8): Horizontal scaling only
+---+---+---+  Edges (4,6): Vertical scaling only
| 7 | 8 | 9 |  Center (5): Both scales
+---+---+---+
```

**Features:**
- Renders symbol to offscreen canvas at original size
- Divides into 9 regions based on scale9Grid rectangle
- Draws each region with appropriate scaling
- Skips 9-slice when scale is approximately 1x (performance optimization)
- Handles rotation from transform matrix

---

## Performance Optimizations

| Feature | Description |
|---------|-------------|
| **Symbol Caching** | Pre-render static symbols to off-screen canvas |
| **Web Worker Parsing** | Move FLA parsing to background thread |
| **Dirty Rectangle** | Only redraw changed regions |
| **Level of Detail** | Simplify distant/small elements |

---

## Export Features ✅

| Feature | Status | Notes |
|---------|--------|-------|
| **MP4 Video** | ✅ | H.264 video with AAC audio via WebCodecs API |
| **WebM Video** | ✅ | VP9 video with Opus audio via WebCodecs API |
| **Animated GIF** | ✅ | Animated GIF export using gifenc library |
| **PNG Sequence** | ✅ | Export frames as numbered PNGs in ZIP file |
| **Single Frame PNG** | ✅ | Export individual frame as PNG |
| **Single Frame SVG** | ✅ | Export individual frame as vector SVG |
| **Sprite Sheet** | ✅ | Texture atlas with JSON metadata for game engines |

**Notes:**
- PNG sequence export supports custom frame prefix, padding, and frame range
- Video export includes audio mixing for stream sync sounds
- Sprite sheet exports PNG atlas + JSON metadata (compatible with Phaser, PixiJS, etc.)

---

## References

### JPEXS Source Files

| Component | Path |
|-----------|------|
| XFL Converter | `libsrc/ffdec_lib/src/com/jpexs/decompiler/flash/xfl/XFLConverter.java` |
| Fill Styles | `libsrc/ffdec_lib/src/com/jpexs/decompiler/flash/types/FILLSTYLE.java` |
| Line Styles | `libsrc/ffdec_lib/src/com/jpexs/decompiler/flash/types/LINESTYLE2.java` |
| Gradients | `libsrc/ffdec_lib/src/com/jpexs/decompiler/flash/types/GRADIENT.java` |
| Filters | `libsrc/ffdec_lib/src/com/jpexs/decompiler/flash/types/filters/` |
| Sound Formats | `libsrc/ffdec_lib/src/com/jpexs/decompiler/flash/types/sound/SoundFormat.java` |
| Video | `libsrc/ffdec_lib/src/com/jpexs/decompiler/flash/xfl/MovieBinDataGenerator.java` |
| Easing | `libsrc/ffdec_lib/src/com/jpexs/decompiler/flash/xfl/EasingDetector.java` |
| Image Binary | `libsrc/ffdec_lib/src/com/jpexs/decompiler/flash/xfl/LosslessImageBinDataReader.java` |
| Shape Fixer | `libsrc/ffdec_lib/src/com/jpexs/decompiler/flash/xfl/shapefixer/` |

### SWF Specification

- [SWF File Format Specification](https://www.adobe.com/content/dam/acom/en/devnet/pdf/swf-file-format-spec.pdf) (Adobe)
- [XFL Format Reference](https://help.adobe.com/en_US/flash/cs/extend/WS5b3ccc516d4fbf351e63e3d118a9024f3f-7ff7CS5.html) (Adobe)
