type Reaction = 'like' | 'dislike';
type State = { likes: number; dislikes: number; userReaction: Reaction | null };
type Actor = { uid: string; displayName: string; isFirebase: boolean };
type Session = { uid: string; isAnonymous: boolean };
type Services = {
  storage: {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
    removeItem(key: string): Promise<void>;
  };
  getSession(): Session | null;
  signInAnonymously(): Promise<Session>;
  getReactionState(animeId: number, uid: string | null): Promise<State>;
  toggleReaction(animeId: number, uid: string, displayName: string, title: string, reaction: Reaction): Promise<State>;
};

function reactionKey(uid: string, animeId: number) {
  return '@kaizoku/reaction/' + encodeURIComponent(uid) + '/' + encodeURIComponent(animeId);
}

function deviceReaction(state: State, userReaction: Reaction | null) {
  return {
    likes: state.likes + Number(userReaction === 'like'),
    dislikes: state.dislikes + Number(userReaction === 'dislike'),
    userReaction,
    localOnly: true,
  };
}

function permissionDenied(error: unknown) {
  const err = error as { code?: string; message?: string } | null;
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === 'permission-denied' ||
    code === 'firestore/permission-denied' ||
    msg.includes('permission-denied') ||
    msg.includes('insufficient permissions')
  );
}

export function createReactionStore({
  storage, getSession, signInAnonymously, getReactionState, toggleReaction,
}: Services) {
  // A Firebase anonymous session can outlive an AniList or community sign-out.
  // Never show or change another profile's vote on a shared device.
  async function ownsSession(uid: string, actor: Actor) {
    const key = '@kaizoku/reaction-owner/' + uid;
    const owner = await storage.getItem(key);
    if (owner) return owner === actor.uid;
    // Previously installed versions did not record which profile created the session.
    await storage.setItem(key, actor.uid);
    return true;
  }

  async function readCloud(animeId: number, actor: Actor | null) {
    const state = await getReactionState(animeId, actor?.uid ?? null);
    const session = getSession();
    if (actor && !actor.isFirebase && !state.userReaction && session?.isAnonymous &&
        await ownsSession(session.uid, actor)) {
      const personal = await getReactionState(animeId, session.uid);
      if (personal.userReaction) return personal;
    }
    return state;
  }

  async function read(animeId: number, actor: Actor | null) {
    const state = await readCloud(animeId, actor);
    if (!actor || actor.isFirebase || state.userReaction) return state;
    const stored = await storage.getItem(reactionKey(actor.uid, animeId));
    return stored === 'like' || stored === 'dislike' ? deviceReaction(state, stored) : state;
  }

  async function writeCloud(actor: Actor, write: (uid: string) => Promise<State>) {
    if (actor.isFirebase) return write(actor.uid);
    const attempt = (uid: string) => write(uid).catch((error) => {
      if (!permissionDenied(error)) throw error;
      return null;
    });
    const direct = await attempt(actor.uid);
    if (direct) return direct;

    // An external account is already signed in. Some Firestore rules also
    // require a Firebase session, which may be disabled for this project.
    let session = getSession();
    if (!session) {
      try {
        session = await signInAnonymously();
      } catch {
        return null;
      }
      if (!session.isAnonymous) throw new Error('Account changed');
      const authenticated = await attempt(actor.uid);
      if (authenticated) return authenticated;
    }
    if (!session.isAnonymous) throw new Error('Account changed');
    return await ownsSession(session.uid, actor) ? attempt(session.uid) : null;
  }

  async function toggle(animeId: number, actor: Actor | null, title: string, kind: Reaction) {
    if (!actor?.uid) throw new Error('Sign in to react to this anime');
    if (kind !== 'like' && kind !== 'dislike') throw new Error('Invalid reaction');
    const key = reactionKey(actor.uid, animeId);
    const stored = actor.isFirebase ? null : await storage.getItem(key);

    // Undoing a device-only vote must never create a new cloud vote.
    if (stored === kind) {
      const state = await readCloud(animeId, actor);
      if (!state.userReaction) {
        await storage.removeItem(key);
        return deviceReaction(state, null);
      }
    }
    const result = await writeCloud(actor, (uid) =>
      toggleReaction(animeId, uid, actor.displayName, title, kind)
    );
    if (result) {
      if (stored) await storage.removeItem(key);
      return result;
    }

    const state = await readCloud(animeId, actor);
    if (state.userReaction) throw new Error('Cloud reaction unavailable');
    await storage.setItem(key, kind);
    return deviceReaction(state, kind);
  }

  return { read, toggle };
}
