// The phone's rear camera, delivered as small RGBA frames.

const LONG_SIDE = 800;

export class CameraError extends Error {}

export class Camera {
  constructor(video) {
    this.video = video;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
  }

  async open() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new CameraError(window.isSecureContext
        ? 'This browser can’t use the camera. Open the page in Safari.'
        : 'The camera only works on a secure (https) page.');
    }
    this.close();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 30 } },
      });
    } catch (e) {
      throw new CameraError({
        NotAllowedError: 'Camera access is off. Allow it in Settings, then try again.',
        NotFoundError: 'No camera was found on this device.',
        NotReadableError: 'Another app is using the camera. Close it and try again.',
      }[e.name] || `The camera didn’t start (${e.name}).`);
    }
    this.video.srcObject = this.stream;
    await this.video.play();
  }

  close() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  /** False once iOS has taken the camera away, as it does in the background. */
  get live() { return !!this.stream && this.stream.getVideoTracks().some((t) => t.readyState === 'live' && !t.muted); }

  /** The current picture, or null when there is none yet. */
  grab() {
    const { videoWidth: W, videoHeight: H } = this.video;
    if (!W || !H || this.video.readyState < 2) return null;
    const k = Math.min(1, LONG_SIDE / Math.max(W, H));
    const w = Math.round(W * k), h = Math.round(H * k);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.ctx.drawImage(this.video, 0, 0, w, h);
    return this.ctx.getImageData(0, 0, w, h);
  }
}
