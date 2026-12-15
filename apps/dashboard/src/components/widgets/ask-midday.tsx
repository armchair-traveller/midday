"use client";

import { useOpenPanel } from "@midday/events/client";
import { LogEvents } from "@midday/events/events";
import { useToast } from "@midday/ui/use-toast";
import { useCallback } from "react";
import { flushSync } from "react-dom";
import { useChatState } from "@/components/chat/chat-context";
import { InputBar } from "@/components/chat/chat-view";
import {
  filesToUIParts,
  MAX_CHAT_TOTAL_ATTACHMENT_SIZE,
  totalChatAttachmentBytes,
  validateChatFiles,
} from "@/components/chat/file-utils";

export function AskMidday({ onChatOpen }: { onChatOpen: () => void }) {
  const {
    sendMessage,
    setMessages,
    status,
    stop,
    inputValue,
    setInputValue,
    setChatTitle,
    clearMentionedApps,
  } = useChatState();
  const { track } = useOpenPanel();
  const { toast } = useToast();

  const isStreaming = status === "streaming" || status === "submitted";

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
      flushSync(() => {
        setInputValue("");
        setMessages([]);
        setChatTitle(null);
      });
      clearMentionedApps();
      const files = validatedFiles?.length
        ? await filesToUIParts(validatedFiles)
        : undefined;
      sendMessage({ text: text || "Attached files", files });
      onChatOpen();
    },
    [
      inputValue,
      isStreaming,
      sendMessage,
      setMessages,
      setInputValue,
      setChatTitle,
      clearMentionedApps,
      onChatOpen,
      toast,
    ],
  );

  const handleSuggestion = useCallback(
    (suggestion: string) => {
      track(LogEvents.AssistantSuggestionUsed.name, { suggestion });
      flushSync(() => {
        setMessages([]);
        setChatTitle(null);
      });
      sendMessage({ text: suggestion });
      onChatOpen();
    },
    [sendMessage, setMessages, setChatTitle, onChatOpen, track],
  );

  return (
    <div className="pb-6 w-full">
      <div className="relative z-10">
        <InputBar
          inputValue={inputValue}
          isStreaming={isStreaming}
          onChange={setInputValue}
          onSubmit={handleSubmit}
          onStop={stop}
          onSuggestion={handleSuggestion}
        />
      </div>
    </div>
  );
}
