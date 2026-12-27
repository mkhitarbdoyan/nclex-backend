#!/usr/bin/env node
/** Full API smoke test for the standalone nclex-backend repo. */
import assert from 'node:assert/strict';

const BASE = process.env.BASE || 'http://127.0.0.1:4000';
let passed = 0;
const failures = [];

async function api(method, path, { token, body, expect = 200 } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function check(label, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS  ${label}`);
  } catch (err) {
    failures.push(`${label}: ${err.message}`);
    console.log(`FAIL  ${label} — ${err.message}`);
  }
}

const email = `smoke.${Date.now()}@example.com`;
let token = '';
let question = null;
let flashcard = null;
let examId = '';
let catId = '';

await check('GET /health', async () => {
  const { status, data } = await api('GET', '/health');
  assert.equal(status, 200);
  assert.equal(data.ok, true);
});

await check('POST /api/auth/register', async () => {
  const { status, data } = await api('POST', '/api/auth/register', {
    body: { name: 'Smoke Test', email, password: 'password123' },
    expect: 201,
  });
  assert.equal(status, 201);
  assert.ok(data.token);
  token = data.token;
});

await check('POST /api/auth/register duplicate -> 409', async () => {
  const { status } = await api('POST', '/api/auth/register', {
    body: { name: 'Smoke Test', email, password: 'password123' },
  });
  assert.equal(status, 409);
});

await check('POST /api/auth/login', async () => {
  const { status, data } = await api('POST', '/api/auth/login', {
    body: { email, password: 'password123' },
  });
  assert.equal(status, 200);
  assert.ok(data.token);
  assert.equal(data.user.id, (await api('GET', '/api/users/me', { token })).data.id);
});

await check('POST /api/auth/session', async () => {
  const { status, data } = await api('POST', '/api/auth/session', { body: { token } });
  assert.equal(status, 200);
  assert.equal(data.user.email, email);
});

await check('GET /api/auth/google (unconfigured -> 503)', async () => {
  const { status } = await api('GET', '/api/auth/google?redirect_uri=nclexrnprep://auth/google');
  assert.equal(status, 503);
});

await check('GET /api/users/me', async () => {
  const { status, data } = await api('GET', '/api/users/me', { token });
  assert.equal(status, 200);
  assert.equal(data.email, email);
});

await check('PATCH /api/users/me', async () => {
  const { status, data } = await api('PATCH', '/api/users/me', {
    token,
    body: { name: 'Smoke Updated' },
  });
  assert.equal(status, 200);
  assert.equal(data.name, 'Smoke Updated');
});

await check('GET /api/categories', async () => {
  const { status, data } = await api('GET', '/api/categories');
  assert.equal(status, 200);
  assert.ok(data.items.length >= 10);
  const total = data.items.reduce((s, c) => s + c.questionCount, 0);
  assert.ok(total >= 13000, `expected >=13000 questions, got ${total}`);
});

await check('GET /api/categories/cardiac', async () => {
  const { status, data } = await api('GET', '/api/categories/cardiac');
  assert.equal(status, 200);
  assert.equal(data.id, 'cardiac');
  assert.ok(data.questionCount > 0);
});

await check('GET /api/systems', async () => {
  const { status, data } = await api('GET', '/api/systems');
  assert.equal(status, 200);
  assert.ok(data.items.length >= 5);
});

await check('GET /api/questions with filters', async () => {
  const { status, data } = await api('GET', '/api/questions?categories=cardiac&difficulties=medium');
  assert.equal(status, 200);
  assert.ok(data.count > 0);
  assert.ok(data.items.every((q) => q.category === 'cardiac' && q.difficulty === 'medium'));
  question = data.items[0];
});

await check('GET /api/questions/:id', async () => {
  const { status, data } = await api('GET', `/api/questions/${question.id}`);
  assert.equal(status, 200);
  assert.equal(data.id, question.id);
});

await check('GET /api/questions?categories=invalid -> 400', async () => {
  const { status } = await api('GET', '/api/questions?categories=bogus');
  assert.equal(status, 400);
});

await check('GET /api/flashcards', async () => {
  const { status, data } = await api('GET', '/api/flashcards');
  assert.equal(status, 200);
  assert.ok(data.count >= 14);
  flashcard = data.items[0];
});

await check('GET /api/flashcards/:id', async () => {
  const { status, data } = await api('GET', `/api/flashcards/${flashcard.id}`);
  assert.equal(status, 200);
  assert.equal(data.id, flashcard.id);
});

await check('GET /api/reviews/due (empty initially)', async () => {
  const { status, data } = await api('GET', '/api/reviews/due', { token });
  assert.equal(status, 200);
  assert.equal(typeof data.count, 'number');
});

await check('POST /api/reviews/question/:id', async () => {
  const { status, data } = await api('POST', `/api/reviews/question/${question.id}`, {
    token,
    body: { correct: true },
  });
  assert.equal(status, 200);
  assert.equal(data.itemType, 'question');
  assert.ok(data.dueAt);
});

await check('POST /api/reviews/flashcard/:id', async () => {
  const { status } = await api('POST', `/api/reviews/flashcard/${flashcard.id}`, {
    token,
    body: { quality: 4 },
  });
  assert.equal(status, 200);
});

await check('GET /api/progress', async () => {
  const { status, data } = await api('GET', '/api/progress', { token });
  assert.equal(status, 200);
  assert.equal(typeof data.questionsAnswered, 'number');
});

await check('POST /api/progress/attempts', async () => {
  const { status } = await api('POST', '/api/progress/attempts', {
    token,
    body: { questionId: question.id, selectedIndex: 0, correct: true },
  });
  assert.equal(status, 201);
});

await check('POST /api/progress/sessions', async () => {
  const now = new Date();
  const { status } = await api('POST', '/api/progress/sessions', {
    token,
    body: {
      startedAt: new Date(now.getTime() - 60000).toISOString(),
      endedAt: now.toISOString(),
      attemptCount: 1,
      correctCount: 1,
    },
  });
  assert.equal(status, 201);
});

await check('POST /api/exams/start', async () => {
  const { status, data } = await api('POST', '/api/exams/start', {
    token,
    body: { categories: ['cardiac'], questionCount: 3 },
  });
  assert.equal(status, 201);
  assert.ok(data.id);
  examId = data.id;
});

await check('GET /api/exams/:id', async () => {
  const { status, data } = await api('GET', `/api/exams/${examId}`, { token });
  assert.equal(status, 200);
  assert.equal(data.id, examId);
  assert.ok(data.items.length > 0);
});

const examQ = (await api('GET', `/api/exams/${examId}`, { token })).data.items[0];

await check('POST /api/exams/:id/flag', async () => {
  const { status, data } = await api('POST', `/api/exams/${examId}/flag`, {
    token,
    body: { questionId: examQ.questionId, flagged: true },
  });
  assert.equal(status, 200);
  assert.equal(data.flagged, true);
});

await check('POST /api/exams/:id/answers', async () => {
  const { status } = await api('POST', `/api/exams/${examId}/answers`, {
    token,
    body: { questionId: examQ.questionId, selectedIndex: 0 },
  });
  assert.equal(status, 200);
});

await check('POST /api/exams/:id/explain', async () => {
  const { status, data } = await api('POST', `/api/exams/${examId}/explain`, {
    token,
    body: { questionId: examQ.questionId },
  });
  assert.equal(status, 200);
  assert.ok(data.explanation || data.rationale);
});

await check('POST /api/exams/:id/end', async () => {
  const { status, data } = await api('POST', `/api/exams/${examId}/end`, { token, body: {} });
  assert.equal(status, 200);
  assert.equal(typeof data.scoreTotal, 'number');
  assert.equal(data.examId, examId);
});

await check('POST /api/cat/start', async () => {
  const { status, data } = await api('POST', '/api/cat/start', {
    token,
    body: { minItems: 5, maxItems: 8 },
  });
  assert.equal(status, 201);
  assert.ok(data.id);
  catId = data.id;
});

await check('GET /api/cat/:id', async () => {
  const { status, data } = await api('GET', `/api/cat/${catId}`, { token });
  assert.equal(status, 200);
  assert.equal(data.id, catId);
});

await check('POST /api/cat/:id/answers', async () => {
  const { status, data } = await api('GET', `/api/cat/${catId}`, { token });
  const cur = data.currentQuestion || data.current || data.items?.find((i) => !i.answeredAt);
  assert.ok(cur, 'no current CAT question');
  const qId = cur.questionId || cur.id;
  const res = await api('POST', `/api/cat/${catId}/answers`, {
    token,
    body: { questionId: qId, selectedIndex: 0 },
  });
  assert.equal(res.status, 200);
});

await check('POST /api/cat/:id/end', async () => {
  const { status } = await api('POST', `/api/cat/${catId}/end`, { token, body: {} });
  assert.equal(status, 200);
});

await check('POST /api/cat/:id/history', async () => {
  const { status } = await api('POST', `/api/cat/${catId}/history`, { token, body: {} });
  assert.equal(status, 201);
});

await check('GET /api/cat/history', async () => {
  const { status, data } = await api('GET', '/api/cat/history', { token });
  assert.equal(status, 200);
  assert.ok(Array.isArray(data.items));
});

await check('GET /api/unknown -> 404', async () => {
  const { status } = await api('GET', '/api/does-not-exist');
  assert.equal(status, 404);
});

await check('Unauthenticated access -> 401', async () => {
  const { status } = await api('GET', '/api/users/me');
  assert.equal(status, 401);
});

console.log(`\nRESULT: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
