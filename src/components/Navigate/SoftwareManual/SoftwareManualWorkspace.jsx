// src/components/Navigate/SoftwareManual/SoftwareManualWorkspace.jsx
import { useCallback, useEffect, useState } from 'react';

const EMPTY = {
    id: '',
    user_uuid: '',
    software_interface_id: '',
    name: '',
    version: '',
    help_command: '',
    help_content: '',
    format: 'text',
    note: '',
};

function renderFormattedHelp(content) {
    const lines = String(content || '').split(/\r?\n/);
    return lines.map((line, i) => {
        const text = line;
        if (/^###\s+/.test(text)) return <div key={i} className="text-[13px] font-semibold text-[#333] mt-2">{text.replace(/^###\s+/, '')}</div>;
        if (/^##\s+/.test(text)) return <div key={i} className="text-[14px] font-semibold text-[#333] mt-2">{text.replace(/^##\s+/, '')}</div>;
        if (/^#\s+/.test(text)) return <div key={i} className="text-[15px] font-bold text-[#222] mt-2">{text.replace(/^#\s+/, '')}</div>;
        if (/^[-*]\s+/.test(text)) return <div key={i} className="text-[12px] text-[#444] pl-3">• {text.replace(/^[-*]\s+/, '')}</div>;
        if (/^```/.test(text)) return <div key={i} className="h-[1px] bg-[#e0e0e0] my-1" />;
        if (!text.trim()) return <div key={i} className="h-2" />;
        return <div key={i} className="text-[12px] text-[#333] font-mono whitespace-pre-wrap">{text}</div>;
    });
}

export default function SoftwareManualWorkspace() {
    const userUuid = (() => {
        try { return localStorage.getItem('bioslurm_user_uuid') || ''; } catch { return ''; }
    })();
    const [records, setRecords] = useState([]);
    const [keyword, setKeyword] = useState('');
    const [draft, setDraft] = useState(null);
    const [message, setMessage] = useState('');
    const [loading, setLoading] = useState(false);

    const load = useCallback(async () => {
        if (!userUuid) { setRecords([]); return; }
        setLoading(true);
        try {
            const res = await window.electronAPI.softwareManualList(userUuid, keyword);
            if (res?.success) setRecords(res.records || []);
        } finally {
            setLoading(false);
        }
    }, [userUuid, keyword]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        load();
    }, [userUuid]); // eslint-disable-line react-hooks/exhaustive-deps

    const openNew = () => setDraft({ ...EMPTY, user_uuid: userUuid });
    const openRecord = (record) => setDraft({ ...EMPTY, ...record });
    const patch = (key, value) => setDraft((d) => ({ ...d, [key]: value }));

    const save = async () => {
        if (!draft?.name?.trim()) { setMessage('软件名称不能为空'); return; }
        const res = await window.electronAPI.softwareManualSave({
            ...draft,
            user_uuid: draft.user_uuid || userUuid,
        });
        if (!res?.success) { setMessage(res?.error || '保存失败'); return; }
        setDraft({ ...EMPTY, ...res.record });
        setMessage('已保存');
        await load();
    };

    const remove = async () => {
        if (!draft?.id) return;
        if (!window.confirm(`删除「${draft.name}」的帮助记录？`)) return;
        const res = await window.electronAPI.softwareManualDelete(draft.id);
        if (!res?.success) { setMessage(res?.error || '删除失败'); return; }
        setDraft(null);
        await load();
    };

    return (
        <div className="h-full w-full flex flex-col min-h-0 bg-[#fafafa]">
            <style>{`
                .sm-input { height:24px; font-size:11px; border:1px solid #d8d8d8; border-radius:4px; padding:0 6px; background:#fff; color:#333; outline:none; min-width:0; }
                .sm-input:focus { border-color:#4a90d9; }
            `}</style>
            <div className="h-10 px-3 flex items-center gap-2 border-b border-[#d0d0d0] bg-[#f0f0f0] flex-shrink-0">
                <span className="text-sm font-semibold text-[#333]">软件帮助</span>
                <input
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') load(); }}
                    placeholder="搜索软件名 / 版本 / 帮助命令"
                    className="ml-2 h-[24px] w-[260px] text-[11px] border border-[#d0d0d0] rounded px-2 focus:outline-none focus:border-[#4a90d9]"
                />
                <button onClick={load} className="h-[24px] px-2 text-[11px] rounded border bg-white">搜索</button>
                <button onClick={openNew} disabled={!userUuid} className="ml-auto h-[24px] px-2 text-[11px] rounded bg-[#4a90d9] text-white disabled:opacity-50">新建帮助</button>
            </div>

            <div className="flex-1 flex min-h-0">
                <div className="flex-1 overflow-y-auto thin-scrollbar p-3">
                    {loading && <div className="text-[11px] text-[#999]">加载中...</div>}
                    <div className="flex flex-wrap gap-2">
                            {records.map((r) => (
                                <button
                                    key={r.id}
                                    type="button"
                                    onClick={() => openRecord(r)}
                                    className="w-[230px] text-left bg-white border border-[#d8d8d8] rounded-lg p-2.5 hover:border-[#4a90d9] hover:shadow-sm"
                                >
                                    <div className="flex items-center gap-2">
                                        <span className="text-[12px] font-semibold text-[#333] truncate flex-1">{r.name}</span>
                                        {r.version && <span className="text-[10px] text-[#4a90d9]">v{r.version}</span>}
                                    </div>
                                    <div className="text-[10px] text-[#888] font-mono truncate mt-1">{r.help_command || '未填写帮助命令'}</div>
                                    <div className="text-[10px] text-[#aaa] truncate mt-1">{r.note || '无备注'}</div>
                                </button>
                            ))}
                            {!loading && records.length === 0 && <div className="text-[11px] text-[#999]">暂无软件帮助</div>}
                        </div>
                    </div>

                    {draft && (
                        <div className="w-[460px] flex-shrink-0 border-l border-[#d8d8d8] bg-white flex flex-col min-h-0">
                            <div className="h-9 px-3 flex items-center justify-between border-b border-[#e0e0e0]">
                                <span className="text-[12px] font-semibold text-[#444]">{draft.id ? '编辑帮助' : '新建帮助'}</span>
                                <button onClick={() => setDraft(null)} className="text-[12px] text-[#888] hover:text-[#333]">✕</button>
                            </div>
                            <div className="flex-1 overflow-y-auto thin-scrollbar p-3 flex flex-col gap-2">
                                <div className="grid grid-cols-[70px_1fr] gap-2 items-center">
                                    <label className="text-[11px] text-[#666]">软件名</label>
                                    <input value={draft.name} onChange={(e) => patch('name', e.target.value)} className="sm-input" />
                                    <label className="text-[11px] text-[#666]">版本</label>
                                    <input value={draft.version} onChange={(e) => patch('version', e.target.value)} className="sm-input" />
                                    <label className="text-[11px] text-[#666]">帮助命令</label>
                                    <input value={draft.help_command} onChange={(e) => patch('help_command', e.target.value)} className="sm-input font-mono" placeholder="如 mafft --help" />
                                    <label className="text-[11px] text-[#666]">格式</label>
                                    <select value={draft.format} onChange={(e) => patch('format', e.target.value)} className="sm-input">
                                        <option value="text">纯文本</option>
                                        <option value="markdown">Markdown</option>
                                    </select>
                                </div>
                                <label className="text-[11px] text-[#666]">帮助内容</label>
                                <textarea
                                    value={draft.help_content}
                                    onChange={(e) => patch('help_content', e.target.value)}
                                    className="sm-input flex-1 min-h-[140px] resize-none font-mono"
                                    style={{ height: 'auto', padding: '4px 6px' }}
                                    placeholder="粘贴帮助输出或手写说明"
                                />
                                <label className="text-[11px] text-[#666]">备注</label>
                                <input value={draft.note} onChange={(e) => patch('note', e.target.value)} className="sm-input" />

                                <div className="text-[11px] font-semibold text-[#555] mt-1">格式化预览</div>
                                <div className="border border-[#e0e0e0] rounded p-2 bg-[#fafafa] max-h-[180px] overflow-y-auto thin-scrollbar">
                                    {draft.help_content ? renderFormattedHelp(draft.help_content) : <span className="text-[11px] text-[#999]">暂无内容</span>}
                                </div>

                                <div className="flex items-center gap-2 pt-1">
                                    <button onClick={save} className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white">保存</button>
                                    <button onClick={remove} disabled={!draft.id} className="px-3 py-1.5 text-[12px] rounded border border-[#e6c8c8] text-[#b03030] bg-[#fff5f5] disabled:opacity-50">删除</button>
                                    {message && <span className="text-[10px] text-[#666] ml-auto">{message}</span>}
                                </div>
                            </div>
                        </div>
                    )}
                </div>
        </div>
    );
}
