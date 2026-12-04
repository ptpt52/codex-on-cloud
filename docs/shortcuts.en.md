# Codex and terminal keyboard shortcuts

[简体中文](shortcuts.md) · **English**

Open **More keys ▾** in the input helper for a scrollable, grouped list. Selecting an entry sends it once. Opening or closing the list and moving through it with arrow keys send nothing to the remote session. Most entries send immediately. Ctrl+C, Ctrl+D, Ctrl+Z and double Escape open a confirmation dialog with **Cancel** focused. Changing the network, control holder or viewer generation clears pending confirmations.

The meanings below were checked against Codex CLI `0.166.0` with its default terminal bindings. The installed CLI, custom bindings and foreground application determine what actually happens. Desktop apps and IDEs may assign different meanings to the same keys. Select the remote Codex terminal before using the input helper. The workstation leaves Codex installation and upgrades to you.

## Available shortcuts

| Group | Keys | Default action or condition |
| --- | --- | --- |
| Codex | Enter | Submit input, including additional instructions while a task is running. |
| Codex | Tab | Complete input, or queue a follow-up while a task is running. |
| Codex | Ctrl+J | Insert a new line in the input field. |
| Codex | Esc | Cancel a selection or close an in-program overlay. |
| Codex | Ctrl+R | Search prompt history. Enter selects, Esc cancels. |
| Codex | Ctrl+O | Copy the most recently completed response to the remote clipboard. |
| Codex | Ctrl+G | Edit the prompt in VISUAL or EDITOR. Save and exit to return. |
| Codex | Ctrl+L | Clear the terminal view while keeping the session. This may be disabled during a task. |
| Edit input | Ctrl+A / Ctrl+E | Move to the start or end of the line. |
| Edit input | Ctrl+U / Ctrl+K | Delete text before or after the cursor on the current line. Some programs use Ctrl+U for the entire line. |
| Edit input | Ctrl+W / Alt+Backspace | Delete the previous word. |
| Edit input | Alt+D | Delete the following word. |
| Edit input | Ctrl+Y | Restore the last cut text in editors that support it. |
| Edit input | Backspace / Delete | Delete the previous or following character. |
| Navigate | ↑ / ↓ | Move a selection or cursor, or browse input history. |
| Navigate | ← / → | Move the cursor left or right. |
| Navigate | Shift+← / Shift+→ | Extend a selection where supported by the foreground program. |
| Navigate | Ctrl+← / Ctrl+→ | Move left or right by word. |
| Navigate | Alt+B / Alt+F | Move backward or forward by word in common terminal bindings. |
| Navigate | Home / End | Move to the ends of a line or list. |
| Navigate | PageUp / PageDown | Page through a list or history view that accepts these keys. |
| Navigate | Shift+Tab | Navigate backward or switch modes as defined by the program. |
| Remote clipboard | Ctrl+Shift+V | Paste text from the remote system clipboard. |
| Remote clipboard | Ctrl+V | Paste a clipboard image in Codex when both program and clipboard support it. |
| Session control | Ctrl+C | May clear input, interrupt or exit. Requires confirmation. |
| Session control | Ctrl+D | Delete a character or signal end of input. An empty line may exit the CLI or shell. Requires confirmation. |
| Session control | Ctrl+Z | Suspend the foreground Unix program. Normally resume with `fg` in the shell. Requires confirmation. |
| Session control | Esc → Esc | With an empty input field, edit the previous message and branch. May cancel an operation in another state. Requires confirmation. |

The [shortcut definitions](../panel/public/shortcuts.js) contain 39 sendable entries. After copying a response with Ctrl+O, use **Retrieve text** to read and copy it to your device. To send a local draft choose **Paste text**, then press Enter separately when ready to submit.

Some xterm configurations encode Shift+Enter as Enter. The list provides Ctrl+J as the verified newline shortcut. Fixed Alt editing combinations use an ESC prefix with no interval, compatible with xterm's high-bit Meta mode. They are terminal editing shortcuts. Double Esc sends exactly two Escape keys 80 ms apart, without Enter.

## Sending keys and recovering a connection

Keys use an encrypted data channel when available, or authenticated HTTPS otherwise. The server accepts a fixed allowlist and sends a fixed argument vector. It never parses custom combinations, shell commands or arbitrary sequences. Only one input operation runs at a time. Disconnects, timeouts, unknown outcomes and reconnects do not queue or replay sent keys.

