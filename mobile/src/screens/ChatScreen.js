// Full-featured chat screen: offline queue, status ticks, typing indicator, swipe-reply, reactions, edit/delete/star/pin/forward, multi-select, search, date & unread dividers, mentions, link previews.
import { Ionicons } from "@expo/vector-icons";
import { useHeaderHeight } from "@react-navigation/elements";
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from "expo-audio";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Image, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../api";
import { useAuth } from "../auth";
import {
  DateSeparator,
  EmojiPanel,
  ForwardModal,
  MessageActionModal,
  MessageBubble,
  MessageInfoModal,
  UnreadDivider,
} from "../components/ChatParts";
import { Avatar } from "../components/ui";
import { callsSupported } from "../config";
import { ConnectionBanner } from "../network";
import { setOpenConversation } from "../notifications";
import { enqueueMessage, enqueueMessages, removeOutboxMessage, retryOutboxMessage, subscribeOutbox } from "../outbox";
import { copyText, haptic, playMessageSound } from "../sounds";
import {
  dedupeAndSortMessages,
  getCachedMessagesSync,
  getDraftSync,
  loadCachedMessages,
  mergeCachedMessages,
  removeCachedMessage,
  setDraft,
} from "../storage";
import { useTheme } from "../theme";
import { getErrorMessage, lastSeenText } from "../utils";
import { ImageViewer } from "./UserDetailScreen";

const PAGE_SIZE = 20;

