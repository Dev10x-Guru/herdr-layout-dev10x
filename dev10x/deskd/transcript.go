package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

const (
	// Transcripts reach several MB, mostly attachments and API logs. The first read looks
	// at the tail only; after that only what was appended is read.
	firstReadBytes = 6_000_000
	saidChars      = 220
	messageChars   = 600
)

var (
	taskCreated = regexp.MustCompile(`Task #(\d+) created`)
	blankLine   = regexp.MustCompile(`\n\s*\n`)
	spaces      = regexp.MustCompile(`\s+`)
	// Commands after which the branch's PR has likely changed.
	pushes = regexp.MustCompile(`\bgit push\b|\bgh pr (create|merge|ready|edit)\b`)
)

// Recap is what the board shows of a session: tasks done of all, the task in progress, the
// agent's last paragraph and the question it waits on.
type Recap struct {
	Done     int      `json:"done"`
	Total    int      `json:"total"`
	Current  string   `json:"current"`
	Said     string   `json:"said"`
	Question *string  `json:"question"`
	Waiting  *Waiting `json:"waiting"`
	Branch   string   `json:"branch"`
	Size     int64    `json:"size"`
	ReadAt   int64    `json:"readAt"`
}

type Waiting struct {
	Name   string `json:"name"`
	Target string `json:"target"`
}

type task struct {
	id, subject, status string
}

type toolUse struct {
	id, name string
	input    json.RawMessage
}

// Transcript reads one Claude Code transcript a piece at a time and keeps what the recap
// needs, so a session that wrote one line costs one line to read.
type Transcript struct {
	path          string
	offset        int64
	tasks         map[string]*task
	created       map[string]string
	todos         []task
	pending       []toolUse
	lastAssistant string
	branch        string
}

func NewTranscript(path string) *Transcript {
	return &Transcript{path: path, tasks: map[string]*task{}, created: map[string]string{}}
}

// Read takes in what was appended since the last read. It reports whether the session ran
// a command that changes its PR.
func (t *Transcript) Read() (pushed bool, size int64, err error) {
	f, err := os.Open(t.path)
	if err != nil {
		return false, 0, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return false, 0, err
	}
	size = info.Size()
	if size < t.offset {
		*t = *NewTranscript(t.path)
	}
	start := t.offset
	skipPartial := false
	if start == 0 && size > firstReadBytes {
		start = size - firstReadBytes
		skipPartial = true
	}
	if _, err := f.Seek(start, io.SeekStart); err != nil {
		return false, size, err
	}
	reader := bufio.NewReaderSize(f, 1<<20)
	consumed := start
	for {
		line, err := reader.ReadBytes('\n')
		if err == io.EOF {
			// A line still being written is read again, whole, next time.
			break
		}
		if err != nil {
			return pushed, size, err
		}
		consumed += int64(len(line))
		if skipPartial {
			skipPartial = false
			continue
		}
		if t.feed(line) {
			pushed = true
		}
	}
	t.offset = consumed
	return pushed, size, nil
}

type record struct {
	Type        string `json:"type"`
	GitBranch   string `json:"gitBranch"`
	IsSidechain bool   `json:"isSidechain"`
	IsMeta      bool   `json:"isMeta"`
	Message     struct {
		Content json.RawMessage `json:"content"`
	} `json:"message"`
}

type block struct {
	Type      string          `json:"type"`
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	Input     json.RawMessage `json:"input"`
	Text      string          `json:"text"`
	ToolUseID string          `json:"tool_use_id"`
	Content   json.RawMessage `json:"content"`
}

func (t *Transcript) feed(line []byte) bool {
	if !bytes.Contains(line, []byte(`"type":"user"`)) && !bytes.Contains(line, []byte(`"type":"assistant"`)) {
		return false
	}
	var r record
	if json.Unmarshal(line, &r) != nil {
		return false
	}
	if r.GitBranch != "" {
		t.branch = r.GitBranch
	}
	if r.IsSidechain || r.IsMeta {
		return false
	}
	var blocks []block
	if json.Unmarshal(r.Message.Content, &blocks) != nil {
		return false
	}
	pushed := false
	for _, b := range blocks {
		switch {
		case r.Type == "assistant" && b.Type == "tool_use":
			t.pending = append(t.pending, toolUse{b.ID, b.Name, b.Input})
			if t.useTool(b) {
				pushed = true
			}
		case r.Type == "assistant" && b.Type == "text" && strings.TrimSpace(b.Text) != "":
			t.lastAssistant = b.Text
		case r.Type == "user" && b.Type == "tool_result":
			// Everything asked before this answer is settled: only later calls can still wait.
			t.pending = nil
			if subject, ok := t.created[b.ToolUseID]; ok {
				if m := taskCreated.FindStringSubmatch(textOf(b.Content)); m != nil {
					t.setTask(m[1], subject, "")
				}
			}
		}
	}
	return pushed
}

