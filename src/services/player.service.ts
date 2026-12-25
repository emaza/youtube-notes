import { Injectable } from '@angular/core';

const PLAYER_ORIGIN = 'https://www.youtube.com';
const HANDSHAKE_INTERVAL_MS = 250;
// Give up after ~15 s: the player is blocked or offline.
const HANDSHAKE_ATTEMPTS = 60;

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

  constructor() {
    window.addEventListener('message', event => this.onMessage(event));
  }

  /** Current second of the open video, or null when the player hasn't reported it. */
  get currentTime(): number | null {
    return this.time;
  }

  /** Another video is going to be loaded (or none): forgets the previous one. */
  reset(videoId: string | null) {
    clearInterval(this.handshake);
    this.videoId = videoId;
    this.frame = null;
    this.ready = false;
    this.time = null;
    this.pendingSeek = null;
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
    this.time = seconds;
    this.post({ event: 'command', func: 'seekTo', args: [seconds, true] });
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
      } else if (Number.isFinite(info?.currentTime) && info.currentTime >= 0) {
        this.time = Math.floor(info.currentTime);
      }
    }
    if (message?.event === 'onReady' && !this.ready) {
      this.ready = true;
      if (this.pendingSeek !== null) this.seekTo(this.pendingSeek);
      this.pendingSeek = null;
    }
  }
}
