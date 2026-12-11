package main

import (
	"encoding/json"
	"log/slog"
	"sync"
	"time"
)

const (
	watchPullRequest = "pr"
	watchTranscript  = "transcript"
	// Clients send their list every 30 s; a window closed for longer stops costing anything.
	watchTTL = 3 * time.Minute
)

type watchItem struct {
	value  string
	seenAt int64
}

// Watchlist is what open windows show, kept in the store so a restarted daemon keeps
// refreshing it before any window reconnects.
type Watchlist struct {
	mu    sync.Mutex
	store *Store
	items map[string]map[string]watchItem
}

func NewWatchlist(store *Store) (*Watchlist, error) {
	w := &Watchlist{store: store, items: map[string]map[string]watchItem{
		watchPullRequest: {}, watchTranscript: {},
	}}
	rows, err := store.Watches()
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		if kind, ok := w.items[r.Kind]; ok {
			kind[r.Key] = watchItem{r.Value, r.SeenAt}
		}
	}
	return w, nil
}

// Touch records that a client still shows key, and reports whether it is new.
func (w *Watchlist) Touch(kind, key, value string) bool {
	now := time.Now().UnixMilli()
	w.mu.Lock()
	_, known := w.items[kind][key]
	w.items[kind][key] = watchItem{value, now}
	w.mu.Unlock()
	if err := w.store.SaveWatch(kind, key, value, now); err != nil {
		slog.Error("watch not saved", "kind", kind, "err", err)
	}
	return !known
}

func (w *Watchlist) Items(kind string) map[string]string {
	w.mu.Lock()
	defer w.mu.Unlock()
	out := make(map[string]string, len(w.items[kind]))
	for k, item := range w.items[kind] {
		out[k] = item.value
	}
	return out
}

func (w *Watchlist) Expire() {
	cutoff := time.Now().Add(-watchTTL).UnixMilli()
	w.mu.Lock()
	for _, kind := range w.items {
		for k, item := range kind {
			if item.seenAt < cutoff {
				delete(kind, k)
			}
		}
	}
	w.mu.Unlock()
	if err := w.store.DropWatchesBefore(cutoff); err != nil {
		slog.Error("old watches not dropped", "err", err)
	}
}

func (w *Watchlist) PullRequests() []PullRequestKey {
	var out []PullRequestKey
	for _, value := range w.Items(watchPullRequest) {
		var k PullRequestKey
		if json.Unmarshal([]byte(value), &k) == nil {
			out = append(out, k)
		}
	}
	return out
}

// TranscriptCwd is the folder of the session writing the transcript, for refreshing its PR.
func (w *Watchlist) TranscriptCwd(path string) string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.items[watchTranscript][path].value
}
