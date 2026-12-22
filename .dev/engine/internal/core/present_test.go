package core

// The projects of 03-present: a piece of writing is a project like one of 01-projects, found by
// the same scan, and a name is one project whichever folder holds it.

import (
	"path/filepath"
	"testing"
)

// fxMakePresent builds a project's folder in <ws>/03-present, as fxMakeProject does in
// 01-projects.
func fxMakePresent(t *testing.T, ws, id string) string {
	t.Helper()
	repo := filepath.Join(ws, "03-present", id)
	rvWrite(t, filepath.Join(repo, "openspec", "project.md"), "# "+id+"\n")
	rvGit(t, repo, "init", "-q", "-b", "main")
	fxCommit(t, repo)
	return repo
}

func TestProjectsOfPresentAreFound(t *testing.T) {
	e := fxOpen(t, Config{})
	repo := fxMakePresent(t, e.Workspace(), "iccv-paper")
	fxMakeProject(t, e.Workspace(), "depth")
	p := fxFind(t, e, "iccv-paper")
	if !p.There || p.Repo != repo || p.Docs != filepath.Join(repo, "openspec") {
		t.Fatalf("the project of 03-present is %+v, want its folder %s", p, repo)
	}
	if d := fxFind(t, e, "depth"); !d.There || d.Repo != filepath.Join(e.Workspace(), "01-projects", "depth") {
		t.Fatalf("the project of 01-projects is %+v", d)
	}
	// Its worktrees are taken, watched and reviewed like any project's.
	dir := fxWorktree(t, p, "write-paper")
	r, err := e.Take("cc", TakeIn{Dir: dir})
	if err != nil || r.Project != "iccv-paper" || r.Worktree != "write-paper" || r.Repo != repo {
		t.Fatalf("take in a worktree of a project of 03-present: %v %+v", err, r)
	}
	rvWrite(t, filepath.Join(dir, "openspec", "changes", "write-paper", "proposal.md"), "# What the paper claims\n")
	fxLook(e)
	items, err := e.Items("iccv-paper", "", "")
	if err != nil || len(items) != 1 || items[0].Item != "write-paper:openspec/changes/write-paper/proposal.md" || items[0].State != "needs_review" {
		t.Fatalf("the changed file of its worktree: %v %+v", err, items)
	}
	// A folder in the main checkout is still refused.
	if _, err := e.Take("cc", TakeIn{Dir: repo}); err == nil {
		t.Fatal("a take in the main checkout of a project of 03-present was taken")
	}
}

func TestOneNameIsOneProject(t *testing.T) {
	log := &ntLog{}
	e := fxOpen(t, Config{Log: log.logf})
	present := fxMakePresent(t, e.Workspace(), "same")
	if p := fxFind(t, e, "same"); p.Repo != present {
		t.Fatalf("alone in 03-present, the project is %+v", p)
	}
	// The same name in 01-projects: that folder is the project, the other is left out, said once.
	research := fxMakeProject(t, e.Workspace(), "same")
	for i := 0; i < 3; i++ {
		if p := fxFind(t, e, "same"); p.Repo != research || !p.There {
			t.Fatalf("with both folders there, the project is %+v, want %s", p, research)
		}
	}
	ps, _ := e.Projects()
	if len(ps) != 1 {
		t.Fatalf("one name is one project: %+v", ps)
	}
	if n := log.count(present, "left out"); n != 1 {
		t.Fatalf("the folder left out was said %d times, want once", n)
	}
}
