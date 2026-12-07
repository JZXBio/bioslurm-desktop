// src/components/MiddlePanel/FileManager/dialogs/DialogPermissions.jsx
import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useTaskQueue } from '../hooks';

// ============================================================
// 辅助：符号权限 → 数字权限
// ============================================================
function symbolicToNumeric(symbolic) {
    if (!symbolic || symbolic.length < 9) return '';
    const perm = symbolic.slice(-9);
    const map = { 'r': 4, 'w': 2, 'x': 1, '-': 0 };
    let result = '';
    for (let i = 0; i < 9; i += 3) {
        const sum = map[perm[i]] + map[perm[i + 1]] + map[perm[i + 2]];
        result += sum;
    }
    return result;
}

// ============================================================
// 辅助：三态值 → 变化类型
// ============================================================
function getTriStateChange(original, current) {
    if (original === current) return null;
    if (original === true && current === false) return 'remove';
    if (original === false && current === true) return 'add';
    if (original === null && current === true) return 'add';
    if (original === null && current === false) return 'remove';
    return null;
}

const TRI_STATE_KEYS = [
    'userRead', 'userWrite', 'userExec',
    'groupRead', 'groupWrite', 'groupExec',
    'otherRead', 'otherWrite', 'otherExec',
];

const BIT_FLAGS = ['u+r', 'u+w', 'u+x', 'g+r', 'g+w', 'g+x', 'o+r', 'o+w', 'o+x'];

