// Persistent offline message queue: sends immediately when online, queues and auto-flushes when back online.
import { api, fileFromUri } from "./api";
import { onReconnect } from "./network";
import { getOutboxSync, loadOutbox, mergeCachedMessages, saveOutbox } from "./storage";

const listeners = new Set();
let flushing = false;
let retryTimer = null;
let seq = 0;

function scheduleRetry() {
  if (retryTimer) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (getOutboxSync().some((i) => i.localStatus === "sending")) flushOutbox();
  }, 5000);
}

function emit() {
  const snap = [...getOutboxSync()];
  listeners.forEach((fn) => fn(snap));
}

export function subscribeOutbox(fn) {
  listeners.add(fn);
  fn([...getOutboxSync()]);
  return () => listeners.delete(fn);
}

export function makeClientId() {
  seq += 1;
  return `m_${Date.now()}_${seq}_${Math.random().toString(36).slice(2, 8)}`;
}

async function sendItem(item) {
  const form = new FormData();
  form.append("client_id", item.client_id);
  if (item.text) form.append("text", item.text);
  if (item.localImageUri) {
    form.append("image", fileFromUri(item.localImageUri, item.localImageName || "photo.jpg", item.localImageMime || "image/jpeg"));
  }
  if (item.localAudioUri) {
    form.append("audio", fileFromUri(item.localAudioUri, "voice.m4a", "audio/mp4"));
    if (item.audio_duration) form.append("audio_duration", String(item.audio_duration));
  }
  if (item.replyToId) form.append("reply_to", String(item.replyToId));
  return api(`/conversations/${item.conversationId}/messages/`, { method: "POST", form });
}

export async function enqueueMessages(entries) {
  if (!entries?.length) return [];
  const baseTime = Date.now();
  const items = entries.map((entry, idx) => ({
    client_id: makeClientId(),
    conversationId: entry.conversationId,
    sender: entry.sender,
    text: entry.text || "",
    image: entry.localImageUri || null,
    audio: entry.localAudioUri || null,
    audio_duration: entry.audioDuration || 0,
    localImageUri: entry.localImageUri || null,
    localImageMime: entry.localImageMime || null,
    localImageName: entry.localImageName || null,
    localAudioUri: entry.localAudioUri || null,
    replyToId: entry.replyToId || null,
    created_at: new Date(baseTime + idx).toISOString(),
    localStatus: "sending", // "sending" | "failed"
    error: null,
  }));
  await saveOutbox([...getOutboxSync(), ...items]);
  emit();
  flushOutbox();
  return items;
}

export async function enqueueMessage(entry) {
  const [item] = await enqueueMessages([entry]);
  return item;
}

export async function retryOutboxMessage(clientId) {
  const next = getOutboxSync().map((item) => (item.client_id === clientId ? { ...item, localStatus: "sending", error: null } : item));
  await saveOutbox(next);
  emit();
  flushOutbox();
}

export async function removeOutboxMessage(clientId) {
  await saveOutbox(getOutboxSync().filter((item) => item.client_id !== clientId));
  emit();
}

export async function flushOutbox() {
  if (flushing) return;
  flushing = true;
  try {
    await loadOutbox();
    // Send pending messages sequentially in FIFO order to preserve message ordering.
    while (true) {
      const pending = getOutboxSync().find((item) => item.localStatus === "sending");
      if (!pending) break;
      try {
        const saved = await sendItem(pending);
        await mergeCachedMessages(pending.conversationId, [saved]);
        await saveOutbox(getOutboxSync().filter((item) => item.client_id !== pending.client_id));
        emit();
      } catch (e) {
        if (e?.isNetworkError || e?.isTransient) {
          // Temporary offline / server restart (500/502/503/504): keep queued and retry automatically.
          scheduleRetry();
          break;
        }
        // Permanent 4xx rejection (e.g. blocked / too big) -> mark failed so user can retry or delete.
        const next = getOutboxSync().map((item) =>
          item.client_id === pending.client_id ? { ...item, localStatus: "failed", error: e?.message || "Failed to send" } : item
        );
        await saveOutbox(next);
        emit();
      }
    }
  } finally {
    flushing = false;
  }
}

// Auto-flush queued messages whenever network connectivity returns.
onReconnect(() => {
  flushOutbox();
});
