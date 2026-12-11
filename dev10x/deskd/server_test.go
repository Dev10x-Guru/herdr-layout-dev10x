package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

type desk struct {
	bus   *Bus
	model *Model
	watch *Watchlist
	url   string
}

func newDesk(t *testing.T) desk {
	t.Helper()
	store, err := OpenStore(filepath.Join(t.TempDir(), "desk.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	watch, err := NewWatchlist(store)
	if err != nil {
		t.Fatal(err)
	}
	model := NewModel()
	bus := NewBus(0)
	hub := NewHub()
	bus.On("*", func(e Event) error {
		patches, err := model.Apply(e)
		hub.Broadcast(e, patches)
		return err
	})
	prs := NewPullRequestRefresher(bus, model, watch, "")
	recaps, err := NewRecapReader(bus, model, watch, prs)
	if err != nil {
		t.Fatal(err)
	}
	registerCommands(bus, watch, prs, recaps)
	srv := httptest.NewServer((&Server{token: "secret", bus: bus, model: model, hub: hub}).Routes())
	t.Cleanup(srv.Close)
	return desk{bus, model, watch, "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws"}
}

func dial(t *testing.T, url, token string) *websocket.Conn {
	t.Helper()
	conn, _, err := websocket.Dial(context.Background(), url, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.CloseNow() })
	hello, _ := json.Marshal(map[string]string{"type": "hello", "token": token})
	if err := conn.Write(context.Background(), websocket.MessageText, hello); err != nil {
		t.Fatal(err)
	}
	return conn
}

func next(t *testing.T, conn *websocket.Conn) map[string]any {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_, data, err := conn.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var msg map[string]any
	if err := json.Unmarshal(data, &msg); err != nil {
		t.Fatal(err)
	}
	return msg
}

func TestClientGetsTheSnapshotThenPatches(t *testing.T) {
	d := newDesk(t)
	d.bus.Publish(RecapRead, RecapReadData{Path: "/a.jsonl", Recap: Recap{Done: 1}})
	conn := dial(t, d.url, "secret")

	snapshot := next(t, conn)
	d.bus.Publish(RecapRead, RecapReadData{Path: "/b.jsonl", Recap: Recap{Done: 2}})
	event := next(t, conn)

	recaps := snapshot["state"].(map[string]any)["recaps"].(map[string]any)
	if snapshot["type"] != "snapshot" || snapshot["seq"] != float64(1) || recaps["/a.jsonl"] == nil {
		t.Fatalf("snapshot: %v", snapshot)
	}
	patch := event["patches"].([]any)[0].(map[string]any)
	if event["seq"] != float64(2) || patch["k"] != "/b.jsonl" || patch["c"] != Recaps {
		t.Fatalf("event: %v", event)
	}
}

func TestWrongTokenIsTurnedAway(t *testing.T) {
	d := newDesk(t)
	conn := dial(t, d.url, "guess")

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_, _, err := conn.Read(ctx)

	if websocket.CloseStatus(err) != websocket.StatusPolicyViolation {
		t.Fatalf("got %v", err)
	}
}

func TestWatchCommandIsAnswered(t *testing.T) {
	d := newDesk(t)
	conn := dial(t, d.url, "secret")
	next(t, conn)
	command, _ := json.Marshal(map[string]any{"type": "command", "id": 7, "name": WatchCommand,
		"data": Watch{Transcripts: []TranscriptWatch{{Path: "/s.jsonl", Cwd: "/w"}}}})

	_ = conn.Write(context.Background(), websocket.MessageText, command)
	reply := next(t, conn)

	if reply["type"] != "result" || reply["id"] != float64(7) || reply["ok"] != true {
		t.Fatalf("reply: %v", reply)
	}
	if d.watch.TranscriptCwd("/s.jsonl") != "/w" {
		t.Fatal("transcript not watched")
	}
}

func TestUnknownCommandIsAnsweredWithAnError(t *testing.T) {
	d := newDesk(t)
	conn := dial(t, d.url, "secret")
	next(t, conn)

	_ = conn.Write(context.Background(), websocket.MessageText, []byte(`{"type":"command","id":1,"name":"Nope"}`))
	reply := next(t, conn)

	if reply["ok"] != false || reply["error"] == nil {
		t.Fatalf("reply: %v", reply)
	}
}

func TestSlowClientIsDropped(t *testing.T) {
	hub := NewHub()
	c := &client{out: make(chan []byte, 1), gone: make(chan struct{})}
	hub.add(c)

	hub.Broadcast(Event{Seq: 1}, nil)
	hub.Broadcast(Event{Seq: 2}, nil)

	select {
	case <-c.gone:
	default:
		t.Fatal("a client with a full queue was kept")
	}
	if hub.Count() != 0 {
		t.Fatal("dropped client still counted")
	}
}
