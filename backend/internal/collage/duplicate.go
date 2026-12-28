package collage

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"strconv"
	"uuid"

	"collageomat/internal/jsoncol"
	"collageomat/internal/quota"
)

// DuplicateResult is the result of Service.Duplicate: the new collage
// (PhotoCount and SizeBytes are those of the copied photos) and the number
// of photos that were not copied because their file is missing.
type DuplicateResult struct {
	Summary
	SkippedPhotos int
}

// Duplicate copies the collage id of the user into a new collage of the
// same user with the given name (validated like Rename). The copy gets the
// settings, all photos (rows with props and a copy of each file) and all
// texts and shapes (with new ids). The photo ids in the settings and in the
// text and shape props are changed to the ids of the copied photos (see remapPhotoIDs).
//
// A photo whose file is missing is skipped and counted in SkippedPhotos.
// All other errors fail the whole copy: the database changes are rolled
// back and the copied photo files are removed. Only a failed copy of the
// thumbnail is not an error: the new collage then has no thumbnail.
//
// Storage limit: if the used bytes of the user plus the size of the source
// collage's photos are more than the limit, the copy is refused before
// anything is copied (quota.CopyError, apperr conflict). Each copied photo
// is checked again when it is stored (see Photos.CopyAllForCollage).
func (s *Service) Duplicate(ctx context.Context, userID, id uint, name string) (*DuplicateResult, error) {
	name, err := validName(name)
	if err != nil {
		return nil, err
	}
	limit, err := s.checkDuplicateQuota(ctx, userID, id)
	if err != nil {
		return nil, err
	}
	var (
		src    *Collage
		copies PhotoCopies
		result *DuplicateResult
	)
	err = s.tx.InTx(ctx, func(ctx context.Context) error {
		// Read first, then write: the source settings are needed for the
		// insert. The read-to-write lock upgrade of SQLite can give a busy
		// error under concurrent writes; this is accepted here.
		var err error
		src, err = s.store.FindForUser(ctx, userID, id)
		if err != nil {
			return err
		}
		c := Collage{UserID: userID, Name: name, Settings: src.Settings}
		if err := s.store.Create(ctx, &c); err != nil {
			return err
		}

		copies, err = s.photos.CopyAllForCollage(ctx, src.ID, c.ID, userID, limit)
		if err != nil {
			return fmt.Errorf("copy photos of collage %d to collage %d: %w", src.ID, c.ID, err)
		}
		settings, changed, err := remapPhotoIDs(src.Settings, settingsPhotoIDPaths, copies.IDs)
		if err != nil {
			return fmt.Errorf("remap photo ids in settings of collage %d: %w", src.ID, err)
		}
		if changed {
			if err := s.store.UpdateSettingsForUser(ctx, userID, c.ID, settings); err != nil {
				return err
			}
		}
		if err := s.copyTexts(ctx, src.ID, c.ID, copies.IDs); err != nil {
			return err
		}
		if err := s.copyShapes(ctx, src.ID, c.ID, copies.IDs); err != nil {
			return err
		}

		// Reload to return the stored settings, timestamps and photo stats.
		copied, err := s.store.FindForUser(ctx, userID, c.ID)
		if err != nil {
			return err
		}
		stats, err := s.photos.StatsByCollages(ctx, []uint{c.ID})
		if err != nil {
			return fmt.Errorf("count photos of collage %d: %w", c.ID, err)
		}
		result = &DuplicateResult{
			Summary:       summary(*copied, stats[c.ID]),
			SkippedPhotos: copies.Skipped,
		}
		return nil
	})
	if err != nil {
		// The rows are rolled back. Remove only the files of this copy: the
		// id of the rolled-back collage can already belong to another one.
		if cleanupErr := s.photos.RemoveFiles(copies.Files); cleanupErr != nil {
			slog.Error("duplicate collage: remove files of failed copy", "source", id, "err", cleanupErr)
		}
		return nil, err
	}

	// The thumbnail file is named by the collage id, which is safe to use
	// only after the commit (see above). The copy is complete without it.
	if err := s.copyThumbnail(ctx, src, &result.Collage); err != nil {
		slog.Error("duplicate collage: copy thumbnail", "source", id, "collage", result.ID, "err", err)
	}
	return result, nil
}

// checkDuplicateQuota checks that a copy of the collage id of the user fits
// into the user's storage limit and returns the limit (0 = unlimited). It
// runs before the transaction of Duplicate, so that the reads do not make
// the read-to-write lock upgrade window of the transaction longer. It is a
// fast fail only; the check per photo in the transaction is the guarantee.
func (s *Service) checkDuplicateQuota(ctx context.Context, userID, id uint) (int64, error) {
	if _, err := s.store.FindForUser(ctx, userID, id); err != nil {
		return 0, err
	}
	used, limit, err := s.quotas.Usage(ctx, userID)
	if err != nil {
		return 0, err
	}
	if limit == 0 {
		return 0, nil
	}
	needed, err := s.photos.SizeByCollage(ctx, id)
	if err != nil {
		return 0, fmt.Errorf("size of collage %d: %w", id, err)
	}
	if quota.Exceeds(used, needed, limit) {
		return 0, quota.CopyError(used, limit, needed)
	}
	return limit, nil
}

