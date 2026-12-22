package index

import (
	"encoding/json"
	"io"
	"io/fs"
	"os"
	"path"
	"slices"
	"strings"
	"unicode"
)

// Anchor is one of master's research-interest anchors: a Markdown file of the upkeep folder's
// anchors/ whose leading frontmatter names it. A search job may name anchors.
type Anchor struct {
	Name        string `json:"name"`
	Description string `json:"description"`
}

// Anchors answers the anchors as the last read of the folder found them, by name.
func (x *Index) Anchors() []Anchor {
	x.mu.Lock()
	defer x.mu.Unlock()
	return slices.Clone(x.docs.anchors)
}

// AnchorName is a name an anchor or a job's input may carry: one plain path part, trimmed.
func AnchorName(name string) bool {
	return name != "" && name == strings.TrimSpace(name) && name != "." && name != ".." &&
		fs.ValidPath(name) && !strings.ContainsAny(name, "/\\") && !strings.ContainsFunc(name, unicode.IsControl)
}

func (v *folderIndex) indexAnchors(root *os.Root, files []docFile) {
	for _, file := range files {
		if path.Dir(file.Path) != anchorFolder || path.Ext(file.Path) != ".md" {
			continue
		}
		f, err := openFile(root, file.Path)
		if err != nil {
			v.anchorProblems = append(v.anchorProblems, file.Path)
			continue
		}
		b, err := io.ReadAll(io.LimitReader(f, maxDoc+1))
		f.Close()
		if err != nil || len(b) > maxDoc {
			v.anchorProblems = append(v.anchorProblems, file.Path)
			continue
		}
		header, _, ok := frontmatter(string(b))
		if !ok {
			continue
		}
		a := Anchor{
			Name:        strings.TrimSpace(anchorScalar(header, "name")),
			Description: strings.TrimSpace(anchorScalar(header, "description")),
		}
		if !AnchorName(a.Name) || slices.ContainsFunc(v.anchors, func(existing Anchor) bool { return existing.Name == a.Name }) {
			v.anchorProblems = append(v.anchorProblems, file.Path)
			continue
		}
		v.anchors = append(v.anchors, a)
	}
	slices.SortFunc(v.anchors, func(a, b Anchor) int { return strings.Compare(a.Name, b.Name) })
}

func anchorScalar(header, key string) string {
	lines := strings.Split(strings.TrimSuffix(header, "\n"), "\n")
	for i, line := range lines {
		value, ok := strings.CutPrefix(line, key+":")
		if !ok {
			continue
		}
		value = strings.TrimSpace(value)
		if strings.HasPrefix(value, "\"") {
			var s string
			if end := strings.LastIndex(value, "\""); end > 0 && json.Unmarshal([]byte(value[:end+1]), &s) == nil {
				return s
			}
			return ""
		}
		if strings.HasPrefix(value, "'") {
			if end := strings.LastIndex(value, "'"); end > 0 {
				return strings.ReplaceAll(value[1:end], "''", "'")
			}
			return ""
		}
		value, _, _ = strings.Cut(value, " #")
		value = strings.TrimSpace(value)
		if value == "" || value == "~" || strings.EqualFold(value, "null") {
			return ""
		}
		if strings.ContainsAny(value[:1], ">|") {
			return anchorBlock(lines[i+1:], value)
		}
		if strings.ContainsAny(value[:1], "[{&*!") || value == "-" || strings.HasPrefix(value, "- ") ||
			strings.HasPrefix(value, "? ") || strings.Contains(value, ": ") || strings.HasSuffix(value, ":") {
			return ""
		}
		return value
	}
	return ""
}

func anchorBlock(lines []string, style string) string {
	indent := 0
	var chomp rune
	for _, flag := range style[1:] {
		switch {
		case flag >= '1' && flag <= '9' && indent == 0:
			indent = int(flag - '0')
		case (flag == '+' || flag == '-') && chomp == 0:
			chomp = flag
		default:
			return ""
		}
	}
	var block []string
	for _, line := range lines {
		if strings.TrimSpace(line) == "" {
			block = append(block, "")
			continue
		}
		spaces := len(line) - len(strings.TrimLeft(line, " "))
		if spaces == 0 || spaces < indent {
			break
		}
		if indent == 0 {
			indent = spaces
		}
		block = append(block, line[indent:])
	}
	var out strings.Builder
	for i, line := range block {
		out.WriteString(line)
		if style[0] == '>' && i+1 < len(block) {
			next := block[i+1]
			switch {
			case line != "" && next != "" && line[0] != ' ' && next[0] != ' ':
				out.WriteByte(' ')
				continue
			case line != "" && next == "" && line[0] != ' ' && i+2 < len(block) && !strings.HasPrefix(block[i+2], " "):
				continue
			}
		}
		out.WriteByte('\n')
	}
	switch chomp {
	case '-':
		return strings.TrimRight(out.String(), "\n")
	case '+':
		return out.String()
	default:
		text := strings.TrimRight(out.String(), "\n")
		if text != "" {
			return text + "\n"
		}
		return ""
	}
}
