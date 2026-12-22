package jobs

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"

	"cortexpapers/internal/candidates"
	"cortexpapers/internal/fail"
	"cortexpapers/internal/index"
)

const maxInputText = 64 << 10

// Field is one input of a kind, as the Console draws it: text, long_text, papers (Zotero keys),
// choice (one of its options), bool, or anchors (the upkeep folder's anchors, by name).
type Field struct {
	Name     string `json:"name"`
	Label    string `json:"label"`
	Type     string `json:"type"`
	Options  any    `json:"options"`
	Required bool   `json:"required"`
}

// Kind is a kind of job: its words name the skill its agent uses. Finds says that it files
// candidates, FromCard that the Console starts it (an import starts from the candidates).
type Kind struct {
	Kind     string  `json:"kind"`
	Title    string  `json:"title"`
	Words    string  `json:"words"`
	Fields   []Field `json:"fields"`
	Finds    bool    `json:"finds"`
	FromCard bool    `json:"from_card"`
}

var kinds = []Kind{
	{"search", "Search for papers", "Use the search-paper skill with the guidance and anchors. File your candidates in one batch, then report what you found and any failed searches.", []Field{
		{Name: "guidance", Label: "Guidance", Type: "long_text"},
		{Name: "anchors", Label: "Anchors", Type: "anchors"},
	}, true, true},
	{"gmail_check", "Check Gmail subscriptions", "Use the gmail-check skill. File every paper found in one batch, then report the result and any failures.", []Field{}, true, true},
	{"venue_watch", "Check watched venues", "Use the venue skill to run the venue watch for the selected papers, or all watched papers when none are selected. Report what was found and any failures. Only the venue skill's scripts write the watch record.", []Field{
		{Name: "papers", Label: "Papers", Type: "papers"},
	}, false, true},
	{"venue_state", "Set venue watch state", "Use the venue skill to set the watch state of the selected papers in the watch record. Report what changed and any failures.", []Field{
		{Name: "papers", Label: "Papers", Type: "papers", Required: true},
		{Name: "state", Label: "State", Type: "choice", Options: []string{"watch", "ignored", "report"}, Required: true},
	}, false, true},
	{"venue_resolve", "Resolve venues", "Use the venue skill to preview the proposed Zotero changes for the selected papers. Apply only approved rows and report what was written and any failures.", []Field{
		{Name: "papers", Label: "Papers", Type: "papers", Required: true},
	}, false, true},
	{"venue_undo", "Undo venue resolution", "Use the venue skill to preview the proposed Zotero undo for the selected papers. Apply only approved rows and report what was written and any failures.", []Field{
		{Name: "papers", Label: "Papers", Type: "papers", Required: true},
	}, false, true},
	{"sync", "Sync the library", "Use the sync skill to preview changes to the requested collection pages and notes. Apply only approved rows and report what was written and any failures.", []Field{
		{Name: "collections", Label: "Collection pages", Type: "bool"},
		{Name: "notes", Label: "Notes", Type: "choice", Options: []string{"", "missing", "rename"}},
	}, false, true},
	{"import", "Import candidates", "Use the import-candidates skill: give the rows in the job's answer to import_candidates.py --candidates with the collection key. Run --preview first and send its rows as the preview for master's decision. Apply only approved rows with --apply --plan. " + candidates.ReceiptWords + " Then finish with a report.", []Field{}, false, false},
}

func kindOf(kind string) (Kind, bool) {
	for _, k := range kinds {
		if k.Kind == kind {
			return k, true
		}
	}
	return Kind{}, false
}

// Kinds answers GET /v1/papers/job-kinds: the registry, with the anchors the upkeep folder
// holds now as the anchors field's options.
func (s *Service) Kinds() []Kind {
	anchors := s.cfg.Library.Anchors()
	if anchors == nil {
		anchors = []index.Anchor{}
	}
	out := slices.Clone(kinds)
	for i, k := range out {
		out[i].Fields = slices.Clone(k.Fields)
		for j := range k.Fields {
			f := &out[i].Fields[j]
			switch opts := f.Options.(type) {
			case []string:
				f.Options = slices.Clone(opts)
			case nil:
				f.Options = []string{}
			}
			if f.Type == "anchors" {
				f.Options = anchors
			}
		}
	}
	return out
}

