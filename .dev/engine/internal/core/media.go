package core

import (
	"os"
	"path"
	"path/filepath"
	"strings"
)

// mediaFolder is a checkout's folder of media: large files a document shows (a video, a scene, a
// chart's data), outside git and outside review.
const mediaFolder = "media"

// mediaTypes are the types a media file is sent as, by its ending; any other ending is sent as
// bytes of no type.
var mediaTypes = map[string]string{
	".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml",
	".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".mkv": "video/x-matroska",
	".json": "application/json", ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8",
	".csv": "text/csv; charset=utf-8", ".txt": "text/plain; charset=utf-8",
}

// MediaFile is one file of a project's media folder, found and checked: its full path with every
// link resolved, and the type it is sent as.
type MediaFile struct {
	Path string
	Type string
}

// Media answers one file of a project's media folder, `media/` at the top of a checkout: the
// worktree's when one is named and holds the folder, else the main checkout's. rel is the file's
// path inside that folder, `<name>/<file…>`. The folder itself may be a link (a worktree's is one
// to the main checkout's); below it no link is followed out of the folder `<name>`, no part of
// the path may start with a dot, and only a plain file is answered. It reads no file: the caller
// sends it, whole or in parts.
func (e *Engine) Media(project, worktree, rel string) (*MediaFile, error) {
	p, r, err := e.docsRoot(project, worktree)
	if err != nil {
		return nil, err
	}
	if !p.There {
		return nil, notFound("project %q is gone: it has no media", project)
	}
	clean, err := cleanRel(rel)
	if err != nil {
		return nil, err
	}
	parts := strings.Split(clean, "/")
	if len(parts) < 2 {
		return nil, notFound("%s names no media file: a media file is media/<name>/<file>", clean)
	}
	for _, part := range parts {
		if strings.HasPrefix(part, ".") {
			return nil, notFound("%s is hidden: no file or folder whose name starts with a dot is read", clean)
		}
	}
	root, err := mediaRoot(p.Repo, r.dir)
	if err != nil {
		return nil, notFound("%s has no media folder: %v", project, err)
	}
	// The folder of the name is the bound: the file, every link resolved, lies inside it.
	own, err := filepath.EvalSymlinks(filepath.Join(root, parts[0]))
	if err != nil || own != filepath.Join(root, parts[0]) {
		return nil, notFound("no media file %s in %s", clean, project)
	}
	full, err := filepath.EvalSymlinks(filepath.Join(root, filepath.FromSlash(clean)))
	if err != nil || !within(full, own) {
		return nil, notFound("no media file %s in %s", clean, project)
	}
	if st, err := os.Stat(full); err != nil || !st.Mode().IsRegular() {
		return nil, notFound("no media file %s in %s", clean, project)
	}
	ctype := mediaTypes[strings.ToLower(path.Ext(clean))]
	if ctype == "" {
		ctype = "application/octet-stream"
	}
	return &MediaFile{Path: full, Type: ctype}, nil
}

// mediaRoot answers a checkout's media folder with its links resolved. The main checkout's may be
// a link to wherever master keeps the files. A worktree's is taken only when it is that same
// folder (the link the workspace's link step makes) or a folder inside the worktree itself;
// without one, the main checkout's stands in.
func mediaRoot(repo, dir string) (string, error) {
	main, mainErr := realDir(filepath.Join(repo, mediaFolder))
	if dir == repo {
		return main, mainErr
	}
	mine, err := realDir(filepath.Join(dir, mediaFolder))
	if err != nil {
		return main, mainErr
	}
	if mainErr == nil && mine == main {
		return mine, nil
	}
	if top, err := filepath.EvalSymlinks(dir); err == nil && within(mine, top) {
		return mine, nil
	}
	return main, mainErr
}

// realDir resolves a folder's links and says whether it is a folder.
func realDir(dir string) (string, error) {
	real, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return "", err
	}
	st, err := os.Stat(real)
	if err != nil {
		return "", err
	}
	if !st.IsDir() {
		return "", &os.PathError{Op: "open", Path: dir, Err: os.ErrInvalid}
	}
	return real, nil
}
