package main

import (
	"bytes"
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// A unit started at boot gets a bare PATH without ~/.local/bin or Homebrew, and then every
// tool looks missing until a manual restart. So the daemon searches these too, once, at start.
func extraPath() []string {
	home, _ := os.UserHomeDir()
	return []string{
		filepath.Join(home, ".local", "bin"),
		"/home/linuxbrew/.linuxbrew/bin",
		"/opt/homebrew/bin",
		"/usr/local/bin",
		"/usr/bin",
		"/bin",
	}
}

func resolveTool(name string) string {
	if path, err := exec.LookPath(name); err == nil {
		return path
	}
	for _, dir := range extraPath() {
		candidate := filepath.Join(dir, name)
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() && info.Mode()&0o111 != 0 {
			return candidate
		}
	}
	return ""
}

// Tools are resolved once at start and logged by path, never the environment around them.
type Tools struct {
	GH string
}

func ResolveTools() Tools {
	tools := Tools{GH: resolveTool("gh")}
	if tools.GH == "" {
		slog.Warn("gh not found: pull requests will not refresh", "searched", strings.Join(extraPath(), ":"))
	} else {
		slog.Info("tool resolved", "name", "gh", "path", tools.GH)
	}
	return tools
}

type runResult struct {
	stdout []byte
	stderr string
}

// run gives a command a deadline and its own folder; gh reads the repository from the folder.
func run(ctx context.Context, timeout time.Duration, dir, program string, args ...string) (runResult, error) {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, program, args...)
	cmd.Dir = dir
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	result := runResult{stdout: stdout.Bytes(), stderr: strings.TrimSpace(stderr.String())}
	if ctx.Err() == context.DeadlineExceeded {
		return result, fmt.Errorf("%s timed out after %s, please try again", filepath.Base(program), timeout)
	}
	return result, err
}
