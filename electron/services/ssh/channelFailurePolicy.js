// 通道级异常 → 受控 SSH 重连的纯策略（便于单测，不依赖 Electron）。
// 目标：多个通道同时异常时快速恢复；单个 SFTP 失败/被禁用绝不误重连。

export const CHANNEL_FAILURE_WINDOW_MS = 15000;
export const CHANNEL_RECONNECT_COOLDOWN_MS = 60000;

// 只匹配明确的传输/通道层错误。不要匹配泛化的 timeout/超时/sftp/stream/
// socket/channel 等单词：普通文件错误里可能包含路径（如 .../sftp_x），
// Agent 的“请求超时”也可能只是大目录慢，不应被误判为断线。
export const CHANNEL_FAILURE_PATTERN = /channel open failure|channel closed|channel failure|channel open timed out|stream closed|stream error|stream destroyed|socket hang up|socket closed|econnreset|econnaborted|econnrefused|etimedout|epipe|enotconn|no response from server|connection lost|connection reset|broken pipe|forwardout.*fail|forward out.*fail|administratively prohibited|not connected|未连接到服务器|连接已断开|连接已关闭|连接已变化|SSH 已断开/i;

export function isChannelFailureMessage(message) {
    return !!message && CHANNEL_FAILURE_PATTERN.test(String(message));
}

/**
 * @param {{at:number, kind:'exec'|'agent'|'sftp', message:string}[]} events
 */
export function decideChannelReconnect(events) {
    const list = Array.isArray(events) ? events : [];
    const kinds = new Set(list.map((e) => e.kind));
    const execCount = list.filter((e) => e.kind === 'exec').length;
    const agentCount = list.filter((e) => e.kind === 'agent').length;
    // 只有 EXEC 与 Agent 两类通道同时异常，或同类持续失败才重连。
    // SFTP 单独失败（例如服务器禁用 SFTP）永远不参与触发。
    const shouldReconnect = (execCount >= 1 && agentCount >= 1)
        || execCount >= 3
        || agentCount >= 3;
    return {
        shouldReconnect,
        kinds: [...kinds],
        execCount,
        agentCount,
    };
}
