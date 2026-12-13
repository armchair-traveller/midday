export type TrackProperties = Record<string, unknown>;

export async function setupAnalytics() {
  return {
    track: (_options: { event: string } & TrackProperties): void => {
      // Telemetry intentionally disabled in personal deployment.
    },
  };
}
