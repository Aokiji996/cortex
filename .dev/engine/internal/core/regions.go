package core

import (
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
)

// regionWhere says a comment's region of a picture or a PDF in words, with its numbers, for an
// agent: "on figures/chart.png, the region at the upper left, 20% × 15% (from 5% across and 10%
// down; the picture is 1600 × 900 px: 320 × 135 px from 80, 90)". "" for any other anchor.
func regionWhere(it *Item, anchor json.RawMessage) string {
	if len(anchor) == 0 {
		return ""
	}
	var a struct {
		Page *int      `json:"page"`
		Rect []float64 `json:"rect"`
		Size []float64 `json:"size"`
	}
	if json.Unmarshal(anchor, &a) != nil || len(a.Rect) != 4 {
		return ""
	}
	x, y, w, h := a.Rect[0], a.Rect[1], a.Rect[2], a.Rect[3]
	for _, v := range a.Rect {
		if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 || v > 1 {
			return ""
		}
	}
	point := w == 0 && h == 0
	var on string
	switch {
	case a.Page != nil && *a.Page >= 1 && (it.Kind == "pdf" || it.Kind == "latex"):
		file := it.Item
		if it.Kind == "latex" {
			file = strings.TrimSuffix(it.Item, pathExt(it.Item)) + ".pdf"
		}
		on = fmt.Sprintf("on page %d of %s", *a.Page, file)
	case a.Page == nil && it.Kind == "image":
		on = "on " + it.Item
	default:
		return ""
	}
	pos := position(x+w/2, y+h/2)
	var size string
	if len(a.Size) == 2 && a.Size[0] >= 1 && a.Size[1] >= 1 && a.Page == nil {
		sw, sh := a.Size[0], a.Size[1]
		px := func(f, of float64) int { return int(math.Round(f * of)) }
		if point {
			size = fmt.Sprintf("; the picture is %d × %d px: at %d, %d", int(math.Round(sw)), int(math.Round(sh)), px(x, sw), px(y, sh))
		} else {
			size = fmt.Sprintf("; the picture is %d × %d px: %d × %d px from %d, %d", int(math.Round(sw)), int(math.Round(sh)),
				px(w, sw), px(h, sh), px(x, sw), px(y, sh))
		}
	}
	if point {
		return fmt.Sprintf("%s, the point at the %s (%s across and %s down%s)", on, pos, pct(x), pct(y), size)
	}
	return fmt.Sprintf("%s, the region at the %s, %s × %s (from %s across and %s down%s)", on, pos, pct(w), pct(h), pct(x), pct(y), size)
}

// position names the third of a picture or a page a point lies in: "upper left", "centre", ….
func position(cx, cy float64) string {
	third := func(c float64, low, mid, high string) string {
		switch {
		case c < 1.0/3:
			return low
		case c < 2.0/3:
			return mid
		}
		return high
	}
	v, h := third(cy, "upper", "middle", "lower"), third(cx, "left", "centre", "right")
	if v == "middle" && h == "centre" {
		return "centre"
	}
	return v + " " + h
}

// pct writes a fraction as a percentage, to a tenth.
func pct(f float64) string { return strconv.FormatFloat(math.Round(f*1000)/10, 'f', -1, 64) + "%" }

// pathExt is the ending of a slash path.
func pathExt(p string) string {
	if i := strings.LastIndexAny(p, "./"); i >= 0 && p[i] == '.' {
		return p[i:]
	}
	return ""
}
