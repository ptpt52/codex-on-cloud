# Browser preferences and shared server settings

[简体中文](browser-preferences.md) · **English**

Display preferences belong to the current browser profile. They are stored per origin (scheme, host and port), independently of the administrator account and running tasks. Nodes on the same Cloudflare gateway or self-hosted center share display preferences within that browser. Direct IP hints are specific to a node. Other origins, profiles and devices have their own settings.

Terminal drafts are separate. Each belongs to a browser tab, node ID and terminal identity.

## Where settings are stored

| Scope | What it contains | Effect |
| --- | --- | --- |
| Site origin in this browser | Sidebar or top layout, terminal font size, width fitting, history, wheel policy and application mouse, desktop zoom, touch, scroll target and local IME, tool and input panel state and interaction mode | Restores this browser's view after a refresh. |
| Site origin in this browser | Keep screen awake, fast switching with a standby viewer, and fit desktop to window | The saved preference takes effect when visibility, permissions and browser support allow it. |
| Site origin in this browser | Network debug logging, off by default | Takes effect immediately in other open pages of this site too. No reconnection or remote resize. |
| Browser and node identity | Node and browser IP hints | Used on the next negotiation or an explicit reprobe. A local address can select an interface for that probe. |
| Tab and node | Selected terminal and per-terminal drafts | The pane token prevents a draft from being sent to a new terminal that reuses a slot. |
| Tab and node | Network debug events while logging is on | Bounded storage survives a refresh. Clearing, disabling logging or signing out removes the current node's records. |
| Current page in memory | Fullscreen, actual wake lock, clipboard previews, diagnostics and input in flight | Released as appropriate on loss of control, hiding or exit. Actions are not replayed. |
| Server shared by viewers | Desktop resolution, maximize/restore, tmux tasks, accounts and screen lock | Explicit server operations change state on the node. |

**Fit desktop to window** can resize the remote desktop for everyone. Only the page with control may do so while idle. Local zoom changes only how this browser displays the pixels.

Fast switching keeps at most one active viewer and one standby viewer. On entering a unified session, the browser starts loading both viewers' modules once control and task host readiness are confirmed. Standby connection setup waits for the active connection, giving its first negotiation priority. Turning the phone screen off or switching apps preserves both page contexts and pauses background heartbeats and retries. Each viewer resumes when the page returns. The standby desktop pauses continuous frame requests and rejects input. Switching back requires a fresh frame and verified window focus. Leaving the page, signing out, losing control, or disabling the option releases the standby viewer. A page reclaimed by the browser must reconnect. Check the standby desktop's own status even if the foreground terminal already shows a direct path.

## Tools and layout

The tools panel groups common actions, display, input and touch, browser preferences, and server and access settings. Desktop-only options appear in the desktop view. The title, save status and close button stay visible while the settings scroll, including on phones and tablets. Layout, screen wake, standby and debug logging are under **Current browser**. **Server and access** acts on the current node.

**Server desktop settings** separates the remote resolution from the server's terminal windows. Save a fixed resolution, then explicitly apply it. A restart has its own confirmation. **Access and screen lock** has independently saved sections for the screen lock and temporary accounts. They sit side by side on wide displays and stack on narrow ones. Both dialogs keep their title and result visible while the content scrolls.

At widths of 1200 px and above, the default is a left sidebar. View switching and the terminal list are at the top, followed by paging and search/copy, common actions, connection status and account controls. Files, forwarding, tools, input, fullscreen and sign-out are all on that side, leaving the area above the workspace free. The terminal list scrolls independently. Arrow keys, Home and End bring the focused tab into view. At very small heights the entire sidebar can scroll.

The terminal tab list fills the remaining sidebar height. Paging controls keep their place while a terminal loads or switches, so the tabs stay put. Extra tabs scroll within the list.

If fewer than three complete tabs fit vertically, the list becomes a selector with a separate button for the current terminal's actions. It lists every terminal and the new-terminal entry. When there is enough space, the list returns with the same selection, connection and draft.

A narrow gap, thin border and rounded corners distinguish the remote desktop from local sidebar controls.

In desktop view the sidebar or top toolbar lists terminal tasks. Selecting one activates its window and sets the input assistant's target. The top toolbar shows as many tabs as will fit and places the rest under **More terminals**. Narrow displays use a selector. A tab indicates the assistant's target. Clicking a different window inside the remote desktop can give it focus without changing that tab. Each terminal's menu offers rename and end. You can also create terminals under **Tools → Terminal management**. Ending a terminal requires confirmation.

Choose the top toolbar in **Tools → Layout**, or use **Top layout** at the bottom of the sidebar. The choice is local to this browser. Below 1200 px, the top toolbar appears automatically. Widening the window restores your selection. The controls move without interrupting the terminal, task or draft. The web terminal reflows to the available space.

