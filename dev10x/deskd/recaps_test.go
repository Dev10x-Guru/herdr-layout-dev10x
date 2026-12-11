package main

import (
	"context"
	"encoding/json"
	"path/filepath"
	"testing"
)

type recapDesk struct {
	model  *Model
	rec    *recorder
	watch  *Watchlist
	prs    *PullRequestRefresher
	recaps *RecapReader
}

func newRecapDesk(t *testing.T) recapDesk {
	t.Helper()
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
	prs := NewPullRequestRefresher(bus, model, watch, "/bin/true")
	recaps, err := NewRecapReader(bus, model, watch, prs)
	if err != nil {
		t.Fatal(err)
	}
	return recapDesk{model, rec, watch, prs, recaps}
}

func (d recapDesk) recap(t *testing.T, path string) Recap {
	t.Helper()
	raw, ok := d.model.Get(Recaps, path)
	if !ok {
		return Recap{}
	}
	var r Recap
	_ = json.Unmarshal(raw, &r)
	return r
}

func TestRecapFollowsAGrowingTranscript(t *testing.T) {
	d := newRecapDesk(t)
	path := filepath.Join(t.TempDir(), "s.jsonl")
	writeLines(t, path, createTask, taskCreated1)
	d.watch.Touch(watchTranscript, path, "/w")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	go d.recaps.Run(ctx)
	waitFor(t, func() bool { return d.recap(t, path).Total == 1 })
	writeLines(t, path, asks)

	waitFor(t, func() bool { return d.recap(t, path).Question != nil })
}

func TestAPushRefreshesThatFoldersPR(t *testing.T) {
	d := newRecapDesk(t)
	path := filepath.Join(t.TempDir(), "s.jsonl")
	writeLines(t, path, pushesBranch)
	d.watch.Touch(watchTranscript, path, "/w")
	value, _ := json.Marshal(PullRequestKey{"/w", "feature"})
	d.watch.Touch(watchPullRequest, "/w\nfeature", string(value))

	d.recaps.read(path)

	if len(d.prs.queue) != 1 {
		t.Fatal("the push did not ask for the PR")
	}
}

func TestAnUnchangedRecapIsNotNews(t *testing.T) {
	d := newRecapDesk(t)
	path := filepath.Join(t.TempDir(), "s.jsonl")
	writeLines(t, path, createTask, taskCreated1)
	d.watch.Touch(watchTranscript, path, "/w")

	d.recaps.read(path)
	writeLines(t, path, sidechain)
	d.recaps.read(path)

	if got := d.rec.types(); len(got) != 1 {
		t.Fatalf("events: %v", got)
	}
}

func TestAMissingTranscriptIsSkipped(t *testing.T) {
	d := newRecapDesk(t)

	d.recaps.read(filepath.Join(t.TempDir(), "gone.jsonl"))

	if got := d.rec.types(); len(got) != 0 {
		t.Fatalf("events: %v", got)
	}
}

func TestOnlyWatchedTranscriptsAreScheduled(t *testing.T) {
	d := newRecapDesk(t)

	d.recaps.later("/not/watched.jsonl")

	if len(d.recaps.due) != 0 {
		t.Fatal("an unwatched file was scheduled")
	}
}
