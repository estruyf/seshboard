import { describe, expect, it } from 'vitest';
import { createFileImageCache } from './fileImageCache.ts';

describe('createFileImageCache', () => {
  const image = (data: string) => async () => ({ mediaType: 'image/png', data });

  it('reads an image once while it is fresh, and again after that', async () => {
    let time = 0;
    const cache = createFileImageCache({ size: 5, maxAgeMs: 100, now: () => time });
    expect(cache.peek('/a.png')).toBeNull();
    expect(await cache.load('/a.png', image('AAAA'))).toBe('data:image/png;base64,AAAA');
    time = 50;
    expect(await cache.load('/a.png', image('BBBB'))).toBe('data:image/png;base64,AAAA');
    time = 150;
    const again = cache.load('/a.png', image('BBBB'));
    // The old one still shows while the new one is read.
    expect(cache.peek('/a.png')).toBe('data:image/png;base64,AAAA');
    expect(await again).toBe('data:image/png;base64,BBBB');
    expect(cache.peek('/a.png')).toBe('data:image/png;base64,BBBB');
  });

  it('shares a read that is under way, and forgets a failed one', async () => {
    const cache = createFileImageCache({ size: 5, maxAgeMs: 100 });
    let reads = 0;
    const read = async () => {
      reads++;
      throw new Error('gone');
    };
    const both = [cache.load('/a.png', read), cache.load('/a.png', read)];
    for (const one of both) await expect(one).rejects.toThrow('gone');
    expect(reads).toBe(1);
    expect(await cache.load('/a.png', image('AAAA'))).toBe('data:image/png;base64,AAAA');
  });

  it('keeps the ones read last', async () => {
    const cache = createFileImageCache({ size: 2, maxAgeMs: 100 });
    for (const key of ['a', 'b', 'c']) await cache.load(key, image(key));
    expect([cache.peek('a'), cache.peek('b'), cache.peek('c')]).toEqual([null, 'data:image/png;base64,b', 'data:image/png;base64,c']);
  });
});
