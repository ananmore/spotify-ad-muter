/* popup.js — v1.7.0（含日志查看与加速开关） */
(function () {
  'use strict';

  var KEYS = ['enabled', 'muteAds', 'showBadge', 'speedUp'];
  var DEFAULTS = { enabled: true, muteAds: true, showBadge: true, speedUp: true };

  function $(id) { return document.getElementById(id); }

  function render(s) {
    $('enabled').checked = !!s.enabled;
    $('muteAds').checked = !!s.muteAds;
    $('showBadge').checked = !!s.showBadge;
    $('speedUp').checked = !!s.speedUp;
  }

  function read(cb) {
    chrome.storage.local.get(KEYS, function (vals) {
      if (chrome.runtime.lastError) return cb(Object.assign({}, DEFAULTS));
      cb(Object.assign({}, DEFAULTS, vals || {}));
    });
  }

  function setStatus(html) {
    var el = $('status');
    if (el) el.innerHTML = html;
  }

  function getSpotifyTab(cb) {
    chrome.tabs.query({ url: 'https://open.spotify.com/*' }, function (tabs) {
      cb((tabs && tabs[0]) || null);
    });
  }

  function refresh(s) {
    if (!s.enabled) {
      setStatus('已关闭，Spotify 将正常播放广告。');
      return;
    }
    getSpotifyTab(function (tab) {
      if (!tab || !tab.id) {
        setStatus('没有打开的 open.spotify.com 标签页。');
        return;
      }
      chrome.tabs.sendMessage(tab.id, { type: 'SAM_STATUS' }, function (res) {
        if (chrome.runtime.lastError || !res) {
          setStatus('请按 F5 刷新 Spotify 页面让脚本生效。');
          return;
        }
        if (res.adActive) {
          setStatus('<b>正在播放广告，已静音' + (res.speedActive ? ' + 2x 加速' : '') + '</b>');
        } else if (res.speedAborted) {
          setStatus('加速已自动回退（' + (res.speedAbortReason || '异常') + '），当前纯静音。');
        } else {
          setStatus('监控中，广告出现会自动静音。');
        }
        var cnt = $('adcount');
        if (cnt) cnt.innerHTML = '已拦截广告：<b>' + (res.adCount || 0) + '</b> 次';
      });
    });
  }

  /* ---------- 日志 ---------- */
  var logVisible = false;

  function renderLogs(lines) {
    var box = $('logbox');
    if (!box) return;
    if (!lines || !lines.length) {
      box.textContent = '(暂无日志)';
      return;
    }
    box.textContent = lines.join('\n');
    box.scrollTop = box.scrollHeight;
  }

  function loadLogs() {
    getSpotifyTab(function (tab) {
      if (tab && tab.id) {
        chrome.tabs.sendMessage(tab.id, { type: 'SAM_GET_LOGS' }, function (res) {
          if (!chrome.runtime.lastError && res && res.logs) {
            renderLogs(res.logs);
            return;
          }
          fallbackLogs();
        });
      } else {
        fallbackLogs();
      }
    });
  }

  function fallbackLogs() {
    chrome.storage.local.get({ samLogs: [] }, function (res) {
      renderLogs((res && res.samLogs) || []);
    });
  }

  function toggleLogs() {
    var box = $('logbox');
    if (!box) return;
    logVisible = !logVisible;
    box.style.display = logVisible ? 'block' : 'none';
    $('btnLog').textContent = logVisible ? '收起日志' : '查看日志';
    if (logVisible) loadLogs();
  }

  function copyLogs() {
    var box = $('logbox');
    var text = box ? box.textContent : '';
    if (!text || text === '(暂无日志)') text = '';
    if (!text) {
      fallbackLogs();
    }
    var done = function (ok) {
      $('btnCopy').textContent = ok ? '已复制' : '复制失败';
      setTimeout(function () { $('btnCopy').textContent = '复制日志'; }, 1200);
    };
    getSpotifyTab(function (tab) {
      var doWrite = function (t) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(t).then(function () { done(true); }, function () { done(false); });
        } else {
          try {
            var ta = document.createElement('textarea');
            ta.value = t;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            document.body.removeChild(ta);
            done(true);
          } catch (e) { done(false); }
        }
      };
      if (tab && tab.id) {
        chrome.tabs.sendMessage(tab.id, { type: 'SAM_GET_LOGS' }, function (res) {
          if (!chrome.runtime.lastError && res && res.logs && res.logs.length) {
            doWrite(res.logs.join('\n'));
          } else {
            doWrite(text);
          }
        });
      } else {
        doWrite(text);
      }
    });
  }

  function clearLogs() {
    getSpotifyTab(function (tab) {
      if (tab && tab.id) {
        chrome.tabs.sendMessage(tab.id, { type: 'SAM_CLEAR_LOGS' }, function () {
          chrome.storage.local.set({ samLogs: [] });
          renderLogs([]);
        });
      } else {
        chrome.storage.local.set({ samLogs: [] });
        renderLogs([]);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    read(function (s) {
      render(s);
      refresh(s);

      ['enabled', 'muteAds', 'showBadge', 'speedUp'].forEach(function (key) {
        $(key).addEventListener('change', function () {
          var patch = {};
          patch[key] = $(key).checked;
          chrome.storage.local.set(patch);
          read(function (cur) {
            render(cur);
            refresh(cur);
          });
        });
      });

      $('btnLog').addEventListener('click', toggleLogs);
      $('btnCopy').addEventListener('click', copyLogs);
      $('btnClear').addEventListener('click', clearLogs);
    });
  });
})();
