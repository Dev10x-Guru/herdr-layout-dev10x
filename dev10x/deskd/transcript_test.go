package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const (
	createTask   = `{"type":"assistant","gitBranch":"me/GH-1/x","message":{"content":[{"type":"tool_use","id":"u1","name":"TaskCreate","input":{"subject":"Write the parser"}}]}}`
	taskCreated1 = `{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"u1","content":"Task #1 created successfully"}]}}`
	startTask    = `{"type":"assistant","message":{"content":[{"type":"tool_use","id":"u2","name":"TaskUpdate","input":{"taskId":"1","status":"in_progress"}}]}}`
	startResult  = `{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"u2","content":"ok"}]}}`
	said         = `{"type":"assistant","message":{"content":[{"type":"text","text":"First paragraph.\n\nThe parser   reads\nonly new lines."}]}}`
	asks         = `{"type":"assistant","message":{"content":[{"type":"tool_use","id":"u3","name":"AskUserQuestion","input":{"questions":[{"question":"Ship it?"}]}}]}}`
	pushesBranch = `{"type":"assistant","message":{"content":[{"type":"tool_use","id":"u4","name":"Bash","input":{"command":"git push origin HEAD"}}]}}`
	sidechain    = `{"type":"assistant","isSidechain":true,"message":{"content":[{"type":"text","text":"not mine"}]}}`
)

func writeLines(t *testing.T, path string, lines ...string) {
	t.Helper()
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	for _, line := range lines {
		if _, err := f.WriteString(line + "\n"); err != nil {
			t.Fatal(err)
		}
	}
}

func readRecap(t *testing.T, tr *Transcript) (Recap, bool) {
	t.Helper()
	pushed, _, err := tr.Read()
	if err != nil {
		t.Fatal(err)
	}
	return tr.Recap(), pushed
}

func TestTranscriptRecapsTasksAndLastParagraph(t *testing.T) {
	path := filepath.Join(t.TempDir(), "s.jsonl")
	writeLines(t, path, createTask, taskCreated1, startTask, startResult, said, sidechain)

	recap, _ := readRecap(t, NewTranscript(path))

	if recap.Total != 1 || recap.Done != 0 || recap.Current != "Write the parser" {
		t.Fatalf("tasks: got %+v", recap)
	}
	if recap.Said != "The parser reads only new lines." {
		t.Fatalf("said: got %q", recap.Said)
	}
	if recap.Branch != "me/GH-1/x" {
		t.Fatalf("branch: got %q", recap.Branch)
	}
}

func TestTranscriptReadsOnlyAppendedLines(t *testing.T) {
	path := filepath.Join(t.TempDir(), "s.jsonl")
	writeLines(t, path, createTask, taskCreated1)
	tr := NewTranscript(path)
	readRecap(t, tr)

	writeLines(t, path, asks)
	recap, _ := readRecap(t, tr)

	if recap.Question == nil || *recap.Question != "Ship it?" || recap.Waiting.Name != "AskUserQuestion" {
		t.Fatalf("question: got %+v", recap)
	}
	if recap.Total != 1 {
		t.Fatalf("earlier task lost after an incremental read: %+v", recap)
	}
}

func TestTranscriptLeavesAHalfWrittenLineForLater(t *testing.T) {
	path := filepath.Join(t.TempDir(), "s.jsonl")
	writeLines(t, path, createTask)
	f, _ := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o600)
	_, _ = f.WriteString(taskCreated1[:20])
	f.Close()
	tr := NewTranscript(path)
	readRecap(t, tr)

	f, _ = os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o600)
	_, _ = f.WriteString(taskCreated1[20:] + "\n")
	f.Close()
	recap, _ := readRecap(t, tr)

	if recap.Total != 1 {
		t.Fatalf("the completed line was not read: %+v", recap)
	}
}

func TestTranscriptAnswerClearsTheWait(t *testing.T) {
	path := filepath.Join(t.TempDir(), "s.jsonl")
	writeLines(t, path, asks, `{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"u3","content":"yes"}]}}`)

	recap, _ := readRecap(t, NewTranscript(path))

	if recap.Waiting != nil || recap.Question != nil {
		t.Fatalf("still waiting: %+v", recap)
	}
}

func TestTranscriptReportsAPush(t *testing.T) {
	path := filepath.Join(t.TempDir(), "s.jsonl")
	writeLines(t, path, pushesBranch)

	_, pushed := readRecap(t, NewTranscript(path))

	if !pushed {
		t.Fatal("git push not noticed")
	}
}

func TestTranscriptStartsOverWhenTheFileShrinks(t *testing.T) {
	path := filepath.Join(t.TempDir(), "s.jsonl")
	writeLines(t, path, createTask, taskCreated1, said)
	tr := NewTranscript(path)
	readRecap(t, tr)

	if err := os.WriteFile(path, []byte(asks+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	recap, _ := readRecap(t, tr)

	if recap.Total != 0 || recap.Question == nil {
		t.Fatalf("old state kept after the file was replaced: %+v", recap)
	}
}

func TestLastParagraphIsCut(t *testing.T) {
	got := lastParagraph(strings.Repeat("x", 500))

	if len([]rune(got)) != saidChars+1 || !strings.HasSuffix(got, "…") {
		t.Fatalf("got %d runes: %q", len([]rune(got)), got)
	}
}
