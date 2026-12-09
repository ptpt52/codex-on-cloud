package main

import (
	"net"
	"net/netip"
	"regexp"
	"strconv"
	"strings"
)

var globalSix = netip.MustParsePrefix("2000::/3")
var specialSix = []netip.Prefix{netip.MustParsePrefix("2001::/23"), netip.MustParsePrefix("2001:db8::/32"), netip.MustParsePrefix("2002::/16"), netip.MustParsePrefix("3fff::/20")}
var specialFour = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"), netip.MustParsePrefix("169.254.0.0/16"),
	netip.MustParsePrefix("192.0.0.0/24"), netip.MustParsePrefix("192.0.2.0/24"), netip.MustParsePrefix("192.88.99.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"), netip.MustParsePrefix("198.51.100.0/24"), netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("224.0.0.0/3"),
}
var carrierFour = netip.MustParsePrefix("100.64.0.0/10")
var directFingerprint = regexp.MustCompile(`^a=fingerprint:sha-256 (?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2}$`)

func directIP(ip net.IP, ipv6 bool) bool {
	address, ok := netip.AddrFromSlice(ip)
	if !ok {
		return false
	}
	address = address.Unmap()
	if address.Is4() {
		for _, prefix := range specialFour {
			if prefix.Contains(address) {
				return false
			}
		}
		return true
	}
	if !ipv6 || !globalSix.Contains(address) {
		return false
	}
	for _, prefix := range specialSix {
		if prefix.Contains(address) {
			return false
		}
	}
	return true
}

// A carrier-assigned local interface can discover a public NAT mapping; its
// shared address still cannot be offered as a routable remote candidate.
func directLocalIP(ip net.IP, ipv6 bool) bool {
	address, ok := netip.AddrFromSlice(ip)
	return directIP(ip, ipv6) || ok && carrierFour.Contains(address.Unmap())
}

// Explicit VPN targets are scoped to this authenticated helper pool.
func hintedDirectIP(ip net.IP, ipv6 bool, hints []string) bool {
	address, ok := netip.AddrFromSlice(ip)
	if !ok {
		return false
	}
	address = address.Unmap()
	if address.Is6() && !ipv6 {
		return false
	}
	if !carrierFour.Contains(address) && !(address.Is6() && address.IsPrivate()) {
		return false
	}
	for _, text := range hints[:min(len(hints), 4)] {
		if hint, err := netip.ParseAddr(text); err == nil && hint == address {
			return true
		}
	}
	return false
}
func directSDP(sdp string, ipv6 bool, allowedHints ...string) (string, error) {
	return selectDirectSDP(sdp, ipv6, 8, allowedHints)
}

func selectDirectSDP(sdp string, ipv6 bool, limit int, allowedHints []string) (string, error) {
	if len(sdp) > 32768 || strings.ContainsRune(sdp, 0) {
		return "", failure("protocol_error")
	}
	lines := strings.Split(strings.ReplaceAll(sdp, "\r\n", "\n"), "\n")
	result := make([]string, 0, len(lines))
	// Four slots per group, eight automatic candidates in total, plus four hints.
	// Many LAN interfaces must not displace every NAT mapping learned through STUN.
	var groups [3][]string
	hints := []string{}
	media, fingerprint := 0, false
	for _, line := range lines {
		if strings.HasPrefix(line, "m=") {
			media++
			fields := strings.Fields(line)
			if len(fields) != 4 || fields[0] != "m=application" || fields[2] != "UDP/DTLS/SCTP" || fields[3] != "webrtc-datachannel" {
				return "", failure("protocol_error")
			}
		}
		if directFingerprint.MatchString(line) {
			fingerprint = true
		}
		if strings.HasPrefix(line, "a=remote-candidates:") {
			continue
		}
		if !strings.HasPrefix(line, "a=candidate:") {
			continue
		}
		fields := strings.Fields(strings.TrimPrefix(line, "a=candidate:"))
		if len(fields) < 8 || fields[1] != "1" || strings.ToLower(fields[2]) != "udp" || !(directIP(net.ParseIP(fields[4]), ipv6) || hintedDirectIP(net.ParseIP(fields[4]), ipv6, allowedHints)) || (fields[7] != "host" && fields[7] != "srflx") {
			continue
		}
		port, err := strconv.Atoi(fields[5])
		address, parseErr := netip.ParseAddr(fields[4])
		if err != nil || port < 1024 || port > 65535 || parseErr != nil || address.Is4In6() || fields[6] != "typ" {
			continue
		}
		if strings.HasPrefix(fields[0], "hint") && fields[7] == "host" {
			if len(hints) < 4 {
				hints = append(hints, line)
			}
			continue
		}
		group := 0
		if address.Is6() {
			group = 2
		} else if fields[7] == "srflx" {
			group = 1
		}
		if len(groups[group]) < 4 {
			groups[group] = append(groups[group], line)
		}
	}
	if media != 1 || !fingerprint {
		return "", failure("protocol_error")
	}
	selected := map[string]int{}
	slots := 0
	for round := 0; round < 4 && slots < limit; round++ {
		for _, group := range groups {
			if round < len(group) && slots < limit {
				selected[group[round]]++
				slots++
			}
		}
	}
	// Preserve the original SDP order, including end-of-candidates.
	hintCount := 0
	for _, line := range lines {
		if strings.HasPrefix(line, "a=remote-candidates:") {
			continue
		}
		if strings.HasPrefix(line, "a=candidate:") {
			keep := selected[line] > 0
			if !keep && hintCount < len(hints) && line == hints[hintCount] {
				keep = true
				hintCount++
			}
			if !keep {
				continue
			}
			// Duplicate lines consume the same finite slots as in earlier helpers.
			if selected[line] > 0 {
				selected[line]--
			}
		}
		result = append(result, line)
	}
	return strings.Join(result, "\r\n"), nil
}
