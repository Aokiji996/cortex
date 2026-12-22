package core

// Files that say nothing of the content are left out. Under the openspec folder of a worktree,
// such a file never waits for master, cannot be put in review and is not listed by tree: a LaTeX
// build file (a name that is a .tex file's stem beside it with a build ending: main.aux beside
// main.tex), any file named paper.yaml, OpenSpec's own configuration of the project
// (openspec/config.yaml, or config.yml), the project's own OpenSpec schemas (everything under
// openspec/schemas/), and any file git ignores. A .log with no .tex of its stem
// beside it is no build file: a run's log is kept. The PDF built from a .tex stays: it is the
// content. Such a file is still merged with its worktree like any other: it is only not reviewed.

import (
	"os"
	"path"
	"path/filepath"
	"strings"

	"hub/internal/gitx"
)

// buildEndings are the endings of LaTeX's build files, the longest first.
var buildEndings = []string{".fdb_latexmk", ".synctex.gz", ".run.xml", ".synctex", ".aux", ".log", ".out", ".toc", ".lof", ".lot",
	".bbl", ".blg", ".bcf", ".fls", ".xdv", ".dvi", ".nav", ".snm", ".vrb", ".idx", ".ilg", ".ind"}

// settingsFile is the name of a file that holds settings, never content.
const settingsFile = "paper.yaml"

// openspecConfig are the paths, from a checkout's top, of OpenSpec's own configuration of the
// project: written by the project script and by OpenSpec's tooling, never a document.
var openspecConfig = map[string]bool{docsFolder + "/config.yaml": true, docsFolder + "/config.yml": true}

// openspecSchemas is the folder, from a checkout's top, of the project's own OpenSpec schemas: the
// form a change's files take and their templates, read by OpenSpec's tooling, never a document.
const openspecSchemas = docsFolder + "/schemas/"

// buildOf answers the .tex file a path is a build file of: the file of its stem beside it, where
// there says that file is there; "" for none.
func buildOf(rel string, there func(tex string) bool) string {
	for _, ending := range buildEndings {
		stem, ok := strings.CutSuffix(rel, ending)
		if !ok || stem == "" || strings.HasSuffix(stem, "/") {
			continue
		}
		if tex := stem + ".tex"; there(tex) {
			return tex
		}
	}
	return ""
}

// leftOutWhy says why a file under openspec/ (rel from the checkout's top) is left out by its name
// alone: OpenSpec's configuration, a file of the project's OpenSpec schemas, a settings file, or a
// build file of the .tex beside it; "" for none.
func leftOutWhy(rel string, there func(tex string) bool) string {
	if openspecConfig[rel] {
		return "OpenSpec's configuration of the project holds settings, not content"
	}
	if strings.HasPrefix(rel, openspecSchemas) {
		return "an OpenSpec schema of the project holds the form of its changes, not content"
	}
	if path.Base(rel) == settingsFile {
		return "a " + settingsFile + " holds settings, not content"
	}
	if tex := buildOf(rel, there); tex != "" {
		return "a build file of " + path.Base(tex)
	}
	return ""
}

// ignoredWhy is why a file git ignores is left out.
const ignoredWhy = "git ignores it"

// leftOutOf answers, for paths of one checkout (dir, each from its top), why each one that is left
// out is: by its name, or because git ignores it, asked in one run for all of them. there says
// whether a .tex file is among what the look found; a file not found there is looked for on disk.
func (e *Engine) leftOutOf(dir string, paths []string, there func(tex string) bool) map[string]string {
	onDisk := func(tex string) bool {
		if there != nil && there(tex) {
			return true
		}
		st, err := os.Lstat(filepath.Join(dir, filepath.FromSlash(tex)))
		return err == nil && st.Mode().IsRegular()
	}
	out := map[string]string{}
	var ask []string
	for _, rel := range paths {
		if why := leftOutWhy(rel, onDisk); why != "" {
			out[rel] = why
			continue
		}
		ask = append(ask, rel)
	}
	if len(ask) == 0 {
		return out
	}
	ignored, err := gitx.Ignored(dir, ask)
	if err != nil {
		// A folder that is no git checkout ignores nothing.
		if !strings.Contains(err.Error(), "not a git repository") {
			e.cfg.Log("ask git what it ignores in %s: %v", filepath.Base(dir), err)
		}
		return out
	}
	for rel := range ignored {
		out[rel] = ignoredWhy
	}
	return out
}

// leftOutPlace says why an item's file is left out: a file under openspec/ that says nothing of
// the content; "" for any other.
func (e *Engine) leftOutPlace(pl *place) string {
	if pl.side != "docs" {
		return ""
	}
	return e.leftOutOf(pl.dir, []string{pl.rel}, nil)[pl.rel]
}

// leftOutRefusal is the words for putting in review, or checking, a file that is left out.
func leftOutRefusal(item, why string) error {
	return invalid("%s: %s: master does not review it", item, why)
}
