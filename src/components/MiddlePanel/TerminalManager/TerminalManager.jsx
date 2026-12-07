// src/components/MiddlePanel/TerminalManager/TerminalManager.jsx
import { useState, useRef, useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';


let terminalIdCounter = 0;

function TerminalManager({ sshConnected, onDisconnect, terminalId: externalTerminalId }) {
    const { t } = useTranslation();
    const [terminals, setTerminals] = useState([]);
    const [activeTerminalId, setActiveTerminalId] = useState(null);
    const terminalRefs = useRef({});
    const hasCreatedInitial = useRef(false);
    const createTimeoutRef = useRef(null);

    const createTerminal = useCallback(() => {
        const id = externalTerminalId || ++terminalIdCounter;
        const offset = terminals.length * 30;
        const newTerminal = {
            id,
            initialX: 80 + offset,
            initialY: 60 + offset,
            title: t('terminalContent.terminal', { id }),
            isConnected: sshConnected,
            isActive: true,
            shellReady: false,
        };
        setTerminals(prev => {
            const updated = prev.map(t => ({ ...t, isActive: false }));
            return [...updated, newTerminal];
        });
        setActiveTerminalId(id);

        setTimeout(() => {
            terminalRefs.current[id]?.focus();
        }, 300);

        return id;
    }, [terminals.length, sshConnected, externalTerminalId]);

    const closeTerminal = useCallback((id) => {
        // 🔥 关闭 Shell
        window.electronAPI?.sshCloseShell?.(id);
        
        setTerminals(prev => {
            const filtered = prev.filter(t => t.id !== id);
            if (filtered.length > 0) {
                filtered[0].isActive = true;
                setActiveTerminalId(filtered[0].id);
                setTimeout(() => {
                    terminalRefs.current[filtered[0].id]?.focus();
                }, 50);
            } else {
                setActiveTerminalId(null);
            }
            return filtered;
        });
        delete terminalRefs.current[id];
    }, []);

    const focusTerminal = useCallback((id) => {
        setTerminals(prev => {
            const updated = prev.map(t => ({
                ...t,
                isActive: t.id === id
            }));
            return updated;
        });
        setActiveTerminalId(id);
        terminalRefs.current[id]?.focus();
    }, []);

    const handleTerminalClick = useCallback((id) => {
        focusTerminal(id);
    }, [focusTerminal]);

    const closeAllTerminals = useCallback(() => {
        setTerminals([]);
        terminalRefs.current = {};
        setActiveTerminalId(null);
        window.electronAPI?.sshCloseAllShells?.();
    }, []);

    // 🔥 监听 SSH 连接状态变化
    useEffect(() => {
        if (!sshConnected && terminals.length > 0) {
            setTerminals(prev => prev.map(t => ({ ...t, isConnected: false })));
        }
        if (sshConnected) {
            setTerminals(prev => prev.map(t => ({ ...t, isConnected: true })));
        }
    }, [sshConnected]);

    // 🔥 初始化终端
    useEffect(() => {
        if (sshConnected && terminals.length === 0 && !hasCreatedInitial.current) {
            hasCreatedInitial.current = true;
            if (createTimeoutRef.current) {
                clearTimeout(createTimeoutRef.current);
            }
            createTimeoutRef.current = setTimeout(() => {
                createTerminal();
                createTimeoutRef.current = null;
            }, 800);
        }
        return () => {
            if (createTimeoutRef.current) {
                clearTimeout(createTimeoutRef.current);
                createTimeoutRef.current = null;
            }
        };
    }, [sshConnected, createTerminal]);

    useEffect(() => {
        if (!sshConnected) {
            hasCreatedInitial.current = false;
            if (createTimeoutRef.current) {
                clearTimeout(createTimeoutRef.current);
                createTimeoutRef.current = null;
            }
        }
    }, [sshConnected]);

    if (terminals.length === 0 && !sshConnected) {
        return null;
    }

    return (
        <>
            {terminals.map((term) => (
                <TerminalWindow
                    key={term.id}
                    ref={(el) => {
                        if (el) {
                            terminalRefs.current[term.id] = el;
                        }
                    }}
                    terminalId={term.id}
                    sshConnected={term.isConnected}
                    onClose={closeTerminal}
                    onDisconnect={onDisconnect}
                    initialX={term.initialX}
                    initialY={term.initialY}
                    title={term.title}
                    onFocus={focusTerminal}
                    isActive={term.isActive}
                />
            ))}
        </>
    );
}

export default TerminalManager;