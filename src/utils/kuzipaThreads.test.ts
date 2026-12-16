import test from 'node:test';
import assert from 'node:assert';
import {
  createNewThread,
  getStoredThreads,
  getStoredMessages,
  saveStoredMessages,
  updateThreadTitle,
  deleteStoredThread,
  formatRecentHistoryForAi,
} from './kuzipaThreads';

test('kuzipa threads and messages management', () => {
  const userId = 'test-user-123';
  
  // Clear storage
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.clear();
  }

  const thread = createNewThread(userId, 'Economics Chapter 1');
  assert.equal(thread.userId, userId);
  assert.equal(thread.title, 'Economics Chapter 1');

  const threads = getStoredThreads(userId);
  assert.equal(threads.length, 1);

  const updated = updateThreadTitle(userId, thread.id, 'Macroeconomics Revision');
  assert.equal(updated[0].title, 'Macroeconomics Revision');

  const msgs = [
    {
      id: 'm1',
      threadId: thread.id,
      role: 'user' as const,
      mode: 'study_router' as const,
      text: 'What is GDP?',
      createdAt: new Date().toISOString(),
    },
    {
      id: 'm2',
      threadId: thread.id,
      role: 'model' as const,
      mode: 'study_router' as const,
      text: 'GDP stands for Gross Domestic Product...',
      createdAt: new Date().toISOString(),
    },
  ];

  saveStoredMessages(userId, thread.id, msgs);
  const loadedMsgs = getStoredMessages(userId, thread.id);
  assert.equal(loadedMsgs.length, 2);
  assert.equal(loadedMsgs[0].text, 'What is GDP?');

  const history = formatRecentHistoryForAi(loadedMsgs, 'study_router', 8);
  assert.equal(history.length, 2);
  assert.equal(history[0].role, 'user');

  const afterDelete = deleteStoredThread(userId, thread.id);
  assert.equal(afterDelete.threads.length, 0);
});
