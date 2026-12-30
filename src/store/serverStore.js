// src/store/serverStore.js
import { create } from 'zustand';
import i18n from '../i18n';

// 🔥 自定义排序：数字 > 字母 > 中文
const sortServers = (servers) => {
    return [...servers].sort((a, b) => {
        const nameA = (a.name || '').toLowerCase();
        const nameB = (b.name || '').toLowerCase();
        
        const firstA = nameA.charAt(0);
        const firstB = nameB.charAt(0);
        
        const isNumberA = /[0-9]/.test(firstA);
        const isNumberB = /[0-9]/.test(firstB);
        const isLetterA = /[a-z]/.test(firstA);
        const isLetterB = /[a-z]/.test(firstB);
        
        if (isNumberA && !isNumberB) return -1;
        if (!isNumberA && isNumberB) return 1;
        if (isLetterA && !isLetterB) return -1;
        if (!isLetterA && isLetterB) return 1;
        
        return nameA.localeCompare(nameB, 'zh');
    });
};

const sanitizeServerUpdates = (updates = {}) => {
    const publicUpdates = { ...updates };
    if (updates.password) publicUpdates.hasPassword = true;
    if (updates.clearPassword) publicUpdates.hasPassword = false;
    if (updates.passphrase) publicUpdates.hasPassphrase = true;
    if (updates.clearPassphrase) publicUpdates.hasPassphrase = false;
    delete publicUpdates.password;
    delete publicUpdates.passphrase;
    delete publicUpdates.clearPassword;
    delete publicUpdates.clearPassphrase;
    if (Object.prototype.hasOwnProperty.call(updates, 'connectionOptions')) {
        const options = updates.connectionOptions || {};
        const proxy = options.proxy || {};
        if (proxy.password) publicUpdates.hasProxyPassword = true;
        publicUpdates.connectionOptions = {
            ...options,
            proxy: { ...proxy, password: '' },
        };
    }
    if (updates.clearProxyPassword) publicUpdates.hasProxyPassword = false;
    delete publicUpdates.clearProxyPassword;
    return publicUpdates;
};

