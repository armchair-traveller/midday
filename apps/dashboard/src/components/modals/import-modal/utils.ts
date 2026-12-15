export const readLines = async (file: File, count = 4): Promise<string> => {
  const reader = file.stream().getReader();
  const decoder = new TextDecoder("utf-8");
  let { value: chunk, done: readerDone } = await reader.read();
  let content = "";

  while (!readerDone) {
    content += decoder.decode(chunk, { stream: true });
    const lines = content.split(/\r?\n/);
    if (lines.length >= count) {
      await reader.cancel();
      return lines.slice(0, count).join("\n");
    }
    ({ value: chunk, done: readerDone } = await reader.read());
  }

  content += decoder.decode();
  return content.split(/\r?\n/).slice(0, count).join("\n");
};
