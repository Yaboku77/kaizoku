export const Platform = {
  OS: 'desktop' as const,
  select<T>(specifics: { desktop?: T; default?: T }): T | undefined {
    return specifics.desktop !== undefined ? specifics.desktop : specifics.default;
  },
};

export const NativeModules: Record<string, unknown> = {};

export default {
  Platform,
  NativeModules,
};
