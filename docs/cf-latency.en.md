# Rank Cloudflare IPs by latency on X-Wrt or OpenWrt

[简体中文](cf-latency.md) · **English**

Copy the standalone [cf-latency.sh script](../scripts/cf-latency.sh) to the router. The panel, Node.js and desktop are unnecessary.

By default, it samples 256 Cloudflare candidate IPs, probes TCP port 443 six times per address and runs eight probes concurrently. It sorts reachable addresses by **mean TCP connection time**, lowest first. Success counts and failure percentages are shown separately. This measures the path from the router to each entry. It does not measure download bandwidth, browser-to-panel latency or the UDP path used by a tunnel. Running it leaves DNS, hosts, proxy, firewall and tunnel settings alone.

## Run the script

Copy the script to `/tmp/cf-latency.sh`, connect to the router over SSH and run:

```sh
# IPv4 with the default settings
sh /tmp/cf-latency.sh

# IPv6
sh /tmp/cf-latency.sh 6

# Use a larger sample, eight attempts per address and up to 16 simultaneous probes
sh /tmp/cf-latency.sh 4 -c 1024 -t 8 -n 16
```

On the first run the script detects user-space word size and byte order on x86, ARM, AArch64 and MIPS/MIPS64. It downloads the pinned **CFST v2.3.5** archive, verifies its built-in SHA256 and extracts the tool and address data. MIPS and MIPSLE builds use `CGO_ENABLED=0` and `GOMIPS=softfloat`. The firmware must provide BusyBox tools including `awk`, `sort`, `tar`, `sha256sum`, `timeout`, `od` and `stat`, plus HTTPS-capable `curl` or `wget`. If a tool is missing, the script reports it. Both old and new BusyBox `timeout` syntax are supported.

See the [CFST v2.3.5 release](https://github.com/XIU2/CloudflareSpeedTest/releases/tag/v2.3.5) for archives and platforms, and the [upstream documentation](https://github.com/XIU2/CloudflareSpeedTest/tree/v2.3.5) for probe parameters. Default IPv4 ranges come from [Cloudflare's official list](https://www.cloudflare.com/ips-v4), checked on 2026-11-07. IPv6 prefixes come from the pinned release. The script generates a bounded list of individual IPs before invoking CFST, avoiding expansion of an entire IPv6 subnet. Rankings cover the reachable addresses in that sample.

If the router has a transparent proxy, make sure probe traffic uses the egress path you want to measure. The script does not change proxy rules. Results can differ for another computer, phone or ISP. A router without an IPv6 route may get no successful IPv6 probes.

## Read the results

The default directory is `/tmp/cf-latency-<uid>`, usually `/tmp/cf-latency-0` when running as root.

```sh
# IPs, mean latency and probe success
cat /tmp/cf-latency-0/ipv4.csv

# IPs only, with the lowest mean latency first
cat /tmp/cf-latency-0/ipv4.txt

# Retest the same sample to compare at another time
sh /tmp/cf-latency.sh 4 -f /tmp/cf-latency-0/ipv4-candidates.txt
```

The CSV columns `rank,ip,avg_ms,success,attempts,failed_pct` give the rank, address, mean milliseconds, successes, attempts and percentage of failed TCP probes. An address with partial success can still rank highly, so check its success count. Addresses with no successful connection have no mean and are left out. `failed_pct` refers to TCP probes, not ICMP packets.

For IPv6 the files are `ipv6.csv`, `ipv6.txt` and `ipv6-candidates.txt`. The terminal shows the first 20 entries. The files include every successful entry. Choose a different result directory with `-o /tmp/another-directory`. The script makes new directories private. An existing directory must belong to the current user and have mode 700. The default cache and results live in `/tmp` and disappear on reboot without writing to flash.

To supply your own addresses, put one IP per line in a file. Blank lines and `#` comments are accepted.

```sh
sh /tmp/cf-latency.sh 4 -f /tmp/my-ipv4.txt
sh /tmp/cf-latency.sh 6 -f /tmp/my-ipv6.txt
```

The input is limited to 128 KiB and 4,096 addresses of the chosen family. CIDR ranges are not accepted. Lines for the other address family are ignored. If your firmware has a native build of the pinned tool, set `CFST_BIN=/absolute/path/to/cfst` and provide the address list with `-f`. This also works on architectures without an upstream binary download. The script leaves the specified tool at its installed version.

## Limits and verification

The limits are 4,096 candidates, 20 attempts per IP and 64 concurrent probes. A run has a 900-second probe deadline. Each TCP connection has a one-second timeout. Probing uses `-dd` to disable download speed tests. The first run still downloads the tool archive, about 3 MiB.

The result directory holds one verified archive up to 8 MiB, the three latest result files for each address family and at most one temporary working directory. Raw CSV is capped at 1 MiB. Both candidate and ranked lists have at most 4,096 entries. A process-level file-write limit of at most 32 MiB also applies. Go uses a **soft memory target** of 32 MiB and at most two execution threads. Actual memory includes the runtime and mapped binary, so check the capacity of small routers.

An atomic lock prevents simultaneous runs in the same directory. Normal completion, timeout, Ctrl+C and TERM clean up and release the lock. A probe or parse failure keeps the previous results and exits nonzero. Power loss or SIGKILL can leave a lock. Before removing `.lock` and its corresponding `.run.*`, confirm no old process is active. Rebooting clears the default temporary directory.

Tests cover POSIX `/bin/sh`, BusyBox 1.27.2 ash and core applets, legacy timeout syntax, numeric sorting, zero-millisecond results, partial failures, IPv6 input, resource bounds and failed download verification. Separate tests use the real pinned binary on an isolated loopback TCP port to check connection establishment, CSV output and absence of application data. Candidate-generation tests use fixed probe output without scanning external networks. No physical X-Wrt router was tested in that verification.

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)
