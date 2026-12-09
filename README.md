# Herdr

**Persistent AI Coding Agent Terminal Manager & Live Session Monitor for VS Code** (`herdr-core` / `hc`)

[![VS Code Marketplace](https://img.shields.io/visual-studio-marketplace/v/doehyunbaek.herdr?label=VS%20Code%20Marketplace&color=007acc)](https://marketplace.visualstudio.com/items?itemName=doehyunbaek.herdr)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/doehyunbaek/herdr-bridge/blob/main/LICENSE)

This extension is a fork of [lucacicii/herdr-bridge](https://github.com/lucacicii/herdr-bridge).

**Herdr** connects VS Code (and VS Code-based IDEs like Cursor and Antigravity IDE) directly to **[herdr-core (`hc`)](https://github.com/lucacicii/herdr-bridge)** — giving you a unified sidebar to monitor live AI coding agent sessions (**Claude Code**, **OpenAI Codex CLI**, **Antigravity CLI `agy`**, **OMP**, **Pi**, **OpenCode**, **Cursor CLI**, **Grok**, **Prime**), organize persistent PTYs into **Herdr Spaces**, manage **remote SSH machines**, attach terminals in **VS Code Native** or **XTerm Webview** mode, and send `@path#L` code references straight from the editor.

### Why Herdr?

- **Persistent PTYs Across Restarts**: Terminals live inside the `hc` daemon, so closing or reloading VS Code never kills your running coding agents. Native terminals automatically restore on startup.
- **Live Agent Session Monitoring**: Groups active sessions into **Needs You** (blocked/error), **Working**, **Done**, and **Idle** with Activity Bar badges, status bar summaries, and OS notifications when an agent needs approval or finishes.
- **Dynamic Session Title Sync (`/new` & `/clear` Aware)**: Automatically resolves the live session running inside each terminal — including newly created terminals and in-PTY `/new` or `/clear` resets — and updates sidebar labels, Native terminal tabs, and XTerm Webview titles in real time.
- **Herdr Spaces & Workspaces**: Mirrors Spaces from `Herdr.app` (`herdr.space`), lets you create or rename Spaces, launch terminals directly in a Space, and adopt unassigned terminals.
- **Remote SSH Machine Management**: Add, connect, log in, and launch persistent terminals or remote Spaces on SSH hosts directly from the sidebar or Settings UI.
- **Dual Terminal Host Modes**:
  - **Mode A — VS Code Native (`native`)**: Powered by `vscode.Pseudoterminal` with native shortcuts (`Cmd+F`, `Cmd+K`), drag-and-drop panel layout, live tab title updates, and clickable `path:line` links.
  - **Mode B — Embedded XTerm Webview (`webview`)**: Powered by `@xterm/xterm` with exact shared PTY dimension sync (`Fit: On/Off`), real focus tracking, bracketed multi-line paste, file drag-and-drop (`@relative/path`), and `path:line` editor navigation.
- **One-Click Editor Code References**: Select code in any editor and right-click **Send Selection to Active Herdr Terminal** to inject `@relative/path#Lstart-end` with the snippet.

### Supported AI Coding Agents

| Agent | Live Status & Icon | Dynamic Session & `/new` Title Sync | Link / Preview / Notes (with ARP) |
| :--- | :---: | :---: | :---: |
| **OMP (`omp`)** | Yes | Exact TTY tracking (`~/.omp/agent/terminal-sessions`) | Yes |
| **Claude Code (`claude`)** | Yes | Exact PID tracking (`~/.claude/sessions`) | Yes |
| **Antigravity (`agy`)** | Yes | Open conversation DB/lock tracking + baseline | Yes |
| **OpenAI Codex (`codex`)** | Yes | Open rollout FD + `/new` baseline tracking | Yes |
| **Pi (`pi`)** | Yes | Open session FD + `/new` baseline tracking | Yes |
| **OpenCode / Cursor / Grok / Prime** | Yes | `/new` & directory baseline tracking | Yes |

### Works Together with Agent Resume Panel

**Herdr** and **[Agent Resume Panel](https://github.com/lucacicii/agent-resume-panel)** ([Marketplace](https://marketplace.visualstudio.com/items?itemName=lucacicii.agent-resume-panel-v2) · [Open VSX](https://open-vsx.org/extension/lucacicii/agent-resume-panel-v2)) form a complementary pair in VS Code:

- **Herdr** manages **live runtime terminals, SSH machines & Spaces** (`hc` daemon, live `working`/`blocked`/`done`/`idle` states, Native & XTerm Webview PTY attach, `@path#L` editor references).
- **Agent Resume Panel** manages **session history, GTD & knowledge** (indexed transcripts across Codex, Claude Code, Antigravity, Grok, OpenCode, Pi, Prime Agent, OMP, Cursor; Markdown notes; LLM Summarize / Auto Rename / Handoff).

When both extensions are installed, they automatically connect via an in-editor extension API:

- **Readable Dynamic Session Titles**: Herdr displays matched session titles from Agent Resume Panel across sidebar views, Native terminal tabs, and Webview panels — updating dynamically on `/new`, `/clear`, or auto-rename.
- **One-Click Context Actions**: Right-click any terminal in Herdr to **Preview**, **Open Note**, or **Set GTD Status** directly in Agent Resume Panel.
- **Manual Link / Unlink**: Right-click any terminal to **Link Terminal to Agent Resume Session...** or unlink it with conflict protection.
- **Seamless Resume & Dispatch**: Agent Resume Panel displays live Herdr status badges in its tree views, auto-resumes Herdr-tracked sessions through Herdr, and syncs project aliases to Herdr Space names.

### Configuration

In a VS Code Remote window, new Herdr terminals on the extension host inherit the VS Code `code` CLI path and IPC hook when available. This does not change terminals that are already running or terminals launched on another `hc` machine.

- `herdrBridge.sidebarViewMode`: Sidebar presentation (`"webview"`, `"tree"`, or `"both"`).
- `herdrBridge.terminalMode`: Default terminal mode (`"native"` or `"webview"`).
- `herdrBridge.socketPath`: Custom `hc` Unix socket path. Defaults to `HC_SOCKET` when set. On Linux, it checks `$XDG_RUNTIME_DIR` or `/run/user/<uid>` for `herdr-core/default.sock`; the home-directory fallback is `~/.local/state/herdr-core/default/default.sock`.
- `herdrBridge.autoStartDaemon`: Automatically start `hc server start` when installed (default `true`).
- `herdrBridge.historyLines`: Scrollback history lines requested on attach (default `1000`).
- `herdrBridge.notifications`: Agent session transition notifications (`"all"`, `"attentionOnly"`, or `"off"`).

### `herdr` terminal profile

Select **herdr** from the integrated terminal’s **+** dropdown to start a background `herdr-core` session in the terminal’s starting directory and attach to it. The profile follows VS Code’s terminal location; set `"terminal.integrated.defaultLocation": "editor"` to put new terminals in the editor by default, or use **Herdr: New Terminal in Editor** to open just this terminal in an editor tab. On macOS or Linux, the extension offers to make **herdr** your default terminal profile once it detects `hc`, including after a fresh install. If you decline or dismiss the prompt, your current default stays unchanged. You can change it later with **Terminal: Select Default Profile**. On the machine running the terminal, it requires `/bin/bash`, `uv` for JSON parsing, and the `hc` or `herdr-core` CLI on `PATH` or in `~/.local/bin` (the default installer location). If the CLI is missing, the extension offers to install it on the machine running the VS Code workspace, including Remote - SSH hosts. **Install herdr-core** opens an ordinary terminal for the installer, even if **herdr** is your default profile.

In a VS Code Remote window, new **herdr** profile terminals use that window’s `code` CLI and IPC socket, just like ordinary integrated terminals. If a running shell still has an old socket after a reconnect, open a new **herdr** terminal to pick up the current connection.

Closing a **herdr** profile tab ends ordinary shell sessions by default and leaves detected agent sessions running. Under **Herdr Settings → Terminal**, turn off **Keep Agent Sessions Running** (`herdrBridge.profileKeepAgentSessions`) to end agent sessions too, or set **Herdr Profile Close Behavior** to **Keep Running** (`"herdrBridge.profileCloseBehavior": "keepRunning"`) to detach from all sessions. These settings apply to newly opened **herdr** profile terminals, not sessions opened from the sidebar.

### FAQ

- **How do I install `herdr-core` (`hc`)?**  
  Click **Install herdr-core** in the sidebar connection bar or run `Herdr: Install herdr-core (hc)` from the Command Palette.
- **Can I keep terminals running when I close VS Code?**  
  Yes. `hc` hosts all PTYs out-of-process. Reopening VS Code automatically reconnects and restores your open Native Herdr terminals.
- **Can I monitor remote SSH agents in the same sidebar?**  
  Yes. Open **Herdr Settings → Machines** (or run `Herdr: Add Machine`) to add hosts from `~/.ssh/config` and launch remote terminals.

### Development

```bash
pnpm install
pnpm run typecheck
pnpm run test
pnpm run build
pnpm run smoke:hc
pnpm run package
pnpm run verify:publish
```

Press `F5` in VS Code inside this folder to launch the Extension Development Host.
