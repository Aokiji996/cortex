package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"time"
)

// coordinator is `hub coordinator`: the session that coordinates a project names the Orca
// terminal it runs in, so that one line told for the project reaches it. Without --terminal the
// terminal is the environment's ORCA_TERMINAL_HANDLE; --none names none; --show changes nothing.
// It prints the hub's answer.
func coordinator(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("coordinator", flag.ContinueOnError)
	fs.SetOutput(stderr)
	hub := fs.String("url", "", "the hub's address")
	varDir := fs.String("var", defaultVar(), "the hub's store folder, where engine.json says its address")
	project := fs.String("project", "", "the project this session coordinates")
	terminal := fs.String("terminal", os.Getenv("ORCA_TERMINAL_HANDLE"), "the Orca terminal this session runs in (default: ORCA_TERMINAL_HANDLE)")
	none := fs.Bool("none", false, "name no coordinator for the project")
	show := fs.Bool("show", false, "print the coordinator that is named; change nothing")
	if !parse(fs, args, stderr) {
		return 2
	}
	if *project == "" {
		fmt.Fprintln(stderr, "hub coordinator: --project names the project this session coordinates")
		return 2
	}
	if *none && *show {
		fmt.Fprintln(stderr, "hub coordinator: --none and --show exclude each other")
		return 2
	}
	if !*none && !*show && *terminal == "" {
		fmt.Fprintln(stderr, "hub coordinator: this session runs in no Orca terminal (ORCA_TERMINAL_HANDLE is empty): name one with --terminal, or --none")
		return 2
	}
	base := hubURL(*hub, *varDir)
	if base == "" {
		fmt.Fprintln(stderr, "hub coordinator: no hub is found: --url, HUB_URL, or engine.json in the store folder name it")
		return 1
	}
	method, body := http.MethodPut, []byte(nil)
	switch {
	case *show:
		method = http.MethodGet
	case *none:
		body, _ = json.Marshal(map[string]string{"terminal": ""})
	default:
		body, _ = json.Marshal(map[string]string{"terminal": *terminal})
	}
	req, err := http.NewRequest(method, base+"/v1/projects/"+url.PathEscape(*project)+"/coordinator", bytes.NewReader(body))
	if err != nil {
		fmt.Fprintln(stderr, "hub coordinator:", err)
		return 1
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	// The hub is on this machine: no proxy stands between.
	client := &http.Client{Timeout: 15 * time.Second, Transport: &http.Transport{Proxy: nil}}
	resp, err := client.Do(req)
	if err != nil {
		fmt.Fprintf(stderr, "hub coordinator: the hub at %s does not answer: %v\n", base, err)
		return 1
	}
	defer resp.Body.Close()
	answer, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		var refusal struct {
			Error struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(answer, &refusal) == nil && refusal.Error.Message != "" {
			fmt.Fprintln(stderr, "hub coordinator:", refusal.Error.Message)
		} else {
			fmt.Fprintf(stderr, "hub coordinator: the hub answered %d\n", resp.StatusCode)
		}
		return 1
	}
	fmt.Fprintln(stdout, string(bytes.TrimSpace(answer)))
	return 0
}
