import { hostname } from 'node:os';
import * as vscode from 'vscode';
import { findHcBinary } from '../hc/detector';
import { KNOWN_AGENT_APPS } from '../hub/sessionMonitor';
import { herdrProfileShellName } from './cliAttach';

const profileName = 'herdr';

// Exit successfully only for identifiable non-agent sessions. On lookup or
// parse failure the caller detaches rather than risking an agent's work.
const shouldEndSessionScript = `import json, os, sys
term = json.load(sys.stdin)
known = set(sys.argv[1:])
status = term.get("status") or {}
foreground = term.get("foreground") or {}
labels = term.get("labels") or {}

def program(value):
    if not value:
        return ""
    return os.path.basename(value.strip().lower()).split(" ", 1)[0]

names = [status.get("app"), term.get("template"), foreground.get("name")]
for argv in (foreground.get("argv"), term.get("argv")):
    if argv:
        names.append(argv[0])
        if program(argv[0]) in {"node", "bun", "deno", "python", "python3"} and len(argv) > 1:
            script = argv[1]
            names.append(os.path.splitext(script)[0])
            if "pi-coding-agent" in script.split("/"):
                names.append("pi")

is_agent = bool(status.get("state") or labels.get("alma.session"))
is_agent = is_agent or any(program(name) in known for name in names)
sys.exit(1 if is_agent or term.get("state") != "live" else 0)`;

// The integrated terminal receives its window's CLI hook and PATH from VS Code.
// hc's daemon starts the actual shell, so send those values explicitly over RPC.
const runSessionScript = `import json, os, subprocess, sys
params = {"cwd": sys.argv[2], "no_parent": True, "rm": True}
hook = os.environ.get("VSCODE_IPC_HOOK_CLI")
if hook:
    params["env"] = {"VSCODE_IPC_HOOK_CLI": hook, "PATH": sys.argv[3]}
request = {"jsonrpc": "2.0", "id": 1, "method": "terminal.run", "params": params}
reply = subprocess.run([sys.argv[1], "connect"], input=json.dumps(request) + "\\n",
                       text=True, stdout=subprocess.PIPE, check=True)
response = json.loads(reply.stdout)
if "error" in response:
    error = response["error"]
    sys.exit((error.get("data") or {}).get("message") or error["message"])
terminal = response["result"]
print(terminal.get("terminal", terminal)["address"])`;

// Run in the integrated terminal so $PWD is VS Code's chosen starting directory.
const launchScript = `set -euo pipefail

export PATH="$PATH:$HOME/.local/bin"
hc="$HERDR_BRIDGE_CLI"
address=$(uv run --no-project python -c "$4" "$hc" "$PWD" "$PATH")
if [[ "$1" == keepRunning ]]; then
  exec "$hc" attach "$address"
fi

cleanup() {
  trap '' HUP INT TERM
  if [[ "$2" == true ]] && ! "$hc" get "$address" --json </dev/null 2>/dev/null | \\
      uv run --no-project python -c "$3" "\${@:5}" >/dev/null 2>&1; then
    return
  fi
  # --rm may have already removed the session if its shell exited normally.
  "$hc" kill "$address" </dev/null >/dev/null 2>&1 || true
}
trap 'cleanup "$@"' EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# Wait in Bash so close signals can trigger cleanup immediately. Explicitly
# pass stdin so the asynchronous attach still has a controlling terminal.
"$hc" attach "$address" <&0 &
wait "$!"`;

function getHerdrTerminalOptions(): vscode.TerminalOptions | undefined {
  const hc = findHcBinary();
  if (!hc) {
    return undefined;
  }
  const config = vscode.workspace.getConfiguration('herdrBridge');
  const behavior = config.get<string>('profileCloseBehavior', 'endSession');
  const keepAgents = config.get<boolean>('profileKeepAgentSessions', true);
  return {
    name: profileName,
    shellPath: '/bin/bash',
    env: { HERDR_BRIDGE_CLI: hc },
    shellArgs: [
      '-c', launchScript, herdrProfileShellName, behavior, String(keepAgents),
      shouldEndSessionScript, runSessionScript, ...KNOWN_AGENT_APPS,
    ],
    isTransient: behavior !== 'keepRunning',
  };
}

export function registerHerdrTerminalProfile(promptToInstallCore: () => Promise<void>): vscode.Disposable {
  return vscode.window.registerTerminalProfileProvider('herdrBridge.herdrTerminal', {
    provideTerminalProfile: () => {
      // VS Code looks for a contributed terminal in the location it requested.
      // Overriding it here can leave the workbench with no instance to focus.
      const options = getHerdrTerminalOptions();
      if (options) {
        return new vscode.TerminalProfile(options);
      }
      void promptToInstallCore();
      return new vscode.TerminalProfile({
        name: profileName,
        shellPath: '/bin/bash',
        shellArgs: ['-c', 'echo "Install herdr-core (hc), then open a new herdr terminal." >&2'],
        isTransient: true,
      });
    },
  });
}

export async function openHerdrTerminalInEditor(promptToInstallCore: () => Promise<void>): Promise<void> {
  const options = getHerdrTerminalOptions();
  if (!options) {
    await promptToInstallCore();
    return;
  }
  vscode.window.createTerminal({ ...options, location: vscode.TerminalLocation.Editor }).show();
}

export async function offerHerdrAsDefaultProfile(state: vscode.Memento): Promise<void> {
  const platform = process.platform === 'darwin' ? 'osx' : process.platform;
  if (platform !== 'osx' && platform !== 'linux') {
    return;
  }

  const config = vscode.workspace.getConfiguration('terminal.integrated');
  const setting = `defaultProfile.${platform}`;
  if (config.inspect<string>(setting)?.globalValue === 'Herdr') {
    await config.update(setting, profileName, vscode.ConfigurationTarget.Global);
    return;
  }

  // VS Code can share extension global state across remote hosts. A prompt
  // shown on one Linux host must not suppress the offer on every Linux host.
  const remote = vscode.env.remoteName;
  const promptKey = `herdrBridge.defaultProfilePromptShown.${platform}${
    remote ? `.${remote}.${hostname()}` : ''
  }`;
  const current = config.get<string | null>(setting);
  const previous = state.get<true | 'accepted' | 'declined'>(promptKey);
  // Removing the default can reopen setup after an acceptance (or an old
  // "shown" flag), but an explicit Keep Current still opts out.
  if (current === profileName || previous === 'declined' || (previous && current)) {
    return;
  }

  const accept = 'Set as Default';
  const decline = 'Keep Current';
  const choice = await vscode.window.showInformationMessage(
    'Set herdr as your default terminal profile? New terminals will use herdr.',
    accept,
    decline
  );
  if (choice === accept) {
    await config.update(setting, profileName, vscode.ConfigurationTarget.Global);
  }
  if (choice === accept) {
    await state.update(promptKey, 'accepted');
  } else if (choice === decline) {
    await state.update(promptKey, 'declined');
  }
}
