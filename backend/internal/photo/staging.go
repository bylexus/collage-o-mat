package photo

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"path"

	"collageomat/internal/collage"
)

const (
	// stagingDir is the directory for photo files that do not belong to a
	// collage yet. It is in the photo directory, so that a file can be moved to
	// its collage without a copy. Collage directories have only digits in their
	// name (see collageDir).
	stagingDir = ".staging"
	// moveListName is the name of the file in the directory of a stagedPhotos
	// with the final paths of its photo files (JSON list). It is written before
	// the first file is moved. RemoveStaged needs it after a crash.
	moveListName = "moves.json"
	// stagedFilesDir is the directory of the photo files in the directory of a
	// stagedPhotos.
	stagedFilesDir = "files"
)

// stagedPhotos implements collage.StagedPhotos.
type stagedPhotos struct {
	store Store
	files FileStorage
	// dir is the own directory of this set in stagingDir.
	dir string
	// photos are the new photos. Before Store, FileName is only the name of the
	// file in stagedFilesDir. Store adds the directory of the collage; the name stays.
	photos []*Photo
	// moving is true if files can be at their final path.
	moving bool
}

// StagePhotos implements collage.Photos.
func (c *CollagePhotos) StagePhotos() collage.StagedPhotos {
	return &stagedPhotos{store: c.store, files: c.files, dir: stagingDir + "/" + rand.Text()}
}

// Add implements collage.StagedPhotos. The source asset ID is that of an
// upload (see uploadAssetID).
func (s *stagedPhotos) Add(in collage.NewPhoto) error {
	img, err := checkImage(in.Data, in.MimeType)
	if err != nil {
		return err
	}
	p := &Photo{
		SourceAssetID: uploadAssetID(img.Data),
		FileName:      rand.Text() + img.Ext,
		SizeBytes:     int64(len(img.Data)),
		MimeType:      img.MimeType,
		WidthPx:       img.Width,
		HeightPx:      img.Height,
		Props:         in.Props,
	}
	if err := s.files.Save(stagedPath(s.dir, p.FileName), bytes.NewReader(img.Data)); err != nil {
		return err
	}
	s.photos = append(s.photos, p)
	return nil
}

// Store implements collage.StagedPhotos.
func (s *stagedPhotos) Store(ctx context.Context, collageID uint) ([]uint, error) {
	if len(s.photos) == 0 {
		return nil, nil
	}
	for _, p := range s.photos {
		p.CollageID = collageID
		p.FileName = collageDir(collageID) + "/" + p.FileName
	}
	if err := s.store.CreateAll(ctx, s.photos); err != nil {
		return nil, err
	}
	list, err := json.Marshal(s.fileNames())
	if err != nil {
		return nil, fmt.Errorf("encode move list: %w", err)
	}
	if err := s.files.Save(s.dir+"/"+moveListName, bytes.NewReader(list)); err != nil {
		return nil, err
	}
	s.moving = true
	if err := s.moveAll(collageID); err != nil {
		return nil, err
	}
	ids := make([]uint, len(s.photos))
	for i, p := range s.photos {
		ids[i] = p.ID
	}
	return ids, nil
}

// moveAll moves all files to the directory of the collage. The collage is new
// and usually has no directory: then one rename of the complete directory is
// enough. Else (e.g. an empty directory of a rolled-back collage with the same
// id), the files are moved one by one, which is slow for many files.
func (s *stagedPhotos) moveAll(collageID uint) error {
	if s.files.Move(s.dir+"/"+stagedFilesDir, collageDir(collageID)) == nil {
		return nil
	}
	for _, p := range s.photos {
		if err := s.files.Move(stagedPath(s.dir, p.FileName), p.FileName); err != nil {
			return err
		}
	}
	return nil
}

// stagedPath returns the path of the photo file fileName (with or without the
// directory of the collage) in the directory dir of a stagedPhotos.
func stagedPath(dir, fileName string) string {
	return dir + "/" + stagedFilesDir + "/" + path.Base(fileName)
}

// Close implements collage.StagedPhotos. It removes only the own files, not
// the directory of the collage: the id of a rolled-back collage can already
// belong to another one.
func (s *stagedPhotos) Close(committed bool) error {
	if s.moving && !committed {
		if err := removeFiles(s.files, s.fileNames()); err != nil {
			// The move list stays, so that the next start can try again.
			return err
		}
	}
	return s.files.RemoveDir(s.dir)
}

func (s *stagedPhotos) fileNames() []string {
	names := make([]string, len(s.photos))
	for i, p := range s.photos {
		names[i] = p.FileName
	}
	return names
}

// RemoveStaged removes the staged photo files that an earlier run left (e.g.
// after a crash). Run it at the start, before the first request.
//
// Files that were already moved to a collage are removed only if they are in a
// move list and no photo has them (the transaction was not committed). If a
// photo has a file that is still staged (the disk lost the move), it is moved
// again. A directory that cannot be cleaned up is only logged and stays for the
// next start.
func RemoveStaged(ctx context.Context, store *GormStore, files FileStorage) error {
	dirs, err := files.List(stagingDir)
	if err != nil {
		return err
	}
	for _, name := range dirs {
		dir := stagingDir + "/" + name
		err := finishMoves(ctx, store, files, dir)
		if err == nil {
			err = files.RemoveDir(dir)
		}
		if err != nil {
			slog.Error("clean up staged photo files", "dir", dir, "err", err)
		}
	}
	return nil
}

// finishMoves completes or reverts the moves of the staging directory dir (see
// RemoveStaged). Without a move list, no file was moved.
func finishMoves(ctx context.Context, store *GormStore, files FileStorage, dir string) error {
	f, err := files.Open(dir + "/" + moveListName)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer f.Close()
	data, err := io.ReadAll(f)
	if err != nil {
		return fmt.Errorf("read move list: %w", err)
	}
	var names []string
	if err := json.Unmarshal(data, &names); err != nil {
		return fmt.Errorf("decode move list: %w", err)
	}
	existing, err := store.ExistingFileNames(ctx, names)
	if err != nil {
		return err
	}
	committed := make(map[string]bool, len(existing))
	for _, name := range existing {
		committed[name] = true
	}
	for _, name := range names {
		if !committed[name] {
			if err := files.Remove(name); err != nil {
				return err
			}
			continue
		}
		if err := files.Move(stagedPath(dir, name), name); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	return nil
}
