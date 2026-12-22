// Package fail is the service's refusal: an HTTP status, a code and the words master or a
// script reads. Every package of the service answers its refusals with it, and the API writes
// it as {"error": {"code", "message"}}, the engine's shape.
package fail

import (
	"fmt"
	"net/http"
)

type Error struct {
	Status  int    `json:"-"`
	Code    string `json:"code"`
	Message string `json:"message"`
	// Decision is the standing preview decision a worker's refused call carries back to it.
	Decision any `json:"decision,omitempty"`
}

func (e *Error) Error() string { return e.Message }

func Invalid(format string, a ...any) *Error {
	return &Error{Status: http.StatusBadRequest, Code: "invalid", Message: fmt.Sprintf(format, a...)}
}

func NotFound(format string, a ...any) *Error {
	return &Error{Status: http.StatusNotFound, Code: "not_found", Message: fmt.Sprintf(format, a...)}
}

func Conflict(format string, a ...any) *Error {
	return &Error{Status: http.StatusConflict, Code: "conflict", Message: fmt.Sprintf(format, a...)}
}

// Changed refuses a decision on something that changed since master saw it.
func Changed(format string, a ...any) *Error {
	return &Error{Status: http.StatusConflict, Code: "changed", Message: fmt.Sprintf(format, a...)}
}

func Forbidden(format string, a ...any) *Error {
	return &Error{Status: http.StatusForbidden, Code: "forbidden", Message: fmt.Sprintf(format, a...)}
}

// Unavailable says that what the answer rests on (the engine) did not answer: try again.
func Unavailable(format string, a ...any) *Error {
	return &Error{Status: http.StatusServiceUnavailable, Code: "unavailable", Message: fmt.Sprintf(format, a...)}
}
