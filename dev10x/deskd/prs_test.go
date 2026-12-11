package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// fakeGH stands in for gh: a PR on branch "feature", none elsewhere, one finished preview.
const fakeGH = `#!/bin/sh
case "$1 $2" in
  "pr view")
    if [ "$3" = feature ]; then
      echo '{"number":5,"state":"OPEN","url":"https://github.com/o/r/pull/5","headRefOid":"abc"}'
    elif [ "$3" = broken ]; then
      echo 'HTTP 502' >&2; exit 1
    else
      echo 'no pull requests found for branch "'$3'"' >&2; exit 1
    fi ;;
  "api repos/o/r/deployments?sha=abc") echo '[{"id":1,"environment":"Preview – web"}]' ;;
  "api repos/o/r/deployments/1/statuses?per_page=1") echo '[{"state":"success","environment_url":"https://web.example"}]' ;;
esac
`

func refresher(t *testing.T) (*PullRequestRefresher, *Model, *recorder) {
	t.Helper()
	gh := filepath.Join(t.TempDir(), "gh")
	if err := os.WriteFile(gh, []byte(fakeGH), 0o700); err != nil {
		t.Fatal(err)
	}
	store, err := OpenStore(filepath.Join(t.TempDir(), "desk.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	watch, _ := NewWatchlist(store)
	model := NewModel()
	bus := NewBus(0)
	rec := &recorder{}
	bus.On("*", func(e Event) error { _, err := model.Apply(e); return err })
	bus.On("*", rec.listen)
	return NewPullRequestRefresher(bus, model, watch, gh), model, rec
}

func prOf(t *testing.T, model *Model, k PullRequestKey) map[string]any {
	t.Helper()
	raw, ok := model.Get(PullRequests, k.String())
	if !ok {
		t.Fatalf("no entry for %v", k)
	}
	var v struct {
		PR map[string]any `json:"pr"`
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	return v.PR
}

func TestRefreshKeepsThePRWithItsPreviews(t *testing.T) {
	s, model, _ := refresher(t)
	k := PullRequestKey{Cwd: t.TempDir(), Branch: "feature"}

	s.fetch(context.Background(), k)

	pr := prOf(t, model, k)
	previews := pr["previews"].([]any)
	if pr["number"] != float64(5) || len(previews) != 1 || previews[0].(map[string]any)["name"] != "web" {
		t.Fatalf("pr: %v", pr)
	}
}

func TestABranchWithoutAPRIsKnownToHaveNone(t *testing.T) {
	s, model, _ := refresher(t)
	k := PullRequestKey{Cwd: t.TempDir(), Branch: "lonely"}

	s.fetch(context.Background(), k)

	if pr := prOf(t, model, k); pr != nil {
		t.Fatalf("pr: %v", pr)
	}
}

func TestAFailedCallKeepsTheLastPR(t *testing.T) {
	s, model, rec := refresher(t)
	k := PullRequestKey{Cwd: t.TempDir(), Branch: "broken"}

	s.fetch(context.Background(), k)

	if _, ok := model.Get(PullRequests, k.String()); ok || len(rec.types()) != 0 {
		t.Fatalf("a failed gh call published %v", rec.types())
	}
}

func TestAnUnchangedPRIsNotNews(t *testing.T) {
	s, _, rec := refresher(t)
	k := PullRequestKey{Cwd: t.TempDir(), Branch: "feature"}

	s.fetch(context.Background(), k)
	s.fetch(context.Background(), k)

	if len(rec.types()) != 1 {
		t.Fatalf("events: %v", rec.types())
	}
}

func TestRequestWaitsForTheTTLUnlessForced(t *testing.T) {
	s, _, _ := refresher(t)
	k := PullRequestKey{Cwd: "/w", Branch: "feature"}
	s.attempted[k.String()] = time.Now().Add(-10 * time.Second)

	s.Request(k, false)
	queuedUnforced := len(s.queue)
	s.Request(k, true)

	if queuedUnforced != 0 || len(s.queue) != 1 {
		t.Fatalf("queued %d without force, %d with", queuedUnforced, len(s.queue))
	}
}

func TestRequestFolderForcesThatFolderOnly(t *testing.T) {
	s, _, _ := refresher(t)
	for _, k := range []PullRequestKey{{"/a", "x"}, {"/b", "y"}} {
		value, _ := json.Marshal(k)
		s.watch.Touch(watchPullRequest, k.String(), string(value))
	}

	s.RequestFolder("/a")

	if len(s.queue) != 1 || (<-s.queue).Cwd != "/a" {
		t.Fatal("wrong folder refreshed")
	}
}
