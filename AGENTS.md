# FLA Viewer - Agent Documentation

## FLA/XFL Format Specification

FLA files (Adobe Animate/Flash Professional) are ZIP archives containing XML files in the XFL (XML-based FLA) format.

### Archive Structure

```
.fla (ZIP archive)
├── DOMDocument.xml          # Main document definition
├── PublishSettings.xml      # Export/publish configuration
├── MobileSettings.xml       # Mobile platform settings
├── META-INF/
│   └── metadata.xml         # XMP metadata (creation date, tools, etc.)
├── LIBRARY/                  # Symbol definitions
│   ├── Symbol1.xml
│   ├── Symbol2.xml
│   └── ...
└── bin/
    └── SymDepend.cache      # Symbol dependency cache
```

### DOMDocument.xml Structure

```xml
<DOMDocument xmlns="http://ns.adobe.com/xfl/2008/"
    width="1920"
    height="1080"
    frameRate="25"
    backgroundColor="#BEEEFD"
    currentTimeline="1">

    <folders>...</folders>           <!-- Library folders -->
    <media>...</media>               <!-- External media (video, audio) -->
    <symbols>                        <!-- Symbol library references -->
        <Include href="Symbol.xml" itemID="xxx" lastModified="timestamp"/>
    </symbols>
    <timelines>                      <!-- Main stage timeline -->
        <DOMTimeline name="Scene 1">
            <layers>...</layers>
        </DOMTimeline>
    </timelines>
</DOMDocument>
```

### Layer Structure

```xml
<DOMLayer name="LayerName"
    color="#FF4F4F"           <!-- Layer color in timeline UI -->
    visible="true"            <!-- Layer visibility -->
    locked="false"            <!-- Layer lock state -->
    layerType="normal"        <!-- normal | guide | folder | mask | masked | camera -->
    parentLayerIndex="2">     <!-- Parent folder index (if in folder) -->

    <frames>
        <DOMFrame index="0" duration="10" keyMode="9728">
            <elements>...</elements>
        </DOMFrame>
    </frames>
</DOMLayer>
```

### Frame Types

#### Static Frame
```xml
<DOMFrame index="0" duration="5" keyMode="9728">
    <elements>
        <DOMSymbolInstance libraryItemName="Symbol" symbolType="graphic">
            <matrix><Matrix tx="100" ty="200"/></matrix>
        </DOMSymbolInstance>
    </elements>
</DOMFrame>
```

#### Motion Tween Frame
```xml
<DOMFrame index="0" duration="10"
    tweenType="motion"
    keyMode="22017"
    acceleration="-50">        <!-- -100 to 100: negative=ease-in, positive=ease-out -->

    <tweens>
        <!-- Named ease: CreateJS-style "<base><Direction>" token. The DIRECTION is
             in the token (In/Out/InOut), NOT derived from intensity. -->
        <Ease target="all" method="cubicInOut"/>
        <!-- Legacy intensity-only ease (no method): negative=ease-in, positive=ease-out -->
        <Ease target="all" intensity="-50"/>
        <!-- OR a custom piecewise-bezier ease (3n+1 points = n cubic segments) -->
        <CustomEase target="all">
            <Point x="0" y="0"/>
            <Point x="0.333" y="0.396"/>
            <Point x="0.667" y="0.729"/>
            <Point x="1" y="1"/>
        </CustomEase>
    </tweens>
    <elements>...</elements>
</DOMFrame>
```

**Easing = CreateJS.** Adobe Animate's runtime easing *is* CreateJS `TweenJS/Ease.js`, so
match it exactly. `method` tokens are `<base><Direction>` where base ∈ {quad, cubic, quart,
quint, sine, circ, expo, back, elastic, bounce} and direction ∈ {In, Out, InOut} — strip
`InOut` before `In`/`Out` when parsing. Per-target eases exist (`target="all"|"position"|
"rotation"|"scale"|"color"|"filters"`); the spatial motion follows `all`/`position`.
Gotchas: `back` uses overshoot constant **1.7** (not Penner's 1.70158) and `backInOut`
scales it by **×1.525**; `elasticInOut` period is **0.45**. CustomEase is a multi-segment
piecewise cubic bezier (3n+1 points), not a single 4-point curve.

**Classic tween matrices** are interpolated decomposed (`interpolateDecomposed` in
`src/layer-utils.ts`): scale X/Y, skew angles and position, as the CreateJS runtime tweens
`scaleX`, `scaleY`, `rotation`, `skewX` and `skewY`. Lerping a..d instead shrinks a turning
instance (to nothing halfway through a half turn) and zooms a turning camera. The rotation
(skewY) turns the short way round, or the `motionTweenRotate="clockwise"`/`"counter-clockwise"`
way plus `motionTweenRotateTimes` whole turns; skewX turns by the same amount plus the
short-way change in the skew between them, so a half turn can't shear the instance flat.
An exact 180 degree turn with no direction set goes counter-clockwise. A mirrored instance
(negative determinant at both keys) gets a negative x scale and stays mirrored, spins
included. A tween that mirrors the instance (determinant changes sign), or runs between a
mirrored key and one scaled flat (determinant 0), is lerped entry by entry, through zero
width; between a flat key and an unmirrored one the flat key is decomposed with angle 0.
Keys at the same angle up to rounding never spin a whole extra turn. These cases are
inferred from the CreateJS runtime, not checked against Animate.

### Matrix Transform

2D affine transformation matrix: `[a c tx; b d ty; 0 0 1]`

```xml
<Matrix
    a="1.0"    <!-- scale X (default: 1) -->
    b="0.0"    <!-- skew Y (default: 0) -->
    c="0.0"    <!-- skew X (default: 0) -->
    d="1.0"    <!-- scale Y (default: 1) -->
    tx="100"   <!-- translate X (default: 0) -->
    ty="200"   <!-- translate Y (default: 0) -->
/>
```

### Symbol Instance

```xml
<DOMSymbolInstance
    libraryItemName="SymbolName"
    symbolType="graphic"           <!-- graphic | button; omitted for a movie clip -->
    loop="loop"                    <!-- loop | play once | single frame -->
    firstFrame="0"                 <!-- Starting frame for nested timeline -->
    rotationY="-25"                <!-- CS4+ 3D: rotationX/Y/Z in degrees -->
    centerPoint3DX="100"           <!-- 3D center point, parent coordinates -->
    centerPoint3DY="200"
    centerPoint3DZ="-100">         <!-- 3D depth (negative is nearer) -->

    <matrix><Matrix .../></matrix>
    <transformationPoint><Point x="0" y="0"/></transformationPoint>
    <color>                        <!-- Optional color transform -->
        <Color alphaMultiplier="0.5"/>
    </color>
</DOMSymbolInstance>
```

### Camera Layer (Ramka Pattern)

Camera movement in FLA files is often simulated using a "ramka" (frame) layer:

```xml
<DOMLayer name="ramka" color="#9933CC" locked="true">
    <frames>
        <DOMFrame index="0" duration="10" tweenType="motion" keyMode="22017">
            <elements>
                <DOMSymbolInstance libraryItemName="Ramka" symbolType="graphic">
                    <matrix>
                        <!-- Camera position/zoom: scale for zoom, tx/ty for pan -->
                        <Matrix a="1.0" d="1.0" tx="100" ty="50"/>
                    </matrix>
                </DOMSymbolInstance>
            </elements>
        </DOMFrame>
    </frames>
</DOMLayer>
```

The camera layer contains a symbol that represents the viewport. Detection criteria (ALL must be met):
1. **Layer name** indicates camera: `ramka`, `camera`, `cam`, `viewport`, or contains "camera"/"viewport"
2. **Layer is non-rendering**: `layerType="guide"` OR `visible="false"` OR `outline="true"`
3. **Single symbol**: Layer contains exactly one symbol instance in its first frame
4. **Centered transformation point**: Symbol's transformation point is near document center
   - Uses **per-axis tolerances**: 15% of width for X, 15% of height for Y
   - Important for non-square aspect ratios (e.g., 3840x1080 ultrawide)
   - Example: For 3840x1080, toleranceX=576px, toleranceY=162px

To render content from the camera's perspective:
1. Detect camera layer using the criteria above
2. Get the symbol's transform matrix at current frame (with tween interpolation)
3. Apply the **inverse** transform to all other content

### Native Camera (Animate CC 2017+)

Animate's own camera is a layer type, not a naming convention (`src/native-camera.ts`):

```xml
<DOMTimeline name="Scene 1" cameraLayerEnabled="true" layerDepthEnabled="true">
  <layers>
    <DOMLayer name="Camera" color="#0099FF" autoNamed="false" layerType="camera">
      <frames><DOMFrame index="0" duration="20" keyMode="9728"><elements>
        <DOMSymbolInstance libraryItemName="__Camera__" name="___camera___instance" isVisible="false">
          <matrix><Matrix a="0.5" d="0.5" tx="275" ty="200"/></matrix>
          <transformationPoint><Point/></transformationPoint>
        </DOMSymbolInstance>
      </elements></DOMFrame></frames>
    </DOMLayer>
    <DOMLayer name="hud" attachedToCamera="true">...</DOMLayer>
```

- `__Camera__` is a stage-sized rectangle centered on its origin, so the default camera is a
  translation to the stage center. Every layer not `attachedToCamera` is drawn through
  `translate(stageCenter) * inverse(cameraMatrix)`: camera scale 0.5 is 200% zoom, and the
  view turns opposite to the instance's rotation. This is the HTML5 runtime's
  `_applyLayerZDepth` / `AdobeAn.VirtualCamera`, checked against the published `.js` of real
  files (eliasku/animate-tests `camera_layer`, dailybruin `lessons-in-laughter`).
- Camera keyframes tween like any classic tween (`getCameraTransform`). The camera layer is a
  reference layer (never drawn) and is not offered as a follow camera; while it is active the
  ramka auto-detection above is not applied. A timeline marked `cameraLayerEnabled="false"`
  ignores its camera layer (defensive: real files with a camera write `"true"`).
- Main timeline only, as in the runtime. Masks clip in their own layer's view
  (`renderMaskGroup`). Follow camera mode keeps every layer's view and depth stacking, and
  follows the ramka where its own layer view puts it (so under a 200% native zoom a ramka
  framing the stage shows the stage at its own size); it centers on the ramka matrix times
  its transformation point, turned with the ramka and the camera view, but does not undo
  their rotation. The SVG exporter uses the camera
  keyframe's matrix without tweening.

**Layer depth (Animate 2019+).** `layer.setZDepthAtFrame` is saved as `frameZDepth` on the
layer's keyframes (absent is 0; negative is nearer). The runtime (`_applyLayerZDepth`,
`_getProjectionMatrix`, `___GetDepth___`) draws each main-timeline layer through
`P(z) * cameraView`, where `P(z)` scales about the stage center by `f / (f + z)` with the fixed
`f = 528.25` (`LAYER_DEPTH_FOCAL_LENGTH`) and `z` is the layer's depth minus the camera's
(attached layers: their own depth, no camera). So near layers grow and pan faster (parallax);
at `z <= -f` the layer is behind the camera and not drawn. Root layers are re-stacked by depth,
furthest first, stable for equal depths; an attached layer sorts at `2 * depth + cameraDepth`
when the camera has a depth. Depth tweens linearly across a classic tween (the published code
is `Tween.get(layer).to({depth: -39}, 71)` for `frameZDepth="-3"` -> `"-39"` over 71 frames).
Checked against joao-cesar/adobe `parallax_effect` and dailybruin `lessons-in-laughter`.

