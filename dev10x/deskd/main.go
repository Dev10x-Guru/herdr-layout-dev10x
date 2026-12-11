// deskd is the Dev10x desk's backend: it keeps what the desk shows (pull requests, session
// recaps, herdr-core terminals) in SQLite, refreshes it on its own, and pushes every change
// to the dev10x mod over a WebSocket on 127.0.0.1.
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"
)

const defaultAddr = "127.0.0.1:47317"

func main() {
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stderr, nil)))
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if err := serve(ctx, os.Args[1:], nil); err != nil {
		slog.Error("deskd stopped", "err", err)
		os.Exit(1)
	}
}

// The mod may read anywhere in home but write only under ~/.config/herdr-app, so the
// database and the runtime file live there, where both sides can reach them.
func deskDir() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".config", "herdr-app", "dev10x")
}

// serve runs the daemon until ctx ends; ready, when given, hears the address once clients
// can connect.
func serve(ctx context.Context, args []string, ready func(net.Addr)) error {
	flags := flag.NewFlagSet("dev10x-deskd", flag.ContinueOnError)
	addr := flags.String("addr", defaultAddr, "where to listen; keep it on 127.0.0.1")
	dbPath := flags.String("db", filepath.Join(deskDir(), "desk.db"), "SQLite database")
	runtimeFile := flags.String("runtime", filepath.Join(deskDir(), "deskd.json"), "where clients find the port and token")
	socket := flags.String("hc-socket", HcSocket(), "herdr-core API socket")
	sessionsDir := flags.String("sessions", claudeDir("sessions"), "Claude Code's running-session files")
	projectsDir := flags.String("projects", claudeDir("projects"), "Claude Code's transcripts")
	procRoot := flags.String("proc", "/proc", "where process states are read")
	if err := flags.Parse(args); err != nil {
		return err
	}

	// The port is the single-instance lock: systemd and the mod may both try to start one.
	listener, err := net.Listen("tcp", *addr)
	if err != nil {
		return fmt.Errorf("listen on %s (is another deskd running?): %w", *addr, err)
	}

	store, err := OpenStore(*dbPath)
	if err != nil {
		return err
	}
	defer store.Close()
	lastSeq, err := store.LastSeq()
	if err != nil {
		return err
	}
	views, err := store.Views()
	if err != nil {
		return err
	}
	model := NewModel()
	model.Load(views)
	watch, err := NewWatchlist(store)
	if err != nil {
		return err
	}

	bus := NewBus(lastSeq)
	hub := NewHub()
	bus.On("*", func(event Event) error {
		patches, err := model.Apply(event)
		if err != nil {
			return err
		}
		hub.Broadcast(event, patches)
		return store.Record(event, patches)
	})

	tools := ResolveTools()
	prs := NewPullRequestRefresher(bus, model, watch, tools.GH)
	recaps, err := NewRecapReader(bus, model, watch, prs)
	if err != nil {
		return err
	}
	herdr := NewHerdr(*socket, bus, func(t TerminalView) { prs.RequestFolder(t.Cwd) })
	sessions := NewSessionTracker(*sessionsDir, *projectsDir, Processes{root: *procRoot}, bus, model)
	registerCommands(bus, watch, prs, recaps)

	token, err := newToken()
	if err != nil {
		return err
	}
	server := &http.Server{
		Handler:           (&Server{token: token, bus: bus, model: model, hub: hub}).Routes(),
		ReadHeaderTimeout: 5 * time.Second,
	}
	if err := writeRuntime(*runtimeFile, listener.Addr(), token); err != nil {
		return err
	}
	defer os.Remove(*runtimeFile)

	go prs.Run(ctx)
	go recaps.Run(ctx)
	go herdr.Run(ctx)
	go sessions.Run(ctx)
	go expire(ctx, watch, recaps)
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdown)
	}()

	slog.Info("deskd listening", "addr", listener.Addr().String(), "db", *dbPath, "hc", *socket,
		"views", len(views), "seq", lastSeq)
	if ready != nil {
		ready(listener.Addr())
	}
	if err := server.Serve(listener); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func registerCommands(bus *Bus, watch *Watchlist, prs *PullRequestRefresher, recaps *RecapReader) {
	Handle(bus, WatchCommand, func(_ context.Context, w Watch) error {
		for _, k := range w.PullRequests {
			value, _ := json.Marshal(k)
			watch.Touch(watchPullRequest, k.String(), string(value))
			prs.Request(k, false)
		}
		added := false
		for _, t := range w.Transcripts {
			if t.Path != "" && watch.Touch(watchTranscript, t.Path, t.Cwd) {
				added = true
			}
		}
		if added {
			recaps.Sync()
		}
		return nil
	})
	Handle(bus, RefreshCommand, func(_ context.Context, _ Refresh) error {
		prs.RequestWatched(true)
		for path := range watch.Items(watchTranscript) {
			recaps.Request(path)
		}
		return nil
	})
	Handle(bus, RefreshPullRequestCommand, func(_ context.Context, c RefreshPullRequest) error {
		prs.Request(c.PullRequestKey, c.Force)
		return nil
	})
	Handle(bus, RefreshRecapCommand, func(_ context.Context, c RefreshRecap) error {
		recaps.Request(c.Path)
		return nil
	})
}

func expire(ctx context.Context, watch *Watchlist, recaps *RecapReader) {
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			watch.Expire()
			recaps.Sync()
		}
	}
}

func newToken() (string, error) {
	b := make([]byte, 24)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// The token changes on every start; a client reads this file again before reconnecting.
func writeRuntime(path string, addr net.Addr, token string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	raw, err := json.Marshal(map[string]any{
		"port": addr.(*net.TCPAddr).Port, "token": token, "pid": os.Getpid(),
	})
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