// copyThumbnail copies the thumbnail file of src to dst and gives dst the
// thumbnail time of src. A source without thumbnail, or with a missing file,
// gives no thumbnail for the copy (not an error).
func (s *Service) copyThumbnail(ctx context.Context, src, dst *Collage) error {
	if src.ThumbnailUpdatedAt == nil {
		return nil
	}
	f, err := s.thumbs.Open(thumbName(src.ID))
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer f.Close()
	if err := s.thumbs.Save(thumbName(dst.ID), f); err != nil {
		return err
	}
	if err := s.store.SetThumbnailUpdatedAt(ctx, dst.ID, src.ThumbnailUpdatedAt); err != nil {
		return err
	}
	dst.ThumbnailUpdatedAt = src.ThumbnailUpdatedAt
	return nil
}

// copyTexts copies the texts of collage srcID into collage dstID (see
// copyElements).
func (s *Service) copyTexts(ctx context.Context, srcID, dstID uint, idMap map[uint]uint) error {
	texts, err := s.store.ListTexts(ctx, srcID)
	if err != nil {
		return err
	}
	copied, err := copyElements("text", srcID, textData(texts), idMap)
	if err != nil {
		return err
	}
	return s.store.ReplaceTexts(ctx, dstID, textRows(dstID, copied))
}

// copyShapes copies the shapes of collage srcID into collage dstID (see
// copyElements).
func (s *Service) copyShapes(ctx context.Context, srcID, dstID uint, idMap map[uint]uint) error {
	shapes, err := s.store.ListShapes(ctx, srcID)
	if err != nil {
		return err
	}
	copied, err := copyElements("shape", srcID, shapeData(shapes), idMap)
	if err != nil {
		return err
	}
	return s.store.ReplaceShapes(ctx, dstID, shapeRows(dstID, copied))
}

// copyElements returns copies of the texts or shapes of collage srcID with
// new ids. The props are the same, except for the photo ids at
// elementPhotoIDPaths, which are changed by idMap (see remapPhotoIDs).
func copyElements(kind string, srcID uint, elements []ElementData, idMap map[uint]uint) ([]ElementData, error) {
	out := make([]ElementData, len(elements))
	for i, e := range elements {
		props, _, err := remapPhotoIDs(e.Props, elementPhotoIDPaths, idMap)
		if err != nil {
			return nil, fmt.Errorf("remap photo ids in %s %s of collage %d: %w", kind, e.ID, srcID, err)
		}
		out[i] = ElementData{ID: uuid.NewV4().String(), Props: props}
	}
	return out, nil
}

// settingsPhotoIDPaths and elementPhotoIDPaths are the paths of the photo ids
// in the collage settings and in the props of an overlay text or a shape.
// They mirror the models of the frontend
// (frontend/src/app/core/models/collage.ts: CenterSettings.centerPhotoId,
// ImageBackgroundSettings.photoId and ImageFillSettings.photoId, the
// imageFill of a text or shape); a new photo id field there must be added
// here too, else a duplicate keeps the id of the source collage.
var (
	settingsPhotoIDPaths = [][]string{
		{"center", "centerPhotoId"},
		{"background", "image", "photoId"},
	}
	elementPhotoIDPaths = [][]string{
		{"imageFill", "photoId"},
	}
)

// remapPhotoIDs returns doc with the photo ids at paths changed by idMap
// (old id -> new id). A number that is not in idMap becomes null; null stays
// null; a missing path, or a path through a value that is not an object,
// stays as it is. All other values are kept. changed reports whether a value
// was changed; if not, doc is returned as is. doc must be a JSON object.
func remapPhotoIDs(doc jsoncol.JSON, paths [][]string, idMap map[uint]uint) (jsoncol.JSON, bool, error) {
	var root map[string]json.RawMessage
	if err := json.Unmarshal(doc, &root); err != nil {
		return nil, false, fmt.Errorf("decode json: %w", err)
	}
	changed := false
	for _, p := range paths {
		c, err := remapPath(root, p, idMap)
		if err != nil {
			return nil, false, err
		}
		changed = changed || c
	}
	if !changed {
		return doc, false, nil
	}
	out, err := jsoncol.From(root)
	if err != nil {
		return nil, false, err
	}
	return out, true, nil
}

// remapPath remaps the photo id at path in obj (see remapPhotoIDs)
// and reports whether it changed obj.
func remapPath(obj map[string]json.RawMessage, path []string, idMap map[uint]uint) (bool, error) {
	raw, ok := obj[path[0]]
	if !ok {
		return false, nil
	}
	if len(path) > 1 {
		var child map[string]json.RawMessage
		if !jsoncol.JSON(raw).IsObject() || json.Unmarshal(raw, &child) != nil {
			return false, nil
		}
		changed, err := remapPath(child, path[1:], idMap)
		if err != nil || !changed {
			return false, err
		}
		b, err := json.Marshal(child)
		if err != nil {
			return false, fmt.Errorf("encode json %q: %w", path[0], err)
		}
		obj[path[0]] = b
		return true, nil
	}

	newValue, ok := remapID(raw, idMap)
	if !ok {
		return false, nil
	}
	obj[path[0]] = newValue
	return true, nil
}

// remapID returns the new value for the photo id raw: the mapped id, or
// null for a number that is not in idMap. ok is false if raw is not a
// number (null, string, ...) and stays as it is.
func remapID(raw json.RawMessage, idMap map[uint]uint) (json.RawMessage, bool) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return nil, false
	}
	n, isNumber := v.(json.Number)
	if !isNumber {
		return nil, false
	}
	if old, err := strconv.ParseUint(n.String(), 10, 0); err == nil {
		if newID, found := idMap[uint(old)]; found {
			return json.RawMessage(strconv.FormatUint(uint64(newID), 10)), true
		}
	}
	return json.RawMessage("null"), true
}
