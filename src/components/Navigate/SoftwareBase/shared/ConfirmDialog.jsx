// src/components/Navigate/softwareBase/shared/ConfirmDialog.jsx
import { createPortal } from 'react-dom';
import i18n from '../../../../i18n';

const overlayStyle = {
    position: 'fixed',
    inset: 0,
    zIndex: 2147483600,
    background: 'rgba(0,0,0,0.4)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
};

const panelStyle = {
    background: '#ffffff',
    borderRadius: '8px',
    boxShadow: '0 12px 40px rgba(0,0,0,0.28)',
    width: '380px',
    maxWidth: 'calc(100vw - 40px)',
    overflow: 'hidden',
};

export default function ConfirmDialog({
    title = i18n.t('sharedUi.confirm'),
    message = '',
    confirmText = i18n.t('sharedUi.ok'),
    cancelText = i18n.t('sharedUi.cancel'),
    danger = false,
    wide = false,
    content = null,
    onConfirm,
    onCancel,
}) {
    return createPortal(
        <div style={overlayStyle}>
            <div style={{ ...panelStyle, width: wide ? '560px' : panelStyle.width }}>
                <div style={{ padding: '12px 16px', borderBottom: '1px solid #e0e0e0', fontSize: '14px', fontWeight: 600, color: '#333' }}>
                    {title}
                </div>
                <div style={{ padding: '16px', fontSize: '13px', color: '#555', whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.6, maxHeight: '50vh', overflowY: 'auto' }}>
                    {message}
                    {content}
                </div>
                <div style={{ padding: '10px 16px', borderTop: '1px solid #e0e0e0', display: 'flex', justifyContent: 'flex-end', gap: '8px', background: '#fafafa' }}>
                    <button
                        onClick={onCancel}
                        style={{ padding: '6px 16px', fontSize: '14px', background: '#ffffff', border: '1px solid #c8c8c8', borderRadius: '4px', cursor: 'pointer' }}
                    >
                        {cancelText}
                    </button>
                    <button
                        onClick={onConfirm}
                        style={{
                            padding: '6px 16px',
                            fontSize: '14px',
                            borderRadius: '4px',
                            border: 'none',
                            color: '#ffffff',
                            cursor: 'pointer',
                            background: danger ? '#d9534f' : '#4a90d9',
                        }}
                    >
                        {confirmText}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
}
