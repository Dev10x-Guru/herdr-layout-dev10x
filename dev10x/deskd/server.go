package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/coder/websocket"
)

// A client this far behind gets cut off and reconnects to a fresh snapshot, which is
// cheaper for everyone than an ever-growing queue.
const clientBuffer = 512

type client struct {
	out  chan []byte
	gone chan struct{}
	once sync.Once
}

func (c *client) drop() { c.once.Do(func() { close(c.gone) }) }

// Hub fans events out to the connected clients, each with its own queue, so a slow window
// never holds up the bus.
type Hub struct {
	mu      sync.Mutex
	clients map[*client]struct{}
}

func NewHub() *Hub { return &Hub{clients: map[*client]struct{}{}} }

func (h *Hub) Broadcast(event Event, patches []Patch) {
	if patches == nil {
		patches = []Patch{}
	}
	msg, err := json.Marshal(map[string]any{
		"type": "event", "seq": event.Seq,
		"event": map[string]any{"type": event.Type, "at": event.At}, "patches": patches,
	})
	if err != nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.clients {
		select {
		case c.out <- msg:
		default:
			delete(h.clients, c)
			c.drop()
		}
	}
}

func (h *Hub) add(c *client) {
	h.mu.Lock()
	h.clients[c] = struct{}{}
	h.mu.Unlock()
}

func (h *Hub) remove(c *client) {
	h.mu.Lock()
	delete(h.clients, c)
	h.mu.Unlock()
	c.drop()
}

func (h *Hub) Count() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.clients)
}

type Server struct {
	token string
	bus   *Bus
	model *Model
	hub   *Hub
}

func (s *Server) Routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", s.health)
	mux.HandleFunc("GET /ws", s.socket)
	return mux
}

func (s *Server) health(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "clients": s.hub.Count()})
}

type clientMessage struct {
	Type  string          `json:"type"`
	Token string          `json:"token"`
	ID    any             `json:"id"`
	Name  string          `json:"name"`
	Data  json.RawMessage `json:"data"`
}

// A client says hello with the token from the runtime file, gets the whole read model at
// once, then every change as patches. Anyone on this machine can reach the port; only a
// process that can read the user's files knows the token.
func (s *Server) socket(w http.ResponseWriter, r *http.Request) {
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		return
	}
	defer conn.CloseNow()
	conn.SetReadLimit(4 << 20)
	ctx := r.Context()

	if err := s.readHello(ctx, conn); err != nil {
		_ = conn.Close(websocket.StatusPolicyViolation, err.Error())
		return
	}

	c := &client{out: make(chan []byte, clientBuffer), gone: make(chan struct{})}
	var snapshot []byte
	s.bus.Between(func(seq int64) {
		snapshot, _ = json.Marshal(map[string]any{"type": "snapshot", "seq": seq, "state": s.model.Snapshot()})
		s.hub.add(c)
	})
	defer s.hub.remove(c)
	if err := conn.Write(ctx, websocket.MessageText, snapshot); err != nil {
		return
	}

	go s.readCommands(ctx, conn, c)
	for {
		select {
		case <-ctx.Done():
			return
		case <-c.gone:
			_ = conn.Close(websocket.StatusTryAgainLater, "too far behind, reconnect")
			return
		case msg := <-c.out:
			if err := conn.Write(ctx, websocket.MessageText, msg); err != nil {
				return
			}
		}
	}
}

func (s *Server) readHello(ctx context.Context, conn *websocket.Conn) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	_, data, err := conn.Read(ctx)
	if err != nil {
		return err
	}
	var hello clientMessage
	if json.Unmarshal(data, &hello) != nil || hello.Type != "hello" ||
		subtle.ConstantTimeCompare([]byte(hello.Token), []byte(s.token)) != 1 {
		return errors.New("say hello with the token from deskd.json")
	}
	return nil
}

// Commands run one by one per client, each answered with a result carrying its id.
func (s *Server) readCommands(ctx context.Context, conn *websocket.Conn, c *client) {
	defer s.hub.remove(c)
	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			return
		}
		var msg clientMessage
		if json.Unmarshal(data, &msg) != nil || msg.Type != "command" {
			continue
		}
		reply := map[string]any{"type": "result", "id": msg.ID, "ok": true}
		if err := s.bus.SendRaw(ctx, msg.Name, msg.Data); err != nil {
			slog.Warn("command failed", "name", msg.Name, "err", err)
			reply["ok"], reply["error"] = false, err.Error()
		}
		if raw, err := json.Marshal(reply); err == nil {
			select {
			case c.out <- raw:
			case <-c.gone:
				return
			}
		}
	}
}
