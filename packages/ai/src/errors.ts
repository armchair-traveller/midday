export class AINotConfiguredError extends Error {
  public readonly code = "AI_NOT_CONFIGURED" as const;

  constructor(
    message = "AI is not configured. Set GOOGLE_GENERATIVE_AI_API_KEY or OPENAI_API_KEY to enable AI features.",
  ) {
    super(message);
    this.name = "AINotConfiguredError";
  }
}
