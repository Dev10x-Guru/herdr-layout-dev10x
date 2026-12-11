package main

import (
	"context"
	"encoding/json"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/fsnotify/fsnotify"
)

// Claude Code keeps one file per running session in ~/.claude/sessions/<pid>.json and removes
// it when the session ends. A session suspended with Ctrl+Z keeps its file: its process is
// only stopped, and the shell that stopped it is its parent and the terminal's foreground.
const (
	SessionLive      = "live"
	SessionSuspended = "suspended"
	SessionEnded     = "ended"
)

// How much of the past the history keeps.
const (
	endedKept   = 200
	endedMaxAge = 30 * 24 * time.Hour
)

// Every change to a session file or a terminal starts one look after this quiet time.
const sessionDebounce = 500 * time.Millisecond

const sessionLabel = "dev10x.claude-session"

// SessionView is what the desk keeps of a Claude session: where it ran, so it can be
// brought back, and whether it still runs, is suspended or ended, and since when.
type SessionView struct {
	SessionID string `json:"sessionId"`
	Name      string `json:"name"`
	Cwd       string `json:"cwd"`
	Pid       int    `json:"pid"`
	StartedAt int64  `json:"startedAt"`
	State     string `json:"state"`
	Since     int64  `json:"since"`
	Terminal  string `json:"terminal,omitempty"`
	Space     string `json:"space,omitempty"`
	Tab       string `json:"tab,omitempty"`
	Where     string `json:"where,omitempty"`
}

type sessionFile struct {
	Pid       int    `json:"pid"`
	SessionID string `json:"sessionId"`
	Cwd       string `json:"cwd"`
	StartedAt int64  `json:"startedAt"`
	Kind      string `json:"kind"`
	Name      string `json:"name"`
}

// Processes reads /proc: whether a pid runs, its parent, and whether it is stopped.
type Processes struct{ root string }

func (p Processes) stat(pid int) (state byte, parent int, ok bool) {
	raw, err := os.ReadFile(filepath.Join(p.root, strconv.Itoa(pid), "stat"))
	if err != nil {
		return 0, 0, false
	}
	// The command name sits in parentheses and may hold spaces or parentheses itself.
	text := string(raw)
	end := strings.LastIndexByte(text, ')')
	if end < 0 {
		return 0, 0, false
	}
	fields := strings.Fields(text[end+1:])
	if len(fields) < 2 {
		return 0, 0, false
	}
	parent, _ = strconv.Atoi(fields[1])
	return fields[0][0], parent, true
}

// SessionTracker keeps the sessions collection: every interactive Claude session seen, live,
// suspended or ended. It reads the session files when inotify says they changed and when
// herdr-core says a terminal did, which is how a Ctrl+Z shows up.
type SessionTracker struct {
	dir      string
	projects string
	procs    Processes
	bus      *Bus
	model    *Model
	poke     chan struct{}
	now      func() time.Time
}

// dir holds the running-session files, projects the transcripts (one folder per project).
func NewSessionTracker(dir, projects string, procs Processes, bus *Bus, model *Model) *SessionTracker {
	s := &SessionTracker{dir: dir, projects: projects, procs: procs, bus: bus, model: model,
		poke: make(chan struct{}, 1), now: time.Now}
	// Listeners run while the bus is held, so they only ask for a look.
	for _, event := range []string{TerminalChanged, TerminalRemoved, TerminalsSynced} {
		bus.On(event, func(Event) error { s.Poke(); return nil })
	}
	return s
}

func (s *SessionTracker) Poke() {
	select {
	case s.poke <- struct{}{}:
	default:
	}
}

func (s *SessionTracker) Run(ctx context.Context) {
	fsw, err := fsnotify.NewWatcher()
	if err == nil {
		defer fsw.Close()
		_ = os.MkdirAll(s.dir, 0o700)
		if err := fsw.Add(s.dir); err != nil {
			slog.Warn("session folder not followed", "dir", s.dir, "err", err)
		}
	}
	var events chan fsnotify.Event
	var errs chan error
	if fsw != nil {
		events, errs = fsw.Events, fsw.Errors
	}
	s.forgetUnresumable()
	s.Reconcile()
	debounce := time.NewTimer(time.Hour)
	debounce.Stop()
	// Inotify can miss a burst; a slow sweep makes sure nothing stays stale.
	sweep := time.NewTicker(time.Minute)
	defer sweep.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-events:
			debounce.Reset(sessionDebounce)
		case err := <-errs:
			slog.Warn("session watcher", "err", err)
		case <-s.poke:
			debounce.Reset(sessionDebounce)
		case <-debounce.C:
			s.Reconcile()
		case <-sweep.C:
			s.Reconcile()
		}
	}
}

