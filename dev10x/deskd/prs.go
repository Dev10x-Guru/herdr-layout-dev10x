package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"regexp"
	"strings"
	"sync"
	"time"
)

const (
	prTTL   = 30 * time.Second
	prFloor = 5 * time.Second
	// Two at a time: gh is a network call, and a dozen branches at once only queue at GitHub.
	prWorkers = 2
	ghTimeout = 30 * time.Second
	prFields  = "number,title,state,url,headRefOid,statusCheckRollup,reviewDecision,mergeable"
)

var (
	repoOfURL     = regexp.MustCompile(`github\.com/([^/]+/[^/]+)/pull/`)
	previewPrefix = regexp.MustCompile(`(?i)^preview\s*[–-]\s*`)
	isPreview     = regexp.MustCompile(`(?i)^preview`)
)

type Preview struct {
	Name string `json:"name"`
	URL  string `json:"url"`
}

// PullRequestRefresher keeps the PR of every watched branch fresh: at most every prTTL on its
// own, sooner when herdr or a transcript says the session just pushed.
type PullRequestRefresher struct {
	bus   *Bus
	model *Model
	watch *Watchlist
	gh    string
	queue chan PullRequestKey

	mu        sync.Mutex
	queued    map[string]bool
	attempted map[string]time.Time
	previews  map[string][]Preview
}

func NewPullRequestRefresher(bus *Bus, model *Model, watch *Watchlist, gh string) *PullRequestRefresher {
	return &PullRequestRefresher{
		bus: bus, model: model, watch: watch, gh: gh,
		queue:     make(chan PullRequestKey, 256),
		queued:    map[string]bool{},
		attempted: map[string]time.Time{},
		previews:  map[string][]Preview{},
	}
}

