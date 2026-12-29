package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	visibilityPublic  = "public"
	visibilityPrivate = "private"
	timeLayout        = "2006-01-02T15:04:05Z"
	maxBodyBytes      = 400000
	maxTitleRunes     = 120
	maxTags           = 12
	maxTagRunes       = 24
	summaryRunes      = 140
	maxSearchRunes    = 100
)

var (
	errConflict = errors.New("conflict")
	errNotFound = errors.New("not found")

	wikiPattern = regexp.MustCompile(`\[\[([^\[\]\n]+?)\]\]`)
	fenceCode   = regexp.MustCompile("(?s)```.*?```|~~~.*?~~~")
	mdImage     = regexp.MustCompile(`!\[([^\]]*)\]\([^)]*\)`)
	mdLink      = regexp.MustCompile(`\[([^\]]+)\]\([^)]*\)`)
	mdLineStart = regexp.MustCompile(`(?m)^[ \t]{0,3}(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|[0-9]+\.[ \t]+)`)
	htmlTag     = regexp.MustCompile(`<[^>]+>`)
	spaces      = regexp.MustCompile(`\s+`)
	mediaName   = regexp.MustCompile(`^[A-Za-z0-9_-]{16,32}\.(jpg|png|webp|gif|svg)$`)
)

type note struct {
	Notebook   string   `json:"notebook,omitempty"`
	ID         int64    `json:"id"`
	Title      string   `json:"title"`
	Summary    string   `json:"summary"`
	Body       string   `json:"body,omitempty"`
	Tags       []string `json:"tags"`
	Visibility string   `json:"visibility"`
	Shared     bool     `json:"shared,omitempty"`
	Pinned     bool     `json:"pinned"`
	CreatedAt  string   `json:"createdAt"`
	UpdatedAt  string   `json:"updatedAt"`
}

type linkRef struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
}

type noteDetail struct {
	note
	Backlinks []linkRef `json:"backlinks"`
}

type tagCount struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

type notePayload struct {
	Notebook   string   `json:"notebook,omitempty"`
	Title      string   `json:"title"`
	Body       string   `json:"body"`
	Tags       []string `json:"tags"`
	Visibility string   `json:"visibility"`
	Pinned     bool     `json:"pinned"`
}

type noteMove struct {
	ID        int64  `json:"id"`
	UpdatedAt string `json:"updatedAt"`
	Notebook  string `json:"notebook"`
}

type noteMeta struct {
	ID         int64
	Title      string
	Visibility string
}

func nowUTC() string { return time.Now().UTC().Format(timeLayout) }

func parseID(raw string) (int64, error) {
	id, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || id <= 0 {
		return 0, errors.New("invalid id")
	}
	return id, nil
}

func cleanTags(in []string) ([]string, error) {
	tags := make([]string, 0, len(in))
	seen := make(map[string]bool, len(in))
	for _, raw := range in {
		tag := strings.TrimSpace(strings.TrimLeft(strings.TrimSpace(raw), "#"))
		if tag == "" {
			continue
		}
		if utf8.RuneCountInString(tag) > maxTagRunes {
			return nil, fmt.Errorf("单个标签不能超过 %d 字", maxTagRunes)
		}
		if strings.ContainsFunc(tag, unicode.IsControl) {
			return nil, errors.New("标签不能包含换行或控制字符")
		}
		key := strings.ToLower(tag)
		if seen[key] {
			continue
		}
		seen[key] = true
		tags = append(tags, tag)
		if len(tags) > maxTags {
			return nil, fmt.Errorf("标签不能超过 %d 个", maxTags)
		}
	}
	return tags, nil
}

func cleanNotebook(raw string) (string, error) {
	path := strings.TrimSpace(raw)
	if path == "" {
		return "", nil
	}
	parts := strings.Split(path, "/")
	if len(parts) > 5 || utf8.RuneCountInString(path) > 120 || strings.ContainsFunc(path, unicode.IsControl) {
		return "", errors.New("笔记本路径过长或含控制字符")
	}
	for i, v := range parts {
		parts[i] = strings.TrimSpace(v)
		if parts[i] == "" || parts[i] == "." || parts[i] == ".." {
			return "", errors.New("笔记本名称无效")
		}
	}
	return strings.Join(parts, "/"), nil
}

