package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"time"
)

// TerminalView is what the desk keeps of a herdr-core terminal.
type TerminalView struct {
	Address string            `json:"address"`
	State   string            `json:"state"`
	Status  string            `json:"status,omitempty"`
	Kind    string            `json:"kind,omitempty"`
	Title   string            `json:"title"`
	Cwd     string            `json:"cwd"`
	Program string            `json:"program,omitempty"`
	Pid     int               `json:"pid,omitempty"`
	Labels  map[string]string `json:"labels"`
	Turn    uint64            `json:"turn"`
}

type hcStatus struct {
	State string `json:"state"`
	Kind  string `json:"kind"`
}

type hcForeground struct {
	Name string `json:"name"`
	Cwd  string `json:"cwd"`
	Pid  int    `json:"pid"`
}

type hcTerminal struct {
	Address    string            `json:"address"`
	State      string            `json:"state"`
	Cwd        string            `json:"cwd"`
	Title      string            `json:"title"`
	Labels     map[string]string `json:"labels"`
	Turn       uint64            `json:"turn"`
	Status     *hcStatus         `json:"status"`
	Foreground *hcForeground     `json:"foreground"`
}

func (t hcTerminal) view() TerminalView {
	v := TerminalView{Address: t.Address, State: t.State, Title: t.Title, Cwd: t.Cwd, Labels: t.Labels, Turn: t.Turn}
	if v.Labels == nil {
		v.Labels = map[string]string{}
	}
	if t.Status != nil {
		v.Status, v.Kind = t.Status.State, t.Status.Kind
	}
	if t.Foreground != nil {
		v.Program, v.Pid = t.Foreground.Name, t.Foreground.Pid
		if t.Foreground.Cwd != "" {
			v.Cwd = t.Foreground.Cwd
		}
	}
	return v
}

// HcSocket finds herdr-core's API socket the way hc does.
func HcSocket() string {
	if s := os.Getenv("HC_SOCKET"); s != "" {
		return s
	}
	session := os.Getenv("HC_SESSION")
	if session == "" {
		session = "default"
	}
	if dir := os.Getenv("XDG_RUNTIME_DIR"); dir != "" {
		return filepath.Join(dir, "herdr-core", session+".sock")
	}
	if dir := fmt.Sprintf("/run/user/%d", os.Getuid()); dirExists(dir) {
		return filepath.Join(dir, "herdr-core", session+".sock")
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".local", "state", "herdr-core", session, session+".sock")
}

func dirExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

// Herdr follows herdr-core's event stream: a snapshot of every terminal, then each change
// as it happens. A finished turn is when a session may have pushed, so its PR is asked for.
type Herdr struct {
	socket    string
	bus       *Bus
	onTurn    func(TerminalView)
	terminals map[string]hcTerminal
	online    bool
}

func NewHerdr(socket string, bus *Bus, onTurn func(TerminalView)) *Herdr {
	return &Herdr{socket: socket, bus: bus, onTurn: onTurn, terminals: map[string]hcTerminal{}}
}

