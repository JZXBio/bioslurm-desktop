// electron/services/ssh/auth/agents.js
//
// Agent selection for authentication and agent forwarding. Pageant is handled
// by ssh2's built-in agent implementation; Xagent uses a separate protocol and
// is intentionally rejected until a dedicated adapter exists.

export const SUPPORTED_AGENT_TYPES = Object.freeze(['openSSH', 'pageant']);

/**
 * Resolve an agent type/options object into the value ssh2's `agent` option
 * expects: the literal 'pageant' or a socket/pipe path.
 */
export function resolveAgentConfig({
    agentType = 'openSSH',
    platform = process.platform,
    env = process.env,
} = {}) {
    if (agentType === 'pageant') {
        if (platform !== 'win32') {
            throw new Error('Pageant 仅支持 Windows');
        }
        return 'pageant';
    }
    if (agentType === 'xagent') {
        throw new Error('Xagent 协议暂未支持；请使用 Pageant 或 OpenSSH Agent，或将密钥导入 OpenSSH Agent');
    }
    const socket = env.SSH_AUTH_SOCK
        || (platform === 'win32' ? '\\\\.\\pipe\\openssh-ssh-agent' : '');
    if (!socket) {
        throw new Error('未找到本机 SSH Agent（SSH_AUTH_SOCK 未设置）');
    }
    return socket;
}

/**
 * Apply agent authentication and/or agent forwarding to an ssh2 connect config.
 * Agent forwarding is only applied to the target connection, never to jump hops.
 */
export function applyAgentOptions(connectConfig, { options = {}, authType = 'password', isJump = false } = {}) {
    const agentType = options?.agent?.type || 'openSSH';
    const wantsAuthAgent = authType === 'agent';
    const wantsForwarding = Boolean(options?.forwarding?.agent) && !isJump;

    if (!wantsAuthAgent && !wantsForwarding) return connectConfig;

    connectConfig.agent = resolveAgentConfig({ agentType });
    if (wantsForwarding) connectConfig.agentForward = true;
    return connectConfig;
}
