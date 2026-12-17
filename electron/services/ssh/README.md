# SSH connection layer (BioSlurm 1.2.0)

This directory keeps the connection layer split by responsibility so new
compatibility work does not turn `SSHConnectionPool.js` into a larger monolith.
Existing orchestration stays where it is; new features are added as focused,
mostly pure-Node modules and wired through the existing pool.

## Layout

```text
electron/
  ipc/ssh/
    connection.js        connect/disconnect orchestration (thin)
    config.js            read-only ~/.ssh/config import IPC
    terminal.js          ...            (existing)
    fileViewer.js        ...            (existing)
  services/ssh/
    SSHConnectionPool.js connection lifecycle, agent/SFTP bootstrap, hooks
    AgentClient.js       remote Agent RPC client
    SSHFileService.js    directory/file metadata
    connection/
      serverConfig.js        saved-site -> runtime config (secrets, jump chain, options)
      connectionOptions.js   normalized options schema + secret storage helpers
      connectConfig.js       one endpoint -> ssh2 Client config (keys/agent/known_hosts)
      frontTransport.js      first-leg stream: HTTP/SOCKS proxy or ProxyCommand
      proxyConnector.js      pure HTTP CONNECT / SOCKS4/4a/5 client
      proxyCommand.js        spawn + Duplex stream with OpenSSH token expansion
      knownHosts.js          known_hosts parser/matcher/atomic writer
      sshConfig.js           ~/.ssh/config parser/resolver (OpenSSH-compatible subset)
      execTransfer.js        exec-channel upload/download (base64/cat, atomic, progress)
      transferFallback.js    SFTP -> EXEC fallback orchestration + error types
      xshellConfig.js        Xshell .xsh parser + batch session loader (read-only)
      x11Forward.js          local X server connection for ssh2 'x11' events
      zmodemTransfer.js      rz/sz detection + transfer (zmodem2, SSH fallback only)
    auth/
      agents.js              OpenSSH Agent / Pageant selection + agent forwarding
      keyLoader.js           OpenSSH/PEM/PPK loader (path normalization, errors)
      ppk.js                 PuTTY PPK v2/v3 parser -> OpenSSH private key
    scripts/
      expectEngine.js        pure PTY expect/state machine (login scripts)
      loginScriptManager.js  pure login-script lifecycle + escape/step helpers
      loginScriptRunner.js   pool-wired singleton (per-terminal scripts)
    forwarding/
      PortForwardManager.js  local / remote / dynamic forward core (injectable deps)
      socks5.js              SOCKS5 handshake helper
      index.js               pool-wired singleton + auto-start/cleanup
  modules/transfer/services/
    remotePlannerExec.js     EXEC fallback for transfer planning/mkdir/cleanup
  src/components/ServerSelect/
    ServerEditor.jsx         site form; opens connection dialogs
    ConnectionAdvancedModal.jsx  proxy / known_hosts / agent forwarding / port forwarding / login script
    SshConfigImportModal.jsx     import a Host alias from ~/.ssh/config
    XshellImportModal.jsx        import a .xsh file or Xshell Sessions directory
  src/i18n/connection.js     advanced-connection strings (10 locales)
```

Login scripts are wired to both the Agent PTY and the SSH fallback terminal:
each new terminal runs the configured steps, and automatic cwd/shell-integration
injection is paused while a script owns the prompt. Script steps are stored in
`connectionOptions.loginScript` (plain JSON today; the UI warns against storing
passwords/OTP secrets there).

SFTP is still preferred. When SFTP cannot be opened (or a transfer fails), the
pool falls back to exec-channel uploads/downloads for Agent bootstrap
(node-pty/node/agent.js) and for file transfers/planning; remote tools such as
`base64`/`cat`/`tar`/`wc`/`mv` are required in that mode, and EXEC fallback
does not support byte-level resume.

`.xsh` import (`XshellImportModal` + `ssh:xsh:list` IPC) maps Host/Port/UserName,
AgentForwarding/ForwardX11 (+Display), ExpectSend login steps and key paths that point to a
readable file. Xshell Password/Passphrase/UserKey key-store entries, Proxy,
RemoteCommand, initial directory and port-forward rules are deliberately not
imported and are reported as warnings.

X11 forwarding (`connection/x11Forward.js` + `forwarding.x11/x11Display`) is
available on the SSH fallback shell: when X11 is enabled, terminals switch from
the Agent PTY to the SSH channel (the Agent PTY cannot request X11), the shell
is opened with `{ x11: true }`, and incoming ssh2 `x11` channels are piped to a
local X server (`localhost:0` → TCP 6000 by default; VcXsrv/Xming must be
running and accept local connections). The SSH server must allow X11 forwarding
and the terminal loses Agent-PTY shell integration while X11 is enabled.

ZMODEM (`forwarding.zmodem`, off by default) also runs on the SSH fallback
terminal because the Agent PTY output is decoded as UTF-8 strings and cannot
carry binary ZMODEM payloads. It auto-detects `sz` (receive; files are written to
the system Downloads folder with sanitized/unique names) and `rz` (send; a local
file picker opens), hides protocol bytes from the terminal, ignores keyboard
input while active, and uses Ctrl+C to cancel. Transfers are implemented in
`zmodemTransfer.js` on top of the pure-JS `zmodem2` package. `.xsh` `AutoZmodem`
is reported as a warning and is not auto-enabled because it would switch
imported sites away from the Agent PTY.

## Conventions

- Pure helpers live outside Electron and take callbacks/paths as inputs; keep
  them free of `app`/`BrowserWindow`/`ssh2` imports where practical so they can
  be tested with plain Node.
- Secrets stay in the main process. `connectionOptions` is a versioned JSON
  column on `server_connect`; only the encrypted `proxy.passwordEnc` is stored,
  and `getAllServers()` strips it and exposes `hasProxyPassword`.
- Runtime options (`resolveStoredConnectionSecrets`) use plaintext only inside
  the main process for the lifetime of a connection.
- Defaults preserve legacy behavior: proxy `none`, known_hosts `off`, login
  script disabled, port forwarding empty. Features are opt-in per site.
- New per-site options belong in `connectionOptions.js` (normalize + secret
  helpers) and are exposed to the UI through the advanced/import dialogs, not
  by adding one database column per feature.
- The first transport leg is the target when there is no jump chain, otherwise
  the outermost jump host. Inner hops are reached through `forwardOut`.
- Known limitations tracked for later: X11 forwarding needs a different PTY
  path (the current terminal runs through the remote Agent); Xagent uses a
  separate agent protocol (Pageant/OpenSSH Agent are supported); login-script
  step content is stored in plain JSON (UI warns not to store passwords/OTP);
  `.xsh` passwords/passphrases and Xshell key-store entries are never imported;
  X11 needs a local X server and an SSH fallback terminal; ZMODEM needs the SSH
  fallback terminal and is tested against a zmodem2 peer rather than lrzsz.