function dateLabel(iso) {
  const d = new Date(iso);
  const now = new Date();
  const days = Math.floor((new Date(now.toDateString()) - new Date(d.toDateString())) / 86400000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString([], { month: "short", day: "numeric", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

export default function ChatScreen({ route, navigation }) {
  const { conversationId, other, members, jumpToMessageId } = route.params;
  const { c } = useTheme();
  const { user } = useAuth();
  const headerHeight = useHeaderHeight();

  const [messages, setMessages] = useState(() => {
    const cached = getCachedMessagesSync(conversationId);
    return cached?.length ? cached.slice(-PAGE_SIZE) : [];
  });
  const [outbox, setOutbox] = useState([]);
  const [hasMore, setHasMore] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [status, setStatus] = useState({
    online: !!other.is_online,
    lastSeen: other.last_seen || null,
    typingText: "",
    deliveredUpTo: 0,
    readUpTo: 0,
  });
  const [pinned, setPinned] = useState([]);
  const [pinnedIdx, setPinnedIdx] = useState(0);
  const [initialUnread, setInitialUnread] = useState(0);

  const [text, setText] = useState(() => getDraftSync(conversationId));
  const [pendingPhotos, setPendingPhotos] = useState([]);
  const [showEmoji, setShowEmoji] = useState(false);
  const [bigImage, setBigImage] = useState(null);

  // Interactive states: reply, edit, long-press menu, info, forward, multi-select, search, jump highlight, scroll FAB
  const [replyTo, setReplyTo] = useState(null);
  const [editing, setEditing] = useState(null);
  const [menuMsg, setMenuMsg] = useState(null);
  const [infoMsg, setInfoMsg] = useState(null);
  const [forwardIds, setForwardIds] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [highlightedId, setHighlightedId] = useState(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchCursor, setSearchCursor] = useState(0);
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const [newBelowCount, setNewBelowCount] = useState(0);

  const listRef = useRef(null);
  const inputRef = useRef(null);
  const lastId = useRef(0);
  const lastServerTime = useRef("");
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const loadingOlderRef = useRef(false);
  const userScrolledRef = useRef(false);
  const initialized = useRef(false);
  const nearBottom = useRef(true);
  const justSent = useRef(false);
  const lastTypingSent = useRef(0);
  const typingClearTimer = useRef(null);

  const mentionCandidates = useMemo(() => {
    const people = members?.length ? members : [other];
    return people.filter((p) => p && p.id !== user.id);
  }, [members, other, user.id]);

  // Detect active @mention query at end of input text.
  const mentionQuery = useMemo(() => {
    const match = text.match(/(?:^|\s)@([A-Za-z0-9_]*)$/);
    return match ? match[1].toLowerCase() : null;
  }, [text]);

  const mentionMatches = useMemo(() => {
    if (mentionQuery === null) return [];
    return mentionCandidates.filter((p) => (p.name || "").toLowerCase().includes(mentionQuery)).slice(0, 5);
  }, [mentionQuery, mentionCandidates]);

  const sendTyping = useCallback(
    (action) => {
      api(`/conversations/${conversationId}/typing/`, { method: "POST", body: { action } }).catch(() => {});
    },
    [conversationId]
  );

  const onChangeText = (val) => {
    setText(val);
    if (!editing) setDraft(conversationId, val);
    const now = Date.now();
    if (val.trim()) {
      if (now - lastTypingSent.current > 2500) {
        lastTypingSent.current = now;
        sendTyping("typing");
      }
      clearTimeout(typingClearTimer.current);
      typingClearTimer.current = setTimeout(() => sendTyping(""), 4000);
    } else {
      clearTimeout(typingClearTimer.current);
      sendTyping("");
    }
  };

  useEffect(() => {
    return () => {
      clearTimeout(typingClearTimer.current);
      sendTyping("");
    };
  }, [sendTyping]);

  // Load only the latest 20 persisted messages immediately for instant startup (older cached items reveal on scroll-up).
  useEffect(() => {
    let active = true;
    loadCachedMessages(conversationId).then((cached) => {
      if (!active || !cached.length) return;
      const recent = cached.slice(-PAGE_SIZE);
      lastId.current = Math.max(lastId.current, ...cached.map((m) => m.id || 0));
      setMessages((old) => (old.length ? dedupeAndSortMessages(old, recent) : recent));
    });
    return () => {
      active = false;
    };
  }, [conversationId]);

  useEffect(() => {
    return subscribeOutbox((items) => {
      setOutbox(items.filter((i) => i.conversationId === conversationId));
      const cached = getCachedMessagesSync(conversationId);
      if (cached?.length) {
        const recent = cached.slice(-PAGE_SIZE);
        lastId.current = Math.max(lastId.current, ...recent.map((m) => m.id || 0));
        setMessages((old) => dedupeAndSortMessages(old, recent));
      }
    });
  }, [conversationId]);

  // ---- receiving & polling ----
  const applyIncoming = useCallback(
    async (incoming, { playSound = false, persistCache = true } = {}) => {
      if (!incoming.length) return;
      const incomingOtherCount = incoming.filter((m) => m.sender !== user.id && m.id > lastId.current).length;
      if (playSound && initialized.current && incomingOtherCount > 0) {
        playMessageSound();
        if (!nearBottom.current) setNewBelowCount((n) => n + incomingOtherCount);
      }
      lastId.current = Math.max(lastId.current, ...incoming.map((m) => m.id || 0));
      setMessages((old) => dedupeAndSortMessages(old, incoming));
      if (persistCache) await mergeCachedMessages(conversationId, incoming);
    },
    [conversationId, user.id]
  );

  const fetchMessages = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (initialized.current && lastId.current) {
        qs.set("after", String(lastId.current));
        if (lastServerTime.current) qs.set("since", lastServerTime.current);
      } else {
        qs.set("limit", String(PAGE_SIZE));
      }
      const data = await api(`/conversations/${conversationId}/messages/?${qs}`);
      const nextStatus = {
        online: !!data.other_is_online,
        lastSeen: data.other_last_seen || null,
        typingText: data.typing_text || "",
        deliveredUpTo: data.delivered_up_to || 0,
        readUpTo: data.read_up_to || 0,
      };
      setStatus((prev) =>
        prev.online === nextStatus.online &&
        prev.lastSeen === nextStatus.lastSeen &&
        prev.typingText === nextStatus.typingText &&
        prev.deliveredUpTo === nextStatus.deliveredUpTo &&
        prev.readUpTo === nextStatus.readUpTo
          ? prev
          : nextStatus
      );
      if (data.pinned_messages) {
        const sig = data.pinned_messages.map((m) => `${m.id}:${m.text || ""}`).join("|");
        setPinned((prev) => (prev.map((m) => `${m.id}:${m.text || ""}`).join("|") === sig ? prev : data.pinned_messages));
      }
      if (data.server_time) lastServerTime.current = data.server_time;
      if (!initialized.current) {
        const cachedCount = (getCachedMessagesSync(conversationId) || []).length;
        setHasMore(!!data.has_more || cachedCount > PAGE_SIZE);
        if (data.initial_unread_count > 0) setInitialUnread(data.initial_unread_count);
      }
      const combined = [...(data.messages || []), ...(data.updates || [])];
      if (combined.length) await applyIncoming(combined, { playSound: true });
      initialized.current = true;
    } catch {}
  }, [conversationId, applyIncoming]);

  const loadOlder = useCallback(async () => {
    if (!userScrolledRef.current || loadingOlderRef.current || !hasMore) return;
    const current = messagesRef.current;
    const oldest = current.find((m) => m.id != null);
    if (!oldest) return;

    // 1) Reveal older messages from the local 40-message cache instantaneously (0 ms) before hitting the server.
    const cached = getCachedMessagesSync(conversationId) || [];
    const cachedOlder = cached.filter((m) => m.id != null && m.id < oldest.id);
    if (cachedOlder.length > 0) {
      const chunk = cachedOlder.slice(-PAGE_SIZE);
      setMessages((old) => dedupeAndSortMessages(old, chunk));
      return;
    }

    // 2) Fetch the next 20 older messages from the server.
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const data = await api(`/conversations/${conversationId}/messages/?before=${oldest.id}&limit=${PAGE_SIZE}`);
      setHasMore(!!data.has_more);
      if (data.messages?.length) {
        await applyIncoming(data.messages, { playSound: false, persistCache: false });
      }
    } catch {} finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [conversationId, hasMore, applyIncoming]);

  useEffect(() => {
    setOpenConversation(conversationId);
    fetchMessages();
    const poll = setInterval(fetchMessages, 3000);
    return () => {
      clearInterval(poll);
      setOpenConversation(null);
    };
  }, [fetchMessages]);

  // Combine server messages + pending/failed outbox + date separators + unread divider (newest-first for inverted FlatList).
  const listItems = useMemo(() => {
    const confirmedClientIds = new Set(messages.map((m) => m.client_id).filter(Boolean));
    const pending = outbox.filter((o) => !confirmedClientIds.has(o.client_id));
    const all = dedupeAndSortMessages(messages, pending);
    const unreadCutoffIndex = initialUnread > 0 && all.length >= initialUnread ? all.length - initialUnread : -1;

    const chronological = [];
    let prevDay = "";
    all.forEach((msg, idx) => {
      const day = new Date(msg.created_at).toDateString();
      if (day !== prevDay) {
        chronological.push({ _type: "date", key: `date_${day}`, label: dateLabel(msg.created_at) });
        prevDay = day;
      }
      if (idx === unreadCutoffIndex) {
        chronological.push({ _type: "unread", key: "unread_divider", count: initialUnread });
      }
      chronological.push({ _type: "msg", key: msg.client_id || String(msg.id), msg });
    });
    return chronological.reverse();
  }, [messages, outbox, initialUnread]);

  // Search matches across loaded messages (newest first).
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return listItems
      .map((item, index) => (item._type === "msg" && !item.msg.deleted_for_everyone && (item.msg.text || "").toLowerCase().includes(q) ? { id: item.msg.id, index } : null))
      .filter(Boolean);
  }, [listItems, searchQuery]);

  const jumpToMessage = useCallback(
    (msgId) => {
      const index = listItems.findIndex((item) => item._type === "msg" && item.msg.id === msgId);
      if (index === -1) {
        Alert.alert("Message", "Scroll up to load older messages first.");
        return;
      }
      listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
      setHighlightedId(msgId);
      setTimeout(() => setHighlightedId((cur) => (cur === msgId ? null : cur)), 1600);
    },
    [listItems]
  );

  const jumpedRef = useRef(false);
  useEffect(() => {
    if (!jumpToMessageId || jumpedRef.current || !listItems.length) return;
    const found = listItems.some((i) => i._type === "msg" && i.msg.id === jumpToMessageId);
    if (found) {
      jumpedRef.current = true;
      setTimeout(() => jumpToMessage(jumpToMessageId), 200);
    }
  }, [jumpToMessageId, listItems, jumpToMessage]);

  const stepSearch = (delta) => {
    if (!searchMatches.length) return;
    const next = (searchCursor + delta + searchMatches.length) % searchMatches.length;
    setSearchCursor(next);
    jumpToMessage(searchMatches[next].id);
  };

  const getMessageStatus = (item) => {
    if (item.localStatus) return item.localStatus;
    if (item.read_at || (item.id && item.id <= status.readUpTo)) return "seen";
    if (item.delivered_at || (item.id && item.id <= status.deliveredUpTo)) return "delivered";
    return "sent";
  };

  // ---- message actions ----
  const reactToMessage = useCallback(
    async (msg, emoji) => {
      try {
        const updated = await api(`/messages/${msg.id}/react/`, { method: "POST", body: { emoji } });
        await applyIncoming([updated]);
      } catch {}
    },
    [applyIncoming]
  );

  const toggleSelect = useCallback((msg) => {
    if (msg.id == null) return;
    setSelectedIds((old) => (old.includes(msg.id) ? old.filter((id) => id !== msg.id) : [...old, msg.id]));
  }, []);

  const handleSwipeReply = useCallback((m) => {
    setEditing(null);
    setReplyTo(m);
    inputRef.current?.focus();
  }, []);

  const handleLongPress = useCallback(
    (m) => {
      if (selectedIdsRef.current.length > 0) toggleSelect(m);
      else setMenuMsg(m);
    },
    [toggleSelect]
  );

  const handleAction = async (action, msg) => {
    if (action === "reply") {
      setEditing(null);
      setReplyTo(msg);
      inputRef.current?.focus();
    } else if (action === "copy") {
      copyText(msg.text || "");
      haptic("light");
      Alert.alert("Copied");
    } else if (action === "forward") {
      setForwardIds([msg.id]);
    } else if (action === "edit") {
      setReplyTo(null);
      setEditing(msg);
      setText(msg.text || "");
      inputRef.current?.focus();
    } else if (action === "star") {
      try {
        const updated = await api(`/messages/${msg.id}/star/`, { method: "POST" });
        await applyIncoming([updated]);
      } catch (e) {
        Alert.alert("Oops", getErrorMessage(e));
      }
    } else if (action === "pin") {
      try {
        const updated = await api(`/messages/${msg.id}/pin/`, { method: "POST" });
        await applyIncoming([updated]);
        fetchMessages();
      } catch (e) {
        Alert.alert("Oops", getErrorMessage(e));
      }
    } else if (action === "select") {
      setSelectedIds([msg.id]);
    } else if (action === "info") {
      setInfoMsg(msg);
    } else if (action === "report") {
      Alert.alert("Report this message?", "Our moderation team will review it.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Report",
          style: "destructive",
          onPress: async () => {
            try {
              await api(`/users/${msg.sender}/report/`, { method: "POST", body: { reason: `Reported message #${msg.id}: ${(msg.text || "").slice(0, 200)}` } });
              Alert.alert("Reported", "Thank you. We will review this report.");
            } catch (e) {
              Alert.alert("Oops", getErrorMessage(e));
            }
          },
        },
      ]);
    } else if (action === "delete_me") {
      try {
        await api(`/messages/${msg.id}/?scope=me`, { method: "DELETE" });
        await removeCachedMessage(conversationId, msg.id);
        setMessages((old) => old.filter((m) => m.id !== msg.id));
      } catch (e) {
        Alert.alert("Oops", getErrorMessage(e));
      }
    } else if (action === "delete_all") {
      try {
        const updated = await api(`/messages/${msg.id}/?scope=everyone`, { method: "DELETE" });
        await applyIncoming([updated]);
      } catch (e) {
        Alert.alert("Oops", getErrorMessage(e));
      }
    }
  };

  const bulkDelete = () => {
    Alert.alert(`Delete ${selectedIds.length} messages for you?`, "", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          for (const id of selectedIds) {
            try {
              await api(`/messages/${id}/?scope=me`, { method: "DELETE" });
              await removeCachedMessage(conversationId, id);
              setMessages((old) => old.filter((m) => m.id !== id));
            } catch {}
          }
          setSelectedIds([]);
        },
      },
    ]);
  };

  const bulkStar = async () => {
    for (const id of selectedIds) {
      try {
        const updated = await api(`/messages/${id}/star/`, { method: "POST" });
        await applyIncoming([updated]);
      } catch {}
    }
    setSelectedIds([]);
  };

  const handleRetry = useCallback((item) => {
    Alert.alert("Message failed to send", item.error || "Would you like to retry?", [
      { text: "Delete", style: "destructive", onPress: () => removeOutboxMessage(item.client_id) },
      { text: "Cancel", style: "cancel" },
      { text: "Retry", onPress: () => retryOutboxMessage(item.client_id) },
    ]);
  }, []);

  const startCall = async (video) => {
    try {
      const call = await api("/calls/", { method: "POST", body: { user_id: other.id, video } });
      navigation.navigate("Call", { call });
    } catch (e) {
      Alert.alert("Call", getErrorMessage(e));
    }
  };

  // Header: either Multi-select toolbar OR normal chat header
  useLayoutEffect(() => {
    if (selectedIds.length > 0) {
      navigation.setOptions({
        headerTitle: () => <Text style={{ color: c.text, fontSize: 18, fontWeight: "700" }}>{selectedIds.length} selected</Text>,
        headerRight: () => (
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Pressable onPress={bulkStar} hitSlop={8} style={{ padding: 8 }}>
              <Ionicons name="star-outline" size={22} color={c.primary} />
            </Pressable>
            <Pressable onPress={() => setForwardIds([...selectedIds])} hitSlop={8} style={{ padding: 8 }}>
              <Ionicons name="arrow-redo-outline" size={22} color={c.primary} />
            </Pressable>
            <Pressable onPress={bulkDelete} hitSlop={8} style={{ padding: 8 }}>
              <Ionicons name="trash-outline" size={22} color={c.danger} />
            </Pressable>
            <Pressable onPress={() => setSelectedIds([])} hitSlop={8} style={{ padding: 8 }}>
              <Ionicons name="close" size={24} color={c.text} />
            </Pressable>
          </View>
        ),
      });
      return;
    }

    navigation.setOptions({
      headerRight: () => (
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Pressable
            onPress={() => {
              setSearchOpen((v) => !v);
              setSearchQuery("");
              setSearchCursor(0);
            }}
            hitSlop={8}
            style={{ padding: 8 }}
          >
            <Ionicons name="search" size={22} color={c.primary} />
          </Pressable>
          {callsSupported && (
            <>
              <Pressable onPress={() => startCall(false)} hitSlop={8} style={{ padding: 8 }}>
                <Ionicons name="call" size={22} color={c.primary} />
              </Pressable>
              <Pressable onPress={() => startCall(true)} hitSlop={8} style={{ padding: 8 }}>
                <Ionicons name="videocam" size={24} color={c.primary} />
              </Pressable>
            </>
          )}
        </View>
      ),
      headerTitle: () => (
        <Pressable onPress={() => navigation.navigate("UserDetail", { userId: other.id })} style={{ flexDirection: "row", alignItems: "center" }}>
          <Avatar uri={other.avatar} name={other.name} size={36} />
          <View style={{ marginLeft: 10 }}>
            <Text style={{ color: c.text, fontSize: 16, fontWeight: "700" }}>{other.name}</Text>
            <Text style={{ color: status.typingText || status.online ? c.online : c.subtext, fontSize: 12 }}>
              {status.typingText || lastSeenText(status.online, status.lastSeen)}
            </Text>
          </View>
        </Pressable>
      ),
    });
  }, [navigation, other, status, c, selectedIds]);

  // ---- sending / editing ----
  const sendText = async () => {
    const body = text.trim();
    const photos = pendingPhotos;
    if (!body && !photos.length) return;
    haptic("light");

    if (editing) {
      if (!body) return;
      const target = editing;
      setEditing(null);
      setText("");
      try {
        const updated = await api(`/messages/${target.id}/`, { method: "PATCH", body: { text: body } });
        await applyIncoming([updated]);
      } catch (e) {
        Alert.alert("Could not edit", getErrorMessage(e));
      }
      return;
    }

    const replyId = replyTo?.id || null;
    setReplyTo(null);
    if (body) onChangeText("");
    if (photos.length) setPendingPhotos([]);
    setInitialUnread(0);
    nearBottom.current = true;
    justSent.current = true;
    setShowScrollBtn(false);
    setNewBelowCount(0);

    if (photos.length) {
      // Attach caption and reply reference to the first photo, then queue the rest in exact selection order.
      await enqueueMessages(
        photos.map((photo, idx) => ({
          conversationId,
          sender: user.id,
          text: idx === 0 ? body : "",
          localImageUri: photo.uri,
          localImageMime: photo.mimeType || "image/jpeg",
          localImageName: photo.fileName || `photo_${idx + 1}.jpg`,
          replyToId: idx === 0 ? replyId : null,
        }))
      );
    } else {
      await enqueueMessage({ conversationId, sender: user.id, text: body, replyToId: replyId });
    }
    requestAnimationFrame(() => listRef.current?.scrollToOffset({ offset: 0, animated: true }));
  };

  const attachPhoto = () => {
    if (pendingPhotos.length >= 10) return Alert.alert("Photo limit", "You can send up to 10 photos at once.");
    Alert.alert("Send photos", "", [
      { text: "Take photo", onPress: () => pickImage(true) },
      { text: "Choose from gallery", onPress: () => pickImage(false) },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  const pickImage = async (useCamera) => {
    const remaining = Math.max(1, 10 - pendingPhotos.length);
    const options = useCamera
      ? { mediaTypes: ["images"], quality: 0.7 }
      : {
          mediaTypes: ["images"],
          quality: 0.7,
          allowsMultipleSelection: true,
          orderedSelection: true,
          selectionLimit: remaining,
        };
    if (useCamera) {
      const { granted } = await ImagePicker.requestCameraPermissionsAsync();
      if (!granted) return Alert.alert("Camera is off", "Allow camera access in your phone settings.");
    }
    const result = useCamera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    if (!result.canceled && result.assets?.length) {
      haptic("light");
      setPendingPhotos((old) => {
        const seen = new Set(old.map((p) => p.uri));
        const added = result.assets
          .filter((a) => a?.uri && !seen.has(a.uri))
          .map((a) => ({ uri: a.uri, mimeType: a.mimeType || "image/jpeg", fileName: a.fileName || null }));
        return [...old, ...added].slice(0, 10);
      });
    }
  };

  // ---- voice messages ----
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recording = useAudioRecorderState(recorder);
  const recordingStartRef = useRef(0);

  const startRecording = async () => {
    const { granted } = await AudioModule.requestRecordingPermissionsAsync();
    if (!granted) return Alert.alert("Microphone is off", "Allow microphone access in your phone settings.");
    haptic("medium");
    sendTyping("recording");
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    recordingStartRef.current = Date.now();
    recorder.record();
  };

  const stopRecording = async (shouldSend) => {
    sendTyping("");
    const elapsedMs = recording.durationMillis || (recordingStartRef.current ? Date.now() - recordingStartRef.current : 0);
    recordingStartRef.current = 0;
    await recorder.stop();
    const uri = recorder.uri;
    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
      shouldRouteThroughEarpiece: false,
      interruptionMode: "mixWithOthers",
    });
    if (shouldSend && uri) {
      haptic("light");
      const durationSec = Math.max(1, Math.round(elapsedMs / 1000));
      const replyId = replyTo?.id || null;
      setReplyTo(null);
      nearBottom.current = true;
      justSent.current = true;
      setShowScrollBtn(false);
      await enqueueMessage({ conversationId, sender: user.id, localAudioUri: uri, audioDuration: durationSec, replyToId: replyId });
      requestAnimationFrame(() => listRef.current?.scrollToOffset({ offset: 0, animated: true }));
    }
  };

  const insertMention = (person) => {
    const handle = (person.name || "user").replace(/\s+/g, "_");
    onChangeText(text.replace(/@[A-Za-z0-9_]*$/, `@${handle} `));
  };

  const mmss = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
  const canSend = editing ? text.trim().length > 0 : text.trim().length > 0 || pendingPhotos.length > 0;
  const currentPin = pinned.length ? pinned[pinnedIdx % pinned.length] : null;

  const insets = useSafeAreaInsets();
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => {
      setKeyboardOpen(true);
      if (nearBottom.current) requestAnimationFrame(() => listRef.current?.scrollToOffset({ offset: 0, animated: false }));
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboardOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior="padding" keyboardVerticalOffset={headerHeight}>
      <ConnectionBanner />

      {searchOpen && (
        <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 10, paddingVertical: 8, backgroundColor: c.card, borderBottomWidth: 1, borderBottomColor: c.border }}>
          <TextInput
            value={searchQuery}
            onChangeText={(q) => {
              setSearchQuery(q);
              setSearchCursor(0);
            }}
            placeholder="Search in chat…"
            placeholderTextColor={c.subtext}
            autoFocus
            style={{ flex: 1, backgroundColor: c.input, color: c.text, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 7, fontSize: 15 }}
          />
          {!!searchQuery && (
            <Text style={{ color: c.subtext, fontSize: 12, marginHorizontal: 8 }}>
              {searchMatches.length ? `${searchCursor + 1}/${searchMatches.length}` : "0/0"}
            </Text>
          )}
          <Pressable onPress={() => stepSearch(1)} hitSlop={8} style={{ padding: 4 }}>
            <Ionicons name="chevron-up" size={22} color={c.text} />
          </Pressable>
          <Pressable onPress={() => stepSearch(-1)} hitSlop={8} style={{ padding: 4 }}>
            <Ionicons name="chevron-down" size={22} color={c.text} />
          </Pressable>
          <Pressable
            onPress={() => {
              setSearchOpen(false);
              setSearchQuery("");
            }}
            hitSlop={8}
            style={{ padding: 4 }}
          >
            <Ionicons name="close" size={22} color={c.subtext} />
          </Pressable>
        </View>
      )}

      {!!currentPin && !searchOpen && (
        <Pressable
          onPress={() => {
            jumpToMessage(currentPin.id);
            if (pinned.length > 1) setPinnedIdx((i) => i + 1);
          }}
          style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 8, backgroundColor: c.card, borderBottomWidth: 1, borderBottomColor: c.border }}
        >
          <Ionicons name="pin" size={16} color={c.primary} />
          <View style={{ flex: 1, marginLeft: 8 }}>
            <Text style={{ color: c.primary, fontSize: 11, fontWeight: "700" }}>
              Pinned message{pinned.length > 1 ? ` (${(pinnedIdx % pinned.length) + 1}/${pinned.length})` : ""}
            </Text>
            <Text numberOfLines={1} style={{ color: c.text, fontSize: 13 }}>
              {currentPin.text || (currentPin.image ? "📷 Photo" : "🎤 Voice message")}
            </Text>
          </View>
        </Pressable>
      )}

      <View style={{ flex: 1 }}>
        <FlatList
          ref={listRef}
          inverted
          data={listItems}
          keyExtractor={(item) => item.key}
          contentContainerStyle={{ paddingVertical: 8 }}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={16}
          maxToRenderPerBatch={10}
          updateCellsBatchingPeriod={40}
          windowSize={7}
          removeClippedSubviews={Platform.OS === "android"}
          onEndReached={loadOlder}
          onEndReachedThreshold={0.35}
          onScrollBeginDrag={() => {
            userScrolledRef.current = true;
          }}
          onContentSizeChange={() => {
            if (justSent.current) {
              justSent.current = false;
              listRef.current?.scrollToOffset({ offset: 0, animated: true });
            }
          }}
          onScrollToIndexFailed={() => {}}
          onScroll={(e) => {
            const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
            const y = contentOffset.y;
            if (y > 40) userScrolledRef.current = true;
            const atBottom = y < 160;
            nearBottom.current = atBottom;
            setShowScrollBtn(!atBottom);
            if (atBottom && newBelowCount > 0) setNewBelowCount(0);
            if (userScrolledRef.current && contentSize.height > 0 && y + layoutMeasurement.height >= contentSize.height - 240) {
              loadOlder();
            }
          }}
          scrollEventThrottle={100}
          renderItem={({ item }) => {
            if (item._type === "date") return <DateSeparator label={item.label} />;
            if (item._type === "unread") return <UnreadDivider count={item.count} />;
            const msg = item.msg;
            return (
              <MessageBubble
                message={msg}
                mine={msg.sender === user.id}
                status={getMessageStatus(msg)}
                selected={selectedIds.includes(msg.id)}
                selectionMode={selectedIds.length > 0}
                highlighted={highlightedId === msg.id}
                searchQuery={searchOpen ? searchQuery.trim() : ""}
                onOpenImage={setBigImage}
                onRetry={handleRetry}
                onSwipeReply={handleSwipeReply}
                onLongPress={handleLongPress}
                onToggleSelect={toggleSelect}
                onPressQuote={jumpToMessage}
                onPressReaction={reactToMessage}
              />
            );
          }}
          ListFooterComponent={
            loadingOlder ? (
              <ActivityIndicator color={c.primary} style={{ marginVertical: 14 }} />
            ) : listItems.length === 0 ? (
              <Text style={{ color: c.subtext, textAlign: "center", marginVertical: 30 }}>Say hello to {other.name} 👋</Text>
            ) : !hasMore ? (
              <Text style={{ color: c.subtext, fontSize: 12, textAlign: "center", marginVertical: 14 }}>Beginning of conversation</Text>
            ) : null
          }
        />

        {showScrollBtn && (
          <Pressable
            onPress={() => {
              listRef.current?.scrollToOffset({ offset: 0, animated: true });
              setNewBelowCount(0);
            }}
            style={{
              position: "absolute",
              right: 14,
              bottom: 14,
              width: 42,
              height: 42,
              borderRadius: 21,
              backgroundColor: c.card,
              borderWidth: 1,
              borderColor: c.border,
              alignItems: "center",
              justifyContent: "center",
              elevation: 4,
            }}
          >
            <Ionicons name="chevron-down" size={22} color={c.text} />
            {newBelowCount > 0 && (
              <View style={{ position: "absolute", top: -6, right: -4, backgroundColor: c.primary, borderRadius: 10, minWidth: 20, height: 20, alignItems: "center", justifyContent: "center", paddingHorizontal: 5 }}>
                <Text style={{ color: c.onPrimary, fontSize: 11, fontWeight: "700" }}>{newBelowCount}</Text>
              </View>
            )}
          </Pressable>
        )}
      </View>

      <View style={{ backgroundColor: c.card, paddingBottom: keyboardOpen ? 0 : insets.bottom }}>
        {mentionMatches.length > 0 && (
          <View style={{ borderTopWidth: 1, borderTopColor: c.border, backgroundColor: c.card }}>
            {mentionMatches.map((person) => (
              <Pressable
                key={person.id}
                onPress={() => insertMention(person)}
                style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: c.border }}
              >
                <Avatar uri={person.avatar} name={person.name} size={28} />
                <Text style={{ color: c.text, marginLeft: 10, fontWeight: "600" }}>{person.name}</Text>
              </Pressable>
            ))}
          </View>
        )}

        {(replyTo || editing) && (
          <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 8, backgroundColor: c.card, borderTopWidth: 1, borderTopColor: c.border }}>
            <View style={{ width: 3, height: 34, backgroundColor: c.primary, borderRadius: 2, marginRight: 10 }} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.primary, fontSize: 12, fontWeight: "700" }}>
                {editing ? "Editing message" : `Replying to ${replyTo.sender === user.id ? "yourself" : replyTo.sender_name || other.name}`}
              </Text>
              <Text numberOfLines={1} style={{ color: c.subtext, fontSize: 13 }}>
                {(editing || replyTo).text || ((editing || replyTo).image ? "📷 Photo" : "🎤 Voice message")}
              </Text>
            </View>
            <Pressable
              onPress={() => {
                if (editing) setText(getDraftSync(conversationId));
                setEditing(null);
                setReplyTo(null);
              }}
              hitSlop={10}
            >
              <Ionicons name="close" size={20} color={c.subtext} />
            </Pressable>
          </View>
        )}

        {pendingPhotos.length > 0 && !editing && (
          <View style={{ borderTopWidth: 1, borderTopColor: c.border, backgroundColor: c.card, paddingVertical: 8 }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 10, gap: 8, alignItems: "center" }}>
              {pendingPhotos.map((photo, idx) => (
                <View key={photo.uri} style={{ width: 68, height: 68, borderRadius: 10, overflow: "hidden", position: "relative", backgroundColor: c.input }}>
                  <Pressable onPress={() => setBigImage(photo.uri)} style={{ flex: 1 }}>
                    <Image source={{ uri: photo.uri }} style={{ width: 68, height: 68 }} />
                  </Pressable>
                  <Pressable
                    onPress={() => setPendingPhotos((old) => old.filter((_, i) => i !== idx))}
                    hitSlop={6}
                    style={{
                      position: "absolute",
                      top: 3,
                      right: 3,
                      width: 20,
                      height: 20,
                      borderRadius: 10,
                      backgroundColor: "rgba(0,0,0,0.68)",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Ionicons name="close" size={13} color="#fff" />
                  </Pressable>
                </View>
              ))}
              {pendingPhotos.length < 10 && (
                <Pressable
                  onPress={attachPhoto}
                  style={{
                    width: 68,
                    height: 68,
                    borderRadius: 10,
                    borderWidth: 1.5,
                    borderStyle: "dashed",
                    borderColor: c.border,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Ionicons name="add" size={26} color={c.subtext} />
                  <Text style={{ color: c.subtext, fontSize: 10 }}>{pendingPhotos.length}/10</Text>
                </Pressable>
              )}
            </ScrollView>
          </View>
        )}

        {recording.isRecording ? (
          <View style={{ flexDirection: "row", alignItems: "center", padding: 10, backgroundColor: c.card }}>
            <Pressable onPress={() => stopRecording(false)} hitSlop={10}>
              <Ionicons name="trash-outline" size={26} color={c.danger} />
            </Pressable>
            <Text style={{ flex: 1, color: c.text, marginLeft: 14, fontSize: 16 }}>
              <Text style={{ color: c.danger }}>● </Text>
              Recording {mmss(recording.durationMillis)}
            </Text>
            <Pressable onPress={() => stopRecording(true)} style={{ backgroundColor: c.primary, width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="send" size={20} color={c.onPrimary} />
            </Pressable>
          </View>
        ) : (
          <View style={{ flexDirection: "row", alignItems: "flex-end", padding: 8, backgroundColor: c.card }}>
            <Pressable onPress={() => setShowEmoji(!showEmoji)} hitSlop={6} style={{ padding: 8 }}>
              <Ionicons name={showEmoji ? "keypad-outline" : "happy-outline"} size={26} color={c.subtext} />
            </Pressable>
            <TextInput
              ref={inputRef}
              value={text}
              onChangeText={onChangeText}
              onFocus={() => setShowEmoji(false)}
              placeholder={editing ? "Edit message" : pendingPhotos.length ? "Add a caption…" : "Message"}
              placeholderTextColor={c.subtext}
              multiline
              style={{ flex: 1, maxHeight: 120, backgroundColor: c.input, color: c.text, borderRadius: 20, paddingHorizontal: 14, paddingTop: 9, paddingBottom: 9, fontSize: 16 }}
            />
            {!editing && (
              <Pressable onPress={attachPhoto} hitSlop={6} style={{ padding: 8 }}>
                <Ionicons name="image-outline" size={26} color={pendingPhotos.length ? c.primary : c.subtext} />
              </Pressable>
            )}
            <Pressable
              onPress={canSend ? sendText : startRecording}
              style={{ backgroundColor: c.primary, width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}
            >
              <Ionicons name={editing ? "checkmark" : canSend ? "send" : "mic"} size={20} color={c.onPrimary} />
              {pendingPhotos.length > 1 && !editing && (
                <View
                  style={{
                    position: "absolute",
                    top: -4,
                    right: -4,
                    backgroundColor: c.online,
                    borderRadius: 10,
                    minWidth: 19,
                    height: 19,
                    paddingHorizontal: 4,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ color: "#fff", fontSize: 11, fontWeight: "700" }}>{pendingPhotos.length}</Text>
                </View>
              )}
            </Pressable>
          </View>
        )}

        {showEmoji && <EmojiPanel onPick={(emoji) => onChangeText(text + emoji)} />}
      </View>

      <MessageActionModal message={menuMsg} mine={menuMsg?.sender === user.id} onClose={() => setMenuMsg(null)} onAction={handleAction} onReact={reactToMessage} />
      <MessageInfoModal message={infoMsg} onClose={() => setInfoMsg(null)} />
      <ForwardModal
        visible={!!forwardIds}
        messageIds={forwardIds || []}
        onClose={() => setForwardIds(null)}
        onDone={() => {
          setSelectedIds([]);
          Alert.alert("Forwarded");
        }}
      />
      <ImageViewer uri={bigImage} onClose={() => setBigImage(null)} />
    </KeyboardAvoidingView>
  );
}
