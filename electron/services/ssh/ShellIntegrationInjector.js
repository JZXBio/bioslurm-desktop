// electron/services/ssh/ShellIntegrationInjector.js

const OSC633_SCRIPT = `
__bioslurm_emit() { printf "\\033]%s\\033\\\\" "$1"; }
__bioslurm_hex() { printf "%s" "$1" | od -An -tx1 -v 2>/dev/null | tr -d " \\n"; }

if [ -n "$BASH_VERSION" ]; then
  __bioslurm_in_prompt=0
  __bioslurm_injecting=0

  __bioslurm_preexec() {
    if [ "$__bioslurm_injecting" = "1" ]; then
      return
    fi
    if [ -z "$BASH_COMMAND" ]; then
      return
    fi
    case "$BASH_COMMAND" in
      __bioslurm_*) return ;;
    esac
    case "$BASH_COMMAND" in
      __bioslurm_*=*) return ;;
    esac
    if [ "$__bioslurm_in_prompt" = "1" ]; then
      return
    fi
    __bioslurm_emit "633;E;$(__bioslurm_hex "$BASH_COMMAND")"
    __bioslurm_emit "133;C"
  }

  __bioslurm_post() {
    __bioslurm_ec=$?
    __bioslurm_emit "133;D;$__bioslurm_ec"
    __bioslurm_emit "633;D;$__bioslurm_ec"
    __bioslurm_emit "633;P;Cwd=$PWD"
    __bioslurm_emit "133;A"
  }

  __bioslurm_prompt_wrapper() {
    __bioslurm_post
    if [ -n "$__bioslurm_original_prompt" ]; then
      eval "$__bioslurm_original_prompt"
    fi
  }

  __bioslurm_original_prompt="$PROMPT_COMMAND"
  PROMPT_COMMAND="__bioslurm_in_prompt=1; __bioslurm_prompt_wrapper; __bioslurm_in_prompt=0"
  trap '__bioslurm_preexec' DEBUG
elif [ -n "$ZSH_VERSION" ]; then
  __bioslurm_preexec() {
    __bioslurm_emit "633;E;$(__bioslurm_hex "$1")"
    __bioslurm_emit "133;C"
  }
  __bioslurm_precmd() {
    __bioslurm_ec=$?
    __bioslurm_emit "133;D;$__bioslurm_ec"
    __bioslurm_emit "633;D;$__bioslurm_ec"
    __bioslurm_emit "633;P;Cwd=$PWD"
    __bioslurm_emit "133;A"
  }
  autoload -Uz add-zsh-hook >/dev/null 2>&1
  add-zsh-hook preexec __bioslurm_preexec >/dev/null 2>&1
  add-zsh-hook precmd __bioslurm_precmd >/dev/null 2>&1
fi

__bioslurm_emit "633;P;Ready=1;Shell=$([ -n "$ZSH_VERSION" ] && echo zsh || echo bash)"
`.trim();

/**
 * 生成注入到 pty stdin 的字符串
 * @param {string} shellType  'bash' | 'zsh'
 */
export function getShellIntegrationWrite(shellType = 'bash') {
    const b64 = Buffer.from(OSC633_SCRIPT, 'utf8').toString('base64');

    if (shellType === 'zsh') {
        return (
            '__bioslurm_injecting=1; ' +
            'stty -echo; ' +
            `echo '${b64}' | base64 -d > /tmp/.bioslurm_si.sh 2>/dev/null; ` +
            '. /tmp/.bioslurm_si.sh 2>/dev/null; ' +
            'rm -f /tmp/.bioslurm_si.sh 2>/dev/null; ' +
            'stty echo; ' +
            '__bioslurm_injecting=0; ' +
            'printf "\\033[H\\033[2J" ; ' +
            '\r'
        );
    }

    return (
        '__bioslurm_injecting=1; ' +
        'stty -echo; ' +
        `echo '${b64}' | base64 -d > /tmp/.bioslurm_si.sh 2>/dev/null; ` +
        '. /tmp/.bioslurm_si.sh 2>/dev/null; ' +
        'rm -f /tmp/.bioslurm_si.sh 2>/dev/null; ' +
        'stty echo; ' +
        '__bioslurm_injecting=0; ' +
        'clear\r'
    );
}

export function getShellIntegrationScript() {
    return OSC633_SCRIPT;
}