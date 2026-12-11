package main

import (
	"encoding/json"
	"fmt"
	"sync"
)

// Collections of the read model, which is what clients draw from.
const (
	PullRequests = "pullRequests"
	Recaps       = "recaps"
	Terminals    = "terminals"
	Status       = "status"
	Sessions     = "sessions"
)

// Terminals and the herdr connection are live facts herdr-core resends on every connect;
// only the rest outlives a restart.
var durable = map[string]bool{PullRequests: true, Recaps: true, Sessions: true}

// Patch sets one entry of a collection; a nil Value removes it.
type Patch struct {
	Collection string          `json:"c"`
	Key        string          `json:"k"`
	Value      json.RawMessage `json:"v"`
}

type Model struct {
	mu          sync.RWMutex
	collections map[string]map[string]json.RawMessage
}

func NewModel() *Model {
	m := &Model{collections: map[string]map[string]json.RawMessage{}}
	for _, name := range []string{PullRequests, Recaps, Terminals, Status, Sessions} {
		m.collections[name] = map[string]json.RawMessage{}
	}
	return m
}

func (m *Model) Get(collection, key string) (json.RawMessage, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	value, ok := m.collections[collection][key]
	return value, ok
}

func (m *Model) Snapshot() map[string]map[string]json.RawMessage {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make(map[string]map[string]json.RawMessage, len(m.collections))
	for name, entries := range m.collections {
		copied := make(map[string]json.RawMessage, len(entries))
		for k, v := range entries {
			copied[k] = v
		}
		out[name] = copied
	}
	return out
}

// Load fills the model from the store at start, before any client connects.
func (m *Model) Load(patches []Patch) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, p := range patches {
		m.set(p)
	}
}

func (m *Model) set(p Patch) {
	if p.Value == nil {
		delete(m.collections[p.Collection], p.Key)
		return
	}
	m.collections[p.Collection][p.Key] = p.Value
}

// Apply projects one event into the model and returns what changed.
func (m *Model) Apply(event Event) ([]Patch, error) {
	patches, err := m.patchesFor(event)
	if err != nil {
		return nil, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, p := range patches {
		m.set(p)
	}
	return patches, nil
}

func (m *Model) patchesFor(event Event) ([]Patch, error) {
	switch event.Type {
	case PullRequestRefreshed:
		var d PullRequestRefreshedData
		if err := json.Unmarshal(event.Data, &d); err != nil {
			return nil, err
		}
		value, _ := json.Marshal(map[string]any{"pr": d.PR, "fetchedAt": d.FetchedAt})
		return []Patch{{PullRequests, PullRequestKey{d.Cwd, d.Branch}.String(), value}}, nil
	case RecapRead:
		var d RecapReadData
		if err := json.Unmarshal(event.Data, &d); err != nil {
			return nil, err
		}
		value, _ := json.Marshal(d.Recap)
		return []Patch{{Recaps, d.Path, value}}, nil
	case TerminalChanged:
		var d TerminalChangedData
		if err := json.Unmarshal(event.Data, &d); err != nil {
			return nil, err
		}
		value, _ := json.Marshal(d.Terminal)
		return []Patch{{Terminals, d.Terminal.Address, value}}, nil
	case TerminalRemoved:
		var d TerminalRemovedData
		if err := json.Unmarshal(event.Data, &d); err != nil {
			return nil, err
		}
		return []Patch{{Terminals, d.Address, nil}}, nil
	case TerminalsSynced:
		var d TerminalsSyncedData
		if err := json.Unmarshal(event.Data, &d); err != nil {
			return nil, err
		}
		return m.replaceTerminals(d.Terminals), nil
	case HerdrConnectionChanged:
		var d HerdrConnectionChangedData
		if err := json.Unmarshal(event.Data, &d); err != nil {
			return nil, err
		}
		value, _ := json.Marshal(d.Online)
		return []Patch{{Status, "herdr", value}}, nil
	case SessionChanged:
		var d SessionChangedData
		if err := json.Unmarshal(event.Data, &d); err != nil {
			return nil, err
		}
		value, _ := json.Marshal(d.Session)
		return []Patch{{Sessions, d.Session.SessionID, value}}, nil
	case SessionForgotten:
		var d SessionForgottenData
		if err := json.Unmarshal(event.Data, &d); err != nil {
			return nil, err
		}
		return []Patch{{Sessions, d.SessionID, nil}}, nil
	}
	return nil, fmt.Errorf("no projection for %s", event.Type)
}

func (m *Model) replaceTerminals(next map[string]TerminalView) []Patch {
	m.mu.RLock()
	defer m.mu.RUnlock()
	var patches []Patch
	for address := range m.collections[Terminals] {
		if _, ok := next[address]; !ok {
			patches = append(patches, Patch{Terminals, address, nil})
		}
	}
	for address, view := range next {
		value, _ := json.Marshal(view)
		if string(m.collections[Terminals][address]) != string(value) {
			patches = append(patches, Patch{Terminals, address, value})
		}
	}
	return patches
}