Tools, input and search/copy open as overlays. In the sidebar, program paging, page up/down, return to live and search/copy are flat controls on a dark background, separated from the terminal by a small gap. Two reserved status lines keep the buttons in place. Search/copy opens flush with the inside top edge of the terminal and spans its width. In the top layout it opens above the terminal. Text typed into search stays in search. Terminal editing pauses when you enter a history snapshot.

Desktop view offers zoom, touch, scrolling, local IME, graphical terminals and server desktop settings. Web terminal view offers target, width, font size, history, wheel behavior during program paging and application mouse handling. Switching views requires confirmation and preserves preferences. A terminal-only installation shows only terminal tools. Direct use of the local IME is on by default in desktop view. Application mouse is off by default in the web terminal. Wheel behavior and click/drag handling are independent. See [program paging](shortcuts.en.md#program-paging-and-returning-to-live-input).

In **Tools → Input and touch**, choose **Trackpad**. Pointer acceleration is on by default. Fast swipes move farther while slow movement and held drags keep the original ratio. Clear **Pointer acceleration** to use a fixed ratio at all speeds. Hold **Left** below the desktop and slide one finger to drag, then release. For a longer move, tap **Drag**, swipe as many times as needed, then tap **End drag**.

On a phone or tablet, tap the remote insertion point, then **Keyboard** at the bottom right of the desktop to type directly with the system IME. The shortcut bar offers Esc, Tab, Backspace and Enter. Arrows are under **More** on narrow screens, with up and down shown directly on wider screens. Shortcuts retain keyboard focus. Confirming an IME candidate or pressing the soft keyboard's Return does not run a command. Use **Enter** on the shortcut bar to submit. A physical keyboard's Enter keeps its normal behavior. Ctrl+C is under **More**, requires confirmation, and goes to the currently focused desktop window.

**Long text** opens the input assistant with its draft, editor and manual paste action. It suits long prompts and multiline text. On iPhone and iPad, desktop direct input and the web terminal preserve the current input segment's native editing context and send incremental changes. Dictation can replace words and insert punctuation without appending the whole segment again. A segment is limited to 32 KiB. One revision may erase up to 512 grapheme clusters with backspace. If it exceeds the limit, input pauses for review. Desktop revisions also check that the same window still has focus.

The editing context exists only in page memory. Closing the keyboard, losing focus, using navigation keys, locking the workstation or disconnecting ends the segment. Check the remote contents after a disconnect before continuing. Android uses its existing input path. The shortcut bar follows the browser's visible viewport. While the keyboard is open, automatic server desktop resizing pauses and tasks keep running. Tablets with a physical keyboard can use the desktop controls. Turning off direct local IME hides the touch entry point. The input assistant stays available.

With the touch input assistant, **Paste text** and common keys leave focus in the local draft field. Paste retains the draft and sends no Enter. Actions that need confirmation still open their confirmation dialog.

Both views share terminal management, reconnect, fullscreen, keep screen awake and authorized access settings. The node switch appears on entries that support multiple nodes.

**Tools → Terminal management** keeps slot usage, refresh, the result and the close button visible above a scrollable list. Create a terminal at the top, or end an unused one when all slots are occupied. Each row shows the name and foreground program. The selected row is marked as the current terminal in terminal view or input target in desktop view. **Rename** opens the editor. Saving updates tabs and lists. Cancel or Esc discards the edit. Ending a session stops its foreground task and requires another confirmation. Old drafts can be removed under **Drafts and help**, affecting only this browser's old drafts.

After closing the current web terminal, its position displays **Closed** and **New terminal**. Create a new shell explicitly there or in the tab bar, or select another existing terminal to reuse the viewer connection. If a terminal exits on its own or fails to attach, the last screen stays visible. An unattached viewer connection is kept for up to 60 seconds and reconnects on demand. Tasks do not restart automatically. If the outcome of a close is unknown, refresh the list before acting again.

Switching terminals synchronizes the target on the ready direct and standby relay connections. A timeout rebuilds only the standby connection. The active path keeps the screen live and remains the only path allowed to send input.

On first use, the web terminal's font size defaults to 10 at widths up to 700 px and 15 otherwise. The range is 10–28. An existing preference takes precedence and rotation or resizing does not change it. History defaults to 10,000 lines with choices of 2,000, 5,000, 10,000 and 20,000. These are viewer settings. Fitting the viewport can reflow the shared tmux window while its task continues. For tmux 2.6 the viewer fits to an even number of columns, sacrificing at most one column to avoid clipping earlier Chinese lines after narrowing. Other versions fit a column at a time.

Line height gives Chinese glyphs enough room, including at small sizes. Automatic spacing between Chinese and Latin text is disabled so the text stays on its character grid. History snapshots use the live terminal's column width, line spacing and colors and follow font-size changes. Their original wrapping is preserved and very wide lines can scroll horizontally. Complex history can trigger a simplified layout or style notice. The full text is still available for copying and downloading.

Emoji and combining characters use the character widths reported for tmux on the current node. This keeps the cursor aligned even when an older node treats a character differently. Reconnecting reuses the width table after checking the node identity, without upgrading tmux, restarting tasks or changing user configuration.

History preserves visible line wrapping. Search, copy and download join soft-wrapped lines and preserve intentional line breaks. History fetched from the node displays at the snapshot's recorded width and supports the same cross-line searching and copying.

Large snapshots render in batches. You can return to live output while waiting. Searching updates highlights and reuses the layout. Once rendered, text can be selected continuously across the snapshot. Copy all and Download use the complete snapshot.

The graphical desktop sends the same remote pixels to every viewer. A native terminal font change affects them all. Prefer local zoom to improve readability on one device. New or reopened graphical terminals start maximized. An ordinary browser reconnect preserves existing window layouts. Legacy `fontSize` is retained for native maintenance compatibility. It does not set the local web terminal font.

## Fast switching with a standby viewer

On a desktop deployment, enable **Tools → Fast switching with standby**. It is off by default. It keeps up to one desktop viewer and one viewer for the selected web terminal. Background terminal tabs do not each take a connection. Switching still requires confirmation, and a viewer that is not ready follows the usual connection process.

Toggling standby prepares or releases the other view. It preserves the current viewer, connection and draft. The server advertises dual-view support when establishing the current connection. With standby disabled, only the view in use runs.

After selecting a web terminal, switching back to the desktop opens or focuses the same terminal window. Input pauses until the switch is confirmed. Desktop tabs prefer an existing viewer session for window switching. Servers that do not advertise this capability use the older HTTP endpoint. A sent action never switches transports for a retry after disconnection. Selecting another terminal on the desktop preserves the standby web terminal, which attaches to the new target on its existing session when you return.

After a viewport resize or a switch in either direction, the backend waits for the size to settle and notifies terminal programs, including on repeated switches. This reaches local programs launched with `systemd-run --pipe` or `setsid` that inherited terminal input/output, as well as the outer launcher. It works both with standby and when the web viewer was closed. If the task, foreground program or relevant viewer connection changes, the notification is canceled. It sends no clicks, paging keys, keystrokes or Enter.

On return to the web terminal the backend waits up to 1.5 seconds for the old viewer to restore its display and acknowledge size, then checks and attaches the target. That brief recovery preserves the new selection. A busy target, lost permission or an invalid target can still reject the switch without replaying input.

If the standby desktop is reconnecting, the switch waits up to 1.5 seconds before sending its first focus request. On timeout it stops waiting and does not send that request after a later reconnect. An unconfirmed window switch clears the tab highlight and pauses the input assistant until you select a target again.

After its first frame, a standby desktop stops requesting VNC updates but keeps its connection and heartbeats while the page is visible. A standby web terminal continues receiving output. Switching back to the desktop confirms the target window, requests a full frame and waits for painting before enabling input. A refresh timeout reconnects only the viewer. Standby still uses browser memory and a server connection, and accepts no input. Hiding the browser suspends network activity and keeps the standby context. Locking the workstation, losing control, signing out or leaving the page releases it. Returning with control prepares it again. Terminal-only deployments have no standby option.

## Network debug log

To investigate a direct connection, screen-off recovery or view switch, enable **Tools → Current browser → Network debug log**. **Connection status → Network log and current progress** has the same switch. With logging off, current connection state and action results still appear. Logging does not open connections, resize the desktop or change recovery and input safeguards.

Current progress shows module loading, connection path, first frame and WebRTC probing separately for active and standby viewers. A direct terminal does not establish that the standby desktop has loaded. A previously received frame does not bypass the fresh-frame and input checks when switching. These live indicators and reasons an automatic probe stopped are available without retaining event history.

At the event or byte limit, routine heartbeats, statistics and intermediate samples are evicted first to preserve failures, viewer lifecycle, first frames and path switches, together with the most recent 32 context events. Important records can also be evicted at capacity. All records expire after 24 hours. A separate signaling queue stage distinguishes waiting for a slot on this page from server contention.

Enable logging, repeat the problem and choose **Copy network log**. If the clipboard is unavailable, the text appears selected for manual copying. **Export log** downloads the same JSON. **Clear records** removes this node's history and keeps recording. Turning the switch off also stops collection, cancels pending writes, and clears this node's stored events, copy preview and temporary download link. Previously downloaded files or text you copied into the system clipboard remain under your control.

The `networkDebug` boolean in the origin's `codex-cloud.display.v1` record synchronizes the switch across open pages while preserving other display choices. Events live in the current tab's `sessionStorage`, isolated by node ID or entry path. Limits are 200 events and 64 KiB per node, four nodes and 256 KiB per tab. Reading and export use only the last 24 hours. The next write discards expired entries. A refresh or return from screen-off can read the history. Sign-out clears the current node. If storage is unavailable, records live in page memory only.

The JSON includes UI revision, platform, foreground/background state, current paths, signaling, ICE, heartbeats, path comparisons, pending-data drain and retries. `path: direct` denotes a WebRTC channel. `route` distinguishes LAN, NAT, IPv6, VPN, public IPv4, TURN, WSS and HTTPS. A TURN path can therefore have `path: direct`. Missing statistics leave the route `unknown`. `time` is wall-clock time, `page` disambiguates viewer IDs across refreshes, and `capture` reports start time, limits, evictions and coalesced duplicates for the current page. The 200-event history covers only the period in which logging was enabled.

For control failures the log includes an allowlisted `action` and its elapsed time. It distinguishes a browser RPC timeout, node-local HTTP timeout or interruption, a remote close, protocol error, send error and heartbeat failure. Draining a late reply records a separate recovery event. The original outcome remains unknown and the action is not retried. Routine successful requests are not logged individually.

An explicit direct-path reprobe adds at most three events: start, preparation for switching and end. The final event records the `step`, `result`, duration and any known error category, HTTP status and acknowledgment. You can distinguish negotiation, heartbeat validation, waiting for idle and takeover failures. The step describes what the client reached. An unacknowledged switch is recorded with an unknown outcome. Read the live connection status to see what remains usable.

Only allowlisted fields are recorded. IP addresses, SDP, accounts, cookies, authorization keys, terminal text, filenames, request bodies, arbitrary action names and raw error bodies are excluded. Copy and export use the same redacted result. Successful heartbeats are sampled every 15 seconds. Identical visibility or disconnect events within half a second are merged. Storage writes are batched every 250 ms and flushed on hide or exit. The UI shows counts for retained, evicted and merged records. Sampling does not affect actual heartbeats, reconnects or input acknowledgments. Native service logs, packet captures and host-wide network auditing are outside this feature.

## Refresh, multiple pages and storage failures

When Back or Forward restores a cached page, it pauses input and checks login, screen lock and control with the current node. The desktop viewer is recreated. The web terminal keeps its local buffer and draft and reconnects under its original identity. Unconfirmed input, focus, create and approve actions are never resubmitted.

A new page reads the last saved choices. Other open pages do not switch view, take over control or resize the server as a result. Saving merges only the fields just edited, preserving choices made in another page.

Keep screen awake is off by default. Only the visible page with control requests a wake lock. Losing control or signing out releases the lock and preserves the preference. Private browsing uses separate storage with a lifetime determined by the browser.

If storage is blocked or a write fails, the page indicates that settings last only until you leave. The input panel shows whether the draft was saved. You can copy it or export the current node's drafts as JSON. The **Drafts** button remains accessible above the soft keyboard. Export includes edits that did not fit in storage and excludes account data, cookies, CSRF values and other nodes' drafts.

If a draft is not safely saved, switching nodes, signing out or using the in-app refresh opens a dialog that defaults to staying on the page. Copy or export leaves the page open until you explicitly choose to leave. Safely saved drafts need no extra confirmation. Browser reload and close use the native leave prompt, which mobile browsers may skip if the app is forcibly closed or the page is reclaimed. Losing a local draft does not stop the remote task.

## Storage limits for developers

- Display preferences use one `localStorage` item, `codex-cloud.display.v1`, limited to 512 characters and a fixed field allowlist. It contains no account, cookie, CSRF or terminal content.
- IP hints use `codex-cloud.rtc-hints.v2`, keyed by node identity or node path. Each node has a pair of optional addresses. The entire store is limited to 64 KiB and 90 days, with oldest saves evicted first. Legacy v1 hints require manual import into the current node. The node receives hints for ICE. See [direct address hints](lan.en.md#address-hints-in-the-browser).
- Drafts are stored per node ID in `sessionStorage`. Each can contain up to 32,768 characters, with up to nine per node. A tab can persist up to 16 nodes and 2 MiB in total. These limits do not constrain the server's node directory.
- Manual draft export includes up to nine saved drafts on this node and one current unsaved edit. The JSON is at most 2 MiB. A bounded download link is reused without creating a server-side file.

See the implementations of [display preferences](../panel/public/browser-preferences.js), [address hints](../panel/public/rtc-hints.js) and [drafts](../panel/public/terminal-state.js) for storage keys and validation. The [configuration reference](deployment-config.en.md) covers deployment settings and the services that load them.

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations](operations.en.md)
