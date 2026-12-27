package main

import (
	"encoding/json"
	"net/http"
	"testing"
)

func TestOwnerDeviceGrant(t *testing.T) {
	t.Setenv("STATE_DIRECTORY", t.TempDir())
	h := newTestServer(t)
	owner := localLogin(t, h)
	pair := map[string]string{"Origin": testOrigin}
	rec := doRequest(t, h, "POST", "/api/v1/pair", "", pair)
	if rec.Code == 200 {
		t.Fatal("anonymous pairing")
	}
	rec = doRequest(t, h, "POST", "/api/v1/pair", "", pair, owner)
	if rec.Code != 200 {
		t.Fatal(rec.Code)
	}
	code := rec.Body.String()
	const root = "/api/v1/device/"
	headers := map[string]string{"Origin": "https://shanhe.local", "Content-Type": "application/json"}
	send := func(method, path, body string, want int) {
		rec = doRequest(t, h, method, root+path, body, headers)
		if rec.Code != want {
			t.Fatalf("%s %s: %d, expected %d", method, path, rec.Code, want)
		}
	}
	send("GET", "snapshot", "", 401)
	send("POST", "exchange", code, 200)
	var grant struct{ Session string }
	if json.Unmarshal(rec.Body.Bytes(), &grant) != nil || grant.Session == "" {
		t.Fatal("missing device session")
	}
	headers["Authorization"] = "Bearer " + grant.Session
	send("POST", "exchange", code, 401)
	send("GET", "snapshot", "", 200)
	tag := rec.Header().Get("X-Notes-Revision")
	if tag == "" {
		t.Fatal("missing snapshot revision")
	}
	send("GET", "snapshot?revision="+tag, "", 204)
	if rec.Header().Get("Access-Control-Allow-Origin") != headers["Origin"] {
		t.Fatal("missing CORS header")
	}
	var profile struct{ Owner bool }
	if json.Unmarshal(doRequest(t, h, "GET", "/api/v1/me", "", headers).Body.Bytes(), &profile) != nil || profile.Owner {
		t.Fatal("device credentials granted a browser session")
	}
	headers["Origin"] = "https://untrusted.invalid"
	send("GET", "snapshot", "", 403)
	headers["Origin"] = "https://appassets.androidplatform.net"
	send(http.MethodOptions, "admin/notes/1", "", 204)
	send("GET", "snapshot", "", 200)
	send("POST", "logout", "", 204)
	send("GET", "snapshot", "", 401)
}
