// Package admin contains the user management of the admin section: list,
// create, edit (admin role, active flag, new password, storage limit, UI
// language) and delete users. The users and sessions tables belong to the
// auth package (auth.GormStore); the collages, photos, storage usage and
// avatars of a user are reached only through the interfaces Collages, Quotas
// and Avatars.
package admin

import (
	"context"
	"errors"
	"fmt"

	"collageomat/internal/apperr"
	"collageomat/internal/auth"
	"collageomat/internal/collage"
	"collageomat/internal/profile"
	"collageomat/internal/quota"
)

// Errors of the admin rules (fixed message, no params).
func errSelfAdmin() error {
	return apperr.Conflict("admin.selfAdmin", nil, "you cannot change your own admin role")
}

func errSelfActive() error {
	return apperr.Conflict("admin.selfActive", nil, "you cannot deactivate your own account")
}

func errSelfPassword() error {
	return apperr.Conflict("admin.selfPassword", nil, "you cannot set your own password here; use the Profile page")
}

func errSelfDelete() error {
	return apperr.Conflict("admin.selfDelete", nil, "you cannot delete your own account")
}

func errLastAdmin() error {
	return apperr.Conflict("admin.lastAdmin", nil, "at least one active admin must remain")
}

// Collages is the part of the collage domain that the user management needs.
// The collage package implements it (*collage.Service), package app wires it.
type Collages interface {
	// List returns the collages of the user with photo count and size.
	List(ctx context.Context, userID uint) ([]collage.Summary, error)
	// Delete deletes the collage with its photo rows and photo files.
	Delete(ctx context.Context, userID, id uint) error
	// CountsByUser returns the number of collages and of photos per user
	// id. Users without collages may be missing (count 0).
	CountsByUser(ctx context.Context) (collages, photos map[uint]int, err error)
}

// Quotas gives the storage usage of the user list and the server default
// limit. The quota package implements it (*quota.Service), package
// app wires it.
type Quotas interface {
	// UsedBytesAllUsers returns the used photo bytes per user id. Users
	// without photos may be missing (0 bytes).
	UsedBytesAllUsers(ctx context.Context) (map[uint]int64, error)
	// DefaultLimit returns the server default storage limit in bytes;
	// 0 = unlimited.
	DefaultLimit(ctx context.Context) (int64, error)
}

// Avatars gives the avatar of any user. The profile package implements it
// (*profile.Service), package app wires it.
type Avatars interface {
	// Avatar returns apperr.ErrNotFound if the user has no avatar.
	Avatar(ctx context.Context, userID uint) (*profile.Avatar, error)
	// AvatarVersion returns nil if the user has no avatar.
	AvatarVersion(ctx context.Context, userID uint) (*int64, error)
	// AvatarVersions returns the avatar version per user id; users without
	// avatar are missing.
	AvatarVersions(ctx context.Context) (map[uint]int64, error)
}

// UserSummary is a user with its avatar version, usage counts and storage
// usage (list entry; create and update return it too). The own limit is
// User.MaxStorageBytes.
type UserSummary struct {
	auth.User
	// AvatarVersion is nil if the user has no avatar.
	AvatarVersion *int64
	CollageCount  int
	PhotoCount    int
	// UsedStorageBytes is the sum of the photo sizes of the user.
	UsedStorageBytes int64
	// EffectiveMaxStorageBytes is the own limit or, if none is set, the
	// server default; 0 = unlimited.
	EffectiveMaxStorageBytes int64
}

// Service holds the user management rules. Every changing method takes the
// id of the logged-in admin (actorID) for the self-protection rules: an
// admin cannot demote, deactivate or delete their own account or set their
// own password here. After every change at least one active admin must
// remain.
type Service struct {
	users    *auth.GormStore
	collages Collages
	quotas   Quotas
	avatars  Avatars
}

// NewService returns the admin service.
func NewService(users *auth.GormStore, collages Collages, quotas Quotas, avatars Avatars) *Service {
	return &Service{users: users, collages: collages, quotas: quotas, avatars: avatars}
}

// ListUsers returns all users with avatar versions, counts and storage
// usage, ordered by username.
func (s *Service) ListUsers(ctx context.Context) ([]UserSummary, error) {
	users, err := s.users.ListUsers(ctx)
	if err != nil {
		return nil, err
	}
	collages, photos, err := s.collages.CountsByUser(ctx)
	if err != nil {
		return nil, fmt.Errorf("count usage of users: %w", err)
	}
	used, err := s.quotas.UsedBytesAllUsers(ctx)
	if err != nil {
		return nil, fmt.Errorf("storage usage of users: %w", err)
	}
	versions, err := s.avatars.AvatarVersions(ctx)
	if err != nil {
		return nil, fmt.Errorf("avatar versions of users: %w", err)
	}
	def, err := s.quotas.DefaultLimit(ctx)
	if err != nil {
		return nil, fmt.Errorf("default storage limit: %w", err)
	}
	out := make([]UserSummary, len(users))
	for i, u := range users {
		var version *int64
		if v, ok := versions[u.ID]; ok {
			version = &v
		}
		out[i] = newSummary(u, version, collages[u.ID], photos[u.ID], used[u.ID], def)
	}
	return out, nil
}

// CreateUser creates u as a new active user (see auth.CreateUser for the
// rules and errors). u.MaxStorageBytes is the own storage limit (0 =
// unlimited) or nil for the server default, u.Language the UI language or
// nil for the browser language preference.
func (s *Service) CreateUser(ctx context.Context, u auth.User, password string) (*UserSummary, error) {
	if err := auth.CreateUser(ctx, s.users, &u, password); err != nil {
		return nil, err
	}
	return s.summary(ctx, u)
}

