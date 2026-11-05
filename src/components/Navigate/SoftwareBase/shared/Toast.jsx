// src/components/Navigate/softwareBase/shared/Toast.jsx
import { createPortal } from 'react-dom';

export default function Toast({ toast }) {
    if (!toast) return null;
    return createPortal(
        <div
            className="fixed z-[9999999] pointer-events-none"
            style={{
                top: '18%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                maxWidth: 'calc(100vw - 40px)',
            }}
        >
            <div
                className={`px-4 py-2 rounded-lg shadow-2xl text-sm whitespace-pre-wrap break-words ${
                    toast.type === 'success'
                        ? 'bg-[#1e3a1e] border border-[#4a9d4a] text-[#a8e6a8]'
                        : 'bg-[#3a1e1e] border border-[#9d4a4a] text-[#e6a8a8]'
                }`}
                style={{ backdropFilter: 'blur(4px)' }}
            >
                {toast.type === 'success' ? '✅ ' : '⚠️ '}
                {toast.message}
            </div>
        </div>,
        document.body
    );
}