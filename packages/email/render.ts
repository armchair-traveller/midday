import type { ReactNode } from "react";
import { render as reactEmailRender } from "react-email";

/**
 * Render an email template component to HTML string.
 * Uses react-email v6's unified render which supports async rendering and Suspense.
 */
export const render = async (component: ReactNode): Promise<string> => {
  return reactEmailRender(component);
};
