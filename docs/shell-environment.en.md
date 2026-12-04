# Share a Bash development environment

[简体中文](shell-environment.md) · **English**

Use the same Linux user's development settings in system terminals and the web terminal. Background services continue to use the runtime pinned at deployment. Each session retains its own display, authorization, private tmux and workspace identity.

## Configure the shared environment

Run this command in the node checkout as the user who will develop on it.

```sh
npm run shell:setup
```

This is an explicit change to your shell configuration. Deployment, reconnection and recovery do not run it automatically. The command creates `~/.config/shell/dev-env.sh` and inserts a loader at the start of `~/.bashrc` and the login file Bash actually uses. It checks `.bash_profile`, `.bash_login` and `.profile` in that order. It keeps an existing shared environment file and skips duplicate loaders on repeat runs. Original startup files are backed up under the same names in `~/.config/shell/backups/`. A newly created startup file has no original to back up.

Move your development PATH, proxies, editor, locale and Go/Rust settings from `.profile` and `.bashrc` into the shared file yourself. Remove duplicate declarations from their old locations. The command does not parse arbitrary shell code. Settings left in the old files still run in their usual order and may override shared values. Keep aliases, functions, prompts and interactive tool setup such as nvm and pyenv in `.bashrc` after the loader. If login shells need them, keep your existing logic that sources `.bashrc`.

The shared file must work in `/bin/sh`. Limit it to setting environment variables. Start PATH from an explicit system baseline, then add the absolute paths of tools you have installed. This lets new shells pick up current settings independently of the PATH inherited by a background service. Avoid `$PWD` and repository-relative paths here. Use the [template](../desktop/dev-env.sh) as a starting point. Choose tool versions in your own configuration. The template does not install or upgrade tools, run tasks or activate a project environment.

| Entry | Initialization order |
| --- | --- |
| Login Bash | Login file loader → shared environment → original login setup → `.bashrc` sequence below if sourced |
| Interactive system Bash | `.bashrc` loader → shared environment → interactive settings and tools |
| Primary or auxiliary web terminal | Project initialization → `.bashrc` → shared environment → interactive settings and tools → restore session identity |

Shared declarations may run twice in a login shell. Make them safe to repeat. The template rebuilds the base PATH each time. An exported “already loaded” flag would cause new shells to miss later changes. The web terminal does not run another login file or source `.bashrc` a second time.

## Keep sessions isolated

The web terminal clears the `LC_ALL` forced by the background service, then honors user settings such as `LANG` and `LC_ALL`. An empty `LANG` falls back to `C.UTF-8`. If the project's helper directory exists and is missing from PATH, it is appended at the end. The complete service PATH is not restored at the front.

Keep `HOME`, `DISPLAY`, `WAYLAND_DISPLAY`, `XAUTHORITY`, desktop `XDG_*` variables, `FONTCONFIG_FILE`, `TMUX*`, `WORKSPACE_DIR` and `TRANSFER_DIR` out of the shared file. The web terminal restores its own display, tmux and workspace identity and retains existing XDG paths and desktop session bus. In terminal-only mode, if there is no desktop bus, your `.bashrc` may configure one. Working directories, terminal types and project virtual environments can differ between terminals.

Configuration lives at `$HOME/.config/shell/` independently of the virtual desktop's `XDG_CONFIG_HOME`. Keep personal configuration and proxy credentials out of Git and logs. The repository supplies a credential-free template. There is one shared file and at most four backups with fixed startup filenames, each limited to 64 KiB. The loader skips a shared file over 64 KiB. There is no snapshot queue or history log. Setup validates all targets before making changes and rejects links, nonregular files, files belonging to another user and oversized startup files. It writes through temporary files in the same directory and cleans them up. The backup directory is private to the user. Existing startup files keep their permissions. New configuration and backups use 0600.

## Update and verify

Changes to `desktop/terminal.bashrc` or the shared environment take effect in new terminals. Existing tmux shells and running programs retain their environment. Hosts, the panel, manager and tunnel can stay up. Refreshing or reconnecting the browser attaches to the existing shell. You can source a new configuration yourself in an idle shell. Leave active commands and Codex sessions alone.

Compare a newly opened system Bash session and web Bash session:

```sh
command -v node npm python3 go git codex
node --version
npm --version
python3 --version
```

Compare only installed tools. Terminal-only mode does not require Codex. Check private values locally without posting a full `env` dump. Verify your chosen tools and settings, the original terminal PID and that reconnecting does not rerun initialization. In desktop mode also check that the display, Xauthority and XDG paths still belong to the virtual desktop.

`test/shell-environment.test.mjs` uses real Bash, a temporary HOME and stand-in tools to test configuration protection, login precedence, updates, locale and session isolation. `test/terminal-shell.test.mjs` uses isolated real tmux/Bash to verify primary and auxiliary shells and the survival of existing tasks. These tests leave real Codex sign-in, production browser interactions and connectivity through your proxy for separate verification.

To revert, restore the original startup files from the backup directory. For a new file without a backup, remove only the loader marked by this command. Keep the shared configuration for review. A rollback does not restart the task host.

[Documentation](README.en.md) · [Configuration reference](deployment-config.en.md) · [Operations](operations.en.md)
