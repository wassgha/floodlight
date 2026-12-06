import { VIDEO_CLIP_FRAMES, VIDEO_FPS, VIDEO_MAX_FRAMES } from "../engine/constants";
import type { VideoClip } from "../engine/video";

function waitForVideo(video: HTMLVideoElement, event: string, start: () => void): Promise<void> {
  const signal = AbortSignal.timeout(10_000);
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      video.removeEventListener(event, ready);
      video.removeEventListener("error", failed);
      signal.removeEventListener("abort", timedOut);
    };
    const ready = () => {
      cleanup();
      resolve();
    };
    const failed = () => {
      cleanup();
      reject(new Error(video.error?.message || "Video decoding failed"));
    };
    const timedOut = () => {
      cleanup();
      reject(new Error(`Video decoder timed out waiting for ${event}`));
    };
    video.addEventListener(event, ready, { once: true });
    video.addEventListener("error", failed, { once: true });
    signal.addEventListener("abort", timedOut, { once: true });
    try {
      start();
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

/** Decode on the renderer thread using the browser's native media codecs. */
export async function decodeVideo(source: string | File): Promise<VideoClip[]> {
  const objectUrl = typeof source === "string" ? null : URL.createObjectURL(source);
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  video.crossOrigin = "anonymous";
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  try {
    await waitForVideo(video, "loadeddata", () => {
      video.src = typeof source === "string" ? source : objectUrl!;
    });
    if (!ctx || !video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration)) return [];
    const scale = Math.min(1, 256 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));

    const clips: VideoClip[] = [];
    const count = Math.min(Math.ceil(video.duration * VIDEO_FPS), VIDEO_MAX_FRAMES);
    for (let i = 0; i < count; i++) {
      // Spread the frame budget across longer videos, including their endings.
      const time = i * Math.max(1 / VIDEO_FPS, video.duration / VIDEO_MAX_FRAMES);
      if (i > 0) await waitForVideo(video, "seeked", () => { video.currentTime = time; });
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
      if (!blob) throw new Error("Could not encode a video frame");
      if (i % VIDEO_CLIP_FRAMES === 0) clips.push({ start: time, end: time, frames: [] });
      const clip = clips[clips.length - 1];
      clip.frames.push(new Uint8Array(await blob.arrayBuffer()));
      clip.end = time;
    }
    return clips;
  } finally {
    video.removeAttribute("src");
    video.load();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}
