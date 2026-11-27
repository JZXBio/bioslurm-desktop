// src/components/MiddlePanel/FileManager/hooks/useDialogs.js
import { useState, useCallback } from 'react';

export function useDialogs() {
    const [newItemDialog, setNewItemDialog] = useState(null);
    const [propertiesDialog, setPropertiesDialog] = useState(null);
    const [deleteDialog, setDeleteDialog] = useState(null);
    const [compressDialog, setCompressDialog] = useState(null);
    const [extractDialog, setExtractDialog] = useState(null);

    const openNewItemDialog = useCallback((data) => {
        // 🔥 确保 existingNames 被正确保存
        setNewItemDialog({
            type: data?.type || 'folder',
            existingNames: data?.existingNames || { files: [], folders: [] },
        });
    }, []);

    const closeNewItemDialog = useCallback(() => {
        setNewItemDialog(null);
    }, []);

    const openPropertiesDialog = useCallback((data) => {
        setPropertiesDialog(data);
    }, []);

    const closePropertiesDialog = useCallback(() => {
        setPropertiesDialog(null);
    }, []);

    const openDeleteDialog = useCallback((data) => {
        setDeleteDialog(data);
    }, []);

    const closeDeleteDialog = useCallback(() => {
        setDeleteDialog(null);
    }, []);

    const openCompressDialog = useCallback((data) => {
        setCompressDialog(data);
    }, []);

    const closeCompressDialog = useCallback(() => {
        setCompressDialog(null);
    }, []);

    const openExtractDialog = useCallback((data) => {
        setExtractDialog(data);
    }, []);

    const closeExtractDialog = useCallback(() => {
        setExtractDialog(null);
    }, []);

    return {
        newItemDialog,
        propertiesDialog,
        setPropertiesDialog,
        deleteDialog,
        setDeleteDialog,
        compressDialog,
        setCompressDialog,
        extractDialog,
        setExtractDialog,
        openNewItemDialog,
        closeNewItemDialog,
        openPropertiesDialog,
        closePropertiesDialog,
        openDeleteDialog,
        closeDeleteDialog,
        openCompressDialog,
        closeCompressDialog,
        openExtractDialog,
        closeExtractDialog,
    };
}