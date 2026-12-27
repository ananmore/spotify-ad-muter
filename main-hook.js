/* Spotify 广告静音器 v1.7.0 - 主世界音频钩子 + 温和加速自动回退
 * 抓真实媒体元素，只设 muted；广告期间可选 2x 温和加速，
 * 一旦检测到播放停滞 / 倍速被重置 / 超时，立刻恢复原速并退回纯静音。
 * 不碰 currentTime / 网络请求 / DOM 遍历。
 */
(function () {
  'use strict';

  if (window.__samMainHookLoaded) return;
  window.__samMainHookLoaded = true;

  var media = [];
  var origRates = [];
  var wantMuted = false;
  var wantSpeed = false;
  var TARGET_RATE = 2.0;
  var SPEED_MAX_MS = 30000;
  var CHECK_MS = 600;
  var speedTimer = null;
  var speedSince = 0;
  var lastTime = -1;
  var stallCount = 0;
  var resetCount = 0;

  function emit() {
    try {
      var playing = 0;
      for (var i = 0; i < media.length; i++) {
        try {
          if (!media[i].paused && !media[i].ended) playing++;
        } catch (e) {}
      }
      document.dispatchEvent(new CustomEvent('sam-media-update', {
        detail: { count: media.length, playing: playing, wantMuted: wantMuted }
      }));
    } catch (e) {}
  }

  function emitSpeed(active, reason) {
    try {
      document.dispatchEvent(new CustomEvent('sam-speed-update', {
        detail: { active: active, rate: active ? TARGET_RATE : 1, reason: reason || '' }
      }));
    } catch (e) {}
  }

  function add(el) {
    if (!el) return;
    if (media.indexOf(el) !== -1) return;
    media.push(el);
    try { origRates.push(el.playbackRate || 1); } catch (e) { origRates.push(1); }
    if (media.length > 8) {
      media.shift();
      origRates.shift();
    }
    if (wantMuted) {
      try { el.muted = true; } catch (e) {}
    }
    if (wantSpeed) {
      try { el.playbackRate = TARGET_RATE; } catch (e) {}
    }
    emit();
  }

  function clearSpeedWatch() {
    if (speedTimer) {
      clearInterval(speedTimer);
      speedTimer = null;
    }
    lastTime = -1;
    stallCount = 0;
    resetCount = 0;
  }

  function restoreRates() {
    for (var i = 0; i < media.length; i++) {
      try {
        var orig = origRates[i] || 1;
        if (orig < 0.5 || orig > 4) orig = 1;
        media[i].playbackRate = orig;
      } catch (e) {}
    }
  }

  function abortSpeed(reason) {
    wantSpeed = false;
    clearSpeedWatch();
    restoreRates();
    emitSpeed(false, reason);
    try {
      document.dispatchEvent(new CustomEvent('sam-speed-abort', {
        detail: { reason: reason }
      }));
    } catch (e) {}
  }

  function checkSpeed() {
    if (!wantSpeed) {
      clearSpeedWatch();
      return;
    }
    try {
      if (Date.now() - speedSince > SPEED_MAX_MS) {
        abortSpeed('超时');
        return;
      }
      var maxTime = -1;
      var active = false;
      for (var i = 0; i < media.length; i++) {
        var el = media[i];
        if (el.paused || el.ended) continue;
        active = true;
        try {
          if (el.playbackRate < 1.5) resetCount++;
          var t = el.currentTime;
          if (t > maxTime) maxTime = t;
        } catch (e) {}
      }
      if (!active) return;
      if (maxTime >= 0) {
        if (lastTime >= 0 && maxTime - lastTime < 0.05) stallCount++;
        else stallCount = 0;
        lastTime = maxTime;
      }
      if (stallCount >= 3) {
        abortSpeed('播放停滞');
      } else if (resetCount >= 3) {
        abortSpeed('倍速被重置');
      }
    } catch (e) {
      abortSpeed('检测异常');
    }
  }

  function applySpeed(on) {
    if (!on) {
      wantSpeed = false;
      clearSpeedWatch();
      restoreRates();
      emitSpeed(false, 'off');
      return;
    }
    wantSpeed = true;
    speedSince = Date.now();
    clearSpeedWatch();
    for (var i = 0; i < media.length; i++) {
      try {
        if (!origRates[i]) origRates[i] = media[i].playbackRate || 1;
        media[i].playbackRate = TARGET_RATE;
      } catch (e) {}
    }
    speedTimer = setInterval(checkSpeed, CHECK_MS);
    emitSpeed(true, 'on');
  }

  try {
    var origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      try { add(this); } catch (e) {}
      return origPlay.apply(this, arguments);
    };
  } catch (e) {}

  // 用事件名传布尔值，避免跨世界 CustomEvent.detail 兼容问题
  document.addEventListener('sam-mute-on', function () {
    wantMuted = true;
    for (var i = 0; i < media.length; i++) {
      try { media[i].muted = true; } catch (e) {}
    }
    emit();
  });

  document.addEventListener('sam-mute-off', function () {
    wantMuted = false;
    for (var i = 0; i < media.length; i++) {
      try { media[i].muted = false; } catch (e) {}
    }
    emit();
  });

  document.addEventListener('sam-speed-on', function () {
    applySpeed(true);
  });

  document.addEventListener('sam-speed-off', function () {
    applySpeed(false);
  });

  emit();
})();
