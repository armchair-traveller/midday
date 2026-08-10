import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

let aiEnabled = false;
const mounts = {
  askMidday: 0,
  chatProvider: 0,
  mcpBanner: 0,
  quickActions: 0,
};

function marker(name: string) {
  return createElement("div", { "data-component": name });
}

mock.module("@/hooks/use-runtime-capabilities", () => ({
  useRuntimeCapabilities: () => ({ capabilities: { ai: aiEnabled } }),
}));

mock.module("@/components/chat/chat-context", () => ({
  ChatProvider: ({ children }: { children: ReactNode }) => {
    mounts.chatProvider++;
    return createElement(
      "div",
      { "data-component": "chat-provider" },
      children,
    );
  },
}));

mock.module("@/components/chat/chat-title", () => ({
  ChatTitle: () => marker("chat-title"),
}));

mock.module("@/components/chat/chat-view", () => ({
  ChatView: () => marker("chat-view"),
}));

mock.module("@/components/chat/new-chat-button", () => ({
  NewChatButton: () => marker("new-chat-button"),
}));

mock.module("@/hooks/use-invoice-params", () => ({
  useInvoiceParams: () => ({ setParams: mock(() => undefined) }),
}));

mock.module("@openpanel/nextjs", () => ({
  useOpenPanel: () => ({ track: mock(() => undefined) }),
}));

mock.module("nuqs", () => ({
  parseAsBoolean: {},
  useQueryState: () => [false, mock(() => undefined)],
}));

mock.module("./ask-midday", () => ({
  AskMidday: () => {
    mounts.askMidday++;
    return marker("ask-midday");
  },
}));

mock.module("./mcp-banner", () => ({
  McpBanner: () => {
    mounts.mcpBanner++;
    return marker("mcp-banner");
  },
}));

mock.module("./overview-skeleton", () => ({
  SummarySkeleton: () => marker("summary-skeleton"),
  WidgetCardsSkeleton: () => marker("widget-cards-skeleton"),
}));

mock.module("./quick-actions", () => ({
  QuickActions: () => {
    mounts.quickActions++;
    return marker("quick-actions");
  },
}));

mock.module("./welcome-section", () => ({
  WelcomeGreeting: () => marker("welcome-greeting"),
  WelcomeSummary: () => marker("welcome-summary"),
}));

mock.module("./widget-cards", () => ({
  WidgetCards: () => marker("widget-cards"),
}));

const { OverviewView } = await import("./index");

describe("overview runtime capabilities", () => {
  beforeEach(() => {
    aiEnabled = false;
    mounts.askMidday = 0;
    mounts.chatProvider = 0;
    mounts.mcpBanner = 0;
    mounts.quickActions = 0;
  });

  test("renders the provider-free overview without mounting AI controls", () => {
    const html = renderToStaticMarkup(createElement(OverviewView));

    expect(html).toContain('data-component="welcome-greeting"');
    expect(html).toContain('data-component="welcome-summary"');
    expect(html).toContain('data-component="widget-cards"');
    expect(mounts).toEqual({
      askMidday: 0,
      chatProvider: 0,
      mcpBanner: 0,
      quickActions: 0,
    });
  });

  test("mounts the assistant subtree when AI is enabled", () => {
    aiEnabled = true;

    const html = renderToStaticMarkup(createElement(OverviewView));

    expect(html).toContain('data-component="chat-provider"');
    expect(html).toContain('data-component="ask-midday"');
    expect(html).toContain('data-component="quick-actions"');
    expect(html).toContain('data-component="mcp-banner"');
    expect(mounts).toEqual({
      askMidday: 1,
      chatProvider: 1,
      mcpBanner: 1,
      quickActions: 1,
    });
  });
});
