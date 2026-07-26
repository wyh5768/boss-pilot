// ==UserScript==
// @name         BOSS直聘自动沟通助手
// @namespace    https://github.com/user/boss-automation
// @version      1.0.0
// @description  在BOSS直聘平台自动筛选匹配关键词的职位，并自动点击"立即沟通"按钮
// @author       findWorkHelper
// @match        https://www.zhipin.com/web/geek/job*
// @match        https://www.zhipin.com/web/geek/chat*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_log
// @grant        GM_addStyle
// @run-at       document-end
// @license      MIT
// ==/UserScript==

(function () {
    'use strict';

    // ============================================================
    //  组件 G: Logger（日志器）
    //  带时间戳的格式化日志，输出到控制台和 UI 面板
    // ============================================================

    const Logger = (() => {
        const MAX_LOG_ENTRIES = 200;
        let logEntries = [];         // 内存中的日志缓存
        let onLogCallback = null;    // UIPanel 注册的回调，用于追加日志到面板

        /**
         * 注册日志回调（由 UIPanel 调用）
         * @param {Function} callback - 接收 {timestamp, msg, level} 的回调函数
         */
        function onLog(callback) {
            onLogCallback = callback;
            // 将已有日志回放给新注册的回调
            for (const entry of logEntries) {
                try { callback(entry); } catch (e) { /* 忽略 */ }
            }
        }

        /**
         * 记录一条日志
         * @param {string} msg - 日志消息
         * @param {'info'|'warn'|'error'|'success'} level - 日志级别
         */
        function log(msg, level = 'info') {
            const now = new Date();
            const timestamp = now.toLocaleTimeString('zh-CN', { hour12: false });
            const entry = {
                timestamp,
                msg,
                level,
                // 完整时间戳用于排序
                _time: now.getTime(),
            };

            // 写入内存缓存
            logEntries.push(entry);
            if (logEntries.length > MAX_LOG_ENTRIES) {
                logEntries.shift();
            }

            // 输出到浏览器控制台
            const prefix = '[BOSS助手]';
            const formatted = `[${timestamp}] ${msg}`;
            switch (level) {
                case 'error':
                    console.error(prefix, formatted);
                    break;
                case 'warn':
                    console.warn(prefix, formatted);
                    break;
                case 'success':
                    console.log(prefix + ' ✅', formatted);
                    break;
                default:
                    console.log(prefix, formatted);
            }

            // 通知 UI 面板
            if (onLogCallback) {
                try { onLogCallback(entry); } catch (e) { /* 忽略 */ }
            }
        }

        /** 获取所有日志 */
        function getAll() {
            return logEntries.slice();
        }

        /** 清空日志 */
        function clear() {
            logEntries = [];
        }

        return { log, onLog, getAll, clear };
    })();

    // ============================================================
    //  组件 B: ConfigStore（配置存储）
    //  GM 存储封装，持久化配置、已处理职位、每日统计
    // ============================================================

    const ConfigStore = (() => {
        const STORAGE_KEY_CONFIG = 'boss_automation_config';
        const STORAGE_KEY_PROCESSED = 'boss_automation_processed';
        const STORAGE_KEY_STATS = 'boss_automation_stats';

        // 内存回退存储（当 GM 存储不可用时使用）
        let memoryStore = {};

        // ---- 默认配置 ----
        const DEFAULT_CONFIG = {
            enabled: false,              // 总开关：是否启用自动沟通
            keywords: ['前端', 'React', 'Vue', 'JavaScript'], // 关键词列表
            minDelaySec: 3,              // 最小延迟（秒）
            maxDelaySec: 15,             // 最大延迟（秒）
            dailyLimit: 50,              // 每日沟通上限
            filterCity: [],              // 城市筛选，如 ['北京', '上海']
            filterSalaryMin: 0,          // 最低薪资（元/月），0=不限
            filterSalaryMax: 0,          // 最高薪资（元/月），0=不限
            filterEducation: [],         // 学历筛选，如 ['本科', '硕士']
            filterJobType: [],           // 工作类型筛选：['全职', '实习']
            simulateScroll: true,        // 是否模拟滚动浏览
            autoStart: false,            // 页面加载后是否自动开始
            debugMode: false,            // 调试模式：高亮匹配职位、详细日志
            panelPosition: { x: 20, y: 100 }, // 面板位置
            panelMinimized: false,       // 面板是否最小化
        };

        // ---- 辅助函数：GM 存储安全封装 ----
        function gmGet(key, fallback) {
            try {
                const raw = GM_getValue(key);
                if (raw === undefined || raw === null) return fallback;
                return raw;
            } catch (e) {
                Logger.log(`GM_getValue 失败 (${key}): ${e.message}`, 'warn');
                return memoryStore[key] !== undefined ? memoryStore[key] : fallback;
            }
        }

        function gmSet(key, value) {
            try {
                GM_setValue(key, value);
            } catch (e) {
                Logger.log(`GM_setValue 失败 (${key}): ${e.message}，回退到内存存储`, 'warn');
                memoryStore[key] = value;
            }
        }

        function gmDelete(key) {
            try {
                GM_deleteValue(key);
            } catch (e) {
                delete memoryStore[key];
            }
        }

        // ---- 配置读写 ----
        function load() {
            const raw = gmGet(STORAGE_KEY_CONFIG, null);
            if (!raw) return { ...DEFAULT_CONFIG };
            try {
                // 深度合并：确保新增的配置项有默认值
                const saved = typeof raw === 'string' ? JSON.parse(raw) : raw;
                const merged = { ...DEFAULT_CONFIG };
                for (const key of Object.keys(DEFAULT_CONFIG)) {
                    if (saved.hasOwnProperty(key)) {
                        merged[key] = saved[key];
                    }
                }
                // 特别处理嵌套对象 panelPosition
                if (saved.panelPosition && typeof saved.panelPosition === 'object') {
                    merged.panelPosition = {
                        ...DEFAULT_CONFIG.panelPosition,
                        ...saved.panelPosition,
                    };
                }
                return merged;
            } catch (e) {
                Logger.log('配置解析失败，已复位到默认配置', 'warn');
                return { ...DEFAULT_CONFIG };
            }
        }

        function save(config) {
            gmSet(STORAGE_KEY_CONFIG, JSON.stringify(config));
        }

        function reset() {
            gmDelete(STORAGE_KEY_CONFIG);
            Logger.log('配置已恢复默认');
        }

        // ---- 已处理职位 ID ----
        function getToday() {
            const now = new Date();
            return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        }

        function getProcessedIds() {
            const raw = gmGet(STORAGE_KEY_PROCESSED, null);
            if (!raw) return { date: getToday(), ids: [] };
            try {
                const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
                // 如果日期不是今天，重置
                if (data.date !== getToday()) {
                    return { date: getToday(), ids: [] };
                }
                return data;
            } catch (e) {
                return { date: getToday(), ids: [] };
            }
        }

        function addProcessedId(jobId) {
            const data = getProcessedIds();
            if (!data.ids.includes(jobId)) {
                data.ids.push(jobId);
                // 只保留最近 500 条，避免存储膨胀
                if (data.ids.length > 500) {
                    data.ids = data.ids.slice(-500);
                }
                gmSet(STORAGE_KEY_PROCESSED, JSON.stringify(data));
            }
        }

        function isJobProcessed(jobId) {
            const data = getProcessedIds();
            return data.ids.includes(jobId);
        }

        function clearProcessedIds() {
            gmDelete(STORAGE_KEY_PROCESSED);
        }

        // ---- 每日统计 ----
        function getStats() {
            const raw = gmGet(STORAGE_KEY_STATS, null);
            const today = getToday();
            if (!raw) {
                return { date: today, clicked: 0, skipped: 0, errors: 0 };
            }
            try {
                const stats = typeof raw === 'string' ? JSON.parse(raw) : raw;
                if (stats.date !== today) {
                    return { date: today, clicked: 0, skipped: 0, errors: 0 };
                }
                return stats;
            } catch (e) {
                return { date: today, clicked: 0, skipped: 0, errors: 0 };
            }
        }

        function _updateStats(field) {
            const stats = getStats();
            if (stats.hasOwnProperty(field)) {
                stats[field]++;
            }
            gmSet(STORAGE_KEY_STATS, JSON.stringify(stats));
            return stats;
        }

        function incrementClicked() { return _updateStats('clicked'); }
        function incrementSkipped() { return _updateStats('skipped'); }
        function incrementErrors()   { return _updateStats('errors'); }
        function resetStats()        { gmDelete(STORAGE_KEY_STATS); }

        // ---- 获取今日剩余可沟通数 ----
        function getRemainingCount() {
            const config = load();
            const stats = getStats();
            return Math.max(0, config.dailyLimit - stats.clicked);
        }

        return {
            DEFAULT: DEFAULT_CONFIG,
            load,
            save,
            reset,
            getProcessedIds,
            addProcessedId,
            isJobProcessed,
            clearProcessedIds,
            getStats,
            incrementClicked,
            incrementSkipped,
            incrementErrors,
            resetStats,
            getRemainingCount,
            getToday,
        };
    })();

    // 启动标志，防止重复初始化
    let initialized = false;

    /**
     * 主初始化函数
     * 等待页面 DOM 就绪后，依次初始化各组件
     */
    function init() {
        if (initialized) return;
        initialized = true;

        Logger.log('BOSS直聘自动沟通助手 v1.0.0 已加载');

        // 加载配置
        const config = ConfigStore.load();
        Logger.log(`配置已加载: ${config.keywords.length} 个关键词, 延迟 ${config.minDelaySec}-${config.maxDelaySec} 秒`);

        // 后续组件将在此处初始化
        // UIPanel.init();
        // JobScanner.init();
        // AntiDetection.init();
        // Scheduler.init();
        // initObserver();
    }

    // 启动初始化
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        // DOM 已加载（SPA 场景），延迟一小段时间确保 React 渲染
        setTimeout(init, 1000);
    }

    // 也监听 SPA 路由变化（BOSS 使用 React Router）
    // 后续通过 MutationObserver 处理

    Logger.log('脚本已注入，等待初始化...');

})();
