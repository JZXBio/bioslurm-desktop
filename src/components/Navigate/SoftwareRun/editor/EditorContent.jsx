// src/components/Navigate/softwareBase/EditorWindow/EditorContent.jsx
import CommandEditor from './CommandEditor';
import FlowEditor from './FlowEditor';
import EditorErrorBoundary from './EditorErrorBoundary';

/**
 * 按 tab.kind 渲染对应编辑器，非 active 的 tab 隐藏但不卸载。
 *
 * props:
 *   tabs
 *   activeTabId
 *   highlightSaveTabId
 *   onTabNameChange(tabId, name)
 *   onTabSaved(tab, savedInfo)
 *   onCloseTab(tabId)
 *   onTabDirtyChange(tabId, dirty)   本层是否有未保存修改
 */
export default function EditorContent({
    tabs,
    activeTabId,
    highlightSaveTabId,
    onTabNameChange,
    onTabSaved,
    onCloseTab,
    onTabDirtyChange,
    onTabDraftChange,
    runMode = false,
    slurmMode = false,
    resourceOverrides = {},
    onResourceOverrideChange,
    onSaveSnapshot,
    onOpenChild,
}) {
    return (
        <div data-editor-content="1" className="flex-1 relative overflow-hidden min-h-0">
            {tabs.map(tab => {
                const isActive = activeTabId === tab.id;
                const handleDirty = (dirty) => onTabDirtyChange?.(tab.id, dirty);

                return (
                    <div
                        key={tab.id}
                        style={{
                            display: isActive ? 'block' : 'none',
                            position: 'absolute',
                            inset: 0,
                        }}
                    >
                        <EditorErrorBoundary onClose={() => onCloseTab?.(tab.id)}>
                        {tab.kind === 'flow' ? (
                            <FlowEditor
                                key={`flow_${tab.id}_${tab.rootFlowId || 'new'}`}
                                tabId={tab.id}
                                tabDirty={!!tab.dirty}
                                tabActive={isActive}
                                initialData={tab.editData}
                                rootFlowId={tab.rootFlowId}
                                nodeId={tab.nodeId}
                                inlineMode={true}
                                highlightSave={highlightSaveTabId === tab.id}
                                onNameChange={(name) => onTabNameChange?.(tab.id, name)}
                                onClose={() => onCloseTab?.(tab.id)}
                                onSaved={(info) => onTabSaved?.(tab, info)}
                                onDirtyChange={handleDirty}
                                onDraftChange={(patch) => onTabDraftChange?.(tab.id, patch)}
                                runMode={runMode}
                                slurmMode={slurmMode}
                                resourceOverrides={resourceOverrides}
                                onResourceOverrideChange={onResourceOverrideChange}
                                onSaveSnapshot={(snapshot) => onSaveSnapshot?.(tab, snapshot)}
                                onOpenChild={(detail, node) => onOpenChild?.(tab, detail, node)}
                            />
                        ) : (
                            <CommandEditor
                                key={`cmd_${tab.id}_${tab.rootFlowId || 'new'}`}
                                tabId={tab.id}
                                tabActive={isActive}
                                initialData={tab.editData}
                                rootFlowId={tab.rootFlowId}
                                nodeId={tab.nodeId}
                                inlineMode={true}
                                onNameChange={(name) => onTabNameChange?.(tab.id, name)}
                                onClose={() => onCloseTab?.(tab.id)}
                                onSaved={(info) => onTabSaved?.(tab, info)}
                                onDirtyChange={handleDirty}
                                onDraftChange={(patch) => onTabDraftChange?.(tab.id, patch)}
                                runMode={runMode}
                                onSaveSnapshot={(snapshot) => onSaveSnapshot?.(tab, snapshot)}
                                onOpenChild={(detail, node) => onOpenChild?.(tab, detail, node)}
                            />
                        )}
                        </EditorErrorBoundary>
                    </div>
                );
            })}
        </div>
    );
}
