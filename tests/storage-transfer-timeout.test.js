import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createObjectStorage } from '../src/lib/object-storage.js';

const settings = {
  STORAGE_DRIVER: 's3',
  S3_ENDPOINT: 'https://fixture.storage.example',
  S3_REGION: 'eu-west-1',
  S3_ACCESS_KEY_ID: 'test-only-access',
  S3_SECRET_ACCESS_KEY: 'test-only-secret',
  S3_MEDIA_BUCKET: 'test-media',
  S3_PRIVATE_BUCKET: 'test-private',
};

test('file-transfer deadlines can be configured without changing metadata deadlines', async () => {
  const signals = new Map();
  const store = createObjectStorage('media', {
    env: { ...settings, STORAGE_TRANSFER_TIMEOUT_MS: '20' },
    send: async (command, { abortSignal }) => {
      signals.set(command.constructor.name, abortSignal);
      return { ContentLength: 3 };
    },
  });
  await store.put('synthetic.bin', Buffer.from('abc'));
  assert.equal(await store.size('synthetic.bin'), 3);
  await delay(60);
  assert.equal(signals.get('PutObjectCommand').aborted, true);
  assert.equal(signals.get('HeadObjectCommand').aborted, false);
  for (const value of ['0', '-1', 'invalid', '600001']) {
    assert.throws(() => createObjectStorage('media', {
      env: { ...settings, STORAGE_TRANSFER_TIMEOUT_MS: value },
      send: async () => ({}),
    }));
  }
});