// input checks a job's input against its kind and answers it as kept.
func (s *Service) input(k Kind, raw json.RawMessage) (string, error) {
	var input map[string]json.RawMessage
	if json.Unmarshal(raw, &input) != nil || input == nil {
		return "", fail.Invalid("input for %s must be a JSON object", k.Kind)
	}
	for name := range input {
		if !slices.ContainsFunc(k.Fields, func(f Field) bool { return f.Name == name }) {
			return "", fail.Invalid("input.%s is not a field of %s", name, k.Kind)
		}
	}
	present := map[string]bool{}
	for _, f := range k.Fields {
		v := input[f.Name]
		if len(v) != 0 && string(v) != "null" {
			switch f.Type {
			case "text", "long_text", "choice":
				var text string
				if json.Unmarshal(v, &text) != nil {
					return "", fail.Invalid("input.%s must be text", f.Name)
				}
				if f.Type != "choice" && len(text) > maxInputText {
					return "", fail.Invalid("input.%s holds at most %d bytes", f.Name, maxInputText)
				}
				if opts, ok := f.Options.([]string); ok && !slices.Contains(opts, text) {
					return "", fail.Invalid("input.%s must be one of %s", f.Name, strings.Join(opts, ", "))
				}
				present[f.Name] = strings.TrimSpace(text) != ""
			case "bool":
				var b bool
				if json.Unmarshal(v, &b) != nil {
					return "", fail.Invalid("input.%s must be true or false", f.Name)
				}
				present[f.Name] = b
			case "papers", "anchors":
				var names []string
				if json.Unmarshal(v, &names) != nil {
					return "", fail.Invalid("input.%s must be an array of names", f.Name)
				}
				seen := map[string]bool{}
				for _, name := range names {
					if !index.AnchorName(name) || seen[name] {
						return "", fail.Invalid("input.%s must contain distinct names with no path components", f.Name)
					}
					seen[name] = true
				}
				if err := s.checkNames(f, names); err != nil {
					return "", err
				}
				present[f.Name] = len(names) > 0
			}
		} else if len(v) != 0 {
			return "", fail.Invalid("input.%s must have type %s", f.Name, f.Type)
		}
		if f.Required && !present[f.Name] {
			return "", fail.Invalid("input.%s is required", f.Name)
		}
	}
	if k.Kind == "search" && !present["guidance"] && !present["anchors"] {
		return "", fail.Invalid("input.guidance or input.anchors is required for search")
	}
	if k.Kind == "sync" && !present["collections"] && !present["notes"] {
		return "", fail.Invalid("input.collections or input.notes must request work for sync")
	}
	return toJSON(input), nil
}

// checkNames refuses an anchor the upkeep folder does not hold, and, while the library is
// current, a paper key it does not hold.
func (s *Service) checkNames(field Field, names []string) error {
	if field.Type == "anchors" {
		anchors := s.cfg.Library.Anchors()
		for _, name := range names {
			if !slices.ContainsFunc(anchors, func(a index.Anchor) bool { return a.Name == name }) {
				known := make([]string, 0, len(anchors))
				for _, a := range anchors {
					known = append(known, a.Name)
				}
				choices := strings.Join(known, ", ")
				if choices == "" {
					choices = "(none)"
				}
				return fail.Invalid("input.%s has unknown anchor %q. Known anchors: %s", field.Name, name, choices)
			}
		}
	}
	if field.Type == "papers" {
		read, state := s.cfg.Library.Library()
		if state.State == "ok" && read != nil {
			for _, name := range names {
				if _, ok := read.Items[name]; !ok {
					return fail.Invalid("input.%s has unknown paper key %q", field.Name, name)
				}
			}
		}
	}
	return nil
}

// title is what the coordinator reads first of a job's line: the kind's title and the first
// words of its input.
func (s *Service) title(j Job) string {
	k, _ := kindOf(j.Kind)
	var in struct {
		Guidance    string   `json:"guidance"`
		Anchors     []string `json:"anchors"`
		Papers      []string `json:"papers"`
		State       string   `json:"state"`
		Collections bool     `json:"collections"`
		Notes       string   `json:"notes"`
		Candidates  []int64  `json:"candidates"`
		Collection  string   `json:"collection"`
	}
	json.Unmarshal(j.Input, &in)
	var words string
	switch j.Kind {
	case "search":
		words = strings.Join(strings.Fields(in.Guidance), " ")
		if words == "" && len(in.Anchors) > 0 {
			words = "anchors " + strings.Join(in.Anchors, ", ")
		}
	case "venue_watch":
		words = "all watched papers"
		if len(in.Papers) > 0 {
			words = strings.Join(in.Papers, ", ")
		}
	case "venue_state":
		words = strings.Join(in.Papers, ", ") + " to " + in.State
	case "venue_resolve", "venue_undo":
		words = strings.Join(in.Papers, ", ")
	case "sync":
		var parts []string
		if in.Collections {
			parts = append(parts, "collection pages")
		}
		if in.Notes != "" {
			parts = append(parts, in.Notes+" notes")
		}
		words = strings.Join(parts, " and ")
	case "import":
		read, state := s.cfg.Library.Library()
		c, _ := candidates.FindCollection(read, state.State == "ok", in.Collection)
		name := c.Path
		if name == "" {
			name = c.Key
		}
		words = fmt.Sprintf("%d candidates into %s", len(in.Candidates), name)
	}
	if words == "" {
		return k.Title
	}
	return k.Title + ": " + cut(words, 80)
}

func cut(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	r := []rune(s)
	return strings.TrimSpace(string(r[:n])) + "…"
}
