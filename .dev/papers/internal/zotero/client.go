// Package zotero reads Zotero's local HTTP API.
package zotero

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

const DefaultAPI = "http://127.0.0.1:23119/api/users/0"

const DefaultExclude = "00-project,00-test,00-waitlist"

func LocalAPI(base string) bool {
	u, err := url.Parse(base)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return false
	}
	switch strings.ToLower(u.Hostname()) {
	case "127.0.0.1", "localhost", "::1":
		return true
	}
	return false
}

type Client struct {
	Base string
	HTTP *http.Client
}

// The local API has no redirects. A redirect must never carry a read to another host.
var localHTTP = &http.Client{
	Transport:     &http.Transport{IdleConnTimeout: 30 * time.Second}, // reach the local API directly, even with a proxy in the environment
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// UnavailableError means the local API could not be reached or was disabled.
type UnavailableError struct {
	Path, Reason string
}

func (e *UnavailableError) Error() string { return "GET " + e.Path + ": " + e.Reason }

// ErrVersionChanged invalidates every page collected during the current read.
var ErrVersionChanged = errors.New("it changed while it was read")

func (c Client) get(ctx context.Context, path string, query url.Values, rows any) (version int64, total int, err error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(c.Base, "/")+path+"?"+query.Encode(), nil)
	if err != nil {
		return 0, 0, fmt.Errorf("GET %s: invalid local API address", path)
	}
	client := c.HTTP
	if client == nil {
		client = localHTTP
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, 0, &UnavailableError{req.URL.EscapedPath(), "local API did not answer"}
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusForbidden {
		return 0, 0, &UnavailableError{req.URL.EscapedPath(), "HTTP 403"}
	}
	if resp.StatusCode != http.StatusOK {
		return 0, 0, fmt.Errorf("GET %s: HTTP %d", req.URL.EscapedPath(), resp.StatusCode)
	}
	version, err = strconv.ParseInt(resp.Header.Get("Last-Modified-Version"), 10, 64)
	if err != nil || version < 0 {
		return 0, 0, fmt.Errorf("GET %s: invalid Last-Modified-Version", req.URL.EscapedPath())
	}
	if rows == nil {
		_, err = io.Copy(io.Discard, resp.Body)
	} else {
		total, err = strconv.Atoi(resp.Header.Get("Total-Results"))
		if err != nil || total < 0 {
			return 0, 0, fmt.Errorf("GET %s: invalid Total-Results", req.URL.EscapedPath())
		}
		var b []byte
		b, err = io.ReadAll(resp.Body)
		if err == nil {
			err = json.Unmarshal(b, rows)
		}
	}
	if err != nil {
		return 0, 0, fmt.Errorf("GET %s: could not read the listing", req.URL.EscapedPath())
	}
	return version, total, nil
}

func (c Client) Version(ctx context.Context) (int64, error) {
	v, _, err := c.get(ctx, "/items/top", url.Values{"limit": {"1"}}, nil)
	return v, err
}

func listing[T interface{ readable() bool }](ctx context.Context, c Client, path string, query url.Values, skipUnreadable bool) ([]T, int64, []string, error) {
	query.Set("limit", "100")
	rows := []T{}
	var version int64
	var expected, start int
	var skipped []string
	base, err := url.Parse(c.Base)
	if err != nil {
		return nil, 0, nil, fmt.Errorf("GET %s: invalid local API address", path)
	}
	listingPath := strings.TrimRight(base.EscapedPath(), "/") + path
	for {
		query.Set("start", strconv.Itoa(start))
		var page []json.RawMessage
		v, total, err := c.get(ctx, path, query, &page)
		if err != nil {
			return nil, 0, nil, err
		}
		if start == 0 {
			version, expected = v, total
		}
		if version != v {
			return nil, 0, nil, fmt.Errorf("GET %s: %w", listingPath, ErrVersionChanged)
		}
		if expected != total || page == nil || len(page) > total-start || (len(page) == 0 && start < total) {
			return nil, 0, nil, fmt.Errorf("GET %s: inconsistent listing", listingPath)
		}
		for _, raw := range page {
			var row *T
			if err := json.Unmarshal(raw, &row); err != nil || row == nil || !(*row).readable() {
				if !skipUnreadable {
					return nil, 0, nil, fmt.Errorf("GET %s: could not read the listing", listingPath)
				}
				var keyed struct {
					Key string `json:"key"`
				}
				_ = json.Unmarshal(raw, &keyed)
				skipped = append(skipped, keyed.Key)
				continue
			}
			rows = append(rows, *row)
		}
		start += len(page)
		if start == total {
			if total > 0 && len(rows) == 0 {
				return nil, 0, nil, fmt.Errorf("GET %s: could not read the listing", listingPath)
			}
			return rows, version, skipped, nil
		}
	}
}

// A collection or attachment without a parent has false in place of the parent key.
type Parent string

func (p *Parent) UnmarshalJSON(b []byte) error {
	if string(b) == "false" {
		*p = ""
		return nil
	}
	var key string
	if err := json.Unmarshal(b, &key); err != nil || key == "" {
		return errors.New("invalid parent key")
	}
	*p = Parent(key)
	return nil
}

type Collection struct {
	Key     string
	Version int64
	Data    struct {
		Name             string
		ParentCollection *Parent
	}
}

func (r Collection) readable() bool {
	return r.Key != "" && r.Data.Name != "" && r.Data.ParentCollection != nil
}

func (r Item) readable() bool {
	// A null array entry also decodes to an empty string.
	return r.Data.Collections != nil && !slices.Contains(r.Data.Collections, "")
}

type Attachment struct {
	Key     string
	Version int64
	Data    struct {
		ParentItem                       Parent
		ContentType, LinkMode, DateAdded string
	}
}

func (Attachment) readable() bool { return true }

func (c Client) Collections(ctx context.Context) ([]Collection, int64, error) {
	// Skipping a collection could move its children out of an excluded path and expose their papers.
	rows, version, _, err := listing[Collection](ctx, c, "/collections", url.Values{}, false)
	return rows, version, err
}

func (c Client) TopItems(ctx context.Context) ([]Item, int64, []string, error) {
	return listing[Item](ctx, c, "/items/top", url.Values{}, true)
}

func (c Client) Attachments(ctx context.Context) ([]Attachment, int64, []string, error) {
	return listing[Attachment](ctx, c, "/items", url.Values{"itemType": {"attachment"}}, true)
}
