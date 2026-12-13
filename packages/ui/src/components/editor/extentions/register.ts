// You can find the list of extensions here: https://tiptap.dev/docs/editor/extensions/functionality

import Placeholder from "@tiptap/extension-placeholder";
import StarterKit from "@tiptap/starter-kit";

// Add your extensions here
const extensions = [
  StarterKit.configure({
    link: {
      openOnClick: false,
      autolink: true,
      defaultProtocol: "https",
    },
  }),
];

export function registerExtensions(options?: { placeholder?: string }) {
  const { placeholder } = options ?? {};
  return [...extensions, Placeholder.configure({ placeholder })];
}
