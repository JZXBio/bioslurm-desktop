// electron/services/ssh/connection/connectionOptions.js
//
// Normalized, forward-compatible connection options for a saved SSH site.
// This module is intentionally free of Electron imports so it can be unit
// tested and reused from the main process without pulling in UI/runtime state.
//
// Stored representation (database JSON):
//   { ..., proxy: { ..., passwordEnc: "<credentialStore-encrypted>" } }
// Runtime representation (used while connecting):
//   { ..., proxy: { ..., password: "<plaintext>" } }
// Public representation (sent to renderer):
//   { ..., proxy: { ..., password: "" }, hasProxyPassword: boolean }

export const CONNECTION_OPTIONS_VERSION = 1;

export const AGENT_TYPES = Object.freeze(['openSSH', 'pageant', 'xagent']);
export const PROXY_TYPES = Object.freeze(['none', 'http', 'socks4', 'socks5', 'command']);
export const KNOWN_HOSTS_POLICIES = Object.freeze(['off', 'accept-new', 'strict']);
export const PORT_FORWARD_TYPES = Object.freeze(['local', 'remote', 'dynamic']);

const MAX_SCRIPT_STEPS = 64;
const MAX_PORT_FORWARDS = 32;
const MAX_TEXT_SHORT = 1024;
const MAX_TEXT_LONG = 8192;
const MAX_COMMAND = 8192;

function asString(value, maxLength = MAX_TEXT_SHORT) {
    if (value === undefined || value === null) return '';
    let text = String(value);
    if (text.length > maxLength) text = text.slice(0, maxLength);
    return text;
}

function asBool(value, fallback = false) {
    return typeof value === 'boolean' ? value : fallback;
}

function asPort(value, fallback = 0) {
    if (value === '' || value === null || value === undefined) return fallback;
    const port = Number(value);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return fallback;
    return port;
}

function asInt(value, fallback, min, max) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    const rounded = Math.trunc(n);
    if (rounded < min || rounded > max) return fallback;
    return rounded;
}

export function parseStoredConnectionOptions(raw) {
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try {
        const parsed = JSON.parse(String(raw));
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
        return {};
    }
}

export function getDefaultConnectionOptions() {
    return {
        version: CONNECTION_OPTIONS_VERSION,
        agent: { type: 'openSSH' },
        proxy: {
            type: 'none',
            host: '',
            port: 0,
            username: '',
            command: '',
        },
        knownHosts: {
            // Opt-in: preserve the legacy behavior (accept any host key) unless
            // the user enables known_hosts verification for this site.
            policy: 'off',
            file: '',
        },
        forwarding: {
            agent: false,
            x11: false,
            x11Display: 'localhost:0',
            zmodem: false,
        },
        loginScript: {
            enabled: false,
            steps: [],
        },
        portForwards: [],
    };
}

function normalizeLoginSteps(rawSteps) {
    if (!Array.isArray(rawSteps)) return [];
    return rawSteps
        .slice(0, MAX_SCRIPT_STEPS)
        .map((step) => {
            if (!step || typeof step !== 'object') return null;
            const expect = asString(step.expect, MAX_TEXT_LONG);
            const send = asString(step.send, MAX_TEXT_LONG);
            if (!expect && !send) return null;
            return {
                name: asString(step.name, 128),
                expect,
                send,
                isRegex: asBool(step.isRegex, false),
                caseSensitive: asBool(step.caseSensitive, false),
                appendEnter: asBool(step.appendEnter, true),
                timeoutMs: (() => {
                    const t = Number(step.timeoutMs);
                    return Number.isFinite(t) ? Math.max(1000, Math.min(300000, Math.trunc(t))) : 15000;
                })(),
            };
        })
        .filter(Boolean);
}

function normalizePortForwards(rawForwards) {
    if (!Array.isArray(rawForwards)) return [];
    const used = new Set();
    const result = [];
    for (const item of rawForwards.slice(0, MAX_PORT_FORWARDS)) {
        if (!item || typeof item !== 'object') continue;
        const type = PORT_FORWARD_TYPES.includes(item.type) ? item.type : 'local';
        const localPort = asPort(item.localPort, 0);
        const remotePort = type === 'dynamic' ? 0 : asPort(item.remotePort, 0);
        if (!localPort) continue;
        if (type !== 'dynamic' && !remotePort) continue;
        let id = asString(item.id, 128) || `pf_${Date.now()}_${result.length}`;
        while (used.has(id)) id = `${id}_${result.length}`;
        used.add(id);
        result.push({
            id,
            type,
            localHost: asString(item.localHost, 255) || '127.0.0.1',
            localPort,
            remoteHost: type === 'dynamic' ? '' : (asString(item.remoteHost, 255) || '127.0.0.1'),
            remotePort,
            autoStart: asBool(item.autoStart, false),
        });
    }
    return result;
}

/**
 * Canonical non-secret shape, with `proxy.password` normalized from plaintext
 * input when present. Stored encrypted passwords are deliberately not copied
 * into this shape; use `resolveStoredConnectionSecrets()` for connection use.
 */
