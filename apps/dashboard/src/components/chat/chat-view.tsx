"use client";

import { useOpenPanel } from "@midday/events/client";
import { LogEvents } from "@midday/events/events";
import { useToast } from "@midday/ui/use-toast";
import { AnimatePresence, motion } from "motion/react";
import type React from "react";
import { useCallback, useEffect } from "react";
import type { ConnectedApp } from "@/components/chat/chat-context";
import { useChatState } from "@/components/chat/chat-context";
import { ChatInput } from "@/components/chat/chat-input";
import { ChatInvoiceCanvas } from "@/components/chat/chat-invoice-canvas";
import { ChatMessages } from "@/components/chat/chat-messages";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/chat/conversation";
import {
  filesToUIParts,
  MAX_CHAT_TOTAL_ATTACHMENT_SIZE,
  totalChatAttachmentBytes,
  validateChatFiles,
} from "@/components/chat/file-utils";
import { useInvoiceParams } from "@/hooks/use-invoice-params";
import { isAINotConfiguredError } from "@/store/chat";
import { useInvoiceEditorStore } from "@/store/invoice-editor";

export function InputBar({
  isActive,
  hasMessages,
  inputValue,
  isStreaming,
  onChange,
  onSubmit,
  onStop,
  onEscape,
  onSuggestion,
  menuPosition,
}: {
  isActive?: boolean;
  hasMessages?: boolean;
  inputValue: string;
  isStreaming: boolean;
  onChange: (v: string) => void;
  onSubmit: (files?: File[]) => void;
  onStop: () => void;
  onEscape?: () => void;
  onSuggestion?: (text: string) => void;
  menuPosition?: "above" | "below";
  connectedApps?: ConnectedApp[];
  mentionedApps?: ConnectedApp[];
  onMentionApp?: (app: ConnectedApp) => void;
  onRemoveMention?: (slug: string) => void;
}) {
  return (
    <div className="bg-[rgba(247,247,247,0.85)] dark:bg-[rgba(19,19,19,0.7)] backdrop-blur-lg">
      <ChatInput
        value={inputValue}
        onChange={onChange}
        onSubmit={onSubmit}
        onStop={onStop}
        isStreaming={isStreaming}
        placeholder={hasMessages ? "Reply..." : "How can I help you today?"}
        autoFocus={isActive}
        onEscape={onEscape}
        onSuggestion={onSuggestion}
        menuPosition={menuPosition}
      />
    </div>
  );
}