// UpdateUser sets the admin and active flags, the own storage limit, the UI
// language and, if newPassword is not empty, a new password of the user id in
// one transaction. An admin may change their own storage limit and
// language. Deactivating the user or setting a new password deletes all
// sessions of the user; a new password also ends the passkey-only mode
// (recovery). Errors: apperr.ErrNotFound for an unknown user,
// apperr.Conflict for a self-protection rule or if no active admin would
// remain, an apperr validation error for an invalid password, limit or
// language.
func (s *Service) UpdateUser(
	ctx context.Context, actorID, id uint, upd auth.UserUpdate, newPassword string,
) (*UserSummary, error) {
	self := actorID == id
	if err := auth.ValidateMaxStorage(upd.MaxStorageBytes); err != nil {
		return nil, err
	}
	if err := auth.ValidateLanguage(upd.Language); err != nil {
		return nil, err
	}
	var hash string
	if newPassword != "" {
		if self {
			return nil, errSelfPassword()
		}
		var err error
		if hash, err = auth.HashPassword(newPassword); err != nil {
			return nil, err
		}
	}
	err := s.users.InTx(ctx, func(ctx context.Context) error {
		u, err := s.users.FindUser(ctx, id)
		if err != nil {
			return err
		}
		if self && upd.IsAdmin != u.IsAdmin {
			return errSelfAdmin()
		}
		if self && upd.IsActive != u.IsActive {
			return errSelfActive()
		}
		if err := s.users.UpdateUser(ctx, id, upd); err != nil {
			return err
		}
		if hash != "" {
			err = s.users.SetPassword(ctx, id, 0, hash)
		} else if !upd.IsActive {
			err = s.users.DeleteSessions(ctx, id, 0)
		}
		if err != nil {
			return err
		}
		return s.ensureActiveAdmin(ctx)
	})
	if err != nil {
		return nil, err
	}
	u, err := s.users.FindUser(ctx, id)
	if err != nil {
		return nil, err
	}
	return s.summary(ctx, *u)
}

// DeleteUser deletes the user id with all data: first each collage through
// Collages.Delete (photo rows and files), then the users row (the foreign
// keys remove connectors, avatar, sessions and the remaining rows). A
// failed call can be repeated: collages that are already gone are not
// listed again. Errors: apperr.ErrNotFound for an unknown user,
// apperr.Conflict for the own account or if no active admin would remain.
func (s *Service) DeleteUser(ctx context.Context, actorID, id uint) error {
	if actorID == id {
		return errSelfDelete()
	}
	// Check the rules before any data is removed, and log the user out so
	// that no new collages appear while they are deleted.
	err := s.users.InTx(ctx, func(ctx context.Context) error {
		u, err := s.users.FindUser(ctx, id)
		if err != nil {
			return err
		}
		if u.IsAdmin && u.IsActive {
			n, err := s.users.CountActiveAdmins(ctx)
			if err != nil {
				return err
			}
			if n <= 1 {
				return errLastAdmin()
			}
		}
		return s.users.DeleteSessions(ctx, id, 0)
	})
	if err != nil {
		return err
	}

	collages, err := s.collages.List(ctx, id)
	if err != nil {
		return fmt.Errorf("list collages of user %d: %w", id, err)
	}
	for _, c := range collages {
		err := s.collages.Delete(ctx, id, c.ID)
		if err != nil && !errors.Is(err, apperr.ErrNotFound) {
			return fmt.Errorf("delete collage %d of user %d: %w", c.ID, id, err)
		}
	}

	return s.users.InTx(ctx, func(ctx context.Context) error {
		if err := s.users.DeleteUser(ctx, id); err != nil {
			return err
		}
		return s.ensureActiveAdmin(ctx)
	})
}

// Avatar returns the avatar of the user id, or apperr.ErrNotFound.
func (s *Service) Avatar(ctx context.Context, id uint) (*profile.Avatar, error) {
	return s.avatars.Avatar(ctx, id)
}

// summary returns the list entry of one user.
func (s *Service) summary(ctx context.Context, u auth.User) (*UserSummary, error) {
	collages, err := s.collages.List(ctx, u.ID)
	if err != nil {
		return nil, fmt.Errorf("list collages of user %d: %w", u.ID, err)
	}
	photos, used := 0, int64(0)
	for _, c := range collages {
		photos += c.PhotoCount
		used += c.SizeBytes
	}
	version, err := s.avatars.AvatarVersion(ctx, u.ID)
	if err != nil {
		return nil, fmt.Errorf("avatar version of user %d: %w", u.ID, err)
	}
	def, err := s.quotas.DefaultLimit(ctx)
	if err != nil {
		return nil, fmt.Errorf("default storage limit: %w", err)
	}
	sum := newSummary(u, version, len(collages), photos, used, def)
	return &sum, nil
}

// newSummary returns the list entry of u; defaultLimit is the server default
// storage limit.
func newSummary(u auth.User, avatarVersion *int64, collages, photos int, used, defaultLimit int64) UserSummary {
	return UserSummary{
		User: u, AvatarVersion: avatarVersion, CollageCount: collages, PhotoCount: photos,
		UsedStorageBytes: used, EffectiveMaxStorageBytes: quota.Effective(u.MaxStorageBytes, defaultLimit),
	}
}

// ensureActiveAdmin returns apperr.Conflict if no active admin is left. Call
// it in the transaction of the change, after the change.
func (s *Service) ensureActiveAdmin(ctx context.Context) error {
	n, err := s.users.CountActiveAdmins(ctx)
	if err != nil {
		return err
	}
	if n == 0 {
		return errLastAdmin()
	}
	return nil
}
