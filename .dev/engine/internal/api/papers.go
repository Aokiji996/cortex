package api

import (
	"errors"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strconv"
	"strings"

	"hub/internal/core"
)

// maxPapersBody is the largest body a request to the papers service may carry.
const maxPapersBody = 8 << 20

// papers passes every request under /v1/papers to the papers service, after the hub's own
// guards, and its answer back as it comes, streamed: an event stream passes unbuffered. The
// hub reads nothing of either, keeps nothing, and knows no route below /v1/papers. Only the
// method, the path, the query, Content-Type, Origin and the body go to the service; only the
// status, Content-Type, the X-Papers-* headers and the body come back.
func (s *Server) papers() http.Handler {
	if s.Papers == "" {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			writeErr(w, &core.Error{Status: 404, Code: "not_found", Message: "the papers service is off"})
		})
	}
	target, err := url.Parse(s.Papers)
	if err != nil || (target.Scheme != "http" && target.Scheme != "https") || target.Host == "" {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			writeErr(w, &core.Error{Status: 502, Code: "unavailable", Message: "the papers service's address " + strconv.Quote(s.Papers) + " is no http address"})
		})
	}
	down := "the papers service at " + s.Papers + " does not answer: cortex service start"
	proxy := &httputil.ReverseProxy{
		FlushInterval: -1,
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(target)
			pr.Out.URL.RawQuery = pr.In.URL.RawQuery
			h := http.Header{}
			for _, k := range []string{"Content-Type", "Origin"} {
				if v := pr.In.Header.Values(k); len(v) > 0 {
					h[k] = v
				}
			}
			pr.Out.Header = h
		},
		ModifyResponse: func(resp *http.Response) error {
			h := http.Header{}
			for k, v := range resp.Header {
				if k == "Content-Type" || strings.HasPrefix(k, "X-Papers-") {
					h[k] = v
				}
			}
			if resp.ContentLength >= 0 {
				h.Set("Content-Length", strconv.FormatInt(resp.ContentLength, 10))
			}
			h.Set("X-Content-Type-Options", "nosniff")
			resp.Header = h
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			var tooLarge *http.MaxBytesError
			if errors.As(err, &tooLarge) {
				writeErr(w, &core.Error{Status: 413, Code: "invalid", Message: "a request to the papers service carries at most 8 MB"})
				return
			}
			s.Log("papers %s %s: %v", r.Method, r.URL.Path, err)
			writeErr(w, &core.Error{Status: 502, Code: "unavailable", Message: down})
		},
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.ContentLength > maxPapersBody {
			writeErr(w, &core.Error{Status: 413, Code: "invalid", Message: "a request to the papers service carries at most 8 MB"})
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, maxPapersBody)
		proxy.ServeHTTP(w, r)
	})
}
