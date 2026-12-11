package main

import (
	"bufio"
	"context"
	"encoding/json"
	"net"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

// fakeCore answers events.subscribe with a snapshot of one terminal, then sends lines.
func fakeCore(t *testing.T, lines ...string) string {
	t.Helper()
	socket := filepath.Join(t.TempDir(), "core.sock")
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		if _, err := bufio.NewReader(conn).ReadBytes('\n'); err != nil {
			return
		}
		_, _ = conn.Write([]byte(`{"jsonrpc":"2.0","id":1,"result":{"seq":10,"terminals":[` +
			`{"address":"t1","state":"live","cwd":"/w","title":"","labels":{},"turn":0,` +
			`"foreground":{"pid":1,"name":"claude","argv":[],"cwd":"/w/repo"}}]}}` + "\n"))
		for _, line := range lines {
			_, _ = conn.Write([]byte(line + "\n"))
		}
		time.Sleep(time.Second)
	}()
	return socket
}

type recorder struct {
	mu     sync.Mutex
	events []Event
}

func (r *recorder) listen(e Event) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.events = append(r.events, e)
	return nil
}

func (r *recorder) types() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]string, len(r.events))
	for i, e := range r.events {
		out[i] = e.Type
	}
	return out
}

func waitFor(t *testing.T, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatal("timed out")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestHerdrFollowsTheCore(t *testing.T) {
	socket := fakeCore(t,
		`{"jsonrpc":"2.0","method":"event","params":{"seq":9,"type":"title","terminal":"t1","data":{"title":"old news"}}}`,
		`{"jsonrpc":"2.0","method":"event","params":{"seq":11,"type":"status","terminal":"t1","data":{"status":{"state":"working"}}}}`,
		`{"jsonrpc":"2.0","method":"event","params":{"seq":12,"type":"turn","terminal":"t1","data":{"turn":1,"state":"idle"}}}`,
		`{"jsonrpc":"2.0","method":"heartbeat","params":{"seq":12}}`,
		`{"jsonrpc":"2.0","method":"event","params":{"seq":13,"type":"removed","terminal":"t1","data":{}}}`,
	)
	bus := NewBus(0)
	rec := &recorder{}
	bus.On("*", rec.listen)
	turned := make(chan TerminalView, 1)
	herdr := NewHerdr(socket, bus, func(v TerminalView) { turned <- v })
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	go herdr.Run(ctx)
	waitFor(t, func() bool { return len(rec.types()) >= 5 })

	want := []string{TerminalsSynced, HerdrConnectionChanged, TerminalChanged, TerminalChanged, TerminalRemoved}
	got := rec.types()[:5]
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("events %v, want %v", got, want)
		}
	}
	turn := <-turned
	if turn.Cwd != "/w/repo" || turn.Status != "working" || turn.Program != "claude" {
		t.Fatalf("turned terminal: %+v", turn)
	}
}

func TestHerdrIsOfflineWithoutACore(t *testing.T) {
	bus := NewBus(0)
	rec := &recorder{}
	bus.On("*", rec.listen)
	herdr := NewHerdr(filepath.Join(t.TempDir(), "none.sock"), bus, nil)

	err := herdr.follow(context.Background())

	if err == nil || len(rec.types()) != 0 {
		t.Fatalf("err %v, events %v", err, rec.types())
	}
}

func TestHerdrAppliesLabelsAndForeground(t *testing.T) {
	bus := NewBus(0)
	herdr := NewHerdr("", bus, nil)
	herdr.sync([]hcTerminal{{Address: "t1", State: "live", Cwd: "/w"}})

	herdr.apply(hcEvent{Type: "labels", Terminal: "t1", Data: json.RawMessage(`{"labels":{"a":"1"}}`)})
	herdr.apply(hcEvent{Type: "foreground", Terminal: "t1", Data: json.RawMessage(`{"pid":2,"name":"vim","argv":[],"cwd":"/w/x"}`)})
	herdr.apply(hcEvent{Type: "finished", Terminal: "t1", Data: json.RawMessage(`{}`)})

	view := herdr.terminals["t1"].view()
	if view.Labels["a"] != "1" || view.State != "finished" || view.Program != "" || view.Cwd != "/w" {
		t.Fatalf("view: %+v", view)
	}
}

func TestHcSocketHonoursOverride(t *testing.T) {
	t.Setenv("HC_SOCKET", "/tmp/x.sock")

	if got := HcSocket(); got != "/tmp/x.sock" {
		t.Fatalf("got %s", got)
	}
}

func TestHcSocketUsesTheRuntimeDir(t *testing.T) {
	t.Setenv("HC_SOCKET", "")
	t.Setenv("HC_SESSION", "scratch")
	t.Setenv("XDG_RUNTIME_DIR", "/run/user/7")

	if got := HcSocket(); got != "/run/user/7/herdr-core/scratch.sock" {
		t.Fatalf("got %s", got)
	}
}