export function normalizeConnectionOptions(raw = {}) {
    const input = raw && typeof raw === 'object' ? raw : {};
    const agentInput = input.agent && typeof input.agent === 'object' ? input.agent : {};
    const proxyInput = input.proxy && typeof input.proxy === 'object' ? input.proxy : {};
    const knownHostsInput = input.knownHosts && typeof input.knownHosts === 'object' ? input.knownHosts : {};
    const forwardingInput = input.forwarding && typeof input.forwarding === 'object' ? input.forwarding : {};
    const loginScriptInput = input.loginScript && typeof input.loginScript === 'object' ? input.loginScript : {};

    const agentType = AGENT_TYPES.includes(agentInput.type) ? agentInput.type : 'openSSH';
    const proxyType = PROXY_TYPES.includes(proxyInput.type) ? proxyInput.type : 'none';
    const rawKnownHostsPolicy = knownHostsInput.policy === 'auto'
        ? 'accept-new'
        : knownHostsInput.policy;
    const knownHostsPolicy = KNOWN_HOSTS_POLICIES.includes(rawKnownHostsPolicy)
        ? rawKnownHostsPolicy
        : 'off';

    return {
        version: CONNECTION_OPTIONS_VERSION,
        agent: { type: agentType },
        proxy: {
            type: proxyType,
            host: asString(proxyInput.host, 255),
            port: asPort(proxyInput.port, 0),
            username: asString(proxyInput.username, 255),
            password: asString(proxyInput.password, MAX_TEXT_SHORT),
            command: asString(proxyInput.command, MAX_COMMAND),
        },
        knownHosts: {
            policy: knownHostsPolicy,
            file: asString(knownHostsInput.file, 1024),
        },
        forwarding: {
            agent: asBool(forwardingInput.agent, false),
            x11: asBool(forwardingInput.x11, false),
            x11Display: asString(forwardingInput.x11Display, 255) || 'localhost:0',
            zmodem: asBool(forwardingInput.zmodem, false),
        },
        loginScript: {
            enabled: asBool(loginScriptInput.enabled, false),
            steps: normalizeLoginSteps(loginScriptInput.steps),
        },
        portForwards: normalizePortForwards(input.portForwards),
    };
}

/**
 * Prepare a JSON-ready stored object, encrypting `proxy.password` when a new
 * plaintext password was supplied. An empty password keeps the existing saved
 * one unless `clearProxyPassword` is explicitly requested.
 */
export function prepareStoredConnectionOptions({
    incoming = {},
    existingStored = null,
    encryptSecret,
    clearProxyPassword = false,
} = {}) {
    const incomingInput = typeof incoming === 'string'
        ? parseStoredConnectionOptions(incoming)
        : incoming;
    const base = normalizeConnectionOptions(incomingInput);
    const existing = parseStoredConnectionOptions(existingStored);
    const existingEnc = asString(existing?.proxy?.passwordEnc, MAX_TEXT_LONG);

    let passwordEnc = existingEnc;
    if (clearProxyPassword) {
        passwordEnc = '';
    } else if (base.proxy.password) {
        if (typeof encryptSecret !== 'function') {
            throw new Error('无法保存代理密码：缺少加密组件');
        }
        passwordEnc = encryptSecret(base.proxy.password);
    }

    const proxy = { ...base.proxy };
    delete proxy.password;
    if (passwordEnc) proxy.passwordEnc = passwordEnc;

    return { ...base, proxy };
}

/**
 * Strip encrypted secrets and expose only a `hasProxyPassword` hint for the UI.
 */
export function sanitizeStoredConnectionOptions(raw) {
    const stored = parseStoredConnectionOptions(raw);
    const options = normalizeConnectionOptions(stored);
    const hasProxyPassword = Boolean(asString(stored?.proxy?.passwordEnc, MAX_TEXT_LONG));
    return { options, hasProxyPassword };
}

/**
 * Build the runtime options for a connection, decrypting the saved proxy
 * password. Decryption failures propagate so callers can surface a clear error
 * instead of silently connecting without the proxy password.
 */
export function resolveStoredConnectionSecrets(raw, { decryptSecret } = {}) {
    const stored = parseStoredConnectionOptions(raw);
    const options = normalizeConnectionOptions(stored);
    const encrypted = asString(stored?.proxy?.passwordEnc, MAX_TEXT_LONG);
    if (encrypted) {
        if (typeof decryptSecret !== 'function') {
            throw new Error('无法读取代理密码：缺少解密组件');
        }
        const password = decryptSecret(encrypted, 'SSH 代理密码');
        if (password) options.proxy.password = password;
    }
    return options;
}

export function getConnectionOptionsSummary(options) {
    const opts = normalizeConnectionOptions(options);
    const parts = [];
    if (opts.proxy.type !== 'none') parts.push(`proxy:${opts.proxy.type}`);
    if (opts.knownHosts.policy !== 'off') parts.push(`known_hosts:${opts.knownHosts.policy}`);
    if (opts.forwarding.agent) parts.push('agent-forward');
    if (opts.forwarding.x11) parts.push('x11');
    if (opts.forwarding.zmodem) parts.push('zmodem');
    if (opts.loginScript.enabled) parts.push(`login-script:${opts.loginScript.steps.length}`);
    if (opts.portForwards.length) parts.push(`forwards:${opts.portForwards.length}`);
    return parts.join(', ');
}
