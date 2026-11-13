// A stand-in for https://www.youtube.com/iframe_api in the e2e tests (redesign 2026-11 §7 "R2-1 구현 기준"), served
// by a route so no test reaches the network. It behaves like the real API where the app depends on it: the player's
// methods exist only from onReady on (destroy from the start), a state the app asks for arrives a moment later, the
// first play loads with UNSTARTED, BUFFERING, UNSTARTED and later BUFFERING, PLAYING, and a pause during that load ends
// it with nothing told, a later play (also one after that load ended) buffers before PLAYING, a pause of a stopped
// video tells nothing, a cue tells UNSTARTED then CUED, getCurrentTime tells the old time for a few reads after a seek,
// getDuration is 0 until the video first played, a seek from ENDED or CUED plays, the end of the video is told with a
// late ENDED, and a tap inside the embed (the fake embed page posts 'fake-youtube-tap') pauses a playing or buffering
// video or plays a stopped one, buffering first, as the student's own action. After a pause ended the first load the
// measured desktop embed ignores a tap (fix4/real-app-tap-after-dip-pause.json); the fake plays the video as a player
// that takes the tap would. A test configures it through window.__fakeYouTube before the app loads:
// { durationSec, rates, errors: { [videoId]: code }, readyDelayMs, stallAtSec } (stallAtSec: the video buffers once
// there in the middle of playing); every call lands in window.__fakeYouTubeLog.
(() => {
  const STATE = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
  const LATENCY_MS = 30;
  const BUFFERING_MS = 150;
  const FIRST_LOAD_DIP_MS = 300;
  const STALL_MS = 400;
  const STALE_READS = 2;
  const API_METHODS = ['playVideo', 'pauseVideo', 'seekTo', 'cueVideoById', 'getCurrentTime', 'getDuration', 'getPlayerState',
    'getVideoUrl', 'setPlaybackRate', 'getAvailablePlaybackRates'];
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
      this.loadStarted = false;
      this.loading = false;
      this.destroyed = false;
      this.ending = false;
      this.stalled = false;
      this.staleReads = 0;
      this.staleTimeSec = 0;
      this.loadCancelled = false;
      players.push(this);
      this.record('create');
      this.onMessage = (event) => {
        if (event.source === iframe.contentWindow && event.data === 'fake-youtube-tap') {
          this.record('tap');
          if (this.state === STATE.PLAYING || this.state === STATE.BUFFERING) {
            this.change(STATE.PAUSED);
          } else {
            this.buffer();
          }
        }
      };
      window.addEventListener('message', this.onMessage);
      this.watch = setInterval(() => this.watchPlaying(), 20);
      setTimeout(() => {
        if (this.destroyed) {
          return;
        }
        for (const name of API_METHODS) {
          this[name] = this[`_${name}`];
        }
        this.events.onReady({ target: this });
        const code = config.errors?.[this.videoId];
        if (code !== undefined) {
          setTimeout(() => !this.destroyed && this.events.onError({ target: this, data: code }), LATENCY_MS);
        }
      }, config.readyDelayMs ?? LATENCY_MS);
    }

    durationSec() {
      return config.durationSec ?? 30;
    }

    now() {
      const elapsed = this.state === STATE.PLAYING ? ((performance.now() - this.since) / 1000) * this.rate : 0;
      return Math.min(this.durationSec(), this.timeSec + elapsed);
    }

    // The end of the video, told a moment late, and the one stall in the middle of playing.
    watchPlaying() {
      if (this.state !== STATE.PLAYING) {
        return;
      }
      if (!this.ending && this.now() >= this.durationSec()) {
        this.ending = true;
        setTimeout(() => {
          this.ending = false;
          if (!this.destroyed && this.state === STATE.PLAYING) {
            this.change(STATE.ENDED);
          }
        }, LATENCY_MS * 2);
        return;
      }
      if (config.stallAtSec !== undefined && !this.stalled && this.now() >= config.stallAtSec) {
        this.stalled = true;
        this.change(STATE.BUFFERING);
        setTimeout(() => !this.destroyed && this.state === STATE.BUFFERING && this.change(STATE.PLAYING), STALL_MS);
      }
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
        this.loading = false;
      }
      this.events.onStateChange({ target: this, data: state });
    }

    later(change) {
      setTimeout(() => !this.destroyed && change(), LATENCY_MS);
    }

    // It buffers, then plays unless it was paused meanwhile.
    buffer() {
      this.change(STATE.BUFFERING);
      setTimeout(() => !this.destroyed && this.state === STATE.BUFFERING && this.change(STATE.PLAYING), BUFFERING_MS);
    }

    _playVideo() {
      this.record('playVideo');
      if (!this.loadStarted) {
        this.loadStarted = true;
        this.loading = true;
        this.later(() => {
          this.change(STATE.UNSTARTED);
          this.change(STATE.BUFFERING);
          this.change(STATE.UNSTARTED);
          setTimeout(() => {
            if (this.destroyed || this.loadCancelled) {
              return;
            }
            this.change(STATE.BUFFERING);
            setTimeout(() => !this.destroyed && !this.loadCancelled && this.state === STATE.BUFFERING && this.change(STATE.PLAYING), BUFFERING_MS);
          }, FIRST_LOAD_DIP_MS);
        });
        return;
      }
      this.later(() => {
        if (this.state === STATE.PLAYING || this.state === STATE.BUFFERING) {
          return;
        }
        this.buffer();
      });
    }

    _pauseVideo() {
      this.record('pauseVideo');
      if (this.loading) {
        // A pause during the first load ends it with nothing told: the video is left unstarted.
        this.loading = false;
        this.loadCancelled = true;
        this.state = STATE.UNSTARTED;
        return;
      }
      this.later(() => {
        if (this.state === STATE.PLAYING || this.state === STATE.BUFFERING) {
          this.change(STATE.PAUSED);
        }
      });
    }

    _seekTo(seconds) {
      this.record('seekTo', seconds);
      const resumes = this.state === STATE.ENDED || this.state === STATE.CUED;
      this.staleTimeSec = this.now();
      this.staleReads = STALE_READS;
      this.timeSec = Math.max(0, Math.min(this.durationSec(), seconds));
      this.since = performance.now();
      if (resumes) {
        this.later(() => this.change(STATE.PLAYING));
      }
    }

    _cueVideoById({ videoId, startSeconds = 0 }) {
      this.record('cueVideoById', videoId);
      this.videoId = videoId;
      this.timeSec = startSeconds;
      this.later(() => {
        this.change(STATE.UNSTARTED);
        this.change(STATE.CUED);
      });
    }

    _getCurrentTime() {
      if (this.staleReads > 0) {
        this.staleReads -= 1;
        return this.staleTimeSec;
      }
      return this.now();
    }

    _getDuration() {
      return this.played ? this.durationSec() : 0;
    }

    _getPlayerState() {
      return this.state;
    }

    _getVideoUrl() {
      return `https://www.youtube.com/watch?v=${this.videoId}`;
    }

    _setPlaybackRate(rate) {
      this.record('setPlaybackRate', rate);
      this.timeSec = this.now();
      this.since = performance.now();
      this.rate = rate;
    }

    _getAvailablePlaybackRates() {
      return config.rates ?? [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
    }

    destroy() {
      this.record('destroy');
      this.destroyed = true;
      clearInterval(this.watch);
      window.removeEventListener('message', this.onMessage);
    }
  }

  window.YT = { Player, PlayerState: STATE };
  window.onYouTubeIframeAPIReady?.();
})();
