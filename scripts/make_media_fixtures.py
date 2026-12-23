"""Generate small real media fixtures for Milestone 2 Windows smoke tests."""
import os
import subprocess
import sys

out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.environ.get('TEMP', '.'), 'nexus_m2_fixtures')
os.makedirs(out, exist_ok=True)
mp4 = os.path.join(out, 'sample clip.mp4')
wav = os.path.join(out, 'sample audio.wav')
png = os.path.join(out, 'sample image.png')
corrupt = os.path.join(out, 'corrupt.mp4')

def run(args):
    subprocess.run(['ffmpeg', '-y', '-v', 'error', *args], check=True)

run(['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=1',
     '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-shortest',
     '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', mp4])
run(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-ac', '1', '-ar', '44100', wav])
run(['-f', 'lavfi', '-i', 'color=c=blue:size=64x64:duration=0.1', '-frames:v', '1', png])
with open(corrupt, 'wb') as f:
    f.write(b'not a valid mp4 container')
print(mp4)
print(wav)
print(png)
print(corrupt)
