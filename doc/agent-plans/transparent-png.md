# Transparent PNG photos

**Ticket/Source:** none (rough idea of the developer, 2026-11-29)
**Branch:** none
**Status:** idea (not planned yet)

## Goal

Photos with transparency (PNG, possibly WebP with alpha) keep their transparency in the collage. When a
photo has no border (and no other decoration that fills the frame), nothing is drawn behind the image, so
the transparent parts show the collage content below the photo (page background, other photos, texts).

Developer's original wording: "support for transparent png's: png's with transparency should be supported:
if no border / etc are set, there should be no background that covers the transparency, so that a photo
with transparency shows the underlying collage content"

## Current state (findings)

- Backend: `imaging.Process` (`backend/internal/imaging/imaging.go`) always stores a JPEG.
  `flattenScaled` draws the image onto an opaque white RGBA image ("Transparent pixels become white").
  Local uploads and original imports (`backend/internal/photo/process.go`) both go through this path. So
  today the transparency is lost on the server, before the frontend sees the image.
- Connector previews (Immich, Synology, Google Photos): the stored preview is what the source delivers
  (to check: Immich/Synology previews are normally JPEG, so the transparency is lost at the source).
- Frontend: `PhotoView` (`frontend/src/app/features/editor/canvas/photo-view.ts`) draws
  - a shadow-caster rect of frame size with an opaque fill (`SHADOW_CASTER_FILL`, "the photo covers it"),
  - a border rect of frame size (hidden without a border),
  - a placeholder fill (`PLACEHOLDER_FILL`) while the image loads.
  With a transparent image, the shadow-caster rect would show through.

## Rough concept (to decide in the grilling)

1. **Storage:** keep the alpha channel for sources with alpha: store such images as PNG (or WebP)
   instead of flattened JPEG. Images without alpha (or fully opaque) stay JPEG (size, quota).
   - Detect "has real transparency" (any pixel alpha < 255), not only "format supports alpha".
   - Effect on the storage quota (PNG files are larger) and on the max edge / downscale.
   - Existing photos: stay flattened (no migration) or re-import needed — to decide.
2. **Rendering (editor + export):** no opaque rect behind a transparent image when it has no border.
   - Shadow: a frame-size shadow rect does not fit a transparent image. Options: no shadow, or a shadow
     of the image shape (Konva shadow on the image itself, alpha-based) — to decide.
   - Colour border: the border rect fills the full frame today → transparency shows the border colour.
     Expected: keep that (border = background), or fill only the border ring — to decide.
   - Polaroid border / photo corners: card colour behind the image (expected: keep).
   - Placeholder while loading: keep as is (only until the image is loaded).
3. **Other code paths that touch the image:** adjustments (`adjusted-image.ts`), blurred page background
   (`blurred-image.ts`), page-image renderer and PNG/JPG export (JPG export has no alpha anyway: the page
   background is below), thumbnails / previews in the photo lists.
4. **Connectors:** check if Immich / Synology / Google Photos can deliver the original PNG with alpha
   (original-size import) — or only local uploads support transparency in the first version.

## Open questions

- Only local uploads, or also connector imports?
- PNG only, or also WebP with alpha?
- Shadow behaviour for transparent photos?
- Colour border: full-frame fill or only the ring?
- Existing (already flattened) photos: migration or not?
- UI hint that a photo has transparency (e.g. checkerboard in the photo list)?

## Next step

Grill the developer with the open questions (feature-workflow), then write the detailed plan.