func (t *Transcript) useTool(b block) bool {
	var input struct {
		TaskID  any    `json:"taskId"`
		Status  string `json:"status"`
		Subject string `json:"subject"`
		Todos   []struct {
			Content string `json:"content"`
			Status  string `json:"status"`
		} `json:"todos"`
		Command string `json:"command"`
	}
	_ = json.Unmarshal(b.Input, &input)
	switch b.Name {
	case "TaskUpdate":
		if input.TaskID == nil {
			return false
		}
		id := fmt.Sprint(input.TaskID)
		if input.Status == "deleted" {
			delete(t.tasks, id)
		} else {
			t.setTask(id, input.Subject, input.Status)
		}
	case "TaskCreate":
		t.created[b.ID] = input.Subject
	case "TodoWrite":
		t.todos = t.todos[:0]
		for i, todo := range input.Todos {
			t.todos = append(t.todos, task{strconv.Itoa(i + 1), todo.Content, todo.Status})
		}
	case "Bash":
		return pushes.MatchString(input.Command)
	default:
		return strings.Contains(b.Name, "push_safe") || strings.Contains(b.Name, "create_pr") || strings.Contains(b.Name, "merge_pr")
	}
	return false
}

func (t *Transcript) setTask(id, subject, status string) {
	existing, ok := t.tasks[id]
	if !ok {
		existing = &task{id: id, subject: "Task #" + id, status: "pending"}
		t.tasks[id] = existing
	}
	if subject != "" {
		existing.subject = subject
	}
	if status != "" {
		existing.status = status
	}
}

func textOf(content json.RawMessage) string {
	var s string
	if json.Unmarshal(content, &s) == nil {
		return s
	}
	var blocks []block
	_ = json.Unmarshal(content, &blocks)
	var parts []string
	for _, b := range blocks {
		if b.Type == "text" {
			parts = append(parts, b.Text)
		}
	}
	return strings.Join(parts, "\n")
}

func (t *Transcript) Recap() Recap {
	tasks := make([]task, 0, len(t.tasks))
	for _, tk := range t.tasks {
		tasks = append(tasks, *tk)
	}
	sort.Slice(tasks, func(i, j int) bool {
		a, _ := strconv.Atoi(tasks[i].id)
		b, _ := strconv.Atoi(tasks[j].id)
		return a < b
	})
	if len(tasks) == 0 {
		tasks = t.todos
	}
	r := Recap{Total: len(tasks), Said: lastParagraph(t.lastAssistant), Branch: t.branch}
	for _, tk := range tasks {
		if tk.status == "completed" {
			r.Done++
		}
		if tk.status == "in_progress" && r.Current == "" {
			r.Current = tk.subject
		}
	}
	if len(t.pending) > 0 {
		use := t.pending[0]
		r.Waiting = &Waiting{Name: use.name, Target: targetOf(use.input)}
		if use.name == "AskUserQuestion" {
			var input struct {
				Questions []struct {
					Question string `json:"question"`
				} `json:"questions"`
			}
			if json.Unmarshal(use.input, &input) == nil && len(input.Questions) > 0 {
				r.Question = &input.Questions[0].Question
			}
		}
	}
	return r
}

func lastParagraph(text string) string {
	text = strings.TrimSpace(text)
	if runes := []rune(text); len(runes) > messageChars {
		text = string(runes[:messageChars]) + "…"
	}
	said := ""
	for _, p := range blankLine.Split(text, -1) {
		if p = strings.TrimSpace(spaces.ReplaceAllString(p, " ")); p != "" {
			said = p
		}
	}
	if runes := []rune(said); len(runes) > saidChars {
		said = strings.TrimRight(string(runes[:saidChars]), " ") + "…"
	}
	return said
}

func targetOf(input json.RawMessage) string {
	var fields map[string]any
	if json.Unmarshal(input, &fields) != nil {
		return ""
	}
	for _, key := range []string{"command", "file_path", "notebook_path", "pattern", "url", "query", "skill", "subject", "description", "prompt"} {
		if s, ok := fields[key].(string); ok && s != "" {
			line, _, _ := strings.Cut(s, "\n")
			if home, err := os.UserHomeDir(); err == nil && strings.HasPrefix(line, home+"/") {
				line = "~" + line[len(home):]
			}
			return line
		}
	}
	return ""
}
