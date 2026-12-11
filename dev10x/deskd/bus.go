package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"sync"
	"time"
)

// Event is a domain event: a fact, named in the past tense. Seq orders every event the
// daemon publishes, so a client that has seen seq N needs only what came after it.
type Event struct {
	Seq  int64           `json:"seq"`
	Type string          `json:"type"`
	At   int64           `json:"at"`
	Data json.RawMessage `json:"data"`
}

type Listener func(Event) error

// Bus carries commands (a request, one handler each) and domain events (a fact, any number
// of listeners). Events are delivered one at a time, in seq order, so listeners that keep a
// read model or a database never see them out of order.
type Bus struct {
	mu        sync.Mutex
	seq       int64
	commands  map[string]func(context.Context, json.RawMessage) error
	listeners map[string][]Listener
}

func NewBus(lastSeq int64) *Bus {
	return &Bus{
		seq:       lastSeq,
		commands:  map[string]func(context.Context, json.RawMessage) error{},
		listeners: map[string][]Listener{},
	}
}

// Handle registers the one handler of a command; its payload arrives decoded.
func Handle[C any](b *Bus, name string, handler func(context.Context, C) error) {
	b.commands[name] = func(ctx context.Context, raw json.RawMessage) error {
		var command C
		if len(raw) > 0 && string(raw) != "null" {
			if err := json.Unmarshal(raw, &command); err != nil {
				return fmt.Errorf("%s: %w", name, err)
			}
		}
		return handler(ctx, command)
	}
}

// On adds a listener for one event type, or for every event with "*".
func (b *Bus) On(eventType string, listener Listener) {
	b.listeners[eventType] = append(b.listeners[eventType], listener)
}

func (b *Bus) Send(ctx context.Context, name string, command any) error {
	raw, err := json.Marshal(command)
	if err != nil {
		return err
	}
	return b.SendRaw(ctx, name, raw)
}

func (b *Bus) SendRaw(ctx context.Context, name string, raw json.RawMessage) error {
	handler, ok := b.commands[name]
	if !ok {
		return fmt.Errorf("no handler for command %q", name)
	}
	return handler(ctx, raw)
}

// Publish hands the event to its listeners in registration order. A failing listener is
// logged and skipped: one broken projection must not stop the others.
func (b *Bus) Publish(eventType string, data any) Event {
	raw, err := json.Marshal(data)
	if err != nil {
		slog.Error("event not encodable", "type", eventType, "err", err)
		raw = json.RawMessage("null")
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	b.seq++
	event := Event{Seq: b.seq, Type: eventType, At: time.Now().UnixMilli(), Data: raw}
	for _, group := range [][]Listener{b.listeners[eventType], b.listeners["*"]} {
		for _, listener := range group {
			if err := listener(event); err != nil {
				slog.Error("event listener failed", "type", eventType, "seq", event.Seq, "err", err)
			}
		}
	}
	return event
}

// Between runs f while no event is being delivered, with the seq of the last one. A new
// client takes its snapshot and joins the broadcast here, so it misses nothing in between.
func (b *Bus) Between(f func(seq int64)) {
	b.mu.Lock()
	defer b.mu.Unlock()
	f(b.seq)
}
