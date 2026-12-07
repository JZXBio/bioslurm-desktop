// src/components/Navigate/softwareBase/EditorWindow/EditorErrorBoundary.jsx
import { Component } from 'react';
import i18n from '../../../../i18n';

/**
 * 单个 tab 的渲染兜底：任何编辑器渲染异常都只影响这个标签页，
 * 不会把整个窗口变成黑屏。
 */
export default class EditorErrorBoundary extends Component {
    constructor(props) {
        super(props);
        this.state = { error: null };
    }

    static getDerivedStateFromError(error) {
        return { error };
    }

    componentDidCatch(error, info) {
        console.error('[EditorWindow] 渲染出错:', error, info?.componentStack || '');
    }

    render() {
        if (this.state.error) {
            return (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#fafafa] p-6">
                    <div className="text-[13px] font-semibold text-[#b03030]">{i18n.t('sharedUi.renderError')}</div>
                    <div className="text-[12px] text-[#888] max-w-[560px] text-center break-all">
                        {String(this.state.error?.message || this.state.error)}
                    </div>
                    <div className="flex items-center gap-2 mt-2">
                        <button
                            onClick={() => this.setState({ error: null })}
                            className="px-3 py-1 text-[12px] rounded border border-[#d0d0d0] bg-white hover:bg-[#eee]"
                        >
                            {i18n.t('finalUi.retry')}
                        </button>
                        <button
                            onClick={() => this.props.onClose?.()}
                            className="px-3 py-1 text-[12px] rounded bg-[#4a90d9] text-white hover:bg-[#3a7bc8]"
                        >
                            {i18n.t('finalUi.closeTab')}
                        </button>
                    </div>
                </div>
            );
        }
        return this.props.children;
    }
}
