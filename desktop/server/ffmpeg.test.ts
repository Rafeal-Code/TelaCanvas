import { describe, expect, it } from 'vitest';
import { blurArgs, trimArgs } from './ffmpeg';

const after = (args: string[], flag: string): string => args[args.indexOf(flag) + 1];

describe('trim arguments', () => {
  it('cuts from the start second to the end second, keeping picture and sound', () => {
    const args = trimArgs('E:/p/a.mp4', 3.7, 8.57, 'E:/p/out.mp4');
    expect(after(args, '-ss')).toBe('3.7');
    expect(after(args, '-t')).toBe('4.87');
    expect(after(args, '-i')).toBe('E:/p/a.mp4');
    expect(args).toContain('0:v:0');
    expect(args).toContain('0:a:0?');
    expect(args.at(-1)).toBe('E:/p/out.mp4');
  });

  it('runs to the last frame when the end second is 0 and never starts before 0', () => {
    expect(trimArgs('a.mp4', 9, 0, 'out.mp4')).not.toContain('-t');
    expect(after(trimArgs('a.mp4', -2, 5, 'out.mp4'), '-ss')).toBe('0');
    expect(after(trimArgs('a.mp4', -2, 5, 'out.mp4'), '-t')).toBe('5');
  });

  it('shaves strips off the picture only when asked to, never below zero', () => {
    expect(trimArgs('a.mp4', 0, 3.72, 'out.mp4').some((a) => a.startsWith('crop='))).toBe(false);
    const shaved = trimArgs('a.mp4', 0, 3.72, 'out.mp4', 44, 84);
    expect(after(shaved, '-vf')).toBe('crop=iw:ih-44-84:0:44,scale=trunc(iw/2)*2:trunc(ih/2)*2');
    expect(shaved.indexOf('-vf')).toBeGreaterThan(shaved.indexOf('-i'));
    expect(after(trimArgs('a.mp4', 0, 3.72, 'out.mp4', -3, 2.6), '-vf')).toBe('crop=iw:ih-0-3:0:0,scale=trunc(iw/2)*2:trunc(ih/2)*2');
  });
});

describe('blur arguments', () => {
  it('blurs every frame heavily, keeps the frame rate and copies the sound', () => {
    const args = blurArgs('E:/p/a.mp4', 'E:/p/out.mp4');
    expect(after(args, '-vf')).toBe('boxblur=luma_radius=36:luma_power=2:chroma_radius=36:chroma_power=2');
    expect(args).not.toContain('-r');
    expect(args).not.toContain('-ss');
    expect(after(args, '-c:a')).toBe('copy');
    expect(args.at(-1)).toBe('E:/p/out.mp4');
  });
});
