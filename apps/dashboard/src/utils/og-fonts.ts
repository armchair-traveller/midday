const FONT_SOURCES = {
  "hedvig-sans":
    "https://fonts.gstatic.com/s/hedvigletterssans/v2/CHy_V_PfGVjobSBkihHWDT98RVp37w8jQJhN3Tw.ttf",
  "hedvig-serif":
    "https://fonts.gstatic.com/s/hedviglettersserif/v2/sZlfdQOW-t27524_o_vT8-1vR9-bW2b8V3M.ttf",
} as const;

type OgFontName = keyof typeof FONT_SOURCES;

type OgFontEntry = {
  name: OgFontName;
  data: ArrayBuffer;
  style: "normal";
  weight: 400;
};

async function fetchFontBuffer(url: string): Promise<ArrayBuffer | null> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) {
      return null;
    }
    return await response.arrayBuffer();
  } catch {
    return null;
  }
}

/**
 * Loads optional OG fonts from gstatic with a short timeout and falls back
 * cleanly to Next.js's bundled system font if unreachable.
 */
export async function loadOgFonts(
  names: OgFontName[],
): Promise<OgFontEntry[] | undefined> {
  const results = await Promise.all(
    names.map(async (name) => {
      const data = await fetchFontBuffer(FONT_SOURCES[name]);
      if (!data) {
        return null;
      }
      return {
        name,
        data,
        style: "normal" as const,
        weight: 400 as const,
      };
    }),
  );

  const loaded = results.filter(
    (entry): entry is OgFontEntry => entry !== null,
  );
  return loaded.length > 0 ? loaded : undefined;
}
