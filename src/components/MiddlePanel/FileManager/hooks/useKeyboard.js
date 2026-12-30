// src/components/MiddlePanel/FileManager/hooks/useKeyboard.js
import { useEffect, useRef } from 'react';
import useClipboardStore, { CLIPBOARD_ACTION } from '../../../../store/clipboardStore';

// Ctrl/Cmd + letter shortcuts should not depend on Caps Lock or the character
// produced by the keyboard layout. Keep Shift as a separate modifier so that
// Ctrl+Shift+... remains available for distinct actions.
function isPlainCtrlLetter(e, letter) {
    const mod = e.ctrlKey || e.metaKey;
    return mod && !e.shiftKey && !e.altKey && String(e.key || '').toLowerCase() === letter;
}

export function useKeyboard({
    containerRef,                     // 🔥 本 FileManager 的容器 ref
    files,
    currentPath,
    selectedFiles,
    setSelectedFiles,
    searchQuery,
    setSearchQuery,
    searchResults,
    setSearchResults,
    isSearching,
    loadDirectory,
    renamingFile,
    setRenamingFile,
    clipboard,
    newItemDialog,
    closeNewItemDialog,
    propertiesDialog,
    closePropertiesDialog,
    deleteDialog,
    setDeleteDialog,
    compressDialog,
    setCompressDialog,
    extractDialog,
    setExtractDialog,
    handleRenameStart,
    handleDoubleClick,
    handlePaste,
    notifyClipboardAction,
}) {
    const clipboardStore = useClipboardStore();

    const stateRef = useRef({
        files,
        currentPath,
        selectedFiles,
        searchQuery,
        searchResults,
        isSearching,
        renamingFile,
        clipboard,
        newItemDialog,
        propertiesDialog,
        deleteDialog,
        compressDialog,
        extractDialog,
    });

    const handlersRef = useRef({
        setSelectedFiles,
        setSearchQuery,
        setSearchResults,
        loadDirectory,
        setRenamingFile,
        closeNewItemDialog,
        closePropertiesDialog,
        setDeleteDialog,
        setCompressDialog,
        setExtractDialog,
        handleRenameStart,
        handleDoubleClick,
        handlePaste,
        notifyClipboardAction,
    });

    // 🔥 缓存 containerRef，保证 keydown 处理器里能拿到最新的
    const containerRefRef = useRef(containerRef);

    useEffect(() => {
        stateRef.current = {
            files,
            currentPath,
            selectedFiles,
            searchQuery,
            searchResults,
            isSearching,
            renamingFile,
            clipboard,
            newItemDialog,
            propertiesDialog,
            deleteDialog,
            compressDialog,
            extractDialog,
        };
        handlersRef.current = {
            setSelectedFiles,
            setSearchQuery,
            setSearchResults,
            loadDirectory,
            setRenamingFile,
            closeNewItemDialog,
            closePropertiesDialog,
            setDeleteDialog,
            setCompressDialog,
            setExtractDialog,
            handleRenameStart,
            handleDoubleClick,
            handlePaste,
            notifyClipboardAction,
        };
        containerRefRef.current = containerRef;
    });

    useEffect(() => {
        const handleKeyDown = (e) => {
            const state = stateRef.current;
            const handlers = handlersRef.current;
            const myContainer = containerRefRef.current?.current;   // 🔥 本窗口的 DOM

            // 有对话框打开时，只处理 Escape
            const isDialogOpen =
                state.newItemDialog ||
                state.propertiesDialog ||
                state.deleteDialog ||
                state.compressDialog ||
                state.extractDialog;

            if (isDialogOpen) {
                if (e.key === 'Escape') {
                    if (state.newItemDialog) {
                        e.preventDefault();
                        handlers.closeNewItemDialog();
                    } else if (state.propertiesDialog) {
                        e.preventDefault();
                        handlers.closePropertiesDialog();
                    } else if (state.deleteDialog) {
                        e.preventDefault();
                        handlers.setDeleteDialog(null);
                    } else if (state.compressDialog) {
                        e.preventDefault();
                        handlers.setCompressDialog(null);
                    } else if (state.extractDialog) {
                        e.preventDefault();
                        handlers.setExtractDialog(null);
                    }
                }
                return;
            }

            // ============================================================
            // 🔥 焦点检查
            //   1. 焦点在输入类元素里 → 不处理
            //   2. 焦点不在【本窗口】的 FileManager 容器内 → 不处理
            //
            //   关键点：必须用【本窗口自己的】containerRef.contains()
            //   来验证焦点归属，而不是任何 FileManager 容器都算。
            //   否则多个文件管理器窗口都会响应同一个 keydown，
            //   后执行的会覆盖先执行的剪贴板内容。
            // ============================================================
            const activeElement = document.activeElement;
            if (!activeElement) return;

            if (
                (
                    activeElement.tagName === 'INPUT' ||
                    activeElement.tagName === 'TEXTAREA' ||
                    activeElement.tagName === 'SELECT'
                ) &&
                !(activeElement.tagName === 'INPUT' && ['checkbox', 'radio'].includes(activeElement.type)) ||
                activeElement.isContentEditable
            ) {
                return;
            }

            // 🔥 只响应"焦点在自己窗口"的情况
            if (!myContainer || !myContainer.contains(activeElement)) {
                return;
            }

            // Ctrl+C 复制
            if (isPlainCtrlLetter(e, 'c')) {
                const selected = state.selectedFiles;
                if (selected && selected.length > 0) {
                    e.preventDefault();
                    const selectedFileObjects = state.files.filter(f => selected.includes(f.id));
                    if (selectedFileObjects.length > 0) {
                        clipboardStore.copy(selectedFileObjects, state.currentPath);
                        console.log('📋 Ctrl+C 复制:', selectedFileObjects.length, '项');
                        handlers.notifyClipboardAction?.('copy', selectedFileObjects.length);
                    }
                }
                return;
            }

            // Ctrl+X 剪切
            if (isPlainCtrlLetter(e, 'x')) {
                const selected = state.selectedFiles;
                if (selected && selected.length > 0) {
                    e.preventDefault();
                    const selectedFileObjects = state.files.filter(f => selected.includes(f.id));
                    if (selectedFileObjects.length > 0) {
                        clipboardStore.cut(selectedFileObjects, state.currentPath);
                        console.log('✂️ Ctrl+X 剪切:', selectedFileObjects.length, '项');
                        handlers.notifyClipboardAction?.('cut', selectedFileObjects.length);
                    }
                }
                return;
            }

            // Ctrl+D 取消复制/剪切状态
            if (isPlainCtrlLetter(e, 'd')) {
                e.preventDefault();
                if (clipboardStore.hasContent()) {
                    clipboardStore.clear();
                    console.log('🧹 Ctrl+D 取消复制/剪切状态');
                }
                return;
            }

            // F2：重命名
            if (e.key === 'F2') {
                e.preventDefault();
                if (state.renamingFile) {
                    handlers.setRenamingFile(null);
                    return;
                }
                if (state.selectedFiles.length === 1) {
                    const file = state.files.find(f => f.id === state.selectedFiles[0]);
                    if (file) {
                        handlers.handleRenameStart(file);
                    }
                }
                return;
            }

            // Delete / Backspace：删除
            if (e.key === 'Delete' || e.key === 'Backspace') {
                if (state.renamingFile) {
                    return;
                }
                if (state.selectedFiles.length > 0) {
                    e.preventDefault();
                    e.stopPropagation();
                    const filesToDelete = state.selectedFiles
                        .map(id => state.files.find(f => f.id === id))
                        .filter(Boolean);
                    if (filesToDelete.length > 0) {
                        console.log('🗑️ Delete 键触发删除:', filesToDelete.length, '项');
                        handlers.setDeleteDialog({ files: filesToDelete });
                    }
                }
                return;
            }

            // Ctrl+A 全选
            if (isPlainCtrlLetter(e, 'a')) {
                e.preventDefault();
                handlers.setSelectedFiles(state.files.map(f => f.id));
                return;
            }

            // ============================================================
            // 🔥 Esc 取消选择 / 清空搜索 / 清空剪贴板
            //   - 有重命名 → 先取消重命名
            //   - 有搜索 → 清空搜索
            //   - 有选中 → 清空选择
            //   - 有剪贴板内容 → 清空剪贴板（跟 Windows 一致）
            // ============================================================
            if (e.key === 'Escape') {
                handlers.setSelectedFiles([]);
                if (state.renamingFile) {
                    handlers.setRenamingFile(null);
                    return;
                }
                if (state.searchQuery) {
                    handlers.setSearchQuery('');
                    handlers.setSearchResults([]);
                    return;
                }
                // 🔥 剪贴板也清（Windows 行为）
                if (clipboardStore.hasContent()) {
                    clipboardStore.clear();
                    console.log('🧹 Esc 清空剪贴板');
                }
                return;
            }

            // Enter 打开选中的文件/文件夹
            if (e.key === 'Enter') {
                if (state.selectedFiles.length === 1) {
                    const file = state.files.find(f => f.id === state.selectedFiles[0]);
                    if (file) {
                        e.preventDefault();
                        handlers.handleDoubleClick(file);
                        return;
                    }
                }
                return;
            }

            // Ctrl+R 刷新
            if (isPlainCtrlLetter(e, 'r')) {
                e.preventDefault();
                handlers.setSelectedFiles([]);
                if (state.searchResults.length > 0 || state.isSearching) {
                    handlers.setSearchQuery(state.searchQuery + ' ');
                    setTimeout(() => handlers.setSearchQuery(state.searchQuery.trim()), 10);
                } else {
                    // Ctrl+R 手动刷新强制走终端服务，确保看到最新文件。
                    handlers.loadDirectory(state.currentPath, { forceAgent: true });
                }
                return;
            }

            // Ctrl+V 粘贴
            if (isPlainCtrlLetter(e, 'v')) {
                if (state.clipboard.files && state.clipboard.files.length > 0) {
                    e.preventDefault();
                    console.log('📥 Ctrl+V 粘贴:', state.clipboard.action, state.clipboard.files.length, '项');
                    Promise.resolve(handlers.handlePaste?.(state.currentPath)).catch(() => {});
                }
                return;
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, []);

    return null;
}
