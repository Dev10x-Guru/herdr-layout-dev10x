package main

import (
	"context"
	"encoding/json"
	"net"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestWatchesOutliveARestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "desk.db")
	store, _ := OpenStore(path)
	watch, _ := NewWatchlist(store)
	watch.Touch(watchTranscript, "/s.jsonl", "/w")
	store.Close()

	store, _ = OpenStore(path)
	defer store.Close()
	again, err := NewWatchlist(store)

	if err != nil || again.TranscriptCwd("/s.jsonl") != "/w" {
		t.Fatalf("watch lost: %v", err)
	}
}

func TestTouchTellsANewItemFromAKnownOne(t *testing.T) {
	store, _ := OpenStore(filepath.Join(t.TempDir(), "desk.db"))
	defer store.Close()
	watch, _ := NewWatchlist(store)

	first := watch.Touch(watchTranscript, "/s.jsonl", "/w")
	second := watch.Touch(watchTranscript, "/s.jsonl", "/w")

	if !first || second {
		t.Fatalf("first %v, second %v", first, second)
	}
}

func TestExpireDropsWhatNobodyShows(t *testing.T) {
	store, _ := OpenStore(filepath.Join(t.TempDir(), "desk.db"))
	defer store.Close()
	watch, _ := NewWatchlist(store)
	watch.items[watchTranscript]["/old.jsonl"] = watchItem{"/w", time.Now().Add(-time.Hour).UnixMilli()}
	watch.Touch(watchTranscript, "/new.jsonl", "/w")

	watch.Expire()

	items := watch.Items(watchTranscript)
	if _, ok := items["/old.jsonl"]; ok || len(items) != 1 {
		t.Fatalf("items: %v", items)
	}
}

func TestModelLoadsTheStoredViews(t *testing.T) {
	model := NewModel()

	model.Load([]Patch{{PullRequests, "/w\nx", json.RawMessage(`{"pr":null}`)}})

	if _, ok := model.Get(PullRequests, "/w\nx"); !ok {
		t.Fatal("stored view not loaded")
	}
}

func TestModelProjectsPRsAndTheHerdrConnection(t *testing.T) {
	model := NewModel()
	bus := NewBus(0)
	bus.On("*", func(e Event) error { _, err := model.Apply(e); return err })

	bus.Publish(PullRequestRefreshed, PullRequestRefreshedData{Cwd: "/w", Branch: "x", PR: json.RawMessage(`{"number":1}`), FetchedAt: 5})
	bus.Publish(HerdrConnectionChanged, HerdrConnectionChangedData{Online: true})

	pr, _ := model.Get(PullRequests, "/w\nx")
	online, _ := model.Get(Status, "herdr")
	if !strings.Contains(string(pr), `"number":1`) || string(online) != "true" {
		t.Fatalf("pr %s, herdr %s", pr, online)
	}
}

func TestModelRejectsAnUnknownEvent(t *testing.T) {
	if _, err := NewModel().Apply(Event{Type: "Nope", Data: json.RawMessage(`{}`)}); err == nil {
		t.Fatal("no error for an event without a projection")
	}
}

func TestRefreshAsksForEverythingWatched(t *testing.T) {
	d := newRecapDesk(t)
	value, _ := json.Marshal(PullRequestKey{"/w", "x"})
	d.watch.Touch(watchPullRequest, "/w\nx", string(value))
	d.watch.Touch(watchTranscript, "/s.jsonl", "/w")
	bus := NewBus(0)
	registerCommands(bus, d.watch, d.prs, d.recaps)

	err := bus.Send(context.Background(), RefreshCommand, Refresh{})

	if err != nil || len(d.prs.queue) != 1 || len(d.recaps.trigger) != 1 {
		t.Fatalf("err %v, prs %d, recaps %d", err, len(d.prs.queue), len(d.recaps.trigger))
	}
}

func TestRuntimeFileIsPrivate(t *testing.T) {
	path := filepath.Join(t.TempDir(), "dev10x", "deskd.json")
	token, _ := newToken()

	err := writeRuntime(path, &net.TCPAddr{Port: 47317}, token)

	info, _ := os.Stat(path)
	raw, _ := os.ReadFile(path)
	var v struct {
		Port  int    `json:"port"`
		Token string `json:"token"`
	}
	_ = json.Unmarshal(raw, &v)
	if err != nil || info.Mode().Perm() != 0o600 || v.Port != 47317 || v.Token != token || len(token) != 48 {
		t.Fatalf("err %v, mode %v, file %s", err, info.Mode(), raw)
	}
}

func TestToolsAreFoundOutsideABarePath(t *testing.T) {
	t.Setenv("PATH", "")

	if got := resolveTool("sh"); got == "" {
		t.Fatal("sh not found in the extra folders")
	}
}

func TestHealthSaysOK(t *testing.T) {
	srv := httptest.NewServer((&Server{hub: NewHub()}).Routes())
	defer srv.Close()

	resp, err := srv.Client().Get(srv.URL + "/health")

	if err != nil || resp.StatusCode != 200 {
		t.Fatalf("err %v", err)
	}
}

func TestTodoListStandsInForTasks(t *testing.T) {
	path := filepath.Join(t.TempDir(), "s.jsonl")
	writeLines(t, path, `{"type":"assistant","message":{"content":[{"type":"tool_use","id":"u1","name":"TodoWrite","input":{"todos":[{"content":"a","status":"completed"},{"content":"b","status":"in_progress"}]}}]}}`)

	recap, _ := readRecap(t, NewTranscript(path))

	if recap.Total != 2 || recap.Done != 1 || recap.Current != "b" {
		t.Fatalf("recap: %+v", recap)
	}
}

func TestTaskCreatedInAContentBlock(t *testing.T) {
	path := filepath.Join(t.TempDir(), "s.jsonl")
	writeLines(t, path, createTask, `{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"u1","content":[{"type":"text","text":"Task #3 created"}]}]}}`)

	recap, _ := readRecap(t, NewTranscript(path))

	if recap.Total != 1 {
		t.Fatalf("recap: %+v", recap)
	}
}
