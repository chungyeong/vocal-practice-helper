// A stand-in for https://www.youtube.com/iframe_api in the e2e tests (redesign 2026-11 §7 "R2-1 구현 기준"), served
// by a route so no test reaches the network. It behaves like the real API where the app depends on it: a state the
// app asks for arrives a moment later, getDuration is 0 until the video first played, a seek from ENDED or CUED
// plays, the video ends with ENDED, and a tap inside the embed (the fake embed page posts 'fake-youtube-tap') pauses
// or plays it as the student's own action. A test configures it through window.__fakeYouTube before the app loads:
// { durationSec, rates, errors: { [videoId]: code } }; every call lands in window.__fakeYouTubeLog.
(() => {
  const STATE = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
  const LATENCY_MS = 30;
  const config = window.__fakeYouTube ?? {};
  const log = (window.__fakeYouTubeLog ??= []);
  const players = (window.__fakeYouTubePlayers ??= []);

  class Player {
    constructor(iframe, options) {
      this.iframe = iframe;
      this.events = options.events;
      this.videoId = /\/embed\/([^?]+)/.exec(iframe.src)?.[1] ?? '';
      this.state = STATE.UNSTARTED;
      this.timeSec = 0;
      this.since = performance.now();
      this.rate = 1;
      this.played = false;
      this.destroyed = false;
      players.push(this);
      this.record('create');
      this.onMessage = (event) => {
        if (event.source === iframe.contentWindow && event.data === 'fake-youtube-tap') {
          this.record('tap');
          this.change(this.state === STATE.PLAYING ? STATE.PAUSED : STATE.PLAYING);
        }
      };
      window.addEventListener('message', this.onMessage);
      this.endWatch = setInterval(() => {
        if (this.state === STATE.PLAYING && this.now() >= this.durationSec()) {
          this.change(STATE.ENDED);
        }
      }, 20);
      setTimeout(() => {
        if (this.destroyed) {
          return;
        }
        this.events.onReady({ target: this });
        const code = config.errors?.[this.videoId];
        if (code !== undefined) {
          setTimeout(() => !this.destroyed && this.events.onError({ target: this, data: code }), LATENCY_MS);
        }
      }, LATENCY_MS);
    }

    durationSec() {
      return config.durationSec ?? 30;
    }

    now() {
      const elapsed = this.state === STATE.PLAYING ? ((performance.now() - this.since) / 1000) * this.rate : 0;
      return Math.min(this.durationSec(), this.timeSec + elapsed);
    }

    record(call, value) {
      log.push({ videoId: this.videoId, call, value, timeSec: this.now(), state: this.state });
    }

    change(state) {
      this.timeSec = this.now();
      this.since = performance.now();
      this.state = state;
      if (state === STATE.PLAYING) {
        this.played = true;
      }
      this.events.onStateChange({ target: this, data: state });
    }

    later(state) {
      setTimeout(() => !this.destroyed && this.change(state), LATENCY_MS);
    }

    playVideo() {
      this.record('playVideo');
      this.later(STATE.BUFFERING);
      setTimeout(() => !this.destroyed && this.change(STATE.PLAYING), LATENCY_MS * 2);
    }

    pauseVideo() {
      this.record('pauseVideo');
      this.later(STATE.PAUSED);
    }

    seekTo(seconds) {
      this.record('seekTo', seconds);
      const resumes = this.state === STATE.ENDED || this.state === STATE.CUED;
      this.timeSec = Math.max(0, Math.min(this.durationSec(), seconds));
      this.since = performance.now();
      if (resumes) {
        this.later(STATE.PLAYING);
      }
    }

    cueVideoById({ videoId, startSeconds = 0 }) {
      this.record('cueVideoById', videoId);
      this.videoId = videoId;
      this.timeSec = startSeconds;
      this.later(STATE.CUED);
    }

    getCurrentTime() {
      return this.now();
    }

    getDuration() {
      return this.played ? this.durationSec() : 0;
    }

    getPlayerState() {
      return this.state;
    }

    getVideoUrl() {
      return `https://www.youtube.com/watch?v=${this.videoId}`;
    }

    setPlaybackRate(rate) {
      this.record('setPlaybackRate', rate);
      this.timeSec = this.now();
      this.since = performance.now();
      this.rate = rate;
    }

    getAvailablePlaybackRates() {
      return config.rates ?? [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
    }

    destroy() {
      this.record('destroy');
      this.destroyed = true;
      clearInterval(this.endWatch);
      window.removeEventListener('message', this.onMessage);
    }
  }

  window.YT = { Player, PlayerState: STATE };
  window.onYouTubeIframeAPIReady?.();
})();
