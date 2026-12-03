package main

import (
	"context"
	"net"
	"strconv"
	"time"

	"github.com/pion/ice/v4"
	"github.com/pion/logging"
	"github.com/pion/stun/v4"
)

// Each authenticated helper peer owns its sockets. Keep the LAN addresses
// available while discovering the public endpoint on the very same ICE socket.
type directUDPEndpoints struct {
	mux       *ice.MultiUDPMuxDefault
	byAddress map[string]*ice.UniversalUDPMuxDefault
	cancel    context.CancelFunc
	mapped    <-chan []string
}

func openDirectUDPEndpoints(ctx context.Context, config directSignal, logger logging.LeveledLogger) *directUDPEndpoints {
	server, err := stun.ParseURI(config.STUN)
	if err != nil || server.Scheme != stun.SchemeTypeSTUN || server.Proto != stun.ProtoTypeUDP {
		return nil
	}
	rows, err := net.InterfaceAddrs()
	if err != nil {
		return nil
	}
	byAddress := make(map[string]*ice.UniversalUDPMuxDefault)
	var muxes []ice.UDPMux
	for _, row := range rows {
		subnet, ok := row.(*net.IPNet)
		if !ok || !directLocalIP(subnet.IP, config.IPv6) && !hintedDirectIP(subnet.IP, config.IPv6, config.hintAddresses(false)) {
			continue
		}
		if byAddress[subnet.IP.String()] != nil {
			continue
		}
		var socket *net.UDPConn
		if len(muxes) < 8 {
			family := "udp4"
			if subnet.IP.To4() == nil {
				family = "udp6"
			}
			for port := 40048; port <= 40111; port++ {
				socket, err = net.ListenUDP(family, &net.UDPAddr{IP: subnet.IP, Port: port})
				if err == nil {
					break
				}
			}
		}
		if socket == nil {
			// Leave enumeration and binding to the ordinary ICE gatherer if
			// this set cannot be represented in full within the socket budget.
			for _, mux := range muxes {
				_ = mux.Close()
			}
			return nil
		}
		mux := ice.NewUniversalUDPMuxDefault(ice.UniversalUDPMuxParams{UDPConn: socket, Logger: logger})
		muxes = append(muxes, mux)
		byAddress[subnet.IP.String()] = mux
	}
	if len(muxes) == 0 {
		return nil
	}
	discovery, cancel := context.WithTimeout(ctx, 5*time.Second)
	result := make(chan []string, 1)
	e := &directUDPEndpoints{mux: ice.NewMultiUDPMuxDefault(muxes...), byAddress: byAddress, mapped: result, cancel: cancel}
	go func() {
		defer cancel()
		found := make(chan string, 2)
		target := net.JoinHostPort(server.Host, strconv.Itoa(server.Port))
		go func() { found <- e.discover(discovery, "udp4", target, config.IPv6) }()
		count := 1
		if config.IPv6 {
			count++
			go func() { found <- e.discover(discovery, "udp6", target, true) }()
		}
		var lines []string
		for range count {
			if line := <-found; line != "" {
				lines = append(lines, line)
			}
		}
		result <- lines
	}()
	return e
}

func (e *directUDPEndpoints) discover(ctx context.Context, family, target string, ipv6 bool) string {
	// Ask the kernel which source address it would route to this STUN server.
	// Only the mux below sends a packet and learns a mapping.
	route, err := (&net.Dialer{}).DialContext(ctx, family, target)
	if err != nil {
		return ""
	}
	source := route.LocalAddr().(*net.UDPAddr).IP.String()
	targetAddr := route.RemoteAddr()
	_ = route.Close()
	mux := e.byAddress[source]
	if mux == nil {
		return ""
	}
	mapping, err := mux.GetXORMappedAddrContext(ctx, targetAddr, 5*time.Second)
	if err != nil || mapping.Port < 1024 || mapping.Port > 65535 || !directIP(mapping.IP, ipv6) {
		return ""
	}
	base := mux.LocalAddr().(*net.UDPAddr)
	if base.IP.Equal(mapping.IP) && base.Port == mapping.Port {
		return ""
	}
	candidate, err := ice.NewCandidateServerReflexive(&ice.CandidateServerReflexiveConfig{
		Network: family, Address: mapping.IP.String(), Port: mapping.Port, Component: 1, RelAddr: source, RelPort: base.Port,
	})
	if err != nil {
		return ""
	}
	return candidate.Marshal()
}

func (e *directUDPEndpoints) close() {
	e.cancel()
	_ = e.mux.Close()
}
