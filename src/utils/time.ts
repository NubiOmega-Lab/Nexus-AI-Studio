export function ticksFromSeconds(seconds: number, fps: number): number {
  return Math.round(seconds * fps);
}

export function formatTimecode(ticks: number, fps: number): string {
  const safeFps = Math.max(1, Math.round(fps));
  const safeTicks = Math.max(0, Math.round(ticks));
  const frames = safeTicks % safeFps;
  const totalSeconds = Math.floor(safeTicks / safeFps);
  const secs = totalSeconds % 60;
  const mins = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hours)}:${pad(mins)}:${pad(secs)}:${pad(frames)}`;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}