func normalizeMoves(moves []noteMove) error {
	if len(moves) == 0 {
		return errors.New("请选择要移动的笔记")
	}
	seen := make(map[int64]bool, len(moves))
	for i, m := range moves {
		if m.ID <= 0 || seen[m.ID] {
			return errors.New("笔记编号无效或重复")
		}
		seen[m.ID] = true
		if strings.TrimSpace(m.UpdatedAt) == "" {
			return errors.New("缺少笔记版本")
		}
		path, err := cleanNotebook(m.Notebook)
		if err != nil {
			return err
		}
		if path == "" {
			return errors.New("请选择目标笔记本")
		}
		moves[i].Notebook = path
	}
	return nil
}

func (p notePayload) normalize() (note, error) {
	path, err := cleanNotebook(p.Notebook)
	if err != nil {
		return note{}, err
	}
	title := strings.TrimSpace(p.Title)
	if title == "" {
		return note{}, errors.New("请输入标题")
	}
	if utf8.RuneCountInString(title) > maxTitleRunes {
		return note{}, fmt.Errorf("标题不能超过 %d 字", maxTitleRunes)
	}
	if strings.ContainsFunc(title, unicode.IsControl) {
		return note{}, errors.New("标题不能包含换行或控制字符")
	}
	body := strings.ReplaceAll(p.Body, "\r\n", "\n")
	if len(body) > maxBodyBytes {
		return note{}, errors.New("正文过长")
	}
	tags, err := cleanTags(p.Tags)
	if err != nil {
		return note{}, err
	}
	visibility := strings.ToLower(strings.TrimSpace(p.Visibility))
	if visibility == "" {
		visibility = visibilityPrivate
	}
	if visibility != visibilityPublic && visibility != visibilityPrivate {
		return note{}, errors.New("可见性设置无效")
	}
	return note{
		Notebook:   path,
		Title:      title,
		Summary:    summarize(body),
		Body:       body,
		Tags:       tags,
		Visibility: visibility,
		Pinned:     p.Pinned,
	}, nil
}

// summarize produces a plain-text excerpt by removing common Markdown syntax.
func summarize(body string) string {
	text := fenceCode.ReplaceAllString(body, " ")
	text = mdImage.ReplaceAllString(text, "$1")
	text = transformWikiLinks(text, func(_, alias, _ string) string { return alias })
	text = mdLink.ReplaceAllString(text, "$1")
	text = mdLineStart.ReplaceAllString(text, "")
	text = htmlTag.ReplaceAllString(text, "")
	text = strings.NewReplacer("`", "", "*", "", "_", "", "~", "", "#", "", "|", " ").Replace(text)
	text = strings.TrimSpace(spaces.ReplaceAllString(text, " "))
	runes := []rune(text)
	if len(runes) > summaryRunes {
		return string(runes[:summaryRunes]) + "…"
	}
	return text
}

// transformWikiLinks rewrites [[target]] and [[target|alias]] outside fenced
// code blocks and inline code spans. fn receives the trimmed target, the display
// alias, and the original token; returning whole leaves the token untouched.
func transformWikiLinks(body string, fn func(target, alias, whole string) string) string {
	var out strings.Builder
	out.Grow(len(body))
	fence := ""
	for _, line := range strings.SplitAfter(body, "\n") {
		trimmed := strings.TrimLeft(line, " \t")
		if fence == "" {
			if strings.HasPrefix(trimmed, "```") || strings.HasPrefix(trimmed, "~~~") {
				fence = trimmed[:3]
				out.WriteString(line)
				continue
			}
			out.WriteString(transformInlineWiki(line, fn))
			continue
		}
		if strings.HasPrefix(trimmed, fence) {
			fence = ""
		}
		out.WriteString(line)
	}
	return out.String()
}

func transformInlineWiki(line string, fn func(target, alias, whole string) string) string {
	var out strings.Builder
	out.Grow(len(line))
	i := 0
	for i < len(line) {
		if line[i] == '`' {
			j := i
			for j < len(line) && line[j] == '`' {
				j++
			}
			run := line[i:j]
			if k := strings.Index(line[j:], run); k >= 0 {
				end := j + k + len(run)
				out.WriteString(line[i:end])
				i = end
				continue
			}
			out.WriteString(run)
			i = j
			continue
		}
		segEnd := len(line)
		if next := strings.IndexByte(line[i:], '`'); next >= 0 {
			segEnd = i + next
		}
		segment := line[i:segEnd]
		out.WriteString(wikiPattern.ReplaceAllStringFunc(segment, func(whole string) string {
			inner := whole[2 : len(whole)-2]
			target, alias := inner, inner
			if before, after, ok := strings.Cut(inner, "|"); ok {
				target, alias = before, after
			}
			target = strings.TrimSpace(target)
			alias = strings.TrimSpace(alias)
			if alias == "" {
				alias = target
			}
			return fn(target, alias, whole)
		}))
		i = segEnd
	}
	return out.String()
}