### Video Instance

```xml
<DOMVideoItem name="video.flv"
    itemID="xxx"
    sourceExternalFilepath="./video.flv"
    videoDataHRef="M 3 123456.dat"    <!-- Binary video data in bin folder -->
    videoType="h263 media"
    fps="25"
    width="320"
    height="240"
    length="4.08"/>                   <!-- Duration in seconds -->

<DOMVideoInstance
    libraryItemName="video.flv"
    frameRight="6400"                 <!-- Width in twips (÷20 for pixels) -->
    frameBottom="4800">               <!-- Height in twips (÷20 for pixels) -->
    <matrix><Matrix .../></matrix>
</DOMVideoInstance>
```

### Group Element

Groups contain multiple shapes or symbol instances as members:

```xml
<DOMGroup>
    <members>
        <DOMShape>...</DOMShape>
        <DOMShape>...</DOMShape>
        <DOMSymbolInstance>...</DOMSymbolInstance>
        <DOMGroup>                    <!-- Groups can be nested -->
            <members>...</members>
        </DOMGroup>
    </members>
</DOMGroup>
```

### Shape Definition

```xml
<DOMShape isFloating="true">
    <matrix><Matrix .../></matrix>

    <fills>
        <FillStyle index="1">
            <SolidColor color="#FF6C00" alpha="1"/>
        </FillStyle>
        <FillStyle index="2">
            <LinearGradient>
                <matrix><Matrix .../></matrix>
                <GradientEntry color="#FF0000" ratio="0"/>
                <GradientEntry color="#0000FF" ratio="1"/>
            </LinearGradient>
        </FillStyle>
    </fills>

    <strokes>
        <StrokeStyle index="1">
            <SolidStroke weight="2" caps="round" joints="round">
                <fill><SolidColor color="#000000"/></fill>
            </SolidStroke>
        </StrokeStyle>
    </strokes>

    <edges>
        <Edge fillStyle0="1" fillStyle1="2" strokeStyle="1"
              edges="!0 0|100 0[150 50 200 100!200 100"/>
    </edges>
</DOMShape>
```

### Edge Path Encoding

Edge elements can have either `edges` attribute (quadratic curves) or `cubics` attribute (cubic bezier curves). When both are present, `cubics` is preferred as it provides higher fidelity.

#### Quadratic Format (`edges` attribute)

| Command | Syntax | Description |
|---------|--------|-------------|
| `!` | `!x y` | MoveTo (start new subpath) |
| `\|` | `\|x y` | LineTo |
| `[` | `[cx cy x y` | QuadraticCurveTo (control point + end point) |
| `/` | `/x y` | LineTo (CS3+ "general line"); a bare `/` with no coordinates is ClosePath |
| `S` | `Sn` | Style change indicator (followed by style index) |

#### Cubic Format (`cubics` attribute)

| Command | Syntax | Description |
|---------|--------|-------------|
| `!` | `!x y` | MoveTo (same as edges) |
| `(;` | `(;c1x,c1y c2x,c2y ex,ey ...` | Start cubic segment |
| *(coords)* | `c1x,c1y c2x,c2y ex,ey` | Cubic bezier (ctrl1, ctrl2, end) |
| `q`/`Q` | `qx y` or `Qx y` | Quadratic approximation (ignored) |
| `);` | `);` | End cubic segment |

Example cubics string:
```
!-232 8085(;-251,8170 -267,8255 -281,8340q-232 8085Q-260 8212);
```
Decodes to:
1. MoveTo(-232/20, 8085/20) = MoveTo(-11.6, 404.25)
2. CubicCurveTo(c1: -251/20,8170/20, c2: -267/20,8255/20, end: -281/20,8340/20)
3. (q/Q tokens are quadratic approximations, skipped when cubics data is available)

#### Coordinate Encoding

Coordinates can be:
- **Decimal**: `100.5`, `-200.25` (in TWIPS, divide by 20 for pixels)
- **Hex-encoded**: `#XX.YY` where XX is hex integer, YY is hex fraction
  - Example: `#D0.3A` = 208 + (58/256) = 208.2265625
  - Signed values use two's complement for values > 0x7FFF

#### Example Edge String (quadratic)
```
!-226.5 229.5[-257.90625 #D0.3A -285 176!-285 176[-335 117 -341 40
```
Decodes to:
1. MoveTo(-226.5, 229.5)
2. QuadraticCurveTo(control: -257.90625, 208.23, end: -285, 176)
3. MoveTo(-285, 176)
4. QuadraticCurveTo(control: -335, 117, end: -341, 40)

### Fill Styles in Edges

- `fillStyle1`: Fill on the **LEFT** side of the edge direction — contributed
  FORWARD (as-written) when stitching that fill's contour.