func (s *PullRequestRefresher) Run(ctx context.Context) {
	for range prWorkers {
		go s.work(ctx)
	}
	tick := time.NewTicker(5 * time.Second)
	defer tick.Stop()
	for {
		s.RequestWatched(false)
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

func (s *PullRequestRefresher) RequestWatched(force bool) {
	for _, k := range s.watch.PullRequests() {
		s.Request(k, force)
	}
}

// RequestFolder refreshes the PRs of a folder now: its session finished a turn or pushed.
func (s *PullRequestRefresher) RequestFolder(cwd string) {
	for _, k := range s.watch.PullRequests() {
		if k.Cwd == cwd {
			s.Request(k, true)
		}
	}
}

func (s *PullRequestRefresher) Request(k PullRequestKey, force bool) {
	if s.gh == "" || k.Cwd == "" || k.Branch == "" {
		return
	}
	key := k.String()
	gap := prTTL
	if force {
		gap = prFloor
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.queued[key] || time.Since(s.lastFetch(key)) < gap {
		return
	}
	s.queued[key] = true
	select {
	case s.queue <- k:
	default:
		delete(s.queued, key)
	}
}

// lastFetch counts the stored fetch too, so a restarted daemon does not refetch at once
// what it fetched seconds before.
func (s *PullRequestRefresher) lastFetch(key string) time.Time {
	last := s.attempted[key]
	if raw, ok := s.model.Get(PullRequests, key); ok {
		var v struct {
			FetchedAt int64 `json:"fetchedAt"`
		}
		if json.Unmarshal(raw, &v) == nil && time.UnixMilli(v.FetchedAt).After(last) {
			last = time.UnixMilli(v.FetchedAt)
		}
	}
	return last
}

func (s *PullRequestRefresher) work(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case k := <-s.queue:
			s.fetch(ctx, k)
			s.mu.Lock()
			delete(s.queued, k.String())
			s.attempted[k.String()] = time.Now()
			s.mu.Unlock()
		}
	}
}

func (s *PullRequestRefresher) fetch(ctx context.Context, k PullRequestKey) {
	r, err := run(ctx, ghTimeout, k.Cwd, s.gh, "pr", "view", k.Branch, "--json", prFields)
	var pr json.RawMessage
	switch {
	case err == nil:
		pr, err = s.withPreviews(ctx, r.stdout)
		if err != nil {
			slog.Warn("pull request not readable", "cwd", k.Cwd, "branch", k.Branch, "err", err)
			return
		}
	case strings.Contains(r.stderr, "no pull requests found"):
		pr = json.RawMessage("null")
	default:
		// A failed call is not news: keep showing the last PR rather than none.
		slog.Warn("pull request not refreshed", "cwd", k.Cwd, "branch", k.Branch, "err", err, "stderr", r.stderr)
		return
	}
	if s.unchanged(k.String(), pr) {
		return
	}
	s.bus.Publish(PullRequestRefreshed, PullRequestRefreshedData{
		Cwd: k.Cwd, Branch: k.Branch, PR: pr, FetchedAt: time.Now().UnixMilli(),
	})
}

func (s *PullRequestRefresher) unchanged(key string, pr json.RawMessage) bool {
	raw, ok := s.model.Get(PullRequests, key)
	if !ok {
		return false
	}
	var v struct {
		PR json.RawMessage `json:"pr"`
	}
	return json.Unmarshal(raw, &v) == nil && string(v.PR) == string(pr)
}

func (s *PullRequestRefresher) withPreviews(ctx context.Context, out []byte) (json.RawMessage, error) {
	var pr map[string]any
	if err := json.Unmarshal(out, &pr); err != nil {
		return nil, fmt.Errorf("gh pr view printed no JSON: %w", err)
	}
	url, _ := pr["url"].(string)
	sha, _ := pr["headRefOid"].(string)
	pr["previews"] = s.previewsOf(ctx, url, sha)
	return json.Marshal(pr)
}

// Preview sites of the PR's head commit. Vercel's checks link to its dashboard, so the site
// comes from the GitHub deployment's environment_url. A commit whose deployments all
// finished keeps its previews; it will not deploy again.
func (s *PullRequestRefresher) previewsOf(ctx context.Context, url, sha string) []Preview {
	match := repoOfURL.FindStringSubmatch(url)
	if match == nil || sha == "" {
		return []Preview{}
	}
	s.mu.Lock()
	hit, ok := s.previews[sha]
	s.mu.Unlock()
	if ok {
		return hit
	}
	var deployments []struct {
		ID          int64  `json:"id"`
		Environment string `json:"environment"`
	}
	if !s.ghAPI(ctx, fmt.Sprintf("repos/%s/deployments?sha=%s", match[1], sha), &deployments) {
		return []Preview{}
	}
	out := []Preview{}
	for _, d := range deployments {
		if !isPreview.MatchString(d.Environment) {
			continue
		}
		var statuses []struct {
			State          string `json:"state"`
			EnvironmentURL string `json:"environment_url"`
		}
		path := fmt.Sprintf("repos/%s/deployments/%d/statuses?per_page=1", match[1], d.ID)
		if !s.ghAPI(ctx, path, &statuses) || len(statuses) == 0 {
			continue
		}
		if statuses[0].State == "success" && statuses[0].EnvironmentURL != "" {
			name := previewPrefix.ReplaceAllString(d.Environment, "")
			if name == "" {
				name = "preview"
			}
			out = append(out, Preview{Name: name, URL: statuses[0].EnvironmentURL})
		}
	}
	if len(out) > 0 && len(out) == len(deployments) {
		s.mu.Lock()
		s.previews[sha] = out
		s.mu.Unlock()
	}
	return out
}

func (s *PullRequestRefresher) ghAPI(ctx context.Context, path string, into any) bool {
	r, err := run(ctx, ghTimeout, "", s.gh, "api", path)
	if err != nil {
		slog.Warn("gh api failed", "path", path, "err", err, "stderr", r.stderr)
		return false
	}
	return json.Unmarshal(r.stdout, into) == nil
}
