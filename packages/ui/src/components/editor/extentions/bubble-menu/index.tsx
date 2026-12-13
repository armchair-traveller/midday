"use client";

import { type Editor, useEditorState } from "@tiptap/react";
import {
  type BubbleMenuProps,
  BubbleMenu as TiptapBubbleMenu,
} from "@tiptap/react/menus";
import { useState } from "react";
import {
  MdOutlineFormatBold,
  MdOutlineFormatItalic,
  MdOutlineFormatStrikethrough,
} from "react-icons/md";
import { BubbleMenuItem } from "./bubble-item";
import { LinkItem } from "./link-item";

export function BubbleMenu({
  editor,
  options,
}: {
  editor: Editor;
  options?: BubbleMenuProps["options"];
}) {
  const [openLink, setOpenLink] = useState(false);

  const activeMarks = useEditorState({
    editor,
    selector: ({ editor: currentEditor }) => ({
      bold: currentEditor.isActive("bold"),
      italic: currentEditor.isActive("italic"),
      strike: currentEditor.isActive("strike"),
    }),
  });

  if (!editor) {
    return null;
  }

  return (
    <div>
      <TiptapBubbleMenu editor={editor} options={options}>
        <div className="flex w-fit max-w-[90vw] overflow-hidden rounded-full border border-border bg-background text-mono font-regular">
          <BubbleMenuItem
            editor={editor}
            action={() => editor.chain().focus().toggleBold().run()}
            isActive={activeMarks.bold}
          >
            <MdOutlineFormatBold className="size-4" />
            <span className="sr-only">Bold</span>
          </BubbleMenuItem>

          <BubbleMenuItem
            editor={editor}
            action={() => editor.chain().focus().toggleItalic().run()}
            isActive={activeMarks.italic}
          >
            <MdOutlineFormatItalic className="size-4" />
            <span className="sr-only">Italic</span>
          </BubbleMenuItem>

          <BubbleMenuItem
            editor={editor}
            action={() => editor.chain().focus().toggleStrike().run()}
            isActive={activeMarks.strike}
          >
            <MdOutlineFormatStrikethrough className="size-4" />
            <span className="sr-only">Strike</span>
          </BubbleMenuItem>

          <LinkItem editor={editor} open={openLink} setOpen={setOpenLink} />
        </div>
      </TiptapBubbleMenu>
    </div>
  );
}
