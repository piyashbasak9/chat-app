// Local persistent store (AsyncStorage + in-memory cache) so chats open instantly and work offline.
import AsyncStorage from "@react-native-async-storage/async-storage";

const KEYS = {
  chats: "cgram:chats",
  outbox: "cgram:outbox",
  drafts: "cgram:drafts",
  msgPrefix: "cgram:msgs:",
};

const mem = {
  chats: null, // null = not loaded yet
  messages: {}, // { [conversationId]: Message[] }
  outbox: [],
  drafts: {},
};

const draftListeners = new Set();
const notifyDrafts = () => draftListeners.forEach((fn) => fn({ ...mem.drafts }));

export function subscribeDrafts(fn) {
  draftListeners.add(fn);
  return () => draftListeners.delete(fn);
}

function sortMessages(list) {
  return [...list].sort((a, b) => {
    const ta = new Date(a.created_at || 0).getTime();
    const tb = new Date(b.created_at || 0).getTime();
    if (ta !== tb) return ta - tb;
    return (a.id || 0) - (b.id || 0);
  });
}

// Merge and deduplicate messages by server `id` and `client_id`, always keeping deterministic server order.
export function dedupeAndSortMessages(existing, incoming) {
  const byId = new Map();
  const byClientId = new Map();
  for (const m of [...existing, ...incoming]) {
    if (!m) continue;
    if (m.id != null) {
      byId.set(m.id, { ...(byId.get(m.id) || {}), ...m });
      if (m.client_id) byClientId.set(m.client_id, m.id);
    } else if (m.client_id && !byClientId.has(m.client_id)) {
      byClientId.set(m.client_id, m);
    }
  }
  const merged = [...byId.values()];
  for (const val of byClientId.values()) {
    if (typeof val === "object") merged.push(val);
  }
  return sortMessages(merged);
}

export async function hydrateLocalStore() {
  try {
    const pairs = await AsyncStorage.multiGet([KEYS.chats, KEYS.outbox, KEYS.drafts]);
    const map = Object.fromEntries(pairs);
    if (map[KEYS.chats]) mem.chats = JSON.parse(map[KEYS.chats]);
    if (map[KEYS.outbox]) mem.outbox = JSON.parse(map[KEYS.outbox]);
    if (map[KEYS.drafts]) mem.drafts = JSON.parse(map[KEYS.drafts]);
  } catch {}
}

export function getCachedChatsSync() {
  return mem.chats;
}

export async function loadCachedChats() {
  if (mem.chats !== null) return mem.chats;
  try {
    const raw = await AsyncStorage.getItem(KEYS.chats);
    if (raw) mem.chats = JSON.parse(raw);
  } catch {}
  return mem.chats;
}

export async function saveCachedChats(chats) {
  mem.chats = chats;
  try {
    await AsyncStorage.setItem(KEYS.chats, JSON.stringify(chats));
  } catch {}
}

const CACHE_MESSAGES_LIMIT = 40;

export function getCachedMessagesSync(conversationId) {
  return mem.messages[conversationId] || null;
}

export async function loadCachedMessages(conversationId) {
  if (mem.messages[conversationId]) return mem.messages[conversationId];
  try {
    const raw = await AsyncStorage.getItem(KEYS.msgPrefix + conversationId);
    if (raw) {
      const parsed = JSON.parse(raw);
      // Keep only the latest 40 messages cached on disk so opening a chat stays fast and lightweight.
      const trimmed = Array.isArray(parsed) && parsed.length > CACHE_MESSAGES_LIMIT ? parsed.slice(-CACHE_MESSAGES_LIMIT) : parsed;
      mem.messages[conversationId] = trimmed;
      if (Array.isArray(parsed) && parsed.length > CACHE_MESSAGES_LIMIT) {
        AsyncStorage.setItem(KEYS.msgPrefix + conversationId, JSON.stringify(trimmed)).catch(() => {});
      }
      return mem.messages[conversationId];
    }
  } catch {}
  return [];
}

export async function mergeCachedMessages(conversationId, incoming) {
  const prev = mem.messages[conversationId] || (await loadCachedMessages(conversationId));
  const next = dedupeAndSortMessages(prev, incoming);
  // Persist only the most recent 40 messages per conversation for instant startup without AsyncStorage bloat.
  const trimmed = next.length > CACHE_MESSAGES_LIMIT ? next.slice(-CACHE_MESSAGES_LIMIT) : next;
  mem.messages[conversationId] = trimmed;
  try {
    await AsyncStorage.setItem(KEYS.msgPrefix + conversationId, JSON.stringify(trimmed));
  } catch {}
  return trimmed;
}

export async function removeCachedMessage(conversationId, messageId) {
  const prev = mem.messages[conversationId] || (await loadCachedMessages(conversationId));
  const next = prev.filter((m) => m.id !== messageId);
  mem.messages[conversationId] = next;
  try {
    await AsyncStorage.setItem(KEYS.msgPrefix + conversationId, JSON.stringify(next));
  } catch {}
  return next;
}

export function getOutboxSync() {
  return mem.outbox;
}

export async function loadOutbox() {
  try {
    const raw = await AsyncStorage.getItem(KEYS.outbox);
    if (raw) mem.outbox = JSON.parse(raw);
  } catch {}
  return mem.outbox;
}

export async function saveOutbox(items) {
  mem.outbox = items;
  try {
    await AsyncStorage.setItem(KEYS.outbox, JSON.stringify(items));
  } catch {}
}

export function getDraftSync(conversationId) {
  return mem.drafts[conversationId] || "";
}

export function getAllDraftsSync() {
  return { ...mem.drafts };
}

export async function setDraft(conversationId, text) {
  const clean = text || "";
  if (clean.trim()) mem.drafts[conversationId] = clean;
  else delete mem.drafts[conversationId];
  notifyDrafts();
  try {
    await AsyncStorage.setItem(KEYS.drafts, JSON.stringify(mem.drafts));
  } catch {}
}

export async function clearUserCache() {
  mem.chats = null;
  mem.messages = {};
  mem.outbox = [];
  mem.drafts = {};
  notifyDrafts();
  try {
    const keys = await AsyncStorage.getAllKeys();
    const toRemove = keys.filter((k) => k.startsWith("cgram:"));
    if (toRemove.length) await AsyncStorage.multiRemove(toRemove);
  } catch {}
}