function DialogPermissions({
    isOpen,
    files,
    currentPath,
    onConfirm,
    onCancel,
}) {
    const { t } = useTranslation();
    // ============================================================
    // 状态
    // ============================================================
    const [originalOwner, setOriginalOwner] = useState('');
    const [originalGroup, setOriginalGroup] = useState('');
    const [originalPerm, setOriginalPerm] = useState('');
    const [originalPermNumeric, setOriginalPermNumeric] = useState('');
    const [originalTriState, setOriginalTriState] = useState({
        userRead: null, userWrite: null, userExec: null,
        groupRead: null, groupWrite: null, groupExec: null,
        otherRead: null, otherWrite: null, otherExec: null,
    });
    const [multiAllConsistent, setMultiAllConsistent] = useState(false);
    const [initialRecursive, setInitialRecursive] = useState(false);

    const [owner, setOwner] = useState('');
    const [group, setGroup] = useState('');
    const [recursive, setRecursive] = useState(false);
    const [loading, setLoading] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);

    const [userRead, setUserRead] = useState(false);
    const [userWrite, setUserWrite] = useState(false);
    const [userExec, setUserExec] = useState(false);
    const [groupRead, setGroupRead] = useState(false);
    const [groupWrite, setGroupWrite] = useState(false);
    const [groupExec, setGroupExec] = useState(false);
    const [otherRead, setOtherRead] = useState(false);
    const [otherWrite, setOtherWrite] = useState(false);
    const [otherExec, setOtherExec] = useState(false);

    const [numericPerm, setNumericPerm] = useState('');
    const [numericTouched, setNumericTouched] = useState(false);

    const { changePermissions } = useTaskQueue();

    const fileCount = files?.length || 0;
    const isMulti = fileCount > 1;
    const hasDirectory = files?.some(f => f.isDirectory) || false;

    // ============================================================
    // 多选时计算三态
    // ============================================================
    const parseMultiplePermissions = (fileList) => {
        if (!fileList || fileList.length === 0) return null;

        const permStrings = fileList.map(f => {
            const p = f?.permissions || '';
            return p.length >= 9 ? p.slice(-9) : null;
        }).filter(p => p !== null);

        if (permStrings.length === 0) return null;

        const result = {};
        let allConsistent = true;

        for (let i = 0; i < 9; i++) {
            const allSame = permStrings.every(p => p[i] === permStrings[0][i]);
            const hasPerm = permStrings[0][i] === 'r' || permStrings[0][i] === 'w' || permStrings[0][i] === 'x';
            result[TRI_STATE_KEYS[i]] = allSame ? hasPerm : null;
            if (!allSame) allConsistent = false;
        }

        return { state: result, allConsistent };
    };

    // ============================================================
    // 初始化
    // ============================================================
    useEffect(() => {
        if (!isOpen || !files || files.length === 0) return;

        setNumericTouched(false);

        if (files.length > 1) {
            const parsed = parseMultiplePermissions(files);
            if (parsed) {
                const { state, allConsistent } = parsed;
                setUserRead(state.userRead);
                setUserWrite(state.userWrite);
                setUserExec(state.userExec);
                setGroupRead(state.groupRead);
                setGroupWrite(state.groupWrite);
                setGroupExec(state.groupExec);
                setOtherRead(state.otherRead);
                setOtherWrite(state.otherWrite);
                setOtherExec(state.otherExec);
                setOriginalTriState({ ...state });
                setMultiAllConsistent(allConsistent);

                if (allConsistent) {
                    const u = (state.userRead ? 4 : 0) + (state.userWrite ? 2 : 0) + (state.userExec ? 1 : 0);
                    const g = (state.groupRead ? 4 : 0) + (state.groupWrite ? 2 : 0) + (state.groupExec ? 1 : 0);
                    const o = (state.otherRead ? 4 : 0) + (state.otherWrite ? 2 : 0) + (state.otherExec ? 1 : 0);
                    setOriginalPermNumeric(`${u}${g}${o}`);
                } else {
                    setOriginalPermNumeric('');
                }
            }

            const owners = files.map(f => f?.owner || '').filter(o => o);
            const groups = files.map(f => f?.group || '').filter(g => g);

            const allSameOwner = owners.length === files.length && owners.every(o => o === owners[0]);
            const allSameGroup = groups.length === files.length && groups.every(g => g === groups[0]);

            setOriginalOwner(allSameOwner ? owners[0] : '');
            setOriginalGroup(allSameGroup ? groups[0] : '');
            setOwner(allSameOwner ? owners[0] : '');
            setGroup(allSameGroup ? groups[0] : '');
            setOriginalPerm('');

        } else {
            const file = files[0];
            const permStr = file?.permissions || '';

            if (permStr && permStr.length >= 9) {
                const p = permStr.slice(-9);
                const state = {
                    userRead: p[0] === 'r', userWrite: p[1] === 'w', userExec: p[2] === 'x',
                    groupRead: p[3] === 'r', groupWrite: p[4] === 'w', groupExec: p[5] === 'x',
                    otherRead: p[6] === 'r', otherWrite: p[7] === 'w', otherExec: p[8] === 'x',
                };
                setUserRead(state.userRead);
                setUserWrite(state.userWrite);
                setUserExec(state.userExec);
                setGroupRead(state.groupRead);
                setGroupWrite(state.groupWrite);
                setGroupExec(state.groupExec);
                setOtherRead(state.otherRead);
                setOtherWrite(state.otherWrite);
                setOtherExec(state.otherExec);
                setOriginalPerm(p);
                setOriginalPermNumeric(symbolicToNumeric(p));
                setOriginalTriState({ ...state });
                setMultiAllConsistent(true);
            } else {
                const def = {
                    userRead: true, userWrite: true, userExec: true,
                    groupRead: true, groupWrite: false, groupExec: false,
                    otherRead: true, otherWrite: false, otherExec: false,
                };
                setUserRead(def.userRead);
                setUserWrite(def.userWrite);
                setUserExec(def.userExec);
                setGroupRead(def.groupRead);
                setGroupWrite(def.groupWrite);
                setGroupExec(def.groupExec);
                setOtherRead(def.otherRead);
                setOtherWrite(def.otherWrite);
                setOtherExec(def.otherExec);
                setOriginalPerm('');
                setOriginalPermNumeric('');
                setOriginalTriState({ ...def });
                setMultiAllConsistent(true);
            }

            setOriginalOwner(file?.owner || '');
            setOriginalGroup(file?.group || '');
            setOwner(file?.owner || '');
            setGroup(file?.group || '');
        }

        const hasDir = files.some(f => f.isDirectory);
        setRecursive(hasDir);
        setInitialRecursive(hasDir);

        setLoading(false);
        setIsSubmitting(false);
    }, [isOpen, files]);

    // 数字权限派生
    useEffect(() => {
        const u = (userRead ? 4 : 0) + (userWrite ? 2 : 0) + (userExec ? 1 : 0);
        const g = (groupRead ? 4 : 0) + (groupWrite ? 2 : 0) + (groupExec ? 1 : 0);
        const o = (otherRead ? 4 : 0) + (otherWrite ? 2 : 0) + (otherExec ? 1 : 0);
        setNumericPerm(`${u}${g}${o}`);
    }, [userRead, userWrite, userExec, groupRead, groupWrite, groupExec, otherRead, otherWrite, otherExec]);

    const handleNumericChange = (e) => {
        const val = e.target.value;
        if (!/^[0-7]{0,3}$/.test(val)) return;

        setNumericPerm(val);
        setNumericTouched(true);

        if (val.length === 3) {
            const u = parseInt(val[0]);
            const g = parseInt(val[1]);
            const o = parseInt(val[2]);
            setUserRead((u & 4) !== 0);
            setUserWrite((u & 2) !== 0);
            setUserExec((u & 1) !== 0);
            setGroupRead((g & 4) !== 0);
            setGroupWrite((g & 2) !== 0);
            setGroupExec((g & 1) !== 0);
            setOtherRead((o & 4) !== 0);
            setOtherWrite((o & 2) !== 0);
            setOtherExec((o & 1) !== 0);
        }
    };

    // ============================================================
    // 重置
    // ============================================================
    const handleReset = () => {
        if (loading || isSubmitting) return;
        console.log('🔄 [DialogPermissions] 重置所有改动');

        setUserRead(originalTriState.userRead);
        setUserWrite(originalTriState.userWrite);
        setUserExec(originalTriState.userExec);
        setGroupRead(originalTriState.groupRead);
        setGroupWrite(originalTriState.groupWrite);
        setGroupExec(originalTriState.groupExec);
        setOtherRead(originalTriState.otherRead);
        setOtherWrite(originalTriState.otherWrite);
        setOtherExec(originalTriState.otherExec);

        setNumericTouched(false);
        setNumericPerm(originalPermNumeric || '');

        setOwner(originalOwner);
        setGroup(originalGroup);
        setRecursive(initialRecursive);
    };

    const handleCancel = () => {
        if (loading || isSubmitting) return;
        onCancel();
    };

    // ============================================================
    // 🔥 Esc 键取消
    // ============================================================
    useEffect(() => {
        if (!isOpen) return;

        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                if (loading || isSubmitting) return;
                e.preventDefault();
                e.stopPropagation();
                onCancel();
            }
        };

        document.addEventListener('keydown', handleKeyDown, true);
        return () => {
            document.removeEventListener('keydown', handleKeyDown, true);
        };
    }, [isOpen, loading, isSubmitting, onCancel]);

    // ============================================================
    // 模式判定
    // ============================================================
    const useNumericMode = !isMulti
        ? true
        : (numericTouched || multiAllConsistent);

    const currentTriState = {
        userRead, userWrite, userExec,
        groupRead, groupWrite, groupExec,
        otherRead, otherWrite, otherExec,
    };

    const hasPermChangedNumeric = (
        useNumericMode &&
        numericPerm.length === 3 &&
        originalPermNumeric.length === 3 &&
        numericPerm !== originalPermNumeric
    );

    const hasPermChangedNumericForce = (
        useNumericMode &&
        isMulti &&
        numericTouched &&
        numericPerm.length === 3
    );

    const changedBitsPrecise = [];
    if (!useNumericMode && isMulti) {
        for (let i = 0; i < 9; i++) {
            const key = TRI_STATE_KEYS[i];
            const change = getTriStateChange(originalTriState[key], currentTriState[key]);
            if (change) {
                changedBitsPrecise.push({
                    flag: BIT_FLAGS[i],
                    action: change,
                    key,
                });
            }
        }
    }
    const hasPermChangedPrecise = changedBitsPrecise.length > 0;

    const hasPermChanged = useNumericMode
        ? (hasPermChangedNumeric || hasPermChangedNumericForce)
        : hasPermChangedPrecise;

    const hasOwnerChanged = owner.trim() !== originalOwner.trim() && originalOwner !== '';
    const hasGroupChanged = group.trim() !== originalGroup.trim() && originalGroup !== '';
    const hasAnyChange = hasPermChanged || hasOwnerChanged || hasGroupChanged;

    const hasAnyDirtyState =
        hasPermChanged ||
        hasOwnerChanged ||
        hasGroupChanged ||
        numericTouched ||
        owner !== originalOwner ||
        group !== originalGroup ||
        recursive !== initialRecursive;

    // ============================================================
    // 提交
    // ============================================================
    const handleConfirm = async () => {
        if (isSubmitting || loading) return;

        let finalPermNum = '';
        let finalBits = [];
        let finalOwnerVal = hasOwnerChanged ? owner.trim() : '';
        let finalGroupVal = hasGroupChanged ? group.trim() : '';

        if (useNumericMode) {
            if (hasPermChanged || (isMulti && numericTouched)) {
                finalPermNum = numericPerm;
            }
        } else {
            if (hasPermChangedPrecise) {
                finalBits = changedBitsPrecise.map(b => ({
                    flag: b.flag,
                    action: b.action,
                }));
            }
        }

        if (recursive && hasDirectory) {
            if (useNumericMode) {
                if (!finalPermNum && originalPermNumeric.length === 3) {
                    finalPermNum = originalPermNumeric;
                }
            } else {
                for (let i = 0; i < 9; i++) {
                    const key = TRI_STATE_KEYS[i];
                    const orig = originalTriState[key];
                    if (orig === null) continue;
                    const already = finalBits.find(b => b.flag === BIT_FLAGS[i]);
                    if (!already) {
                        finalBits.push({
                            flag: BIT_FLAGS[i],
                            action: orig ? 'add' : 'remove',
                        });
                    }
                }
            }
            if (!hasOwnerChanged && originalOwner) {
                finalOwnerVal = originalOwner;
            }
            if (!hasGroupChanged && originalGroup) {
                finalGroupVal = originalGroup;
            }
        }

        if (!finalPermNum && finalBits.length === 0 && !finalOwnerVal && !finalGroupVal) {
            console.log('ℹ️ [DialogPermissions] 没有检测到有效的修改，跳过提交');
            onConfirm({ success: true, skipped: true });
            return;
        }

        const filePaths = files.map(f => {
            if (f.path) {
                if (f.path.startsWith('/')) return f.path;
                return `/${f.path}`;
            }
            return currentPath === '/' ? `/${f.name}` : `${currentPath}/${f.name}`;
        });

        console.log('🔒 修改权限提交:', {
            filePaths,
            fileCount: files.length,
            isMulti,
            useNumericMode,
            numericTouched,
            multiAllConsistent,
            permNum: finalPermNum || t('editorCommon.permissionsUnusedNum'),
            bits: finalBits.length ? finalBits : t('editorCommon.permissionsUnusedBits'),
            owner: finalOwnerVal || t('editorCommon.permissionsUnchanged'),
            group: finalGroupVal || t('editorCommon.permissionsUnchanged'),
            recursive: recursive && hasDirectory,
        });

        setIsSubmitting(true);
        setLoading(true);

        try {
            const result = await changePermissions(
                filePaths,
                finalPermNum,
                finalOwnerVal,
                finalGroupVal,
                recursive && hasDirectory,
                (progress, total) => {
                    console.log(`权限修改进度: ${progress}/${total}`);
                },
                finalBits,
            );

            onConfirm({ success: result.success, error: result.error, skipped: result.skipped });

        } catch (error) {
            console.error('❌ 修改权限异常:', error);
            if (error.message === '已取消' || error.message === 'CANCELLED') {
                onConfirm({ success: false, cancelled: true });
                return;
            }
            onConfirm({ success: false, error: error.message });
        } finally {
            setTimeout(() => {
                setLoading(false);
                setIsSubmitting(false);
            }, 500);
        }
    };

    if (!isOpen) return null;

    const renderCheckbox = (value, setter) => {
        const isIndeterminate = value === null;
        return (
            <input
                type="checkbox"
                checked={value === true}
                ref={(el) => {
                    if (el) el.indeterminate = isIndeterminate;
                }}
                onChange={(e) => setter(e.target.checked)}
                className={`accent-[#4a90d9] justify-self-center w-4 h-4 cursor-pointer ${
                    isIndeterminate ? 'opacity-60' : ''
                }`}
            />
        );
    };

    const ownerPlaceholder = originalOwner
        ? t('permissionsDialog.placeholderOriginal', { value: originalOwner })
        : (isMulti ? t('permissionsDialog.multiInconsistent') : t('permissionsDialog.exampleOwner'));

    const groupPlaceholder = originalGroup
        ? t('permissionsDialog.placeholderOriginal', { value: originalGroup })
        : (isMulti ? t('permissionsDialog.multiInconsistent') : t('permissionsDialog.exampleGroup'));

    const numericPlaceholder = !isMulti && originalPermNumeric
        ? `${originalPermNumeric} (${originalPerm})`
        : (isMulti && multiAllConsistent && originalPermNumeric
            ? `${originalPermNumeric} ${t('permissionsDialog.consistent')}`
            : t('permissionsDialog.exampleNumeric', { perm: '755' }));

    return createPortal(
        <div
            className="fixed inset-0 bg-black/30 flex items-center justify-center z-[10001] select-none"
            onClick={(e) => { if (e.target === e.currentTarget && !loading) handleCancel(); }}
            onContextMenu={(e) => {
                e.preventDefault();
                if (e.target === e.currentTarget && !loading) handleCancel();
            }}
        >
            <div className="bg-[#f5f5f5] rounded-lg shadow-xl w-[480px] p-6 dialog-content max-h-[90vh] overflow-y-auto">
                <div className="flex items-center gap-3 mb-4">
                    <span className="text-2xl">🔒</span>
                    <div>
                        <h3 className="text-lg font-semibold text-[#333333]">
                            {t('permissionsDialog.title')} {isMulti && t('permissionsDialog.multiCount', { count: fileCount })}
                        </h3>
                        {isMulti && (
                            <p className="text-xs text-[#888888]">
                                {t('permissionsDialog.appliesTo', { count: fileCount })}
                                {hasDirectory && <span className="ml-1 text-blue-500">{t('permissionsDialog.containsDir')}</span>}
                                {!hasDirectory && <span className="ml-1 text-gray-400">{t('permissionsDialog.filesOnly')}</span>}
                            </p>
                        )}
                    </div>
                </div>

                <div className="space-y-4">
                    {/* 权限设置 */}
                    <div>
                        <div className="flex items-center justify-between mb-1">
                            <span className="text-sm text-[#666666]">{t('permissionsDialog.permission')}</span>
                            {hasPermChanged && (
                                <span className="text-xs text-blue-500">{t('permissionsDialog.modified')}</span>
                            )}
                        </div>
                        <div className="bg-[#e8e8e8] rounded p-3">
                            <div className="grid grid-cols-4 gap-1 text-xs text-[#888888] mb-1">
                                <span></span>
                                <span className="text-center">{t('permissionsDialog.read')}</span>
                                <span className="text-center">{t('permissionsDialog.write')}</span>
                                <span className="text-center">{t('permissionsDialog.execute')}</span>
                            </div>
                            <div className="grid grid-cols-4 gap-1 items-center text-sm">
                                <span className="text-[#666666]">{t('permissionsDialog.owner')}</span>
                                {renderCheckbox(userRead, setUserRead)}
                                {renderCheckbox(userWrite, setUserWrite)}
                                {renderCheckbox(userExec, setUserExec)}
                            </div>
                            <div className="grid grid-cols-4 gap-1 items-center text-sm">
                                <span className="text-[#666666]">{t('permissionsDialog.group')}</span>
                                {renderCheckbox(groupRead, setGroupRead)}
                                {renderCheckbox(groupWrite, setGroupWrite)}
                                {renderCheckbox(groupExec, setGroupExec)}
                            </div>
                            <div className="grid grid-cols-4 gap-1 items-center text-sm">
                                <span className="text-[#666666]">{t('permissionsDialog.other')}</span>
                                {renderCheckbox(otherRead, setOtherRead)}
                                {renderCheckbox(otherWrite, setOtherWrite)}
                                {renderCheckbox(otherExec, setOtherExec)}
                            </div>
                        </div>

                        <div className="flex items-center gap-3 mt-2">
                            <span className="text-sm text-[#666666]">{t('permissionsDialog.numeric')}</span>
                            <input
                                type="text"
                                value={numericPerm}
                                onChange={handleNumericChange}
                                onContextMenu={(e) => e.stopPropagation()}
                                placeholder={numericPlaceholder}
                                title={numericPlaceholder}
                                className={`w-24 px-2 py-1 bg-white border rounded text-sm text-center font-mono focus:outline-none focus:border-[#4a90d9] ${
                                    hasPermChanged ? 'border-blue-400' : 'border-[#d0d0d0]'
                                }`}
                                spellCheck={false}
                            />
                            {isMulti && (
                                <span className="text-xs text-orange-500">
                                    {numericTouched
                                        ? t('permissionsDialog.numericManual')
                                        : t('permissionsDialog.numericHint')}
                                </span>
                            )}
                            {!isMulti && (
                                <span className="text-xs text-[#888888]">{t('permissionsDialog.example', { perm: '755' })}</span>
                            )}
                        </div>

                        {isMulti && !useNumericMode && hasPermChangedPrecise && (
                            <div className="mt-2 text-xs bg-blue-50 border border-blue-200 rounded p-2 text-blue-600">
                                <div className="font-medium mb-1">{t('permissionsDialog.preciseCommand')}</div>
                                {changedBitsPrecise.map((b, idx) => (
                                    <div key={idx} className="font-mono">
                                        chmod {b.flag} {b.action === 'add' ? t('permissionsDialog.add') : t('permissionsDialog.remove')}
                                    </div>
                                ))}
                            </div>
                        )}

                        {isMulti && useNumericMode && hasPermChanged && (
                            <div className="mt-2 text-xs bg-blue-50 border border-blue-200 rounded p-2 text-blue-600">
                                <div className="font-medium mb-1">{t('permissionsDialog.executeCommand')}</div>
                                <div className="font-mono">
                                    chmod {numericPerm} "..." {t('permissionsDialog.appliesToCount', { count: fileCount })}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* 所有者和用户组 */}
                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <div className="flex items-center justify-between mb-1">
                                <label className="text-sm text-[#666666]">{t('permissionsDialog.owner')}</label>
                                {hasOwnerChanged && (
                                    <span className="text-xs text-blue-500">{t('permissionsDialog.modified')}</span>
                                )}
                            </div>
                            <input
                                type="text"
                                value={owner}
                                onChange={(e) => setOwner(e.target.value)}
                                onContextMenu={(e) => e.stopPropagation()}
                                placeholder={ownerPlaceholder}
                                title={ownerPlaceholder}
                                className={`w-full px-3 py-1.5 bg-white border rounded text-sm focus:outline-none focus:border-[#4a90d9] ${
                                    hasOwnerChanged ? 'border-blue-400' : 'border-[#d0d0d0]'
                                }`}
                                spellCheck={false}
                            />
                        </div>
                        <div>
                            <div className="flex items-center justify-between mb-1">
                                <label className="text-sm text-[#666666]">{t('permissionsDialog.group')}</label>
                                {hasGroupChanged && (
                                    <span className="text-xs text-blue-500">{t('permissionsDialog.modified')}</span>
                                )}
                            </div>
                            <input
                                type="text"
                                value={group}
                                onChange={(e) => setGroup(e.target.value)}
                                onContextMenu={(e) => e.stopPropagation()}
                                placeholder={groupPlaceholder}
                                title={groupPlaceholder}
                                className={`w-full px-3 py-1.5 bg-white border rounded text-sm focus:outline-none focus:border-[#4a90d9] ${
                                    hasGroupChanged ? 'border-blue-400' : 'border-[#d0d0d0]'
                                }`}
                                spellCheck={false}
                            />
                        </div>
                    </div>
                    <div className="text-xs text-[#888888]">{t('permissionsDialog.needRoot')}</div>

                    {/* 递归选项 */}
                    {hasDirectory ? (
                        <div className="flex items-center gap-2">
                            <input
                                type="checkbox"
                                checked={recursive}
                                onChange={(e) => setRecursive(e.target.checked)}
                                className="accent-[#4a90d9] w-4 h-4 cursor-pointer"
                                id="recursive-check"
                            />
                            <label htmlFor="recursive-check" className="text-sm text-[#333333] cursor-pointer font-medium">
                                {t('permissionsDialog.recursive')}
                            </label>
                            <span className="text-xs text-blue-500">{t('permissionsDialog.containsDir')}</span>
                            {recursive && (
                                <span className="text-xs text-orange-500 ml-1">
                                    {t('permissionsDialog.willModifyInternal')}
                                </span>
                            )}
                        </div>
                    ) : (
                        <div className="flex items-center gap-2 opacity-50">
                            <input
                                type="checkbox"
                                checked={false}
                                disabled
                                className="accent-[#4a90d9] w-4 h-4 cursor-not-allowed"
                                id="recursive-check-disabled"
                            />
                            <label htmlFor="recursive-check-disabled" className="text-sm text-[#888888] cursor-not-allowed">
                                {t('permissionsDialog.recursiveOnly')}
                            </label>
                            <span className="text-xs text-[#888888]">{t('permissionsDialog.noDir')}</span>
                        </div>
                    )}

                    {/* 修改摘要 */}
                    {hasAnyChange || (recursive && hasDirectory) ? (
                        <div className="bg-blue-50 border border-blue-200 rounded p-2 text-xs text-blue-600">
                            <span className="font-medium">{t('permissionsDialog.executeCommand')}</span>
                            {useNumericMode && hasPermChanged && (
                                <span className="ml-1">
                                    {isMulti ? t('permissionsDialog.chmodUniform', { perm: numericPerm, count: fileCount }) : t('permissionsDialog.chmodSet', { perm: numericPerm })}
                                </span>
                            )}
                            {!useNumericMode && hasPermChangedPrecise && (
                                <span className="ml-1">
                                    {t('permissionsDialog.preciseBits', { count: changedBitsPrecise.length })}
                                </span>
                            )}
                            {hasOwnerChanged && (
                                <span className="ml-1">
                                    {(hasPermChanged || hasGroupChanged) ? t('permissionsDialog.listSeparator') : ''}{t('permissionsDialog.setOwner', { owner: owner.trim() })}
                                </span>
                            )}
                            {hasGroupChanged && (
                                <span className="ml-1">
                                    {(hasPermChanged || hasOwnerChanged) ? t('permissionsDialog.listSeparator') : ''}{t('permissionsDialog.setGroup', { group: group.trim() })}
                                </span>
                            )}
                            {recursive && hasDirectory && (
                                <span className="ml-1 text-orange-500">{t('permissionsDialog.recursiveAll')}</span>
                            )}
                            {!hasAnyChange && recursive && hasDirectory && (
                                <span className="ml-1">{t('permissionsDialog.recursiveKeep')}</span>
                            )}
                        </div>
                    ) : (
                        <div className="bg-gray-50 border border-gray-200 rounded p-2 text-xs text-gray-400 text-center">
                            {t('permissionsDialog.noChanges')}
                        </div>
                    )}

                    {recursive && hasDirectory && (
                        <div className="bg-orange-50 border border-orange-200 rounded p-2 text-xs text-orange-600">
                            {t('permissionsDialog.recursiveWarning')}
                        </div>
                    )}
                </div>

                {/* 按钮：取消 / 重置 / 确认修改 */}
                <div className="flex gap-3 justify-end mt-5">
                    <button
                        onClick={handleCancel}
                        disabled={loading || isSubmitting}
                        className="px-4 py-2 bg-[#e8e8e8] hover:bg-[#d8d8d8] text-[#555555] rounded text-sm transition-colors"
                    >
                        {t('common.cancel')}
                    </button>
                    <button
                        onClick={handleReset}
                        disabled={loading || isSubmitting || !hasAnyDirtyState}
                        title={hasAnyDirtyState ? t('permissionsDialog.resetTitle') : t('permissionsDialog.resetNoTitle')}
                        className={`px-4 py-2 rounded text-sm transition-colors ${
                            loading || isSubmitting || !hasAnyDirtyState
                                ? 'bg-[#f0f0f0] text-[#bbbbbb] cursor-not-allowed'
                                : 'bg-[#e8e8e8] hover:bg-[#d8d8d8] text-[#555555]'
                        }`}
                    >
                        {t('permissionsDialog.reset')}
                    </button>
                    <button
                        onClick={handleConfirm}
                        disabled={loading || isSubmitting}
                        className={`px-6 py-2 rounded text-sm transition-colors flex items-center gap-2 ${
                            loading || isSubmitting
                                ? 'bg-[#e0e0e0] text-[#aaaaaa] cursor-not-allowed'
                                : 'bg-[#4a90d9] hover:bg-[#3a7bc8] text-white'
                        }`}
                    >
                        {loading || isSubmitting ? (
                            <>
                                <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                                </svg>
                                {t('permissionsDialog.executing')}
                            </>
                        ) : (
                            t('permissionsDialog.confirm')
                        )}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
}

export default DialogPermissions;