# File transfer performance baseline

[简体中文](file-performance.md) · **English**

Run `npm run test:files:bench` to upload over real ICE/DTLS through an isolated panel. The benchmark verifies the SHA-256 of the bytes received by the backend and runs one read-only service probe at a time, every 50 ms. The upstream file service is a fixture. The benchmark uses neither your deployment's shared directory nor its public entry or credentials.

Concurrent service requests have a 6-second local HTTP deadline and an 8-second browser RPC deadline. If an RPC times out after being sent, its outcome stays unknown and it is not sent again. The direct control channel tracks one outstanding request ID until a late reply arrives. That reply makes the channel available again without changing the original outcome. An active file transfer keeps its five-minute total deadline and its progress and acknowledgment deadlines. New control requests use HTTPS. If the reply never arrives, the service connection is rebuilt after the file transfer ends. Loss of the connection or its authorization still ends the transfer.

If the local file provider fails or returns fewer bytes than requested, the upload uses the existing `cancel/cancelled` exchange to clean up. It waits up to 1.5 seconds for the cancellation acknowledgment. The file channel then reopens while a healthy service connection and in-flight control requests stay in place. To retry, select the file and start a new upload.

By default the benchmark uploads 4 MiB, negotiates a 16-chunk window and repeats each condition three times. Its JSON output includes each measurement and the median.

| Condition | Injected application ACK delay | Measures |
| --- | --- | --- |
| `loopback` | 0 ms | Local protocol stack and file-read overhead |
| `ack-40ms` | 40 ms | How a longer acknowledgment delay affects window throughput |
| `ack-150ms` | 150 ms | Throughput and concurrent service response with slow acknowledgments |

The benchmark introduces delay at the application layer. It does not shape IP/SCTP traffic or exercise a physical LAN, VPN or Android file provider. The service probes receive no added network delay. Their P95 helps compare resource contention on the same machine. CPU measurements combine the in-process panel and test client.

| Variable | Default and range |
| --- | --- |
| `FILE_BENCH_BYTES` | 4194304, from 64 KiB to 16 MiB |
| `FILE_BENCH_REPEATS` | 3, from 1 to 5 |
| `FILE_BENCH_WINDOW` | 16, accepts 4, 8 or 16 |
| `FILE_BENCH_READ_MS` | 0, adds 0–250 ms per file-read block |

For example, compare a smaller window with slower file reads.

```sh
FILE_BENCH_WINDOW=8 FILE_BENCH_READ_MS=20 npm run test:files:bench
```

One upload runs at a time. After confirmation and hash verification, the fixture removes the file. The queue of delayed ACKs cannot exceed the negotiated window. Each run allows at most 1,024 probe samples and the entire benchmark has a ten-minute deadline. A failure ends the benchmark without replaying the upload. Default CI has no minimum speed threshold, since shared-runner load varies.

A local run on 2026-11-18 used Linux, Node v24.21.0 and werift 0.26.0. It ran three 4 MiB uploads per condition with a 16-chunk window and no added read delay. Other repository regression tests were idle.

| Condition | Median throughput (MiB/s) | Highest probe P95 of the three runs (ms) |
| --- | --- | --- |
| `loopback` | 2.94 | 212.53 |
| `ack-40ms` | 2.67 | 92.26 |
| `ack-150ms` | 1.46 | 19.42 |

Every upload was confirmed and passed its hash check. Read probe latency alongside throughput and CPU. Slower sending can reduce local contention, and probe latency alone cannot measure the link RTT. All three conditions also ran with an eight-chunk window and an extra 20 ms per read to verify the parameters.

For comparisons, record file size, window, repeats, Node and dependency versions, and test conditions. Start with confirmed bytes divided by elapsed time. Then compare `fileReadMs`, `chunkAckMs`, `chunkMaxAckMs`, `bufferWaitMs`, probe P95 and observed buffering. For LAN and VPN tests, also record the actual route, operating system and file source and report those results separately.

Large downloads have a separate test in `test/browser/large-file-download.spec.mjs`. In an isolated Chromium mobile viewport on 2026-11-19, the browser streamed 140 MiB to disk over real local ICE/DTLS at about 6.96 MiB/s. The SHA256 matched and the browser made zero HTTPS requests for file contents. The file service was a fixture on the same machine. This result is neither a CI threshold nor a measurement on Android hardware, Wi-Fi or a VPN.

To check that the save worker stays alive during a slow download, run the following explicitly. Default CI skips this slow test.

```sh
FILE_LONG_DOWNLOAD_TEST=1 npm run test:browser -- test/browser/large-file-download.spec.mjs --project=mobile --grep 'sustained native'
```

An 8 MiB local save took 311 seconds and passed its hash check. This exercises a browser worker lifetime beyond five minutes, independently of WebRTC throughput.
