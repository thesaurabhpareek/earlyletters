/**
 * The Keychain item name supabase-js keeps the session under (client.ts `storageKey`; letters, '.', '-', '_' only).
 * Its own module so that lib/erase-everything.ts, which the root layout reads at launch, can remove the session item
 * without loading the Supabase client (BL-2287).
 */
export const SESSION_STORAGE_KEY = 'scribe.auth';