export function ChatView({ header }: { header?: React.ReactNode }) {
  const {
    messages,
    sendMessage,
    status,
    stop,
    error,
    inputValue,
    setInputValue,
    rateLimit,
    rateLimitExceeded,
    aiNotConfigured,
    clearMentionedApps,
  } = useChatState();
  const { track } = useOpenPanel();
  const { toast } = useToast();

  const { canvas, setParams: setInvoiceParams } = useInvoiceParams();
  const isCanvasOpen = canvas === true;

  const canvasSpring = { type: "spring" as const, stiffness: 400, damping: 40 };

  useEffect(() => {
    return () => {
      useInvoiceEditorStore.getState().reset();
      setInvoiceParams(null);
    };
  }, [setInvoiceParams]);

  const handleInvoiceUpdate = useCallback(
    (invoiceId: string) => {
      useInvoiceEditorStore.getState().reset();
      setInvoiceParams({ canvas: true, invoiceId });
    },
    [setInvoiceParams],
  );

  const isStreaming = status === "streaming" || status === "submitted";
  const showAINotConfigured =
    aiNotConfigured || (error ? isAINotConfiguredError(error) : false);
  const showLimitWarning =
    rateLimitExceeded || (rateLimit && rateLimit.remaining <= 10);

  const handleSubmit = useCallback(
    async (rawFiles?: File[]) => {
      if (!inputValue.trim() && !rawFiles?.length) return;
      if (isStreaming) return;

      let validatedFiles: File[] | undefined;
      if (rawFiles?.length) {
        const { accepted, errors } = validateChatFiles(rawFiles);
        if (
          errors.length > 0 ||
          totalChatAttachmentBytes(accepted) > MAX_CHAT_TOTAL_ATTACHMENT_SIZE
        ) {
          toast({
            variant: "error",
            title: "Attachment could not be sent",
            description:
              errors[0] ?? "Attachments exceed the 3 MB total message limit.",
          });
          return;
        }
        validatedFiles = accepted;
      }

      const text = inputValue.trim();
      setInputValue("");
      clearMentionedApps();
      const files = validatedFiles?.length
        ? await filesToUIParts(validatedFiles)
        : undefined;
      sendMessage({ text: text || "Attached files", files });
    },
    [
      inputValue,
      isStreaming,
      sendMessage,
      setInputValue,
      clearMentionedApps,
      toast,
    ],
  );

  return (
    <div className="relative flex flex-col h-[calc(100vh-160px)]">
      <motion.div
        className="flex flex-col flex-1 min-h-0"
        animate={{ marginRight: isCanvasOpen ? 650 : 0 }}
        transition={canvasSpring}
      >
        <Conversation className="flex-1 hide-scrollbar">
          <ConversationContent className="gap-4 p-0 pb-28">
            {header && (
              <div className="sticky top-0 z-20 flex items-center justify-between pt-4 pb-2 bg-background/[0.99] backdrop-blur-xl">
                {header}
              </div>
            )}
            <div className="max-w-[680px] mx-auto w-full pt-12 whitespace-normal">
              <ChatMessages
                messages={messages}
                status={status}
                onInvoiceUpdate={handleInvoiceUpdate}
              />
            </div>
          </ConversationContent>
          <ConversationScrollButton
            className={showLimitWarning ? "bottom-[105px]" : "bottom-[55px]"}
          />
        </Conversation>

        {showAINotConfigured && (
          <div className="max-w-[680px] mx-auto w-full px-4 py-3 mb-2 border border-border bg-muted/40 text-center">
            <p className="text-xs text-muted-foreground">
              AI chat is not configured yet. Set{" "}
              <code className="font-mono text-foreground">
                GOOGLE_GENERATIVE_AI_API_KEY
              </code>{" "}
              or{" "}
              <code className="font-mono text-foreground">OPENAI_API_KEY</code>{" "}
              in your environment variables to enable the assistant.
            </p>
          </div>
        )}

        {error && !rateLimitExceeded && !showAINotConfigured && (
          <p className="text-xs text-destructive text-center py-2">
            {error.message && !error.message.trim().startsWith("{")
              ? error.message
              : "Something went wrong. Please try again."}
          </p>
        )}
      </motion.div>

      <motion.div
        className="fixed bottom-0 left-0 md:left-[70px] right-0 bg-linear-to-t from-background via-background to-transparent pt-8 pb-4 z-40 px-4"
        animate={{ right: isCanvasOpen ? 650 : 0 }}
        transition={canvasSpring}
      >
        <div className="max-w-[680px] mx-auto w-full">
          <AnimatePresence>
            {showLimitWarning && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.15, ease: "easeOut" }}
                className="overflow-hidden"
              >
                <div className="bg-[rgba(247,247,247,0.85)] dark:bg-[rgba(19,19,19,0.7)] backdrop-blur-lg px-4 py-1.5 mb-0.5">
                  <p className="text-center text-[11px] text-muted-foreground">
                    {rateLimitExceeded
                      ? "Message limit reached. Please wait a few minutes."
                      : rateLimit?.remaining === 0
                        ? "Message limit reached. Please wait a few minutes."
                        : `${rateLimit?.remaining} ${rateLimit?.remaining === 1 ? "message" : "messages"} remaining`}
                  </p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          <InputBar
            isActive
            hasMessages
            inputValue={inputValue}
            isStreaming={isStreaming}
            onChange={setInputValue}
            onSubmit={handleSubmit}
            onStop={stop}
            menuPosition="above"
            onSuggestion={(text) => {
              track(LogEvents.AssistantSuggestionUsed.name, {
                suggestion: text,
              });
              sendMessage({ text });
            }}
          />
          <p className="text-center text-[11px] text-muted-foreground pt-1.5">
            AI responses can make mistakes. Please double-check important
            numbers.
          </p>
        </div>
      </motion.div>

      <ChatInvoiceCanvas />
    </div>
  );
}
