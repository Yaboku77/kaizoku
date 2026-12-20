import assert from 'node:assert/strict';
import test from 'node:test';
import { createReactionStore } from '../src/api/deviceReaction.ts';

const aniList = { uid: 'anilist_42', displayName: 'Viewer', isFirebase: false };
const community = { uid: 'tac_42', displayName: 'Viewer', isFirebase: false };
const email = { uid: 'user42', displayName: 'Viewer', isFirebase: true };
const counts = { likes: 7, dislikes: 2, userReaction: null };
const liked = { likes: 8, dislikes: 2, userReaction: 'like' };
const denied = Object.assign(new Error('Missing permissions'), { code: 'permission-denied' });

function setup(overrides = {}) {
  const items = new Map();
  const services = {
    storage: {
      getItem: async key => items.get(key) ?? null,
      setItem: async (key, value) => { items.set(key, value); },
      removeItem: async key => { items.delete(key); },
    },
    getSession: () => null,
    signInAnonymously: async () => { throw new Error('auth/operation-not-allowed'); },
    getReactionState: async () => counts,
    toggleReaction: async () => { throw denied; },
    ...overrides,
  };
  return { store: createReactionStore(services), services, items };
}

test('guests see totals but cannot save a vote, even with an anonymous session', async () => {
  const { store, items } = setup({ getSession: () => ({ uid: 'anon', isAnonymous: true }) });
  assert.deepEqual(await store.read(12, null), counts);
  await assert.rejects(store.toggle(12, null, 'Title', 'like'), /Sign in/);
  assert.equal(items.size, 0);
});

test('disabled anonymous auth allows an account-specific like, switch and undo across restarts', async () => {
  const { store, services } = setup();
  const localLike = { ...liked, localOnly: true };
  assert.deepEqual(await store.toggle(12, aniList, 'Title', 'like'), localLike);
  const reopened = createReactionStore(services);
  assert.deepEqual(await reopened.read(12, aniList), localLike);
  assert.deepEqual(await reopened.read(12, community), counts);
  assert.deepEqual(await reopened.read(13, aniList), counts);
  assert.deepEqual(await reopened.toggle(12, aniList, 'Title', 'dislike'), {
    likes: 7, dislikes: 3, userReaction: 'dislike', localOnly: true,
  });
  await reopened.toggle(12, aniList, 'Title', 'dislike');
  assert.deepEqual(await reopened.read(12, aniList), counts);
});

test('email accounts use their own UID and failed cloud edits stay visible as errors', async () => {
  const { store, items } = setup({
    toggleReaction: async (id, uid, name, title, kind) => {
      assert.deepEqual([id, uid, name, title], [12, email.uid, 'Viewer', 'Title']);
      if (kind === 'dislike') throw denied;
      return liked;
    },
  });
  assert.deepEqual(await store.toggle(12, email, 'Title', 'like'), liked);
  await assert.rejects(store.toggle(12, email, 'Title', 'dislike'), denied);
  assert.equal(items.size, 0);
});

test('Firestore can accept a provider UID after Firebase starts an anonymous session', async () => {
  let session = null;
  const { store } = setup({
    getSession: () => session,
    signInAnonymously: async () => (session = { uid: 'anon', isAnonymous: true }),
    toggleReaction: async (_, uid) => {
      assert.equal(uid, community.uid);
      if (!session) throw denied;
      return liked;
    },
  });
  assert.deepEqual(await store.toggle(12, community, 'Title', 'like'), liked);
});

test('an anonymous Firebase vote belongs to just one external profile', async () => {
  let session = null;
  const { store } = setup({
    getSession: () => session,
    signInAnonymously: async () => (session = { uid: 'anon', isAnonymous: true }),
    toggleReaction: async (_, uid) => {
      if (uid !== 'anon') throw denied;
      return liked;
    },
    getReactionState: async (_, uid) => uid === 'anon' ? liked : counts,
  });
  assert.deepEqual(await store.toggle(12, aniList, 'Title', 'like'), liked);
  assert.deepEqual(await store.read(12, aniList), liked);
  assert.deepEqual(await store.read(12, community), counts);
  assert.equal((await store.toggle(12, community, 'Title', 'dislike')).localOnly, true);
});

test('undoing a local like does not add it to Firestore when access recovers', async () => {
  const { store, services } = setup();
  await store.toggle(12, community, 'Title', 'like');
  const online = createReactionStore({ ...services, toggleReaction: async () => assert.fail() });
  await online.toggle(12, community, 'Title', 'like');
  assert.deepEqual(await online.read(12, community), counts);
});

test('when Firebase still denies writes, local changes never mask an existing cloud vote', async () => {
  const { store } = setup({
    getSession: () => ({ uid: 'anon', isAnonymous: true }),
    getReactionState: async (id, uid) => id === 12 && uid === aniList.uid ? liked : counts,
  });
  assert.equal((await store.toggle(13, aniList, 'Title', 'like')).localOnly, true);
  await assert.rejects(store.toggle(12, aniList, 'Title', 'dislike'), /Cloud reaction unavailable/);
  assert.deepEqual(await store.read(12, aniList), liked);
});

test('a successful cloud edit clears a previous device-only vote', async () => {
  const { store, services, items } = setup();
  await store.toggle(12, community, 'Title', 'dislike');
  const online = createReactionStore({ ...services, toggleReaction: async () => liked });
  assert.deepEqual(await online.toggle(12, community, 'Title', 'like'), liked);
  assert.equal(items.size, 0);
});

test('unrelated transaction failures do not create local reactions', async () => {
  const { store, items } = setup({
    toggleReaction: async () => { throw new Error('unavailable'); },
  });
  await assert.rejects(store.toggle(12, aniList, 'Title', 'like'), /unavailable/);
  assert.equal(items.size, 0);
});

test('handles firestore/permission-denied and uppercase permission errors cleanly', async () => {
  const { store } = setup({
    toggleReaction: async () => {
      throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'firestore/permission-denied' });
    },
  });
  const res = await store.toggle(12, aniList, 'Title', 'like');
  assert.deepEqual(res, { ...liked, localOnly: true });
});
