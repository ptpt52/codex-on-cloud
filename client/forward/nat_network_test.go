package main

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/pion/webrtc/v4"
)

// Invoked only by test:rtc:nat inside a private LAN behind kernel SNAT.
func TestNATPeerWorker(t *testing.T) {
	mode := os.Getenv("FORWARD_NAT_WORKER")
	if mode != "go" && mode != "go-late" {
		t.Skip("requires the isolated NAT network runner")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	var outputMu sync.Mutex
	output := json.NewEncoder(os.Stdout)
	write := func(value any) error {
		outputMu.Lock()
		defer outputMu.Unlock()
		return output.Encode(value)
	}
	manager := newDirectManager(ctx, strings.Repeat("t", 43), write, func() bool { return true }, func(string) {})
	defer manager.Close()
	go func() {
		input := json.NewDecoder(os.Stdin)
		for ctx.Err() == nil {
			var value directSignal
			if input.Decode(&value) != nil {
				return
			}
			manager.accept(value)
		}
	}()
	config := directSignal{Type: "rtc_config", Enabled: true, STUN: "stun:13.0.0.1:3478"}
	if mode == "go-late" {
		config.Trickle = 1
	}
	started := time.Now()
	timing := map[string]int64{}
	mark := func(name string) {
		if _, ok := timing[name]; !ok {
			timing[name] = time.Since(started).Milliseconds()
		}
	}
	observe := func() {
		manager.mu.Lock()
		p := manager.peer
		manager.mu.Unlock()
		if p == nil {
			return
		}
		switch p.pc.ICEConnectionState() {
		case webrtc.ICEConnectionStateConnected, webrtc.ICEConnectionStateCompleted:
			mark("ice")
		}
		if sctp := p.pc.SCTP(); sctp != nil {
			if transport := sctp.Transport(); transport != nil && transport.State() == webrtc.DTLSTransportStateConnected {
				mark("dtls")
			}
			if sctp.State() == webrtc.SCTPTransportStateConnected {
				mark("sctp")
			}
		}
	}
	manager.accept(config)
	var stream *directChannel
	for stream == nil && ctx.Err() == nil {
		observe()
		stream = manager.Open(ctx)
		if stream == nil {
			time.Sleep(20 * time.Millisecond)
		}
	}
	if stream == nil {
		t.Fatal("Go helper could not open an authenticated NAT data channel")
	}
	defer stream.Close()
	observe()
	stream.SetReadDeadline(time.Now().Add(5 * time.Second))
	stream.SetWriteDeadline(time.Now().Add(5 * time.Second))
	if err := stream.WriteMessage(websocket.TextMessage, []byte(`{"type":"open"}`)); err != nil {
		t.Fatal(err)
	}
	payload := bytes.Repeat([]byte{37}, 4096)
	for i := 0; i < 64; i++ {
		if err := stream.WriteMessage(websocket.BinaryMessage, payload); err != nil {
			t.Fatal(err)
		}
		kind, result, err := stream.ReadMessage()
		if err != nil || kind != websocket.BinaryMessage || !bytes.Equal(result, payload) {
			t.Fatal("NAT data round trip failed", err)
		}
		if i == 0 {
			mark("firstEcho")
		}
	}
	manager.mu.Lock()
	label := manager.lastStatus
	manager.mu.Unlock()
	if label != "directIPv4nat" {
		t.Fatalf("NAT path was not classified correctly: %s", label)
	}
	if err := write(map[string]any{"type": "done", "bytes": 262144, "timing": timing}); err != nil {
		t.Fatal(err)
	}
}
