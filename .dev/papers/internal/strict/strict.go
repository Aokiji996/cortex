// Package strict reads the one JSON object of a worker's call, field by field, and words every
// refusal in plain words that name the field: "batch.candidates[1].year must be an integer or
// null", "job has no field "x": its fields are …". It never lets a decoder's own words through.
package strict

import (
	"bytes"
	"encoding/json"
	"encoding/json/jsontext"
	jsonv2 "encoding/json/v2"
	"errors"
	"reflect"
	"strconv"
	"strings"

	"cortexpapers/internal/fail"
)

var options = jsonv2.JoinOptions(
	json.DefaultOptionsV1(),
	json.ReportErrorsWithLegacySemantics(false),
	jsonv2.RejectUnknownMembers(true),
	jsonv2.WithUnmarshalers(jsonv2.UnmarshalFromFunc(readTextList)),
)

type textTypeError struct{ path jsontext.Pointer }

func (e *textTypeError) Error() string { return "a list entry must be text" }

// readTextList refuses any entry of a list of text that is not text, null included, by its place.
func readTextList(d *jsontext.Decoder, out *[]string) error {
	if d.PeekKind() != '[' {
		return errors.ErrUnsupported // a null or something else: the usual decoder says what is wrong
	}
	if _, err := d.ReadToken(); err != nil {
		return err
	}
	values := []string{}
	for d.PeekKind() != ']' {
		item, err := d.ReadToken()
		if err != nil {
			return err
		}
		if item.Kind() != '"' {
			return &textTypeError{path: d.StackPointer()}
		}
		values = append(values, item.String())
	}
	if _, err := d.ReadToken(); err != nil {
		return err
	}
	*out = values
	return nil
}

// fields names, for the objects of a worker's call, what a refusal of an unknown field lists.
var fields = map[string]string{
	"job":   "agent, state, takeover, line, preview, report, batch, imported",
	"batch": "queries, candidates, done",
}

// Decode reads raw, one JSON object, into out. scope names the object in a refusal: "job" for a
// whole call (its fields are named alone), "batch.candidates[3]" for a part of one.
func Decode(raw []byte, out any, scope string) error {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || raw[0] != '{' {
		return fail.Invalid("%s must be an object", scope)
	}
	if err := jsonv2.Unmarshal(raw, out, options); err != nil {
		return refusal(scope, err)
	}
	return nil
}

func refusal(scope string, err error) error {
	label := func(path jsontext.Pointer) string {
		field := fieldPath(path)
		if field == "" {
			return scope
		}
		if scope == "job" {
			return field
		}
		return scope + "." + field
	}
	var textErr *textTypeError
	if errors.As(err, &textErr) {
		return fail.Invalid("%s must be text", label(textErr.path))
	}
	var semantic *jsonv2.SemanticError
	if !errors.As(err, &semantic) {
		return fail.Invalid("%s must be a JSON object", scope)
	}
	if errors.Is(err, jsonv2.ErrUnknownName) {
		name := semantic.JSONPointer.LastToken()
		parent := label(semantic.JSONPointer.Parent())
		if fields, ok := fields[parent]; ok {
			return fail.Invalid("%s has no field %q: its fields are %s", parent, name, fields)
		}
		return fail.Invalid("%s has unknown field %q", parent, name)
	}
	field := label(semantic.JSONPointer)
	return fail.Invalid("%s must be %s", field, fieldType(field, semantic.GoType))
}

func fieldPath(path jsontext.Pointer) string {
	var field strings.Builder
	for token := range path.Tokens() {
		if _, err := strconv.Atoi(token); err == nil {
			field.WriteString("[" + token + "]")
			continue
		}
		if field.Len() > 0 {
			field.WriteByte('.')
		}
		field.WriteString(strings.ToLower(token))
	}
	return field.String()
}

func fieldType(field string, t reflect.Type) string {
	switch field {
	case "imported":
		return "a list of {candidate, key}, one per row written"
	case "batch.queries", "batch.candidates", "preview", "report.links", "report.failed":
		return "an array"
	}
	if t != nil {
		switch t.Kind() {
		case reflect.String:
			return "text"
		case reflect.Bool:
			return "a boolean"
		case reflect.Int, reflect.Int64:
			if strings.HasSuffix(field, ".year") {
				return "an integer or null"
			}
			return "an integer"
		case reflect.Float64:
			return "a number or null"
		case reflect.Slice:
			return "an array"
		}
	}
	return "an object"
}
