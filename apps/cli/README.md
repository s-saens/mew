---
description: "The standalone mew-ide launcher engine packaged in GitHub Releases for curl and PowerShell installers, covering background operation, native Windows daemon parity, login startup, and supervised self-update. Includes the package license."
---

# Mew CLI (Standalone Launcher)

`apps/cli` is the standalone Mew launcher engine bundled into `mew-cli-standalone.tar.gz` on GitHub Releases and invoked by `install.sh` (Linux, macOS, WSL 2), `install.ps1` (native Windows x64), and the Windows setup wizard. Mew does not publish to npmjs.com; use the one-line installers in the [project README](https://github.com/s-saens/mew#get-started).

The launcher prepares Mew (and local Postgres on POSIX/WSL) without asking for configuration, runs Mew in the background, registers login startup, and opens the first-administrator page in your browser.

After installation, both `mew` and `mew-ide` are registered on `PATH` (skip with `MEW_NO_MODIFY_PATH=1` on POSIX/Windows or `-NoModifyPath` in PowerShell; existing unrelated `mew` commands are preserved with a warning), so the same commands work across Linux, macOS, WSL 2, and native Windows:

- `mew` (or `mew-ide`) — list available commands
- `mew start` (or `mew-ide start`) — start Mew or reopen the running instance in your browser
- `mew status` (or `mew-ide status`) — check readiness and URL
- `mew stop` (or `mew-ide stop`) — stop the background instance while preserving data and login startup
- `mew disable-autostart` (or `mew-ide disable-autostart`) — remove Mew's login startup registration (systemd, launchd, WSL Task Scheduler, or Windows Task Scheduler)
- `mew remove` (or `mew uninstall`) — stop Mew, remove login startup, binaries, launchers, PATH entries, and Mew data after interactive confirmation (`--keep-data` preserves accounts, conversations, config, and local Postgres; `--dry-run` previews without changing files; `-y`/`--yes` skips confirmation; workspace folders are never deleted)
- `mew --foreground` — run in the current terminal without backgrounding
- `mew --no-autostart` — skip login registration

On native Windows x64 (`--native-windows`), the launcher supports the same background daemon (over per-user Windows named pipes), login startup (per-user Windows Task Scheduler), and supervised in-app self-update with automatic rollback. Document databases on native Windows require an existing PostgreSQL connection via `DATABASE_URL`. See the [PowerShell installation guide](https://github.com/s-saens/mew/blob/main/docs/guides/getting-started-en.md#install-with-powershell-windows-x64-preview).

When running under the launcher, **Menu → Updates → Update** in Mew downloads and verifies the latest runtime archive, swaps the child host atomically, updates `current-runtime.json`, and rolls back automatically if the new runtime fails to become ready.

After administrator creation, the remote-access popup presents Mewlink, Tailscale, and Cloudflare Tunnel. Return through **Menu → Mewlink**. Provider login remains a browser action; installation does not register remote accounts.

## License

[Mew Source Available License 1.0](LICENSE). Personal and internal business use,
private modifications, and free redistribution under the license are permitted.
Selling Mew or modified versions, or providing paid hosting, managed services,
or SaaS access to them, requires separate written permission. Renaming or
bundling Mew does not remove these restrictions. You may sell your own work
created using Mew.

The project owner retains commercial rights to code they own or are authorized
to license. Third-party licenses and earlier MIT grants remain in effect.
This is source-available software with commercial restrictions.
