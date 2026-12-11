package main

import (
	"context"
	"encoding/json"
	"log/slog"
	"path/filepath"
	"sync"
	"time"

	"github.com/fsnotify/fsnotify"
)

// A session writes several lines per second while it works; one read per burst is enough.
const recapDebounce = 750 * time.Millisecond

// RecapReader follows the watched transcripts with inotify and reads each one again only
// when it grew, and then only the new lines.
type RecapReader struct {
	bus     *Bus
	model   *Model
	watch   *Watchlist
	prs     *PullRequestRefresher
	fsw     *fsnotify.Watcher
	trigger chan string

	mu      sync.Mutex
	readers map[string]*Transcript
	dirs    map[string]bool
	due     map[string]*time.Timer
}

func NewRecapReader(bus *Bus, model *Model, watch *Watchlist, prs *PullRequestRefresher) (*RecapReader, error) {
	fsw, err := fsnotify.NewWatcher()
	if err != nil {
		return nil, err
	}
	return &RecapReader{
		bus: bus, model: model, watch: watch, prs: prs, fsw: fsw,
		trigger: make(chan string, 256),
		readers: map[string]*Transcript{}, dirs: map[string]bool{}, due: map[string]*time.Timer{},
	}, nil
}

func (r *RecapReader) Run(ctx context.Context) {
	defer r.fsw.Close()
	r.Sync()
	tick := time.NewTicker(30 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case event := <-r.fsw.Events:
			if event.Has(fsnotify.Write) || event.Has(fsnotify.Create) {
				r.later(event.Name)
			}
		case err := <-r.fsw.Errors:
			slog.Warn("transcript watcher", "err", err)
		case path := <-r.trigger:
			r.read(path)
		case <-tick.C:
			// Inotify can miss a burst under load; a slow sweep makes sure nothing stays stale.
			r.Sync()
		}
	}
}

// Sync follows the folders of the watched transcripts and reads any that changed.
func (r *RecapReader) Sync() {
	wanted := map[string]bool{}
	for path := range r.watch.Items(watchTranscript) {
		wanted[filepath.Dir(path)] = true
		r.Request(path)
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for dir := range r.dirs {
		if !wanted[dir] {
			_ = r.fsw.Remove(dir)
			delete(r.dirs, dir)
		}
	}
	for dir := range wanted {
		if r.dirs[dir] {
			continue
		}
		if err := r.fsw.Add(dir); err != nil {
			slog.Warn("transcript folder not followed", "dir", dir, "err", err)
			continue
		}
		r.dirs[dir] = true
	}
}

func (r *RecapReader) Request(path string) {
	select {
	case r.trigger <- path:
	default:
	}
}

func (r *RecapReader) later(path string) {
	if _, watched := r.watch.Items(watchTranscript)[path]; !watched {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if timer, ok := r.due[path]; ok {
		timer.Reset(recapDebounce)
		return
	}
	r.due[path] = time.AfterFunc(recapDebounce, func() {
		r.mu.Lock()
		delete(r.due, path)
		r.mu.Unlock()
		r.Request(path)
	})
}

func (r *RecapReader) read(path string) {
	r.mu.Lock()
	reader, ok := r.readers[path]
	if !ok {
		reader = NewTranscript(path)
		r.readers[path] = reader
	}
	r.mu.Unlock()
	pushed, size, err := reader.Read()
	if err != nil {
		slog.Warn("transcript not read", "path", path, "err", err)
		return
	}
	if pushed {
		r.prs.RequestFolder(r.watch.TranscriptCwd(path))
	}
	recap := reader.Recap()
	if r.same(path, recap) {
		return
	}
	recap.Size = size
	recap.ReadAt = time.Now().UnixMilli()
	r.bus.Publish(RecapRead, RecapReadData{Path: path, Recap: recap})
}

// A transcript grows with every tool call, but the recap changes far less often; only a
// changed recap is news.
func (r *RecapReader) same(path string, recap Recap) bool {
	raw, ok := r.model.Get(Recaps, path)
	if !ok {
		return false
	}
	var stored Recap
	if json.Unmarshal(raw, &stored) != nil {
		return false
	}
	stored.Size, stored.ReadAt = 0, 0
	a, _ := json.Marshal(stored)
	b, _ := json.Marshal(recap)
	return string(a) == string(b)
}
