# Access a serial port on the helper computer from a node

[简体中文](serial.md) · **English**

Use helper version 0.9.0 and the forwarding page with eight fixed helper slots. The browser configures rules. The helper opens the physical port only after an actual TCP client connects and passes authentication.

## Connect to a device

1. [Start the helper](forward.en.md#deploy-and-start-a-helper) and enter the key for its slot. One helper process per computer can manage several rules.
2. In that helper's page, click **Add rule**. Set the direction to **Node host accesses helper-side network/serial** and the protocol to **Serial**. Select a reported device or enter a valid path such as `COM3` or `/dev/cu.usbserial-xxx`.
3. Enter the node's listening port and serial settings, then save and enable the rule. The defaults are 115200 baud, 8 data bits, no parity and 1 stop bit. DTR and RTS are not actively held high. Supported settings include the listed baud rates, 5–8 data bits, none/odd/even parity and 1 or 2 stop bits. Hardware flow control and Break are unavailable.
4. **Copy AI prompt** copies the topology, serial parameters and a connection example such as `nc 127.0.0.1 22002`. You can give this to an AI or run the relevant command in the node's web terminal. The listener is on loopback. For a raw serial connection, use a client that preserves bytes unchanged. Some Telnet clients alter them.
5. Closing the client closes the device. Editing, disabling or deleting a rule closes only that rule's old connections. New serial parameters take effect when the next real client opens the port.

The key authorizes the node to manage the helper's local network and serial rules. No per-rule YES prompt is required. One helper cannot enable two rules for the same serial path at the same time. Other helpers have independent device lists and rules. Use `--list-serial` to list devices without opening them.

Some drivers briefly toggle DTR/RTS on open, even when configured low. This may reset the device. The helper sends no automatic newline, login password or device command. After a disconnect, check the device to learn whether the last command ran.

## Connection recovery and limits

A serial rule accepts one client at a time. A second connection is rejected immediately while the first continues. Busy devices, permission errors, unplugging and blocked writes produce predefined errors. Redacted reports exclude raw driver errors and device paths.

If a rule's control connection drops briefly, a healthy data connection and open serial subprocess can survive for the original 30-second recovery window. New clients pause during that window. Recovery neither reopens the device nor replays bytes. A data failure, stopping the rule or an administrator regenerating the key closes the affected port. For a temporary account, **Refresh key** only reads the existing key.

Editing, disabling or deleting a rule immediately revokes the old mapping even while the helper control channel is offline. Re-enabled or edited rules apply when the helper returns. After a node restart, the helper recreates enabled rules. Original clients must reconnect themselves and earlier operations are never replayed.

- The helper reports up to 128 serial ports every 30 seconds. Enumeration uses one fixed subprocess with a three-second deadline and a 32 KiB output limit. Only one manual refresh may be pending.
- Each active serial connection has at most one driver subprocess. Its first line is JSON configuration of at most 2 KiB. After that it transfers bytes without generating shell commands or traffic logs.
- Opening has a five-second deadline and a blocked write has a fifteen-second deadline. Failure or cancellation closes the pipes and reaps the subprocess. An independent parent-process monitor exits if the main helper is forcibly terminated. Uninterruptible hardware or kernel failures still require operating-system handling.
- The accepted device names are `COM1–COM9999`, `/dev/cu.*`, `/dev/tty.*`, `/dev/ttyUSB*`, `/dev/ttyACM*`, `/dev/ttyS*` and `/dev/serial/by-id/*`. Regular files, path traversal and control characters are rejected. Unix checks that the resolved target is a character device before opening it.
- Data messages are limited to 16 KiB and the buffer to 256 KiB. Connection attempts are bounded and use backpressure. The pinned dependency is `go.bug.st/serial v1.6.4`. All four Windows and Mac packages can be cross-compiled.

`npm run test:serial` uses a real Linux helper and driver subprocess with a deliberately missing device to check deferred opening, failure isolation and cleanup after revocation. Go race tests exercise simulated serial bytes and blocked I/O. Windows, Mac, USB serial and Bluetooth serial still need physical-device tests.

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)