func processWikiLinks(body string, targets map[string]noteMeta, canSee func(noteMeta) bool) string {
	return transformWikiLinks(body, func(target, alias, whole string) string {
		meta, ok := targets[strings.ToLower(target)]
		if !ok || !canSee(meta) {
			return whole
		}
		label := strings.NewReplacer("[", "(", "]", ")").Replace(alias)
		return "[" + label + "](/notes/" + strconv.FormatInt(meta.ID, 10) + ")"
	})
}

func linkTargets(body string) []string {
	var targets []string
	transformWikiLinks(body, func(target, _, whole string) string {
		if target != "" {
			targets = append(targets, target)
		}
		return whole
	})
	return targets
}

func backlinks(target note, all []note, canSee func(note) bool) []linkRef {
	refs := make([]linkRef, 0)
	for _, candidate := range all {
		if candidate.ID == target.ID || !canSee(candidate) {
			continue
		}
		matched := slices.ContainsFunc(linkTargets(candidate.Body), func(value string) bool {
			return strings.EqualFold(value, target.Title)
		})
		if matched {
			refs = append(refs, linkRef{ID: candidate.ID, Title: candidate.Title})
		}
	}
	return refs
}

// sortNotes orders pinned notes first, then by the requested key. Notes loaded
// from any store pass through this function so ordering stays consistent.
func sortNotes(notes []note, key string) {
	slices.SortStableFunc(notes, func(a, b note) int {
		if a.Pinned != b.Pinned {
			if a.Pinned {
				return -1
			}
			return 1
		}
		cmp := 0
		switch key {
		case "created":
			cmp = strings.Compare(b.CreatedAt, a.CreatedAt)
		case "title":
			cmp = strings.Compare(strings.ToLower(a.Title), strings.ToLower(b.Title))
		default:
			cmp = strings.Compare(b.UpdatedAt, a.UpdatedAt)
		}
		if cmp != 0 {
			return cmp
		}
		if a.ID > b.ID {
			return -1
		}
		if a.ID < b.ID {
			return 1
		}
		return 0
	})
}

func noteMetaMap(all []note) map[string]noteMeta {
	targets := make(map[string]noteMeta, len(all))
	for _, n := range all {
		key := strings.ToLower(strings.TrimSpace(n.Title))
		if _, exists := targets[key]; !exists {
			targets[key] = noteMeta{ID: n.ID, Title: n.Title, Visibility: n.Visibility}
		}
	}
	return targets
}

type seedNote struct {
	Notebook   string   `json:"notebook,omitempty"`
	Title      string   `json:"title"`
	Body       string   `json:"body"`
	Tags       []string `json:"tags"`
	Visibility string   `json:"visibility"`
	Pinned     bool     `json:"pinned"`
	UpdatedAt  string   `json:"updatedAt"`
}

func loadSeed(fsys fs.FS) ([]note, error) {
	data, err := fs.ReadFile(fsys, "seed.json")
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}
	var raw []seedNote
	if err := json.Unmarshal(data, &raw); err != nil {
		return nil, fmt.Errorf("seed.json: %w", err)
	}
	notes := make([]note, 0, len(raw))
	for i, s := range raw {
		p := notePayload{Notebook: s.Notebook, Title: s.Title, Body: s.Body, Tags: s.Tags, Visibility: s.Visibility, Pinned: s.Pinned}
		n, err := p.normalize()
		if err != nil {
			return nil, fmt.Errorf("seed note %d: %w", i+1, err)
		}
		at := nowUTC()
		if s.UpdatedAt != "" {
			parsed, err := time.Parse(time.RFC3339, s.UpdatedAt)
			if err != nil {
				parsed, err = time.Parse(time.DateOnly, s.UpdatedAt)
			}
			if err != nil {
				return nil, fmt.Errorf("seed note %d date: %w", i+1, err)
			}
			at = parsed.UTC().Format(timeLayout)
		}
		n.CreatedAt, n.UpdatedAt = at, at
		notes = append(notes, n)
	}
	return notes, nil
}
