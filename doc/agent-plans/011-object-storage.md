# Object storage and WebDAV for photos

**Ticket/Source:** none (rough idea of the developer, 2026-12-24)
**Branch:** none
**Status:** idea (not planned yet)

## Goal

The app can store uploaded photos in other storage systems, not only on the local disk:

- Store files in an object storage (Amazon S3, Hetzner Object Storage).
- Store files on a WebDAV server.
- All file access goes through a common interface. The file system is the first implementation.
- The operator configures the storage globally in the backend with environment variables.
- Optional, later: users can configure their own storage in the frontend, so that they can access their own
  storage. The UI name is "Storage connectors", analogous to the image connectors.

Developer's original wording: "implement other storage mechanisms (for uploaded photos): store to object
storage (Amazon S3, Hetzner object storage); implement all file access through a common interface (file
system as the first implementation); (optional, later) Allow the users to configure their own (backend)
object storage, so that they can access their own storage."

Addition of the developer (2026-12-24): "additional storage mechanism: WebDAV; in the backend: make it
configurable globally via env vars; frontend (later, optional): call this "Storage connectors", analog to
the image connectors"

## Possible phases

1. Common storage interface, with the file system as the first implementation (no change for the user).
2. Object storage (S3) and WebDAV implementations, configured globally with `COLLAGEOMAT_*` environment
   variables.
3. Optional, later: "Storage connectors" in the frontend (storage per user).

## Facts from the code (2026-12-24)

- Photos already use an interface: `FileStorage` (`Save`, `Open`, `Size`, `Remove`, `RemoveDir`) in
  `backend/internal/photo/service.go`, implemented by `DiskStorage` (`backend/internal/photo/storage.go`).
- Collage thumbnails use a separate interface: `ThumbnailFiles` (`Save`, `Open`, `Copy`, `Delete`),
  implemented by `DiskThumbnails` (both in `backend/internal/collage/thumbnail_files.go`).
- `backend/internal/app/app.go` and `backend/cmd/collageomat/photos.go` (`photos recalc-size`) create the
  concrete disk types directly.
- Avatars are in the database, not in files.
- The interfaces have no `context.Context` (no cancel or timeout for network access).
- `Open` returns an `io.ReadSeekCloser`, because the handlers use `http.ServeContent` (Range requests). An
  object storage gives a stream, so this needs a solution (range reads, or a buffer).
- The global configuration is read from `COLLAGEOMAT_*` environment variables in
  `backend/internal/config/config.go`.
- The image connectors are in `backend/internal/connector/` (backend) and
  `frontend/src/app/features/connectors/` (frontend, route `/settings/connectors`).
- `RemoveDir` has no direct equivalent in S3: list the objects by prefix, then delete them.

## Open questions (for the grilling)

1. Which files go to the external storage: only uploads, or also the photos that are imported from connectors
   (both use the same storage today), and the thumbnails?
2. One common interface for photos and thumbnails, or keep the two interfaces with a shared base?
3. Which environment variables are necessary (storage type, endpoint, bucket, region, access key, WebDAV
   URL, user, password, base path)? Can the secrets also come from a file (Docker secrets)?
4. Existing installations: is a migration of the files necessary (disk to S3 or WebDAV and back), for
   example as a CLI command? Can the two storages be in use at the same time (storage type per photo)?
5. Delivery to the browser: through the Go server as today, or with presigned URLs (less server traffic,
   but needs CORS for the canvas export)? Presigned URLs are an S3 function; WebDAV does not have them.
6. Is a local cache on the server necessary?
7. Libraries: for S3, the AWS SDK for Go, a smaller client, or own code? For WebDAV, a client library or own
   code with `net/http`? A new library needs the
   approval of the developer.
8. Error behaviour: what does the user see if the external storage is not available?
9. Phase 3: does the storage limit apply to the users' own storage? What happens to the photos if a user
   changes or removes the storage configuration, or deletes files directly in the storage?
10. Phase 3: do the storage connectors use the same code and page as the image connectors, or a separate
    domain and page?

## To check in the research

- Compatibility of Hetzner Object Storage with the S3 API (endpoint, region, addressing style, checksums).
- WebDAV: atomic write (temporary file, then `MOVE`), creation of parent directories (`MKCOL`), Range
  requests, authentication types, and differences between servers (for example Nextcloud, Synology).
- Consistency between the database transaction and the external storage (rollback, orphaned files).
- Phase 3: a server request to an endpoint that the user enters is an SSRF risk. Store the credentials
  encrypted (`backend/internal/secretbox`, as for the connector configuration).
- Desktop app: it stays on the local file system (to confirm).

## Related

- [006-encrypted-photos.md](006-encrypted-photos.md): encryption of the photo files. It changes the same
  read and write path, so the sequence of the two features is important.
- [user-storage-quota.md](done/user-storage-quota.md): storage limit per user.
- [collage-thumbnails.md](done/collage-thumbnails.md): thumbnail files.
- [duplicate-collage.md](done/duplicate-collage.md): copies the photo files of a collage.

## Next step

Research the current file access, the S3 API of the providers and WebDAV servers, grill the
developer (feature-workflow), then write the detailed plan.
