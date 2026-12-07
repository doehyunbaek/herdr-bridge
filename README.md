# Herdr Core Bridge

**Persistent AI Coding Agent Terminal Manager & Live Session Monitor for VS Code** (`herdr-core` / `hc`)

[![Open VSX Version](https://img.shields.io/open-vsx/v/lucacicii/herdr-core-bridge?label=Open%20VSX&color=3b82f6)](https://open-vsx.org/extension/lucacicii/herdr-core-bridge)
[![Open VSX Downloads](https://img.shields.io/open-vsx/dt/lucacicii/herdr-core-bridge?label=Downloads&color=10b981)](https://open-vsx.org/extension/lucacicii/herdr-core-bridge)
[![VS Code Marketplace](https://img.shields.io/visual-studio-marketplace/v/lucacicii.herdr-core-bridge?label=VS%20Code%20Marketplace&color=007acc)](https://marketplace.visualstudio.com/items?itemName=lucacicii.herdr-core-bridge)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/lucacicii/herdr-bridge/blob/main/LICENSE)

[English](#english) | [中文](#中文)

---

## English

**Herdr Core Bridge** connects VS Code (and VS Code-based IDEs like Cursor and Antigravity IDE) directly to **[herdr-core (`hc`)](https://github.com/lucacicii/herdr-bridge)** — giving you a unified sidebar to monitor live AI coding agent sessions (**Claude Code**, **OpenAI Codex CLI**, **Antigravity CLI `agy`**, **OMP**, **Pi**, **OpenCode**, **Cursor CLI**, **Grok**, **Prime**), organize persistent PTYs into **Herdr Spaces**, manage **remote SSH machines**, attach terminals in **VS Code Native** or **XTerm Webview** mode, and send `@path#L` code references straight from the editor.

### Why Herdr Core Bridge?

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

**Herdr Core Bridge** and **[Agent Resume Panel](https://github.com/lucacicii/agent-resume-panel)** ([Marketplace](https://marketplace.visualstudio.com/items?itemName=lucacicii.agent-resume-panel-v2) · [Open VSX](https://open-vsx.org/extension/lucacicii/agent-resume-panel-v2)) form a complementary pair in VS Code:

- **Herdr Core Bridge** manages **live runtime terminals, SSH machines & Spaces** (`hc` daemon, live `working`/`blocked`/`done`/`idle` states, Native & XTerm Webview PTY attach, `@path#L` editor references).
- **Agent Resume Panel** manages **session history, GTD & knowledge** (indexed transcripts across Codex, Claude Code, Antigravity, Grok, OpenCode, Pi, Prime Agent, OMP, Cursor; Markdown notes; LLM Summarize / Auto Rename / Handoff).

When both extensions are installed, they automatically connect via an in-editor extension API:

- **Readable Dynamic Session Titles**: Herdr Core Bridge displays matched session titles from Agent Resume Panel across sidebar views, Native terminal tabs, and Webview panels — updating dynamically on `/new`, `/clear`, or auto-rename.
- **One-Click Context Actions**: Right-click any terminal in Herdr Bridge to **Preview**, **Open Note**, or **Set GTD Status** directly in Agent Resume Panel.
- **Manual Link / Unlink**: Right-click any terminal to **Link Terminal to Agent Resume Session...** or unlink it with conflict protection.
- **Seamless Resume & Dispatch**: Agent Resume Panel displays live Herdr status badges in its tree views, auto-resumes Herdr-tracked sessions through Herdr Core Bridge, and syncs project aliases to Herdr Space names.

### Configuration

In a VS Code Remote window, new Bridge terminals on the extension host inherit the VS Code `code` CLI path and IPC hook when available. This does not change terminals that are already running or terminals launched on another `hc` machine.

- `herdrBridge.sidebarViewMode`: Sidebar presentation (`"webview"`, `"tree"`, or `"both"`).
- `herdrBridge.terminalMode`: Default terminal mode (`"native"` or `"webview"`).
- `herdrBridge.socketPath`: Custom `hc` Unix socket path (defaults to `HC_SOCKET` or `~/.local/state/herdr-core/default/default.sock`).
- `herdrBridge.autoStartDaemon`: Automatically start `hc server start` when installed (default `true`).
- `herdrBridge.historyLines`: Scrollback history lines requested on attach (default `1000`).
- `herdrBridge.notifications`: Agent session transition notifications (`"all"`, `"attentionOnly"`, or `"off"`).

### FAQ

- **How do I install `herdr-core` (`hc`)?**  
  Click **Install herdr-core** in the sidebar connection bar or run `Herdr Bridge: Install herdr-core` from the Command Palette.
- **Can I keep terminals running when I close VS Code?**  
  Yes. `hc` hosts all PTYs out-of-process. Reopening VS Code automatically reconnects and restores your open Native Herdr terminals.
- **Can I monitor remote SSH agents in the same sidebar?**  
  Yes. Open **Herdr Bridge Settings → Machines** (or run `Herdr Bridge: Add Remote Machine`) to add hosts from `~/.ssh/config` and launch remote terminals.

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

---

## 中文

**Herdr Core Bridge** 在 VS Code（以及 Cursor、Antigravity IDE 等编辑器）中直接连接本地 **`herdr-core`（`hc`）** 守护进程 —— 提供统一侧边栏实时监控 AI Coding Agent 会话状态（支持 **Claude Code**、**Codex**、**Antigravity `agy`**、**OMP**、**Pi**、**OpenCode**、**Cursor CLI**、**Grok**、**Prime**），按 **Herdr Spaces** 分组管理持久化 PTY 终端，支持 **远程 SSH 主机**、**Native 原生终端 / XTerm Webview 双模式附着**，以及从编辑器一键发送 `@path#L` 代码引用。

### 核心特性

- **编辑器重启不断连的持久化终端**：所有 PTY 均由 `hc` 守护进程托管，关闭或重载 VS Code 不会中断正在运行的 Agent；重启后自动恢复之前打开的 Native 终端。
- **Agent 会话实时监控与提醒**：自动将运行中的 Agent 会话按 **Needs You**（需审批/报错）、**Working**、**Done**、**Idle** 分组，提供 Activity Bar 角标、状态栏汇总及状态跃迁弹窗通知。
- **动态会话标题绑定（支持新建与 `/new` / `/clear` 自动切换）**：自动探测每个终端内正在运行的真实会话（支持 `omp` TTY 记录、`claude` PID 会话文件、`agy`/`codex`/`pi` 打开文件句柄及 `/new` 基线增量追踪），并实时同步更新侧边栏、Native 终端标签页与 XTerm Webview 面板标题。
- **Herdr Spaces 与工作区同步**：与 `Herdr.app` 的 Spaces 实时双向同步（`herdr.space`），支持新建/重命名 Space、在指定 Space 内启动终端以及收编未归属终端。
- **远程 SSH 机器管理**：支持自动读取 `~/.ssh/config`、在设置面板与侧边栏直接添加/连接远程机器，并在远程主机上启动持久化终端或管理远程 Spaces。
- **双终端宿主模式无缝切换**：
  - **模式 A（`native`）**：基于 VS Code 原生 `Pseudoterminal` —— 原生快捷键（`Cmd+F`、`Cmd+K`）、自由拖拽分屏、标签页标题动态更新、点击 `path:line` 跳转代码。
  - **模式 B（`webview`）**：内嵌 `@xterm/xterm` 面板 —— 精确同步共享 PTY 尺寸（支持 `Fit: On/Off`）、真实焦点上报、多行 Bracketed Paste、拖入文件自动生成 `@relative/path` 与点击 `path:line` 跳转。
- **编辑器代码引用联动**：在代码编辑区选中内容后右键 **Send Selection to Active Herdr Terminal**，直接将 `@relative/path#Lstart-end` 与代码片段发送至当前活跃 Herdr 终端。

### 与 Agent Resume Panel 配合使用

**Herdr Core Bridge** 与 **[Agent Resume Panel](https://github.com/lucacicii/agent-resume-panel)**（[Marketplace](https://marketplace.visualstudio.com/items?itemName=lucacicii.agent-resume-panel-v2) · [Open VSX](https://open-vsx.org/extension/lucacicii/agent-resume-panel-v2)）在 VS Code 中形成互补联动：

- **Herdr Core Bridge** 负责**运行态终端、SSH 远程机器与 Space 管理**（连接 `hc` 守护进程、实时 `working`/`blocked`/`done`/`idle` 状态、Native 与 XTerm Webview 共享 PTY 附着、发送 `@path#L` 代码引用）。
- **Agent Resume Panel** 负责**历史会话索引、GTD 与知识沉淀**（索引 Codex、Claude Code、Antigravity、Grok、OpenCode、Pi、Prime Agent、OMP、Cursor 历史会话、Markdown 笔记与 LLM 摘要 / 自动重命名 / Handoff）。

同时安装两个扩展时会自动通过内部扩展 API 双向打通：

- **动态可读会话标题同步**：Herdr Core Bridge 会实时匹配 Agent Resume Panel 中的会话标题并展示在侧边栏、Native 终端 Tab 和 Webview 面板上；在终端内新建或执行 `/new` 时自动切换为新会话标题。
- **终端右键快捷操作**：在 Herdr Bridge 终端列表右键即可直接调用 Agent Resume Panel 打开**会话预览**、**Markdown 笔记**或设置 **GTD 状态**。
- **手动关联 / 解除关联**：支持右键将任意终端手动绑定或解绑到指定 Agent Resume 会话，并提供冲突校验保护。
- **无缝恢复与别名同步**：Agent Resume Panel 侧边栏会实时展示 Herdr 运行状态徽标、自动通过 Herdr Core Bridge 恢复会话，并将项目别名自动同步为 Herdr Space 名称。

### 配置项

- `herdrBridge.sidebarViewMode`：侧边栏展示模式（`"webview"`、`"tree"` 或 `"both"`）。
- `herdrBridge.terminalMode`：默认终端模式（`"native"` 或 `"webview"`）。
- `herdrBridge.socketPath`：自定义 `hc` Unix Socket 路径（默认读取 `HC_SOCKET` 或 `~/.local/state/herdr-core/default/default.sock`）。
- `herdrBridge.autoStartDaemon`：当本地已安装 `hc` 时自动执行 `hc server start`（默认 `true`）。
- `herdrBridge.historyLines`：附着终端时拉取的历史回滚行数（默认 `1000`）。
- `herdrBridge.notifications`：Agent 会话状态变化通知级别（`"all"`、`"attentionOnly"` 或 `"off"`）。

### 本地开发

```bash
pnpm install
pnpm run typecheck
pnpm run test
pnpm run build
pnpm run smoke:hc
pnpm run package
pnpm run verify:publish
```

在 VS Code 中打开本项目目录，直接按 `F5` 即可启动 Extension Development Host 进行调试。
