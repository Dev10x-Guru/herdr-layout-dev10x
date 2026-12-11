package main

import (
	"context"
	"encoding/json"
	"path/filepath"
	"testing"
)

func TestHandleDecodesTheCommand(t *testing.T) {
	bus := NewBus(0)
	var got RefreshRecap
	Handle(bus, RefreshRecapCommand, func(_ context.Context, c RefreshRecap) error {
		got = c
		return nil
	})

	err := bus.SendRaw(context.Background(), RefreshRecapCommand, json.RawMessage(`{"path":"/x.jsonl"}`))

	if err != nil || got.Path != "/x.jsonl" {
		t.Fatalf("got %+v, %v", got, err)
	}
}

func TestUnknownCommandFails(t *testing.T) {
	if err := NewBus(0).Send(context.Background(), "Nope", nil); err == nil {
		t.Fatal("no error for a command nobody handles")
	}
}

func TestPublishNumbersEventsAfterTheStoredOnes(t *testing.T) {
	bus := NewBus(41)
	var seen []string
	bus.On(RecapRead, func(e Event) error { seen = append(seen, "typed"); return nil })
	bus.On("*", func(e Event) error { seen = append(seen, "all"); return nil })

	event := bus.Publish(RecapRead, RecapReadData{Path: "/x"})

	if event.Seq != 42 || len(seen) != 2 || seen[0] != "typed" {
		t.Fatalf("seq %d, listeners %v", event.Seq, seen)
	}
}

func TestTerminalsSyncedRemovesTerminalsThatAreGone(t *testing.T) {
	model := NewModel()
	bus := NewBus(0)
	bus.On("*", func(e Event) error { _, err := model.Apply(e); return err })
	bus.Publish(TerminalChanged, TerminalChangedData{Terminal: TerminalView{Address: "t1"}})

	bus.Publish(TerminalsSynced, TerminalsSyncedData{Terminals: map[string]TerminalView{"t2": {Address: "t2"}}})

	if _, ok := model.Get(Terminals, "t1"); ok {
		t.Fatal("t1 still in the model")
	}
	if _, ok := model.Get(Terminals, "t2"); !ok {
		t.Fatal("t2 missing")
	}
}

func TestStoreKeepsDurableViewsOnly(t *testing.T) {
	store, err := OpenStore(filepath.Join(t.TempDir(), "desk.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	event := Event{Seq: 7, Type: RecapRead, At: 1, Data: json.RawMessage(`{}`)}
	patches := []Patch{
		{Recaps, "/x.jsonl", json.RawMessage(`{"done":1}`)},
		{Terminals, "t1", json.RawMessage(`{"address":"t1"}`)},
	}

	if err := store.Record(event, patches); err != nil {
		t.Fatal(err)
	}
	views, _ := store.Views()
	seq, _ := store.LastSeq()

	if len(views) != 1 || views[0].Key != "/x.jsonl" || seq != 7 {
		t.Fatalf("views %+v, seq %d", views, seq)
	}
}
