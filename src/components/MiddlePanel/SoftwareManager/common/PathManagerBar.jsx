// src/components/MiddlePanel/SoftwareManager/common/PathManagerBar.jsx
import { useState, useEffect, useCallback, useRef } from 'react';

function PathManagerBar({
    title = '引擎',
    addLabel = '添加引擎',
    addButtonClass = 'text-xs text-[#4a90d9] hover:underline',
    extraTagClass = '',
    extraActiveTagClass = '',
    showValidStatus = false,
    selectable = true,
    embedded = false,
    refreshLabel = '刷新',
    placeholder = '引擎名、路径或 module load/ml 命令',
    statusMap = null,
    defaults = [],
    extra = [],
    onAdd,
    onRemove,
    onRefresh,
    loading = false,
    disabledPaths = [],           
    onTogglePath,                 
    onInvalidPath,
    onShowAllPaths,               
    onShowOnlyDefaults,           
    dropdownItems = null,         
    dropdownColumns = [],         
    onDropdownItemClick,
    activeItem = null,            
}) {
    const [adding, setAdding] = useState(false);
    const [input, setInput] = useState('');
    const [addError, setAddError] = useState('');
    const [pathExistsMap, setPathExistsMap] = useState({});
    const [homeDir, setHomeDir] = useState('');
    const [dropdownOpen, setDropdownOpen] = useState(false);
    const dropdownRef = useRef(null);

    const all = [...defaults, ...extra];

    // 获取 $HOME 以便把 ~ 展开
    useEffect(() => {
        window.electronAPI.sshExec('echo $HOME').then(res => {
            if (res.success && res.stdout) {
                setHomeDir(res.stdout.trim());
            }
        }).catch(() => {});
    }, []);

    // 探测路径是否存在
    useEffect(() => {
        let cancelled = false;
        const checkPaths = async () => {
            const results = {};
            for (const p of all) {
                if (!p.includes('/') && !p.includes('~') && !p.includes('\\')) {
                    results[p] = true;
                    continue;
                }
                if (/^(?:module\s+load|ml)\s+/.test(p)) {
                    results[p] = true;
                    continue;
                }
                const expandedPath = p.startsWith('~') ? `$HOME${p.slice(1)}` : p;
                try {
                    const res = await window.electronAPI.sshExec(`test -e "${expandedPath}" && echo "exists" || echo "not exists"`);
                    results[p] = res?.stdout?.trim() === 'exists';
                } catch (e) {
                    results[p] = false;
                }
            }
            if (!cancelled) setPathExistsMap(results);
        };
        if (all.length > 0) checkPaths();
        return () => { cancelled = true; };
    }, [JSON.stringify(all)]);

    useEffect(() => {
        if (!dropdownOpen) return;
        const handleClickOutside = (e) => {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target)) setDropdownOpen(false);
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [dropdownOpen]);

    const handleAdd = async () => {
        const p = input.trim();
        if (!p) return;
        let result;
        try {
            result = await onAdd?.(p);
        } catch (_) {
            setAddError('添加失败，请稍后重试');
            return;
        }
        if (result === false) {
            setAddError('添加失败，请检查路径或稍后重试');
            return;
        }
        setAddError('');
        setInput('');
        setAdding(false);
    };

    const handleToggle = useCallback(
        (p) => {
            if (!onTogglePath) return;
            onTogglePath(p); 
        },
        [onTogglePath]
    );

    return (
        <div
            className={`flex-shrink-0 ${embedded ? 'bg-transparent border-0 px-0 py-0 !bg-transparent' : 'border-b border-[#e6e6e6] bg-[#f7f7f7] px-3 py-1.5'} select-none`}
            style={embedded ? { background: 'transparent', border: 0, padding: 0, boxShadow: 'none' } : undefined}
            onDoubleClick={(e) => e.stopPropagation()}
        >
            <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-1">
                    {dropdownItems && dropdownItems.length > 0 && (
                        <div className="relative" ref={dropdownRef}>
                            <button 
                                onClick={() => setDropdownOpen(!dropdownOpen)}
                                className="flex items-center justify-center w-4 h-4 text-[#666666] hover:text-[#333333] hover:bg-[#e0e0e0] rounded transition-colors focus:outline-none"
                                title="展开路径详情"
                            >
                                <svg viewBox="0 0 16 16" className={`w-3 h-3 transition-transform ${dropdownOpen ? 'rotate-90' : ''}`} fill="currentColor">
                                    <path d="M6 4l4 4-4 4V4z" />
                                </svg>
                            </button>

                            {dropdownOpen && (
                                <div className="absolute left-0 top-full mt-1.5 bg-white border border-[#d9e2ef] rounded shadow-lg z-[99999] min-w-[400px] overflow-hidden">
                                    <table className="w-full text-left text-xs">
                                        <thead className="bg-[#f4f7fc] text-[#909399] border-b border-[#d9e2ef]">
                                            <tr>
                                                {dropdownColumns.map((col) => (
                                                    <th key={col.key} className="font-normal px-3 py-1.5">{col.label}</th>
                                                ))}
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {dropdownItems.map((item, idx) => (
                                                <tr 
                                                    key={item.id || idx} 
                                                    onClick={() => { if (onDropdownItemClick) onDropdownItemClick(item); setDropdownOpen(false); }}
                                                    className={`hover:bg-[#f4f7fc] cursor-pointer border-b border-[#f0f0f0] last:border-0 ${activeItem?.id === item.id ? 'bg-[#ecf5ff]' : ''}`}
                                                >
                                                    {dropdownColumns.map((col) => (
                                                        <td key={col.key} className="px-3 py-1.5 text-[#333333]">
                                                            {col.render ? col.render(item) : item[col.key] || '—'}
                                                        </td>
                                                    ))}
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    )}
                    <span className={`${embedded ? 'w-[104px] shrink-0 text-[12px]' : 'text-xs'} text-[#666666]`}>{title}:</span>
                </div>

                {all.length === 0 && <span className="text-xs text-[#999999]">暂无引擎</span>}

                {all.map((p) => {
                    const isExtra = extra.includes(p);
                    const exists = pathExistsMap[p] !== false;
                    // 默认地址不存在时隐藏；手动添加的地址无论是否有效都保留，除非用户删除
                    if (!exists && !isExtra) return null;
                    const invalidExtra = !exists && isExtra;

                    // 🔥 判断是否选中：把当前标签的 p 展开成绝对路径，然后再去跟 activeItem 比对
                    let expandedP = p;
                    if (p.startsWith('~') && homeDir) {
                        expandedP = homeDir + p.slice(1);
                    }

                    const isActive = activeItem && (
                        activeItem.info?.env_name === p || 
                        activeItem.source_root === p ||
                        activeItem.source_root === expandedP
                    );

                    // 🔥 寻找真实的绝对路径：先在 dropdownItems 里按别名找，再按路径找
                    let fullPath = p;
                    const matchedItem = dropdownItems?.find(it => 
                        it.info?.env_name === p || 
                        it.source_root === p || 
                        it.source_root === expandedP
                    );
                    if (matchedItem && matchedItem.source_root) {
                        fullPath = matchedItem.source_root;
                    }

                    // 引擎显示短名称，完整路径放在 hover title 中
                    const moduleName = p.match(/^(?:module\s+load|ml)\s+(\S+)/)?.[1];
                    const nameSource = moduleName || p;
                    const displayLabel = nameSource.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || nameSource;
                    
                    // 🔥 hover 时显示完整路径
                    const titleText = `${fullPath}${invalidExtra ? '（路径不存在）' : ''}`;

                    const engineStatus = statusMap?.[p];

                    return (
                        <span
                            key={p}
                            title={titleText}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border ${embedded ? 'text-[11px]' : 'text-xs'} ${selectable ? 'cursor-pointer' : 'cursor-default'} transition-colors ${
                                invalidExtra
                                    ? 'bg-[#fef0f0] border-[#efc4c4] text-[#b03030]'
                                    : (isActive
                                        ? (isExtra && extraActiveTagClass
                                            ? extraActiveTagClass
                                            : 'bg-[#ecf5ff] border-[#a0cfff] text-[#409eff] font-medium')
                                        : (isExtra && extraTagClass
                                            ? extraTagClass
                                            : 'bg-white border-[#d0d0d0] text-[#333333] hover:border-[#4a90d9]'))
                            }`}
                            onClick={() => {
                                if (!selectable) return;
                                if (invalidExtra) {
                                    onInvalidPath?.(p);
                                    return;
                                }
                                handleToggle(p);
                            }}
                        >
                            <span className="truncate max-w-[180px]">{displayLabel}</span>
                            {invalidExtra && (
                                <span className="text-[9px] text-[#d9534f]">路径不存在</span>
                            )}
                            {showValidStatus && engineStatus?.found && (
                                <span className="text-[9px] text-[#2f7d4a]">有效</span>
                            )}
                            {statusMap && engineStatus?.checking && (
                                <span className="text-[9px] text-[#999999]">检测中...</span>
                            )}
                            {statusMap && engineStatus && !engineStatus.checking && !engineStatus.found && (
                                <span className="text-[9px] text-[#d9534f]">无效</span>
                            )}
                            {isExtra && (
                                <button
                                    onClick={(e) => { e.stopPropagation(); onRemove?.(p); }}
                                    className="text-[#999999] hover:text-[#d33] ml-1"
                                    title="移除"
                                >
                                    ✕
                                </button>
                            )}
                        </span>
                    );
                })}

                {adding ? (
                    <span className="inline-flex items-center gap-1">
                        <input
                            autoFocus value={input} onChange={(e) => { setInput(e.target.value); setAddError(''); }}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    handleAdd();
                                }
                                if (e.key === 'Escape') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setAdding(false);
                                    setInput('');
                                }
                            }}
                            placeholder={placeholder} className={`px-1.5 py-0.5 border border-[#4a90d9] rounded ${embedded ? 'text-[11px]' : 'text-xs'} w-[260px] focus:outline-none`} spellCheck={false}
                        />
                        <button type="button" onClick={handleAdd} className="text-xs text-[#4a90d9] hover:underline">添加</button>
                        <button type="button" onClick={() => { setAdding(false); setInput(''); setAddError(''); }} className="text-xs text-[#999999] hover:text-[#333]">取消</button>
                        {addError && <span className="text-[10px] text-[#d9534f]">{addError}</span>}
                    </span>
                ) : (
                    <button onClick={() => setAdding(true)} className={addButtonClass}>+ {addLabel}</button>
                )}

                {onRefresh && (
                    <button onClick={onRefresh} disabled={loading} className={`${embedded ? 'text-[11px]' : 'text-xs'} px-1.5 py-0.5 rounded border ${loading ? 'text-[#bbbbbb] border-[#ddd] cursor-not-allowed' : 'text-[#4a90d9] border-[#d8d8d8] hover:border-[#4a90d9]'}`}>
                        {loading ? '扫描中...' : refreshLabel}
                    </button>
                )}

                <div className="flex-1" />
            </div>
        </div>
    );
}

export default PathManagerBar;