// src/hooks/useTimezone.js
import { useEffect, useState } from 'react';
import {
    onTimezoneChange,
    getUserTimezone,
    getCachedTimezone,
} from '../services/timezoneService';

/**
 * 订阅时区变化，返回当前时区字符串。
 * 时区变化时使用此 hook 的组件会自动重渲染。
 *
 * 用法：
 *   const tz = useTimezone();
 *   formatTimeWithTimezoneSync(isoString, tz);
 */
export function useTimezone() {
    // 🔥 初始值同步取，避免首帧闪一下北京时间
    const [tz, setTz] = useState(() => getCachedTimezone());

    useEffect(() => {
        // 首次挂载时异步刷新一次（兜底：localStorage 没有、config 里有）
        let mounted = true;
        getUserTimezone().then((real) => {
            if (!mounted) return;
            setTz((prev) => (prev === real ? prev : real));
        });

        // 订阅变化
        const unsubscribe = onTimezoneChange((newTz) => {
            console.log('🕐 [useTimezone] 时区变化:', newTz);
            setTz(newTz);
        });

        return () => {
            mounted = false;
            unsubscribe();
        };
    }, []);

    return tz;
}

export default useTimezone;