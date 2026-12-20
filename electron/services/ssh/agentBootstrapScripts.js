// electron/services/ssh/agentBootstrapScripts.js
//
// Pure shell-script builders/parsers for Agent bootstrap probes.
//
// On some gateways (e.g. Sangfor aTrust) every new SSH exec channel has a
// large fixed overhead. The old bootstrap opened ~14 channels sequentially.
// These helpers fold the read-only checks into ONE exec channel and fold the
// post-start port polling into ONE wait command.

function marker(name) {
    return `===BIOSLURM_${name}===`;
}

/**
 * One exec channel that returns everything needed to decide whether an
 * existing Agent can be reused and whether the runtime is valid.
 * It also creates the per-client instance directory (needed for upload).
 */
export function buildAgentBootstrapProbe({
    clientId,
    nodeVersion,
    ptyRuntimeVersion,
}) {
    const inst = `$HOME/.bioslurm/instances/${clientId}`;
    const node = `$HOME/.bioslurm/runtime/node-${nodeVersion}/node`;
    const pty = `$HOME/.bioslurm/runtime/node-pty-${ptyRuntimeVersion}`;
    // IMPORTANT: send this as a plain, readable single-line command.
    // Do NOT base64-encode or pipe it through `base64 -d | bash -s`:
    // Sangfor aTrust DLP appears to deep-audit opaque/encoded commands and
    // can stall them for 17–60+ seconds. Keep it simple and auditable.
    return [
        `__d="${inst}"`,
        `mkdir -p "$__d" 2>/dev/null && chmod 700 "$__d" 2>/dev/null || true`,
        `echo "${marker('HOME')}"`,
        `printf "%s\\n" "$HOME"`,
        `echo "${marker('WHOAMI')}"`,
        `whoami 2>/dev/null`,
        `echo "${marker('HOSTNAME')}"`,
        `hostname 2>/dev/null`,
        `echo "${marker('MACHINEID')}"`,
        `cat /etc/machine-id 2>/dev/null || cat /var/lib/dbus/machine-id 2>/dev/null`,
        `echo "${marker('UID')}"`,
        `id -u 2>/dev/null`,
        `echo "${marker('GID')}"`,
        `id -g 2>/dev/null`,
        `echo "${marker('PORT')}"`,
        `if [ -s "$__d/agent.port" ]; then cat "$__d/agent.port" 2>/dev/null; fi`,
        `echo`,
        `echo "${marker('ALIVE')}"`,
        // 只检查 PID 是否存活；不读取 /proc。Agent hello/token 会验证真实身份。
        `__p="$(cut -d: -f1 "$__d/agent.port" 2>/dev/null)"`,
        `if [ -n "$__p" ] && kill -0 "$__p" 2>/dev/null; then echo ALIVE; else echo NOT_ALIVE; fi`,
        `echo "${marker('NODE')}"`,
        `if [ -x "${node}" ]; then "${node}" --version 2>/dev/null; fi`,
        `echo`,
        `echo "${marker('PTY')}"`,
        `if [ -f "${pty}/node_modules/node-pty/package.json" ] && [ -f "${pty}/node_modules/node-pty/build/Release/pty.node" ]; then echo OK; fi`,
        `echo "${marker('END')}"`,
    ].join('; ');
}

export function parseAgentBootstrapProbe(out) {
    const section = (name) => {
        const re = new RegExp(`===${name}===\\r?\\n([\\s\\S]*?)(?=\\r?\\n===|$)`);
        const match = String(out || '').match(re);
        return match ? match[1].trim() : '';
    };
    const homeDir = section('BIOSLURM_HOME');
    const remoteUsername = section('BIOSLURM_WHOAMI');
    const hostname = section('BIOSLURM_HOSTNAME');
    const machineId = section('BIOSLURM_MACHINEID');
    return {
        homeDir,
        portRaw: section('BIOSLURM_PORT'),
        alive: section('BIOSLURM_ALIVE') === 'ALIVE',
        nodeVersion: section('BIOSLURM_NODE'),
        ptyValid: section('BIOSLURM_PTY').includes('OK'),
        userInfo: {
            remoteUsername,
            hostname,
            machineId,
            homeDir,
            uid: parseInt(section('BIOSLURM_UID'), 10) || 0,
            gid: parseInt(section('BIOSLURM_GID'), 10) || 0,
        },
    };
}

/**
 * One exec channel that waits until agent.port exists, contains a complete
 * entry for the expected version, and belongs to this client's live process.
 */
export function buildAgentPortWaitScript({
    portFileAbs,
    clientId,
    agentVersion,
    maxTries = 32,
}) {
    const qp = `'${String(portFileAbs).replace(/'/g, `'\\''`)}'`;
    const qc = `'${String(clientId).replace(/'/g, `'\\''`)}'`;
    const qv = `'${String(agentVersion).replace(/'/g, `'\\''`)}'`;
    return `
__bioslurm_i=0
while [ "$__bioslurm_i" -lt ${Math.max(1, Number(maxTries) || 32)} ]; do
  if [ -s ${qp} ]; then
    __bioslurm_line="$(cat ${qp} 2>/dev/null)"
    __bioslurm_pid="$(printf '%s' "$__bioslurm_line" | cut -d: -f1)"
    __bioslurm_ver="$(printf '%s' "$__bioslurm_line" | cut -d: -f4)"
    if [ -n "$__bioslurm_pid" ] && [ "$__bioslurm_ver" = ${qv} ] && kill -0 "$__bioslurm_pid" 2>/dev/null && tr '\\0' ' ' < "/proc/$__bioslurm_pid/cmdline" 2>/dev/null | grep -F -- '--instance' | grep -Fq -- ${qc}; then
      printf 'FOUND:%s\\n' "$__bioslurm_line"
      exit 0
    fi
  fi
  __bioslurm_i=$((__bioslurm_i + 1))
  sleep 0.25
done
echo WAIT_TIMEOUT
`.trim();
}

export function parseAgentPortWaitOutput(out) {
    const line = String(out || '')
        .split(/\r?\n/)
        .map((item) => item.trim())
        .find((item) => item.startsWith('FOUND:'));
    return line ? line.slice('FOUND:'.length).trim() : '';
}
