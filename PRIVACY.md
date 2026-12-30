# Privacy Policy

Last updated: 2026-12-14

codex-sharedev is a local development plugin. It runs a local MCP server and invokes the locally installed ShareDev CLI inside the workspace you choose in Codex.

## Data handled by the plugin

The plugin may read or write:

- the current Codex workspace and tenant project directories;
- local `.sharedev`, `.codex`, `settings.json`, profile, kit, skill, and link metadata;
- the command-line arguments you ask Codex to run through the ShareDev CLI;
- the authorization link and device code returned by the ShareDev Web authorization flow;
- local login state maintained by the ShareDev CLI.

## Network access

The plugin checks the public `jenpeng/codex-sharedev` GitHub repository for version information. It also invokes the locally installed ShareDev CLI, which communicates with the ShareCRM endpoint configured for the active tenant.

## Data sharing

The plugin does not send workspace contents to the plugin author. Any data sent to ShareCRM endpoints is determined by the ShareDev CLI commands you ask Codex to execute.

## Data retention and deletion

The plugin does not operate a separate cloud database. Local files remain under your control and can be deleted from the workspace and Codex configuration. Login tokens are managed by the ShareDev CLI on the local machine.

## Contact

For privacy questions, open an issue at <https://github.com/jenpeng/codex-sharedev/issues>.