func (h *Herdr) Run(ctx context.Context) {
	backoff := time.Second
	for ctx.Err() == nil {
		started := time.Now()
		err := h.follow(ctx)
		h.setOnline(false)
		if ctx.Err() != nil {
			return
		}
		// Herdr restarting is normal; the terminals stay as last seen until it is back.
		slog.Warn("herdr-core stream ended", "socket", h.socket, "err", err)
		if time.Since(started) > time.Minute {
			backoff = time.Second
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		backoff = min(backoff*2, 30*time.Second)
	}
}

func (h *Herdr) setOnline(online bool) {
	if h.online != online {
		h.online = online
		h.bus.Publish(HerdrConnectionChanged, HerdrConnectionChangedData{Online: online})
	}
}

type rpcMessage struct {
	ID     *int            `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
	Result json.RawMessage `json:"result"`
	Error  json.RawMessage `json:"error"`
}

type hcSnapshot struct {
	Seq       uint64       `json:"seq"`
	Terminals []hcTerminal `json:"terminals"`
}

type hcEvent struct {
	Seq      uint64          `json:"seq"`
	Type     string          `json:"type"`
	Terminal string          `json:"terminal"`
	Data     json.RawMessage `json:"data"`
}

func (h *Herdr) follow(ctx context.Context) error {
	var dialer net.Dialer
	conn, err := dialer.DialContext(ctx, "unix", h.socket)
	if err != nil {
		return err
	}
	defer conn.Close()
	go func() {
		<-ctx.Done()
		conn.Close()
	}()
	if _, err := conn.Write([]byte(`{"jsonrpc":"2.0","id":1,"method":"events.subscribe","params":{}}` + "\n")); err != nil {
		return err
	}
	reader := bufio.NewReaderSize(conn, 1<<20)
	var seq uint64
	for {
		// The core sends a heartbeat every 15 s; silence for longer means the line is dead.
		_ = conn.SetReadDeadline(time.Now().Add(45 * time.Second))
		line, err := reader.ReadBytes('\n')
		if err != nil {
			return err
		}
		var msg rpcMessage
		if err := json.Unmarshal(line, &msg); err != nil {
			continue
		}
		switch {
		case msg.Error != nil:
			return fmt.Errorf("events.subscribe: %s", msg.Error)
		case msg.ID != nil, msg.Method == "missed":
			raw := msg.Result
			if msg.Method == "missed" {
				raw = msg.Params
			}
			var snap hcSnapshot
			if err := json.Unmarshal(raw, &snap); err != nil {
				return fmt.Errorf("snapshot: %w", err)
			}
			seq = snap.Seq
			h.sync(snap.Terminals)
			h.setOnline(true)
		case msg.Method == "event":
			var e hcEvent
			if json.Unmarshal(msg.Params, &e) != nil || e.Seq <= seq {
				continue
			}
			seq = e.Seq
			h.apply(e)
		}
	}
}

func (h *Herdr) sync(list []hcTerminal) {
	h.terminals = make(map[string]hcTerminal, len(list))
	views := make(map[string]TerminalView, len(list))
	for _, t := range list {
		h.terminals[t.Address] = t
		views[t.Address] = t.view()
	}
	h.bus.Publish(TerminalsSynced, TerminalsSyncedData{Terminals: views})
}

func (h *Herdr) apply(e hcEvent) {
	if e.Terminal == "" {
		return
	}
	t, known := h.terminals[e.Terminal]
	before := t.view()
	switch e.Type {
	case "created", "restarted":
		if json.Unmarshal(e.Data, &t) != nil {
			return
		}
	case "removed":
		delete(h.terminals, e.Terminal)
		h.bus.Publish(TerminalRemoved, TerminalRemovedData{Address: e.Terminal})
		return
	case "finished":
		t.State, t.Foreground, t.Status = "finished", nil, nil
	case "lost":
		t.Foreground = nil
	case "status":
		var d struct {
			Status *hcStatus `json:"status"`
		}
		if json.Unmarshal(e.Data, &d) == nil {
			t.Status = d.Status
		}
	case "turn":
		var d struct {
			Turn uint64 `json:"turn"`
		}
		if json.Unmarshal(e.Data, &d) == nil {
			t.Turn = d.Turn
		}
	case "title":
		var d struct {
			Title string `json:"title"`
		}
		if json.Unmarshal(e.Data, &d) == nil {
			t.Title = d.Title
		}
	case "labels":
		var d struct {
			Labels map[string]string `json:"labels"`
			Record *hcTerminal       `json:"record"`
		}
		if json.Unmarshal(e.Data, &d) != nil {
			return
		}
		if d.Record != nil {
			t = *d.Record
		}
		t.Labels = d.Labels
	case "foreground":
		var d *hcForeground
		if json.Unmarshal(e.Data, &d) == nil {
			t.Foreground = d
		}
	default:
		return
	}
	if t.Address == "" {
		t.Address = e.Terminal
	}
	h.terminals[e.Terminal] = t
	after := t.view()
	if known && viewsEqual(before, after) {
		return
	}
	h.bus.Publish(TerminalChanged, TerminalChangedData{Terminal: after})
	if e.Type == "turn" && h.onTurn != nil {
		h.onTurn(after)
	}
}

func viewsEqual(a, b TerminalView) bool {
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return string(x) == string(y)
}
