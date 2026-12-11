package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// The whole daemon: herdr-core and gh are fakes, the rest is real.
func TestDaemonServesAWatchedPR(t *testing.T) {
	bin := t.TempDir()
	if err := os.WriteFile(filepath.Join(bin, "gh"), []byte(fakeGH), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+":"+os.Getenv("PATH"))
	dir := t.TempDir()
	runtime := filepath.Join(dir, "deskd.json")
	addrs := make(chan net.Addr, 1)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		done <- serve(ctx, []string{"-addr", "127.0.0.1:0", "-db", filepath.Join(dir, "desk.db"),
			"-runtime", runtime, "-hc-socket", fakeCore(t), "-sessions", filepath.Join(dir, "sessions"),
			"-projects", filepath.Join(dir, "projects")},
			func(a net.Addr) { addrs <- a })
	}()
	addr := <-addrs

	raw, _ := os.ReadFile(runtime)
	var info struct{ Token string }
	_ = json.Unmarshal(raw, &info)
	conn := dial(t, fmt.Sprintf("ws://%s/ws", addr), info.Token)
	next(t, conn)
	watch, _ := json.Marshal(map[string]any{"type": "command", "id": 1, "name": WatchCommand,
		"data": Watch{PullRequests: []PullRequestKey{{Cwd: dir, Branch: "feature"}}}})
	_ = conn.Write(context.Background(), websocket.MessageText, watch)

	found := false
	deadline := time.Now().Add(5 * time.Second)
	for !found && time.Now().Before(deadline) {
		msg := next(t, conn)
		patches, _ := msg["patches"].([]any)
		for _, p := range patches {
			if p.(map[string]any)["c"] == PullRequests {
				found = true
			}
		}
	}
	cancel()

	if !found {
		t.Fatal("no PR pushed to the client")
	}
	if err := <-done; err != nil {
		t.Fatalf("serve: %v", err)
	}
	if _, err := os.Stat(runtime); !os.IsNotExist(err) {
		t.Fatal("runtime file left behind")
	}
}

func TestASecondDaemonStepsAside(t *testing.T) {
	busy, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer busy.Close()

	err = serve(context.Background(), []string{"-addr", busy.Addr().String()}, nil)

	if err == nil || !strings.Contains(err.Error(), "another deskd") {
		t.Fatalf("got %v", err)
	}
}

func TestExpireRunsUntilStopped(t *testing.T) {
	d := newRecapDesk(t)
	ctx, cancel := context.WithCancel(context.Background())
	stopped := make(chan struct{})

	go func() { expire(ctx, d.watch, d.recaps); close(stopped) }()
	cancel()

	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("expire kept running")
	}
}