The menu and pending confirmations exist only in memory. Automatic path switching and window resizing wait while the list is open and resume after it closes. Hiding the page, losing focus, disconnecting, taking over, signing out or collapsing input closes the list. Older browsers without the Popover API position the same list with a fallback. It supports arrow keys, Home/End, Tab and Esc, and has touch targets of at least 44 pixels.

The descriptions use the [Codex CLI interactive shortcuts](https://learn.chatgpt.com/docs/developer-commands?surface=cli#interactive-shortcuts) and [external prompt editor documentation](https://learn.chatgpt.com/docs/cli-customization#prompt-editor) for the version above. Native verification captures actual bytes with isolated Xvfb, xterm and private tmux. It sends no test keys to a live Codex task.

## Program paging and returning to live input

On wide screens, tabs, paging and search/copy controls default to the left sidebar, leaving the full terminal height available. Narrow screens use the top toolbar. Switch under **Tools → Interface layout**. The choice belongs to the current browser. [Browser layout](browser-preferences.en.md#tools-and-layout)

**Tools → Program mouse** is off by default. With it off, drag to select text and use the browser context menu to copy. With it on, a mouse-aware program can receive clicks, drags and movement. The wheel has its own policy. Both preferences are shared by all web terminals in the current browser.

When Codex runs in the foreground, the web terminal automatically turns on **Program paging**. It checks the foreground program on first connection, when switching tabs and when attaching a new tab. This also works with Codex started through `systemd-run --pipe` using that terminal for input and output. When Codex exits or the shell returns to the foreground, local history becomes active again. On the same tab, including across a reconnect, a manual choice persists for that run of Codex.

With program paging off, the wheel scrolls local history. With it on, choose **Tools → Mouse wheel during program paging**:

- **Auto** uses the program's native wheel if available. The browser sends SGR mouse events and tmux can forward them using the foreground program's protocol. If the program has not enabled a usable mouse mode, the toolbar explains the fallback and the wheel sends PageUp/PageDown.
- **Native program scrolling** sends wheel input if the program can receive it. Otherwise the wheel pauses. The page-up and page-down buttons remain available.
- **PageUp / PageDown** sends fixed page keys for programs that work better a page at a time.

New browsers default to Auto. On upgrade, an existing saved “program mouse off” setting initially maps to key-based paging. You can switch the wheel to Auto independently. Each paging button sends one keypress. In key-based mode the wheel is limited to one keypress every 160 ms, as is touch swiping during program paging. Scrolling in a frozen snapshot stays local.

**Find and copy** keeps its toolbar and query when you change the paging mode, page or return to live output. Collapse it explicitly, change terminals or leave the terminal view to close it. Opening the toolbar alone leaves typing enabled. A history snapshot pauses editing while live output continues to arrive and render. Returning to live output restores input and can keep the toolbar open.

If you have scrolled into history or paged inside the program, the **first Enter** in the terminal or input helper returns to live output and focuses terminal input. After program paging it also attempts to send Ctrl+End once. Holding that first Enter only returns to live output. Release it and press Enter again to submit. Enter in the search field still finds the next match. During IME composition it still confirms the candidate.

With program paging on, the page buttons send one key each and show the program's screen even at a local snapshot boundary. Enter in the find field, Previous and Next search the currently loaded contents using the existing query. Copy and download also read current content. Scrolling, paging with the keyboard, searching and copying inside a frozen snapshot send no input to the program. With program paging off, the buttons move through local history. Changing modes cancels pending history reads so late results cannot overwrite the current view.

After enabling program paging or sending a page key, **Return to live** sends one `Ctrl+End` (`ESC [ 1 ; 5 F`) and preserves the paging setting. It never loops over PageDown, appends Enter or interrupts the task with Esc. The return control stays available if you turn off paging or open a local search snapshot. Its state lives in the current terminal page and clears when you change targets. Reconnecting never sends a key automatically. If sending fails, the page tells you to try again after the connection recovers.

Codex 0.166.0 maps `Ctrl+End` to the newest output in its transcript view. Plain End moves to the end of the editor line. Other programs and custom bindings determine their own behavior. The project does not edit Codex configuration. [Codex transcript input source](https://github.com/openai/codex/blob/rust-v0.166.0/codex-rs/tui/src/transcript_view/input.rs)

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)
