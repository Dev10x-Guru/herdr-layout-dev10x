package main

import "encoding/json"

// Domain events.
const (
	PullRequestRefreshed   = "PullRequestRefreshed"
	RecapRead              = "RecapRead"
	TerminalChanged        = "TerminalChanged"
	TerminalRemoved        = "TerminalRemoved"
	TerminalsSynced        = "TerminalsSynced"
	HerdrConnectionChanged = "HerdrConnectionChanged"
	SessionChanged         = "SessionChanged"
	SessionForgotten       = "SessionForgotten"
)

// Commands.
const (
	WatchCommand              = "Watch"
	RefreshCommand            = "Refresh"
	RefreshPullRequestCommand = "RefreshPullRequest"
	RefreshRecapCommand       = "RefreshRecap"
)

type PullRequestKey struct {
	Cwd    string `json:"cwd"`
	Branch string `json:"branch"`
}

func (k PullRequestKey) String() string { return k.Cwd + "\n" + k.Branch }

// PR is null when the branch has none; the fetch time tells that from never asked.
type PullRequestRefreshedData struct {
	Cwd       string          `json:"cwd"`
	Branch    string          `json:"branch"`
	PR        json.RawMessage `json:"pr"`
	FetchedAt int64           `json:"fetchedAt"`
}

type RecapReadData struct {
	Path  string `json:"path"`
	Recap Recap  `json:"recap"`
}

type TerminalChangedData struct {
	Terminal TerminalView `json:"terminal"`
}

type TerminalRemovedData struct {
	Address string `json:"address"`
}

type TerminalsSyncedData struct {
	Terminals map[string]TerminalView `json:"terminals"`
}

type HerdrConnectionChangedData struct {
	Online bool `json:"online"`
}

// A session started, was suspended or resumed, moved terminal or ended.
type SessionChangedData struct {
	Session SessionView `json:"session"`
}

// An ended session dropped out of the history.
type SessionForgottenData struct {
	SessionID string `json:"sessionId"`
}

// Watch tells the daemon what a client shows. Items not sent again for a while are
// dropped, so several windows can each send their own list.
type Watch struct {
	PullRequests []PullRequestKey  `json:"pullRequests"`
	Transcripts  []TranscriptWatch `json:"transcripts"`
}

type TranscriptWatch struct {
	Path string `json:"path"`
	Cwd  string `json:"cwd"`
}

type Refresh struct{}

type RefreshPullRequest struct {
	PullRequestKey
	Force bool `json:"force"`
}

type RefreshRecap struct {
	Path string `json:"path"`
}
