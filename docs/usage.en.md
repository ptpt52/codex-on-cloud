# Use the workstation

[简体中文](usage.md) · **English**

Sign in at the entry configured for your node. The node's username and password are in its private `secrets/credentials.txt`. If the login form suggests a node-specific username, keep it so your browser can save each node's password separately. The center and Cloudflare gateway have their own management passwords. [Access control](access.en.md)

## Desktop and terminals

In a desktop deployment, switch between **Desktop** and **Web terminal** to work with tasks on the same machine. A terminal-only deployment opens the web terminal directly. Every new session starts a shell. Type `codex` or another program when you want to run it. Reconnecting never resubmits a prompt or approval.

- Terminal tabs fit side by side until they run out of room. Extra tabs go in a dropdown. Phones use a list.
- Opening a new terminal creates a separate shell. Switching tabs changes where you view and type. The task stays in its original terminal.
- Use the actions menu beside a terminal to rename or end it. On a computer you can also right-click. On a phone or tablet, tap the menu button.
- Ending a terminal requires confirmation and affects its foreground task. The default is four terminals, configurable from 1 to 8. [Terminal limits](deployment-config.en.md#terminal-limit)

Closing the browser, switching entry nodes or reconnecting the network leaves tasks running. Explicitly ending a terminal, stopping or restarting its host service, or rebooting the machine can end programs.

On wide screens the desktop sidebar also lists existing terminals. Selecting one activates its window and targets the input helper at that terminal. Typing directly on the desktop follows the actual remote window focus. The helper uses the target shown in its panel.

## Chinese input, dictation and the clipboard

On a computer, **Tools → Direct Chinese input with local IME** is on by default for the desktop. Click the desired text field in the remote window and compose using the local IME. Confirming a candidate inserts the text. Press Enter again after composition to submit. Graphical terminals use Ctrl+Shift+V and ordinary applications use Ctrl+V. The application must support that paste shortcut. This updates the remote text clipboard without automatically reading either clipboard.

On phones and tablets, tap the input position on the remote desktop first, then **Keyboard** in the bottom right. Use the native IME or system dictation. Confirming a candidate or pressing the soft keyboard's return key leaves the command unsubmitted. Tap Enter on the shortcut bar to send it. The web terminal has its own input field and does not need the desktop keyboard control.

On iPhone and iPad, the browser retains native editing context for the current input segment. It sends new dictation incrementally and applies word and punctuation corrections, including intentional repetitions. Android uses its existing input path. Segment length and pending input are bounded. Blur, navigation, screen locking and disconnection end the segment without resending it. The local segment represents only the current input. [Touch input and dictation](browser-preferences.en.md#tools-and-layout) · [Physical-device checks](compatibility.en.md#verify-on-a-physical-device)

Later keystrokes wait while Chinese text is being committed so their order is preserved. If the result is unknown, inspect the remote application first. Clicking to close the tools or input panel returns keyboard focus to the desktop. Closing it with Escape returns focus to the button that opened it. During composition the IME handles Escape. Status refreshes leave focus alone.

If you change focus while an earlier input is still being processed, the page tells you when new text was not sent. Wait for the previous operation to finish and retry manually. The server rechecks the actual X11 input window before pasting to avoid inserting text into a newly focused window.

For long prompts, multiple lines or drafts, open the text input helper, check the target terminal and choose **Paste text**. **Paste and Enter are separate actions.** A graphical terminal uses Ctrl+Shift+V. Composition and dictation in the helper edit only the local draft.

**Input** opens a panel with **Send to remote** and **Retrieve text**. To retrieve text, explicitly read it, preview it, then copy it to your own device. Switching direction or closing the panel clears the preview and preserves the outgoing draft. Drafts belong to the browser tab, node and terminal and stay on that device.

**More keys** offers fixed combinations and asks for confirmation before interrupting or ending a task. After a disconnection or unknown response, check the remote state. The browser does not send input again on recovery. [Keyboard shortcuts](shortcuts.en.md)

## Find and copy terminal text

Select text by dragging in the web terminal and choose **Copy** in the browser context menu. This works even with mouse-aware applications such as Codex. The browser handles selection locally and blocks clipboard read/write requests emitted by a terminal application.

Choose **Find and copy** to open the toolbar above the terminal without resizing it. The toolbar and query stay open when you toggle program paging, page up or down, or return to live output. After a program page change, finding, copying and downloading use the currently loaded content.

Reviewing local history or a frozen search snapshot operates only on local text. Program paging sends page keys to the remote application. Opening the toolbar leaves typing enabled. Starting a search, copy or download from the live view captures a snapshot when needed and pauses editing. Return to live output to resume typing with the toolbar still open. [History, paging and the mouse wheel](shortcuts.en.md#program-paging-and-returning-to-live-input)

## Viewing and display

The desktop initially scales to width. You can fit it to the window, use the original scale or zoom manually. Choose separately whether scrolling moves the local view or the remote program. The web terminal supports text selection and copying, font size, width fitting and history. On first use the default font size is 10 on a narrow phone screen and 15 elsewhere. Existing preferences take precedence. [Browser tools](browser-preferences.en.md#tools-and-layout)

Display preferences are stored under the current browser origin and are shared by same-origin nodes. Remote desktop resolution is a shared server setting and requires an explicit change. Fast standby switching is optional in desktop deployments, off by default and uses additional resources. [Browser preferences](browser-preferences.en.md)

## Files and devices

**File transfer** opens the shared `transfer` directory in the node's workspace. Select or drag in one file to upload. Each row lets you copy its full server path or add a quoted path to the input draft for an AI to read. The path is not pasted or executed automatically. From the desktop you can also open the shared remote folder. If an upload's outcome is unknown, refresh the list before deciding whether to retry. [Files, permissions and direct transfers](files.en.md)

**Port forwarding** has eight helper slots, numbered 1–8. Run one helper per computer and enter its long-lived slot key, then manage rules in the browser. New rules default to access from the node to the helper side. Choose a connection type such as SSH, Web/HTTP or HTTPS. The form suggests an editable name and a listening port unused by known rules. In that direction **Copy AI prompt** describes the topology and gives connection examples. The other direction has **Copy connection details**. Each helper shows its own direct/relay state, interfaces and serial devices. These actions do not run terminal commands. [TCP forwarding](forward.en.md) · [Serial devices](serial.en.md)

## Control and permissions

One page at a time holds desktop or terminal control. When another page takes over, the former page stops sending input. With a screen lock enabled, refreshing or taking control again requires unlocking. Locking leaves background tasks and existing forwarding authorizations in place.

Temporary accounts can use shared file transfer, inspect connection status and view helper keys individually released by the administrator. They cannot enter the desktop or terminals, configure mappings or read device inventories. [Screen lock and temporary access](access.en.md)

## Work with several nodes

| Entry | How to select a node |
| --- | --- |
| Cloudflare gateway | Open **Switch entry node** in Tools or visit `https://desk.example.com/__nodes/`. The selection sets the global default for new visits. |
| Self-hosted center | Open `https://desk.example.com/` and select an online node at `/node/<slug>/`. Each node has a separate bookmarkable URL. There is no global route switch. |
| Dedicated domain | Open that node's own domain. |

Each node keeps its own accounts, tasks and files. Switching the entry leaves them on the original machine and prevents old-page writes from reaching the newly selected node. A single-node deployment needs no separate selector.

The input panel shows draft-save status. You can copy the current draft or export drafts for this node. If saving fails, in-page navigation prompts you to protect your text. Native refresh and close prompts depend on the browser. [Draft storage](browser-preferences.en.md#refresh-multiple-pages-and-storage-failures)

**Connection status** shows the path used by each feature and the readiness of the host and file service. [Network diagnostics and fallback](lan.en.md)

**Server uplink** shows the active protocol between the node and Cloudflare separately from the browser's display channel. With [automatic failover](cloudflare.en.md#automatic-failover), a direct WebRTC session can continue while HTTP/2 takes over. When both protocols are online, the numbers count active connections per protocol. Self-hosted nodes show frp. Unavailable diagnostics leave the protocol unconfirmed.

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)
