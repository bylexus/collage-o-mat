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
// (PhotoCount and SizeBytes are those of the copy) and the number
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
// collage (photos and ContentBytes) are more than the limit, the copy is
// refused before anything is copied (quota.CopyError, apperr conflict). The
// complete copy is checked again in the transaction (see checkCopyLimit).
func (s *Service) Duplicate(ctx context.Context, userID, id uint, name string) (*DuplicateResult, error) {
	name, err := validName(name)
	if err != nil {
		return nil, err
	}
	if err := s.checkDuplicateQuota(ctx, userID, id); err != nil {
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
		src, err = s.store.FindWithSettingsForUser(ctx, userID, id)
		if err != nil {
			return err
		}
		c := Collage{UserID: userID, Name: name, Settings: src.Settings}
		if err := s.store.Create(ctx, &c); err != nil {
			return err
		}

		copies, err = s.photos.CopyAllForCollage(ctx, src.ID, c.ID)
		if err != nil {
			return fmt.Errorf("copy photos of collage %d to collage %d: %w", src.ID, c.ID, err)
		}
		texts, err := s.store.ListTexts(ctx, src.ID)
		if err != nil {
			return err
		}
		shapes, err := s.store.ListShapes(ctx, src.ID)
		if err != nil {
			return err
		}
		sum, err := s.fillCopy(ctx, &c, textData(texts), shapeData(shapes), copies.IDs)
		if err != nil {
			return fmt.Errorf("duplicate collage %d: %w", src.ID, err)
		}
		if err := s.checkCopyLimit(ctx, sum); err != nil {
			return err
		}
		result = &DuplicateResult{Summary: *sum, SkippedPhotos: copies.Skipped}
		return nil
	})
	if err != nil {
		s.removeCopiedFiles(copies.Files)
		return nil, err
	}

	// The thumbnail file is named by the collage id, which is safe to use
	// only after the commit (see removeCopiedFiles). The copy is complete without it.
	if err := s.copyThumbnail(ctx, src, &result.Collage); err != nil {
		slog.Error("duplicate collage: copy thumbnail", "source", id, "collage", result.ID, "err", err)
	}
	return result, nil
}

// checkDuplicateQuota checks that a copy of the collage id of the user fits
// into the user's storage limit. It runs before the transaction of
// Duplicate, so that the reads do not make the read-to-write lock upgrade
// window of the transaction longer. It is a fast fail only; the check in the
// transaction (checkCopyLimit) is the guarantee.
func (s *Service) checkDuplicateQuota(ctx context.Context, userID, id uint) error {
	c, err := s.store.FindForUser(ctx, userID, id)
	if err != nil {
		return err
	}
	used, limit, err := s.quotas.Usage(ctx, userID)
	if err != nil {
		return err
	}
	if limit == 0 {
		return nil
	}
	photoBytes, err := s.photos.SizeByCollage(ctx, id)
	if err != nil {
		return fmt.Errorf("size of collage %d: %w", id, err)
	}
	needed := photoBytes + c.ContentBytes
	if quota.Exceeds(used, needed, limit) {
		return quota.CopyError(used, limit, needed)
	}
	return nil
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

// fillCopy completes the new collage c, whose photos are already stored: it
// remaps the photo ids in c.Settings by idMap (see remapPhotoIDs), stores
// copies of texts and shapes (see copyElements), updates the ContentBytes and
// returns the stored collage (without Settings) with its photo stats. It runs
// in the transaction that made c.
func (s *Service) fillCopy(ctx context.Context, c *Collage, texts, shapes []ElementData, idMap map[uint]uint) (*Summary, error) {
	settings, changed, err := remapPhotoIDs(c.Settings, settingsPhotoIDPaths, idMap)
	if err != nil {
		return nil, fmt.Errorf("remap photo ids in settings: %w", err)
	}
	if changed {
		if err := s.store.UpdateSettingsForUser(ctx, c.UserID, c.ID, settings); err != nil {
			return nil, err
		}
	}
	newTexts, err := copyElements("text", texts, idMap)
	if err != nil {
		return nil, err
	}
	if err := s.store.ReplaceTexts(ctx, c.ID, textRows(c.ID, newTexts)); err != nil {
		return nil, err
	}
	newShapes, err := copyElements("shape", shapes, idMap)
	if err != nil {
		return nil, err
	}
	if err := s.store.ReplaceShapes(ctx, c.ID, shapeRows(c.ID, newShapes)); err != nil {
		return nil, err
	}

	if err := s.store.UpdateContentBytes(ctx, c.ID); err != nil {
		return nil, err
	}

	// Reload to return the stored timestamps and sizes.
	stored, err := s.store.FindForUser(ctx, c.UserID, c.ID)
	if err != nil {
		return nil, err
	}
	stats, err := s.photos.StatsByCollages(ctx, []uint{c.ID})
	if err != nil {
		return nil, fmt.Errorf("count photos of collage %d: %w", c.ID, err)
	}
	sum := summary(*stored, stats[c.ID])
	return &sum, nil
}

// removeCopiedFiles removes the photo files that a failed copy has
// written; its rows are rolled back. It removes only these files and not the
// directory of the collage: the id of the rolled-back collage can already
// belong to another one. An error is only logged.
func (s *Service) removeCopiedFiles(files []string) {
	if err := s.photos.RemoveFiles(files); err != nil {
		slog.Error("remove photo files of failed collage copy", "err", err)
	}
}

// copyElements returns copies of texts or shapes with new ids. The props are
// the same, except for the photo ids at elementPhotoIDPaths, which are changed
// by idMap (see remapPhotoIDs). kind names the element in the errors.
func copyElements(kind string, elements []ElementData, idMap map[uint]uint) ([]ElementData, error) {
	out := make([]ElementData, len(elements))
	for i, e := range elements {
		props, _, err := remapPhotoIDs(e.Props, elementPhotoIDPaths, idMap)
		if err != nil {
			return nil, fmt.Errorf("remap photo ids in %s %d: %w", kind, i+1, err)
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
// here too, else a duplicate or an import keeps the id of the source collage.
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