const useServerStore = create((set, get) => ({
    servers: [],
    selectedId: null,
    currentServer: null,
    lastConnectedId: null,
    // 未保存的站点编辑草稿：仅保存在当前进程内存中，按 server.id 隔离。
    drafts: {},

    loadServers: async () => {
        try {
            const result = await window.electronAPI.dbGetServers();
            if (result.success) {
                let lastId = null;
                try {
                    lastId = localStorage.getItem('bioslurm_last_server_id');
                } catch (_) {}
                
                const sorted = sortServers(result.data);
                set({ 
                    servers: sorted, 
                    selectedId: null,
                    lastConnectedId: lastId || null,
                });
            }
        } catch (error) {
            console.error('加载服务器列表失败:', error);
        }
    },

    addServer: async (server) => {
        const newServer = {
            name: server.name || i18n.t('finalUi.newSite'),
            host: server.host || '',
            port: server.port || 22,
            username: server.username || '',
            authType: server.authType || 'password',
            privateKeyPath: server.privateKeyPath || '',
            jumpServerId: server.jumpServerId || '',
            connectionOptions: server.connectionOptions || {},
            hasPassword: false,
            hasPassphrase: false,
            hasProxyPassword: false,
        };

        try {
            // The main process encrypts credentials before writing them. The
            // returned server object deliberately never contains plaintext.
            const result = await window.electronAPI.dbAddServer({
                ...newServer,
                password: server.password || '',
                passphrase: server.passphrase || '',
            });
            if (result.success) {
                const savedServer = {
                    ...newServer,
                    id: result.id,
                    hasPassword: Boolean(server.password),
                    hasPassphrase: Boolean(server.passphrase),
                    hasProxyPassword: Boolean(server.connectionOptions?.proxy?.password),
                };
                set((state) => {
                    const newServers = sortServers([...state.servers, savedServer]);
                    return {
                        servers: newServers,
                        selectedId: savedServer.id,
                    };
                });
                return savedServer;
            }
        } catch (error) {
            console.error('添加服务器失败:', error);
        }
        return null;
    },

    updateServerSilent: async (id, updates) => {
        try {
            const result = await window.electronAPI.dbUpdateServer(id, updates);
            if (result.success) {
                const publicUpdates = sanitizeServerUpdates(updates);
                set((state) => ({
                    servers: state.servers.map((s) =>
                        s.id === id ? { ...s, ...publicUpdates } : s
                    ),
                }));
                return true;
            }
            return false;
        } catch (error) {
            console.error('更新服务器失败:', error);
            return false;
        }
    },

    updateServerAndSort: async (id, updates) => {
        try {
            const result = await window.electronAPI.dbUpdateServer(id, updates);
            if (result.success) {
                const publicUpdates = sanitizeServerUpdates(updates);
                set((state) => {
                    const updated = state.servers.map((s) =>
                        s.id === id ? { ...s, ...publicUpdates } : s
                    );
                    const sorted = sortServers(updated);
                    return { servers: sorted };
                });
            }
        } catch (error) {
            console.error('更新服务器失败:', error);
        }
    },

    updateServer: async (id, updates) => {
        const store = get();
        return store.updateServerSilent(id, updates);
    },

    deleteServer: async (id) => {
        try {
            const result = await window.electronAPI.dbDeleteServer(id);
            if (result.success) {
                set((state) => {
                    const remaining = state.servers.filter((s) => s.id !== id);
                    const drafts = { ...(state.drafts || {}) };
                    delete drafts[id];
                    return {
                        servers: remaining,
                        selectedId: state.selectedId === id ? (remaining.length > 0 ? remaining[0].id : null) : state.selectedId,
                        drafts,
                    };
                });
            }
        } catch (error) {
            console.error('删除服务器失败:', error);
        }
    },

    duplicateServer: async (id) => {
        const state = get();
        const server = state.servers.find((s) => s.id === id);
        if (!server) return { success: false, error: '服务器不存在' };
        const sourceDraft = state.drafts?.[id] || null;
        const sourceName = (sourceDraft?.form?.name || server.name || '').trim() || server.name;
        const name = sourceName + i18n.t('finalUi.copySuffix');
        try {
            // Credentials are copied by the main process; the renderer never
            // receives the encrypted or plaintext secret.
            const result = await window.electronAPI.dbDuplicateServer(id, { name });
            if (result?.success && result.id) {
                const savedServer = {
                    ...server,
                    id: result.id,
                    name,
                    lastConnectTime: null,
                    createdAt: undefined,
                    updatedAt: undefined,
                };
                set((current) => {
                    const newServers = sortServers([...current.servers, savedServer]);
                    const drafts = { ...(current.drafts || {}) };
                    if (sourceDraft?.form) {
                        // 复制正在编辑中的站点时，把未保存草稿也带给新副本；
                        // 新副本会显示“修改中”，保存后才写入数据库。
                        drafts[result.id] = {
                            ...sourceDraft,
                            form: {
                                ...sourceDraft.form,
                                name,
                                connectionOptions: sourceDraft.form.connectionOptions || {},
                            },
                        };
                    }
                    return {
                        servers: newServers,
                        selectedId: savedServer.id,
                        drafts,
                    };
                });
                return { success: true, id: result.id };
            }
            const error = result?.error || '复制站点失败';
            console.error('复制服务器失败:', error);
            return { success: false, error };
        } catch (error) {
            console.error('复制服务器失败:', error);
            return { success: false, error: error?.message || String(error) };
        }
    },

    setServerDraft: (id, draft) => {
        if (!id) return;
        set((state) => ({
            drafts: { ...(state.drafts || {}), [id]: draft },
        }));
    },

    clearServerDraft: (id) => {
        if (!id) return;
        set((state) => {
            if (!state.drafts || !Object.prototype.hasOwnProperty.call(state.drafts, id)) return {};
            const drafts = { ...state.drafts };
            delete drafts[id];
            return { drafts };
        });
    },

    selectServer: (id) => {
        set({ selectedId: id });
    },

    setCurrentServer: (server) => {
        set({ currentServer: server });
    },

    setLastConnected: (id) => {
        try {
            localStorage.setItem('bioslurm_last_server_id', id);
        } catch (_) {}
        set({ lastConnectedId: id });
    },
}));

export default useServerStore;
