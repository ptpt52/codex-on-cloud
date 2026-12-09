package main

import (
	"encoding/hex"
	"encoding/json"
	"net"
	"os"
	"testing"
)

func TestSharedForwardProtocolVectors(t *testing.T) {
	data, err := os.ReadFile("testdata/protocol-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var vectors struct {
		Flow      struct{ Limit, Reserve, SmallRecord, Waiters int }
		Addresses []struct {
			IP               string
			Remote, Explicit bool
		}
		Mux []struct {
			Op            byte
			ID            uint32
			Payload, Wire string
		}
	}
	if err := json.Unmarshal(data, &vectors); err != nil {
		t.Fatal(err)
	}
	if f := vectors.Flow; f.Limit != directPeerBytes || f.Reserve != directReservedBytes || f.SmallRecord != directSmallRecord || f.Waiters != directWaiters {
		t.Fatalf("forwarding budget differs from shared vectors: %+v", f)
	}
	for _, v := range vectors.Addresses {
		ip := net.ParseIP(v.IP)
		if directIP(ip, true) != v.Remote || hintedDirectIP(ip, true, []string{v.IP}) != v.Explicit {
			t.Errorf("candidate policy differs for %s", v.IP)
		}
	}
	for _, v := range vectors.Mux {
		if actual := hex.EncodeToString(encodeRelayFrame(v.Op, v.ID, []byte(v.Payload))); actual != v.Wire {
			t.Errorf("mux frame %d/%d: got %s, want %s", v.Op, v.ID, actual, v.Wire)
		}
	}
}
