// src/components/Navigate/softwareBase/hooks/useDeleteInEditor.js
import { useCallback } from 'react';
import i18n from '../../../../i18n';
import { removeNodeById, removeEdgesByNodeId } from '../utils/tree';

/**
 * 删除当前编辑器里的对象：
 *   - 内部节点：从父流程摘除 + 删边 + 保存父流程
 *   - 根记录：直接删 software_command
 *
 * 兼容 rootId / rootFlowId 两种入参名（之前只认 rootId，编辑器传的是 rootFlowId，
 * 导致内部节点删除时走到了“根记录”分支，永远删不掉）。
 */
export function useDeleteInEditor({
    rootId,
    rootFlowId,
    nodeId,
    formData,
    deleteCommand,
    onClose,
    onDeleted,
    setError,
}) {
    const parentRootId = rootId || rootFlowId || null;

    const doDelete = useCallback(async () => {
        // A. 内部节点：从父流程摘除 + 删边 + 保存父流程 + 派发 refresh
        if (parentRootId && nodeId) {
            try {
                const resA = await window.electronAPI.softwareCommandGet(parentRootId);
                if (!resA?.success || !resA.record) {
                    setError?.(i18n.t('editorCommon.parentFlowDeleted'));
                    return { ok: false };
                }
                const aRecord = resA.record;
                const aContent = aRecord.content_json || {};

                const { nodes: nextNodes, removed } = removeNodeById(aContent.nodes || [], nodeId);
                if (!removed) {
                    setError?.(i18n.t('editorCommon.nodeRemoved'));
                    return { ok: false };
                }

                const nextEdges = removeEdgesByNodeId(aContent.edges || [], nodeId);
                const updated = { ...aContent, nodes: nextNodes, edges: nextEdges };

                const saveRes = await window.electronAPI.softwareCommandSave({
                    id: parentRootId,
                    name: aRecord.name,
                    category: aRecord.category,
                    command_type: 'software',
                    content_json: updated,
                });

                if (!saveRes?.success) {
                    setError?.(i18n.t('editorCommon.deleteFailedWith', { error: saveRes?.error || i18n.t('editorCommon.unknown') }));
                    return { ok: false };
                }

                try {
                    window.dispatchEvent(new CustomEvent(
                        'bioslurm-softwarebase-refresh-root',
                        { detail: { rootId: parentRootId } }
                    ));
                } catch (_) {}

                onDeleted?.({ rootId: parentRootId, nodeId, removedFromParent: true });
                onClose?.();
                return { ok: true };
            } catch (e) {
                setError?.(i18n.t('editorCommon.deleteError', { error: e.message }));
                return { ok: false };
            }
        }

        // B. 根节点：直接删整条 software_command
        const targetId = formData?.id;
        if (!targetId) {
            setError?.(i18n.t('editorCommon.noDeleteTarget'));
            return { ok: false };
        }

        const ok = await deleteCommand(targetId);
        if (ok) {
            onDeleted?.({ id: targetId, removedFromParent: false });
            onClose?.();
            return { ok: true };
        }

        setError?.(i18n.t('editorCommon.deleteFailed'));
        return { ok: false };
    }, [parentRootId, nodeId, formData, deleteCommand, onClose, onDeleted, setError]);

    return { doDelete };
}

export default useDeleteInEditor;