// Reconcile compares the session files and terminals with what the desk last knew and
// publishes what changed.
func (s *SessionTracker) Reconcile() {
	now := s.now().UnixMilli()
	files := s.running()
	terminals := s.terminals()
	known := s.known()
	for id, f := range files {
		prev, had := known[id]
		next := SessionView{SessionID: id, Name: f.Name, Cwd: f.Cwd, Pid: f.Pid, StartedAt: f.StartedAt, State: SessionLive}
		if state, _, _ := s.procs.stat(f.Pid); state == 'T' {
			next.State = SessionSuspended
		}
		if t := s.terminalOf(f, terminals); t != nil {
			next.Terminal, next.Space, next.Tab, next.Where = t.Address, t.Labels["herdr.space"], t.Labels["herdr.tab"], t.Labels["where"]
		} else if had {
			next.Terminal, next.Space, next.Tab, next.Where = prev.Terminal, prev.Space, prev.Tab, prev.Where
		}
		next.Since = now
		if had && prev.State == next.State {
			next.Since = prev.Since
		}
		if !had || prev != next {
			s.bus.Publish(SessionChanged, SessionChangedData{Session: next})
		}
		known[id] = next
	}
	for id, prev := range known {
		if _, running := files[id]; running || prev.State == SessionEnded {
			continue
		}
		// A session that never got a message leaves no conversation, and `claude --resume`
		// finds nothing to bring back.
		if !s.hasTranscript(id) {
			s.bus.Publish(SessionForgotten, SessionForgottenData{SessionID: id})
			delete(known, id)
			continue
		}
		prev.State, prev.Since = SessionEnded, now
		s.bus.Publish(SessionChanged, SessionChangedData{Session: prev})
		known[id] = prev
	}
	s.forgetOld(known, now)
}

// The history keeps the newest ended sessions of the last month.
func (s *SessionTracker) forgetOld(known map[string]SessionView, now int64) {
	var ended []SessionView
	for _, v := range known {
		if v.State == SessionEnded {
			ended = append(ended, v)
		}
	}
	sort.Slice(ended, func(i, j int) bool { return ended[i].Since > ended[j].Since })
	oldest := now - endedMaxAge.Milliseconds()
	for i, v := range ended {
		if i >= endedKept || v.Since < oldest {
			s.bus.Publish(SessionForgotten, SessionForgottenData{SessionID: v.SessionID})
		}
	}
}

// running reads the session files of interactive sessions whose process still runs. A
// resumed session keeps its id, so the newest file of an id wins.
func (s *SessionTracker) running() map[string]sessionFile {
	out := map[string]sessionFile{}
	entries, err := os.ReadDir(s.dir)
	if err != nil {
		return out
	}
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(s.dir, e.Name()))
		if err != nil {
			continue
		}
		var f sessionFile
		if json.Unmarshal(raw, &f) != nil || f.SessionID == "" || f.Kind != "interactive" {
			continue
		}
		if _, _, alive := s.procs.stat(f.Pid); !alive {
			continue
		}
		if prev, ok := out[f.SessionID]; !ok || f.StartedAt > prev.StartedAt {
			out[f.SessionID] = f
		}
	}
	return out
}

// A terminal runs a session when the session is its foreground, or its foreground is the
// session's parent: the shell it was started or suspended from, or Herdr's `fish -ic`
// wrapper. The desk's own label names it too, while it is set.
func (s *SessionTracker) terminalOf(f sessionFile, terminals []TerminalView) *TerminalView {
	_, parent, _ := s.procs.stat(f.Pid)
	for i, t := range terminals {
		if t.Pid != 0 && (t.Pid == f.Pid || t.Pid == parent) {
			return &terminals[i]
		}
	}
	for i, t := range terminals {
		if t.Labels[sessionLabel] == f.SessionID {
			return &terminals[i]
		}
	}
	return nil
}

func (s *SessionTracker) terminals() []TerminalView {
	var out []TerminalView
	for _, raw := range s.model.Snapshot()[Terminals] {
		var t TerminalView
		if json.Unmarshal(raw, &t) == nil {
			out = append(out, t)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Address < out[j].Address })
	return out
}

func (s *SessionTracker) known() map[string]SessionView {
	out := map[string]SessionView{}
	for id, raw := range s.model.Snapshot()[Sessions] {
		var v SessionView
		if json.Unmarshal(raw, &v) == nil {
			out[id] = v
		}
	}
	return out
}

// A transcript removed since the session ended leaves nothing to resume; checked once a
// start, since the history rarely loses one.
func (s *SessionTracker) forgetUnresumable() {
	for id, v := range s.known() {
		if v.State == SessionEnded && !s.hasTranscript(id) {
			s.bus.Publish(SessionForgotten, SessionForgottenData{SessionID: id})
		}
	}
}

func (s *SessionTracker) hasTranscript(id string) bool {
	found, _ := filepath.Glob(filepath.Join(s.projects, "*", id+".jsonl"))
	return len(found) > 0
}

func claudeDir(name string) string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".claude", name)
}
