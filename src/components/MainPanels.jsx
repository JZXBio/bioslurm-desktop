// src/components/MainPanels.jsx
import BioSlurmFunction from './LeftPanel/BioSlurmFunction';

function MainPanels({ children, onToggleServerManager, serverManagerActive = false, onToggleNavigate, navigateActive = false, connected = false }) {
    return (
        <div className="flex-1 flex overflow-hidden min-h-0 bg-[#fafafa] border border-black/90">
            <BioSlurmFunction
                onToggleServerManager={onToggleServerManager}
                serverManagerActive={serverManagerActive}
                onToggleNavigate={onToggleNavigate}
                navigateActive={navigateActive}
                connected={connected}
            />
            
            {/* 🔥 中间面板必须设置 position: relative，作为 DesktopWindow 的定位父容器 */}
            <div className="flex-1 flex flex-col min-h-0 bg-[#fafafa] overflow-hidden relative">
                {children}
            </div>
            
            {/* <Information /> */}
        </div>
    );
}

export default MainPanels;