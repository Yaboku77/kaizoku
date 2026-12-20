import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import AsyncStorage, { flushStorage, setStorageFilePath } from '../src/shims/async-storage.ts';
import { getReactNativePersistence } from '../src/shims/firebase-auth.ts';
import { Platform } from '../src/shims/react-native.ts';

test('react-native shim reports desktop platform cleanly', () => {
  assert.equal(Platform.OS, 'desktop');
  assert.equal(Platform.select({ desktop: 'win-linux', default: 'other' }), 'win-linux');
});

test('disk-backed AsyncStorage handles concurrent writes and persists across cache reload', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaizoku-storage-'));
  const file = path.join(dir, 'nested', 'storage.json');
  try {
    setStorageFilePath(file);
    await AsyncStorage.clear();

    await Promise.all([
      AsyncStorage.setItem('a', '1'),
      AsyncStorage.setItem('b', '2'),
      AsyncStorage.setItem('c', '3'),
    ]);
    await flushStorage();

    assert.deepEqual((await AsyncStorage.getAllKeys()).sort(), ['a', 'b', 'c']);
    assert.equal(await AsyncStorage.getItem('b'), '2');

    // Re-point to same file to force a fresh disk read
    setStorageFilePath('');
    setStorageFilePath(file);
    assert.equal(await AsyncStorage.getItem('a'), '1');
    assert.equal(await AsyncStorage.getItem('c'), '3');

    await AsyncStorage.removeItem('b');
    assert.equal(await AsyncStorage.getItem('b'), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('getReactNativePersistence implements Firebase LOCAL Persistence over AsyncStorage', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaizoku-fb-'));
  const file = path.join(dir, 'auth.json');
  try {
    setStorageFilePath(file);
    const PersistenceClass = getReactNativePersistence(AsyncStorage);
    const instance = new PersistenceClass();
    assert.equal(instance.type, 'LOCAL');
    assert.equal(await instance._isAvailable(), true);

    await instance._set('firebase:authUser', { uid: 'u1', email: 'test@example.com' });
    assert.deepEqual(await instance._get('firebase:authUser'), {
      uid: 'u1',
      email: 'test@example.com',
    });
    await instance._remove('firebase:authUser');
    assert.equal(await instance._get('firebase:authUser'), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
