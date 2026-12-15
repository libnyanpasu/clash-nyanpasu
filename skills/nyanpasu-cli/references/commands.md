# Command reference

Every command accepts the global flags `--json`, `--context <name>`,
`--transport <auto|socket|http>` and `--config <file>`.

| Command                                                      | Permission       | Effect                                     |
| ------------------------------------------------------------ | ---------------- | ------------------------------------------ |
| `nyanpasu-cli status`                                        | `system:read`    | Core status                                |
| `nyanpasu-cli core version`                                  | `system:read`    | Version the running core reports           |
| `nyanpasu-cli core restart`                                  | `system:write`   | Restarts the core and drops connections    |
| `nyanpasu-cli core switch <core>`                            | `system:write`   | Switches the core and restarts it          |
| `nyanpasu-cli mode get`                                      | `settings:read`  | Core configuration, including the mode     |
| `nyanpasu-cli mode set <rule\|global\|direct>`               | `proxy:write`    | Changes the proxy mode                     |
| `nyanpasu-cli proxy groups`                                  | `proxy:read`     | Proxy groups and selections                |
| `nyanpasu-cli proxy select <group> <proxy>`                  | `proxy:write`    | Selects a proxy in a group                 |
| `nyanpasu-cli proxy test <name>`                             | `proxy:write`    | Latency test of one proxy                  |
| `nyanpasu-cli proxy test <group> --group`                    | `proxy:write`    | Latency test of every proxy in a group     |
| `nyanpasu-cli profile list`                                  | `profile:read`   | Profiles and the active one                |
| `nyanpasu-cli profile use <id>`                              | `profile:write`  | Activates a profile                        |
| `nyanpasu-cli profile update <id>`                           | `profile:write`  | Refreshes a remote profile                 |
| `nyanpasu-cli profile import <url> --name <name>`            | `profile:write`  | Imports a subscription                     |
| `nyanpasu-cli profile show <id>`                             | `profile:read`   | Profile file, which may hold credentials   |
| `nyanpasu-cli sysproxy status`                               | `system:read`    | Operating system proxy                     |
| `nyanpasu-cli sysproxy on`                                   | `system:write`   | Turns the system proxy on                  |
| `nyanpasu-cli tun status`                                    | `settings:read`  | Clash settings, including TUN              |
| `nyanpasu-cli tun off`                                       | `system:write`   | Turns TUN mode off                         |
| `nyanpasu-cli conn list`                                     | `traffic:read`   | Connections                                |
| `nyanpasu-cli conn close <id>`                               | `proxy:write`    | Closes one connection                      |
| `nyanpasu-cli logs tail --level <level> --limit 50`          | `logs:read`      | Latest core log rows                       |
| `nyanpasu-cli traffic`                                       | `traffic:read`   | Traffic summary                            |
| `nyanpasu-cli config get <path>`                             | `settings:read`  | Application settings, or one dotted path   |
| `nyanpasu-cli config patch '<json object>'`                  | `settings:write` | Patches ordinary settings                  |
| `nyanpasu-cli custom-css clear`                              | `settings:write` | Deletes all custom CSS, presets off        |
| `nyanpasu-cli methods`                                       | none             | What this caller may call (`rpc_describe`) |
| `nyanpasu-cli call <method> '<json object>'`                 | per method       | Raw call of any allowed command            |
| `nyanpasu-cli completion bash`                               | none             | Shell completion script                    |
| `nyanpasu-cli install --check`                               | none             | Whether `nyanpasu-cli` is callable by name |
| `nyanpasu-cli skill path`                                    | none             | Folder that holds this skill               |
| `nyanpasu-cli skill status`                                  | none             | Whether each agent has this skill          |
| `nyanpasu-cli skill install --agent <claude\|codex\|agents>` | none             | Links the skill into an agent's folder     |

A permission the caller lacks ends in exit code 4 before anything is sent. A method the
target does not expose ends in exit code 5.

The `remote` commands, such as `nyanpasu-cli remote status`, administer remote access
(the HTTP server, the local socket, tokens and sessions) and work only over the local
socket. They are not part of this skill: run them only when the user asks for one by
name.
