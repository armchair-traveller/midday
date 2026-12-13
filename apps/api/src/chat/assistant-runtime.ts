import {
  buildPrepareStep,
  type ChatToolContext,
  createChatTools,
  ensureToolIndex,
} from "@api/chat/tools";
import { getLanguageModel, getWebSearchTool } from "@midday/ai";
import {
  type ModelMessage,
  smoothStream,
  stepCountIs,
  ToolLoopAgent,
} from "ai";

export async function streamMiddayAssistant(params: {
  chatCtx: ChatToolContext;
  systemPrompt: string;
  modelMessages: Array<ModelMessage>;
}) {
  const { chatCtx, systemPrompt, modelMessages } = params;

  const domainTools = createChatTools(chatCtx);
  const toolIndex = await ensureToolIndex(domainTools);
  const webSearchTools = getWebSearchTool({
    country: chatCtx.countryCode ?? undefined,
    timezone: chatCtx.timezone ?? undefined,
  });

  const webSearchToolNames = Object.keys(webSearchTools);

  const allTools = {
    ...domainTools,
    search_tools: toolIndex.searchTool(),
    ...webSearchTools,
  };

  const agent = new ToolLoopAgent({
    model: getLanguageModel("default"),
    instructions: systemPrompt,
    tools: allTools,
    prepareStep: buildPrepareStep(toolIndex, {
      maxTools: 12,
      alwaysActive: ["search_tools", ...webSearchToolNames],
    }),
    stopWhen: stepCountIs(10),
  });

  return agent.stream({
    messages: modelMessages,
    experimental_transform: smoothStream(),
  });
}
