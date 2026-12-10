import { describe, expect, it } from 'vitest';
import type { Trigger, TriggerEvent } from '@seshboard/protocol/client';
import { activityFeed } from './triggersActivity.ts';

const trigger = (over: Partial<Trigger>): Trigger => ({ id: 't1', name: 'Issues', paused: false, updatedAt: 0, ...over }) as Trigger;
const event = (over: Partial<TriggerEvent>): TriggerEvent => ({ id: 'e', triggerId: 't1', status: 'started', createdAt: 0, startedAt: null, ...over }) as TriggerEvent;

describe('activityFeed', () => {
  it('lists the events of every trigger and the paused triggers, newest first', () => {
    const a = trigger({ id: 'a' });
    const b = trigger({ id: 'b', paused: true, updatedAt: 250 });
    const feed = activityFeed(
      [a, b],
      [event({ id: 'old', triggerId: 'a', status: 'skipped', createdAt: 100 }), event({ id: 'started', triggerId: 'b', createdAt: 50, startedAt: 300 }), event({ id: 'waits', triggerId: 'a', status: 'waiting', createdAt: 200 })],
    );
    expect(feed.map((i) => (i.kind === 'event' ? i.event.id : `paused ${i.trigger.id}`))).toEqual(['started', 'paused b', 'waits', 'old']);
    expect(feed[0]!.trigger).toBe(b);
  });

  it('puts the later of two events found at once on top, and leaves out those of a trigger that is gone', () => {
    const feed = activityFeed([trigger({})], [event({ id: 'first', createdAt: 5 }), event({ id: 'second', createdAt: 5 }), event({ id: 'orphan', triggerId: 'gone', createdAt: 9 })]);
    expect(feed.map((i) => (i.kind === 'event' ? i.event.id : ''))).toEqual(['second', 'first']);
  });

  it('gives a waiting event its place in its trigger\'s waiting list, oldest first', () => {
    const feed = activityFeed(
      [trigger({ id: 'a' }), trigger({ id: 'b' })],
      [event({ id: 'a1', triggerId: 'a', status: 'waiting', createdAt: 1 }), event({ id: 'b1', triggerId: 'b', status: 'waiting', createdAt: 2 }), event({ id: 'a2', triggerId: 'a', status: 'waiting', createdAt: 3 }), event({ id: 's', triggerId: 'a', createdAt: 4 })],
    );
    expect(feed.map((i) => (i.kind === 'event' ? [i.event.id, i.position] : []))).toEqual([['s', undefined], ['a2', 2], ['b1', 1], ['a1', 1]]);
  });
});
