// src/components/Navigate/softwareBase/EditorWindow/saveRegistry.js
// 编辑器保存句柄注册表：编辑器挂载时注册，关闭窗口/保存全部时统一调用。
const handlers = new Map();

export function registerSave(tabId, fn) {
    if (!tabId) return () => {};
    if (typeof fn === 'function') handlers.set(tabId, fn);
    else handlers.delete(tabId);
    return () => {
        // 只有仍然指向自己的时候才删除，避免旧实例的 cleanup 把新实例的句柄删掉
        if (handlers.get(tabId) === fn) handlers.delete(tabId);
    };
}

export function getSaveHandler(tabId) {
    return handlers.get(tabId) || null;
}

export function clearSaveHandlers() {
    handlers.clear();
}
