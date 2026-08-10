import Papa from "papaparse";

type CsvRow = Record<string, string>;

function createCsvParseError(errors: Papa.ParseError[]) {
  const displayedErrors = errors.slice(0, 5).map((error) => {
    const code = error.code.replace(/[^a-zA-Z0-9_-]/g, "") || "ParseError";
    const row =
      typeof error.row === "number" && Number.isInteger(error.row)
        ? ` at row ${error.row}`
        : "";

    return `${code}${row}`;
  });
  const remainingCount = errors.length - displayedErrors.length;
  const remaining =
    remainingCount > 0 ? `, and ${remainingCount} more parse errors` : "";

  return new Error(
    `CSV parsing failed: ${displayedErrors.join(", ")}${remaining}`,
  );
}

export async function parseCsvChunks(
  content: string,
  processChunk: (chunk: Papa.ParseResult<CsvRow>) => Promise<void>,
) {
  return new Promise<void>((resolve, reject) => {
    let settled = false;

    const resolveOnce = () => {
      if (settled) {
        return;
      }

      settled = true;
      resolve();
    };

    const rejectOnce = (error: unknown, parser?: Papa.Parser) => {
      if (settled) {
        return;
      }

      settled = true;
      reject(error);
      parser?.abort();
    };

    Papa.parse<CsvRow>(content, {
      header: true,
      skipEmptyLines: true,
      worker: false,
      complete: resolveOnce,
      error: (error: Error) => rejectOnce(error),
      chunk: (chunk: Papa.ParseResult<CsvRow>, parser: Papa.Parser) => {
        parser.pause();

        if (chunk.errors.length > 0) {
          rejectOnce(createCsvParseError(chunk.errors), parser);
          return;
        }

        void processChunk(chunk).then(
          () => {
            if (!settled) {
              parser.resume();
            }
          },
          (error) => rejectOnce(error, parser),
        );
      },
    });
  });
}
