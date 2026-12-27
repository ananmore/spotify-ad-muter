/* Spotify 广告静音器 v1.7.0（主世界音频钩子 + 温和加速自动回退 + 日志）
 * 仅作用于 https://open.spotify.com/*
 *
 * v1.6 修复了静音失效：main-hook.js 在页面主世界 hook play() 抓真实媒体元素。
 * v1.7 新增广告期间 2x 温和加速（不动 currentTime），一旦停滞/倍速被重置/超时，
 * 立刻恢复原速并自动退回纯静音（等同 v1.6 行为）。
 *
 * 依然：无 seek、无 MutationObserver、无全页遍历。
 */
(function () {
  'use strict';

  if (window.__spotifyAdMuterLoaded) return;
  window.__spotifyAdMuterLoaded = true;

  var TAG = '[SpotifyAdMuter]';
  var VERSION = '1.7.0';
  var POLL_MS = 600;
  var AD_GRACE_MS = 1500;
  var LOG_KEY = 'samLogs';
  var LOG_MAX = 300;
  var LOG_URL = 'http://127.0.0.1:8790/';

  var enabled = true;
  var muteAds = true;
  var showBadgeOn = true;
  var adCount = 0;

  var adActive = false;
  var adSince = 0;
  var lastAdSeen = 0;
  var lastTrace = 0;
  var badge = null;
  var muted = false;
  var savedMuted = false;

  var mediaCount = 0;
  var mediaPlaying = 0;
  var uiMutedByUs = false;
  var uiMuteAttempts = 0;

  var speedUpOn = true;
  var speedActive = false;
  var speedAborted = false;
  var speedAbortReason = '';

  /* ---------- 0. 日志 ---------- */
  var logs = [];
  var saveTimer = null;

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

  window.addEventListener('error', function (ev) {
    try {
      if (ev && ev.filename && ev.filename.indexOf('content.js') === -1 &&
          ev.filename.indexOf('main-hook.js') === -1 &&
          String(ev.message || '').indexOf('SpotifyAdMuter') === -1) return;
      logEvt('ERROR', (ev.message || 'unknown') + ' @' + (ev.lineno || 0));
    } catch (e) {}
  });

  /* ---------- 1. 主世界钩子通信 ---------- */
  function setMainMuted(flag) {
    try {
      document.dispatchEvent(new Event(flag ? 'sam-mute-on' : 'sam-mute-off'));
    } catch (e) {}
  }

  function setSpeed(flag) {
    try {
      document.dispatchEvent(new Event(flag ? 'sam-speed-on' : 'sam-speed-off'));
    } catch (e) {}
  }

  function startSpeed() {
    if (!speedUpOn || speedAborted || !muteAds || !enabled) return;
    if (speedActive) return;
    setSpeed(true);
  }

  function stopSpeed() {
    if (!speedActive) return;
    setSpeed(false);
  }

  try {
    document.addEventListener('sam-media-update', function (ev) {
      var d = ev && ev.detail;
      if (!d) return;
      mediaCount = d.count || 0;
      mediaPlaying = d.playing || 0;
      if (d.wantMuted && adActive && mediaCount === 0 && uiMuteAttempts === 0) {
        uiMuteAttempts++;
        logEvt('FALLBACK', '主世界 audio=0，改用界面静音按钮');
      }
    });
    document.addEventListener('sam-speed-update', function (ev) {
      var d = ev && ev.detail;
      if (!d) return;
      if (d.active && !speedActive) {
        speedActive = true;
        logEvt('SPEED_ON', '2x 加速已启用');
      } else if (!d.active && speedActive) {
        speedActive = false;
        if (d.reason && d.reason !== 'off') {
          logEvt('SPEED_OFF', '原因=' + d.reason + ' 已恢复原速');
        }
      }
    });
    document.addEventListener('sam-speed-abort', function (ev) {
      var d = ev && ev.detail;
      speedAborted = true;
      speedActive = false;
      speedAbortReason = (d && d.reason) || '未知';
      logEvt('SPEED_ABORT', '原因=' + speedAbortReason + '，已回退纯静音');
    });
  } catch (e) {}

  /* ---------- 2. 读设置 ---------- */
  try {
    chrome.storage.local.get({ enabled: true, muteAds: true, showBadge: true, speedUp: true }, function (res) {
      if (chrome.runtime.lastError || !res) return;
      enabled = res.enabled !== false;
      muteAds = res.muteAds !== false;
      showBadgeOn = res.showBadge !== false;
      speedUpOn = res.speedUp !== false;
      logEvt('INIT', 'enabled=' + enabled + ' muteAds=' + muteAds +
        ' showBadge=' + showBadgeOn + ' speedUp=' + speedUpOn);
      if (!enabled && adActive) stopAd();
    });
  } catch (e) {}

  try {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== 'local') return;
      var hit = ('enabled' in changes) || ('muteAds' in changes) ||
        ('showBadge' in changes) || ('speedUp' in changes);
      if (!hit) return;
      if ('enabled' in changes) enabled = changes.enabled.newValue !== false;
      if ('muteAds' in changes) muteAds = changes.muteAds.newValue !== false;
      if ('showBadge' in changes) {
        showBadgeOn = changes.showBadge.newValue !== false;
        if (!showBadgeOn) hideBadge();
      }
      if ('speedUp' in changes) {
        speedUpOn = changes.speedUp.newValue !== false;
        if (speedUpOn) speedAborted = false;
        else stopSpeed();
      }
      logEvt('SETTING', 'enabled=' + enabled + ' muteAds=' + muteAds +
        ' showBadge=' + showBadgeOn + ' speedUp=' + speedUpOn);
      if (!enabled && adActive) stopAd();
    });
  } catch (e) {}

  /* ---------- 3. 广告判定 ---------- */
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

  /* ---------- 4. 界面静音按钮兜底 ---------- */
  function findMuteButton() {
    try {
      var sels = [
        'button[data-testid="volume-bar-toggle-mute-button"]',
        'button[aria-label="Mute"]',
        'button[aria-label="Unmute"]',
        'button[aria-label="静音"]',
        'button[aria-label="取消静音"]',
        '[data-testid="volume-bar"] button'
      ];
      for (var i = 0; i < sels.length; i++) {
        var b = document.querySelector(sels[i]);
        if (b) return b;
      }
    } catch (e) {}
    return null;
  }

  function isUiMuted(btn) {
    try {
      var label = (btn.getAttribute('aria-label') || '') + ' ' + (btn.getAttribute('title') || '');
      if (/unmute|取消静音|解除静音/i.test(label)) return true;
      if (/^mute|静音/i.test(label)) return false;
      if (btn.getAttribute('aria-pressed') === 'true') return true;
    } catch (e) {}
    return null;
  }

  function uiSetMuted(want) {
    try {
      var btn = findMuteButton();
      if (!btn) return false;
      var state = isUiMuted(btn);
      if (state === null || state === want) return false;
      btn.click();
      uiMutedByUs = want;
      return true;
    } catch (e) {
      return false;
    }
  }

  /* ---------- 5. 静音 / 恢复 ---------- */
  function countAudio() {
    var n = 0;
    try { n = document.querySelectorAll('audio').length; } catch (e) {}
    return Math.max(n, mediaCount);
  }

  function findAudio() {
    try {
      var list = document.querySelectorAll('audio');
      for (var i = 0; i < list.length; i++) {
        if (!list[i].paused && !list[i].ended) return list[i];
      }
    } catch (e) {}
    return null;
  }

  function muteAll() {
    if (muted) return;
    muted = true;
    uiMuteAttempts = 0;
    try {
      var list = document.querySelectorAll('audio');
      if (list.length) savedMuted = list[0].muted;
      setMainMuted(true);
      // 主世界钩子是同步的，如果没抓到媒体元素就用 UI 静音按钮兜底
      if (mediaCount === 0) {
        var ok = uiSetMuted(true);
        logEvt('MUTE', '主世界 audio=0 界面静音=' + ok + ' dom audio=' + list.length);
      } else {
        logEvt('MUTE', '主世界 audio=' + mediaCount + ' 播放中=' + mediaPlaying + ' dom audio=' + list.length);
      }
    } catch (e) {
      logEvt('ERROR', 'muteAll: ' + (e && e.message));
    }
  }

  function unmuteAll() {
    if (!muted) return;
    muted = false;
    try {
      stopSpeed();
      setMainMuted(false);
      if (uiMutedByUs) {
        uiSetMuted(false);
        uiMutedByUs = false;
      }
      logEvt('UNMUTE', '主世界 audio=' + mediaCount + ' 界面已恢复=' + !uiMutedByUs);
    } catch (e) {
      logEvt('ERROR', 'unmuteAll: ' + (e && e.message));
    }
  }

  /* ---------- 6. 浮标 ---------- */
  function showBadge() {
    if (!showBadgeOn) return;
    try {
      if (!badge) {
        badge = document.createElement('div');
        badge.id = 'sam-ad-badge';
        var root = document.body || document.documentElement;
        if (root) root.appendChild(badge);
      }
      badge.textContent = '🔇 广告已静音' + (speedActive ? ' · 2x' : '') + ' · 累计 ' + adCount + ' 次';
      badge.style.display = 'flex';
    } catch (e) {}
  }

  function hideBadge() {
    try { if (badge) badge.style.display = 'none'; } catch (e) {}
  }

  /* ---------- 7. 状态切换 ---------- */
  function startAd(detail) {
    if (adActive) return;
    adActive = true;
    adSince = Date.now();
    lastAdSeen = adSince;
    lastTrace = adSince;
    adCount++;
    try { chrome.storage.local.set({ samAdCount: adCount }); } catch (e) {}
    logEvt('AD_START', '命中=' + (detail || '?') + ' 累计=' + adCount);
    showBadge();
    if (muteAds) {
      muteAll();
      startSpeed();
    }
  }

  function stopAd() {
    if (!adActive) return;
    var ms = Date.now() - adSince;
    adActive = false;
    logEvt('AD_END', '持续=' + (ms / 1000).toFixed(1) + 's');
    unmuteAll();
    hideBadge();
  }

  /* ---------- 8. 轮询 ---------- */
  function tick() {
    try {
      if (!enabled || !muteAds) {
        if (adActive) stopAd();
        return;
      }
      var detail = detectAdDetail();
      var now = Date.now();
      if (detail) {
        lastAdSeen = now;
        startAd(detail);
        if (muted) {
          // 广告期间反复确认静音，防止新创建的媒体元素漏掉
          setMainMuted(true);
          if (mediaCount === 0 && uiMutedByUs === false && uiMuteAttempts < 3) {
            uiMuteAttempts++;
            uiSetMuted(true);
          }
          if (now - lastTrace >= 5000) {
            lastTrace = now;
            logEvt('AD_TRACE', 'media=' + mediaCount + ' 播放=' + mediaPlaying +
              ' ui静音=' + uiMutedByUs + ' 加速=' + (speedActive ? '2x' : 'off') +
              ' 命中=' + detail);
          }
        }
      } else if (adActive && now - lastAdSeen > AD_GRACE_MS) {
        stopAd();
      }
    } catch (e) {
      logEvt('ERROR', 'tick: ' + (e && e.message));
    }
  }

  /* ---------- 9. 响应 popup 查询 ---------- */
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
          speedUp: speedUpOn,
          speedActive: speedActive,
          speedAborted: speedAborted,
          speedAbortReason: speedAbortReason,
          version: VERSION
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

  /* ---------- 10. 启动 ---------- */
  function start() {
    if (!document.getElementById('sam-ad-badge')) badge = null;
    try {
      chrome.storage.local.get({ samLogs: [], samAdCount: 0 }, function (res) {
        if (chrome.runtime.lastError || !res) return;
        if (res.samAdCount) adCount = res.samAdCount;
        if (res.samLogs && res.samLogs.length && logs.length === 0) logs = res.samLogs.slice(-LOG_MAX);
      });
    } catch (e) {}

    setInterval(tick, POLL_MS);
    tick();
    logEvt('LOAD', '版本=' + VERSION + ' 轮询=' + POLL_MS + 'ms');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }

  /* ---------- 11. 调试入口 ---------- */
  window.__spotifyAdMuter = {
    version: VERSION,
    detectAd: detectAd,
    detectAdDetail: detectAdDetail,
    findAudio: findAudio,
    getLogs: function () { return logs.slice(); },
    clearLogs: function () { logs = []; },
    copyLogs: function () { return logs.join('\n'); },
    getState: function () {
      return {
        adActive: adActive,
        adSince: adSince,
        enabled: enabled,
        muteAds: muteAds,
        muted: muted,
        audioCount: countAudio(),
        mediaCount: mediaCount,
        uiMutedByUs: uiMutedByUs,
        speedUp: speedUpOn,
        speedActive: speedActive,
        speedAborted: speedAborted,
        speedAbortReason: speedAbortReason
      };
    }
  };
})();
