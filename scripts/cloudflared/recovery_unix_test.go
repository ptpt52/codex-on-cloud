package ingress

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/rs/zerolog"
)

func TestWorkbenchUnixWebsocket(t *testing.T) {
	const host = "node.example.test"
	const origin = "https://gateway.example.test"
	socket := filepath.Join(t.TempDir(), "test.sock")
	ln, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != host || r.Header.Get("Origin") != origin || r.Header.Get("Upgrade") != "websocket" || r.URL.RequestURI() != "/session/connect?node=test" {
			w.WriteHeader(400)
			return
		}
		w.WriteHeader(401)
	})
	server := &http.Server{Handler: h, ReadHeaderTimeout: time.Second}
	go server.Serve(ln)
	defer server.Close()
	logger := zerolog.Nop()
	unix := &unixSocketPath{path: socket, scheme: "http"}
	tr, err := newHTTPTransport(unix, OriginRequestConfig{}, &logger)
	if err != nil {
		t.Fatal(err)
	}
	unix.transport = tr
	defer tr.CloseIdleConnections()
	for _, tc := range []struct {
		name, host, urlHost, upgrade string
		valid                        bool
	}{
		{"missingURLHost", host, "", "websocket", true},
		{"preserveURLHost", host, "existing.example.test", "websocket", true},
		{"noAuthority", "", "", "websocket", false},
		{"notUpgrade", host, "", "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			r := httptest.NewRequest("GET", "/session/connect?node=test", nil).WithContext(ctx)
			r.Host = tc.host
			r.URL.Host = tc.urlHost
			r.Header.Set("Origin", origin)
			r.Header.Set("Connection", "Upgrade")
			r.Header.Set("Upgrade", tc.upgrade)
			resp, err := unix.RoundTrip(r)
			if resp != nil {
				defer resp.Body.Close()
			}
			if !tc.valid {
				if err == nil {
					t.Fatal("unexpected forwarding")
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if resp.StatusCode != 401 || r.Host != tc.host || (tc.urlHost != "" && r.URL.Host != tc.urlHost) {
				t.Fatal("unexpected status or authority change")
			}
		})
	}
}
