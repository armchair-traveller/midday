import { type ChatToolContext, createChatTools } from "@api/chat/tools";
import { getLanguageModel, getWebSearchTool } from "@midday/ai";
import {
  isStepCount,
  type LanguageModel,
  type ModelMessage,
  smoothStream,
  ToolLoopAgent,
  toolSearch,
} from "ai";

export function createAssistantTools(chatCtx: ChatToolContext) {
  const domainTools = createChatTools(chatCtx);
  const webSearchTools = getWebSearchTool({
    country: chatCtx.countryCode ?? undefined,
    timezone: chatCtx.timezone ?? undefined,
  });

  return {
    ...domainTools,
    search_tools: toolSearch({ maxResults: 8 }),
    ...webSearchTools,
  };
}

export async function streamMiddayAssistant(params: {
  chatCtx: ChatToolContext;
  systemPrompt: string;
  modelMessages: Array<ModelMessage>;
  model?: LanguageModel;
}) {
  const { chatCtx, systemPrompt, modelMessages, model } = params;

  const allTools = createAssistantTools(chatCtx);

  const agent = new ToolLoopAgent({
    model: model ?? getLanguageModel("default"),
    instructions: systemPrompt,
    tools: allTools,
    stopWhen: isStepCount(10),
  });

  return agent.stream({
    messages: modelMessages,
    experimental_transform: smoothStream(),
  });
}
