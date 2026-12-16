// The only place that talks to the server. Every screen uses api(...).
import { File } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import CgramNative from "../modules/cgram-native";
import { API_URL } from "./config";
import { reportOffline, reportOnline } from "./network";

let token = null;
let myDisplayName = "You";
let onLoggedOut = () => {};

export const setLoggedOutHandler = (fn) => (onLoggedOut = fn);

export function syncNativeNotificationAuth(name) {
  if (typeof name === "string" && name.trim()) myDisplayName = name.trim();
  try {
    CgramNative?.setNotificationAuth?.(API_URL, token || "", myDisplayName);
  } catch {}
}

export async function loadToken() {
  token = await SecureStore.getItemAsync("token");
  syncNativeNotificationAuth();
  return token;
}

export async function saveToken(newToken) {
  token = newToken;
  if (newToken) await SecureStore.setItemAsync("token", newToken);
  else {
    myDisplayName = "You";
    await SecureStore.deleteItemAsync("token");
  }
  syncNativeNotificationAuth();
}

// Turns {"age": ["Too young"]} into "Too young".
function errorText(data) {
  if (data.detail) return data.detail;
  const first = Object.values(data)[0];
  return (Array.isArray(first) ? first[0] : first) || "Something went wrong.";
}

// api("/me/", { method: "PATCH", body: {...} })   JSON
// api("/me/photos/", { method: "POST", form })     file upload (FormData)
export async function api(path, { method = "GET", body, form } = {}) {
  const headers = { "ngrok-skip-browser-warning": "1" };
  if (token) headers.Authorization = `Token ${token}`;
  if (body) headers["Content-Type"] = "application/json";

  let res;
  try {
    res = await fetch(`${API_URL}/api${path}`, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  } catch {
    reportOffline();
    const err = new Error("Can't reach the server. Check your internet connection.");
    err.isNetworkError = true;
    throw err;
  }
  if (res.status >= 502 && res.status <= 504) reportOffline();
  else reportOnline();
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token) onLoggedOut(); // token no longer valid
    const err = new Error(errorText(data));
    err.status = res.status;
    err.isTransient = res.status >= 500 || res.status === 408 || res.status === 429;
    throw err;
  }
  return data;
}

// Wraps a picked file so it can be added to FormData and uploaded.
// Expo's fetch needs an object with name, type and bytes() (a plain {uri} object no longer works).
export function fileFromUri(uri, fallbackName, type) {
  const file = new File(uri);
  return { name: uri.split("/").pop() || fallbackName, type, bytes: () => file.bytes() };
}