- `fillStyle0`: Fill on the **RIGHT** side of the edge direction — contributed
  REVERSED (the edge's point list is flipped) when stitching that fill's contour.
- This matches the canonical SWF / Ruffle convention (`render/src/shape_utils.rs`:
  `fill_style_1` = left/forward, `fill_style_0` = right/reversed via `flip()`) and
  the renderer in `src/renderer.ts` (`getOrComputeShapePaths` reverses `fillStyle0`
  contributions via `reverseCommands`).
- Used for complex shapes with holes (nonzero winding rule).

---

## Completed Features

- [x] **Camera Layer Support**: Simulated camera via viewport layer pattern
  - Generic detection: non-rendering layer + single symbol + center transformation point
  - Applies inverse transform for camera pan/zoom
  - Supports motion tween interpolation for smooth camera movements

- [x] **Native Camera** (Animate CC 2017+): `layerType="camera"` pan, zoom and rotation;
  `attachedToCamera` layers stay fixed (see "Native Camera" above)
- [x] **Layer Depth** (Animate 2019+): `frameZDepth` perspective scale, parallax with the
  camera, and stacking by depth

- [x] **Video Instance Support**: Placeholder rendering for DOMVideoInstance
  - Parses video dimensions and position
  - Renders placeholder rectangle with play button icon

- [x] **Group Support**: DOMGroup elements with nested members
  - Recursive parsing of nested groups
  - Shapes and symbols within groups
  - Group matrix transforms applied to children

- [x] **Cubic Bezier Edges**: Support for `cubics` attribute on Edge elements
  - Parses cubic bezier curves with control points
  - Supports both `(;...)` and `(anchor;...)` formats
  - Preferred over `edges` (quadratic) when both present
  - Ignores quadratic approximation data (q/Q tokens)

- [x] **Stroke Rendering**: SolidStroke and DashedStroke support
  - Parses stroke weight, color, caps, and joints
  - Renders stroked paths after fills
  - Supports stroke styles per edge

- [x] **Edge Path Processing**: Advanced shape path building
  - **Edge sorting algorithm**: Connects edges into proper chains for fill rendering
  - **Segment splitting**: Splits edges at internal MoveTo commands to handle disconnected segments
  - **Gap tolerance (EPSILON)**: 8px tolerance for edge connections (handles gaps in source data)
  - **Loop closing detection**: Extended 24px tolerance to find closing contributions for loops
  - **Auto-close paths**: Draws lineTo back to subpath start when chains don't close naturally
  - Uses 'nonzero' fill rule for proper winding

- [x] **Reference Layer Detection**: Automatic filtering of non-renderable layers
  - Detects by layer type: `guide`, `folder`
  - Detects by name: `ramka`, `camera`, `frame`, `cam`, `viewport`
  - Detects by structure: locked layers with single symbol near document center
  - Stores in `timeline.referenceLayers` (Set) for efficient lookup
  - Skipped during rendering to avoid visual artifacts

- [x] **3D Instances** (CS4+): `rotationX/Y/Z` about `centerPoint3DX/Y`, depth from
  `centerPoint3DZ`, in the document's perspective (`viewAngle3D`, `vanishingPoint3DX/Y`),
  linearized at the 3D center (see "3D instances" under Version-specific XFL cases)

- [x] **Bitmap Items**: DOMBitmapItem parsing from media section
  - Parses bitmap dimensions and references
  - Infrastructure for future BitmapFill support

- [x] **Shape Tweening**: MorphShape interpolation between keyframes
  - Parses `tweenType="shape"` frames with MorphShape data
  - Interpolates MorphSegment paths (startPointA/B, controlPointA/B, anchorPointA/B)
  - Supports both line and curve segments
  - Uses fill/stroke indices from segments

- [x] **Mask Layers**: Layer masking with clip paths
  - Parses `layerType="mask"` and `layerType="masked"` attributes
  - Applies clipping paths from mask layer shapes
  - Supports animated masks via `maskLayerIndex` tracking
  - Groups masked layers with their mask for proper rendering order

- [x] **Filters**: Visual effects (blur, glow, drop shadow)
  - Parses `<filters>` element on symbol instances and text
  - BlurFilter: CSS blur via `ctx.filter`
  - GlowFilter: Shadow-based glow effect with strength/color
  - DropShadowFilter: Offset shadows with angle/distance
  - Supports quality levels and alpha values

- [x] **Color Transforms**: Symbol instance color effects
  - Alpha multiplier/offset
  - RGB multipliers/offsets (redMultiplier, greenMultiplier, blueMultiplier)
  - Tint and brightness via CSS filter approximation
  - Parses `<color><Color .../></color>` element

- [x] **Blend Modes**: Layer and symbol blend modes
  - Parses `blendMode` attribute on symbol instances
  - Maps Flash blend modes to Canvas `globalCompositeOperation`
  - Supports: normal, multiply, screen, overlay, darken, lighten, hardlight, add, subtract, difference, invert, alpha, erase

- [x] **Bitmap Fills**: Shape fills with bitmap patterns
  - Parses `<BitmapFill bitmapPath="...">` in FillStyle elements
  - Applies bitmap as repeating pattern via `createPattern()`
  - Supports matrix transform for position/scale
  - Case-insensitive bitmap lookup in library

- [x] **Video Items**: Enhanced video placeholder with metadata
  - Parses `<DOMVideoItem>` from media section
  - Stores video metadata: name, fps, duration, dimensions, videoType
  - Displays metadata on video placeholders (name, resolution, fps, duration)
  - VideoItem type added to FLADocument

---

## Remaining TODOs

Done since this list was first written: gradient fills, 9-slice scaling, text, sound,
frame labels and scenes, independent MovieClip playheads, zoom and pan, layer visibility
toggles (debug panel), export (MP4, WebM, GIF, PNG, SVG, sprite sheet), variable-width
strokes and the Vitest suite. What is still open:

- [ ] **Scripts**: only timeline commands and simple mouse handlers run (see "Frame scripts and
  buttons" below); binary FLAs other than Flash MX and MX 2004 keep no scripts, and binary
  instance scripts (`on()` on a button) are not read
- [ ] **Web Worker parsing**: parsing runs on the main thread and blocks the UI on large files
- [ ] **Symbol caching**: only `cacheAsBitmap` instances are cached; static symbols are redrawn
- [ ] **Timeline UI**: keyframe markers, layer thumbnails, onion skinning
- [ ] **Error reporting**: parse failures are logged to the console, not shown to the user
- [ ] **Embedded video**: frame-accurate seeking and drawing native MP4/WebM into exports (needs
  WebCodecs `VideoDecoder`); VP6 FLV video is not decoded (Sorenson H.263 is, see issue #57)
- [ ] **Binary FLA**: tweens, frame labels, sounds (see "Pre-CS5 binary FLA" below)
- [ ] **IK / bone armatures**: XFL pose layers play Flash's baked per-frame matrices (see
  "IK pose layers" below); nothing solves IK, so a span whose matrix list is missing or
  doesn't fit holds its first pose. Binary (pre-CS5) FLAs don't decode armatures.
- [ ] **Object motion tweens**: Custom and RandomSquareWave time maps fall back to linear
  (no saved Custom time map was found to show how its curve is stored; PSM's Random draws
  unseeded levels), and AdjColor filter curves and the gradient/type of gradient filters are
  not animated
- [ ] **Art/pattern brushes** draw as plain strokes. The brushes themselves are saved in
  `PaintBrushDefinitions.xml` (included from `<brushdefinitions>`), but no saved stroke that
  uses one has been found, so how a stroke refers to its brush is unknown
- [ ] **Native camera**: color effects (tint, color filter) are not applied (how they are
  saved is unverified); the SVG exporter does not tween the camera
- [ ] **Layer depth**: the camera's own depth is read from the camera layer's `frameZDepth`
  (inferred; no real file with a nonzero camera depth found); eased depth tweens are linear;
  depth inside symbols and the runtime's size-locked `layerDepth` (always 0 in the published
  samples) are ignored; a mask group stacks at the mask layer's depth (unverified)
- [ ] **3D instances**: drawn with an affine approximation of the perspective (no keystone:
  the far side is as tall as the near side); the SVG exporter, masks and layer-parenting rigs
  use the plain 2D matrix; `matrix3D` is not read (see "3D instances" below); a 3D instance
  nested in a `cacheAsBitmap` or 9-slice symbol projects from the wrong stage position; a 3D
  instance inside another is projected twice, its depth not turned by the parent's rotation;
  an object tween that animates `Rotation_Z` on a 3D instance turns its matrix and the 3D
  rotation also applies the saved `rotationZ` (unverified against Flash)

`TODO.md` has the detailed feature-by-feature status against JPEXS; `review.md` is an
older code review checklist.

---

## Attribute Reference

### Handled Attributes

| Element | Attribute | Usage |
|---------|-----------|-------|
| DOMDocument | `width`, `height` | Canvas dimensions |
| DOMDocument | `frameRate` | Playback speed |
| DOMDocument | `backgroundColor` | Canvas background |
| DOMDocument | `viewAngle3D`, `vanishingPoint3DX`, `vanishingPoint3DY` | 3D perspective (`src/transform-3d.ts`) |
| DOMLayer | `name`, `color`, `visible`, `locked` | Layer metadata |
| DOMLayer | `layerType` | normal/guide/folder detection, reference layer filtering |
| DOMLayer | `outline` | Camera layer detection |
| DOMLayer | `parentLayerIndex` | Folder hierarchy |
| DOMLayer | `layerType="camera"`, `attachedToCamera` | Native camera (`src/native-camera.ts`) |
| DOMTimeline | `cameraLayerEnabled` | Native camera on/off |
| DOMFrame | `frameZDepth` | Layer depth (`src/native-camera.ts`) |
| DOMFrame | `index`, `duration`, `keyMode` | Frame timing |
| DOMFrame | `tweenType`, `acceleration` | Motion tween |
| DOMSymbolInstance | `libraryItemName`, `symbolType` | Symbol reference |
| DOMSymbolInstance | `loop`, `firstFrame` | Playback mode |
| DOMSymbolInstance | `centerPoint3DX`, `centerPoint3DY` | 3D transform center |
| DOMSymbolInstance | `rotationX`, `rotationY`, `rotationZ`, `centerPoint3DZ` | 3D rotation and depth |
| Matrix | `a`, `b`, `c`, `d`, `tx`, `ty` | 2D transforms |
| Point | `x`, `y` | Coordinates |
| Edge | `fillStyle0`, `fillStyle1`, `strokeStyle` | Style indices |
| Edge | `edges` | Quadratic path data |
| Edge | `cubics` | Cubic bezier path data |
| FillStyle | `index` | Style reference |
| SolidColor | `color`, `alpha` | Fill color |
| LinearGradient | GradientEntry children | Gradient colors |
| StrokeStyle | `index` | Style reference |
| SolidStroke | `weight`, `caps`, `joints` | Stroke properties |
| WidthMarker | `position`, `left`, `right`, `type` | Variable-width stroke profile |
| SolidStroke/fill | `SolidColor` | Stroke color |
| DOMBitmapItem | `name`, `href`, `frameRight`, `frameBottom` | Bitmap metadata |
| DOMVideoInstance | `libraryItemName`, `frameRight`, `frameBottom` | Video placeholder |

### Ignored Attributes (intentionally skipped - editor state)

| Element | Attribute | Reason |
|---------|-----------|--------|
| Include | `loadImmediate`, `itemIcon`, `lastModified` | Editor metadata |
| DOMLayer | `autoNamed`, `current`, `isSelected`, `useOutlineView` | Editor state |
| DOMShape | `isFloating`, `objectSpaceBounds`, `selected` | Editor state |
| DOMShape | `isDrawingObject` | Drawing object mode (rare) |
| DOMSymbolInstance | `selected` | Editor selection state |
| DOMGroup | `selected` | Editor selection state |

### Not Implemented (affects rendering)

| Element | Attribute | Impact |
|---------|-----------|--------|
| DOMFrame | `motionTweenSnap` | Snapping (editor behavior) |
| SolidStroke / DashedStroke | `scaleMode` | Parsed, but stroke width is not adjusted for scaling |

### Now Implemented

| Element | Attribute | Status |
|---------|-----------|--------|
| filters | BlurFilter, GlowFilter, DropShadowFilter | ✓ Implemented |
| blendMode | normal, multiply, screen, overlay, etc. | ✓ Implemented |
| Color (transform) | alphaMultiplier, RGB multipliers/offsets | ✓ Implemented |
| MorphShape | shape tweening via MorphSegments | ✓ Implemented |
| layerType | mask, masked | ✓ Implemented |
| BitmapFill | bitmapPath, matrix transform | ✓ Implemented |
| DOMVideoItem | name, fps, duration, videoType, dimensions | ✓ Implemented |

---

## Internal Data Structures

### Timeline
```typescript
interface Timeline {
  name: string;
  layers: Layer[];
  totalFrames: number;
  cameraLayerIndex?: number;      // Index of detected camera layer
  nativeCameraLayerIndex?: number; // Animate's own camera layer (layerType="camera")
  referenceLayers: Set<number>;   // Indices of non-renderable layers (guide/folder/camera)
}
```

### Edge Contribution (for fill path building)
```typescript
interface EdgeContribution {
  commands: PathCommand[];
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}
```

Edge contributions are collected per fill style, then sorted into connected chains using:
1. Greedy connection (find closest next segment within EPSILON)
2. Loop closing (find segment that closes back to chain start with extended tolerance)
3. Auto-close (draw lineTo back to start when chain doesn't close naturally)

---

## File References

| File | Purpose |
|------|---------|
| `src/types.ts` | TypeScript interfaces for FLA data structures |
| `src/fla-parser.ts` | ZIP extraction, XML parsing, bitmaps, sounds, video, reference layer detection; routes OLE2 files to the binary parser |
| `src/edge-decoder.ts` | XFL edge path format decoder (quadratic and cubic) |
| `src/shape-utils.ts` | Shape repair and path helpers |
| `src/primitive-shapes.ts` | Outlines for rectangle/oval primitive shapes |
| `src/variable-width-stroke.ts` | Outlines for variable-width strokes (width profiles) |
| `src/motion-object.ts` | CS4+ object motion tweens (`<AnimationCore>`) |
| `src/ik-pose.ts` | IK pose spans (Bone tool armatures): baked per-frame matrices |
| `src/symbol-loop.ts` | Graphic symbol loop modes (frame an instance shows) |
| `src/xfl-folder.ts` | Uncompressed XFL folders |
| `src/path-utils.ts` | Library path normalization |
| `src/symbol-cycles.ts` | Drops placements that would make a symbol contain itself (both parsers) |
| `src/layer-utils.ts` | Layer visibility cascade, mask membership, rig parent lookup (shared by renderer and exporter) |
| `src/native-camera.ts` | Animate's native camera and layer depth: per-layer stage views and stacking (shared by renderer and SVG exporter) |
| `src/transform-3d.ts` | CS4+ 3D instances: rotation, document perspective, linearized projection |
| `src/renderer.ts` | Canvas 2D rendering engine, edge sorting, path building, masks, rig transforms |
| `src/player.ts` | Timeline playback, scenes, audio sync, zoom/pan, mouse input for buttons |
| `src/timeline-script.ts` | Safe subset of frame/instance scripts: timeline commands and mouse handlers (never evaluated) |
| `src/script-runtime.ts` | Runs compiled scripts on the main timeline, movie clips and buttons |
| `src/binary-frame-scripts.ts` | Frame scripts in binary (pre-CS5) FLA streams |
| `src/video-exporter.ts` | MP4/WebM (WebCodecs), GIF, PNG sequence, PNG/SVG frame, sprite sheet export |
| `src/adpcm-decoder.ts` | SWF ADPCM audio decoder |
| `src/flv-parser.ts` | FLV metadata parser |
| `src/embedded-video.ts` | Embedded FLV video `.dat` parser, frame seeking |
| `src/sorenson-h263.ts` | Sorenson Spark (H.263) decoder; VLC tables in `src/h263-tables.ts` |
| `src/ole2-reader.ts` | OLE2 / Compound File Binary reader |
| `src/binary-fla-parser.ts` | Pre-CS5 binary FLA entry point |
| `src/binary-fla-structure.ts`, `src/binary-shape-decoder.ts`, `src/binary-instance-decoder.ts`, `src/binary-timeline-decoder.ts` | Binary FLA layers, shapes, instances, keyframes |
| `src/binary-carchive.ts`, `src/binary-flash-string.ts`, `src/binary-cpic-*.ts`, `src/binary-native-timeline.ts` | Binary FLA object reading; second timeline walker (CS3/CS4) |
| `src/sample-generator.ts` | Built-in sample FLA |
| `src/main.ts` | Application entry point and UI |
| `src/bundled-fonts.ts` | Web fonts shipped with the app (`@fontsource`), loaded for FLA text |
| `src/pwa.ts` | Service worker registration and update/offline notice (worker generated by `vite-plugin-pwa` in `vite.config.ts`) |
| `src/__tests__/` | Vitest tests (browser mode, Chromium) and fixtures |
| `scripts/` | Fixture generators and probe scripts |

## Development

- `npm run dev` (port 3000), `npm run build` (`tsc` + Vite), `npm test`.
- Tests run in real Chromium via `@vitest/browser-playwright`; run `npx playwright install chromium` first.
- CI: `.github/workflows/test.yml` on PRs; `deploy.yml` publishes `dist/` to GitHub Pages on push to `master`.
- Two Vitest projects: `browser` (everything) and `node` (`*.node.test.ts`). `offline.node.test.ts` builds
  with the Pages base path and as `build:relative` (served from `/any/folder/`), serves it, closes the server and checks the app still runs from the service
  worker cache and never contacts another origin.
  `update.node.test.ts` serves a build like GitHub Pages (`max-age=600`), deploys a second build and
  checks that cached tabs are offered it, switch on Reload (other tabs are told, not reloaded) and get it
  on the next visit after "Later" once every tab is closed (both builds). Both use
  `src/__tests__/helpers/static-app.ts`. A page not on http(s) (`file://`, app wrappers) skips the
  service worker (`canUseServiceWorker` in `src/pwa.ts`).
- **Offline-first.** The app must make no runtime requests to other origins: no font CDNs, script CDNs or
  remote WASM. Ship assets through the bundle (npm packages or `public/`) so the service worker precaches
  them. Fonts go in `src/bundled-fonts.ts`. Lazily imported chunks are precached too; keep
  `registerType: 'prompt'` so an open tab never loses the chunks of the build it started with.

## External Resources

- [XFL Format Reference (Adobe)](https://help.adobe.com/en_US/flash/cs/extend/WS5b3ccc516d4fbf351e63e3d118a9024f3f-7ff7CS5.html)
- [SWF File Format Specification](https://www.adobe.com/content/dam/acom/en/devnet/pdf/swf-file-format-spec.pdf)
- [Canvas 2D API (MDN)](https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D)
- [JPEXS Free Flash Decompiler](https://github.com/jindrapetrik/jpexs-decompiler) — authoritative for `.dat` bitmap encoding (`xfl/ImageBinDataGenerator.java` writer, `xfl/LosslessImageBinDataReader.java` reader) and XFL export.
- [CreateJS TweenJS `Ease.js`](https://github.com/CreateJS/TweenJS/blob/master/src/tweenjs/Ease.js) — Animate's runtime easing; the definition of every `<Ease method>` token.
- [eddiemoore/fla-decoder](https://github.com/eddiemoore/fla-decoder) — reverse-engineered pre-CS5 **binary** FLA format ("not 100%"). ⚠️ Its bitmap channel order has the same red/blue bug as the JPEXS reader's variable names — verify against the JPEXS *writer*.
- [MS-CFB (Compound File Binary)](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-cfb/) — the OLE2 container used by pre-CS5 binary FLAs.


## Adobe FLA Bitmap Format (.dat files in bin/)

Reference: [JPEXS Free Flash Decompiler](https://github.com/jindrapetrik/jpexs-decompiler) source code
- `libsrc/ffdec_lib/src/com/jpexs/decompiler/flash/xfl/ImageBinDataGenerator.java`
- `libsrc/ffdec_lib/src/com/jpexs/decompiler/flash/xfl/LosslessImageBinDataReader.java`

### File Types in bin/ Folder

The bin/ folder can contain multiple file types identified by magic bytes:

| Magic Bytes | Format | Description |
|-------------|--------|-------------|
| `03 05` | FLA Bitmap (32-bit) | Lossless ABGR with optional alpha |
| `03 03` | FLA Bitmap (8-bit) | Palette-indexed |
| `FF D8 FF` | JPEG | Raw JPEG image data |
| `89 50 4E 47` | PNG | Raw PNG image data |
| `FF FB` | MP3 | Audio data |

### FLA Bitmap Header Structure (32-bit: 03 05)

```
Offset  Size  Type    Field           Description
──────────────────────────────────────────────────────────────────────────
0-1     2     bytes   magic           0x03 0x05 (32-bit lossless bitmap)
2-3     2     UI16 LE rowSize         width × 4 (bytes per row)
4-5     2     UI16 LE width           Image width in pixels
6-7     2     UI16 LE height          Image height in pixels
8-11    4     UI32 LE frameLeft       Always 0
12-15   4     UI32 LE frameRight      Width in twips (÷20 = pixels)
16-19   4     UI32 LE frameTop        Always 0
20-23   4     UI32 LE frameBottom     Height in twips (÷20 = pixels)
24      1     UI8     hasAlpha        0 = no alpha, 1 = has alpha channel
25      1     UI8     variant         1 = chunked zlib; 0 may be raw pixels
26+     var           data            Chunked compressed or raw pixel data
```

### Chunked Compression Format

When `variant=1`, data is stored in chunks (max 2048 bytes each):

```
┌─────────────────────────────────────────────────────────────┐
│ [UI16 LE: chunk1 length] [chunk1 deflate data]              │
│ [UI16 LE: chunk2 length] [chunk2 deflate data]              │
│ ...                                                         │
│ [UI16 LE: 0x0000] ← terminator                              │
└─────────────────────────────────────────────────────────────┘
```

The first chunk typically starts with zlib header `78 01` (deflate, no dictionary).

### Pixel Format: A,R,G,B byte layout (byte1 = Red, byte3 = Blue)

32-bit pixels are stored with bytes in **A, R, G, B** order:
```
Byte 0: Alpha (0-255)
Byte 1: Red   (0-255)  ← Red comes before Blue
Byte 2: Green (0-255)
Byte 3: Blue  (0-255)
```

> ⚠️ **Historical bug (issue #10):** earlier docs/code called this "ABGR" and read
> byte1 as Blue / byte3 as Red, which swaps red and blue (e.g. a photo's red detail
> rendered blue). The authoritative source is the JPEXS **writer** round-trip,
> `ImageBinDataGenerator.java`: it reads a Java `TYPE_INT_ARGB` pixel and writes
> `a, (rgb>>16)&0xFF, g, rgb&0xFF` — i.e. byte1 = `(rgb>>16)` = **Red**, byte3 =
> `rgb&0xFF` = **Blue**, so on disk the layout is A,R,G,B. (The JPEXS *reader*
> `LosslessImageBinDataReader.java` uses misleadingly-named local vars `b`/`r`, but
> its bit-packing `r|(g<<8)|(b<<16)|(a<<24)` into an ARGB image still maps byte1→Red,
> byte3→Blue.) **`eddiemoore/fla-decoder` has the same red/blue bug** (it copied the
> reader's variable names into a straight RGBA emit) — do NOT use it to confirm
> channel order; the JPEXS writer is ground truth.

Canvas ImageData requires RGBA:
```typescript
rgba[dstIdx + 0] = data[srcIdx + 1];  // R ← byte 1
rgba[dstIdx + 1] = data[srcIdx + 2];  // G ← byte 2
rgba[dstIdx + 2] = data[srcIdx + 3];  // B ← byte 3
rgba[dstIdx + 3] = data[srcIdx + 0];  // A ← byte 0
```

### Alpha Premultiplication

Colors are stored **premultiplied** by alpha. When reading, unmultiply:

```typescript
// Writer (ImageBinDataGenerator.java):
if (alpha != 0 && alpha != 255) {
  alpha = alpha + 1;  // Adjustment for precision
}
color = Math.floor(color * alpha / 256);

// Reader (LosslessImageBinDataReader.java) — note the `alpha - 1`:
if (alpha > 0 && alpha < 255) {
  alpha = alpha - 1;            // pairs with the writer's `alpha + 1`
  color = Math.floor(color * 256 / alpha);
}
// and the recovered pixel's alpha channel is this `alpha - 1`, not the raw byte.
```
Omitting the `- 1` (as the original viewer code did) makes semi-transparent colors
slightly too dark and the recovered alpha 1 too high. Opaque (255) and fully
transparent (0) pixels are stored literally and unaffected.

### 8-bit Palette Mode (magic: 03 03)

When first bytes are `03 03`, the format uses palette indexing:

```
Offset  Size  Field
──────────────────────────────────────────
0-1     2     magic (03 03)
2-3     2     rowSize (bytes per PADDED row)
4-7     4     width, height (UI16 LE each)
8-23    16    frame bounds (twips)
24      1     hasAlpha
25      1     palette colour count (0 = 256) — per SWF BitmapColorTableSize
26-27   2     prefix (observed 00 00 / 01 ff; not needed to decode)
28+     N×4   palette entries, R,G,B,A (alpha LAST), N = count
...     var   palette indices, deflate-compressed (chunked, same framing as 32-bit)
```

> ✅ **8-bit layout (resolved — issue #10 follow-up).** Reverse-engineered from real files
> (`Blue in Super Mario 2.fla`) plus the SWF colormap convention (JPEXS/fla-decoder don't
> implement 8-bit). Key differences from the 32-bit path:
> - Palette is **R,G,B,A — alpha LAST, and NOT premultiplied** (the 32-bit path is
>   A,R,G,B and premultiplied). Palette **count is byte 25** (`0` means 256).
> - Indices are **deflate-compressed** with the same chunked `[UI16 len][data]…[UI16 0]`
>   framing as 32-bit (an earlier reader read them raw → decoded compressed files to garbage).
> - Inflated index data is `rowSize × height`, so rows are **padded to `rowSize`** and must
>   be strided by `rowSize`, not `width`.
> The 2-byte prefix at 26-27 is unexplained but unnecessary for decoding.

### Sample File Analysis

```
File: M 1 1635339689.dat (extracted2)
03 05           magic (32-bit lossless)
00 40           rowSize = 0x4000 = 16384 (4096 × 4 bytes)
00 10           width = 0x1000 = 4096 pixels
56 02           height = 0x0256 = 598 pixels
00 00 00 00     frameLeft = 0
00 40 01 00     frameRight = 0x00014000 = 81920 twips (4096 px)
00 00 00 00     frameTop = 0
b8 2e 00 00     frameBottom = 0x00002eb8 = 11960 twips (598 px)
01              hasAlpha = 1 (true)
01              variant = 1 (chunked compression)
00 08           chunk length = 0x0800 = 2048 bytes
78 01           zlib header (deflate, no dict)
...             compressed A,R,G,B pixel data
```

### Implementation Notes

- Extra bytes beyond `width × height × 4` are trailing padding (truncate)
- A variant-0 payload with exactly `width × height × 4` pixel bytes, plus at
  most three verified zero alignment bytes, is a raw A,R,G,B pixel plane;
  never send those arbitrary pixel bytes to a deflate decoder
- Prefer bounded native `DecompressionStream('deflate-raw')` for large valid
  streams, with an equivalently bounded pako path retained for compatibility
  and recovery fallbacks. Every inflate path stops at `max(w*h*4, rowSize*h) +
  64 KB` and keeps what it has (the rest is trailing padding); never reject a
  bitmap for running past it
- Some files require preset zlib dictionary (32KB zeros) for decompression
- Chunked format: concatenate all chunks before inflating, or inflate incrementally
- JPEG files in bin/ are passed through directly (no conversion needed)
- Verify `rowSize == width * 4` for consistency check

## Decoder Reference Notes & Gotchas

Hard-won notes from issues #8/#10/#11/#12. Treat the cited reference as ground truth.

### Easing (issues #11, #13)
- Animate's runtime easing is **CreateJS `Ease.js`** — match it exactly. See the Motion
  Tween Frame section above for token format and the `back`/`elastic` constants.

### `.dat` bitmaps (issue #10)
- 32-bit layout is **A,R,G,B** (byte1=Red, byte3=Blue) per the JPEXS *writer* round-trip;
  the reader's variable names mislead. fla-decoder shares the red/blue bug. Premultiply
  unmultiplies with `alpha - 1`. 8-bit (`03 03`) is **different**: palette is R,G,B,A (alpha
  last, NOT premultiplied), count at byte 25 (0=256), indices deflate-compressed, rows padded
  to `rowSize` (see the 8-bit section above).

### Sound `.dat` codec vs. `format` string (issue #10)
- A `<DOMSoundItem format="…">` string (e.g. `"44kHz 16bit Stereo"`) describes the
  **uncompressed playback properties**, NOT the stored codec. Animate routinely stores the
  sound as **MP3** while still writing a PCM-looking `format` string, so the string alone is
  not a reliable codec indicator. **Sniff the leading bytes of the stream** instead: `FF Ex`
  (MPEG frame sync) or `49 44 33` (`ID3`) ⇒ MP3 ⇒ hand it to `AudioContext.decodeAudioData`.
  Trusting the `format` string feeds MP3 bytes to the raw-PCM path and plays as static.
- The `.dat` may be **MP3 frames followed by a low-rate PCM "cache"** (`cacheFormat`,
  e.g. `5kHz 8bit Stereo`); `DOMSoundItem dataLength` marks the end of the MP3. Trim to
  `dataLength` before decoding so the cache isn't handed to the decoder. (`loadSoundAudio`.)

### Layer parenting & visibility (issue #12)
- `parentLayerIndex` on a `<DOMLayer>` is **overloaded**: the parent may be a `folder`
  (group), a `mask`, or a normal layer (Animate "Layer Parenting" rig).
- The renderer honors `layer.visible` and cascades a hidden folder/parent to its children
  via `isLayerVisibleInFla` (`src/layer-utils.ts`, shared with the SVG/video exporter).
  Mask groups honor visibility too (guarded inside `renderMaskGroup`).
- **Rig transforms (layer parenting):** child keyframe matrices are stored **world-space**
  (Animate bakes the parent in at author time: Weird Al sample; editing a parent rewrites only
  the child key under the playhead; JSFL edits to a parent don't move children), but Animate
  evaluates the rig **live between child keyframes** (that's why CS6, which ignores parenting,
  shows "offset issues" and people bake every frame before archiving). The renderer
  (`getRigCorrection` in `src/renderer.ts`) composes, per child keyframe span [k0,k1):
  holding child `world(t) = P(t)·inv(P(k0))·C0`; tweening child
  `world(t) = P(t)·lerp(inv(P(k0))·C0, inv(P(k1))·C1)`. This is exact at child keys, and a
  holding child under a static parent is drawn as stored, so it never double-transforms.
  A tweening child is interpolated in the parent's space even under a static parent, unless
  the parent only turns, scales evenly and moves (`isSimilarity`), where it makes no
  difference: under a stretched parent a turning child stays a turned copy of itself.
  Only normal→normal links count (`getRigParentIndex` in `src/layer-utils.ts`; folder/mask/
  guide links are ignored), and only when the parent frame holds exactly ONE symbol instance;
  otherwise it falls back to stored matrices. Shape-tween child spans are not composed.
  Parent world matrices come from `getRigLayerWorldMatrix`, which mirrors renderLayer (same
  tween easing/rotation) and is memoized per `renderFrame` (each level needs its parent at t, k0
  and k1, so an unmemoized chain is 3^depth). `getRigParentIndex` drops layers on a rig cycle.
  A missing/empty/singular parent frame at t, k0 or k1 falls back to stored matrices.
  Do NOT add blanket `childWorld = parentWorld × childStored` — that double-transforms.
  Known gaps: Animate's rig parent is per-keyframe (JSFL `setRigParentAtFrame`), but the parser
  only reads layer-level `parentLayerIndex`; the SVG exporter does not compose (it also does
  not interpolate tweens); a parent drawn with a 3D transform (rotationX/Y/Z, z) is rigged by
  its 2D `matrix` only; a 9-slice child drawn through the rig path sizes its corners from its
  matrix in the parent's space, so a stretching parent stretches them.

### Masks (issue #47)
- `renderMaskGroup` builds ONE `Path2D` from the mask layer's **fill area** and clips once.
  Never call `ctx.clip()` inside a `save()/restore()` pair (restore discards the clip — the
  original bug), and never clip once per shape (successive clips **intersect**; masks union).
- Mask geometry comes from `addLayerToMaskPath`/`addElementToMaskPath`: shapes, shapes nested
  in symbols at their current frame (transforms composed via `Path2D.addPath(p, matrix)`),
  motion/shape tweens, and text/bitmap/video bounding boxes. Strokes never contribute.
- Mask membership is `getMaskLayerIndex` (`src/layer-utils.ts`): explicit `maskLayerIndex` (only if
  it names a mask layer), else the `parentLayerIndex` chain through folders, else (binary FLAs) the nearest mask above a
  contiguous run of `masked` layers. Guide/folder children of a mask are never re-typed `masked`.
- **Winding:** mask regions wind either way (fillStyle0 vs fillStyle1 sides, mirrored instances,
  `Path2D.rect()` text/bitmap/video bounds), and in one nonzero path opposite windings CANCEL
  where they overlap. Each region is therefore sorted by on-screen direction (`fillAreas` signed
  area from `getOrComputeShapePaths` / `morphSegmentArea` × the transform's determinant) and
  `buildMaskClipPath` repeats the smaller direction group (larger-group count + 1) times so the
  union is exact. Don't go back to a plain single `addPath` union.
- An empty mask keyframe (or a frame past the mask layer's end) leaves masked layers unclipped;
  a mask whose content has no fill area (stroke-only, empty symbol frame) hides them.
- The SVG exporter (`exportSVG` in `src/video-exporter.ts`) has its own `<clipPath>` mask path:
  membership uses `getMaskLayerIndex`, the shape matrix goes on each clip `<path>` (`<g>` is not
  allowed in `<clipPath>`), but symbol/text/bitmap masks still don't clip there.
- Known approximations: masked layers *inside* a symbol used as a mask contribute unclipped;
  9-slice and 3D (`rotationX/Y/Z`, `z`) mask instances use their plain 2D matrix.

### Version-specific XFL cases
Checked against real Flash CS4-CS6 saves (jindrapetrik/flacomdoc test data, JPEXS fixtures,
public XFL projects). Tests: `src/__tests__/xfl-version-cases.test.ts`.
- **Spelled-out values.** `motionTweenRotate` is `"clockwise"`/`"counter-clockwise"` (not
  `cw`/`ccw`; `parseMotionTweenRotate`). `<DashedStroke>` lengths are `dash1`/`dash2`.
  Dotted strokes draw round dots `dotSpace` apart; Hatched/Ragged/Stipple draw solid.
- **`/x y` edges** are lines (see the edge table); reading every `/` as ClosePath dropped them.
- **Object motion tweens (CS4+).** One `<DOMFrame tweenType="motion object">` per span, the
  curves in `<motionObjectXML><AnimationCore>`; parsed and evaluated in `src/motion-object.ts`,
  applied by `applyMotionObject` in the renderer (draw, masks, rig, camera). `timevalue` is in
  TimeScale ticks (TimeScale = fps x 1000); keys are cubic Beziers in (time, value) with
  `next`/`previous` as "dt,value" handles; Motion_X/Y move the transformation point, Rotation/
  Skew/Scale are absolute and rebuild the matrix (`a = sx cos(rot+skewY)`, `c = -sy sin(rot+skewX)`).
  Reference implementation: Sony PSM `UIMotion`/`AnimationUtility`.
  - **Time maps.** `<TimeMap type strength>`, picked per property by `TimeMapIndex`, eases the
    time between the property's first and last key. The `type` names are the Animate SDK's
    `kEasing_*` strings (`ApplicationFCMPublicIDs.h` in pixijs-userland/animate-extension):
    Quadratic..Quintic, DualQuadratic..DualQuintic, Bounce, BounceIn (what the Motion Editor's
    Bounce preset saves), Spring, SineWave, SawtoothWave, SquareWave, RandomSquareWave,
    DampedWave, Custom. `strength` is -100..100 for the first two families and the number of
    bounces/swings/waves for the rest. `applyTimeMap` uses PSM's formulas. Spring settles at
    70% of the change (PSM's sample spins to 513 degrees to rest at 360) and the waves can end
    anywhere, so a property holds its eased value from its last key on; an eased time outside
    0..1 holds the end key. RandomSquareWave and Custom stay linear.
  - **Filter curves.** `<PropertyContainer id="Filters">` holds one `<Kind>_Filter` container
    per filter, in the instance's filter order, with `<Kind>_<Name>` properties (SDK
    `kTweenProperty_*`: DropShadow, Blur, Glow, Bevel, GradientGlow, GradientBevel, AdjColor).
    BlurX/BlurY/Distance are pixels, Angle degrees, Strength percent (60 is the
    `<DropShadowFilter strength="0.6">` of the same instance), colors are 0xRRGGBBAA keys, and
    Quality/Knockout/InnerShadow/InnerGlow/HideObject are a keyless `<Property value="...">`.
    `evaluateFilters` replaces the instance's next filter of each kind (or appends one) and
    keeps the rest; `applyMotionObject` passes the result to the symbol/text filter path.
    Gradient colors and bevel/gradient `Type` come from the instance's own filter.
    A static filter's `strength` attribute is the same ratio (`0.6` = 60%, default 1), not
    0..255. Omitted attributes are Animate's defaults (`parseFilters`, matching flacomdoc's
    XFL reader): blur 5, distance 5, angle 45, quality 1, and a `<GlowFilter>` is red. A
    filter saved with `isEnabled="false"` (switched off in the Filters panel) is kept with
    `enabled: false`, so the object tween's filter containers still pair with the list by
    position, and is not drawn (`applyFilters`, SVG `createFilterDef`).
    The canvas renderer draws strength as shadow opacity (capped at 1), never as blur width,
    like the SVG exporter's flood opacity. Shadow offsets and blur are canvas pixels, not
    scaled with the stage.
- **Primitives (CS3+).** `<DOMRectangleObject>`/`<DOMOvalObject>` have parameters and a singular
  `<fill>`/`<stroke>`, no edges; `src/primitive-shapes.ts` rebuilds the outline. x/y is the
  top-left in the element's own space; oval angles are degrees from 3 o'clock, clockwise.
  The outline is exact (`exactEdges`): the 8px XFL stitch tolerance would close a thin ring's
  hole onto its outer edge. Closed contours end in `Z` so strokes join at the start point.
- **Uncompressed XFL (CS5+).** A folder with DOMDocument.xml and a `.xfl` stub (`PROXY-CS5`);
  `src/xfl-folder.ts` packs it into an in-memory zip. Drop the folder on the viewer.
- **Reverse loops (Animate 2021).** `loop="loop reverse"`/`"play once reverse"`;
  `graphicSymbolFrame` (`src/symbol-loop.ts`) is shared by the renderer and the SVG exporter.
- **TLF text (CS5-CS6).** `<DOMTLFText>` is read as static text from its `<TextFlow>` spans.
- **IK pose layers (Bone tool).** Layer `animationType="IK pose"`; each span is one
  `<DOMFrame tweenType="IK pose" isIKPose="true">` whose elements hold the armature's first
  pose, an `<IKTree>`, and a `<betweenFrameMatrixList>` with one `<Matrix>` per element per
  frame, element-major (every frame of element 0, then element 1, in `<elements>` order).
  Element e at frame f of the span draws `list[e*duration + f] * matrix` (applied in the
  parent's space; the first entry is the identity): `Frame.ikPoseMatrices`, applied by
  `applyIKPose` (`src/ik-pose.ts`) in the renderer (draw, masks, rig) and the SVG exporter.
  Checked on a CS6 save with four animated armatures: the result matches each IK node's
  per-frame `xArray`/`yArray` (tx/ty in twips) and `angleArray` (radians) within 1.4 px and
  0.001 rad, and at every pose the parent-to-child transformation-point distance matches the
  bone vector of the node's `<State x y>`, so joints stay attached. Shape armatures bake one
  keyframe per frame into an `"ik container"` symbol placed as a play-once graphic, so they
  already played (flacomdoc 0023, a CS5 save). Animate 20.5 still saves pose layers, so not
  only CS4-CS6 files have them. Tests: `src/__tests__/ik-pose.test.ts`.
- **Variable-width strokes (Animate CC).** A width profile is
  `<SolidStroke><VariablePointWidth><WidthMarker position left right [type="corner"]/>`:
  `position` runs 0..1, `left`/`right` are half-widths as fractions of `weight` (0.5 + 0.5 =
  the full weight). Parsed by `parseWidthProfile`; `src/variable-width-stroke.ts` builds a
  filled outline for the renderer and the SVG exporter. A path is a run of records in one
  `<Edge>` that join end to start, and `position` is the fraction of its length. This was
  matched against Animate's own raster in a published CreateJS atlas (brotochola/willian).
  Still inferred: the curve between markers (Catmull-Rom, secant at `corner` markers). Also
  unverified: which side is `left`; it is drawn on the left of the path's direction, y down,
  but every real profile seen is symmetric; and how a stroke split over several `<Edge>`
  elements (where it crosses a fill boundary) or saved with reversed records maps the profile:
  each piece gets the whole profile here. Shape tweens keep a constant width. A zero-length
  record (a click with the brush) draws as a dot shaped by the caps, and a path shorter than
  2px keeps its caps even when it ends at its start (the edge decoder closes such a path).
- **Native camera (Animate CC 2017+).** `layerType="camera"` holding one `__Camera__` instance,
  plus `attachedToCamera` on layers; see "Native Camera" above. It is not a ramka layer, though
  it is usually named "Camera". Layer depth (Animate 2019+) is `frameZDepth` on keyframes.
  Tests: `src/__tests__/native-camera.test.ts`.
- **3D instances (CS4+).** The saved 2D `matrix` of a 3D instance is NOT what Flash shows: in
  real files (Animate CC 2017 UI menus, rotationY -25/27/-332) it is a bare translation, and
  Flash publishes the instance as a projected Matrix3D (`fl.motion.AnimatorFactory3D`,
  `is3D = true`, seen in decompiled SWFs). `src/transform-3d.ts` rotates it by
  R = Rz * Ry * Rx (`fl.motion.Animator3D` order, `MatrixTransformer3D` axis matrices; a
  single-axis R equals the 3x3 part of the saved `matrix3D`) about `centerPoint3DX/Y` (parent
  coordinates; matrix * transformationPoint unless the center was moved), at depth
  `centerPoint3DZ` (equal to the `matrix3D` z translation / 20 in a real CS5 file; a `z`
  attribute is also read, though no real file has one), then projects toward
  `vanishingPoint3DX/Y` (default: stage center) with focal length
  `(width / 2) / tan(viewAngle3D / 2)` (AS3 PerspectiveProjection; default 55 degrees; 4 of 5
  real documents checked carry the angle that keeps it at 528.27). Canvas 2D is affine, so the
  projection is linearized at the 3D center (`projectedInstanceMatrix`): exact there, first
  order elsewhere. The renderer keeps the frame's stage base transform (`stageBaseInverse`) to
  map the parent to stage space; it is taken after a ramka or follow-camera transform, which
  only frame the view, while Animate's native camera and layer depth are part of the stage.
  Every matrix change (classic and object tweens, layer-parenting rigs, IK poses) takes the 3D
  center along with the point of the instance it is on (`withInstanceMatrix`: new matrix
  times the inverse of the old), so a moved center turns with the instance; a center within
  1px of the transformation point, or one on a matrix scaled to nothing, moves with the
  transformation point. Malformed rotations and
  centers are dropped at parse time, and a projection that is not finite falls back to the
  2D matrix. `matrix3D` itself is not read: its translation (twips) fits no simple
  model (x/z equal `center - R * matrixTranslation` in the menus, y is off in some, and none of
  the unrotated CS5 instances fit), and in a CS4 multi-axis file its rotation matches no Euler
  order of the saved rotationX/Y/Z. Tests: `src/__tests__/transform-3d.test.ts`.
- **Movie clips have no `symbolType`.** Animate writes it only for `graphic`/`button`
  (instances and library items); a missing value is a movie clip (`parseSymbolType`). Movie
  clips run their own playheads (`advanceMovieClipPlayheads`, called by the player on every
  tick including a timeline wrap, and by every frame-sequence exporter) and hold on a keyframe
  whose script calls their own `stop()` at frame entry (`callsStop` ignores comments, string
  and regex literals, and function bodies including arrow expressions); other scripts are not
  run. Playhead state is keyed by the instance path (symbol, layer, element index at each
  level). A state is dropped at the end of a `renderFrame` that didn't reach it, and replaced
  when the instance's run of back-to-back keyframes (`movieClipRun`) changes, e.g. when the
  timeline loops back over a gap; either way a clip placed again starts over. A new state is
  seeded to where continuous playback would be (`movieClipTicks` + `movieClipPlayhead`): the
  ticks its parent has stayed inside the clip's run, read back on the parent's
  `TimelineClock` (`rootClock` for the main timeline, `movieClipClock` for a clip that loops
  from frame 0 or holds at its first stop(), `instanceClock` for a graphic or button while its
  layer holds it). So a seek or a single-frame/SVG/mid-range export agrees with playback, at
  any nesting depth. A `cacheAsBitmap` symbol with a movie clip anywhere inside is drawn live
  (`hasMovieClipInside`), not from its frame-0 bitmap. A clip inside a looping graphic keeps
  playing across the graphic's wrap when its run covers the whole graphic timeline (unverified
  against Flash, which may place it anew), and starts over when the graphic jumps into its run.
  While the player runs scripts (see below), the stop() frames above only seed new clips; the
  runtime runs each entered frame's script instead, and a clip a script moved reads back on
  `scriptedClipClock`.

### Frame scripts and buttons
- **Never evaluated.** FLA files are untrusted. `src/timeline-script.ts` tokenizes a script and
  recognizes a fixed list of statement shapes: timeline commands (`stop`, `play`,
  `gotoAndPlay`/`gotoAndStop` with a number, label, `currentFrame ± n` and optional scene,
  `nextFrame`, `prevFrame`, `nextScene`, `prevScene`) on a path (`this`, `_root`/`root`/
  `exportRoot`/`_level0`, `_parent`/`parent`, `MovieClip(...)`/`Object(...)` casts, instance
  names, `["name"]`, `getChildByName("name")`, `_this`); mouse handlers (AS2 `on (…)` on an
  instance, AS2 `btn.onRelease = …`, `addEventListener`/`removeEventListener` with
  `MouseEvent.X` or a CreateJS event string, a named handler, `handler.bind(this)` or an inline
  function); calls to functions the script declares (expanded, 8 deep); `with (path)` and `tellTarget (path or
  "slash/path")` blocks, whose bare commands go to that target (`ParseContext.scopePath`). Everything else is
  skipped whole (control flow by its structure, the rest up to `;` or a line break where a
  statement can end) and listed in `skipped`. Handler bodies don't run at frame entry.
- **Frame numbers.** ActionScript is 1-based, Canvas JavaScript 0-based; `detectScriptLanguage`
  infers the language from the document's scripts (`exportRoot`, `createjs`, `.bind(this)`,
  string event names mean Canvas; `MouseEvent.`, `_root`, `on (release)`, type annotations mean
  AS). A two-argument goto is AS2 `(scene, frame)` or AS3 `(frame, scene)`, told apart by which
  argument names a scene. A label missing from the current scene is looked up in the others.
- **Runtime** (`src/script-runtime.ts`, driven by `FLAPlayer`): after each tick's render it runs
  the scripts of the frames entered: the main timeline's (not a one-frame timeline wrapping), each
  clip that moved (`advanceMovieClipPlayheads(onEnter)`), and frame 0 of clips that appeared
  (`elapsed === 0`). A goto queues the target frame's script (64 entries per run, so goto loops
  end); changes trigger up to `MAX_SCRIPT_RENDER_ROUNDS` re-renders, each running the scripts of
  clips it placed. `stop()` on the main timeline holds it (`rootStopped`) while clips keep
  playing; `nextScene`/`prevScene` stop like `nextFrame`. Seeking, scrubbing and stepping don't run
  scripts; the frame's script runs when playback starts there (`pendingEntry`). A handler that
  plays the main timeline while the viewer is paused starts playback.
- **Handlers are derived, not registered**: a timeline's active listeners are those its keyframes
  up to the current frame add (deduped by target, event and handler; `removeEventListener`
  removes, an AS2 assignment replaces), so a seek gives the buttons playback would. AS2 `on()`
  runs in the timeline holding a button, or in the clip itself. An event goes to the innermost
  node under the pointer with a handler for it (no AS3 bubbling to several).
- **Targets** are `ScriptNode`s the renderer records per `renderFrame`: movie clips and buttons by
  instance key, with the nearest movie clip (or '' for the main timeline) as parent, so a clip
  inside a graphic is a child of the graphic's clip, as in a published SWF.
- **Hit testing**: every button, and every clip, collects the fill paths, text boxes and bitmap
  rectangles drawn inside it with their inverse canvas transform; a button with content on its
  hit frame (frame 4) uses that instead, at its first frame for nested symbols. The topmost area
  (drawn last) wins. Masks don't clip hit areas. Buttons show frame 1 (Over) and 2 (Down) when
  they exist.
- **Unresolved targets**: a command or handler whose path names no node on stage is recorded once
  (`ScriptRuntime.unresolvedTargets()`, "`Scene 1: menu_mc.gotoAndStop()`") and shown with the
  skipped statements in the debug panel.
- **Script elements**: XFL keyframes carry `<Actionscript><script>`; custom-platform documents
  (PixiAnimate) write `<Framescript language="JavaScript">` instead; both fill `actionScript`.
- **Binary FLAs**: in Flash MX 2004's `btnstrob.fla` a frame's script is a Flash string 16 bytes
  after the frame record's label (`src/binary-frame-scripts.ts`). A script is attributed to its
  keyframe by byte range, or without a timeline walk to the layer whose record follows it.
  Flash MX (JPEXS `v1-ui-mx.fla`) writes the same record with 8-bit strings (`<u8 len>` or
  `FF <u16 len>`, `readAnsiStringAt`), and its layers and keyframes are read (see the timeline
  walker below), so its scripts land on their keyframes. Flash 5 and older are unverified.

### Pre-CS5 binary FLA (issue #8)
- Binary FLAs are **OLE2 / MS Compound File Binary** (magic `D0 CF 11 E0 A1 B1 1A E1`), not
  ZIP. `src/fla-parser.ts` detects the magic and routes to `src/binary-fla-parser.ts` (via
  `src/ole2-reader.ts`) before JSZip. Sector byte offset is `(n + 1) * sectorSize` (works for
  both v3=512 and v4=4096-byte sectors). Decodes document props (size, frame rate,
  background), the library, shape geometry (`binary-shape-decoder.ts`), symbol instance
  placements (`binary-instance-decoder.ts`) and layers/keyframes (`binary-timeline-decoder.ts`).
  The timeline walk is confidence-gated: a stream it can't decode cleanly falls back to one
  frame with all recovered content. Not decoded yet: tweens, frame labels, sounds, and per-frame
  placement matrices for instances inside movie clips (reference: eddiemoore/fla-decoder).
- **CArchive load array** (`src/binary-carchive.ts`, shared `ByteReader`/`ArchiveReader`): it is
  1-based. A NEWCLASS (`FF FF`) takes two slots (class, then its first object); a class
  reference `0x8000|idx` creates a new object and takes ONE more slot; a plain `idx` is a
  reference to an existing object and has no body. Skipping the new-object slot shifts every
  later index (the old reader did this). Synthetic test streams must number slots the same way.
- **Placement library reference by version** (`tryParseInstanceAt`): Flash MX 2004 writes the
  real `media_ref` in the placement body. Flash 5, MX and Flash 7/8 write a placeholder `1` there
  and the real reference after a name: Flash 7/8 as `u32 1, 3×00, s32 -1, FF FE FF <UTF-16 name>,
  u32 media_ref`; Flash 5/MX as 11 bytes starting `01` and ending `FF` (usually `01 00 00 00
  00 00 00 FF FF FF FF`), an 8-bit `<u8 len>` name, then `u32 media_ref` (JPEXS `v1-ui-mx.fla`,
  `f5-smartclips.fla`, `f5_template.fla`). Reading the placeholder sent every placement to
  Symbol 1, which then held copies of itself and froze the tab.
- **Flash MX layers and keyframes.** Layer names are 8-bit `<u8 len>` strings (layer schema 10;
  `extractLayerRecords` tries them only when a stream has no UTF-16 layer name). The structural
  walker (`decodeStreamTimeline`) accepts layer schema 10. MX frames are frame_schema 22, laid
  out like Flash 8's except that the label (field_250) is written at 22 too, the timeline
  sub-object's string (the frame script, for format type 1) is written whatever its type id, and
  one more string (always empty so far) follows the sub-object. The label becomes `Frame.label`
  (a `//` prefix is read as a comment, as Flash 5/MX had no label types: inferred). Checked on
  `v1-ui-mx.fla` against JPEXS's CS6 resave of it (`components/v1-ui/`): layers, spans, labels
  and scripts of the multi-frame skins (`fcb_states`, push button states) match. Single-keyframe
  streams still take the fallback path (one frame, scripts joined per layer).
- **Symbol cycles** (`src/symbol-cycles.ts`): both parse paths drop any placement that would make
  a symbol contain itself (Flash can't save one, so it is a misread or malformed file) and warn.
  A symbol holding several copies of itself makes every recursive walk branch at each level,
  which the renderer's 50-level depth limits don't stop.
- Flash strings (`FF FE FF <u8 len> <UTF-16LE>`, extended `FF FE FF FF <u16 len>`) go through
  `src/binary-flash-string.ts`.
- **Second timeline walker for CS3/CS4** (`src/binary-native-timeline.ts`, ported from PR #45):
  used only when `decodeStreamTimeline` returns null. It reads CPic objects through
  `CArchiveReader` (`binary-carchive.ts`) and the `binary-cpic-*.ts` readers, and resyncs by
  scanning for frame tails and object tags when a body doesn't parse; that is heuristic and
  tuned on SkyUI CS4 files (layer schema 13, frame schema 29). It fails on older schemas, so
  the old walker stays first. Its output is kept only if every layer's keyframe count equals
  the number of CPicFrame objects a flat scan finds in that layer (declarations and class
  references only: a class-bit tag landing on an object slot is byte noise): a misread shape
  makes the walker resync on a later frame tail and merge the frames in between. The scan is
  indexed per stream; the walker's per-byte resync lookups must stay binary searches. The walker supplies
  structure only (keyframe spans, byte ranges, motion tween flag); content still comes from
  the shape/instance scanners. Not used yet: its decoded placements, text and parent-layer
  (mask) references.

### Headless / tooling parse (issue #42)
- `new FLAParser({ DOMParser })` takes any WHATWG-compatible `DOMParser` (e.g. linkedom in
  Node); it defaults to the global and throws a clear error when neither exists.
- `parse()` accepts `File | Blob | ArrayBuffer | Uint8Array`. Pass
  `{ structureOnly: true }` as the 4th argument to skip bitmap/audio/video decoding (item
  metadata is still parsed); the viewer never sets it.
- Tooling-only fields the renderer ignores: instance `name` on dynamic/input text,
  `TextInstance.textType`, `Symbol.linkage*`, and
  `SymbolInstance.componentParameters` (from `<persistentData><PD n t v>`).
- `<DOMComponentInstance>` parses as a movieclip symbol instance (it was dropped before),
  and `<DOMCompiledClipItem>` library items load into `doc.symbols` as movieclips.
- Binary (pre-CS5) files get none of these fields yet.

### Embedded video `.dat` (issue #10)
- A `<DOMVideoItem videoDataHRef="…">` points at a `bin/…dat` that, in modern XFL, is **not**
  an FLV — it's a native **MP4/MOV** wrapped behind a tiny Adobe media header (`03 08` + 8
  bytes; the `0x08` is the video media-type marker, cf. `0x05`/`0x03` for 32-/8-bit bitmaps).
  The old `parseFLV` path threw on this and the renderer drew a gray placeholder.
- `loadVideoFLV` now detects FLV (`"FLV"` magic) vs native: for native it locates the container
  by signature (ISO `ftyp` box — stream starts 4 bytes before `ftyp`; or WebM EBML) and exposes
  a `Blob` **object URL** on `VideoItem.videoUrl`. The renderer (`renderVideoInstance`) lazily
  creates a cached muted `<video>`, plays/pauses with the timeline, and `drawImage`s real frames.
- **Note:** the FLV path only ever extracted *metadata*, never pixels — so true FLV still shows
  the placeholder. **Deferred:** deterministic per-frame seeking (HTMLVideoElement seeks are
  async) and the **export path** (`video-exporter.ts` still emits a `#333` rect) — both need
  WebCodecs `VideoDecoder` for frame-accurate extraction.

### Embedded FLV video `.dat` (issue #57)
- A video embedded from an FLV is stored in `bin/M <n> <ts>.dat` as `03 <codec id>` + a fixed
  header (u32 width @29, height @33, f64 duration @37), a frame index from byte 75 (flag byte,
  then per frame `u32 offset, u32 size, 8 flag bytes, u8 more`), `u32` total size, then the raw
  frame payloads (FLV video tag bodies without the codec byte). Layout matches JPEXS'
  `MovieBinDataGenerator`. `parseEmbeddedVideoDat` reads it, searches for the index if the header
  length differs, and falls back to splitting on H.263 picture start codes.
- Codec 2 (Sorenson Spark) frames go on `VideoItem.embeddedVideo` and are decoded in software by
  `SorensonH263Decoder` (checked against ffmpeg's decode, within ±2 levels of IDCT rounding).
  FLV files with H.263 tags take the same path. Codecs 4/5 (VP6) warn and keep the placeholder.
- The renderer shows video frame = timeline frame − the frame where the instance first appears
  (the keyframe, extended back over adjacent keyframes holding the same video), clamped to the
  last frame. `EmbeddedVideoDecoder` seeks by decoding forward from the nearest I picture.
- Not done: the Sorenson deblocking filter (flag ignored), FLV audio in the `.dat`.

### Video export (CI)
- The exporter checks `AudioEncoder.isConfigSupported` and **degrades to video-only** (with a
  `console.warn`) when the audio codec is unavailable — headless CI lacks the AAC encoder, and
  this also prevents a real user-facing crash. Don't reintroduce an unconditional `AudioEncoder`.
- **MP4 audio codec fallback (issue #46):** Firefox's WebCodecs has **no AAC encoder**, so MP4
  exports were silent while WebM (Opus) had sound. `selectMp4AudioCodec` tries AAC@44.1k, then
  **Opus-in-MP4** @48k (then @44.1k); audio is mixed at the chosen rate so encoder, `AudioData` and
  muxer configs agree. Only if none is supported does it go video-only, and it then reports the
  degrade via the `onWarning` callback (main.ts shows an `alert`).
