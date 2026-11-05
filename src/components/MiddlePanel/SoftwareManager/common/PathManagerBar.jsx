// src/components/MiddlePanel/SoftwareManager/common/PathManagerBar.jsx
import { useState, useEffect, useCallback, useRef } from 'react';

function PathManagerBar({
    title = '路径',
    defaults = [],
    extra = [],
    onAdd,
    onRemove,
    onRefresh,
    loading = false,
    disabledPaths = [],           
    onTogglePath,                 
    onShowAllPaths,               
    onShowOnlyDefaults,           
    dropdownItems = null,         
    dropdownColumns = [],         
    onDropdownItemClick,
    activeItem = null,            
}) {
    const [adding, setAdding] = useState(false);
    const [input, setInput] = useState('');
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

    const handleAdd = () => {
        const p = input.trim();
        if (!p) return;
        onAdd?.(p);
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
        <div className="flex-shrink-0 border-b border-[#e6e6e6] bg-[#f7f7f7] px-3 py-1.5 select-none" onDoubleClick={(e) => e.stopPropagation()}>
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
                    <span className="text-xs text-[#666666]">{title}:</span>
                </div>

                {all.length === 0 && <span className="text-xs text-[#999999]">（默认）</span>}

                {all.map((p) => {
                    const isExtra = extra.includes(p);
                    const exists = pathExistsMap[p] !== false;
                    if (!exists) return null; // 隐藏不存在的路径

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

                    // 🔥 判断是否只是一个简短命令（不包含 / 或 ~）
                    const isCommand = !p.includes('/') && !p.includes('\\') && !p.includes('~');
                    // 短标签只显示命令本身，长标签还是显示原路径（或截断）
                    const displayLabel = isCommand ? p : (p.length > 25 ? '...' + p.slice(-20) : p);
                    
                    // 🔥 hover 时显示的 title：带路径（如果和命令不同，则显示完整路径，否则就显示命令本身）
                    const titleText = fullPath !== p ? `${p} (${fullPath})` : p;

                    return (
                        <span
                            key={p}
                            title={titleText}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-xs cursor-pointer transition-colors ${
                                isActive
                                    ? 'bg-[#ecf5ff] border-[#a0cfff] text-[#409eff] font-medium' 
                                    : 'bg-white border-[#d0d0d0] text-[#333333] hover:border-[#4a90d9]'
                            }`}
                            onClick={() => handleToggle(p)}
                        >
                            <span className="truncate max-w-[220px]">{displayLabel}</span>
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
                            autoFocus value={input} onChange={(e) => setInput(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') handleAdd();
                                if (e.key === 'Escape') { setAdding(false); setInput(''); }
                            }}
                            placeholder="输入路径，Enter 确认" className="px-1.5 py-0.5 border border-[#4a90d9] rounded text-xs w-[220px] focus:outline-none" spellCheck={false}
                        />
                        <button onClick={handleAdd} className="text-xs text-[#4a90d9] hover:underline">添加</button>
                        <button onClick={() => { setAdding(false); setInput(''); }} className="text-xs text-[#999999] hover:text-[#333]">取消</button>
                    </span>
                ) : (
                    <button onClick={() => setAdding(true)} className="text-xs text-[#4a90d9] hover:underline">+ 添加路径</button>
                )}

                <div className="flex-1" />

                <button onClick={onRefresh} disabled={loading} className={`text-xs ${loading ? 'text-[#bbbbbb] cursor-not-allowed' : 'text-[#4a90d9] hover:underline'}`}>
                    {loading ? '扫描中...' : '刷新'}
                </button>
            </div>
        </div>
    );
}

export default PathManagerBar;