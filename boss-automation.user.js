// ==UserScript==
// @name         BOSS直聘自动沟通助手
// @namespace    https://github.com/user/boss-automation
// @version      1.0.0
// @description  在BOSS直聘平台自动筛选匹配关键词的职位，并自动点击"立即沟通"按钮
// @author       findWorkHelper
// @match        https://www.zhipin.com/*
// @match        https://zhipin.com/*
// @grant        none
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
            excludeKeywords: [],         // 排除关键词（含这些词的职位跳过）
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

        // ---- 辅助函数：localStorage 安全封装 ----
        function gmGet(key, fallback) {
            try {
                const raw = localStorage.getItem('boss_auto_' + key);
                if (raw === null || raw === undefined) return fallback;
                return JSON.parse(raw);
            } catch (e) {
                return memoryStore[key] !== undefined ? memoryStore[key] : fallback;
            }
        }

        function gmSet(key, value) {
            try {
                localStorage.setItem('boss_auto_' + key, JSON.stringify(value));
            } catch (e) {
                // localStorage 不可用（无痕模式等），回退内存
                memoryStore[key] = value;
            }
        }

        function gmDelete(key) {
            try {
                localStorage.removeItem('boss_auto_' + key);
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
                const saved = raw;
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
            gmSet(STORAGE_KEY_CONFIG, config);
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
                gmSet(STORAGE_KEY_PROCESSED, data);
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
            gmSet(STORAGE_KEY_STATS, stats);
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

    // ============================================================
    //  组件 C: UIPanel（配置面板）
    //  Shadow DOM 浮动面板，包含所有配置控件和实时日志
    // ============================================================

    const UIPanel = (() => {
        // 可供城市多选的常用城市列表
        const COMMON_CITIES = [
            '北京', '上海', '广州', '深圳', '杭州',
            '成都', '武汉', '南京', '西安', '苏州',
        ];

        // 学历选项
        const EDUCATION_OPTIONS = ['不限', '大专', '本科', '硕士', '博士'];

        // 工作类型选项
        const JOB_TYPE_OPTIONS = ['全职', '实习'];

        let hostEl = null;          // 宿主元素（挂载到 body）
        let shadowRoot = null;      // Shadow DOM 根节点
        let isMinimized = false;
        let saveTimer = null;       // 防抖保存定时器

        // DOM 引用（在 create() 中填充）
        let dom = {};

        // ---- 创建面板 ----
        function create() {
            // 防止重复创建
            if (document.getElementById('boss-auto-panel-host')) return;

            const config = ConfigStore.load();

            // 创建宿主元素
            hostEl = document.createElement('div');
            hostEl.id = 'boss-auto-panel-host';
            hostEl.style.cssText = `
                position: fixed;
                z-index: 99999;
                top: ${config.panelPosition.y}px;
                left: ${config.panelPosition.x}px;
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC",
                             "Microsoft YaHei", sans-serif;
            `;
            document.body.appendChild(hostEl);

            // 挂载 Shadow DOM
            shadowRoot = hostEl.attachShadow({ mode: 'open' });

            // 写入样式和 HTML
            shadowRoot.innerHTML = buildStyles() + buildHTML(config);

            // 缓存 DOM 引用
            cacheDomRefs();

            // 绑定事件
            bindEvents();

            // 更新 UI 以反映当前配置
            refreshUI(config);

            // 注册日志回调
            Logger.onLog(onLogEntry);

            // 更新统计显示
            updateStats(ConfigStore.getStats());

            // 处理最小化状态
            if (config.panelMinimized) {
                minimize(true); // 静默最小化
            }
        }

        // ---- Shadow DOM 样式 ----
        function buildStyles() {
            return `
            <style>
                :host {
                    --bg: #ffffff;
                    --bg-secondary: #f5f7fa;
                    --text: #303133;
                    --text-secondary: #909399;
                    --border: #e4e7ed;
                    --primary: #409eff;
                    --primary-hover: #337ecc;
                    --success: #67c23a;
                    --danger: #f56c6c;
                    --warning: #e6a23c;
                    --radius: 8px;
                    --shadow: 0 4px 24px rgba(0,0,0,0.12);
                }

                .panel {
                    background: var(--bg);
                    border: 1px solid var(--border);
                    border-radius: var(--radius);
                    box-shadow: var(--shadow);
                    width: 320px;
                    max-height: 600px;
                    display: flex;
                    flex-direction: column;
                    overflow: hidden;
                    user-select: none;
                }

                /* ---- 标题栏 ---- */
                .header {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    padding: 10px 14px;
                    background: var(--primary);
                    color: #fff;
                    cursor: move;
                    flex-shrink: 0;
                    border-radius: var(--radius) var(--radius) 0 0;
                }
                .header-title {
                    font-size: 14px;
                    font-weight: 600;
                }
                .header-btns {
                    display: flex;
                    gap: 6px;
                }
                .header-btns button {
                    background: rgba(255,255,255,0.2);
                    border: none;
                    color: #fff;
                    width: 24px;
                    height: 24px;
                    border-radius: 4px;
                    cursor: pointer;
                    font-size: 14px;
                    line-height: 24px;
                    text-align: center;
                    padding: 0;
                    transition: background 0.2s;
                }
                .header-btns button:hover {
                    background: rgba(255,255,255,0.35);
                }

                /* ---- 主体内容区（滚动） ---- */
                .body {
                    flex: 1;
                    overflow-y: auto;
                    padding: 12px 14px;
                    display: flex;
                    flex-direction: column;
                    gap: 12px;
                }
                .body::-webkit-scrollbar { width: 4px; }
                .body::-webkit-scrollbar-thumb { background: #ddd; border-radius: 2px; }

                /* ---- 通用部件 ---- */
                .section { }
                .section-title {
                    font-size: 12px;
                    font-weight: 600;
                    color: var(--text-secondary);
                    margin-bottom: 6px;
                    text-transform: uppercase;
                    letter-spacing: 0.5px;
                }

                label {
                    font-size: 13px;
                    color: var(--text);
                }

                input[type="text"],
                input[type="number"],
                select {
                    border: 1px solid var(--border);
                    border-radius: 4px;
                    padding: 4px 8px;
                    font-size: 13px;
                    color: var(--text);
                    outline: none;
                    width: 100%;
                    box-sizing: border-box;
                }
                input:focus, select:focus {
                    border-color: var(--primary);
                }

                /* 开关 */
                .toggle-row {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                }
                .switch {
                    position: relative;
                    width: 44px;
                    height: 24px;
                    flex-shrink: 0;
                }
                .switch input { display: none; }
                .switch .slider {
                    position: absolute;
                    inset: 0;
                    background: #ccc;
                    border-radius: 12px;
                    cursor: pointer;
                    transition: background 0.2s;
                }
                .switch .slider::after {
                    content: '';
                    position: absolute;
                    top: 2px; left: 2px;
                    width: 20px; height: 20px;
                    background: #fff;
                    border-radius: 50%;
                    transition: transform 0.2s;
                }
                .switch input:checked + .slider {
                    background: var(--primary);
                }
                .switch input:checked + .slider::after {
                    transform: translateX(20px);
                }

                /* 滑块 */
                .range-group {
                    display: flex;
                    align-items: center;
                    gap: 6px;
                }
                .range-group input[type="range"] {
                    flex: 1;
                    accent-color: var(--primary);
                }
                .range-group input[type="number"] {
                    -moz-appearance: textfield;
                }
                .range-group input[type="number"]::-webkit-inner-spin-button,
                .range-group input[type="number"]::-webkit-outer-spin-button {
                    -webkit-appearance: none;
                    margin: 0;
                }

                /* 标签 */
                .tag-wrap {
                    display: flex;
                    flex-wrap: wrap;
                    gap: 4px;
                    margin-top: 4px;
                }
                .tag {
                    display: inline-flex;
                    align-items: center;
                    gap: 4px;
                    background: #ecf5ff;
                    color: var(--primary);
                    padding: 2px 8px;
                    border-radius: 12px;
                    font-size: 12px;
                }
                .tag .tag-close {
                    cursor: pointer;
                    font-size: 14px;
                    line-height: 1;
                    opacity: 0.6;
                }
                .tag .tag-close:hover { opacity: 1; }

                /* 复选框组 */
                .check-group {
                    display: flex;
                    flex-wrap: wrap;
                    gap: 6px;
                }
                .check-item {
                    display: flex;
                    align-items: center;
                    gap: 3px;
                    font-size: 12px;
                    color: var(--text);
                    cursor: pointer;
                }
                .check-item input { margin: 0; accent-color: var(--primary); }

                /* 薪资行 */
                .salary-row {
                    display: flex;
                    align-items: center;
                    gap: 8px;
                }
                .salary-row input {
                    width: 90px;
                }
                .salary-row span {
                    color: var(--text-secondary);
                    font-size: 13px;
                }

                /* 按钮 */
                .btn-row {
                    display: flex;
                    gap: 8px;
                }
                .btn {
                    flex: 1;
                    padding: 8px 0;
                    border: none;
                    border-radius: 4px;
                    font-size: 13px;
                    cursor: pointer;
                    font-weight: 500;
                    transition: opacity 0.2s;
                }
                .btn:hover { opacity: 0.85; }
                .btn-primary { background: var(--primary); color: #fff; }
                .btn-danger { background: var(--danger); color: #fff; }
                .btn-warning { background: var(--warning); color: #fff; }
                .btn-success { background: var(--success); color: #fff; }
                .btn:disabled { opacity: 0.5; cursor: not-allowed; }

                /* 统计 */
                .stats-row {
                    display: flex;
                    gap: 8px;
                    text-align: center;
                }
                .stat-item {
                    flex: 1;
                    background: var(--bg-secondary);
                    border-radius: 6px;
                    padding: 8px 4px;
                }
                .stat-num {
                    font-size: 18px;
                    font-weight: 700;
                    color: var(--text);
                }
                .stat-label {
                    font-size: 11px;
                    color: var(--text-secondary);
                    margin-top: 2px;
                }

                /* 日志 */
                .log-area {
                    background: #1e1e1e;
                    color: #ccc;
                    border-radius: 6px;
                    padding: 6px 8px;
                    max-height: 120px;
                    overflow-y: auto;
                    font-family: 'Consolas', 'Courier New', monospace;
                    font-size: 11px;
                    line-height: 1.5;
                    user-select: text;
                }
                .log-area::-webkit-scrollbar { width: 4px; }
                .log-area::-webkit-scrollbar-thumb { background: #555; border-radius: 2px; }
                .log-entry { word-break: break-all; user-select: text; }
                .log-entry.info { color: #9cdcfe; }
                .log-entry.warn { color: var(--warning); }
                .log-entry.error { color: var(--danger); }
                .log-entry.success { color: var(--success); }

                /* 最小化按钮 */
                .minimized-btn {
                    display: none;
                    position: fixed;
                    z-index: 99998;
                    bottom: 20px;
                    right: 20px;
                    width: 44px;
                    height: 44px;
                    border-radius: 50%;
                    background: var(--primary);
                    color: #fff;
                    border: none;
                    cursor: pointer;
                    font-size: 20px;
                    box-shadow: var(--shadow);
                    transition: transform 0.2s;
                }
                .minimized-btn:hover { transform: scale(1.1); }
                .minimized-btn.visible { display: flex; align-items: center; justify-content: center; }
            </style>`;
        }

        // ---- HTML 结构 ----
        function buildHTML(config) {
            const kwTags = (config.keywords || []).map(k =>
                `<span class="tag">${escHtml(k)}<span class="tag-close" data-kw="${escHtml(k)}">&times;</span></span>`
            ).join('');

            const cityChecks = COMMON_CITIES.map(c =>
                `<label class="check-item"><input type="checkbox" value="${c}" data-filter="city"
                    ${config.filterCity.includes(c) ? 'checked' : ''}>${c}</label>`
            ).join('');

            const eduChecks = EDUCATION_OPTIONS.map(e =>
                `<label class="check-item"><input type="checkbox" value="${e}" data-filter="education"
                    ${config.filterEducation.includes(e) ? 'checked' : ''}>${e}</label>`
            ).join('');

            const jtChecks = JOB_TYPE_OPTIONS.map(j =>
                `<label class="check-item"><input type="checkbox" value="${j}" data-filter="jobType"
                    ${config.filterJobType.includes(j) ? 'checked' : ''}>${j}</label>`
            ).join('');

            return `
            <div class="panel" id="panel">
                <!-- 标题栏 -->
                <div class="header" id="header">
                    <span class="header-title">BOSS 自动沟通助手</span>
                    <div class="header-btns">
                        <button id="btn-min" title="最小化">−</button>
                        <button id="btn-close" title="关闭面板">×</button>
                    </div>
                </div>

                <!-- 主体 -->
                <div class="body">
                    <!-- 操作按钮（置顶） -->
                    <div class="section">
                        <div class="btn-row">
                            <button class="btn btn-success" id="btn-start">▶ 开始</button>
                            <button class="btn btn-warning" id="btn-stop" disabled>⏸ 停止</button>
                        </div>
                    </div>

                    <!-- 关键词 -->
                    <div class="section">
                        <div class="section-title">🔑 关键词</div>
                        <div style="display:flex;gap:4px;">
                            <input type="text" id="input-kw" placeholder="输入关键词后回车..."
                                   style="flex:1;" maxlength="30">
                            <button class="btn btn-primary" id="btn-add-kw" style="flex:0;padding:4px 10px;">添加</button>
                        </div>
                        <div class="tag-wrap" id="kw-tags">${kwTags || '<span style="color:#999;font-size:12px;">暂无关键词（匹配所有职位）</span>'}</div>
                    </div>

                    <!-- 排除关键词 -->
                    <div class="section">
                        <div class="section-title">🚫 排除关键词（含这些词的职位跳过）</div>
                        <div style="display:flex;gap:4px;">
                            <input type="text" id="input-exkw" placeholder="输入排除词后回车..."
                                   style="flex:1;" maxlength="30">
                            <button class="btn" id="btn-add-exkw" style="flex:0;padding:4px 10px;background:#f56c6c;color:#fff;">排除</button>
                        </div>
                        <div class="tag-wrap" id="exkw-tags">${(config.excludeKeywords||[]).length === 0 ? '<span style="color:#999;font-size:12px;">暂无排除词</span>' : (config.excludeKeywords||[]).map(k => `<span class="tag" style="background:#fef0f0;color:#f56c6c;">${escHtml(k)}<span class="tag-close" data-exkw="${escHtml(k)}">&times;</span></span>`).join('')}</div>
                    </div>

                    <!-- 延迟设置 -->
                    <div class="section">
                        <div class="section-title">⏱ 延迟范围</div>
                        <div class="range-group">
                            <span style="font-size:12px;color:var(--text-secondary);width:30px;">最小</span>
                            <input type="range" id="range-min" min="1" max="30" value="${config.minDelaySec}">
                            <input type="number" id="input-min" value="${config.minDelaySec}" min="1" max="30" style="width:50px;text-align:center;">
                            <span style="font-size:12px;color:var(--text-secondary);">s</span>
                        </div>
                        <div class="range-group">
                            <span style="font-size:12px;color:var(--text-secondary);width:30px;">最大</span>
                            <input type="range" id="range-max" min="2" max="60" value="${config.maxDelaySec}">
                            <input type="number" id="input-max" value="${config.maxDelaySec}" min="2" max="60" style="width:50px;text-align:center;">
                            <span style="font-size:12px;color:var(--text-secondary);">s</span>
                        </div>
                    </div>

                    <!-- 每日上限 -->
                    <div class="section">
                        <div class="section-title">📊 每日沟通上限</div>
                        <input type="number" id="input-daily-limit" value="${config.dailyLimit}"
                               min="1" max="200" style="width:80px;">
                    </div>

                    <!-- 城市筛选 -->
                    <div class="section">
                        <div class="section-title">🏙 城市筛选</div>
                        <div class="check-group" id="city-checks">${cityChecks}</div>
                    </div>

                    <!-- 薪资范围 -->
                    <div class="section">
                        <div class="section-title">💰 薪资范围（元/月）</div>
                        <div class="salary-row">
                            <input type="number" id="input-salary-min" value="${config.filterSalaryMin || ''}"
                                   placeholder="最低" min="0" step="1000">
                            <span>—</span>
                            <input type="number" id="input-salary-max" value="${config.filterSalaryMax || ''}"
                                   placeholder="最高" min="0" step="1000">
                        </div>
                    </div>

                    <!-- 学历 -->
                    <div class="section">
                        <div class="section-title">🎓 学历要求</div>
                        <div class="check-group" id="edu-checks">${eduChecks}</div>
                    </div>

                    <!-- 工作类型 -->
                    <div class="section">
                        <div class="section-title">💼 工作类型</div>
                        <div class="check-group" id="jt-checks">${jtChecks}</div>
                    </div>

                    <!-- 滚动模拟 -->
                    <div class="section">
                        <div class="toggle-row">
                            <label>模拟滚动浏览</label>
                            <label class="switch">
                                <input type="checkbox" id="toggle-scroll"
                                    ${config.simulateScroll ? 'checked' : ''}>
                                <span class="slider"></span>
                            </label>
                        </div>
                    </div>

                    <!-- 调试模式 -->
                    <div class="section">
                        <div class="toggle-row">
                            <label>调试模式</label>
                            <label class="switch">
                                <input type="checkbox" id="toggle-debug"
                                    ${config.debugMode ? 'checked' : ''}>
                                <span class="slider"></span>
                            </label>
                        </div>
                    </div>

                    <!-- 统计 -->
                    <div class="section">
                        <div class="section-title">📈 今日统计</div>
                        <div class="stats-row">
                            <div class="stat-item">
                                <div class="stat-num" id="stat-clicked">0</div>
                                <div class="stat-label">已沟通</div>
                            </div>
                            <div class="stat-item">
                                <div class="stat-num" id="stat-skipped">0</div>
                                <div class="stat-label">已跳过</div>
                            </div>
                            <div class="stat-item">
                                <div class="stat-num" id="stat-remain">${config.dailyLimit}</div>
                                <div class="stat-label">剩余</div>
                            </div>
                        </div>
                    </div>

                    <!-- 辅助按钮 -->
                    <div class="section">
                        <div class="btn-row">
                            <button class="btn btn-danger" id="btn-clear">🗑 清除记录</button>
                        </div>
                        <div class="btn-row" style="margin-top:6px;">
                            <button class="btn" style="background:#909399;color:#fff;flex:1;"
                                    id="btn-reset-config">↺ 恢复默认</button>
                            <button class="btn" style="background:#606266;color:#fff;flex:1;"
                                    id="btn-clear-log">🗒 清空日志</button>
                        </div>
                    </div>

                    <!-- 日志 -->
                    <div class="section">
                        <div class="section-title">📜 日志</div>
                        <div class="log-area" id="log-area">
                            <div class="log-entry info">等待初始化...</div>
                        </div>
                    </div>
                </div>
            </div>`;
        }

        function escHtml(str) {
            const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
            return String(str).replace(/[&<>"']/g, c => map[c]);
        }

        // ---- DOM 引用缓存 ----
        function cacheDomRefs() {
            const s = shadowRoot;
            dom = {
                panel: s.getElementById('panel'),
                header: s.getElementById('header'),
                btnMin: s.getElementById('btn-min'),
                btnClose: s.getElementById('btn-close'),
                inputKw: s.getElementById('input-kw'),
                btnAddKw: s.getElementById('btn-add-kw'),
                kwTags: s.getElementById('kw-tags'),
                inputExKw: s.getElementById('input-exkw'),
                btnAddExKw: s.getElementById('btn-add-exkw'),
                exKwTags: s.getElementById('exkw-tags'),
                rangeMin: s.getElementById('range-min'),
                rangeMax: s.getElementById('range-max'),
                inputMin: s.getElementById('input-min'),
                inputMax: s.getElementById('input-max'),
                inputDailyLimit: s.getElementById('input-daily-limit'),
                inputSalaryMin: s.getElementById('input-salary-min'),
                inputSalaryMax: s.getElementById('input-salary-max'),
                toggleScroll: s.getElementById('toggle-scroll'),
                toggleDebug: s.getElementById('toggle-debug'),
                statClicked: s.getElementById('stat-clicked'),
                statSkipped: s.getElementById('stat-skipped'),
                statRemain: s.getElementById('stat-remain'),
                btnStart: s.getElementById('btn-start'),
                btnStop: s.getElementById('btn-stop'),
                btnClear: s.getElementById('btn-clear'),
                btnResetConfig: s.getElementById('btn-reset-config'),
                btnClearLog: s.getElementById('btn-clear-log'),
                logArea: s.getElementById('log-area'),
            };
        }

        // ---- 事件绑定 ----
        function bindEvents() {
            // — 标题栏交互 —
            // 拖拽
            let dragging = false, dragX = 0, dragY = 0;
            dom.header.addEventListener('mousedown', e => {
                if (e.target.tagName === 'BUTTON') return; // 不拦截按钮点击
                dragging = true;
                dragX = e.clientX - hostEl.offsetLeft;
                dragY = e.clientY - hostEl.offsetTop;
                e.preventDefault();
            });
            document.addEventListener('mousemove', e => {
                if (!dragging) return;
                const x = Math.max(0, Math.min(e.clientX - dragX, window.innerWidth - hostEl.offsetWidth));
                const y = Math.max(0, Math.min(e.clientY - dragY, window.innerHeight - 40));
                hostEl.style.left = x + 'px';
                hostEl.style.top = y + 'px';
            });
            document.addEventListener('mouseup', () => {
                if (!dragging) return;
                dragging = false;
                // 保存面板位置
                const config = ConfigStore.load();
                config.panelPosition = {
                    x: parseInt(hostEl.style.left) || 20,
                    y: parseInt(hostEl.style.top) || 100,
                };
                ConfigStore.save(config);
            });

            // 最小化
            dom.btnMin.addEventListener('click', () => minimize(false));

            // 关闭面板
            dom.btnClose.addEventListener('click', () => {
                hostEl.style.display = 'none';
                Logger.log('面板已关闭。可通过刷新页面重新打开。');
            });

            // — 配置控件变化 → 自动保存 —
            dom.toggleEnabled.addEventListener('change', () => {
                const config = ConfigStore.load();
                config.enabled = dom.toggleEnabled.checked;
                ConfigStore.save(config);
                updateStartStopButtons(config);
                if (config.enabled) {
                    if (typeof Scheduler !== 'undefined' && Scheduler.start) Scheduler.start();
                } else {
                    if (typeof Scheduler !== 'undefined' && Scheduler.stop) Scheduler.stop();
                }
            });

            // 添加关键词
            function addKeyword(kw) {
                kw = kw.trim();
                if (!kw) return;
                const config = ConfigStore.load();
                if (config.keywords.includes(kw)) {
                    Logger.log(`关键词 "${kw}" 已存在`, 'warn');
                    return;
                }
                config.keywords.push(kw);
                ConfigStore.save(config);
                refreshKeywordTags(config);
                Logger.log(`已添加关键词: "${kw}"`);
            }
            dom.btnAddKw.addEventListener('click', () => {
                addKeyword(dom.inputKw.value);
                dom.inputKw.value = '';
            });
            dom.inputKw.addEventListener('keydown', e => {
                if (e.key === 'Enter') {
                    addKeyword(dom.inputKw.value);
                    dom.inputKw.value = '';
                }
            });
            // 委托：删除关键词
            dom.kwTags.addEventListener('click', e => {
                if (e.target.classList.contains('tag-close')) {
                    const kw = e.target.dataset.kw;
                    const config = ConfigStore.load();
                    config.keywords = config.keywords.filter(k => k !== kw);
                    ConfigStore.save(config);
                    refreshKeywordTags(config);
                    Logger.log(`已移除关键词: "${kw}"`);
                }
            });

            // 添加排除关键词
            function addExcludeKeyword(kw) {
                kw = kw.trim();
                if (!kw) return;
                const config = ConfigStore.load();
                if (!config.excludeKeywords) config.excludeKeywords = [];
                if (config.excludeKeywords.includes(kw)) {
                    Logger.log(`排除词 "${kw}" 已存在`, 'warn');
                    return;
                }
                config.excludeKeywords.push(kw);
                ConfigStore.save(config);
                refreshExcludeKeywordTags(config);
                Logger.log(`已添加排除词: "${kw}"`);
            }
            dom.btnAddExKw.addEventListener('click', () => {
                addExcludeKeyword(dom.inputExKw.value);
                dom.inputExKw.value = '';
            });
            dom.inputExKw.addEventListener('keydown', e => {
                if (e.key === 'Enter') {
                    addExcludeKeyword(dom.inputExKw.value);
                    dom.inputExKw.value = '';
                }
            });
            dom.exKwTags.addEventListener('click', e => {
                if (e.target.classList.contains('tag-close')) {
                    const kw = e.target.dataset.exkw;
                    const config = ConfigStore.load();
                    if (config.excludeKeywords) {
                        config.excludeKeywords = config.excludeKeywords.filter(k => k !== kw);
                    }
                    ConfigStore.save(config);
                    refreshExcludeKeywordTags(config);
                    Logger.log(`已移除排除词: "${kw}"`);
                }
            });

            // 延迟滑块 + 数值输入同步
            function syncRangeToInput() {
                dom.inputMin.value = dom.rangeMin.value;
                dom.inputMax.value = dom.rangeMax.value;
            }
            function updateDelayConfig() {
                var minV = parseInt(dom.rangeMin.value);
                var maxV = parseInt(dom.rangeMax.value);
                if (minV >= maxV) {
                    maxV = minV + 1;
                    dom.rangeMax.value = maxV;
                    dom.inputMax.value = maxV;
                }
                if (maxV <= minV) {
                    minV = Math.max(1, maxV - 1);
                    dom.rangeMin.value = minV;
                    dom.inputMin.value = minV;
                }
                var config = ConfigStore.load();
                config.minDelaySec = minV;
                config.maxDelaySec = maxV;
                debouncedSave(config);
            }
            dom.rangeMin.addEventListener('input', function() {
                dom.inputMin.value = dom.rangeMin.value;
                updateDelayConfig();
            });
            dom.rangeMax.addEventListener('input', function() {
                dom.inputMax.value = dom.rangeMax.value;
                updateDelayConfig();
            });
            dom.inputMin.addEventListener('change', function() {
                var v = Math.max(1, Math.min(30, parseInt(dom.inputMin.value) || 3));
                dom.inputMin.value = v;
                dom.rangeMin.value = v;
                updateDelayConfig();
            });
            dom.inputMax.addEventListener('change', function() {
                var v = Math.max(2, Math.min(60, parseInt(dom.inputMax.value) || 15));
                dom.inputMax.value = v;
                dom.rangeMax.value = v;
                updateDelayConfig();
            });

            // 每日上限
            dom.inputDailyLimit.addEventListener('change', () => {
                const config = ConfigStore.load();
                config.dailyLimit = Math.max(1, parseInt(dom.inputDailyLimit.value) || 50);
                dom.inputDailyLimit.value = config.dailyLimit;
                debouncedSave(config);
                updateStats(ConfigStore.getStats());
            });

            // 薪资范围
            dom.inputSalaryMin.addEventListener('change', () => {
                const config = ConfigStore.load();
                config.filterSalaryMin = parseInt(dom.inputSalaryMin.value) || 0;
                debouncedSave(config);
            });
            dom.inputSalaryMax.addEventListener('change', () => {
                const config = ConfigStore.load();
                config.filterSalaryMax = parseInt(dom.inputSalaryMax.value) || 0;
                debouncedSave(config);
            });

            // 多选：城市、学历、工作类型
            shadowRoot.querySelectorAll('[data-filter]').forEach(cb => {
                cb.addEventListener('change', () => {
                    const config = ConfigStore.load();
                    const filterKey = cb.dataset.filter === 'city' ? 'filterCity'
                        : cb.dataset.filter === 'education' ? 'filterEducation'
                        : 'filterJobType';
                    const checked = Array.from(
                        shadowRoot.querySelectorAll(`[data-filter="${cb.dataset.filter}"]:checked`)
                    ).map(el => el.value);
                    config[filterKey] = checked;
                    debouncedSave(config);
                });
            });

            // 滚动模拟
            dom.toggleScroll.addEventListener('change', () => {
                const config = ConfigStore.load();
                config.simulateScroll = dom.toggleScroll.checked;
                debouncedSave(config);
            });

            // 调试模式
            dom.toggleDebug.addEventListener('change', () => {
                const config = ConfigStore.load();
                config.debugMode = dom.toggleDebug.checked;
                debouncedSave(config);
                Logger.log(config.debugMode ? '调试模式已开启' : '调试模式已关闭');
            });

            // — 操作按钮 —
            dom.btnStart.addEventListener('click', () => {
                const config = ConfigStore.load();
                config.enabled = true;
                ConfigStore.save(config);
                updateStartStopButtons(config);
                Logger.log('▶ 开始自动沟通', 'success');
                if (typeof Scheduler !== 'undefined' && Scheduler.start) {
                    Scheduler.start();
                }
            });

            dom.btnStop.addEventListener('click', () => {
                const config = ConfigStore.load();
                config.enabled = false;
                ConfigStore.save(config);
                updateStartStopButtons(config);
                Logger.log('⏸ 已停止自动沟通', 'warn');
                if (typeof Scheduler !== 'undefined' && Scheduler.stop) {
                    Scheduler.stop();
                }
            });

            dom.btnClear.addEventListener('click', () => {
                if (confirm('确定要清除今日已处理记录和统计吗？此操作不可撤销。')) {
                    ConfigStore.clearProcessedIds();
                    ConfigStore.resetStats();
                    updateStats(ConfigStore.getStats());
                    Logger.log('已清除今日记录和统计');
                }
            });

            dom.btnResetConfig.addEventListener('click', () => {
                if (confirm('确定要恢复所有配置为默认值吗？')) {
                    ConfigStore.reset();
                    const config = ConfigStore.load();
                    refreshUI(config);
                    Logger.log('已恢复默认配置');
                }
            });

            // 清空日志
            dom.btnClearLog.addEventListener('click', () => {
                if (dom.logArea) dom.logArea.innerHTML = '<div class="log-entry info">日志已清空</div>';
                Logger.clear();
            });
        }

        // ---- UI 辅助函数 ----
        function refreshExcludeKeywordTags(config) {
            if (!dom.exKwTags) return;
            if (!config.excludeKeywords || config.excludeKeywords.length === 0) {
                dom.exKwTags.innerHTML = '<span style="color:#999;font-size:12px;">暂无排除词</span>';
            } else {
                dom.exKwTags.innerHTML = config.excludeKeywords.map(k =>
                    '<span class="tag" style="background:#fef0f0;color:#f56c6c;">' + escHtml(k) + '<span class="tag-close" data-exkw="' + escHtml(k) + '">&times;</span></span>'
                ).join('');
            }
        }

        function refreshKeywordTags(config) {
            if (!dom.kwTags) return;
            if (config.keywords.length === 0) {
                dom.kwTags.innerHTML = '<span style="color:#999;font-size:12px;">暂无关键词（匹配所有职位）</span>';
            } else {
                dom.kwTags.innerHTML = config.keywords.map(k =>
                    `<span class="tag">${escHtml(k)}<span class="tag-close" data-kw="${escHtml(k)}">&times;</span></span>`
                ).join('');
            }
        }

        function refreshUI(config) {
            dom.rangeMin.value = config.minDelaySec;
            dom.rangeMax.value = config.maxDelaySec;
            dom.inputMin.value = config.minDelaySec;
            dom.inputMax.value = config.maxDelaySec;
            dom.inputDailyLimit.value = config.dailyLimit;
            dom.inputSalaryMin.value = config.filterSalaryMin || '';
            dom.inputSalaryMax.value = config.filterSalaryMax || '';
            dom.toggleScroll.checked = config.simulateScroll;
            dom.toggleDebug.checked = config.debugMode;
            refreshKeywordTags(config);
            refreshExcludeKeywordTags(config);
            updateStartStopButtons(config);

            // 城市勾选
            shadowRoot.querySelectorAll('[data-filter="city"]').forEach(cb => {
                cb.checked = config.filterCity.includes(cb.value);
            });
            // 学历勾选
            shadowRoot.querySelectorAll('[data-filter="education"]').forEach(cb => {
                cb.checked = config.filterEducation.includes(cb.value);
            });
            // 工作类型勾选
            shadowRoot.querySelectorAll('[data-filter="jobType"]').forEach(cb => {
                cb.checked = config.filterJobType.includes(cb.value);
            });
        }

        function updateStartStopButtons(config) {
            if (!dom.btnStart || !dom.btnStop) return;
            if (config.enabled) {
                dom.btnStart.disabled = true;
                dom.btnStop.disabled = false;
            } else {
                dom.btnStart.disabled = false;
                dom.btnStop.disabled = true;
            }
        }

        function debouncedSave(config) {
            if (saveTimer) clearTimeout(saveTimer);
            saveTimer = setTimeout(() => {
                ConfigStore.save(config);
                updateStats(ConfigStore.getStats());
            }, 500);
        }

        // ---- 面板统计更新 ----
        function updateStats(stats) {
            if (!dom.statClicked) return;
            dom.statClicked.textContent = stats.clicked;
            dom.statSkipped.textContent = stats.skipped;
            dom.statRemain.textContent = ConfigStore.getRemainingCount();
        }

        // ---- 日志回调 ----
        function onLogEntry(entry) {
            if (!dom.logArea) return;
            // 清空初始占位
            if (dom.logArea.querySelector('.placeholder')) {
                dom.logArea.innerHTML = '';
            }
            const div = document.createElement('div');
            div.className = `log-entry ${entry.level}`;
            div.textContent = `[${entry.timestamp}] ${entry.msg}`;
            dom.logArea.appendChild(div);
            // 自动滚动到底部
            dom.logArea.scrollTop = dom.logArea.scrollHeight;
            // 限制 DOM 中的日志条目数
            while (dom.logArea.children.length > 100) {
                dom.logArea.firstChild.remove();
            }
        }

        // ---- 最小化 ----
        let minimizedBtn = null;
        function minimize(silent) {
            isMinimized = !isMinimized;
            if (isMinimized) {
                dom.panel.style.display = 'none';
                hostEl.style.width = 'auto';
                hostEl.style.height = 'auto';
                // 显示浮动按钮
                if (!minimizedBtn) {
                    minimizedBtn = document.createElement('button');
                    minimizedBtn.className = 'minimized-btn';
                    minimizedBtn.textContent = '🤖';
                    minimizedBtn.title = 'BOSS自动沟通助手';
                    minimizedBtn.addEventListener('click', () => minimize(false));
                    // 将按钮样式注入到主文档（Shadow DOM 外）
                    const style = document.createElement('style');
                    style.textContent = `
                        .boss-min-btn {
                            display: flex; align-items: center; justify-content: center;
                            position: fixed; z-index: 99998; bottom: 20px; right: 20px;
                            width: 44px; height: 44px; border-radius: 50%;
                            background: #409eff; color: #fff; border: none;
                            cursor: pointer; font-size: 20px;
                            box-shadow: 0 4px 24px rgba(0,0,0,0.12);
                            transition: transform 0.2s;
                        }
                        .boss-min-btn:hover { transform: scale(1.1); }
                    `;
                    minimizedBtn.classList.add('boss-min-btn');
                    document.head.appendChild(style);
                    document.body.appendChild(minimizedBtn);
                }
                minimizedBtn.style.display = 'flex';
                if (!silent) Logger.log('面板已最小化');
            } else {
                dom.panel.style.display = '';
                if (minimizedBtn) minimizedBtn.style.display = 'none';
                if (!silent) Logger.log('面板已展开');
            }
            // 保存状态
            const config = ConfigStore.load();
            config.panelMinimized = isMinimized;
            ConfigStore.save(config);
        }

        // ---- 初始化 ----
        function init() {
            create();
            Logger.log('配置面板已就绪');
        }

        // ---- 销毁 ----
        function destroy() {
            if (hostEl && hostEl.parentNode) {
                hostEl.parentNode.removeChild(hostEl);
            }
            if (minimizedBtn && minimizedBtn.parentNode) {
                minimizedBtn.parentNode.removeChild(minimizedBtn);
            }
            hostEl = null;
            shadowRoot = null;
            dom = {};
        }

        return {
            init,
            create,
            updateStats,
            destroy,
            isMinimized: () => isMinimized,
        };
    })();

    // ============================================================
    //  组件 D: JobScanner（职位扫描器）
    //  DOM 选择器发现、信息提取、关键词/城市/薪资/学历/工作类型匹配
    // ============================================================

    const JobScanner = (() => {
        // ---- 选择器候选列表（按优先级尝试）--基于BOSS真实DOM ----
        const CARD_SELECTOR_CANDIDATES = [
            '.job-card-wrap',
            '.job-card-box',
            '.job-card',
            '.job-card-wrapper',
            '.job-primary',
            '[data-lid]',
            'li[class*="job"]',
        ];

        // 职位名称选择器
        const TITLE_SELECTORS = [
            '.job-title', '.job-name', '[class*="job-title"]',
            'a[class*="title"]', '.name', 'h3[class*="name"]',
        ];

        // 公司名称选择器
        const COMPANY_SELECTORS = [
            '.company-name', '.company-text', '.boss-logo ~ .company',
            '.company-tag', 'a[class*="company"]', '[class*="company-name"]',
            '.company-info', 'h3[class*="name"] a',
        ];

        // 薪资选择器
        const SALARY_SELECTORS = [
            '.salary', '[class*="salary"]', '.red', '.job-salary',
        ];

        // 城市/地区选择器
        const CITY_SELECTORS = [
            '.job-area', '.area', '[class*="area"]',
            '.city', '[class*="city"]',
        ];

        // 标签选择器（包含学历、经验等信息）--BOSS可能在 .job-info 内
        const TAG_SELECTORS = '.job-info, .tag-list, .job-tags, [class*="tag"], .info-detail';

        // "沟通"按钮匹配文本
        const CONTACT_BTN_TEXTS = ['立即沟通', '沟通', '继续沟通', '立即联系'];
        const SKIP_BTN_TEXTS = ['已沟通', '不可沟通', '已发简历', '已投递', '查看详情'];

        // 已发现的卡片选择器（缓存）
        let discoveredCardSelector = null;
        let targetDocument = null;  // 目标文档（可能是iframe内部）

        // ---- 获取目标文档（自动处理iframe） ----
        function getTargetDoc() {
            // 先尝试主文档
            for (const sel of CARD_SELECTOR_CANDIDATES) {
                if (document.querySelectorAll(sel).length >= 3) {
                    targetDocument = document;
                    return document;
                }
            }
            // 主文档没有，尝试 iframe
            const iframes = document.querySelectorAll('iframe');
            for (const iframe of iframes) {
                try {
                    const doc = iframe.contentDocument || iframe.contentWindow.document;
                    if (!doc) continue;
                    for (const sel of CARD_SELECTOR_CANDIDATES) {
                        if (doc.querySelectorAll(sel).length >= 3) {
                            targetDocument = doc;
                            Logger.log('发现职位在iframe中', 'success');
                            return doc;
                        }
                    }
                } catch(e) {
                    // 跨域iframe无法访问，跳过
                }
            }
            return document; // 回退到主文档
        }

        // ---- 选择器发现 ----
        function discoverCardSelector() {
            if (discoveredCardSelector) return discoveredCardSelector;
            const doc = getTargetDoc();
            for (const sel of CARD_SELECTOR_CANDIDATES) {
                const cards = doc.querySelectorAll(sel);
                if (cards.length >= 3) {
                    discoveredCardSelector = sel;
                    Logger.log(`已发现职位卡片选择器: "${sel}" (匹配 ${cards.length} 个)`, 'success');
                    return sel;
                }
            }
            Logger.log('无法发现职位卡片选择器，请确认当前在职位搜索页面', 'warn');
            return null;
        }

        function getCardSelector() {
            return discoverCardSelector();
        }

        // ---- 辅助：从元素提取文本 ----
        function extractText(cardEl, selectors) {
            for (const sel of selectors) {
                const el = cardEl.querySelector(sel);
                if (el && el.textContent.trim()) {
                    return el.textContent.trim();
                }
            }
            return '';
        }

        // ---- 提取职位 ID ----
        function extractJobId(cardEl) {
            // 尝试多种 data 属性
            const id = cardEl.dataset.lid
                || cardEl.dataset.jobid
                || cardEl.dataset.id
                || cardEl.dataset.ka
                || cardEl.getAttribute('data-jobid')
                || cardEl.getAttribute('data-id')
                || cardEl.getAttribute('data-lid');
            if (id) return String(id);

            // 尝试从内部的链接提取
            const link = cardEl.querySelector('a[href*="job_detail"]');
            if (link) {
                const match = link.href.match(/job_detail\/(\w+)/);
                if (match) return match[1];
            }

            // 回退：使用 title+company 的 hash
            const title = extractJobTitle(cardEl);
            const company = extractCompany(cardEl);
            if (title || company) {
                return 'fallback_' + simpleHash(title + company);
            }
            return null;
        }

        function simpleHash(str) {
            let hash = 0;
            for (let i = 0; i < str.length; i++) {
                const char = str.charCodeAt(i);
                hash = ((hash << 5) - hash) + char;
                hash |= 0; // 转为 32bit int
            }
            return Math.abs(hash).toString(36);
        }

        // ---- 清洗职位名称（去除BOSS自定义字体编码的薪资乱码） ----
        function cleanTitle(rawTitle) {
            if (!rawTitle) return '';
            // BOSS 用 Unicode 私有区字符（U+E000-U+F8FF）配合自定义字体显示薪资数字
            // 这些字符在文本中呈现为乱码，需要移除
            var cleaned = rawTitle.replace(/[-]+/g, '');
            // 移除残留的 "·N薪"、"元/月" 等后缀
            cleaned = cleaned.replace(/·\d+薪/g, '');
            cleaned = cleaned.replace(/元\/月/g, '');
            // 移除末尾的 -数字K 模式（如 " -16K"）
            cleaned = cleaned.replace(/\s*-\s*[\d.]+\s*[kK]\S*/gi, '');
            // 移除多余空格
            cleaned = cleaned.replace(/\s+/g, ' ').trim();
            return cleaned;
        }

        // ---- 提取职位名称 ----
        function extractJobTitle(cardEl) {
            var raw = extractText(cardEl, TITLE_SELECTORS);
            return cleanTitle(raw);
        }

        // ---- 提取公司名称 ----
        function extractCompany(cardEl) {
            // 尝试标准公司名选择器
            var result = extractText(cardEl, COMPANY_SELECTORS);
            if (result && !/^\d/.test(result) && !/[kK]$/.test(result)) return result;

            // 回退：从 .job-card-footer 的文本中提取（包含公司名+logo链接）
            var footer = cardEl.querySelector('.job-card-footer');
            if (footer) {
                // footer 文本可能包含公司名，过滤掉链接URL等
                var text = (footer.textContent || '').trim();
                // 取第一行或第一个有意义的部分
                var parts = text.split(/[\s\n]+/);
                for (var i = 0; i < parts.length; i++) {
                    var p = parts[i].trim();
                    if (p.length >= 2 && p.length < 30 && !/^(http|www|boss|logo|icon)/i.test(p)) {
                        return p;
                    }
                }
            }

            // 最后回退：整个卡片文本中找可能的公司名
            var cardText = (cardEl.textContent || '').replace(/\s+/g, ' ').trim();
            // 公司名通常在薪资和城市之后
            var match = cardText.match(/([\d]+[kK]?-[\d]+[kK]?)\s*(.+?)\s*(?:广州|深圳|北京|上海|杭州|成都|武汉|南京|西安|苏州)/);
            if (match && match[2]) return match[2].trim();

            return '';
        }

        // ---- 提取薪资文本 ----
        function extractSalaryText(cardEl) {
            return extractText(cardEl, SALARY_SELECTORS);
        }

        // ---- 提取城市 ----
        function extractCity(cardEl) {
            return extractText(cardEl, CITY_SELECTORS);
        }

        // ---- 提取标签（学历、经验等） ----
        function extractTags(cardEl) {
            const tagEl = cardEl.querySelector(TAG_SELECTORS);
            if (!tagEl) return [];
            // 获取所有文本片段
            const items = [];
            const spans = tagEl.querySelectorAll('li, span, .tag-item, [class*="tag"]');
            if (spans.length > 0) {
                spans.forEach(s => {
                    const t = s.textContent.trim();
                    if (t) items.push(t);
                });
            } else {
                // 直接按分隔符拆分
                const full = tagEl.textContent.trim();
                full.split(/[、，,/\s]+/).forEach(t => {
                    if (t) items.push(t);
                });
            }
            return items;
        }

        // ---- 提取学历 ----
        function extractEducation(tags) {
            const eduKeywords = ['博士', '硕士', '本科', '大专', '学历不限'];
            for (const tag of tags) {
                for (const ek of eduKeywords) {
                    if (tag.includes(ek)) return ek;
                }
            }
            return '';
        }

        // ---- 提取工作类型（实习/全职） ----
        function extractJobType(tags, title) {
            // 先检查职位名称
            const combined = [...tags, title].join(' ');
            if (/实习/.test(combined)) return '实习';
            if (/全职/.test(combined)) return '全职';
            // 默认不明确，返回空
            return '';
        }

        // ---- 查找沟通按钮（会话前检查：确认页面存在"立即沟通"元素） ----
        // 缓存：同一轮 scan() 中复用全局扫描结果
        var _cachedContactBtn = null;
        var _cachedContactBtnTime = 0;

        function findContactButton(cardEl) {
            // 缓存有效期 1 秒（同一轮 scan 中的多次调用共享）
            var now = Date.now();
            if (_cachedContactBtn !== null && (now - _cachedContactBtnTime) < 1000) {
                return _cachedContactBtn;
            }

            // "立即沟通"在右侧详情面板中，点击左侧卡片后会出现
            // 此处仅做存在性检查，实际点击由 Scheduler.executeClick 处理
            var allEls = document.querySelectorAll('a, button, span, div');
            for (var i = 0; i < allEls.length; i++) {
                var el = allEls[i];
                var text = (el.textContent || '').trim();
                if (text === '立即沟通' || text === '沟通' || text === '继续沟通') {
                    var rect = el.getBoundingClientRect();
                    if (rect.width > 0 && rect.height > 0) {
                        _cachedContactBtn = el;
                        _cachedContactBtnTime = now;
                        return el;
                    }
                }
            }
            // 如果找不到可见的，也接受不可见的（可能在详情面板中尚未渲染）
            for (var j = 0; j < allEls.length; j++) {
                var el2 = allEls[j];
                var text2 = (el2.textContent || '').trim();
                if (text2 === '立即沟通' || text2 === '沟通') {
                    _cachedContactBtn = el2;
                    _cachedContactBtnTime = now;
                    return el2;
                }
            }
            _cachedContactBtn = null;
            _cachedContactBtnTime = now;
            return null;
        }

        // ---- 检查按钮是否可点击 ----
        function isButtonClickable(btn) {
            if (!btn) return false;
            const text = btn.textContent.trim();

            // 不可沟通状态
            if (SKIP_BTN_TEXTS.some(t => text.includes(t))) return false;

            // 检查 disabled 属性
            if (btn.hasAttribute('disabled') || btn.classList.contains('disabled')
                || btn.classList.contains('btn-disabled')) {
                return false;
            }

            // 检查父级是否包含 disabled class
            let parent = btn.parentElement;
            while (parent) {
                if (parent.classList.contains('disabled')) return false;
                parent = parent.parentElement;
            }

            // 检查按钮是否可见
            const rect = btn.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) return false;

            return true;
        }

        // ---- 薪资解析 ----
        function parseSalary(salaryText) {
            // 支持格式：
            // "15k-25k", "15K-25K", "15000-25000", "15000-25000元/月"
            // "薪资面议" → null
            // "15k-25k·14薪" → min:15000, max:25000
            if (!salaryText || salaryText.includes('面议') || salaryText.includes('薪资')) return null;

            // 清理文本
            let text = salaryText.toLowerCase()
                .replace(/元\/月/g, '')
                .replace(/·\d+薪/g, '')
                .replace(/\/月/g, '')
                .trim();

            // 匹配 "15k-25k" 或 "15000-25000"
            const rangeMatch = text.match(/([\d.]+)\s*[kK]?\s*[-—~到]\s*([\d.]+)\s*[kK]?/);
            if (rangeMatch) {
                let min = parseFloat(rangeMatch[1]);
                let max = parseFloat(rangeMatch[2]);
                // 如果包含 k/K，乘以 1000
                if (/[kK]/.test(text)) {
                    min *= 1000;
                    max *= 1000;
                }
                return { min: Math.round(min), max: Math.round(max) };
            }

            // 匹配单一数值 "15k" 或 "15000"
            const singleMatch = text.match(/([\d.]+)\s*[kK]?/);
            if (singleMatch) {
                let val = parseFloat(singleMatch[1]);
                if (text.includes('k') || text.includes('K')) val *= 1000;
                val = Math.round(val);
                return { min: val, max: val };
            }

            return null;
        }

        // ---- 薪资匹配 ----
        function matchSalary(salaryText, minSalary, maxSalary) {
            if (minSalary === 0 && maxSalary === 0) return true;
            const parsed = parseSalary(salaryText);
            if (!parsed) return true; // 无法解析时不筛选

            if (minSalary > 0 && parsed.max < minSalary) return false;
            if (maxSalary > 0 && parsed.min > maxSalary) return false;
            return true;
        }

        // ---- 关键词匹配 ----
        function matchKeywords(title, keywords) {
            if (!keywords || keywords.length === 0) return true;
            const titleLower = title.toLowerCase();
            return keywords.some(kw => titleLower.includes(kw.toLowerCase()));
        }

        // ---- 城市匹配 ----
        function matchCity(cityText, filterCities) {
            if (!filterCities || filterCities.length === 0) return true;
            return filterCities.some(c => cityText.includes(c));
        }

        // ---- 学历匹配 ----
        function matchEducation(education, filterEducation) {
            if (!filterEducation || filterEducation.length === 0) return true;
            if (filterEducation.includes('不限')) return true;
            if (!education) return true; // 未能提取学历时不筛选
            return filterEducation.some(e => education.includes(e));
        }

        // ---- 工作类型匹配 ----
        function matchJobType(jobType, filterJobType) {
            if (!filterJobType || filterJobType.length === 0) return true;
            if (!jobType) return true; // 未能提取时不过滤
            return filterJobType.some(j => jobType.includes(j));
        }

        // ---- 主扫描函数 ----
        function scan() {
            const sel = getCardSelector();
            if (!sel) {
                Logger.log('扫描失败: 未发现职位卡片选择器', 'warn');
                return [];
            }

            const doc = getTargetDoc();
            const cards = doc.querySelectorAll(sel);
            const config = ConfigStore.load();
            const processedData = ConfigStore.getProcessedIds();
            const processedIds = new Set(processedData.ids);
            const results = [];

            // 轻量计数器（仅用于关键操作的日志摘要）
            var total = cards.length;
            var matched = 0;
            var alreadyProcessed = 0;
            var noButton = 0;
            var errors = 0;

            for (var c = 0; c < cards.length; c++) {
                var card = cards[c];
                try {
                    // 1. 提取职位 ID
                    var jobId = extractJobId(card);
                    if (!jobId) continue;

                    // 2. 去重：跳过已处理的
                    if (processedIds.has(jobId)) {
                        alreadyProcessed++;
                        continue;
                    }

                    // 3. 提取职位名称
                    var title = extractJobTitle(card);
                    if (!title) continue;

                    // 4. 关键词匹配
                    if (!matchKeywords(title, config.keywords)) continue;

                    // 4.5. 排除关键词：标题或公司名含排除词则跳过
                    if (config.excludeKeywords && config.excludeKeywords.length > 0) {
                        var company = extractCompany(card);
                        var combined = (title + ' ' + company).toLowerCase();
                        if (config.excludeKeywords.some(function(kw) { return combined.indexOf(kw.toLowerCase()) >= 0; })) {
                            continue;
                        }
                    }

                    // 5. 提取城市
                    var city = extractCity(card);
                    if (!matchCity(city, config.filterCity)) continue;

                    // 6. 提取标签
                    var tags = extractTags(card);

                    // 7. 学历匹配
                    var education = extractEducation(tags);
                    if (!matchEducation(education, config.filterEducation)) continue;

                    // 8. 工作类型匹配
                    var jobType = extractJobType(tags, title);
                    if (!matchJobType(jobType, config.filterJobType)) continue;

                    // 9. 薪资匹配
                    var salaryText = extractSalaryText(card);
                    if (!matchSalary(salaryText, config.filterSalaryMin, config.filterSalaryMax)) continue;

                    // 10. 查找沟通按钮（缓存全局扫描）
                    var btn = findContactButton(card);
                    if (!btn) {
                        noButton++;
                        continue;
                    }

                    // 11. 检查按钮状态
                    if (!isButtonClickable(btn)) {
                        var btnText = btn.textContent.trim();
                        if (btnText.includes('已沟通')) {
                            ConfigStore.addProcessedId(jobId);
                            processedIds.add(jobId);
                            ConfigStore.incrementSkipped();
                        }
                        continue;
                    }

                    // 12. 提取公司 & 构建结果
                    var company = extractCompany(card);
                    var result = {
                        jobId: jobId,
                        title: title,
                        company: company,
                        salary: salaryText,
                        city: city,
                        education: education,
                        jobType: jobType,
                        tags: tags,
                        button: btn,
                        cardElement: card,
                    };

                    // 调试模式：高亮匹配的卡片
                    if (config.debugMode) {
                        card.style.outline = '2px dashed #409eff';
                        card.style.outlineOffset = '2px';
                        card.dataset.bossMatched = 'true';
                    }

                    results.push(result);
                    matched++;
                } catch (err) {
                    errors++;
                }
            }

            // 简洁日志（仅在有变化或异常时输出）
            var summaryKey = total + '|' + matched + '|' + alreadyProcessed + '|' + noButton + '|' + errors;
            if (summaryKey !== scan._lastKey) {
                var parts = [];
                if (matched > 0) parts.push(matched + '个匹配');
                if (alreadyProcessed > 0) parts.push(alreadyProcessed + '个已处理');
                if (noButton > 0) parts.push(noButton + '个无按钮');
                if (errors > 0) parts.push(errors + '个异常');
                var txt = parts.length > 0 ? parts.join(', ') : '无新职位';
                if (matched > 0) {
                    Logger.log('扫描: ' + txt, 'success');
                } else if (noButton > 0 || errors > 0) {
                    Logger.log('扫描: ' + txt, 'warn');
                }
                scan._lastKey = summaryKey;
            }

            return results;
        }

        // ---- 切换到调试模式 ----
        function highlightAllCards() {
            const sel = getCardSelector();
            if (!sel) return;
            const doc = getTargetDoc();
            const cards = doc.querySelectorAll(sel);
            cards.forEach(c => {
                if (c.dataset.bossMatched !== 'true') {
                    c.style.outline = '1px dotted #ddd';
                }
            });
        }

        return {
            scan,
            discoverCardSelector,
            getCardSelector,
            extractJobId,
            extractJobTitle,
            extractCompany,
            extractSalaryText,
            extractCity,
            extractEducation,
            extractJobType,
            findContactButton,
            isButtonClickable,
            parseSalary,
            CONTACT_BTN_TEXTS,
            SKIP_BTN_TEXTS,
            highlightAllCards,
        };
    })();

    // ============================================================
    //  组件 F: AntiDetection（反检测层）
    //  模拟人类操作的鼠标事件序列、真随机延迟、自动滚动、页面可见性检测
    // ============================================================

    const AntiDetection = (() => {
        let scrollTimer = null;
        let visibilityPaused = false;

        // ---- 使用 Web Crypto API 生成随机延迟 ----
        function randomDelay(minMs, maxMs) {
            const range = maxMs - minMs + 1;
            const array = new Uint32Array(1);
            // 如果 crypto.getRandomValues 不可用，回退到 Math.random
            try {
                crypto.getRandomValues(array);
            } catch (e) {
                array[0] = Math.floor(Math.random() * 4294967295);
            }
            return minMs + (array[0] % range);
        }

        /**
         * 获取当前配置的随机延迟（秒→毫秒）
         * @returns {number} 随机延迟毫秒数
         */
        function getRandomDelayFromConfig() {
            const config = ConfigStore.load();
            const minMs = config.minDelaySec * 1000;
            const maxMs = config.maxDelaySec * 1000;
            return randomDelay(minMs, maxMs);
        }

        // ---- 模拟人类点击（完整事件序列） ----
        function simulateHumanClick(element) {
            if (!element) return false;

            const rect = element.getBoundingClientRect();
            // 在元素中心附近随机偏移（模拟手指/鼠标定位偏差）
            const centerX = rect.left + rect.width / 2 + (Math.random() - 0.5) * 10;
            const centerY = rect.top + rect.height / 2 + (Math.random() - 0.5) * 6;

            const events = [
                { type: 'pointerover', x: centerX, y: centerY },
                { type: 'pointerenter', x: centerX, y: centerY },
                { type: 'mouseover', x: centerX, y: centerY },
                { type: 'mouseenter', x: centerX, y: centerY },
                { type: 'pointermove', x: centerX, y: centerY },
                { type: 'mousemove', x: centerX, y: centerY },
                { type: 'pointerdown', x: centerX, y: centerY, button: 0 },
                { type: 'mousedown', x: centerX, y: centerY, button: 0 },
                { type: 'pointerup', x: centerX, y: centerY, button: 0 },
                { type: 'mouseup', x: centerX, y: centerY, button: 0 },
                { type: 'click', x: centerX, y: centerY, button: 0 },
            ];

            // 依次分派每个事件，间隔 10-40ms
            let delay = 0;
            const maxDelay = events.length * 40 + 100;

            for (const evt of events) {
                delay += Math.random() * 30 + 10; // 每个事件间隔 10-40ms
                ((e) => {
                    setTimeout(() => {
                        let event;
                        const options = {
                            view: window,
                            bubbles: true,
                            cancelable: true,
                            clientX: e.x,
                            clientY: e.y,
                            screenX: e.x + (window.screenX || 0),
                            screenY: e.y + (window.screenY || 0),
                            button: e.button || 0,
                            buttons: e.button === 0 ? 1 : 0,
                            pointerId: 1,
                            pointerType: 'mouse',
                            isPrimary: true,
                            width: 1,
                            height: 1,
                            pressure: 0.5,
                        };

                        try {
                            if (e.type.startsWith('pointer')) {
                                event = new PointerEvent(e.type, options);
                            } else {
                                event = new MouseEvent(e.type, options);
                            }
                            element.dispatchEvent(event);
                        } catch (err) {
                            // 分派失败，尝试直接 click
                            if (e.type === 'click') {
                                try { element.click(); } catch (e2) { /* 忽略 */ }
                            }
                        }
                    }, delay);
                })(evt);
            }

            // 在 click 事件发出后再直接调用 .click() 作为备用
            setTimeout(() => {
                try {
                    element.click();
                } catch (e) {
                    Logger.log(`原生 click() 失败: ${e.message}`, 'warn');
                }
            }, delay + 50);

            return true;
        }

        // ---- 模拟滚动 ----
        function simulateScroll() {
            const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
            if (maxScroll <= 0) return;

            // 随机滚动到页面某处
            const target = Math.floor(Math.random() * maxScroll);
            window.scrollTo({
                top: target,
                behavior: 'smooth',
            });
        }

        function startScrollTimer() {
            if (scrollTimer) return;
            const config = ConfigStore.load();
            if (!config.simulateScroll) return;

            function scheduleNext() {
                if (!ConfigStore.load().simulateScroll || !ConfigStore.load().enabled) {
                    stopScrollTimer();
                    return;
                }
                if (visibilityPaused) {
                    // 页面隐藏时跳过本次滚动
                    scrollTimer = setTimeout(scheduleNext, 10000);
                    return;
                }
                scrollTimer = setTimeout(() => {
                    simulateScroll();
                    scheduleNext();
                }, 30000 + Math.random() * 60000); // 30-90 秒随机
            }

            scheduleNext();
        }

        function stopScrollTimer() {
            if (scrollTimer) {
                clearTimeout(scrollTimer);
                scrollTimer = null;
            }
        }

        // ---- 页面可见性监听 ----
        function onVisibilityChange() {
            visibilityPaused = document.hidden;
        }

        function isVisible() {
            return !document.hidden && !visibilityPaused;
        }

        function initVisibilityListener() {
            document.addEventListener('visibilitychange', onVisibilityChange);
        }

        function destroyVisibilityListener() {
            document.removeEventListener('visibilitychange', onVisibilityChange);
        }

        return {
            randomDelay,
            getRandomDelayFromConfig,
            simulateHumanClick,
            simulateScroll,
            startScrollTimer,
            stopScrollTimer,
            initVisibilityListener,
            destroyVisibilityListener,
            isVisible,
        };
    })();

    // ============================================================
    //  组件 E: Scheduler（调度器）
    //  维护职位队列，逐个处理，带随机延迟和重试机制
    // ============================================================

    const Scheduler = (() => {
        let queue = [];
        let running = false;
        let timerId = null;
        let lastRefreshTime = 0;  // 上次扫描时间戳（去重）

        // ---- 刷新队列（从 JobScanner 获取新职位） ----
        function refreshQueue() {
            var now = Date.now();
            // 2秒内不重复扫描
            if (now - lastRefreshTime < 2000) return;
            lastRefreshTime = now;

            const newJobs = JobScanner.scan();
            // 去重：过滤掉已在队列中的
            const existingIds = new Set(queue.map(j => j.jobId));
            const freshJobs = newJobs.filter(j => !existingIds.has(j.jobId));

            if (freshJobs.length > 0) {
                queue.push(...freshJobs);
                Logger.log(`队列更新: +${freshJobs.length} 个职位, 总数: ${queue.length}`);
            } else if (running && queue.length === 0) {
                // 静默
            }
        }

        // 强制立即刷新（忽略防抖，供 start 调用）
        function forceRefresh() {
            lastRefreshTime = 0;
            refreshQueue();
        }

        // ---- 启动 ----
        function start() {
            if (running) return;
            running = true;
            const config = ConfigStore.load();
            if (config.debugMode) {
                Logger.log('⚠ 调试模式已开启 — 不会实际点击任何按钮！仅模拟扫描流程', 'warn');
            }
            Logger.log('▶ 调度器已启动', 'success');

            // === 诊断：每次启动时输出（不受调试模式影响）===
            var dc = document.querySelector('.job-card-wrap');
            if (dc) {
                var h = dc.outerHTML.substring(0, 600);
                Logger.log('【1.卡片HTML】' + h);
                var as = dc.querySelectorAll('a');
                var ahrefs = [];
                for (var ai = 0; ai < as.length; ai++) {
                    ahrefs.push('<a href="' + (as[ai].getAttribute('href') || '#') + '">' + (as[ai].textContent||'').substring(0,15) + '</a>');
                }
                Logger.log('【2.a标签(' + as.length + '个)】' + ahrefs.join(' | '));
                var rr = dc.getBoundingClientRect();
                var ep = document.elementFromPoint(rr.left + rr.width/2, rr.top + rr.height/2);
                if (ep) {
                    var pa = ep.closest('a');
                    Logger.log('【3.elementFromPoint】<' + ep.tagName.toLowerCase()
                        + (ep.className?' class="'+ep.className.toString().substring(0,40)+'"':'')
                        + '> text="'+(ep.textContent||'').substring(0,30)+'" aHref='+(pa?pa.getAttribute('href'):'无'));
                }
                Logger.log('【4.URL】' + window.location.href);
            }
            var all = document.querySelectorAll('a,button,span,div');
            var cb = null;
            for (var ci = 0; ci < all.length; ci++) {
                if ((all[ci].textContent||'').trim() === '立即沟通') { cb = all[ci]; break; }
            }
            if (cb) {
                var parents = [];
                var p = cb;
                for (var pi = 0; pi < 4 && p; pi++) {
                    parents.push('<' + p.tagName.toLowerCase()
                        + (p.className ? ' class="' + p.className.toString().substring(0,40) + '"' : '')
                        + (p.id ? ' id="' + p.id + '"' : '') + '>');
                    p = p.parentElement;
                }
                Logger.log('【5.沟通按钮父链】' + parents.join(' → '));
            } else {
                Logger.log('【5.沟通按钮】未找到!', 'error');
            }
            // 诊断结束

            try { startAutoScan(); } catch(e) { Logger.log('startAutoScan异常: ' + e.message, 'error'); }
            try { PopupHandler.startAutoCheck(); } catch(e) { Logger.log('startAutoCheck异常: ' + e.message, 'error'); }
            try { forceRefresh(); } catch(e) { Logger.log('forceRefresh异常: ' + e.message, 'error'); }
            try { processNext(); } catch(e) { Logger.log('processNext异常: ' + e.message, 'error'); }
        }

        // ---- 停止 ----
        function stop() {
            running = false;
            if (timerId) { clearTimeout(timerId); timerId = null; }
            stopAutoScan();
            PopupHandler.stopAutoCheck();
            Logger.log('⏸ 调度器已停止', 'warn');
        }

        // ---- 重置 ----
        function reset() {
            stop();
            queue = [];
        }

        // ---- 获取队列大小 ----
        function getQueueSize() {
            return queue.length;
        }

        // ---- 处理下一个职位 ----
        function processNext() {
            if (!running) return;

            const config = ConfigStore.load();

            // 检查每日上限
            const stats = ConfigStore.getStats();
            if (stats.clicked >= config.dailyLimit) {
                Logger.log(`已达到每日沟通上限 (${config.dailyLimit})，自动停止`, 'warn');
                stop();
                config.enabled = false;
                ConfigStore.save(config);
                return;
            }

            // 检查页面可见性
            if (!AntiDetection.isVisible()) {
                timerId = setTimeout(processNext, 2000);
                return;
            }

            // 刷新队列获取最新职位
            refreshQueue();

            // 清理无效队列项（按钮已脱离 DOM / 已处理）
            const processedIds = ConfigStore.getProcessedIds();
            while (queue.length > 0) {
                const candidate = queue[0];

                // 检查是否已处理
                if (processedIds.ids.includes(candidate.jobId)) {
                    queue.shift();
                    continue;
                }

                // 检查卡片是否还在 DOM 中
                if (!document.contains(candidate.cardElement)) {
                    queue.shift();
                    continue;
                }

                // 找到有效职位
                break;
            }

            if (queue.length === 0) {
                // 队列空时静默等待（定时扫描会自动填充）
                timerId = setTimeout(processNext, 2000);
                return;
            }

            const job = queue[0];
            const delay = AntiDetection.getRandomDelayFromConfig();
            const delaySec = (delay / 1000).toFixed(1);

            Logger.log(`等待 ${delaySec} 秒 → ${job.title} @ ${job.company}`);

            timerId = setTimeout(() => {
                if (!running) return;

                try {
                    // 检查卡片是否还在 DOM 中
                    if (!document.contains(job.cardElement)) {
                        Logger.log('卡片已脱离DOM，跳过: ' + job.title, 'warn');
                        queue.shift();
                        timerId = setTimeout(processNext, 1000);
                        return;
                    }

                    // 先滚动到目标位置
                    if (config.simulateScroll) {
                        job.cardElement.scrollIntoView({
                            behavior: 'smooth',
                            block: 'center',
                        });
                    }

                    // 滚动后短暂等待，然后点击
                    setTimeout(() => {
                        if (!running) return;
                        executeClick(job);
                    }, 600 + Math.random() * 800);

                } catch (err) {
                    Logger.log(`处理异常: ${err.message}`, 'error');
                    ConfigStore.incrementErrors();
                    queue.shift();
                    timerId = setTimeout(processNext, 2000);
                }
            }, delay);
        }

        // ---- 执行点击（两步：先点卡片选中 → 再点右侧沟通按钮） ----
        function executeClick(job, retryCount) {
            retryCount = retryCount || 0;
            const config = ConfigStore.load();

            // 步骤1: 从DOM实时查找卡片（调试模式也执行，让右侧面板更新）
            var jobId = job.jobId;
            var card = document.querySelector('.job-card-wrap[data-lid="' + jobId + '"]')
                    || document.querySelector('[data-lid="' + jobId + '"]')
                    || (document.contains(job.cardElement) ? job.cardElement : null);

            if (!card) {
                Logger.log('卡片已不在DOM中，跳过: ' + job.title, 'warn');
                ConfigStore.incrementErrors(); UIPanel.updateStats(ConfigStore.getStats());
                queue.shift(); timerId = setTimeout(processNext, 2000); return;
            }

            // 高亮卡片
            card.style.outline = '3px solid #e6a23c'; card.style.outlineOffset = '2px';
            setTimeout(function() { card.style.outline = ''; card.style.outlineOffset = ''; }, 2000);

            Logger.log('点击卡片: ' + job.title);

            // 核心策略：点击卡片内的 .job-name 链接（Vue Router 拦截 a 标签实现 SPA 导航）
            var jobLink = card.querySelector('.job-name')
                       || card.querySelector('a[href*="job_detail"]')
                       || card.querySelector('a');
            if (jobLink) {
                jobLink.click();
                Logger.log('已点击链接: ' + (jobLink.getAttribute('href') || '').substring(0, 40));
            } else {
                // 兜底：直接跳转到职位详情URL
                Logger.log('卡片内无链接，跳过: ' + job.title, 'warn');
                ConfigStore.incrementErrors();
                UIPanel.updateStats(ConfigStore.getStats());
                queue.shift();
                timerId = setTimeout(processNext, 2000);
                return;
            }

            // 步骤2: 等待右侧面板渲染，然后找"立即沟通"按钮
            var waitTime = 800 + Math.random() * 700; // 0.8-1.5秒等待
            setTimeout(function() {
                if (!running) return;

                // 在全局搜索"立即沟通"按钮（此时右侧面板已更新）
                var contactBtn = null;
                var allEls = document.querySelectorAll('a, button, span, div');
                for (var i = 0; i < allEls.length; i++) {
                    var el = allEls[i];
                    var text = (el.textContent || '').trim();
                    if (text === '立即沟通' || text === '沟通' || text === '继续沟通') {
                        var rect = el.getBoundingClientRect();
                        if (rect.width > 0 && rect.height > 0) {
                            contactBtn = el;
                            break; // 找到第一个可见的即可
                        }
                    }
                }

                if (contactBtn) {
                    // 调试模式：卡片已点击（面板已更新），但不实际点击沟通
                    if (config.debugMode) {
                        Logger.log('🔍 [调试] 跳过沟通: ' + job.title + ' - ' + (job.company || '?'), 'warn');
                        ConfigStore.addProcessedId(job.jobId);
                        UIPanel.updateStats(ConfigStore.getStats());
                        queue.shift();
                        timerId = setTimeout(processNext, 1500);
                        return;
                    }

                    // 找到了！点击沟通按钮
                    AntiDetection.simulateHumanClick(contactBtn);
                    Logger.log('已点击沟通: ' + job.title + ' - ' + (job.company || '?') + ' (' + (job.salary || '薪资未显示') + ')', 'success');

                    ConfigStore.addProcessedId(job.jobId);
                    ConfigStore.incrementClicked();
                    UIPanel.updateStats(ConfigStore.getStats());

                    contactBtn.style.outline = '2px solid #67c23a';
                    contactBtn.style.outlineOffset = '2px';
                    queue.shift();

                    // 关闭弹出的"完善简历"对话框
                    setTimeout(function() {
                        var closeBtn = null;

                        // 优先找"留在此页"按钮（BOSS完善简历弹窗）
                        var stayBtn = document.querySelector('.boss-dialog .btn-stay')
                                   || document.querySelector('[class*="dialog"] .btn-stay');
                        if (!stayBtn) {
                            // 遍历所有可见弹窗找"留在此页"文字
                            var dialogs = document.querySelectorAll('[class*="dialog"], [class*="modal"], [class*="popup"], [class*="drawer"]');
                            for (var di = 0; di < dialogs.length; di++) {
                                var d = dialogs[di];
                                if (d.offsetWidth > 0 && d.offsetHeight > 0) {
                                    var btns = d.querySelectorAll('a, button, span, div');
                                    for (var bi = 0; bi < btns.length; bi++) {
                                        var bt = (btns[bi].textContent||'').trim();
                                        if (bt === '留在此页' || bt === '我知道了' || bt === '确定' || bt === '知道了') {
                                            stayBtn = btns[bi]; break;
                                        }
                                    }
                                    if (stayBtn) break;
                                }
                            }
                        }
                        closeBtn = stayBtn;

                        // 通用关闭按钮
                        if (!closeBtn) {
                            closeBtn = document.querySelector('.dialog-chat .dialog-close')
                                    || document.querySelector('[class*="chat"] [class*="close"]')
                                    || document.querySelector('.boss-dialog .dialog-close')
                                    || document.querySelector('.van-dialog__close');
                        }

                        if (closeBtn) {
                            closeBtn.click();
                            Logger.log('已关闭弹窗');
                        }
                        timerId = setTimeout(processNext, 1500 + Math.random() * 1000);
                    }, 1500);
                } else if (retryCount < 1) {
                    // 没找到，重试一次（可能面板渲染慢）
                    Logger.log('未找到沟通按钮，1秒后重试...', 'warn');
                    setTimeout(function() {
                        executeClick(job, retryCount + 1);
                    }, 1000);
                } else {
                    // 重试也失败
                    Logger.log('⚠ 找不到沟通按钮，跳过: ' + job.title, 'error');
                    ConfigStore.incrementErrors();
                    UIPanel.updateStats(ConfigStore.getStats());
                    queue.shift();
                    timerId = setTimeout(processNext, 2000);
                }
            }, waitTime);
        }

        return {
            start,
            stop,
            reset,
            refreshQueue,
            forceRefresh,
            getQueueSize,
        };
    })();

    // ============================================================
    //  弹窗处理（简化版：仅在运行时手动触发检查）
    // ============================================================

    const PopupHandler = (() => {

        // 常见弹窗选择器
        const POPUP_SELECTORS = [
            '.dialog-resume', '.resume-dialog', '[class*="resume-dialog"]',
            '.boss-dialog', '.van-dialog', '.modal',
            '[class*="dialog"]', '[class*="modal"]',
            '.login-modal', '.dialog-login',
        ];

        const AUTO_CLOSE_KEYWORDS = [
            '完善在线简历', '完善简历', '简历不完整',
            '请先登录', '登录后可', '提示', '知道了', '确定', '我知道了',
        ];

        const PRESERVE_KEYWORDS = ['沟通', '发送', '消息', '聊天'];

        function init() {
            // 使用定时检查代替 MutationObserver（更安全，不易被检测）
            // 注意：需要手动调用 startAutoCheck() 来开始定时检查
        }

        let checkInterval = null;
        function startAutoCheck() {
            if (checkInterval) return;
            checkInterval = setInterval(checkAndClosePopups, 3000);
        }
        function stopAutoCheck() {
            if (checkInterval) { clearInterval(checkInterval); checkInterval = null; }
        }

        function checkAndClosePopups() {
            const config = ConfigStore.load();
            if (!config.enabled) return; // 仅在启用时处理

            for (const sel of POPUP_SELECTORS) {
                const popups = document.querySelectorAll(sel);
                for (const popup of popups) {
                    // 检查是否可见
                    if (!isElementVisible(popup)) continue;

                    const text = popup.textContent || '';

                    // 优先检查应关闭的关键词（如"完善简历"弹窗）→ 直接关
                    const shouldClose = AUTO_CLOSE_KEYWORDS.some(k => text.includes(k));
                    if (shouldClose) {
                        // 找到关闭按钮直接处理
                    } else {
                        // 不是自动关闭的弹窗，检查是否应保留（聊天窗口）
                        const shouldPreserve = PRESERVE_KEYWORDS.some(k => text.includes(k));
                        if (shouldPreserve) continue;
                        // 既不是要关的也不是要留的，跳过
                        continue;
                    }

                    // 查找关闭/确认按钮
                    const closeBtn = findCloseButton(popup);
                    if (closeBtn) {
                        Logger.log(`检测到弹窗: "${text.substring(0, 30)}..."，自动关闭`);
                        setTimeout(() => {
                            try { closeBtn.click(); } catch (e) { /* 忽略 */ }
                        }, 300 + Math.random() * 500);
                    }
                }
            }
        }

        function findCloseButton(popup) {
            // 查找确定/知道了/关闭按钮
            const closeTexts = ['确定', '知道了', '我知道了', '关闭', '×', '确认', '好的', '留在此页'];
            const allBtns = popup.querySelectorAll('a, button, span[class*="btn"], div[class*="btn"]');
            for (const btn of allBtns) {
                const t = btn.textContent.trim();
                if (closeTexts.some(ct => t === ct || t.includes(ct))) {
                    return btn;
                }
            }
            // 回退：找弹窗内第一个可见的 button
            const firstBtn = popup.querySelector('button');
            if (firstBtn && isElementVisible(firstBtn)) return firstBtn;
            return null;
        }

        function isElementVisible(el) {
            if (!el) return false;
            const style = window.getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') return false;
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
        }

        function destroy() {
            stopAutoCheck();
        }

        return { init, destroy, checkAndClosePopups, startAutoCheck, stopAutoCheck };
    })();

    // ============================================================
    //  定时扫描（替代 MutationObserver，更安全）
    // ============================================================

    let scanTimer = null;

    function startAutoScan() {
        if (scanTimer) return;
        // 每 6 秒扫描一次新出现的职位（首次3秒后触发）
        function tick() {
            if (!ConfigStore.load().enabled) { stopAutoScan(); return; }
            JobScanner.discoverCardSelector();
            Scheduler.refreshQueue();
            PopupHandler.checkAndClosePopups();
            scanTimer = setTimeout(tick, 6000);
        }
        scanTimer = setTimeout(tick, 3000);
    }

    function stopAutoScan() {
        if (scanTimer) { clearTimeout(scanTimer); scanTimer = null; }
    }

    // ============================================================
    //  主初始化（安全模式：延迟+手动触发）
    // ============================================================

    // 启动标志
    let initialized = false;

    function init() {
        if (initialized) return;
        initialized = true;

        // 安全检查：只在职位搜索页初始化
        const url = window.location.href;
        const isJobPage = url.includes('/web/geek/job');
        if (!isJobPage) {
            console.log('[BOSS助手] 当前非职位搜索页，跳过初始化:', url);
            return;
        }

        console.log('[BOSS助手] BOSS直聘自动沟通助手 v1.0.0');

        try {
            const config = ConfigStore.load();
            console.log('[BOSS助手] 配置已加载:', config.keywords.length, '个关键词');

            // 初始化 UI 面板
            UIPanel.init();

            // 发现卡片选择器
            JobScanner.discoverCardSelector();

            // 初始化反检测层
            AntiDetection.initVisibilityListener();

            console.log('[BOSS助手] 初始化完成 ✅');

        } catch (err) {
            console.error('[BOSS助手] 初始化失败:', err);
        }
    }

    // 延迟初始化 — 等页面完全稳定后再注入，避免触发BOSS安全检测
    function tryInit() {
        if (!document.body) {
            setTimeout(tryInit, 500);
            return;
        }
        // 等待 1 秒让 DOM 稳定
        setTimeout(init, 1000);
    }

    // DOM 加载完成后再等 8 秒
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', tryInit);
    } else {
        tryInit();
    }

})();
