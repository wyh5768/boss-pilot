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
        Logger.log('等待页面就绪...');

        // 后续组件将在此处初始化
        // ConfigStore.init();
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
