package ingress

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/gobwas/ws"
	"github.com/gobwas/ws/wsutil"
	gorilla "github.com/gorilla/websocket"
	"github.com/rs/zerolog"
)

func TestWorkbenchUnixDuplex(t *testing.T) {
	socket := filepath.Join(t.TempDir(), "ws.sock")
	ln, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	u := gorilla.Upgrader{}
	s := &http.Server{ReadHeaderTimeout: 3 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := u.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		conn.SetReadDeadline(time.Now().Add(3 * time.Second))
		conn.SetWriteDeadline(time.Now().Add(3 * time.Second))
		kind, msg, err := conn.ReadMessage()
		if err == nil {
			conn.WriteMessage(kind, append([]byte("echo-"), msg...))
		}
	})}
	go s.Serve(ln)
	defer s.Close()
	logger := zerolog.Nop()
	service := &unixSocketPath{path: socket, scheme: "http"}
	tr, err := newHTTPTransport(service, OriginRequestConfig{}, &logger)
	if err != nil {
		t.Fatal(err)
	}
	service.transport = tr
	defer tr.CloseIdleConnections()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req := httptest.NewRequest("GET", "/ws", nil).WithContext(ctx)
	req.Host = "node.example.test"
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "websocket")
	req.Header.Set("Origin", "https://node.example.test")
	req.Header.Set("Sec-WebSocket-Version", "13")
	req.Header.Set("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ==")
	res, err := service.RoundTrip(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusSwitchingProtocols {
		t.Fatalf("upgrade %d", res.StatusCode)
	}
	rw, ok := res.Body.(io.ReadWriter)
	if !ok {
		t.Fatal("not duplex")
	}
	if err = wsutil.WriteClientMessage(rw, ws.OpBinary, []byte("ok")); err != nil {
		t.Fatal(err)
	}
	reply, kind, err := wsutil.ReadServerData(rw)
	if err != nil || kind != ws.OpBinary || string(reply) != "echo-ok" {
		t.Fatal("echo failed", err)
	}
}
