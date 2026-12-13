export type TrackProperties = Record<string, unknown>;

export function Provider(): null {
  return null;
}

export function track(_options: { event: string } & TrackProperties): void {
  // Telemetry intentionally disabled in personal deployment.
}

export function useOpenPanel() {
  return {
    track: (_event: string, _properties?: TrackProperties): void => {
      // Telemetry intentionally disabled in personal deployment.
    },
  };
}
