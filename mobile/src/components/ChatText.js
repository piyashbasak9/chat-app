// Rich chat text renderer: *bold*, _italic_, ~strike~, @mentions, links/emails/phones, search highlight, Read more, link preview.
import { useEffect, useState } from "react";
import { Image, Linking, Pressable, Text, View } from "react-native";
import { api } from "../api";
import { useTheme } from "../theme";

const URL_RE = /(https?:\/\/[^\s]+|www\.[^\s]+)/gi;
const TOKEN_RE = /(https?:\/\/[^\s]+|www\.[^\s]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\+?\d[\d\s-]{6,}\d|\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~|@[A-Za-z0-9_]+)/g;
const MAX_COLLAPSED = 350;

const previewCache = new Map();

export function extractFirstUrl(text) {
  if (!text) return null;
  const match = text.match(URL_RE);
  if (!match) return null;
  const raw = match[0].replace(/[.,!?;:)]+$/, "");
  return raw.startsWith("http") ? raw : `https://${raw}`;
}

export function LinkPreviewCard({ text, mine }) {
  const { c } = useTheme();
  const url = extractFirstUrl(text);
  const [preview, setPreview] = useState(() => (url ? previewCache.get(url) || null : null));

  useEffect(() => {
    if (!url || previewCache.has(url)) {
      if (url && previewCache.has(url)) setPreview(previewCache.get(url));
      return;
    }
    let active = true;
    api(`/link-preview/?url=${encodeURIComponent(url)}`)
      .then((data) => {
        if (!data) return;
        previewCache.set(url, data);
        if (active) setPreview(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [url]);

  if (!url || !preview) return null;
  return (
    <Pressable
      onPress={() => Linking.openURL(url).catch(() => {})}
      style={{
        marginTop: 6,
        borderRadius: 10,
        overflow: "hidden",
        backgroundColor: mine ? "rgba(0,0,0,0.18)" : c.input,
        borderLeftWidth: 3,
        borderLeftColor: mine ? "#8FD3FF" : c.primary,
      }}
    >
      {!!preview.image && <Image source={{ uri: preview.image }} style={{ width: "100%", height: 110, backgroundColor: c.input }} resizeMode="cover" />}
      <View style={{ padding: 8 }}>
        <Text numberOfLines={2} style={{ color: mine ? "#FFFFFF" : c.text, fontWeight: "700", fontSize: 13 }}>
          {preview.title || preview.domain}
        </Text>
        {!!preview.description && (
          <Text numberOfLines={2} style={{ color: mine ? "#D5E1F2" : c.subtext, fontSize: 12, marginTop: 2 }}>
            {preview.description}
          </Text>
        )}
        <Text numberOfLines={1} style={{ color: mine ? "#9EC5F8" : c.primary, fontSize: 11, marginTop: 3 }}>
          {preview.domain}
        </Text>
      </View>
    </Pressable>
  );
}

function renderWithSearchHighlight(str, query, baseStyle, keyPrefix) {
  if (!query) return <Text key={keyPrefix} style={baseStyle}>{str}</Text>;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = str.split(new RegExp(`(${escaped})`, "gi"));
  return parts.map((part, idx) =>
    part.toLowerCase() === query.toLowerCase() ? (
      <Text key={`${keyPrefix}_${idx}`} style={[baseStyle, { backgroundColor: "#FDE047", color: "#111" }]}>
        {part}
      </Text>
    ) : (
      <Text key={`${keyPrefix}_${idx}`} style={baseStyle}>
        {part}
      </Text>
    )
  );
}

export function FormattedText({ text, color, linkColor, searchQuery = "", style }) {
  const [expanded, setExpanded] = useState(false);
  if (!text) return null;

  const isLong = text.length > MAX_COLLAPSED;
  const shown = isLong && !expanded ? text.slice(0, MAX_COLLAPSED) + "…" : text;

  const nodes = [];
  let lastIndex = 0;
  let match;
  TOKEN_RE.lastIndex = 0;

  while ((match = TOKEN_RE.exec(shown)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(renderWithSearchHighlight(shown.slice(lastIndex, match.index), searchQuery, { color }, `t_${lastIndex}`));
    }
    const token = match[0];
    const key = `m_${match.index}`;
    if (token.startsWith("http://") || token.startsWith("https://") || token.startsWith("www.")) {
      const clean = token.replace(/[.,!?;:)]+$/, "");
      const href = clean.startsWith("http") ? clean : `https://${clean}`;
      nodes.push(
        <Text key={key} onPress={() => Linking.openURL(href).catch(() => {})} style={{ color: linkColor, textDecorationLine: "underline" }}>
          {token}
        </Text>
      );
    } else if (token.includes("@") && !token.startsWith("@")) {
      nodes.push(
        <Text key={key} onPress={() => Linking.openURL(`mailto:${token}`).catch(() => {})} style={{ color: linkColor, textDecorationLine: "underline" }}>
          {token}
        </Text>
      );
    } else if (/^\+?\d[\d\s-]{6,}\d$/.test(token)) {
      const digits = token.replace(/[\s-]/g, "");
      nodes.push(
        <Text key={key} onPress={() => Linking.openURL(`tel:${digits}`).catch(() => {})} style={{ color: linkColor, textDecorationLine: "underline" }}>
          {token}
        </Text>
      );
    } else if (token.startsWith("@")) {
      nodes.push(
        <Text key={key} style={{ color: linkColor, fontWeight: "700" }}>
          {token}
        </Text>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(renderWithSearchHighlight(token.slice(1, -1), searchQuery, { color, fontWeight: "700" }, key));
    } else if (token.startsWith("_") && token.endsWith("_")) {
      nodes.push(renderWithSearchHighlight(token.slice(1, -1), searchQuery, { color, fontStyle: "italic" }, key));
    } else if (token.startsWith("~") && token.endsWith("~")) {
      nodes.push(renderWithSearchHighlight(token.slice(1, -1), searchQuery, { color, textDecorationLine: "line-through" }, key));
    } else {
      nodes.push(renderWithSearchHighlight(token, searchQuery, { color }, key));
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < shown.length) {
    nodes.push(renderWithSearchHighlight(shown.slice(lastIndex), searchQuery, { color }, `e_${lastIndex}`));
  }

  return (
    <View>
      <Text style={[{ color, fontSize: 16, lineHeight: 22 }, style]}>{nodes}</Text>
      {isLong && (
        <Text onPress={() => setExpanded(!expanded)} style={{ color: linkColor, fontSize: 13, fontWeight: "600", marginTop: 4 }}>
          {expanded ? "Show less" : "Read more"}
        </Text>
      )}
    </View>
  );
}
