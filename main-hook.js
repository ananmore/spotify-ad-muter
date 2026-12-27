/* Spotify 广告静音器 v1.6.0 - 主世界音频钩子
 * Spotify 的 <audio> 可能不在普通 document 树下，内容脚本查到 0 个。
 * 这里在页面主世界 hook HTMLMediaElement.prototype.play，抓住真实媒体元素。
 * 只设 muted，不改 currentTime / playbackRate / 网络请求。
 */
(function () {
  'use strict';

  if (window.__samMainHookLoaded) return;
  window.__samMainHookLoaded = true;

  var media = [];
  var wantMuted = false;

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

  function add(el) {
    if (!el) return;
    if (media.indexOf(el) !== -1) return;
    media.push(el);
    if (media.length > 8) media.shift();
    if (wantMuted) {
      try { el.muted = true; } catch (e) {}
    }
    emit();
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

  emit();
})();
