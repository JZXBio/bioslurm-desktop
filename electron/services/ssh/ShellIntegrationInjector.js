// electron/services/ssh/ShellIntegrationInjector.js
//
// Shell integration script (OSC 633/133), loaded from the startup files that
// ShellIntegrationInstaller writes under ~/.bioslurm/shell-integration/.
// The parser lives in ShellIntegrationParser.js.
//
// NOTE: The setup no longer writes a temporary script into /tmp and no longer
// touches shell history. Bash loads it through `--init-file`; zsh loads it
// through a wrapper ZDOTDIR.

const OSC633_SCRIPT = `
if [ -n "\${__BIOSLURM_SHELL_INTEGRATION_LOADED-}" ]; then
  return 0
fi
__BIOSLURM_SHELL_INTEGRATION_LOADED=1

__bioslurm_emit() { printf "\\033]%s\\033\\\\" "$1"; }
__bioslurm_hex() { printf "%s" "$1" | od -An -tx1 -v 2>/dev/null | tr -d " \\n"; }

if [ -n "\${BASH_VERSION-}" ]; then
  __bioslurm_in_prompt=0
  # Keep the DEBUG trap installed below from reporting the remaining setup
  # commands (PROMPT_COMMAND assignment etc.) as user commands.
  __bioslurm_injecting=1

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
    __bioslurm_ec="\${1:-$?}"
    __bioslurm_emit "133;D;$__bioslurm_ec"
    __bioslurm_emit "633;D;$__bioslurm_ec"
    __bioslurm_emit "633;P;Cwd=$PWD"
    __bioslurm_emit "133;A"
  }

  # Preserve an existing DEBUG trap (starship, bash-preexec, user hooks ...)
  # instead of silently replacing it. Keep the same quoting-preserving parsing
  # approach that VS Code uses for trap -p.
  __bioslurm_prev_debug_cmd=""
  if [ -n "\${__bioslurm_prev_debug_snapshot+x}" ]; then
    __bioslurm_prev_debug="$__bioslurm_prev_debug_snapshot"
    unset __bioslurm_prev_debug_snapshot
  else
    __bioslurm_prev_debug="$(trap -p DEBUG 2>/dev/null)"
  fi
  if [ -n "$__bioslurm_prev_debug" ]; then
    __bioslurm_debug_terms=()
    eval "__bioslurm_debug_terms=( $__bioslurm_prev_debug )"
    __bioslurm_prev_debug_cmd="\${__bioslurm_debug_terms[2]-}"
    unset __bioslurm_debug_terms
  fi
  unset __bioslurm_prev_debug

  __bioslurm_orig_prompt_is_array=0
  __bioslurm_orig_prompt_array=()
  __bioslurm_orig_prompt=""
  case "$(declare -p PROMPT_COMMAND 2>/dev/null)" in
    "declare -a "*)
      __bioslurm_orig_prompt_array=("\${PROMPT_COMMAND[@]}")
      __bioslurm_orig_prompt_is_array=1
      ;;
    *)
      __bioslurm_orig_prompt="\${PROMPT_COMMAND-}"
      ;;
  esac

  __bioslurm_restore_exit_code() {
    return "$1"
  }

  __bioslurm_run_original_prompt() {
    __bioslurm_prompt_status="\${1:-0}"
    if [ "$__bioslurm_orig_prompt_is_array" = "1" ]; then
      local __bioslurm_pc
      for __bioslurm_pc in "\${__bioslurm_orig_prompt_array[@]}"; do
        if [ -n "$__bioslurm_pc" ]; then
          __bioslurm_restore_exit_code "$__bioslurm_prompt_status"
          eval "$__bioslurm_pc"
        fi
      done
    elif [ -n "$__bioslurm_orig_prompt" ]; then
      __bioslurm_restore_exit_code "$__bioslurm_prompt_status"
      eval "$__bioslurm_orig_prompt"
    fi
  }

  __bioslurm_prompt_wrapper() {
    __bioslurm_status=$?
    __bioslurm_in_prompt=1
    __bioslurm_post "$__bioslurm_status"
    __bioslurm_run_original_prompt "$__bioslurm_status"
    __bioslurm_in_prompt=0
    # A non-zero PROMPT_COMMAND result makes bash redraw the prompt/rerun it.
    return 0
  }

  if [ -z "$__bioslurm_prev_debug_cmd" ]; then
    trap '__bioslurm_preexec' DEBUG
  elif [ "$__bioslurm_prev_debug_cmd" != "__bioslurm_preexec" ] && [ "$__bioslurm_prev_debug_cmd" != "__bioslurm_preexec_all" ]; then
    __bioslurm_preexec_all() {
      __bioslurm_preexec
      eval "$__bioslurm_prev_debug_cmd"
    }
    trap '__bioslurm_preexec_all "$_"' DEBUG
  fi

  unset PROMPT_COMMAND
  PROMPT_COMMAND='__bioslurm_prompt_wrapper'
elif [ -n "\${ZSH_VERSION-}" ]; then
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

__bioslurm_emit "633;P;Ready=1;Shell=$([ -n "\${ZSH_VERSION-}" ] && echo zsh || echo bash)"
if [ -n "\${BASH_VERSION-}" ]; then
  __bioslurm_injecting=0
fi
`.trim();

export function getShellIntegrationScript() {
    return OSC633_SCRIPT;
}
