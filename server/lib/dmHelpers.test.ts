import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  fetchThreadMessages,
  fetchThreadMessageStats,
  fetchUserDmThreads,
  normalizeDmMessageRow,
  normalizeDmThreadRow,
  truncateSnippet,
} from './dmHelpers.ts';

test('normalizeDmThreadRow handles modern live schema (user_a_id, user_b_id, last_message_at)', () => {
  const thread = normalizeDmThreadRow({
    id: 'thread-1',
    user_a_id: 'user-a',
    user_b_id: 'user-b',
    last_message_at: '2026-12-28T05:00:00.000Z',
    created_at: '2026-12-28T04:00:00.000Z',
  });

  assert.equal(thread.id, 'thread-1');
  assert.equal(thread.user_a, 'user-a');
  assert.equal(thread.user_b, 'user-b');
  assert.equal(thread.updated_at, '2026-12-28T05:00:00.000Z');
  assert.equal(thread.schemaVariant, 'modern');
});

test('normalizeDmMessageRow maps sent_at/seen_at and infers recipient_id from thread', () => {
  const msg = normalizeDmMessageRow(
    {
      id: 'msg-1',
      thread_id: 'thread-1',
      sender_id: 'user-a',
      body: 'Hello peer',
      sent_at: '2026-12-28T05:10:00.000Z',
      delivered_at: null,
      seen_at: '2026-12-28T05:11:00.000Z',
    },
    { user_a: 'user-a', user_b: 'user-b' }
  );

  assert.equal(msg.recipient_id, 'user-b');
  assert.equal(msg.created_at, '2026-12-28T05:10:00.000Z');
  assert.equal(msg.read_at, '2026-12-28T05:11:00.000Z');
});

test('truncateSnippet caps message preview at 80 chars', () => {
  assert.equal(truncateSnippet('short'), 'short');
  const longText = 'a'.repeat(100);
  const clipped = truncateSnippet(longText, 80);
  assert.equal(clipped.length, 80);
  assert.ok(clipped.endsWith('...'));
});

test('fetchUserDmThreads uses modern columns without falling back when modern succeeds', async () => {
  const calls: string[] = [];
  const fakeDb = {
    from(table: string) {
      return {
        select(cols: string) {
          calls.push(`${table}:${cols}`);
          return {
            or() {
              return {
                order() {
                  return Promise.resolve({
                    data: [
                      {
                        id: 't-1',
                        user_a_id: 'u-1',
                        user_b_id: 'u-2',
                        last_message_at: '2026-12-28T05:00:00.000Z',
                        created_at: '2026-12-28T04:00:00.000Z',
                      },
                    ],
                    error: null,
                  });
                },
              };
            },
          };
        },
      };
    },
  } as unknown as SupabaseClient;

  const result = await fetchUserDmThreads(fakeDb, 'u-1');
  assert.equal(result.error, null);
  assert.equal(result.variant, 'modern');
  assert.equal(result.threads.length, 1);
  assert.equal(result.threads[0].user_a, 'u-1');
  assert.equal(result.threads[0].user_b, 'u-2');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes('user_a_id'));
});

test('fetchUserDmThreads falls back cleanly to legacy columns on 42703', async () => {
  let attempt = 0;
  const fakeDb = {
    from() {
      return {
        select() {
          attempt += 1;
          const isFirst = attempt === 1;
          return {
            or() {
              return {
                order() {
                  if (isFirst) {
                    return Promise.resolve({
                      data: null,
                      error: { code: '42703', message: 'column dm_threads.user_a_id does not exist' },
                    });
                  }
                  return Promise.resolve({
                    data: [
                      {
                        id: 't-legacy',
                        user_a: 'u-1',
                        user_b: 'u-3',
                        last_message_text: 'Hey',
                        last_message_at: '2026-12-28T05:00:00.000Z',
                        updated_at: '2026-12-28T05:00:00.000Z',
                      },
                    ],
                    error: null,
                  });
                },
              };
            },
          };
        },
      };
    },
  } as unknown as SupabaseClient;

  const result = await fetchUserDmThreads(fakeDb, 'u-1');
  assert.equal(result.error, null);
  assert.equal(result.variant, 'legacy');
  assert.equal(result.threads[0].id, 't-legacy');
  assert.equal(result.threads[0].last_message_text, 'Hey');
});

test('fetchThreadMessageStats derives unread counts and latest message snippet on modern schema', async () => {
  const fakeDb = {
    from() {
      return {
        select(cols: string) {
          if (cols === 'thread_id') {
            return {
              in() {
                return {
                  neq() {
                    return {
                      is() {
                        return Promise.resolve({
                          data: [{ thread_id: 't-1' }, { thread_id: 't-1' }],
                          error: null,
                        });
                      },
                    };
                  },
                };
              },
            };
          }
          return {
            in() {
              return {
                order() {
                  return {
                    limit() {
                      return Promise.resolve({
                        data: [
                          {
                            thread_id: 't-1',
                            body: 'Latest message from peer',
                            sent_at: '2026-12-28T05:15:00.000Z',
                          },
                          {
                            thread_id: 't-1',
                            body: 'Older message',
                            sent_at: '2026-12-28T05:05:00.000Z',
                          },
                        ],
                        error: null,
                      });
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
  } as unknown as SupabaseClient;

  const thread = normalizeDmThreadRow({
    id: 't-1',
    user_a_id: 'u-1',
    user_b_id: 'u-2',
    last_message_at: '2026-12-28T05:15:00.000Z',
    created_at: '2026-12-28T04:00:00.000Z',
  });

  const stats = await fetchThreadMessageStats(fakeDb, ['t-1'], 'u-1', [thread], 'modern');
  assert.equal(stats.error, null);
  assert.equal(stats.unreadByThread.get('t-1'), 2);
  assert.deepEqual(stats.lastMessageByThread.get('t-1'), {
    body: 'Latest message from peer',
    createdAt: '2026-12-28T05:15:00.000Z',
  });
});

test('fetchThreadMessages orders chronologically ascending after querying sent_at DESC', async () => {
  const thread = normalizeDmThreadRow({
    id: 't-1',
    user_a_id: 'u-1',
    user_b_id: 'u-2',
    last_message_at: null,
    created_at: '2026-12-28T04:00:00.000Z',
  });

  const fakeDb = {
    from() {
      return {
        select() {
          return {
            eq() {
              return {
                order() {
                  return {
                    limit() {
                      return Promise.resolve({
                        data: [
                          {
                            id: 'm-2',
                            thread_id: 't-1',
                            sender_id: 'u-2',
                            body: 'Second',
                            sent_at: '2026-12-28T05:02:00.000Z',
                            delivered_at: null,
                            seen_at: null,
                          },
                          {
                            id: 'm-1',
                            thread_id: 't-1',
                            sender_id: 'u-1',
                            body: 'First',
                            sent_at: '2026-12-28T05:01:00.000Z',
                            delivered_at: null,
                            seen_at: '2026-12-28T05:01:30.000Z',
                          },
                        ],
                        error: null,
                      });
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
  } as unknown as SupabaseClient;

  const { messages, error } = await fetchThreadMessages(fakeDb, thread, { limit: 40 });
  assert.equal(error, null);
  assert.deepEqual(
    messages.map((m) => [m.id, m.recipient_id, m.read_at]),
    [
      ['m-1', 'u-2', '2026-12-28T05:01:30.000Z'],
      ['m-2', 'u-1', null],
    ]
  );
});
