import { Injectable, signal } from '@angular/core';

const PLAYER_ORIGIN = 'https://www.youtube.com';
const HANDSHAKE_INTERVAL_MS = 250;
// Give up after ~15 s: the player is blocked or offline.
const HANDSHAKE_ATTEMPTS = 60;
// A bigger difference with the expected time is a jump, not the irregular pace of the reports.
const JUMP_SECONDS = 1.5;
// After asking for a jump, the player may still report the previous time for a while.
const SEEK_SETTLE_MS = 2000;

/** State numbers of YouTube's player. */
export const PlayerState = { ended: 0, playing: 1, paused: 2, buffering: 3 } as const;

/**
 * Talks to the embedded YouTube player with the `postMessage` protocol of its IFrame API
 * (`enablejsapi=1`), without loading Google's script, which the server's CSP blocks.
 */
@Injectable({
  providedIn: 'root'
})
export class PlayerService {
  private frame: HTMLIFrameElement | null = null;
  private videoId: string | null = null;
  private handshake: ReturnType<typeof setInterval> | undefined;
  private ready = false;
  private time: number | null = null;
  /** Seek asked before the player was ready. */
  private pendingSeek: number | null = null;
  private pendingPlay = false;

  /** One of `PlayerState`, or another number before the video starts. */
  readonly state = signal<number | null>(null);
  /** Speed chosen for the video. */
  readonly rate = signal(1);
  /** Goes up each time the video jumps to another point, from here or from its own controls. */
  readonly jumps = signal(0);

  /** Last time reported, with decimals, and when it was (`performance.now()`). */
  private reported: { time: number; at: number } | null = null;
  private seeking: { to: number; until: number } | null = null;
  private muted = false;
  /** `wanted`: silenced by the app. `done`: the player has confirmed it. */
  private silence = { wanted: false, done: false };

  constructor() {
    window.addEventListener('message', event => this.onMessage(event));
  }

  /** Current second of the open video, or null when the player hasn't reported it. */
  get currentTime(): number | null {
    return this.time;
  }

  /** Current second with decimals, estimated between reports; null when it isn't known. */
  position(): number | null {
    if (!this.reported) return null;
    const { time, at } = this.reported;
    if (this.state() !== PlayerState.playing) return time;
    return time + (performance.now() - at) / 1000 * this.rate();
  }

  /** Another video is going to be loaded (or none): forgets the previous one. */
  reset(videoId: string | null) {
    clearInterval(this.handshake);
    this.videoId = videoId;
    this.frame = null;
    this.ready = false;
    this.time = null;
    this.pendingSeek = null;
    this.pendingPlay = false;
    this.reported = null;
    this.seeking = null;
    this.muted = false;
    // YouTube doesn't keep it for the next video.
    this.silence.wanted = false;
    this.state.set(null);
    this.rate.set(1);
  }

  /** The player's page has loaded: asks it to report its state until it answers. */
  connect(frame: HTMLIFrameElement) {
    // The empty page a new iframe starts with: the player's one is never accessible.
    if (frame.contentDocument) return;
    clearInterval(this.handshake);
    this.frame = frame;
    const listen = () => this.post({ event: 'listening' });
    let attempts = 1;
    listen();
    this.handshake = setInterval(() => {
      if (++attempts > HANDSHAKE_ATTEMPTS) clearInterval(this.handshake);
      else listen();
    }, HANDSHAKE_INTERVAL_MS);
  }

  seekTo(seconds: number) {
    if (!this.ready) {
      this.pendingSeek = seconds;
      return;
    }
    this.time = Math.floor(seconds);
    const now = performance.now();
    this.reported = { time: seconds, at: now };
    this.seeking = { to: seconds, until: now + SEEK_SETTLE_MS };
    this.jumps.update(n => n + 1);
    this.command('seekTo', seconds, true);
  }

  play() {
    if (this.ready) this.command('playVideo');
    else this.pendingPlay = true;
  }

  pause() {
    this.pendingPlay = false;
    if (this.ready) this.command('pauseVideo');
  }

  /** Mutes the video until `restoreSound`. The user can still unmute it in the player. */
  mute() {
    // It was already muted by the user.
    if (this.muted) return;
    this.silence = { wanted: true, done: false };
    if (this.ready) this.command('mute');
  }

  /** Undoes `mute`, unless the user already did it or the video was muted before. */
  restoreSound() {
    if (!this.silence.wanted) return;
    this.silence.wanted = false;
    this.muted = false;
    if (this.ready) this.command('unMute');
  }

  private command(func: string, ...args: unknown[]) {
    this.post({ event: 'command', func, args });
  }

  private post(message: object) {
    this.frame?.contentWindow?.postMessage(JSON.stringify({ ...message, id: 1, channel: 'widget' }), PLAYER_ORIGIN);
  }

  private onMessage(event: MessageEvent) {
    if (event.origin !== PLAYER_ORIGIN || !this.frame || event.source !== this.frame.contentWindow) return;
    if (typeof event.data !== 'string') return;

    let message: any;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }

    const info = message?.info;
    if (message?.event === 'onReady' || message?.event === 'initialDelivery') clearInterval(this.handshake);
    if (message?.event === 'initialDelivery' || message?.event === 'infoDelivery') {
      const playing = info?.videoData?.video_id;
      if (playing && playing !== this.videoId) {
        // The player moved to another video on its own: its time says nothing about ours.
        this.time = null;
        this.reported = null;
      } else {
        this.updatePlayback(info);
      }
      this.updateSound(info);
    }
    if (message?.event === 'onReady' && !this.ready) {
      this.ready = true;
      if (this.pendingSeek !== null) this.seekTo(this.pendingSeek);
      this.pendingSeek = null;
      if (this.silence.wanted) this.command('mute');
      if (this.pendingPlay) this.play();
      this.pendingPlay = false;
    }
  }

  private updatePlayback(info: any) {
    // The time expected now, before the new state and speed change how it is estimated.
    const expected = this.position();
    const now = performance.now();
    if (Number.isFinite(info?.currentTime) && info.currentTime >= 0) {
      const time: number = info.currentTime;
      this.time = Math.floor(time);
      if (this.seeking && (now > this.seeking.until || Math.abs(time - this.seeking.to) < JUMP_SECONDS)) this.seeking = null;
      if (!this.seeking) {
        this.reported = { time, at: now };
        if (expected !== null && Math.abs(time - expected) > JUMP_SECONDS) this.jumps.update(n => n + 1);
      }
    } else if (expected !== null) {
      this.reported = { time: expected, at: now };
    }
    if (Number.isFinite(info?.playerState)) this.state.set(info.playerState);
    if (info?.playbackRate > 0) this.rate.set(info.playbackRate);
  }

  private updateSound(info: any) {
    if (typeof info?.muted !== 'boolean') return;
    this.muted = info.muted;
    if (!this.silence.wanted) return;
    if (info.muted) this.silence.done = true;
    // The user has unmuted it: nothing to restore.
    else if (this.silence.done) this.silence.wanted = false;
  }
}
