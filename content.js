/* Spotify 广告静音器 v1.4.0（极简安全版 + 日志）
 * 仅作用于 https://open.spotify.com/*
 *
 * v1.4 在 v1.3 基础上只做一件事：加日志。
 *   · 事件发生时记录一行（检测到广告 / 静音 / 恢复 / 出错）
 *   · 同时写 console 和 chrome.storage.local 的 samLogs（最多 300 条）
 *   · 不做高频写入，不增加 DOM 操作
 *   · 依然没有 MutationObserver、没有 seek、没有倍速、没有全页遍历
 */
(function () {
  'use strict';

  if (window.__spotifyAdMuterLoaded) return;
  window.__spotifyAdMuterLoaded = true;

  var TAG = '[SpotifyAdMuter]';
  var POLL_MS = 600;
  var LOG_KEY = 'samLogs';
  var LOG_MAX = 300;

  var enabled = true;
  var muteAds = true;
  var showBadgeOn = true;
  var adCount = 0;

  var adActive = false;
  var adSince = 0;
  var badge = null;
  var muted = false;
  var savedMuted = false;

  /* ---------- 0. 日志 ---------- */
  var logs = [];
  var saveTimer = null;
  var LOG_URL = 'http://127.0.0.1:8790/';

  function stamp() {
    var d = new Date();
    var p = function (n, w) {
      var s = String(n);
      while (s.length < (w || 2)) s = '0' + s;
      return s;
    };
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) +
      '.' + p(d.getMilliseconds(), 3);
  }

  // 直接发到本地日志服务（log-server.py）；服务没开就静默忽略
  function postLog(line) {
    try {
      if (typeof fetch !== 'function') return;
      fetch(LOG_URL, {
        method: 'POST',
        mode: 'cors',
        headers: { 'Content-Type': 'text/plain' },
        body: line
      }).catch(function () {});
    } catch (e) {}
  }

  function saveLogs() {
    if (saveTimer) return;
    saveTimer = setTimeout(function () {
      saveTimer = null;
      try {
        chrome.storage.local.set({ samLogs: logs.slice(-LOG_MAX) });
      } catch (e) {}
    }, 800);
  }

  function logEvt(kind, detail) {
    var line = stamp() + ' [' + kind + '] ' + (detail || '');
    logs.push(line);
    if (logs.length > LOG_MAX) logs = logs.slice(-LOG_MAX);
    try { console.log(TAG, line); } catch (e) {}
    postLog(line);
    saveLogs();
  }

  function log() {
    try { console.log.apply(console, [TAG].concat([].slice.call(arguments))); } catch (e) {}
  }

  // 捕获脚本异常，写进日志（不影响页面）
  window.addEventListener('error', function (ev) {
    try {
      if (ev && ev.filename && ev.filename.indexOf('content.js') === -1 &&
          String(ev.message || '').indexOf('SpotifyAdMuter') === -1) return;
      logEvt('ERROR', (ev.message || 'unknown') + ' @' + (ev.lineno || 0));
    } catch (e) {}
  });

  /* ---------- 1. 读设置 ---------- */
  try {
    chrome.storage.local.get({ enabled: true, muteAds: true, showBadge: true }, function (res) {
      if (chrome.runtime.lastError || !res) return;
      enabled = res.enabled !== false;
      muteAds = res.muteAds !== false;
      showBadgeOn = res.showBadge !== false;
      logEvt('INIT', 'enabled=' + enabled + ' muteAds=' + muteAds + ' showBadge=' + showBadgeOn);
      if (!enabled && adActive) stopAd();
    });
  } catch (e) {}

  try {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== 'local') return;
      // 只响应 3 个设置键；忽略 samLogs 等其它键，避免日志写入触发死循环
      var hit = ('enabled' in changes) || ('muteAds' in changes) || ('showBadge' in changes);
      if (!hit) return;
      if ('enabled' in changes) enabled = changes.enabled.newValue !== false;
      if ('muteAds' in changes) muteAds = changes.muteAds.newValue !== false;
      if ('showBadge' in changes) {
        showBadgeOn = changes.showBadge.newValue !== false;
        if (!showBadgeOn) hideBadge();
      }
      logEvt('SETTING', 'enabled=' + enabled + ' muteAds=' + muteAds + ' showBadge=' + showBadgeOn);
      if (!enabled && adActive) stopAd();
    });
  } catch (e) {}

  /* ---------- 2. 广告判定 ---------- */
  function detectAdDetail() {
    try {
      if (document.querySelector('[data-testid="context-item-info-ad-subtitle"]')) {
        return 'context-item-info-ad-subtitle';
      }
      if (document.querySelector('[data-testid="context-item-info-ad-title"]')) {
        return 'context-item-info-ad-title';
      }

      var widget = document.querySelector('[data-testid="now-playing-widget"]');
      if (widget) {
        var label = widget.getAttribute('aria-label') || '';
        if (/advertisement|广告/i.test(label)) return 'widget-aria:' + label.slice(0, 60);

        var link = widget.querySelector('a[href]');
        if (link) {
          var href = link.getAttribute('href') || '';
          if (/\/ad(s|vert)?(\/|\?|$)|sponsored/i.test(href)) return 'href:' + href.slice(0, 80);
        }
      }

      var sub = document.querySelector('[data-testid="context-item-info-subtitles"]');
      if (sub) {
        var t = (sub.textContent || '').trim();
        if (/^advertisement$/i.test(t) || t === '广告') return 'subtitle-text';
      }
    } catch (e) {
      logEvt('ERROR', 'detectAd: ' + (e && e.message));
    }
    return '';
  }

  function detectAd() {
    return detectAdDetail() !== '';
  }

  /* ---------- 3. 找正在播的音频 ---------- */
  function findAudio() {
    try {
      var list = document.querySelectorAll('audio');
      for (var i = 0; i < list.length; i++) {
        var el = list[i];
        if (!el.paused && !el.ended) return el;
      }
    } catch (e) {}
    return null;
  }

  function countAudio() {
    try { return document.querySelectorAll('audio').length; } catch (e) { return -1; }
  }

  /* ---------- 4. 静音 / 恢复 ---------- */
  function muteAll() {
    if (muted) return;
    muted = true;
    try {
      var list = document.querySelectorAll('audio');
      for (var i = 0; i < list.length; i++) {
        var el = list[i];
        if (i === 0) savedMuted = el.muted;
        el.muted = true;
      }
      logEvt('MUTE', 'audio 数量=' + list.length + ' 原 muted=' + savedMuted);
    } catch (e) {
      logEvt('ERROR', 'muteAll: ' + (e && e.message));
    }
  }

  function unmuteAll() {
    if (!muted) return;
    muted = false;
    try {
      var list = document.querySelectorAll('audio');
      for (var i = 0; i < list.length; i++) {
        list[i].muted = savedMuted;
      }
      logEvt('UNMUTE', '已恢复 muted=' + savedMuted + ' audio 数量=' + list.length);
    } catch (e) {
      logEvt('ERROR', 'unmuteAll: ' + (e && e.message));
    }
  }

  /* ---------- 5. 浮标 ---------- */
  function showBadge() {
    if (!showBadgeOn) return;
    try {
      if (!badge) {
        badge = document.createElement('div');
        badge.id = 'sam-ad-badge';
        var root = document.body || document.documentElement;
        if (root) root.appendChild(badge);
      }
      badge.textContent = '🔇 广告已静音 · 累计 ' + adCount + ' 次';
      badge.style.display = 'flex';
    } catch (e) {}
  }

  function hideBadge() {
    try { if (badge) badge.style.display = 'none'; } catch (e) {}
  }

  /* ---------- 6. 状态切换 ---------- */
  function startAd(detail) {
    if (adActive) return;
    adActive = true;
    adSince = Date.now();
    adCount++;
    try { chrome.storage.local.set({ samAdCount: adCount }); } catch (e) {}
    logEvt('AD_START', '命中=' + (detail || '?') + ' 累计=' + adCount);
    showBadge();
    if (muteAds) muteAll();
  }

  function stopAd() {
    if (!adActive) return;
    var ms = Date.now() - adSince;
    adActive = false;
    logEvt('AD_END', '持续=' + (ms / 1000).toFixed(1) + 's');
    unmuteAll();
    hideBadge();
  }

  /* ---------- 7. 轮询 ---------- */
  function tick() {
    try {
      if (!enabled || !muteAds) {
        if (adActive) stopAd();
        return;
      }
      var detail = detectAdDetail();
      if (detail) {
        startAd(detail);
        if (muted) {
          var list = document.querySelectorAll('audio');
          for (var i = 0; i < list.length; i++) {
            if (!list[i].muted) list[i].muted = true;
          }
        }
      } else if (adActive) {
        stopAd();
      }
    } catch (e) {
      logEvt('ERROR', 'tick: ' + (e && e.message));
    }
  }

  /* ---------- 7.5 响应 popup 查询 ---------- */
  try {
    chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
      if (!msg) return false;
      if (msg.type === 'SAM_STATUS') {
        sendResponse({
          adActive: adActive,
          adSince: adSince,
          enabled: enabled,
          muteAds: muteAds,
          audioCount: countAudio(),
          adCount: adCount,
          version: '1.4.0'
        });
        return true;
      }
      if (msg.type === 'SAM_GET_LOGS') {
        sendResponse({ logs: logs.slice(-LOG_MAX) });
        return true;
      }
      if (msg.type === 'SAM_CLEAR_LOGS') {
        logs = [];
        try { chrome.storage.local.set({ samLogs: [] }); } catch (e) {}
        sendResponse({ ok: true });
        return true;
      }
      return false;
    });
  } catch (e) {}

  /* ---------- 8. 启动 ---------- */
  function start() {
    if (!document.getElementById('sam-ad-badge')) badge = null;
    // 把上次的日志读回来，方便刷新后仍能看到历史
    try {
      chrome.storage.local.get({ samLogs: [], samAdCount: 0 }, function (res) {
        if (chrome.runtime.lastError || !res) return;
        if (res.samAdCount) adCount = res.samAdCount;
        if (res.samLogs && res.samLogs.length && logs.length === 0) logs = res.samLogs.slice(-LOG_MAX);
      });
    } catch (e) {}

    setInterval(tick, POLL_MS);
    tick();
    logEvt('LOAD', '版本=1.4.0 轮询=' + POLL_MS + 'ms');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }

  /* ---------- 9. 调试入口 ---------- */
  window.__spotifyAdMuter = {
    version: '1.4.0',
    detectAd: detectAd,
    detectAdDetail: detectAdDetail,
    findAudio: findAudio,
    getLogs: function () { return logs.slice(); },
    clearLogs: function () { logs = []; },
    copyLogs: function () {
      var text = logs.join('\n');
      try { return text; } catch (e) { return ''; }
    },
    getState: function () {
      return {
        adActive: adActive,
        adSince: adSince,
        enabled: enabled,
        muteAds: muteAds,
        muted: muted,
        audioCount: countAudio()
      };
    }
  };
})();
