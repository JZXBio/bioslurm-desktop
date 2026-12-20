// electron/services/ssh/ShellIntegrationInstaller.js
//
// Installs BioSlurm's shell startup files under the user's existing
// ~/.bioslurm directory (the same directory used by the remote Agent).
// Nothing outside ~/.bioslurm is created or modified.
//
//   ~/.bioslurm/shell-integration/v1/
//     integration.sh
//     bash-init.sh
//     zdotdir/{.zshenv,.zshrc,.zprofile,.zlogin}
//
// bash is started with:  bash --init-file <...>/bash-init.sh
// zsh is started with:   ZDOTDIR=<...>/zdotdir USER_ZDOTDIR=<home> zsh -il
//
// The user's own rc files are only read/sourced; they are never edited.

import { getShellIntegrationScript } from './ShellIntegrationInjector.js';

export const SHELL_INTEGRATION_VERSION = 'v1';

function shellSingleQuote(value) {
    return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function normalizeHomeDir(homeDir) {
    const home = String(homeDir || '').trim();
    if (!home || !home.startsWith('/')) {
        throw new Error(`无效的远端家目录: ${homeDir || '(空)'}`);
    }
    return home.replace(/\/+$/, '') || '/';
}

export function getShellIntegrationPaths(homeDir) {
    const home = normalizeHomeDir(homeDir);
    const root = `${home}/.bioslurm/shell-integration`;
    const dir = `${root}/${SHELL_INTEGRATION_VERSION}`;
    const zdotdir = `${dir}/zdotdir`;
    return {
        home,
        root,
        dir,
        integration: `${dir}/integration.sh`,
        bashInit: `${dir}/bash-init.sh`,
        zdotdir,
        zshenv: `${zdotdir}/.zshenv`,
        zshrc: `${zdotdir}/.zshrc`,
        zprofile: `${zdotdir}/.zprofile`,
        zlogin: `${zdotdir}/.zlogin`,
    };
}

// Bash init file passed through `bash --init-file`. It replaces bash's normal
// ~/.bashrc startup, so it reads the user's own profile/rc files first and
// then loads the OSC integration. Nothing here is added to shell history.
const BASH_INIT_SCRIPT = `# BioSlurm shell integration (generated; do not edit)
if [ -n "\${__BIOSLURM_BASH_INIT_LOADED-}" ]; then
  return 0
fi
__BIOSLURM_BASH_INIT_LOADED=1

__bioslurm_si_dir="\${BASH_SOURCE[0]%/*}"
if [ "$__bioslurm_si_dir" = "\${BASH_SOURCE[0]}" ]; then
  __bioslurm_si_dir="."
fi

# Load the user's own startup files exactly as read-only input.
if [ -r "$HOME/.bash_profile" ]; then
  . "$HOME/.bash_profile"
elif [ -r "$HOME/.bash_login" ]; then
  . "$HOME/.bash_login"
elif [ -r "$HOME/.profile" ]; then
  . "$HOME/.profile"
fi
if [ -r "$HOME/.bashrc" ]; then
  . "$HOME/.bashrc"
fi

# The DEBUG trap is suspended for the duration of a sourced file, so capture
# the user's pre-existing trap here (at init-file level) before loading the
# integration script below.
__bioslurm_prev_debug_snapshot="$(trap -p DEBUG 2>/dev/null)"

if [ -r "$__bioslurm_si_dir/integration.sh" ]; then
  . "$__bioslurm_si_dir/integration.sh"
fi
`;

function buildZshenvWrapper() {
    return `# BioSlurm zsh startup wrapper (generated; do not edit)
# Source the user's original .zshenv, then restore the wrapper ZDOTDIR so
# zsh continues through BioSlurm's .zprofile/.zshrc/.zlogin wrappers.
: "\${USER_ZDOTDIR:=$HOME}"
if [ -r "$USER_ZDOTDIR/.zshenv" ]; then
  __bioslurm_saved_zdotdir="$ZDOTDIR"
  ZDOTDIR="$USER_ZDOTDIR"
  if [ "$USER_ZDOTDIR" != "$__bioslurm_saved_zdotdir" ]; then
    . "$USER_ZDOTDIR/.zshenv"
  fi
  USER_ZDOTDIR="$ZDOTDIR"
  ZDOTDIR="$__bioslurm_saved_zdotdir"
  unset __bioslurm_saved_zdotdir
fi
`;
}

function buildZprofileWrapper() {
    return `# BioSlurm zsh login wrapper (generated; do not edit)
if [ -n "\${__BIOSLURM_ZPROFILE_LOADED-}" ]; then
  return 0
fi
__BIOSLURM_ZPROFILE_LOADED=1
: "\${USER_ZDOTDIR:=$HOME}"
if [ -r "$USER_ZDOTDIR/.zprofile" ]; then
  __bioslurm_saved_zdotdir="$ZDOTDIR"
  ZDOTDIR="$USER_ZDOTDIR"
  . "$USER_ZDOTDIR/.zprofile"
  ZDOTDIR="$__bioslurm_saved_zdotdir"
  unset __bioslurm_saved_zdotdir
fi
`;
}

function buildZshrcWrapper(integrationDir) {
    return `# BioSlurm zsh startup wrapper (generated; do not edit)
if [ -n "\${__BIOSLURM_ZSH_RC_LOADED-}" ]; then
  return 0
fi
__BIOSLURM_ZSH_RC_LOADED=1
: "\${USER_ZDOTDIR:=$HOME}"

# zsh defaults HISTFILE to $ZDOTDIR/.zsh_history. Since ZDOTDIR points at this
# wrapper directory, put history back on the user's original history file.
if [ -z "\${HISTFILE-}" ] || [ "\${HISTFILE-}" = "\${ZDOTDIR-}/.zsh_history" ]; then
  HISTFILE="$USER_ZDOTDIR/.zsh_history"
fi

if [ -r "$USER_ZDOTDIR/.zshrc" ]; then
  __bioslurm_saved_zdotdir="$ZDOTDIR"
  ZDOTDIR="$USER_ZDOTDIR"
  . "$USER_ZDOTDIR/.zshrc"
  ZDOTDIR="$__bioslurm_saved_zdotdir"
  unset __bioslurm_saved_zdotdir
fi

__bioslurm_si_dir=${shellSingleQuote(integrationDir)}
if [ -r "$__bioslurm_si_dir/integration.sh" ]; then
  . "$__bioslurm_si_dir/integration.sh"
fi
`;
}

function buildZloginWrapper() {
    return `# BioSlurm zsh login wrapper (generated; do not edit)
if [ -n "\${__BIOSLURM_ZLOGIN_LOADED-}" ]; then
  return 0
fi
__BIOSLURM_ZLOGIN_LOADED=1
: "\${USER_ZDOTDIR:=$HOME}"
if [ -r "$USER_ZDOTDIR/.zlogin" ]; then
  __bioslurm_saved_zdotdir="$ZDOTDIR"
  ZDOTDIR="$USER_ZDOTDIR"
  . "$USER_ZDOTDIR/.zlogin"
  ZDOTDIR="$__bioslurm_saved_zdotdir"
  unset __bioslurm_saved_zdotdir
fi
`;
}

export function buildShellIntegrationFiles(homeDir) {
    const paths = getShellIntegrationPaths(homeDir);
    return {
        paths,
        files: [
            { path: paths.integration, content: getShellIntegrationScript(), mode: 0o600 },
            { path: paths.bashInit, content: BASH_INIT_SCRIPT, mode: 0o600 },
            { path: paths.zshenv, content: buildZshenvWrapper(), mode: 0o600 },
            { path: paths.zshrc, content: buildZshrcWrapper(paths.dir), mode: 0o600 },
            { path: paths.zprofile, content: buildZprofileWrapper(), mode: 0o600 },
            { path: paths.zlogin, content: buildZloginWrapper(), mode: 0o600 },
        ],
    };
}

function agentSupportsPtyEnv(agent) {
    const version = String(agent?.agentInfo?.version || '');
    const match = version.match(/^(\d+)\.(\d+)/);
    if (!match) return false;
    const major = Number(match[1]);
    const minor = Number(match[2]);
    return major > 1 || (major === 1 && minor >= 7);
}

export { agentSupportsPtyEnv };

// One install per connected Agent + home directory. The files are static for
// the lifetime of this app build, so terminal creation only RPCs them once.
const installCache = new WeakMap();

async function installFiles(agent, homeDir) {
    const { paths, files } = buildShellIntegrationFiles(homeDir);
    if (typeof agent?.fsMkdir !== 'function' || typeof agent?.fsWriteFileBase64 !== 'function') {
        throw new Error('当前远端 Agent 不支持写入 shell integration 文件');
    }

    await agent.fsMkdir(paths.dir, true);
    // zdotdir is a nested directory; it must exist before the zsh wrapper
    // files are written (fs.writeFile does not create parent directories).
    await agent.fsMkdir(paths.zdotdir, true);
    // Best-effort hardening; do not fail the terminal if a filesystem ignores chmod.
    for (const dir of [paths.root, paths.dir, paths.zdotdir]) {
        try { await agent.fsChmod?.(dir, 0o700); } catch (_) {}
    }
    for (const file of files) {
        await agent.fsWriteFileBase64(file.path, Buffer.from(file.content, 'utf8').toString('base64'));
        try { await agent.fsChmod?.(file.path, file.mode); } catch (_) {}
    }
    return paths;
}

/**
 * Makes sure the integration files exist under ~/.bioslurm and returns the
 * launch configuration for the requested shell type.
 *
 * Throws on failure; the caller should fall back to a native SSH shell (which
 * creates no files at all).
 */
export async function prepareShellIntegration({ agent, shellType, homeDir }) {
    const paths = getShellIntegrationPaths(homeDir);

    let byHome = installCache.get(agent);
    if (!byHome) {
        byHome = new Map();
        installCache.set(agent, byHome);
    }
    let installPromise = byHome.get(paths.home);
    if (!installPromise) {
        installPromise = installFiles(agent, paths.home);
        byHome.set(paths.home, installPromise);
        installPromise.catch(() => {
            // Allow a later terminal attempt to retry after a transient error.
            if (byHome.get(paths.home) === installPromise) byHome.delete(paths.home);
        });
    }
    await installPromise;

    if (shellType === 'zsh') {
        if (!agentSupportsPtyEnv(agent)) {
            throw new Error('当前远端 Agent 版本不支持传递 ZDOTDIR（需要 Agent 1.7.0+）');
        }
        return {
            shellType,
            args: ['-il'],
            env: {
                ZDOTDIR: paths.zdotdir,
                USER_ZDOTDIR: paths.home,
            },
            paths,
        };
    }

    return {
        shellType: 'bash',
        args: ['--init-file', paths.bashInit],
        env: {},
        paths,
    };
}
