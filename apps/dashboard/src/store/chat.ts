import { Chat } from "@ai-sdk/react";
import type { FileUIPart, UIMessage } from "ai";
import { DefaultChatTransport } from "ai";
import { nanoid } from "nanoid";
import { create } from "zustand";
import { buildApiUrl } from "@/utils/environment";
import { getAccessToken } from "@/utils/session";

export type RateLimitInfo = { limit: number; remaining: number };

export type ConnectedApp = {
  slug: string;
  name: string;
  logo: string | null;
};

export function isAINotConfiguredError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err ?? "");
  return (
    message.includes("AI_NOT_CONFIGURED") ||
    message.includes("GOOGLE_GENERATIVE_AI_API_KEY") ||
    message.includes("OPENAI_API_KEY")
  );
}

interface ChatStoreState {
  chat: Chat<UIMessage>;
  chatId: string;
  inputValue: string;
  chatTitle: string | null;
  rateLimit: RateLimitInfo | null;
  rateLimitExceeded: boolean;
  aiNotConfigured: boolean;
  mentionedApps: ConnectedApp[];

  setInputValue: (v: string) => void;
  addMentionedApp: (app: ConnectedApp) => void;
  removeMentionedApp: (slug: string) => void;
  clearMentionedApps: () => void;
  resetChat: () => void;
  sendMessage: (opts: {
    text: string;
    files?: FileList | FileUIPart[];
  }) => void;
  stop: () => void;
}

const chatTransport = new DefaultChatTransport({
  api: buildApiUrl("/chat"),
  headers: async () => {
    const token = await getAccessToken();
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
    return {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "x-user-timezone": timezone,
    } as Record<string, string>;
  },
  body: () => ({
    mentionedApps: useChatStore
      .getState()
      .mentionedApps.map((a) => ({ slug: a.slug, name: a.name })),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC",
    localTime: new Date().toISOString(),
  }),
});

function createChat(id: string): Chat<UIMessage> {
  return new Chat({
    id,
    generateId: nanoid,
    transport: chatTransport,
    onData: (part) => {
      if (
        part.type === "data-title" &&
        part.data &&
        typeof part.data === "object"
      ) {
        const title = (part.data as { title?: unknown }).title;
        if (typeof title === "string" && title) {
          useChatStore.setState({ chatTitle: title });
        }
      }
      if (
        part.type === "data-rate-limit" &&
        part.data &&
        typeof part.data === "object"
      ) {
        useChatStore.setState({
          rateLimit: part.data as RateLimitInfo,
          rateLimitExceeded: false,
        });
      }
    },
    onError: (err) => {
      if (isAINotConfiguredError(err)) {
        useChatStore.setState({ aiNotConfigured: true });
        return;
      }
      if (err.message?.includes("RATE_LIMIT_EXCEEDED")) {
        useChatStore.setState({ rateLimitExceeded: true });
        return;
      }
      console.error("Chat error:", err);
    },
  });
}

const initialId = nanoid();

export const useChatStore = create<ChatStoreState>()((set, get) => ({
  chat: createChat(initialId),
  chatId: initialId,
  inputValue: "",
  chatTitle: null,
  rateLimit: null,
  rateLimitExceeded: false,
  aiNotConfigured: false,
  mentionedApps: [],

  setInputValue: (v) => set({ inputValue: v }),

  addMentionedApp: (app) => {
    const { mentionedApps } = get();
    if (mentionedApps.some((a) => a.slug === app.slug)) return;
    set({ mentionedApps: [...mentionedApps, app] });
  },

  removeMentionedApp: (slug) => {
    set({ mentionedApps: get().mentionedApps.filter((a) => a.slug !== slug) });
  },

  clearMentionedApps: () => set({ mentionedApps: [] }),

  resetChat: () => {
    const id = nanoid();
    set({
      chat: createChat(id),
      chatId: id,
      chatTitle: null,
      inputValue: "",
      rateLimit: null,
      rateLimitExceeded: false,
      aiNotConfigured: false,
      mentionedApps: [],
    });
  },

  sendMessage: (opts) => {
    set({ aiNotConfigured: false });
    get().chat.sendMessage(opts);
  },
  stop: () => get().chat.stop(),
}));
