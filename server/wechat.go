package main

import (
	"io"
	"net/http"
	"net/url"
	"time"
)

var wechatClient = &http.Client{
	Timeout:       15 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func validWechatImage(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || len(raw) > 4096 || u.Scheme != "https" || u.User != nil || u.Path == "" {
		return false
	}
	switch u.Host {
	case "mmecoa.qpic.cn", "mmbiz.qpic.cn", "mmbiz.qlogo.cn", "wx.qlogo.cn", "thirdwx.qlogo.cn":
		return true
	}
	return false
}

func (s *server) wechatImage(w http.ResponseWriter, r *http.Request) {
	if !s.requireOwner(w, r) {
		return
	}
	raw := r.URL.Query().Get("url")
	if !validWechatImage(raw) {
		fail(w, 400, "不支持的图片地址")
		return
	}
	req, err := http.NewRequestWithContext(r.Context(), "GET", raw, nil)
	if err != nil {
		fail(w, 400, "图片地址无效")
		return
	}
	resp, err := wechatClient.Do(req)
	if err != nil {
		fail(w, 502, "图片下载失败")
		return
	}
	defer resp.Body.Close()
	const limit = 20 << 20
	if resp.StatusCode != 200 || resp.ContentLength > limit {
		fail(w, 502, "图片下载失败或过大")
		return
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(data) > limit {
		fail(w, 502, "图片下载失败或过大")
		return
	}
	ext, err := imageExtension(data)
	if err != nil || ext == "svg" {
		fail(w, 422, "无法识别图片")
		return
	}
	w.Header().Set("Content-Type", mediaMime[ext])
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Write(data)
}
