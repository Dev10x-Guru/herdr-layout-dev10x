package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

const sessionID = "11111111-2222-3333-4444-555555555555"

type sessionDesk struct {
	model    *Model
	bus      *Bus
	tracker  *SessionTracker
	dir      string
	proc     string
	projects string
	clock    time.Time
}

func (d *sessionDesk) transcript(t *testing.T, id string) {
	t.Helper()
	dir := filepath.Join(d.projects, "-w")
	_ = os.MkdirAll(dir, 0o700)
	if err := os.WriteFile(filepath.Join(dir, id+".jsonl"), []byte("{}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
}

func newSessionDesk(t *testing.T) *sessionDesk {
	t.Helper()
	d := &sessionDesk{model: NewModel(), bus: NewBus(0), dir: t.TempDir(), proc: t.TempDir(), projects: t.TempDir(),
		clock: time.UnixMilli(1_000_000)}
	d.bus.On("*", func(e Event) error { _, err := d.model.Apply(e); return err })
	d.tracker = NewSessionTracker(d.dir, d.projects, Processes{root: d.proc}, d.bus, d.model)
	d.tracker.now = func() time.Time { return d.clock }
	return d
}

func (d *sessionDesk) process(t *testing.T, pid, parent int, state string) {
	t.Helper()
	dir := filepath.Join(d.proc, strconv.Itoa(pid))
	_ = os.MkdirAll(dir, 0o700)
	stat := fmt.Sprintf("%d (claude (x)) %s %d 1 1 0", pid, state, parent)
	if err := os.WriteFile(filepath.Join(dir, "stat"), []byte(stat), 0o600); err != nil {
		t.Fatal(err)
	}
}

func (d *sessionDesk) file(t *testing.T, pid int, id, kind string, startedAt int64) {
	t.Helper()
	raw, _ := json.Marshal(sessionFile{Pid: pid, SessionID: id, Cwd: "/w", StartedAt: startedAt, Kind: kind, Name: "fix-login"})
	if err := os.WriteFile(filepath.Join(d.dir, strconv.Itoa(pid)+".json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
}

func (d *sessionDesk) terminal(address string, pid int, labels map[string]string) {
	d.bus.Publish(TerminalChanged, TerminalChangedData{Terminal: TerminalView{Address: address, State: "live", Pid: pid, Labels: labels}})
}

func (d *sessionDesk) session(t *testing.T, id string) SessionView {
	t.Helper()
	raw, ok := d.model.Get(Sessions, id)
	if !ok {
		t.Fatalf("no session %s", id)
	}
	var v SessionView
	_ = json.Unmarshal(raw, &v)
	return v
}

func TestARunningSessionIsLiveInItsTerminal(t *testing.T) {
	d := newSessionDesk(t)
	d.process(t, 200, 100, "S")
	d.file(t, 200, sessionID, "interactive", 1)
	d.terminal("t1", 200, map[string]string{"herdr.space": "sp1", "herdr.tab": "tb1", "where": "api / fix"})

	d.tracker.Reconcile()

	v := d.session(t, sessionID)
	want := SessionView{SessionID: sessionID, Name: "fix-login", Cwd: "/w", Pid: 200, StartedAt: 1, State: SessionLive,
		Since: 1_000_000, Terminal: "t1", Space: "sp1", Tab: "tb1", Where: "api / fix"}
	if v != want {
		t.Fatalf("got %+v", v)
	}
}

func TestCtrlZSuspendsTheSessionInTheShellsTerminal(t *testing.T) {
	d := newSessionDesk(t)
	d.process(t, 200, 100, "T")
	d.file(t, 200, sessionID, "interactive", 1)
	d.terminal("t1", 100, map[string]string{"herdr.tab": "tb1"})

	d.tracker.Reconcile()

	v := d.session(t, sessionID)
	if v.State != SessionSuspended || v.Terminal != "t1" || v.Tab != "tb1" {
		t.Fatalf("got %+v", v)
	}
}

func TestTheDesksLabelFindsTheTerminal(t *testing.T) {
	d := newSessionDesk(t)
	d.process(t, 200, 100, "S")
	d.file(t, 200, sessionID, "interactive", 1)
	d.terminal("t9", 999, map[string]string{sessionLabel: sessionID})

	d.tracker.Reconcile()

	if v := d.session(t, sessionID); v.Terminal != "t9" {
		t.Fatalf("got %+v", v)
	}
}

func TestAnEndedSessionKeepsWhereItRan(t *testing.T) {
	d := newSessionDesk(t)
	d.process(t, 200, 100, "S")
	d.file(t, 200, sessionID, "interactive", 1)
	d.terminal("t1", 200, map[string]string{"herdr.tab": "tb1"})
	d.transcript(t, sessionID)
	d.tracker.Reconcile()
	_ = os.Remove(filepath.Join(d.dir, "200.json"))
	d.bus.Publish(TerminalRemoved, TerminalRemovedData{Address: "t1"})
	d.clock = d.clock.Add(time.Minute)

	d.tracker.Reconcile()

	v := d.session(t, sessionID)
	if v.State != SessionEnded || v.Terminal != "t1" || v.Tab != "tb1" || v.Since != 1_060_000 {
		t.Fatalf("got %+v", v)
	}
}

func TestAFileOfADeadProcessIsAnEndedSession(t *testing.T) {
	d := newSessionDesk(t)
	d.process(t, 200, 100, "S")
	d.file(t, 200, sessionID, "interactive", 1)
	d.transcript(t, sessionID)
	d.tracker.Reconcile()
	_ = os.RemoveAll(filepath.Join(d.proc, "200"))

	d.tracker.Reconcile()

	if v := d.session(t, sessionID); v.State != SessionEnded {
		t.Fatalf("got %+v", v)
	}
}

func TestASessionWithoutAConversationIsNotKept(t *testing.T) {
	d := newSessionDesk(t)
	d.process(t, 200, 100, "S")
	d.file(t, 200, sessionID, "interactive", 1)
	d.tracker.Reconcile()
	_ = os.Remove(filepath.Join(d.dir, "200.json"))

	d.tracker.Reconcile()

	if _, ok := d.model.Get(Sessions, sessionID); ok {
		t.Fatal("a session with nothing to resume was kept")
	}
}

func TestAResumedSessionIsLiveAgain(t *testing.T) {
	d := newSessionDesk(t)
	d.model.Load([]Patch{{Sessions, sessionID, json.RawMessage(`{"sessionId":"` + sessionID + `","state":"ended","since":5}`)}})
	d.process(t, 300, 100, "S")
	d.file(t, 300, sessionID, "interactive", 9)

	d.tracker.Reconcile()

	if v := d.session(t, sessionID); v.State != SessionLive || v.Pid != 300 || v.Since != 1_000_000 {
		t.Fatalf("got %+v", v)
	}
}

func TestOnlyInteractiveSessionsAreKept(t *testing.T) {
	d := newSessionDesk(t)
	d.process(t, 200, 100, "S")
	d.file(t, 200, sessionID, "print", 1)

	d.tracker.Reconcile()

	if _, ok := d.model.Get(Sessions, sessionID); ok {
		t.Fatal("a non-interactive session was kept")
	}
}

func TestTheNewestFileOfAnIdWins(t *testing.T) {
	d := newSessionDesk(t)
	d.process(t, 200, 100, "S")
	d.process(t, 300, 100, "S")
	d.file(t, 200, sessionID, "interactive", 1)
	d.file(t, 300, sessionID, "interactive", 2)

	d.tracker.Reconcile()

	if v := d.session(t, sessionID); v.Pid != 300 {
		t.Fatalf("got %+v", v)
	}
}

func TestAnUnchangedSessionPublishesNothing(t *testing.T) {
	d := newSessionDesk(t)
	d.process(t, 200, 100, "S")
	d.file(t, 200, sessionID, "interactive", 1)
	d.tracker.Reconcile()
	rec := &recorder{}
	d.bus.On(SessionChanged, rec.listen)

	d.tracker.Reconcile()

	if len(rec.types()) != 0 {
		t.Fatalf("events: %v", rec.types())
	}
}

func TestTheHistoryForgetsOldAndExtraSessions(t *testing.T) {
	d := newSessionDesk(t)
	var patches []Patch
	now := d.clock.UnixMilli()
	for i := 0; i < endedKept+1; i++ {
		raw, _ := json.Marshal(SessionView{SessionID: strconv.Itoa(i), State: SessionEnded, Since: now - int64(i)})
		patches = append(patches, Patch{Sessions, strconv.Itoa(i), raw})
	}
	stale, _ := json.Marshal(SessionView{SessionID: "stale", State: SessionEnded, Since: now - endedMaxAge.Milliseconds() - 1})
	patches = append(patches, Patch{Sessions, "stale", stale})
	d.model.Load(patches)

	d.tracker.Reconcile()

	_, newest := d.model.Get(Sessions, "0")
	_, extra := d.model.Get(Sessions, strconv.Itoa(endedKept))
	_, old := d.model.Get(Sessions, "stale")
	if !newest || extra || old {
		t.Fatalf("newest %v, extra %v, stale %v", newest, extra, old)
	}
}

func TestATerminalChangeAsksForALook(t *testing.T) {
	d := newSessionDesk(t)

	d.terminal("t1", 1, nil)

	select {
	case <-d.tracker.poke:
	default:
		t.Fatal("no look asked for")
	}
}

func TestRunFollowsTheSessionFolder(t *testing.T) {
	d := newSessionDesk(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go d.tracker.Run(ctx)
	time.Sleep(100 * time.Millisecond)

	d.process(t, 200, 100, "S")
	d.file(t, 200, sessionID, "interactive", 1)

	waitFor(t, func() bool { _, ok := d.model.Get(Sessions, sessionID); return ok })
}

func TestStartForgetsEndedSessionsWithoutATranscript(t *testing.T) {
	d := newSessionDesk(t)
	d.transcript(t, "kept")
	d.model.Load([]Patch{
		{Sessions, "kept", json.RawMessage(`{"sessionId":"kept","state":"ended","since":999999}`)},
		{Sessions, "gone", json.RawMessage(`{"sessionId":"gone","state":"ended","since":999999}`)},
	})

	d.tracker.forgetUnresumable()

	_, kept := d.model.Get(Sessions, "kept")
	_, gone := d.model.Get(Sessions, "gone")
	if !kept || gone {
		t.Fatalf("kept %v, gone %v", kept, gone)
	}
}

func TestAProcessStatWithoutFieldsIsNotRead(t *testing.T) {
	root := t.TempDir()
	_ = os.MkdirAll(filepath.Join(root, "5"), 0o700)
	_ = os.WriteFile(filepath.Join(root, "5", "stat"), []byte("5 (x"), 0o600)

	_, _, ok := Processes{root: root}.stat(5)

	if ok {
		t.Fatal("a broken stat was read")
	}
}
